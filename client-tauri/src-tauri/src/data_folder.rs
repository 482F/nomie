//! データのフォルダとウィンドウの組 (change tauri-data-folder の design の Decision 1〜7、change android-sync-engine の Decision 4・5)。
//! - 画面のウィンドウ (`ui-<連番>`) はデータのフォルダを選んで開き、開くと、そのフォルダの本体を始める。
//!   本体は PC では見えない本体のウィンドウ (`host-<連番>`)、Android (と、確かめのための `NOMIE_ENGINE_HOST=1` の PC) では Rust の中の QuickJS (crate `nomie-engine`)
//! - 本体のウィンドウのページは `host_hello` で世代を受け取り、DB のコマンドを世代と一緒に呼ぶ。QuickJS の本体は始めるときに世代を持つ。世代が終わると Rust が接続を閉じる
//! - 画面と本体の間の知らせは Rust が中継する (`relay_connect`・`relay_send`)。送り先はウィンドウのラベルから Rust が決める
//! - 状態はプロセスに 1 つ (`state()`)。Android の画面の無い起動 (裏での同期の JNI) も同じフォルダを開き、画面と同じ本体を使う。
//!   QuickJS の本体は、画面のウィンドウと裏の処理の持ち分 (`Holds`) がどちらも無くなったら閉じる
//! - JS にはデータのフォルダの場所を渡さない (目印の `name` だけ)。場所はログにも出さない (spec の「PC に位置を残さない」)

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex, OnceLock};
use std::time::{Duration, Instant};

use nomie_store::db::{DbError, Dbs, OpenMode};
use nomie_store::folder::{DataFolder, DbKind, KdfCost, OpenArgs, OpenError, OpenedTable};
use nomie_store::shelf::{Shelf, path_key};
use serde::Serialize;
use serde_json::{Value, json};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

/// OS の保管庫の、データのフォルダの包みの鍵の元の名前 (パスワードの change の保管庫の口)
pub const WRAP_SECRET: &str = "data-folder-wrap-v1";

/// 本体の側に中継する知らせ
#[derive(Serialize, Clone)]
#[serde(tag = "t", rename_all = "camelCase")]
pub enum ToHost {
  /// 画面のウィンドウが通り道をつないだ (ページを読み直したときも、新しい通り道として来る)
  Open { ui: String },
  /// 画面のウィンドウの通り道からのメッセージ
  Msg { ui: String, p: String },
  /// 画面のウィンドウの通り道が閉じた (ウィンドウを閉じたか、ページを読み直した)
  Closed { ui: String },
  /// 最後の画面のウィンドウが閉じた (QuickJS の本体では、裏の持ち分も無くなった) ので、本体を閉じる
  Close,
}

impl ToHost {
  /// QuickJS の本体に渡す形 (client-web の `host-side/rust-host.ts` の約束。PC の `host-runner.ts` の `deliver` と同じ)
  fn engine_message(&self) -> String {
    match self {
      ToHost::Close => json!({ "kind": "close" }),
      ToHost::Open { ui } => json!({ "kind": "relay", "t": "open", "ui": ui }),
      ToHost::Msg { ui, p } => json!({ "kind": "relay", "t": "msg", "ui": ui, "p": p }),
      ToHost::Closed { ui } => json!({ "kind": "relay", "t": "closed", "ui": ui }),
    }
    .to_string()
  }
}

/// 画面の側に中継する知らせ
#[derive(Serialize, Clone)]
#[serde(tag = "t", rename_all = "camelCase")]
pub enum ToUi {
  Msg {
    p: String,
  },
  /// 本体の世代が終わった (画面は閉じた状態にして「開き直す」を出す)
  Ended,
}

struct UiSlot {
  channel: Option<Channel<ToUi>>,
}

/// 本体への送り口
enum HostSink {
  /// 本体のウィンドウがまだつないでいない
  None,
  /// 本体のウィンドウのページの Channel
  Channel(Channel<ToHost>),
  /// QuickJS の本体
  Engine(nomie_engine::Engine),
}

impl HostSink {
  fn send(&self, message: ToHost) -> Result<(), String> {
    match self {
      HostSink::None => Err("the host is not connected".into()),
      HostSink::Channel(c) => c.send(message).map_err(|e| e.to_string()),
      HostSink::Engine(e) => {
        e.post(message.engine_message());
        Ok(())
      }
    }
  }

  fn connected(&self) -> bool {
    !matches!(self, HostSink::None)
  }
}

/// 裏の処理が QuickJS の本体を開いたままにしている持ち分 (design の Decision 4)
#[derive(Default)]
struct Holds {
  /// 動いている定期の 1 回の数
  periodic: u32,
  /// 常時のサービスが動いている
  always: bool,
}

impl Holds {
  fn is_empty(&self) -> bool {
    self.periodic == 0 && !self.always
  }
}

/// 裏の処理の持ち分の種類
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Hold {
  Periodic,
  Always,
}

struct Slot {
  /// 正規化した場所 (プロセスの中で同じフォルダを見分ける)
  canonical: PathBuf,
  folder: DataFolder,
  reassign: Vec<String>,
  /// 本体のウィンドウのラベル。QuickJS の本体では `engine-<連番>` (ウィンドウは無い)
  host_label: String,
  /// 本体が QuickJS か
  engine: bool,
  generation: Option<u64>,
  host: HostSink,
  ui: HashMap<String, UiSlot>,
  holds: Holds,
  /// 本体が最後に DB に書いた時刻 (裏の 1 回が「追いついた」を決める。design の Decision 7)
  last_write: Instant,
  closing: bool,
  /// ユーザーのプラグインの写しの置き場所 (初めて使うときに開く。change tauri-user-plugins)
  shelf: Option<Arc<Shelf>>,
  /// 次の本体を、写しを読まずに始める (写しの誤りで本体が止まるときに、プラグインの画面から開き直す)
  safe: bool,
}

#[derive(Default)]
struct Inner {
  slots: HashMap<u64, Slot>,
  /// ウィンドウのラベルから、そのウィンドウのデータのフォルダ
  window_slot: HashMap<String, u64>,
  /// 画面のウィンドウが選んだ場所 (まだ開いていない)。JS に返さない
  chosen: HashMap<String, PathBuf>,
  next_slot: u64,
  next_window: u64,
  next_generation: u64,
}

pub struct State {
  pub dbs: Arc<Dbs>,
  inner: Mutex<Inner>,
}

static STATE: LazyLock<State> = LazyLock::new(|| State { dbs: Arc::new(Dbs::new()), inner: Mutex::new(Inner::default()) });

/// プロセスに 1 つの状態 (Tauri のコマンドと、画面の無い起動の JNI が共に使う)
pub fn state() -> &'static State {
  &STATE
}

/// アプリのデータのディレクトリ (Tauri の `app_local_data_dir`。Android の画面の無い起動では JNI が渡す)
static APP_DATA: OnceLock<PathBuf> = OnceLock::new();

/// アプリのデータのディレクトリを決める。2 回目以降は何もしない
pub fn set_app_data(path: PathBuf) {
  let _ = APP_DATA.set(path);
}

/// 本体を QuickJS で動かすか (Android は常に。PC は確かめのときだけ)
fn uses_engine() -> bool {
  cfg!(mobile) || std::env::var("NOMIE_ENGINE_HOST").as_deref() == Ok("1")
}

/// QuickJS の本体の `__nomie.platform`
const ENGINE_PLATFORM: &str = if cfg!(target_os = "android") { "android" } else { "desktop" };

/// ページに返す誤り。`code` で画面が文言を選ぶ。場所は入れない
#[derive(Serialize, Debug)]
pub struct PageError {
  code: String,
  message: String,
}

impl PageError {
  fn new(code: &str, message: impl ToString) -> Self {
    PageError { code: code.into(), message: message.to_string() }
  }
}

impl From<DbError> for PageError {
  fn from(e: DbError) -> Self {
    let code = match &e {
      DbError::Exists => "exists",
      DbError::Key => "key",
      DbError::NotInTransaction => "not-in-transaction",
      DbError::Closed => "closed",
      DbError::Value(_) => "value",
      DbError::Sqlite(_) => "sqlite",
      DbError::Io(_) => "io",
    };
    PageError::new(code, e)
  }
}

impl From<OpenError> for PageError {
  fn from(e: OpenError) -> Self {
    // Io の message は場所を含みうるので、種類だけを返す
    let message = match &e {
      OpenError::Io(io) => format!("{:?}", io.kind()),
      other => other.to_string(),
    };
    PageError::new(e.code(), message)
  }
}

impl From<std::io::Error> for PageError {
  fn from(e: std::io::Error) -> Self {
    PageError::new("io", format!("{:?}", e.kind()))
  }
}

