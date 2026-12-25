//! 暗号化した DB の接続 (change tauri-data-folder の design の Decision 2)。
//! 1 つの接続の文の順は、TS の実行役が前の文の決着を待ってから次を送ることで保つ。ここは接続ごとの Mutex で 1 つずつ実行する

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};

use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use rusqlite::types::Value as SqlValue;
use rusqlite::{Connection, OpenFlags};
use serde_json::{Map, Value};

use crate::crypto::hex;

/// 1 つの DB の組のファイルの末尾 (本体のファイルに足す)
pub const SIDE_SUFFIXES: [&str; 3] = ["-wal", "-shm", "-journal"];

#[derive(Debug)]
pub enum DbError {
  /// create で、本体のファイルが既にある
  Exists,
  /// 鍵が合わない (sqlcipher の DB として読めない)
  Key,
  /// `requireTransaction` なのにトランザクションの外にいる
  NotInTransaction,
  /// 閉じた接続、または知らない接続
  Closed,
  /// 値の形が違う
  Value(String),
  Sqlite(rusqlite::Error),
  Io(std::io::Error),
}

impl std::fmt::Display for DbError {
  fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
    match self {
      DbError::Exists => write!(f, "the database already exists"),
      DbError::Key => write!(f, "the database key does not match"),
      DbError::NotInTransaction => {
        write!(f, "the transaction has been rolled back by SQLite; the statement is not executed")
      }
      DbError::Closed => write!(f, "the connection is closed"),
      DbError::Value(m) => write!(f, "bad value: {m}"),
      DbError::Sqlite(e) => write!(f, "{e}"),
      DbError::Io(e) => write!(f, "{e}"),
    }
  }
}

impl std::error::Error for DbError {}

impl From<rusqlite::Error> for DbError {
  fn from(e: rusqlite::Error) -> Self {
    DbError::Sqlite(e)
  }
}

impl From<std::io::Error> for DbError {
  fn from(e: std::io::Error) -> Self {
    DbError::Io(e)
  }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OpenMode {
  /// 作る。本体のファイルが既にあれば失敗 (残りの組のファイルは先に消す)
  Create,
  /// 開く。本体のファイルが無ければ None
  Open,
  /// 開き、無ければ作る (中身の DB)
  OpenOrCreate,
}

struct Conn {
  path: PathBuf,
  owner: u64,
  inner: Mutex<Option<Connection>>,
}

#[derive(Default)]
struct State {
  conns: HashMap<u64, Arc<Conn>>,
  /// 開いているか、消している途中の本体のファイルの場所
  busy: HashSet<PathBuf>,
  next_id: u64,
}

/// プロセスの中の接続の一覧。同じ DB を 2 つ開かない (2 つ目は前の接続が閉じるまで待つ)
#[derive(Default)]
pub struct Dbs {
  state: Mutex<State>,
  freed: Condvar,
}

fn side_files(path: &Path) -> Vec<PathBuf> {
  SIDE_SUFFIXES
    .iter()
    .map(|s| {
      let mut p = path.as_os_str().to_owned();
      p.push(s);
      PathBuf::from(p)
    })
    .collect()
}

fn remove_if_exists(path: &Path) -> std::io::Result<()> {
  match std::fs::remove_file(path) {
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
    r => r,
  }
}

/// 本体と組のファイルを消す
pub fn remove_db_files(path: &Path) -> std::io::Result<()> {
  remove_if_exists(path)?;
  for p in side_files(path) {
    remove_if_exists(&p)?;
  }
  Ok(())
}

impl Dbs {
  pub fn new() -> Self {
    Self::default()
  }

  /// 場所が空くまで待ってから、使用中にする
  fn acquire(&self, path: &Path) -> std::sync::MutexGuard<'_, State> {
    let mut state = self.state.lock().unwrap();
    while state.busy.contains(path) {
      state = self.freed.wait(state).unwrap();
    }
    state.busy.insert(path.to_owned());
    state
  }

  fn release(&self, path: &Path) {
    self.state.lock().unwrap().busy.remove(path);
    self.freed.notify_all();
  }

