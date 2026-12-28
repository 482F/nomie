//! ユーザーのプラグインの写しの置き場所 (change tauri-user-plugins)。
//! データのフォルダの直下の暗号化した DB (`plugins.db`、鍵はワークスペースの DB と同じ) に、パスごとにファイルの中身を置く。
//! 写しはプラグインの本体のコードなので、フォルダの DB と同じく暗号化して、外から書き換えられないようにする
//! (平文で置くと、データのフォルダに書ける人が、開いたデータを読むコードを差し込める)。
//! 中の形 (版・記録・本体の結果) は TS の `client-core/src/user-plugin/shelf.ts` が決め、ここはパスとバイト列だけを持つ

use std::path::Path;
use std::sync::Mutex;

use rusqlite::{Connection, OpenFlags, OptionalExtension};

use crate::db::{DbError, configure};

/// 置き場所の DB のファイル名 (データのフォルダの直下)
pub const SHELF_FILE: &str = "plugins.db";

/// パスの区間の長さの上限
const MAX_SEGMENT: usize = 128;
/// パスの区間の数の上限
const MAX_DEPTH: usize = 8;

/// パスの誤り (区間が空・`.`・`..`・使えない文字・長すぎる)
#[derive(Debug)]
pub struct BadPath;

impl std::fmt::Display for BadPath {
  fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
    write!(f, "bad shelf path")
  }
}

impl std::error::Error for BadPath {}

/// パスの区間の配列を、`/` でつないだ鍵にする。区間は英数字と `.`・`_`・`-` だけで、`.` と `..` は断る (空の配列は根)
pub fn path_key(path: &[String]) -> Result<String, BadPath> {
  if path.len() > MAX_DEPTH {
    return Err(BadPath);
  }
  for s in path {
    let ok = !s.is_empty()
      && s.len() <= MAX_SEGMENT
      && s != "."
      && s != ".."
      && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'_' || b == b'-');
    if !ok {
      return Err(BadPath);
    }
  }
  Ok(path.join("/"))
}

/// 開いた置き場所。1 つの接続を Mutex で 1 つずつ使う
pub struct Shelf {
  conn: Mutex<Connection>,
}

impl Shelf {
  /// データのフォルダの直下の置き場所を開く (無ければ作る)
  pub fn open(root: &Path, key: &[u8]) -> Result<Shelf, DbError> {
    let path = root.join(SHELF_FILE);
    let is_new = !path.exists();
    let flags = OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let conn = Connection::open_with_flags(&path, flags)?;
    configure(&conn, key, is_new)?;
    conn.execute_batch("CREATE TABLE IF NOT EXISTS shelf_files (path TEXT PRIMARY KEY NOT NULL, data BLOB NOT NULL) STRICT;")?;
    Ok(Shelf { conn: Mutex::new(conn) })
  }

  /// フォルダの直下の名前 (ファイルとフォルダ)。名前の順。フォルダが無ければ空
  pub fn list(&self, dir: &str) -> Result<Vec<String>, DbError> {
    let conn = self.conn.lock().unwrap();
    let prefix = if dir.is_empty() { String::new() } else { format!("{dir}/") };
    let mut stmt = conn.prepare("SELECT path FROM shelf_files WHERE substr(path, 1, ?1) = ?2 ORDER BY path")?;
    let rows = stmt.query_map(rusqlite::params![prefix.len() as i64, prefix], |r| r.get::<_, String>(0))?;
    let mut names: Vec<String> = Vec::new();
    for row in rows {
      let path = row?;
      let rest = &path[prefix.len()..];
      let name = rest.split('/').next().unwrap_or(rest);
      if !name.is_empty() && names.last().map(String::as_str) != Some(name) {
        names.push(name.to_owned());
      }
    }
    names.sort();
    names.dedup();
    Ok(names)
  }

  /// ファイルの中身。無ければ None
  pub fn read(&self, path: &str) -> Result<Option<Vec<u8>>, DbError> {
    let conn = self.conn.lock().unwrap();
    Ok(conn.query_row("SELECT data FROM shelf_files WHERE path = ?1", [path], |r| r.get(0)).optional()?)
  }

