//! Every token and piece on one page, and a sample page built from them.
//!
//! The controls at the top change the same settings the real app will have, so
//! a new number in `tokens.rs` can be checked in both themes and with one
//! platform or all.

mod arranging;
mod favorites;
mod pieces;
mod popups;

use anyhow::Result;
use gpui::{
    App, Bounds, Context, Pixels, Point, Render, TitlebarOptions, Window, WindowBounds,
    WindowOptions, prelude::*, px, size,
};
use vrx_core::{ActivePlatforms, Platform};
use vrx_ui::{Mode, Ui, kit::*, labels::Language, load_fonts, tokens::*};

/// Loads what the gallery needs and opens its window.
pub fn open_gallery(cx: &mut App) -> Result<()> {
    load_fonts(cx)?;
    load_keys(cx);
    cx.set_global(Ui::default());
    let smallest = size(px(WINDOW_WIDTH), px(WINDOW_HEIGHT));
    let bounds = Bounds::centered(None, smallest, cx);
    cx.open_window(
        WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(bounds)),
            window_min_size: Some(smallest),
            titlebar: Some(TitlebarOptions {
                title: Some("VRX gallery".into()),
                ..Default::default()
            }),
            ..Default::default()
        },
        |_, cx| cx.new(|cx| Gallery::new(Showing::Pieces, cx)),
    )?;
    cx.activate(true);
    Ok(())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Showing {
    Pieces,
    /// Things beside each other, in an order of one's own, and long lists.
    Arranging,
    /// What opens over a page: a drawer, a sheet and a question.
    Drawer,
    Sheet,
    Question,
    Note,
    /// Under the bell in the sidebar.
    Menu,
    /// A few steps in place of a page, such as the first start.
    Steps,
    /// The example to copy when building a new page.
    Favorites,
}

pub struct Gallery {
    showing: Showing,
    typed: pieces::TypedIn,
    bell: ButtonPlace,
    /// Where the other mouse button asked for a menu.
    asked_at: Option<Point<Pixels>>,
}

impl Gallery {
    pub fn new(showing: Showing, cx: &mut App) -> Self {
        Self {
            showing,
            typed: pieces::TypedIn::new(cx),
            bell: ButtonPlace::default(),
            asked_at: None,
        }
    }
}

impl Render for Gallery {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let entry = |name: &'static str, icon: Icon, showing: Showing| {
            nav_item(name, icon, name)
                .chosen(self.showing == showing)
                .on_press(cx.listener(move |gallery, _, _, cx| {
                    gallery.showing = showing;
                    gallery.asked_at = None;
                    cx.notify();
                }))
        };
        let bell = round_button("bell", Icon::Bell, "A menu")
            .at(&self.bell)
            .opens_menu(self.showing == Showing::Menu)
            .on_press(cx.listener(|gallery, _, _, cx| {
                gallery.showing = Showing::Menu;
                cx.notify();
            }));
        let close = cx.listener(|gallery, (), _, cx| {
            // A menu at the pointer lies over the page it was asked for on.
            if gallery.asked_at.take().is_none() {
                gallery.showing = Showing::Pieces;
            }
            cx.notify();
        });
        let ask = cx.listener(|gallery, at: &Point<Pixels>, _, cx| {
            gallery.asked_at = Some(*at);
            cx.notify();
        });
        let sidebar = sidebar()
            .beside_name(Some(bell))
            .child(entry("Every piece", Icon::Dashboard, Showing::Pieces))
            .child(entry("Arranging", Icon::Grip, Showing::Arranging))
            .child(entry("A drawer", Icon::Friends, Showing::Drawer))
            .child(entry("A sheet", Icon::Explore, Showing::Sheet))
            .child(entry("A question", Icon::Help, Showing::Question))
            .child(entry("A note", Icon::Inbox, Showing::Note))
            .child(entry("A step", Icon::Check, Showing::Steps))
            .child(entry("Sample page", Icon::Avatars, Showing::Favorites));
        let ui = cx.global::<Ui>();
        let page = match self.showing {
            Showing::Pieces => pieces::page(ui, &self.typed),
            Showing::Arranging => {
                arranging::page(ui, move |_, at, window, cx| ask(&at, window, cx), window)
            }
            Showing::Drawer
            | Showing::Sheet
            | Showing::Question
            | Showing::Note
            | Showing::Menu => popups::page(),
            Showing::Steps => return app_window().child(sidebar).child(popups::step(ui)),
            Showing::Favorites => favorites::page(ui),
        };
        let over = match self.showing {
            Showing::Pieces | Showing::Steps | Showing::Favorites => None,
            Showing::Arranging => self.asked_at.map(|at| {
                let menu = menu_at(at, move |window, cx| close(&(), window, cx));
                popups::choices(menu, ui).into_any_element()
            }),
            Showing::Drawer => Some(popups::friend(ui).into_any_element()),
            Showing::Sheet => Some(popups::world(ui).into_any_element()),
            Showing::Question => Some(popups::question(ui).into_any_element()),
            Showing::Menu => {
                let menu = menu_under(&self.bell, move |window, cx| close(&(), window, cx));
                Some(popups::choices(menu, ui).into_any_element())
            }
            Showing::Note => Some(toast("Something VRX did just now.").into_any_element()),
        };
        app_window()
            .child(sidebar)
            .child(page.tabs(settings(ui)))
            .over(over)
    }
}

fn settings(ui: &Ui) -> impl IntoElement {
    let modes = [("Dark", Mode::Dark), ("Light", Mode::Light)];
    let platforms = Platform::ALL
        .iter()
        .filter_map(|&platform| Some((platform.info().name, ActivePlatforms::new(&[platform])?)))
        .chain([("All", ActivePlatforms::all())]);
    let frosts = [
        ("Less frost", FROST_LEAST),
        ("Frost", FROST_DEFAULT),
        ("More frost", FROST_MOST),
    ];
    let languages = [
        ("English", Language::English),
        ("日本語", Language::Japanese),
    ];
    pill_row()
        .children(modes.map(|(name, mode)| choice(name, ui.mode == mode, move |ui| ui.mode = mode)))
        .children(platforms.map(|(name, platforms)| {
            choice(name, ui.platforms == platforms, move |ui| {
                ui.set_platforms(platforms.clone());
            })
        }))
        .children(
            frosts.map(|(name, frost)| choice(name, ui.frost == frost, move |ui| ui.frost = frost)),
        )
        .children(languages.map(|(name, language)| {
            choice(name, ui.language == language, move |ui| {
                ui.language = language;
            })
        }))
}

fn choice(name: &'static str, chosen: bool, choose: impl Fn(&mut Ui) + 'static) -> Button {
    button(name, name)
        .sized(ControlSize::Small)
        .chosen(chosen)
        .on_press(move |_, _, cx| Ui::change(cx, |ui| choose(ui)))
}
