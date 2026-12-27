//! nomie の本体の JS を Rust の中の QuickJS で動かす (change android-sync-engine の design の Decision 1)。
//!
//! - 本体は 1 本の OS の thread で動く。tokio の current_thread の runtime の上で rquickjs の `AsyncRuntime` を回す
//! - 外との境は [`Backend`]: DB とフォルダのコマンド (`call`)、本体が外に送るメッセージ (`post`)、本体が終わったこと (`ended`)
//! - 外から本体へのメッセージは [`Engine::post`] で渡す (JSON の文字列。client-web の `host-side/rust-host.ts` の約束)
//! - [`Engine`] を落とすと、本体の thread は止まる (JS に閉じる時間を与えたいときは、先に `{ kind: 'close' }` を送り、`closed` を待つ)
use std::sync::Arc;
use std::thread::JoinHandle;

use tokio::sync::{Notify, mpsc};

mod natives;

/// 埋め込んだ本体の bundle (client-web の `build:engine`)
pub const BUNDLE: &str = include_str!(concat!(env!("OUT_DIR"), "/engine.js"));
/// QuickJS に無い Web の API を補う JS (bundle より前に評価する)
pub const POLYFILL: &str = include_str!("../js/polyfill.js");

/// Rust のコマンドの誤り (JS では `{ code, message }`)
#[derive(Debug, Clone)]
pub struct CallError {
  pub code: String,
  pub message: String,
}

impl CallError {
  pub fn new(code: &str, message: impl ToString) -> Self {
    CallError { code: code.into(), message: message.to_string() }
  }
}

/// 本体の外 (src-tauri の data_folder.rs、テスト、例のプログラム)
pub trait Backend: Send + Sync + 'static {
  /// Rust のコマンドを呼ぶ。blocking の pool の thread で呼ばれる (重くてよい)
  fn call(&self, cmd: &str, args: serde_json::Value) -> Result<serde_json::Value, CallError>;
  /// 本体が外に送るメッセージ (JSON の文字列)。本体の thread で呼ばれるので、待たずに返す
  fn post(&self, message: String);
  /// 本体の thread が終わった。`error` は、JS の評価や runtime の誤りで終わったときの文
  fn ended(&self, error: Option<String>);
  /// 本体の `console` の出力
  fn log(&self, level: &str, message: &str) {
    match level {
      "error" => log::error!(target: "nomie_engine", "{message}"),
      "warn" => log::warn!(target: "nomie_engine", "{message}"),
      _ => log::info!(target: "nomie_engine", "{message}"),
    }
  }
}

/// 動いている本体
pub struct Engine {
  inbox: mpsc::UnboundedSender<String>,
  stop: Arc<Notify>,
  thread: Option<JoinHandle<()>>,
}

impl Engine {
  /// 埋め込んだ bundle で本体を始める。`platform` は JS の `__nomie.platform` (`android`・`desktop`)
  pub fn start(backend: Arc<dyn Backend>, platform: &str) -> std::io::Result<Engine> {
    Engine::start_script(BUNDLE.to_owned(), backend, platform)
  }

  /// 任意の JS で始める (テストと例のプログラム)。polyfill は先に評価する
  pub fn start_script(script: String, backend: Arc<dyn Backend>, platform: &str) -> std::io::Result<Engine> {
    let (inbox, rx) = mpsc::unbounded_channel();
    let stop = Arc::new(Notify::new());
    let stop_in = stop.clone();
    let platform = platform.to_owned();
    let thread = std::thread::Builder::new()
      .name("nomie-engine".into())
      // QuickJS の再帰 (JSON や正規表現) に余裕を持たせる
      .stack_size(8 * 1024 * 1024)
      .spawn(move || {
        let result = natives::run(script, backend.clone(), platform, rx, stop_in);
        backend.ended(result.err());
      })?;
    Ok(Engine { inbox, stop, thread: Some(thread) })
  }

  /// 外から本体へメッセージを渡す (JSON の文字列)。本体が終わっていれば捨てる
  pub fn post(&self, message: String) {
    let _ = self.inbox.send(message);
  }

  /// 本体を止め、thread が終わるまで待つ (テストと例のプログラム用。本体の thread の中から呼ばない)
  pub fn stop_and_join(mut self) {
    self.stop.notify_one();
    if let Some(t) = self.thread.take() {
      let _ = t.join();
    }
  }
}

impl Drop for Engine {
  fn drop(&mut self) {
    // 本体の thread の中 (Backend::post の中) から落とされうるので、ここでは待たない
    self.stop.notify_one();
  }
}
