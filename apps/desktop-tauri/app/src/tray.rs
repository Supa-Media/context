//! The menu bar icon and its menu.

use std::sync::Arc;

use context_desktop_bridge::tray::{presentation, TrayIcon as Icon, TrayPresentation};
use context_desktop_bridge::types::ConnectionState;
use tauri::image::Image;
use tauri::menu::{CheckMenuItemBuilder, Menu, MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::Wry;

use crate::shell::Shell;
use crate::{calendar, connect, window};

/// The part of the menu that changes. Rebuilt only when this does: a menu that
/// is replaced while it is open closes under the pointer.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct Choices {
    recording: bool,
    /// Meetings is turned off: no record, no join, no watching.
    off: bool,
    next: Option<(String, bool)>,
    watching: bool,
    connected: bool,
    update_ready: bool,
    /// Linux only, where the application menu that has this is hidden.
    keeps_notes: bool,
}

pub struct Drawn {
    icon: TrayIcon,
    shown: Option<TrayPresentation>,
    choices: Choices,
}

pub fn create(shell: &Arc<Shell>) {
    let choices = choices(shell);
    let built = menu(shell, &choices).and_then(|menu| {
        let clicked = shell.clone();
        TrayIconBuilder::with_id("context")
            .icon_templated(draw(Icon::Idle))
            .menu(&menu)
            .show_menu_on_left_click(false)
            .on_tray_icon_event(move |_icon, event| {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = event
                {
                    window::show(&clicked);
                }
            })
            .build(&shell.app)
    });
    match built {
        Ok(icon) => {
            *shell.tray.lock().unwrap() = Some(Drawn {
                icon,
                shown: None,
                choices,
            });
            refresh(shell);
        }
        // A Linux desktop with no tray. The window still works.
        Err(why) => eprintln!("[desktop] no menu bar icon: {why}"),
    }
}

pub fn exists(shell: &Shell) -> bool {
    shell.tray.lock().unwrap().is_some()
}

pub fn rect(shell: &Shell) -> Option<tauri::Rect> {
    let held = shell.tray.lock().unwrap();
    held.as_ref()?.icon.rect().ok().flatten()
}

/// Draw what is true now. From any thread; does nothing when nothing changed.
pub fn refresh(shell: &Arc<Shell>) {
    let held = shell.clone();
    let _ = shell.app.run_on_main_thread(move || redraw(&held));
}

fn redraw(shell: &Arc<Shell>) {
    let services = shell.services();
    let next_up = calendar::menu_bar_title(shell);
    let now = presentation(
        &services.capture.tray(),
        services.meetings.outbox().pending,
        next_up.as_deref(),
    );
    let wanted = choices(shell);

    let mut held = shell.tray.lock().unwrap();
    let Some(drawn) = held.as_mut() else { return };
    let before = drawn.shown.take();
    if before.as_ref().map(|b| b.icon) != Some(now.icon) {
        let picture = Some(draw(now.icon));
        let _ = match now.icon {
            // The one that keeps its own colour.
            Icon::Recording => drawn.icon.set_icon(picture),
            _ => drawn.icon.set_icon_templated(picture),
        };
    }
    if before.as_ref().map(|b| &b.title) != Some(&now.title) {
        let _ = drawn.icon.set_title(Some(&now.title));
    }
    if before.as_ref().map(|b| &b.tooltip) != Some(&now.tooltip) {
        let _ = drawn.icon.set_tooltip(Some(&now.tooltip));
    }
    drawn.shown = Some(now);
    if drawn.choices != wanted {
        if let Ok(menu) = menu(shell, &wanted) {
            let _ = drawn.icon.set_menu(Some(menu));
        }
        drawn.choices = wanted;
    }
}

fn choices(shell: &Shell) -> Choices {
    let services = shell.services();
    let capture = services.capture.tray();
    Choices {
        recording: shell.recording(),
        off: capture.meetings_off,
        next: calendar::next(shell).map(|m| (m.title, m.conference_url.is_some())),
        watching: capture.detection_enabled,
        connected: services.connection.view().state == ConnectionState::Connected,
        update_ready: shell.updates.ready(),
        #[cfg(target_os = "linux")]
        keeps_notes: crate::device::keeps_any(shell),
        #[cfg(not(target_os = "linux"))]
        keeps_notes: false,
    }
}

