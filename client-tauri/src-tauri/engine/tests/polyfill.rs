//! polyfill と native の振る舞い (design の Decision 2)。暗号の値は Node の WebCrypto で出したもの
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use nomie_engine::{Backend, CallError, Engine};
use serde_json::{Value, json};

struct TestBackend {
  posts: Mutex<mpsc::Sender<String>>,
}

impl Backend for TestBackend {
  fn call(&self, cmd: &str, args: Value) -> Result<Value, CallError> {
    match cmd {
      "echo" => Ok(args),
      "slow" => {
        std::thread::sleep(Duration::from_millis(50));
        Ok(json!("slow done"))
      }
      _ => Err(CallError::new("unknown", format!("no command {cmd}"))),
    }
  }
  fn post(&self, message: String) {
    let _ = self.posts.lock().unwrap().send(message);
  }
  fn ended(&self, error: Option<String>) {
    let _ = self.posts.lock().unwrap().send(format!("ENDED {error:?}"));
  }
  fn log(&self, level: &str, message: &str) {
    eprintln!("[js {level}] {message}");
  }
}

/// script を動かし、`__nomie.post` された文字列を 'done' まで集める
fn run(script: &str) -> Vec<String> {
  let (tx, rx) = mpsc::channel();
  let engine = Engine::start_script(script.to_owned(), Arc::new(TestBackend { posts: Mutex::new(tx) }), "desktop").unwrap();
  let mut out = Vec::new();
  loop {
    let m = rx.recv_timeout(Duration::from_secs(10)).expect("the script did not post done");
    if m == "done" {
      break;
    }
    assert!(!m.starts_with("ENDED"), "the engine ended early: {m} (posted {out:?})");
    out.push(m);
  }
  engine.stop_and_join();
  out
}

const HELPERS: &str = r#"
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')
const te = new TextEncoder()
const out = (s) => __nomie.post(String(s))
const finish = (p) => p.then(() => __nomie.post('done'), (e) => { __nomie.post('FAILED ' + e + ' ' + e.stack); __nomie.post('done') })
"#;

fn run_body(body: &str) -> Vec<String> {
  run(&format!("{HELPERS}\nfinish((async () => {{\n{body}\n}})())"))
}

#[test]
fn crypto_matches_webcrypto() {
  let got = run_body(
    r#"
    const s = crypto.subtle
    out(hex(await s.digest('SHA-256', te.encode('abc'))))
    const pk = await s.importKey('raw', te.encode('password'), 'PBKDF2', false, ['deriveBits'])
    out(hex(await s.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: te.encode('salt'), iterations: 1000 }, pk, 256)))
    const hk = await s.importKey('raw', te.encode('input key'), 'HKDF', false, ['deriveBits', 'deriveKey'])
    out(hex(await s.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: te.encode('nomie salt'), info: te.encode('nomie info') }, hk, 256)))
    const key = await s.importKey('raw', new Uint8Array(32).map((_, i) => i), 'AES-GCM', false, ['encrypt', 'decrypt'])
    const sealed = await s.encrypt({ name: 'AES-GCM', iv: new Uint8Array(12).fill(9), additionalData: te.encode('aad') }, key, te.encode('hello nomie'))
    out(hex(sealed))
    out(new TextDecoder().decode(await s.decrypt({ name: 'AES-GCM', iv: new Uint8Array(12).fill(9), additionalData: te.encode('aad') }, key, sealed)))
    const broken = new Uint8Array(sealed); broken[0] ^= 1
    try { await s.decrypt({ name: 'AES-GCM', iv: new Uint8Array(12).fill(9), additionalData: te.encode('aad') }, key, broken); out('decrypted') } catch (e) { out(e.name) }
    const dk = await s.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: te.encode('nomie salt'), info: te.encode('nomie info') }, hk, { name: 'AES-GCM', length: 256 }, false, ['encrypt'])
    out(dk instanceof CryptoKey)
    out(hex(await s.encrypt({ name: 'AES-GCM', iv: new Uint8Array(12).fill(1) }, dk, te.encode('x'))))
    try { await s.digest('SHA-1', te.encode('x')); out('sha1') } catch (e) { out(e.name) }
    out(crypto.randomUUID().match(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/) !== null)
    "#,
  );
  assert_eq!(
    got,
    [
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
      "632c2812e46d4604102ba7618e9d6d7d2f8128f6266b4a03264d2a0460b7dcb3",
      "98d57394e60d29bb9fada1e647f2818f206d71bcc1cf74dbaa194fd2196e8d7f",
      "db7d6457e8bf2dcbbc6055199b9ddf61669c98f34614f9fc7778dd",
      "hello nomie",
      "OperationError",
      "true",
      "565807d1416ce96991e2cb681229995fa6",
      "NotSupportedError",
      "true",
    ]
  );
}

