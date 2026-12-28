//! What opens over a page: a drawer from the right, a sheet from below, a
//! question in the middle, a small menu. Give them to
//! [`AppWindow::over`](super::AppWindow::over).

use std::{cell::Cell, rc::Rc};

use gpui::{
    AnimationExt, AnyElement, App, Bounds, ClickEvent, Div, ElementId, Entity, FocusHandle,
    InteractiveElement, IntoElement, KeyDownEvent, ParentElement, Pixels, Point, RenderOnce, Role,
    ScrollHandle, SharedString, Size, Stateful, StatefulInteractiveElement, Styled, Task, Window,
    anchored, div, point, prelude::FluentBuilder, px,
};

use crate::{
    Ui,
    frost::holds_glass,
    style::{Pane, TokenStyle},
    tokens::*,
};

use super::{
    Act, Button, Pill, Press, Typed, Warning, close_button,
    controls::{says_state, turned_off},
    grab::{Close, grab_bar},
    keyboard::{PopupKeys, Step, is_behind},
    line, list, note,
    places::Places,
    pressable,
    reader::{leaves_unsaid, said, says_its_words},
    scroll_area, scrolling_part, written,
};

/// Details beside the page, such as a friend's. The page stays usable.
pub fn drawer(
    id: &'static str,
    on_close: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
) -> Drawer {
    Drawer {
        id,
        from: Side::Right,
        close: Rc::new(on_close),
        name: None,
        header: None,
        has_picture: false,
        foot: None,
        children: Vec::new(),
    }
}

/// Details that slide up over the page, such as a world's. The bar at its top makes it
/// taller.
pub fn sheet(
    id: &'static str,
    on_close: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
) -> Drawer {
    Drawer {
        from: Side::Below,
        ..drawer(id, on_close)
    }
}

#[derive(Clone, Copy)]
enum Side {
    Right,
    Below,
}

#[derive(IntoElement)]
pub struct Drawer {
    id: &'static str,
    from: Side,
    close: Close,
    name: Option<SharedString>,
    header: Option<AnyElement>,
    has_picture: bool,
    foot: Option<AnyElement>,
    children: Vec<AnyElement>,
}

impl Drawer {
    /// Whom or what it is about, for whoever cannot see it.
    pub fn named(mut self, name: impl Into<SharedString>) -> Self {
        self.name = Some(name.into());
        self
    }

    /// Goes beside the close button and stays put while the rest scrolls.
    pub fn header(mut self, header: impl IntoElement) -> Self {
        self.header = Some(header.into_any_element());
        self
    }

    /// The same for a wide picture, which has the close button on its corner.
    pub fn banner(self, banner: impl IntoElement) -> Self {
        Self {
            has_picture: true,
            ..self.header(banner)
        }
    }

    /// Stays at the bottom while the rest scrolls.
    pub fn foot(mut self, foot: impl IntoElement) -> Self {
        self.foot = Some(foot.into_any_element());
        self
    }
}

impl ParentElement for Drawer {
    fn extend(&mut self, elements: impl IntoIterator<Item = AnyElement>) {
        self.children.extend(elements);
    }
}

