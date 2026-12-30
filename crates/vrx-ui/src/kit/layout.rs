//! Layout pieces: what goes where, with every gap already decided.

use std::rc::Rc;

use gpui::{
    AnyElement, App, ClickEvent, Div, ElementId, HighlightStyle, InteractiveElement, IntoElement,
    MouseButton, ParentElement, Pixels, Point, RenderOnce, Role, SharedString, Stateful,
    StatefulInteractiveElement, Styled, Window, accesskit::Live, div, prelude::FluentBuilder, px,
};
use vrx_core::find_in;

use crate::{
    Ui,
    canvas::Aurora,
    frost::holds_glass,
    labels,
    style::{Pane, TokenStyle, WordOn},
    tokens::*,
};

use super::{
    Button, Icon, PictureCard, Pill, Press,
    controls::tip_view,
    icon,
    keyboard::is_behind,
    places::{Lost, hears_pointer, holds_keyboard},
    pressable,
    reader::{found_by, one_thing, said, spoken, whole_when_cut},
    round_button,
    scroll::{Above, begin_drawing},
    scroll_area, scrolling_part,
    steps::step_room,
    written,
    written::{Written, measure_for_screen},
};

/// The whole window: canvas, glow, and what is put in it side by side.
pub fn app_window() -> AppWindow {
    AppWindow {
        children: Vec::new(),
        over: Vec::new(),
        beside: None,
    }
}

#[derive(IntoElement)]
pub struct AppWindow {
    children: Vec<AnyElement>,
    over: Vec<AnyElement>,
    beside: Option<Press>,
}

impl AppWindow {
    /// Runs when the user presses something that is not a button: beside the
    /// drawer that is open, to close it.
    pub fn on_press_beside(
        mut self,
        press: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    ) -> Self {
        self.beside = Some(Box::new(press));
        self
    }

    /// Puts a drawer, a sheet or a popup over the page. `None` puts nothing.
    pub fn over(mut self, popup: Option<impl IntoElement>) -> Self {
        self.over.extend(popup.map(IntoElement::into_any_element));
        self
    }
}

impl ParentElement for AppWindow {
    fn extend(&mut self, elements: impl IntoIterator<Item = AnyElement>) {
        self.children.extend(elements);
    }
}

impl RenderOnce for AppWindow {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        begin_drawing(window, cx);
        measure_for_screen(window, cx);
        Lost::listen(window, cx);
        let is_behind = is_behind(None, cx);
        let ui = cx.global::<Ui>();
        let over = self.over.into_iter();
        let over = over.flat_map(|over| [Above.into_any_element(), over]);
        let content = div()
            .id("content")
            // A screen reader stays with the question, as the pointer and the keyboard do.
            .when(is_behind, StatefulInteractiveElement::aria_hidden)
            .relative()
            .size_full()
            .flex()
            .spaced(PANEL_GAP)
            .pad_x(WINDOW_PADDING)
            .children(self.children);
        let content = match self.beside {
            Some(press) => content.on_click(press),
            None => content,
        };
        div()
            .size_full()
            .relative()
            .overflow_hidden()
            .bg(ui.color(CANVAS))
            .text_role(TextRole::Body)
            .ink(Ink::Primary, ui)
            .child(hears_pointer())
            .child(Aurora)
            .child(content)
            .children(over)
    }
}

/// VRX's name in its own three colors.
pub fn wordmark() -> Wordmark {
    Wordmark {
        role: TextRole::Display,
    }
}

#[derive(IntoElement)]
pub struct Wordmark {
    role: TextRole,
}

impl Wordmark {
    /// Where nothing else is beside it.
    pub fn big(mut self) -> Self {
        self.role = TextRole::BigDisplay;
        self
    }
}

impl RenderOnce for Wordmark {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let letters = ["V", "R", "X"]
            .into_iter()
            .zip(WORDMARK)
            .map(|(letter, color)| div().text_color(ui.color(color)).child(written(letter)));
        let name = div().flex().text_role(self.role).children(letters);
        // Where it is big, it is what the page is about.
        let is_title = self.role == TextRole::BigDisplay;
        name.id("wordmark").when(is_title, |name| {
            name.role(Role::Heading).aria_level(1).aria_label("VRX")
        })
    }
}

/// The panel down the left of the window: VRX's name, then the pages put in it.
/// Goes first in an [`app_window`].
pub fn sidebar() -> Sidebar {
    Sidebar {
        says: None,
        top: None,
        foot: None,
        asks: None,
        right_press: None,
        children: Vec::new(),
    }
}

#[derive(IntoElement)]
pub struct Sidebar {
    says: Option<SharedString>,
    top: Option<AnyElement>,
    foot: Option<(SharedString, AnyElement)>,
    asks: Option<AnyElement>,
    right_press: Option<RightPress>,
    children: Vec<AnyElement>,
}

impl Sidebar {
    /// Goes under VRX's name, in the place of what VRX is.
    pub fn says(mut self, words: Option<impl Into<SharedString>>) -> Self {
        self.says = words.map(Into::into);
        self
    }

    /// Goes beside VRX's name.
    pub fn beside_name(mut self, button: Option<impl IntoElement>) -> Self {
        self.top = button.map(IntoElement::into_any_element);
        self
    }

    /// Takes the foot's place for as long as something goes on.
    pub fn asks(mut self, asks: Option<impl IntoElement>) -> Self {
        self.asks = asks.map(IntoElement::into_any_element);
        self
    }

    /// What the other mouse button does here. It hears where that was.
    pub fn on_right_press(
        mut self,
        press: impl Fn(Point<Pixels>, &mut Window, &mut App) + 'static,
    ) -> Self {
        self.right_press = Some(Box::new(press));
        self
    }

