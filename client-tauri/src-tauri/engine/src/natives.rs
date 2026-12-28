//! 本体の thread と native の関数 (design の Decision 1・2)。
//! polyfill の使う `__n` (timer・WebSocket・暗号・UTF-8・時刻・console) と、本体の入口の使う `__nomie` (外との約束) を入れる。
//! native の関数は本体の thread の上でだけ呼ばれるので、本体ごとの状態は thread_local に置く
use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use aes_gcm::aead::{Aead, KeyInit, Payload};
use futures_util::{SinkExt, StreamExt};
use rquickjs::prelude::*;
use rquickjs::{ArrayBuffer, AsyncContext, AsyncRuntime, CatchResultExt, Ctx, Exception, Object, Value};
use serde_json::json;
use sha2::Digest;
use tokio::sync::{Notify, mpsc};
use tokio_tungstenite::tungstenite::Message;

use crate::{Backend, POLYFILL};

/// 本体のヒープの上限
const MEMORY_LIMIT: usize = 256 * 1024 * 1024;

struct Socket {
  tx: mpsc::UnboundedSender<Message>,
  rx: Arc<tokio::sync::Mutex<mpsc::UnboundedReceiver<Option<Message>>>>,
}

struct Shared {
  backend: Arc<dyn Backend>,
  inbox: Arc<tokio::sync::Mutex<mpsc::UnboundedReceiver<String>>>,
  sockets: RefCell<HashMap<u32, Socket>>,
  next_socket: RefCell<u32>,
  start: Instant,
}

thread_local! {
  static SHARED: RefCell<Option<Arc<Shared>>> = const { RefCell::new(None) };
}

fn shared() -> Arc<Shared> {
  SHARED.with(|s| s.borrow().clone().expect("native called outside the engine thread"))
}

/// 本体を動かし、止める知らせか、待つものが無くなるまで返らない
pub(crate) fn run(
  script: String,
  backend: Arc<dyn Backend>,
  platform: String,
  inbox: mpsc::UnboundedReceiver<String>,
  stop: Arc<Notify>,
) -> Result<(), String> {
  // wss の暗号の実装 (rustls の既定を ring にする。2 回目以降は既にあるので失敗してよい)
  #[allow(deprecated)]
  let _ = rustls::crypto::ring::default_provider().install_default();
  SHARED.with(|s| {
    *s.borrow_mut() = Some(Arc::new(Shared {
      backend,
      inbox: Arc::new(tokio::sync::Mutex::new(inbox)),
      sockets: RefCell::new(HashMap::new()),
      next_socket: RefCell::new(0),
      start: Instant::now(),
    }))
  });
  let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().map_err(|e| e.to_string())?;
  let result = runtime.block_on(async move {
    let rt = AsyncRuntime::new().map_err(|e| e.to_string())?;
    rt.set_memory_limit(MEMORY_LIMIT).await;
    let ctx = AsyncContext::full(&rt).await.map_err(|e| e.to_string())?;
    ctx
      .with(|ctx| -> Result<(), String> {
        install(&ctx, platform).map_err(|e| e.to_string())?;
        ctx.eval::<(), _>(POLYFILL).catch(&ctx).map_err(|e| format!("polyfill: {e}"))?;
        ctx.eval::<(), _>(script).catch(&ctx).map_err(|e| format!("script: {e}"))?;
        Ok(())
      })
      .await?;
    tokio::select! {
      _ = stop.notified() => {}
      _ = rt.drive() => {}
    }
    Ok(())
  });
  // 本体の thread を使い回さないが、残った接続の送り手を落とす
  SHARED.with(|s| s.borrow_mut().take());
  result
}

fn js_error(message: impl ToString) -> rquickjs::Error {
  rquickjs::Error::new_from_js_message("rust", "Error", message.to_string())
}

fn bytes(v: &ArrayBuffer<'_>) -> Vec<u8> {
  // SAFETY: 写すまでの間、JS は動かない (同じ thread で、この関数の中で写し終える)
  unsafe { v.as_bytes() }.unwrap_or_default().to_vec()
}

// ---- 外との約束 (__nomie) ----

/// Rust のコマンドを blocking の pool で呼び、`{ ok }` か `{ error: { code, message } }` の JSON を返す (投げない)
async fn call(cmd: String, args: String) -> rquickjs::Result<String> {
  let backend = shared().backend.clone();
  let result = tokio::task::spawn_blocking(move || {
    let args: serde_json::Value = serde_json::from_str(&args).map_err(|e| crate::CallError::new("value", e))?;
    backend.call(&cmd, args)
  })
  .await
  .map_err(js_error)?;
  Ok(
    match result {
      Ok(ok) => json!({ "ok": ok }),
      Err(e) => json!({ "error": { "code": e.code, "message": e.message } }),
    }
    .to_string(),
  )
}

