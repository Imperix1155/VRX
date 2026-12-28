//! Things to press.

use std::rc::Rc;

use gpui::{
    AnimationExt, AnyView, App, AppContext, ClickEvent, Context, Div, ElementId, Empty,
    InteractiveElement, IntoElement, KeyDownEvent, ParentElement, Pixels, Render, RenderOnce, Role,
    SharedString, Stateful, StatefulInteractiveElement, Styled, Window, accesskit::Live, div,
    prelude::FluentBuilder, px,
};
use vrx_core::{Platform, Signal};

use crate::{
    Ui,
    labels::{self, Words},
    style::{Pane, TokenStyle, WordOn, signal_tone},
    tokens::*,
};

use super::{
    ButtonPlace, Icon, Order, icon,
    keyboard::{TabStop, in_sight, stop_focus, tab_stop},
    layout::dot,
    reader::{hears_press, spoken},
    written,
};

pub(crate) type Press = Box<dyn Fn(&ClickEvent, &mut Window, &mut App)>;
/// What to do with the option or number that was picked.
type Pick<T> = Rc<dyn Fn(T, &mut Window, &mut App)>;

/// Makes a piece answer to the pointer and the keyboard. A press stays in the
/// piece: a button on a card does not open the card too. Say everything else about
/// the piece first.
pub(crate) fn pressable(
    piece: Stateful<Div>,
    label: SharedString,
    press: Press,
    ui: &Ui,
) -> TabStop {
    pressable_as(Role::Button, piece, label, press, ui)
}

fn pressable_as(
    role: Role,
    piece: Stateful<Div>,
    label: SharedString,
    press: Press,
    ui: &Ui,
) -> TabStop {
    let press = Rc::new(press);
    let by_pointer = press.clone();
    let piece = piece
        .role(role)
        .aria_label(label)
        .cursor_pointer()
        .focus_visible(|style| style.focus_ring(ui))
        .on_click(move |event, window, cx| {
            cx.stop_propagation();
            by_pointer(event, window, cx);
        });
    tab_stop(piece).on_press(move |window, cx| press(&ClickEvent::default(), window, cx))
}

/// The same for a piece that does nothing right now. The keyboard can still go to it, and
/// stays when the press itself turned it off.
pub(crate) fn turned_off(piece: Stateful<Div>, label: SharedString, ui: &Ui) -> TabStop {
    let piece = piece
        .role(Role::Button)
        .aria_label(label)
        .aria_disabled(true)
        .faded()
        .focus_visible(|style| style.focus_ring(ui));
    tab_stop(piece)
}

/// Says whether a piece is on. One that is never on or off says nothing, or a screen reader
/// would take it for a switch.
pub(crate) fn says_state(piece: Stateful<Div>, is_on: Option<bool>) -> Stateful<Div> {
    match is_on {
        Some(is_on) => piece.aria_toggled(is_on.into()),
        None => piece,
    }
}

/// What pressing a button does, which decides its color.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ButtonKind {
    /// Only words until the pointer rests on it, beside a button that matters
    /// more: "Hide", "Decline".
    Bare,
    /// Something small beside what matters: "See all".
    Quiet,
    /// An ordinary button.
    Plain,
    /// The likely answer among a few: "Accept".
    Confirm,
    /// Goes to a world or a friend. Green, everywhere.
    Join,
    /// Cannot be undone. Red.
    Danger,
}

/// A button. `id` names it for the app and must be unique on its page, so a
/// button in a list includes the item's own id.
pub fn button(id: impl Into<ElementId>, label: impl Into<SharedString>) -> Button {
    Button {
        id: id.into(),
        label: label.into(),
        name: None,
        icon: None,
        dot: None,
        kind: ButtonKind::Quiet,
        size: ControlSize::Medium,
        wide: false,
        chosen: None,
        off: false,
        passed_by: false,
        only_by_choice: false,
        press: None,
    }
}

