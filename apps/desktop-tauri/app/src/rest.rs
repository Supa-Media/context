//! Letting the page go while nobody can see it.
//!
//! The page is nearly all the memory this app uses. Closing the window only
//! hides it, so after a while the page goes and the app stays in the menu bar.
//! Opening it again builds the page from this disk, at the note it was on.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::{LogicalPosition, LogicalSize, WebviewWindow};
use url::Url;

use crate::shell::Shell;
use crate::window;

/// Long enough that closing the window and thinking again costs nothing.
const AFTER: Duration = Duration::from_secs(60);

/// How often a page that went is built again, unseen, for `STAY`. The day's
/// meetings come from the page, today's only, so without this a window closed
/// yesterday would mean no question before any meeting today.
const LOOK_IN: Duration = Duration::from_secs(30 * 60);

/// Once the console is up: time to sign in, ask for the day and send what waits.
const STAY: Duration = Duration::from_secs(30);

/// For the console to come up at all.
const PATIENCE: Duration = Duration::from_secs(60);

/// Where the window was and what it showed when its page went.
#[derive(Clone)]
pub struct Place {
    pub address: Option<Url>,
    pub size: LogicalSize<f64>,
    pub position: LogicalPosition<f64>,
}

#[derive(Default)]
pub struct Rest {
    /// Counts each showing and hiding, so an old wait knows it is out of date.
    turn: AtomicU64,
    place: Mutex<Option<Place>>,
}

impl Rest {
    /// The window is wanted. Whatever was waiting to let its page go stops.
    pub fn wanted(&self) {
        self.turn.fetch_add(1, Ordering::SeqCst);
    }

    pub fn take(&self) -> Option<Place> {
        self.place.lock().unwrap().take()
    }

    /// The window could not be made after all.
    pub fn put(&self, place: Place) {
        *self.place.lock().unwrap() = Some(place);
    }
}

/// The window was just hidden.
pub fn later(shell: &Arc<Shell>) {
    let turn = shell.rest.turn.fetch_add(1, Ordering::SeqCst) + 1;
    let shell = shell.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(after()).await;
            if shell.rest.turn.load(Ordering::SeqCst) != turn {
                return;
            }
            if may_go(&shell) {
                break;
            }
        }
        let held = shell.clone();
        let _ = shell.app.run_on_main_thread(move || {
            // Shown while this was on its way here.
            if held.rest.turn.load(Ordering::SeqCst) == turn {
                let_go(&held);
            }
        });
    });
}

fn after() -> Duration {
    wait("CONTEXT_DESKTOP_REST_MS", AFTER)
}

/// `usual`, or what the environment says, to measure without the wait. Never in
/// a release.
fn wait(name: &str, usual: Duration) -> Duration {
    if cfg!(debug_assertions) {
        if let Some(ms) = std::env::var(name).ok().and_then(|ms| ms.parse().ok()) {
            return Duration::from_millis(ms);
        }
    }
    usual
}

/// The page went. Builds it again now and then for as long as nobody wants the
/// window, and lets it go each time.
fn look_in_later(shell: &Arc<Shell>, place: Place) {
    let turn = shell.rest.turn.load(Ordering::SeqCst);
    let shell = shell.clone();
    tauri::async_runtime::spawn(async move {
        let unwanted = |shell: &Shell| shell.rest.turn.load(Ordering::SeqCst) == turn;
        loop {
            tokio::time::sleep(wait("CONTEXT_DESKTOP_LOOK_IN_MS", LOOK_IN)).await;
            if !unwanted(&shell) {
                return;
            }
            // Without a connection there is no new day to hear about.
            if !shell.recording() && window::reachable(&shell.live).await {
                break;
            }
        }
        let held = shell.clone();
        let _ = shell.app.run_on_main_thread(move || {
            if held.rest.turn.load(Ordering::SeqCst) == turn {
                #[cfg(debug_assertions)]
                eprintln!("[desktop] looking in");
                window::build_unseen(&held);
            }
        });
        let started = Instant::now();
        while !shell.page.console_is_up() && started.elapsed() < PATIENCE {
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
        #[cfg(debug_assertions)]
        eprintln!("[desktop] looked in: {}", shell.page.console_is_up());
        tokio::time::sleep(STAY).await;
        while unwanted(&shell) && (shell.recording() || shell.page.approval_is_open()) {
            tokio::time::sleep(STAY).await;
        }
        let held = shell.clone();
        let _ = shell.app.run_on_main_thread(move || {
            if held.rest.turn.load(Ordering::SeqCst) == turn {
                // Back to where the person left it, whatever came up unseen.
                let_go_at(&held, Some(place));
            }
        });
    });
}

/// For the memory bench: presses the close button once the page has been up a
/// while. Never in a release.
#[cfg(debug_assertions)]
pub fn close_by_itself(window: &WebviewWindow) {
    let Some(ms) = std::env::var("CONTEXT_DESKTOP_CLOSE_MS")
        .ok()
        .and_then(|ms| ms.parse().ok())
    else {
        return;
    };
    let window = window.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(ms)).await;
        let _ = window.close();
    });
}

