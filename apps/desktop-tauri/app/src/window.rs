//! The one window: what it may show, what it may open, and how it comes back.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use context_desktop_bridge::window as sizes;
use context_desktop_bridge::{origin, BridgeEvent};
use context_mirror::HttpFetch;
use serde_json::json;
use tauri::ipc::CapabilityBuilder;
use tauri::webview::{DownloadEvent, NewWindowResponse, PageLoadEvent, PermissionResponse};
use tauri::{LogicalSize, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use url::Url;

use crate::ground;
use crate::launch;
use crate::offline;
use crate::picture;
use crate::rest::{self, Place};
use crate::shell::Shell;

pub const LABEL: &str = "console";
const PRELOAD: &str = include_str!("preload.generated.js");
/// How long the console gets to appear before the network is checked.
const PATIENCE: Duration = Duration::from_millis(1_500);
/// How often an open app looks for a newer build of the console. What it finds
/// is for the next launch.
const REFRESH_EVERY: Duration = Duration::from_secs(30 * 60);

/// Where the window starts: the console's address, or a blank page when there
/// is a kept copy to show there.
fn first_load(shell: &Shell, address: &Url) -> (Url, Option<String>) {
    match shell
        .mirror
        .as_ref()
        .and_then(|kept| kept.launch_document())
    {
        Some(html) => {
            // To time WebKit's own cache of the console's code against the copy
            // here. Never in a release.
            #[cfg(debug_assertions)]
            let html = if std::env::var_os("CONTEXT_DESKTOP_CODE_FROM_WEB").is_some() {
                let ours = format!("{}/_expo/", origin::MIRROR_ORIGIN);
                let web = format!("{}/_expo/", shell.live.origin().ascii_serialization());
                html.replace(&ours, &web)
            } else {
                html
            };
            shell.page.starts_blank();
            (launch::blank(), Some(html))
        }
        None => (address.clone(), None),
    }
}

/// What runs in the page before its own scripts, in order.
fn init_scripts(shell: &Shell) -> Vec<String> {
    #[allow(unused_mut)]
    let mut scripts = vec![preload(shell)];
    scripts.extend(shell.moved.script());
    // A developer trying a page change against the shell. Never in a release.
    #[cfg(debug_assertions)]
    if let Some(extra) = std::env::var_os("CONTEXT_DESKTOP_INIT_SCRIPT") {
        scripts.extend(std::fs::read_to_string(extra));
    }
    scripts
}

/// The bridge, with this launch's facts in front of it as a constant that no
/// page can reach.
fn preload(shell: &Shell) -> String {
    let platform = if cfg!(target_os = "macos") {
        "macos"
    } else {
        std::env::consts::OS
    };
    let facts = json!({
        "origins": [shell.live.origin().ascii_serialization(), origin::MIRROR_ORIGIN],
        "failurePath": origin::MIRROR_FAILURE_PATH,
        "offlineStore": shell.services().offline.is_some(),
        "localWorkspaces": cfg!(any(target_os = "macos", target_os = "linux")),
        "shell": {
            "app": "context-desktop",
            "version": shell.app.package_info().version.to_string(),
            "platform": platform,
        },
    });
    format!("(()=>{{const __CONTEXT_SHELL__={facts};\n{PRELOAD}}})();")
}

/// Which pages may reach the three commands: the console and its saved copy, in
/// this window. Nothing else in Tauri is allowed to anybody.
fn allow_console(shell: &Shell) -> tauri::Result<()> {
    shell.app.add_capability(
        CapabilityBuilder::new("console")
            // `local` is the `app:` scheme, the only one this app registers.
            .local(true)
            .remote(console_pattern(&shell.live))
            .webview(LABEL)
            .permission("allow-bridge")
            .permission("allow-bridge-listen")
            .permission("allow-window-drag"),
    )
}

fn console_pattern(live: &Url) -> String {
    format!("{}/*", live.origin().ascii_serialization())
}

pub fn create(shell: &Arc<Shell>) -> Result<(), Box<dyn std::error::Error>> {
    allow_console(shell)?;
    build(shell, None, true)?;
    #[cfg(target_os = "macos")]
    warm_spelling(shell);
    keep_newest(shell);
    Ok(())
}

/// The window and its page: at launch, and again after the page was let go.
fn build(
    shell: &Arc<Shell>,
    back: Option<Place>,
    seen: bool,
) -> Result<(), Box<dyn std::error::Error>> {
    let picture = picture::last(shell);
    // At the size it had, or the last screen would not be the last screen.
    let (width, height) = picture
        .as_ref()
        .map(|last| (last.width, last.height))
        .filter(|size| fits_screen(shell, *size))
        .or(back
            .as_ref()
            .map(|back| (back.size.width, back.size.height)))
        .unwrap_or(sizes::DEFAULT_SIZE);
    let (min_width, min_height) = sizes::minimum_size(1.0);

    let start = back
        .as_ref()
        .and_then(|back| back.address.clone())
        .filter(|address| origin::origin_of(address) == origin::origin_of(&shell.live))
        .unwrap_or_else(|| shell.live.clone());
    let (address, kept) = first_load(shell, &start);
    let mut builder = WebviewWindowBuilder::new(&shell.app, LABEL, WebviewUrl::External(address))
        .title("Context")
        .inner_size(width, height)
        .min_inner_size(min_width, min_height)
        .background_color(ground::first(shell))
        // A smoke run on somebody's Mac should not take their keyboard.
        .focused(seen && shell.flags.smoke.is_none())
        .visible(seen)
        // Otherwise Tauri takes every drag before the page sees it, and dragging a
        // file onto a note or a note onto a folder does nothing.
        .disable_drag_drop_handler();
    if let Some(back) = &back {
        builder = builder.position(back.position.x, back.position.y);
    }
    for script in init_scripts(shell) {
        builder = builder.initialization_script(script);
    }

    #[cfg(target_os = "macos")]
    {
        let (x, y) = sizes::TRAFFIC_LIGHTS;
        builder = builder
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true)
            .traffic_light_position(tauri::LogicalPosition::new(
                x,
                crate::window_buttons::y_for(y),
            ));
        if let Some(begun) = crate::head_start::take() {
            builder = builder.with_webview_configuration(begun);
        } else if shell.flags.custom_data_dir {
            builder = builder.profile_identifier(crate::shell::folder_id(&shell.flags));
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        builder = builder.data_directory(shell.data_dir.join("webview"));
    }
    // The saved copy's address there is `https`, and an `https` page may read no other kind.
    #[cfg(windows)]
    {
        builder = builder.use_https_scheme(true);
    }

    let guard = shell.clone();
    let watched = shell.clone();
    let window = builder
        .on_navigation(move |target| guard.page.may_navigate(target))
        .on_page_load(move |window, load| match load.event() {
            PageLoadEvent::Started => {
                if !watched.page.commit(load.url()) {
                    // A frame's address got the window itself. It has no bridge.
                    let _ = window.navigate(watched.live.clone());
                }
            }
            PageLoadEvent::Finished => {
                watched.page.finished();
                watched.moved.read_back(&watched, &window);
                ground::learn(&watched);
            }
        })
        .on_new_window(|target, _features| {
            open_in_browser(&target);
            NewWindowResponse::Deny
        })
        // The page records through the bridge and never through its own
        // microphone, so there is nothing to say yes to.
        .on_permission_request(|_webview, _kind| PermissionResponse::Deny)
        .on_download(|webview, event| match event {
            DownloadEvent::Requested { destination, .. } => {
                let Ok(folder) = webview.path().download_dir() else {
                    return false;
                };
                let _ = std::fs::create_dir_all(&folder);
                *destination = free_name(&folder, destination.file_name().map(Path::new));
                true
            }
            _ => true,
        })
        .build()?;
    #[cfg(target_os = "macos")]
    no_screen_capture(&window)?;
    // Only over a page that is on its way from this disk.
    if let Some(picture) = picture.filter(|_| kept.is_some()) {
        picture::cover(&window, picture);
    }
    if let Some(html) = kept {
        if !launch::show(&window, html, &start) {
            window.navigate(start)?;
        }
    }
    #[cfg(not(target_os = "macos"))]
    ground::paint(shell, &window);

    let closing = shell.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            hide(&closing);
        }
        // What is on the screen now is about to change.
        WindowEvent::Focused(true) => picture::forget(&closing.data_dir),
        // Somebody turned to something else. That is also how closing looks,
        // and the next window may be a new one.
        WindowEvent::Focused(false) => {
            ground::learn(&closing);
            if closing.page.console_is_up() {
                tauri::async_runtime::spawn(picture::keep(closing.clone()));
            }
        }
        WindowEvent::ThemeChanged(_) => {
            if let Some(window) = get(&closing) {
                ground::paint(&closing, &window);
            }
        }
        _ => {}
    });
    watch_first_load(shell);
    #[cfg(debug_assertions)]
    {
        report_page(&window);
        rest::close_by_itself(&window);
        #[cfg(target_os = "macos")]
        rest::collect_by_itself(&window);
    }
    Ok(())
}