impl From<PageError> for nomie_engine::CallError {
  fn from(e: PageError) -> Self {
    nomie_engine::CallError { code: e.code, message: e.message }
  }
}

type PageResult<T> = Result<T, PageError>;

fn app_data() -> PageResult<PathBuf> {
  APP_DATA.get().cloned().ok_or_else(|| PageError::new("io", "the app data directory is not known yet"))
}

fn opened_table() -> PageResult<OpenedTable> {
  Ok(OpenedTable { path: app_data()?.join("opened-counts.json") })
}

fn settings_path() -> PageResult<PathBuf> {
  Ok(app_data()?.join("settings.json"))
}

/// 使う人が決めた既定のデータのフォルダ (設定はこれだけを持つ。前回開いたフォルダは覚えない)
pub fn default_folder() -> Option<PathBuf> {
  let text = std::fs::read(settings_path().ok()?).ok()?;
  let v: Value = serde_json::from_slice(&text).ok()?;
  v["defaultDataFolder"].as_str().map(PathBuf::from)
}

fn write_default_folder(path: Option<&Path>) -> PageResult<()> {
  let p = settings_path()?;
  if let Some(dir) = p.parent() {
    std::fs::create_dir_all(dir)?;
  }
  match path {
    Some(path) => std::fs::write(&p, serde_json::to_vec(&json!({ "defaultDataFolder": path })).expect("json"))?,
    None => match std::fs::remove_file(&p) {
      Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
      _ => {}
    },
  }
  Ok(())
}

/// タブを残すファイルの名前に使う端末の秘密 (データのフォルダの包みと同じ秘密。読めなければ None で、読まず書かない)
pub fn device_secret_for_sessions() -> Option<[u8; 32]> {
  device_secret()
}

/// 端末の秘密。保管庫を読めなければ None (合言葉で開き、すべて振り直す)
fn device_secret() -> Option<[u8; 32]> {
  match crate::secret_store::get_or_create(WRAP_SECRET) {
    Ok(s) => Some(s),
    Err(e) => {
      log::warn!("the OS secret store is not readable: {e}");
      None
    }
  }
}

fn canonical(path: &Path) -> PathBuf {
  std::fs::canonicalize(path).unwrap_or_else(|_| path.to_owned())
}

/// 画面のウィンドウを作る
pub fn create_ui_window(app: &AppHandle, slot: Option<u64>, chosen: Option<PathBuf>) -> tauri::Result<String> {
  create_ui_window_with_state(app, slot, chosen, None)
}

/// 画面のウィンドウを作る。開いているフォルダに足すときは、戻した state (無ければ一覧のタブ 1 つ) と一緒に結び付ける (change tab-shell)
fn create_ui_window_with_state(app: &AppHandle, slot: Option<u64>, chosen: Option<PathBuf>, restored: Option<String>) -> tauri::Result<String> {
  let state = state();
  let label = {
    let mut inner = state.inner.lock().unwrap();
    inner.next_window += 1;
    let label = format!("ui-{}", inner.next_window);
    if let Some(s) = slot {
      inner.window_slot.insert(label.clone(), s);
      let slot = inner.slots.get_mut(&s).expect("slot");
      slot.ui.insert(label.clone(), UiSlot { channel: None });
      crate::ui_session::bind_with_state(&slot.canonical, &label, restored);
    }
    if let Some(p) = chosen {
      inner.chosen.insert(label.clone(), p);
    }
    label
  };
  let title =
    slot.and_then(|s| state.inner.lock().unwrap().slots.get(&s).map(|x| format!("{} - nomie", x.folder.name()))).unwrap_or_else(|| "nomie".into());
  WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html".into()))
    .title(title)
    .inner_size(1000.0, 750.0)
    .incognito(incognito())
    .use_https_scheme(false)
    .build()?;
  Ok(label)
}

/// ウィンドウを incognito (WebView2 の InPrivate、WebKitGTK の一時の保存) で開くか。webview の保存領域に何も残さない (spec の「PC に位置を残さない」)。
/// WebDriver で確かめるとき (tauri-driver が `TAURI_WEBVIEW_AUTOMATION` を渡す) だけは開かない: WebKitGTK の一時の保存は、操作を許す保存とは別になり、WebDriver がつなげないため
fn incognito() -> bool {
  std::env::var("TAURI_WEBVIEW_AUTOMATION").as_deref() != Ok("true")
}

fn create_host_window(app: &AppHandle, label: &str) -> tauri::Result<()> {
  WebviewWindowBuilder::new(app, label, WebviewUrl::App("host.html".into()))
    .title("nomie host")
    .visible(false)
    .incognito(incognito())
    .use_https_scheme(false)
    .build()?;
  Ok(())
}

/// 2 回目の起動の引数 (単一インスタンスのプラグインの callback)。目印のパスがあればそのフォルダの窓を足し、無ければ最後に前に出たフォルダの窓を足す。
/// トレイに常駐して隠したウィンドウがあれば (change tauri-tray)、足さずにそれを出す: 目印のパスが無ければ隠したものをすべて、あれば同じフォルダの隠したものを
pub fn on_second_instance(app: &AppHandle, args: Vec<String>) {
  let path = args.iter().skip(1).map(PathBuf::from).find(|p| p.exists());
  #[cfg(desktop)]
  if crate::tray::is_quitting(app) {
    log::warn!("ignored a second launch while the app is quitting");
    return;
  }
  let slot = {
    let inner = state().inner.lock().unwrap();
    match &path {
      Some(p) => {
        let c = canonical(&nomie_store::folder::root_of(p));
        inner.slots.iter().find(|(_, s)| s.canonical == c && !s.closing).map(|(id, _)| *id)
      }
      None => focused_slot(app, &inner),
    }
  };
  #[cfg(desktop)]
  {
    let hidden = crate::tray::hidden_ui_windows(app);
    let hidden: Vec<_> = match &path {
      None => hidden,
      Some(_) => {
        let inner = state().inner.lock().unwrap();
        hidden.into_iter().filter(|w| slot.is_some() && inner.window_slot.get(w.label()) == slot.as_ref()).collect()
      }
    };
    if !hidden.is_empty() {
      crate::tray::reveal(&hidden);
      return;
    }
  }
  let result = match (slot, path) {
    (Some(s), _) => create_ui_window(app, Some(s), None),
    (None, p) => create_ui_window(app, None, p),
  };
  if let Err(e) = result {
    log::error!("could not open a window for the second launch: {e}");
  }
}

fn focused_slot(app: &AppHandle, inner: &Inner) -> Option<u64> {
  for (label, slot) in &inner.window_slot {
    if label.starts_with("ui-") && app.get_webview_window(label).and_then(|w| w.is_focused().ok()).unwrap_or(false) {
      return Some(*slot);
    }
  }
  inner.slots.iter().filter(|(_, s)| !s.closing).map(|(id, _)| *id).max()
}

/// フォルダを落とし、その画面のウィンドウを「場所を選んだ状態」に戻す (読み直すと同じ場所を開き直せる。場所は Rust の中だけ)。
/// 本体が壊れたとき・保管庫の鍵を作り直したとき・強制終了で使う。世代は先に終えておく
fn drop_slot_to_chosen(inner: &mut Inner, slot_id: u64) {
  let Some(slot) = inner.slots.remove(&slot_id) else {
    return;
  };
  inner.window_slot.remove(&slot.host_label);
  for l in slot.ui.keys() {
    // 画面のウィンドウは開き直すのを待つ (残したタブは開き直したときに戻す。change tab-shell)
    crate::ui_session::park(l);
    inner.window_slot.remove(l);
    inner.chosen.insert(l.clone(), slot.canonical.clone());
  }
}

/// QuickJS の本体を閉じるかを決める: 画面のウィンドウも裏の持ち分も無ければ、本体に閉じることを頼む
fn close_if_unused(slot: &mut Slot) {
  if slot.engine && slot.ui.is_empty() && slot.holds.is_empty() && !slot.closing {
    slot.closing = true;
    let _ = slot.host.send(ToHost::Close);
  }
}