  /// 開く。`owner` は本体のページの世代 (世代が終わると `close_owner` で閉じる)
  pub fn open(&self, path: &Path, key: &[u8], mode: OpenMode, owner: u64) -> Result<Option<u64>, DbError> {
    drop(self.acquire(path));
    match open_connection(path, key, mode) {
      Ok(Some(conn)) => {
        let mut state = self.state.lock().unwrap();
        state.next_id += 1;
        let id = state.next_id;
        state.conns.insert(
          id,
          Arc::new(Conn { path: path.to_owned(), owner, inner: Mutex::new(Some(conn)) }),
        );
        Ok(Some(id))
      }
      other => {
        self.release(path);
        other.map(|_| None)
      }
    }
  }

  fn get(&self, id: u64) -> Result<Arc<Conn>, DbError> {
    self.state.lock().unwrap().conns.get(&id).cloned().ok_or(DbError::Closed)
  }

  /// 文を実行して行を返す。`owner` が開いた接続でなければ断る
  pub fn all(&self, id: u64, owner: u64, sql: &str, values: &[Value], require_transaction: bool) -> Result<Vec<Value>, DbError> {
    let conn = self.get(id)?;
    if conn.owner != owner {
      return Err(DbError::Closed);
    }
    let guard = conn.inner.lock().unwrap();
    let c = guard.as_ref().ok_or(DbError::Closed)?;
    if require_transaction && c.is_autocommit() {
      return Err(DbError::NotInTransaction);
    }
    let params = values.iter().map(from_json).collect::<Result<Vec<_>, _>>()?;
    // 並べて渡した 2 つ目以降の文は実行しない (tsutil のほかの実装と同じ)。rusqlite は残りがあると断るので、1 つ目だけを渡す
    let mut stmt = c.prepare(first_statement(c, sql))?;
    let names: Vec<String> = stmt.column_names().into_iter().map(String::from).collect();
    let mut rows = stmt.query(rusqlite::params_from_iter(params))?;
    let mut out = Vec::new();
    while let Some(row) = rows.next()? {
      let mut obj = Map::new();
      for (i, name) in names.iter().enumerate() {
        obj.insert(name.clone(), to_json(row.get::<_, SqlValue>(i)?));
      }
      out.push(Value::Object(obj));
    }
    Ok(out)
  }

  /// 文を実行する (行を捨てる)
  pub fn run(&self, id: u64, owner: u64, sql: &str, values: &[Value], require_transaction: bool) -> Result<(), DbError> {
    self.all(id, owner, sql, values, require_transaction).map(|_| ())
  }

  /// 閉じる。閉じ終えてから返す (WAL を取り込み、`-wal` を消す)
  pub fn close(&self, id: u64, owner: u64) -> Result<(), DbError> {
    let conn = {
      let mut state = self.state.lock().unwrap();
      match state.conns.get(&id) {
        Some(c) if c.owner == owner => state.conns.remove(&id).unwrap(),
        _ => return Ok(()),
      }
    };
    self.close_conn(&conn)
  }

  fn close_conn(&self, conn: &Conn) -> Result<(), DbError> {
    let taken = conn.inner.lock().unwrap().take();
    let result = match taken {
      Some(c) => c.close().map_err(|(_, e)| DbError::Sqlite(e)),
      None => Ok(()),
    };
    self.release(&conn.path);
    result
  }

  /// 世代が終わった本体の接続をすべて閉じる
  pub fn close_owner(&self, owner: u64) {
    let conns: Vec<Arc<Conn>> = {
      let mut state = self.state.lock().unwrap();
      let ids: Vec<u64> = state.conns.iter().filter(|(_, c)| c.owner == owner).map(|(id, _)| *id).collect();
      ids.into_iter().filter_map(|id| state.conns.remove(&id)).collect()
    };
    for c in conns {
      if let Err(e) = self.close_conn(&c) {
        log::warn!("closing a database of an ended host: {e}");
      }
    }
  }

  /// 開いている接続があるか (データのフォルダを閉じるときに確かめる)
  pub fn has_open_under(&self, dir: &Path) -> bool {
    self.state.lock().unwrap().busy.iter().any(|p| p.starts_with(dir))
  }