/// Whether a window this big is on the main screen whole.
fn fits_screen(shell: &Shell, (width, height): (f64, f64)) -> bool {
    let Ok(Some(screen)) = shell.app.primary_monitor() else {
        return false;
    };
    let size = screen.size().to_logical::<f64>(screen.scale_factor());
    width <= size.width && height <= size.height
}

/// Takes `getDisplayMedia` away from every page and frame in the window.
///
/// On a Mac wry never asks `on_permission_request` about the screen, so WebKit
/// would show its own picker. Its setting removes the function instead. This is
/// before the first page exists, and `--smoke-load` asks the live page.
#[cfg(target_os = "macos")]
pub(crate) fn no_screen_capture(window: &WebviewWindow) -> tauri::Result<()> {
    use objc2::rc::Retained;
    use objc2::{msg_send, sel};
    use objc2_foundation::{NSObject, NSObjectProtocol};

    window.with_webview(|webview| {
        // SAFETY: `inner` is the window's live WKWebView, on the main thread.
        // Both getters return objects, and the setter takes a BOOL.
        unsafe {
            let view: &NSObject = &*webview.inner().cast();
            let configuration: Retained<NSObject> = msg_send![view, configuration];
            let preferences: Retained<NSObject> = msg_send![&configuration, preferences];
            if preferences.respondsToSelector(sel!(_setScreenCaptureEnabled:)) {
                let _: () = msg_send![&preferences, _setScreenCaptureEnabled: false];
            } else {
                eprintln!("[window] this macOS has no setting to turn screen capture off");
            }
        }
    })
}

