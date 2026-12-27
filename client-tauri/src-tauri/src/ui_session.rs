//! 画面のタブを次の起動に残す (change tab-shell の Decision 6)。表と暗号化は nomie-store の `ui_session`、ここはコマンドと書き込みの列。
//! 結び付きの出来事 (結び付く・本体が終わる・離れる) は data_folder.rs の結び付きを変える所から呼ぶ

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

use nomie_store::folder::DataFolder;
use nomie_store::ui_session::{SaveError, SessionFile, Sessions, Write};
use serde::Serialize;
use tauri::{AppHandle, Manager};

/// 続けて書くときにあける時間 (スクロールで読む位置が変わるたびの書き込みを減らす)
const WRITE_SPACING: Duration = Duration::from_secs(1);

fn sessions() -> &'static Mutex<Sessions> {
  static S: OnceLock<Mutex<Sessions>> = OnceLock::new();
  S.get_or_init(|| Mutex::new(Sessions::default()))
}

// ---- 書き込みの列 (ファイルごとに最新だけを書く。main thread の外) ----

#[derive(Default)]
struct Queue {
  pending: HashMap<PathBuf, (Write, bool)>,
  writing: bool,
  last: HashMap<PathBuf, Instant>,
}

struct Writer {
  queue: Mutex<Queue>,
  cond: Condvar,
}

fn writer() -> &'static Arc<Writer> {
  static W: OnceLock<Arc<Writer>> = OnceLock::new();
  W.get_or_init(|| {
    let w = Arc::new(Writer { queue: Mutex::new(Queue::default()), cond: Condvar::new() });
    let worker = w.clone();
    std::thread::Builder::new()
      .name("ui-session-writer".into())
      .spawn(move || loop {
        let (path, write) = {
          let mut q = worker.queue.lock().unwrap();
          loop {
            let ready = q.pending.iter().find(|(p, (_, urgent))| *urgent || q.last.get(*p).is_none_or(|t| t.elapsed() >= WRITE_SPACING)).map(|(p, _)| p.clone());
            if let Some(p) = ready {
              let (write, _) = q.pending.remove(&p).expect("pending");
              q.writing = true;
              break (p, write);
            }
            if q.pending.is_empty() {
              q = worker.cond.wait(q).unwrap();
            } else {
              q = worker.cond.wait_timeout(q, Duration::from_millis(100)).unwrap().0;
            }
          }
        };
        if let Err(e) = write.file.write(&write.states) {
          log::warn!("could not save the tabs: {:?}", e.kind());
        }
        let mut q = worker.queue.lock().unwrap();
        q.writing = false;
        q.last.insert(path, Instant::now());
        worker.cond.notify_all();
      })
      .expect("the writer thread");
    w
  })
}

fn enqueue(write: Option<Write>, urgent: bool) {
  let Some(write) = write else { return };
  let w = writer();
  let mut q = w.queue.lock().unwrap();
  let urgent = urgent || q.pending.get(&write.file.path).is_some_and(|(_, u)| *u);
  q.pending.insert(write.file.path.clone(), (write, urgent));
  w.cond.notify_all();
}

/// 書き込みの列が空になるまで待つ (読む前・フォルダを閉じる前・終わる前)
pub fn flush() {
  let w = writer();
  let mut q = w.queue.lock().unwrap();
  for (_, urgent) in q.pending.values_mut() {
    *urgent = true;
  }
  w.cond.notify_all();
  while !q.pending.is_empty() || q.writing {
    q = w.cond.wait_timeout(q, Duration::from_millis(100)).unwrap().0;
  }
}

fn dir(app: &AppHandle) -> Option<PathBuf> {
  app.path().app_local_data_dir().ok().map(|d| d.join("ui-sessions"))
}

// ---- 結び付きの出来事 (data_folder.rs から) ----