    /// The version, and a button beside it.
    pub fn foot(mut self, version: impl Into<SharedString>, button: impl IntoElement) -> Self {
        self.foot = Some((version.into(), button.into_any_element()));
        self
    }
}

impl ParentElement for Sidebar {
    fn extend(&mut self, elements: impl IntoIterator<Item = AnyElement>) {
        self.children.extend(elements);
    }
}

impl RenderOnce for Sidebar {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let name = stack().spaced(CHIP_GAP).child(wordmark()).child(
            div()
                .text_role(TextRole::Tagline)
                .ink(Ink::FaintOnFrame, ui)
                .child(said(self.says.unwrap_or(ui.say(labels::COMPANION).into()))),
        );
        let foot = self.foot.filter(|_| self.asks.is_none());
        let foot = foot.map(|(version, button)| {
            let words = div()
                .flex_1()
                .min_w_0()
                .text_role(TextRole::Tagline)
                .ink(Ink::Muted, ui)
                .child(div().text_role(TextRole::SectionHeader).child(said("VRX")))
                .child(said(ui.say(labels::COMPANION)))
                .child(div().child(said(version)));
            div()
                .flex()
                .flex_col()
                .spaced(ROW_PADDING_X)
                .child(line())
                .child(div().flex().items_center().child(words).child(button))
        });
        let asks = self.asks.map(|asks| {
            let asks = div().flex().flex_col().spaced(ROW_PADDING_X).child(asks);
            div()
                .flex()
                .flex_col()
                .spaced(ROW_PADDING_X)
                .child(line())
                .child(asks)
        });
        hears_right_press(div(), self.right_press)
            .w(px(SIDEBAR_WIDTH))
            .flex_none()
            .h_full()
            .pad_y(WINDOW_PADDING)
            .child(holds_glass(
                div()
                    .h_full()
                    .flex()
                    .flex_col()
                    .pane(Glass::Frame, Radius::Panel, ui)
                    .pad_x(PANEL_PADDING)
                    .pad_y(PANEL_PADDING)
                    .spaced(PANEL_GAP)
                    .child(
                        div()
                            .flex()
                            .flex_none()
                            .justify_between()
                            .child(
                                div()
                                    .pad_x(ITEM_GAP)
                                    .pt(ITEM_GAP.pixels())
                                    .pb(CHIP_GAP.pixels())
                                    .child(name),
                            )
                            .children(self.top.map(|top| div().pt(ITEM_GAP.pixels()).child(top))),
                    )
                    .child(
                        // As far as the line under it.
                        scrolling_part("pages", PANEL_PADDING, LIST_GAP, self.children)
                            .flex_1()
                            .mb(-PANEL_GAP.pixels())
                            .id("sidebar-pages")
                            .role(Role::TabList)
                            .aria_label(ui.say(labels::PAGES)),
                    )
                    .children(foot)
                    .children(asks),
            ))
            // Keys scroll the page rather than this.
            .child(Above)
    }
}

type RightPress = Box<dyn Fn(Point<Pixels>, &mut Window, &mut App)>;

fn hears_right_press(piece: Div, press: Option<RightPress>) -> Div {
    match press {
        Some(press) => piece.on_mouse_down(MouseButton::Right, move |event, window, cx| {
            press(event.position, window, cx);
        }),
        None => piece,
    }
}

/// A page: its name and controls at the top, then its panels, which scroll when
/// they are taller than the window.
pub fn page(title: impl Into<SharedString>) -> Page {
    Page {
        title: title.into(),
        header: Vec::new(),
        tabs: None,
        right_press: None,
        children: Vec::new(),
    }
}

#[derive(IntoElement)]
pub struct Page {
    title: SharedString,
    header: Vec<AnyElement>,
    tabs: Option<AnyElement>,
    right_press: Option<RightPress>,
    children: Vec<AnyElement>,
}

impl Page {
    /// What the other mouse button does here. It hears where that was.
    pub fn on_right_press(
        mut self,
        press: impl Fn(Point<Pixels>, &mut Window, &mut App) + 'static,
    ) -> Self {
        self.right_press = Some(Box::new(press));
        self
    }

    /// Adds a control beside the title.
    pub fn header(mut self, control: impl IntoElement) -> Self {
        self.header.push(control.into_any_element());
        self
    }

    /// A page's own tabs, on a line below the title.
    pub fn tabs(mut self, tabs: impl IntoElement) -> Self {
        self.tabs = Some(tabs.into_any_element());
        self
    }
}

impl ParentElement for Page {
    fn extend(&mut self, elements: impl IntoIterator<Item = AnyElement>) {
        self.children.extend(elements);
    }
}

impl RenderOnce for Page {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let title = div()
            .flex_none()
            .pane(Glass::Card, Radius::Control, ui)
            .pad_x(ITEM_GAP)
            .pad_y(CHIP_GAP)
            .text_role(TextRole::PageTitle)
            .whitespace_nowrap()
            .child(said(self.title.clone()).heading(1));
        let top = div()
            .flex()
            .flex_wrap()
            .items_center()
            // What has no room beside a long title goes under it, still at the end.
            .justify_end()
            .min_h(px(TOP_BAR_HEIGHT))
            .spaced(PANEL_GAP)
            .child(title)
            .child(div().flex_1())
            .children(self.header);
        // Tabs belong to what is under them.
        let gap = match self.tabs {
            Some(_) => ITEM_GAP,
            None => HEAD_GAP,
        };
        let tabs = self.tabs.map(|tabs| div().flex().justify_end().child(tabs));
        let head = div()
            .flex()
            .flex_none()
            .flex_col()
            .spaced(ITEM_GAP)
            // The scrollbar's lane goes on up here, so the edges line up.
            .pl(PAGE_PADDING.pixels())
            .pr(PAGE_PADDING.pixels() + px(SCROLLBAR_WIDTH))
            .pt(PAGE_PADDING.pixels())
            .pb(gap.pixels())
            .child(top)
            .children(tabs);
        let content = div()
            .flex()
            .flex_col()
            .spaced(PANEL_GAP)
            .pad_x(PAGE_PADDING)
            .pb(PAGE_PADDING.pixels())
            .children(self.children);
        let id = ElementId::from((ElementId::from("page"), self.title.clone()));
        let page = hears_right_press(div(), self.right_press).id(id);
        holds_keyboard(page, window, cx)
            .role(Role::Main)
            .flex_1()
            .min_w_0()
            .h_full()
            .pad_y(WINDOW_PADDING)
            .flex()
            .flex_col()
            .child(head)
            .child(
                div()
                    .flex_1()
                    .min_h_0()
                    .child(scroll_area(self.title).child(content)),
            )
    }
}