  /// ファイルを書く (あれば中身を置き換える)。そのパスか、その下にファイルがあるフォルダと重なるパスは断る
  pub fn write(&self, path: &str, data: &[u8]) -> Result<(), DbError> {
    if path.is_empty() {
      return Err(DbError::Value("cannot write the root".into()));
    }
    let mut conn = self.conn.lock().unwrap();
    let tx = conn.transaction()?;
    let below = format!("{path}/");
    let has_below: bool = tx.query_row(
      "SELECT EXISTS (SELECT 1 FROM shelf_files WHERE substr(path, 1, ?1) = ?2)",
      rusqlite::params![below.len() as i64, below],
      |r| r.get(0),
    )?;
    // 途中の区間がファイルになっていないか
    let segments: Vec<&str> = path.split('/').collect();
    let mut is_under_file = false;
    for i in 1..segments.len() {
      let parent = segments[..i].join("/");
      is_under_file |= tx.query_row("SELECT EXISTS (SELECT 1 FROM shelf_files WHERE path = ?1)", [&parent], |r| r.get::<_, bool>(0))?;
    }
    if has_below || is_under_file {
      return Err(DbError::Value("the path overlaps a folder or a file".into()));
    }
    tx.execute("INSERT INTO shelf_files (path, data) VALUES (?1, ?2) ON CONFLICT (path) DO UPDATE SET data = excluded.data", rusqlite::params![path, data])?;
    tx.commit()?;
    Ok(())
  }

  /// フォルダかファイルを消す (中身ごと)。無ければ何もしない。根 (空のパス) はすべてを消す
  pub fn remove(&self, path: &str) -> Result<(), DbError> {
    let conn = self.conn.lock().unwrap();
    if path.is_empty() {
      conn.execute("DELETE FROM shelf_files", [])?;
      return Ok(());
    }
    let below = format!("{path}/");
    conn.execute(
      "DELETE FROM shelf_files WHERE path = ?1 OR substr(path, 1, ?2) = ?3",
      rusqlite::params![path, below.len() as i64, below],
    )?;
    Ok(())
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn seg(s: &[&str]) -> Vec<String> {
    s.iter().map(|x| x.to_string()).collect()
  }

  #[test]
  fn path_keys() {
    assert_eq!(path_key(&[]).unwrap(), "");
    assert_eq!(path_key(&seg(&["f482.music", "abc", "core.js"])).unwrap(), "f482.music/abc/core.js");
    for bad in [&[""][..], &["."], &[".."], &["a/b"], &["a\\b"], &["a b"], &["é"], &["a", ".."]] {
      assert!(path_key(&seg(bad)).is_err(), "{bad:?}");
    }
    assert!(path_key(&seg(&["a"; 9])).is_err());
    assert!(path_key(&[String::from_utf8(vec![b'a'; 129]).unwrap()]).is_err());
  }

  #[test]
  fn files_and_folders() {
    let dir = tempfile::tempdir().unwrap();
    let key = [7u8; 32];
    let shelf = Shelf::open(dir.path(), &key).unwrap();
    assert!(shelf.list("").unwrap().is_empty());
    shelf.write("a.b/v1/core.js", b"core").unwrap();
    shelf.write("a.b/v1/nomie-plugin.json", b"{}").unwrap();
    shelf.write("a.b/current.json", b"rec").unwrap();
    shelf.write("a_b/current.json", b"other").unwrap();
    assert_eq!(shelf.list("").unwrap(), vec!["a.b", "a_b"]);
    assert_eq!(shelf.list("a.b").unwrap(), vec!["current.json", "v1"]);
    assert_eq!(shelf.list("a.b/v1").unwrap(), vec!["core.js", "nomie-plugin.json"]);
    assert!(shelf.list("none").unwrap().is_empty());
    assert_eq!(shelf.read("a.b/v1/core.js").unwrap().unwrap(), b"core");
    assert!(shelf.read("a.b/v1").unwrap().is_none());
    shelf.write("a.b/current.json", b"rec2").unwrap();
    assert_eq!(shelf.read("a.b/current.json").unwrap().unwrap(), b"rec2");
    // ファイルの下にも、フォルダの上にも書かない
    assert!(shelf.write("a.b/current.json/x", b"").is_err());
    assert!(shelf.write("a.b/v1", b"").is_err());
    // `_` は LIKE の文字ではなく、そのまま比べる
    shelf.remove("a_b").unwrap();
    assert_eq!(shelf.list("").unwrap(), vec!["a.b"]);
    shelf.remove("a.b/v1").unwrap();
    assert_eq!(shelf.list("a.b").unwrap(), vec!["current.json"]);
    shelf.remove("missing").unwrap();
    drop(shelf);
    // 鍵が合えば開き直せ、違えば開けない
    let again = Shelf::open(dir.path(), &key).unwrap();
    assert_eq!(again.read("a.b/current.json").unwrap().unwrap(), b"rec2");
    drop(again);
    assert!(matches!(Shelf::open(dir.path(), &[8u8; 32]), Err(DbError::Key)));
    // 中身は平文で残らない
    let raw = std::fs::read(dir.path().join(SHELF_FILE)).unwrap();
    assert!(!raw.windows(4).any(|w| w == b"rec2"));
  }
}