/// For the memory bench: every so often has the page collect what it no longer
/// uses, to tell memory in use from memory merely kept. Never in a release.
#[cfg(all(debug_assertions, target_os = "macos"))]
pub fn collect_by_itself(window: &WebviewWindow) {
    let Some(ms) = std::env::var("CONTEXT_DESKTOP_COLLECT_MS")
        .ok()
        .and_then(|ms| ms.parse().ok())
    else {
        return;
    };
    let window = window.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_millis(ms)).await;
            collect(&window);
        }
    });
}

#[cfg(all(debug_assertions, target_os = "macos"))]
fn collect(shown: &WebviewWindow) {
    use objc2::runtime::AnyObject;
    use objc2::{msg_send, sel};

    let _ = shown.with_webview(|webview| {
        let view = webview.inner().cast::<AnyObject>();
        // SAFETY: on the main thread with the window's live WKWebView. The
        // selector takes and answers nothing, and is asked for first.
        unsafe {
            let settings: *mut AnyObject = msg_send![view, configuration];
            let pool: *mut AnyObject = msg_send![settings, processPool];
            let step = sel!(_garbageCollectJavaScriptObjectsForTesting);
            let can: bool = msg_send![pool, respondsToSelector: step];
            eprintln!("[desktop] collecting: {can}");
            if can {
                let _: () = msg_send![pool, _garbageCollectJavaScriptObjectsForTesting];
            }
        }
    });
}

/// Not while a recording is telling the page things, or a sign-in is half done.
fn may_go(shell: &Shell) -> bool {
    !shell.recording() && !shell.page.approval_is_open() && shell.page.console_is_up()
}

fn let_go(shell: &Arc<Shell>) {
    let_go_at(shell, None);
}

fn let_go_at(shell: &Arc<Shell>, kept: Option<Place>) {
    let Some(shown) = window::get(shell).filter(|w| !w.is_visible().unwrap_or(true)) else {
        return;
    };
    let place = kept.or_else(|| place(&shown));
    shell.rest.place.lock().unwrap().clone_from(&place);
    shell.page.gone();
    close_page(&shown);
    if let Err(why) = shown.destroy() {
        eprintln!("[desktop] the page stayed: {why}");
        return;
    }
    if let Some(place) = place {
        look_in_later(shell, place);
    }
}

fn place(shown: &WebviewWindow) -> Option<Place> {
    let scale = shown.scale_factor().ok()?;
    Some(Place {
        address: shown.url().ok(),
        size: shown.inner_size().ok()?.to_logical(scale),
        position: shown.outer_position().ok()?.to_logical(scale),
    })
}

/// Ends the page's process, then closes its view.
///
/// Closing alone is not enough: ten seconds later the process was still there
/// with 92 MB. By then the page has been hidden for a minute, and what it
/// stores is held by other processes.
#[cfg(target_os = "macos")]
fn close_page(shown: &WebviewWindow) {
    use objc2::runtime::{AnyObject, Sel};
    use objc2::{msg_send, sel};

    let _ = shown.with_webview(|webview| {
        let view = webview.inner().cast::<AnyObject>();
        // SAFETY: as below. Told that its page ended, Tauri would load it again.
        unsafe {
            let nobody: *const AnyObject = std::ptr::null();
            let _: () = msg_send![view, setNavigationDelegate: nobody];
        }
        let steps: [Sel; 2] = [sel!(_killWebContentProcessAndResetState), sel!(_close)];
        for step in steps {
            // SAFETY: on the main thread with the window's live WKWebView. Both
            // private selectors take and answer nothing, and are asked for first.
            unsafe {
                let can: bool = msg_send![view, respondsToSelector: step];
                if can {
                    let _: *mut AnyObject = msg_send![view, performSelector: step];
                }
            }
        }
    });
}

#[cfg(not(target_os = "macos"))]
fn close_page(_: &WebviewWindow) {}