#[derive(IntoElement)]
pub struct Button {
    id: ElementId,
    label: SharedString,
    name: Option<SharedString>,
    icon: Option<Icon>,
    dot: Option<Tone>,
    kind: ButtonKind,
    size: ControlSize,
    wide: bool,
    chosen: Option<bool>,
    off: bool,
    passed_by: bool,
    only_by_choice: bool,
    press: Option<Press>,
}

impl Button {
    pub fn kind(mut self, kind: ButtonKind) -> Self {
        self.kind = kind;
        self
    }

    pub fn sized(mut self, size: ControlSize) -> Self {
        self.size = size;
        self
    }

    /// Read aloud in the place of its words, when those say too little alone.
    pub fn named(mut self, name: impl Into<SharedString>) -> Self {
        self.name = Some(name.into());
        self
    }

    /// Goes before the word.
    pub fn icon(mut self, icon: Icon) -> Self {
        self.icon = Some(icon);
        self
    }

    /// Puts the dot of a friend's status before the word.
    pub fn status(mut self, signal: Signal) -> Self {
        self.dot = Some(signal_tone(signal));
        self
    }

    /// As wide as what it is in.
    pub fn wide(mut self) -> Self {
        self.wide = true;
        self
    }

    /// Marks the picked one in a set. Say it of the others, too.
    pub fn chosen(mut self, chosen: bool) -> Self {
        self.chosen = Some(chosen);
        self
    }

    /// Cannot be pressed right now: there is nothing to do, or it is busy.
    pub fn off(mut self, off: bool) -> Self {
        self.off = off;
        self
    }

    /// Lets Tab go past it while it is off, for one of many that no press turns on.
    pub(super) fn passed_by(mut self) -> Self {
        self.passed_by = true;
        self
    }

    /// The keyboard never comes here by itself when what it was on is gone. For a press that
    /// tells somebody something: the same key twice would tell the next one, too.
    pub fn only_by_choice(mut self) -> Self {
        self.only_by_choice = true;
        self
    }

    pub fn on_press(
        mut self,
        press: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    ) -> Self {
        self.press = Some(Box::new(press));
        self
    }

    /// Asks before every press whether it counts. Say it last.
    pub fn only_if(mut self, counts: impl Fn(&mut Window, &mut App) -> bool + 'static) -> Self {
        self.press = self.press.map(|press| -> Press {
            Box::new(move |event, window, cx| {
                if counts(window, cx) {
                    press(event, window, cx);
                }
            })
        });
        self
    }
}

impl RenderOnce for Button {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let role = match (self.size, self.kind) {
            (ControlSize::Small, _) => TextRole::Detail,
            (ControlSize::Medium, _) => TextRole::Label,
            (ControlSize::Large, _) => TextRole::BigLabel,
            (ControlSize::Tall, _) => TextRole::CardTitle,
        };
        let button = div()
            .id(self.id)
            .flex()
            .flex_none()
            .items_center()
            .justify_center()
            .spaced(ITEM_GAP)
            .control_height(self.size)
            .pad_x(CONTROL_PADDING_X)
            .corner(Radius::Control)
            .text_role(role)
            .whitespace_nowrap();
        let button = if self.wide { button.w_full() } else { button };
        let chosen = self.chosen == Some(true);
        let button = match self.kind {
            ButtonKind::Bare | ButtonKind::Quiet | ButtonKind::Plain if chosen => button
                .chosen(ui)
                .hairline(ui.color(CHOSEN_EDGE))
                .ink(Ink::Primary, ui),
            ButtonKind::Bare => button
                .hairline(gpui::transparent_black())
                .ink(Ink::Muted, ui)
                .hover(|style| style.bg(ui.color(CONTROL_HOVER)).ink(Ink::Primary, ui)),
            ButtonKind::Quiet => button
                .bg(ui.color(CONTROL_FILL))
                // Holds the border's place, so choosing it moves nothing.
                .hairline(gpui::transparent_black())
                .ink(Ink::Muted, ui)
                .hover(|style| style.bg(ui.color(CONTROL_HOVER)).ink(Ink::Primary, ui)),
            ButtonKind::Plain => button
                .bg(ui.color(CONTROL_FILL))
                .hairline(ui.color(GLASS_CARD.border))
                .ink(Ink::Primary, ui)
                .hover(|style| style.bg(ui.color(CONTROL_HOVER))),
            ButtonKind::Confirm => button
                .chip_plain(Ink::Primary, ui)
                .hover(|style| style.bg(ui.color(CONTROL_HOVER))),
            ButtonKind::Join => button
                .chip_tone(ACCESS_PUBLIC, ui)
                .hover(|style| style.border_color(ui.color(ACCESS_PUBLIC.hue))),
            ButtonKind::Danger => button
                .chip_tone(FEEDBACK_ERROR, ui)
                .hover(|style| style.border_color(ui.color(FEEDBACK_ERROR.hue))),
        };
        let button = button
            .children(self.icon.map(icon))
            .children(self.dot.map(dot))
            .child(written(self.label.clone()));
        let button = says_state(button, self.chosen);
        let name = self.name.unwrap_or(self.label);
        match self.press {
            _ if self.off && self.passed_by => button
                .role(Role::Button)
                .aria_label(name)
                .aria_disabled(true)
                .faded()
                .into_any_element(),
            _ if self.off => turned_off(button, name, ui)
                .only_by_choice(self.only_by_choice)
                .into_any_element(),
            Some(press) => pressable(button, name, press, ui)
                .only_by_choice(self.only_by_choice)
                .into_any_element(),
            None => {
                let button = button.role(Role::Button).aria_label(name);
                button.into_any_element()
            }
        }
    }
}