/// ウィンドウがフォルダに結び付いた。戻した state のうち、ウィンドウの無いものを返す (PC はそれぞれのウィンドウを作る)
/// `device_secret` は呼び元が async の外 (`blocking`) で読んでおく: 保管庫を読む処理は中で実行時を回すので、
/// async の処理の中で読むと tokio が落ちる
pub fn bind(app: &AppHandle, canon: &Path, label: &str, folder: &DataFolder, device_secret: Option<[u8; 32]>) -> Vec<String> {
  let dir = dir(app);
  let (folder_id, db_key) = (folder.id().to_owned(), folder.db_key().to_vec());
  flush();
  let out = sessions().lock().unwrap().bind(canon, label, move || Some(SessionFile::new(&dir?, &device_secret?, &folder_id, &db_key)));
  for w in out.writes {
    enqueue(Some(w), true);
  }
  out.extra
}

pub fn bind_with_state(canon: &Path, label: &str, state: Option<String>) {
  sessions().lock().unwrap().bind_with_state(canon, label, state);
}

pub fn park(label: &str) {
  sessions().lock().unwrap().park(label);
}

pub fn leave(label: &str) {
  let write = sessions().lock().unwrap().leave(label);
  enqueue(write, true);
}

/// アプリの終了の始めに呼ぶ (トレイの「終了」。change tab-shell の Decision 6・10)。保存を止め、閉じたウィンドウを外さない
#[cfg(desktop)]
pub fn begin_quit() {
  sessions().lock().unwrap().begin_quit();
}

#[cfg(desktop)]
pub fn cancel_quit() {
  sessions().lock().unwrap().cancel_quit();
}

/// 端末の秘密を作り直した: ファイルの名前が変わり読めなくなるので、まるごと消す
pub fn clear_all(app: &AppHandle) {
  flush();
  if let Some(d) = dir(app) {
    let _ = std::fs::remove_dir_all(d);
  }
}

// ---- 画面のウィンドウのコマンド ----

#[derive(Serialize)]
pub struct Loaded {
  token: u64,
  state: Option<String>,
}

#[tauri::command]
pub fn ui_session_load(webview: tauri::Webview) -> Result<Loaded, String> {
  let label = webview.label().to_owned();
  if !crate::data_folder::is_ui_label(&label) {
    return Err("the caller is not a window".into());
  }
  let (token, state) = sessions().lock().unwrap().load(&label);
  Ok(Loaded { token, state })
}

#[tauri::command]
pub fn ui_session_save(webview: tauri::Webview, token: u64, seq: u64, state: String) -> Result<(), String> {
  let label = webview.label().to_owned();
  if !crate::data_folder::is_ui_label(&label) {
    return Err("the caller is not a window".into());
  }
  match sessions().lock().unwrap().save(&label, token, seq, state) {
    Ok(write) => {
      enqueue(write, false);
      Ok(())
    }
    // 古いページか順の崩れた保存は、黙って捨てる (新しい state が先に届いている)
    Err(SaveError::Stale) => Ok(()),
    Err(SaveError::NotBound) => Err("not-bound".into()),
    Err(SaveError::TooLarge) => Err("too-large".into()),
  }
}

// ---- アプリを終える前の確かめ (PC。トレイの「終了」。change tab-shell の Decision 6・10) ----
//
// 終了の側は `begin_quit` のあと `confirm_quit` を呼ぶ。画面のウィンドウに 1 つずつ確かめを頼み (同時に頼むと確かめのダイアログが重なる)、
// ページは保存していない編集のあるタブを見せて確かめる。すべてが良いと答えたら true。1 つでもやめたら false (終了の側は `cancel_quit` し、`notify_quit_cancelled` で各ページに今の state を送り直させる)

/// ページへの知らせ
#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum QuitMessage {
  /// 終える前の確かめを頼む。答えは `ui_quit_answer` に同じ `id` で
  Confirm { id: u64 },
  /// 終了をやめた: 止めていた保存を戻すので、今の state を送り直す
  Cancelled,
}