#[test]
fn text_events_and_timers() {
  let got = run_body(
    r#"
    out(new TextDecoder().decode(te.encode('のみえ')))
    try { new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array([0xff])); out('decoded') } catch { out('fatal') }
    const target = new EventTarget()
    let count = 0
    target.addEventListener('x', () => count++, { once: true })
    target.dispatchEvent(new Event('x')); target.dispatchEvent(new Event('x'))
    out(count)
    const a = new AbortController(), b = new AbortController()
    const any = AbortSignal.any([a.signal, b.signal])
    b.abort('why')
    out(any.aborted + ' ' + any.reason)
    const order = []
    setTimeout(() => order.push('late'), 30)
    const cancelled = setTimeout(() => order.push('cancelled'), 10)
    clearTimeout(cancelled)
    setTimeout(() => order.push('early'), 5)
    await new Promise((r) => setTimeout(r, 60))
    out(order.join(','))
    const timeout = AbortSignal.timeout(5)
    await new Promise((r) => setTimeout(r, 20))
    out(timeout.reason.name)
    out(typeof self.postMessage + ' ' + (self === globalThis))
    "#,
  );
  assert_eq!(got, ["のみえ", "fatal", "1", "true why", "early,late", "TimeoutError", "undefined true"]);
}

#[test]
fn rust_commands_and_messages() {
  // __nomie.call は投げずに { ok } か { error } を返す。重いコマンドを待つ間も timer は進む
  let got = run_body(
    r#"
    out(await __nomie.call('echo', JSON.stringify({ a: 1 })))
    out(await __nomie.call('nope', '{}'))
    let ticks = 0
    const timer = setInterval(() => ticks++, 5)
    out(JSON.parse(await __nomie.call('slow', '{}')).ok)
    clearInterval(timer)
    out(ticks > 2)
    out(__nomie.platform)
    "#,
  );
  assert_eq!(got, [r#"{"ok":{"a":1}}"#, r#"{"error":{"code":"unknown","message":"no command nope"}}"#, "slow done", "true", "desktop",]);
}

#[test]
fn inbox_and_script_errors() {
  // 外からのメッセージを recv で受ける
  let (tx, rx) = mpsc::channel();
  let engine = Engine::start_script(
    "(async () => { for (;;) { const m = await __nomie.recv(); if (m === undefined) return; __nomie.post('got ' + m) } })()".into(),
    Arc::new(TestBackend { posts: Mutex::new(tx) }),
    "desktop",
  )
  .unwrap();
  engine.post("one".into());
  engine.post("two".into());
  assert_eq!(rx.recv_timeout(Duration::from_secs(5)).unwrap(), "got one");
  assert_eq!(rx.recv_timeout(Duration::from_secs(5)).unwrap(), "got two");
  engine.stop_and_join();
  assert_eq!(rx.recv_timeout(Duration::from_secs(5)).unwrap(), "ENDED None");

  // 評価の誤りは ended に渡る
  let (tx, rx) = mpsc::channel();
  let engine = Engine::start_script("throw new Error('broken bundle')".into(), Arc::new(TestBackend { posts: Mutex::new(tx) }), "desktop").unwrap();
  let ended = rx.recv_timeout(Duration::from_secs(5)).unwrap();
  assert!(ended.contains("broken bundle"), "{ended}");
  engine.stop_and_join();
}

/// ユーザーのプラグインの写しの module (change tauri-user-plugins): 名前を付けて宣言した module を、ほかの module が名前で静的にも動的にも import できる。
/// 評価の失敗は `done` の reject、構文の誤りは呼んだときの例外になる
#[test]
fn import_module_by_name() {
  let got = run_body(
    r#"
    const shared = { value: 41 }
    globalThis.sharedForTest = shared
    const a = __nomie.importModule('nomie-module:1', 'const m = globalThis.sharedForTest; export const { value } = m; export default m;')
    await a.done
    out(a.ns.value + ' ' + (a.ns.default === shared))
    const b = __nomie.importModule('nomie-module:2', `import { value } from 'nomie-module:1'; export const next = value + 1; export const later = () => import("nomie-module:1"); await null;`)
    await b.done
    out(b.ns.next)
    out((await b.ns.later()).value)
    const failing = __nomie.importModule('nomie-module:3', 'throw new Error("boom")')
    await failing.done.then(() => out('resolved'), (e) => out('rejected ' + e.message))
    try {
      __nomie.importModule('nomie-module:4', 'export const = 1')
      out('declared')
    } catch (e) {
      out('syntax error')
    }
    try {
      await __nomie.importModule('nomie-module:5', `import { x } from 'nomie-module:none'`).done
      out('imported a missing module')
    } catch (e) {
      out('missing module')
    }
    "#,
  );
  assert_eq!(got, vec!["41 true", "42", "41", "rejected boom", "syntax error", "missing module"]);
}