/// A page's entry in the sidebar.
pub fn nav_item(id: impl Into<ElementId>, icon: Icon, label: impl Into<SharedString>) -> NavItem {
    NavItem {
        id: id.into(),
        icon,
        label: label.into(),
        count: 0,
        chosen: false,
        press: None,
        order: None,
    }
}

#[derive(IntoElement)]
pub struct NavItem {
    id: ElementId,
    icon: Icon,
    label: SharedString,
    count: usize,
    chosen: bool,
    press: Option<Press>,
    order: Option<(Order, usize)>,
}

impl NavItem {
    /// Lets the user move it, while they arrange the sidebar.
    pub fn movable(mut self, order: &Order, index: usize) -> Self {
        self.order = Some((order.clone(), index));
        self
    }

    /// How many new things wait on the page. None at 0.
    pub fn count(mut self, count: usize) -> Self {
        self.count = count;
        self
    }

    /// Marks the page that is open.
    pub fn chosen(mut self, chosen: bool) -> Self {
        self.chosen = chosen;
        self
    }

    pub fn on_press(
        mut self,
        press: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    ) -> Self {
        self.press = Some(Box::new(press));
        self
    }
}

impl RenderOnce for NavItem {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let waiting = (self.count > 0).then(|| labels::fill(ui.say(labels::NEW), self.count));
        let name = spoken(
            [Some(self.label.as_ref()), waiting.as_deref()]
                .into_iter()
                .flatten(),
        );
        let item = div()
            .id(self.id)
            .flex()
            .items_center()
            .spaced(ROW_PADDING_X)
            .control_height(ControlSize::Tall)
            .pad_x(CONTROL_PADDING_X)
            .corner(Radius::Control)
            .text_role(TextRole::CardTitle)
            .whitespace_nowrap();
        let item = if self.chosen {
            item.chosen(ui)
                .hairline(ui.color(CHOSEN_EDGE))
                .ink(Ink::Primary, ui)
                .lifted(Depth::Chip, Radius::Control)
        } else {
            item.hairline(gpui::transparent_black())
                .ink(Ink::Muted, ui)
                .hover(|style| style.bg(ui.color(CONTROL_FILL)).ink(Ink::Primary, ui))
        };
        let count = (self.count > 0).then(|| count_chip(self.count));
        let item = item
            .child(icon(self.icon).sized(IconSize::Large))
            .child(div().flex_1().truncate().child(written(self.label.clone())))
            .children(count);
        let item = match &self.order {
            Some((order, index)) => {
                let item = item.child(icon(Icon::Grip));
                order.keys(order.drags(item, *index, &self.label, ui), *index)
            }
            None => item,
        };
        let item = match self.press {
            // The page beside it is what it shows, as with any other tab.
            Some(press) => {
                let item = item.aria_selected(self.chosen);
                pressable_as(Role::Tab, item, name, press, ui).into_any_element()
            }
            None => item.into_any_element(),
        };
        // The line at the sidebar's edge, in the colors of what is shown.
        let spine = self.chosen.then(|| {
            div()
                .absolute()
                .top_0()
                .bottom_0()
                .left(-PANEL_PADDING.pixels())
                .flex()
                .items_center()
                .child(div().set_size(SPINE).corner(Radius::Full).platform_blend(
                    ui.shown_ends(),
                    100,
                    ui,
                ))
        });
        div().relative().child(item).children(spine)
    }
}