pub fn get(shell: &Shell) -> Option<WebviewWindow> {
    shell.app.get_webview_window(LABEL)
}

/// What the page answers, or None if it does not within five seconds.
pub async fn ask(window: &WebviewWindow, question: &str) -> Option<serde_json::Value> {
    let (tell, told) = tokio::sync::oneshot::channel();
    let tell = std::sync::Mutex::new(Some(tell));
    window
        .eval_with_callback(question, move |answer| {
            if let Some(tell) = tell.lock().ok().and_then(|mut held| held.take()) {
                let _ = tell.send(answer);
            }
        })
        .ok()?;
    let answer = tokio::time::timeout(Duration::from_secs(5), told).await;
    serde_json::from_str(&answer.ok()?.ok()?).ok()
}

pub fn show(shell: &Shell) {
    shell.rest.wanted();
    if let Some(window) = get(shell) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    } else {
        bring_back(shell, None);
    }
}

/// The page was let go while the window was closed. `target` is where to open
/// it, or the page it was on.
fn bring_back(shell: &Shell, target: Option<Url>) {
    let Some(shell) = Shell::of(&shell.app) else {
        return;
    };
    let app = shell.app.clone();
    // Windows are made on the main thread only, and one at a time.
    let _ = app.run_on_main_thread(move || {
        if let Some(window) = get(&shell) {
            if let Some(target) = target {
                let _ = window.navigate(target);
            }
            return;
        }
        // Not let go but not made yet: the launch is about to.
        let Some(mut back) = shell.rest.take() else {
            return;
        };
        // A page of the console opens from this disk. Any other, a sign-in's,
        // is gone to once there is a window.
        let ours = |url: &Url| origin::origin_of(url) == origin::origin_of(&shell.live);
        let (target, other) = match target {
            Some(url) if !ours(&url) => (None, Some(url)),
            target => (target, None),
        };
        back.address = target.or(back.address);
        if let Err(why) = build(&shell, Some(back), true) {
            eprintln!("[desktop] the window did not come back: {why}");
            return;
        }
        if let Some(window) = get(&shell) {
            let _ = window.set_zoom(shell.page.zoom(Some(0.0)));
            if let Some(other) = other {
                let _ = window.navigate(other);
            }
        }
    });
}

/// The page again, with its window still closed (`rest.rs`). Pressing Open while
/// it is there shows it as it is.
pub fn build_unseen(shell: &Arc<Shell>) {
    let Some(back) = shell.rest.take().filter(|_| get(shell).is_none()) else {
        return;
    };
    if let Err(why) = build(shell, Some(back.clone()), false) {
        eprintln!("[desktop] the page was not built again: {why}");
        shell.rest.put(back);
    }
}

