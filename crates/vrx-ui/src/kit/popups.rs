//! What opens over a page: a drawer from the right, a sheet from below, a
//! question in the middle, a small menu. Give them to
//! [`AppWindow::over`](super::AppWindow::over).

use std::{cell::Cell, rc::Rc};

use gpui::{
    AnimationExt, AnyElement, App, Bounds, ClickEvent, Div, ElementId, FocusHandle,
    InteractiveElement, IntoElement, KeyDownEvent, ParentElement, Pixels, Point, RenderOnce, Role,
    ScrollHandle, SharedString, Size, Stateful, StatefulInteractiveElement, Styled, Window,
    anchored, div, prelude::FluentBuilder, px,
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
}

impl ParentElement for Menu {
    fn extend(&mut self, elements: impl IntoIterator<Item = AnyElement>) {
        self.children.extend(elements);
    }
}

impl RenderOnce for Menu {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let keyboard = PopupKeys::of_menu(window, cx);
        let ui = cx.global::<Ui>();
        let at = self.at;
        let has_button = at.size != Size::default();
        let popup = keyboard.clone();
        let list = menu_list(self.children, self.close, &keyboard, ui)
            .w(px(MENU_WIDTH))
            .pad(ITEM_GAP)
            .spaced(LIST_GAP)
            .on_key_down(move |event: &KeyDownEvent, window, cx| {
                let step = match event.keystroke.key.as_str() {
                    _ if event.keystroke.modifiers.modified() => return,
                    "down" => Step::Next,
                    "up" => Step::Back,
                    _ => return,
                };
                cx.stop_propagation();
                step.take_inside(&popup, window, cx);
            });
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
            .children((self.chosen == Some(true)).then(|| super::icon(super::Icon::Check)));
        let item = says_state(item.child(end), self.chosen);
        let name = match self.detail {
            Some(detail) => format!("{}, {detail}", self.label).into(),
            None => self.label,
        };
        if self.off {
            return turned_off(item, name, ui).into_any_element();
        }
        let item = item.hover(|style| style.bg(ui.color(CONTROL_HOVER)));
        pressable(item, name, self.press, ui).into_any_element()
    }
}