/// How many: a small round chip.
pub fn count_chip(count: usize) -> CountChip {
    CountChip { count }
}

#[derive(IntoElement)]
pub struct CountChip {
    count: usize,
}

impl RenderOnce for CountChip {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        div()
            .flex()
            .flex_none()
            .items_center()
            .justify_center()
            .h(px(SMALL_PILL_HEIGHT))
            .min_w(px(SMALL_PILL_HEIGHT))
            .pad_x(CHIP_GAP)
            .corner(Radius::Full)
            .text_role(TextRole::Label)
            .chip_plain(Ink::Primary, ui)
            .lifted(Depth::Chip, Radius::Full)
            .child(written(self.count.to_string()))
    }
}

/// A round button that is only an icon. `label` says what it does, for whoever
/// rests the pointer on it or cannot see it.
pub fn round_button(
    id: impl Into<ElementId>,
    icon: Icon,
    label: impl Into<SharedString>,
) -> RoundButton {
    RoundButton {
        id: id.into(),
        icon,
        label: label.into(),
        name: None,
        size: RoundSize::Medium,
        bare: false,
        chosen: None,
        off: false,
        opened: None,
        place: None,
        press: None,
    }
}

/// Closes a drawer, a sheet or a popup. Square, like the corner it is in, and
/// only a sign until the pointer rests on it.
pub fn close_button(id: impl Into<ElementId>, ui: &Ui) -> RoundButton {
    RoundButton {
        bare: true,
        ..round_button(id, Icon::Close, ui.say(labels::CLOSE))
    }
}

/// The star that marks a favorite.
pub fn star_button(
    id: impl Into<ElementId>,
    starred: bool,
    label: impl Into<SharedString>,
) -> RoundButton {
    let icon = if starred {
        Icon::StarFilled
    } else {
        Icon::Star
    };
    round_button(id, icon, label).chosen(starred)
}

#[derive(IntoElement)]
pub struct RoundButton {
    id: ElementId,
    icon: Icon,
    label: SharedString,
    name: Option<SharedString>,
    size: RoundSize,
    bare: bool,
    chosen: Option<bool>,
    off: bool,
    /// Whether what it opens is open, for a button that opens something beside it.
    opened: Option<bool>,
    place: Option<ButtonPlace>,
    press: Option<Press>,
}

impl RoundButton {
    /// Read aloud in the place of its label, when that says too little alone.
    pub(super) fn named(mut self, name: impl Into<SharedString>) -> Self {
        self.name = Some(name.into());
        self
    }

    pub fn sized(mut self, size: RoundSize) -> Self {
        self.size = size;
        self
    }

    /// It is on, such as Do not disturb.
    pub fn chosen(mut self, chosen: bool) -> Self {
        self.chosen = Some(chosen);
        self
    }

    /// Cannot be pressed right now, such as at the end of what it steps through.
    pub fn off(mut self, off: bool) -> Self {
        self.off = off;
        self
    }

    /// Writes down where it is, for a [`menu_under`](super::menu_under) it.
    pub fn at(mut self, place: &ButtonPlace) -> Self {
        self.place = Some(place.clone());
        self
    }

    /// Says whether the menu it opens is open, for whoever cannot see it.
    pub fn opens_menu(mut self, is_open: bool) -> Self {
        self.opened = Some(is_open);
        self
    }

