//! データのフォルダとウィンドウの組 (change tauri-data-folder の design の Decision 1〜7)。
//! - 画面のウィンドウ (`ui-<連番>`) はデータのフォルダを選んで開き、開くと、そのフォルダの本体のウィンドウ (`host-<連番>`、見えない) を作る
//! - 本体のウィンドウのページは `host_hello` で世代を受け取り、DB のコマンドを世代と一緒に呼ぶ。世代が終わると Rust が接続を閉じる
//! - 画面と本体の間の知らせは Rust が中継する (`relay_connect`・`relay_send`)。送り先はウィンドウのラベルから Rust が決める
//! - JS にはデータのフォルダの場所を渡さない (目印の `name` だけ)。場所はログにも出さない (spec の「PC に位置を残さない」)

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use nomie_store::db::{DbError, Dbs, OpenMode};
use nomie_store::folder::{DataFolder, DbKind, KdfCost, OpenArgs, OpenError, OpenedTable};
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
  /// 最後の画面のウィンドウが閉じたので、本体を閉じる
  Close,
}

/// 画面の側に中継する知らせ
#[derive(Serialize, Clone)]
#[serde(tag = "t", rename_all = "camelCase")]
pub enum ToUi {
  Msg { p: String },
  /// 本体の世代が終わった (画面は閉じた状態にして「開き直す」を出す)
  Ended,
}

struct UiSlot {
  channel: Option<Channel<ToUi>>,
}

