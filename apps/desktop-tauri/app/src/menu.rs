//! The application menu, and the shortcuts that live in it.
//!
//! With no Edit menu, Cmd-C, Cmd-V and Cmd-Z do nothing in a Mac window.

use std::sync::Arc;

use tauri::menu::{
    AboutMetadata, Menu, MenuEvent, MenuItemBuilder, MenuItemKind, PredefinedMenuItem, Submenu,
    SubmenuBuilder,
};
use tauri::{AppHandle, Wry};

use crate::shell::Shell;
use crate::{tray, window};

const STEP: f64 = 0.5;

pub fn install(shell: &Arc<Shell>) -> tauri::Result<()> {
    let app = &shell.app;
    let menu = Menu::with_items(
        app,
        &[&context(shell)?, &edit(app)?, &view(app)?, &windows(app)?],
    )?;
    app.set_menu(menu)?;
    // The items' own shortcuts still work. A bar above the console's own would
    // be a second top bar.
    #[cfg(not(target_os = "macos"))]
    if let Some(window) = window::get(shell) {
        let _ = window.hide_menu();
    }
    let shell = shell.clone();
    app.on_menu_event(move |_app, event| chosen(&shell, &event));
    Ok(())
}

fn item(
    app: &AppHandle,
    id: &str,
    label: &str,
    keys: Option<&str>,
) -> tauri::Result<tauri::menu::MenuItem<Wry>> {
    let mut item = MenuItemBuilder::with_id(id, label);
    if let Some(keys) = keys {
        item = item.accelerator(keys);
    }
    item.build(app)
}

fn context(shell: &Shell) -> tauri::Result<Submenu<Wry>> {
    let app = &shell.app;
    let about = AboutMetadata {
        name: Some("Context".into()),
        version: Some(app.package_info().version.to_string()),
        ..Default::default()
    };
    let menu = SubmenuBuilder::new(app, "Context");
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    let menu = if crate::device::keeps_any(shell) {
        // The window opens only what the account's list names. This reaches the rest.
        menu.item(&item(
            app,
            "save-kept",
            "Save Notes Kept on This Computer…",
            // On Linux this menu is hidden: its shortcut works there, and the tray has it too.
            cfg!(target_os = "linux").then_some("CmdOrCtrl+Shift+S"),
        )?)
        .separator()
    } else {
        menu
    };
    menu.about(Some(about))
        .item(&item(app, "update", "Check for Updates...", None)?)
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        // Our own, because the system's ends the process before a recording is
        // closed.
        .item(&item(app, "quit", "Quit Context", Some("CmdOrCtrl+Q"))?)
        .build()
}

fn edit(app: &AppHandle) -> tauri::Result<Submenu<Wry>> {
    SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()
}

fn view(app: &AppHandle) -> tauri::Result<Submenu<Wry>> {
    SubmenuBuilder::new(app, "View")
        .item(&item(app, "reload", "Reload", Some("CmdOrCtrl+R"))?)
        .separator()
        .item(&item(
            app,
            "zoom-reset",
            "Actual Size",
            Some("CmdOrCtrl+0"),
        )?)
        // On a US keyboard this is Cmd and the key that has the plus on it.
        .item(&item(app, "zoom-in", "Zoom In", Some("CmdOrCtrl+="))?)
        .item(&item(app, "zoom-out", "Zoom Out", Some("CmdOrCtrl+-"))?)
        .separator()
        .item(&PredefinedMenuItem::fullscreen(app, None)?)
        .build()
}

fn windows(app: &AppHandle) -> tauri::Result<Submenu<Wry>> {
    SubmenuBuilder::new(app, "Window")
        .minimize()
        .maximize()
        .separator()
        .close_window()
        .build()
}

fn chosen(shell: &Arc<Shell>, event: &MenuEvent) {
    match event.id().as_ref() {
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        "save-kept" => crate::device::save_kept(shell),
        "update" => shell.updates.check(shell),
        "quit" => shell.quit(),
        "reload" => window::reload(shell),
        "zoom-reset" => window::zoom(shell, None),
        "zoom-in" => window::zoom(shell, Some(STEP)),
        "zoom-out" => window::zoom(shell, Some(-STEP)),
        other => tray::chosen(shell, other),
    }
}

/// The roles that are really in the menu, in the spelling the launch test reads.
pub fn roles(app: &AppHandle) -> Vec<&'static str> {
    const ROLES: [(&str, &str); 13] = [
        ("undo", "undo"),
        ("redo", "redo"),
        ("cut", "cut"),
        ("copy", "copy"),
        ("paste", "paste"),
        ("select all", "selectall"),
        ("close window", "close"),
        ("close", "close"),
        ("quit context", "quit"),
        ("minimize", "minimize"),
        ("hide context", "hide"),
        ("reload", "reload"),
        ("hide others", "hideothers"),
    ];
    let mut found = Vec::new();
    let menus = app
        .menu()
        .and_then(|menu| menu.items().ok())
        .unwrap_or_default();
    for menu in menus {
        let MenuItemKind::Submenu(menu) = menu else {
            continue;
        };
        for entry in menu.items().unwrap_or_default() {
            let text = match &entry {
                MenuItemKind::MenuItem(item) => item.text(),
                MenuItemKind::Predefined(item) => item.text(),
                _ => continue,
            };
            let text = text.unwrap_or_default().replace('&', "").to_lowercase();
            found.extend(
                ROLES
                    .iter()
                    .find(|(name, _)| *name == text)
                    .map(|(_, role)| *role),
            );
        }
    }
    found
}
