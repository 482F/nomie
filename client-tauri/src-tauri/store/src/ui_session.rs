//! 画面のタブを次の起動に残す (change tab-shell の Decision 6)。Tauri に依らない部分: ファイルの暗号化と、ウィンドウとフォルダの結び付きの表。
//! - ファイルはこの端末のアプリのデータの `ui-sessions/<HMAC(端末の秘密, フォルダの id)>`。中身はウィンドウの state (ページの JSON の文字列) の並びを、
//!   DB の鍵から導いた鍵で封じたもの。場所も URL も読める形では残らない
//! - 表は、正規化した場所 (写したフォルダを見分ける) ごとに、そのフォルダに結び付いたウィンドウと state を持つ

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use crate::crypto::{self, Key};

/// state の上限 (バイト)
pub const MAX_STATE_BYTES: usize = 64 * 1024;
const AAD: &[u8] = b"nomie ui session v1";

/// 1 つのフォルダの、タブを残すファイル
pub struct SessionFile {
  pub path: PathBuf,
  key: Key,
}

impl SessionFile {
  pub fn new(dir: &Path, device_secret: &[u8], folder_id: &str, db_key: &[u8]) -> Self {
    SessionFile { path: dir.join(crypto::ui_session_file_name(device_secret, folder_id)), key: crypto::ui_session_key(db_key) }
  }

  /// 残した state の並み。無い・読めない・解けないファイルは消して空を返す
  pub fn read(&self) -> Vec<String> {
    let Ok(bytes) = std::fs::read(&self.path) else { return Vec::new() };
    let states = crypto::open_sealed(&self.key, &bytes, AAD)
      .ok()
      .and_then(|plain| serde_json::from_slice::<Vec<String>>(&plain).ok());
    match states {
      Some(s) => s,
      None => {
        log::warn!("the saved tabs could not be read and are dropped");
        let _ = std::fs::remove_file(&self.path);
        Vec::new()
      }
    }
  }

  /// state の並びを書く (一時ファイルに書いてから置き換える。一時ファイルの名前に乱数を入れる)。空なら消す
  pub fn write(&self, states: &[String]) -> std::io::Result<()> {
    if states.is_empty() {
      return match std::fs::remove_file(&self.path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
      };
    }
    let plain = serde_json::to_vec(states).expect("json");
    let sealed = crypto::seal(&self.key, &plain, AAD).map_err(std::io::Error::other)?;
    if let Some(dir) = self.path.parent() {
      std::fs::create_dir_all(dir)?;
    }
    let suffix = crypto::hex(&crypto::random_bytes::<8>().map_err(std::io::Error::other)?);
    let mut tmp = self.path.as_os_str().to_owned();
    tmp.push(format!(".{suffix}.tmp"));
    let tmp = PathBuf::from(tmp);
    {
      use std::io::Write;
      let mut f = std::fs::File::create(&tmp)?;
      f.write_all(&sealed)?;
      f.sync_all()?;
    }
    std::fs::rename(&tmp, &self.path)
  }
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Bind {
  /// 本体につながっている
  Bound,
  /// 本体が終わり、同じフォルダを開き直すのを待っている
  Parked,
}

struct Win {
  label: String,
  state: Option<String>,
  token: u64,
  seq: u64,
  bind: Bind,
}

struct Table {
  /// 端末の秘密を読めない起動では None (読まず書かない)
  file: Option<Arc<SessionFile>>,
  wins: Vec<Win>,
}

/// 書く依頼: そのファイルに、この state の並びを書く
pub struct Write {
  pub file: Arc<SessionFile>,
  pub states: Vec<String>,
}

#[derive(Debug, PartialEq)]
pub enum SaveError {
  /// そのウィンドウはどのフォルダにも結び付いていない (閉じた・離れた後)
  NotBound,
  /// 古いページか、順の崩れた保存
  Stale,
  TooLarge,
}

#[derive(Default)]
pub struct Sessions {
  tables: HashMap<PathBuf, Table>,
  next_token: u64,
  quitting: bool,
}

/// `bind` の結果
#[derive(Default)]
pub struct BindOutcome {
  /// 戻したが、まだウィンドウの無い state (PC は、これごとにウィンドウを作って `bind_with_state` する)
  pub extra: Vec<String>,
  pub writes: Vec<Write>,
}

impl Sessions {
  fn find(&self, label: &str) -> Option<&PathBuf> {
    self.tables.iter().find(|(_, t)| t.wins.iter().any(|w| w.label == label)).map(|(c, _)| c)
  }

