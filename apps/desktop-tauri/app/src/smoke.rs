//! `--smoke`: start for real, say what came up, and exit with the verdict.
//!
//! The exit code is the contract, and the release step reads only that. The
//! printed line has the Electron app's fields, but for the two about its mirror, and says when
//! the page for no connection is up.

use std::sync::Arc;
use std::time::{Duration, Instant};

use context_desktop_bridge::{origin, window as sizes};
use serde_json::{json, Value};
use tauri::Manager;

use crate::flags::{packaged, Flags, Smoke};
use crate::shell::Shell;
use crate::{ground, leave, menu, tray, window};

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
    leave::now(code)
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
        let page = ask_the_page(&shell).await;
        #[cfg(target_os = "macos")]
        if load && std::env::var_os("CONTEXT_SMOKE_DEVICE").is_some() && !device_check(&shell).await
        {
            end(1, "the packaged device workspace failed its write check");
        }
        let held = shell.clone();
        // On the main thread, and after the event loop has begun.
        let _ = shell
            .app
            .run_on_main_thread(move || judge(&held, load, &page));
    });
}

/// What only the live page can say. Null is a page that did not.
async fn ask_the_page(shell: &Shell) -> Value {
    let Some(window) = window::get(shell).filter(|_| shell.page.console_is_up()) else {
        return Value::Null;
    };
    let question = r#"({
        screen: typeof navigator.mediaDevices?.getDisplayMedia === "function",
        ground: getComputedStyle(document.body).backgroundColor,
    })"#;
    window::ask(&window, question).await.unwrap_or_default()
}

fn css((red, green, blue): (u8, u8, u8)) -> String {
    format!("rgb({red}, {green}, {blue})")
}

fn on_failure_page(shell: &Shell) -> bool {
    shell
        .page
        .current()
        .is_some_and(|url| url.path() == origin::MIRROR_FAILURE_PATH)
}

fn judge(shell: &Arc<Shell>, load: bool, page: &Value) {
    let windows = shell.app.webview_windows().len();
    let roles = menu::roles(&shell.app);
    let loaded = shell.page.console_is_up();
    let bounds = tray::rect(shell).map(|rect| {
        let at = rect.position.to_logical::<f64>(1.0);
        let size = rect.size.to_logical::<f64>(1.0);
        json!({ "x": at.x, "y": at.y, "width": size.width, "height": size.height })
    });
    let screen = page["screen"].as_bool();
    let ground = page["ground"].as_str().unwrap_or_default();
    let painted = ground::first(shell);
    let painted = css((painted.0, painted.1, painted.2));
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
        "failurePage": on_failure_page(shell),
        "canAskForScreen": screen,
        "ground": painted,
        "pageGround": ground,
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
    // Another page than the console has a ground of its own. Elsewhere the theme
    // is known only once there is a window, which is then painted again.
    let known = [sizes::LIGHT_GROUND, sizes::DARK_GROUND].map(css);
    if cfg!(target_os = "macos") && ground != painted && known.iter().any(|own| own == ground) {
        end(1, "the window is painted one colour and its page another");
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

/// Exercise the signed bundle with a fresh, synthetic profile before publishing.
#[cfg(target_os = "macos")]
async fn device_check(shell: &Arc<Shell>) -> bool {
    if !shell.flags.custom_data_dir
        || !shell.flags.fake
        || shell.data_dir.join("device-workspaces").exists()
    {
        return false;
    }
    let held = shell.clone();
    if shell
        .app
        .run_on_main_thread(move || crate::device::show(&held))
        .is_err()
    {
        return false;
    }
    let mut last = None;
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(18) {
        tokio::time::sleep(Duration::from_millis(150)).await;
        let Some(view) = shell.app.get_webview_window("device-workspaces") else {
            continue;
        };
        let result=window::ask(&view,r#"(() => {
            if (window.deviceCheck !== undefined) return window.deviceCheck;
            if (!document.querySelector("dialog[open]")) return {
                local: location.href === "tauri://localhost/",
                desktop: !!window.contextLocalDesktop,
                bridge: !!window.__TAURI_INTERNALS__,
                script: !!document.querySelector("script[src]"),
                rendered: !!document.querySelector('#root > *'),
                error: !!document.querySelector('[role="alert"]'),
            };
            window.deviceCheck = {writing:true};
            const call = (op,args) => window.__TAURI_INTERNALS__.invoke("device_request", {op,args});
            (async () => {
                const {id} = await call("create",{name:"Verification"});
                const exec=command=>call("execute",{id,command});
                const note=await exec({op:"create",kind:"note",name:"Test.md",markdown:"first"});
                await exec({op:"save",id:note.id,expected:note.version,markdown:"second"});
                const read=await exec({op:"read",id:note.id});
                window.deviceCheck=read.markdown==="second";
            })().catch(()=>{window.deviceCheck=false});
            return null;
        })()"#).await;
        if result != last {
            println!("[smoke] device {result:?}");
            last = result;
        }
        if let Some(Value::Bool(ok)) = &last {
            return *ok;
        }
    }
    false
}
