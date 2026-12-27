//! A few steps one after another, such as the first start: a card in the middle of the
//! window, how far the user is, and what the choices look like.

use std::rc::Rc;

use gpui::{
    AnimationExt, AnyElement, App, Div, InteractiveElement, IntoElement, KeyDownEvent,
    ParentElement, Pixels, RenderOnce, Role, SharedString, StatefulInteractiveElement, Styled,
    Window, div, prelude::FluentBuilder, px, relative,
};

use crate::{
    Mode, Ui,
    frost::holds_glass,
    style::{Pane, TokenStyle},
    tokens::*,
};

use super::{
    Button, Icon, icon,
    keyboard::{in_sight, stop_focus},
    line,
    places::holds_keyboard,
    pressable,
    reader::{hears_press, said},
    scroll_area, written,
};

/// Does something with the one at this place.
type Pick = Rc<dyn Fn(usize, &mut Window, &mut App)>;

/// The one card in an [`app_window`](super::app_window) that has nothing else in it.
/// `id` is the step's own, so that each one starts at its top. What is put in it
/// scrolls; [`StepCard::head`] and the buttons stay.
pub fn step_card(id: &'static str, name: impl Into<SharedString>) -> StepCard {
    StepCard {
        id,
        name: name.into(),
        head: None,
        in_the_middle: false,
        before: Vec::new(),
        after: Vec::new(),
        children: Vec::new(),
    }
}

/// How wide a step is inside.
pub(super) fn step_room() -> Pixels {
    px(STEP_CARD.0 - 2.0 * BORDER) - DIALOG_PADDING.pixels() * 2.0
}

#[derive(IntoElement)]
pub struct StepCard {
    id: &'static str,
    name: SharedString,
    head: Option<AnyElement>,
    in_the_middle: bool,
    before: Vec<Button>,
    after: Vec<Button>,
    children: Vec<AnyElement>,
}

impl StepCard {
    /// Goes over the step, such as [`steps`].
    pub fn head(mut self, head: impl IntoElement) -> Self {
        self.head = Some(head.into_any_element());
        self
    }

    /// Puts what is in it in the middle, for a step that is only a few words.
    pub fn in_the_middle(mut self) -> Self {
        self.in_the_middle = true;
        self
    }

    /// Buttons at the left end of the bottom, and at the right end.
    pub fn at_start(mut self, button: Option<Button>) -> Self {
        self.before.extend(button);
        self
    }

    pub fn at_end(mut self, button: Option<Button>) -> Self {
        self.after.extend(button);
        self
    }
}

impl ParentElement for StepCard {
    fn extend(&mut self, elements: impl IntoIterator<Item = AnyElement>) {
        self.children.extend(elements);
    }
}

impl RenderOnce for StepCard {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let card = holds_keyboard(div().id("steps"), window, cx);
        let ui = cx.global::<Ui>();
        let (width, height) = STEP_CARD;
        let room = window.viewport_size().height - WINDOW_PADDING.pixels() * 2.0;
        let height = px(height).min(room);
        // The scroll bar has its own room beside this.
        let right = DIALOG_PADDING.pixels() - px(SCROLLBAR_WIDTH);
        let content = div()
            .flex()
            .flex_col()
            .spaced(PART_GAP)
            .pl(DIALOG_PADDING.pixels())
            .pr(right)
            .children(self.children);
        let content = if self.in_the_middle {
            // Pushed down by what is left over, so a small window still scrolls.
            content.min_h_full().justify_center()
        } else {
            content.pb(PART_GAP.pixels())
        };
        let content = content.with_animation(self.id, Motion::Smooth.once(), |content, along| {
            content.appearing(along)
        });
        let buttons = |buttons: Vec<Button>| div().flex().spaced(ITEM_GAP).children(buttons);
        let foot = div()
            .flex()
            .justify_between()
            .pad(PANEL_PADDING)
            .child(buttons(self.before))
            .child(buttons(self.after));
        let card = card
            .role(Role::Group)
            .aria_label(self.name)
            .w(px(width))
            .h(height)
            .flex()
            .flex_col()
            .pane(Glass::Frame, Radius::Panel, ui)
            .children(self.head.map(|head| {
                div()
                    .flex_none()
                    .pad_x(DIALOG_PADDING)
                    .pt(DIALOG_PADDING.pixels())
                    .pb(PANEL_PADDING.pixels())
                    .child(head)
            }))
            .child(
                div()
                    .flex_1()
                    .min_h_0()
                    .child(scroll_area(self.id).child(content)),
            )
            .child(div().flex_none().child(line()).child(foot));
        div()
            .size_full()
            .flex()
            .items_center()
            .justify_center()
            .child(holds_glass(card))
    }
}