  fn write_of(table: &Table) -> Option<Write> {
    table.file.as_ref().map(|file| Write { file: file.clone(), states: table.wins.iter().filter_map(|w| w.state.clone()).collect() })
  }

  /// ウィンドウがフォルダに結び付いた (フォルダを開いた・作った)。
  /// そのフォルダに結び付いたウィンドウがほかに無ければ、ファイルを読み直して戻す (1 つ目をこのウィンドウに、残りは `extra`)。
  /// `file` はファイルを作る口 (端末の秘密を読めなければ None)。読む前に、書き込みの列を待っておくこと
  pub fn bind(&mut self, canon: &Path, label: &str, file: impl FnOnce() -> Option<SessionFile>) -> BindOutcome {
    let mut out = BindOutcome::default();
    if let Some(other) = self.find(label).cloned() {
      if other != canon {
        out.writes.extend(self.leave(label));
      }
    }
    if let Some(table) = self.tables.get_mut(canon) {
      if let Some(w) = table.wins.iter_mut().find(|w| w.label == label) {
        // 本体を開き直した: 自分の state のまま
        w.bind = Bind::Bound;
      } else {
        table.wins.push(Win { label: label.to_owned(), state: None, token: 0, seq: 0, bind: Bind::Bound });
      }
      return out;
    }
    let file = file().map(Arc::new);
    let mut states = file.as_ref().map(|f| f.read()).unwrap_or_default().into_iter();
    let first = states.next();
    out.extra = states.collect();
    self.tables.insert(
      canon.to_owned(),
      Table { file, wins: vec![Win { label: label.to_owned(), state: first, token: 0, seq: 0, bind: Bind::Bound }] },
    );
    out
  }

  /// 開いているフォルダに、戻した state を持つウィンドウを足す (`bind` の `extra`)
  pub fn bind_with_state(&mut self, canon: &Path, label: &str, state: Option<String>) {
    if let Some(table) = self.tables.get_mut(canon) {
      table.wins.push(Win { label: label.to_owned(), state, token: 0, seq: 0, bind: Bind::Bound });
    }
  }

  /// 本体が終わった。ウィンドウは同じフォルダを開き直すのを待つ
  pub fn park(&mut self, label: &str) {
    if let Some(c) = self.find(label).cloned() {
      if let Some(w) = self.tables.get_mut(&c).and_then(|t| t.wins.iter_mut().find(|w| w.label == label)) {
        w.bind = Bind::Parked;
      }
    }
  }

  /// ウィンドウが閉じたかフォルダを離れた。ほかの結び付いたウィンドウがあれば表から外して書く。
  /// 最後のウィンドウなら、ファイルに残したまま表を捨てる。アプリを終える途中なら何もしない
  pub fn leave(&mut self, label: &str) -> Option<Write> {
    if self.quitting {
      return None;
    }
    let canon = self.find(label)?.clone();
    let table = self.tables.get_mut(&canon)?;
    if table.wins.len() > 1 {
      table.wins.retain(|w| w.label != label);
      Self::write_of(table)
    } else {
      self.tables.remove(&canon);
      None
    }
  }

  /// ページの読み込み: 新しい token と、このウィンドウの state
  pub fn load(&mut self, label: &str) -> (u64, Option<String>) {
    self.next_token += 1;
    let token = self.next_token;
    let Some(c) = self.find(label).cloned() else { return (token, None) };
    let w = self.tables.get_mut(&c).and_then(|t| t.wins.iter_mut().find(|w| w.label == label)).expect("found");
    w.token = token;
    w.seq = 0;
    (token, w.state.clone())
  }

  /// ページの保存。今の token で、受けた中で最大の seq だけを採る
  pub fn save(&mut self, label: &str, token: u64, seq: u64, state: String) -> Result<Option<Write>, SaveError> {
    if state.len() > MAX_STATE_BYTES {
      return Err(SaveError::TooLarge);
    }
    let c = self.find(label).cloned().ok_or(SaveError::NotBound)?;
    if self.quitting {
      return Ok(None);
    }
    let table = self.tables.get_mut(&c).expect("found");
    let w = table.wins.iter_mut().find(|w| w.label == label).expect("found");
    if w.token != token || seq <= w.seq {
      return Err(SaveError::Stale);
    }
    w.seq = seq;
    w.state = Some(state);
    Ok(Self::write_of(table))
  }