/// 外からのメッセージを 1 つ待つ。外が閉じたら None (JS では undefined)
async fn recv() -> rquickjs::Result<Option<String>> {
  let inbox = shared().inbox.clone();
  Ok(inbox.lock().await.recv().await)
}

fn post(message: String) {
  shared().backend.post(message);
}

/// ユーザーのプラグインの写しの module のテキストを、名前を付けて宣言して評価する (change tauri-user-plugins)。
/// `{ done, ns }` を返す: `done` は評価の終わり (top-level await を含む) の Promise、`ns` は名前空間。
/// ほかの module の import はこの名前で引く (QuickJS は相対でない名前をそのまま使い、宣言した module を名前で見つける)。
/// 名前は呼ぶ側 (client-web の `engine-host.ts`) が重ならないように付ける
fn import_module<'js>(ctx: Ctx<'js>, name: String, text: String) -> rquickjs::Result<Object<'js>> {
  let (module, done) = rquickjs::Module::declare(ctx.clone(), name, text)?.eval()?;
  let result = Object::new(ctx)?;
  result.set("done", done)?;
  result.set("ns", module.namespace()?)?;
  Ok(result)
}

// ---- polyfill の native (__n) ----

async fn sleep(ms: f64) -> rquickjs::Result<()> {
  tokio::time::sleep(Duration::from_secs_f64(ms.max(0.0) / 1000.0)).await;
  Ok(())
}

async fn ws_open(url: String) -> rquickjs::Result<u32> {
  let (stream, _) = tokio_tungstenite::connect_async(&url).await.map_err(js_error)?;
  let (mut sink, mut source) = stream.split();
  let (tx, mut out_rx) = mpsc::unbounded_channel::<Message>();
  let (in_tx, in_rx) = mpsc::unbounded_channel::<Option<Message>>();
  tokio::spawn(async move {
    while let Some(m) = out_rx.recv().await {
      let close = matches!(m, Message::Close(_));
      if sink.send(m).await.is_err() || close {
        break;
      }
    }
  });
  tokio::spawn(async move {
    while let Some(m) = source.next().await {
      match m {
        Ok(m @ (Message::Binary(_) | Message::Text(_))) => {
          let _ = in_tx.send(Some(m));
        }
        Ok(Message::Close(_)) | Err(_) => break,
        Ok(_) => {}
      }
    }
    let _ = in_tx.send(None);
  });
  let s = shared();
  let id = {
    let mut n = s.next_socket.borrow_mut();
    *n += 1;
    *n
  };
  s.sockets.borrow_mut().insert(id, Socket { tx, rx: Arc::new(tokio::sync::Mutex::new(in_rx)) });
  Ok(id)
}

/// 次の受信を待つ。`["message", data]` か `["close", code]`
async fn ws_recv<'js>(ctx: Ctx<'js>, id: u32) -> rquickjs::Result<Value<'js>> {
  let rx = shared().sockets.borrow().get(&id).map(|w| w.rx.clone());
  let msg = match rx {
    Some(rx) => rx.lock().await.recv().await.flatten(),
    None => None,
  };
  let arr = rquickjs::Array::new(ctx.clone())?;
  match msg {
    Some(Message::Binary(b)) => {
      arr.set(0, "message")?;
      arr.set(1, ArrayBuffer::new(ctx.clone(), b.to_vec())?)?;
    }
    Some(Message::Text(t)) => {
      arr.set(0, "message")?;
      arr.set(1, t.to_string())?;
    }
    _ => {
      shared().sockets.borrow_mut().remove(&id);
      arr.set(0, "close")?;
      arr.set(1, 1006)?;
    }
  }
  Ok(arr.into_value())
}

fn ws_send(id: u32, data: Value<'_>) -> rquickjs::Result<()> {
  let msg = if let Some(s) = data.as_string() {
    Message::Text(s.to_string()?.into())
  } else {
    let ab = ArrayBuffer::from_value(data).ok_or_else(|| rquickjs::Error::new_from_js("value", "ArrayBuffer"))?;
    Message::Binary(bytes(&ab).into())
  };
  if let Some(w) = shared().sockets.borrow().get(&id) {
    let _ = w.tx.send(msg);
  }
  Ok(())
}

fn ws_close(id: u32) {
  if let Some(w) = shared().sockets.borrow().get(&id) {
    let _ = w.tx.send(Message::Close(None));
  }
}