/// How far the user is: a bar for every step with its name. `says` is that in words.
/// The ones that are done lead back; each brings its name and what a screen reader
/// says once it is done.
pub fn steps(
    says: impl Into<SharedString>,
    names: impl IntoIterator<Item = (impl Into<SharedString>, impl Into<SharedString>)>,
    current: usize,
    on_back: impl Fn(usize, &mut Window, &mut App) + 'static,
) -> Steps {
    let names = names.into_iter();
    Steps {
        says: says.into(),
        names: names
            .map(|(name, done)| (name.into(), done.into()))
            .collect(),
        current,
        back: Rc::new(on_back),
    }
}

#[derive(IntoElement)]
pub struct Steps {
    says: SharedString,
    names: Vec<(SharedString, SharedString)>,
    current: usize,
    back: Pick,
}

impl RenderOnce for Steps {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let names = self.names.into_iter().enumerate();
        let names = names.map(|(index, (name, done))| {
            let is_done = index < self.current;
            let ink = match index.cmp(&self.current) {
                std::cmp::Ordering::Less => Ink::Muted,
                std::cmp::Ordering::Equal => Ink::Primary,
                std::cmp::Ordering::Greater => Ink::FaintOnFrame,
            };
            let bar = div().h(px(STEP_BAR_HEIGHT)).corner(Radius::Full);
            let bar = if index > self.current {
                bar.bg(ui.color(LINE))
            } else {
                bar.bg(ui.color(ink.color()))
            };
            let words = div()
                .flex()
                .items_center()
                .spaced(CHIP_GAP)
                .text_role(TextRole::Label)
                .children(is_done.then(|| icon(Icon::Check).sized(IconSize::Tiny)))
                .child(said(name));
            let step = div()
                .id(("step", index))
                .flex_1()
                .min_w_0()
                .flex()
                .flex_col()
                .spaced(CHIP_GAP)
                .corner(Radius::Chip)
                .ink(ink, ui)
                .child(bar)
                .child(words);
            if is_done {
                let back = self.back.clone();
                let press = move |_: &_, window: &mut Window, cx: &mut App| back(index, window, cx);
                let step = step.hover(|style| style.ink(Ink::Primary, ui));
                pressable(step, done, Box::new(press), ui).into_any_element()
            } else {
                step.into_any_element()
            }
        });
        div()
            .flex()
            .flex_col()
            .spaced(ITEM_GAP)
            .child(
                div()
                    .text_role(TextRole::SectionHeader)
                    .ink(Ink::Muted, ui)
                    .child(said(self.says)),
            )
            .child(div().flex().spaced(ITEM_GAP).children(names))
    }
}

/// What a step is about, with a line under it.
pub fn step_title(title: impl Into<SharedString>, detail: impl Into<SharedString>) -> StepTitle {
    StepTitle {
        title: title.into(),
        detail: detail.into(),
        in_the_middle: false,
    }
}

#[derive(IntoElement)]
pub struct StepTitle {
    title: SharedString,
    detail: SharedString,
    in_the_middle: bool,
}

impl StepTitle {
    /// For a [`StepCard::in_the_middle`].
    pub fn in_the_middle(mut self) -> Self {
        self.in_the_middle = true;
        self
    }
}

const STEP_TITLE: &str = "step-title";

impl RenderOnce for StepTitle {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        // Each step has one of its own. When it comes, the keyboard goes to it, so a screen
        // reader says where the user is now. A window that opens has no keyboard yet.
        let focus = window.use_keyed_state(STEP_TITLE, cx, |window, cx| {
            let focus = cx.focus_handle();
            if window.focused(cx).is_some() {
                window.focus(&focus, cx);
            }
            focus
        });
        let focus = focus.read(cx).clone();
        let ui = cx.global::<Ui>();
        let words = div()
            .id(STEP_TITLE)
            .role(Role::Heading)
            .aria_level(1)
            .aria_label(self.title.clone())
            // No ring: nothing here can be pressed, and Tab goes on from it.
            .track_focus(&focus)
            .flex()
            .flex_col()
            .spaced(CHIP_GAP)
            .child(
                div()
                    .text_role(TextRole::PageTitle)
                    .child(written(self.title)),
            )
            .child(
                div()
                    .text_role(TextRole::Sentence)
                    .ink(Ink::Muted, ui)
                    .child(said(self.detail)),
            );
        if self.in_the_middle {
            words.items_center().text_center()
        } else {
            words
        }
    }
}

/// What a small picture of VRX looks like.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Looks {
    Only(Mode),
    /// Dark on the left, light on the right.
    Both,
}

/// One of a few looks, each with a small picture of VRX in it. Left and right move it
/// from the keyboard.
pub fn look_choices<T: PartialEq + 'static>(
    label: impl Into<SharedString>,
    choices: impl IntoIterator<Item = (T, Looks, impl Into<SharedString>)>,
    chosen: &T,
    on_pick: impl Fn(&T, &mut Window, &mut App) + 'static,
) -> LookChoices {
    let choices = choices.into_iter();
    let (values, choices): (Vec<T>, Vec<_>) = choices
        .map(|(value, looks, name)| (value, (looks, name.into())))
        .unzip();
    LookChoices {
        label: label.into(),
        chosen: values.iter().position(|value| value == chosen),
        choices,
        pick: Rc::new(move |index, window, cx| {
            if let Some(value) = values.get(index) {
                on_pick(value, window, cx);
            }
        }),
    }
}

