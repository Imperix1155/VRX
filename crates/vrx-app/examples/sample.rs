//! Opens VRX with invented people, to click around in without an account.
//!
//! `cargo run --example sample` has the few from `assets/sample.json`.
//! `cargo run --release --example sample 5000` adds that many friends and prints
//! how long every page takes to draw, without a window on screen.
//! `cargo run --release --example sample walk` opens the window and goes to every
//! page once, then stays on the Dashboard, to see how much memory VRX takes.

use std::{
    sync::Arc,
    time::{Duration, Instant},
};

use anyhow::{Context, Result};
use gpui::{App, AppContext, HeadlessAppContext, ScrollDelta, ScrollWheelEvent, point, px, size};
use vrx_app::{Key, PageId, Shell, Store, open_window, set_up_sample, stay};
use vrx_core::{Friend, Place};
use vrx_ui::tokens::{WINDOW_HEIGHT, WINDOW_WIDTH};

/// Copies of the sample's friends under other names.
fn crowd(cx: &mut App, count: usize) {
    Store::change(cx, |store| {
        let friends = store.data.friends_mut();
        let few: Vec<Friend> = friends.values().cloned().collect();
        for (number, friend) in few.iter().cycle().take(count).enumerate() {
            let place = friend.joinable_place().map(|place| Place {
                // Groups of ten are together.
                instance_id: format!("room-{}", number / 10),
                ..place.clone()
            });
            let mut copy = friend.clone().in_place(place);
            copy.id = format!("{}-{number}", friend.id);
            copy.name = format!("{} {number}", friend.name);
            friends.insert(Key::of(&copy), copy);
        }
    });
}

const WALK: &str = "walk";
const LOOK: Duration = Duration::from_millis(1500);
/// How many times a page is drawn for one number.
const DRAWINGS: u32 = 50;

fn measure(count: usize) -> Result<()> {
    let mut cx = HeadlessAppContext::with_platform(
        gpui_platform::current_platform(true).text_system(),
        Arc::new(()),
        gpui_platform::current_headless_renderer,
    );
    cx.update(|cx| set_up_sample(cx, true))?;
    cx.run_until_parked();
    cx.update(|cx| crowd(cx, count));
    let size = size(px(WINDOW_WIDTH), px(WINDOW_HEIGHT));
    let window = cx.open_window(size, |window, cx| cx.new(|cx| Shell::new(window, cx)))?;
    for page in PageId::ALL {
        cx.update(|cx| Store::go(cx, page));
        let mut first = None;
        let began = Instant::now();
        for number in 0..DRAWINGS {
            cx.update_window(window.into(), |_, window, cx| {
                // A little further down every time, as if somebody scrolls.
                let middle = point(size.width / 2., size.height / 2.);
                let scroll = ScrollWheelEvent {
                    position: middle,
                    delta: ScrollDelta::Pixels(point(px(0.), px(-40.))),
                    ..Default::default()
                };
                window.simulate_mouse_move(middle, cx);
                window.dispatch_event(gpui::PlatformInput::ScrollWheel(scroll), cx);
                window.refresh();
                window.draw(cx).clear(cx);
            })?;
            if number == 0 {
                first = Some(began.elapsed());
            }
        }
        let first = first.context("nothing was drawn")?;
        let each = (began.elapsed() - first) / (DRAWINGS - 1);
        println!("{page:?}: {first:.1?} at first, then {each:.1?}");
        cx.run_until_parked();
    }
    Ok(())
}

/// Goes to every page for as long as somebody takes to look at it.
fn walk(cx: &mut App) {
    let walk = cx.spawn(async move |cx| {
        for page in PageId::ALL.into_iter().chain([PageId::Dashboard]) {
            cx.background_executor().timer(LOOK).await;
            cx.update(|cx| Store::go(cx, page));
        }
    });
    walk.detach();
}

/// What is written after the example's name.
fn wanted() -> Option<String> {
    std::env::args().nth(1)
}

fn main() -> Result<()> {
    if let Some(count) = wanted().filter(|wanted| wanted != WALK) {
        return measure(count.parse()?);
    }
    vrx_ui::launch(gpui_platform::application(), |cx| {
        set_up_sample(cx, true)?;
        if wanted().is_some() {
            walk(cx);
        }
        open_window(cx)?;
        let (say, wishes) = async_channel::unbounded();
        stay(cx, say, wishes);
        Ok(())
    });
    Ok(())
}