impl RenderOnce for Drawer {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let grab = match self.from {
            Side::Right => None,
            Side::Below => Some(grab_bar(self.id, self.close.clone(), window, cx)),
        };
        let (bar, reach) = grab.unzip();
        let keys = PopupKeys::of_details(window, cx);
        let keyboard = keys.read(cx).popup.clone();
        Places::begin_around(self.id.into(), &keyboard, window, cx);
        let is_behind = is_behind(Some(&keys), cx);
        let ui = cx.global::<Ui>();
        let edge = WINDOW_PADDING.pixels();
        let on_close = self.close;
        let close = close_button("close", ui);
        let close = close.on_press(move |event, window, cx| {
            PopupKeys::leave(&keys, cx);
            on_close(event, window, cx);
        });
        let header = div()
            .flex_none()
            .pad_x(PANEL_PADDING)
            .pb(PANEL_PADDING.pixels())
            // A sheet has the bar above it already.
            .when(matches!(self.from, Side::Right), |header| {
                header.pt(PANEL_PADDING.pixels())
            });
        let header = if self.has_picture {
            let close = div().corner(Radius::Chip).picture_backing(ui).child(close);
            let corner = div().absolute().top_0().right_0().pad(ITEM_GAP);
            header.child(
                div()
                    .relative()
                    .children(self.header)
                    .child(corner.child(close)),
            )
        } else {
            header
                .flex()
                .items_start()
                .spaced(ROW_PADDING_X)
                .child(div().flex().flex_1().min_w_0().children(self.header))
                .child(close)
        };
        let content = div()
            .flex()
            .flex_col()
            .spaced(PANEL_GAP)
            .pl(PANEL_PADDING.pixels())
            .pr(PANEL_PADDING.pixels() - px(SCROLLBAR_WIDTH))
            .pb(PANEL_PADDING.pixels())
            .children(self.children);
        let foot = self.foot.map(|foot| {
            div()
                .flex_none()
                .child(line())
                .child(div().pad(ROW_PADDING_X).child(foot))
        });
        let panel = div()
            .id(self.id)
            .role(Role::Dialog)
            .when_some(self.name, |panel, name| panel.aria_label(name))
            .when(is_behind, StatefulInteractiveElement::aria_hidden)
            .track_focus(&keyboard)
            .absolute()
            .occlude()
            .flex()
            .flex_col()
            .pane(Glass::Sheet, Radius::Panel, ui)
            .children(bar)
            .child(header)
            .child(
                div()
                    .flex_1()
                    .min_h_0()
                    .child(scroll_area(self.id).child(content)),
            )
            .children(foot);
        let panel = if let Some(reach) = reach {
            let (height, hidden) = reach.height_and_hidden();
            panel
                .left(edge + px(SIDEBAR_WIDTH) + PANEL_GAP.pixels())
                .right(edge)
                .bottom(edge - hidden)
                .h(height)
                .into_any_element()
        } else {
            let panel = panel.top(edge).bottom(edge).w(px(DRAWER_WIDTH));
            let slides = move |panel: Stateful<Div>, along: f32| {
                panel.right(edge - (px(DRAWER_WIDTH) + edge) * (1.0 - along))
            };
            let panel = panel.with_animation(self.id, Motion::Smooth.once(), slides);
            panel.into_any_element()
        };
        div()
            .absolute()
            .inset_0()
            .child(div().absolute().inset_0().bg(ui.color(DIM_DRAWER)))
            .child(holds_glass(panel))
    }
}

/// A question in the middle of the window. Nothing else answers until it is
/// closed. What is put in it goes under the words, and scrolls when the window is
/// too low for it; the answers go last. Show one at a time.
pub fn dialog(
    title: impl Into<SharedString>,
    on_close: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
) -> Dialog {
    Dialog {
        title: title.into(),
        close: Box::new(on_close),
        pills: Vec::new(),
        children: Vec::new(),
        problems: Vec::new(),
        answers: Vec::new(),
        footnote: None,
        first: None,
        width: DIALOG_WIDTH,
    }
}

#[derive(IntoElement)]
pub struct Dialog {
    title: SharedString,
    first: Option<Typed>,
    close: Press,
    pills: Vec<Pill>,
    children: Vec<AnyElement>,
    problems: Vec<Warning>,
    answers: Vec<AnyElement>,
    footnote: Option<Button>,
    width: f32,
}

impl Dialog {
    /// For a [`popup_page`] with long lines.
    pub fn wide(mut self) -> Self {
        self.width = WIDE_DIALOG_WIDTH;
        self
    }

    /// Goes at the end of the title's line, one under the other.
    pub fn pill(mut self, pill: Pill) -> Self {
        self.pills.push(pill);
        self
    }

    /// The user can type here at once.
    pub fn starts_in(mut self, field: &Typed) -> Self {
        self.first = Some(field.clone());
        self
    }