/// Panels or cards side by side, equally wide, as long as there is room.
pub fn columns() -> Columns {
    Columns {
        gap: PANEL_GAP,
        least: COLUMN_LEAST,
        children: Vec::new(),
    }
}

/// The same for wide buttons.
pub fn wide_columns() -> Columns {
    Columns {
        least: WIDE_COLUMN_LEAST,
        ..columns()
    }
}

/// Picture cards beside each other, in a part of a page. They share all of its width, however
/// few there are, so their pictures only get so tall.
pub fn picture_row(cards: impl IntoIterator<Item = PictureCard>) -> Columns {
    let cards = cards.into_iter().map(PictureCard::low);
    Columns {
        gap: PICTURE_GAP,
        least: PICTURE_CARD_LEAST,
        children: cards.map(IntoElement::into_any_element).collect(),
    }
}

/// Cards side by side with less room between them, for the short cards on the
/// Dashboard.
pub fn card_row() -> Columns {
    Columns {
        gap: ITEM_GAP,
        least: WIDE_COLUMN_LEAST,
        children: Vec::new(),
    }
}

#[derive(IntoElement)]
pub struct Columns {
    gap: Space,
    least: f32,
    children: Vec<AnyElement>,
}

impl ParentElement for Columns {
    fn extend(&mut self, elements: impl IntoIterator<Item = AnyElement>) {
        self.children.extend(elements);
    }
}

impl RenderOnce for Columns {
    fn render(self, _window: &mut Window, _cx: &mut App) -> impl IntoElement {
        // Where they do not fit beside each other, the last ones go under the first.
        let least = px(self.least);
        let each = |child| div().flex_grow_1().flex_basis(least).min_w_0().child(child);
        div()
            .flex()
            .flex_none()
            .flex_wrap()
            .spaced(self.gap)
            .children(self.children.into_iter().map(each))
    }
}

/// A titled group inside a panel. What is put in it stacks like a list.
pub fn section(title: impl Into<SharedString>) -> Section {
    Section {
        title: title.into(),
        role: TextRole::SectionHeader,
        note: None,
        controls: Vec::new(),
        action: None,
        children: Vec::new(),
    }
}

/// A smaller titled group: a page's lists, and the parts of a drawer.
pub fn group(title: impl Into<SharedString>) -> Section {
    Section {
        role: TextRole::Caps,
        ..section(title)
    }
}

#[derive(IntoElement)]
pub struct Section {
    title: SharedString,
    role: TextRole,
    note: Option<SharedString>,
    controls: Vec<AnyElement>,
    action: Option<AnyElement>,
    children: Vec<AnyElement>,
}

impl Section {
    /// Something to set how it looks, at the end of the title's line. Several go beside
    /// each other, before its button.
    pub fn control(mut self, control: impl IntoElement) -> Self {
        self.controls.push(control.into_any_element());
        self
    }

    /// A few quiet words after the title, such as a count.
    pub fn note(mut self, words: impl Into<SharedString>) -> Self {
        self.note = Some(words.into());
        self
    }

    /// A small button at the end of the title's line, if there is one.
    pub fn action(mut self, button: impl Into<Option<Button>>) -> Self {
        self.action = button.into().map(IntoElement::into_any_element);
        self
    }
}

impl ParentElement for Section {
    fn extend(&mut self, elements: impl IntoIterator<Item = AnyElement>) {
        self.children.extend(elements);
    }
}

impl RenderOnce for Section {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let note = self
            .note
            .map(|words| div().text_role(TextRole::Detail).child(said(words)));
        div()
            .flex()
            .flex_col()
            .spaced(PART_GAP)
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .items_center()
                    .spaced(ITEM_GAP)
                    .min_h(px(SMALL_PILL_HEIGHT))
                    .ink(Ink::Muted, ui)
                    .child(
                        div()
                            .text_role(self.role)
                            .child(said(self.title).heading(2)),
                    )
                    .children(note)
                    .child(div().flex_1())
                    .children(self.controls)
                    .children(self.action),
            )
            .children(self.children)
    }
}

/// A list's title that folds the list away. Put its rows after it while it is
/// open.
pub fn folding_header(
    id: impl Into<ElementId>,
    title: impl Into<SharedString>,
    open: bool,
    on_press: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
) -> FoldingHeader {
    FoldingHeader {
        id: id.into(),
        title: title.into(),
        open,
        is_quiet: false,
        press: Box::new(on_press),
    }
}

#[derive(IntoElement)]
pub struct FoldingHeader {
    id: ElementId,
    title: SharedString,
    open: bool,
    is_quiet: bool,
    press: Press,
}

