//! The window: the sidebar, the page that is open, and what is open over it.

use gpui::{
    AnyElement, AnyView, App, Context, Entity, Render, Subscription, Window, WindowBounds,
    prelude::*,
};
use vrx_ui::{
    Ui,
    kit::*,
    labels::{Words, fill, words},
    tokens::RoundSize,
};

use crate::{
    arrange,
    asks::Asks,
    data::Key,
    details,
    pages::{self, Setup},
    pictures::Pictures,
    popups, report,
    settings::{Quiet, WindowPlace, moved},
    start::{IS_RELEASED, follow_system, label_icon},
    store::{Choosing, Details, PageId, Popup, Store},
    words as app_words,
};

const QUIET: Words = words(
    "Do not disturb. Choose how long.",
    "取り込み中。長さを選びます。",
);
const QUIET_ON: Words = words(
    "Do not disturb is on. Turn off.",
    "取り込み中です。解除します。",
);
const MUTED: Words = words("Muted. {}", "取り込み中。{}");
const DRAG_PAGES: Words = words(
    "Drag to move. Settings stays last.",
    "ドラッグで移動。設定は最後です。",
);
const PREVIEW: Words = words("Preview", "プレビュー");

pub struct Shell {
    page: Option<(PageId, AnyView)>,
    /// With every account of the person it is about. When there is another one, what
    /// is kept about them is another, too.
    details: Option<(Details, Vec<Key>, AnyView)>,
    popup: Option<(Popup, AnyView)>,
    setup: Option<Entity<Setup>>,
    /// Where the bell is, for its menu.
    bell: ButtonPlace,
    _watching: [Subscription; 4],
}

/// Finds out whether the computer wants less motion, and does as it says.
fn ask_for_motion(cx: &App) {
    let computer = Store::of(cx).computer.clone();
    cx.spawn(async move |cx| {
        let asked = cx.background_spawn(async move { computer.reduces_motion() });
        let reduces = asked.await;
        cx.update(|cx| {
            if Store::of(cx).system_reduces_motion != reduces {
                Store::change(cx, |store| store.system_reduces_motion = reduces);
                Store::show_settings(cx);
            }
        });
    })
    .detach();
}