  /// DB の組を消す。同じ DB の接続が閉じるまで待つ
  pub fn delete(&self, path: &Path) -> Result<(), DbError> {
    drop(self.acquire(path));
    let result = remove_db_files(path);
    self.release(path);
    Ok(result?)
  }

  /// 場所が使われていなければ、その間 `f` を呼ぶ (空のフォルダを消すとき)
  pub fn with_free<T>(&self, paths: &[PathBuf], f: impl FnOnce() -> T) -> T {
    {
      let mut state = self.state.lock().unwrap();
      while paths.iter().any(|p| state.busy.contains(p)) {
        state = self.freed.wait(state).unwrap();
      }
      for p in paths {
        state.busy.insert(p.clone());
      }
    }
    let r = f();
    {
      let mut state = self.state.lock().unwrap();
      for p in paths {
        state.busy.remove(p);
      }
    }
    self.freed.notify_all();
    r
  }
}

/// 最初の文だけの範囲。SQLite に解析させて、残りの始まりを決める (解析できなければ全体を返し、prepare に誤りを出させる)
fn first_statement<'a>(conn: &Connection, sql: &'a str) -> &'a str {
  use rusqlite::ffi;
  let Ok(len) = std::os::raw::c_int::try_from(sql.len()) else { return sql };
  let mut stmt: *mut ffi::sqlite3_stmt = std::ptr::null_mut();
  let mut tail: *const std::os::raw::c_char = std::ptr::null();
  // SAFETY: handle は開いた接続のもの。文の長さを渡すので、sql は NUL で終わらなくてよい。作った文はすぐに片付ける
  let rc = unsafe { ffi::sqlite3_prepare_v2(conn.handle(), sql.as_ptr().cast(), len, &mut stmt, &mut tail) };
  unsafe { ffi::sqlite3_finalize(stmt) };
  if rc != ffi::SQLITE_OK || tail.is_null() {
    return sql;
  }
  let offset = (tail as usize).saturating_sub(sql.as_ptr() as usize);
  if offset == 0 || offset > sql.len() || !sql.is_char_boundary(offset) { sql } else { &sql[..offset] }
}

/// 開いて鍵と設定を入れ、鍵が合うことを確かめる
fn open_connection(path: &Path, key: &[u8], mode: OpenMode) -> Result<Option<Connection>, DbError> {
  let exists = path.exists();
  match mode {
    OpenMode::Create if exists => return Err(DbError::Exists),
    OpenMode::Open if !exists => return Ok(None),
    _ => {}
  }
  if !exists {
    // 本体の無い残りの組のファイルは、前の DB のものなので消す
    for p in side_files(path) {
      remove_if_exists(&p)?;
    }
  }
  let flags = OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE | OpenFlags::SQLITE_OPEN_NO_MUTEX;
  let conn = Connection::open_with_flags(path, flags)?;
  configure(&conn, key, !exists)?;
  Ok(Some(conn))
}

/// 鍵と設定を入れる。新しい DB は、WAL にする前に `auto_vacuum` を INCREMENTAL にする:
/// WAL にすると DB の先頭を書くので、後から `PRAGMA auto_vacuum` を変えても効かない (中身の DB が消した分の場所を返せなくなる。
/// nomie のテストを Rust の DB で流して見つけた)。中身の DB 以外も INCREMENTAL になるが、`incremental_vacuum` を呼ばなければ振る舞いは変わらない
pub fn configure(conn: &Connection, key: &[u8], is_new: bool) -> Result<(), DbError> {
  conn.execute_batch(&format!("PRAGMA cipher_log_level = NONE; PRAGMA key = \"x'{}'\"; PRAGMA cipher_compatibility = 4;", hex(key)))?;
  match conn.query_row("SELECT count(*) FROM sqlite_master", [], |r| r.get::<_, i64>(0)) {
    Ok(_) => {}
    Err(rusqlite::Error::SqliteFailure(e, _)) if e.code == rusqlite::ErrorCode::NotADatabase => return Err(DbError::Key),
    Err(e) => return Err(e.into()),
  }
  if is_new {
    conn.execute_batch("PRAGMA auto_vacuum = INCREMENTAL;")?;
  }
  conn.pragma_update(None, "journal_mode", "WAL")?;
  conn.execute_batch("PRAGMA synchronous = FULL; PRAGMA temp_store = MEMORY; PRAGMA foreign_keys = ON;")?;
  Ok(())
}