  /// アプリを終える途中にする (保存を止め、閉じたウィンドウを外さない)。やめたら `cancel_quit`
  pub fn begin_quit(&mut self) {
    self.quitting = true;
  }

  pub fn cancel_quit(&mut self) {
    self.quitting = false;
  }

  #[cfg(test)]
  fn labels(&self, canon: &Path) -> Vec<(String, Option<String>, Bind)> {
    self.tables.get(canon).map(|t| t.wins.iter().map(|w| (w.label.clone(), w.state.clone(), w.bind)).collect()).unwrap_or_default()
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn file(dir: &Path) -> SessionFile {
    SessionFile::new(dir, &[7u8; 32], "folder-id", &[9u8; 32])
  }

  fn apply(w: Option<Write>) {
    if let Some(w) = w {
      w.file.write(&w.states).unwrap();
    }
  }

  fn open(s: &mut Sessions, dir: &Path, canon: &str, label: &str) -> BindOutcome {
    let d = dir.to_owned();
    s.bind(Path::new(canon), label, move || Some(file(&d)))
  }

  fn saved(s: &mut Sessions, label: &str, state: &str) {
    let (token, _) = s.load(label);
    apply(s.save(label, token, 1, state.into()).unwrap());
  }

  #[test]
  fn encrypts_and_hides_the_urls() {
    let dir = tempfile::tempdir().unwrap();
    let f = file(dir.path());
    f.write(&["{\"tabs\":[{\"path\":\"/w/relay.example/secret-ws/chat/timeline\"}]}".into()]).unwrap();
    let name = f.path.file_name().unwrap().to_string_lossy().to_string();
    assert!(!name.contains("folder-id"));
    let bytes = std::fs::read(&f.path).unwrap();
    assert!(!String::from_utf8_lossy(&bytes).contains("secret-ws"), "URL が読める形で入らない");
    assert_eq!(f.read().len(), 1);
    // 違う鍵では読めず、消す
    let other = SessionFile { path: f.path.clone(), key: crypto::ui_session_key(&[1u8; 32]) };
    assert!(other.read().is_empty());
    assert!(!f.path.exists(), "解けないファイルは消す");
  }

  #[test]
  fn close_and_reopen_restores_all_windows_and_drops_a_window_closed_while_others_remain() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = Sessions::default();
    open(&mut s, dir.path(), "/a", "ui-1");
    s.bind_with_state(Path::new("/a"), "ui-2", None);
    s.bind_with_state(Path::new("/a"), "ui-3", None);
    saved(&mut s, "ui-1", "one");
    saved(&mut s, "ui-2", "two");
    saved(&mut s, "ui-3", "three");
    // ほかが開いているうちに閉じた ui-2 は外す
    apply(s.leave("ui-2"));
    // 落ちた (表はそのまま) → 新しいプロセスで開き直す
    let mut s2 = Sessions::default();
    let out = open(&mut s2, dir.path(), "/a", "ui-9");
    assert_eq!(s2.load("ui-9").1.as_deref(), Some("one"));
    assert_eq!(out.extra, vec!["three".to_string()]);
  }

  #[test]
  fn the_last_window_keeps_its_tabs() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = Sessions::default();
    open(&mut s, dir.path(), "/a", "ui-1");
    s.bind_with_state(Path::new("/a"), "ui-2", None);
    saved(&mut s, "ui-1", "one");
    saved(&mut s, "ui-2", "two");
    apply(s.leave("ui-1"));
    apply(s.leave("ui-2"));
    let out = open(&mut s, dir.path(), "/a", "ui-5");
    assert_eq!(s.load("ui-5").1.as_deref(), Some("two"));
    assert!(out.extra.is_empty());
  }

