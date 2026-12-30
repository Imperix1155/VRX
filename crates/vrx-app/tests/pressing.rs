//! Opens VRX in a window nobody sees and uses it like a person would: it finds
//! things by the names a screen reader says, and presses them.

#![allow(
    clippy::unwrap_used,
    reason = "a test stops at the first surprise, and this one is a plain program"
)]

use std::{
    path::{Path, PathBuf},
    sync::{Arc, OnceLock, atomic::Ordering},
    time::{Duration, SystemTime},
};

use gpui::{
    AnyWindowHandle, AppContext, Bounds, ClipboardItem, HeadlessAppContext, KeyUpEvent, Keystroke,
    MouseButton, MouseDownEvent, MouseMoveEvent, MouseUpEvent, Pixels, PlatformInput,
    PlatformTextSystem, Point, Role, ScrollDelta, ScrollWheelEvent, Toggled,
    accesskit::{Action, Live, Node},
    point, px, size,
};
use vrx_app::{
    Accounts, AlertKind, Asks, Background, Backups, DashboardSection, Destination, Details, JoinIn,
    KeepFor, Key, Known, Links, Motion, OpenGame, PageId, Personal, Play, Popup, Settings,
    SettingsFile, SettingsTab, SetupStep, Shell, Standing, Store, Theme, Trouble, Updates, Ways,
    WhoAlerts, WithComputer,
    pretend::{
        self, Asked, BREAKS, CHANGED, CHANGES, DEAF, DOWN, ENDS, FADES, GAPS, GOES_AWAY, HALF,
        LOSES, MOODY, NEEDS_CODE, PretendComputer, PretendReleases, RESTLESS, SILENT, VAGUE, WRONG,
    },
    set_up_sample, show_window,
};
use vrx_core::{
    Door, Feature, Friend, Happening, InboxItem, Platform, Presence, Request, Secret, UserStatus,
    Visit,
};
use vrx_platforms::{
    NotFound, Problem, WorldList,
    limits::{SIGN_INS_A_MINUTE, WORLDS_LISTED},
};
use vrx_ui::{
    Ui,
    labels::Language,
    tokens::{
        DIALOG_PADDING, Fade, INK_MUTED, INK_PRIMARY, ITEM_GAP, PART_GAP, PICTURE_GAP, Share,
        TextRole, Themed, WHEN_WIDTH, WINDOW_HEIGHT, WINDOW_WIDTH,
    },
};
use vrx_updates::Channel;

/// In the sidebar's order.
const PAGES: [&str; 10] = [
    "Dashboard",
    "Friends",
    "Hot Instances",
    "Activity",
    "Inbox",
    "Explore",
    "Search",
    "Groups",
    "Avatars",
    "Settings",
];

struct Vrx {
    cx: HeadlessAppContext,
    window: AnyWindowHandle,
    asked: Asked,
    computer: Arc<PretendComputer>,
}

/// What measures the letters. All checks have the same one: on Linux each keeps files open
/// until the program ends, and there may only be so many.
fn text() -> Arc<dyn PlatformTextSystem> {
    static TEXT: OnceLock<Arc<dyn PlatformTextSystem>> = OnceLock::new();
    TEXT.get_or_init(|| gpui_platform::current_platform(true).text_system())
        .clone()
}

/// A row says its name first, then the rest: "Mica, Online, Harbor".
fn is_called(label: &str, name: &str) -> bool {
    let rest = label.strip_prefix(name);
    rest.is_some_and(|rest| rest.is_empty() || rest.starts_with(", "))
}

impl Vrx {
    /// So tall that nothing has to be scrolled to.
    fn open(signed_in: bool) -> Self {
        Self::open_with(signed_in, WINDOW_HEIGHT * 4.0)
    }

    fn open_with(signed_in: bool, height: f32) -> Self {
        Self::open_sized(signed_in, WINDOW_WIDTH, height)
    }

    fn open_sized(signed_in: bool, width: f32, height: f32) -> Self {
        let mut cx = HeadlessAppContext::with_platform(text(), Arc::new(()), || Ok(None));
        let (asked, computer) = cx.update(|cx| {
            let pretended = set_up_sample(cx, signed_in).unwrap();
            // What slides in is where it ends up at once.
            Store::change_settings(cx, |settings| settings.motion = Motion::Reduced);
            pretended
        });
        let size = size(px(width), px(height));
        let window = cx.open_window(size, |window, cx| {
            window.set_a11y_forced(true);
            window.activate();
            cx.new(|cx| Shell::new(window, cx))
        });
        let window = window.unwrap().into();
        let mut vrx = Self {
            cx,
            window,
            asked,
            computer,
        };
        vrx.draw();
        vrx
    }

    /// Closes the window, as somebody does who leaves VRX beside the clock.
    fn close(&mut self) {
        let close = |_, window: &mut gpui::Window, _: &mut gpui::App| window.remove_window();
        self.cx.update_window(self.window, close).unwrap();
        self.cx.run_until_parked();
        assert!(self.cx.update(|cx| cx.windows()).is_empty());
    }

    /// Another program is in front for a moment.
    fn come_back(&mut self) {
        let small = size(px(WINDOW_WIDTH), px(WINDOW_HEIGHT));
        let other = self.cx.open_window(small, |window, cx| {
            window.activate();
            cx.new(|_| gpui::Empty)
        });
        self.cx.run_until_parked();
        let activate = |_, window: &mut gpui::Window, _: &mut gpui::App| window.activate();
        self.cx.update_window(self.window, activate).unwrap();
        self.cx.run_until_parked();
        let close = |_, window: &mut gpui::Window, _: &mut gpui::App| window.remove_window();
        self.cx.update_window(other.unwrap().into(), close).unwrap();
        self.draw();
    }

    /// Gets it back.
    fn reopen(&mut self) {
        self.cx.update(show_window);
        let windows = self.cx.update(|cx| cx.windows());
        let [window] = windows.as_slice() else {
            panic!("there are {} windows", windows.len());
        };
        self.window = *window;
        let read_aloud = |_, window: &mut gpui::Window, _: &mut gpui::App| {
            window.set_a11y_forced(true);
            window.activate();
        };
        self.cx.update_window(self.window, read_aloud).unwrap();
        self.draw();
    }

    fn wait(&mut self, seconds: u64) {
        self.cx.advance_clock(Duration::from_secs(seconds));
        self.draw();
    }

    fn draw(&mut self) {
        // Some things are measured first and in place one drawing later.
        for _ in 0..2 {
            self.draw_once();
        }
    }

    fn draw_once(&mut self) {
        self.cx.run_until_parked();
        let draw = |_, window: &mut gpui::Window, cx: &mut gpui::App| {
            window.draw(cx).clear(cx);
        };
        self.cx.update_window(self.window, draw).unwrap();
    }

    /// Drags the window to a screen that draws everything this many times larger.
    fn go_to_screen(&mut self, scale: f32) {
        let go = |_, window: &mut gpui::Window, _: &mut gpui::App| {
            window.set_scale_factor(scale);
            window.refresh();
        };
        self.cx.update_window(self.window, go).unwrap();
        self.draw();
    }

    /// Makes the window another size, as somebody does who drags its edge.
    fn resize(&mut self, width: f32, height: f32) {
        let go = |_, window: &mut gpui::Window, cx: &mut gpui::App| {
            window.resize(size(px(width), px(height)));
            window.bounds_changed(cx);
        };
        self.cx.update_window(self.window, go).unwrap();
        self.draw();
    }

    /// Every named thing on screen and where it is. What is on top comes last. Words beside
    /// the pointer only repeat what is there.
    fn named(&mut self) -> Vec<(String, Bounds<Pixels>)> {
        self.cx
            .update_window(self.window, |_, window, _| {
                let nodes = &window.a11y_tree().unwrap().nodes;
                let nodes = nodes.iter();
                let nodes = nodes.filter(|(_, node)| node.role() != Role::Tooltip);
                // A page's title is no more than words.
                let nodes = nodes.filter(|(_, node)| node.role() != Role::Heading);
                let named = nodes.filter_map(|(id, node)| {
                    Some((node.label()?.to_owned(), window.a11y_node_bounds(*id)?))
                });
                named.collect()
            })
            .unwrap()
    }

    /// Everything that a screen reader finds: names, titles and plain words. Nothing behind
    /// a question.
    fn read(&mut self) -> Vec<(String, Bounds<Pixels>)> {
        self.nodes(|node| node.label().or(node.value()).map(str::to_owned))
    }

    /// What a screen reader says by itself.
    fn told(&mut self) -> Vec<String> {
        let told = self.nodes(|node| {
            let is_live = !matches!(node.live(), None | Some(Live::Off));
            let words = node.value().filter(|_| is_live);
            words.map(str::to_owned)
        });
        told.into_iter().map(|(words, _)| words).collect()
    }

    fn nodes<T>(&mut self, tell: impl Fn(&Node) -> Option<T>) -> Vec<(T, Bounds<Pixels>)> {
        self.cx
            .update_window(self.window, |_, window, _| {
                let nodes = &window.a11y_tree().unwrap().nodes;
                let hidden = nodes.iter().filter(|(_, node)| node.is_hidden());
                let mut hidden: Vec<_> = hidden.map(|(id, _)| *id).collect();
                let mut next = 0;
                while let Some(id) = hidden.get(next).copied() {
                    next += 1;
                    let node = nodes.iter().find(|(one, _)| *one == id);
                    hidden.extend(node.into_iter().flat_map(|(_, node)| node.children()));
                }
                let seen = nodes.iter().filter(|(id, _)| !hidden.contains(id));
                let told = seen.filter_map(|(id, node)| {
                    let bounds = window.a11y_node_bounds(*id)?;
                    Some((tell(node)?, bounds))
                });
                told.collect()
            })
            .unwrap()
    }

    /// What a screen reader does with the last thing that is called so. It needs no pointer,
    /// and does not care whether the thing is in sight.
    fn act(&mut self, name: &str, action: Action) {
        let act = |_, window: &mut gpui::Window, cx: &mut gpui::App| {
            let nodes = &window.a11y_tree().unwrap().nodes;
            let mut nodes = nodes.iter().rev();
            let found = nodes.find(|(_, node)| node.label().is_some_and(|it| is_called(it, name)));
            let id = found
                .unwrap_or_else(|| panic!("nothing is called {name:?}"))
                .0;
            window.perform_a11y_action(id, action, None, cx);
        };
        self.cx.update_window(self.window, act).unwrap();
        self.draw();
    }

    /// Goes there with Tab.
    fn tab_to(&mut self, name: &str) {
        for _ in 0..200 {
            self.key("tab");
            if self.is_on(name) {
                return;
            }
        }
        panic!("Tab never comes to {name:?}");
    }

    /// What a screen reader is told about the first thing whose name begins so.
    fn heard<T>(&mut self, name: &str, tell: impl Fn(&Node) -> T) -> T {
        self.cx
            .update_window(self.window, |_, window, _| {
                let nodes = &window.a11y_tree().unwrap().nodes;
                let mut nodes = nodes.iter().map(|(_, node)| node);
                let is_it = |node: &&Node| node.label().is_some_and(|it| it.starts_with(name));
                let found = nodes.find(is_it);
                tell(found.unwrap_or_else(|| panic!("nothing is called {name:?}")))
            })
            .unwrap()
    }

    /// Whether all of the last thing that is called so is in the window.
    fn is_in_sight(&mut self, name: &str) -> bool {
        let named = self.named();
        let found = named.iter().rfind(|(label, _)| is_called(label, name));
        let bounds = found
            .unwrap_or_else(|| panic!("nothing is called {name:?}"))
            .1;
        let size = |_, window: &mut gpui::Window, _: &mut gpui::App| window.viewport_size();
        let size = self.cx.update_window(self.window, size).unwrap();
        bounds.top() >= Pixels::ZERO && bounds.bottom() <= size.height
    }

    fn turn_wheel(&mut self, position: Point<Pixels>, down: f32) {
        let go = |_, window: &mut gpui::Window, cx: &mut gpui::App| {
            window.simulate_mouse_move(position, cx);
        };
        self.cx.update_window(self.window, go).unwrap();
        self.turn_wheel_again(position, down);
    }

    /// The same with a pointer that is there already and does not move.
    fn turn_wheel_again(&mut self, position: Point<Pixels>, down: f32) {
        let event = ScrollWheelEvent {
            position,
            delta: ScrollDelta::Pixels(point(px(0.0), px(-down))),
            ..Default::default()
        };
        let send = |_, window: &mut gpui::Window, cx: &mut gpui::App| {
            window.dispatch_event(PlatformInput::ScrollWheel(event), cx);
        };
        self.cx.update_window(self.window, send).unwrap();
        self.draw();
    }

    fn shows(&mut self, name: &str) -> bool {
        self.read().iter().any(|(words, _)| words.contains(name))
    }

    /// Everything that is called so, one thing at least.
    fn called(&mut self, name: &str) -> Vec<Bounds<Pixels>> {
        let named = self.named();
        let found = named.iter().filter(|(label, _)| is_called(label, name));
        let found: Vec<_> = found.map(|(_, bounds)| *bounds).collect();
        if found.is_empty() {
            let labels: Vec<_> = named.iter().map(|(label, _)| label).collect();
            panic!("nothing is called {name:?} in {labels:#?}");
        }
        found
    }

    fn press(&mut self, name: &str) {
        let last = self.called(name).pop();
        self.press_at(last.unwrap().center());
    }

    /// The same for the first of several, as in the card of the first platform.
    fn press_first(&mut self, name: &str) {
        let first = self.called(name)[0];
        self.press_at(first.center());
    }

    /// Opens the sheet of a world. How many worlds a page has room for depends on how many
    /// platforms there are, so a check does not press one there.
    fn open_world(&mut self, platform: Platform, id: &str) {
        let world = Details::World(Key::new(platform, id));
        self.cx.update(|cx| Store::open(cx, world));
        self.draw();
    }

    /// Presses one of the choices of `choice`.
    fn pick(&mut self, choice: &str, name: &str) {
        let named = self.named();
        let called = |name: &str| {
            let name = name.to_owned();
            let named = named.iter().filter(move |(label, _)| *label == name);
            named.map(|(_, bounds)| *bounds)
        };
        let inside = called(choice)
            .find_map(|around| called(name).find(|bounds| around.contains(&bounds.center())));
        self.press_at(inside.unwrap().center());
    }

    fn press_at(&mut self, position: Point<Pixels>) {
        let down = MouseDownEvent {
            button: MouseButton::Left,
            position,
            click_count: 1,
            ..Default::default()
        };
        let up = MouseUpEvent {
            button: MouseButton::Left,
            position,
            click_count: 1,
            ..Default::default()
        };
        for event in [PlatformInput::MouseDown(down), PlatformInput::MouseUp(up)] {
            let send = |_, window: &mut gpui::Window, cx: &mut gpui::App| {
                window.simulate_mouse_move(position, cx);
                window.dispatch_event(event, cx);
            };
            self.cx.update_window(self.window, send).unwrap();
        }
        self.draw();
    }

    /// Where the last thing that is called so is. `drag` and `ask` need it, for
    /// what has no press.
    fn place_of(&mut self, name: &str) -> Point<Pixels> {
        let named = self.named();
        let found = named.iter().rfind(|(label, _)| is_called(label, name));
        found.unwrap().1.center()
    }

    /// Takes something with the pointer and lets it go on something else.
    fn drag(&mut self, name: &str, to: &str) {
        let (from, to) = (self.place_of(name), self.place_of(to));
        self.move_held(from, to);
    }

    fn move_held(&mut self, from: Point<Pixels>, to: Point<Pixels>) {
        self.hold(
            from,
            [0.2, 0.6, 1.0].map(|share| from + (to - from) * share),
            |_| {},
        );
    }

    /// Takes what is there and goes to each of these places with it. `then` happens
    /// after the first.
    fn hold(
        &mut self,
        from: Point<Pixels>,
        places: impl IntoIterator<Item = Point<Pixels>>,
        then: impl Fn(&mut Self),
    ) {
        let send = |vrx: &mut Self, event: PlatformInput| {
            vrx.cx
                .update_window(vrx.window, |_, window, cx| {
                    window.dispatch_event(event, cx);
                })
                .unwrap();
            vrx.draw();
        };
        let button = MouseButton::Left;
        let down = MouseDownEvent {
            button,
            position: from,
            click_count: 1,
            ..Default::default()
        };
        send(self, PlatformInput::MouseDown(down));
        let mut to = from;
        for (number, position) in places.into_iter().enumerate() {
            to = position;
            let moved = MouseMoveEvent {
                position,
                pressed_button: Some(button),
                ..Default::default()
            };
            send(self, PlatformInput::MouseMove(moved));
            if number == 0 {
                then(self);
            }
        }
        let up = MouseUpEvent {
            button,
            position: to,
            click_count: 1,
            ..Default::default()
        };
        send(self, PlatformInput::MouseUp(up));
    }

    /// Takes something and lets it go so much further down.
    fn pull(&mut self, name: &str, down: Pixels) {
        let from = self.place_of(name);
        self.move_held(from, from + point(Pixels::ZERO, down));
    }

    /// Only goes there with the pointer.
    fn point_at(&mut self, position: Point<Pixels>) {
        let go = |_, window: &mut gpui::Window, cx: &mut gpui::App| {
            window.simulate_mouse_move(position, cx);
        };
        self.cx.update_window(self.window, go).unwrap();
        self.draw();
    }

    /// Presses the other mouse button.
    fn press_right(&mut self, position: Point<Pixels>) {
        let down = MouseDownEvent {
            button: MouseButton::Right,
            position,
            click_count: 1,
            ..Default::default()
        };
        self.cx
            .update_window(self.window, |_, window, cx| {
                window.dispatch_event(PlatformInput::MouseDown(down), cx);
            })
            .unwrap();
        self.draw();
    }

    fn key(&mut self, key: &str) {
        let key = Keystroke::parse(key).unwrap();
        self.cx
            .update_window(self.window, |_, window, cx| {
                window.dispatch_keystroke(key.clone(), cx);
                // A button acts when the key is let go.
                let up = KeyUpEvent { keystroke: key };
                window.dispatch_event(PlatformInput::KeyUp(up), cx);
            })
            .unwrap();
        self.draw();
    }

    fn type_in(&mut self, words: &str) {
        for letter in words.chars() {
            self.key(&letter.to_string());
        }
    }

    /// Whether the keyboard is on something that is called so.
    fn is_on(&mut self, name: &str) -> bool {
        self.focused().is_some_and(|it| is_called(&it, name))
    }

    /// Where each letter is that is written in the color of quiet words.
    fn quiet_letters(&mut self) -> Vec<Bounds<Pixels>> {
        self.letters(INK_MUTED)
    }

    /// The same for words in another color.
    fn letters(&mut self, color: Themed) -> Vec<Bounds<Pixels>> {
        let color = self.cx.update(|cx| cx.global::<Ui>().color(color));
        let letters = self.cx.glyph_bounds(self.window, color).unwrap();
        let scale = |_, window: &mut gpui::Window, _: &mut gpui::App| window.scale_factor();
        let scale = self.cx.update_window(self.window, scale).unwrap();
        let letters = letters.into_iter();
        letters.map(|it| it.map(|it| px(it.0 / scale))).collect()
    }

    /// What the keyboard is on.
    fn focused(&mut self) -> Option<String> {
        Some(self.focused_at()?.0)
    }

    /// The same, and where that is.
    fn focused_at(&mut self) -> Option<(String, Bounds<Pixels>)> {
        self.cx
            .update_window(self.window, |_, window, _| {
                let tree = window.a11y_tree()?;
                let (id, node) = tree.nodes.iter().find(|(id, _)| *id == tree.focus)?;
                Some((node.label()?.to_owned(), window.a11y_node_bounds(*id)?))
            })
            .unwrap()
    }

    /// What VRX says at the bottom of the window.
    fn said(&mut self) -> String {
        self.store(|store| {
            let said = store.said.as_ref();
            said.map(|said| said.words.clone()).unwrap_or_default()
        })
    }

    fn store<T>(&mut self, read: impl FnOnce(&Store) -> T) -> T {
        self.cx.update(|cx| read(Store::of(cx)))
    }

    /// What a platform says changes, without anybody pressing something.
    fn change(&mut self, change: impl FnOnce(&mut Store)) {
        self.cx.update(|cx| Store::change(cx, change));
        self.draw();
    }

    /// The same, for one friend on the first platform.
    fn change_friend(&mut self, id: &str, change: impl FnOnce(&mut Friend)) {
        let key = Key::new(FIRST, id);
        self.change(|store| change(store.data.friends_mut().get_mut(&key).unwrap()));
    }

    fn popup(&mut self) -> Option<Popup> {
        self.store(|store| store.popup.clone())
    }

    /// How many stars there are, on every account.
    fn stars(&mut self) -> usize {
        self.store(|store| {
            let kept = store.settings.personal.values();
            kept.map(|mine| mine.starred.len()).sum()
        })
    }
}

fn every_page_opens(vrx: &mut Vrx) {
    for (name, page) in PAGES.into_iter().zip(PageId::ALL) {
        vrx.press(name);
        assert_eq!(vrx.store(|store| store.page), page);
    }
}

fn a_friend_opens_and_escape_closes(vrx: &mut Vrx) {
    vrx.press("Friends");
    vrx.press("Iris Circuitbreaker");
    assert!(vrx.store(|store| matches!(store.details, Some(Details::Person(_)))));
    vrx.key("escape");
    assert_eq!(vrx.store(|store| store.details.clone()), None);
}

/// What the top of every page says about the live connections, with `first` for
/// the first platform.
fn connections(first: &str) -> String {
    let words = [first].into_iter().chain(std::iter::repeat("Live"));
    let each = Platform::ALL.iter().zip(words);
    let each = each.map(|(platform, word)| format!("{}: {word}", platform.info().name));
    each.collect::<Vec<_>>().join(" · ")
}

fn the_dashboard_counts(vrx: &mut Vrx) {
    let hot = "Hot instances: ";
    assert!(vrx.shows("Friends online: ") && vrx.shows("In game right now: "));
    assert!(vrx.shows(hot) && !vrx.shows("Friends online: 0"));
    assert!(vrx.shows("Min. friends"));
    assert!(vrx.shows(&connections("Live")));
    vrx.cx.update(|cx| {
        Store::change_settings(cx, |settings| {
            settings.hidden_sections.insert(DashboardSection::Hot);
        });
    });
    vrx.draw();
    assert!(!vrx.shows(hot));
}

fn joining_asks_first(vrx: &mut Vrx) {
    vrx.press("Friends");
    vrx.press("Iris Circuitbreaker");
    vrx.press("Join");
    assert!(vrx.store(|store| matches!(store.popup, Some(Popup::Join { .. }))));
    vrx.press("More info");
    vrx.press("Less info");
    vrx.press("Cancel");
    assert_eq!(vrx.store(|store| store.popup.clone()), None);
    assert!(vrx.store(|store| store.details.is_some()));
    assert_eq!(vrx.computer.opened(), Vec::<String>::new());
    vrx.press("Join");
    vrx.press("Join");
    assert_eq!(vrx.store(|store| store.popup.clone()), None);
    let opened = vrx.computer.opened();
    assert!(matches!(opened.as_slice(), [one] if one.contains("wrld-")));
    assert_eq!(vrx.said(), format!("Starting {}…", FIRST.info().name));
    // Pressing again right away does not start it twice.
    vrx.press("Join");
    vrx.press("Join");
    assert_eq!(vrx.computer.opened(), Vec::<String>::new());
}

/// Without Steam nothing would happen, or the computer would ask what to open that with.
fn a_game_starts_with_steam_or_vrx_says_why_not(vrx: &mut Vrx) {
    let name = FIRST.info().name;
    vrx.press("Dashboard");
    let computer = vrx.computer.clone();
    computer.has_no_steam.store(true, Ordering::Relaxed);
    vrx.press(&format!("Launch {name}"));
    let why = "VRX starts it through Steam, so check that Steam and the game are installed.";
    assert_eq!(vrx.said(), format!("Couldn’t start {name}. {why}"));
    assert!(computer.opened().is_empty());
    // It does not count as started, so another try does something.
    computer.has_no_steam.store(false, Ordering::Relaxed);
    vrx.press(&format!("Launch {name}"));
    assert_eq!(vrx.said(), format!("Starting {name}…"));
    assert!(computer.opened()[0].starts_with("steam://rungameid/"));
}

/// The question says before what happens with a game that is open. How it starts is
/// only a choice when it is not.
fn the_question_knows_that_the_game_is_open(vrx: &mut Vrx) {
    let ways = |vrx: &mut Vrx| {
        vrx.press("Join");
        let on = match vrx.popup() {
            Some(Popup::Join { to, .. }) => to.platform(),
            other => panic!("{other:?}"),
        };
        let ways = vrx.store(|store| Play::ways(store, on));
        let picks = vrx.shows("Desktop");
        let may_pick = on.supports(Feature::LaunchMode) && ways == Some(Ways::Starts);
        assert_eq!(picks, may_pick);
        vrx.press("Cancel");
        ways
    };
    vrx.press("Friends");
    vrx.press("Iris Circuitbreaker");
    assert_eq!(ways(vrx), Some(Ways::Starts));
    vrx.computer.is_open.store(true, Ordering::Relaxed);
    assert_eq!(ways(vrx), Some(Ways::Invites));
    vrx.computer.takes_links.store(true, Ordering::Relaxed);
    assert_eq!(ways(vrx), Some(Ways::GoesOrInvites));
    vrx.cx.update(|cx| {
        Store::change_settings(cx, |settings| settings.open_game = OpenGame::GetsInvite);
    });
    assert_eq!(ways(vrx), Some(Ways::Invites));
    vrx.cx.update(|cx| {
        Store::change_settings(cx, |settings| settings.open_game = OpenGame::Ignored);
    });
    assert_eq!(ways(vrx), Some(Ways::Starts));

    // This one has no invites, and its user picks how it starts.
    vrx.key("escape");
    vrx.press("Echo");
    assert_eq!(ways(vrx), Some(Ways::Starts));
    vrx.cx.update(|cx| {
        Store::change_settings(cx, |settings| settings.open_game = OpenGame::GetsInvite);
    });
    assert_eq!(ways(vrx), Some(Ways::Goes));
}

/// A Join does what the question said, or nothing yet.
fn a_game_that_opens_or_closes_brings_the_question_back(vrx: &mut Vrx) {
    let starts = |vrx: &mut Vrx| vrx.shows("Desktop");
    let is_open = |vrx: &mut Vrx, is_open| {
        vrx.computer.is_open.store(is_open, Ordering::Relaxed);
    };
    let nothing_yet = |vrx: &mut Vrx, on: Platform, went: &str| {
        assert_eq!(vrx.computer.opened(), Vec::<String>::new());
        assert_eq!(vrx.asked.take().get("invite_me"), None);
        assert!(matches!(vrx.popup(), Some(Popup::Join { .. })));
        let words = format!("{} {went} in the meantime", on.info().name);
        assert!(vrx.said().starts_with(&words), "{}", vrx.said());
    };
    vrx.press("Friends");
    vrx.press("Iris Circuitbreaker");
    vrx.press("Join");
    is_open(vrx, true);
    vrx.press("Join");
    nothing_yet(vrx, FIRST, "opened");
    let ways = vrx.store(|store| Play::ways(store, FIRST));
    assert_eq!(ways, Some(Ways::Invites));
    vrx.press("Join");
    assert_eq!(vrx.asked.take().get("invite_me"), Some(&1));

    vrx.key("escape");
    vrx.press("Echo");
    let other = Platform::ALL[1];
    vrx.press("Join");
    assert!(!starts(vrx));
    is_open(vrx, false);
    vrx.press("Join");
    nothing_yet(vrx, other, "closed");
    assert!(starts(vrx));
    vrx.press("Cancel");

    // How it starts is a choice that nobody made yet.
    is_open(vrx, true);
    vrx.press("Join");
    vrx.press(STOP_ASKING);
    assert_eq!(vrx.computer.opened().len(), 1);
    let settings = vrx.store(|store| store.settings.clone());
    assert!(!settings.ask_before_joining && settings.join_in == JoinIn::Ask);
    let again = |vrx: &mut Vrx| {
        vrx.wait(30);
        vrx.press("Join");
        vrx.computer.opened().len()
    };
    assert_eq!((again(vrx), vrx.popup()), (1, None));
    is_open(vrx, false);
    assert_eq!(again(vrx), 0);
    assert!(starts(vrx));
    vrx.press(STOP_ASKING);
    assert_eq!(vrx.computer.opened().len(), 1);
    let join_in = vrx.store(|store| store.settings.join_in);
    assert_eq!(join_in, JoinIn::Desktop);
    assert_eq!((again(vrx), vrx.popup()), (1, None));
}

/// A game that is open takes the link, or its user gets an invite there.
fn joining_with_the_game_open(vrx: &mut Vrx) {
    vrx.computer.is_open.store(true, Ordering::Relaxed);
    vrx.cx.update(|cx| {
        Store::change_settings(cx, |settings| settings.ask_before_joining = false);
    });
    vrx.press("Friends");
    vrx.press("Iris Circuitbreaker");
    vrx.press("Join");
    assert_eq!(vrx.computer.opened(), Vec::<String>::new());
    assert!(vrx.said().starts_with("Invite sent"));
    vrx.computer.takes_links.store(true, Ordering::Relaxed);
    // The same Join does nothing for a moment.
    vrx.cx.advance_clock(Duration::from_secs(4));
    vrx.draw();
    vrx.press("Join");
    assert_eq!(vrx.computer.opened().len(), 1);
    assert_eq!(vrx.said(), "Sent to your open game");
    assert_eq!(vrx.asked.take().get("invite_me"), Some(&1));

    // One that says nothing may go there all the same, so there is no invite.
    vrx.computer.is_silent.store(true, Ordering::Relaxed);
    vrx.cx.advance_clock(Duration::from_secs(4));
    vrx.draw();
    vrx.press("Join");
    assert_eq!(vrx.computer.opened().len(), 1);
    let words = format!("{} got the link but didn’t answer.", FIRST.info().name);
    assert!(vrx.said().starts_with(&words), "{}", vrx.said());
    assert_eq!(vrx.asked.take().get("invite_me"), None);
}

/// A room can fill up while the question is open.
fn a_room_that_is_full_is_not_joined(vrx: &mut Vrx) {
    vrx.press("Explore");
    vrx.press("Aurora Transit Lounge");
    vrx.press("Join");
    let Some(Popup::Join { to, .. }) = vrx.popup() else {
        panic!("no question");
    };
    let gone = "This room is full or closed by now.";
    assert!(!vrx.shows(gone));
    let world = Key::new(to.platform(), &to.place.world_id);
    vrx.change(|store| {
        let room = store.data.room(&world, &to.place.instance_id).unwrap();
        let mut room = room.clone();
        (room.door, room.capacity) = (Door::Unknown, room.people);
        store
            .data
            .open_room(&world, room.id.clone(), room, u64::MAX);
    });
    assert!(vrx.shows(gone));
    vrx.press("Join");
    assert!(vrx.popup().is_some());
    assert_eq!(vrx.computer.opened(), Vec::<String>::new());
}

/// Whoever starts to hide while the question is open is not joined, and the
/// question forgets where they were.
fn a_friend_who_hides_is_not_joined(vrx: &mut Vrx) {
    vrx.press("Friends");
    vrx.press("Iris Circuitbreaker");
    vrx.press("Join");
    assert!(vrx.shows("Join this Public instance?"));
    let gone = "Iris Circuitbreaker is no longer available to join.";
    assert!(!vrx.shows(gone));
    vrx.change_friend("usr-iris", |iris| iris.status = Some(UserStatus::AskMe));
    assert!(vrx.shows("Join this instance?") && vrx.shows(gone));
    assert!(!vrx.shows(STOP_ASKING));
    vrx.press("Join");
    assert!(vrx.popup().is_some());
    assert!(vrx.store(|store| store.settings.ask_before_joining));
    assert_eq!(vrx.computer.opened(), Vec::<String>::new());
}

/// VRX asks again about the new place instead of going there.
fn a_friend_who_moves_is_looked_at_again(vrx: &mut Vrx) {
    vrx.press("Friends");
    vrx.press("Iris Circuitbreaker");
    vrx.press("Join");
    vrx.change_friend("usr-iris", |iris| {
        let place = iris.place_mut().unwrap();
        // Rooms of two worlds can have the same number.
        place.world_id = "wrld-elsewhere".into();
        place.world = "Elsewhere".into();
    });
    vrx.press("Review updated location");
    let to = match vrx.popup() {
        Some(Popup::Join { to, .. }) => to.place.world,
        other => panic!("not a question but {other:?}"),
    };
    assert_eq!(to, "Elsewhere");
    vrx.press("Join");
    let opened = vrx.computer.opened();
    assert!(matches!(opened.as_slice(), [one] if one.contains("wrld-elsewhere")));
}

fn an_invite_that_is_gone_is_not_joined(vrx: &mut Vrx) {
    vrx.press("Inbox");
    vrx.press("Join");
    assert!(matches!(vrx.popup(), Some(Popup::Join { .. })));
    vrx.change(|store| store.data.inbox.clear());
    assert!(vrx.shows("This invite is no longer here."));
    vrx.press("Join");
    assert!(vrx.popup().is_some());
    assert_eq!(vrx.computer.opened(), Vec::<String>::new());
}

/// Any friend who is still there is reason enough to go to a place they were in
/// together.
fn a_hot_place_needs_only_one_friend(vrx: &mut Vrx) {
    let id = Key::new(FIRST, "wrld-aurora");
    vrx.cx.update(|cx| {
        let room = "east".to_owned();
        Store::open(cx, Details::Room { world: id, room });
    });
    vrx.draw();
    vrx.press("Join");
    let Some(Popup::Join { to, .. }) = vrx.popup() else {
        panic!("there is no question");
    };
    let left = to.who().to_owned();
    vrx.change(|store| {
        let friends = store.data.friends_mut().values_mut();
        for friend in friends.filter(|friend| friend.name == left) {
            friend.status = Some(UserStatus::Busy);
        }
    });
    assert!(!vrx.shows(&format!("{left} is no longer available to join.")));
    vrx.press("Join");
    assert_eq!(vrx.computer.opened().len(), 1);
}

/// The platform decides who gets to a friend, as everywhere else in VRX. To a room without
/// one there is no Join when it is full.
fn a_friend_leads_into_a_full_room(vrx: &mut Vrx) {
    let world = Key::new(FIRST, "wrld-aurora");
    let room = "east".to_owned();
    let open = Details::Room {
        world: world.clone(),
        room: room.clone(),
    };
    vrx.cx.update(|cx| Store::open(cx, open));
    vrx.draw();
    vrx.change(|store| {
        let mut full = store.data.room(&world, &room).unwrap().clone();
        full.door = Door::Full;
        store.data.open_room(&world, room, full, u64::MAX);
    });
    assert!(has(vrx, "Join") && !has(vrx, "Full"));
    vrx.change(|store| store.data.friends_mut().clear());
    assert!(has(vrx, "Full") && !has(vrx, "Join"));
}

/// Nothing opens for somebody who is signed out by then.
fn signing_out_stops_a_join(vrx: &mut Vrx) {
    vrx.cx.update(|cx| {
        Store::change_settings(cx, |settings| {
            settings.platforms = vec![FIRST];
            settings.ask_before_joining = false;
        });
    });
    vrx.draw();
    let turn_off = |cx: &mut gpui::App| {
        Store::change_settings(cx, |settings| settings.platforms.clear());
    };
    let sign_out = |cx: &mut gpui::App| Accounts::sign_out(cx, FIRST);
    let join = Store::join_first_friend;
    let ways_out: [[fn(&mut gpui::App); 2]; 3] =
        [[join, sign_out], [sign_out, join], [join, turn_off]];
    for both in ways_out {
        vrx.cx.update(|cx| both.map(|one| one(cx)));
        vrx.draw();
        assert_eq!(vrx.computer.opened(), Vec::<String>::new());
        vrx.cx.update(|cx| {
            Store::change_settings(cx, |settings| settings.platforms = vec![FIRST]);
        });
        vrx.draw();
        if !is_signed_in(vrx) {
            sign_in(vrx, "hunter2");
        }
        // The same Join does nothing for a moment.
        vrx.cx.advance_clock(Duration::from_secs(4));
        vrx.draw();
    }
    vrx.cx.update(Store::join_first_friend);
    vrx.draw();
    assert_eq!(vrx.computer.opened().len(), 1);
}

fn joining_can_be_turned_off(vrx: &mut Vrx) {
    vrx.press("Settings");
    vrx.press("Behavior");
    vrx.pick("Allow joining friends", "Off");
    vrx.press("Friends");
    vrx.press("Iris Circuitbreaker");
    vrx.press("Join");
    assert_eq!(vrx.computer.opened(), Vec::<String>::new());
    assert_eq!(vrx.said(), "Joining is turned off in Settings");
}

fn not_asking_again_waits_for_the_join(vrx: &mut Vrx) {
    vrx.press("Friends");
    vrx.press("Iris Circuitbreaker");
    vrx.press("Join");
    vrx.press("Cancel");
    assert!(vrx.store(|store| store.settings.ask_before_joining));
    vrx.press("Join");
    vrx.press(STOP_ASKING);
    assert!(vrx.store(|store| !store.settings.ask_before_joining));
    assert_eq!(vrx.store(|store| store.popup.clone()), None);
    assert_eq!(vrx.computer.opened().len(), 1);
}

/// Tab stays in a popup, and the keyboard is back where it was afterwards.
fn the_keyboard_stays_in_a_popup(vrx: &mut Vrx) {
    vrx.press("Friends");
    vrx.press("Iris Circuitbreaker");
    vrx.key("tab");
    assert!(vrx.focused().is_some(), "Tab goes somewhere");
    vrx.press("Join");
    let mut seen = Vec::new();
    for _ in 0..5 {
        vrx.key("tab");
        seen.extend(vrx.focused());
    }
    let more = "More info";
    assert_eq!(seen, [more, "Cancel", "Join", STOP_ASKING, more]);
    vrx.key("shift-tab");
    assert_eq!(vrx.focused().as_deref(), Some(STOP_ASKING));
    vrx.key("tab");
    vrx.key("tab");
    vrx.key("enter");
    assert_eq!(vrx.store(|store| store.popup.clone()), None);
    assert!(vrx.is_on("Join"));
}

/// Whoever opens a friend with the keyboard goes on in their details, and is back on the
/// row afterwards. The same goes for what opens over that.
fn details_take_the_keyboard_and_give_it_back(vrx: &mut Vrx) {
    vrx.press("Friends");
    vrx.press("Search friends");
    vrx.type_in("kai");
    let is_kai = |name: &str| name.starts_with("Kai, ");
    while !is_kai(&vrx.focused().unwrap_or_default()) {
        vrx.key("tab");
    }
    let row = vrx.focused();
    vrx.key("enter");
    assert!(vrx.store(|store| store.details.is_some()));
    assert_eq!(
        vrx.focused().as_deref(),
        Some("Kai"),
        "whose they are is said"
    );
    vrx.key("tab");
    let first = vrx.focused().unwrap();
    assert!(!is_kai(&first), "{first}");
    while vrx.focused().unwrap() != "Identities" {
        vrx.key("tab");
    }
    vrx.key("enter");
    while vrx.focused().unwrap() != "Close" {
        vrx.key("tab");
    }
    vrx.key("enter");
    assert_eq!(vrx.popup(), None);
    assert_eq!(vrx.focused().as_deref(), Some("Identities"));
    vrx.key("escape");
    assert_eq!(vrx.focused(), row);

    // Whoever opens them with the mouse and closes them so keeps their place, too.
    vrx.press("Kai");
    vrx.press("Close");
    assert_eq!(vrx.focused(), row);

    // Whoever went on with something on the page stays there, however they close.
    vrx.press("Kai");
    vrx.press("Search friends");
    vrx.key("escape");
    assert_eq!(vrx.store(|store| store.details.clone()), None);
    assert_eq!(vrx.focused().as_deref(), Some("Search friends"));
    vrx.type_in("zzz");
    assert!(!vrx.shows("Kai, "), "the letters arrive");

    vrx.press("Clear");
    vrx.press("Kai");
    while vrx.focused().unwrap() != "Hot Instances" {
        vrx.key("shift-tab");
    }
    vrx.key("enter");
    assert_eq!(vrx.store(|store| store.page), PageId::Hot);
    assert_eq!(vrx.store(|store| store.details.clone()), None);
    assert_eq!(vrx.focused().as_deref(), Some("Hot Instances"));
}

fn typing_finds_friends(vrx: &mut Vrx) {
    vrx.press("Friends");
    assert!(vrx.shows("Mica"));
    vrx.press("Search friends");
    vrx.type_in("iris");
    assert!(vrx.shows("Iris Circuitbreaker"));
    assert!(!vrx.shows("Mica"));
    vrx.press("Clear");
    assert!(vrx.shows("Mica"));
}

/// Whoever types たろう finds タロウ, and a linked person shows the name they were found by.
fn a_search_finds_names_in_other_letters(vrx: &mut Vrx) {
    let (id, linked) = vrx.store(|store| {
        let friends = store.data.friends();
        let linked: Vec<Key> = store.settings.linked[0].friends().cloned().collect();
        let mut others = friends.iter().filter(|(key, _)| !linked.contains(key));
        let (_, friend) = others.find(|(key, _)| key.is_on(FIRST)).unwrap();
        (friend.id.clone(), linked)
    });
    vrx.change_friend(&id, |friend| friend.name = "Café タロウ".into());
    let found = |vrx: &mut Vrx, words: &str| {
        vrx.press("Search friends");
        vrx.type_in(words);
        let is_there = vrx.shows("Café タロウ");
        assert!(!vrx.shows("Iris Circuitbreaker"));
        vrx.press("Clear");
        is_there
    };
    vrx.press("Friends");
    assert!(found(vrx, "たろう") && found(vrx, "cafe") && found(vrx, "ｃａｆé"));
    assert!(!found(vrx, "だろう"));

    let (shown, other) = vrx.cx.update(|cx| {
        let data = &Store::of(cx).data;
        let person = data.person(&linked[0], cx.global::<Ui>()).unwrap();
        let mut names = person.accounts().iter().map(|one| one.name.clone());
        let shown = person.name().to_owned();
        let other = names.find(|name| *name != shown);
        (shown, other.unwrap())
    });
    assert!(!vrx.shows(&format!("{shown}, {other}")));
    vrx.press("Search friends");
    vrx.type_in(&other.to_lowercase());
    assert!(vrx.shows(&format!("{shown}, {other}")));
}

/// What the user looks for is still there when they come back, and nothing folds away
/// meanwhile.
fn a_search_stays_and_folds_nothing(vrx: &mut Vrx) {
    vrx.press("Friends");
    let folded = vrx.store(|store| store.settings.folded.clone());
    vrx.press("Search friends");
    vrx.type_in("iris");
    let mut named = vrx.named().into_iter().map(|(name, _)| name);
    let header = named.rfind(|name| name.ends_with(" (1)"));
    vrx.press(&header.unwrap());
    assert_eq!(vrx.store(|store| store.settings.folded.clone()), folded);
    vrx.press("Hot Instances");
    vrx.press("Friends");
    assert!(vrx.shows("Iris Circuitbreaker") && !vrx.shows("Mica"));
    vrx.press("Clear");
    vrx.press("Hot Instances");
    vrx.press("Friends");
    assert!(vrx.shows("Mica"));
}

/// Somebody can be in many groups. Only the ones in sight ask for their pictures.
fn many_groups_ask_for_few_pictures(_: &mut Vrx) {
    let vrx = &mut Vrx::open_with(true, WINDOW_HEIGHT);
    let address = |number: usize, what: &str| Some(format!("{number} {what}"));
    vrx.press("Groups");
    asked(vrx);
    vrx.change(|store| {
        let groups = &mut store.data.groups.get_mut(&FIRST).unwrap().first;
        let one = vrx_core::Group {
            platform: FIRST,
            id: String::new(),
            name: String::new(),
            code: None,
            icon: None,
            picture: None,
            about: None,
            members: None,
            owned: false,
        };
        *groups = (1..=80)
            .map(|number| vrx_core::Group {
                id: number.to_string(),
                name: format!("Group {number}"),
                icon: address(number, "icon"),
                picture: address(number, "banner"),
                ..one.clone()
            })
            .collect();
    });
    for _ in 0..40 {
        vrx.draw();
    }
    let number = |name: &str| {
        let after = name.strip_prefix("Group ")?;
        after.split(',').next()?.parse::<usize>().ok()
    };
    let cards = vrx.named().into_iter();
    let mut cards: Vec<_> = cards.filter_map(|(name, _)| number(&name)).collect();
    cards.sort_unstable();
    assert!((3..20).contains(&cards.len()), "{cards:?}");
    // The second one comes before the tenth.
    assert!(cards.iter().copied().eq(1..=cards.len()), "{cards:?}");
    let pictures = vrx.asked.take().remove("picture").unwrap_or_default();
    assert!((1..=cards.len() * 2).contains(&pictures), "{pictures}");
}

/// A group without a banner, or with one that does not load, shows its icon there.
fn a_groups_icon_stands_in_for_its_banner(vrx: &mut Vrx) {
    vrx.press("Groups");
    let name = vrx.store(|store| {
        let mut groups = store.data.groups[&FIRST].first.iter();
        groups.find(|one| one.icon.is_some()).unwrap().name.clone()
    });
    for banner in [None, Some("nowhere")] {
        vrx.change(|store| {
            let groups = &mut store.data.groups.get_mut(&FIRST).unwrap().first;
            let group = groups.iter_mut().find(|one| one.name == name).unwrap();
            group.picture = banner.map(str::to_owned);
            if banner.is_some() {
                // Another one, that VRX does not have yet.
                group.icon = Some("another".into());
            }
        });
        vrx.draw();
        vrx.asked.take();
        vrx.press(&name);
        vrx.draw();
        assert_eq!(vrx.asked.take().get("picture"), Some(&1), "{banner:?}");
        vrx.key("escape");
    }
}

/// "/" goes to the search box, and arrows go from friend to friend.
fn the_friends_list_works_without_a_mouse(vrx: &mut Vrx) {
    vrx.press("Friends");
    vrx.key("/");
    vrx.type_in("i/");
    assert_eq!(vrx.focused().as_deref(), Some("Search friends"));
    assert!(
        vrx.shows("No friends match your search"),
        "the second one is typed"
    );
    vrx.key("backspace");
    vrx.type_in("ris");
    assert!(vrx.shows("Iris Circuitbreaker"), "the first one is not");
    vrx.press("Clear");

    let row = |vrx: &mut Vrx| vrx.focused().unwrap_or_default();
    let mut down = Vec::new();
    vrx.key("tab");
    while !row(vrx).starts_with("Favorites") {
        vrx.key("tab");
    }
    for _ in 0..4 {
        down.push(row(vrx));
        vrx.key("down");
    }
    let is_row = |label: &String| !label.starts_with("Public: Join");
    assert!(down.iter().all(is_row), "{down:?}");
    // A group's name is a line of its own, and folds the group away.
    assert!(down[1].starts_with("Close friends"), "{down:?}");
    assert!(down[2].contains("Favorite"), "{down:?}");
    let mut up = Vec::new();
    for _ in 0..4 {
        vrx.key("up");
        up.push(row(vrx));
    }
    up.reverse();
    assert_eq!(up, down);
    vrx.key("up");
    assert_eq!(row(vrx), down[0], "there is nothing over the first");

    // Not under something that is open.
    vrx.press("Mica");
    vrx.key("/");
    assert_ne!(row(vrx), "Search friends");
}

/// What the keyboard goes to is always in sight, however long the page is.
fn the_page_follows_the_keyboard(_: &mut Vrx) {
    let vrx = &mut Vrx::open_with(true, WINDOW_HEIGHT);
    vrx.press("Friends");
    let of = |vrx: &mut Vrx| {
        let (name, bounds) = vrx.focused_at().unwrap();
        let is_seen = bounds.top() >= px(0.0) && bounds.bottom() <= px(WINDOW_HEIGHT);
        assert!(is_seen, "{name}: {bounds:?}");
        name
    };
    vrx.key("tab");
    while !vrx.focused().unwrap_or_default().starts_with("Favorites") {
        vrx.key("tab");
    }
    let friends = vrx.store(|store| store.data.friends().len());
    let mut down = vec![of(vrx)];
    loop {
        vrx.key("down");
        let next = of(vrx);
        if down.last() == Some(&next) {
            break;
        }
        down.push(next);
    }
    assert!(down.len() > friends / 2, "{} of {friends}", down.len());
    for before in down.iter().rev().skip(1) {
        vrx.key("up");
        assert_eq!(of(vrx), *before);
    }
    // Tab does the same, and so does everything that is no list.
    vrx.press("Settings");
    for _ in 0..60 {
        vrx.key("tab");
        of(vrx);
    }
}

/// The keys that scroll any other program scroll the page, unless somebody types.
fn keys_scroll_the_page(_: &mut Vrx) {
    let vrx = &mut Vrx::open_with(true, 400.0);
    let top = |vrx: &mut Vrx| vrx.place_of("Dark").y;
    vrx.cx.update(|cx| Store::go(cx, PageId::Settings));
    vrx.draw();
    let begins = top(vrx);
    let mut before = begins;
    for key in ["down", "pagedown", "end"] {
        vrx.key(key);
        let now = top(vrx);
        assert!(now < before, "{key}");
        before = now;
    }
    for key in ["up", "pageup", "home"] {
        vrx.key(key);
        let now = top(vrx);
        assert!(now > before, "{key}");
        before = now;
    }
    assert_eq!(before, begins);
    // What is open over the page scrolls, and the page does not.
    vrx.cx.update(|cx| Store::ask(cx, Popup::Licenses));
    vrx.draw();
    vrx.key("end");
    assert_eq!(top(vrx), begins);
    vrx.key("escape");

    vrx.press("Friends");
    let first = |vrx: &mut Vrx| vrx.place_of("Friends").y;
    let begins = first(vrx);
    vrx.press("Search friends");
    vrx.key("end");
    vrx.key("pagedown");
    assert_eq!(first(vrx), begins, "this goes to the end of the words");
}

/// The keyboard goes along when a key scrolls a list away from its row. The wheel only
/// shows what else is there, so no key presses a row that nobody went to.
fn the_wheel_leaves_the_keyboard_alone(_: &mut Vrx) {
    let vrx = &mut Vrx::open_with(true, 400.0);
    vrx.press("Friends");
    let to_group = |vrx: &mut Vrx| {
        while !is_close_friends(&vrx.focused().unwrap_or_default()) {
            vrx.key("tab");
        }
    };
    to_group(vrx);
    vrx.key("end");
    let row = vrx.focused().expect("the keyboard is on a row in sight");
    assert!(!is_close_friends(&row));

    let over = vrx.focused_at().unwrap().1.center();
    for turn in [Vrx::turn_wheel, Vrx::turn_wheel_again] {
        vrx.turn_wheel(over, -5000.0);
        to_group(vrx);
        // A key is what came last.
        vrx.key("down");
        vrx.key("up");
        assert!(is_close_friends(&vrx.focused().unwrap()));
        turn(vrx, over, 700.0);
        assert_eq!(vrx.focused(), None);
        vrx.key("space");
        assert_eq!(vrx.store(|store| store.details.clone()), None);
    }
}

fn is_close_friends(name: &str) -> bool {
    name.starts_with("Close friends")
}

/// What the keyboard was on can go away. Then it is on what takes its place.
/// Whoever answered one person did not choose the next one.
fn no_key_answers_the_next_person(vrx: &mut Vrx) {
    let requests = |vrx: &mut Vrx| {
        let is_request = |item: &&InboxItem| item.what == Request::Friend;
        vrx.store(|store| store.data.inbox.iter().filter(is_request).count())
    };
    vrx.press("Inbox");
    let before = requests(vrx);
    assert!(before > 1);
    asked(vrx);
    vrx.press("Accept");
    assert_eq!(requests(vrx), before - 1);
    assert_eq!(asked(vrx), [("answer", 1)]);
    // The pointer pressed, so there is no ring that says where the keyboard is.
    for key in ["space", "enter"] {
        vrx.key(key);
        assert_eq!(asked(vrx), []);
    }
    assert_eq!(requests(vrx), before - 1);
    // Tab goes on from the page, and not from the top of the window.
    vrx.key("tab");
    assert!(vrx.is_on("ALL"), "{:?}", vrx.focused());

    // Details close by themselves after an answer with the pointer. The page has the keyboard,
    // also when the answer took a while.
    let ember = "Ember (building a cloud)";
    for takes_a_while in [true, false] {
        vrx.press("Friends");
        vrx.press(ember);
        vrx.wait(1);
        vrx.press("Unfriend or block");
        if takes_a_while {
            vrx.change(|store| store.details = None);
        } else {
            vrx.press("Unfriend");
            vrx.press("Unfriend");
        }
        assert_eq!(vrx.store(|store| store.details.clone()), None);
        vrx.key("enter");
        assert_eq!(vrx.store(|store| store.details.clone()), None);
        vrx.key("tab");
        assert!(vrx.is_on("ALL"), "{:?}", vrx.focused());
    }

    // Space scrolls then, as it does when the keyboard is on nothing.
    let vrx = &mut Vrx::open_with(true, WINDOW_HEIGHT / 2.0);
    vrx.act("Inbox", Action::Click);
    let hides = |vrx: &mut Vrx| {
        let mut named = vrx.named().into_iter();
        named.find(|(name, _)| is_called(name, "Hide")).unwrap().1
    };
    let first = hides(vrx).center();
    vrx.press_at(first);
    let before = hides(vrx);
    vrx.key("space");
    assert!(hides(vrx).top() < before.top());

    // A key shows the ring. It still goes to what tells nobody anything.
    let vrx = &mut Vrx::open(true);
    vrx.press("Inbox");
    vrx.tab_to("Accept");
    vrx.key("enter");
    asked(vrx);
    assert!(vrx.is_on("Hide"), "{:?}", vrx.focused());
    vrx.key("enter");
    assert_eq!(asked(vrx), []);
}

/// The same for whoever presses with a screen reader, which says where the keyboard is.
fn a_screen_reader_stays_near_too(vrx: &mut Vrx) {
    vrx.press("Inbox");
    vrx.act("Accept", Action::Click);
    assert!(vrx.is_on("Hide"), "{:?}", vrx.focused());
    vrx.act("Hide", Action::Click);
    assert!(vrx.is_on("Hide"), "{:?}", vrx.focused());
    // Then the pointer again.
    vrx.press("Hide");
    assert!(!vrx.is_on("Hide"), "{:?}", vrx.focused());
}

fn the_keyboard_never_gets_lost(vrx: &mut Vrx) {
    vrx.press("Inbox");
    vrx.tab_to("Hide");
    let waiting = vrx.store(|store| store.data.inbox.len());
    for _ in 1..waiting {
        let before = vrx.focused();
        vrx.key("enter");
        assert!(vrx.is_on("Hide") && vrx.focused() != before);
    }
    vrx.key("enter");
    assert!(vrx.is_on("About the inbox"), "{:?}", vrx.focused());

    // A friend goes offline while the keyboard is on their row.
    vrx.press("Friends");
    vrx.tab_to("Echo");
    let echo = Key::new(Platform::ALL[1], "cvr-echo");
    vrx.change(|store| {
        let friend = store.data.friends_mut().get_mut(&echo).unwrap();
        friend.presence = Presence::Offline;
    });
    assert!(vrx.is_on("Ember (building a cloud)"), "{:?}", vrx.focused());

    // Details close by themselves, and so does the question over them.
    vrx.key("enter");
    vrx.wait(1);
    for name in ["Unfriend or block", "Unfriend", "Unfriend"] {
        vrx.tab_to(name);
        vrx.key("enter");
    }
    assert_eq!(vrx.store(|store| store.details.clone()), None);
    assert!(vrx.is_on("Fern"), "{:?}", vrx.focused());

    // The menu that something was chosen in is gone, too.
    let friends = vrx.place_of("Friends");
    vrx.press_right(friends);
    vrx.tab_to("Reorder");
    vrx.key("enter");
    assert!(vrx.store(|store| store.arranging) && vrx.is_on("Friends"));
    vrx.tab_to("Done");
    vrx.key("enter");
    assert!(!vrx.store(|store| store.arranging));
    assert!(vrx.focused().is_some());
}

/// A control that turns itself off still has the keyboard, so Tab goes on from there.
fn a_button_that_goes_off_keeps_the_keyboard(vrx: &mut Vrx) {
    let least = |vrx: &mut Vrx| vrx.store(|store| store.settings.hot_least);
    vrx.press("Hot Instances");
    vrx.press("Less: Min. friends");
    while !vrx.heard("Less: Min. friends", Node::is_disabled) {
        vrx.key("enter");
    }
    let fewest = least(vrx);
    assert!(vrx.is_on("Less: Min. friends"));
    vrx.key("enter");
    vrx.press("Less: Min. friends");
    assert_eq!(least(vrx), fewest);
    vrx.key("tab");
    assert!(vrx.is_on("More: Min. friends"));
    vrx.key("enter");
    assert_eq!(least(vrx), fewest + 1);
}

/// However low the window is, every page can be gone to, and the foot stays under them.
fn the_sidebar_scrolls_in_a_low_window(_: &mut Vrx) {
    let vrx = &mut Vrx::open_with(true, 400.0);
    let of = |vrx: &mut Vrx, name: &str| {
        let named = vrx.named();
        named.iter().find(|(label, _)| label == name).unwrap().1
    };
    let bottom =
        |vrx: &mut Vrx, name: &str| (of(vrx, name).bottom(), of(vrx, "Main navigation").bottom());
    let (settings, pages) = bottom(vrx, "Settings");
    assert!(settings > pages, "nothing has to scroll");
    let over = vrx.place_of("Friends");
    vrx.turn_wheel(over, 1000.0);
    let (settings, pages) = bottom(vrx, "Settings");
    assert!(settings <= pages);
    let settings = of(vrx, "Settings").center();
    vrx.press_at(settings);
    assert_eq!(vrx.store(|store| store.page), PageId::Settings);

    // The keyboard brings along what it goes to.
    vrx.turn_wheel(over, -1000.0);
    while vrx.focused().as_deref() != Some("Avatars") {
        vrx.key("shift-tab");
    }
    let (avatars, pages) = bottom(vrx, "Avatars");
    assert!(avatars <= pages);

    // At the least height VRX is made for, all of them are there at once.
    let vrx = &mut Vrx::open_with(true, WINDOW_HEIGHT);
    let (settings, pages) = bottom(vrx, "Settings");
    assert!(settings + px(8.0) <= pages);
}

/// What is on and what is off can be heard, not only seen.
fn it_can_be_heard_what_is_on(vrx: &mut Vrx) {
    let toggled = |vrx: &mut Vrx, name: &str| vrx.heard(name, Node::toggled);
    let is_page = |node: &Node| (node.role(), node.is_selected());
    assert_eq!(vrx.heard("Dashboard", is_page), (Role::Tab, Some(true)));
    vrx.press("Friends");
    assert_eq!(vrx.heard("Dashboard", is_page), (Role::Tab, Some(false)));
    assert_eq!(vrx.heard("Friends", is_page), (Role::Tab, Some(true)));

    vrx.press("Iris Circuitbreaker");
    // This does something, and is never on.
    assert_eq!(toggled(vrx, "History"), None);
    // This opens a menu, and its name says it already.
    assert_eq!(toggled(vrx, "Favorites for Iris Circuitbreaker"), None);
    vrx.key("escape");

    vrx.press("Hot Instances");
    let help = "About this number";
    assert_eq!(toggled(vrx, help), Some(Toggled::False));
    vrx.press(help);
    assert_eq!(toggled(vrx, help), Some(Toggled::True));

    vrx.press("Settings");
    vrx.press("Dark");
    assert_eq!(toggled(vrx, "Dark"), Some(Toggled::True));
    assert_eq!(toggled(vrx, "Light"), Some(Toggled::False));
    // Arrows pick another one, and that one is what is said.
    while vrx.focused().unwrap() != "Dark" {
        vrx.key("tab");
    }
    let place = |node: &Node| node.position_in_set();
    let before = vrx.heard("Dark", place).unwrap();
    vrx.key("right");
    let after = vrx.focused().unwrap();
    assert_eq!(toggled(vrx, &after), Some(Toggled::True));
    assert_eq!(vrx.heard(&after, place), Some(before + 1));
    assert_eq!(toggled(vrx, "Dark"), Some(Toggled::False));
}

/// Whoever asks the computer for less motion comes back to a VRX that knows.
fn less_motion_counts_at_once(vrx: &mut Vrx) {
    let ask_it = |settings: &mut Settings| settings.motion = Motion::System;
    vrx.cx.update(|cx| Store::change_settings(cx, ask_it));
    let is_reduced = |vrx: &mut Vrx| vrx.cx.update(|cx| cx.reduce_motion());
    assert!(!is_reduced(vrx));
    for wanted in [true, false] {
        vrx.computer.reduces_motion.store(wanted, Ordering::Relaxed);
        vrx.come_back();
        assert_eq!(is_reduced(vrx), wanted);
    }
}

/// A name that has no room is there in full beside the pointer.
fn a_cut_name_can_be_read(vrx: &mut Vrx) {
    let tip_at = |vrx: &mut Vrx, at: Point<Pixels>| {
        let hover = |_, window: &mut gpui::Window, cx: &mut gpui::App| {
            window.simulate_mouse_move(at, cx);
        };
        vrx.cx.update_window(vrx.window, hover).unwrap();
        vrx.wait(1);
        let said = |_, window: &mut gpui::Window, _: &mut gpui::App| {
            let nodes = window.a11y_tree().unwrap().nodes.iter();
            let mut tips = nodes.filter(|(_, node)| node.role() == Role::Tooltip);
            tips.next()
                .and_then(|(_, node)| node.label().map(str::to_owned))
        };
        vrx.cx.update_window(vrx.window, said).unwrap()
    };
    let tip = |vrx: &mut Vrx, name: &str| {
        // Rows say more than the name, so this is the row. The name is at its top.
        let named = vrx.named();
        let (_, row) = named
            .iter()
            .find(|(label, _)| label.starts_with(name))
            .unwrap();
        let at = point(
            row.origin.x + px(110.0),
            row.origin.y + row.size.height * 0.35,
        );
        tip_at(vrx, at)
    };
    let long = "Somebody whose name is so long that no row in any list has room for the whole of it, \
                and then goes on for a while";
    vrx.change_friend("usr-iris", |friend| friend.name = long.into());
    vrx.press("Friends");
    assert_eq!(tip(vrx, long).as_deref(), Some(long));
    assert_eq!(tip(vrx, "Mica"), None);

    // The second line of a row, too: in the activity it is the only place for a world.
    let world = "A world with a name so long that no row has room for it, whatever else is in \
                 there, and that then goes on for a few more words, as some do";
    vrx.change(|store| {
        let first = store.data.events.front_mut().unwrap();
        first.event.name = "Mica".into();
        first.event.what = Happening::World(Visit {
            world_id: String::new(),
            world: world.into(),
        });
    });
    vrx.press("Activity");
    let row =
        |(label, _): &(String, Bounds<Pixels>)| label.starts_with("Mica") && label.contains(world);
    let (_, row) = vrx.named().into_iter().find(row).unwrap();
    let in_row = |down: f32| {
        point(
            row.origin.x + px(110.0),
            row.origin.y + row.size.height * down,
        )
    };
    assert_eq!(tip_at(vrx, in_row(0.35)), None);
    let whole = tip_at(vrx, in_row(0.65)).unwrap();
    assert!(whole.contains(world), "{whole}");

    // Whoever is in two worlds has both in one row, and what they wrote as their status. Each
    // of the three is cut, and has a tip of its own.
    let twice = "Nyx “Long Name” Hyperion-Santos";
    let here = |on: Platform| format!("In {}, {world}", on.info().name);
    let says = "What somebody wrote as their status, which is longer than any row is wide, too, and \
                goes on";
    vrx.change(|store| {
        for friend in store.data.friends_mut().values_mut() {
            if friend.name.starts_with("Nyx") {
                friend.says = Some(says.into());
                let here = here(friend.platform);
                let place = friend.place_mut().unwrap();
                (place.world_id, place.world) = (String::new(), here);
            }
        }
    });
    vrx.press("Friends");
    let row = |(label, _): &(String, Bounds<Pixels>)| label.starts_with(twice);
    let (_, row) = vrx.named().into_iter().find(row).unwrap();
    let mut tips = Vec::new();
    for down in [0.3, 0.7] {
        for along in [0.3, 0.45, 0.6, 0.75] {
            let at = point(
                row.origin.x + row.size.width * along,
                row.origin.y + row.size.height * down,
            );
            tips.extend(tip_at(vrx, at));
        }
    }
    for whole in [here(Platform::ALL[0]), here(Platform::ALL[1]), says.into()] {
        assert!(tips.contains(&whole), "{whole} in {tips:#?}");
    }

    // In the details it has two lines, and most names are whole there.
    vrx.press("Friends");
    for (name, whole) in [("Vale After the Last Train", None), (long, Some(long))] {
        vrx.press(name);
        let at = vrx.place_of("Close") - point(px(120.0), px(0.0));
        assert_eq!(tip_at(vrx, at).as_deref(), whole);
        vrx.press("Close");
    }
}

fn a_note_is_kept(vrx: &mut Vrx) {
    vrx.press("Friends");
    vrx.press("Mica");
    vrx.press("Add a private note…");
    vrx.type_in("tea");
    let kept = vrx.store(|store| {
        let mut notes = store
            .settings
            .personal
            .values()
            .flat_map(|mine| &mine.notes);
        notes.any(|(_, note)| note == "tea")
    });
    assert!(kept);
}

/// What VRX keeps as the note about somebody.
fn note_about(vrx: &mut Vrx, who: &Key) -> String {
    vrx.store(|store| store.kept(who).note)
}

/// How often a note went out, and how often VRX asked for a profile.
fn notes_sent(vrx: &mut Vrx) -> (usize, usize) {
    let asked = asked(vrx);
    let of = |what| asked.iter().find(|(asked, _)| *asked == what);
    let of = |what| of(what).map_or(0, |(_, times)| *times);
    (of("write_note"), of("profile"))
}

/// Not while they write it, and also when they close the details right after.
fn a_note_goes_to_the_account_once_it_is_written(vrx: &mut Vrx) {
    vrx.press("Friends");
    vrx.press("Mica");
    vrx.wait(1);
    assert_eq!(notes_sent(vrx), (0, 1));
    vrx.press("Add a private note…");
    vrx.type_in("tea");
    vrx.wait(60);
    assert_eq!(notes_sent(vrx), (0, 0));
    vrx.key("tab");
    // VRX always looks first.
    assert_eq!(notes_sent(vrx), (1, 1));
    assert!(vrx.shows("Also saved to your VRChat account"));
    vrx.press("Add a private note…");
    vrx.type_in("cup");
    assert!(!vrx.shows("Also saved to your VRChat account"));
    vrx.press("Close");
    vrx.draw();
    assert_eq!(notes_sent(vrx), (1, 1));
    vrx.press("Mica");
    assert!(vrx.shows("Also saved to your VRChat account"));
    vrx.wait(60 * 60);
    assert_eq!(notes_sent(vrx), (0, 0));
}

/// In lines, Down goes to the next one. Without, it goes to the end.
fn a_long_note_is_in_lines(vrx: &mut Vrx) {
    let iris = Key::new(FIRST, "usr-iris");
    vrx.press("Friends");
    vrx.press("Iris Circuitbreaker");
    vrx.wait(1);
    vrx.press("Add a private note…");
    // However often it was drawn, also while nobody has it read aloud.
    for (times, key) in ["#", "+", "~", "="].into_iter().enumerate() {
        let read_aloud = |_, window: &mut gpui::Window, _: &mut gpui::App| {
            window.set_a11y_forced(times < 2);
        };
        vrx.cx.update_window(vrx.window, read_aloud).unwrap();
        vrx.key("secondary-a");
        vrx.key("left");
        for _ in 0..times {
            vrx.draw_once();
        }
        vrx.key("down");
        vrx.type_in(key);
        let note = note_about(vrx, &iris);
        let place = note.find(key).unwrap();
        assert!(place > 0 && place + 1 < note.len(), "{note}");
    }
}

fn a_note_from_the_game_comes_into_vrx(vrx: &mut Vrx) {
    let fern = Key::new(Platform::ALL[1], "cvr-fern");
    let from_game = "Builds the small boats at the observatory.";
    vrx.press("Friends");
    vrx.press("Fern");
    assert_eq!(note_about(vrx, &fern), "");
    vrx.wait(1);
    assert_eq!(note_about(vrx, &fern), from_game);
    assert!(vrx.shows("Also saved to your ChilloutVR account"));
    // It is in the box, too.
    vrx.press("Add a private note…");
    vrx.key("end");
    vrx.type_in("!");
    let note = note_about(vrx, &fern);
    assert_eq!(note.len(), from_game.len() + 1, "{note}");
    assert_eq!(notes_sent(vrx), (0, 1));
}

/// Not in the place of something that VRX could not save yet.
fn a_note_that_is_too_long_stays_in_its_box(vrx: &mut Vrx) {
    let fern = Key::new(Platform::ALL[1], "cvr-fern");
    vrx.press("Friends");
    vrx.press("Fern");
    vrx.press("Add a private note…");
    vrx.cx.update(|cx| {
        cx.write_to_clipboard(ClipboardItem::new_string("m".repeat(501)));
    });
    vrx.key("secondary-v");
    let too_long = "This note is over 500 characters. Shorten it to save your changes.";
    assert!(vrx.shows(too_long));
    vrx.key("tab");
    vrx.wait(1);
    assert!(vrx.shows(too_long));
    assert_eq!(note_about(vrx, &fern), "");
    assert_eq!(notes_sent(vrx), (0, 1));
}

/// Neither does the part of it that would have fit, and what was there before stays.
fn a_note_that_got_too_long_goes_nowhere(vrx: &mut Vrx) {
    let mica = Key::new(FIRST, "usr-mica");
    vrx.press("Friends");
    vrx.press("Mica");
    vrx.press("Add a private note…");
    vrx.type_in("tea");
    vrx.key("tab");
    vrx.wait(1);
    assert_eq!(notes_sent(vrx).0, 1);
    let home = std::env::temp_dir().join(format!("vrx-long-note-{}", std::process::id()));
    let file = SettingsFile::open(&home).unwrap();
    let on_the_disk = file.clone();
    vrx.cx
        .update(|cx| cx.global_mut::<Store>().saves_to(Some(file)));
    let one = vrx.store(|store| store.account_of(&mica)).unwrap();
    let saved = || on_the_disk.load().settings.kept(&one).note;
    vrx.press("Add a private note…");
    vrx.key("secondary-a");
    vrx.key("x");
    vrx.wait(2);
    assert_eq!(saved(), "x");
    vrx.cx.update(|cx| {
        cx.write_to_clipboard(ClipboardItem::new_string("m".repeat(501)));
    });
    vrx.key("secondary-a");
    vrx.key("secondary-v");
    // VRX can be gone at any moment, and then this is what is there.
    assert_eq!(note_about(vrx, &mica), "tea");
    assert_eq!(saved(), "tea");
    vrx.cx.update(|cx| cx.global_mut::<Store>().saves_to(None));
    std::fs::remove_dir_all(&home).unwrap();
    vrx.key("tab");
    vrx.wait(1);
    let too_long = "This note is over 500 characters. Shorten it to save your changes.";
    assert!(vrx.shows(too_long) && !vrx.shows("Also saved to your VRChat account"));
    assert_eq!(
        (notes_sent(vrx).0, note_about(vrx, &mica)),
        (0, "tea".into())
    );
    // Once it fits, it goes.
    vrx.press("Add a private note…");
    vrx.key("end");
    vrx.key("backspace");
    assert_eq!(note_about(vrx, &mica).len(), 500);
    vrx.key("secondary-a");
    vrx.type_in("cup");
    vrx.press("Close");
    vrx.draw();
    assert_eq!(
        (notes_sent(vrx).0, note_about(vrx, &mica)),
        (1, "cup".into())
    );
}

/// The button for that would do nothing.
fn a_note_that_the_account_cannot_take_is_no_choice(vrx: &mut Vrx) {
    let rin = Key::new(FIRST, "usr-rin");
    vrx.change(|store| {
        for personal in store.settings.personal.values_mut() {
            personal.notes.insert(rin.clone(), "m".repeat(257));
        }
    });
    vrx.press("Friends");
    vrx.press("Rin");
    vrx.wait(1);
    assert!(vrx.shows("Your VRChat account has a different note for this friend:"));
    assert!(vrx.shows("VRChat can’t take yours: it keeps notes up to 256 characters."));
    assert!(vrx.shows("Use the VRChat note") && !vrx.shows("Keep mine"));
}

fn the_user_picks_one_of_two_notes(vrx: &mut Vrx) {
    let rin = Key::new(FIRST, "usr-rin");
    let (mine, theirs) = (
        "Plays the piano in the museum.",
        "Plays the piano on Fridays. Ask about the harbor world.",
    );
    let differs = "Your VRChat account has a different note for this friend:";
    let opens = |vrx: &mut Vrx| {
        vrx.press("Friends");
        vrx.press("Rin");
        vrx.wait(1);
        assert!(vrx.shows(differs) && vrx.shows(theirs));
    };
    opens(vrx);
    vrx.press("Use the VRChat note");
    assert!(!vrx.shows(differs));
    assert_eq!(note_about(vrx, &rin), theirs);
    assert_eq!(notes_sent(vrx), (0, 1));
    // As if they never were the same.
    vrx.change(|store| {
        store.settings.agreed_notes.clear();
        for personal in store.settings.personal.values_mut() {
            personal.notes.insert(rin.clone(), mine.into());
        }
    });
    vrx.press("Close");
    vrx.press("Rin");
    assert!(vrx.shows(differs));
    vrx.press("Keep mine");
    assert_eq!(notes_sent(vrx), (1, 1));
    assert_eq!(note_about(vrx, &rin), mine);
    assert!(vrx.shows("Also saved to your VRChat account"));
}

fn notes_can_stay_on_this_computer(vrx: &mut Vrx) {
    vrx.press("Settings");
    vrx.press("Behavior");
    vrx.pick("Save notes to my accounts", "Off");
    vrx.press("Friends");
    vrx.press("Mica");
    vrx.press("Add a private note…");
    vrx.type_in("tea");
    vrx.press("Close");
    vrx.press("Rin");
    vrx.wait(1);
    assert!(!vrx.shows("account"));
    assert_eq!(notes_sent(vrx).0, 0);
    let mica = Key::new(FIRST, "usr-mica");
    assert_eq!(note_about(vrx, &mica), "tea");
    // Only what the user writes from now on goes out, or what they press for.
    vrx.press("Settings");
    vrx.press("Behavior");
    vrx.pick("Save notes to my accounts", "On");
    vrx.press("Friends");
    vrx.press("Mica");
    vrx.wait(1);
    assert_eq!(notes_sent(vrx).0, 0);
    assert!(vrx.shows("Only on this PC so far."));
    vrx.press("Save to VRChat");
    assert_eq!(notes_sent(vrx).0, 1);
    assert!(vrx.shows("Also saved to your VRChat account"));
}

/// Whoever is signed in on the first platform signs out, and somebody signs in there.
fn sign_in_as(vrx: &mut Vrx, name: &str) {
    vrx.cx.update(|cx| Accounts::sign_out(cx, FIRST));
    vrx.draw();
    let key = Secret::new("hunter2");
    vrx.cx
        .update(|cx| Accounts::sign_in(cx, FIRST, name.into(), key));
    vrx.draw();
}

/// Notes, stars and favorite worlds belong to one account. Somebody else on the
/// same computer does not see them.
fn what_is_kept_belongs_to_one_account(vrx: &mut Vrx) {
    let world = "Aurora Transit Lounge";
    let has_note = |vrx: &mut Vrx| {
        let iris = Key::new(FIRST, "usr-iris");
        vrx.store(|store| {
            let mine = store.personal(&store.keeper(&iris)?)?;
            mine.notes.get(&iris).cloned()
        })
        .is_some()
    };
    let rin = |vrx: &mut Vrx| {
        vrx.press("Friends");
        vrx.press("Rin");
    };
    assert!(has_note(vrx));
    rin(vrx);
    star(vrx, "Rin");
    vrx.press("Explore");
    vrx.open_world(FIRST, "wrld-aurora");
    star(vrx, world);
    let stars = vrx.stars();

    sign_in_as(vrx, "somebody else");
    assert!(!has_note(vrx));
    rin(vrx);
    star(vrx, "Rin");
    vrx.press("Explore");
    vrx.press("Favorites");
    assert!(!vrx.shows(world));
    assert_eq!(vrx.stars(), stars + 1);

    sign_in_as(vrx, "Mica");
    vrx.press("Explore");
    assert!(vrx.shows(world));
    assert!(has_note(vrx));
    rin(vrx);
    star(vrx, "Rin");
    assert_eq!(vrx.stars(), stars);
}

/// A sheet is as tall as the user pulls it, and goes when they pull it down.
fn a_sheet_can_be_pulled(vrx: &mut Vrx) {
    let open = |vrx: &mut Vrx| {
        let world = Details::World(Key::new(FIRST, "wrld-aurora"));
        vrx.cx.update(|cx| Store::open(cx, world));
        vrx.draw();
    };
    open(vrx);
    let top = |vrx: &mut Vrx, bar: &str| vrx.place_of(bar).y;
    let low = top(vrx, "Show more");
    vrx.press("Show more");
    let tall = top(vrx, "Show less");
    assert!(tall < low);
    vrx.pull("Show less", low - tall);
    assert_eq!(top(vrx, "Show more"), low);
    vrx.pull("Show more", px(-300.0));
    assert_eq!(top(vrx, "Show less"), tall);
    vrx.key("down");
    vrx.key("tab");
    vrx.pull("Show more", px(20.0));
    assert_eq!(top(vrx, "Show more"), low);
    vrx.pull("Show more", px(200.0));
    assert!(vrx.store(|store| store.details.is_none()));
    // The next one is low again.
    open(vrx);
    assert_eq!(top(vrx, "Show more"), low);
}

/// Its rooms are from when it was opened, so the user can ask once more.
fn a_world_can_be_asked_for_again(vrx: &mut Vrx) {
    vrx.open_world(FIRST, "wrld-aurora");
    vrx.wait(1);
    asked(vrx);
    vrx.press("Refresh");
    assert_eq!(asked(vrx), []);
    vrx.wait(65);
    asked(vrx);
    vrx.press("Refresh");
    assert_eq!(asked(vrx), [("world", 1)]);
}

/// Some platforms only have a list of rooms, and each room says the rest itself. VRX lists
/// the ones that anyone can visit once it knows that, looks at a few more with each Refresh,
/// and counts the people when it knows all of them.
fn rooms_are_listed_once_vrx_knows_them(vrx: &mut Vrx) {
    const SOME: &str = "Only some visible public rooms are available.";
    let listed = |vrx: &mut Vrx| {
        let ids = [
            "shore", "pier", "cove", "reef", "dune", "jetty", "kelp", "buoy",
        ];
        let is_listed = |id: &&str| has(vrx, &format!("Room {id}"));
        ids.into_iter().filter(is_listed).collect::<Vec<_>>()
    };
    let world = Key::new(Platform::ALL[1], "cvr-sand");
    let people = |vrx: &mut Vrx| vrx.store(|store| store.data.people_in(&world));
    vrx.press("Explore");
    vrx.press("Favorites");
    vrx.press("Popular now");
    asked(vrx);
    vrx.open_world(Platform::ALL[1], "cvr-sand");
    assert_eq!(asked(vrx), [("room", 6), ("world", 1)]);
    let mut public = vec!["shore", "pier", "reef", "dune", "jetty"];
    assert_eq!(listed(vrx), public);
    assert!(vrx.shows(SOME));
    assert_eq!(people(vrx), None);

    // Nothing more comes by itself.
    vrx.wait(65);
    asked(vrx);
    vrx.press("Refresh");
    assert_eq!(asked(vrx), [("room", 2), ("world", 1)]);
    public.extend(["kelp", "buoy"]);
    assert_eq!(listed(vrx), public);
    assert!(!vrx.shows(SOME));
    assert_eq!(people(vrx), Some(43));

    // After the last one it begins again, and what it had stays. But two of them are from
    // before, so there is no number of all.
    vrx.wait(6 * 60);
    assert_eq!(people(vrx), None);
    asked(vrx);
    vrx.press("Refresh");
    assert_eq!(asked(vrx), [("room", 6), ("world", 1)]);
    assert_eq!(listed(vrx), public);
    assert!(vrx.shows(SOME));
    assert_eq!(people(vrx), None);
    vrx.wait(65);
    asked(vrx);
    vrx.press("Refresh");
    assert_eq!(asked(vrx), [("room", 2), ("world", 1)]);
    assert!(!vrx.shows(SOME));
    assert_eq!(people(vrx), Some(43));

    // Whoever comes back much later sees what VRX knows by then.
    vrx.key("escape");
    vrx.press("Friends");
    vrx.wait(40 * 60);
    vrx.press("Explore");
    assert_eq!(people(vrx), None);
    asked(vrx);
    vrx.open_world(Platform::ALL[1], "cvr-sand");
    assert_eq!(asked(vrx), [("room", 6), ("world", 1)]);
    assert_eq!(listed(vrx), public[..5]);
    assert!(vrx.shows(SOME));
    assert_eq!(people(vrx), None);
}

/// VRX forgets old questions now and then, but not what the open sheet shows. Those rooms
/// are not on their way for the first time then.
fn a_listed_room_is_not_on_its_way_again(vrx: &mut Vrx) {
    let world = Key::new(Platform::ALL[1], "cvr-sand");
    let is_coming =
        |vrx: &mut Vrx| vrx.store(|store| store.asks.rooms_on_their_way(&world, &store.data)) > 0;
    vrx.open_world(Platform::ALL[1], "cvr-sand");
    vrx.wait(65);
    vrx.press("Refresh");
    vrx.wait(6 * 60);
    asked(vrx);
    vrx.cx.update(|cx| {
        Store::tidy(cx);
        assert!(Asks::world_anew(cx, &world));
    });
    assert!(!is_coming(vrx));
    vrx.draw();
    assert_eq!(asked(vrx), [("room", 6), ("world", 1)]);
}

/// Nothing about an account stays open once it is gone.
fn signing_out_closes_what_is_open(vrx: &mut Vrx) {
    vrx.press("Friends");
    vrx.press("Iris Circuitbreaker");
    vrx.press("History");
    assert!(matches!(vrx.popup(), Some(Popup::History { .. })));
    vrx.cx.update(|cx| Accounts::sign_out(cx, FIRST));
    vrx.draw();
    assert_eq!(vrx.popup(), None);
    assert_eq!(vrx.store(|store| store.details.clone()), None);
}

/// Nyx has an account on two platforms. Whichever one leads to them, they are
/// one person with one star.
fn a_linked_person_has_one_star(vrx: &mut Vrx) {
    let accounts: Vec<Key> = vrx.store(|store| {
        let linked = store.settings.linked.first();
        let linked = linked.expect("the sample links two accounts");
        linked.friends().cloned().collect()
    });
    let starred = vrx.stars();
    for (key, stars) in accounts.iter().zip([starred - accounts.len(), starred]) {
        let details = Details::Person(key.clone());
        vrx.cx.update(|cx| Store::open(cx, details));
        vrx.draw();
        let person = |cx: &mut gpui::App| {
            let person = Store::of(cx).data.person(key, cx.global::<Ui>());
            person.unwrap().name().to_owned()
        };
        let name = vrx.cx.update(person);
        star(vrx, &name);
        assert_eq!(vrx.stars(), stars);
    }
}

/// Two accounts become one person, get a name, and are two people again. What the user
/// wrote about them stays.
fn accounts_can_be_linked(vrx: &mut Vrx) {
    let count = |vrx: &mut Vrx| vrx.store(|store| store.settings.linked.len());
    let note = |vrx: &mut Vrx| {
        vrx.store(|store| {
            let mut friends = store.data.friends().iter();
            let kai = friends.find(|(_, one)| one.name == "Kai");
            store.kept(kai.unwrap().0).note
        })
    };
    let before = count(vrx);
    vrx.press("Friends");
    vrx.press("Kai");
    vrx.press("Add a private note…");
    vrx.type_in("Tea");
    vrx.press("Identities");
    vrx.asked.take();
    vrx.press("Link an account");
    // Looking through friends asks for none of their pictures.
    assert!(vrx.asked.take().is_empty());
    assert_eq!(vrx.focused().as_deref(), Some("Search friends"));
    vrx.type_in("Márl");
    assert!(!vrx.shows("Solace"));
    vrx.press("Marlow, Archive Keeper");
    vrx.press("Back");
    // All of them are there again, and this one may be further down than the list shows.
    vrx.press("Search friends");
    vrx.type_in("Marl");
    vrx.press("Marlow, Archive Keeper");
    vrx.press("Link accounts");
    assert_eq!(count(vrx), before + 1);
    vrx.press("VRX name");
    vrx.type_in(&"T".repeat(70));
    let written = vrx.heard("VRX name", |node| node.value().map(str::len));
    assert_eq!(written, Some(64), "VRX keeps no more, so no more shows");
    vrx.key("secondary-a");
    vrx.type_in("Tea friend");
    vrx.pick("Preferred platform", Platform::ALL[1].info().name);
    vrx.pick("Half of each picture", "On");
    vrx.press("Close");
    vrx.key("escape");
    assert!(vrx.shows("Tea friend") && !vrx.shows("Marlow, Archive Keeper"));
    assert_eq!(note(vrx), "Tea");

    vrx.press("Tea friend");
    vrx.press("Identities");
    vrx.press("Unlink accounts");
    vrx.press("Unlink accounts");
    assert_eq!(count(vrx), before);
    vrx.press("Close");
    vrx.key("escape");
    assert!(vrx.shows("Kai") && vrx.shows("Marlow, Archive Keeper"));
    assert_eq!(note(vrx), "Tea");
}

/// Whoever takes a link back under one account keeps the one from another.
fn a_link_from_another_account_stays(vrx: &mut Vrx) {
    let (marlow, vale) = ("Marlow, Archive Keeper", "Vale After the Last Train");
    let link = |vrx: &mut Vrx, name: &str| {
        vrx.press("Friends");
        vrx.press(marlow);
        vrx.press("Identities");
        vrx.press("Link an account");
        vrx.type_in(name);
        vrx.press(name);
        vrx.press("Link accounts");
    };
    let close = |vrx: &mut Vrx| {
        vrx.press("Close");
        vrx.key("escape");
    };
    link(vrx, "Kai");
    vrx.press("VRX name");
    vrx.type_in("Tea friend");
    close(vrx);

    sign_in_as(vrx, "somebody else");
    link(vrx, vale);
    vrx.press("Unlink accounts");
    vrx.press("Unlink accounts");
    close(vrx);
    assert!(vrx.shows(marlow) && vrx.shows(vale));

    sign_in_as(vrx, "Mica");
    vrx.press("Friends");
    assert!(vrx.shows("Tea friend") && !vrx.shows(marlow));
}

fn search_leads_from_a_world_to_a_friend(vrx: &mut Vrx) {
    vrx.press("Search");
    // The field is ready to type in.
    vrx.type_in("a");
    vrx.key("enter");
    assert!(!vrx.shows("Aurora Transit Lounge"));
    vrx.type_in("urora");
    vrx.key("enter");
    vrx.press("Aurora Transit Lounge");
    assert!(vrx.store(|store| matches!(store.details, Some(Details::World(_)))));
    vrx.key("escape");
    vrx.press("Hot Instances");
    vrx.press("Aurora Transit Lounge");
    assert!(vrx.store(|store| matches!(store.details, Some(Details::Room { .. }))));
    vrx.press("About this world");
    assert!(vrx.store(|store| matches!(store.details, Some(Details::World(_)))));
}

/// VRX asks nobody for them, so trying again would not help.
fn words_that_are_too_long_are_not_searched_for(vrx: &mut Vrx) {
    let too_long = "Type at most 64 letters.";
    vrx.press("Search");
    vrx.type_in(&"a".repeat(65));
    vrx.key("enter");
    assert!(vrx.shows(too_long) && !vrx.shows("Try again"));
    assert_eq!(vrx.store(|store| store.searching.clone()), None);
    vrx.key("backspace");
    vrx.key("enter");
    assert!(!vrx.shows(too_long));
    assert!(vrx.store(|store| store.searching.is_some()));
}

/// What was found is still there when the window opens again, and so are the words.
fn a_search_survives_its_window(vrx: &mut Vrx) {
    let world = "Aurora Transit Lounge";
    vrx.press("Search");
    vrx.type_in("aurora");
    vrx.key("enter");
    vrx.close();
    vrx.reopen();
    assert!(vrx.shows(world));
    vrx.press("Search people and worlds");
    vrx.key("enter");
    assert!(vrx.shows(world), "that looks for the same words again");
    // Whoever goes on typing adds to them.
    vrx.close();
    vrx.reopen();
    vrx.type_in("s");
    vrx.key("enter");
    let searching = vrx.store(|store| store.searching.clone());
    assert_eq!(searching.as_deref(), Some("auroras"));
}

/// Many friends can have two letters in their name. Only the ones in sight ask for their
/// pictures.
fn a_search_builds_what_can_be_seen(_: &mut Vrx) {
    let vrx = &mut Vrx::open_with(true, WINDOW_HEIGHT);
    vrx.change(|store| {
        let friends = store.data.friends_mut();
        let mut friend = friends.values().next().cloned().unwrap();
        for number in 100..500 {
            friend.id = format!("usr-{number}");
            friend.name = format!("Zephyrine {number}");
            friend.picture = Some(format!("picture {number}"));
            friends.insert(Key::of(&friend), friend.clone());
        }
    });
    asked(vrx);
    vrx.press("Search");
    vrx.type_in("zephyr");
    vrx.key("enter");
    for _ in 0..40 {
        vrx.draw();
    }
    let rows = |vrx: &mut Vrx| {
        let named = vrx.named().into_iter().map(|(name, _)| name);
        let rows = named.filter(|name| name.starts_with("Zephyrine"));
        rows.collect::<Vec<_>>()
    };
    let seen = rows(vrx);
    assert!((3..20).contains(&seen.len()), "{seen:?}");
    assert!(seen[0].starts_with("Zephyrine 100"));
    let pictures = vrx.asked.take().remove("picture").unwrap_or_default();
    assert!((1..=seen.len()).contains(&pictures), "{pictures}");
    // The rest is there for whoever goes on.
    let over = vrx.place_of(&seen[0]);
    vrx.turn_wheel(over, 100_000.0);
    let last = rows(vrx).pop();
    assert!(last.is_some_and(|last| last.starts_with("Zephyrine 499")));
}

/// Where a room does not say it, the group is asked for once, and only for the one room
/// that is open.
fn a_room_says_whose_it_is(vrx: &mut Vrx) {
    let world = Key::new(FIRST, "wrld-aurora");
    let asked_for_host = |vrx: &mut Vrx| asked(vrx).contains(&("host", 1));
    let open = |vrx: &mut Vrx, details: Details| {
        vrx.cx.update(|cx| Store::open(cx, details));
        vrx.draw();
    };
    open(vrx, Details::World(world.clone()));
    assert!(!asked_for_host(vrx));
    let room = |world: &Key, room: &str| Details::Room {
        world: world.clone(),
        room: room.into(),
    };
    let host = |vrx: &mut Vrx, world: &Key, room: &str| {
        vrx.store(|store| store.host(world, room).map(|group| group.name.clone()))
    };
    let expected = Some("Synthetic Stargazers".to_owned());
    for is_first in [true, false] {
        open(vrx, room(&world, "gallery"));
        assert_eq!(host(vrx, &world, "gallery"), expected);
        assert_eq!(asked_for_host(vrx), is_first);
        vrx.key("escape");
    }
    open(vrx, room(&world, "east"));
    assert_eq!(host(vrx, &world, "east"), None);
    let there = Key::new(Platform::ALL[1], "cvr-hall");
    open(vrx, room(&there, "main"));
    assert_eq!(host(vrx, &there, "main"), expected);
    assert!(!asked_for_host(vrx));
}

fn a_stranger_can_be_looked_at(vrx: &mut Vrx) {
    let stranger = vrx.store(|store| store.data.friends().values().next().cloned());
    let friend = stranger.expect("the sample has friends").name;
    vrx.press("Search");
    vrx.type_in("courier");
    vrx.key("enter");
    vrx.press("Starlight Courier");
    assert!(vrx.store(|store| matches!(store.details, Some(Details::Stranger(_)))));
    assert!(vrx.shows("Starlight Courier"));
    assert!(!vrx.shows(&friend));
}

/// What was asked since the last time, without the pictures.
fn asked(vrx: &mut Vrx) -> Vec<(&'static str, usize)> {
    let mut asked = vrx.asked.take();
    asked.remove("picture");
    asked.into_iter().collect()
}

/// Whether something has exactly this name.
fn has(vrx: &mut Vrx, name: &str) -> bool {
    let named = vrx.named();
    named.iter().any(|(label, _)| is_called(label, name))
}

/// Gives a star in VRX to whoever or whatever is open, or takes it back.
fn star(vrx: &mut Vrx, name: &str) {
    vrx.press(&format!("Favorites for {name}"));
    vrx.press("Star in VRX (this PC only)");
    vrx.key("escape");
}

/// Everyone on the Friends page and what is above them, down to the ones in the game.
fn favorites_on_friends(vrx: &mut Vrx) -> Vec<String> {
    let named = vrx.named().into_iter().map(|(label, _)| label);
    let from = named.skip_while(|label| !label.starts_with("Favorites ("));
    let to = from.take_while(|label| !label.starts_with("In-Game ("));
    to.collect()
}

/// Whoever is offline is folded away under the others, and so is any group the user
/// folds.
fn favorites_show_who_is_around(vrx: &mut Vrx) {
    vrx.press("Friends");
    let is_there = |vrx: &mut Vrx, name: &str| {
        let rows = favorites_on_friends(vrx);
        rows.iter().any(|row| row.starts_with(name))
    };
    assert!(is_there(vrx, "Fern") && !is_there(vrx, "Delta Frame"));
    vrx.press("Offline (1)");
    assert!(is_there(vrx, "Delta Frame"));
    let besties = format!("Besties · {} (2)", Platform::ALL[1].info().acronym);
    vrx.press(&besties);
    assert!(!is_there(vrx, "Fern") && !is_there(vrx, "Marlow"));
    assert!(is_there(vrx, "Iris") && is_there(vrx, "Delta Frame"));
    // A search looks everywhere.
    vrx.press("Offline (1)");
    vrx.key("/");
    vrx.type_in("e");
    assert!(is_there(vrx, "Fern") && is_there(vrx, "Delta Frame"));
    vrx.press("Clear");
    assert!(!is_there(vrx, "Fern") && !is_there(vrx, "Delta Frame"));
    vrx.press(&besties);
    assert!(is_there(vrx, "Fern"));
}

/// VRX reads them once. A friend is in one group on the first platform, and in as many
/// as the user wants on the other.
fn a_friend_goes_into_a_group_of_favorites(vrx: &mut Vrx) {
    let (first, other) = (FIRST.info().name, Platform::ALL[1].info().name);
    vrx.press("Friends");
    assert!(asked(vrx).contains(&("favorites", 1)));
    let (iris, marlow) = ("Iris Circuitbreaker", "Marlow, Archive Keeper");
    let rows = favorites_on_friends(vrx);
    let is_listed = |rows: &[String], name: &str| rows.iter().any(|row| row.starts_with(name));
    assert!(is_listed(&rows, iris) && is_listed(&rows, marlow));
    // Marlow is in two groups, and is there once.
    let marlows = rows.iter().filter(|row| row.starts_with(marlow));
    assert_eq!(marlows.count(), 1);

    vrx.press(iris);
    vrx.wait(1);
    asked(vrx);
    vrx.press(&format!("Favorites for {iris}, starred"));
    assert!(has(vrx, "Close friends, 1/150"));
    // It is in another group already, and this one is full.
    for name in ["Group 2, 0/150", "Movie night, 1/1"] {
        vrx.press(name);
        assert_eq!(asked(vrx), [], "{name}");
    }
    vrx.press("Close friends");
    assert_eq!(asked(vrx), [("change_favorite", 1)]);
    assert!(has(vrx, "Close friends, 0/150"));
    assert!(has(vrx, &format!("Favorites for {iris}")));
    let rows = favorites_on_friends(vrx);
    assert!(!is_listed(&rows, iris));
    vrx.press("Movie night, 1/1");
    assert_eq!(asked(vrx), [], "nobody else fits in");
    vrx.press("Group 2");
    assert_eq!(asked(vrx), [("change_favorite", 1)]);
    assert!(has(vrx, "Group 2, 1/150"));
    vrx.key("escape");
    vrx.key("escape");

    vrx.press(marlow);
    vrx.wait(1);
    asked(vrx);
    vrx.press(&format!("Favorites for {marlow}, starred"));
    vrx.press("Builders, 1");
    assert_eq!(asked(vrx), [("change_favorite", 1)]);
    assert!(has(vrx, "Builders, 0") && has(vrx, "Besties, 3"));
    vrx.press("Builders, 0");
    assert_eq!(asked(vrx), [("change_favorite", 1)]);
    assert!(has(vrx, "Builders, 1") && has(vrx, "Besties, 3"));
    vrx.key("escape");
    vrx.key("escape");

    // Hours later VRX still has them. Refresh is about the friends.
    vrx.wait(3 * 60 * 60);
    asked(vrx);
    vrx.press("Dashboard");
    vrx.press("Friends");
    vrx.press("Refresh");
    let again = asked(vrx);
    assert!(again.contains(&("friends", 1)), "{again:?}");
    assert!(again.iter().all(|(what, _)| *what != "favorites"));
    let words = vrx.said();
    assert!(![first, other].iter().any(|name| words.contains(name)));
    let rows = favorites_on_friends(vrx);
    assert!(is_listed(&rows, iris) && is_listed(&rows, marlow));
}

/// The groups can be in another order than the last time. The worlds in them are asked
/// for once all the same.
fn refresh_asks_for_the_favorites_once(vrx: &mut Vrx) {
    vrx.cx.update(|cx| {
        Store::change_settings(cx, |settings| settings.platforms = vec![FIRST]);
    });
    sign_in(vrx, RESTLESS);
    vrx.press("Explore");
    vrx.press("Favorites");
    for _ in 0..3 {
        vrx.wait(65);
        asked(vrx);
        vrx.cx.update(|cx| {
            Asks::refresh(cx);
            // VRX looks at the screen while the groups are still on their way.
            Asks::look_after(cx);
        });
        vrx.draw();
        let mut reads = asked(vrx);
        reads.retain(|(what, _)| what.contains("favorite"));
        assert_eq!(reads, [("favorite_worlds", 1), ("favorites", 1)]);
    }
}

/// What the game has is there, too. Only this page's Refresh asks for it again.
fn favorite_worlds_come_from_the_game_too(vrx: &mut Vrx) {
    let (garden, telescope) = ("The Conservatory After Rain", "Night Shift Radio Telescope");
    vrx.press("Explore");
    asked(vrx);
    vrx.press("Favorites");
    let reads = [("favorite_worlds", 1), ("favorites", 1)];
    assert_eq!(asked(vrx), reads);
    assert!(vrx.shows(garden) && vrx.shows(telescope));
    vrx.press(garden);
    vrx.wait(1);
    asked(vrx);
    vrx.press(&format!("Favorites for {garden}, starred"));
    vrx.press("Quiet places, 2/100");
    assert_eq!(asked(vrx), [("change_favorite", 1)]);
    vrx.key("escape");
    vrx.key("escape");
    assert!(!vrx.shows(garden) && vrx.shows(telescope));

    vrx.press("Friends");
    vrx.press("Explore");
    asked(vrx);
    vrx.wait(60);
    asked(vrx);
    vrx.press("Refresh");
    let again = asked(vrx);
    assert!(reads.iter().all(|read| again.contains(read)), "{again:?}");
    assert!(!vrx.shows(garden) && vrx.shows(telescope));
}

/// Whoever does not want them has the stars of VRX, and nobody is asked.
fn game_favorites_can_be_left_out(vrx: &mut Vrx) {
    let iris = "Iris Circuitbreaker";
    vrx.press("Settings");
    vrx.press("Behavior");
    vrx.pick("Use my game favorites", "Off");
    asked(vrx);
    vrx.press("Friends");
    vrx.press(iris);
    vrx.wait(1);
    vrx.press("Star in VRX");
    assert!(has(vrx, "Remove the star"));
    vrx.press("Remove the star");
    vrx.key("escape");
    let rows = favorites_on_friends(vrx);
    assert!(rows.iter().all(|row| !row.starts_with(iris)));
    vrx.press("Explore");
    vrx.press("Favorites");
    assert!(!vrx.shows("The Conservatory After Rain"));
    let all = asked(vrx);
    let is_about_them = |(what, _): &(&str, usize)| what.contains("favorite");
    assert!(!all.iter().any(is_about_them), "{all:?}");
}

/// A platform that does not answer is left alone for longer than with other questions.
fn favorites_that_do_not_come_are_asked_for_later(vrx: &mut Vrx) {
    let platform = FIRST.info().name;
    vrx.cx.update(|cx| {
        Store::change_settings(cx, |settings| settings.platforms = vec![FIRST]);
    });
    sign_in(vrx, SILENT);
    vrx.press("Explore");
    vrx.press("Favorites");
    assert!(asked(vrx).contains(&("favorites", 1)));
    assert!(vrx.shows(&format!("Couldn’t load your {platform} favorites.")));
    let comes_again = |vrx: &mut Vrx| {
        vrx.press("Friends");
        vrx.press("Explore");
        let mut asked = asked(vrx);
        asked.retain(|(what, _)| *what == "favorites");
        asked
    };
    vrx.wait(4 * 60);
    assert_eq!(comes_again(vrx), []);
    // Not because time passes, and not before the page opens once more.
    vrx.wait(60 * 60);
    let all = asked(vrx);
    assert!(all.iter().all(|(what, _)| *what != "favorites"), "{all:?}");
    assert_eq!(comes_again(vrx), [("favorites", 1)]);
}

/// The platform that has them is left alone.
fn only_what_did_not_come_is_asked_for_again(vrx: &mut Vrx) {
    vrx.cx.update(|cx| {
        for (platform, key) in Platform::ALL.iter().zip([SILENT, "key"]) {
            Accounts::sign_in(cx, *platform, "Mica".into(), Secret::new(key));
        }
    });
    vrx.press("Explore");
    vrx.press("Favorites");
    vrx.wait(61);
    let first = asked(vrx);
    assert!(first.contains(&("favorite_worlds", 1)), "{first:?}");
    vrx.press("Try again");
    assert_eq!(asked(vrx), [("favorites", 1)]);
    vrx.press("Try again");
    assert_eq!(asked(vrx), []);
}

/// Only what the user wants in it, and it says when something is missing.
fn the_export_has_the_favorites_from_the_game(vrx: &mut Vrx) {
    let folder = std::env::temp_dir().join(format!("vrx-export-{}", std::process::id()));
    std::fs::create_dir_all(&folder).unwrap();
    let file = folder.join("export.json");
    let export = |vrx: &mut Vrx| {
        vrx.press("Settings");
        vrx.press("Accounts");
        *vrx.computer.picks.lock().unwrap() = Some(file.clone());
        vrx.press("Export…");
        let written = std::fs::read_to_string(&file).unwrap();
        let written: serde_json::Value = serde_json::from_str(&written).unwrap();
        (vrx.said(), written["platforms"][FIRST.info().name].clone())
    };
    let lacks = "Some of your game favorites aren’t in it";
    let name = FIRST.info().name;
    let not_all = format!("VRX doesn’t know all of your {name} favorites, so some aren’t in it.");
    let garden = |written: &serde_json::Value| {
        let mut worlds = written["favoriteWorlds"].as_array().unwrap().iter();
        let garden = worlds.find(|one| one["name"] == "The Conservatory After Rain");
        garden.unwrap().clone()
    };
    let (said, before) = export(vrx);
    assert!(said.contains(lacks), "{said}");
    assert_eq!(before["gameFavorites"], "unavailable");
    vrx.press("Explore");
    vrx.press("Favorites");
    let (said, written) = export(vrx);
    assert!(!said.contains(lacks) && !said.contains(&not_all), "{said}");
    assert_eq!(written["gameFavorites"], "included");
    let whole = garden(&written);
    assert_eq!(whole["favorite"], false);
    assert_eq!(whole["favoriteGroups"], serde_json::json!(["Quiet places"]));

    // Where one is gone, or there are more than VRX reads, what it has is in it, and
    // looking once more would not help.
    for key in [LOSES, GAPS] {
        vrx.cx.update(|cx| Accounts::sign_out(cx, FIRST));
        vrx.draw();
        vrx.cx.update(|cx| {
            Accounts::sign_in(cx, FIRST, "Mica".into(), Secret::new(key));
        });
        vrx.press("Explore");
        vrx.press("Favorites");
        let (said, written) = export(vrx);
        assert!(!said.contains(lacks) && said.contains(&not_all), "{said}");
        assert_eq!(written["gameFavorites"], "unavailable");
        assert_eq!(garden(&written), whole);
    }

    vrx.press("Settings");
    vrx.press("Behavior");
    vrx.pick("Use my game favorites", "Off");
    let (said, written) = export(vrx);
    assert!(!said.contains(lacks) && !said.contains(&not_all), "{said}");
    assert_eq!(written["gameFavorites"], "off");
    let has_groups = |of: &str| {
        let all = written[of].as_array().unwrap().iter();
        all.clone()
            .any(|one| one["favoriteGroups"] != serde_json::json!([]))
    };
    assert!(!has_groups("friends") && !has_groups("favoriteWorlds"));
    std::fs::remove_dir_all(&folder).unwrap();
}

/// Asks first, and sends it once. The friend is gone at once.
fn a_friend_can_be_unfriended(vrx: &mut Vrx) {
    let iris = Key::new(FIRST, "usr-iris");
    vrx.press("Friends");
    vrx.press("Iris Circuitbreaker");
    vrx.wait(1);
    assert!(!has(vrx, "Unfriend") && !has(vrx, "Block"));
    asked(vrx);
    vrx.press("Unfriend or block");
    assert_eq!(asked(vrx), [("blocked", 1)]);
    vrx.press("Unfriend");
    assert!(matches!(vrx.popup(), Some(Popup::Part { who, .. }) if who == iris));
    vrx.press("Cancel");
    assert!(asked(vrx).is_empty() && vrx.popup().is_none());
    vrx.press("Unfriend");
    vrx.press("Unfriend");
    assert_eq!(asked(vrx), [("unfriend", 1)]);
    let platform = FIRST.info().name;
    assert_eq!(vrx.said(), format!("Unfriended on {platform}."));
    assert!(vrx.store(|store| {
        let is_gone = store.data.friend(&iris).is_none();
        is_gone && store.details.is_none() && store.popup.is_none()
    }));
    assert!(!vrx.shows("Iris Circuitbreaker"));
}

/// What is on screen stays as it is. The next time it comes there VRX looks how it is
/// now, once.
fn what_may_have_changed_is_looked_at_the_next_time(vrx: &mut Vrx) {
    let name = "Iris Circuitbreaker";
    vrx.cx.update(|cx| {
        Store::change_settings(cx, |settings| settings.platforms = vec![FIRST]);
    });
    sign_in(vrx, VAGUE);
    vrx.press("Friends");
    asked(vrx);
    let open = |vrx: &mut Vrx| {
        vrx.press(name);
        vrx.wait(1);
        vrx.press("Unfriend or block");
        asked(vrx)
    };
    let looks = [("blocked", 1), ("profile", 1)];
    let first = open(vrx);
    assert!(looks.iter().all(|look| first.contains(look)));
    vrx.press("Block");
    vrx.press("Block");
    vrx.wait(1);
    assert_eq!(asked(vrx), [("block", 1)]);
    let platform = FIRST.info().name;
    assert!(
        vrx.said()
            .starts_with(&format!("{platform} didn’t confirm this"))
    );
    vrx.key("escape");
    assert_eq!(open(vrx), looks);
    vrx.key("escape");
    assert!(open(vrx).is_empty());

    vrx.press(&format!("Favorites for {name}, starred"));
    vrx.press("Close friends, 1/150");
    assert_eq!(asked(vrx), [("change_favorite", 1)]);
    assert!(has(vrx, "Close friends, 1/150"), "as far as VRX knows");
    vrx.key("escape");
    vrx.key("escape");
    vrx.press("Hot Instances");
    assert!(asked(vrx).is_empty());
    vrx.press("Friends");
    assert_eq!(asked(vrx), [("favorites", 1)]);
    let rows = favorites_on_friends(vrx);
    assert!(rows.iter().all(|row| !row.starts_with(name)));
}

/// Whether somebody is blocked is asked once, on a platform where their profile does not
/// say it.
fn somebody_can_be_blocked_and_unblocked(vrx: &mut Vrx) {
    vrx.press("Friends");
    let last = "Marlow, Archive Keeper";
    for (name, looks) in [
        ("Iris Circuitbreaker", vec![("blocked", 1)]),
        (last, vec![]),
    ] {
        vrx.press(name);
        vrx.wait(1);
        asked(vrx);
        vrx.press("Unfriend or block");
        assert_eq!(asked(vrx), looks);
        assert!(has(vrx, "Block") && !has(vrx, "Unblock"));
        for (press, next) in [("Block", "Unblock"), ("Unblock", "Block")] {
            vrx.press(press);
            assert!(asked(vrx).is_empty(), "it asks the user first");
            vrx.press(press);
            assert_eq!(asked(vrx), [("block", 1)]);
            assert!(vrx.said().starts_with(&format!("{press}ed on ")));
            assert!(has(vrx, next) && !has(vrx, press));
        }
        vrx.key("escape");
        vrx.press(name);
        assert!(!has(vrx, "Block"), "it is folded away again");
        vrx.press("Unfriend or block");
        assert!(has(vrx, "Block") && asked(vrx).is_empty());
        vrx.key("escape");
    }
}

fn a_stranger_can_become_a_friend(vrx: &mut Vrx) {
    vrx.press("Search");
    vrx.type_in("c");
    vrx.type_in("o");
    vrx.key("enter");
    vrx.press("Comet Tailor");
    vrx.wait(1);
    asked(vrx);
    vrx.press("Add friend");
    assert_eq!(asked(vrx), [("befriend", 1)]);
    assert_eq!(vrx.said(), "Friend request sent.");
    assert!(!has(vrx, "Add friend"));
    vrx.key("escape");
    vrx.press("Comet Tailor");
    assert!(!has(vrx, "Add friend"), "once is enough");
    vrx.press("Block or unblock");
    assert!(has(vrx, "Block") && !has(vrx, "Unfriend"));
    vrx.key("escape");

    // This one asked first.
    vrx.press("Starlight Courier");
    vrx.wait(1);
    asked(vrx);
    assert!(has(vrx, "Accept") && !has(vrx, "Add friend"));
    vrx.press("Decline");
    assert_eq!(asked(vrx), [("answer", 1)]);
    assert!(has(vrx, "Add friend") && !has(vrx, "Accept"));
}

/// Nothing of it is asked before somebody wants to see it.
fn a_person_shows_worlds_and_groups(vrx: &mut Vrx) {
    vrx.press("Friends");
    vrx.press("Iris Circuitbreaker");
    vrx.wait(1);
    let first = asked(vrx);
    let lists = ["worlds_of", "groups_of", "blocked"];
    assert!(first.iter().all(|(what, _)| !lists.contains(what)));
    vrx.press("Show worlds");
    assert_eq!(asked(vrx), [("worlds_of", 1)]);
    assert!(has(vrx, "The Conservatory After Rain"));
    vrx.press("Hide worlds");
    assert!(!has(vrx, "The Conservatory After Rain"));
    vrx.press("Show worlds");
    assert!(asked(vrx).is_empty(), "VRX has it already");
    vrx.press("Show groups");
    assert_eq!(asked(vrx), [("groups_of", 1)]);
    vrx.press("Lantern Walkers");
    let group = vrx.store(|store| match &store.details {
        Some(Details::Group(key)) => store.data.group(key).cloned(),
        other => panic!("not a group but {other:?}"),
    });
    assert!(!group.unwrap().owned);
    assert_eq!(asked(vrx), []);
}

fn a_world_can_be_rated_and_be_home(vrx: &mut Vrx) {
    vrx.press("Explore");
    vrx.open_world(FIRST, "wrld-night");
    assert!(asked(vrx).iter().all(|(what, _)| *what != "rating"));
    vrx.wait(1);
    assert_eq!(asked(vrx), [("rating", 1)]);
    for (press, now) in [
        ("Like", ["Liked", "Dislike"]),
        ("Dislike", ["Like", "Disliked"]),
        ("Disliked", ["Like", "Dislike"]),
    ] {
        vrx.press(press);
        assert_eq!(asked(vrx), [("rate", 1)]);
        assert!(now.iter().all(|name| has(vrx, name)), "{press}");
    }
    vrx.press("Set as home world");
    assert!(matches!(vrx.popup(), Some(Popup::SetHome { .. })));
    assert!(asked(vrx).is_empty());
    vrx.press("Make home");
    assert_eq!(asked(vrx), [("set_home", 1)]);
    let platform = FIRST.info().name;
    let words = format!("Done. {platform} will start you here next time.");
    assert_eq!(vrx.said(), words);
    assert!(has(vrx, "Your home world") && !has(vrx, "Set as home world"));

    vrx.key("escape");
    vrx.open_world(FIRST, "wrld-garden");
    assert!(has(vrx, "Set as home world"));
    vrx.key("escape");
    vrx.open_world(Platform::ALL[1], "cvr-sand");
    vrx.wait(1);
    let rates = Platform::ALL[1].supports(Feature::WorldVoting);
    assert_eq!(has(vrx, "Like"), rates);
    assert_eq!(asked(vrx).contains(&("rating", 1)), rates);
}

/// Sends only what changed. What was typed is not lost by accident.
fn the_users_own_profile_can_be_changed(vrx: &mut Vrx) {
    let pronouns = |vrx: &mut Vrx| {
        let me = vrx.store(|store| store.data.me.get(&FIRST).cloned());
        me.unwrap().pronouns
    };
    let open = |vrx: &mut Vrx| {
        vrx.cx
            .update(|cx| Store::ask(cx, Popup::EditProfile(FIRST)));
        vrx.draw();
    };
    vrx.press("Settings");
    vrx.press("Accounts");
    asked(vrx);
    vrx.press("Edit profile");
    assert_eq!(asked(vrx), [("me", 1)]);
    vrx.press_at(point(px(5.0), px(5.0)));
    assert_eq!(vrx.popup(), None, "nothing was typed yet");

    open(vrx);
    assert_eq!(asked(vrx), [("me", 1)]);
    let before = pronouns(vrx);
    vrx.press("Pronouns");
    vrx.type_in("!");
    vrx.press_at(point(px(5.0), px(5.0)));
    assert!(vrx.popup().is_some());
    vrx.close();
    vrx.reopen();
    vrx.press("Save");
    assert_eq!(asked(vrx), [("change_me", 1)]);
    assert_eq!(vrx.popup(), None);
    let platform = FIRST.info().name;
    assert_eq!(vrx.said(), format!("Profile saved to {platform}."));
    let after = pronouns(vrx);
    assert_eq!(after, format!("{before}!"));

    // It says no to this one, and what was typed stays.
    open(vrx);
    assert!(asked(vrx).is_empty(), "VRX has it already");
    vrx.press("Pronouns");
    for _ in after.chars() {
        vrx.key("backspace");
    }
    vrx.type_in(WRONG);
    vrx.press("Save");
    assert_eq!(asked(vrx), [("change_me", 1)]);
    assert!(vrx.popup().is_some());
    assert!(vrx.shows(&format!("Couldn’t save to {platform}")));
    vrx.press("Save");
    assert_eq!(asked(vrx), [("change_me", 1)], "only when it is pressed");
    // Only Cancel throws it away.
    vrx.key("escape");
    vrx.press_at(point(px(5.0), px(5.0)));
    vrx.press("Bio");
    vrx.key("escape");
    assert!(vrx.popup().is_some());
    vrx.press("Cancel");
    assert_eq!(vrx.popup(), None);
    open(vrx);
    vrx.press("Bio");
    // It stops at what the platform has.
    vrx.key("secondary-z");
    vrx.key("escape");
    assert_eq!(vrx.popup(), None, "nothing was typed yet");
    open(vrx);
    assert!(asked(vrx).is_empty(), "nothing changed");
    assert_eq!(pronouns(vrx), after);

    // A half of it works. Putting the rest back to how it was sends nothing.
    let write = |vrx: &mut Vrx, was: &str, text: &str| {
        vrx.press("Pronouns");
        for _ in was.chars() {
            vrx.key("backspace");
        }
        vrx.type_in(text);
    };
    write(vrx, &after, HALF);
    let about = vrx.store(|store| store.data.me[&FIRST].about.clone());
    vrx.press("Bio");
    vrx.key("secondary-a");
    vrx.type_in("Something else.");
    vrx.press("Save");
    assert_eq!(asked(vrx), [("change_me", 1)]);
    assert!(vrx.popup().is_some());
    assert_eq!(pronouns(vrx), HALF);
    vrx.press("Bio");
    vrx.key("secondary-a");
    vrx.type_in(&about);
    vrx.press("Save");
    assert!(asked(vrx).is_empty());
    write(vrx, HALF, &after);
    vrx.press("Save");
    assert_eq!(asked(vrx), [("change_me", 1)]);
    assert_eq!((vrx.popup(), pronouns(vrx)), (None, after));
}

/// In a window as high as VRX opens, the boxes fill the popup.
fn why_a_profile_was_not_saved_is_in_sight(_: &mut Vrx) {
    let vrx = &mut Vrx::open_with(true, WINDOW_HEIGHT);
    vrx.cx
        .update(|cx| Store::ask(cx, Popup::EditProfile(FIRST)));
    vrx.draw();
    vrx.press("Pronouns");
    vrx.key("secondary-a");
    vrx.type_in(WRONG);
    vrx.press("Save");
    let read = vrx.read();
    let place = |name: &str| {
        let found = read.iter().rfind(|(words, _)| words.starts_with(name));
        found.unwrap().1
    };
    let why = place("Couldn’t save to");
    let gap = place("Save").top() - why.bottom();
    assert_eq!(gap, px(f32::from(PART_GAP as u8)));
}

/// Whoever is a friend soon is not asked a second time.
fn a_stranger_who_asked_can_be_accepted(vrx: &mut Vrx) {
    vrx.press("Search");
    vrx.type_in("courier");
    vrx.key("enter");
    vrx.press("Starlight Courier");
    vrx.wait(1);
    asked(vrx);
    vrx.press("Accept");
    assert_eq!(asked(vrx), [("answer", 1)]);
    assert_eq!(vrx.said(), "Starlight Courier is now your friend");
    assert!(!has(vrx, "Add friend") && !has(vrx, "Accept"));
}

fn a_friends_history_opens(vrx: &mut Vrx) {
    vrx.press("Friends");
    vrx.press("Iris Circuitbreaker");
    vrx.press("History");
    let told = vrx.store(|store| match &store.popup {
        Some(Popup::History { told, .. }) => told.clone(),
        other => panic!("not a history but {other:?}"),
    });
    let told = told.unwrap();
    assert!(!told.entries.is_empty() && !told.is_partial);
    assert_eq!(told.facts.len(), 1);
}

/// The pointer would press what lies over it: the button of a question, or nothing.
fn a_screen_reader_presses_what_it_is_on(_: &mut Vrx) {
    let vrx = &mut Vrx::open_with(true, WINDOW_HEIGHT);
    let iris = Key::new(FIRST, "usr-iris");
    let question = "Unfriend Iris Circuitbreaker?";
    vrx.press("Friends");
    let list = vrx.place_of("Favorites (5)");
    // One of these brings the row under the button.
    for _ in 0..3 {
        vrx.cx
            .update(|cx| Store::open(cx, Details::Person(iris.clone())));
        vrx.wait(1);
        vrx.act("Unfriend or block", Action::Click);
        vrx.act("Unfriend", Action::Click);
        asked(vrx);
        assert!(vrx.heard(question, Node::is_modal));
        assert!(!vrx.shows("Movie night"), "a question is all there is");
        vrx.act("Rin", Action::Click);
        vrx.act("Rin", Action::Focus);
        assert!(vrx.is_on(question));
        assert!(asked(vrx).is_empty() && vrx.shows(question));
        vrx.act("Cancel", Action::Click);
        assert!(vrx.popup().is_none() && vrx.is_on("Unfriend"));
        assert!(vrx.shows("Movie night"));
        vrx.key("escape");
        vrx.turn_wheel(list, 20.0);
    }

    // What is beside details answers, although they lie over it.
    vrx.act("Iris Circuitbreaker", Action::Click);
    vrx.act("Rin", Action::Click);
    let rin = Details::Person(Key::new(FIRST, "usr-rin"));
    assert_eq!(vrx.store(|store| store.details.clone()), Some(rin));
    vrx.key("escape");

    // So does what is out of sight, and it comes there.
    vrx.press("Settings");
    vrx.press("Notifications");
    assert!(!vrx.is_in_sight("Show an alert"));
    vrx.act("Show an alert", Action::Focus);
    assert!(vrx.is_in_sight("Show an alert") && vrx.is_on("Show an alert"));
    vrx.key("home");
    vrx.press("Behavior");
    assert!(!vrx.is_in_sight("Send invite"));
    vrx.act("Send invite", Action::Click);
    let open_game = vrx.store(|store| store.settings.open_game);
    assert_eq!(open_game, OpenGame::GetsInvite);
    assert!(vrx.is_in_sight("Send invite"));
}

/// All words are there for a screen reader, not only the buttons. A question says them when
/// it opens.
/// An alert can open details while a question waits.
fn a_question_lies_over_all_details(vrx: &mut Vrx) {
    vrx.press("Settings");
    vrx.press("Accounts");
    vrx.tab_to("Sign out, VRChat");
    vrx.key("enter");
    let question = "Sign out of VRChat?";
    assert!(vrx.is_on(question));
    let iris = Details::Person(Key::new(FIRST, "usr-iris"));
    vrx.cx.update(|cx| Store::open(cx, iris.clone()));
    vrx.wait(1);
    asked(vrx);
    assert!(!vrx.shows("Around and reachable"), "it is behind");
    assert!(vrx.shows(question));
    vrx.act("Join", Action::Click);
    vrx.act("Copy User ID", Action::Click);
    assert!(vrx.shows(question) && vrx.is_on(question));
    assert_eq!((asked(vrx), vrx.said()), (Vec::new(), String::new()));
    // The answer brings the details back, and the keyboard to where it was.
    vrx.tab_to("Cancel");
    vrx.key("enter");
    assert!(vrx.popup().is_none() && vrx.is_on("Sign out, VRChat"));
    assert!(vrx.shows("Around and reachable"));
    vrx.act("Copy User ID", Action::Click);
    assert!(vrx.said().starts_with("Copied"));
}

fn words_can_be_heard(vrx: &mut Vrx) {
    vrx.press("Friends");
    let title = |node: &Node| (node.role(), node.level());
    let titles = |vrx: &mut Vrx, wanted: &str| {
        let all = vrx.nodes(|node| Some((node.label()?.to_owned(), title(node))));
        let mut all = all.into_iter().map(|(it, _)| it);
        all.find(|(name, (role, _))| name == wanted && *role == Role::Heading)
    };
    let page = titles(vrx, "Friends").expect("a title");
    assert_eq!(page.1.1, Some(1));
    vrx.press("Iris Circuitbreaker");
    vrx.wait(1);
    let drawer = [
        "Around and reachable",
        "Aurora Transit Lounge",
        "I fix lights that nobody else noticed were broken.",
        "she/her",
    ];
    for words in drawer {
        assert!(vrx.shows(words), "{words}");
    }
    let section = titles(vrx, "Bio").expect("a title");
    assert_eq!(section.1.1, Some(2));
    let said = |vrx: &mut Vrx, question: &str| {
        let said = |node: &Node| node.description().unwrap_or_default().to_owned();
        vrx.heard(question, said)
    };
    vrx.press("Join");
    let words = said(vrx, "Join this Public instance?");
    let whose = "Iris Circuitbreaker is in Aurora Transit Lounge";
    assert!(words.starts_with(whose), "{words}");
    vrx.press("Cancel");
    vrx.press("History");
    for words in ["Friends since", "Joined Aurora Transit Lounge", "VRChat"] {
        assert!(vrx.shows(words), "{words}");
    }
    vrx.press("Close");
    vrx.press("Settings");
    vrx.press("Behavior");
    assert!(vrx.shows("Opens VRX when you sign in to this computer."));
    vrx.press("Accounts");
    vrx.press("Sign out, VRChat");
    let follows = said(vrx, "Sign out of VRChat?");
    assert!(follows.len() > 20, "{follows}");
    vrx.press("Cancel");

    // A long text is there to be read, and is not said all at once.
    vrx.press("About");
    vrx.press("Show licenses");
    vrx.type_in("accesskit_consumer");
    let mut found = vrx.named().into_iter().map(|(name, _)| name);
    let part = found.find(|name| name.starts_with("accesskit_consumer"));
    vrx.press(&part.expect("a part"));
    assert!(vrx.shows("Copyright 2023 The AccessKit Authors"));
    let license = said(vrx, "accesskit_consumer");
    assert!(license.is_empty(), "{license}");
}

/// Names say what others see around a thing: how many are new, where, who and when.
fn names_tell_things_apart(vrx: &mut Vrx) {
    let waiting = vrx.store(|store| store.data.inbox.len());
    assert!(has(vrx, &format!("Inbox, {waiting} new")));
    vrx.press("Hot Instances");
    let hot = vrx.named().into_iter().map(|(name, _)| name);
    let hot: Vec<_> = hot
        .filter(|name| is_called(name, "Aurora Transit Lounge"))
        .collect();
    assert_eq!(hot.len(), 2);
    for (platform, friend) in Platform::ALL.iter().zip(["Rin", "Fern"]) {
        let words = format!("Aurora Transit Lounge, {}, Public, ", platform.info().name);
        let name = hot.iter().find(|name| name.starts_with(&words)).unwrap();
        assert!(name.contains(friend), "{name}");
    }
    vrx.press("Friends");
    assert!(vrx.shows("Mica, Join Me, Come say hi, "));
    vrx.press("Activity");
    let when = vrx.named().into_iter().find_map(|(name, _)| {
        let when = name.strip_prefix("Iris Circuitbreaker, Joined Aurora Transit Lounge, ")?;
        Some(when.to_owned())
    });
    // Right after midnight it was yesterday, and the day comes before the time.
    let when = when.unwrap();
    let mut parts = when.split(", ").take(2);
    assert!(parts.any(|part| part.contains(':')), "{when}");

    vrx.press("Inbox");
    for name in [
        "Pixel Wanderer, Sent you a friend request, Just now, ChilloutVR",
        "Accept, Pixel Wanderer",
        "Decline, Pixel Wanderer",
        "Hide, Pixel Wanderer, Sent you a friend request",
        "Join, Marlow, Archive Keeper, Lantern Garden",
    ] {
        assert!(vrx.named().iter().any(|(it, _)| it == name), "{name}");
    }
    vrx.cx.update(|cx| {
        Store::change_settings(cx, |settings| settings.language = Language::Japanese);
    });
    vrx.draw();
    let hide = "非表示, Pixel Wanderer, フレンドリクエストが届きました";
    assert!(has(vrx, "承認, Pixel Wanderer") && has(vrx, hide));
}

/// Whatever is in a popup, its title and its buttons are in the window. The rest scrolls.
fn a_long_popup_scrolls(_: &mut Vrx) {
    let vrx = &mut Vrx::open_with(true, WINDOW_HEIGHT);
    let nyx = Key::new(FIRST, "usr-nyx");
    vrx.cx.update(|cx| Store::show_history(cx, nyx));
    vrx.draw();
    vrx.change(|store| {
        let Some(Popup::History {
            told: Some(told), ..
        }) = &mut store.popup
        else {
            panic!("not a history but {:?}", store.popup);
        };
        let names = (0..9).map(|number| (format!("Name {number}"), std::time::UNIX_EPOCH));
        let (_, mut facts) = told.facts[0].clone();
        facts.names = names.collect();
        told.facts = Platform::ALL
            .iter()
            .map(|one| (*one, facts.clone()))
            .collect();
        let latest = told.entries[0].clone();
        told.entries.resize(30, latest);
    });
    let all = "Show all 9";
    let there = vrx.named();
    let there = there.iter().filter(|(label, _)| label == all).count();
    assert_eq!(there, Platform::ALL.len());
    assert!(vrx.is_in_sight("History") && vrx.is_in_sight("Close"));
    let top = |vrx: &mut Vrx| vrx.place_of(all).y;
    let begins = top(vrx);
    vrx.key("end");
    assert!(top(vrx) < begins);
    assert!(vrx.is_in_sight("History") && vrx.is_in_sight("Close"));
    vrx.key("home");
    assert_eq!(top(vrx), begins);
    vrx.key("escape");

    let vrx = &mut Vrx::open_with(true, 400.0);
    vrx.cx
        .update(|cx| Store::ask(cx, Popup::EditProfile(FIRST)));
    vrx.draw();
    assert!(vrx.is_in_sight("Save") && vrx.is_in_sight("Cancel"));
    // Tab brings every box into sight.
    for _ in 0..12 {
        vrx.key("tab");
        let on = vrx.focused().unwrap();
        assert!(vrx.is_in_sight(&on), "{on}");
    }
}

/// What happens is said by itself. What was there when a page opened is not.
fn what_happens_is_said(vrx: &mut Vrx) {
    for page in PAGES {
        vrx.press(page);
        assert_eq!(vrx.told(), Vec::<String>::new(), "{page}");
    }
    vrx.press("Friends");
    vrx.press("Iris Circuitbreaker");
    vrx.wait(1);
    assert_eq!(vrx.told(), Vec::<String>::new());
    vrx.press("Search friends");
    vrx.type_in("zzzz");
    assert_eq!(vrx.told()[0], "No friends match your search");
    vrx.press("Search");
    vrx.type_in("zzzz");
    vrx.key("enter");
    vrx.wait(1);
    assert_eq!(vrx.told(), ["No people found.", "No worlds found."]);
    vrx.press("Hot Instances");
    vrx.press("More: Min. friends");
    let least = vrx.store(|store| store.settings.hot_least);
    assert_eq!(vrx.told(), [least.to_string()]);
    vrx.press("Activity");
    vrx.press("Kept: 90 days");
    vrx.press("30 days");
    let [warning] = &vrx.told()[..] else {
        panic!("{:?}", vrx.told());
    };
    assert!(warning.starts_with("Switching to 30 days deletes saved activity"));
    vrx.press("Cancel");
    vrx.press("Inbox");
    vrx.press("Accept");
    assert_eq!(vrx.told(), [vrx.said()]);
}

/// The rooms the user was in, who was there, and none of it after it was cleared.
fn the_rooms_are_there(vrx: &mut Vrx) {
    vrx.press("Activity");
    vrx.press("Instances");
    vrx.asked.take();
    let rows = |vrx: &mut Vrx| {
        let named = vrx.named().into_iter();
        let rows = named.filter(|(name, _)| name.contains("Show who was there"));
        rows.map(|(name, _)| name).collect::<Vec<_>>()
    };
    let all = rows(vrx);
    assert!(all.len() > 4, "{all:?}");
    let with = all.iter().find(|name| name.contains("2 people")).unwrap();
    vrx.press(with);
    let friend = vrx.store(|store| {
        let friends = store.data.friends().values();
        friends
            .map(|friend| friend.name.clone())
            .collect::<Vec<_>>()
    });
    // From when to when.
    let named = vrx.named();
    let met = named.iter().filter(|(name, _)| name.contains(" to "));
    let met: Vec<_> = met.map(|(name, _)| name.clone()).collect();
    assert_eq!(met.len(), 2, "{met:?}");
    assert!(friend.iter().any(|name| met[0].starts_with(name.as_str())));
    assert!(vrx.asked.take().is_empty());
    vrx.press(&met[0]);
    assert!(vrx.store(|store| matches!(store.details, Some(Details::Person(_)))));
    vrx.key("escape");
    vrx.press(with);
    assert!(!vrx.shows(&met[0]));

    // The words can be in the world's name or in somebody's who was there.
    let (somebody, _) = met[0].split_once(',').unwrap();
    vrx.press("Names, worlds, platforms");
    vrx.type_in(&somebody.to_lowercase());
    let found = rows(vrx);
    assert!(!found.is_empty() && found.len() < all.len(), "{found:?}");
    for _ in somebody.chars() {
        vrx.key("backspace");
    }
    // The name on screen finds somebody, whatever they were called then.
    let picked = vrx.store(|store| {
        let friends = store.data.friends().values();
        let mut friends = friends.filter(|friend| friend.name == somebody);
        Key::of(friends.next().unwrap())
    });
    vrx.cx.update(|cx| {
        // They are somebody's second account on another platform.
        let (platform, _) = picked.split().unwrap();
        let mut others = Platform::ALL.iter().filter(|one| **one != platform);
        let other = Key::new(*others.next().unwrap(), "usr-nobody");
        let [account, other] = [&picked, &other].map(|one| Store::of(cx).account_of(one).unwrap());
        Store::change_settings(cx, |settings| {
            settings.linked.clear();
            settings.link(&account, &other);
            settings.linked[0].name = Some("Zephyrine".into());
        });
    });
    vrx.type_in("ZEPHYR");
    assert_eq!(rows(vrx), found);
    for _ in 0..6 {
        vrx.key("backspace");
    }
    vrx.press("Today");
    assert!(rows(vrx).len() < all.len());
    vrx.press("Custom");
    assert_eq!(rows(vrx), all);
    // The first of the month is never still to come.
    let named = vrx.named().into_iter();
    let mut first = named.filter(|(name, _)| name.ends_with(" 1") && name.split(' ').count() == 2);
    let (first, _) = first.next().expect("a month has days");
    vrx.press(&first);
    assert!(rows(vrx).len() < all.len());

    vrx.pick("Dates", "All");
    assert_eq!(rows(vrx), all);
    vrx.press("Clear");
    vrx.press("Clear");
    assert_eq!(rows(vrx), Vec::<String>::new());
    assert!(vrx.shows("No instances yet"));
}

/// Whoever looks for somebody there has to know that the list has an end.
fn a_crowd_in_an_instance_is_not_all_listed(vrx: &mut Vrx) {
    for (world, many) in [("Small Station", 200), ("Grand Station", 201)] {
        vrx.cx
            .update(|cx| pretend::met_a_crowd(cx, FIRST, world, many));
        vrx.press("Activity");
        vrx.press("Instances");
        vrx.press(world);
        assert!(vrx.shows("Passenger 7"));
        let is_cut = vrx.shows("VRX only shows the first 200 people.");
        assert_eq!(is_cut, many > 200, "{world}");
        vrx.press(world);
    }
}

/// When something happened takes as much room in every row, or the pills before it would
/// not line up.
fn every_time_fits_at_the_end_of_a_row(vrx: &mut Vrx) {
    let text = vrx.cx.update(|cx| cx.text_system().clone());
    let font = text.resolve_font(&gpui::font("Inter"));
    let size = px(TextRole::Detail.spec().size);
    // What is not in this font is Japanese, and as wide as it is high.
    let wide = |letter| text.advance(font, size, letter).map_or(size, |it| it.width);
    for language in [Language::English, Language::Japanese] {
        let ui = Ui {
            language,
            ..Ui::default()
        };
        for words in pretend::times_in_rows(&ui) {
            for line in words.lines() {
                let width: Pixels = line.chars().map(wide).sum();
                assert!(width <= px(WHEN_WIDTH), "{line}: {width}");
            }
        }
    }
}

/// When the file says nothing, the rooms that are there stay, and the user can try again.
fn the_rooms_can_be_read_again(vrx: &mut Vrx) {
    let break_it = |vrx: &mut Vrx| {
        let whole = vrx.cx.update(pretend::break_history);
        vrx.change(|_| {});
        whole
    };
    vrx.press("Activity");
    let whole = break_it(vrx);
    vrx.press("Instances");
    assert!(vrx.shows("Try again") && !vrx.shows("Show who was there"));
    vrx.press("Try again");
    assert!(vrx.shows("Try again") && !vrx.shows("No instances yet"));
    vrx.change(|store| store.history = whole);
    vrx.press("Try again");
    assert!(vrx.shows("Show who was there") && !vrx.shows("Try again"));

    let whole = break_it(vrx);
    assert!(vrx.shows("Show who was there") && vrx.shows("Try again"));
    // These were for something else.
    vrx.press("Today");
    assert!(!vrx.shows("Show who was there") && vrx.shows("Try again"));
    vrx.change(|store| store.history = whole);
    vrx.press("Try again");
    assert!(!vrx.shows("Try again"));
}

/// The memory holds so much and then lets the oldest go. Whoever went back further keeps
/// what they came to see, whatever friends do meanwhile.
fn older_activity_stays(vrx: &mut Vrx) {
    vrx.cx
        .update(|cx| pretend::went_long_ago(cx, FIRST, "Lighthouse"));
    vrx.press("Activity");
    vrx.cx.update(|cx| pretend::comes_and_goes(cx, FIRST, 2000));
    vrx.draw();
    let in_memory = |vrx: &mut Vrx| vrx.store(|store| store.data.events.len());
    let most = in_memory(vrx);
    // All rows are equally tall.
    let length = |vrx: &mut Vrx| {
        let top = vrx.place_of("Names, worlds, platforms").y;
        vrx.place_of("Show older").y - top
    };
    for _ in 0..3 {
        let before = length(vrx);
        vrx.key("end");
        vrx.press("Show older");
        let longer = length(vrx);
        assert!(longer > before);
        vrx.cx.update(|cx| pretend::comes_and_goes(cx, FIRST, 1));
        vrx.draw_once();
        assert!(vrx.shows("Show older"), "nobody waits for this");
        vrx.draw();
        assert!(length(vrx) > longer, "it only gets longer");
    }
    assert_eq!(in_memory(vrx), most);

    // VRX tidies now and then. Nothing that the user went back to is old enough to go.
    let before = length(vrx);
    vrx.cx.update(Store::tidy);
    vrx.draw_once();
    assert_eq!(length(vrx), before, "it waits for the file");
    vrx.draw();
    assert_eq!(length(vrx), before);
}

/// Whoever did something last comes first, also when only the file still knows of it.
fn recent_knows_what_is_on_file(vrx: &mut Vrx) {
    let playing = vrx.store(|store| {
        let friends = store.data.friends().values();
        let playing = friends.filter(|one| one.presence == Presence::InGame);
        playing.cloned().collect::<Vec<Friend>>()
    });
    vrx.press("Friends");
    vrx.press("Recent");
    let last_of_all = |vrx: &mut Vrx| {
        let named = vrx.named();
        let place = |friend: &&Friend| {
            let row = format!("{},", friend.name);
            named.iter().rposition(|(label, _)| label.starts_with(&row))
        };
        playing.iter().max_by_key(place).unwrap()
    };
    let last = last_of_all(vrx);
    vrx.cx.update(|cx| pretend::only_the_file_knows(cx, last));
    vrx.press("Dashboard");
    vrx.press("Friends");
    assert_ne!(last_of_all(vrx).id, last.id);
}

/// The same while the page stays open and friends do more than the memory holds.
fn recent_stays_right_while_the_page_is_open(vrx: &mut Vrx) {
    let other = Platform::ALL[1];
    let does = |vrx: &mut Vrx, platform, times| {
        vrx.cx
            .update(|cx| pretend::comes_and_goes(cx, platform, times));
        vrx.draw();
    };
    let [busy, quiet, on_file] = vrx.store(|store| {
        let all: Vec<&Friend> = store.data.friends().values().collect();
        let first = |platform| all.iter().position(|one| one.platform == platform).unwrap();
        let (busy, quiet) = (first(FIRST), first(other));
        let did_nothing = |friend: &Friend| {
            let mut events = store.data.events.iter().map(|entry| &entry.event);
            events.all(|event| event.friend_id != friend.id)
        };
        let is_it = |one: &&Friend| one.presence == Presence::Offline && did_nothing(one);
        let on_file = all.iter().position(is_it);
        [busy, quiet, on_file.unwrap()].map(|one| all[one].clone())
    });
    vrx.cx
        .update(|cx| pretend::only_the_file_knows(cx, &on_file));
    vrx.press("Friends");
    vrx.press("Recent");
    // Folds the others away, and unfolds the last one.
    for section in ["Favorites (", "In-Game (", "Online (", "Offline ("] {
        let mut named = vrx.named().into_iter().map(|(label, _)| label);
        let header = named.find(|label| label.starts_with(section));
        vrx.press(&header.unwrap());
    }
    let who = [&busy, &quiet, &on_file].map(|friend| friend.name.as_str());
    let order = |vrx: &mut Vrx| {
        let rows = vrx.named().into_iter();
        let one_of = |row: &str| {
            who.into_iter()
                .find(|who| row.starts_with(&format!("{who},")))
        };
        let order = rows.filter_map(|(row, _)| one_of(&row));
        order.collect::<Vec<&str>>()
    };
    assert_eq!(order(vrx).first(), who.last());
    does(vrx, other, 1);
    assert_eq!(order(vrx), who[1..]);
    does(vrx, FIRST, 2000);
    vrx.store(|store| {
        let mut events = store.data.events.iter().map(|entry| &entry.event);
        assert!(events.all(|event| event.friend_id != quiet.id));
    });
    assert_eq!(order(vrx), who);
}

/// What is not in memory is found, too, and only what the user looks for.
fn a_search_finds_what_is_long_ago(vrx: &mut Vrx) {
    let world = "Lighthouse";
    vrx.cx.update(|cx| pretend::went_long_ago(cx, FIRST, world));
    vrx.press("Activity");
    let is_there = |vrx: &mut Vrx| vrx.shows(&format!("Joined {world}"));
    assert!(!is_there(vrx) && vrx.shows("Show older"));
    vrx.press("Names, worlds, platforms");
    // The keyboard was left at letters of full width.
    vrx.type_in("ＬＩＧＨＴhouse");
    vrx.wait(1);
    assert!(is_there(vrx) && !vrx.shows("Went offline") && !vrx.shows("Show older"));
    for _ in 0..world.len() {
        vrx.key("backspace");
    }
    vrx.wait(1);
    assert!(!is_there(vrx));
    // Somebody with another name now is found by both. What every row says is no name.
    let who = vrx
        .cx
        .update(|cx| pretend::takes_name(cx, FIRST, "Zephyrine"));
    for typed in ["zephyr".to_owned(), who] {
        vrx.type_in(&typed);
        vrx.wait(1);
        assert!(
            vrx.shows("Was called") && vrx.shows("Show older"),
            "{typed}"
        );
        for _ in typed.chars() {
            vrx.key("backspace");
        }
    }
    vrx.type_in("wentoff");
    vrx.wait(1);
    assert!(vrx.shows("No matches"));
    for _ in 0..7 {
        vrx.key("backspace");
    }
    vrx.pick("Show", "Worlds");
    assert!(is_there(vrx) && !vrx.shows("Went offline"));
    // A longer list comes step by step.
    vrx.pick("Show", "Offline");
    assert!(!is_there(vrx));
    vrx.press("Show older");
    assert!(vrx.shows("Show older"));
    // What VRX shows stays that way.
    vrx.press("Friends");
    vrx.press("Activity");
    assert!(vrx.store(|store| format!("{:?}", store.settings.activity) == "Offline"));
    vrx.press("Clear");
    vrx.press("Clear");
    assert!(!vrx.shows("Went offline") && !vrx.shows("Show older"));
}

/// Only what came since the last look is new.
fn the_inbox_counts_what_is_new(vrx: &mut Vrx) {
    let new = |vrx: &mut Vrx| {
        vrx.cx
            .update(|cx| Store::of(cx).data.new_in_inbox(cx.global::<Ui>()))
    };
    let waiting = vrx.store(|store| store.data.inbox.len());
    assert!(waiting > 0);
    assert_eq!(new(vrx), waiting);
    vrx.press("Inbox");
    vrx.draw();
    assert_eq!(new(vrx), 0);
    vrx.press("Friends");
    vrx.change(|store| {
        let mut item = store.data.inbox[0].clone();
        // It can have waited for longer than what came before it.
        (item.id, item.at) = ("another".into(), SystemTime::UNIX_EPOCH);
        store.data.inbox.push(item);
    });
    assert_eq!(new(vrx), 1);
    assert_eq!(vrx.store(|store| store.data.inbox.len()), waiting + 1);
}

/// Some people get more requests than anybody could look through here.
fn an_inbox_that_is_full_says_so(vrx: &mut Vrx) {
    let name = FIRST.info().name;
    let more = format!("More waited on {name} than VRX shows.");
    let arrive = |vrx: &mut Vrx, ids: std::ops::Range<u64>| {
        vrx.change(|store| {
            for id in ids {
                assert!(store.data.receive(InboxItem {
                    platform: FIRST,
                    id: format!("request-{id}"),
                    from_id: format!("stranger-{id}"),
                    from: format!("Stranger {id}"),
                    what: Request::Friend,
                    at: SystemTime::UNIX_EPOCH + Duration::from_secs(id),
                }));
            }
        });
    };
    vrx.change(|store| store.data.inbox.clear());
    vrx.press("Inbox");
    arrive(vrx, 1..101);
    vrx.draw();
    assert!(vrx.shows("100 waiting") && !vrx.shows(&more));
    arrive(vrx, 101..102);
    vrx.draw();
    assert!(vrx.shows("100 waiting") && vrx.shows(&more));
    assert!(
        vrx.shows("Stranger 101")
            && !vrx.store(|store| { store.data.inbox.iter().any(|item| item.id == "request-1") })
    );
    vrx.press("Hide all");
    assert!(!vrx.shows("Nothing waiting") && vrx.shows(&more));
    // Only this platform knows whether that is over.
    vrx.change(|store| store.data.empty_inbox(FIRST));
    vrx.wait(12);
    assert!(!vrx.shows(&more));
    assert!(vrx.shows("Nothing waiting"));
}

/// A press reaches whoever stood there when the user went for the button, or nobody. News
/// moves the rows, and so does the answer to a press before.
fn a_press_in_the_inbox_reaches_the_right_person(vrx: &mut Vrx) {
    let names = ["Kai", "Mica", "Rin", "Wren"];
    let request = |number: usize| InboxItem {
        platform: Platform::ALL[number % 2],
        id: format!("request-{number}"),
        from_id: format!("stranger-{number}"),
        from: names[number].into(),
        what: Request::Friend,
        at: SystemTime::now() + Duration::from_secs(number as u64),
    };
    vrx.change(|store| store.data.inbox = [2, 1, 0].map(request).into());
    vrx.press("Inbox");
    // From the top, where the buttons with this word are.
    let all = |vrx: &mut Vrx, word: &str| {
        let named = vrx
            .named()
            .into_iter()
            .filter(|(name, _)| name.starts_with(word));
        named.map(|(_, bounds)| bounds.center()).collect::<Vec<_>>()
    };
    let waiting = |vrx: &mut Vrx| -> Vec<String> {
        vrx.store(|store| {
            store
                .data
                .inbox
                .iter()
                .map(|one| one.from.clone())
                .collect()
        })
    };
    let answers = |vrx: &mut Vrx| vrx.asked.take().contains_key("answer");
    vrx.asked.take();

    let decline = all(vrx, "Decline");
    vrx.change(|store| assert!(store.data.receive(request(3))));
    vrx.press_at(decline[0]);
    assert!(!answers(vrx) && waiting(vrx).len() == 4);
    assert!(vrx.said().contains("moved just then"));
    vrx.wait(1);
    vrx.press_at(decline[0]);
    assert!(answers(vrx));
    assert_eq!(vrx.said(), "Declined Wren’s friend request.");
    assert_eq!(waiting(vrx), ["Rin", "Mica", "Kai"]);

    // That moved them, too.
    let accept = all(vrx, "Accept")[0];
    vrx.press_at(accept);
    assert!(!answers(vrx));
    vrx.wait(1);
    // Whoever hides one after the other knows that they move.
    let hide = all(vrx, "Hide")[1];
    vrx.press_at(hide);
    vrx.press_at(hide);
    assert_eq!(waiting(vrx), ["Kai"]);
}

fn the_inbox_empties(vrx: &mut Vrx) {
    let waiting = |vrx: &mut Vrx| vrx.store(|store| store.data.inbox.len());
    vrx.press("Inbox");
    let before = waiting(vrx);
    vrx.press("Accept");
    assert!(vrx.said().ends_with("is now your friend"));
    vrx.wait(1);
    vrx.press("Hide");
    assert_eq!(waiting(vrx), before - 2);
    vrx.press("Hide all");
    assert_eq!(waiting(vrx), 0);
    // A new connection can say again what waits. That brings none of it back.
    vrx.asked.take();
    vrx.cx.update(Links::wake);
    vrx.wait(12);
    assert!(vrx.asked.take().contains_key("listen"));
    assert_eq!(waiting(vrx), 0);
}

fn activity_is_cleared_after_asking(vrx: &mut Vrx) {
    let count = |vrx: &mut Vrx| vrx.store(|store| store.data.events.len());
    vrx.press("Activity");
    let before = count(vrx);
    vrx.pick("Show", "Offline");
    vrx.press("Clear");
    assert_eq!(count(vrx), before);
    // Those entries say nothing about who a friend is.
    assert!(!vrx.shows("“Friends since” and “Earlier names”"));
    vrx.press("Clear");
    let after = count(vrx);
    assert!((1..before).contains(&after), "only one kind is gone");
    vrx.pick("Show", "All");
    vrx.press("Clear");
    assert!(vrx.shows("“Friends since” and “Earlier names”"));
    vrx.press("Clear");
    assert!(vrx.store(|store| store.data.events.is_empty() && store.popup.is_none()));
}

/// A shorter time says first that it deletes something.
fn activity_is_kept_as_long_as_the_user_wants(vrx: &mut Vrx) {
    let kept = |vrx: &mut Vrx| vrx.store(|store| store.settings.keep_for);
    vrx.press("Activity");
    vrx.press("Kept: 90 days");
    vrx.press("1 year");
    assert_eq!(kept(vrx), KeepFor::Year);
    vrx.press("30 days");
    assert_eq!(kept(vrx), KeepFor::Year);
    assert!(vrx.shows("earlier names of friends that are older than that"));
    vrx.press("Cancel");
    assert_eq!(kept(vrx), KeepFor::Year);
    vrx.press("Kept: 1 year");
    vrx.press("30 days");
    vrx.press("Switch and delete");
    assert_eq!(kept(vrx), KeepFor::Month);
    assert_eq!(vrx.store(|store| store.popup.clone()), None);
}

/// A damaged history begins anew, says so on every page, and leads to the backups. One of a
/// newer VRX stays as it is. Neither is about a full disk.
fn a_history_that_does_not_open_says_why(vrx: &mut Vrx) {
    const DAMAGED: &str = "Your saved history is damaged";
    let folder = std::env::temp_dir().join(format!("vrx-not-open-{}", std::process::id()));
    std::fs::create_dir_all(&folder).unwrap();
    let home = folder.clone();
    let give = move |store: &mut Store| store.backups = Backups::new(Some(home));
    vrx.cx.update(|cx| Store::change(cx, give));
    let backup = std::env::temp_dir().join(format!("vrx-not-open-{}.db", std::process::id()));
    *vrx.computer.picks.lock().unwrap() = Some(backup.clone());
    vrx.press("Activity");
    vrx.press("Kept: 90 days");
    vrx.press("Back up…");
    vrx.press("Close");
    let is_damaged = |vrx: &mut Vrx, name: &str| {
        let file = folder.join(name);
        std::fs::write(&file, "damaged").unwrap();
        vrx.cx.update(|cx| pretend::use_history(cx, &file));
        vrx.draw();
    };
    is_damaged(vrx, "history.db");
    for page in ["Friends", "Activity"] {
        vrx.press(page);
        assert!(vrx.shows(DAMAGED) && vrx.shows("history.damaged.db"));
    }
    assert!(!vrx.shows("VRX can’t save activity") && !vrx.shows("disk"));
    vrx.press("Restore…");
    assert!(vrx.shows("Your backups"));
    vrx.press("Close");
    vrx.press("Close");
    assert!(!vrx.shows(DAMAGED));

    // Once the history is back, there is nothing more to say.
    is_damaged(vrx, "another.db");
    assert!(vrx.shows(DAMAGED) && vrx.shows("history.damaged-2.db"));
    vrx.press("Activity");
    vrx.press("Restore…");
    vrx.press("Choose a file…");
    vrx.press("Choose a file…");
    assert_eq!(vrx.said(), "Backup restored.");
    assert!(!vrx.shows(DAMAGED));
    assert!(vrx.store(|store| store.settings.history_began_anew.is_none()));
    std::fs::remove_file(backup).unwrap();

    let newer = folder.join("newer.db");
    let made = rusqlite::Connection::open(&newer).unwrap();
    let from_a_newer = "PRAGMA application_id = 1448237160; PRAGMA user_version = 99";
    made.execute_batch(from_a_newer).unwrap();
    drop(made);
    vrx.cx.update(|cx| pretend::use_history(cx, &newer));
    vrx.draw();
    vrx.change(|_| {});
    assert!(vrx.shows("A newer VRX saved your activity") && !vrx.shows(DAMAGED));
    assert!(!vrx.shows("disk"));
    std::fs::remove_dir_all(folder).ok();
}

/// What is older than the user keeps anything does not come back, and that is no secret.
fn a_restore_says_what_stays_away(vrx: &mut Vrx) {
    // Only a platform's clock makes something too old.
    vrx.asked.say_that_it_is(Some(SystemTime::now()));
    let all = std::env::temp_dir().join(format!("vrx-older-back-{}", std::process::id()));
    let (home, file) = (all.join("vrx"), all.join("mine.db"));
    std::fs::create_dir_all(&home).unwrap();
    let give = move |store: &mut Store| store.backups = Backups::new(Some(home));
    vrx.cx.update(|cx| Store::change(cx, give));
    *vrx.computer.picks.lock().unwrap() = Some(file.clone());
    vrx.press("Activity");
    vrx.press("Kept: 90 days");
    vrx.press("Back up…");
    vrx.press("Close");
    let backup = rusqlite::Connection::open(&file).unwrap();
    let older = "UPDATE events SET at = 5 WHERE id = (SELECT MAX(id) FROM events)";
    assert_eq!(backup.execute(older, []), Ok(1));
    drop(backup);
    let restore = |vrx: &mut Vrx, kept: &str| {
        vrx.press(kept);
        vrx.press("Restore…");
        vrx.press("Choose a file…");
        let warns = vrx.shows("so anything older in the backup won’t come back");
        vrx.press("Choose a file…");
        let said = vrx.said();
        assert!(said.starts_with("Backup restored."), "{said}");
        (warns, said.contains("What is older than the time you keep"))
    };
    let count = |vrx: &mut Vrx| vrx.store(|store| store.data.events.len());
    assert_eq!(restore(vrx, "Kept: 90 days"), (true, true));
    let without = count(vrx);
    vrx.press("Kept: 90 days");
    vrx.press("Forever");
    vrx.press("Close");
    assert_eq!(restore(vrx, "Kept: Forever"), (false, false));
    assert_eq!(count(vrx), without + 1);
    // What was there before the restores is in the folder now.
    vrx.press("Clear");
    assert!(vrx.shows(BACKUPS_STAY));
    vrx.press("Cancel");
    std::fs::remove_dir_all(all).unwrap();
}

/// They keep what the user is about to delete.
const BACKUPS_STAY: &str = "Backups you already have keep the history in them";

/// By hand and by themselves, and no platform hears of any of it.
fn backups_are_made_and_restored(vrx: &mut Vrx) {
    let all = std::env::temp_dir().join(format!("vrx-backups-{}", std::process::id()));
    let (home, elsewhere) = (all.join("vrx"), all.join("elsewhere"));
    for folder in [&home, &elsewhere] {
        std::fs::create_dir_all(folder).unwrap();
    }
    let folder = home.clone();
    let give = move |store: &mut Store| store.backups = Backups::new(Some(folder));
    vrx.cx.update(|cx| Store::change(cx, give));
    let file = elsewhere.join("mine.db");
    let picks = |vrx: &Vrx, path: &std::path::Path| {
        *vrx.computer.picks.lock().unwrap() = Some(path.to_owned());
    };
    let is_starred = |vrx: &mut Vrx| {
        let iris = Key::new(FIRST, "usr-iris");
        vrx.store(move |store| store.is_starred(&iris))
    };
    let events = |vrx: &mut Vrx| vrx.store(|store| store.data.events.len());
    let turn_star = |vrx: &mut Vrx| {
        let iris = Key::new(FIRST, "usr-iris");
        vrx.cx.update(|cx| {
            let account = Store::of(cx).account_of(&iris).unwrap();
            Store::keep(cx, &account, |kept| kept.is_starred = !kept.is_starred);
        });
        vrx.draw();
    };
    vrx.asked.take();

    let (stars, had) = (is_starred(vrx), events(vrx));
    picks(vrx, &file);
    vrx.press("Activity");
    vrx.press("Kept: 90 days");
    vrx.press("Back up…");
    let ended = vrx.store(|store| format!("{:?}", store.backups.ended));
    assert_eq!(ended, "Some(BackedUp)");
    assert!(file.exists());
    vrx.press("Close");

    vrx.press("Clear");
    vrx.press("Clear");
    turn_star(vrx);
    assert_eq!(events(vrx), 0);
    vrx.press("Kept: 90 days");
    vrx.press("Restore…");
    vrx.press("Choose a file…");
    vrx.press("Cancel");
    assert_eq!(events(vrx), 0);
    vrx.press("Kept: 90 days");
    vrx.press("Restore…");
    vrx.press("Choose a file…");
    vrx.press("Choose a file…");
    assert_eq!(vrx.said(), "Backup restored.");
    assert_eq!((is_starred(vrx), events(vrx)), (stars, had));

    // What was there before is among the backups now.
    vrx.press("Settings");
    vrx.press("Accounts");
    vrx.press("Restore…");
    assert!(vrx.shows("Your backups"));
    let safety = vrx.named().into_iter().map(|(label, _)| label);
    let safety = safety.filter(|label| label.starts_with("Restore "));
    let safety = safety.collect::<Vec<_>>();
    let [safety] = safety.as_slice() else {
        panic!("{safety:?}");
    };
    vrx.press(safety);
    vrx.press("Restore");
    assert_eq!((is_starred(vrx), events(vrx)), (!stars, 0));
    let copies = |vrx: &mut Vrx| {
        vrx.store(|store| {
            let copies = store.backups.copies.iter();
            copies.map(|copy| copy.file.clone()).collect::<Vec<_>>()
        })
    };
    let had = copies(vrx).len();
    assert_eq!(had, 2, "what there was before the first one stays, too");

    // A file that is something else changes nothing.
    std::fs::write(&file, "something else").unwrap();
    vrx.press("Restore…");
    vrx.press("Choose a file…");
    vrx.press("Choose a file…");
    assert!(vrx.said().starts_with("That file isn’t a VRX backup"));

    vrx.pick("Back up automatically", "On");
    assert_eq!(copies(vrx).len(), 3);
    // It is a day until the next one.
    vrx.wait(20 * 60);
    assert_eq!(copies(vrx).len(), 3);
    // VRX's own things are no place for them.
    picks(vrx, &home);
    vrx.press("Change folder…");
    assert!(vrx.said().starts_with("VRX can’t save in that folder"));
    picks(vrx, &elsewhere);
    vrx.press("Change folder…");
    // It is empty, so it was time for one. What was there before the restores stays in
    // the list.
    assert_eq!(copies(vrx).len(), 3);
    let there = std::fs::read_dir(&elsewhere).unwrap();
    let there = there.filter(|file| {
        let name = file.as_ref().unwrap().file_name();
        name.to_string_lossy().starts_with("vrx-backup-")
    });
    assert_eq!(there.count(), 1);
    vrx.press("Use VRX’s folder");
    let own = std::fs::read_dir(home.join("backups")).unwrap().count();
    assert_eq!(own, 3);

    // Whoever opens the list sees what is in the folder now.
    let folder = home.clone();
    vrx.cx.update(|cx| {
        Store::change_settings(cx, |settings| settings.backs_up = false);
        Store::change(cx, |store| store.backups = Backups::new(Some(folder)));
    });
    vrx.press("Activity");
    vrx.press("Kept: 90 days");
    assert!(!vrx.shows(BACKUPS_STAY));
    vrx.press("Until VRX closes");
    let folder = home.join("backups");
    assert!(vrx.shows(BACKUPS_STAY) && vrx.shows(&folder.to_string_lossy()));
    vrx.press("Cancel");
    vrx.press("Kept: 90 days");
    vrx.press("Restore…");
    assert_eq!(copies(vrx).len(), 3);
    vrx.press("Close");
    vrx.press("Settings");
    vrx.press("Accounts");
    // Those pages ask how many people are playing.
    vrx.asked.take();

    picks(vrx, &elsewhere.join("export.json"));
    vrx.press("Export…");
    assert!(vrx.said().starts_with("Saved. Friends: "), "{}", vrx.said());
    let exported = std::fs::read_to_string(elsewhere.join("export.json")).unwrap();
    assert!(exported.contains("Iris"));
    let exported: serde_json::Value = serde_json::from_str(&exported).unwrap();
    let friends = &exported["platforms"][FIRST.info().name]["friends"];
    let friends = friends.as_array().unwrap();
    let iris = friends.iter().find(|one| one["id"] == "usr-iris").unwrap();
    assert_eq!(iris["favorite"], !stars);
    assert!(iris["note"].is_string());
    let links = exported["linkedFriends"].as_array().unwrap();
    assert!(!links.is_empty());
    assert!(vrx.asked.take().is_empty());

    // Whoever is open may be somebody else after a restore, and nobody pressed to see
    // them. What VRX does by itself at the moment comes to its end first.
    let copy = vrx.store(|store| {
        let mut copies = store.backups.copies.iter();
        // The other kind goes at some point.
        let is_due = |file: &std::path::Path| file.to_string_lossy().contains("vrx-backup-");
        copies.find(|copy| is_due(&copy.file)).cloned().unwrap()
    });
    let iris = Key::new(FIRST, "usr-iris");
    vrx.cx.update(|cx| {
        Store::open(cx, Details::Person(iris.clone()));
        Store::ask(cx, Popup::Identities(iris));
        Store::change_settings(cx, |settings| settings.linked.clear());
    });
    vrx.draw();
    vrx.asked.take();
    vrx.cx.update(|cx| {
        Backups::look(cx);
        Backups::restore(cx, &copy);
    });
    vrx.draw();
    assert_eq!(vrx.said(), "Backup restored.");
    let (is_open, links) = vrx.store(|store| {
        let is_open = store.details.is_some() || store.popup.is_some();
        (is_open, store.settings.linked.len())
    });
    assert!(!is_open && links > 0);
    assert!(vrx.asked.take().is_empty());

    // Nothing changes while the settings cannot be saved. After a crash, older ones in
    // the file would look like what the user changed since.
    let settings = SettingsFile::open(&home).unwrap();
    let saved = settings.clone();
    vrx.cx.update(|cx| {
        cx.global_mut::<Store>().saves_to(Some(settings));
        Store::change_settings(cx, |settings| settings.linked.clear());
    });
    let in_the_way = home.join("settings.new");
    std::fs::create_dir(&in_the_way).unwrap();
    let restore = |vrx: &mut Vrx| {
        vrx.cx.update(|cx| Backups::restore(cx, &copy));
        vrx.draw();
        vrx.store(|store| store.settings.linked.len())
    };
    assert_eq!(restore(vrx), 0);
    assert!(vrx.said().starts_with("The backup couldn’t be restored"));
    std::fs::remove_dir(&in_the_way).unwrap();
    assert_eq!(restore(vrx), links);
    assert_eq!(vrx.said(), "Backup restored.");
    let now = vrx.store(|store| store.settings.clone());
    assert_eq!(saved.load(), now.into());

    // The settings said nothing about friends. Until VRX knows whether it was cut off in
    // a restore, it saves nothing: that would look as if the user had deleted them.
    vrx.cx.update(|cx| {
        cx.global_mut::<Store>().known = Known::default();
        Backups::finish_restoring(cx);
        Store::change_settings(cx, |settings| settings.linked.clear());
        Store::save_now(cx);
    });
    assert_eq!(saved.load().settings.linked.len(), links);
    vrx.wait(2);
    assert_eq!(saved.load().settings.linked.len(), 0);

    // This VRX writes nothing over what a newer one saved, and says so.
    const NEWER: &str = "A newer VRX saved your settings";
    vrx.draw();
    assert!(!vrx.shows(NEWER));
    let newer = r#"{"format": 1000}"#;
    std::fs::write(home.join("settings.json"), newer).unwrap();
    saved.load();
    vrx.change(|store| store.settings.linked.clear());
    vrx.cx.update(Store::save_now);
    vrx.draw();
    assert!(vrx.shows(NEWER));
    let kept = std::fs::read_to_string(home.join("settings.json"));
    assert_eq!(kept.unwrap(), newer);
    vrx.cx.update(|cx| cx.global_mut::<Store>().saves_to(None));

    // A VRX that keeps nothing has nothing to copy.
    let give = |store: &mut Store| store.backups = Backups::new(None);
    vrx.cx.update(|cx| Store::change(cx, give));
    std::fs::remove_file(&file).unwrap();
    picks(vrx, &file);
    vrx.cx.update(Backups::save_as);
    vrx.cx.update(|cx| Backups::restore(cx, &copy));
    vrx.draw();
    assert!(!file.exists());
    assert_eq!(vrx.store(|store| store.backups.work()), None);
    std::fs::remove_dir_all(all).unwrap();
}

/// Notes and stars are worth a copy while no history is kept, too, and a file the user
/// picked comes back wherever the folder for backups went.
fn notes_are_backed_up_without_the_history(vrx: &mut Vrx) {
    let all = std::env::temp_dir().join(format!("vrx-only-notes-{}", std::process::id()));
    let (home, gone) = (all.join("vrx"), all.join("a drive that is away"));
    std::fs::create_dir_all(&home).unwrap();
    let (folder, file) = (home.clone(), all.join("mine.db"));
    let give = move |store: &mut Store| store.backups = Backups::new(Some(folder));
    vrx.cx.update(|cx| Store::change(cx, give));
    let iris = Key::new(FIRST, "usr-iris");
    let account = vrx.store(|store| store.account_of(&iris).unwrap());
    let write = |vrx: &mut Vrx, note: &str| {
        vrx.cx
            .update(|cx| Store::keep(cx, &account, |kept| kept.note = note.into()));
        vrx.draw();
    };
    let note = |vrx: &mut Vrx| vrx.store(|store| store.settings.kept(&account).note);
    let count = |vrx: &mut Vrx| vrx.store(|store| store.data.events.len());
    let names = |vrx: &mut Vrx| {
        vrx.store(|store| {
            let copies = store.backups.copies.iter();
            let names = copies.map(|copy| copy.file.file_name().unwrap().to_owned());
            names
                .map(|name| name.into_string().unwrap())
                .collect::<Vec<_>>()
        })
    };
    *vrx.computer.picks.lock().unwrap() = Some(file.clone());

    vrx.press("Activity");
    vrx.press("Kept: 90 days");
    vrx.press("Until VRX closes");
    vrx.press("Switch and delete");
    write(vrx, "keep this");
    vrx.press("Kept: Until VRX closes");
    vrx.press("Back up…");
    assert!(file.exists());
    vrx.press("Close");
    vrx.press("Settings");
    vrx.press("Accounts");
    vrx.pick("Back up automatically", "On");
    let made = names(vrx);
    assert!(
        made.len() == 1 && made[0].starts_with("vrx-notes-"),
        "{made:?}"
    );

    // While nothing is kept, only what is no history comes back.
    let restore = |vrx: &mut Vrx| {
        vrx.press("Restore…");
        vrx.press("Choose a file…");
        vrx.press("Choose a file…");
    };
    write(vrx, "something else");
    restore(vrx);
    assert_eq!(vrx.said(), "Backup restored.");
    assert_eq!(note(vrx), "keep this");

    // It has none, so it takes none away either.
    vrx.press("Activity");
    vrx.press("Kept: Until VRX closes");
    vrx.press("1 year");
    vrx.press("Close");
    vrx.cx
        .update(|cx| pretend::went_long_ago(cx, FIRST, "Lighthouse"));
    vrx.draw();
    let had = count(vrx);
    assert!(had > 0);
    write(vrx, "something else");
    vrx.cx.update(|cx| {
        let chosen = Some(gone.clone());
        Store::change_settings(cx, |settings| settings.backup_folder = chosen);
    });
    vrx.press("Settings");
    vrx.press("Accounts");
    vrx.press("Restore…");
    vrx.press("Choose a file…");
    vrx.press("Choose a file…");
    assert!(
        vrx.said()
            .ends_with("so the copy of what you had is in VRX’s folder.")
    );
    assert_eq!((note(vrx), count(vrx)), ("keep this".to_owned(), had));
    // That copy is there to pick beside the one before, also once the drive is back.
    let safeties = |vrx: &mut Vrx| {
        let all = names(vrx).into_iter();
        all.filter(|name| name.starts_with("vrx-safety-"))
            .collect::<Vec<_>>()
    };
    let set_aside = safeties(vrx);
    assert_eq!(set_aside.len(), 2);
    // Whoever deletes something hears where the copies of it are.
    let named = |vrx: &mut Vrx| {
        vrx.press("Activity");
        vrx.press("Clear");
        let folders = [&home.join("backups"), &gone];
        let named = folders.map(|folder| vrx.shows(&folder.to_string_lossy()));
        vrx.press("Cancel");
        vrx.press("Settings");
        vrx.press("Accounts");
        named
    };
    assert_eq!(named(vrx), [true, false]);
    std::fs::create_dir(&gone).unwrap();
    vrx.press("Restore…");
    assert_eq!(safeties(vrx), set_aside);
    vrx.press("Close");
    // By now it was time for a backup there.
    assert_eq!(named(vrx), [true, true]);
    vrx.press("Use VRX’s folder");
    let (safeties, others): (Vec<_>, Vec<_>) = names(vrx)
        .into_iter()
        .partition(|name| name.starts_with("vrx-safety-"));
    assert_eq!(safeties.len(), 2);
    // One with the history was missing until now.
    let is_whole = |name: &&String| name.starts_with("vrx-backup-");
    assert_eq!(others.iter().filter(is_whole).count(), 1, "{others:?}");
    // A drive can be back, and nobody may write to it.
    if cfg!(unix) {
        vrx.cx.update(|cx| {
            let chosen = Some(gone.clone());
            Store::change_settings(cx, |settings| settings.backup_folder = chosen);
        });
        let before = gone.metadata().unwrap().permissions();
        let mut only_reads = before.clone();
        only_reads.set_readonly(true);
        std::fs::set_permissions(&gone, only_reads).unwrap();
        write(vrx, "something else");
        restore(vrx);
        std::fs::set_permissions(&gone, before).unwrap();
        assert!(
            vrx.said()
                .ends_with("so the copy of what you had is in VRX’s folder.")
        );
        assert_eq!(note(vrx), "keep this");
    }
    std::fs::remove_dir_all(all).unwrap();
}

/// Another app is on this computer: what the button for it says, its file, and the folder
/// that all of this is in.
fn there_is_another_app(vrx: &mut Vrx) -> (String, PathBuf, PathBuf) {
    let all = std::env::temp_dir().join(format!("vrx-other-app-{}", std::process::id()));
    let (home, apps) = (all.join("vrx"), all.join("apps"));
    std::fs::create_dir_all(&home).unwrap();
    let app = vrx.store(|store| {
        let adapter = store.accounts.adapter(FIRST).unwrap();
        adapter.other_app().unwrap()
    });
    *vrx.computer.apps.lock().unwrap() = Some(apps.clone());
    let give = move |store: &mut Store| store.backups = Backups::new(Some(home));
    vrx.cx.update(|cx| Store::change(cx, give));
    let bring = format!("Bring in from {}", app.name);
    (bring, apps.join(app.file), all)
}

/// It knows since when whoever is signed in is a friend of Iris, and what she was called.
fn it_knows_iris(vrx: &mut Vrx, file: &Path) {
    let account = vrx.store(|store| store.links.owner(FIRST).unwrap().account);
    let table: String = account
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .collect();
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    let theirs = rusqlite::Connection::open(file).unwrap();
    let friends = format!(
        "CREATE TABLE {table}_friend_log_history (id INTEGER PRIMARY KEY, created_at TEXT,
             type TEXT, user_id TEXT, display_name TEXT, previous_display_name TEXT);
         INSERT INTO {table}_friend_log_history VALUES
             (1, '2025-01-02T03:04:05.000Z', 'Friend', 'usr-iris', 'Iris', NULL),
             (2, '{}', 'DisplayName', 'usr-iris', 'Iris', 'Before');",
        jiff::Timestamp::now() - jiff::SignedDuration::from_hours(100 * 24)
    );
    theirs.execute_batch(&friends).unwrap();
    theirs.close().unwrap();
}

/// Since when somebody is a friend is only saved for whom VRX knows as one. When some did not
/// come this time, that can lack for them, and VRX says so.
fn another_apps_history_can_lack_some_friends(vrx: &mut Vrx) {
    let (bring, file, all) = there_is_another_app(vrx);
    let lacks = format!(
        "Some of your {} friends aren’t loaded yet.",
        FIRST.info().name
    );
    for (key, brings, is_whole) in [
        ("key", "friends since: 1", true),
        // The friends are known from the time before.
        (GAPS, "had nothing new to bring in", false),
    ] {
        sign_in(vrx, key);
        vrx.press("Activity");
        if is_whole {
            it_knows_iris(vrx, &file);
        }
        vrx.press("Kept: 90 days");
        vrx.press(&bring);
        assert!(vrx.shows(brings), "{key}");
        assert_eq!(vrx.shows(&lacks), !is_whole, "{key}");
        vrx.key("escape");
        vrx.cx.update(|cx| Accounts::sign_out(cx, FIRST));
        vrx.draw();
    }
    std::fs::remove_dir_all(all).unwrap();
}

/// What another app kept comes along when the user presses for it, and no platform
/// hears of it.
fn another_apps_history_comes_along(vrx: &mut Vrx) {
    let (bring, file, all) = there_is_another_app(vrx);
    let ended = |vrx: &mut Vrx| vrx.store(|store| format!("{:?}", store.backups.ended));

    // Nobody is told to sign in who did, or who has no use for it.
    let sign_out = |cx: &mut gpui::App| Accounts::sign_out(cx, FIRST);
    let signs_in = |vrx: &mut Vrx| {
        vrx.cx
            .update(|cx| Accounts::sign_in(cx, FIRST, "Rin".into(), Secret::new("key")));
        vrx.draw();
    };
    let turns_off = |vrx: &mut Vrx| {
        vrx.press("Settings");
        vrx.press("Accounts");
        assert!(vrx.shows(&format!("Sign in to {} first.", FIRST.info().name)));
        vrx.pick(FIRST.info().name, "Off");
        vrx.pick(FIRST.info().name, "On");
    };
    for then in [turns_off as fn(&mut Vrx), signs_in] {
        vrx.cx.update(sign_out);
        vrx.press("Activity");
        vrx.press("Kept: 90 days");
        vrx.press(&bring);
        assert!(ended(vrx).contains("SignedOut"), "{}", ended(vrx));
        vrx.key("escape");
        then(vrx);
        assert_eq!(ended(vrx), "None");
    }
    // Before VRX knows who the friends are, it cannot save since when.
    vrx.cx.update(sign_out);
    vrx.draw();
    vrx.cx
        .update(|cx| Accounts::sign_in(cx, FIRST, "Kai".into(), Secret::new(SILENT)));
    vrx.press("Activity");
    vrx.press("Kept: 90 days");
    vrx.press(&bring);
    assert!(ended(vrx).contains("NoFriends"), "{}", ended(vrx));
    let not_yet = format!("Your {} friends aren’t loaded yet.", FIRST.info().name);
    assert!(vrx.shows(&not_yet));
    vrx.key("escape");
    vrx.cx.update(sign_out);
    vrx.draw();
    signs_in(vrx);
    vrx.asked.take();

    vrx.press("Activity");
    vrx.press("Kept: 90 days");
    vrx.press(&bring);
    assert!(ended(vrx).contains("NotFound"), "{}", ended(vrx));

    it_knows_iris(vrx, &file);
    vrx.asked.say_that_it_is(Some(SystemTime::now()));
    vrx.press(&bring);
    assert!(
        ended(vrx).contains("friends: 1, names: 0, has_older: true"),
        "{}",
        ended(vrx)
    );
    // The computer's clock is ahead, and the platform knows it.
    let day = Duration::from_secs(24 * 60 * 60);
    vrx.asked.say_that_it_is(Some(SystemTime::now() - 50 * day));
    vrx.press(&bring);
    assert!(
        ended(vrx).contains("friends: 0, names: 1, has_older: false"),
        "{}",
        ended(vrx)
    );
    assert!(vrx.asked.take().is_empty());

    // What they were called is not on this page, and Clear takes it along, also when
    // nothing else is left.
    vrx.key("escape");
    vrx.pick("Show", "Friends list");
    for _ in 0..2 {
        vrx.press("Clear");
        vrx.press("Clear");
        vrx.press("Kept: 90 days");
        vrx.press(&bring);
        assert!(ended(vrx).contains("names: 1"), "{}", ended(vrx));
        vrx.key("escape");
    }
    vrx.pick("Show", "Offline");
    vrx.press("Clear");
    vrx.press("Clear");
    assert!(vrx.heard("Clear", Node::is_disabled));
    std::fs::remove_dir_all(all).unwrap();
}

fn a_starred_world_is_a_favorite(vrx: &mut Vrx) {
    vrx.press("Explore");
    vrx.press("Favorites");
    assert!(!vrx.shows("Aurora Transit Lounge"));
    vrx.press("Popular now");
    vrx.press("Aurora Transit Lounge");
    star(vrx, "Aurora Transit Lounge");
    vrx.key("escape");
    vrx.press("Favorites");
    assert!(vrx.shows("Aurora Transit Lounge"));
}

fn another_avatar_can_be_worn(vrx: &mut Vrx) {
    vrx.press("Avatars");
    vrx.press("Paper Crane");
    vrx.wait(1);
    asked(vrx);
    vrx.press("Wear this avatar");
    assert_eq!(asked(vrx), [("wear", 1)], "VRX knows what is worn now");
    let worn = vrx.store(|store| {
        let worn = store.data.worn.values();
        worn.map(|avatar| avatar.name.clone()).collect::<Vec<_>>()
    });
    assert!(worn.contains(&"Paper Crane".to_owned()));
    assert_eq!(worn.len(), Platform::ALL.len());
    assert_eq!(vrx.said(), "You are now wearing Paper Crane");
    assert!(vrx.shows("You’re wearing this"));
}

/// Some platforms leave things about an avatar out of the list, and only those are asked.
fn an_avatar_is_only_asked_about_when_there_is_more(vrx: &mut Vrx) {
    vrx.press("Avatars");
    asked(vrx);
    for (platform, name) in Platform::ALL.iter().zip(["Paper Crane", "Harbor Otter"]) {
        vrx.press(name);
        let has_more = vrx_platforms::adapter(*platform).has_more_about_avatars();
        let expected: &[_] = if has_more { &[("avatar", 1)] } else { &[] };
        assert_eq!(asked(vrx), expected, "{name}");
        vrx.key("escape");
    }
}

fn do_not_disturb_goes_on_and_off(vrx: &mut Vrx) {
    let bell = "Do not disturb. Choose how long.";
    let is_open = |vrx: &mut Vrx| vrx.store(|store| store.choosing.is_some());
    vrx.press(bell);
    assert!(is_open(vrx));
    // The cover over the bell closes the menu again.
    vrx.press(bell);
    assert!(!is_open(vrx));
    vrx.press(bell);
    vrx.key("escape");
    assert!(!is_open(vrx));
    vrx.press(bell);
    // Arrows go from one to the next, and stay in the menu.
    assert!(vrx.heard(bell, |node| node.is_expanded()).unwrap());
    let first = vrx.focused().unwrap();
    vrx.key("down");
    let second = vrx.focused().unwrap();
    vrx.key("down");
    assert!(![&first, &second].contains(&&vrx.focused().unwrap()));
    vrx.key("up");
    assert_eq!(vrx.focused().unwrap(), second);
    vrx.key("up");
    vrx.key("up");
    assert_ne!(vrx.focused().unwrap(), first, "it goes around");
    vrx.key("down");
    assert_eq!(vrx.focused().unwrap(), first);
    vrx.key("escape");
    assert!(!is_open(vrx));
    vrx.press(bell);
    vrx.press(&second);
    assert!(vrx.store(|store| store.settings.quiet.is_some()));
    assert!(vrx.shows("Do not disturb is on. Turn off."));
    vrx.press("Do not disturb is on. Turn off.");
    assert!(vrx.store(|store| store.settings.quiet.is_none()));
}

const PICK_ONE: &str = "Pick a friend with the bell in their details.";
const PICKED_LATER: &str = "The friends you picked show here once your friends list loads.";

/// Picks somebody on the first platform.
fn pick_for_alerts(vrx: &mut Vrx, id: &str) {
    let friend = Key::new(FIRST, id);
    let mine = vrx.store(|store| store.keeper(&friend)).unwrap();
    vrx.cx.update(|cx| {
        Store::change_personal(cx, &mine, |mine| {
            mine.alerts.insert(friend);
        });
    });
    vrx.draw();
}

fn alerts_are_picked_in_the_settings(vrx: &mut Vrx) {
    vrx.press("Settings");
    vrx.press("Notifications");
    for (kind, name) in [
        (AlertKind::Online, "Friend comes online"),
        (AlertKind::FriendRequest, "Friend request received"),
    ] {
        let is_on = |store: &Store| store.settings.alerts.contains(&kind);
        assert!(!vrx.store(is_on), "every alert starts off");
        vrx.pick(name, "On");
        assert!(vrx.store(is_on));
    }
    vrx.pick("Friend comes online", "Off");
    assert_eq!(
        vrx.store(|store| store.settings.alerts.clone()),
        [AlertKind::FriendRequest].into()
    );
    // Those who were picked are not lost while the list of friends is.
    vrx.pick("Who alerts you", "Picked friends");
    assert!(vrx.shows(PICK_ONE) && !vrx.shows(PICKED_LATER));
    pick_for_alerts(vrx, "usr-iris");
    assert!(vrx.shows("Iris Circuitbreaker"));
    assert!(!vrx.shows(PICK_ONE) && !vrx.shows(PICKED_LATER));
    vrx.pick("Do not disturb", "3 hours");
    let hours = vrx.store(|store| store.settings.quiet.and_then(|quiet| quiet.hours));
    assert_eq!(hours, Some(3));
    assert!(vrx.computer.alerts().is_empty());
    vrx.press("Show an alert");
    assert_eq!(vrx.computer.alerts().len(), 1);
}

fn alerts_can_go_to_the_headset(vrx: &mut Vrx) {
    vrx.press("Settings");
    vrx.press("Notifications");
    assert!(!vrx.shows("Send a test"));
    vrx.pick("Alerts in VR", "On");
    vrx.pick("Time on screen", "Long");
    vrx.press("Send a test");
    assert_eq!(vrx.computer.alerts_in_vr().len(), 1);
    assert!(vrx.computer.alerts().is_empty());
    assert_eq!(vrx.said(), "Sent. Is XSOverlay open?");
    vrx.computer.has_no_headset.store(true, Ordering::Relaxed);
    vrx.press("Send a test");
    assert_eq!(vrx.said(), "Couldn’t send.");
    // The rest goes on without it.
    vrx.press("Show an alert");
    assert_eq!(vrx.computer.alerts().len(), 1);
}

fn all_licenses_can_be_read(vrx: &mut Vrx) {
    vrx.press("Settings");
    vrx.press("About");
    vrx.press("Show licenses");
    // VRX itself is first, and all others are there.
    assert!(vrx.shows("VRX, MIT"));
    // Whoever comes back to the list finds it where they left it.
    vrx.key("tab");
    for _ in 0..30 {
        vrx.key("down");
    }
    let row = vrx.focused().unwrap();
    vrx.key("enter");
    assert!(!vrx.shows(&row));
    vrx.press("Back");
    assert!(vrx.shows(&row) && !vrx.shows("VRX, MIT"));

    vrx.type_in("sil open");
    assert!(!vrx.shows(&row));
    for _ in 0.."sil open".len() {
        vrx.key("backspace");
    }
    vrx.type_in("mozilla found");
    // The button that empties the search comes first.
    vrx.key("tab");
    vrx.key("tab");
    let first = vrx.focused().unwrap();
    vrx.key("down");
    let second = vrx.focused().unwrap();
    assert!(
        first != second && second.contains(", "),
        "{first}, {second}"
    );
    vrx.key("up");
    assert_eq!(vrx.focused().unwrap(), first);

    let (name, license) = first.split_once(", ").unwrap();
    let text = format!("License text of {name}");
    vrx.key("enter");
    assert!(vrx.shows(&text) && !vrx.shows(&second), "{license}");
    vrx.key("tab");
    vrx.key("tab");
    assert_eq!(vrx.focused().as_deref(), Some(text.as_str()));
    let begins = |vrx: &mut Vrx| {
        let mut read = vrx.read().into_iter();
        let first = read.find(|(words, _)| words.starts_with("Copyright"));
        first.unwrap().1.top()
    };
    let before = begins(vrx);
    vrx.key("down");
    assert!(begins(vrx) < before);
    vrx.key("home");
    assert_eq!(begins(vrx), before);

    vrx.press("Back");
    assert!(vrx.shows(&second));
    vrx.key("escape");
    assert!(!vrx.shows(&second) && vrx.shows("Show licenses"));
}

fn a_bug_can_be_reported(vrx: &mut Vrx) {
    vrx.press("Settings");
    vrx.press("About");
    vrx.press("Report a bug");
    let opened = vrx.computer.opened();
    let [link] = opened.as_slice() else {
        panic!("{opened:?}");
    };
    assert!(link.starts_with("https://github.com/Imperix1155/VRX/issues/new?"));
    assert!(!link.contains("usr-"), "{link}");

    assert!(!vrx.shows("Copy report"));
    vrx.press("Show performance");
    vrx.press("Copy report");
    let copied = vrx.cx.update(|cx| cx.read_from_clipboard());
    let copied = copied.and_then(|it| it.text()).unwrap();
    assert!(copied.contains("Memory: 186.0 MB"), "{copied}");
    let requests = "34 in the last hour, at most 9 in a minute";
    assert!(copied.contains(requests), "{copied}");
    vrx.press("Hide performance");
    assert!(!vrx.shows("Copy report"));

    vrx.press("Open log folder");
    assert_eq!(vrx.computer.opened(), ["the log"]);
    vrx.computer.refuses.store(true, Ordering::Relaxed);
    vrx.press("Open log folder");
    assert_eq!(vrx.said(), "Couldn’t open the log folder.");
}

/// Nothing is asked for a page nobody sees yet, and every choice counts at once.
fn a_new_user_is_led_through_the_setup(vrx: &mut Vrx) {
    let step = |vrx: &mut Vrx| vrx.store(|store| store.setup);
    vrx.asked.take();
    vrx.cx.update(|cx| {
        Store::change_settings(cx, |settings| settings.is_set_up = false);
        Store::set_up(cx, Some(SetupStep::Welcome));
    });
    vrx.draw();
    assert!(!vrx.shows("Friends"), "there is no sidebar");
    vrx.press("Get started");
    fill_in(vrx, "hunter2");
    assert!(vrx.store(|store| !store.data.friends().is_empty()));
    let asked = vrx.asked.take();
    assert!(!asked.contains_key("worlds") && !asked.contains_key("players"));

    // An alert can be pressed already. Whoever it is about waits.
    let iris = Key::new(FIRST, "usr-iris");
    vrx.cx
        .update(|cx| Store::open(cx, Details::Person(iris.clone())));
    vrx.draw();
    assert!(vrx.store(|store| store.details.is_none() && store.setup.is_some()));

    vrx.press("Continue");
    vrx.pick("Groups", "Off");
    vrx.press("Continue");
    vrx.pick("Which comes first?", "Hot Instances");
    vrx.pick("Quick launch", "Off");
    vrx.press("Continue");
    vrx.press("Turn all on");
    vrx.pick("Friend goes offline", "Off");
    vrx.press("Continue");
    vrx.press("Light");
    // What is done leads back, and nothing is lost on the way.
    vrx.press("Pages, done");
    assert_eq!(step(vrx), Some(SetupStep::Pages));
    vrx.press("Back");
    assert!(vrx.shows("Sign out"), "somebody is signed in");
    for _ in 0..5 {
        vrx.press("Continue");
    }
    assert_eq!(step(vrx), Some(SetupStep::Done));
    vrx.wait(5 * 60);
    assert_eq!(vrx.asked.take().get("worlds"), None);
    vrx.press("Open VRX");
    assert_eq!(step(vrx), None);
    let (page, settings) = vrx.store(|store| (store.page, store.settings.clone()));
    assert_eq!(page, PageId::Dashboard);
    assert!(settings.is_set_up);
    assert!(settings.hidden_pages.contains(&PageId::Groups));
    assert_eq!(settings.alerts.len(), 5);
    assert_eq!(settings.theme, Theme::Light);
    let place = |wanted| {
        let mut sections = settings.dashboard.iter();
        sections.position(|block| block.section == wanted).unwrap()
    };
    assert!(place(DashboardSection::Hot) < place(DashboardSection::Popular));
    assert!(
        vrx.asked.take().contains_key("worlds"),
        "a page needs them now"
    );
}

fn the_setup_can_be_skipped_and_opened_again(vrx: &mut Vrx) {
    let step = |vrx: &mut Vrx| vrx.store(|store| store.setup);
    vrx.cx.update(|cx| {
        Store::change_settings(cx, |settings| settings.is_set_up = false);
        Store::set_up(cx, Some(SetupStep::Welcome));
    });
    vrx.draw();
    let before = vrx.store(|store| store.settings.clone());
    vrx.press("Skip setup");
    assert_eq!(step(vrx), None);
    let after = vrx.store(|store| store.settings.clone());
    assert!(after.is_set_up);
    assert_eq!(
        vrx_app::Settings {
            is_set_up: false,
            ..after
        },
        before
    );

    vrx.press("Settings");
    vrx.press("About");
    vrx.press("Open setup");
    vrx.press("Get started");
    // A password that was typed goes with its step.
    vrx.press_first("Password");
    vrx.type_in("hunter2");
    vrx.press("Continue");
    vrx.press("Back");
    vrx.press_first("Connect");
    assert!(!is_signed_in(vrx));
    // Whoever knows VRX already can go somewhere else in the middle of it.
    vrx.cx.update(|cx| Store::go(cx, PageId::Inbox));
    vrx.draw();
    assert_eq!(step(vrx), None);
    assert!(vrx.shows("Friends"));
}

fn a_friends_bell_has_their_alerts(vrx: &mut Vrx) {
    let iris = Key::new(FIRST, "usr-iris");
    let mine = |vrx: &mut Vrx, has: fn(&Personal, &Key) -> bool| {
        let iris = iris.clone();
        vrx.store(move |store| {
            let account = store.keeper(&iris).unwrap();
            store
                .personal(&account)
                .is_some_and(|mine| has(mine, &iris))
        })
    };
    vrx.cx.update(|cx| {
        Store::change_settings(cx, |settings| {
            settings.alerts = AlertKind::OF_A_FRIEND.into();
            settings.who_alerts = WhoAlerts::Picked;
        });
    });
    vrx.press("Friends");
    vrx.press("Iris Circuitbreaker");
    let (off, on) = (
        "Alerts for Iris Circuitbreaker: off",
        "Alerts for Iris Circuitbreaker: on",
    );
    vrx.press(off);
    vrx.pick("Alert me about this friend", "On");
    assert!(mine(vrx, |mine, iris| mine.alerts.contains(iris)));
    assert!(vrx.shows(on));
    vrx.press("Goes offline");
    assert!(mine(vrx, |mine, iris| {
        mine.alerts_off[iris] == [AlertKind::Offline].into()
    }));
    vrx.pick("Bypass Do not disturb", "On");
    assert!(mine(vrx, |mine, iris| mine.gets_through.contains(iris)));
    // Escape closes one thing at a time, and the keyboard is back at the bell.
    vrx.key("escape");
    assert!(!vrx.shows("Bypass Do not disturb"));
    assert!(vrx.store(|store| store.details.is_some()));
    assert_eq!(vrx.focused().as_deref(), Some(on));
    // Enter opens it again, and Tab goes on inside.
    vrx.key("enter");
    vrx.key("tab");
    assert_ne!(vrx.focused().as_deref(), Some(on));
    assert!(vrx.shows("Bypass Do not disturb"));
    vrx.key("escape");
    assert_eq!(vrx.focused().as_deref(), Some(on));
    // Whoever presses something else stays there.
    vrx.press(on);
    vrx.press("History");
    assert!(!vrx.shows("Bypass Do not disturb"));
    assert_ne!(vrx.focused().as_deref(), Some(on));
    vrx.key("escape");
    vrx.press(on);
    vrx.press("Alert settings");
    assert_eq!(vrx.store(|store| store.tab), SettingsTab::Notifications);
    assert!(vrx.store(|store| store.details.is_none() && store.choosing.is_none()));
    assert!(vrx.shows("Iris Circuitbreaker"), "among the picked ones");
}

fn a_platform_that_is_off_is_only_in_settings(vrx: &mut Vrx) {
    for off in Platform::ALL.iter().map(|platform| platform.info()) {
        let mentions = |vrx: &mut Vrx| {
            let named = vrx.named().into_iter().map(|(label, _)| label);
            let mut mentions: Vec<_> = named
                .filter(|label| label.contains(off.name) || label.contains(off.acronym))
                .collect();
            mentions.dedup();
            mentions
        };
        vrx.press("Settings");
        vrx.press("Accounts");
        vrx.pick(off.name, "Off");
        for page in PAGES.iter().filter(|page| **page != "Settings") {
            vrx.press(page);
            assert_eq!(mentions(vrx), Vec::<String>::new(), "on {page}");
        }
        vrx.press("Settings");
        for tab in ["Appearance", "Behavior", "Notifications", "About"] {
            vrx.press(tab);
            assert_eq!(mentions(vrx), Vec::<String>::new(), "on {tab}");
        }
        vrx.press("Accounts");
        assert!(!mentions(vrx).is_empty());
        vrx.pick(off.name, "On");
    }
}

/// The filter lets go of a platform that goes off, also for when it is back.
fn a_filter_does_not_come_back(vrx: &mut Vrx) {
    let last = Platform::ALL[Platform::ALL.len() - 1];
    for only in [FIRST, last] {
        vrx.press("Friends");
        vrx.press(only.info().acronym);
        assert_eq!(vrx.store(|store| store.settings.only), Some(only));
        vrx.press("Settings");
        vrx.press("Accounts");
        for state in ["Off", "On"] {
            vrx.pick(FIRST.info().name, state);
        }
        let filter = vrx.store(|store| store.settings.only);
        let shown = vrx.cx.update(|cx| cx.global::<Ui>().only);
        assert_eq!((filter, shown), (None, None));
    }
}

fn turning_a_platform_off_closes_what_is_open(vrx: &mut Vrx) {
    vrx.press("Friends");
    vrx.press("Iris Circuitbreaker");
    assert!(vrx.store(|store| store.details.is_some()));
    vrx.cx.update(|cx| {
        Store::change_settings(cx, |settings| settings.platforms.truncate(1));
    });
    assert_eq!(vrx.store(|store| store.details.clone()), None);
}

fn a_hidden_page_leaves_the_sidebar(vrx: &mut Vrx) {
    vrx.press("Settings");
    vrx.press("Appearance");
    vrx.pick("Groups", "Off");
    // The settings have a tab with the same name.
    vrx.press("Friends");
    vrx.press("Dashboard");
    assert!(!vrx.shows("Groups"));

    // Nothing on the Dashboard leads to one either.
    let is_there = |vrx: &mut Vrx| vrx.shows("See all") || vrx.shows("Avatars");
    assert!(is_there(vrx));
    vrx.cx.update(|cx| {
        Store::change_settings(cx, |settings| {
            let hidden = [PageId::Avatars, PageId::Inbox, PageId::Hot];
            settings.hidden_pages.extend(hidden);
        });
    });
    vrx.draw();
    assert!(!is_there(vrx) && vrx.shows("Friends online: "));

    // Without its page, activity is still saved, and how long is still the user's choice.
    vrx.press("Settings");
    vrx.press("Appearance");
    vrx.pick("Activity", "Off");
    vrx.press("Kept: 90 days");
    vrx.press("Until VRX closes");
    vrx.press("Switch and delete");
    assert!(vrx.shows("Kept: Until VRX closes"));
    assert!(vrx.store(|store| store.settings.keep_for == KeepFor::Session));
}

/// Settings that VRX could not read, or cannot save, are no secret on any page.
fn trouble_with_the_settings_shows_everywhere(vrx: &mut Vrx) {
    const LOST: &str = "VRX couldn’t read some or all of your settings and notes";
    const UNSAVED: &str = "Your settings cannot be saved.";
    vrx.change(|store| {
        store.lost_settings = Some("settings.unread.json".into());
        store.save_failed = true;
    });
    for page in ["Friends", "Settings"] {
        vrx.press(page);
        assert!(vrx.shows(LOST) && vrx.shows(UNSAVED));
    }
    // The setup comes first when there are no settings, and has no such page.
    vrx.cx
        .update(|cx| Store::set_up(cx, Some(SetupStep::Welcome)));
    vrx.draw();
    assert!(vrx.shows(LOST) && vrx.shows(UNSAVED));
    vrx.press("Get started");
    assert!(vrx.shows(LOST) && vrx.shows(UNSAVED));
    vrx.press("Close");
    assert!(!vrx.shows(LOST) && vrx.shows(UNSAVED));
}

/// What did not work with a backup while nobody saw VRX shows everywhere, until they close it.
fn a_backup_that_failed_unseen_shows_everywhere(vrx: &mut Vrx) {
    const FAILED: &str = "VRX can’t save in that folder.";
    let home = std::env::temp_dir().join(format!("vrx-unseen-{}", std::process::id()));
    std::fs::create_dir_all(&home).unwrap();
    // Nothing of the user's goes into VRX's own folder.
    *vrx.computer.picks.lock().unwrap() = Some(home.join("mine.db"));
    let its_home = home.clone();
    vrx.change(|store| store.backups = Backups::new(Some(its_home)));
    let backs_up = |vrx: &mut Vrx, is_seen: bool| {
        vrx.change(move |store| store.is_put_away = !is_seen);
        vrx.cx.update(Backups::save_as);
        vrx.draw();
        assert!(vrx.said().starts_with(FAILED));
        vrx.change(|store| store.is_put_away = false);
        // That goes away by itself.
        vrx.wait(10);
    };
    vrx.press("Friends");
    backs_up(vrx, true);
    assert!(!vrx.shows(FAILED));
    backs_up(vrx, false);
    for page in ["Inbox", "Settings", "Friends"] {
        vrx.press(page);
        assert!(vrx.shows(FAILED), "{page}");
    }
    vrx.press("Close");
    assert!(!vrx.shows(FAILED));
    // The user sees how the next one ends.
    backs_up(vrx, false);
    assert!(vrx.shows(FAILED));
    backs_up(vrx, true);
    assert!(!vrx.shows(FAILED));
    std::fs::remove_dir_all(home).unwrap();
}

/// Pages and sections go where the user drags them, or moves them with the keys.
fn things_can_be_put_in_another_order(vrx: &mut Vrx) {
    let pages = |vrx: &mut Vrx| vrx.store(|store| store.settings.pages.clone());
    let sections = |vrx: &mut Vrx| {
        vrx.store(|store| {
            let blocks = store.settings.dashboard.iter();
            blocks.map(|block| block.section).collect::<Vec<_>>()
        })
    };
    let share = |vrx: &mut Vrx, section| {
        vrx.store(|store| {
            let mut blocks = store.settings.dashboard.iter();
            blocks.find(|block| block.section == section).unwrap().share
        })
    };
    let is_arranging = |vrx: &mut Vrx| vrx.store(|store| store.arranging);

    // Nothing moves by accident.
    vrx.drag("Friends", "Inbox");
    assert_eq!(pages(vrx)[1], PageId::Friends);
    let friends = vrx.place_of("Friends");
    vrx.press_right(friends);
    assert!(vrx.store(|store| store.choosing.is_some()) && !is_arranging(vrx));
    vrx.press("Reorder");
    assert!(is_arranging(vrx));

    vrx.drag("Friends", "Inbox");
    let moved = [
        PageId::Dashboard,
        PageId::Hot,
        PageId::Activity,
        PageId::Inbox,
        PageId::Friends,
    ];
    assert_eq!(pages(vrx)[..5], moved);
    assert_ne!(
        vrx.store(|store| store.page),
        PageId::Friends,
        "a drag is no press"
    );
    // Settings stays last, and nothing goes under it.
    vrx.drag("Friends", "Settings");
    vrx.drag("Settings", "Dashboard");
    assert!(is_arranging(vrx));
    assert_eq!(pages(vrx)[..5], moved);
    // The keyboard stays on what it moves.
    vrx.press("Friends");
    vrx.key("up");
    vrx.key("up");
    assert_eq!(vrx.focused().unwrap(), "Friends");
    assert_eq!(pages(vrx)[2], PageId::Friends);

    vrx.press("Dashboard");
    vrx.drag("Hot Instances, Full width", "Numbers, Full width");
    assert_eq!(
        sections(vrx)[..2],
        [DashboardSection::Hot, DashboardSection::Numbers]
    );
    while vrx
        .focused()
        .is_none_or(|name| !name.starts_with("Hot Instances, "))
    {
        vrx.key("tab");
    }
    vrx.key("down");
    assert_eq!(sections(vrx)[1], DashboardSection::Hot);
    vrx.key("left");
    vrx.key("left");
    assert_eq!(share(vrx, DashboardSection::Hot), Share::Half);
    vrx.key("right");
    assert_eq!(share(vrx, DashboardSection::Hot), Share::TwoThirds);
    vrx.pick("Expand to fill, Hot Instances", "Off");
    let fills = |store: &Store| {
        let mut blocks = store.settings.dashboard.iter();
        let hot = blocks.find(|block| block.section == DashboardSection::Hot);
        hot.unwrap().fills
    };
    assert!(!vrx.store(fills));
    vrx.pick("Compact, Hot Instances", "On");
    assert!(vrx.store(|store| store.settings.compact.contains(&DashboardSection::Hot)));
    // The side of a section is taken along with the pointer.
    let edge = vrx.place_of("Width of Hot Instances");
    let numbers = vrx.place_of("Numbers, Full width");
    vrx.move_held(edge, point(numbers.x, edge.y));
    assert_eq!(share(vrx, DashboardSection::Hot), Share::Third);
    let edge = vrx.place_of("Width of Hot Instances");
    vrx.move_held(edge, edge + point(px(WINDOW_WIDTH), px(0.0)));
    assert_eq!(share(vrx, DashboardSection::Hot), Share::Full);
    assert_eq!(sections(vrx)[1], DashboardSection::Hot, "it stays in place");
    // Escape puts it back, and only that.
    let edge = vrx.place_of("Width of Hot Instances");
    vrx.hold(edge, [point(numbers.x, edge.y)], |vrx| {
        assert_eq!(share(vrx, DashboardSection::Hot), Share::Third);
        vrx.key("escape");
        assert_eq!(share(vrx, DashboardSection::Hot), Share::Full);
    });
    assert_eq!(share(vrx, DashboardSection::Hot), Share::Full);
    assert!(vrx.store(|store| store.arranging));
    // Also when the pointer is there at once, and when the keyboard moves the section
    // meanwhile.
    let edge = vrx.place_of("Width of Hot Instances");
    vrx.hold(edge, [point(numbers.x, edge.y)], |_| {});
    assert_eq!(share(vrx, DashboardSection::Hot), Share::Third);
    while vrx.focused().unwrap() != "Hot Instances, One third" {
        vrx.key("tab");
    }
    let others = |vrx: &mut Vrx| {
        vrx.store(|store| {
            let blocks = store.settings.dashboard.iter();
            let others = blocks.filter(|block| block.section != DashboardSection::Hot);
            others.copied().collect::<Vec<_>>()
        })
    };
    let before = others(vrx);
    let edge = vrx.place_of("Width of Hot Instances");
    let far = edge + point(px(WINDOW_WIDTH), px(0.0));
    vrx.hold(edge, [edge + point(px(4.0), px(0.0)), far], |vrx| {
        vrx.key("down")
    });
    assert_eq!(sections(vrx)[2], DashboardSection::Hot);
    assert_eq!(share(vrx, DashboardSection::Hot), Share::Full);
    assert_eq!(others(vrx), before);
    vrx.key("up");
    // The others make room for a section while it is held. Only letting go changes the order.
    let before = sections(vrx);
    let first = vrx.place_of("Numbers, Full width");
    let held = vrx.place_of("Hot Instances, Full width");
    vrx.hold(held, [first], |vrx| {
        assert!(vrx.place_of("Numbers, Full width").y > first.y);
        assert_eq!(sections(vrx), before);
        // Escape puts it back, and only that.
        vrx.key("escape");
        assert_eq!(vrx.place_of("Numbers, Full width"), first);
    });
    assert!(is_arranging(vrx));
    assert_eq!(sections(vrx), before);
    // It goes to the nearest place, also when nothing is under the pointer there.
    vrx.hold(
        held,
        [first, point(px(WINDOW_WIDTH - 1.0), px(1.0))],
        |_| {},
    );
    assert_eq!(sections(vrx)[0], DashboardSection::Hot);
    // A page is not a section.
    let before = sections(vrx);
    vrx.drag("Inbox", "Numbers, Full width");
    assert_eq!(sections(vrx), before);

    vrx.key("escape");
    assert!(!is_arranging(vrx) && vrx.shows("Friends online: "));
    // What is hidden keeps its place.
    let pages_now = pages(vrx);
    vrx.change(|store| {
        store.settings.hidden_pages.insert(PageId::Hot);
    });
    // The button on the Dashboard leads to its own settings.
    vrx.press("Settings");
    vrx.press("Reorder");
    assert!(is_arranging(vrx) && vrx.store(|store| store.page == PageId::Dashboard));
    vrx.press("Dashboard");
    vrx.key("down");
    vrx.key("up");
    assert_eq!(pages(vrx).len(), pages_now.len());
    let hot = |pages: &[PageId]| pages.iter().position(|page| *page == PageId::Hot);
    assert!(hot(&pages(vrx)).unwrap() < 2);
    vrx.press("Reset order");
    assert_eq!(pages(vrx), PageId::MOVABLE);
    assert_eq!(share(vrx, DashboardSection::Hot), Share::Full);
    vrx.press("Done");
    assert!(!is_arranging(vrx));

    // Whoever does not want the menu gets none.
    vrx.press("Settings");
    vrx.press("Appearance");
    vrx.pick("Quick reorder", "Off");
    let friends = vrx.place_of("Friends");
    vrx.press_right(friends);
    assert!(vrx.store(|store| store.choosing.is_none()));
    assert!(vrx.shows("Do not disturb. Choose"));
    vrx.pick("Do not disturb button", "Off");
    assert!(!vrx.shows("Do not disturb. Choose"));
}

/// The user's own picture shows, fades and goes. What is no picture changes nothing.
fn a_picture_goes_behind_vrx(vrx: &mut Vrx) {
    let has_one = |vrx: &mut Vrx| vrx.cx.update(|cx| cx.global::<Ui>().background.is_some());
    let folder = std::env::temp_dir();
    let view = folder.join(format!("vrx-view-{}.png", std::process::id()));
    let note = view.with_extension("txt");
    std::fs::write(&view, pretend::view().unwrap()).unwrap();
    std::fs::write(&note, "not a picture").unwrap();
    let picks = |vrx: &Vrx, file| *vrx.computer.picks.lock().unwrap() = file;

    vrx.press("Settings");
    vrx.press("Appearance");
    // Whoever changes their mind picks nothing.
    vrx.press("Choose picture");
    assert!(!has_one(vrx));
    picks(vrx, Some(note.clone()));
    vrx.press("Choose picture");
    assert!(!has_one(vrx) && vrx.shows("Pick a PNG, JPEG or WebP picture."));
    picks(vrx, Some(view.clone()));
    vrx.press("Choose picture");
    assert!(has_one(vrx) && !vrx.shows("Pick a PNG"));
    vrx.pick("Picture fade", "High");
    assert_eq!(vrx.store(|store| store.settings.fade), Fade::High);
    picks(vrx, Some(note.clone()));
    vrx.press("Change picture");
    assert!(has_one(vrx) && vrx.shows("Pick a PNG"));
    // It needs no memory while nobody sees it.
    let (say, wishes) = async_channel::unbounded();
    vrx.cx.update(|cx| vrx_app::stay(cx, say, wishes));
    vrx.close();
    assert!(!has_one(vrx));
    vrx.reopen();
    picks(vrx, Some(view.clone()));
    // What is on its way cannot be removed, or it would be back next time.
    vrx.cx.update(|cx| {
        Background::choose(cx);
        Background::remove(cx);
    });
    vrx.draw();
    assert!(has_one(vrx));
    vrx.press("Remove");
    assert!(!has_one(vrx) && !vrx.shows("Picture fade") && !vrx.shows("Pick a PNG"));

    // The one from the last time is damaged. The user hears of it where they can change it.
    const DAMAGED: &str = "VRX couldn’t open your background picture anymore";
    let kept = note.clone();
    vrx.cx.update(|cx| {
        Store::change(cx, |store| store.background = Background::new(Some(kept)));
        Background::load(cx);
    });
    vrx.draw();
    assert!(!has_one(vrx) && vrx.shows(DAMAGED) && vrx.shows("Choose picture"));
    vrx.press("Remove");
    assert!(!vrx.shows(DAMAGED) && !vrx.shows("Remove") && !note.exists());
    std::fs::remove_file(view).unwrap();
}

fn vrx_can_start_with_the_computer(vrx: &mut Vrx) {
    const REFUSED: &str = "Your computer didn’t accept this. Try it again.";
    const TURNED_OFF: &str = "This is turned off in your computer’s own settings.";
    let how = |vrx: &mut Vrx| vrx.store(|store| store.settings.with_computer);
    let computer = vrx.computer.clone();
    let starts = || computer.starts_vrx.load(Ordering::Relaxed);
    vrx.press("Settings");
    vrx.press("Behavior");
    vrx.pick("Start with your computer", "On");
    assert!(starts() && how(vrx) == WithComputer::Opens);
    // The user can change that in the computer's own settings. VRX looks when it is in
    // front again, and not for every drawing.
    computer.starts_vrx.store(false, Ordering::Relaxed);
    vrx.change(|_| {});
    assert!(!vrx.shows(TURNED_OFF));
    vrx.come_back();
    assert!(vrx.shows(TURNED_OFF));
    computer.refuses.store(true, Ordering::Relaxed);
    vrx.pick("Start with your computer", "Off");
    assert!(vrx.shows(REFUSED) && how(vrx) == WithComputer::Opens);
    computer.refuses.store(false, Ordering::Relaxed);
    vrx.pick("Start with your computer", "Off");
    assert!(!starts() && how(vrx) == WithComputer::Nothing);
    assert!(!vrx.shows(REFUSED) && !vrx.shows(TURNED_OFF));
    // VRX 1 left it on, and the settings are new.
    computer.starts_vrx.store(true, Ordering::Relaxed);
    vrx.cx.update(Store::follow_computer);
    assert!(how(vrx) == WithComputer::Opens);
    vrx.pick("Start with your computer", "Off");
    vrx.cx.update(Store::follow_computer);
    assert!(!starts() && how(vrx) == WithComputer::Nothing);
}

fn links_can_be_copied(vrx: &mut Vrx) {
    let copied = |vrx: &mut Vrx| {
        let copied = vrx.cx.update(|cx| cx.read_from_clipboard());
        copied.and_then(|copied| copied.text()).unwrap_or_default()
    };
    vrx.press("Friends");
    vrx.press("Iris Circuitbreaker");
    vrx.press("Copy link");
    assert_eq!(copied(vrx), "https://pretend.invalid/person/usr-iris");
    assert_eq!(vrx.said(), "Copied");
    vrx.key("escape");
    // Somebody with two accounts has two links.
    vrx.press("Nyx “Long Name” Hyperion-Santos");
    vrx.press("Copy link");
    assert_eq!(copied(vrx).lines().count(), 2);
    vrx.key("escape");
    vrx.press("Explore");
    vrx.press("Aurora Transit Lounge");
    vrx.press("Copy link");
    assert!(copied(vrx).starts_with("https://pretend.invalid/world/"));
    let world = Key::new(FIRST, "wrld-aurora");
    let room = Details::Room {
        world,
        room: "east".into(),
    };
    vrx.cx.update(|cx| Store::open(cx, room));
    vrx.draw();
    vrx.press("Copy link");
    assert_eq!(copied(vrx), "https://pretend.invalid/room/east");
    vrx.press("Show more");
    vrx.press("Copy Instance ID");
    assert_eq!(copied(vrx), "east");
    vrx.key("escape");
    vrx.press("Aurora Transit Lounge");
    vrx.press("Show more");
    vrx.press("Copy World ID");
    assert!(copied(vrx).ends_with("-aurora"));
    vrx.press("Friends");
    vrx.press("Iris Circuitbreaker");
    vrx.wait(1);
    vrx.press("Copy User ID");
    assert_eq!(copied(vrx), "usr-iris");
    for (page, one, copy) in [
        ("Groups", "Quiet Hours Club", "Copy Group ID"),
        ("Avatars", "Paper Crane", "Copy Avatar ID"),
    ] {
        vrx.press(page);
        vrx.press(one);
        vrx.press("Show more");
        vrx.press(copy);
        assert!(!copied(vrx).is_empty() && copied(vrx) != "usr-iris");
        vrx.key("escape");
    }
}

/// Then a press on the rest of the row does nothing.
fn only_the_avatar_can_open_a_friend(vrx: &mut Vrx) {
    let is_open = |vrx: &mut Vrx| vrx.store(|store| store.details.is_some());
    let width = |vrx: &mut Vrx| {
        let named = vrx.named();
        let row = named
            .iter()
            .find(|(label, _)| label.starts_with("Iris Circuitbreaker"));
        row.unwrap().1.size.width
    };
    vrx.press("Friends");
    let row = width(vrx);
    vrx.press("Settings");
    vrx.press("Behavior");
    vrx.pick("Friend details open from", "Avatar only");
    vrx.press("Friends");
    assert!(width(vrx) < row / 4.0);
    vrx.press("Iris Circuitbreaker");
    assert!(is_open(vrx));
}

/// Where a platform can start in VR or in a window, the user can want to say it at
/// every Join, even one without another question.
fn vr_or_desktop_can_be_asked_every_time(vrx: &mut Vrx) {
    let asks = |vrx: &mut Vrx, platform: Platform| {
        let to = vrx.store(|store| {
            let friends = store.data.friends().values();
            let mut there = friends.filter(|friend| friend.platform == platform);
            there.find_map(|friend| Some(Destination::friend(friend, friend.joinable_place()?)))
        });
        vrx.cx.update(|cx| Store::join(cx, to.unwrap()));
        vrx.draw();
        let asks = vrx.popup().is_some();
        if asks {
            vrx.press("Cancel");
        }
        asks
    };
    vrx.press("Settings");
    vrx.press("Behavior");
    vrx.pick("Confirm before joining", "Off");
    for platform in Platform::ALL {
        let decides = platform.supports(Feature::LaunchMode);
        assert_eq!(asks(vrx, *platform), decides, "{platform:?}");
    }
    vrx.pick("Join in", "Desktop");
    // The same Join does nothing for a moment.
    vrx.wait(30);
    vrx.computer.opened();
    for platform in Platform::ALL {
        assert!(!asks(vrx, *platform), "{platform:?}");
    }
    assert_eq!(vrx.computer.opened().len(), Platform::ALL.len());
}

/// The other mouse button on a section of the Dashboard is about that one.
fn a_section_has_its_own_menu(vrx: &mut Vrx) {
    let block = |vrx: &mut Vrx, section| {
        vrx.store(|store| {
            let mut blocks = store.settings.dashboard.iter().enumerate();
            let block = blocks.find(|(_, block)| block.section == section);
            block.map(|(index, block)| (index, *block)).unwrap()
        })
    };
    let hot = DashboardSection::Hot;
    let on_hot = |vrx: &mut Vrx| {
        // Its title is no button, but the way to the page is, and so is what is beside it.
        let more = vrx.named();
        let more = more
            .iter()
            .rfind(|(label, _)| label == "More: Min. friends")
            .unwrap();
        vrx.press_right(more.1.center());
    };
    vrx.press("Dashboard");
    on_hot(vrx);
    // How wide it is and where it goes show beside "Reorder" when the pointer is there.
    let more = |vrx: &mut Vrx| {
        on_hot(vrx);
        let reorder = vrx.place_of("Reorder");
        vrx.point_at(reorder);
    };
    assert!(vrx.shows("Reorder") && !vrx.shows("Half"));
    more(vrx);
    assert!(vrx.shows("Half") && !vrx.shows("Keep my width"));
    vrx.press("Half");
    assert_eq!(block(vrx, hot).1.share, Share::Half);
    assert!(!vrx.shows("Reorder"), "a choice closes it");
    more(vrx);
    vrx.press("Keep my width");
    assert!(!block(vrx, hot).1.fills);
    // The switch leaves it open.
    on_hot(vrx);
    let compact = |store: &Store| store.settings.compact.contains(&DashboardSection::Hot);
    vrx.pick("Compact, Hot Instances", "On");
    assert!(vrx.store(compact) && vrx.shows("Reorder"));
    vrx.pick("Compact, Hot Instances", "Off");
    assert!(!vrx.store(compact));

    // Other choices can be on the way to those beside it. They stay for a moment.
    let reorder = vrx.place_of("Reorder");
    let switch = vrx.place_of("Compact, Hot Instances");
    vrx.point_at(reorder);
    vrx.point_at(switch);
    assert!(vrx.shows("Half"));
    let half = vrx.place_of("Half");
    vrx.point_at(half);
    vrx.wait(1);
    assert!(vrx.shows("Half"));
    vrx.point_at(switch);
    vrx.wait(1);
    assert!(!vrx.shows("Half") && vrx.shows("Reorder"));
    // While the pointer keeps them open, Down and Up still go through the menu alone.
    vrx.key("escape");
    more(vrx);
    assert!(vrx.shows("Half") && vrx.is_on("Reorder"));
    for key in ["down", "up"] {
        vrx.key(key);
        assert!(!vrx.is_on("Reorder"));
        vrx.key(key);
        assert!(vrx.is_on("Reorder"), "{:?} after {key}", vrx.focused());
    }
    vrx.key("right");
    assert!(vrx.is_on("One third"));
    // The keyboard goes there and back, and up and down in one of them.
    vrx.key("escape");
    on_hot(vrx);
    assert!(vrx.is_on("Reorder"));
    vrx.key("right");
    assert!(vrx.is_on("One third"));
    vrx.key("down");
    assert!(vrx.is_on("Half"));
    vrx.key("up");
    vrx.key("up");
    assert!(vrx.is_on("Move down") || vrx.is_on("Move up"));
    vrx.key("left");
    assert!(vrx.is_on("Reorder") && !vrx.shows("Half"));
    vrx.key("down");
    assert!(!vrx.is_on("Reorder"));
    vrx.key("down");
    assert!(vrx.is_on("Reorder"));
    vrx.key("right");
    vrx.key("escape");
    assert!(!vrx.shows("Half") && !vrx.shows("Reorder"));

    // It passes what is not on screen, and stops at the ends.
    vrx.change(|store| {
        let hidden = [DashboardSection::Wearing, DashboardSection::Popular];
        store.settings.hidden_sections.extend(hidden);
    });
    let last = block(vrx, hot).0;
    more(vrx);
    vrx.press("Move down");
    assert_eq!(block(vrx, hot).0, last);
    vrx.key("escape");
    more(vrx);
    vrx.press("Move up");
    assert_eq!(
        block(vrx, hot).0 + 1,
        block(vrx, DashboardSection::Invites).0
    );
    on_hot(vrx);
    vrx.press("Reorder");
    assert!(vrx.store(|store| store.arranging));
    vrx.key("escape");

    // How many friends make an instance hot is set right there.
    let least = |vrx: &mut Vrx| vrx.store(|store| store.settings.hot_least);
    let before = least(vrx);
    vrx.press("More: Min. friends");
    assert_eq!(least(vrx), before + 1);
    vrx.press("About this number");
    vrx.press("About this number");
    // Too many leave none, but the way back.
    while !vrx.shows("Hot instances: 0") {
        vrx.press("More: Min. friends");
    }
    vrx.press("Less: Min. friends");
    assert!(!vrx.shows("Hot instances: 0"));
    // One friend can be enough.
    for _ in 1..least(vrx) {
        vrx.press("Less: Min. friends");
    }
    assert_eq!(least(vrx), 1);

    // Beside the sections there is only the order.
    let friends = vrx.place_of("Friends");
    vrx.press_right(friends);
    assert!(vrx.shows("Reorder") && !vrx.shows("Half"));
    vrx.key("escape");
    vrx.change(|store| store.settings.quick_reorder = false);
    on_hot(vrx);
    assert!(!vrx.shows("Reorder"));
}

/// Not every platform says with its list how many people are in a world. Each has its
/// busiest one there all the same.
fn popular_worlds_come_from_every_platform(vrx: &mut Vrx) {
    let first = |vrx: &mut Vrx, platform: Platform| {
        vrx.store(|store| {
            let list = &store.data.lists[&(platform, WorldList::Popular)];
            store.data.world(&list[0]).unwrap().name.clone()
        })
    };
    vrx.press("Dashboard");
    for platform in Platform::ALL {
        vrx.cx.update(|cx| {
            Store::change_settings(cx, |settings| {
                settings.only = Some(*platform);
                settings.hidden_sections = DashboardSection::ALL.into();
                settings.hidden_sections.remove(&DashboardSection::Popular);
            });
        });
        vrx.draw();
        let name = first(vrx, *platform);
        assert!(has(vrx, &name), "{}", platform.info().name);
    }
    vrx.cx
        .update(|cx| Store::change_settings(cx, |settings| settings.only = None));
    vrx.draw();
    let cards = vrx.named().into_iter().map(|(label, _)| label);
    let cards: Vec<_> = cards
        .filter(|label| is_called(label, "Aurora Transit Lounge"))
        .collect();
    // That is what the busiest world is called on both.
    assert_eq!(cards.len(), 2);
}

/// The user can want to see that there is nothing.
fn empty_sections_can_stay(vrx: &mut Vrx) {
    const INVITES: &str = "Latest invites";
    vrx.change(|store| store.data.inbox.clear());
    vrx.press("Dashboard");
    assert!(!vrx.shows(INVITES));
    vrx.press("Settings");
    vrx.pick("Settings category", "Dashboard");
    vrx.pick("Hide empty sections", "Off");
    vrx.press("Dashboard");
    assert!(vrx.shows(INVITES));
}

const FIRST: Platform = Platform::ALL[0];
const STOP_ASKING: &str = "Don’t ask again (turn it back on in Settings → Behavior)";

fn is_signed_in(vrx: &mut Vrx) -> bool {
    let standing = |store: &Store| store.accounts.standing(FIRST).cloned();
    matches!(vrx.store(standing), Some(Standing::SignedIn(_)))
}

/// Whether the card of the first platform has a form. Nobody signs in to the others here, so
/// theirs are there all the time.
fn asks_who_it_is(vrx: &mut Vrx) -> bool {
    let on = vrx.store(|store| store.settings.platforms.len());
    let boxes = vrx.named().into_iter();
    boxes
        .filter(|(name, _)| is_called(name, "Password"))
        .count()
        == on
}

fn is_unreachable(vrx: &mut Vrx) -> bool {
    let standing = |store: &Store| store.accounts.standing(FIRST).cloned();
    matches!(
        vrx.store(standing),
        Some(Standing::Unreachable { busy: false, .. })
    )
}

/// Fills in the first platform's form with the keyboard alone.
fn sign_in(vrx: &mut Vrx, password: &str) {
    vrx.press("Settings");
    vrx.press("Accounts");
    fill_in(vrx, password);
}

/// The same where the form shows already.
fn fill_in(vrx: &mut Vrx, password: &str) {
    vrx.press_first("Username or email");
    vrx.type_in("mica");
    vrx.key("tab");
    assert!(vrx.is_on("Password"));
    vrx.type_in(password);
    vrx.key("enter");
}

/// Whoever has no mouse goes on in the same card after an answer, and at the title after a
/// step of the setup.
fn an_answer_keeps_the_keyboard_and_is_said(vrx: &mut Vrx) {
    vrx.press("Settings");
    vrx.press("Accounts");
    for platform in Platform::ALL {
        for box_in_card in ["Password", "Connect"] {
            let name = format!("{box_in_card}, {}", platform.info().name);
            assert!(has(vrx, &name), "{name}");
        }
    }
    let first = FIRST.info().name;
    vrx.press(&format!("Username or email, {first}"));
    vrx.type_in("mica");
    vrx.key("tab");
    vrx.type_in(WRONG);
    vrx.key("enter");
    let told = vrx.told();
    assert!(matches!(&told[..], [one] if one.starts_with("Those sign-in details")));
    vrx.type_in("hunter2");
    vrx.key("enter");
    let sign_out = format!("Sign out, {first}");
    assert!(is_signed_in(vrx) && vrx.is_on(&sign_out));
    vrx.key("enter");
    vrx.tab_to("Sign out");
    vrx.key("enter");
    assert!(!is_signed_in(vrx));
    vrx.key("tab");
    assert!(
        vrx.is_on(&format!("Username or email, {first}")),
        "{:?}",
        vrx.focused()
    );

    vrx.cx.update(|cx| {
        Store::change_settings(cx, |settings| settings.is_set_up = false);
        Store::set_up(cx, Some(SetupStep::Welcome));
    });
    vrx.draw();
    vrx.tab_to("Get started");
    vrx.key("enter");
    for title in [
        "Sign in",
        "Pick your pages",
        "Your Dashboard",
        "Desktop alerts",
    ] {
        assert!(vrx.is_on(title), "{title} is not {:?}", vrx.focused());
        vrx.tab_to("Continue");
        vrx.key("enter");
    }
    vrx.tab_to("Continue");
    vrx.key("enter");
    vrx.tab_to("Open VRX");
    vrx.key("enter");
    // The next Tab goes on from the page, and not from the top of the window.
    assert_eq!(vrx.store(|store| store.setup), None);
    assert!(vrx.focused().is_some());
}

/// Every page says what it needs, and leads there.
fn signed_out_pages_lead_to_the_accounts(vrx: &mut Vrx) {
    vrx.press("Friends");
    for page in PAGES.iter().filter(|page| **page != "Settings") {
        vrx.press(page);
        assert_eq!(vrx.told(), Vec::<String>::new(), "it was there at once");
        vrx.press("Go to Accounts");
        assert_eq!(vrx.store(|store| store.tab), SettingsTab::Accounts);
    }
}

/// Where a page has nothing to add to its sentence, there is no empty line below it.
fn nothing_to_say_takes_no_room(vrx: &mut Vrx) {
    vrx.press("Friends");
    let read = vrx.read();
    let place = |name: &str| {
        let found = read.iter().rfind(|(words, _)| words.starts_with(name));
        found.unwrap().1
    };
    let title = place("Connect VRChat or ChilloutVR");
    let button = place("Go to Accounts");
    let letters = vrx.letters(INK_PRIMARY).into_iter();
    let sentence = letters.filter(|it| {
        let is_beside = it.center().x < title.left() || it.center().x > title.right();
        !is_beside && it.bottom() > title.top() && it.bottom() < button.top()
    });
    let sentence = sentence.map(|it| it.bottom()).max().unwrap();
    // One gap before the words that are missing and one after them.
    let gaps = px(f32::from(ITEM_GAP as u8)) * 2.0;
    let line = px(TextRole::Detail.spec().line_height);
    assert!(button.top() - sentence < gaps + line / 2.0);
}

/// Whoever signs in sees their friends, and nothing of them is left afterwards.
fn an_account_brings_its_data_and_takes_it_along(vrx: &mut Vrx) {
    let has_friends = |vrx: &mut Vrx| vrx.store(|store| !store.data.friends().is_empty());
    assert!(!has_friends(vrx));
    sign_in(vrx, "hunter2");
    assert!(has_friends(vrx));
    for page in PAGES {
        vrx.press(page);
    }
    vrx.press("Accounts");
    vrx.press("Sign out");
    vrx.press("Sign out");
    let is_left = vrx.store(|store| {
        let data = &store.data;
        let is_theirs = |key: &Key| key.is_on(FIRST);
        data.friends().keys().any(is_theirs)
            || data.worlds.keys().any(is_theirs)
            || !data.events.is_empty()
            || !data.inbox.is_empty()
            || !data.groups.is_empty()
            || !data.avatars.is_empty()
            || !data.worn.is_empty()
            || !data.lists.is_empty()
            || !data.players.is_empty()
    });
    assert!(!is_left);
    vrx.press("Friends");
    assert!(vrx.shows("Go to Accounts"));
}

/// A platform that does not answer is no reason to hide the other one.
fn one_silent_platform_leaves_the_other(vrx: &mut Vrx) {
    vrx.cx.update(|cx| {
        for (index, platform) in Platform::ALL.iter().enumerate() {
            let password = if index == 0 { SILENT } else { "hunter2" };
            Accounts::sign_in(cx, *platform, "mica".into(), Secret::new(password));
        }
    });
    vrx.draw();
    for page in ["Friends", "Explore", "Groups", "Avatars"] {
        vrx.press(page);
        assert!(vrx.shows("Try again"), "on {page}");
    }
    assert!(vrx.shows(&connections("Connecting")));
    let friends = vrx.store(|store| store.data.friends().len());
    assert!(friends > 0);

    // The file has the friends that are here, and VRX says whose are not.
    let file = std::env::temp_dir().join(format!("vrx-half-{}.json", std::process::id()));
    *vrx.computer.picks.lock().unwrap() = Some(file.clone());
    vrx.press("Settings");
    vrx.press("Accounts");
    vrx.press("Export…");
    let (first, last) = (FIRST.info().name, Platform::ALL[1].info().name);
    let said = vrx.said();
    assert!(
        said.contains(&format!("Your {first} friends aren’t in it")),
        "{said}"
    );
    assert!(!said.contains(&format!("Your {last} friends")));
    std::fs::remove_file(file).unwrap();

    // Whoever was picked there is not lost, only not known yet.
    vrx.press("Settings");
    vrx.press("Notifications");
    vrx.pick("Who alerts you", "Picked friends");
    assert!(vrx.shows(PICK_ONE) && !vrx.shows(PICKED_LATER));
    pick_for_alerts(vrx, "usr-iris");
    assert!(!vrx.shows(PICK_ONE) && vrx.shows(PICKED_LATER));
}

/// Where one platform did not answer and the other has nothing, a page does not say that
/// there is nothing. It does when only the other one is showing.
fn nothing_is_only_said_when_everybody_answered(vrx: &mut Vrx) {
    vrx.cx.update(|cx| {
        for (platform, key) in Platform::ALL.iter().zip([SILENT, "key"]) {
            Accounts::sign_in(cx, *platform, "Mica".into(), Secret::new(key));
        }
    });
    vrx.draw();
    for (page, nothing) in [
        ("Explore", "No worlds to show right now."),
        ("Groups", "You aren’t in any groups yet."),
        ("Avatars", "You haven’t uploaded any avatars yet."),
        ("Friends", "No friends yet"),
        ("Search", "No people found."),
        ("Search", "No worlds found."),
    ] {
        vrx.press(page);
        if page == "Search" {
            vrx.type_in("zzzz");
            vrx.key("enter");
            vrx.wait(1);
        }
        vrx.change(|store| {
            let data = &mut store.data;
            data.lists.clear();
            data.groups.clear();
            data.avatars.clear();
        });
        for only in [None, Some(Platform::ALL[1])] {
            vrx.cx.update(|cx| Store::show_only(cx, only));
            vrx.draw();
            let says = vrx.shows(nothing);
            assert_eq!(
                says,
                only.is_some() && page != "Friends",
                "{page}, {only:?}"
            );
        }
        vrx.cx.update(|cx| Store::show_only(cx, None));
    }
}

/// The same on the Dashboard, for somebody who wants to see empty sections, too.
fn an_empty_section_says_why(vrx: &mut Vrx) {
    const NOTHING: [&str; 3] = [
        "No worlds to show right now.",
        "No avatar to show right now.",
        "No invites to show right now.",
    ];
    vrx.press("Dashboard");
    vrx.change(|store| store.settings.hides_empty = false);
    for (keys, says) in [
        ([SILENT, "key"], [false; 3]),
        (["key", "key"], [true; 3]),
        (["key", DEAF], [true, true, false]),
    ] {
        vrx.cx.update(|cx| {
            for (platform, key) in Platform::ALL.iter().zip(keys) {
                Accounts::sign_in(cx, *platform, "Mica".into(), Secret::new(key));
            }
        });
        vrx.draw();
        vrx.wait(12);
        vrx.change(|store| {
            store.data.lists.clear();
            store.data.worn.clear();
            store.data.inbox.clear();
        });
        assert_eq!(NOTHING.map(|words| vrx.shows(words)), says, "{keys:?}");
        let first = FIRST.info().name;
        for what in [
            format!("{first} worlds could not load."),
            format!("Couldn’t load your {first} avatars."),
        ] {
            assert_eq!(vrx.shows(&what), !says[0], "{what} {keys:?}");
        }
        vrx.cx.update(|cx| {
            for platform in Platform::ALL {
                Accounts::sign_out(cx, *platform);
            }
        });
        vrx.draw();
    }
}

/// While one platform's friends are on their way, nothing is said about how many there
/// are, or that there are none. The Inbox does not need them: the live connection is there.
fn what_is_on_its_way_is_not_missing(vrx: &mut Vrx) {
    vrx.cx.update(|cx| {
        for platform in Platform::ALL {
            Accounts::sign_in(cx, *platform, "mica".into(), Secret::new("key"));
        }
    });
    vrx.draw();
    vrx.change(|store| {
        store.data.inbox.clear();
        // Nobody is anywhere else.
        store
            .data
            .friends_mut()
            .retain(|_, one| one.presence == Presence::Offline);
    });
    let says_nothing = |vrx: &mut Vrx| {
        [
            ("Dashboard", ": 0"),
            ("Hot Instances", "No hot instances right now"),
            ("Inbox", "Nothing waiting"),
        ]
        .map(|(page, nothing)| {
            vrx.press(page);
            vrx.shows(nothing)
        })
    };
    // One of them is about to repeat what waits there.
    assert_eq!(says_nothing(vrx), [true, true, false]);
    vrx.wait(10);
    assert_eq!(says_nothing(vrx), [true; 3]);
    vrx.cx.update(|cx| Links::hold_list(cx, FIRST));
    assert!(vrx.store(|store| !store.data.friends().is_empty()));
    assert_eq!(says_nothing(vrx), [false, false, true]);
}

/// Whether a page says that nothing is hot.
fn says_nothing_is_hot(vrx: &mut Vrx) -> bool {
    vrx.shows("No hot instances right now") || vrx.shows("Hot instances: 0")
}

fn is_anything_hot(vrx: &mut Vrx) -> bool {
    vrx.cx.update(|cx| {
        let ui = cx.global::<Ui>();
        !Store::of(cx).data.hot_rooms(ui, 2).is_empty()
    })
}

fn sleeps(vrx: &mut Vrx, minutes: u64) {
    vrx.cx.update(|cx| {
        Links::sleeps(cx, Duration::from_secs(minutes * 60));
        Links::wake(cx);
    });
    vrx.draw();
}

/// After a long sleep, VRX does not know where anybody is until the next list says it.
fn nothing_is_called_cold_after_a_long_sleep(vrx: &mut Vrx) {
    for page in ["Hot Instances", "Dashboard"] {
        vrx.press(page);
        assert!(is_anything_hot(vrx) && !says_nothing_is_hot(vrx), "{page}");
        sleeps(vrx, 60);
        assert!(!is_anything_hot(vrx) && vrx.shows("Loading…"), "{page}");
        assert!(!says_nothing_is_hot(vrx), "{page}");
        vrx.wait(12);
        assert!(is_anything_hot(vrx) && !vrx.shows("Loading…"), "{page}");
    }
}

/// VRX reads four lists an hour by itself at most, and the ones that the user pressed for
/// count. When they are used up before a long sleep, the page does not look as if it were
/// loading, and the user can press for one more.
fn a_list_that_has_to_wait_after_a_long_sleep_is_told(vrx: &mut Vrx) {
    let name = FIRST.info().name;
    let told = format!("so VRX doesn’t know where your {name} friends are now.");
    let can_be_joined = |vrx: &mut Vrx, platform| {
        vrx.store(|store| {
            let friends = store.data.friends().values();
            let mut friends = friends.filter(|friend| friend.platform == platform);
            friends.any(|friend| friend.joinable_place().is_some())
        })
    };
    vrx.press("Friends");
    for _ in 0..3 {
        vrx.wait(61);
        vrx.press("Refresh");
    }
    vrx.wait(61);
    vrx.press("Hot Instances");
    assert!(can_be_joined(vrx, FIRST) && !vrx.shows(&told));
    vrx.asked.take();
    sleeps(vrx, 11);
    vrx.wait(12);
    // Where the connection says it, nobody waits for a list.
    assert!(can_be_joined(vrx, Platform::ALL[1]) && !can_be_joined(vrx, FIRST));
    for page in ["Hot Instances", "Dashboard", "Friends"] {
        vrx.press(page);
        assert!(vrx.shows(&told) && !vrx.shows("Loading…"), "{page}");
    }
    vrx.change(|store| store.settings.hot_least = 10);
    for page in ["Hot Instances", "Dashboard"] {
        vrx.press(page);
        assert!(!says_nothing_is_hot(vrx), "{page}");
    }
    assert_eq!(
        asked(vrx)
            .iter()
            .filter(|(what, _)| *what == "friends")
            .count(),
        0
    );
    vrx.press("Try again");
    vrx.wait(1);
    assert!(can_be_joined(vrx, FIRST) && !vrx.shows(&told));
    assert!(says_nothing_is_hot(vrx));
}

/// Between two connections, nobody knows where anybody is on a platform where only those
/// say it.
fn nothing_is_called_cold_without_a_connection(vrx: &mut Vrx) {
    vrx.cx.update(|cx| Accounts::sign_out(cx, FIRST));
    vrx.draw();
    vrx.change(|store| store.settings.hot_least = 1);
    let online = |vrx: &mut Vrx| {
        let named = vrx.named().into_iter();
        let mut named = named.map(|(name, _)| name);
        named.find(|name| name.starts_with("Friends online: "))
    };
    for page in ["Hot Instances", "Dashboard"] {
        vrx.press(page);
        let before = online(vrx);
        assert!(
            !says_nothing_is_hot(vrx) && !vrx.shows("Loading…"),
            "{page}"
        );
        // A short nap, so the connection begins anew.
        sleeps(vrx, 5);
        assert!(!says_nothing_is_hot(vrx) && vrx.shows("Loading…"), "{page}");
        assert_eq!(online(vrx), before, "most still are");
        vrx.wait(12);
        assert!(
            !says_nothing_is_hot(vrx) && !vrx.shows("Loading…"),
            "{page}"
        );
    }
}

/// When that list does not come, a page says so. It neither goes on loading nor says that
/// nothing is hot.
fn a_list_that_stays_away_after_a_long_sleep_is_told(vrx: &mut Vrx) {
    for (key, minutes, told) in [
        // Nothing asks for a list without a connection. And here it is time for one.
        (DEAF, 20, "No live connection to"),
        (FADES, 120, "friends could not refresh."),
    ] {
        vrx.cx.update(|cx| {
            Accounts::sign_in(cx, FIRST, "Mica".into(), Secret::new(key));
        });
        vrx.draw();
        assert!(is_anything_hot(vrx), "{key}");
        sleeps(vrx, minutes);
        for page in ["Hot Instances", "Dashboard"] {
            vrx.press(page);
            assert!(vrx.shows("Loading…") && !vrx.shows(told), "{key}, {page}");
        }
        vrx.wait(3 * 60);
        for page in ["Hot Instances", "Dashboard"] {
            vrx.press(page);
            assert!(vrx.shows(told) && !vrx.shows("Loading…"), "{key}, {page}");
            assert!(!says_nothing_is_hot(vrx), "{key}, {page}");
        }
        vrx.cx.update(|cx| Accounts::sign_out(cx, FIRST));
        vrx.draw();
    }
}

/// A list that came only in part says so, until a whole one is here.
fn a_part_of_the_friends_is_not_all(vrx: &mut Vrx) {
    let missing = format!("Some {} friends could not load yet", FIRST.info().name);
    let file = std::env::temp_dir().join(format!("vrx-part-{}.json", std::process::id()));
    for (key, is_missing) in [(GAPS, true), ("key", false)] {
        vrx.cx
            .update(|cx| Accounts::sign_in(cx, FIRST, "mica".into(), Secret::new(key)));
        vrx.draw();
        // More than are together anywhere, but not with the usual number.
        vrx.change(|store| store.settings.hot_least = 10);
        assert!(is_anything_hot(vrx));
        for page in ["Friends", "Hot Instances", "Dashboard"] {
            vrx.press(page);
            assert_eq!(vrx.shows(&missing), is_missing, "{page}");
            assert_eq!(vrx.shows("Try again"), is_missing, "{page}");
            let nothing = ["No hot instances right now", "Hot instances: 0"];
            let nothing = nothing.map(|words| vrx.shows(words));
            let is_said = !is_missing;
            let expected = match page {
                "Hot Instances" => [is_said, false],
                "Dashboard" => [is_said; 2],
                _ => [false; 2],
            };
            assert_eq!(nothing, expected, "{page}");
        }
        // The way to change that number stays.
        assert!(vrx.shows("Min. friends"));
        // Whoever did not come can be online, so nobody says that nobody is.
        vrx.change(|store| {
            let friends = store.data.friends_mut();
            friends.retain(|_, friend| friend.presence == Presence::Offline);
        });
        let none = if is_missing { "…" } else { "0" };
        for what in ["Friends online", "In game right now", "Hot instances"] {
            assert!(vrx.shows(&format!("{what}: {none}")), "{what}");
        }
        vrx.press("Friends");
        for section in ["In-Game", "Online"] {
            assert!(vrx.shows(&format!("{section} ({none})")), "{section}");
        }
        assert!(vrx.shows("Offline (") && !vrx.shows("Offline (…)"));
        vrx.change(|store| store.data.friends_mut().clear());
        assert_eq!(vrx.shows("No friends yet"), !is_missing);
        assert_eq!(vrx.shows("0 friends"), !is_missing);
        // Whoever takes the file somewhere else has to know, too.
        *vrx.computer.picks.lock().unwrap() = Some(file.clone());
        vrx.press("Settings");
        vrx.press("Accounts");
        vrx.press("Export…");
        let lacks = vrx
            .said()
            .contains("friends aren’t in it, because their list didn’t load");
        let written = std::fs::read_to_string(&file).unwrap();
        let is_whole = written.contains(r#""friendsListLoaded": true"#);
        assert_eq!((lacks, is_whole), (is_missing, !is_missing));
        vrx.change(|store| store.said = None);
        vrx.cx.update(|cx| Accounts::sign_out(cx, FIRST));
        vrx.draw();
    }
    std::fs::remove_file(file).unwrap();
}

/// Until friends are here, the Dashboard does not say that nothing is hot. And a try that
/// did not work is nothing new.
fn what_did_not_come_is_not_there(vrx: &mut Vrx) {
    vrx.cx.update(|cx| {
        Store::change_settings(cx, |settings| settings.hides_empty = false);
        for platform in Platform::ALL {
            Accounts::sign_in(cx, *platform, "mica".into(), Secret::new(SILENT));
        }
    });
    vrx.press("Dashboard");
    assert!(vrx.shows("Try again"));
    assert!(!vrx.shows("Min. friends"));
    vrx.press("Groups");
    for button in ["Try again", "Refresh"] {
        vrx.change(|store| store.said = None);
        vrx.press(button);
        assert_eq!(
            vrx.said(),
            "VRX already tried. Try again in a little while.",
            "{button}"
        );
    }
}

/// Friends are live, so hours on one page cost next to nothing. The numbers are
/// how often one platform is asked. docs/REQUESTS.md has them, too.
fn an_hour_costs_little(vrx: &mut Vrx) {
    let hour = |vrx: &mut Vrx| {
        for _ in 0..60 {
            vrx.wait(60);
        }
    };
    // What VRX asks for when it opens.
    let opening = vrx.asked.take();
    for (what, most) in [("check", 1), ("friends", 1), ("listen", 1), ("players", 1)] {
        assert_eq!(opening[what], most, "{opening:?}");
    }
    for page in PAGES {
        vrx.press(page);
        vrx.asked.take();
        hour(vrx);
        let asked = vrx.asked.take();
        let friends = asked.get("friends").copied().unwrap_or_default();
        assert!(friends <= 1, "{page}: {asked:?}");
        assert!(
            asked.keys().all(|what| *what == "friends"),
            "{page}: {asked:?}"
        );
    }

    // The user can want none of it by itself.
    vrx.press("Settings");
    vrx.press("Behavior");
    vrx.pick("Friends background re-sync", "Manual only");
    vrx.press("Friends");
    vrx.asked.take();
    for _ in 0..3 {
        hour(vrx);
    }
    assert!(vrx.asked.take().is_empty());
    vrx.press("Refresh");
    assert_eq!(vrx.asked.take().get("friends"), Some(&1));
    vrx.press("Settings");
    vrx.press("Behavior");
    vrx.pick("Friends background re-sync", "Every hour");

    // One that never answers is not asked in a hurry.
    vrx.press("Settings");
    vrx.press("Accounts");
    vrx.press("Sign out");
    vrx.press("Sign out");
    vrx.cx.update(|cx| {
        let last = Platform::ALL[Platform::ALL.len() - 1];
        Accounts::sign_in(cx, last, "mica".into(), Secret::new(SILENT));
    });
    vrx.press("Friends");
    vrx.asked.take();
    hour(vrx);
    let asked = vrx.asked.take();
    assert!(asked["listen"] <= 60, "{asked:?}");
    assert!(asked["friends"] <= 9, "{asked:?}");
    assert!(asked["players"] <= 9, "{asked:?}");
}

/// Pages remember what they showed, and going through friends asks nothing.
fn looking_around_costs_little(vrx: &mut Vrx) {
    vrx.wait(60 * 60);
    vrx.asked.take();
    for page in PAGES {
        vrx.press(page);
    }
    let mut first = vrx.asked.take();
    // Each of those is a file, and stays on this computer.
    first.remove("picture");
    assert!(first.values().all(|count| *count == 1), "{first:?}");
    for _ in 0..5 {
        for page in PAGES {
            vrx.press(page);
        }
    }
    assert!(vrx.asked.take().is_empty());
    // What is on every page is as old as a page can be.
    vrx.wait(5 * 60);
    vrx.press("Friends");
    let mut again = vrx.asked.take();
    // An hour after the last time.
    again.remove("friends");
    assert_eq!(again.into_iter().collect::<Vec<_>>(), [("players", 1)]);

    for name in ["Iris Circuitbreaker", "Mica", "Iris Circuitbreaker"] {
        vrx.press(name);
    }
    assert_eq!(vrx.asked.take().get("profile"), None);
    vrx.wait(1);
    assert_eq!(vrx.asked.take().get("profile"), Some(&1));
    vrx.key("escape");
    vrx.press("Iris Circuitbreaker");
    vrx.wait(1);
    assert!(vrx.asked.take().is_empty(), "VRX has it already");

    // The Dashboard shows nothing of its own while its sections move.
    vrx.key("escape");
    vrx.press("Settings");
    vrx.wait(60 * 60);
    vrx.asked.take();
    vrx.press("Reorder");
    vrx.press("Dashboard");
    assert_eq!(asked(vrx), [("players", 1)]);
    // Every other page is as always.
    vrx.press("Groups");
    assert_eq!(asked(vrx), [("groups", 1)]);
    vrx.press("Dashboard");
    assert_eq!(asked(vrx), []);
    vrx.press("Done");
    assert_eq!(asked(vrx), [("worlds", 1), ("worn", 1)]);
}

/// Without its window VRX stays connected, and asks for nothing else.
fn vrx_goes_on_without_its_window(vrx: &mut Vrx) {
    vrx.press("Friends");
    vrx.wait(60);
    vrx.asked.take();
    vrx.close();
    for _ in 0..60 {
        vrx.cx.advance_clock(Duration::from_secs(60));
        vrx.cx.run_until_parked();
    }
    let asked = vrx.asked.take();
    let only_friends = asked.iter().all(|it| it == (&"friends", &1));
    assert!(only_friends, "{asked:?}");
    vrx.reopen();
    assert_eq!(vrx.store(|store| store.page), PageId::Friends);
    assert!(vrx.shows("Iris Circuitbreaker"));
    assert!(vrx.shows(&connections("Live")));
    let asked = vrx.asked.take();
    assert!(asked.keys().all(|what| *what == "players"), "{asked:?}");
}

/// A second try shows the one that is there.
fn there_is_only_one_window(vrx: &mut Vrx) {
    vrx.cx.update(show_window);
    assert_eq!(vrx.cx.update(|cx| cx.windows()).len(), 1);
}

/// Refresh asks again, but not twice within a minute.
fn refresh_keeps_its_distance(vrx: &mut Vrx) {
    vrx.press("Explore");
    vrx.wait(60);
    vrx.asked.take();
    vrx.press("Refresh");
    let asked = vrx.asked.take();
    assert_eq!(
        asked.into_iter().collect::<Vec<_>>(),
        [("players", 1), ("worlds", 1)]
    );
    vrx.wait(59);
    vrx.press("Refresh");
    assert!(vrx.asked.take().is_empty());
    assert_eq!(vrx.said(), "This is from a moment ago. Try again soon.");
    vrx.wait(1);
    vrx.press("Refresh");
    assert_eq!(vrx.asked.take().len(), 2);
}

fn signing_in_and_out(vrx: &mut Vrx) {
    sign_in(vrx, "hunter2");
    assert!(is_signed_in(vrx));
    vrx.press("Sign out");
    vrx.press("Cancel");
    assert!(is_signed_in(vrx));
    vrx.press("Sign out");
    assert_eq!(
        vrx.store(|store| store.popup.clone()),
        Some(Popup::SignOut(FIRST))
    );
    // Right now VRX asks whether the account still is signed in, so the answer waits.
    let yes = vrx.place_of("Sign out");
    vrx.cx.update(|cx| Accounts::doubt(cx, FIRST));
    let draw = |_, window: &mut gpui::Window, cx: &mut gpui::App| {
        window.draw(cx).clear(cx);
    };
    vrx.cx.update_window(vrx.window, draw).unwrap();
    vrx.press_at(yes);
    assert!(vrx.store(|store| store.popup.is_some()));
    assert!(is_signed_in(vrx));
    vrx.press("Sign out");
    assert!(!is_signed_in(vrx));
    assert!(asks_who_it_is(vrx));
}

fn a_wrong_password_can_be_typed_again(vrx: &mut Vrx) {
    sign_in(vrx, WRONG);
    let trouble = vrx.store(|store| store.accounts.trouble(FIRST));
    assert_eq!(trouble, Some(Trouble::With(Problem::WrongDetails)));
    // The name is still there, the password is gone and its box is ready.
    assert!(vrx.is_on("Password"));
    vrx.key("enter");
    assert!(!is_signed_in(vrx), "nothing is sent without a password");
    vrx.type_in("hunter2");
    vrx.key("enter");
    assert!(is_signed_in(vrx));
}

fn a_code_finishes_signing_in(vrx: &mut Vrx) {
    // With one card there is only one box called Password.
    vrx.cx.update(|cx| {
        Store::change_settings(cx, |settings| settings.platforms = vec![FIRST]);
    });
    sign_in(vrx, NEEDS_CODE);
    assert!(vrx.is_on("Verification code"));
    vrx.type_in(WRONG);
    vrx.key("enter");
    let trouble = vrx.store(|store| store.accounts.trouble(FIRST));
    assert_eq!(trouble, Some(Trouble::With(Problem::WrongCode)));
    vrx.press("Back");
    assert!(asks_who_it_is(vrx));
    vrx.press("Password");
    vrx.type_in(NEEDS_CODE);
    vrx.press("Connect");
    vrx.type_in("123456");
    vrx.press("Verify");
    assert!(is_signed_in(vrx));
}

/// GPUI may measure words for another width than they are drawn in when something beside
/// them changes. They once ran over the next card.
fn words_stay_in_their_card(vrx: &mut Vrx) {
    vrx.cx
        .update(|cx| Store::set_up(cx, Some(SetupStep::SignIn)));
    vrx.draw();
    vrx.press("Username or email");
    for _ in 0..2 {
        let named = vrx.named();
        let place = |name: &str| {
            let found = named.iter().find(|(label, _)| label.starts_with(name));
            found
                .unwrap_or_else(|| panic!("nothing is called {name:?}"))
                .1
        };
        let button = place("Use my sign-in from");
        let hints = button.bottom()..button.bottom() + button.size.height * 2.0;
        let letters = vrx.quiet_letters().into_iter().map(|it| it.center());
        let letters: Vec<_> = letters.filter(|it| hints.contains(&it.y)).collect();
        assert!(!letters.is_empty());
        // The cards are as far apart as pictures in a grid, and their boxes a little more.
        let between = (place("Username or email").right() + place("Email address").left()) / 2.0;
        let half = px(f32::from(PICTURE_GAP as u8)) / 2.0;
        let outside = letters.iter().filter(|it| (it.x - between).abs() < half);
        assert_eq!(outside.count(), 0);
        vrx.type_in("m");
    }
}

/// On a screen that draws everything larger or smaller, a page looks the same wherever the window
/// comes from. GPUI kept what it had measured for the other screen: words ran out of their
/// buttons, and what comes after them was somewhere else.
fn words_fit_on_another_screen(_: &mut Vrx) {
    for scale in [1.0, 2.0] {
        let [moved, there] = &mut [Vrx::open(true), Vrx::open(true)];
        there.go_to_screen(scale);
        // Activity says what time it is.
        for page in PAGES.iter().filter(|page| **page != "Activity") {
            moved.go_to_screen(1.75);
            moved.press(page);
            moved.go_to_screen(scale);
            there.press(page);
            assert_eq!(moved.read(), there.read(), "{page} at {scale}");
        }
    }
}

/// What a list on Explore is about is on one line with how many worlds it shows, also in the
/// smallest window, on every screen.
fn explore_says_it_on_one_line(vrx: &mut Vrx) {
    vrx.press("Explore");
    for list in ["Popular now", "New", "Recently updated"] {
        vrx.press(list);
        for scale in [1.0, 1.25, 1.5, 1.75, 2.0] {
            vrx.go_to_screen(scale);
            let read = vrx.read();
            let place = |is_it: &dyn Fn(&str) -> bool| {
                let found = read.iter().find(|(words, _)| is_it(words));
                found.unwrap_or_else(|| panic!("{list} at {scale}")).1
            };
            let about = place(&|words| words.contains("ublic worlds"));
            let shown = place(&|words| words == "Worlds shown");
            assert!(
                about.right() < shown.left() && about.top() < shown.bottom(),
                "{list} at {scale}: {about:?}, {shown:?}"
            );
            assert!(shown.top() < about.bottom(), "{list} at {scale}");
        }
    }
}

/// As VRX opens, full HD, and a very wide screen, with how many worlds share a row there.
const SCREENS: [(f32, f32, usize); 3] = [
    (WINDOW_WIDTH, WINDOW_HEIGHT, 2),
    (1920.0, 1040.0, 5),
    (3440.0, 1400.0, 5),
];

/// On a very wide screen, the cards of worlds are not lost at the left of an empty page.
fn worlds_grow_with_the_window(_: &mut Vrx) {
    for (width, height, across) in SCREENS {
        let vrx = &mut Vrx::open_sized(true, width, height);
        vrx.press("Explore");
        let on_explore = vrx.called("Aurora Transit Lounge")[0];
        let end = vrx.called("Refresh")[0].right();
        let row = end - on_explore.left();
        let gaps = px(f32::from(PICTURE_GAP as u8)) * (across - 1) as f32;
        let share = (row - gaps) / across as f32;
        assert!((on_explore.size.width - share).abs() < px(1.0), "{width}");
        // Few of them are as large as many.
        vrx.press("Favorites");
        let few = vrx.called("The Conservatory After Rain")[0].size.width;
        assert_eq!(few, on_explore.size.width, "{width}");
        // The user only looks for a name among the groups, so there are as many as fit.
        vrx.press("Groups");
        let group = vrx.called("Lantern Walkers")[0].size.width;
        assert!(group < px(WINDOW_WIDTH / 2.0), "{group:?} at {width}");
    }
}

/// Friends come together in this many places, two of them in each, and are nowhere else.
fn gather(vrx: &mut Vrx, friend: &Friend, places: usize) {
    vrx.change(|store| {
        let friends = store.data.friends_mut();
        friends.clear();
        for number in 0..places * 2 {
            let mut friend = friend.clone();
            friend.id = format!("usr-{number}");
            let place = friend.place_mut().unwrap();
            place.instance_id = (number / 2).to_string();
            place.world = format!("Place {}", place.instance_id);
            friends.insert(Key::of(&friend), friend);
        }
    });
}

/// How many of these places are in each row. Those beside each other are equally wide, and
/// leave no room before `end`.
fn rows_of_places(vrx: &mut Vrx, end: Pixels) -> Vec<usize> {
    let named = vrx.named();
    let cards = named.iter().filter(|(name, _)| name.starts_with("Place "));
    let mut rows: Vec<Vec<Bounds<Pixels>>> = Vec::new();
    for (_, card) in cards {
        match rows.last_mut() {
            Some(row) if row[0].top() == card.top() => row.push(*card),
            _ => rows.push(vec![*card]),
        }
    }
    let (first, gap) = (rows[0][0], px(f32::from(PICTURE_GAP as u8)));
    let is_near = |one: Pixels, other: Pixels| (one - other).abs() < px(1.0);
    for row in &rows {
        assert!(is_near(row[0].left(), first.left()), "{row:?}");
        assert!(is_near(row[row.len() - 1].right(), end), "{row:?}, {end:?}");
        for beside in row.windows(2) {
            assert!(is_near(beside[0].right() + gap, beside[1].left()));
            assert!(is_near(beside[0].size.width, beside[1].size.width));
        }
    }
    rows.iter().map(Vec::len).collect()
}

/// One hot place is as wide as the page, two are half as wide, and there are never more than
/// three beside each other. The Dashboard has one row of them, and the way to the others.
fn hot_places_fill_their_rows(_: &mut Vrx) {
    for (width, _, across) in SCREENS {
        let vrx = &mut Vrx::open_sized(true, width, WINDOW_HEIGHT * 4.0);
        let mica = Key::new(FIRST, "usr-mica");
        let mica = vrx.store(|store| store.data.friends()[&mica].clone());
        // For one place, for two, and so on.
        let (most, all): (usize, [&[usize]; 7]) = match across {
            2 => (
                2,
                [
                    &[1],
                    &[2],
                    &[2, 1],
                    &[2, 2],
                    &[2, 2, 1],
                    &[2, 2, 2],
                    &[2, 2, 2, 1],
                ],
            ),
            _ => (3, [&[1], &[2], &[3], &[2, 2], &[3, 2], &[3, 3], &[3, 2, 2]]),
        };
        for (places, rows) in (1..).zip(all) {
            gather(vrx, &mica, places);
            vrx.press("Hot Instances");
            let end = vrx.called("About this number")[0].right();
            assert_eq!(rows_of_places(vrx, end), rows, "{places} at {width}");
            vrx.press("Dashboard");
            let end = vrx.called(&format!("See all {places}"))[0].right();
            let shown = places.min(most);
            assert_eq!(rows_of_places(vrx, end), [shown], "{places} at {width}");
        }
    }
}

/// Wider cards show larger pictures, but VRX asks for each one only once. Here it cannot save
/// any, as when the disk is full.
fn a_wider_window_asks_for_no_picture_again(_: &mut Vrx) {
    let [small, .., wide] = SCREENS;
    let vrx = &mut Vrx::open_sized(true, small.0, small.1);
    vrx.press("Hot Instances");
    let mut asked = |(width, height, _): (f32, f32, usize)| {
        vrx.resize(width, height);
        for _ in 0..10 {
            vrx.draw();
        }
        vrx.asked.take().remove("picture").unwrap_or_default()
    };
    assert!(asked(small) > 0);
    assert_eq!([wide, small, wide].map(asked), [0; 3]);
}

/// Each platform lists as many worlds as VRX asks it for.
fn list_many_worlds(vrx: &mut Vrx) {
    vrx.cx.update(|cx| {
        Store::change(cx, |store| {
            for list in Platform::ALL.iter().map(|one| (*one, WorldList::Popular)) {
                let world = store.data.world(&store.data.lists[&list][0]).unwrap();
                let world = world.clone();
                let worlds = (0..WORLDS_LISTED).map(|number| {
                    let mut world = world.clone();
                    (world.id, world.name) = (format!("wrld-{number}"), format!("No. {number}"));
                    store.data.list_world(world)
                });
                let worlds = worlds.collect();
                store.data.lists.insert(list, worlds);
            }
        });
    });
    vrx.draw();
}

/// A row on Explore has no gap at its end, and the number says how many worlds there are.
fn explore_fills_its_rows(_: &mut Vrx) {
    for (width, _, across) in SCREENS {
        let vrx = &mut Vrx::open_sized(true, width, WINDOW_HEIGHT * 4.0);
        vrx.press("Explore");
        list_many_worlds(vrx);
        let is_end = |vrx: &mut Vrx, way: &str| {
            let button = format!("{way}: Worlds shown");
            vrx.heard(&button, Node::is_disabled)
        };
        while !is_end(vrx, "Less") {
            vrx.press("Less: Worlds shown");
        }
        let mut rows = 1;
        loop {
            let named = vrx.named();
            let cards = named.iter().filter(|(name, _)| name.starts_with("No. "));
            let cards = cards.count();
            assert_eq!(cards, rows * across, "{width}");
            let said = vrx.heard("Worlds shown", Node::numeric_value);
            assert_eq!(said, Some(cards as f64), "{width}");
            if is_end(vrx, "More") {
                break;
            }
            vrx.press("More: Worlds shown");
            rows += 1;
        }
        assert!(rows * across >= WORLDS_LISTED, "{rows} rows at {width}");
        let kept = vrx.store(|store| store.settings.worlds_most);
        assert!(kept as usize <= WORLDS_LISTED, "{kept} at {width}");
        vrx.change(|store| store.data.lists.values_mut().for_each(Vec::clear));
        assert!(vrx.shows("No worlds"), "{width}");
        let said = vrx.heard("Worlds shown", Node::numeric_value);
        assert_eq!(said, Some(0.0), "{width}");
        assert!(is_end(vrx, "Less") && is_end(vrx, "More"), "{width}");
    }
}

/// One card alone fills its row on every screen, but its picture stops growing. Without that,
/// it covered the whole page on a large one.
fn a_card_alone_stays_low(_: &mut Vrx) {
    for (width, height, _) in SCREENS {
        let vrx = &mut Vrx::open_sized(true, width, height);
        vrx.change_friend("usr-mica", |mica| mica.presence = Presence::Offline);
        let count = |vrx: &mut Vrx| vrx.store(|store| store.settings.hot_least);
        vrx.cx.update(|cx| {
            Store::change_settings(cx, |settings| settings.hot_least = 4);
        });
        vrx.draw();
        assert_eq!(count(vrx), 4);
        for page in ["Dashboard", "Hot Instances"] {
            vrx.press(page);
            let named = vrx.named();
            let cards = named.iter().filter(|(name, _)| {
                is_called(name, "Aurora Transit Lounge") && name.contains("Fern")
            });
            let cards: Vec<_> = cards.map(|(_, bounds)| bounds.size).collect();
            let [card] = cards.as_slice() else {
                panic!("{cards:?} on {page} at {width}");
            };
            assert!(
                card.width > px(width / 2.0),
                "{card:?} on {page} at {width}"
            );
            assert!(
                card.height < px(height / 3.0),
                "{card:?} on {page} at {width}"
            );
        }
    }
}

/// The step is as wide in every window, so its cards are too.
fn a_step_fits_its_cards(_: &mut Vrx) {
    let cards = |width: f32| {
        let vrx = &mut Vrx::open_sized(false, width, WINDOW_HEIGHT);
        vrx.cx
            .update(|cx| Store::set_up(cx, Some(SetupStep::SignIn)));
        vrx.draw();
        let named = vrx.named();
        let boxes = ["Username or email", "Email address"];
        boxes.map(|name| {
            named
                .iter()
                .find(|(label, _)| label.starts_with(name))
                .unwrap()
                .1
                .size
        })
    };
    let as_opened = cards(WINDOW_WIDTH);
    assert_eq!(as_opened[0], as_opened[1], "one beside the other");
    assert_eq!(cards(WINDOW_WIDTH * 2.0), as_opened);
}

/// On a small screen most of the card is out of sight.
fn why_a_sign_in_failed_is_in_sight(_: &mut Vrx) {
    let vrx = &mut Vrx::open_with(false, 520.0);
    vrx.cx
        .update(|cx| Store::set_up(cx, Some(SetupStep::SignIn)));
    vrx.draw();
    fill_in(vrx, WRONG);
    let (named, read) = (vrx.named(), vrx.read());
    let find = |all: &[(String, Bounds<Pixels>)], name: &str| {
        let found = all.iter().find(|(words, _)| words.starts_with(name));
        found.unwrap().1
    };
    let place = |name: &str| find(&named, name);
    let why = find(&read, "Those sign-in details didn’t work");
    assert!(why.top() >= place("Password").bottom());
    assert!(why.bottom() <= place("Connect").top());
    assert!(why.bottom() <= place("Skip setup").top());
}

/// The same in a question that gets longer. What it is about takes two lines.
fn a_question_keeps_its_lines(_: &mut Vrx) {
    let vrx = &mut Vrx::open_with(true, WINDOW_HEIGHT);
    vrx.press("Friends");
    vrx.change_friend("usr-iris", |iris| {
        iris.place_mut().unwrap().world =
            "A rooftop garden with music and talks and something to eat".into();
    });
    vrx.press("Iris Circuitbreaker");
    let behind = vrx.quiet_letters();
    vrx.press("Join");
    for press in ["More info", "Less info"] {
        vrx.press(press);
        let named = vrx.named();
        let title = |(name, _): &&(String, _)| name.starts_with("Join ");
        let around = named.iter().rfind(title).unwrap().1;
        let mut letters = vrx.quiet_letters();
        letters.retain(|it| !behind.contains(it));
        let padding = around.right() - px(f32::from(DIALOG_PADDING as u8) / 2.0);
        assert!(letters.iter().any(|it| around.contains(&it.center())));
        assert_eq!(letters.iter().find(|it| it.right() > padding), None);
    }
}

/// Another program with a sign-in to the first platform, as that one writes it. It is
/// open as long as nobody lets go of this.
fn open_vrcx(apps: &std::path::Path, key: &str) -> rusqlite::Connection {
    use base64::{Engine, prelude::BASE64_STANDARD};

    std::fs::create_dir_all(apps.join("VRCX")).unwrap();
    let vrcx = rusqlite::Connection::open(apps.join("VRCX/VRCX.sqlite3")).unwrap();
    vrcx.pragma_update(None, "journal_mode", "WAL").unwrap();
    let table = "CREATE TABLE IF NOT EXISTS cookies (`key` TEXT PRIMARY KEY, `value` TEXT)";
    vrcx.execute(table, []).unwrap();
    let cookies =
        format!(r#"[{{ "Name": "auth", "Value": "{key}", "Domain": "api.vrchat.cloud" }}]"#);
    let cookies = BASE64_STANDARD.encode(cookies);
    let keep = "INSERT OR REPLACE INTO cookies VALUES ('default', ?1)";
    vrcx.execute(keep, [cookies]).unwrap();
    vrcx
}

/// Whoever is signed in to another program needs no password. VRX looks for that when the
/// user presses for it, and the platform hears of it only when there is something.
fn a_sign_in_from_another_program_is_enough(vrx: &mut Vrx) {
    const USE_IT: &str = "Use my sign-in from VRCX";
    let all = std::env::temp_dir().join(format!("vrx-elsewhere-{}", std::process::id()));
    let (home, apps) = (all.join("home"), all.join("apps"));
    std::fs::create_dir_all(&home).unwrap();
    std::fs::create_dir_all(&apps).unwrap();
    *vrx.computer.apps.lock().unwrap() = Some(apps.clone());
    let give = move |store: &mut Store| store.backups = Backups::new(Some(home));
    vrx.cx.update(|cx| Store::change(cx, give));
    let trouble = |vrx: &mut Vrx| {
        vrx.press(USE_IT);
        vrx.store(|store| store.accounts.trouble(FIRST))
    };
    vrx.press("Settings");
    vrx.press("Accounts");
    vrx.asked.take();
    let nothing = Trouble::NotElsewhere(NotFound::Nothing);
    assert_eq!(trouble(vrx), Some(nothing));
    assert!(vrx.shows("No sign-in from VRCX was found on this computer. Use your password."));
    let vrcx = open_vrcx(&apps, ENDS);
    let is_open = Trouble::NotElsewhere(NotFound::IsOpen);
    assert_eq!(trouble(vrx), Some(is_open));
    assert!(vrx.shows("VRCX is open or didn’t close properly. Close it and try again."));
    assert!(vrx.asked.take().is_empty());

    vrcx.close().unwrap();
    assert_eq!(trouble(vrx), Some(Trouble::EndedElsewhere));
    assert!(vrx.shows("The sign-in from VRCX doesn’t work anymore. Use your password."));
    assert_eq!(vrx.asked.take().len(), 1);

    open_vrcx(&apps, NEEDS_CODE).close().unwrap();
    assert_eq!(trouble(vrx), None);
    assert!(vrx.is_on("Verification code"));
    vrx.press("Back");

    open_vrcx(&apps, "hunter2").close().unwrap();
    assert_eq!(trouble(vrx), None);
    assert!(is_signed_in(vrx) && !vrx.shows(USE_IT));
    std::fs::remove_dir_all(all).unwrap();
}

/// This copy came from the installer, and newer ones come from there. Gives back the
/// folder they go to.
fn is_installed(vrx: &mut Vrx, name: &str) -> (Arc<PretendReleases>, std::path::PathBuf) {
    let home = std::env::temp_dir().join(format!("vrx-{name}-{}", std::process::id()));
    let releases = Arc::<PretendReleases>::default();
    let updates = Updates::new(
        releases.clone(),
        Some(vrx_updates::Pack::Installer),
        Some(home.clone()),
    );
    // It begins with the channel that this version came from.
    vrx.cx.update(|cx| {
        Store::change_settings(cx, |settings| settings.channel = Channel::Stable);
        Store::change(cx, |store| store.updates = updates);
    });
    vrx.press("Settings");
    vrx.press("About");
    (releases, home)
}

fn there_is(releases: &PretendReleases, channel: &'static str, version: &str) {
    let release = PretendReleases::release(version).unwrap();
    let mut newest = releases.newest.lock().unwrap();
    newest.insert(channel, Ok(release));
}

fn was_asked(releases: &PretendReleases) -> Vec<String> {
    std::mem::take(&mut *releases.asked.lock().unwrap())
}

/// What VRX leaves to the computer when it ends, because the user wants that or because
/// the computer turns off.
fn ends(vrx: &mut Vrx, user_wants_that: bool) -> Vec<String> {
    vrx.cx.update(|cx| {
        if user_wants_that {
            Store::change(cx, |store| store.updates.user_leaves());
        }
        Updates::at_the_end(cx)();
    });
    vrx.computer.opened()
}

/// Nothing of a newer VRX comes before the user presses for it, one step at a time.
fn a_newer_vrx_comes_step_by_step(vrx: &mut Vrx) {
    vrx.press("Settings");
    vrx.press("About");
    assert!(!vrx.shows("Automatic updates"));
    vrx.press("Open releases page");
    assert_eq!(vrx.computer.opened(), [vrx_updates::PAGE]);

    let (releases, home) = is_installed(vrx, "newer");
    vrx.press("Check for updates");
    assert!(vrx.shows("This is the newest version."));
    let is_offered = |vrx: &mut Vrx, what: &str| vrx.named().iter().any(|(name, _)| name == what);
    assert!(!is_offered(vrx, "Update"));
    was_asked(&releases);

    there_is(&releases, "Stable", "2.1.0");
    vrx.press("Check for updates");
    assert!(vrx.shows("Update to v2.1.0") && !vrx.shows("This is the newest version."));
    assert_eq!(was_asked(&releases), ["Stable"]);
    // Everywhere else the sidebar says so.
    vrx.press("Friends");
    vrx.press("Update");
    assert!(is_offered(vrx, "Restart") && !is_offered(vrx, "Update"));
    assert_eq!(was_asked(&releases), ["v2.1.0"]);
    vrx.press("Settings");
    // The installer would end with the computer.
    assert!(ends(vrx, false).is_empty());
    vrx.press("Restart to update");
    // Whatever it saves comes first.
    assert!(vrx.computer.opened().is_empty());
    assert_eq!(ends(vrx, false), ["the newer VRX"]);
    std::fs::remove_dir_all(home).unwrap();
}

/// After anything that did not work, the user can try again.
fn a_newer_vrx_can_fail_to_come(vrx: &mut Vrx) {
    let (releases, home) = is_installed(vrx, "failing");
    let unreachable = Err(vrx_updates::Trouble::Unreachable);
    releases
        .newest
        .lock()
        .unwrap()
        .insert("Stable", unreachable.clone());
    vrx.press("Check for updates");
    assert!(vrx.shows("Couldn’t check for updates."));
    there_is(&releases, "Stable", "2.1.0");
    vrx.press("Check for updates");
    assert!(!vrx.shows("Couldn’t"));

    let comes_as = |what: Option<&[u8]>| {
        *releases.comes_as.lock().unwrap() = what.map(<[u8]>::to_vec);
    };
    comes_as(Some(b"something else"));
    vrx.press("Update to v2.1.0");
    assert!(vrx.shows("Couldn’t download the update.") && vrx.shows("Update to v2.1.0"));
    comes_as(None);
    vrx.press("Update to v2.1.0");
    vrx.computer.refuses.store(true, Ordering::Relaxed);
    vrx.press("Restart to update");
    assert!(vrx.shows("Couldn’t install the update."));
    // What is there does not have to come again.
    was_asked(&releases);
    vrx.press("Update to v2.1.0");
    assert!(was_asked(&releases).is_empty());
    vrx.computer.refuses.store(false, Ordering::Relaxed);

    // Whoever closes the window that asks for the password can press again right away.
    let password = &vrx.computer.gets_no_password;
    password.store(true, Ordering::Relaxed);
    vrx.press("Restart to update");
    assert!(vrx.shows("the password was not given") && !vrx.shows("Couldn’t"));
    assert!(vrx.computer.opened().is_empty() && vrx.shows("Restart to update"));
    let password = &vrx.computer.gets_no_password;
    password.store(false, Ordering::Relaxed);

    // Whoever changed it in the meantime does not get it started.
    let file = home.join("newer/VRX-2.1.0-setup.exe");
    std::fs::write(&file, "something else").unwrap();
    vrx.press("Restart to update");
    assert!(vrx.shows("Couldn’t install the update."));
    assert!(vrx.computer.opened().is_empty());
    vrx.press("Update to v2.1.0");
    assert_eq!(was_asked(&releases), ["v2.1.0"]);
    vrx.press("Restart to update");
    assert_eq!(ends(vrx, false), ["the newer VRX"]);
    std::fs::remove_dir_all(home).unwrap();
}

/// Everything happens by itself for whoever wants that, on the channel they picked.
fn a_newer_vrx_can_come_by_itself(vrx: &mut Vrx) {
    let (releases, home) = is_installed(vrx, "by-itself");
    there_is(&releases, "Stable", "2.1.0");
    there_is(&releases, "Beta", "2.2.0-beta.1");
    vrx.cx.update(|cx| Updates::look_now_and_then(cx));
    vrx.wait(10);
    assert_eq!(was_asked(&releases), ["Stable"]);
    vrx.pick("Automatic updates", "On");
    assert_eq!(was_asked(&releases), ["v2.1.0"]);
    // That one is not what somebody on another channel gets, also in the middle of it.
    vrx.pick("Update channel", "Beta");
    assert_eq!(was_asked(&releases), ["Beta", "v2.2.0-beta.1"]);
    vrx.pick("Update channel", "Stable");
    was_asked(&releases);
    vrx.cx.update(|cx| {
        Store::change_settings(cx, |settings| settings.channel = Channel::Dev);
        Store::change_settings(cx, |settings| settings.channel = Channel::Beta);
    });
    vrx.draw();
    assert_eq!(was_asked(&releases), ["Dev", "Beta", "v2.2.0-beta.1"]);
    assert!(vrx.shows("Restart to update"));
    // Nothing is newer than what waits already.
    vrx.wait(5 * 60 * 60);
    assert_eq!(was_asked(&releases), ["Beta"]);
    assert!(vrx.shows("Restart to update") && !vrx.shows("This is the newest version."));
    vrx.pick("Update channel", "Dev");
    assert_eq!(was_asked(&releases), ["Dev"]);
    assert!(vrx.shows("This is the newest version.") && !home.join("newer").exists());
    there_is(&releases, "Dev", "2.2.0-dev.7");
    vrx.wait(5 * 60 * 60);
    assert_eq!(was_asked(&releases), ["Dev", "v2.2.0-dev.7"]);
    assert_eq!(ends(vrx, true), ["the newer VRX, unseen"]);
    std::fs::remove_dir_all(home).unwrap();
}

/// A repaired version takes the place of the one that waits, but not before it is there.
fn a_newer_vrx_gives_way_to_a_newer_one(vrx: &mut Vrx) {
    const HOURS: u64 = 5 * 60 * 60;
    let (releases, home) = is_installed(vrx, "gives-way");
    let file = |version: &str| home.join(format!("newer/VRX-{version}-setup.exe"));
    let comes_as = |what: Option<&[u8]>| {
        *releases.comes_as.lock().unwrap() = what.map(<[u8]>::to_vec);
    };
    there_is(&releases, "Stable", "2.1.0");
    vrx.cx.update(|cx| Updates::look_now_and_then(cx));
    vrx.pick("Automatic updates", "On");
    vrx.wait(10);
    was_asked(&releases);

    // Neither one that comes broken nor no answer at all takes away what is there.
    there_is(&releases, "Stable", "2.1.1");
    comes_as(Some(b"something else"));
    vrx.wait(HOURS);
    assert_eq!(was_asked(&releases), ["Stable", "v2.1.1"]);
    comes_as(None);
    let unreachable = Err(vrx_updates::Trouble::Unreachable);
    releases
        .newest
        .lock()
        .unwrap()
        .insert("Stable", unreachable);
    vrx.wait(HOURS);
    assert_eq!(was_asked(&releases), ["Stable"]);
    assert!(vrx.shows("Restart to update") && !vrx.shows("Couldn’t"));
    assert!(file("2.1.0").exists());
    assert_eq!(ends(vrx, true), ["the newer VRX, unseen"]);

    there_is(&releases, "Stable", "2.1.1");
    vrx.wait(HOURS);
    assert_eq!(was_asked(&releases), ["Stable", "v2.1.1"]);
    assert!(vrx.shows("Restart to update"));
    assert!(file("2.1.1").exists() && !file("2.1.0").exists());

    // Whoever turns it off in the middle of the next one still has the choice.
    there_is(&releases, "Stable", "2.1.2");
    vrx.cx.update(|cx| {
        Updates::look(cx);
        Store::change_settings(cx, |settings| settings.updates_itself = false);
    });
    vrx.draw();
    assert!(vrx.shows("Update to v2.1.1") && !vrx.shows("Restart to update"));
    vrx.press("Update to v2.1.1");

    // And whoever restarts then does not wait for it.
    was_asked(&releases);
    vrx.cx.update(|cx| {
        Updates::look(cx);
        Updates::go_on(cx);
    });
    vrx.draw();
    assert_eq!(ends(vrx, false), ["the newer VRX"]);
    std::fs::remove_dir_all(home).unwrap();
}

/// Whoever presses for each version gets a still newer one offered, and nothing of it comes
/// before they press again.
fn a_newer_vrx_is_only_offered_while_one_waits(vrx: &mut Vrx) {
    const HOURS: u64 = 5 * 60 * 60;
    let (releases, home) = is_installed(vrx, "only-offered");
    let file = |version: &str| home.join(format!("newer/VRX-{version}-setup.exe"));
    there_is(&releases, "Stable", "2.1.0");
    vrx.cx.update(|cx| Updates::look_now_and_then(cx));
    vrx.wait(10);
    vrx.press("Update to v2.1.0");
    let password = |vrx: &Vrx, is_missing| {
        let password = &vrx.computer.gets_no_password;
        password.store(is_missing, Ordering::Relaxed);
    };
    password(vrx, true);
    vrx.press("Restart to update");
    password(vrx, false);
    assert!(vrx.shows("Press Restart to update to try again."));
    was_asked(&releases);
    vrx.wait(HOURS);
    assert!(vrx.shows("Restart to update"));

    there_is(&releases, "Stable", "2.1.1");
    was_asked(&releases);
    vrx.wait(HOURS);
    assert_eq!(was_asked(&releases), ["Stable"]);
    assert!(vrx.shows("Update to v2.1.1") && !vrx.shows("Restart to update"));
    assert!(ends(vrx, true).is_empty() && !file("2.1.0").exists());
    vrx.press("Update to v2.1.1");
    assert_eq!(was_asked(&releases), ["v2.1.1"]);
    assert!(vrx.shows("Restart to update"));

    // Turning it on and off again leaves what they pressed for, in the middle of the next
    // one too.
    vrx.pick("Automatic updates", "On");
    there_is(&releases, "Stable", "2.1.2");
    vrx.cx.update(|cx| {
        Updates::look(cx);
        Store::change_settings(cx, |settings| settings.updates_itself = false);
    });
    vrx.draw();
    assert!(vrx.shows("Restart to update") && file("2.1.1").exists());
    assert_eq!(ends(vrx, true), ["the newer VRX, unseen"]);

    // But the one that comes by itself in its place is another one.
    vrx.pick("Automatic updates", "On");
    vrx.wait(HOURS);
    assert!(file("2.1.2").exists() && !file("2.1.1").exists());
    vrx.pick("Automatic updates", "Off");
    assert!(vrx.shows("Update to v2.1.2") && !vrx.shows("Restart to update"));
    assert!(ends(vrx, true).is_empty());
    std::fs::remove_dir_all(home).unwrap();
}

/// Whoever restarts VRX for a newer one hears what would be lost with that, once.
fn a_newer_vrx_waits_for_what_is_not_saved(vrx: &mut Vrx) {
    const STAYS: &str = "That is why VRX is still open.";
    let (releases, home) = is_installed(vrx, "unsaved");
    there_is(&releases, "Stable", "2.1.0");
    vrx.press("Check for updates");
    vrx.press("Update to v2.1.0");
    let file = SettingsFile::open(&home).unwrap();
    // Something has the name that VRX writes to first.
    std::fs::create_dir(home.join("settings.new")).unwrap();
    vrx.change(|store| store.saves_to(Some(file)));
    vrx.cx.update(|cx| {
        Store::change_settings(cx, |settings| settings.show_players = false);
    });

    vrx.press("Restart to update");
    vrx.wait(4);
    assert!(vrx.shows("Your settings cannot be saved.") && vrx.shows(STAYS));
    assert!(ends(vrx, false).is_empty());
    vrx.press("Restart to update");
    vrx.wait(4);
    assert_eq!(ends(vrx, false), ["the newer VRX"]);
    vrx.change(|store| store.saves_to(None));
    std::fs::remove_dir_all(home).unwrap();
}

/// What is wrong with the history stands on a page once, also while VRX stays open for that.
fn activity_says_once_why_vrx_stays_open(vrx: &mut Vrx) {
    const STAYS: &str = "That is why VRX is still open.";
    let (releases, home) = is_installed(vrx, "stays-open");
    there_is(&releases, "Stable", "2.1.0");
    vrx.press("Check for updates");
    vrx.press("Update to v2.1.0");
    let file = home.join("history.db");
    vrx.cx.update(|cx| pretend::use_history(cx, &file));
    vrx.draw();
    // Another program has the file.
    let other = rusqlite::Connection::open(&file).unwrap();
    other.execute_batch("BEGIN IMMEDIATE").unwrap();
    let says = |vrx: &mut Vrx| {
        let is_it = |words: &str| words.contains("what you deleted is still in there");
        let says = vrx.read().iter().filter(|(words, _)| is_it(words)).count();
        (says, vrx.shows(STAYS))
    };
    vrx.press("Activity");
    vrx.press("Clear");
    vrx.press("Clear");
    vrx.wait(1);
    assert_eq!(says(vrx), (1, false));
    vrx.press("Restart");
    vrx.wait(4);
    assert_eq!(says(vrx), (1, true));
    vrx.press("Friends");
    assert_eq!(says(vrx), (1, true));
    drop(other);
    vrx.wait(61);
    for page in ["Friends", "Activity"] {
        vrx.press(page);
        assert_eq!(says(vrx), (0, false), "{page}");
    }
    std::fs::remove_dir_all(home).ok();
}

/// Whoever changes their mind gets nothing that they did not press for.
fn a_newer_vrx_can_be_put_off(vrx: &mut Vrx) {
    let (releases, home) = is_installed(vrx, "put-off");
    there_is(&releases, "Stable", "2.1.0");
    there_is(&releases, "Beta", "2.2.0-beta.1");
    vrx.press("Check for updates");
    vrx.pick("Automatic updates", "On");
    let password = &vrx.computer.gets_no_password;
    password.store(true, Ordering::Relaxed);
    vrx.press("Restart to update");
    assert!(vrx.shows("Press Restart to update to try again."));
    let password = &vrx.computer.gets_no_password;
    password.store(false, Ordering::Relaxed);
    vrx.pick("Automatic updates", "Off");
    // Nothing on the page names a button that is gone.
    assert!(!vrx.shows("Restart to update"));
    assert!(vrx.shows("Update to v2.1.0") && ends(vrx, true).is_empty());

    // The same while it comes. What there was to know about it stays.
    std::fs::remove_dir_all(home.join("newer")).unwrap();
    was_asked(&releases);
    let automatic = |cx: &mut gpui::App, on: bool| {
        Store::change_settings(cx, |settings| settings.updates_itself = on);
    };
    vrx.cx.update(|cx| {
        automatic(cx, true);
        automatic(cx, false);
    });
    vrx.draw();
    assert!(vrx.shows("Update to v2.1.0") && !vrx.shows("Couldn’t"));
    assert_eq!(was_asked(&releases), ["v2.1.0"]);

    // But what they pressed for stays.
    vrx.press("Update to v2.1.0");
    vrx.pick("Automatic updates", "On");
    vrx.pick("Automatic updates", "Off");
    assert!(vrx.shows("Restart to update"));

    // Another channel is another one, however late.
    vrx.cx.update(|cx| {
        Updates::go_on(cx);
        Store::change_settings(cx, |settings| settings.channel = Channel::Beta);
        // Also when VRX ends right then.
        Store::change(cx, |store| store.updates.user_leaves());
        Updates::at_the_end(cx)();
    });
    vrx.draw();
    assert!(vrx.computer.opened().is_empty());
    assert!(vrx.shows("Update to v2.2.0-beta.1"));
    assert!(ends(vrx, true).is_empty());
    std::fs::remove_dir_all(home).unwrap();
}

/// A password never leaves its box: not by copying, and not by undoing.
fn a_password_stays_in_its_box(vrx: &mut Vrx) {
    vrx.press("Settings");
    vrx.press("Accounts");
    vrx.press_first("Username or email");
    vrx.type_in("mica");
    vrx.key("tab");
    vrx.type_in("hunter3");
    vrx.key("backspace");
    vrx.key("secondary-z");
    vrx.key("secondary-a");
    vrx.key("secondary-c");
    let copied = vrx.cx.update(|cx| cx.read_from_clipboard());
    assert!(copied.is_none_or(|copied| copied.text().is_none()));
    vrx.key("secondary-x");
    vrx.key("right");
    vrx.type_in("2");
    vrx.key("enter");
    let key = vrx.store(|store| match store.accounts.standing(FIRST) {
        Some(Standing::SignedIn(held)) => held.session.key.reveal().to_owned(),
        other => panic!("not signed in but {other:?}"),
    });
    assert_eq!(key, "hunter2");
}

/// The credential store takes its time. When the platform is off by then, nobody asks it.
fn a_platform_that_is_off_by_then_is_not_asked(vrx: &mut Vrx) {
    let checks = |vrx: &mut Vrx| vrx.asked.take().get("check").copied();
    sign_in(vrx, "hunter2");
    checks(vrx);
    vrx.cx.update(|cx| {
        flick(cx);
        turn_off(cx);
    });
    vrx.draw();
    assert!(vrx.asked.take().is_empty());
    assert!(!is_signed_in(vrx));
    // It can be on again before VRX notices.
    vrx.cx.update(|cx| {
        flick(cx);
        flick(cx);
    });
    vrx.draw();
    assert_eq!(checks(vrx), Some(1));
    assert!(is_signed_in(vrx));
}

/// Turning a platform off keeps its sign-in for later. When the platform cannot
/// be reached then, VRX does not ask for the password again.
fn a_sign_in_survives_its_platform_being_off(vrx: &mut Vrx) {
    let name = FIRST.info().name;
    sign_in(vrx, "hunter2");
    vrx.pick(name, "Off");
    assert_eq!(
        vrx.store(|store| store.accounts.standing(FIRST).cloned()),
        None
    );
    vrx.pick(name, "On");
    assert!(is_signed_in(vrx));

    vrx.press("Sign out");
    vrx.press("Sign out");
    sign_in(vrx, GOES_AWAY);
    vrx.pick(name, "Off");
    vrx.pick(name, "On");
    assert!(is_unreachable(vrx));
    assert!(!asks_who_it_is(vrx));
    // VRX does not know whose friends they would be, but that nobody was picked.
    assert_eq!(vrx.store(|store| store.links.owner(FIRST)), None);
    vrx.press("Notifications");
    vrx.pick("Who alerts you", "Picked friends");
    assert!(vrx.shows(PICK_ONE) && !vrx.shows(PICKED_LATER));
    vrx.cx.update(|cx| {
        let mine = Key::new(FIRST, "whoever");
        Store::change_personal(cx, &mine, |mine| {
            mine.alerts.insert(Key::new(FIRST, "usr-iris"));
        });
    });
    vrx.draw();
    assert!(!vrx.shows(PICK_ONE) && vrx.shows(PICKED_LATER));
    vrx.press("Accounts");
    vrx.press("Retry");
    assert!(is_unreachable(vrx));
    vrx.press("Retry");
    assert!(is_signed_in(vrx));

    // The platform ended this one while VRX was away.
    vrx.press("Sign out");
    vrx.press("Sign out");
    sign_in(vrx, ENDS);
    assert!(is_signed_in(vrx));
    vrx.pick(name, "Off");
    vrx.pick(name, "On");
    let trouble = vrx.store(|store| store.accounts.trouble(FIRST));
    assert_eq!(trouble, Some(Trouble::With(Problem::Ended)));
    assert!(asks_who_it_is(vrx));
}

/// VRX could not read which platforms were on. One of them may have been off, so it
/// asks none of them anything, however often it closes and opens, until the user turns
/// one on. That needs no new password.
fn lost_settings_sign_in_nowhere(vrx: &mut Vrx) {
    let name = FIRST.info().name;
    let turn_on = "Turn on the platforms you use. VRX signs in nowhere until then.";
    sign_in(vrx, "hunter2");
    let store = |settings: vrx_app::Settings| {
        move |cx: &mut gpui::App| {
            Store::change_settings(cx, |now| {
                *now = settings;
                now.motion = Motion::Reduced;
            });
        }
    };
    vrx.cx.update(store(vrx_app::Settings::lost()));
    vrx.cx
        .update(|cx| Store::set_up(cx, Some(SetupStep::Welcome)));
    vrx.draw();
    vrx.asked.take();
    vrx.press("Skip setup");
    for page in ["Friends", "Explore", "Dashboard"] {
        vrx.press(page);
        vrx.wait(2 * 60 * 60);
    }
    vrx.press("Go to Accounts");
    assert!(vrx.shows(turn_on) && !vrx.shows("Connect") && !vrx.shows("Sign out"));
    let saved = vrx.store(|store| serde_json::to_string(&store.settings).unwrap());
    vrx.cx.update(store(vrx_app::Settings::read(&saved)));
    vrx.wait(2 * 60 * 60);
    assert_eq!(vrx.asked.take(), [].into());

    vrx.pick(name, "On");
    assert!(is_signed_in(vrx) && !vrx.shows(turn_on));
    let on = vrx.store(|store| store.settings.platforms.clone());
    assert_eq!(on, [FIRST]);
}

fn turn_off(cx: &mut gpui::App) {
    Store::change_settings(cx, |settings| settings.platforms.retain(|on| *on != FIRST));
}

/// Turns the first platform off and on without waiting for anything.
fn flick(cx: &mut gpui::App) {
    turn_off(cx);
    Store::change_settings(cx, |settings| settings.platforms = Platform::ALL.to_vec());
}

/// VRX asks again by itself. While nobody sees it, it leaves a platform alone
/// that answered, and only asks one that could not be reached at all.
fn vrx_asks_again_by_itself(vrx: &mut Vrx) {
    let try_all_again = |vrx: &mut Vrx, is_seen| {
        vrx.cx.update(|cx| Accounts::try_all_again(cx, is_seen));
        vrx.draw();
    };
    for (password, asks_unseen) in [(GOES_AWAY, true), (BREAKS, false)] {
        sign_in(vrx, password);
        vrx.cx.update(flick);
        vrx.draw();
        // Once more, and it is back.
        try_all_again(vrx, true);
        assert!(is_unreachable(vrx));
        // Not under a question about signing out.
        vrx.press("Sign out");
        try_all_again(vrx, true);
        assert!(is_unreachable(vrx));
        vrx.press("Cancel");
        try_all_again(vrx, false);
        assert_eq!(is_signed_in(vrx), asks_unseen, "{password}");
        try_all_again(vrx, true);
        assert!(is_signed_in(vrx));
        vrx.press("Sign out");
        vrx.press("Sign out");
    }
}

/// Each check is a sign-in for the platform, however often somebody presses in an outage.
fn a_sign_in_is_not_checked_without_end(vrx: &mut Vrx) {
    let checks = |vrx: &mut Vrx| vrx.asked.take().get("check").copied().unwrap_or_default();
    sign_in(vrx, DOWN);
    vrx.cx.update(flick);
    vrx.draw();
    checks(vrx);
    for (page, button) in [("Accounts", "Retry"), ("Friends", "Try again")] {
        if page == "Friends" {
            vrx.press("Friends");
        }
        for _ in 0..SIGN_INS_A_MINUTE {
            vrx.press(button);
        }
        assert!(!vrx.shows("VRX already tried. Try again in a little while."));
        assert!(is_unreachable(vrx));
        assert_eq!(checks(vrx), SIGN_INS_A_MINUTE);
        vrx.press(button);
        assert!(vrx.shows("VRX already tried. Try again in a little while."));
        assert_eq!(checks(vrx), 0);
        vrx.wait(61);
        // What VRX asks by itself in that time does not count.
        checks(vrx);
    }
}

/// That there is none is only said once every platform said so.
fn a_zero_is_not_made_up(vrx: &mut Vrx) {
    const ZEROS: [&str; 4] = [
        "Friends online: 0",
        "In game right now: 0",
        "Hot instances: 0",
        "0 friends",
    ];
    let other = Platform::ALL[1];
    vrx.change(|store| store.settings.hot_least = 10);
    for (keys, has_some) in [
        // Nobody says who is online there.
        (&[(other, DEAF)] as &[_], false),
        // One list did not come, and the other platform is there.
        (&[(FIRST, SILENT), (other, "key")], true),
    ] {
        vrx.cx.update(|cx| {
            for (platform, key) in keys {
                Accounts::sign_in(cx, *platform, "Mica".into(), Secret::new(*key));
            }
        });
        vrx.draw();
        // For a moment it can still come, and later it did not.
        for wait in [0, 3 * 60] {
            vrx.wait(wait);
            vrx.press("Hot Instances");
            assert!(!vrx.shows("No hot instances right now"), "{keys:?}");
            vrx.press("Dashboard");
            assert!(vrx.shows("Hot instances: …"), "{keys:?}");
            assert_eq!(vrx.shows("Friends online: …"), !has_some, "{keys:?}");
            assert_eq!(ZEROS.map(|zero| vrx.shows(zero)), [false; 4], "{keys:?}");
            vrx.press("Friends");
            assert_eq!(vrx.shows("In-Game (…)"), !has_some, "{keys:?}");
            // Whoever is not there yet can be among those.
            assert!(vrx.shows("Offline (…)") && !vrx.shows("(0)"), "{keys:?}");
        }
        vrx.cx.update(|cx| {
            for (platform, _) in keys {
                Accounts::sign_out(cx, *platform);
            }
        });
        vrx.draw();
    }
}

/// One platform repeats what waits there once it is connected. Until then, nobody knows
/// whether that is nothing.
fn the_inbox_waits_for_what_waited(vrx: &mut Vrx) {
    let says_nothing = |vrx: &mut Vrx| (vrx.shows("Nothing waiting"), vrx.shows("0 waiting"));
    vrx.press("Inbox");
    for (platform, takes) in [(FIRST, 0), (Platform::ALL[1], 10)] {
        vrx.cx.update(|cx| {
            Accounts::sign_in(cx, platform, "Mica".into(), Secret::new("key"));
        });
        vrx.draw();
        vrx.change(|store| store.data.inbox.clear());
        let is_known = takes == 0;
        assert_eq!(says_nothing(vrx), (is_known, is_known), "{platform:?}");
        assert_eq!(vrx.shows("Loading…"), !is_known, "{platform:?}");
        vrx.wait(takes);
        assert_eq!(says_nothing(vrx), (true, true), "{platform:?}");
        // After each break it says what came in the meantime, also after a short one.
        for minutes in [0, 8 * 60] {
            sleeps(vrx, minutes);
            // Until it is connected again, and until that has said everything.
            for second in 0..15 {
                let expected = (is_known, is_known);
                assert_eq!(says_nothing(vrx), expected, "{platform:?} {second}");
                vrx.wait(1);
                vrx.change(|store| store.data.inbox.clear());
            }
            assert_eq!(vrx.shows("Loading…"), !is_known, "{platform:?}");
            vrx.wait(3);
            vrx.change(|store| store.data.inbox.clear());
            assert_eq!(says_nothing(vrx), (true, true), "{platform:?}");
        }
        vrx.cx.update(|cx| Accounts::sign_out(cx, platform));
        vrx.draw();
    }
}

/// Only the connection may say who is online. Before it did, nobody is offline for sure.
fn who_is_online_is_not_made_up(vrx: &mut Vrx) {
    const UNSEEN: &str = "VRX can’t see yet who is online on ";
    let other = Platform::ALL[1];
    let friends = |vrx: &mut Vrx, platform, key: &str| {
        vrx.cx.update(|cx| {
            for platform in Platform::ALL {
                Accounts::sign_out(cx, *platform);
            }
        });
        vrx.draw();
        vrx.cx.update(|cx| {
            Accounts::sign_in(cx, platform, "Mica".into(), Secret::new(key));
        });
        vrx.press("Friends");
        let is_online = |friend: &&Friend| friend.presence != Presence::Offline;
        vrx.store(|store| store.data.friends().values().filter(is_online).count())
    };
    assert_eq!(friends(vrx, other, DEAF), 0);
    for page in ["Friends", "Hot Instances", "Dashboard"] {
        vrx.press(page);
        assert!(vrx.shows(&format!("{UNSEEN}{}.", other.info().name)));
    }
    assert!(friends(vrx, other, "key") > 0 && !vrx.shows(UNSEEN));
    // There the list says it.
    assert!(friends(vrx, FIRST, DEAF) > 0 && !vrx.shows(UNSEEN));
}

/// Invites, and where friends go, only come over the connection. Without one for a while,
/// a page cannot say that nothing is there, or that this is how it is.
fn a_page_says_when_it_may_be_out_of_date(vrx: &mut Vrx) {
    const NOTHING: &str = "Nothing waiting";
    let name = FIRST.info().name;
    let is_old = format!("No live connection to {name} right now, so this may be out of date.");
    let signs_in = |vrx: &mut Vrx, key: &str| {
        vrx.cx.update(|cx| {
            Accounts::sign_in(cx, FIRST, "Mica".into(), Secret::new(key));
            Store::change(cx, |store| store.data.inbox.clear());
        });
        vrx.draw();
        assert!(is_signed_in(vrx));
    };
    signs_in(vrx, DEAF);
    vrx.press("Inbox");
    assert!(
        !vrx.shows(NOTHING) && !vrx.shows(&is_old),
        "it only just began"
    );
    vrx.wait(3 * 60);
    for page in ["Inbox", "Friends", "Hot Instances", "Dashboard"] {
        vrx.press(page);
        assert!(vrx.shows(&is_old) && !vrx.shows(NOTHING), "{page}");
    }
    let signs_out = |vrx: &mut Vrx| {
        vrx.cx.update(|cx| Accounts::sign_out(cx, FIRST));
        vrx.draw();
    };
    signs_out(vrx);
    // Once is enough, whether there never was a list or only an old one.
    for (key, friends) in [
        (SILENT, "friends could not load, so they are missing here."),
        (
            FADES,
            "friends could not refresh. Showing what loaded last.",
        ),
    ] {
        signs_in(vrx, key);
        vrx.wait(3 * 60);
        vrx.press("Friends");
        vrx.press("Refresh");
        assert!(vrx.shows(&format!("{name} {friends}")), "{key}");
        assert!(!vrx.shows(&is_old), "{key}");
        // Another list would not help the Inbox, and VRX connects again by itself.
        vrx.press("Inbox");
        assert!(vrx.shows(&is_old) && !vrx.shows(NOTHING), "{key}");
        let again = vrx
            .named()
            .into_iter()
            .find(|(name, _)| name == "Try again");
        assert_eq!(again, None, "{key}");
        signs_out(vrx);
    }
    signs_in(vrx, "key");
    vrx.change(|store| store.data.inbox.clear());
    vrx.press("Inbox");
    assert!(vrx.shows(NOTHING) && !vrx.shows(&is_old));
    // A short break is nothing to talk about.
    vrx.cx.update(Links::wake);
    vrx.draw();
    assert!(vrx.shows(NOTHING) && !vrx.shows(&is_old));
}

/// Neither the list of friends says anything about it, nor what the user does in VRX.
fn the_inbox_is_up_to_the_live_connection_alone(vrx: &mut Vrx) {
    let signs_in = |vrx: &mut Vrx, key: &str| {
        vrx.cx.update(|cx| {
            Accounts::sign_in(cx, FIRST, "Mica".into(), Secret::new(key));
        });
        vrx.draw();
    };
    signs_in(vrx, MOODY);
    vrx.wait(65);
    vrx.press("Friends");
    vrx.press("Refresh");
    assert!(vrx.shows("friends could not refresh. Showing what loaded last."));
    vrx.press("Inbox");
    assert!(vrx.shows("Sent you a friend request") && !vrx.shows("could not be reached"));
    vrx.cx.update(|cx| Accounts::sign_out(cx, FIRST));
    vrx.draw();

    signs_in(vrx, DEAF);
    vrx.change(|store| store.data.inbox.clear());
    a_friend_can_be_unfriended(vrx);
    vrx.press("Inbox");
    assert!(!vrx.shows("Nothing waiting"), "nobody knows that yet");
}

/// Only the platform can say that an instance is gone. While it does not answer, VRX does
/// not know.
fn an_instance_is_only_gone_when_the_platform_says_so(vrx: &mut Vrx) {
    let (gone, unknown) = (
        "This instance is no longer here.",
        "Couldn’t load this instance.",
    );
    for (room, says, never) in [("77777", gone, unknown), (pretend::LOST, unknown, gone)] {
        vrx.change(|store| {
            for friend in store.data.friends_mut().values_mut() {
                if let Some(place) = friend.place_mut() {
                    place.world_id = "harbor".into();
                    place.world = "Harbor".into();
                    place.instance_id = room.into();
                }
            }
        });
        vrx.press("Hot Instances");
        vrx.press("Harbor");
        vrx.wait(5);
        vrx.change(|store| {
            for friend in store.data.friends_mut().values_mut() {
                if let Some(place) = friend.place_mut() {
                    place.instance_id = "elsewhere".into();
                }
            }
        });
        assert!(vrx.shows(says) && !vrx.shows(never), "{room}");
        vrx.key("escape");
    }
}

/// What a list leaves out is said, or the user looks for something that is not gone.
fn a_list_that_is_not_whole_says_so(vrx: &mut Vrx) {
    const AVATARS: &str = "Some avatars couldn’t be shown.";
    const GROUPS: &str = "Some groups could not be shown.";
    const NO_FAVORITES: &str = "No favorite worlds yet";
    let (garden, aurora) = ("The Conservatory After Rain", "Aurora Transit Lounge");
    let night = "Night Shift Radio Telescope";
    let platform = FIRST.info().name;
    let favorites = format!("VRX only shows your {platform} favorites from the first ");
    let worlds = format!("Some of your {platform} favorites couldn’t be shown.");
    let may_be_one = format!("VRX doesn’t know all of your {platform} favorites");
    for (key, is_whole) in [(GAPS, false), ("key", true)] {
        vrx.cx.update(|cx| {
            Accounts::sign_in(cx, FIRST, "Mica".into(), Secret::new(key));
        });
        vrx.press("Avatars");
        assert_eq!(vrx.shows(AVATARS), !is_whole);
        vrx.press("Groups");
        assert_eq!(vrx.shows(GROUPS), !is_whole);
        vrx.press("Explore");
        vrx.press("Favorites");
        assert_eq!(vrx.shows(&favorites), !is_whole);
        assert_eq!(vrx.shows(&worlds), !is_whole);
        vrx.press(garden);
        vrx.press(&format!("Favorites for {garden}, starred"));
        assert_eq!(vrx.shows("VRX only shows the first "), !is_whole);
        // It says no number that can be too low. This one is in a group, and that is all.
        assert_eq!(vrx.shows("Quiet places, 2/100"), is_whole);
        assert!(!vrx.shows(&may_be_one));
        vrx.key("escape");
        vrx.key("escape");
        vrx.press("Popular now");
        vrx.press(aurora);
        vrx.press(&format!("Favorites for {aurora}"));
        assert!(vrx.shows("Quiet places"));
        assert_eq!(vrx.shows(&may_be_one), !is_whole);
        vrx.key("escape");
        vrx.key("escape");
        vrx.cx.update(|cx| Accounts::sign_out(cx, FIRST));
        vrx.draw();
    }
    // Without anything to show, it does not say that there is nothing.
    vrx.cx.update(|cx| {
        Accounts::sign_in(cx, FIRST, "Mica".into(), Secret::new(GAPS));
    });
    for (page, note, nothing) in [
        ("Avatars", AVATARS, "You haven’t uploaded any avatars yet."),
        ("Groups", GROUPS, "You aren’t in any groups yet."),
    ] {
        vrx.press(page);
        vrx.change(|store| {
            let data = &mut store.data;
            data.avatars
                .values_mut()
                .for_each(|list| list.first.clear());
            data.groups.values_mut().for_each(|list| list.first.clear());
        });
        vrx.draw();
        assert!(vrx.shows(note) && !vrx.shows(nothing), "{page}");
    }
    vrx.press("Explore");
    vrx.press("Favorites");
    for world in [garden, night] {
        vrx.press(world);
        vrx.press(&format!("Favorites for {world}, starred"));
        vrx.press("Quiet places");
        vrx.key("escape");
        vrx.key("escape");
        assert!(!vrx.shows(world), "it is no favorite anymore");
        vrx.wait(5);
    }
    assert!(vrx.shows(&worlds) && !vrx.shows(NO_FAVORITES));
    vrx.cx.update(|cx| Accounts::sign_out(cx, FIRST));
    vrx.draw();
    vrx.cx.update(|cx| {
        Accounts::sign_in(cx, FIRST, "Mica".into(), Secret::new("key"));
    });
    vrx.press("Friends");
    vrx.press("Explore");
    assert!(!vrx.shows(&worlds) && vrx.shows(NO_FAVORITES));
}

/// While an account is not known, VRX cannot say that there are no rooms.
fn rooms_wait_for_their_account(vrx: &mut Vrx) {
    const NOTHING: &str = "No instances yet";
    sign_in(vrx, BREAKS);
    vrx.press("Activity");
    vrx.press("Instances");
    assert!(vrx.shows(NOTHING) && !vrx.shows("Try again"));
    vrx.cx.update(flick);
    vrx.draw();
    assert!(is_unreachable(vrx));
    assert!(!vrx.shows(NOTHING) && vrx.shows("Try again"));
    vrx.press("Try again");
    assert!(is_unreachable(vrx) && !vrx.shows(NOTHING));
    vrx.press("Try again");
    assert!(is_signed_in(vrx));
    assert!(vrx.shows(NOTHING) && !vrx.shows("Try again"));
}

/// A connection from before the computer slept may be gone without saying so.
fn it_connects_again_after_sleeping(vrx: &mut Vrx) {
    let is_there = |vrx: &mut Vrx| vrx.store(|store| store.links.is_connected(FIRST));
    vrx.wait(10);
    asked(vrx);
    vrx.cx.update(Links::wake);
    vrx.draw();
    assert!(!is_there(vrx));
    vrx.wait(10);
    assert!(is_there(vrx));
    let listens = |vrx: &mut Vrx| {
        let asked = asked(vrx);
        asked.iter().find(|(what, _)| *what == "listen").copied()
    };
    assert_eq!(listens(vrx), Some(("listen", 1)));
    // Some computers wake up twice.
    vrx.cx.update(Links::wake);
    assert!(is_there(vrx));
}

fn a_second_vrx_signs_in_nowhere(vrx: &mut Vrx) {
    vrx.cx.update(|cx| {
        Store::change(cx, |store| store.accounts = Accounts::nowhere());
        flick(cx);
    });
    vrx.press("Settings");
    vrx.press("Accounts");
    assert!(!vrx.shows("Password"));
    vrx.cx.update(|cx| {
        Accounts::sign_in(cx, FIRST, "mica".into(), Secret::new("hunter2"));
    });
    vrx.draw();
    assert!(!is_signed_in(vrx));
}

/// Goes on until the platform was asked this, and not until VRX has the answer.
fn until_asked(vrx: &mut Vrx, what: &str) {
    while !vrx.asked.take().contains_key(what) {
        assert!(vrx.cx.background_executor.tick(), "nobody asks: {what}");
    }
}

/// What a platform was asked before it goes off is finished: signing in, and saving a new key
/// that has taken the old one's place. So is signing out. What waited in line until then does
/// not go out anymore, and with the platform on again, VRX begins anew.
fn turning_a_platform_off_leaves_nothing_half_done(vrx: &mut Vrx) {
    let secret = Secret::new;
    let signs_in = |password| {
        move |cx: &mut gpui::App| Accounts::sign_in(cx, FIRST, "mica".into(), secret(password))
    };
    let standing = |vrx: &mut Vrx| vrx.store(|store| store.accounts.standing(FIRST).cloned());
    vrx.cx.update(signs_in("hunter2"));
    vrx.cx.update(flick);
    vrx.draw();
    assert_eq!(standing(vrx), Some(Standing::SignedOut));
    assert!(vrx.asked.take().is_empty());

    vrx.cx.update(signs_in("hunter2"));
    until_asked(vrx, "sign in");
    vrx.cx.update(flick);
    vrx.draw();
    assert!(is_signed_in(vrx));

    vrx.cx.update(|cx| {
        Accounts::sign_out(cx, FIRST);
        flick(cx);
    });
    vrx.draw();
    assert!(!is_signed_in(vrx));
    vrx.cx.update(flick);
    vrx.draw();
    assert!(!is_signed_in(vrx), "it was forgotten");

    vrx.cx.update(signs_in(CHANGES));
    vrx.draw();
    vrx.asked.take();
    vrx.cx.update(|cx| Accounts::doubt(cx, FIRST));
    until_asked(vrx, "check");
    vrx.cx.update(turn_off);
    vrx.draw();
    assert_eq!(standing(vrx), None);
    vrx.cx.update(flick);
    vrx.draw();
    let key = vrx.store(|store| match store.accounts.standing(FIRST) {
        Some(Standing::SignedIn(held)) => held.session.key.reveal().to_owned(),
        other => panic!("not signed in but {other:?}"),
    });
    assert_eq!(key, CHANGED);
}

/// What should work, and how to find out.
type Check = (&'static str, fn(&mut Vrx));

/// With someone signed in on every platform.
const SIGNED_IN: &[Check] = &[
    ("less motion counts at once", less_motion_counts_at_once),
    (
        "all licenses can be read, without a mouse too",
        all_licenses_can_be_read,
    ),
    ("every page opens", every_page_opens),
    (
        "words that are too long are not searched for",
        words_that_are_too_long_are_not_searched_for,
    ),
    (
        "an instance is only gone when the platform says so",
        an_instance_is_only_gone_when_the_platform_says_so,
    ),
    ("words fit on another screen", words_fit_on_another_screen),
    ("a card alone stays low", a_card_alone_stays_low),
    ("hot places fill their rows", hot_places_fill_their_rows),
    (
        "nothing is called cold after a long sleep",
        nothing_is_called_cold_after_a_long_sleep,
    ),
    (
        "nothing is called cold without a connection",
        nothing_is_called_cold_without_a_connection,
    ),
    (
        "a list that has to wait after a long sleep is told",
        a_list_that_has_to_wait_after_a_long_sleep_is_told,
    ),
    ("worlds grow with the window", worlds_grow_with_the_window),
    (
        "a wider window asks for no picture again",
        a_wider_window_asks_for_no_picture_again,
    ),
    ("Explore says it on one line", explore_says_it_on_one_line),
    ("Explore fills its rows", explore_fills_its_rows),
    ("the Dashboard counts", the_dashboard_counts),
    (
        "a friend opens and Escape closes",
        a_friend_opens_and_escape_closes,
    ),
    ("joining asks first", joining_asks_first),
    ("a question keeps its lines", a_question_keeps_its_lines),
    (
        "why a profile was not saved is in sight",
        why_a_profile_was_not_saved_is_in_sight,
    ),
    (
        "a game starts with Steam, or VRX says why not",
        a_game_starts_with_steam_or_vrx_says_why_not,
    ),
    (
        "the question knows that the game is open",
        the_question_knows_that_the_game_is_open,
    ),
    (
        "a game that opens or closes brings the question back",
        a_game_that_opens_or_closes_brings_the_question_back,
    ),
    ("joining with the game open", joining_with_the_game_open),
    (
        "a friend who hides is not joined",
        a_friend_who_hides_is_not_joined,
    ),
    (
        "a friend who moves is looked at again",
        a_friend_who_moves_is_looked_at_again,
    ),
    (
        "an invite that is gone is not joined",
        an_invite_that_is_gone_is_not_joined,
    ),
    (
        "a hot place needs only one friend",
        a_hot_place_needs_only_one_friend,
    ),
    (
        "a friend leads into a full room",
        a_friend_leads_into_a_full_room,
    ),
    ("signing out stops a Join", signing_out_stops_a_join),
    (
        "a room that is full is not joined",
        a_room_that_is_full_is_not_joined,
    ),
    (
        "signing out closes what is open",
        signing_out_closes_what_is_open,
    ),
    ("joining can be turned off", joining_can_be_turned_off),
    (
        "not asking again waits for the Join",
        not_asking_again_waits_for_the_join,
    ),
    (
        "the keyboard stays in a popup",
        the_keyboard_stays_in_a_popup,
    ),
    (
        "details take the keyboard and give it back",
        details_take_the_keyboard_and_give_it_back,
    ),
    ("typing finds friends", typing_finds_friends),
    (
        "a search finds names in other letters",
        a_search_finds_names_in_other_letters,
    ),
    (
        "a search stays and folds nothing",
        a_search_stays_and_folds_nothing,
    ),
    (
        "many groups ask for few pictures",
        many_groups_ask_for_few_pictures,
    ),
    (
        "a group's icon stands in for its banner",
        a_groups_icon_stands_in_for_its_banner,
    ),
    (
        "the friends list works without a mouse",
        the_friends_list_works_without_a_mouse,
    ),
    (
        "the page follows the keyboard",
        the_page_follows_the_keyboard,
    ),
    ("keys scroll the page", keys_scroll_the_page),
    (
        "the wheel leaves the keyboard alone",
        the_wheel_leaves_the_keyboard_alone,
    ),
    (
        "a button that goes off keeps the keyboard",
        a_button_that_goes_off_keeps_the_keyboard,
    ),
    (
        "the sidebar scrolls in a low window",
        the_sidebar_scrolls_in_a_low_window,
    ),
    ("it can be heard what is on", it_can_be_heard_what_is_on),
    ("a cut name can be read", a_cut_name_can_be_read),
    (
        "the export has the favorites from the game",
        the_export_has_the_favorites_from_the_game,
    ),
    ("a note is kept", a_note_is_kept),
    (
        "a note goes to the account once it is written",
        a_note_goes_to_the_account_once_it_is_written,
    ),
    ("a long note is in lines", a_long_note_is_in_lines),
    (
        "a note from the game comes into VRX",
        a_note_from_the_game_comes_into_vrx,
    ),
    (
        "a note that is too long stays in its box",
        a_note_that_is_too_long_stays_in_its_box,
    ),
    (
        "a note that got too long goes nowhere",
        a_note_that_got_too_long_goes_nowhere,
    ),
    (
        "a note that the account cannot take is no choice",
        a_note_that_the_account_cannot_take_is_no_choice,
    ),
    (
        "the user picks one of two notes",
        the_user_picks_one_of_two_notes,
    ),
    (
        "notes can stay on this computer",
        notes_can_stay_on_this_computer,
    ),
    (
        "what is kept belongs to one account",
        what_is_kept_belongs_to_one_account,
    ),
    ("a linked person has one star", a_linked_person_has_one_star),
    ("accounts can be linked", accounts_can_be_linked),
    (
        "a link from another account stays",
        a_link_from_another_account_stays,
    ),
    (
        "search leads from a world to a friend",
        search_leads_from_a_world_to_a_friend,
    ),
    ("a search survives its window", a_search_survives_its_window),
    (
        "a search builds what can be seen",
        a_search_builds_what_can_be_seen,
    ),
    ("a stranger can be looked at", a_stranger_can_be_looked_at),
    ("a friend can be unfriended", a_friend_can_be_unfriended),
    (
        "somebody can be blocked and unblocked",
        somebody_can_be_blocked_and_unblocked,
    ),
    (
        "a stranger can become a friend",
        a_stranger_can_become_a_friend,
    ),
    (
        "a stranger who asked can be accepted",
        a_stranger_who_asked_can_be_accepted,
    ),
    (
        "a person shows worlds and groups",
        a_person_shows_worlds_and_groups,
    ),
    (
        "a world can be rated and be home",
        a_world_can_be_rated_and_be_home,
    ),
    (
        "the user's own profile can be changed",
        the_users_own_profile_can_be_changed,
    ),
    ("a friend's history opens", a_friends_history_opens),
    ("a long popup scrolls", a_long_popup_scrolls),
    ("the rooms are there", the_rooms_are_there),
    (
        "a crowd in an instance is not all listed",
        a_crowd_in_an_instance_is_not_all_listed,
    ),
    (
        "every time fits at the end of a row",
        every_time_fits_at_the_end_of_a_row,
    ),
    ("the rooms can be read again", the_rooms_can_be_read_again),
    ("older activity stays", older_activity_stays),
    ("recent knows what is on file", recent_knows_what_is_on_file),
    (
        "recent stays right while the page is open",
        recent_stays_right_while_the_page_is_open,
    ),
    (
        "a search finds what is long ago",
        a_search_finds_what_is_long_ago,
    ),
    ("the inbox counts what is new", the_inbox_counts_what_is_new),
    (
        "an inbox that is full says so",
        an_inbox_that_is_full_says_so,
    ),
    ("a sheet can be pulled", a_sheet_can_be_pulled),
    (
        "a newer VRX comes step by step",
        a_newer_vrx_comes_step_by_step,
    ),
    ("a newer VRX can fail to come", a_newer_vrx_can_fail_to_come),
    (
        "a newer VRX can come by itself",
        a_newer_vrx_can_come_by_itself,
    ),
    (
        "a newer VRX gives way to a newer one",
        a_newer_vrx_gives_way_to_a_newer_one,
    ),
    (
        "a newer VRX is only offered while one waits",
        a_newer_vrx_is_only_offered_while_one_waits,
    ),
    (
        "a newer VRX waits for what is not saved",
        a_newer_vrx_waits_for_what_is_not_saved,
    ),
    (
        "Activity says once why VRX stays open",
        activity_says_once_why_vrx_stays_open,
    ),
    ("a newer VRX can be put off", a_newer_vrx_can_be_put_off),
    (
        "it connects again after sleeping",
        it_connects_again_after_sleeping,
    ),
    (
        "a world can be asked for again",
        a_world_can_be_asked_for_again,
    ),
    (
        "rooms are listed once VRX knows them",
        rooms_are_listed_once_vrx_knows_them,
    ),
    (
        "a listed room is not on its way again",
        a_listed_room_is_not_on_its_way_again,
    ),
    (
        "a press in the inbox reaches the right person",
        a_press_in_the_inbox_reaches_the_right_person,
    ),
    ("the inbox empties", the_inbox_empties),
    (
        "a screen reader presses what it is on",
        a_screen_reader_presses_what_it_is_on,
    ),
    (
        "a question lies over all details",
        a_question_lies_over_all_details,
    ),
    ("words can be heard", words_can_be_heard),
    ("names tell things apart", names_tell_things_apart),
    ("what happens is said", what_happens_is_said),
    ("the keyboard never gets lost", the_keyboard_never_gets_lost),
    (
        "no key answers the next person",
        no_key_answers_the_next_person,
    ),
    (
        "a screen reader stays near, too",
        a_screen_reader_stays_near_too,
    ),
    (
        "activity is cleared after asking",
        activity_is_cleared_after_asking,
    ),
    (
        "activity is kept as long as the user wants",
        activity_is_kept_as_long_as_the_user_wants,
    ),
    (
        "a history that does not open says why",
        a_history_that_does_not_open_says_why,
    ),
    (
        "a restore says what stays away",
        a_restore_says_what_stays_away,
    ),
    (
        "backups are made and restored",
        backups_are_made_and_restored,
    ),
    (
        "notes are backed up without the history",
        notes_are_backed_up_without_the_history,
    ),
    (
        "another app's history comes along",
        another_apps_history_comes_along,
    ),
    ("favorites show who is around", favorites_show_who_is_around),
    (
        "a friend goes into a group of favorites",
        a_friend_goes_into_a_group_of_favorites,
    ),
    (
        "favorite worlds come from the game too",
        favorite_worlds_come_from_the_game_too,
    ),
    (
        "game favorites can be left out",
        game_favorites_can_be_left_out,
    ),
    (
        "a starred world is a favorite",
        a_starred_world_is_a_favorite,
    ),
    ("another avatar can be worn", another_avatar_can_be_worn),
    (
        "an avatar is only asked about when there is more",
        an_avatar_is_only_asked_about_when_there_is_more,
    ),
    ("a room says whose it is", a_room_says_whose_it_is),
    (
        "do not disturb goes on and off",
        do_not_disturb_goes_on_and_off,
    ),
    (
        "alerts are picked in the settings",
        alerts_are_picked_in_the_settings,
    ),
    (
        "a friend's bell has their alerts",
        a_friends_bell_has_their_alerts,
    ),
    (
        "a platform that is off is only in settings",
        a_platform_that_is_off_is_only_in_settings,
    ),
    ("a filter does not come back", a_filter_does_not_come_back),
    (
        "turning a platform off closes what is open",
        turning_a_platform_off_closes_what_is_open,
    ),
    (
        "a hidden page leaves the sidebar",
        a_hidden_page_leaves_the_sidebar,
    ),
    (
        "trouble with the settings shows everywhere",
        trouble_with_the_settings_shows_everywhere,
    ),
    (
        "a backup that failed unseen shows everywhere",
        a_backup_that_failed_unseen_shows_everywhere,
    ),
    ("an hour costs little", an_hour_costs_little),
    ("looking around costs little", looking_around_costs_little),
    ("refresh keeps its distance", refresh_keeps_its_distance),
    (
        "VRX goes on without its window",
        vrx_goes_on_without_its_window,
    ),
    ("there is only one window", there_is_only_one_window),
    ("a picture goes behind VRX", a_picture_goes_behind_vrx),
    (
        "VRX can start with the computer",
        vrx_can_start_with_the_computer,
    ),
    ("links can be copied", links_can_be_copied),
    ("alerts can go to the headset", alerts_can_go_to_the_headset),
    ("a bug can be reported", a_bug_can_be_reported),
    (
        "only the avatar can open a friend",
        only_the_avatar_can_open_a_friend,
    ),
    (
        "VR or desktop can be asked every time",
        vr_or_desktop_can_be_asked_every_time,
    ),
    (
        "popular worlds come from every platform",
        popular_worlds_come_from_every_platform,
    ),
    ("empty sections can stay", empty_sections_can_stay),
    ("a section has its own menu", a_section_has_its_own_menu),
    (
        "things can be put in another order",
        things_can_be_put_in_another_order,
    ),
];

/// With nobody signed in.
const SIGNED_OUT: &[Check] = &[
    (
        "signed out pages lead to the accounts",
        signed_out_pages_lead_to_the_accounts,
    ),
    (
        "an account brings its data and takes it along",
        an_account_brings_its_data_and_takes_it_along,
    ),
    (
        "one silent platform leaves the other",
        one_silent_platform_leaves_the_other,
    ),
    (
        "nothing is only said when everybody answered",
        nothing_is_only_said_when_everybody_answered,
    ),
    ("an empty section says why", an_empty_section_says_why),
    (
        "what is on its way is not missing",
        what_is_on_its_way_is_not_missing,
    ),
    (
        "a part of the friends is not all",
        a_part_of_the_friends_is_not_all,
    ),
    (
        "what did not come is not there",
        what_did_not_come_is_not_there,
    ),
    ("signing in and out", signing_in_and_out),
    (
        "an answer keeps the keyboard and is said",
        an_answer_keeps_the_keyboard_and_is_said,
    ),
    (
        "a new user is led through the setup",
        a_new_user_is_led_through_the_setup,
    ),
    (
        "the setup can be skipped and opened again",
        the_setup_can_be_skipped_and_opened_again,
    ),
    (
        "a wrong password can be typed again",
        a_wrong_password_can_be_typed_again,
    ),
    ("a code finishes signing in", a_code_finishes_signing_in),
    (
        "what may have changed is looked at the next time",
        what_may_have_changed_is_looked_at_the_next_time,
    ),
    (
        "Refresh asks for the favorites once",
        refresh_asks_for_the_favorites_once,
    ),
    (
        "favorites that do not come are asked for later",
        favorites_that_do_not_come_are_asked_for_later,
    ),
    (
        "only what did not come is asked for again",
        only_what_did_not_come_is_asked_for_again,
    ),
    (
        "a sign-in from another program is enough",
        a_sign_in_from_another_program_is_enough,
    ),
    ("nothing to say takes no room", nothing_to_say_takes_no_room),
    ("words stay in their card", words_stay_in_their_card),
    ("a step fits its cards", a_step_fits_its_cards),
    (
        "why a sign-in failed is in sight",
        why_a_sign_in_failed_is_in_sight,
    ),
    ("a password stays in its box", a_password_stays_in_its_box),
    (
        "a sign-in survives its platform being off",
        a_sign_in_survives_its_platform_being_off,
    ),
    (
        "lost settings sign in nowhere",
        lost_settings_sign_in_nowhere,
    ),
    ("VRX asks again by itself", vrx_asks_again_by_itself),
    (
        "a sign-in is not checked without end",
        a_sign_in_is_not_checked_without_end,
    ),
    ("who is online is not made up", who_is_online_is_not_made_up),
    ("a zero is not made up", a_zero_is_not_made_up),
    (
        "another app's history can lack some friends",
        another_apps_history_can_lack_some_friends,
    ),
    (
        "the Inbox waits for what waited",
        the_inbox_waits_for_what_waited,
    ),
    (
        "a list that stays away after a long sleep is told",
        a_list_that_stays_away_after_a_long_sleep_is_told,
    ),
    (
        "a page says when it may be out of date",
        a_page_says_when_it_may_be_out_of_date,
    ),
    (
        "the inbox is up to the live connection alone",
        the_inbox_is_up_to_the_live_connection_alone,
    ),
    (
        "a list that is not whole says so",
        a_list_that_is_not_whole_says_so,
    ),
    ("rooms wait for their account", rooms_wait_for_their_account),
    (
        "a second VRX signs in nowhere",
        a_second_vrx_signs_in_nowhere,
    ),
    (
        "a platform that is off by then is not asked",
        a_platform_that_is_off_by_then_is_not_asked,
    ),
    (
        "turning a platform off leaves nothing half done",
        turning_a_platform_off_leaves_nothing_half_done,
    ),
];

/// macOS only opens windows from a program's main thread, so these run one by
/// one from here. `cargo test --test pressing -- inbox` runs the ones with
/// "inbox" in their name.
fn main() {
    let wanted = std::env::args().skip(1).find(|one| !one.starts_with('-'));
    let wanted = wanted.unwrap_or_default();
    for (signed_in, checks) in [(true, SIGNED_IN), (false, SIGNED_OUT)] {
        for (name, check) in checks.iter().filter(|(name, _)| name.contains(&wanted)) {
            println!("{name}");
            check(&mut Vrx::open(signed_in));
        }
    }
}