/// 画面のウィンドウが閉じた。最後の窓なら本体に閉じることを頼む (QuickJS の本体は、裏の持ち分があれば閉じない)
pub fn on_window_destroyed(app: &AppHandle, label: &str) {
  crate::ui_session::forget_quit_listener(label);
  let state = state();
  let mut inner = state.inner.lock().unwrap();
  inner.chosen.remove(label);
  let Some(slot_id) = inner.window_slot.remove(label) else {
    // 本体が終わって開き直すのを待っていた画面のウィンドウが閉じた (change tab-shell)
    if is_ui_label(label) {
      crate::ui_session::leave(label);
    }
    return;
  };
  // 本体のウィンドウか (PC だけ。QuickJS の本体にウィンドウは無い)
  if inner.slots.get(&slot_id).is_some_and(|s| !s.engine && s.host_label == label) {
    // 本体のウィンドウが壊れた: 世代を終え、フォルダを閉じる
    if let Some(slot) = inner.slots.get_mut(&slot_id) {
      end_generation(&state.dbs, slot);
    }
    let labels: Vec<String> = inner.slots.get(&slot_id).map(|s| s.ui.keys().cloned().collect()).unwrap_or_default();
    drop_slot_to_chosen(&mut inner, slot_id);
    drop(inner);
    // トレイに隠していた窓は出して、閉じた状態 (「開き直す」) を見せる。隠したままだと同期が止まったことに気付けない (change tauri-tray)
    #[cfg(desktop)]
    {
      let hidden: Vec<_> = crate::tray::hidden_ui_windows(app).into_iter().filter(|w| labels.iter().any(|l| l == w.label())).collect();
      if !hidden.is_empty() {
        crate::tray::reveal(&hidden);
      }
    }
    return;
  }
  let Some(slot) = inner.slots.get_mut(&slot_id) else {
    return;
  };
  slot.ui.remove(label);
  crate::ui_session::leave(label);
  let _ = slot.host.send(ToHost::Closed { ui: label.to_owned() });
  if slot.engine {
    close_if_unused(slot);
    return;
  }
  if slot.ui.is_empty() {
    slot.closing = true;
    if slot.host.connected() && slot.generation.is_some() {
      let _ = slot.host.send(ToHost::Close);
    } else {
      // 本体がまだつないでいない: すぐ閉じる
      let host = slot.host_label.clone();
      drop(inner);
      if let Some(w) = app.get_webview_window(&host) {
        let _ = w.destroy();
      }
    }
  }
}

/// 世代を終える (接続を閉じ、本体への送り口を落とし、画面に知らせる)。QuickJS の本体は送り口を落とすと止まる
fn end_generation(dbs: &Dbs, slot: &mut Slot) {
  if let Some(g) = slot.generation.take() {
    dbs.close_owner(g);
  }
  slot.host = HostSink::None;
  for ui in slot.ui.values_mut() {
    if let Some(c) = ui.channel.take() {
      let _ = c.send(ToUi::Ended);
    }
  }
}

/// すべてのデータのフォルダの本体の世代を終え、本体のウィンドウを壊す (保管庫の鍵を作り直した後。画面は「開き直す」を出す)。
/// QuickJS の本体のフォルダは、その場で落とす (裏の持ち分も落ちる。次の定期の回で開き直す)
pub fn end_all_hosts(app: &AppHandle) {
  let state = state();
  let hosts: Vec<String> = {
    let mut inner = state.inner.lock().unwrap();
    let mut hosts = Vec::new();
    let mut engines = Vec::new();
    for (id, slot) in inner.slots.iter_mut() {
      end_generation(&state.dbs, slot);
      if slot.engine {
        engines.push(*id);
      } else {
        hosts.push(slot.host_label.clone());
      }
    }
    for id in engines {
      drop_slot_to_chosen(&mut inner, id);
    }
    hosts
  };
  for h in hosts {
    if let Some(w) = app.get_webview_window(&h) {
      let _ = w.destroy();
    }
  }
}

// ---- 呼び元の検査 (Decision 7)。ラベルと世代を Rust の関数で確かめる ----

/// Android の 1 つのウィンドウのラベル。画面のウィンドウ (本体は QuickJS。change android-sync-engine の Decision 5)
pub const MOBILE_LABEL: &str = "main";

/// 本体のウィンドウのラベルか (PC の `host-<連番>` だけ。Android の画面のウィンドウは本体を持たない)
pub fn is_host_label(label: &str) -> bool {
  label.strip_prefix("host-").is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
}

/// 画面のウィンドウのラベルか (Android は 1 つのウィンドウ)
pub fn is_ui_label(label: &str) -> bool {
  (cfg!(mobile) && label == MOBILE_LABEL) || label.strip_prefix("ui-").is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
}

/// 本体のフォルダと世代の組 (本体のウィンドウはラベルと世代から、QuickJS の本体は始めたときに決まる)
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct HostRef {
  slot: u64,
  generation: u64,
}

/// 呼び元が、今の世代の本体のウィンドウか。そうならそのフォルダと世代
fn host_ref(label: &str, generation: u64) -> PageResult<HostRef> {
  let inner = state().inner.lock().unwrap();
  let slot = check_host(label, inner.window_slot.get(label).copied(), |s| inner.slots.get(&s).and_then(|x| x.generation), generation)?;
  Ok(HostRef { slot, generation })
}

/// 検査の本体 (cargo test で固める)
pub fn check_host(label: &str, slot: Option<u64>, current: impl Fn(u64) -> Option<u64>, generation: u64) -> PageResult<u64> {
  if !is_host_label(label) {
    return Err(PageError::new("forbidden", "the caller is not a host window"));
  }
  let slot = slot.ok_or_else(|| PageError::new("closed", "the host has no data folder"))?;
  if current(slot) != Some(generation) {
    return Err(PageError::new("closed", "the host generation has ended"));
  }
  Ok(slot)
}

/// 本体のフォルダが今の世代のものか
fn current<'a>(inner: &'a Inner, r: HostRef) -> PageResult<&'a Slot> {
  inner.slots.get(&r.slot).filter(|s| s.generation == Some(r.generation)).ok_or_else(|| PageError::new("closed", "the host generation has ended"))
}

fn current_mut(inner: &mut Inner, r: HostRef) -> PageResult<&mut Slot> {
  inner.slots.get_mut(&r.slot).filter(|s| s.generation == Some(r.generation)).ok_or_else(|| PageError::new("closed", "the host generation has ended"))
}

// ---- 本体の DB とフォルダのコマンドの中身 (本体のウィンドウのコマンドと、QuickJS の本体の両方が呼ぶ) ----

fn db_path(r: HostRef, folder: &str, kind: &str, create_dir: bool) -> PageResult<PathBuf> {
  let inner = state().inner.lock().unwrap();
  let kind = DbKind::parse(kind).ok_or_else(|| PageError::new("value", "unknown database kind"))?;
  Ok(current(&inner, r)?.folder.db_path(folder, kind, create_dir)?)
}

fn db_key(r: HostRef) -> PageResult<Vec<u8>> {
  let inner = state().inner.lock().unwrap();
  Ok(current(&inner, r)?.folder.db_key().to_vec())
}

fn open_mode(mode: &str) -> PageResult<OpenMode> {
  match mode {
    "create" => Ok(OpenMode::Create),
    "open" => Ok(OpenMode::Open),
    "openOrCreate" => Ok(OpenMode::OpenOrCreate),
    _ => Err(PageError::new("value", "unknown mode")),
  }
}

fn do_db_open(r: HostRef, folder: &str, kind: &str, mode: &str) -> PageResult<Option<u64>> {
  let mode = open_mode(mode)?;
  let path = db_path(r, folder, kind, mode != OpenMode::Open)?;
  let key = db_key(r)?;
  Ok(state().dbs.open(&path, &key, mode, r.generation)?)
}

fn do_db_all(r: HostRef, conn: u64, sql: &str, values: &[Value], require_transaction: bool) -> PageResult<Vec<Value>> {
  current(&state().inner.lock().unwrap(), r)?;
  Ok(state().dbs.all(conn, r.generation, sql, values, require_transaction)?)
}

fn do_db_run(r: HostRef, conn: u64, sql: &str, values: &[Value], require_transaction: bool) -> PageResult<()> {
  current(&state().inner.lock().unwrap(), r)?;
  state().dbs.run(conn, r.generation, sql, values, require_transaction)?;
  if let Ok(slot) = current_mut(&mut state().inner.lock().unwrap(), r) {
    slot.last_write = Instant::now();
  }
  Ok(())
}

fn do_db_close(r: HostRef, conn: u64) -> PageResult<()> {
  current(&state().inner.lock().unwrap(), r)?;
  Ok(state().dbs.close(conn, r.generation)?)
}

fn do_db_delete(r: HostRef, folder: &str, kind: &str) -> PageResult<()> {
  let path = db_path(r, folder, kind, false)?;
  Ok(state().dbs.delete(&path)?)
}

/// 本体のフォルダに対する、DB でない処理
fn with_folder<T>(r: HostRef, f: impl FnOnce(&DataFolder) -> PageResult<T>) -> PageResult<T> {
  let inner = state().inner.lock().unwrap();
  f(&current(&inner, r)?.folder)
}

fn do_folder_delete_if_empty(r: HostRef, folder: &str) -> PageResult<()> {
  // 消す間は状態の鍵を持たない (DB の接続が閉じるのを待つことがあるため)。フォルダの場所だけを写して使う
  let root = with_folder(r, |f| Ok(f.root().to_owned()))?;
  delete_folder_if_empty_at(&state().dbs, &root, folder)
}

