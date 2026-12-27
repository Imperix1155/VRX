//! Draws the gallery to PNG files without opening a window.
//!
//! `cargo run -p vrx-gallery --example gallery-pictures` writes them to `shots/`.
//! macOS and Linux only: GPUI cannot draw off-screen on Windows yet.

use std::{fs, sync::Arc};

use anyhow::{Context, Result};
use gpui::{AppContext, HeadlessAppContext, px, size};
use vrx_core::{ActivePlatforms, Platform};
use vrx_gallery::{Gallery, Showing};
use vrx_ui::{Mode, Ui, draw_words_as_designed, load_fonts};

const WIDTH: f32 = 1440.0;
const HEIGHT: f32 = 2000.0;

fn main() -> Result<()> {
    draw_words_as_designed();
    let one = ActivePlatforms::new(&[Platform::VrChat]).context("one platform is on")?;
    let both = ActivePlatforms::all();
    fs::create_dir_all("shots")?;

    let mut cx = HeadlessAppContext::with_platform(
        gpui_platform::current_platform(true).text_system(),
        Arc::new(()),
        gpui_platform::current_headless_renderer,
    );
    cx.update(|cx| {
        // Whatever slides in is drawn where it ends up.
        cx.set_reduce_motion(true);
        load_fonts(cx)
    })?;
    for (name, showing, mode, platforms) in [
        ("dark-both", Showing::Pieces, Mode::Dark, &both),
        ("light-both", Showing::Pieces, Mode::Light, &both),
        ("dark-one", Showing::Pieces, Mode::Dark, &one),
        ("light-one", Showing::Pieces, Mode::Light, &one),
        ("dark-arranging", Showing::Arranging, Mode::Dark, &both),
        ("light-arranging", Showing::Arranging, Mode::Light, &both),
        ("dark-drawer", Showing::Drawer, Mode::Dark, &both),
        ("dark-sheet", Showing::Sheet, Mode::Dark, &both),
        ("light-question", Showing::Question, Mode::Light, &both),
        ("dark-menu", Showing::Menu, Mode::Dark, &both),
        ("dark-step", Showing::Steps, Mode::Dark, &both),
        ("dark-sample-page", Showing::Favorites, Mode::Dark, &both),
        ("light-sample-page", Showing::Favorites, Mode::Light, &both),
    ] {
        cx.update(|cx| {
            cx.set_global(Ui {
                mode,
                platforms: platforms.clone(),
                ..Ui::default()
            });
        });
        let size = size(px(WIDTH), px(HEIGHT));
        let window = cx.open_window(size, |_, cx| cx.new(|cx| Gallery::new(showing, cx)))?;
        cx.run_until_parked();
        let path = format!("shots/gallery-{name}.png");
        cx.capture_screenshot(window.into())?.save(&path)?;
        println!("{path}");
    }
    Ok(())
}
