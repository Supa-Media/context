fn main() {
    // Naming the commands is what puts them under the permission check. Without
    // this list Tauri lets any page in the window call them.
    let commands =
        tauri_build::AppManifest::new().commands(&["bridge", "bridge_listen", "window_drag"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands))
        .expect("tauri.conf.json is read and the icons are there");
}