async fn pbkdf2<'js>(
  ctx: Ctx<'js>,
  pass: ArrayBuffer<'js>,
  salt: ArrayBuffer<'js>,
  iterations: u32,
  len: usize,
) -> rquickjs::Result<ArrayBuffer<'js>> {
  let (p, s) = (bytes(&pass), bytes(&salt));
  let out = tokio::task::spawn_blocking(move || {
    let mut out = vec![0u8; len];
    pbkdf2::pbkdf2_hmac::<sha2::Sha256>(&p, &s, iterations, &mut out);
    out
  })
  .await
  .map_err(js_error)?;
  ArrayBuffer::new(ctx, out)
}

fn install<'js>(ctx: &Ctx<'js>, platform: String) -> rquickjs::Result<()> {
  let contract = Object::new(ctx.clone())?;
  contract.set("platform", platform)?;
  contract.set("call", Func::from(Async(call)))?;
  contract.set("recv", Func::from(Async(recv)))?;
  contract.set("post", Func::from(post))?;
  contract.set("importModule", Func::from(import_module))?;
  ctx.globals().set("__nomie", contract)?;

  let n = Object::new(ctx.clone())?;
  n.set("sleep", Func::from(Async(sleep)))?;
  n.set("wsOpen", Func::from(Async(ws_open)))?;
  n.set("wsRecv", Func::from(Async(ws_recv)))?;
  n.set("wsSend", Func::from(ws_send))?;
  n.set("wsClose", Func::from(ws_close))?;
  n.set("now", Func::from(|| shared().start.elapsed().as_secs_f64() * 1000.0))?;
  n.set("log", Func::from(|level: String, s: String| shared().backend.log(&level, &s)))?;
  n.set(
    "random",
    Func::from(|ctx: Ctx<'js>, len: usize| {
      let mut b = vec![0u8; len];
      getrandom::fill(&mut b).map_err(|e| Exception::throw_message(&ctx, &e.to_string()))?;
      ArrayBuffer::new(ctx, b)
    }),
  )?;
  n.set("sha256", Func::from(|ctx: Ctx<'js>, data: ArrayBuffer<'js>| ArrayBuffer::new(ctx, sha2::Sha256::digest(bytes(&data)).to_vec())))?;
  n.set(
    "aesGcm",
    Func::from(|ctx: Ctx<'js>, enc: bool, key: ArrayBuffer<'js>, iv: ArrayBuffer<'js>, aad: ArrayBuffer<'js>, data: ArrayBuffer<'js>| {
      let key = bytes(&key);
      let iv = bytes(&iv);
      if iv.len() != 12 {
        return Err(Exception::throw_message(&ctx, "AES-GCM needs a 12-byte iv"));
      }
      let nonce = aes_gcm::Nonce::from_slice(&iv);
      let (d, a) = (bytes(&data), bytes(&aad));
      let p = Payload { msg: &d, aad: &a };
      let out = match key.len() {
        16 => {
          let c = aes_gcm::Aes128Gcm::new_from_slice(&key).expect("length checked");
          if enc { c.encrypt(nonce, p) } else { c.decrypt(nonce, p) }
        }
        32 => {
          let c = aes_gcm::Aes256Gcm::new_from_slice(&key).expect("length checked");
          if enc { c.encrypt(nonce, p) } else { c.decrypt(nonce, p) }
        }
        _ => return Err(Exception::throw_message(&ctx, "unsupported AES key length")),
      };
      ArrayBuffer::new(ctx.clone(), out.map_err(|_| Exception::throw_message(&ctx, "aes-gcm failed"))?)
    }),
  )?;
  n.set("pbkdf2", Func::from(Async(pbkdf2)))?;
  n.set(
    "hkdf",
    Func::from(|ctx: Ctx<'js>, ikm: ArrayBuffer<'js>, salt: ArrayBuffer<'js>, info: ArrayBuffer<'js>, len: usize| {
      let mut out = vec![0u8; len];
      hkdf::Hkdf::<sha2::Sha256>::new(Some(&bytes(&salt)), &bytes(&ikm))
        .expand(&bytes(&info), &mut out)
        .map_err(|_| Exception::throw_message(&ctx, "hkdf length"))?;
      ArrayBuffer::new(ctx, out)
    }),
  )?;
  n.set("utf8Encode", Func::from(|ctx: Ctx<'js>, s: String| ArrayBuffer::new(ctx, s.into_bytes())))?;
  n.set(
    "utf8Decode",
    Func::from(|ctx: Ctx<'js>, b: ArrayBuffer<'js>, fatal: bool| {
      let v = bytes(&b);
      if fatal {
        String::from_utf8(v).map_err(|_| Exception::throw_message(&ctx, "invalid utf-8"))
      } else {
        Ok(String::from_utf8_lossy(&v).into_owned())
      }
    }),
  )?;
  ctx.globals().set("__n", n)?;
  Ok(())
}