/// TS から来た値 (`{"$int"}`・`{"$real"}`・`{"$bytes"}`・文字列・null) を SQLite の値にする
pub fn from_json(v: &Value) -> Result<SqlValue, DbError> {
  match v {
    Value::Null => Ok(SqlValue::Null),
    Value::String(s) => Ok(SqlValue::Text(s.clone())),
    Value::Object(o) if o.len() == 1 => {
      let (k, x) = o.iter().next().unwrap();
      match (k.as_str(), x) {
        ("$int", Value::String(s)) => s.parse::<i64>().map(SqlValue::Integer).map_err(|_| DbError::Value(format!("integer {s}"))),
        ("$real", Value::Number(n)) => n.as_f64().map(SqlValue::Real).ok_or_else(|| DbError::Value("real".into())),
        ("$real", Value::String(s)) => match s.as_str() {
          "Infinity" => Ok(SqlValue::Real(f64::INFINITY)),
          "-Infinity" => Ok(SqlValue::Real(f64::NEG_INFINITY)),
          "NaN" => Ok(SqlValue::Real(f64::NAN)),
          _ => Err(DbError::Value(format!("real {s}"))),
        },
        ("$bytes", Value::String(s)) => B64.decode(s).map(SqlValue::Blob).map_err(|_| DbError::Value("bytes".into())),
        _ => Err(DbError::Value(format!("tag {k}"))),
      }
    }
    other => Err(DbError::Value(format!("untagged {other}"))),
  }
}