    /// Why an answer cannot be given or did not work. It stays above the answers, however
    /// long the rest of the popup is.
    pub fn problem(mut self, problem: Option<Warning>) -> Self {
        self.problems.extend(problem);
        self
    }

    /// Something said quietly under the answers, such as "Don't ask again".
    pub fn footnote(mut self, button: Button) -> Self {
        self.footnote = Some(button);
        self
    }

    /// A button at the end. The first one is on the left.
    pub fn answer(mut self, button: impl IntoElement) -> Self {
        self.answers.push(button.into_any_element());
        self
    }
}

impl ParentElement for Dialog {
    fn extend(&mut self, elements: impl IntoIterator<Item = AnyElement>) {
        self.children.extend(elements);
    }
}

const AROUND: &str = "around-popup";

impl RenderOnce for Dialog {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let keys = PopupKeys::of(&self.title, self.first.as_ref(), window, cx);
        let keyboard = keys.read(cx).popup.clone();
        Places::begin_around(AROUND.into(), &keyboard, window, cx);
        let is_behind = is_behind(Some(&keys), cx);
        let popup = says_its_words(div().id("popup"), AROUND, window, cx);
        let room = window.viewport_size().height - WINDOW_PADDING.pixels() * 2.0;
        let ui = cx.global::<Ui>();
        let close = self.close;
        let pills = (!self.pills.is_empty()).then(|| {
            div()
                .flex()
                .flex_none()
                .flex_col()
                .items_end()
                .spaced(CHIP_GAP)
                .children(self.pills)
        });
        let title = div()
            .flex()
            .flex_none()
            .items_start()
            .justify_between()
            .spaced(ROW_PADDING_X)
            .text_role(TextRole::Title)
            .child(div().flex_1().min_w_0().child(written(self.title.clone())))
            .children(pills);
        let problems = self.problems.into_iter();
        let problems = problems.map(|problem| div().flex_none().child(problem));
        let answers = (!self.answers.is_empty()).then(|| {
            div()
                .flex()
                .flex_none()
                .justify_end()
                .spaced(ITEM_GAP)
                .children(self.answers)
        });
        let footnote = self
            .footnote
            .map(|button| div().flex().flex_none().justify_center().child(button));
        let content = (!self.children.is_empty()).then(|| {
            // Another title is another popup, which begins at its top.
            let id = self.title.clone();
            scrolling_part(id, DIALOG_PADDING, PART_GAP, self.children)
        });
        div()
            .id(AROUND)
            .absolute()
            .inset_0()
            .occlude()
            .flex()
            .items_center()
            .justify_center()
            .bg(ui.color(DIM_POPUP))
            .on_click(move |event, window, cx| close(event, window, cx))
            .child(holds_glass(
                popup
                    .role(Role::AlertDialog)
                    .aria_label(self.title)
                    .aria_modal(true)
                    .when(is_behind, StatefulInteractiveElement::aria_hidden)
                    .track_focus(&keyboard)
                    .on_key_down(move |event, window, cx| {
                        if let Some(step) = Step::of(&event.keystroke) {
                            cx.stop_propagation();
                            step.take_inside(&keyboard, window, cx);
                        }
                    })
                    // A press on the popup is not a press beside it.
                    .occlude()
                    .w(px(self.width))
                    .max_h(room)
                    .flex()
                    .flex_col()
                    .pane(Glass::Modal, Radius::Panel, ui)
                    .pad(DIALOG_PADDING)
                    .spaced(PART_GAP)
                    .child(title)
                    .children(content)
                    .children(problems)
                    .children(answers)
                    .children(footnote),
            ))
    }
}

/// Friend rows in a [`dialog`]. A long list scrolls inside it.
pub fn popup_list(id: impl Into<ElementId>) -> PopupList {
    PopupList {
        id: id.into(),
        row: px(FRIEND_ROW_HEIGHT),
        most: px(POPUP_LIST_HEIGHT),
        children: Vec::new(),
    }
}

