/// Desktop launcher entry point. Hosts the same web build inside a native
/// window and wires the auto-updater so the launcher can pull and install new
/// releases from the update feed.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .run(tauri::generate_context!())
        .expect("error while running Tetris Studio");
}
