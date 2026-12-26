//! What the window is painted until its page has drawn.
//!
//! The console's ground is light or dark: as somebody chose in it, or as the
//! system is. Its own document paints the same ground first
//! (`apps/mobile/public/index.html`), so a window in the other one flashes.
//! The choice lives in the page's storage, which this app cannot read before
//! there is a page, so the last one seen is kept beside the settings.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use context_desktop_bridge::window as sizes;
use serde_json::json;
use tauri::window::Color;
use tauri::{Theme, WebviewWindow};

use crate::shell::Shell;
use crate::window;

fn file(data_dir: &Path) -> PathBuf {
    data_dir.join("appearance")
}

/// What was chosen in the console. `None` follows the system.
fn chosen(data_dir: &Path) -> Option<Theme> {
    named(std::fs::read_to_string(file(data_dir)).ok()?.trim())
}

fn named(name: &str) -> Option<Theme> {
    match name {
        "light" => Some(Theme::Light),
        "dark" => Some(Theme::Dark),
        _ => None,
    }
}

fn color(theme: Theme) -> Color {
    let (red, green, blue) = match theme {
        Theme::Dark => sizes::DARK_GROUND,
        // No preference is light in the page too.
        _ => sizes::LIGHT_GROUND,
    };
    Color(red, green, blue, 255)
}

/// For a window that is about to be made.
pub fn first(shell: &Shell) -> Color {
    color(chosen(&shell.data_dir).unwrap_or_else(system))
}

/// For the window there is, when either theme may have changed.
pub fn paint(shell: &Shell, window: &WebviewWindow) {
    let theme = chosen(&shell.data_dir).or_else(|| window.theme().ok());
    let _ = window.set_background_color(Some(color(theme.unwrap_or(Theme::Light))));
}

/// Asks the console what was chosen in it, for the next window.
pub fn learn(shell: &Arc<Shell>) {
    let Some(window) = window::get(shell).filter(|_| shell.page.console_is_up()) else {
        return;
    };
    let shell = shell.clone();
    tauri::async_runtime::spawn(async move {
        // Null from a page that is not the console, which says nothing about it.
        let question = format!(
            "location.origin === {} ? document.documentElement.getAttribute('data-appearance') || '' : null",
            json!(shell.live.origin().ascii_serialization())
        );
        let Some(serde_json::Value::String(answer)) = window::ask(&window, &question).await else {
            return;
        };
        if remember(&shell.data_dir, named(&answer)) {
            paint(&shell, &window);
        }
    });
}

/// `true` when it was not what was kept already.
fn remember(data_dir: &Path, choice: Option<Theme>) -> bool {
    if chosen(data_dir) == choice {
        return false;
    }
    let file = file(data_dir);
    let kept = match choice {
        Some(Theme::Dark) => std::fs::write(file, "dark"),
        Some(_) => std::fs::write(file, "light"),
        None => std::fs::remove_file(file),
    };
    if let Err(why) = kept {
        eprintln!("[window] the appearance was not kept: {why}");
    }
    true
}

/// The system's theme, before there is a window to ask.
#[cfg(target_os = "macos")]
fn system() -> Theme {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSAppearanceNameAqua, NSAppearanceNameDarkAqua, NSApplication};
    use objc2_foundation::NSArray;

    let Some(thread) = MainThreadMarker::new() else {
        return Theme::Light;
    };
    // SAFETY: two constants AppKit always has.
    let (aqua, dark) = unsafe { (NSAppearanceNameAqua, NSAppearanceNameDarkAqua) };
    let best = NSApplication::sharedApplication(thread)
        .effectiveAppearance()
        .bestMatchFromAppearancesWithNames(&NSArray::from_slice(&[aqua, dark]));
    if best.is_some_and(|name| &*name == dark) {
        Theme::Dark
    } else {
        Theme::Light
    }
}

/// Only a window knows here, so it is painted again once it is made.
#[cfg(not(target_os = "macos"))]
fn system() -> Theme {
    Theme::Light
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_choice_is_kept_for_the_next_window_and_undone() {
        let dir = std::env::temp_dir().join(format!("context-ground-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(chosen(&dir), None);
        assert!(remember(&dir, Some(Theme::Dark)));
        assert!(!remember(&dir, Some(Theme::Dark)));
        assert_eq!(chosen(&dir), Some(Theme::Dark));
        assert!(remember(&dir, Some(Theme::Light)));
        assert_eq!(chosen(&dir), Some(Theme::Light));
        assert!(remember(&dir, None));
        assert_eq!(chosen(&dir), None);
        std::fs::write(file(&dir), "purple").unwrap();
        assert_eq!(chosen(&dir), None);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_grounds_are_the_console_documents_own() {
        let page = include_str!("../../../mobile/public/index.html");
        for (scheme, theme) in [("light", Theme::Light), ("dark", Theme::Dark)] {
            let Color(red, green, blue, _) = color(theme);
            let rule = format!(
                "html[data-appearance=\"{scheme}\"] #root {{\n        background-color: #{red:02X}{green:02X}{blue:02X};"
            );
            assert!(page.contains(&rule), "{rule}");
        }
    }
}