/// The same for each [`menu_item`] of a longer [`settings_menu`].
pub fn choice_list(id: impl Into<ElementId>) -> PopupList {
    PopupList {
        row: px(f32::from(ControlSize::Medium as u8)),
        most: px(CHOICE_LIST_HEIGHT),
        ..popup_list(id)
    }
}

#[derive(IntoElement)]
pub struct PopupList {
    id: ElementId,
    row: Pixels,
    most: Pixels,
    children: Vec<AnyElement>,
}

impl ParentElement for PopupList {
    fn extend(&mut self, elements: impl IntoIterator<Item = AnyElement>) {
        self.children.extend(elements);
    }
}

impl RenderOnce for PopupList {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let row = self.row + LIST_GAP.pixels();
        let whole = row * self.children.len() - LIST_GAP.pixels();
        leaves_unsaid(window, cx)
            .h(whole.min(self.most))
            .child(scroll_area(self.id).child(list().children(self.children)))
    }
}

/// The part of a [`dialog`] that scrolls: a [`long_list`](super::long_list), or a long
/// [`text`](PopupPage::text). It is equally tall whatever is in it, so that the popup stays where it is.
pub fn popup_page(id: impl Into<ElementId>) -> PopupPage {
    PopupPage {
        id: id.into(),
        place: None,
        name: None,
        children: Vec::new(),
    }
}

#[derive(IntoElement)]
pub struct PopupPage {
    id: ElementId,
    place: Option<ScrollHandle>,
    name: Option<SharedString>,
    children: Vec<AnyElement>,
}

impl PopupPage {
    /// Whoever comes back to it finds it scrolled to where they left it.
    pub fn kept_at(mut self, place: &ScrollHandle) -> Self {
        self.place = Some(place.clone());
        self
    }

    /// Puts a text in it. There is nothing to press, so the arrow keys scroll it.
    /// `name` says what it is.
    pub fn text(
        mut self,
        name: impl Into<SharedString>,
        paragraphs: impl IntoIterator<Item = SharedString>,
    ) -> Self {
        self.name = Some(name.into());
        self.children(paragraphs.into_iter().map(note))
    }
}

impl ParentElement for PopupPage {
    fn extend(&mut self, elements: impl IntoIterator<Item = AnyElement>) {
        self.children.extend(elements);
    }
}

impl RenderOnce for PopupPage {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let scrolls = scroll_area(self.id)
            .kept_at(self.place)
            .read_by_key(self.name);
        leaves_unsaid(window, cx)
            .h(px(POPUP_PAGE_HEIGHT))
            // Words that go to the end of a line stay off the scroll bar.
            .child(
                scrolls.child(
                    div()
                        .pr(ITEM_GAP.pixels())
                        .child(list().children(self.children)),
                ),
            )
    }
}

/// A few choices where the pointer is, for the other mouse button. Give it to
/// [`AppWindow::over`](super::AppWindow::over).
pub fn menu_at(at: Point<Pixels>, on_close: impl Fn(&mut Window, &mut App) + 'static) -> Menu {
    Menu {
        at: Bounds::new(at, Size::default()),
        close: Box::new(on_close),
        children: Vec::new(),
        more: None,
    }
}

/// The same under the button that asked for it, which says where it is with
/// [`RoundButton::at`](super::RoundButton::at).
pub fn menu_under(
    button: &ButtonPlace,
    on_close: impl Fn(&mut Window, &mut App) + 'static,
) -> Menu {
    Menu {
        at: button.0.get(),
        ..menu_at(Point::default(), on_close)
    }
}

/// Where a button is in the window, for a [`menu_under`] it. A page keeps one.
#[derive(Clone, Default)]
pub struct ButtonPlace(pub(super) Rc<Cell<Bounds<Pixels>>>);

#[derive(IntoElement)]
pub struct Menu {
    /// Where the button is, or a point.
    at: Bounds<Pixels>,
    close: Act,
    children: Vec<AnyElement>,
    /// Before which of them a choice with more of them goes, that choice, and those.
    more: Option<(usize, MenuItem, Vec<AnyElement>)>,
}