impl FoldingHeader {
    /// For a few rows inside a list that has such a title already, such as one group of
    /// favorites.
    pub const fn quiet(mut self) -> Self {
        self.is_quiet = true;
        self
    }
}

impl RenderOnce for FoldingHeader {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let chevron = if self.open {
            Icon::ChevronDown
        } else {
            Icon::ChevronRight
        };
        let header = div()
            .id(self.id)
            .flex()
            .flex_none()
            .items_center()
            .spaced(ITEM_GAP)
            .control_height(ControlSize::Small)
            .pad_x(ITEM_GAP);
        let header = if self.is_quiet {
            header.corner(Radius::Full).text_role(TextRole::Label)
        } else {
            let header = header.pane(Glass::Strip, Radius::Full, ui);
            header.text_role(TextRole::Caps)
        };
        let header = header
            .ink(Ink::Muted, ui)
            .hover(|style| style.ink(Ink::Primary, ui))
            .child(icon(chevron).sized(IconSize::Tiny))
            .child(written(self.title.clone()));
        pressable(header.aria_expanded(self.open), self.title, self.press, ui)
    }
}

/// Rows close together, as in a long list.
pub fn list() -> Div {
    div().flex().flex_col().spaced(LIST_GAP)
}

/// Picture cards in rows, as many as fit.
pub fn card_grid() -> CardGrid {
    CardGrid {
        across: RowWidth::fit,
        in_a_step: false,
        children: Vec::new(),
    }
}

/// The same for smaller cards, such as avatars.
pub fn small_card_grid() -> CardGrid {
    CardGrid {
        across: RowWidth::fit_small,
        ..card_grid()
    }
}

#[derive(IntoElement)]
pub struct CardGrid {
    /// How many cards share a row.
    across: fn(RowWidth) -> usize,
    in_a_step: bool,
    children: Vec<AnyElement>,
}

impl CardGrid {
    /// For worlds: on a large screen the cards get wider, instead of more in a row.
    pub fn growing(mut self) -> Self {
        self.across = RowWidth::growing;
        self
    }

    /// For a grid in a [`step_card`](super::step_card), which is as wide in every window.
    pub fn in_a_step(mut self) -> Self {
        self.in_a_step = true;
        self
    }
}

impl ParentElement for CardGrid {
    fn extend(&mut self, elements: impl IntoIterator<Item = AnyElement>) {
        self.children.extend(elements);
    }
}

impl RenderOnce for CardGrid {
    fn render(self, window: &mut Window, _cx: &mut App) -> impl IntoElement {
        let room = if self.in_a_step {
            step_room()
        } else {
            page_room(window)
        };
        let columns = (self.across)(RowWidth(room));
        div()
            .grid()
            .grid_cols(columns as u16)
            .spaced(PICTURE_GAP)
            .children(self.children)
    }
}

/// How wide a page's panel is inside: the window without the sidebar and the
/// padding around the window, the page and its panel.
pub(super) fn page_room(window: &Window) -> Pixels {
    let around = WINDOW_PADDING.pixels() + PAGE_PADDING.pixels() + PANEL_PADDING.pixels();
    let beside = SIDEBAR_WIDTH + SCROLLBAR_WIDTH + 2.0 * BORDER;
    window.viewport_size().width - around * 2.0 - PANEL_GAP.pixels() - px(beside)
}

/// How wide a row of picture cards is, on a page or in a part of it.
#[derive(Clone, Copy)]
pub struct RowWidth(pub(super) Pixels);

/// One that is as wide as the page.
pub fn row_width(window: &Window) -> RowWidth {
    RowWidth(page_room(window))
}

impl RowWidth {
    /// How many cards share it when each is this wide, with a fraction for what is left.
    fn cards(self, width: f32) -> f32 {
        let gap = PICTURE_GAP.pixels();
        (self.0 + gap) / (px(width) + gap)
    }

    /// How many cards fit.
    pub fn fit(self) -> usize {
        self.cards(PICTURE_CARD_LEAST).max(1.0) as usize
    }

    /// The same for smaller cards.
    pub(super) fn fit_small(self) -> usize {
        self.cards(SMALL_CARD_LEAST).max(1.0) as usize
    }

    /// How many share it in a grid that is [`growing`](CardGrid::growing).
    pub fn growing(self) -> usize {
        let needed = self.cards(GROWING_CARD_MOST).ceil() as usize;
        self.fit().min(GROWING_CARDS).max(needed)
    }

    /// How many share it in a grid that is [`sharing`](super::LongCardGrid::sharing). The
    /// Dashboard has one such row.
    pub fn sharing(self) -> usize {
        self.fit().min(SHARING_CARDS)
    }

    /// How wide each of this many cards is.
    pub fn each(self, cards: usize) -> Pixels {
        let gap = PICTURE_GAP.pixels();
        (self.0 + gap) / cards.max(1) as f32 - gap
    }
}

/// Things that belong together, one under the other.
pub fn stack() -> Div {
    div().flex().flex_col().spaced(PART_GAP)
}

/// A few things in the middle, one under the other, where there is nothing else.
pub fn centered() -> Div {
    div()
        .flex()
        .flex_col()
        .items_center()
        .text_center()
        .spaced(ITEM_GAP)
}

/// Pills or small buttons in a line. Wraps when it runs out of room.
pub fn pill_row() -> Div {
    div().flex().flex_wrap().items_center().spaced(ITEM_GAP)
}

/// A line of controls over a list: what is put in it goes left, and
/// [`Toolbar::at_end`] goes to the other end.
pub fn toolbar() -> Toolbar {
    Toolbar {
        left: Vec::new(),
        right: Vec::new(),
    }
}

#[derive(IntoElement)]
pub struct Toolbar {
    left: Vec<AnyElement>,
    right: Vec<AnyElement>,
}