/// The close button. The app goes on in the menu bar.
fn hide(shell: &Arc<Shell>) {
    let Some(window) = get(shell) else { return };
    if !window.is_fullscreen().unwrap_or(false) {
        let _ = window.hide();
        rest::later(shell);
        return;
    }
    // Hiding a full screen window leaves an empty black space behind.
    let _ = window.set_fullscreen(false);
    let shell = shell.clone();
    tauri::async_runtime::spawn(async move {
        for _ in 0..30 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            let Some(window) = get(&shell) else { return };
            if !window.is_fullscreen().unwrap_or(false) {
                // The animation goes on a little after the flag changes.
                tokio::time::sleep(Duration::from_millis(400)).await;
                let _ = window.hide();
                rest::later(&shell);
                return;
            }
        }
    });
}

pub fn navigate(shell: &Shell, target: Url) {
    if let Some(window) = get(shell) {
        let _ = window.navigate(target);
    } else {
        bring_back(shell, Some(target));
    }
}

/// Reload from the menu. From the page that says there is no connection, this
/// is another try at the console.
pub fn reload(shell: &Shell) {
    let stuck = shell
        .page
        .current()
        .is_none_or(|url| url.path() == origin::MIRROR_FAILURE_PATH);
    if stuck {
        navigate(shell, shell.live.clone());
    } else if let Some(window) = get(shell) {
        let _ = window.reload();
    }
}

/// A `context://` link: a page inside the console, never another site.
pub fn open_link(shell: &Shell, link: &Url) {
    if let Some(target) = origin::deep_link_target(link, &shell.live) {
        navigate(shell, target);
    }
    show(shell);
}

pub fn open_in_browser(target: &Url) {
    if origin::is_web_url(target) {
        let _ = open::that_detached(target.as_str());
    }
}

pub fn zoom(shell: &Shell, step: Option<f64>) {
    let factor = shell.page.zoom(step);
    let Some(window) = get(shell) else { return };
    let _ = window.set_zoom(factor);
    // Zoomed in, the page has fewer pixels, and would turn into the phone layout.
    let (width, height) = sizes::minimum_size(factor);
    let _ = window.set_min_size(Some(LogicalSize::new(width, height)));
    if let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor()) {
        let size = size.to_logical::<f64>(scale);
        if size.width < width {
            let _ = window.set_size(LogicalSize::new(width, size.height.max(height)));
        }
    }
}

pub fn title_bar_double_click(window: &tauri::Window) -> tauri::Result<()> {
    if window.is_maximized()? {
        window.unmaximize()
    } else {
        window.maximize()
    }
}

/// Tell the page, if the page that is up may be told.
pub fn push(shell: &Arc<Shell>, event: &BridgeEvent) {
    let (channel, payload) = event.wire();
    let page = shell.clone();
    // Commits are seen on this thread too, so the check and the send agree on
    // which page is up.
    let _ = shell.app.run_on_main_thread(move || {
        let listener = if channel == context_desktop_bridge::channels::SEGMENT {
            payload["id"]
                .as_str()
                .and_then(|id| page.page.segment_listener(id))
        } else {
            page.page.listener()
        };
        if let Some(listener) = listener {
            let _ = listener.send(json!({ "channel": channel, "payload": payload }));
        }
    });
}

/// WebKit reports no failed load, so a console that has not appeared is asked
/// after over the network, and an unreachable one becomes the page that says so.
fn watch_first_load(shell: &Arc<Shell>) {
    let shell = shell.clone();
    tauri::async_runtime::spawn(async move {
        for _ in 0..10 {
            tokio::time::sleep(PATIENCE).await;
            if shell.page.console_is_up() {
                return;
            }
            if reachable(&shell.live).await {
                continue;
            }
            if !shell.page.console_is_up() && !show_offline_copy(&shell) {
                navigate(&shell, offline::failure_url());
            }
            return;
        }
    });
}

/// For the speed bench: prints what the extra script's `__report()` answers, every quarter second until it has
/// something to say about words on the screen. Only where that script can be given at all.
#[cfg(debug_assertions)]
fn report_page(window: &WebviewWindow) {
    if std::env::var_os("CONTEXT_DESKTOP_INIT_SCRIPT").is_none() {
        return;
    }
    let window = window.clone();
    tauri::async_runtime::spawn(async move {
        let started = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |since| since.as_millis());
        for _ in 0..80 {
            tokio::time::sleep(Duration::from_millis(250)).await;
            let _ = window.eval_with_callback(
                "window.__marks && window.__marks.words && !window.__said && (window.__said = window.__report()) || ''",
                move |answer| {
                    if let Ok(page) = serde_json::from_str::<String>(&answer) {
                        if !page.is_empty() {
                            println!("{{\"window\":{started},\"page\":{page}}}");
                        }
                    }
                },
            );
        }
    });
}