impl Menu {
    /// Puts in a choice that has more of them beside it. They show when the pointer is on it,
    /// or with the right arrow key. Pressing it still does what it says. A menu has only one.
    pub fn more(
        mut self,
        item: MenuItem,
        beside: impl IntoIterator<Item = impl IntoElement>,
    ) -> Self {
        let beside = beside.into_iter().map(IntoElement::into_any_element);
        self.more = Some((self.children.len(), item, beside.collect()));
        self
    }
}

/// The choices beside a [`Menu`].
struct Beside {
    is_open: bool,
    keys: FocusHandle,
    /// What the keyboard was on when they opened.
    before: Option<FocusHandle>,
    /// The keyboard opened them, so it goes there.
    takes_keyboard: bool,
    /// Where the choice is that they belong to.
    row: ButtonPlace,
    /// Closes them in a moment. On the way there, the pointer can cross other choices.
    closes: Option<Task<()>>,
}

impl Beside {
    fn open(beside: &Entity<Self>, by_key: bool, window: &Window, cx: &mut App) {
        let focused = window.focused(cx);
        beside.update(cx, |beside, cx| {
            beside.closes = None;
            if by_key || !beside.is_open {
                beside.before = focused;
            }
            beside.is_open = true;
            beside.takes_keyboard |= by_key;
            cx.notify();
        });
    }

    fn close(beside: &Entity<Self>, window: &mut Window, cx: &mut App) {
        let (keys, before) = beside.update(cx, |beside, cx| {
            beside.closes = None;
            beside.is_open = false;
            cx.notify();
            (beside.keys.clone(), beside.before.take())
        });
        if let Some(before) = before.filter(|_| keys.contains_focused(window, cx)) {
            window.focus(&before, cx);
        }
    }

    /// The pointer is on the choice they belong to, on another one, or on none.
    fn follow_pointer(
        beside: &Entity<Self>,
        is_on_it: Option<bool>,
        window: &mut Window,
        cx: &mut App,
    ) {
        if is_on_it == Some(true) {
            return Self::open(beside, false, window, cx);
        }
        let closes = is_on_it.filter(|_| beside.read(cx).is_open).map(|_| {
            let beside = beside.downgrade();
            window.spawn(cx, async move |cx| {
                let wait = Motion::Smooth.duration();
                cx.background_executor().timer(wait).await;
                // The menu can be gone meanwhile, and then there is nothing to close.
                let _ = cx.update(|window, cx| {
                    if let Some(beside) = beside.upgrade() {
                        Self::close(&beside, window, cx);
                    }
                });
            })
        });
        beside.update(cx, |beside, _| beside.closes = closes);
    }

    /// Where their list begins: at the right of the menu, or at its left without room there.
    fn corner(row: Bounds<Pixels>, window: &Window) -> Point<Pixels> {
        let edge = ITEM_GAP.pixels() + px(BORDER);
        let (width, away) = (px(MENU_WIDTH), edge + CHIP_GAP.pixels());
        let right = row.right() + away;
        let most = window.viewport_size().width - WINDOW_PADDING.pixels();
        let left = if right + width > most {
            row.left() - away - width
        } else {
            right
        };
        point(left, row.top() - edge)
    }
}

impl ParentElement for Menu {
    fn extend(&mut self, elements: impl IntoIterator<Item = AnyElement>) {
        self.children.extend(elements);
    }
}