    pub fn on_press(
        mut self,
        press: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    ) -> Self {
        self.press = Some(Box::new(press));
        self
    }
}

impl RenderOnce for RoundButton {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let icon_size = match self.size {
            RoundSize::Small => IconSize::Tiny,
            RoundSize::Medium => IconSize::Small,
            RoundSize::Large => IconSize::Large,
        };
        let button = div()
            .id(self.id)
            .flex()
            .items_center()
            .justify_center()
            .round_size(self.size);
        let button = match self.size {
            _ if self.bare => button.corner(Radius::Chip).ink(Ink::Muted, ui),
            RoundSize::Small => button
                .corner(Radius::Full)
                .bg(ui.color(CONTROL_FILL))
                .ink(Ink::Primary, ui),
            // Lies in the sidebar.
            RoundSize::Large => button
                .corner(Radius::Full)
                .bg(ui.color(CONTROL_FILL))
                .hairline(ui.color(GLASS_CARD.border))
                .ink(Ink::Muted, ui),
            // A small piece of glass on a panel.
            RoundSize::Medium => button
                .corner(Radius::Full)
                .chip_plain(Ink::Muted, ui)
                .lifted(Depth::Chip, Radius::Full),
        };
        let button = match self.opened {
            Some(is_open) => button.aria_expanded(is_open),
            None => button,
        };
        let button = match self.place {
            Some(place) => button.on_prepaint(move |button, window, cx| {
                if place.0.replace(button.bounds) != button.bounds {
                    // The menu under it was drawn for where it was.
                    window.defer(cx, |window, _| window.refresh());
                }
            }),
            None => button,
        };
        // A filled star is gold. Anything else that is on is bright.
        let button = if self.icon == Icon::StarFilled {
            button.text_color(ui.color(FAVORITE))
        } else if self.chosen == Some(true) {
            button.ink(Ink::Primary, ui)
        } else {
            button
        };
        let tip = self.label.clone();
        let button = if self.off {
            button
        } else {
            button.hover(|style| style.bg(ui.color(CONTROL_HOVER)))
        };
        // What opens a menu is no switch, and its name says how things are.
        let state = self.chosen.filter(|_| self.opened.is_none());
        let button = says_state(button, state)
            .tooltip(move |_, cx| tip_view(tip.clone(), cx))
            .child(match self.size {
                RoundSize::Small => icon(self.icon).sized(icon_size).bold(),
                RoundSize::Medium | RoundSize::Large => icon(self.icon).sized(icon_size),
            });
        let name = self.name.unwrap_or(self.label);
        match self.press {
            _ if self.off => turned_off(button, name, ui).into_any_element(),
            Some(press) => pressable(button, name, press, ui).into_any_element(),
            None => button.into_any_element(),
        }
    }
}

/// The few words that appear beside the pointer.
struct Tip {
    words: SharedString,
}

pub(super) fn tip_view(words: SharedString, cx: &mut App) -> AnyView {
    cx.new(|_| Tip { words }).into()
}

impl Render for Tip {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        // A name that is not cut has nothing more to say.
        if self.words.is_empty() {
            return Empty.into_any_element();
        }
        let ui = cx.global::<Ui>();
        div()
            .id("tip")
            .role(Role::Tooltip)
            .aria_label(self.words.clone())
            .pane(Glass::Modal, Radius::Chip, ui)
            .pad_x(CONTROL_PADDING_X)
            .pad_y(CHIP_GAP)
            .text_role(TextRole::Detail)
            .ink(Ink::Primary, ui)
            .child(written(self.words.clone()))
            .into_any_element()
    }
}

