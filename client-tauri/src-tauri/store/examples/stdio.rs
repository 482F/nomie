//! テスト用: 暗号化した DB の口 (`Dbs`) を標準入出力の JSON の行で呼ぶ。
//! nomie と tsutil のテストを Node から Rust の DB (sqlcipher の SQLite) で流すために使う (change tauri-data-folder の tasks 2.2・2.6)。
//! 依頼: `{"id":1,"op":"open","path":"…","key":"<16 進>","mode":"create|open|openOrCreate"}`・`all`・`run` (`conn`・`sql`・`values`・`requireTransaction`)・`close` (`conn`)・`delete` (`path`)。
//! 応答: `{"id":1,"ok":…}` か `{"id":1,"error":{"code":"…","message":"…"}}`。依頼ごとに thread で処理する (2 つ目の open が前の close を待てるように)

use std::io::{BufRead, Write};
use std::path::PathBuf;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use nomie_store::db::{DbError, Dbs, OpenMode};
use serde_json::{Value, json};

const OWNER: u64 = 1;

fn decode_hex(s: &str) -> Vec<u8> {
  (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}

pub fn error_code(e: &DbError) -> &'static str {
  match e {
    DbError::Exists => "exists",
    DbError::Key => "key",
    DbError::NotInTransaction => "not-in-transaction",
    DbError::Closed => "closed",
    DbError::Value(_) => "value",
    DbError::Sqlite(_) => "sqlite",
    DbError::Io(_) => "io",
  }
}

/// テストは node:sqlite と同じく、同じファイルを同時に 2 つ開くことがある (DB のファイルを直接読む)。
/// アプリの「同じ DB を 2 つ開かない」(`Dbs` の待ち) はここでは使わず、接続ごとに別の `Dbs` に開く
#[derive(Default)]
struct Conns {
  next: AtomicU64,
  map: Mutex<HashMap<u64, (Arc<Dbs>, u64)>>,
}

impl Conns {
  fn get(&self, id: u64) -> Result<(Arc<Dbs>, u64), DbError> {
    self.map.lock().unwrap().get(&id).cloned().ok_or(DbError::Closed)
  }
}

fn handle(conns: &Conns, req: &Value) -> Result<Value, DbError> {
  let conn = || req["conn"].as_u64().unwrap_or(0);
  let values = || req["values"].as_array().cloned().unwrap_or_default();
  let sql = || req["sql"].as_str().unwrap_or("").to_owned();
  let tx = || req["requireTransaction"].as_bool().unwrap_or(false);
  match req["op"].as_str().unwrap_or("") {
    "open" => {
      let mode = match req["mode"].as_str() {
        Some("create") => OpenMode::Create,
        Some("open") => OpenMode::Open,
        _ => OpenMode::OpenOrCreate,
      };
      let key = decode_hex(req["key"].as_str().unwrap_or(""));
      let dbs = Arc::new(Dbs::new());
      match dbs.open(&PathBuf::from(req["path"].as_str().unwrap_or("")), &key, mode, OWNER)? {
        None => Ok(Value::Null),
        Some(inner) => {
          let id = conns.next.fetch_add(1, Ordering::SeqCst) + 1;
          conns.map.lock().unwrap().insert(id, (dbs, inner));
          Ok(json!(id))
        }
      }
    }
    "all" => {
      let (dbs, c) = conns.get(conn())?;
      Ok(Value::Array(dbs.all(c, OWNER, &sql(), &values(), tx())?))
    }
    "run" => {
      let (dbs, c) = conns.get(conn())?;
      dbs.run(c, OWNER, &sql(), &values(), tx()).map(|_| Value::Null)
    }
    "close" => {
      let entry = conns.map.lock().unwrap().remove(&conn());
      match entry {
        Some((dbs, c)) => dbs.close(c, OWNER).map(|_| Value::Null),
        None => Ok(Value::Null),
      }
    }
    "delete" => nomie_store::db::remove_db_files(&PathBuf::from(req["path"].as_str().unwrap_or("")))
      .map(|_| Value::Null)
      .map_err(DbError::Io),
    op => Err(DbError::Value(format!("unknown op {op}"))),
  }
}

fn main() {
  let conns = Arc::new(Conns::default());
  let out = Arc::new(Mutex::new(std::io::stdout()));
  let mut threads = Vec::new();
  for line in std::io::stdin().lock().lines() {
    let Ok(line) = line else { break };
    let req: Value = match serde_json::from_str(&line) {
      Ok(v) => v,
      Err(e) => {
        eprintln!("bad request: {e}");
        continue;
      }
    };
    let (conns, out) = (conns.clone(), out.clone());
    threads.push(std::thread::spawn(move || {
      let res = match handle(&conns, &req) {
        Ok(v) => json!({ "id": req["id"], "ok": v }),
        Err(e) => json!({ "id": req["id"], "error": { "code": error_code(&e), "message": e.to_string() } }),
      };
      let mut o = out.lock().unwrap();
      writeln!(o, "{res}").unwrap();
      o.flush().unwrap();
    }));
  }
  for t in threads {
    let _ = t.join();
  }
}