fn menu(shell: &Shell, choices: &Choices) -> tauri::Result<Menu<Wry>> {
    let app = &shell.app;
    let item = |id: &str, label: &str| MenuItemBuilder::with_id(id, label).build(app);
    let mut menu = MenuBuilder::new(app);
    if let (Some((title, has_call)), false) = (&choices.next, choices.recording) {
        let heading = MenuItemBuilder::with_id("tray-next", title)
            .enabled(false)
            .build(app)?;
        let notes = if *has_call {
            "Join and take notes"
        } else {
            "Take notes"
        };
        menu = menu.item(&heading);
        if !choices.off {
            menu = menu.item(&item("tray-join-notes", notes)?);
        }
        if *has_call {
            menu = menu.item(&item("tray-join", "Join only")?);
        }
        menu = menu.separator();
    }
    if choices.recording {
        menu = menu.item(&item("tray-end", "End & write up")?);
    } else if !choices.off {
        menu = menu.item(&item("tray-record", "Record a meeting")?);
    }
    #[cfg(target_os = "macos")]
    {
        menu = menu.item(&item("tray-voice", "Voice model…")?);
    }
    menu = menu.item(&item("tray-open", "Open Context")?).separator();
    if !choices.off {
        let watch = CheckMenuItemBuilder::with_id("tray-watch", "Watch for meetings")
            .checked(choices.watching)
            .build(app)?;
        menu = menu.item(&watch).separator();
    }
    menu = menu.item(&if choices.connected {
        item("tray-disconnect", "Disconnect this machine")?
    } else {
        item("tray-connect", "Connect this machine...")?
    });
    if choices.keeps_notes {
        menu = menu.item(&item("save-kept", "Save notes kept on this computer…")?);
    }
    if choices.update_ready {
        menu = menu
            .separator()
            .item(&item("tray-update", "Restart to update")?);
    }
    menu.separator()
        .item(&item("tray-quit", "Quit Context")?)
        .build()
}

pub fn chosen(shell: &Arc<Shell>, id: &str) {
    match id {
        "tray-join-notes" => calendar::join(shell, None, true),
        "tray-join" => calendar::join(shell, None, false),
        "tray-record" => calendar::record(shell, None),
        "tray-end" => calendar::end(shell),
        "tray-open" => window::show(shell),
        #[cfg(target_os = "macos")]
        "tray-voice" => {
            extern "C" {
                fn context_voice_options();
            }
            unsafe { context_voice_options() };
        }
        "tray-watch" => watch(shell),
        "tray-connect" => connect::connect(shell),
        "tray-disconnect" => shell.services().connection.disconnect(),
        "tray-update" => shell.updates.install(shell),
        "tray-quit" => shell.quit(),
        _ => {}
    }
}

fn watch(shell: &Arc<Shell>) {
    let on = !shell.services().capture.tray().detection_enabled;
    let shell = shell.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(why) = shell.services().capture.set_detection_enabled(on).await {
            crate::notices::say(&shell, &why);
        }
        // The system ticks the box itself. Draw the menu again, whatever was
        // answered, so the tick is the truth.
        if let Some(drawn) = shell.tray.lock().unwrap().as_mut() {
            drawn.choices.watching = on;
        }
        refresh(&shell);
    });
}

const SIDE: u32 = 44;

/// 22 points at two pixels each. A black shape on nothing, which the menu bar
/// colours itself; recording is the one that keeps its own red.
fn draw(icon: Icon) -> Image<'static> {
    // The Electron icons are drawn on a 16 point square.
    let unit = SIDE as f32 / 22.0;
    let ring = |r: f32| edge(0.8 * unit - (r - 5.5 * unit).abs());
    let disc = |r: f32, radius: f32| edge(radius * unit - r);
    // Elsewhere nothing colours it, and the bar it sits in may be light or dark.
    let line = if cfg!(target_os = "macos") {
        [0, 0, 0]
    } else {
        [0x8C, 0x8C, 0x8C]
    };
    let mut rgba = Vec::with_capacity((SIDE * SIDE * 4) as usize);
    for y in 0..SIDE {
        for x in 0..SIDE {
            let centre = SIDE as f32 / 2.0 - 0.5;
            let r = (x as f32 - centre).hypot(y as f32 - centre);
            let (cover, colour) = match icon {
                Icon::Idle => (ring(r), line),
                Icon::Armed => (ring(r).max(disc(r, 2.0)), line),
                Icon::Detected => (ring(r).max(disc(r, 3.4)), line),
                Icon::Recording => (disc(r, 5.0), [0xDC, 0x26, 0x26]),
            };
            rgba.extend(colour);
            rgba.push((cover * 255.0).round() as u8);
        }
    }
    Image::new_owned(rgba, SIDE, SIDE)
}

/// How much of a pixel this far inside an edge is covered.
fn edge(inside: f32) -> f32 {
    (inside + 0.5).clamp(0.0, 1.0)
}
