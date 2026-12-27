//! `cargo run` opens VRX.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(windows)]
    if vrx_app::talks_to_game() {
        return;
    }
    #[cfg(target_os = "linux")]
    if vrx_app::is_part_of_first() {
        return;
    }
    vrx_app::starts();
    let app = gpui_platform::application();
    // On macOS, pressing the icon in the Dock.
    app.on_reopen(vrx_app::show_window);
    vrx_ui::launch(app, vrx_app::open_app);
}
