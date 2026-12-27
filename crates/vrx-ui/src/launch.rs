//! How VRX's programs start.

use gpui::{App, QuitMode, Result};

use crate::draw_words_as_designed;

/// Starts a program and opens its window. Runs until the last window closes.
pub fn launch(platform: gpui::Application, open: fn(&mut App) -> Result<()>) {
    draw_words_as_designed();
    platform
        .with_quit_mode(QuitMode::LastWindowClosed)
        .run(move |cx| {
            // GPUI 0.3.0 on macOS holds a lock while it runs this closure, and
            // opening a window waits for that lock forever. A task starts right
            // after it.
            cx.spawn(async move |cx| {
                cx.update(|cx| {
                    if let Err(error) = open(cx) {
                        eprintln!("The window could not open: {error:#}");
                        // Why can have a folder of the user's in it.
                        log::error!("The window could not open");
                        cx.quit();
                    }
                });
            })
            .detach();
        });
}