const LOOKS: &str = "looks";

#[derive(IntoElement)]
pub struct LookChoices {
    label: SharedString,
    choices: Vec<(Looks, SharedString)>,
    chosen: Option<usize>,
    pick: Pick,
}

/// VRX in one look, as a few boxes. Its colors are those of the look it stands for,
/// not of the one that shows.
fn small_picture(mode: Mode, ui: &Ui, has_sidebar: bool) -> Div {
    let pane = || div().small_pane(mode);
    let rows = (0..3).map(|_| pane().flex_1());
    div()
        .flex_1()
        .flex()
        .spaced(CHIP_GAP)
        .pad(CHIP_GAP)
        .corner(Radius::Chip)
        .platform_canvas(mode, ui)
        .children(has_sidebar.then(|| pane().w(relative(LOOK_SIDEBAR))))
        .child(
            div()
                .flex_1()
                .flex()
                .flex_col()
                .spaced(CHIP_GAP)
                .children(rows),
        )
}

impl RenderOnce for LookChoices {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let focus = stop_focus(LOOKS, window, cx);
        let has_keyboard = focus.is_focused(window);
        let shows_keyboard = has_keyboard && window.last_input_was_keyboard();
        let ui = cx.global::<Ui>();
        let count = self.choices.len();
        let choices = self.choices.into_iter().enumerate();
        let choices = choices.map(|(index, (looks, name))| {
            let chosen = self.chosen == Some(index);
            let picture = div().flex().spaced(CHIP_GAP).h(px(LOOK_PICTURE_HEIGHT));
            let picture = match looks {
                Looks::Only(mode) => picture.child(small_picture(mode, ui, true)),
                Looks::Both => picture
                    .child(small_picture(Mode::Dark, ui, true))
                    .child(small_picture(Mode::Light, ui, false)),
            };
            // The filled dot marks the picked one, so that no color has to.
            let mark = div()
                .icon_size(IconSize::Small)
                .flex()
                .items_center()
                .justify_center()
                .corner(Radius::Full)
                .hairline(ui.color(if chosen { INK_PRIMARY } else { INK_FAINT }))
                .children(chosen.then(|| {
                    div()
                        .set_size((DOT, DOT))
                        .corner(Radius::Full)
                        .bg(ui.color(INK_PRIMARY))
                }));
            let ink = if chosen { Ink::Primary } else { Ink::Muted };
            let (pick, by_pointer) = (self.pick.clone(), self.pick.clone());
            let choice = div()
                .id(("look", index))
                .role(Role::RadioButton)
                .aria_label(name.clone())
                .aria_toggled(chosen.into())
                .aria_position_in_set(index)
                .when(chosen && has_keyboard, |it| it.aria_active_descendant())
                .flex_1()
                .min_w_0()
                .flex()
                .flex_col()
                .pane(Glass::LitCard, Radius::Row, ui)
                .pad(ITEM_GAP)
                .spaced(ITEM_GAP)
                .cursor_pointer()
                .border_color(ui.color(if chosen {
                    INK_PRIMARY
                } else {
                    GLASS_CARD.border
                }))
                .hover(|style| style.border_color(ui.color(ink.color())))
                // The row has the keyboard, but its choices cover all of it.
                .when(shows_keyboard && index == self.chosen.unwrap_or(0), |it| {
                    it.focus_ring(ui)
                })
                .child(picture)
                .child(
                    div()
                        .flex()
                        .items_center()
                        .spaced(ITEM_GAP)
                        .text_role(TextRole::BigLabel)
                        .ink(ink, ui)
                        .child(mark)
                        .child(written(name)),
                )
                .on_click(move |_, window, cx| {
                    cx.stop_propagation();
                    by_pointer(index, window, cx);
                });
            hears_press(choice, &focus, move |window, cx| pick(index, window, cx))
        });
        let (at, pick) = (self.chosen.unwrap_or(0), self.pick.clone());
        let row = div()
            .id(LOOKS)
            .role(Role::RadioGroup)
            .aria_size_of_set(count)
            .aria_label(self.label)
            .flex()
            .flex_none()
            .spaced(ROW_PADDING_X)
            .corner(Radius::Row)
            .children(choices)
            .on_key_down(move |event: &KeyDownEvent, window, cx| {
                let next = match event.keystroke.key.as_str() {
                    "left" | "up" => at + count - 1,
                    "right" | "down" => at + 1,
                    _ => return,
                };
                cx.stop_propagation();
                pick(next % count.max(1), window, cx);
            });
        in_sight(row.track_focus(&focus), focus, window)
    }
}