/// Picks one of a few: tabs, a setting, a filter. The highlight slides to the
/// picked one. Left and right move it from the keyboard.
///
/// ```ignore
/// segmented("theme", [(Theme::Dark, "Dark"), (Theme::Light, "Light")], &theme, pick)
/// ```
pub fn segmented<T: PartialEq + 'static>(
    id: impl Into<ElementId>,
    options: impl IntoIterator<Item = (T, impl Into<SharedString>)>,
    chosen: &T,
    on_pick: impl Fn(&T, &mut Window, &mut App) + 'static,
) -> Segmented {
    let (values, labels): (Vec<T>, Vec<SharedString>) = options
        .into_iter()
        .map(|(value, label)| (value, label.into()))
        .unzip();
    Segmented {
        id: id.into(),
        label: None,
        chosen: values.iter().position(|value| value == chosen),
        options: labels.into_iter().map(|label| (label, None)).collect(),
        filter: false,
        pick: Rc::new(move |index, window, cx| {
            if let Some(value) = values.get(index) {
                on_pick(value, window, cx);
            }
        }),
    }
}

/// On or Off. The same piece as any other choice.
pub fn on_off(
    id: impl Into<ElementId>,
    on: bool,
    ui: &Ui,
    on_pick: impl Fn(&bool, &mut Window, &mut App) + 'static,
) -> Segmented {
    let options = [(true, ui.say(labels::ON)), (false, ui.say(labels::OFF))];
    segmented(id, options, &on, on_pick)
}

#[derive(IntoElement)]
pub struct Segmented {
    id: ElementId,
    label: Option<SharedString>,
    chosen: Option<usize>,
    /// The words, and the platform whose color they are in.
    options: Vec<(SharedString, Option<Platform>)>,
    /// The bigger words of the filter at the top of a page.
    filter: bool,
    pick: Pick<usize>,
}

impl Segmented {
    /// What is being picked, for whoever cannot see it.
    pub fn label(mut self, label: impl Into<SharedString>) -> Self {
        self.label = Some(label.into());
        self
    }
}

/// Where the highlight is, and where it comes from.
#[derive(Default)]
struct Slide {
    /// Each option's left edge and width.
    spots: Vec<(Pixels, Pixels)>,
    at: Option<usize>,
    from: Option<usize>,
    moves: usize,
}

impl RenderOnce for Segmented {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let slide = window.use_keyed_state((self.id.clone(), "slide"), cx, |_, _| Slide::default());
        slide.update(cx, |slide, _| {
            if slide.at != self.chosen {
                slide.from = slide.at;
                slide.at = self.chosen;
                slide.moves += 1;
            }
        });
        // The keyboard stays on the whole of it. Screen readers say the one that is picked.
        let focus = stop_focus(self.id.clone(), window, cx);
        let has_keyboard = focus.is_focused(window);
        let ui = cx.global::<Ui>();
        let bubble = {
            let slide = slide.read(cx);
            let spot = |index: Option<usize>| slide.spots.get(index?).copied();
            spot(slide.from).zip(spot(slide.at)).map(|(from, to)| {
                div()
                    .absolute()
                    .top_0()
                    .bottom_0()
                    .corner(Radius::Full)
                    .chosen(ui)
                    .lifted(Depth::Chip, Radius::Full)
                    .with_animation(
                        ("bubble", slide.moves),
                        Motion::Smooth.once(),
                        move |bubble, along| {
                            bubble
                                .left(from.0 + (to.0 - from.0) * along)
                                .w(from.1 + (to.1 - from.1) * along)
                        },
                    )
            })
        };
        let sliding = bubble.is_some();
        let count = self.options.len();
        let options = self
            .options
            .into_iter()
            .enumerate()
            .map(|(index, (label, platform))| {
                let chosen = self.chosen == Some(index);
                let ink = if chosen { Ink::Primary } else { Ink::Muted };
                let option = div()
                    .id(index)
                    .role(Role::RadioButton)
                    .aria_label(label.clone())
                    .aria_toggled(chosen.into())
                    // It counts from 0 for the computer.
                    .aria_position_in_set(index)
                    .when(chosen && has_keyboard, |it| it.aria_active_descendant())
                    .relative()
                    .flex()
                    .flex_1()
                    .items_center()
                    .justify_center()
                    .h(px(TAB_OPTION_HEIGHT))
                    .pad_x(CONTROL_PADDING_X)
                    .corner(Radius::Full)
                    .text_role(TextRole::Label)
                    .whitespace_nowrap()
                    .cursor_pointer()
                    .ink(ink, ui);
                let option = if self.filter {
                    option.text_role(TextRole::FilterLabel)
                } else {
                    option
                };
                let option = match platform {
                    Some(platform) if chosen => option.platform_word(platform, WordOn::Bubble, ui),
                    Some(platform) => option.platform_word(platform, WordOn::Track, ui),
                    None => option.hover(|style| style.ink(Ink::Primary, ui)),
                };
                let option = if chosen && !sliding {
                    option.chosen(ui).lifted(Depth::Chip, Radius::Full)
                } else {
                    option
                };
                let (pick, by_pointer) = (self.pick.clone(), self.pick.clone());
                let option = option.child(written(label)).on_click(move |_, window, cx| {
                    cx.stop_propagation();
                    by_pointer(index, window, cx);
                });
                hears_press(option, &focus, move |window, cx| pick(index, window, cx))
            });
        let options = div()
            .relative()
            .flex()
            .w_full()
            .spaced(CHIP_GAP)
            .on_children_prepainted(move |bounds, _, cx| {
                let Some(start) = bounds.first().map(|first| first.left()) else {
                    return;
                };
                slide.update(cx, |slide, _| {
                    slide.spots = bounds
                        .iter()
                        .map(|option| (option.left() - start, option.size.width))
                        .collect();
                });
            })
            .children(options);