impl Shell {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let theme = window.observe_window_appearance(|window, cx| follow_system(window, cx));
        let moved = cx.observe_window_bounds(window, |_, window, cx| {
            remember_place(window, cx);
        });
        let seen = window.observe_window_visibility(|_, window, cx| {
            cx.global_mut::<Store>().is_put_away = !window.is_visible();
            // What is on the page comes on screen, or leaves it.
            cx.defer(|cx| {
                Asks::look_after(cx);
                label_icon(cx);
            });
        });
        // Everything on the page comes on screen now, as after turning to it.
        let store = cx.global_mut::<Store>();
        store.window = Some(window.window_handle());
        store.is_put_away = !window.is_visible();
        store.asks.turn_page();
        cx.defer(|cx| {
            Asks::look_after(cx);
            label_icon(cx);
        });
        ask_for_motion(cx);
        // Nothing says when that changes. Whoever changes it comes back from its settings.
        let front = cx.observe_window_activation(window, |_, window, cx| {
            if window.is_window_active() {
                ask_for_motion(cx);
            }
        });
        Self {
            page: None,
            details: None,
            popup: None,
            setup: None,
            bell: ButtonPlace::default(),
            _watching: [theme, moved, seen, front],
        }
    }

    /// What is in the window: the first-time setup, or the sidebar and a page.
    fn content(&mut self, window: &mut Window, cx: &mut Context<Self>) -> Vec<AnyElement> {
        if Store::of(cx).setup.is_some() {
            self.page = None;
            let setup = self
                .setup
                .get_or_insert_with(|| cx.new(|_| Setup::default()));
            return vec![setup.clone().into_any_element()];
        }
        self.setup = None;
        let page = self.page(window, cx).into_any_element();
        vec![self.sidebar(cx).into_any_element(), page]
    }

    fn page(&mut self, window: &mut Window, cx: &mut Context<Self>) -> AnyView {
        let wanted = Store::of(cx).page;
        match &self.page {
            Some((page, view)) if *page == wanted => view.clone(),
            Some(_) | None => {
                let view = pages::open(wanted, window, cx);
                self.page = Some((wanted, view.clone()));
                view
            }
        }
    }

    fn details(&mut self, window: &mut Window, cx: &mut Context<Self>) -> Option<AnyView> {
        let store = Store::of(cx);
        let wanted = store.details.clone();
        let accounts: Vec<Key> = match &wanted {
            Some(Details::Person(key)) => {
                let accounts = store.data.accounts_with(key).into_iter();
                accounts.cloned().collect()
            }
            Some(
                Details::Stranger(_)
                | Details::World(_)
                | Details::Room { .. }
                | Details::Group(_)
                | Details::Avatar(_),
            )
            | None => Vec::new(),
        };
        let open = self.details.as_ref();
        let open = open.map(|(details, accounts, _)| (details, accounts));
        if open != wanted.as_ref().map(|wanted| (wanted, &accounts)) {
            self.details = wanted.map(|wanted| {
                let view = details::open(&wanted, window, cx);
                (wanted, accounts, view)
            });
        }
        self.details.as_ref().map(|(.., view)| view.clone())
    }

    fn popup(&mut self, cx: &mut Context<Self>) -> Option<AnyView> {
        let wanted = Store::of(cx).popup.as_ref();
        let open = self.popup.as_ref().map(|(popup, _)| popup);
        if open != wanted {
            let wanted = wanted.cloned();
            self.popup = wanted.and_then(|wanted| {
                let view = popups::open(&wanted, cx)?;
                Some((wanted, view))
            });
        }
        self.popup.as_ref().map(|(_, view)| view.clone())
    }

    /// The bell beside VRX's name.
    fn quiet_button(&self, cx: &App) -> RoundButton {
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        if store.settings.quiet.is_some() {
            return round_button("quiet", Icon::BellOff, ui.say(QUIET_ON))
                .sized(RoundSize::Large)
                .chosen(true)
                .on_press(|_, _, cx| Store::be_quiet(cx, None));
        }
        round_button("quiet", Icon::Bell, ui.say(QUIET))
            .sized(RoundSize::Large)
            .at(&self.bell)
            .opens_menu(store.choosing == Some(Choosing::Quiet))
            .on_press(|_, _, cx| Store::choose(cx, Some(Choosing::Quiet)))
    }

    /// What it offers.
    fn quiet_menu(&self, ui: &Ui) -> Menu {
        let choices = app_words::QUIET_LENGTHS.map(|(label, hours)| {
            let choose = move |_: &_, _: &mut _, cx: &mut App| {
                Store::be_quiet(cx, Some(Quiet::lasting(hours)));
            };
            menu_item(ui.say(label), ui.say(label), choose)
        });
        menu_under(&self.bell, |_, cx| Store::choose(cx, None)).children(choices)
    }

    fn sidebar(&self, cx: &App) -> impl IntoElement + use<> {
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let bell = store.settings.quiet_button.then(|| self.quiet_button(cx));
        let pages = store.settings.shown_pages();
        let order = order("pages", pages.len(), |from, to, _, cx| {
            Store::change_settings(cx, |settings| {
                let shown = settings.shown_pages();
                moved(&mut settings.pages, &shown, from, to);
            });
        });
        let pages = pages.into_iter().map(Some).enumerate();
        let pages = pages.chain([(0, None)]);
        let items = pages.map(|(index, movable)| {
            let page = movable.unwrap_or(PageId::Settings);
            let waiting = if page == PageId::Inbox {
                store.data.new_in_inbox(ui)
            } else {
                0
            };
            let name = ui.say(app_words::page_name(page));
            let item = nav_item(name, icon_of(page), name)
                .count(waiting)
                .chosen(store.page == page)
                .on_press(move |_, _, cx| Store::go(cx, page));
            if store.arranging && movable.is_some() {
                item.movable(&order, index)
            } else {
                item
            }
        });
        let arranging = store.arranging.then(|| {
            stack()
                .child(note(ui.say(DRAG_PAGES)))
                .child(arrange::ending(ui, store))
        });
        let version = if IS_RELEASED {
            format!("v{}", report::VERSION)
        } else {
            format!("v{} · {}", report::VERSION, ui.say(PREVIEW))
        };
        let about = round_button("about", Icon::Info, ui.say(app_words::ABOUT))
            .sized(RoundSize::Large)
            .on_press(|_, _, cx| Store::ask(cx, Popup::About));
        // The settings have the other one, too.
        let button = match pages::offer(ui, store) {
            Some(offer) => offer.into_any_element(),
            None => about.into_any_element(),
        };
        let quiet = store.settings.quiet;
        let muted = quiet.map(|quiet| fill(ui.say(MUTED), app_words::quiet_for(ui, quiet)));
        sidebar()
            .says(muted)
            .beside_name(bell)
            .foot(version, button)
            .asks(arranging)
            .on_right_press(|at, _, cx| Store::offer_order(cx, at, None))
            .children(items)
    }
}

