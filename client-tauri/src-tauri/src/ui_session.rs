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
#[allow(dead_code, reason = "トレイの「終了」(別の作業 claude-duet/tray) が呼ぶ。入るまで呼び元が無い")]
pub fn begin_quit() {
  sessions().lock().unwrap().begin_quit();
}

#[allow(dead_code, reason = "トレイの「終了」(別の作業 claude-duet/tray) が呼ぶ。入るまで呼び元が無い")]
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