  #[test]
  fn reopening_the_host_adds_no_window_and_keeps_each_state() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = Sessions::default();
    open(&mut s, dir.path(), "/a", "ui-1");
    s.bind_with_state(Path::new("/a"), "ui-2", None);
    saved(&mut s, "ui-1", "one");
    saved(&mut s, "ui-2", "two");
    s.park("ui-1");
    s.park("ui-2");
    let out = open(&mut s, dir.path(), "/a", "ui-2");
    assert!(out.extra.is_empty(), "ウィンドウを足さない");
    assert_eq!(s.load("ui-2").1.as_deref(), Some("two"));
    assert_eq!(s.labels(Path::new("/a")).len(), 2);
  }

  #[test]
  fn a_window_closed_while_the_host_has_ended_is_dropped() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = Sessions::default();
    open(&mut s, dir.path(), "/a", "ui-1");
    s.bind_with_state(Path::new("/a"), "ui-2", None);
    saved(&mut s, "ui-1", "one");
    saved(&mut s, "ui-2", "two");
    s.park("ui-1");
    s.park("ui-2");
    apply(s.leave("ui-1"));
    open(&mut s, dir.path(), "/a", "ui-2");
    apply(s.leave("ui-2"));
    let out = open(&mut Sessions::default(), dir.path(), "/a", "ui-7");
    assert!(out.extra.is_empty(), "閉じた ui-1 は戻らない");
  }

  #[test]
  fn moving_to_another_folder_keeps_the_last_window_of_the_first_folder() {
    let dir = tempfile::tempdir().unwrap();
    let dir_b = tempfile::tempdir().unwrap();
    let mut s = Sessions::default();
    open(&mut s, dir.path(), "/a", "ui-1");
    saved(&mut s, "ui-1", "a-tabs");
    s.park("ui-1");
    // 選ぶ画面から B を開く
    let db = dir_b.path().to_owned();
    s.bind(Path::new("/b"), "ui-1", move || Some(SessionFile::new(&db, &[7u8; 32], "folder-b", &[8u8; 32])));
    saved(&mut s, "ui-1", "b-tabs");
    // 後で A を別のウィンドウで開く
    open(&mut s, dir.path(), "/a", "ui-3");
    assert_eq!(s.load("ui-3").1.as_deref(), Some("a-tabs"), "B のタブは混ざらない");
  }

  #[test]
  fn added_windows_start_empty() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = Sessions::default();
    open(&mut s, dir.path(), "/a", "ui-1");
    saved(&mut s, "ui-1", "one");
    let out = open(&mut s, dir.path(), "/a", "ui-2");
    assert!(out.extra.is_empty());
    assert_eq!(s.load("ui-2").1, None);
  }

  #[test]
  fn refuses_saves_from_unbound_windows_and_out_of_order_saves() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = Sessions::default();
    open(&mut s, dir.path(), "/a", "ui-1");
    s.bind_with_state(Path::new("/a"), "ui-2", None);
    let (token, _) = s.load("ui-1");
    apply(s.save("ui-1", token, 2, "later".into()).unwrap());
    assert_eq!(s.save("ui-1", token, 1, "earlier".into()).err(), Some(SaveError::Stale));
    assert_eq!(s.save("ui-1", token + 99, 3, "old page".into()).err(), Some(SaveError::Stale));
    apply(s.leave("ui-2"));
    assert_eq!(s.save("ui-2", 0, 1, "x".into()).err(), Some(SaveError::NotBound));
    assert_eq!(s.save("ui-1", token, 4, "x".repeat(MAX_STATE_BYTES + 1)).err(), Some(SaveError::TooLarge));
  }

  #[test]
  fn quitting_keeps_every_window() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = Sessions::default();
    open(&mut s, dir.path(), "/a", "ui-1");
    s.bind_with_state(Path::new("/a"), "ui-2", None);
    saved(&mut s, "ui-1", "one");
    saved(&mut s, "ui-2", "two");
    s.begin_quit();
    assert!(s.leave("ui-1").is_none());
    assert!(s.leave("ui-2").is_none());
    let out = open(&mut Sessions::default(), dir.path(), "/a", "ui-8");
    assert_eq!(out.extra, vec!["two".to_string()]);
  }

  #[test]
  fn copies_opened_at_the_same_time_do_not_mix_in_the_process() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = Sessions::default();
    open(&mut s, dir.path(), "/a", "ui-1");
    open(&mut s, dir.path(), "/a-copy", "ui-2");
    assert_eq!(s.labels(Path::new("/a")).len(), 1);
    assert_eq!(s.labels(Path::new("/a-copy")).len(), 1);
  }

  #[test]
  fn without_the_device_secret_nothing_is_read_or_written() {
    let mut s = Sessions::default();
    s.bind(Path::new("/a"), "ui-1", || None);
    let (token, _) = s.load("ui-1");
    assert!(s.save("ui-1", token, 1, "x".into()).unwrap().is_none());
  }
}
