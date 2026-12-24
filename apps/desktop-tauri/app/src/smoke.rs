//! `--smoke`: start for real, say what came up, and exit with the verdict.
//!
//! The exit code is the contract, and the release step reads only that. The
//! printed line has the Electron app's fields, so one launch test reads both.

use std::sync::Arc;
use std::time::{Duration, Instant};

use context_desktop_bridge::origin;
use serde_json::json;
use tauri::Manager;

use crate::flags::{packaged, Flags, Smoke};
use crate::shell::Shell;
use crate::{menu, tray, window};

const DEADLINE: Duration = Duration::from_secs(30);
const NEEDED: [&str; 7] = ["undo", "cut", "copy", "paste", "selectall", "close", "quit"];

/// Before anything that could hang.
pub fn arm(flags: &Flags) {
    let patience = if flags.smoke == Some(Smoke::Load) {
        DEADLINE * 2
    } else {
        DEADLINE
    };
    std::thread::spawn(move || {
        std::thread::sleep(patience);
        end(
            1,
            &format!("nothing finished within {}ms", patience.as_millis()),
        );
    });
}

fn end(code: i32, why: &str) -> ! {
    println!("[smoke] {why}");
    std::process::exit(code)
}

pub fn report(shell: &Arc<Shell>) {
    let Some(kind) = shell.flags.smoke else {
        return;
    };
    let shell = shell.clone();
    tauri::async_runtime::spawn(async move {
        let load = kind == Smoke::Load;
        let started = Instant::now();
        while load
            && started.elapsed() < DEADLINE
            && !shell.page.console_is_up()
            && !on_failure_page(&shell)
        {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        let screen = if shell.page.console_is_up() {
            can_ask_for_the_screen(&shell).await
        } else {
            None
        };
        let held = shell.clone();
        // On the main thread, and after the event loop has begun.
        let _ = shell
            .app
            .run_on_main_thread(move || judge(&held, load, screen));
    });
}

/// Whether the live page has `getDisplayMedia`. None is a page that did not say.
async fn can_ask_for_the_screen(shell: &Shell) -> Option<bool> {
    let (send, answer) = tokio::sync::oneshot::channel();
    let send = std::sync::Mutex::new(Some(send));
    window::get(shell)?
        .eval_with_callback(
            "typeof navigator.mediaDevices?.getDisplayMedia === 'function'",
            move |said| {
                if let Some(send) = send.lock().ok().and_then(|mut held| held.take()) {
                    let _ = send.send(said);
                }
            },
        )
        .ok()?;
    let said = tokio::time::timeout(Duration::from_secs(5), answer).await;
    serde_json::from_str(&said.ok()?.ok()?).ok()
}

fn on_failure_page(shell: &Shell) -> bool {
    shell
        .page
        .current()
        .is_some_and(|url| url.path() == origin::MIRROR_FAILURE_PATH)
}

fn judge(shell: &Arc<Shell>, load: bool, screen: Option<bool>) {
    let windows = shell.app.webview_windows().len();
    let roles = menu::roles(&shell.app);
    let loaded = shell.page.console_is_up();
    let bounds = tray::rect(shell).map(|rect| {
        let at = rect.position.to_logical::<f64>(1.0);
        let size = rect.size.to_logical::<f64>(1.0);
        json!({ "x": at.x, "y": at.y, "width": size.width, "height": size.height })
    });
    let report = json!({
        "ready": true,
        "packaged": packaged(),
        "windows": windows,
        "tray": tray::exists(shell),
        "trayBounds": bounds,
        "dock": if window::get(shell).is_some() { "visible" } else { "hidden" },
        "menuRoles": roles,
        "consoleUrl": shell.live.as_str(),
        // Compiled in, so there is no folder to be missing.
        "rendererDir": null,
        "rendererDirExists": true,
        "loaded": loaded,
        "canAskForScreen": screen,
        "snapshotIsHtmlDocument": null,
        "mirrorServed": false,
    });
    println!("[smoke] {report}");

    if windows < 1 {
        end(1, "no window was created");
    }
    let missing: Vec<_> = NEEDED
        .iter()
        .filter(|role| !roles.contains(role))
        .copied()
        .collect();
    if !missing.is_empty() {
        end(
            1,
            &format!("the application menu is missing {}", missing.join(", ")),
        );
    }
    if load && !loaded {
        end(
            1,
            "the console did not load, and there is no saved copy to show instead",
        );
    }
    // Linux asks `on_permission_request`, which refuses. A Mac does not ask it.
    if cfg!(target_os = "macos") && load {
        match screen {
            Some(false) => {}
            Some(true) => end(1, "the page can ask to capture the screen"),
            None => end(1, "the page did not say whether it can capture the screen"),
        }
    }
    end(
        0,
        "the app started, opened a window, and is exiting cleanly",
    );
}