impl RenderOnce for Menu {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let keyboard = PopupKeys::of_menu(window, cx);
        let at = self.at;
        let has_button = at.size != Size::default();
        let mut items = self.children;
        let more = self.more.map(|(index, item, choices)| {
            let beside = window.use_keyed_state("beside", cx, |_, cx| Beside {
                is_open: false,
                keys: cx.focus_handle(),
                before: None,
                takes_keyboard: false,
                row: ButtonPlace::default(),
                closes: None,
            });
            items.insert(index, item.opens(&beside, cx).into_any_element());
            (beside, choices)
        });
        let beside = more.as_ref().map(|(beside, _)| beside.clone());
        let beside_at = Rc::new(Cell::new(None));
        items.extend(more.and_then(|(beside, choices)| {
            let list = choices_beside(&beside, choices, beside_at.clone(), window, cx)?;
            Some(list.into_any_element())
        }));
        let close: Act = Box::new(move |window, cx| {
            let is_in = |list: Bounds<Pixels>| list.contains(&window.mouse_position());
            if !beside_at.get().is_some_and(is_in) {
                (self.close)(window, cx);
            }
        });
        let (popup, keys) = (keyboard.clone(), beside.clone());
        let list = choices(items, close, &keyboard, cx.global::<Ui>())
            .id("menu")
            // Before a switch in it takes the key.
            .capture_key_down(move |event: &KeyDownEvent, window, cx| {
                let step = match event.keystroke.key.as_str() {
                    _ if event.keystroke.modifiers.modified() => return,
                    "down" => Step::Next,
                    "up" => Step::Back,
                    _ => return,
                };
                cx.stop_propagation();
                let is_beside = |window: &Window, cx: &App| {
                    let keys = keys.as_ref().map(|beside| &beside.read(cx).keys);
                    keys.is_some_and(|keys| keys.contains_focused(window, cx))
                };
                // Those beside it are in it, too, but only the right arrow key goes there.
                let was_beside = is_beside(window, cx);
                let is_there = |window: &Window, cx: &App| {
                    popup.contains_focused(window, cx) && is_beside(window, cx) == was_beside
                };
                step.take_until(is_there, window, cx);
            });
        let list = match beside {
            Some(beside) => {
                let row = beside.read(cx).row.clone();
                list.on_hover_region(
                    move |at, _| {
                        let row = row.0.get();
                        Some((row.top()..row.bottom()).contains(&at.y))
                    },
                    move |is_on_it, window, cx| {
                        Beside::follow_pointer(&beside, *is_on_it, window, cx);
                    },
                )
            }
            None => list,
        };
        let gap = if has_button {
            CHIP_GAP.pixels()
        } else {
            Pixels::ZERO
        };
        let place = anchored()
            .snap_to_window_with_margin(WINDOW_PADDING.pixels())
            .position(at.bottom_left())
            .child(div().pt(gap).child(list));
        // Pressing the button again closes the list, so it must not open it too.
        let cover = has_button.then(|| {
            let cover = div().absolute().left(at.left()).top(at.top());
            cover.w(at.size.width).h(at.size.height).occlude()
        });
        div().absolute().inset_0().children(cover).child(place)
    }
}

/// The choices of a [`Menu`], or those beside it.
fn choices(items: Vec<AnyElement>, close: Act, keyboard: &FocusHandle, ui: &Ui) -> Div {
    menu_list(items, close, keyboard, ui)
        .w(px(MENU_WIDTH))
        .pad(ITEM_GAP)
        .spaced(LIST_GAP)
}

/// The choices beside a menu while they are open. `at` gets where they are.
fn choices_beside(
    beside: &Entity<Beside>,
    items: Vec<AnyElement>,
    at: Rc<Cell<Option<Bounds<Pixels>>>>,
    window: &mut Window,
    cx: &mut App,
) -> Option<impl IntoElement + use<>> {
    let takes_keyboard = beside.update(cx, |beside, _| std::mem::take(&mut beside.takes_keyboard));
    let Beside {
        is_open, keys, row, ..
    } = beside.read(cx);
    if !is_open {
        return None;
    }
    let (keys, corner) = (keys.clone(), Beside::corner(row.0.get(), window));
    if takes_keyboard {
        window.focus(&keys, cx);
        let keys = keys.clone();
        // They are there after this drawing.
        window.defer(cx, move |window, cx| {
            Step::Next.take_inside(&keys, window, cx);
        });
    }
    let (by_pointer, by_key) = (beside.clone(), beside.clone());
    let close = Box::new(move |window: &mut Window, cx: &mut App| {
        Beside::close(&by_pointer, window, cx);
    });
    let list = choices(items, close, &keys, cx.global::<Ui>())
        .id("beside")
        .on_prepaint(move |list, _, _| at.set(Some(list.bounds)))
        .on_key_down(move |event: &KeyDownEvent, window, cx| {
            let held = event.keystroke.modifiers;
            if event.keystroke.key == "left" && !held.modified() {
                cx.stop_propagation();
                Beside::close(&by_key, window, cx);
            }
        });
    let place = anchored().snap_to_window_with_margin(WINDOW_PADDING.pixels());
    Some(place.position(corner).child(list))
}