fn delete_folder_if_empty_at(dbs: &Dbs, root: &Path, folder: &str) -> PageResult<()> {
  if !nomie_store::index::is_uuid(folder) {
    return Err(PageError::new("value", "the folder id is not a UUID"));
  }
  let dir = root.join(folder);
  let paths: Vec<PathBuf> = DbKind::ALL.iter().map(|k| dir.join(k.file_name())).collect();
  dbs.with_free(&paths, || {
    if !dir.exists() || paths.iter().any(|p| p.exists()) {
      return Ok(());
    }
    for p in &paths {
      nomie_store::db::remove_db_files(p)?;
    }
    let _ = std::fs::remove_file(dir.join(nomie_store::folder::OPENED_FILE));
    Ok(std::fs::remove_dir(&dir)?)
  })
}

fn do_reassign_done(r: HostRef, folder: &str) -> PageResult<()> {
  let mut inner = state().inner.lock().unwrap();
  let s = current_mut(&mut inner, r)?;
  s.folder.reassign_done(folder)?;
  s.reassign.retain(|f| f != folder);
  Ok(())
}

/// QuickJS の本体の `call` (コマンドの名前と引数は、本体のウィンドウのコマンドと同じ)
// ---- ユーザーのプラグインの写しの置き場所 (change tauri-user-plugins) ----

/// フォルダの置き場所 (初めて使うときに開く)
fn slot_shelf(slot: &mut Slot) -> PageResult<Arc<Shelf>> {
  if let Some(shelf) = &slot.shelf {
    return Ok(shelf.clone());
  }
  let shelf = Arc::new(Shelf::open(slot.folder.root(), slot.folder.db_key())?);
  slot.shelf = Some(shelf.clone());
  Ok(shelf)
}

/// 本体 (本体のウィンドウか QuickJS) のフォルダの置き場所
fn host_shelf(r: HostRef) -> PageResult<Arc<Shelf>> {
  slot_shelf(current_mut(&mut state().inner.lock().unwrap(), r)?)
}

/// 画面のウィンドウのフォルダの置き場所 (フォルダを開いた画面のウィンドウだけ)
fn ui_shelf(label: &str) -> PageResult<Arc<Shelf>> {
  let mut inner = state().inner.lock().unwrap();
  let slot_id = *inner.window_slot.get(label).ok_or_else(|| PageError::new("closed", "no data folder"))?;
  let slot = inner.slots.get_mut(&slot_id).filter(|s| s.ui.contains_key(label)).ok_or_else(|| PageError::new("closed", "no data folder"))?;
  slot_shelf(slot)
}

/// 置き場所の操作。中身は base64 で運ぶ (本体のウィンドウの Worker・QuickJS・画面のウィンドウが同じ JSON の形で呼ぶ)
fn do_shelf(shelf: &Shelf, op: &str, path: &[String], data: Option<&str>) -> PageResult<Value> {
  use base64::Engine as _;
  use base64::engine::general_purpose::STANDARD as B64;
  let key = path_key(path).map_err(|e| PageError::new("value", e))?;
  Ok(match op {
    "list" => json!(shelf.list(&key)?),
    "read" => json!(shelf.read(&key)?.map(|bytes| B64.encode(bytes))),
    "write" => {
      let bytes = B64.decode(data.ok_or_else(|| PageError::new("value", "data is missing"))?).map_err(|e| PageError::new("value", e))?;
      shelf.write(&key, &bytes)?;
      Value::Null
    }
    "remove" => {
      shelf.remove(&key)?;
      Value::Null
    }
    _ => return Err(PageError::new("value", format!("unknown shelf operation {op}"))),
  })
}

fn exec(r: HostRef, cmd: &str, a: &Value) -> PageResult<Value> {
  let str_of = |k: &str| a[k].as_str().map(str::to_owned).ok_or_else(|| PageError::new("value", format!("{k} is missing")));
  let u64_of = |k: &str| a[k].as_u64().ok_or_else(|| PageError::new("value", format!("{k} is missing")));
  let bool_of = |k: &str| a[k].as_bool().ok_or_else(|| PageError::new("value", format!("{k} is missing")));
  let values = || a["values"].as_array().cloned().ok_or_else(|| PageError::new("value", "values is missing"));
  Ok(match cmd {
    "db_open" => json!(do_db_open(r, &str_of("folder")?, &str_of("kind")?, &str_of("mode")?)?),
    "db_all" => json!(do_db_all(r, u64_of("conn")?, &str_of("sql")?, &values()?, bool_of("requireTransaction")?)?),
    "db_run" => json!(do_db_run(r, u64_of("conn")?, &str_of("sql")?, &values()?, bool_of("requireTransaction")?)?),
    "db_close" => json!(do_db_close(r, u64_of("conn")?)?),
    "db_delete" => json!(do_db_delete(r, &str_of("folder")?, &str_of("kind")?)?),
    "folder_list" => json!(with_folder(r, |f| Ok(f.list_folders()?))?),
    "folder_delete_if_empty" => json!(do_folder_delete_if_empty(r, &str_of("folder")?)?),
    "space_free_bytes" => json!(with_folder(r, |f| Ok(f.free_bytes()))?),
    "space_reserve" => json!(with_folder(r, |f| Ok(f.reserve()?))?),
    "space_release" => json!(with_folder(r, |f| Ok(f.release_reserve()?))?),
    "reassign_done" => json!(do_reassign_done(r, &str_of("folder")?)?),
    "host_safe" => json!(current(&state().inner.lock().unwrap(), r)?.safe),
    "shelf_host" => {
      let path: Vec<String> = serde_json::from_value(a["path"].clone()).map_err(|e| PageError::new("value", e))?;
      do_shelf(&*host_shelf(r)?, &str_of("op")?, &path, a["data"].as_str())?
    }
    "device_mark" => json!(crate::device_mark::device_mark()),
    "secret_get_or_create" => {
      let name = str_of("name")?;
      crate::secret_store::check_page_name(&name).map_err(|e| PageError::new("secret", e))?;
      json!(crate::secret_store::get_or_create(&name).map_err(|e| PageError::new("secret", e))?.to_vec())
    }
    _ => return Err(PageError::new("value", format!("unknown command {cmd}"))),
  })
}

// ---- QuickJS の本体 (change android-sync-engine の Decision 1・4) ----

/// QuickJS の本体の外 (DB のコマンドと、画面への中継)
struct EngineBackend {
  r: HostRef,
}

impl nomie_engine::Backend for EngineBackend {
  fn call(&self, cmd: &str, args: Value) -> Result<Value, nomie_engine::CallError> {
    Ok(exec(self.r, cmd, &args)?)
  }

  fn post(&self, message: String) {
    let Ok(v) = serde_json::from_str::<Value>(&message) else {
      return;
    };
    match v["kind"].as_str() {
      Some("send") => {
        let (Some(to), Some(text)) = (v["to"].as_str(), v["text"].as_str()) else {
          return;
        };
        let inner = state().inner.lock().unwrap();
        let channel = current(&inner, self.r).ok().and_then(|s| s.ui.get(to)).and_then(|u| u.channel.as_ref());
        if let Some(c) = channel {
          let _ = c.send(ToUi::Msg { p: text.to_owned() });
        }
      }
      Some("closed") => engine_closed(self.r),
      Some("failed") => engine_failed(self.r, v["message"].as_str().unwrap_or("unknown")),
      _ => {}
    }
  }

  fn ended(&self, error: Option<String>) {
    // 閉じ終えた本体は、もう世代が無い。ほかの終わり方は壊れたとみなす
    engine_failed(self.r, error.as_deref().unwrap_or("the engine thread ended"));
  }
}

/// QuickJS の本体を新しい世代で始める (フォルダは inner に入れてある)
fn start_engine(inner: &mut Inner, slot_id: u64) -> PageResult<()> {
  inner.next_generation += 1;
  let generation = inner.next_generation;
  let slot = inner.slots.get_mut(&slot_id).ok_or_else(|| PageError::new("closed", "no data folder"))?;
  slot.generation = Some(generation);
  slot.last_write = Instant::now();
  let backend = Arc::new(EngineBackend { r: HostRef { slot: slot_id, generation } });
  let engine = nomie_engine::Engine::start(backend, ENGINE_PLATFORM).map_err(|e| PageError::new("internal", e))?;
  engine.post(json!({ "kind": "reassign", "folders": slot.reassign }).to_string());
  for (label, ui) in &slot.ui {
    if ui.channel.is_some() {
      engine.post(ToHost::Open { ui: label.clone() }.engine_message());
    }
  }
  slot.host = HostSink::Engine(engine);
  log::info!("started the engine host (generation {generation})");
  Ok(())
}