/// The kept console, whatever its age, with a line saying that is what it is.
fn show_offline_copy(shell: &Arc<Shell>) -> bool {
    let html = shell
        .mirror
        .as_ref()
        .and_then(|kept| kept.offline_document());
    let (Some(html), Some(window)) = (html, get(shell)) else {
        return false;
    };
    let shell = shell.clone();
    let app = shell.app.clone();
    app.run_on_main_thread(move || {
        if !launch::show(&window, html, &shell.live) {
            navigate(&shell, offline::failure_url());
        }
    })
    .is_ok()
}

/// Fetches a newer console once this one is up, and again while the app is open.
fn keep_newest(shell: &Arc<Shell>) {
    let Some(kept) = shell.mirror.clone() else {
        return;
    };
    let shell = shell.clone();
    tauri::async_runtime::spawn(async move {
        // After the page has what it needs, so the two do not share the network.
        for _ in 0..20 {
            tokio::time::sleep(Duration::from_secs(1)).await;
            if shell.page.console_is_up() {
                break;
            }
        }
        // To run a page nobody has published yet. Never in a release.
        #[cfg(debug_assertions)]
        if let Some(folder) = std::env::var_os("CONTEXT_DESKTOP_CODE_FROM") {
            kept.refresh(&crate::folder::FolderFetch(folder.into()))
                .await;
            return;
        }
        let Ok(fetch) = HttpFetch::new() else { return };
        loop {
            kept.refresh(&fetch).await;
            tokio::time::sleep(REFRESH_EVERY).await;
        }
    });
}

#[cfg(target_os = "macos")]
fn warm_spelling(shell: &Arc<Shell>) {
    let shell = shell.clone();
    tauri::async_runtime::spawn(async move {
        for _ in 0..120 {
            tokio::time::sleep(Duration::from_millis(500)).await;
            if shell.page.console_is_up() {
                return crate::platform::warm_spelling(&shell.app).await;
            }
        }
    });
}

pub async fn reachable(live: &Url) -> bool {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .redirect(reqwest::redirect::Policy::none())
        .build();
    match client {
        // Any answer at all is a network that works.
        Ok(client) => client.head(live.clone()).send().await.is_ok(),
        Err(_) => true,
    }
}

/// A name in Downloads that nothing has yet. Only the file's own name is taken
/// from the page, so it cannot choose a folder.
fn free_name(folder: &Path, asked: Option<&Path>) -> PathBuf {
    let asked = asked.and_then(Path::file_name).map_or_else(
        || "download".into(),
        |name| name.to_string_lossy().into_owned(),
    );
    let asked = asked.trim_start_matches('.');
    let asked = if asked.is_empty() { "download" } else { asked };
    let name = Path::new(asked);
    let stem = name.file_stem().unwrap_or_default().to_string_lossy();
    let dot = name
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    (1..)
        .map(|n| match n {
            1 => folder.join(asked),
            n => folder.join(format!("{stem} {n}{dot}")),
        })
        .find(|path| path.symlink_metadata().is_err())
        .expect("a folder is not infinite")
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::utils::url::UrlPattern;

    #[test]
    fn the_pattern_is_the_console_and_no_neighbour() {
        let live = Url::parse("https://context.lc/console").unwrap();
        let pattern: UrlPattern = console_pattern(&live).parse().unwrap();
        let test = |url: &str| pattern.test(&Url::parse(url).unwrap());
        for ours in [
            "https://context.lc",
            "https://context.lc/console/a/b?c=d#e",
            "https://context.lc/",
        ] {
            assert!(test(ours), "{ours}");
        }
        for not in [
            "http://context.lc/",
            "https://context.lc.evil.example/",
            "https://evil.context.lc/",
            "https://context.lc:8443/",
            "https://evil.example/https://context.lc/",
            "https://context.lc@evil.example/",
        ] {
            assert!(!test(not), "{not}");
        }
    }

    #[test]
    fn a_download_cannot_choose_its_folder_or_replace_a_file() {
        let folder = std::env::temp_dir().join(format!("context-dl-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let named = |raw: &str| free_name(&folder, Some(Path::new(raw)));
        assert_eq!(named("a.pdf"), folder.join("a.pdf"));
        std::fs::write(folder.join("a.pdf"), "").unwrap();
        assert_eq!(named("a.pdf"), folder.join("a 2.pdf"));
        assert_eq!(named("../../x.sh"), folder.join("x.sh"));
        assert_eq!(named(".zshrc"), folder.join("zshrc"));
        assert_eq!(free_name(&folder, None), folder.join("download"));
        std::fs::remove_dir_all(folder).unwrap();
    }
}