        let track = div()
            .id(self.id)
            .role(Role::RadioGroup)
            .aria_size_of_set(count)
            .flex_none()
            .pane(Glass::LitCard, Radius::Full, ui)
            .pad(TRACK_PADDING)
            .focus_visible(|style| style.focus_ring(ui))
            .child(div().relative().children(bubble).child(options));
        let track = match self.label {
            Some(label) => track.aria_label(label),
            None => track,
        };
        let (at, pick) = (self.chosen.unwrap_or(0), self.pick);
        let track = track.on_key_down(move |event: &KeyDownEvent, window, cx| {
            let next = match event.keystroke.key.as_str() {
                "left" | "up" => at + count - 1,
                "right" | "down" => at + 1,
                _ => return,
            };
            cx.stop_propagation();
            pick(next % count.max(1), window, cx);
        });
        in_sight(track.track_focus(&focus), focus, window)
    }
}

/// Which platforms to show things from, for the top of a page. It shows what
/// [`Ui::only`] says, and disappears while only one platform is on.
pub fn platform_filter(
    on_pick: impl Fn(Option<Platform>, &mut Window, &mut App) + 'static,
) -> PlatformFilter {
    PlatformFilter(Rc::new(on_pick))
}

type Filter = Rc<dyn Fn(Option<Platform>, &mut Window, &mut App)>;

#[derive(IntoElement)]
pub struct PlatformFilter(Filter);

impl RenderOnce for PlatformFilter {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        if ui.platforms.is_mono() {
            return Empty.into_any_element();
        }
        // "All" mixes the platforms, so it sits between them.
        let mut choices: Vec<_> = ui.platforms.iter().map(Some).collect();
        choices.insert(choices.len().div_ceil(2), None);
        let options: Vec<_> = choices
            .iter()
            .map(|choice| {
                let label = choice.map_or(ui.say(labels::ALL_PLATFORMS), |platform| {
                    platform.info().acronym
                });
                (*choice, label)
            })
            .collect();
        let pick = self.0;
        let on_pick = move |only: &Option<Platform>, window: &mut Window, cx: &mut App| {
            pick(*only, window, cx);
        };
        let mut filter = segmented("platform-filter", options, &ui.only, on_pick)
            .label(ui.say(labels::PLATFORM_FILTER));
        for (option, platform) in filter.options.iter_mut().zip(choices) {
            option.1 = platform;
        }
        filter.filter = true;
        filter.into_any_element()
    }
}