impl Toolbar {
    pub fn at_end(mut self, control: impl IntoElement) -> Self {
        self.right.push(control.into_any_element());
        self
    }
}

impl ParentElement for Toolbar {
    fn extend(&mut self, elements: impl IntoIterator<Item = AnyElement>) {
        self.left.extend(elements);
    }
}

impl RenderOnce for Toolbar {
    fn render(self, _window: &mut Window, _cx: &mut App) -> impl IntoElement {
        div()
            .flex()
            .flex_wrap()
            .items_center()
            .spaced(ITEM_GAP)
            .children(self.left)
            .child(div().flex_1())
            .children(self.right)
    }
}

/// A thin line between two parts of a card.
pub fn line() -> Line {
    Line
}

#[derive(IntoElement)]
pub struct Line;

impl RenderOnce for Line {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        div()
            .w_full()
            .h(px(BORDER))
            .flex_none()
            .bg(cx.global::<Ui>().color(LINE))
    }
}

/// A name with a quieter line under it. Takes the room that is left, and cuts
/// long words with an ellipsis.
pub fn title_and_detail(
    title: impl Into<SharedString>,
    detail: impl Into<SharedString>,
) -> TitleAndDetail {
    TitleAndDetail {
        title: title.into(),
        detail: detail.into(),
        sought: SharedString::default(),
        role: TextRole::CardTitle,
        beside: Vec::new(),
        other_name: None,
        under: None,
        trail: None,
        wraps: false,
        two_lines: false,
    }
}

#[derive(IntoElement)]
pub struct TitleAndDetail {
    title: SharedString,
    detail: SharedString,
    sought: SharedString,
    role: TextRole,
    beside: Vec<AnyElement>,
    other_name: Option<SharedString>,
    under: Option<Pill>,
    trail: Option<SharedString>,
    wraps: bool,
    two_lines: bool,
}

impl TitleAndDetail {
    /// A bigger name, for a drawer or a popup.
    pub fn big(mut self) -> Self {
        self.role = TextRole::Title;
        self
    }

    /// A lighter name, in a list where every row has one.
    pub fn calm(mut self) -> Self {
        self.role = TextRole::RowTitle;
        self
    }

    /// Goes right after the name.
    pub fn pill(mut self, pill: Pill) -> Self {
        self.beside.push(pill.into_any_element());
        self
    }

    /// The gold star of a favorite, right after the name.
    pub fn starred(mut self, starred: bool) -> Self {
        self.beside
            .extend(starred.then(|| favorite_star().into_any_element()));
        self
    }

    /// A few quiet words right after the name.
    pub fn says(mut self, words: impl Into<SharedString>) -> Self {
        self.beside.push(note(words).cut().into_any_element());
        self
    }

    /// Marks these words where they are in the name.
    pub fn marked(mut self, words: impl Into<SharedString>) -> Self {
        self.sought = words.into();
        self
    }

    /// Another name of whoever it is, right after the first. The words are marked in it,
    /// too.
    pub fn other_name(mut self, name: impl Into<SharedString>) -> Self {
        self.other_name = Some(name.into());
        self
    }

    /// A pill instead of the quieter line.
    pub fn pill_under(mut self, pill: Pill) -> Self {
        self.under = Some(pill);
        self
    }

    /// Words at the end of the quieter line that are never cut, such as when it
    /// was.
    pub fn trail(mut self, words: impl Into<SharedString>) -> Self {
        self.trail = Some(words.into());
        self
    }

    /// Lets the words run over more lines instead of cutting them.
    pub fn wraps(mut self) -> Self {
        self.wraps = true;
        self
    }

    /// Cuts the name only after its second line.
    pub(super) fn two_lines(mut self) -> Self {
        self.two_lines = true;
        self
    }
}

impl RenderOnce for TitleAndDetail {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let has_pill = !self.beside.is_empty() || self.under.is_some();
        let title = div().min_w_0().text_role(self.role);
        let title = if self.wraps {
            title.child(said(self.title).explains())
        } else {
            let name = cut_name(self.title).sought(&self.sought);
            title.child(if self.two_lines {
                name.two_lines()
            } else {
                name
            })
        };
        let other_name = self.other_name.map(|name| {
            // With an id, so its tip and the title's are two.
            let name = div()
                .id("other")
                .min_w_0()
                .child(cut_name(name).sought(&self.sought));
            name.text_role(TextRole::Detail).ink(Ink::Muted, ui)
        });
        let name = div()
            .flex()
            .items_center()
            .spaced(ITEM_GAP)
            .child(title)
            .children(self.beside)
            .children(other_name);
        let detail = (!self.detail.is_empty() || self.trail.is_some()).then(|| {
            let detail = said(self.detail).explains();
            let detail = if self.wraps { detail } else { detail.cut() };
            let words = div().min_w_0().child(detail);
            div()
                .flex()
                .text_role(TextRole::Detail)
                .ink(Ink::Muted, ui)
                .child(words)
                .children(self.trail.map(|trail| div().flex_none().child(said(trail))))
        });
        div()
            .flex_1()
            .min_w_0()
            .when(has_pill, |piece| piece.min_w(px(NAME_LEAST)))
            .flex()
            .flex_col()
            .items_start()
            .child(name.max_w_full())
            .children(detail.map(|detail| detail.max_w_full()))
            .children(
                self.under
                    .map(|pill| div().pt(CHIP_GAP.pixels()).child(pill)),
            )
    }
}

/// A name with the letters marked that somebody looks for.
fn marked(name: SharedString, sought: &str, ui: &Ui) -> Written {
    let found = find_in(&name, sought);
    let mark = HighlightStyle {
        color: Some(ui.color(INK_PRIMARY)),
        background_color: Some(ui.color(FOUND_LETTERS)),
        ..HighlightStyle::default()
    };
    written(name).marked(found, mark)
}