/// QuickJS の本体が閉じ終えた: 世代を終え、フォルダを落としてロックを放す
fn engine_closed(r: HostRef) {
  log::info!("the engine host closed (generation {})", r.generation);
  let state = state();
  let mut inner = state.inner.lock().unwrap();
  let Ok(slot) = current_mut(&mut inner, r) else {
    return;
  };
  end_generation(&state.dbs, slot);
  drop_slot_to_chosen(&mut inner, r.slot);
}

/// QuickJS の本体が壊れた: 世代を終え、画面は「開き直す」を出す。裏の持ち分も落ちる
fn engine_failed(r: HostRef, message: &str) {
  let state = state();
  let mut inner = state.inner.lock().unwrap();
  let Ok(slot) = current_mut(&mut inner, r) else {
    return;
  };
  log::error!("the engine host failed: {message}");
  end_generation(&state.dbs, slot);
  drop_slot_to_chosen(&mut inner, r.slot);
}

// ---- 本体のウィンドウのコマンド ----

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostHello {
  generation: u64,
  reassign: Vec<String>,
  /// ユーザーのプラグインの写しを読まずに始める
  safe: bool,
}

/// 本体のページの用意: 世代を受け取る。前の世代があれば終える (ページを読み直した・落ちた)
#[tauri::command]
pub fn host_hello(webview: tauri::Webview) -> PageResult<HostHello> {
  let label = webview.label().to_owned();
  if !is_host_label(&label) {
    return Err(PageError::new("forbidden", "the caller is not a host window"));
  }
  let state = state();
  let mut inner = state.inner.lock().unwrap();
  inner.next_generation += 1;
  let generation = inner.next_generation;
  let slot_id = *inner.window_slot.get(&label).ok_or_else(|| PageError::new("closed", "no data folder"))?;
  let slot = inner.slots.get_mut(&slot_id).ok_or_else(|| PageError::new("closed", "no data folder"))?;
  // 前の世代があれば終える (ページを読み直したか落ちた)。初めての世代では、先につないだ画面に閉じたことを知らせない
  if slot.generation.is_some() {
    end_generation(&state.dbs, slot);
  }
  slot.generation = Some(generation);
  Ok(HostHello { generation, reassign: slot.reassign.clone(), safe: slot.safe })
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> PageResult<T> + Send + 'static) -> PageResult<T> {
  tauri::async_runtime::spawn_blocking(f).await.map_err(|e| PageError::new("internal", e))?
}

#[tauri::command]
pub async fn db_open(webview: tauri::Webview, generation: u64, folder: String, kind: String, mode: String) -> PageResult<Option<u64>> {
  let r = host_ref(webview.label(), generation)?;
  blocking(move || do_db_open(r, &folder, &kind, &mode)).await
}

#[tauri::command]
pub async fn db_all(
  webview: tauri::Webview,
  generation: u64,
  conn: u64,
  sql: String,
  values: Vec<Value>,
  require_transaction: bool,
) -> PageResult<Vec<Value>> {
  let r = host_ref(webview.label(), generation)?;
  blocking(move || do_db_all(r, conn, &sql, &values, require_transaction)).await
}

#[tauri::command]
pub async fn db_run(
  webview: tauri::Webview,
  generation: u64,
  conn: u64,
  sql: String,
  values: Vec<Value>,
  require_transaction: bool,
) -> PageResult<()> {
  let r = host_ref(webview.label(), generation)?;
  blocking(move || do_db_run(r, conn, &sql, &values, require_transaction)).await
}

#[tauri::command]
pub async fn db_close(webview: tauri::Webview, generation: u64, conn: u64) -> PageResult<()> {
  let r = host_ref(webview.label(), generation)?;
  blocking(move || do_db_close(r, conn)).await
}

#[tauri::command]
pub async fn db_delete(webview: tauri::Webview, generation: u64, folder: String, kind: String) -> PageResult<()> {
  let r = host_ref(webview.label(), generation)?;
  blocking(move || do_db_delete(r, &folder, &kind)).await
}

#[tauri::command]
pub async fn folder_list(webview: tauri::Webview, generation: u64) -> PageResult<Vec<String>> {
  let r = host_ref(webview.label(), generation)?;
  blocking(move || with_folder(r, |f| Ok(f.list_folders()?))).await
}

#[tauri::command]
pub async fn folder_delete_if_empty(webview: tauri::Webview, generation: u64, folder: String) -> PageResult<()> {
  let r = host_ref(webview.label(), generation)?;
  blocking(move || do_folder_delete_if_empty(r, &folder)).await
}

#[tauri::command]
pub async fn space_free_bytes(webview: tauri::Webview, generation: u64) -> PageResult<Option<u64>> {
  let r = host_ref(webview.label(), generation)?;
  blocking(move || with_folder(r, |f| Ok(f.free_bytes()))).await
}

#[tauri::command]
pub async fn space_reserve(webview: tauri::Webview, generation: u64) -> PageResult<()> {
  let r = host_ref(webview.label(), generation)?;
  blocking(move || with_folder(r, |f| Ok(f.reserve()?))).await
}

#[tauri::command]
pub async fn space_release(webview: tauri::Webview, generation: u64) -> PageResult<()> {
  let r = host_ref(webview.label(), generation)?;
  blocking(move || with_folder(r, |f| Ok(f.release_reserve()?))).await
}

/// 振り直し終えたフォルダを残りから除く
#[tauri::command]
pub async fn reassign_done(webview: tauri::Webview, generation: u64, folder: String) -> PageResult<()> {
  let r = host_ref(webview.label(), generation)?;
  blocking(move || do_reassign_done(r, &folder)).await
}

/// 本体が閉じ終えた (最後の画面のウィンドウが閉じた後)。接続を閉じ、本体のウィンドウを壊し、ロックを放す
#[tauri::command]
pub fn host_closed(webview: tauri::Webview, app: AppHandle, generation: u64) -> PageResult<()> {
  let label = webview.label().to_owned();
  let r = host_ref(&label, generation)?;
  {
    let state = state();
    let mut inner = state.inner.lock().unwrap();
    let slot = current_mut(&mut inner, r)?;
    if !slot.ui.is_empty() {
      // 閉じる途中に画面のウィンドウが足された: 閉じない
      return Ok(());
    }
    end_generation(&state.dbs, slot);
    inner.window_slot.remove(&label);
    // フォルダを落とすとロックを放す (DB は上で閉じ終えている)
    inner.slots.remove(&r.slot);
  }
  if let Some(w) = app.get_webview_window(&label) {
    let _ = w.destroy();
  }
  Ok(())
}

// ---- 中継 (Decision 4) ----

/// 通り道をつなぐ。本体のウィンドウは本体の通り道を、画面のウィンドウは自分の通り道を登録する
#[tauri::command]
pub fn relay_connect_host(webview: tauri::Webview, generation: u64, channel: Channel<ToHost>) -> PageResult<()> {
  let r = host_ref(webview.label(), generation)?;
  let mut inner = state().inner.lock().unwrap();
  let slot = current_mut(&mut inner, r)?;
  // 先につないだ画面のウィンドウを知らせる
  for ui in slot.ui.iter().filter(|(_, u)| u.channel.is_some()).map(|(l, _)| l.clone()).collect::<Vec<_>>() {
    let _ = channel.send(ToHost::Open { ui });
  }
  slot.host = HostSink::Channel(channel);
  Ok(())
}

#[tauri::command]
pub fn relay_connect_ui(webview: tauri::Webview, channel: Channel<ToUi>) -> PageResult<()> {
  let label = ui_label(&webview)?;
  let mut inner = state().inner.lock().unwrap();
  let slot_id = *inner.window_slot.get(&label).ok_or_else(|| PageError::new("closed", "no data folder"))?;
  let slot = inner.slots.get_mut(&slot_id).ok_or_else(|| PageError::new("closed", "no data folder"))?;
  let ui = slot.ui.get_mut(&label).ok_or_else(|| PageError::new("closed", "no data folder"))?;
  let reloaded = ui.channel.replace(channel).is_some();
  if slot.host.connected() {
    if reloaded {
      let _ = slot.host.send(ToHost::Closed { ui: label.clone() });
    }
    let _ = slot.host.send(ToHost::Open { ui: label });
  }
  Ok(())
}

/// 画面のウィンドウから、そのフォルダの本体へ送る
#[tauri::command]
pub fn relay_send_ui(webview: tauri::Webview, text: String) -> PageResult<()> {
  let label = ui_label(&webview)?;
  let inner = state().inner.lock().unwrap();
  let slot = inner.window_slot.get(&label).and_then(|s| inner.slots.get(s)).ok_or_else(|| PageError::new("closed", "no data folder"))?;
  slot.host.send(ToHost::Msg { ui: label, p: text }).map_err(|e| PageError::new("closed", e))
}