fn menu_list(items: Vec<AnyElement>, close: Act, keyboard: &FocusHandle, ui: &Ui) -> Div {
    div()
        .track_focus(keyboard)
        .occlude()
        .flex()
        .flex_col()
        .pane(Glass::Modal, Radius::Row, ui)
        .on_mouse_down_out(move |_, window, cx| close(window, cx))
        .children(items.into_iter().map(holds_glass))
}

/// A few settings that open over the button that asked for them, for a button at
/// the bottom of a drawer. Put the button in it; what is put in it after that shows while
/// it is `open`.
pub fn settings_menu(
    button: impl IntoElement,
    open: bool,
    on_close: impl Fn(&mut Window, &mut App) + 'static,
) -> SettingsMenu {
    SettingsMenu {
        button: button.into_any_element(),
        open,
        followed_by: 0,
        close: Box::new(on_close),
        children: Vec::new(),
    }
}

#[derive(IntoElement)]
pub struct SettingsMenu {
    button: AnyElement,
    open: bool,
    followed_by: u8,
    close: Act,
    children: Vec<AnyElement>,
}

impl SettingsMenu {
    /// How many round buttons come after this one in its row. It ends where the last of
    /// them does, so it stays inside the drawer.
    pub fn followed_by(mut self, buttons: u8) -> Self {
        self.followed_by = buttons;
        self
    }
}

impl ParentElement for SettingsMenu {
    fn extend(&mut self, elements: impl IntoIterator<Item = AnyElement>) {
        self.children.extend(elements);
    }
}

impl RenderOnce for SettingsMenu {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let keyboard = self.open.then(|| PopupKeys::of_menu(window, cx));
        let ui = cx.global::<Ui>();
        let one = px(f32::from(RoundSize::Medium as u8)) + ITEM_GAP.pixels();
        let past = one * f32::from(self.followed_by);
        let list = keyboard.map(|keyboard| {
            let list = menu_list(self.children, self.close, &keyboard, ui)
                .w(px(SETTINGS_MENU_WIDTH))
                .pad(ROW_PADDING_X)
                .spaced(ROW_PADDING_X);
            // The drawer has room for it, so it stays in there.
            let place = div().absolute().bottom_full().right(-past);
            place.pb(ITEM_GAP.pixels()).child(list)
        });
        // Pressing the button again closes the list, so it must not open it too.
        let cover = self.open.then(|| div().absolute().inset_0().occlude());
        div()
            .relative()
            .flex()
            .flex_none()
            .flex_col()
            .child(div().relative().child(self.button).children(cover))
            .children(list)
    }
}

/// Says what the choices under it are about, in a [`Menu`] with several kinds of them.
pub fn menu_title(words: impl Into<SharedString>) -> MenuTitle {
    MenuTitle {
        words: words.into(),
    }
}

#[derive(IntoElement)]
pub struct MenuTitle {
    words: SharedString,
}

impl RenderOnce for MenuTitle {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        div()
            .flex_none()
            .truncate()
            .pad_x(CONTROL_PADDING_X)
            .pad_y(CHIP_GAP)
            .text_role(TextRole::Caps)
            .ink(Ink::Muted, cx.global::<Ui>())
            .child(said(self.words))
    }
}