/// SQLite の値を TS に返す形にする
pub fn to_json(v: SqlValue) -> Value {
  let tagged = |k: &str, x: Value| {
    let mut o = Map::new();
    o.insert(k.into(), x);
    Value::Object(o)
  };
  match v {
    SqlValue::Null => Value::Null,
    SqlValue::Text(s) => Value::String(s),
    SqlValue::Integer(i) => tagged("$int", Value::String(i.to_string())),
    SqlValue::Real(f) => tagged(
      "$real",
      if f.is_nan() {
        "NaN".into()
      } else if f == f64::INFINITY {
        "Infinity".into()
      } else if f == f64::NEG_INFINITY {
        "-Infinity".into()
      } else {
        serde_json::Number::from_f64(f).map(Value::Number).unwrap()
      },
    ),
    SqlValue::Blob(b) => tagged("$bytes", Value::String(B64.encode(b))),
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use serde_json::json;
  use std::time::Duration;

  const KEY: [u8; 32] = [9; 32];

  fn int(i: i64) -> Value {
    json!({ "$int": i.to_string() })
  }

  #[test]
  fn create_open_and_values() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("a.db");
    let dbs = Dbs::new();
    assert!(dbs.open(&path, &KEY, OpenMode::Open, 1).unwrap().is_none(), "無ければ None");
    let id = dbs.open(&path, &KEY, OpenMode::Create, 1).unwrap().unwrap();
    dbs.run(id, 1, "CREATE TABLE t (i, r, s, b, n)", &[], false).unwrap();
    let values = [
      json!({"$int": "9007199254740993"}),
      json!({"$real": 9007199254740992.0}),
      json!("é\u{0}x"),
      json!({"$bytes": B64.encode([0u8, 255])}),
      Value::Null,
    ];
    dbs.run(id, 1, "INSERT INTO t VALUES (?, ?, ?, ?, ?)", &values, false).unwrap();
    dbs.run(id, 1, "INSERT INTO t (r) VALUES (?), (?), (?)", &[json!({"$real": "Infinity"}), json!({"$real": "-Infinity"}), json!({"$real": 1.5})], false).unwrap();
    let rows = dbs.all(id, 1, "SELECT * FROM t ORDER BY rowid", &[], false).unwrap();
    assert_eq!(rows[0], json!({"i": {"$int": "9007199254740993"}, "r": {"$real": 9007199254740992.0}, "s": "é\u{0}x", "b": {"$bytes": "AP8="}, "n": null}));
    assert_eq!(rows[1]["r"], json!({"$real": "Infinity"}));
    assert_eq!(rows[2]["r"], json!({"$real": "-Infinity"}));
    dbs.close(id, 1).unwrap();
    assert!(matches!(dbs.open(&path, &KEY, OpenMode::Create, 1), Err(DbError::Exists)));
    // 閉じると WAL を取り込んで -wal が残らない
    assert!(!dir.path().join("a.db-wal").exists());
    // 先頭が平文の SQLite の印でない
    let head = std::fs::read(&path).unwrap();
    assert_ne!(&head[..15], b"SQLite format 3");
    // 鍵が違う
    assert!(matches!(dbs.open(&path, &[1; 32], OpenMode::Open, 1), Err(DbError::Key)));
    let id = dbs.open(&path, &KEY, OpenMode::Open, 1).unwrap().unwrap();
    assert_eq!(dbs.all(id, 1, "SELECT count(*) AS c FROM t", &[], false).unwrap()[0]["c"], int(4));
    dbs.close(id, 1).unwrap();
  }

  #[test]
  fn require_transaction_and_owner() {
    let dir = tempfile::tempdir().unwrap();
    let dbs = Dbs::new();
    let id = dbs.open(&dir.path().join("a.db"), &KEY, OpenMode::Create, 1).unwrap().unwrap();
    assert!(matches!(dbs.run(id, 1, "SELECT 1", &[], true), Err(DbError::NotInTransaction)));
    dbs.run(id, 1, "BEGIN", &[], false).unwrap();
    dbs.run(id, 1, "SELECT 1", &[], true).unwrap();
    dbs.run(id, 1, "COMMIT", &[], false).unwrap();
    assert!(matches!(dbs.run(id, 2, "SELECT 1", &[], false), Err(DbError::Closed)), "ほかの世代は使えない");
    dbs.close_owner(1);
    assert!(matches!(dbs.run(id, 1, "SELECT 1", &[], false), Err(DbError::Closed)));
  }

  #[test]
  fn second_open_and_delete_wait_for_close() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("a.db");
    let dbs = Arc::new(Dbs::new());
    let id = dbs.open(&path, &KEY, OpenMode::Create, 1).unwrap().unwrap();
    let (tx, rx) = std::sync::mpsc::channel();
    let d2 = dbs.clone();
    let p2 = path.clone();
    std::thread::spawn(move || {
      d2.delete(&p2).unwrap();
      tx.send(()).unwrap();
    });
    assert!(rx.recv_timeout(Duration::from_millis(200)).is_err(), "開いている間は消さない");
    dbs.close(id, 1).unwrap();
    rx.recv_timeout(Duration::from_secs(5)).unwrap();
    assert!(!path.exists());
  }

  #[test]
  fn new_databases_can_return_space() {
    let dir = tempfile::tempdir().unwrap();
    let dbs = Dbs::new();
    let id = dbs.open(&dir.path().join("a.db"), &KEY, OpenMode::Create, 1).unwrap().unwrap();
    dbs.run(id, 1, "CREATE TABLE t (v)", &[], false).unwrap();
    assert_eq!(dbs.all(id, 1, "PRAGMA auto_vacuum", &[], false).unwrap()[0]["auto_vacuum"], int(2));
    dbs.close(id, 1).unwrap();
  }

  #[test]
  fn create_removes_leftover_side_files() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("a.db");
    std::fs::write(dir.path().join("a.db-journal"), b"old").unwrap();
    let dbs = Dbs::new();
    let id = dbs.open(&path, &KEY, OpenMode::Create, 1).unwrap().unwrap();
    assert!(!dir.path().join("a.db-journal").exists());
    dbs.close(id, 1).unwrap();
  }
}