/// 本体から、そのフォルダの画面のウィンドウへ送る
#[tauri::command]
pub fn relay_send_host(webview: tauri::Webview, generation: u64, to: String, text: String) -> PageResult<()> {
  let r = host_ref(webview.label(), generation)?;
  let inner = state().inner.lock().unwrap();
  let ui = current(&inner, r)?.ui.get(&to).ok_or_else(|| PageError::new("closed", "no such window in this data folder"))?;
  let channel = ui.channel.as_ref().ok_or_else(|| PageError::new("closed", "the window is not connected"))?;
  channel.send(ToUi::Msg { p: text }).map_err(|e| PageError::new("closed", e))
}

// ---- ユーザーのプラグインの写しのコマンド (change tauri-user-plugins) ----

/// 画面のウィンドウから、開いたフォルダの写しの置き場所を使う (プラグインの画面の取り込み・ページの読み込み)
#[tauri::command]
pub async fn shelf_ui(webview: tauri::Webview, op: String, path: Vec<String>, data: Option<String>) -> PageResult<Value> {
  let label = ui_label(&webview)?;
  blocking(move || do_shelf(&*ui_shelf(&label)?, &op, &path, data.as_deref())).await
}

/// 本体のウィンドウから、そのフォルダの写しの置き場所を使う (用意の前の読み込みと、読み込みの結果)
#[tauri::command]
pub async fn shelf_host(webview: tauri::Webview, generation: u64, op: String, path: Vec<String>, data: Option<String>) -> PageResult<Value> {
  let r = host_ref(webview.label(), generation)?;
  blocking(move || do_shelf(&*host_shelf(r)?, &op, &path, data.as_deref())).await
}

/// 画面のウィンドウから、そのフォルダの本体を始め直す (写しを入れた・消した・戻したのを本体に読ませる。design の Decision 5)。
/// `safe` なら、次の本体は写しを読まない。今の世代を終え (画面は閉じた知らせを受ける)、PC は本体のウィンドウのページを読み直し、QuickJS は新しい世代で始める。
/// 呼んだ画面は、続けてページを読み直す
#[tauri::command]
pub fn folder_restart_host(webview: tauri::Webview, app: AppHandle, safe: bool) -> PageResult<()> {
  let label = ui_label(&webview)?;
  let state = state();
  let host = {
    let mut inner = state.inner.lock().unwrap();
    let slot_id = *inner.window_slot.get(&label).ok_or_else(|| PageError::new("closed", "no data folder"))?;
    let slot = inner.slots.get_mut(&slot_id).filter(|s| s.ui.contains_key(&label) && !s.closing).ok_or_else(|| PageError::new("closed", "no data folder"))?;
    slot.safe = safe;
    end_generation(&state.dbs, slot);
    if slot.engine {
      start_engine(&mut inner, slot_id)?;
      None
    } else {
      Some(slot.host_label.clone())
    }
  };
  if let Some(host) = host {
    let window = app.get_webview_window(&host).ok_or_else(|| PageError::new("closed", "no host window"))?;
    window.eval("location.reload()").map_err(|e| PageError::new("internal", e))?;
  }
  Ok(())
}

// ---- 画面のウィンドウのコマンド ----

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UiState {
  /// 開いたデータのフォルダの表示の名前。開いていなければ null
  name: Option<String>,
  /// 開く場所を選んである (起動の引数か既定のフォルダ)
  chosen: bool,
  /// 既定のデータのフォルダを決めてある
  has_default: bool,
  /// 開いたフォルダの本体が、ユーザーのプラグインの写しを読まずに始めた (change tauri-user-plugins)
  safe: bool,
}

fn ui_label(webview: &tauri::Webview) -> PageResult<String> {
  let label = webview.label().to_owned();
  if is_ui_label(&label) { Ok(label) } else { Err(PageError::new("forbidden", "the caller is not a window")) }
}

#[tauri::command]
pub fn folder_state(webview: tauri::Webview) -> PageResult<UiState> {
  let label = ui_label(&webview)?;
  // Android: 戻るボタンで Activity が壊れると、1 つのウィンドウの選んだ場所も外れる。プロセスが残って (常時の同期の本体があって) 開き直したら、
  // また同じ場所を選ぶ (開くと、動いている本体に足される)
  #[cfg(mobile)]
  {
    let attached = state().inner.lock().unwrap().window_slot.contains_key(&label);
    if !attached {
      choose_mobile_folder();
    }
  }
  let inner = state().inner.lock().unwrap();
  let slot = inner.window_slot.get(&label).and_then(|s| inner.slots.get(s));
  let name = slot.map(|s| s.folder.name().to_owned());
  let safe = slot.is_some_and(|s| s.safe);
  Ok(UiState { name, chosen: inner.chosen.contains_key(&label), has_default: default_folder().is_some(), safe })
}

/// 場所を選ぶ (Rust のダイアログ)。選んだ場所は JS に返さない
#[tauri::command]
pub async fn folder_choose(webview: tauri::Webview, app: AppHandle) -> PageResult<bool> {
  let label = ui_label(&webview)?;
  #[cfg(desktop)]
  let picked = {
    let dialog_app = app.clone();
    blocking(move || Ok(crate::dialog::pick_folder(&dialog_app))).await?
  };
  #[cfg(mobile)]
  let picked: Option<PathBuf> = {
    let _ = app;
    None
  };
  let Some(path) = picked else { return Ok(false) };
  // 選ぶ画面から別の場所を選んだ: 前のフォルダを離れる (change tab-shell)
  crate::ui_session::leave(&label);
  state().inner.lock().unwrap().chosen.insert(label, path);
  Ok(true)
}

/// 場所を打ち込んで選ぶ
#[tauri::command]
pub fn folder_choose_path(webview: tauri::Webview, path: String) -> PageResult<()> {
  let label = ui_label(&webview)?;
  if path.trim().is_empty() {
    return Err(PageError::new("value", "the path is empty"));
  }
  crate::ui_session::leave(&label);
  state().inner.lock().unwrap().chosen.insert(label, PathBuf::from(path.trim()));
  Ok(())
}

fn chosen_of(label: &str) -> PageResult<PathBuf> {
  state().inner.lock().unwrap().chosen.get(label).cloned().ok_or_else(|| PageError::new("value", "no folder is chosen"))
}

/// 選んだ場所を開く。合言葉は、自分の端末の包みが無いか合わないときに要る
#[tauri::command]
pub async fn folder_open(webview: tauri::Webview, app: AppHandle, passphrase: Option<String>) -> PageResult<String> {
  let label = ui_label(&webview)?;
  let path = chosen_of(&label)?;
  let at = path.clone();
  attach(&app, &label, &path, move |table| {
    let secret = device_secret();
    DataFolder::open(
      &at,
      OpenArgs { device_secret: secret.as_ref().map(|s| s.as_slice()), passphrase: passphrase.as_deref(), opened_table: Some(table) },
    )
  })
  .await
}

/// 選んだ場所に新しいデータのフォルダを作って開く。合言葉は 12 文字以上
#[tauri::command]
pub async fn folder_create(webview: tauri::Webview, app: AppHandle, name: String, passphrase: String) -> PageResult<String> {
  let label = ui_label(&webview)?;
  if passphrase.chars().count() < 12 {
    return Err(PageError::new("short-passphrase", "the passphrase needs 12 characters or more"));
  }
  let path = chosen_of(&label)?;
  let at = path.clone();
  attach(&app, &label, &path, move |table| {
    let secret = device_secret();
    DataFolder::create(&at, &name, &passphrase, secret.as_ref().map(|s| s.as_slice()), Some(table), KdfCost::default())
  })
  .await
}

/// 同じ場所が開いていれば、窓を足してそのフォルダの名前を返す。閉じる途中なら誤り
/// 開いているフォルダに窓を足す。返すのは表示の名前と、フォルダの番号と、戻すタブのウィンドウの state (change tab-shell。表に結び付いたウィンドウがあれば戻さない)
fn join_open_slot(
  app: &AppHandle,
  inner: &mut Inner,
  label: &str,
  canon: &Path,
  device_secret: Option<[u8; 32]>,
) -> Option<PageResult<(String, u64, Vec<String>)>> {
  if let Some((id, name)) = inner.slots.iter().find(|(_, s)| s.canonical == canon && !s.closing).map(|(id, s)| (*id, s.folder.name().to_owned())) {
    inner.window_slot.insert(label.to_owned(), id);
    let slot = inner.slots.get_mut(&id).expect("slot");
    slot.ui.insert(label.to_owned(), UiSlot { channel: None });
    let extra = crate::ui_session::bind(app, canon, label, &slot.folder, device_secret);
    inner.chosen.remove(label);
    return Some(Ok((name, id, extra)));
  }
  if inner.slots.values().any(|s| s.canonical == canon) {
    return Some(Err(PageError::new("closing", "the data folder is still closing")));
  }
  None
}