/// A setting in a [`Menu`]: its name, and the control for it at the end, such as an
/// [`on_off`](super::on_off).
pub fn menu_setting(name: impl Into<SharedString>, control: impl IntoElement) -> MenuSetting {
    MenuSetting {
        name: name.into(),
        control: control.into_any_element(),
    }
}

#[derive(IntoElement)]
pub struct MenuSetting {
    name: SharedString,
    control: AnyElement,
}

impl RenderOnce for MenuSetting {
    fn render(self, _window: &mut Window, _cx: &mut App) -> impl IntoElement {
        div()
            .flex()
            .flex_none()
            .items_center()
            .justify_between()
            .spaced(ITEM_GAP)
            .pl(CONTROL_PADDING_X.pixels())
            .child(div().min_w_0().truncate().child(said(self.name)))
            .child(self.control)
    }
}

/// One choice in a [`Menu`] or a [`choice_list`].
pub fn menu_item(
    id: impl Into<ElementId>,
    label: impl Into<SharedString>,
    on_press: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
) -> MenuItem {
    MenuItem {
        id: id.into(),
        label: label.into(),
        detail: None,
        chosen: None,
        off: false,
        opens: None,
        press: Box::new(on_press),
    }
}

#[derive(IntoElement)]
pub struct MenuItem {
    id: ElementId,
    label: SharedString,
    detail: Option<SharedString>,
    chosen: Option<bool>,
    off: bool,
    /// What is beside it, and whether that is open.
    opens: Option<(Entity<Beside>, bool)>,
    press: Press,
}

impl MenuItem {
    /// A few quiet words at the end, such as how much is in it.
    pub fn detail(mut self, words: impl Into<SharedString>) -> Self {
        self.detail = Some(words.into());
        self
    }

    /// Marks the picked one in a set, or what is on. Say it of the others, too.
    pub fn chosen(mut self, chosen: bool) -> Self {
        self.chosen = Some(chosen);
        self
    }

    /// Cannot be chosen right now.
    pub fn off(mut self, off: bool) -> Self {
        self.off = off;
        self
    }

    fn opens(mut self, beside: &Entity<Beside>, cx: &App) -> Self {
        self.opens = Some((beside.clone(), beside.read(cx).is_open));
        self
    }
}

impl RenderOnce for MenuItem {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let item = div()
            .id(self.id)
            .flex()
            .flex_none()
            .items_center()
            .justify_between()
            .spaced(ITEM_GAP)
            .control_height(ControlSize::Medium)
            .pad_x(CONTROL_PADDING_X)
            .corner(Radius::Chip)
            .child(
                div()
                    .min_w_0()
                    .truncate()
                    .child(written(self.label.clone())),
            );
        let end = div()
            .flex()
            .flex_none()
            .items_center()
            .spaced(ITEM_GAP)
            .children(self.detail.clone().map(note))
            .children((self.chosen == Some(true)).then(|| super::icon(super::Icon::Check)))
            .children(
                self.opens
                    .is_some()
                    .then(|| super::icon(super::Icon::ChevronRight)),
            );
        let item = says_state(item.child(end), self.chosen);
        let name = match self.detail {
            Some(detail) => format!("{}, {detail}", self.label).into(),
            None => self.label,
        };
        if self.off {
            return turned_off(item, name, ui).into_any_element();
        }
        let item = item.hover(|style| style.bg(ui.color(CONTROL_HOVER)));
        let item = match self.opens {
            Some((beside, is_open)) => {
                let row = beside.read(cx).row.clone();
                item.aria_expanded(is_open)
                    .when(is_open, |item| item.bg(ui.color(CONTROL_HOVER)))
                    .on_prepaint(move |item, _, _| row.0.set(item.bounds))
                    .on_key_down(move |event: &KeyDownEvent, window, cx| {
                        let held = event.keystroke.modifiers;
                        if event.keystroke.key == "right" && !held.modified() {
                            cx.stop_propagation();
                            Beside::open(&beside, true, window, cx);
                        }
                    })
            }
            None => item,
        };
        pressable(item, name, self.press, ui).into_any_element()
    }
}