/// A name on one line. When it is cut, the whole of it appears beside the pointer.
pub(super) fn cut_name(name: SharedString) -> CutName {
    CutName {
        name,
        sought: SharedString::default(),
        two_lines: false,
    }
}

#[derive(IntoElement)]
pub(super) struct CutName {
    name: SharedString,
    sought: SharedString,
    two_lines: bool,
}

impl CutName {
    fn sought(mut self, sought: &SharedString) -> Self {
        self.sought = sought.clone();
        self
    }

    /// Uses a second line before it is cut.
    fn two_lines(mut self) -> Self {
        self.two_lines = true;
        self
    }
}

impl RenderOnce for CutName {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let id = found_by(&self.name, window, cx);
        let name = self.name.clone();
        let written = marked(self.name.clone(), &self.sought, cx.global::<Ui>());
        let tip = whole_when_cut(self.name, written.is_cut());
        let words = if self.two_lines {
            div()
                .flex()
                .flex_col()
                .overflow_hidden()
                .text_ellipsis()
                .line_clamp(2)
        } else {
            // GPUI measures the words alone only as an item of a flex box.
            div().flex().flex_col().truncate()
        };
        let words = words.child(written);
        match id {
            Some(id) => words.id(id).role(Role::Label).aria_value(name),
            None => words.id("name"),
        }
        .tooltip(tip)
    }
}

/// The small gold star beside a favorite's name.
pub fn favorite_star() -> FavoriteStar {
    FavoriteStar
}

#[derive(IntoElement)]
pub struct FavoriteStar;

impl RenderOnce for FavoriteStar {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        div()
            .flex_none()
            .text_color(cx.global::<Ui>().color(FAVORITE_BESIDE_NAME))
            .child(icon(Icon::StarFilled).sized(IconSize::Tiny))
    }
}

/// A setting: its name, a line that explains it, and the control put after it.
/// Goes in a [`glass_card`](super::glass_card), with a [`line`] between two
/// settings that share one.
pub fn setting(title: impl Into<SharedString>, detail: impl Into<SharedString>) -> Setting {
    Setting {
        icon: None,
        words: title_and_detail(title, detail).calm().wraps(),
        children: Vec::new(),
    }
}

#[derive(IntoElement)]
pub struct Setting {
    icon: Option<Icon>,
    words: TitleAndDetail,
    children: Vec<AnyElement>,
}

impl Setting {
    /// A small picture of what it is about, before the words.
    pub fn icon(mut self, icon: Icon) -> Self {
        self.icon = Some(icon);
        self
    }
}

impl ParentElement for Setting {
    fn extend(&mut self, elements: impl IntoIterator<Item = AnyElement>) {
        self.children.extend(elements);
    }
}

impl RenderOnce for Setting {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let picture = self.icon.map(|name| {
            div()
                .round_size(RoundSize::Medium)
                .flex()
                .items_center()
                .justify_center()
                .chip_plain(Ink::Primary, ui)
                .corner(Radius::Chip)
                .child(icon(name).sized(IconSize::Large))
        });
        div()
            .flex()
            .items_center()
            .spaced(ROW_PADDING_X)
            .children(picture)
            .child(self.words)
            .children(self.children)
    }
}

/// A quiet sentence: a hint, or what an empty list says.
pub fn note(words: impl Into<SharedString>) -> Note {
    Note {
        words: words.into(),
        role: TextRole::Detail,
        cut: false,
        live: None,
    }
}

/// The same a little bigger, right on a page's panel: what the page is about,
/// or the name of the control after it.
pub fn page_note(words: impl Into<SharedString>) -> Note {
    Note {
        role: TextRole::Sentence,
        ..note(words)
    }
}

#[derive(IntoElement)]
pub struct Note {
    words: SharedString,
    role: TextRole,
    cut: bool,
    live: Option<Live>,
}

impl Note {
    /// For how something went. Screen readers say it when it comes, unless it was there when
    /// what it is in opened.
    pub fn spoken(mut self) -> Self {
        self.live = Some(Live::Polite);
        self
    }

    /// One line only, cut with an ellipsis.
    pub fn cut(mut self) -> Self {
        self.cut = true;
        self
    }
}

impl RenderOnce for Note {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let words = said(self.words).live(self.live).explains();
        let note = div()
            .text_role(self.role)
            .ink(Ink::Muted, cx.global::<Ui>());
        if self.cut {
            note.flex_1().min_w_0().child(words.cut())
        } else {
            note.child(words)
        }
    }
}

/// When something happened, at the end of a row. A day with its year goes above the time.
/// Always equally wide, so what is before it lines up down a list.
pub fn when(words: impl Into<SharedString>) -> When {
    When {
        words: words.into(),
    }
}

#[derive(IntoElement)]
pub struct When {
    words: SharedString,
}

impl RenderOnce for When {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        div()
            .flex_none()
            .min_w(px(WHEN_WIDTH))
            .text_right()
            .text_role(TextRole::Detail)
            .ink(Ink::Muted, cx.global::<Ui>())
            .child(said(self.words))
    }
}

/// A few things to know about something, each a name and a value.
pub fn facts() -> Facts {
    Facts {
        facts: Vec::new(),
        name_width: FACT_NAME_WIDTH,
    }
}

type Copy = Rc<dyn Fn(SharedString, &mut Window, &mut App)>;

struct Fact {
    name: SharedString,
    value: SharedString,
    copy: Option<Copy>,
}

#[derive(IntoElement)]
pub struct Facts {
    facts: Vec<Fact>,
    name_width: f32,
}