struct Slot {
  /// 正規化した場所 (プロセスの中で同じフォルダを見分ける)
  canonical: PathBuf,
  folder: DataFolder,
  reassign: Vec<String>,
  host_label: String,
  generation: Option<u64>,
  host_channel: Option<Channel<ToHost>>,
  ui: HashMap<String, UiSlot>,
  closing: bool,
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

impl Default for State {
  fn default() -> Self {
    State { dbs: Arc::new(Dbs::new()), inner: Mutex::new(Inner::default()) }
  }
}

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

type PageResult<T> = Result<T, PageError>;

fn app_data(app: &AppHandle) -> PageResult<PathBuf> {
  app.path().app_local_data_dir().map_err(|e| PageError::new("io", e))
}

fn opened_table(app: &AppHandle) -> PageResult<OpenedTable> {
  Ok(OpenedTable { path: app_data(app)?.join("opened-counts.json") })
}

fn settings_path(app: &AppHandle) -> PageResult<PathBuf> {
  Ok(app_data(app)?.join("settings.json"))
}

/// 使う人が決めた既定のデータのフォルダ (設定はこれだけを持つ。前回開いたフォルダは覚えない)
pub fn default_folder(app: &AppHandle) -> Option<PathBuf> {
  let text = std::fs::read(settings_path(app).ok()?).ok()?;
  let v: Value = serde_json::from_slice(&text).ok()?;
  v["defaultDataFolder"].as_str().map(PathBuf::from)
}

fn write_default_folder(app: &AppHandle, path: Option<&Path>) -> PageResult<()> {
  let p = settings_path(app)?;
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
  let state = app.state::<State>();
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
  let title = slot
    .and_then(|s| state.inner.lock().unwrap().slots.get(&s).map(|x| format!("{} - nomie", x.folder.name())))
    .unwrap_or_else(|| "nomie".into());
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
  let state = app.state::<State>();
  let slot = {
    let inner = state.inner.lock().unwrap();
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
        let inner = state.inner.lock().unwrap();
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
    if label.starts_with("ui-")
      && app.get_webview_window(label).and_then(|w| w.is_focused().ok()).unwrap_or(false)
    {
      return Some(*slot);
    }
  }
  inner.slots.iter().filter(|(_, s)| !s.closing).map(|(id, _)| *id).max()
}

/// 画面のウィンドウが閉じた。最後の窓なら本体に閉じることを頼む
pub fn on_window_destroyed(app: &AppHandle, label: &str) {
  crate::ui_session::forget_quit_listener(label);
  let state = app.state::<State>();
  let mut inner = state.inner.lock().unwrap();
  inner.chosen.remove(label);
  let Some(slot_id) = inner.window_slot.remove(label) else {
    // 本体が終わって開き直すのを待っていた画面のウィンドウが閉じた (change tab-shell)
    if is_ui_label(label) {
      crate::ui_session::leave(label);
    }
    return;
  };
  // 本体のウィンドウか (Android は画面と本体を兼ねる 1 つのウィンドウ)
  if inner.slots.get(&slot_id).is_some_and(|s| s.host_label == label) {
    // 本体のウィンドウが壊れた: 世代を終え、フォルダを閉じる
    if let Some(slot) = inner.slots.get_mut(&slot_id) {
      if let Some(g) = slot.generation.take() {
        state.dbs.close_owner(g);
      }
      for ui in slot.ui.values() {
        if let Some(c) = &ui.channel {
          let _ = c.send(ToUi::Ended);
        }
      }
    }
    // 画面のウィンドウは、読み直すと同じ場所を開き直せるように、場所を選んだ状態に戻す (場所は Rust の中だけ)
    let (labels, root): (Vec<String>, Option<PathBuf>) = inner
      .slots
      .get(&slot_id)
      .map(|s| (s.ui.keys().cloned().collect(), Some(s.canonical.clone())))
      .unwrap_or_default();
    for l in &labels {
      crate::ui_session::park(l);
      inner.window_slot.remove(l);
      if let Some(r) = &root {
        inner.chosen.insert(l.clone(), r.clone());
      }
    }
    inner.slots.remove(&slot_id);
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
  let Some(slot) = inner.slots.get_mut(&slot_id) else { return };
  slot.ui.remove(label);
  crate::ui_session::leave(label);
  if let Some(c) = &slot.host_channel {
    let _ = c.send(ToHost::Closed { ui: label.to_owned() });
  }
  if slot.ui.is_empty() {
    slot.closing = true;
    match &slot.host_channel {
      Some(c) if slot.generation.is_some() => {
        let _ = c.send(ToHost::Close);
      }
      _ => {
        // 本体がまだつないでいない: すぐ閉じる
        let host = slot.host_label.clone();
        drop(inner);
        if let Some(w) = app.get_webview_window(&host) {
          let _ = w.destroy();
        }
      }
    }
  }
}

/// 世代を終える (接続を閉じ、画面に知らせる)
fn end_generation(dbs: &Dbs, slot: &mut Slot) {
  if let Some(g) = slot.generation.take() {
    dbs.close_owner(g);
  }
  slot.host_channel = None;
  for ui in slot.ui.values_mut() {
    if let Some(c) = ui.channel.take() {
      let _ = c.send(ToUi::Ended);
    }
  }
}

/// すべてのデータのフォルダの本体の世代を終え、本体のウィンドウを壊す (保管庫の鍵を作り直した後。画面は「開き直す」を出す)
pub fn end_all_hosts(app: &AppHandle) {
  let state = app.state::<State>();
  let hosts: Vec<String> = {
    let mut inner = state.inner.lock().unwrap();
    let mut hosts = Vec::new();
    for slot in inner.slots.values_mut() {
      end_generation(&state.dbs, slot);
      hosts.push(slot.host_label.clone());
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

/// Android の 1 つのウィンドウのラベル。画面と本体を兼ねる (design の Decision 8)
pub const MOBILE_LABEL: &str = "main";

/// 本体のウィンドウのラベルか (Android は 1 つのウィンドウが本体を兼ねる)
pub fn is_host_label(label: &str) -> bool {
  (cfg!(mobile) && label == MOBILE_LABEL) || label.strip_prefix("host-").is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
}

/// 画面のウィンドウのラベルか (Android は 1 つのウィンドウが画面を兼ねる)
pub fn is_ui_label(label: &str) -> bool {
  (cfg!(mobile) && label == MOBILE_LABEL) || label.strip_prefix("ui-").is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
}

/// 呼び元が、今の世代の本体のウィンドウか。そうならそのフォルダの番号
fn host_slot(inner: &Inner, label: &str, generation: u64) -> PageResult<u64> {
  check_host(label, inner.window_slot.get(label).copied(), |s| inner.slots.get(&s).and_then(|x| x.generation), generation)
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

// ---- 本体のウィンドウのコマンド ----

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostHello {
  generation: u64,
  reassign: Vec<String>,
}

/// 本体のページの用意: 世代を受け取る。前の世代があれば終える (ページを読み直した・落ちた)
#[tauri::command]
pub fn host_hello(webview: tauri::Webview, state: tauri::State<'_, State>) -> PageResult<HostHello> {
  let label = webview.label().to_owned();
  if !is_host_label(&label) {
    return Err(PageError::new("forbidden", "the caller is not a host window"));
  }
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
  Ok(HostHello { generation, reassign: slot.reassign.clone() })
}

fn db_path(state: &State, label: &str, generation: u64, folder: &str, kind: &str, create_dir: bool) -> PageResult<PathBuf> {
  let inner = state.inner.lock().unwrap();
  let slot = host_slot(&inner, label, generation)?;
  let kind = DbKind::parse(kind).ok_or_else(|| PageError::new("value", "unknown database kind"))?;
  Ok(inner.slots[&slot].folder.db_path(folder, kind, create_dir)?)
}

fn db_key(state: &State, label: &str, generation: u64) -> PageResult<Vec<u8>> {
  let inner = state.inner.lock().unwrap();
  let slot = host_slot(&inner, label, generation)?;
  Ok(inner.slots[&slot].folder.db_key().to_vec())
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> PageResult<T> + Send + 'static) -> PageResult<T> {
  tauri::async_runtime::spawn_blocking(f).await.map_err(|e| PageError::new("internal", e))?
}

#[tauri::command]
pub async fn db_open(
  webview: tauri::Webview,
  app: AppHandle,
  generation: u64,
  folder: String,
  kind: String,
  mode: String,
) -> PageResult<Option<u64>> {
  let label = webview.label().to_owned();
  blocking(move || {
    let state = app.state::<State>();
    let mode = match mode.as_str() {
      "create" => OpenMode::Create,
      "open" => OpenMode::Open,
      "openOrCreate" => OpenMode::OpenOrCreate,
      _ => return Err(PageError::new("value", "unknown mode")),
    };
    let path = db_path(&state, &label, generation, &folder, &kind, mode != OpenMode::Open)?;
    let key = db_key(&state, &label, generation)?;
    Ok(state.dbs.open(&path, &key, mode, generation)?)
  })
  .await
}

#[tauri::command]
pub async fn db_all(
  webview: tauri::Webview,
  app: AppHandle,
  generation: u64,
  conn: u64,
  sql: String,
  values: Vec<Value>,
  require_transaction: bool,
) -> PageResult<Vec<Value>> {
  let label = webview.label().to_owned();
  blocking(move || {
    let state = app.state::<State>();
    host_slot(&state.inner.lock().unwrap(), &label, generation)?;
    Ok(state.dbs.all(conn, generation, &sql, &values, require_transaction)?)
  })
  .await
}

#[tauri::command]
pub async fn db_run(
  webview: tauri::Webview,
  app: AppHandle,
  generation: u64,
  conn: u64,
  sql: String,
  values: Vec<Value>,
  require_transaction: bool,
) -> PageResult<()> {
  let label = webview.label().to_owned();
  blocking(move || {
    let state = app.state::<State>();
    host_slot(&state.inner.lock().unwrap(), &label, generation)?;
    Ok(state.dbs.run(conn, generation, &sql, &values, require_transaction)?)
  })
  .await
}

#[tauri::command]
pub async fn db_close(webview: tauri::Webview, app: AppHandle, generation: u64, conn: u64) -> PageResult<()> {
  let label = webview.label().to_owned();
  blocking(move || {
    let state = app.state::<State>();
    host_slot(&state.inner.lock().unwrap(), &label, generation)?;
    Ok(state.dbs.close(conn, generation)?)
  })
  .await
}

#[tauri::command]
pub async fn db_delete(webview: tauri::Webview, app: AppHandle, generation: u64, folder: String, kind: String) -> PageResult<()> {
  let label = webview.label().to_owned();
  blocking(move || {
    let state = app.state::<State>();
    let path = db_path(&state, &label, generation, &folder, &kind, false)?;
    Ok(state.dbs.delete(&path)?)
  })
  .await
}

/// 本体のフォルダに対する、DB でない処理
fn with_folder<T>(state: &State, label: &str, generation: u64, f: impl FnOnce(&DataFolder, &Dbs) -> PageResult<T>) -> PageResult<T> {
  let inner = state.inner.lock().unwrap();
  let slot = host_slot(&inner, label, generation)?;
  f(&inner.slots[&slot].folder, &state.dbs)
}

#[tauri::command]
pub async fn folder_list(webview: tauri::Webview, app: AppHandle, generation: u64) -> PageResult<Vec<String>> {
  let label = webview.label().to_owned();
  blocking(move || with_folder(&app.state::<State>(), &label, generation, |f, _| Ok(f.list_folders()?))).await
}

#[tauri::command]
pub async fn folder_delete_if_empty(webview: tauri::Webview, app: AppHandle, generation: u64, folder: String) -> PageResult<()> {
  let label = webview.label().to_owned();
  blocking(move || {
    // 消す間は状態の鍵を持たない (DB の接続が閉じるのを待つことがあるため)。フォルダの場所だけを写して使う
    let state = app.state::<State>();
    let root = with_folder(&state, &label, generation, |f, _| Ok(f.root().to_owned()))?;
    delete_folder_if_empty_at(&state.dbs, &root, &folder)
  })
  .await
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

#[tauri::command]
pub async fn space_free_bytes(webview: tauri::Webview, app: AppHandle, generation: u64) -> PageResult<Option<u64>> {
  let label = webview.label().to_owned();
  blocking(move || with_folder(&app.state::<State>(), &label, generation, |f, _| Ok(f.free_bytes()))).await
}

#[tauri::command]
pub async fn space_reserve(webview: tauri::Webview, app: AppHandle, generation: u64) -> PageResult<()> {
  let label = webview.label().to_owned();
  blocking(move || with_folder(&app.state::<State>(), &label, generation, |f, _| Ok(f.reserve()?))).await
}

#[tauri::command]
pub async fn space_release(webview: tauri::Webview, app: AppHandle, generation: u64) -> PageResult<()> {
  let label = webview.label().to_owned();
  blocking(move || with_folder(&app.state::<State>(), &label, generation, |f, _| Ok(f.release_reserve()?))).await
}

/// 振り直し終えたフォルダを残りから除く
#[tauri::command]
pub async fn reassign_done(webview: tauri::Webview, app: AppHandle, generation: u64, folder: String) -> PageResult<()> {
  let label = webview.label().to_owned();
  blocking(move || {
    let state = app.state::<State>();
    let mut inner = state.inner.lock().unwrap();
    let slot = host_slot(&inner, &label, generation)?;
    let s = inner.slots.get_mut(&slot).expect("slot");
    s.folder.reassign_done(&folder)?;
    s.reassign.retain(|f| f != &folder);
    Ok(())
  })
  .await
}

/// 本体が閉じ終えた (最後の画面のウィンドウが閉じた後)。接続を閉じ、本体のウィンドウを壊し、ロックを放す
#[tauri::command]
pub fn host_closed(webview: tauri::Webview, app: AppHandle, state: tauri::State<'_, State>, generation: u64) -> PageResult<()> {
  let label = webview.label().to_owned();
  {
    let mut inner = state.inner.lock().unwrap();
    let slot_id = host_slot(&inner, &label, generation)?;
    let slot = inner.slots.get_mut(&slot_id).expect("slot");
    if !slot.ui.is_empty() {
      // 閉じる途中に画面のウィンドウが足された: 閉じない
      return Ok(());
    }
    end_generation(&state.dbs, slot);
    inner.window_slot.remove(&label);
    // フォルダを落とすとロックを放す (DB は上で閉じ終えている)
    inner.slots.remove(&slot_id);
  }
  if let Some(w) = app.get_webview_window(&label) {
    let _ = w.destroy();
  }
  Ok(())
}

// ---- 中継 (Decision 4) ----

/// 通り道をつなぐ。本体のウィンドウは本体の通り道を、画面のウィンドウは自分の通り道を登録する
#[tauri::command]
pub fn relay_connect_host(webview: tauri::Webview, state: tauri::State<'_, State>, generation: u64, channel: Channel<ToHost>) -> PageResult<()> {
  let label = webview.label().to_owned();
  let mut inner = state.inner.lock().unwrap();
  let slot_id = host_slot(&inner, &label, generation)?;
  let slot = inner.slots.get_mut(&slot_id).expect("slot");
  // 先につないだ画面のウィンドウを知らせる
  for ui in slot.ui.iter().filter(|(_, u)| u.channel.is_some()).map(|(l, _)| l.clone()).collect::<Vec<_>>() {
    let _ = channel.send(ToHost::Open { ui });
  }
  slot.host_channel = Some(channel);
  Ok(())
}

#[tauri::command]
pub fn relay_connect_ui(webview: tauri::Webview, state: tauri::State<'_, State>, channel: Channel<ToUi>) -> PageResult<()> {
  let label = webview.label().to_owned();
  if !is_ui_label(&label) {
    return Err(PageError::new("forbidden", "the caller is not a window"));
  }
  let mut inner = state.inner.lock().unwrap();
  let slot_id = *inner.window_slot.get(&label).ok_or_else(|| PageError::new("closed", "no data folder"))?;
  let slot = inner.slots.get_mut(&slot_id).ok_or_else(|| PageError::new("closed", "no data folder"))?;
  let ui = slot.ui.get_mut(&label).ok_or_else(|| PageError::new("closed", "no data folder"))?;
  let reloaded = ui.channel.replace(channel).is_some();
  if let Some(h) = &slot.host_channel {
    if reloaded {
      let _ = h.send(ToHost::Closed { ui: label.clone() });
    }
    let _ = h.send(ToHost::Open { ui: label });
  }
  Ok(())
}

/// 画面のウィンドウから、そのフォルダの本体へ送る
#[tauri::command]
pub fn relay_send_ui(webview: tauri::Webview, state: tauri::State<'_, State>, text: String) -> PageResult<()> {
  let label = webview.label().to_owned();
  if !is_ui_label(&label) {
    return Err(PageError::new("forbidden", "the caller is not a window"));
  }
  let inner = state.inner.lock().unwrap();
  let slot = inner.window_slot.get(&label).and_then(|s| inner.slots.get(s)).ok_or_else(|| PageError::new("closed", "no data folder"))?;
  let host = slot.host_channel.as_ref().ok_or_else(|| PageError::new("closed", "the host is not connected"))?;
  host.send(ToHost::Msg { ui: label, p: text }).map_err(|e| PageError::new("closed", e))
}

/// 本体から、そのフォルダの画面のウィンドウへ送る
#[tauri::command]
pub fn relay_send_host(webview: tauri::Webview, state: tauri::State<'_, State>, generation: u64, to: String, text: String) -> PageResult<()> {
  let label = webview.label().to_owned();
  let inner = state.inner.lock().unwrap();
  let slot = host_slot(&inner, &label, generation)?;
  let ui = inner.slots[&slot].ui.get(&to).ok_or_else(|| PageError::new("closed", "no such window in this data folder"))?;
  let channel = ui.channel.as_ref().ok_or_else(|| PageError::new("closed", "the window is not connected"))?;
  channel.send(ToUi::Msg { p: text }).map_err(|e| PageError::new("closed", e))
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
}

fn ui_label(webview: &tauri::Webview) -> PageResult<String> {
  let label = webview.label().to_owned();
  if is_ui_label(&label) { Ok(label) } else { Err(PageError::new("forbidden", "the caller is not a window")) }
}

#[tauri::command]
pub fn folder_state(webview: tauri::Webview, app: AppHandle, state: tauri::State<'_, State>) -> PageResult<UiState> {
  let label = ui_label(&webview)?;
  let inner = state.inner.lock().unwrap();
  let name = inner.window_slot.get(&label).and_then(|s| inner.slots.get(s)).map(|s| s.folder.name().to_owned());
  Ok(UiState { name, chosen: inner.chosen.contains_key(&label), has_default: default_folder(&app).is_some() })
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
  let picked: Option<PathBuf> = None;
  let Some(path) = picked else { return Ok(false) };
  // 選ぶ画面から別の場所を選んだ: 前のフォルダを離れる (change tab-shell)
  crate::ui_session::leave(&label);
  app.state::<State>().inner.lock().unwrap().chosen.insert(label, path);
  Ok(true)
}

/// 場所を打ち込んで選ぶ
#[tauri::command]
pub fn folder_choose_path(webview: tauri::Webview, state: tauri::State<'_, State>, path: String) -> PageResult<()> {
  let label = ui_label(&webview)?;
  if path.trim().is_empty() {
    return Err(PageError::new("value", "the path is empty"));
  }
  crate::ui_session::leave(&label);
  state.inner.lock().unwrap().chosen.insert(label, PathBuf::from(path.trim()));
  Ok(())
}

/// 選んだ場所を開く。合言葉は、自分の端末の包みが無いか合わないときに要る
#[tauri::command]
pub async fn folder_open(webview: tauri::Webview, app: AppHandle, passphrase: Option<String>) -> PageResult<String> {
  let label = ui_label(&webview)?;
  let path = app.state::<State>().inner.lock().unwrap().chosen.get(&label).cloned().ok_or_else(|| PageError::new("value", "no folder is chosen"))?;
  let at = path.clone();
  attach(&app, &label, &path, move |table| {
    let secret = device_secret();
    DataFolder::open(&at, OpenArgs { device_secret: secret.as_ref().map(|s| s.as_slice()), passphrase: passphrase.as_deref(), opened_table: Some(table) })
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
  let path = app.state::<State>().inner.lock().unwrap().chosen.get(&label).cloned().ok_or_else(|| PageError::new("value", "no folder is chosen"))?;
  let at = path.clone();
  attach(&app, &label, &path, move |table| {
    let secret = device_secret();
    DataFolder::create(&at, &name, &passphrase, secret.as_ref().map(|s| s.as_slice()), Some(table), KdfCost::default())
  })
  .await
}

/// 開くか作り、窓をそのフォルダに結び付け、本体のウィンドウを作る。同じ場所が開いていれば、その本体に窓を足す
async fn attach(
  app: &AppHandle,
  label: &str,
  path: &Path,
  open: impl FnOnce(&OpenedTable) -> Result<nomie_store::folder::Opened, OpenError> + Send + 'static,
) -> PageResult<String> {
  // タブを残すファイルの名前に使う端末の秘密。保管庫を読むので async の外で読む
  let device_secret = blocking(|| Ok(device_secret_for_sessions())).await?;
  let state = app.state::<State>();
  let root = nomie_store::folder::root_of(path);
  let canon = canonical(&root);
  // 同じ場所が開いていれば、窓を足すだけ
  {
    let mut inner = state.inner.lock().unwrap();
    if let Some((id, name)) = inner.slots.iter().find(|(_, s)| s.canonical == canon && !s.closing).map(|(id, s)| (*id, s.folder.name().to_owned())) {
      inner.window_slot.insert(label.to_owned(), id);
      let slot = inner.slots.get_mut(&id).expect("slot");
      slot.ui.insert(label.to_owned(), UiSlot { channel: None });
      // 開いているフォルダに結び付く。表に結び付いたウィンドウがあれば戻さない (change tab-shell)
      let extra = crate::ui_session::bind(app, &canon, label, &slot.folder, device_secret);
      inner.chosen.remove(label);
      drop(inner);
      restore_windows(app, id, extra);
      return Ok(name);
    }
    if inner.slots.values().any(|s| s.canonical == canon) {
      return Err(PageError::new("closing", "the data folder is still closing"));
    }
  }
  let table = opened_table(app)?;
  let opened = blocking(move || Ok(open(&table)?)).await?;
  let name = opened.folder.name().to_owned();
  let host_label = {
    let mut inner = state.inner.lock().unwrap();
    inner.next_slot += 1;
    inner.next_window += 1;
    let slot_id = inner.next_slot;
    // Android は、画面のウィンドウがそのまま本体を持つ (本体のウィンドウを作らない)
    let host_label = if cfg!(mobile) { label.to_owned() } else { format!("host-{}", inner.next_window) };
    let mut ui = HashMap::new();
    ui.insert(label.to_owned(), UiSlot { channel: None });
    inner.slots.insert(
      slot_id,
      Slot {
        canonical: canon,
        folder: opened.folder,
        reassign: opened.reassign,
        host_label: host_label.clone(),
        generation: None,
        host_channel: None,
        ui,
        closing: false,
      },
    );
    inner.window_slot.insert(label.to_owned(), slot_id);
    inner.window_slot.insert(host_label.clone(), slot_id);
    inner.chosen.remove(label);
    let slot = &inner.slots[&slot_id];
    let extra = crate::ui_session::bind(app, &slot.canonical, label, &slot.folder, device_secret);
    (host_label, slot_id, extra)
  };
  let (host_label, slot_id, extra) = host_label;
  if host_label != label {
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
pub fn folder_force_end(webview: tauri::Webview, app: AppHandle, state: tauri::State<'_, State>) -> PageResult<()> {
  let label = ui_label(&webview)?;
  let host = {
    let mut inner = state.inner.lock().unwrap();
    let path = inner.chosen.get(&label).cloned().ok_or_else(|| PageError::new("value", "no folder is chosen"))?;
    let canon = canonical(&nomie_store::folder::root_of(&path));
    let Some(id) = inner.slots.iter().find(|(_, s)| s.canonical == canon && s.closing).map(|(id, _)| *id) else {
      return Ok(());
    };
    let slot = inner.slots.get_mut(&id).expect("slot");
    end_generation(&state.dbs, slot);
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
pub async fn folder_change_passphrase(webview: tauri::Webview, app: AppHandle, passphrase: String) -> PageResult<()> {
  let label = ui_label(&webview)?;
  if passphrase.chars().count() < 12 {
    return Err(PageError::new("short-passphrase", "the passphrase needs 12 characters or more"));
  }
  blocking(move || {
    let state = app.state::<State>();
    let mut inner = state.inner.lock().unwrap();
    let slot = *inner.window_slot.get(&label).ok_or_else(|| PageError::new("closed", "no data folder"))?;
    Ok(inner.slots.get_mut(&slot).expect("slot").folder.change_passphrase(&passphrase, KdfCost::default())?)
  })
  .await
}

/// 開いたデータのフォルダをこの PC の既定にする / 既定を外す
#[tauri::command]
pub fn folder_set_default(webview: tauri::Webview, app: AppHandle, state: tauri::State<'_, State>, on: bool) -> PageResult<()> {
  let label = ui_label(&webview)?;
  if !on {
    return write_default_folder(&app, None);
  }
  let root = {
    let inner = state.inner.lock().unwrap();
    let slot = inner.window_slot.get(&label).and_then(|s| inner.slots.get(s)).ok_or_else(|| PageError::new("closed", "no data folder"))?;
    slot.canonical.clone()
  };
  write_default_folder(&app, Some(&root))
}

/// 同じデータのフォルダの画面のウィンドウを足す。
/// 非同期のコマンドにする (Windows では、同期のコマンドの中でウィンドウを作ると、作り終わらずに止まる。2026-12-25 に Windows で確かめた)
#[tauri::command]
pub async fn window_open_ui(webview: tauri::Webview, app: AppHandle) -> PageResult<()> {
  let label = ui_label(&webview)?;
  let slot = app.state::<State>().inner.lock().unwrap().window_slot.get(&label).copied();
  create_ui_window(&app, slot, None).map_err(|e| PageError::new("internal", e))?;
  Ok(())
}

/// Android: 既定のデータのフォルダか、無ければアプリの中のフォルダを、1 つのウィンドウの選んだ場所にする
/// (design の Decision 8。アプリを消すと消える。共有ストレージに置くのは tasks 3.3)
#[cfg(mobile)]
pub fn choose_mobile_folder(app: &AppHandle) {
  let chosen = default_folder(app).or_else(|| app.path().app_local_data_dir().ok().map(|d| d.join("data-folder")));
  if let Some(p) = chosen {
    app.state::<State>().inner.lock().unwrap().chosen.insert(MOBILE_LABEL.to_owned(), p);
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
}

