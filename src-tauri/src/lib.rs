/// Desktop launcher entry point. Hosts the same web build inside a native
/// window.
///
/// The auto-updater is deliberately not wired up: it needs an update endpoint
/// on infrastructure we control and a real signing key. Until both exist the
/// launcher must not poll any third-party host for updates.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running Tetris Studio");
}