impl Facts {
    /// For names of a few words, where there is room beside them.
    pub fn wide_names(mut self) -> Self {
        self.name_width = WIDE_FACT_NAME_WIDTH;
        self
    }

    /// Leaves the line out when the platform did not say.
    pub fn fact(
        mut self,
        name: impl Into<SharedString>,
        value: Option<impl Into<SharedString>>,
    ) -> Self {
        self.facts.extend(value.map(|value| Fact {
            name: name.into(),
            value: value.into(),
            copy: None,
        }));
        self
    }

    /// Something nobody types by hand, such as an ID. A button beside it copies it.
    pub fn fact_to_copy(
        mut self,
        name: impl Into<SharedString>,
        value: impl Into<SharedString>,
        on_copy: impl Fn(SharedString, &mut Window, &mut App) + 'static,
    ) -> Self {
        self.facts.push(Fact {
            name: name.into(),
            value: value.into(),
            copy: Some(Rc::new(on_copy)),
        });
        self
    }
}

impl RenderOnce for Facts {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let fact = |Fact { name, value, copy }: Fact| {
            let copy = copy.map(|copy| {
                let label = labels::fill(ui.say(labels::COPY), &name);
                let value = value.clone();
                round_button(format!("copy {value}"), Icon::Copy, label)
                    .sized(RoundSize::Small)
                    .on_press(move |_, window, cx| copy(value.clone(), window, cx))
            });
            div()
                .flex()
                .items_center()
                .spaced(ROW_PADDING_X)
                .child(
                    div()
                        .flex_none()
                        .w(px(self.name_width))
                        .ink(Ink::Muted, ui)
                        .child(said(name)),
                )
                .child(div().flex_1().min_w_0().child(said(value)))
                .children(copy)
        };
        div()
            .flex()
            .flex_col()
            .spaced(CHIP_GAP)
            .children(self.facts.into_iter().map(fact))
    }
}

/// Something that went wrong or needs care, with a mark beside the words. A
/// button put in it goes to the end of the line.
pub fn warning(words: impl Into<SharedString>) -> Warning {
    Warning {
        words: words.into(),
        children: Vec::new(),
    }
}

#[derive(IntoElement)]
pub struct Warning {
    words: SharedString,
    children: Vec<AnyElement>,
}

impl ParentElement for Warning {
    fn extend(&mut self, elements: impl IntoIterator<Item = AnyElement>) {
        self.children.extend(elements);
    }
}

impl RenderOnce for Warning {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        // What went wrong does not wait until a screen reader has said the rest.
        let words = said(self.words).live(Some(Live::Assertive)).explains();
        div()
            .flex()
            .spaced(ITEM_GAP)
            .text_role(TextRole::Detail)
            .text_color(cx.global::<Ui>().color(FEEDBACK_WARNING.word))
            .items_center()
            .child(icon(Icon::Info))
            .child(div().flex_1().min_w_0().child(words))
            .children(self.children)
    }
}

/// What a page or a list says when it has nothing to show. A button put in it
/// goes under the words.
pub fn empty_state(
    icon: Icon,
    title: impl Into<SharedString>,
    detail: impl Into<SharedString>,
) -> EmptyState {
    EmptyState {
        icon,
        title: title.into(),
        detail: detail.into(),
        children: Vec::new(),
    }
}

#[derive(IntoElement)]
pub struct EmptyState {
    icon: Icon,
    title: SharedString,
    detail: SharedString,
    children: Vec<AnyElement>,
}

impl ParentElement for EmptyState {
    fn extend(&mut self, elements: impl IntoIterator<Item = AnyElement>) {
        self.children.extend(elements);
    }
}

impl RenderOnce for EmptyState {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let title = said(self.title).live(Some(Live::Polite));
        div()
            .flex()
            .flex_col()
            .items_center()
            .spaced(ITEM_GAP)
            .pad(PANEL_PADDING)
            .text_center()
            .child(
                div()
                    .ink(Ink::Muted, ui)
                    .child(icon(self.icon).sized(IconSize::Large)),
            )
            .child(div().text_role(TextRole::CardTitle).child(title))
            .child(note(self.detail).spoken())
            .children(self.children)
    }
}

/// How many friends are around, at the top of a page: a green dot, a number and
/// a word.
pub fn friends_count(
    count: impl Into<SharedString>,
    word: impl Into<SharedString>,
) -> FriendsCount {
    FriendsCount {
        count: count.into(),
        word: word.into(),
        connection: (Connection::Live, SharedString::default()),
        players: Vec::new(),
    }
}

/// How the live connection is doing. The dot has another shape for each, so that
/// it does not depend on its color.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Connection {
    Live,
    /// Not there yet, or trying again.
    Connecting,
    Down,
}

#[derive(IntoElement)]
pub struct FriendsCount {
    count: SharedString,
    word: SharedString,
    connection: (Connection, SharedString),
    players: Vec<(vrx_core::Platform, SharedString)>,
}

impl FriendsCount {
    /// What the dot shows, and the words for it beside the pointer.
    pub fn connection(mut self, connection: Connection, words: impl Into<SharedString>) -> Self {
        self.connection = (connection, words.into());
        self
    }

    /// How many people are playing each platform, on a line below.
    pub fn players(
        mut self,
        players: impl IntoIterator<Item = (vrx_core::Platform, SharedString)>,
    ) -> Self {
        self.players.extend(players);
        self
    }
}