/// 開いたフォルダを入れる (本体はまだ始めない)。返すのはフォルダの番号と本体のラベル
fn insert_slot(inner: &mut Inner, canon: PathBuf, opened: nomie_store::folder::Opened, engine: bool) -> (u64, String) {
  inner.next_slot += 1;
  inner.next_window += 1;
  let slot_id = inner.next_slot;
  let host_label = if engine { format!("engine-{}", inner.next_window) } else { format!("host-{}", inner.next_window) };
  inner.slots.insert(
    slot_id,
    Slot {
      canonical: canon,
      folder: opened.folder,
      reassign: opened.reassign,
      host_label: host_label.clone(),
      engine,
      generation: None,
      host: HostSink::None,
      ui: HashMap::new(),
      holds: Holds::default(),
      last_write: Instant::now(),
      closing: false,
      shelf: None,
      safe: false,
    },
  );
  inner.window_slot.insert(host_label.clone(), slot_id);
  (slot_id, host_label)
}

/// 開くか作り、窓をそのフォルダに結び付け、本体を始める。同じ場所が開いていれば、その本体に窓を足す
async fn attach(
  app: &AppHandle,
  label: &str,
  path: &Path,
  open: impl FnOnce(&OpenedTable) -> Result<nomie_store::folder::Opened, OpenError> + Send + 'static,
) -> PageResult<String> {
  // タブを残すファイルの名前に使う端末の秘密。保管庫を読むので async の外で読む
  let device_secret = blocking(|| Ok(device_secret_for_sessions())).await?;
  let state = state();
  let root = nomie_store::folder::root_of(path);
  let canon = canonical(&root);
  // 同じ場所が開いていれば、窓を足すだけ (Android では、裏の処理が先に開いた本体に足す)
  let joined = join_open_slot(app, &mut state.inner.lock().unwrap(), label, &canon, device_secret);
  if let Some(result) = joined {
    let (name, id, extra) = result?;
    restore_windows(app, id, extra);
    return Ok(name);
  }
  let table = opened_table()?;
  let opened = match blocking(move || Ok(open(&table)?)).await {
    Ok(opened) => opened,
    Err(e) if e.code == "in-use" => {
      // 裏の処理が同じフォルダを開いている途中だった: 入れ終わるのを少し待って、足す
      blocking(|| {
        std::thread::sleep(Duration::from_millis(500));
        Ok(())
      })
      .await?;
      let joined = join_open_slot(app, &mut state.inner.lock().unwrap(), label, &canon, device_secret);
      let (name, id, extra) = joined.unwrap_or(Err(e))?;
      restore_windows(app, id, extra);
      return Ok(name);
    }
    Err(e) => return Err(e),
  };
  let name = opened.folder.name().to_owned();
  let engine = uses_engine();
  let host_label = {
    let mut inner = state.inner.lock().unwrap();
    let (slot_id, host_label) = insert_slot(&mut inner, canon, opened, engine);
    inner.slots.get_mut(&slot_id).expect("slot").ui.insert(label.to_owned(), UiSlot { channel: None });
    inner.window_slot.insert(label.to_owned(), slot_id);
    inner.chosen.remove(label);
    if engine {
      if let Err(e) = start_engine(&mut inner, slot_id) {
        drop_slot_to_chosen(&mut inner, slot_id);
        return Err(e);
      }
    }
    let slot = &inner.slots[&slot_id];
    let extra = crate::ui_session::bind(app, &slot.canonical, label, &slot.folder, device_secret);
    (host_label, slot_id, extra)
  };
  let (host_label, slot_id, extra) = host_label;
  if !engine {
    create_host_window(app, &host_label).map_err(|e| PageError::new("internal", e))?;
  }
  restore_windows(app, slot_id, extra);
  #[cfg(desktop)]
  if let Some(w) = app.get_webview_window(label) {
    let _ = w.set_title(&format!("{name} - nomie"));
  }
  Ok(name)
}

/// 戻したタブのうち、ウィンドウの無いものごとに画面のウィンドウを作る (PC。Android は 1 つのウィンドウだけ)
fn restore_windows(app: &AppHandle, slot: u64, extra: Vec<String>) {
  if cfg!(mobile) {
    return;
  }
  for state in extra {
    if let Err(e) = create_ui_window_with_state(app, Some(slot), None, Some(state)) {
      log::error!("could not reopen a window: {e}");
    }
  }
}

/// 閉じる途中で止まったデータのフォルダの本体を終える (「前の終了を待っています」の強制終了。design のユーザーが判断する点の 6)。
/// 終えるのは、選んだ場所のフォルダの本体の世代だけ。接続を閉じ、本体のウィンドウを壊してロックを放す
#[tauri::command]
pub fn folder_force_end(webview: tauri::Webview, app: AppHandle) -> PageResult<()> {
  let label = ui_label(&webview)?;
  let state = state();
  let host = {
    let mut inner = state.inner.lock().unwrap();
    let path = inner.chosen.get(&label).cloned().ok_or_else(|| PageError::new("value", "no folder is chosen"))?;
    let canon = canonical(&nomie_store::folder::root_of(&path));
    let Some(id) = inner.slots.iter().find(|(_, s)| s.canonical == canon && s.closing).map(|(id, _)| *id) else {
      return Ok(());
    };
    let slot = inner.slots.get_mut(&id).expect("slot");
    end_generation(&state.dbs, slot);
    if slot.engine {
      // QuickJS の本体にウィンドウは無い: その場でフォルダを落とす
      drop_slot_to_chosen(&mut inner, id);
      return Ok(());
    }
    slot.host_label.clone()
  };
  // 本体のウィンドウを壊すと、on_window_destroyed がフォルダを閉じてロックを放す
  if let Some(w) = app.get_webview_window(&host) {
    let _ = w.destroy();
  }
  Ok(())
}

/// 開いたデータのフォルダの合言葉を変える
#[tauri::command]
pub async fn folder_change_passphrase(webview: tauri::Webview, passphrase: String) -> PageResult<()> {
  let label = ui_label(&webview)?;
  if passphrase.chars().count() < 12 {
    return Err(PageError::new("short-passphrase", "the passphrase needs 12 characters or more"));
  }
  blocking(move || {
    let mut inner = state().inner.lock().unwrap();
    let slot = *inner.window_slot.get(&label).ok_or_else(|| PageError::new("closed", "no data folder"))?;
    Ok(inner.slots.get_mut(&slot).expect("slot").folder.change_passphrase(&passphrase, KdfCost::default())?)
  })
  .await
}

/// 開いたデータのフォルダをこの PC の既定にする / 既定を外す
#[tauri::command]
pub fn folder_set_default(webview: tauri::Webview, on: bool) -> PageResult<()> {
  let label = ui_label(&webview)?;
  if !on {
    return write_default_folder(None);
  }
  let root = {
    let inner = state().inner.lock().unwrap();
    let slot = inner.window_slot.get(&label).and_then(|s| inner.slots.get(s)).ok_or_else(|| PageError::new("closed", "no data folder"))?;
    slot.canonical.clone()
  };
  write_default_folder(Some(&root))
}

/// 同じデータのフォルダの画面のウィンドウを足す。
/// 非同期のコマンドにする (Windows では、同期のコマンドの中でウィンドウを作ると、作り終わらずに止まる。2026-12-25 に Windows で確かめた)
#[tauri::command]
pub async fn window_open_ui(webview: tauri::Webview, app: AppHandle) -> PageResult<()> {
  let label = ui_label(&webview)?;
  let slot = state().inner.lock().unwrap().window_slot.get(&label).copied();
  create_ui_window(&app, slot, None).map_err(|e| PageError::new("internal", e))?;
  Ok(())
}

/// Android の画面と裏の処理が開く場所: 既定のデータのフォルダか、無ければアプリの中のフォルダ
/// (change tauri-data-folder の design の Decision 8。アプリを消すと消える。共有ストレージに置くのは tasks 3.3)
pub fn mobile_folder() -> Option<PathBuf> {
  default_folder().or_else(|| app_data().ok().map(|d| d.join("data-folder")))
}

/// Android: 1 つのウィンドウの選んだ場所を決める
#[cfg(mobile)]
pub fn choose_mobile_folder() {
  if let Some(p) = mobile_folder() {
    state().inner.lock().unwrap().chosen.insert(MOBILE_LABEL.to_owned(), p);
  }
}

/// QuickJS の本体が開いているフォルダがあるか (PC の確かめで、最後のウィンドウを閉じた後に本体が閉じ終えるまでアプリを終えない)
pub fn engines_open() -> bool {
  state().inner.lock().unwrap().slots.values().any(|s| s.engine)
}