/// Keeps where the window is and how large, for the next time it opens.
fn remember_place(window: &Window, cx: &mut App) {
    let (bounds, fills_screen) = match window.window_bounds() {
        WindowBounds::Windowed(bounds) => (bounds, false),
        WindowBounds::Maximized(bounds) => (bounds, true),
        WindowBounds::Fullscreen(_) => return,
    };
    let screen = window.display(cx);
    let at = screen.and_then(|screen| {
        let corner = bounds.origin - screen.bounds().origin;
        Some(WindowPlace {
            screen: screen.uuid().ok()?.to_string(),
            left: corner.x.into(),
            top: corner.y.into(),
            fills_screen,
        })
    });
    // On macOS, GPUI counts the bar at the top here, but not when it opens a window. So it
    // would be higher each time.
    let size = if cfg!(target_os = "macos") {
        window.viewport_size()
    } else {
        bounds.size
    };
    let size = (size.width.into(), size.height.into());
    Store::remember_window(cx, size, at);
}

pub const fn icon_of(page: PageId) -> Icon {
    match page {
        PageId::Dashboard => Icon::Dashboard,
        PageId::Friends => Icon::Friends,
        PageId::Hot => Icon::Hot,
        PageId::Activity => Icon::Activity,
        PageId::Inbox => Icon::Inbox,
        PageId::Explore => Icon::Explore,
        PageId::Search => Icon::Search,
        PageId::Groups => Icon::Groups,
        PageId::Avatars => Icon::Avatars,
        PageId::Settings => Icon::Settings,
    }
}

impl Render for Shell {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let content = self.content(window, cx);
        let details = self.details(window, cx);
        let asking = self.popup(cx);
        let popup = popups::popup(cx);
        let store = Store::of(cx);
        let ui = cx.global::<Ui>();
        let menu = match store.choosing {
            Some(Choosing::Quiet) => Some(self.quiet_menu(ui)),
            Some(Choosing::Order) => Some(arrange::offer(ui, store)),
            // These are in the details.
            Some(Choosing::Alerts | Choosing::Favorites) | None => None,
        };
        let said = store.said.as_ref();
        let said = said.map(|said| toast(said.words.clone()));
        // Drawing the pages says which pictures they need.
        let scale = window.scale_factor();
        cx.defer(move |cx| Pictures::load(cx, scale));
        app_window()
            .children(content)
            .on_press_beside(|_, _, cx| Store::close_top(cx))
            .over(details)
            .over(popup)
            .over(asking)
            .over(menu)
            .over(said)
    }
}