impl RenderOnce for FriendsCount {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let (connection, tip) = self.connection;
        let count = self.count;
        // With one platform on, its name would say nothing.
        let mono = cx.global::<Ui>().platforms.is_mono();
        let friends = format!("{count} {}", self.word);
        let friends = spoken(
            [Some(friends.as_str()), Some(tip.as_ref())]
                .into_iter()
                .flatten(),
        );
        let friends = one_thing(div(), "connection", friends, window, cx);
        let each = self.players.iter().map(|(platform, players)| {
            let name = if mono { "" } else { platform.info().name };
            format!("{name} {players}").trim().to_owned()
        });
        let players = each.collect::<Vec<_>>().join(", ");
        let players = one_thing(div(), "players", players, window, cx);
        let ui = cx.global::<Ui>();
        let chip = |piece: Stateful<Div>| {
            piece
                .flex()
                .items_center()
                .spaced(ITEM_GAP)
                .control_height(ControlSize::Small)
                .pane(Glass::Card, Radius::Full, ui)
                .pad_x(ITEM_GAP)
        };
        let spot = match connection {
            Connection::Live => dot(STATUS_ONLINE),
            Connection::Connecting => dot(FEEDBACK_WARNING).hollow(),
            Connection::Down => dot(FEEDBACK_ERROR).square(),
        };
        let words = div()
            .flex()
            .spaced(CHIP_GAP)
            .child(div().text_role(TextRole::CardTitle).child(written(count)))
            .child(div().ink(Ink::Muted, ui).child(written(self.word)));
        let friends = chip(friends)
            .when(!tip.is_empty(), |chip| {
                chip.tooltip(move |_, cx| tip_view(tip.clone(), cx))
            })
            .child(spot)
            .child(words);
        let players = (!self.players.is_empty()).then(|| {
            chip(players)
                .text_role(TextRole::Label)
                .children(self.players.into_iter().map(|(platform, players)| {
                    let name = (!mono).then(|| {
                        div()
                            .text_role(TextRole::Badge)
                            .platform_word(platform, WordOn::Strip, ui)
                            .child(written(platform.info().acronym))
                    });
                    div()
                        .flex()
                        .items_center()
                        .spaced(CHIP_GAP)
                        .children(name)
                        .child(written(players))
                }))
        });
        div()
            .flex()
            .flex_none()
            .flex_col()
            .items_end()
            .spaced(CHIP_GAP)
            .child(friends)
            .children(players)
    }
}

/// A small round spot of a status color. Always beside a word.
pub(crate) fn dot(tone: Tone) -> Dot {
    Dot {
        tone,
        shape: Shape::Full,
    }
}

enum Shape {
    Full,
    Hollow,
    Square,
}

#[derive(IntoElement)]
pub(crate) struct Dot {
    tone: Tone,
    shape: Shape,
}

impl Dot {
    fn hollow(mut self) -> Self {
        self.shape = Shape::Hollow;
        self
    }

    fn square(mut self) -> Self {
        self.shape = Shape::Square;
        self
    }
}

impl RenderOnce for Dot {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let spot = div().set_size((DOT, DOT));
        let full = ui.color(self.tone.hue);
        match self.shape {
            Shape::Full => spot.corner(Radius::Full).bg(full).dot_glow(self.tone, ui),
            Shape::Hollow => {
                spot.corner(Radius::Full)
                    .status_ring(self.tone, STATUS_RING_SMALL, ui)
            }
            Shape::Square => spot.bg(full).dot_glow(self.tone, ui),
        }
    }
}

/// A card with a big number and what it counts under it.
pub fn number_card(number: impl Into<SharedString>, words: impl Into<SharedString>) -> NumberCard {
    NumberCard {
        number: number.into(),
        words: words.into(),
    }
}

#[derive(IntoElement)]
pub struct NumberCard {
    number: SharedString,
    words: SharedString,
}

impl RenderOnce for NumberCard {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let name = format!("{}: {}", self.words, self.number);
        let card = one_thing(div(), self.words.clone(), name, window, cx);
        let ui = cx.global::<Ui>();
        card.flex()
            .flex_col()
            .pane(Glass::LitCard, Radius::Panel, ui)
            .pad(CARD_PADDING)
            .spaced(CHIP_GAP)
            .child(
                div()
                    .text_role(TextRole::Display)
                    .child(written(self.number)),
            )
            .child(
                div()
                    .truncate()
                    .text_role(TextRole::Detail)
                    .ink(Ink::Muted, ui)
                    .child(written(self.words)),
            )
    }
}

/// What is counted, then its number, such as "People here 16".
pub fn figure(number: impl Into<SharedString>, words: impl Into<SharedString>) -> Figure {
    Figure {
        number: number.into(),
        words: words.into(),
    }
}

#[derive(IntoElement)]
pub struct Figure {
    number: SharedString,
    words: SharedString,
}

impl RenderOnce for Figure {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let name = format!("{} {}", self.words, self.number);
        let figure = one_thing(div(), self.words.clone(), name, window, cx);
        let ui = cx.global::<Ui>();
        figure
            .flex()
            .spaced(CHIP_GAP)
            .ink(Ink::Muted, ui)
            .child(written(self.words))
            .child(
                div()
                    .text_role(TextRole::CardTitle)
                    .ink(Ink::Primary, ui)
                    .child(written(self.number)),
            )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn world_cards_get_wider_before_they_get_more() {
        let across = |room| RowWidth(px(room)).growing();
        // The smallest window, a laptop, full HD, and two very wide screens.
        let rooms = [546.0, 1182.0, 1566.0, 3059.0, 4766.0];
        assert_eq!(rooms.map(across), [2, 4, 5, 5, 7]);
        for room in 546..8000 {
            let row = RowWidth(px(room as f32));
            let width = row.each(row.growing());
            let is_right = width >= px(PICTURE_CARD_LEAST) && width <= px(GROWING_CARD_MOST);
            assert!(is_right, "{width} in {room}");
            assert!(row.growing() <= row.fit(), "{room}");
        }
    }
}
