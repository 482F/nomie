//! タスクトレイへの常駐 (PC 版。change tauri-tray)。
//! - 見えている画面のウィンドウが最後の 1 つのとき、閉じると隠すだけにする。本体のウィンドウは残り、同期を続ける
//! - トレイのアイコンを押すか (Windows)、メニューの「nomie を表示」を選ぶか、exe をもう一度起動すると、隠したウィンドウを出す
//! - メニューの「終了」で、各ページに保存していない編集を確かめてから (change tab-shell)、画面のウィンドウをすべて閉じる。本体は今までどおり DB を閉じてからウィンドウを閉じ、ウィンドウが無くなるとアプリが終わる
//! - トレイを作れなければ (Linux で appindicator が無いなど) 隠さず、今までどおり閉じる
//! - 「見えている」は Tauri の `is_visible` (最小化した窓も見えているに含む)

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WebviewWindow, Window};

use crate::data_folder;

/// 「終了」を選んでから、本体が閉じ終わるのを待つ長さ。過ぎたらプロセスを終える (DB は開いたままでも、次に開くときに SQLite が直す)
const QUIT_TIMEOUT: Duration = Duration::from_secs(10);

const MENU_SHOW: &str = "show";
const MENU_QUIT: &str = "quit";

#[derive(Default)]
pub struct TrayState {
  /// トレイのアイコンを作れたか。作れなければ、閉じたウィンドウを隠さない (隠すと出す手段が 2 回目の起動だけになる)
  available: AtomicBool,
  /// 「終了」を選んだ後か。ウィンドウを隠さず、出しもしない
  quitting: AtomicBool,
}

/// トレイのアイコンを作る。作れなくてもアプリは続ける (閉じると今までどおり終わる)
pub fn init(app: &AppHandle) {
  // Linux は appindicator のライブラリを実行時に読み、無ければ panic する。アプリは落とさず、トレイ無しで続ける
  match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| build(app))) {
    Ok(Ok(())) => app.state::<TrayState>().available.store(true, Ordering::SeqCst),
    Ok(Err(e)) => log::error!("could not create the tray icon; closing the last window ends the app: {e}"),
    Err(_) => log::error!("could not create the tray icon (no appindicator library?); closing the last window ends the app"),
  }
}

fn build(app: &AppHandle) -> tauri::Result<()> {
  let show_item = MenuItem::with_id(app, MENU_SHOW, "nomie を表示", true, None::<&str>)?;
  let quit_item = MenuItem::with_id(app, MENU_QUIT, "終了", true, None::<&str>)?;
  let menu = Menu::with_items(app, &[&show_item, &quit_item])?;
  TrayIconBuilder::with_id("main")
    .icon(tauri::include_image!("icons/tray.png"))
    .tooltip("nomie")
    .menu(&menu)
    // 左クリックはウィンドウを出す。メニューは右クリック (Linux はクリックを受け取れないので、どちらでもメニュー)
    .show_menu_on_left_click(false)
    .on_menu_event(|app, event| match event.id().as_ref() {
      MENU_SHOW => show_windows(app),
      MENU_QUIT => quit(app),
      _ => {}
    })
    .on_tray_icon_event(|tray, event| {
      if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
        show_windows(tray.app_handle());
      }
    })
    .build(app)?;
  Ok(())
}

/// 「終了」を選んだ後か
pub fn is_quitting(app: &AppHandle) -> bool {
  app.state::<TrayState>().quitting.load(Ordering::SeqCst)
}

/// 画面のウィンドウを閉じようとした。ほかに見えている画面のウィンドウが無ければ、閉じずに隠して true を返す
pub fn hide_instead_of_close(window: &Window) -> bool {
  let app = window.app_handle();
  let state = app.state::<TrayState>();
  if !data_folder::is_ui_label(window.label())
    || !state.available.load(Ordering::SeqCst)
    || state.quitting.load(Ordering::SeqCst)
  {
    return false;
  }
  let others_visible = ui_windows(app)
    .iter()
    .any(|(_, w)| w.label() != window.label() && w.is_visible().unwrap_or(false));
  if others_visible {
    return false;
  }
  if let Err(e) = window.hide() {
    log::error!("could not hide the window; closing it: {e}");
    return false;
  }
  true
}

/// 画面のウィンドウを、番号 (`ui-<番号>`) の順に並べる。Android の 1 つのウィンドウは含めない
pub fn ui_windows(app: &AppHandle) -> Vec<(u64, WebviewWindow)> {
  let mut windows: Vec<(u64, WebviewWindow)> = app
    .webview_windows()
    .into_iter()
    .filter_map(|(label, w)| label.strip_prefix("ui-").and_then(|n| n.parse().ok()).map(|n| (n, w)))
    .collect();
  windows.sort_by_key(|(n, _)| *n);
  windows
}

/// 隠している画面のウィンドウ
pub fn hidden_ui_windows(app: &AppHandle) -> Vec<WebviewWindow> {
  ui_windows(app).into_iter().map(|(_, w)| w).filter(|w| !w.is_visible().unwrap_or(true)).collect()
}

/// 隠したウィンドウをすべて出す。隠したものが無ければ、一番新しい画面のウィンドウを前に出す。画面のウィンドウが無ければ作る
pub fn show_windows(app: &AppHandle) {
  if is_quitting(app) {
    return;
  }
  let hidden = hidden_ui_windows(app);
  if !hidden.is_empty() {
    reveal(&hidden);
    return;
  }
  match ui_windows(app).pop() {
    Some((_, w)) => reveal(&[w]),
    None => {
      if let Err(e) = data_folder::create_ui_window(app, None, data_folder::default_folder(app)) {
        log::error!("could not open a window from the tray: {e}");
      }
    }
  }
}

/// ウィンドウを出して、最小化を戻し、最後のものを前に出す
pub fn reveal(windows: &[WebviewWindow]) {
  for w in windows {
    let _ = w.show();
    let _ = w.unminimize();
  }
  if let Some(w) = windows.last() {
    let _ = w.set_focus();
  }
}

/// アプリを終える。先に残すタブを止め (change tab-shell)、各ページに保存していない編集を確かめてもらう。1 つでもやめたら終えない。
/// 良ければ画面のウィンドウを閉じる。本体が DB を閉じてから本体のウィンドウを閉じ、ウィンドウが無くなるとアプリが終わる。
/// 強制終了の時計は、確かめが済んでから数える (確かめの間に終えない)
fn quit(app: &AppHandle) {
  if app.state::<TrayState>().quitting.swap(true, Ordering::SeqCst) {
    return;
  }
  crate::ui_session::begin_quit();
  let app = app.clone();
  std::thread::spawn(move || {
    if !crate::ui_session::confirm_quit(&app) {
      log::info!("quitting was cancelled on a page");
      crate::ui_session::cancel_quit();
      app.state::<TrayState>().quitting.store(false, Ordering::SeqCst);
      crate::ui_session::notify_quit_cancelled();
      return;
    }
    for (_, w) in ui_windows(&app) {
      let _ = w.destroy();
    }
    std::thread::sleep(QUIT_TIMEOUT);
    log::warn!("the hosts did not finish closing; ending the app");
    app.exit(0);
    // イベントループが止まっていると exit の頼みも届かないので、少し待ってからプロセスを終える
    std::thread::sleep(Duration::from_secs(5));
    std::process::exit(0);
  });
}