/// A number with − and +, from `least` to `most`.
pub fn stepper(
    id: impl Into<ElementId>,
    label: impl Into<SharedString>,
    value: u32,
    (least, most): (u32, u32),
    on_change: impl Fn(u32, &mut Window, &mut App) + 'static,
) -> Stepper {
    Stepper {
        id: id.into(),
        label: label.into(),
        words: None,
        names: (labels::LESS, labels::MORE),
        value,
        least,
        most,
        step: 1,
        change: Rc::new(on_change),
    }
}

#[derive(IntoElement)]
pub struct Stepper {
    id: ElementId,
    label: SharedString,
    words: Option<SharedString>,
    names: (Words, Words),
    value: u32,
    least: u32,
    most: u32,
    step: u32,
    change: Pick<u32>,
}

impl Stepper {
    /// It stops only at numbers that this one goes into, and at both ends.
    pub fn by(mut self, step: u32) -> Self {
        self.step = step.max(1);
        self
    }

    /// Where − and + go. `None` when that is no way.
    fn beside(&self) -> (Option<u32>, Option<u32>) {
        let (value, step) = (self.value, self.step);
        let less = (value.saturating_sub(1) / step * step).max(self.least);
        let more = (value / step * step).saturating_add(step).min(self.most);
        (
            (less < value).then_some(less),
            (value < more).then_some(more),
        )
    }

    /// Shows these words in the number's place. `names` say what its two buttons do.
    pub fn says(mut self, words: impl Into<SharedString>, names: (Words, Words)) -> Self {
        self.words = Some(words.into());
        self.names = names;
        self
    }
}

impl RenderOnce for Stepper {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        // The keyboard stays on the button, so a screen reader says the new number by itself.
        // It does not say the one that is there when the page opens.
        let first = (self.value, false);
        let shown = window.use_keyed_state((self.id.clone(), "shown"), cx, |_, _| first);
        let is_changed = shown.update(cx, |(first, is_changed), _| {
            *is_changed |= *first != self.value;
            *is_changed
        });
        let ui = cx.global::<Ui>();
        let step = |name: &'static str, icon: Icon, label: &'static str, next: Option<u32>| {
            let whole = labels::fill(ui.say(labels::DOES_WITH), label);
            let step = round_button(name, icon, label)
                .named(labels::fill(&whole, &self.label))
                .sized(RoundSize::Small);
            match next {
                Some(next) => {
                    let change = self.change.clone();
                    step.on_press(move |_, window, cx| change(next, window, cx))
                }
                None => step.off(true),
            }
        };
        let (less, more) = self.beside();
        let less = step("less", Icon::Minus, ui.say(self.names.0), less);
        let more = step("more", Icon::Plus, ui.say(self.names.1), more);
        let (value, width) = match self.words {
            Some(words) => (words, STEPPER_WORDS_WIDTH),
            None => (self.value.to_string().into(), STEPPER_VALUE_WIDTH),
        };
        div()
            .id(self.id)
            .role(Role::SpinButton)
            .aria_label(self.label)
            .aria_numeric_value(f64::from(self.value))
            .flex()
            .flex_none()
            .items_center()
            .pane(Glass::LitCard, Radius::Full, ui)
            .pad(TRACK_PADDING)
            .child(less)
            .child(
                div()
                    .id("shown")
                    .role(Role::Label)
                    .aria_value(value.clone())
                    .when(is_changed, |shown| shown.aria_live(Live::Polite))
                    .min_w(px(width))
                    .flex()
                    .justify_center()
                    .text_role(TextRole::Label)
                    .child(written(value)),
            )
            .child(more)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_stepper_goes_to_full_numbers_and_to_its_ends() {
        let beside = |value, step| {
            let stepper = stepper("number", "Number", value, (2, 12), |_, _, _| {});
            stepper.by(step).beside()
        };
        assert_eq!(beside(6, 1), (Some(5), Some(7)));
        assert_eq!(beside(6, 5), (Some(5), Some(10)));
        assert_eq!(beside(10, 5), (Some(5), Some(12)));
        assert_eq!(beside(12, 5), (Some(10), None));
        assert_eq!(beside(5, 5), (Some(2), Some(10)));
        assert_eq!(beside(2, 5), (None, Some(5)));
    }
}