/// ページの答えを待つ長さ。これを過ぎても答えない (聞いていない・固まった) ページは、良いとみなす。`reveal` と答えたら、確かめの間は待ち続ける
#[cfg(desktop)]
const QUIT_ANSWER_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Default)]
#[cfg_attr(mobile, allow(dead_code, reason = "Android はトレイが無く、確かめを頼まない"))]
struct QuitState {
  /// 確かめを受けるページの口 (ウィンドウのラベルごと)
  listeners: HashMap<String, tauri::ipc::Channel<QuitMessage>>,
  /// 今の頼み: id とウィンドウのラベルと、答えを送る先
  pending: Option<(u64, String, std::sync::mpsc::Sender<QuitAnswer>)>,
  next_id: u64,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum QuitAnswer {
  /// 良い (保存していない編集が無い・捨ててよい)
  Ok,
  /// やめる
  Cancel,
  /// 確かめるので、このウィンドウを見せる (隠していれば出す)。答えは後で
  Reveal,
}

fn quit_state() -> &'static Mutex<QuitState> {
  static Q: OnceLock<Mutex<QuitState>> = OnceLock::new();
  Q.get_or_init(|| Mutex::new(QuitState::default()))
}

/// ウィンドウが閉じた: 確かめの口を外す
pub fn forget_quit_listener(label: &str) {
  quit_state().lock().unwrap().listeners.remove(label);
}

/// 画面のウィンドウに 1 つずつ確かめを頼む。すべてが良いと答えたら true
#[cfg(desktop)]
pub fn confirm_quit(app: &AppHandle) -> bool {
  for (_, w) in crate::tray::ui_windows(app) {
    let label = w.label().to_owned();
    let (tx, rx) = std::sync::mpsc::channel();
    let id = {
      let mut q = quit_state().lock().unwrap();
      let Some(channel) = q.listeners.get(&label).cloned() else { continue };
      q.next_id += 1;
      let id = q.next_id;
      q.pending = Some((id, label.clone(), tx));
      if channel.send(QuitMessage::Confirm { id }).is_err() {
        q.pending = None;
        continue;
      }
      id
    };
    let answer = wait_answer(app, &w, &rx);
    {
      let mut q = quit_state().lock().unwrap();
      if q.pending.as_ref().is_some_and(|(p, _, _)| *p == id) {
        q.pending = None;
      }
    }
    if answer == QuitAnswer::Cancel {
      return false;
    }
  }
  true
}

#[cfg(desktop)]
fn wait_answer(app: &AppHandle, w: &tauri::WebviewWindow, rx: &std::sync::mpsc::Receiver<QuitAnswer>) -> QuitAnswer {
  use std::sync::mpsc::RecvTimeoutError;
  match rx.recv_timeout(QUIT_ANSWER_TIMEOUT) {
    Ok(QuitAnswer::Reveal) => {}
    Ok(a) => return a,
    Err(_) => {
      log::warn!("the window {} did not answer the quit confirmation; quitting anyway", w.label());
      return QuitAnswer::Ok;
    }
  }
  crate::tray::reveal(std::slice::from_ref(w));
  // 確かめの間は待ち続ける (使う人が読んでいる)。ウィンドウが無くなったら良いとみなす
  loop {
    match rx.recv_timeout(Duration::from_secs(1)) {
      Ok(QuitAnswer::Reveal) => {}
      Ok(a) => return a,
      Err(RecvTimeoutError::Timeout) if app.get_webview_window(w.label()).is_some() => {}
      Err(_) => return QuitAnswer::Ok,
    }
  }
}

/// 終了をやめた: 各ページに今の state を送り直させる
#[cfg(desktop)]
pub fn notify_quit_cancelled() {
  let q = quit_state().lock().unwrap();
  for channel in q.listeners.values() {
    let _ = channel.send(QuitMessage::Cancelled);
  }
}

#[tauri::command]
pub fn ui_quit_listen(webview: tauri::Webview, channel: tauri::ipc::Channel<QuitMessage>) -> Result<(), String> {
  let label = webview.label().to_owned();
  if !crate::data_folder::is_ui_label(&label) {
    return Err("the caller is not a window".into());
  }
  quit_state().lock().unwrap().listeners.insert(label, channel);
  Ok(())
}

#[tauri::command]
pub fn ui_quit_answer(webview: tauri::Webview, id: u64, answer: QuitAnswer) -> Result<(), String> {
  let q = quit_state().lock().unwrap();
  match &q.pending {
    Some((p, label, tx)) if *p == id && label == webview.label() => {
      let _ = tx.send(answer);
      Ok(())
    }
    // 終わった頼みへの遅い答え
    _ => Ok(()),
  }
}
