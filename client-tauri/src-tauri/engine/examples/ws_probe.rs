//! WebSocket の接続を本体の polyfill で試す (中継サーバにつながらないときの切り分け)。
//! 使い方: `cargo run -p nomie-engine --example ws_probe -- ws://<host>:<port>`
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use nomie_engine::{Backend, CallError, Engine};
use serde_json::Value;

struct Probe(Mutex<mpsc::Sender<String>>);

impl Backend for Probe {
  fn call(&self, _cmd: &str, _args: Value) -> Result<Value, CallError> {
    Err(CallError::new("unknown", "no commands"))
  }
  fn post(&self, message: String) {
    let _ = self.0.lock().unwrap().send(message);
  }
  fn ended(&self, error: Option<String>) {
    let _ = self.0.lock().unwrap().send(format!("ended {error:?}"));
  }
  fn log(&self, level: &str, message: &str) {
    println!("[js {level}] {message}");
  }
}

fn main() {
  let url = std::env::args().nth(1).expect("url");
  let script = format!(
    r#"(async () => {{
const k = await crypto.subtle.importKey('raw', new TextEncoder().encode('pass'), 'PBKDF2', false, ['deriveBits'])
const p0 = performance.now()
await crypto.subtle.deriveBits({{ name: 'PBKDF2', hash: 'SHA-256', salt: new Uint8Array(16), iterations: 600000 }}, k, 256)
__nomie.post('pbkdf2 600k in ' + Math.round(performance.now() - p0) + ' ms')
let x = 0
const j0 = performance.now()
for (let i = 0; i < 3000000; i++) x = (x + i * 7) % 1000003
__nomie.post('js loop in ' + Math.round(performance.now() - j0) + ' ms')
const t0 = performance.now()
const ws = new WebSocket({url:?})
ws.addEventListener('open', () => {{ __nomie.post('open in ' + Math.round(performance.now() - t0) + ' ms'); ws.close() }})
ws.addEventListener('error', (e) => __nomie.post('error ' + e.message))
ws.addEventListener('close', (e) => __nomie.post('close ' + e.code))
}})().catch((e) => __nomie.post('ended ' + e))"#
  );
  let (tx, rx) = mpsc::channel();
  let engine = Engine::start_script(script, Arc::new(Probe(Mutex::new(tx))), "desktop").unwrap();
  loop {
    match rx.recv_timeout(Duration::from_secs(20)) {
      Ok(m) => {
        println!("{m}");
        if m.starts_with("close") || m.starts_with("ended") {
          break;
        }
      }
      Err(_) => {
        println!("no answer in 20 s");
        break;
      }
    }
  }
  engine.stop_and_join();
}