/// 裏の同期 (定期の 1 回・常時のサービス) が QuickJS の本体を持っているか。
/// Android で戻るキーで画面を閉じたとき (ExitRequested)、本体が閉じ終えるのを待つかを決める
pub fn background_held() -> bool {
  state().inner.lock().unwrap().slots.values().any(|s| s.engine && !s.holds.is_empty())
}

// ---- 裏での同期 (change android-sync-engine の Decision 6・7) ----

/// 裏の 1 回の結果 (Kotlin の画面の文言と結び付く)
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RunOutcome {
  /// 追いついた (常時では、始めた)
  Synced,
  /// 時間の上限で切り上げた
  TimeLimit,
  /// まだデータのフォルダを作っていない
  NoFolder,
  /// 端末の包みで開けない (合言葉が要る)
  NeedsPassphrase,
  /// そのほかの失敗 (誤りの種類)
  Failed(String),
}

impl RunOutcome {
  /// Kotlin に返す文字列
  pub fn code(&self) -> String {
    match self {
      RunOutcome::Synced => "synced".into(),
      RunOutcome::TimeLimit => "time-limit".into(),
      RunOutcome::NoFolder => "no-folder".into(),
      RunOutcome::NeedsPassphrase => "needs-passphrase".into(),
      RunOutcome::Failed(c) => format!("failed:{c}"),
    }
  }
}

/// つないでから「追いついた」とみなすまでの最短の時間と、書き込みが止まってから待つ時間 (design の Decision 7)
const SETTLE_MIN: Duration = Duration::from_secs(20);
const SETTLE_QUIET: Duration = Duration::from_secs(10);

/// 裏の処理の持ち分を足す。フォルダが開いていなければ、端末の秘密で開いて QuickJS の本体を始める
fn acquire(path: &Path, hold: Hold) -> Result<u64, RunOutcome> {
  let state = state();
  let canon = canonical(&nomie_store::folder::root_of(path));
  let deadline = Instant::now() + Duration::from_secs(15);
  loop {
    {
      let mut inner = state.inner.lock().unwrap();
      let found = inner.slots.iter().find(|(_, s)| s.canonical == canon).map(|(id, s)| (*id, s.closing, s.engine));
      match found {
        Some((id, false, true)) => {
          let slot = inner.slots.get_mut(&id).expect("slot");
          match hold {
            Hold::Periodic => slot.holds.periodic += 1,
            Hold::Always => slot.holds.always = true,
          }
          return Ok(id);
        }
        Some((_, false, false)) => return Err(RunOutcome::Failed("window-host".into())),
        Some((_, true, _)) => {}
        None => break,
      }
    }
    // 閉じる途中: 閉じ終えるのを待ってから開き直す
    if Instant::now() > deadline {
      return Err(RunOutcome::Failed("closing".into()));
    }
    std::thread::sleep(Duration::from_millis(200));
  }
  if !path.join(nomie_store::index::INDEX_FILE).exists() {
    return Err(RunOutcome::NoFolder);
  }
  let table = opened_table().map_err(|e| RunOutcome::Failed(e.code))?;
  let Some(secret) = device_secret() else {
    return Err(RunOutcome::NeedsPassphrase);
  };
  let opened = match DataFolder::open(path, OpenArgs { device_secret: Some(&secret), passphrase: None, opened_table: Some(&table) }) {
    Ok(o) => o,
    Err(OpenError::NeedPassphrase { .. } | OpenError::WrongPassphrase) => {
      return Err(RunOutcome::NeedsPassphrase);
    }
    // 画面が同じフォルダを開く途中だった: もう一度足す
    Err(OpenError::InUse) => {
      std::thread::sleep(Duration::from_millis(500));
      return acquire_existing(&canon, hold).ok_or(RunOutcome::Failed("in-use".into()));
    }
    Err(e) => return Err(RunOutcome::Failed(e.code().into())),
  };
  let mut inner = state.inner.lock().unwrap();
  let (slot_id, _) = insert_slot(&mut inner, canon, opened, true);
  {
    let slot = inner.slots.get_mut(&slot_id).expect("slot");
    match hold {
      Hold::Periodic => slot.holds.periodic += 1,
      Hold::Always => slot.holds.always = true,
    }
  }
  if let Err(e) = start_engine(&mut inner, slot_id) {
    drop_slot_to_chosen(&mut inner, slot_id);
    return Err(RunOutcome::Failed(e.code));
  }
  Ok(slot_id)
}

fn acquire_existing(canon: &Path, hold: Hold) -> Option<u64> {
  let mut inner = state().inner.lock().unwrap();
  let (id, slot) = inner.slots.iter_mut().find(|(_, s)| s.canonical == canon && !s.closing && s.engine)?;
  match hold {
    Hold::Periodic => slot.holds.periodic += 1,
    Hold::Always => slot.holds.always = true,
  }
  Some(*id)
}

/// 裏の処理の持ち分を外す。誰も使っていなければ本体を閉じる
fn release(slot_id: u64, hold: Hold) {
  let mut inner = state().inner.lock().unwrap();
  let Some(slot) = inner.slots.get_mut(&slot_id) else {
    return;
  };
  match hold {
    Hold::Periodic => slot.holds.periodic = slot.holds.periodic.saturating_sub(1),
    Hold::Always => slot.holds.always = false,
  }
  close_if_unused(slot);
}

/// 定期の 1 回: 本体を動かし、追いつくか `max` で切り上げる。呼んだ thread を止める
pub fn run_once(path: &Path, max: Duration) -> RunOutcome {
  let slot_id = match acquire(path, Hold::Periodic) {
    Ok(id) => id,
    Err(outcome) => return outcome,
  };
  let start = Instant::now();
  let outcome = loop {
    std::thread::sleep(Duration::from_millis(500));
    let last_write = {
      let inner = state().inner.lock().unwrap();
      match inner.slots.get(&slot_id) {
        Some(s) if s.generation.is_some() => s.last_write,
        _ => break RunOutcome::Failed("engine-ended".into()),
      }
    };
    if start.elapsed() >= max {
      break RunOutcome::TimeLimit;
    }
    if start.elapsed() >= SETTLE_MIN && last_write.max(start).elapsed() >= SETTLE_QUIET {
      break RunOutcome::Synced;
    }
  };
  release(slot_id, Hold::Periodic);
  // 本体を閉じ始めたなら、DB を閉じ終えるまで待つ (WorkManager はこの後にプロセスを止めうる)
  let deadline = Instant::now() + Duration::from_secs(10);
  while Instant::now() < deadline && state().inner.lock().unwrap().slots.get(&slot_id).is_some_and(|s| s.closing) {
    std::thread::sleep(Duration::from_millis(100));
  }
  outcome
}

/// 常時の持ち分を足す・外す
pub fn set_always(path: &Path, on: bool) -> RunOutcome {
  let canon = canonical(&nomie_store::folder::root_of(path));
  let existing = state().inner.lock().unwrap().slots.iter().find(|(_, s)| s.canonical == canon && s.engine && !s.closing).map(|(id, _)| *id);
  if on {
    match acquire(path, Hold::Always) {
      Ok(_) => RunOutcome::Synced,
      Err(outcome) => outcome,
    }
  } else {
    if let Some(id) = existing {
      release(id, Hold::Always);
    }
    RunOutcome::Synced
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn labels() {
    assert!(is_host_label("host-1"));
    assert!(!is_host_label("host-"));
    assert!(!is_host_label("host-1x"));
    assert!(!is_host_label("ui-1"));
    assert!(!is_host_label("main"), "Android の画面のウィンドウは本体でない");
    assert!(is_ui_label("ui-12"));
    assert!(!is_ui_label("main"));
  }

  #[test]
  fn host_check() {
    let current = |s: u64| if s == 7 { Some(3) } else { None };
    assert_eq!(check_host("host-2", Some(7), current, 3).unwrap(), 7);
    assert_eq!(check_host("ui-2", Some(7), current, 3).unwrap_err().code, "forbidden", "画面のウィンドウは DB を使えない");
    assert_eq!(check_host("host-2", Some(7), current, 2).unwrap_err().code, "closed", "終わった世代は使えない");
    assert_eq!(check_host("host-2", None, current, 3).unwrap_err().code, "closed");
  }

  #[test]
  fn holds() {
    assert!(Holds::default().is_empty());
    assert!(!Holds { periodic: 1, always: false }.is_empty(), "定期の 1 回が動いている");
    assert!(!Holds { periodic: 0, always: true }.is_empty(), "常時のサービスが動いている");
  }

  #[test]
  fn engine_messages() {
    assert_eq!(ToHost::Close.engine_message(), r#"{"kind":"close"}"#);
    let v: Value = serde_json::from_str(&ToHost::Msg { ui: "main".into(), p: "x".into() }.engine_message()).unwrap();
    assert_eq!(v, json!({ "kind": "relay", "t": "msg", "ui": "main", "p": "x" }));
  }
}
