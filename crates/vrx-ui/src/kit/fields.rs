//! Places to type. They work with Japanese input.

use std::{cell::RefCell, ops::Range, rc::Rc, time::Duration};

use gpui::{
    App, AppContext, Context, Div, ElementId, Entity, EntityInputHandler, FocusHandle, Focusable,
    InteractiveElement, IntoElement, NavigationDirection, ParentElement, RenderOnce, SharedString,
    StatefulInteractiveElement, Styled, TextBoundary, Window, div, px,
};
use gpui_ce_elements::editable_text::{
    BLINK_INTERVAL_500MS, CaretNotify, EditableTextState, StringStorage, TextChanged,
    UnicodeTextStorage,
    actions::{Copy, Cut, Enter, Redo, Tab, Undo},
    text_area as text_area_element, text_input,
};
use vrx_core::Secret;
use zeroize::Zeroizing;

use crate::{
    Ui, labels,
    style::{Pane, TokenStyle},
    tokens::*,
};

use super::{
    Button, Icon,
    keyboard::{MarkToEnd, MarkToStart, Step, in_sight},
    reader::{hears_focus, hears_press, said, spoken},
    round_button,
    undo::{Moment, Past},
};

/// What is typed in a box. A page keeps one for each of its boxes.
#[derive(Clone)]
pub struct Typed {
    state: Entity<EditableTextState>,
    /// Nothing of a password.
    past: Option<Rc<RefCell<Past>>>,
}

impl Typed {
    pub fn new(text: &str, cx: &mut App) -> Self {
        let past = Rc::new(RefCell::new(Past::new(text)));
        Self {
            past: Some(past),
            ..Self::keep(StringStorage::from(text), cx)
        }
    }

    fn keep(storage: impl UnicodeTextStorage + 'static, cx: &mut App) -> Self {
        let state = cx.new(|cx| EditableTextState::new(storage, cx));
        Self { state, past: None }
    }

    pub fn text(&self, cx: &App) -> String {
        self.state.read(cx).as_str().to_owned()
    }

    pub fn is_empty(&self, cx: &App) -> bool {
        self.state.read(cx).as_str().is_empty()
    }

    pub fn set(&self, text: &str, cx: &mut App) {
        // Undo is to bring back all that was typed right before.
        if let Some(past) = &self.past {
            past.borrow_mut().ends_step();
        }
        self.state.update(cx, |state, cx| state.emplace(text, cx));
    }

    /// Puts something in that is no change by the user, such as what a platform has. Undo
    /// stops there.
    pub fn fill(&self, text: &str, cx: &mut App) {
        self.set(text, cx);
        if let Some(past) = &self.past {
            past.replace(Past::new(text));
        }
    }

    /// Keeps what is in the box for Undo. Not while an input method is at work on a word, as
    /// for Japanese, and then this is `false`.
    fn remember(&self, window: &mut Window, cx: &mut App) -> bool {
        let is_here = self.is_focused(window, cx);
        let (is_unfinished, caret) = self.state.update(cx, |state, cx| {
            // A word that somebody left in the middle stays. The next one would take its
            // place, for GPUI.
            if !is_here {
                state.unmark_text(window, cx);
            }
            let is_unfinished = state.marked_text_range(window, cx).is_some();
            let caret = state.selected_text_range(true, window, cx);
            (is_unfinished, caret.map(|it| it.range).unwrap_or_default())
        });
        if let Some(past) = self.past.as_ref().filter(|_| !is_unfinished) {
            let now = cx.background_executor().now();
            let text = self.state.read(cx).as_str();
            past.borrow_mut().sees(text, caret, now);
        }
        !is_unfinished
    }

    /// Undo or Redo.
    fn take(&self, step: fn(&mut Past) -> Option<Moment>, window: &mut Window, cx: &mut App) {
        let past = self.past.as_ref();
        let past = past.filter(|_| self.remember(window, cx));
        let Some(moment) = past.and_then(|past| step(&mut past.borrow_mut())) else {
            return;
        };
        self.state.update(cx, |state, cx| {
            state.emplace(&moment.text, cx);
            state.set_selected_text_range(moment.caret, window, cx);
        });
    }

    /// Marks from the caret to where its line starts or ends.
    fn mark_to(&self, end: NavigationDirection, cx: &mut App) {
        self.state.update(cx, |state, cx| {
            state.select_linear(end, TextBoundary::HardLine, cx);
        });
    }

    /// Puts the keyboard in the box.
    pub fn focus(&self, window: &mut Window, cx: &mut App) {
        window.focus(&self.handle(cx), cx);
    }

    pub(super) fn handle(&self, cx: &App) -> FocusHandle {
        self.state.focus_handle(cx)
    }

    pub fn is_focused(&self, window: &Window, cx: &App) -> bool {
        self.state.focus_handle(cx).is_focused(window)
    }

    /// How often the caret blinks. Each time draws the whole window, so it stands still while
    /// the user is in another one, such as a game.
    fn caret_blinks(&self, id: ElementId, window: &mut Window, cx: &mut App) -> Duration {
        let is_here = window.is_window_active();
        let was_here = window.use_keyed_state((id, "caret"), cx, |_, _| is_here);
        let before = was_here.update(cx, |was, _| std::mem::replace(was, is_here));
        if is_here && !before && self.is_focused(window, cx) {
            let typed = self.state.clone();
            // GPUI starts it anew only when it hears of something, and after this drawing.
            window.defer(cx, move |_, cx| {
                typed.update(cx, |_, cx| cx.emit(CaretNotify::PauseBlinking));
            });
        }
        if is_here {
            BLINK_INTERVAL_500MS
        } else {
            Duration::ZERO
        }
    }

    /// Runs after every change. Keep what it returns as long as it should run.
    pub fn on_change(
        &self,
        cx: &mut App,
        change: impl Fn(&mut App) + 'static,
    ) -> gpui::Subscription {
        cx.subscribe(&self.state, move |_, _: &TextChanged, cx| change(cx))
    }

    /// Runs when the keyboard leaves the box. Keep what it returns as long as it should
    /// run.
    pub fn on_leave<View: 'static>(
        &self,
        window: &mut Window,
        cx: &mut Context<View>,
        leave: impl Fn(&mut View, &mut App) + 'static,
    ) -> gpui::Subscription {
        let handle = self.handle(cx);
        cx.on_blur(&handle, window, move |view, _, cx| leave(view, cx))
    }

    /// Draws a view again after every change.
    pub fn redraws<View: 'static>(&self, cx: &mut Context<View>) -> gpui::Subscription {
        let view = cx.weak_entity();
        self.on_change(cx, move |cx| {
            // The view may be gone, and then nothing needs drawing.
            view.update(cx, |_, cx| cx.notify()).ok();
        })
    }
}

/// What is typed in a [`password_field`]. Everything but [`Self::secret`] only
/// ever sees marks.
#[derive(Clone)]
pub struct TypedSecret {
    shown: Typed,
    real: Rc<RefCell<Zeroizing<String>>>,
}

impl TypedSecret {
    pub fn new(text: &str, cx: &mut App) -> Self {
        let mut masked = Masked::default();
        masked.replace_range(0..0, text);
        let real = masked.real.clone();
        let shown = Typed::keep(masked, cx);
        Self { shown, real }
    }

    pub fn secret(&self) -> Secret {
        Secret::new(self.real.borrow().as_str())
    }

    pub fn is_empty(&self, cx: &App) -> bool {
        self.shown.is_empty(cx)
    }

    pub fn clear(&self, cx: &mut App) {
        self.shown.set("", cx);
    }

    pub fn focus(&self, window: &mut Window, cx: &mut App) {
        self.shown.focus(window, cx);
    }

    pub fn is_focused(&self, window: &Window, cx: &App) -> bool {
        self.shown.is_focused(window, cx)
    }

    /// Draws a view again after every change.
    pub fn redraws<View: 'static>(&self, cx: &mut Context<View>) -> gpui::Subscription {
        self.shown.redraws(cx)
    }
}

/// Shows a mark for every letter. The box works with places in the text it
/// shows, so each mark is as long as the letter it hides.
#[derive(Default)]
struct Masked {
    real: Rc<RefCell<Zeroizing<String>>>,
    marks: String,
    version: u16,
}

const fn mark(letter: char) -> char {
    match letter.len_utf8() {
        1 => '*',
        2 => '×',
        3 => '＊',
        _ => '🞰',
    }
}

impl UnicodeTextStorage for Masked {
    fn version(&self) -> u16 {
        self.version
    }

    fn content_utf8(&self) -> &str {
        &self.marks
    }

    fn len_utf16(&self) -> usize {
        self.marks.encode_utf16().count()
    }

    fn replace_range(&mut self, range: Range<usize>, text: &str) {
        let mut real = self.real.borrow_mut();
        // Made anew, so that the old one is wiped instead of left somewhere.
        let mut changed = Zeroizing::new(String::with_capacity(real.len() + text.len()));
        changed.push_str(&real[..range.start]);
        changed.push_str(text);
        changed.push_str(&real[range.end..]);
        self.marks = changed.chars().map(mark).collect();
        *real = changed;
        self.version = self.version.wrapping_add(1);
    }
}

/// Runs without having to know what was pressed.
pub(crate) type Act = Box<dyn Fn(&mut Window, &mut App)>;

/// One line to type in. `hint` shows while it is empty.
pub fn text_field(
    id: impl Into<ElementId>,
    typed: &Typed,
    hint: impl Into<SharedString>,
) -> TextField {
    TextField {
        id: id.into(),
        typed: typed.clone(),
        hint: hint.into(),
        label: None,
        whose: SharedString::default(),
        kind: FieldKind::Line,
        submit: None,
    }
}

/// One line that shows marks instead of what is typed. It cannot be copied out.
pub fn password_field(id: impl Into<ElementId>, typed: &TypedSecret) -> TextField {
    TextField {
        kind: FieldKind::Password,
        ..text_field(id, &typed.shown, "")
    }
}

/// Room for a few lines.
pub fn text_area(
    id: impl Into<ElementId>,
    typed: &Typed,
    hint: impl Into<SharedString>,
) -> TextField {
    TextField {
        kind: FieldKind::Area,
        ..text_field(id, typed, hint)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum FieldKind {
    Line,
    Password,
    Area,
}

#[derive(IntoElement)]
pub struct TextField {
    id: ElementId,
    typed: Typed,
    hint: SharedString,
    label: Option<SharedString>,
    whose: SharedString,
    kind: FieldKind,
    submit: Option<Act>,
}

impl TextField {
    /// Puts its name over it, for a form with a few of them. Tab then goes from
    /// one to the next, without a button to clear it in between.
    pub fn labeled(mut self, label: impl Into<SharedString>) -> Self {
        self.label = Some(label.into());
        self
    }

    /// Whose it is, such as a platform's, for whoever hears its name alone.
    pub fn of(mut self, whose: impl Into<SharedString>) -> Self {
        self.whose = whose.into();
        self
    }

    /// Runs when Enter is pressed. Only for one line.
    pub fn on_enter(mut self, submit: impl Fn(&mut Window, &mut App) + 'static) -> Self {
        self.submit = Some(Box::new(submit));
        self
    }
}

impl RenderOnce for TextField {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        self.typed.remember(window, cx);
        let empty = self.typed.is_empty(cx);
        let focused = self.typed.is_focused(window, cx);
        let focus = self.typed.handle(cx);
        let blinks = self.typed.caret_blinks(self.id.clone(), window, cx);
        let ui = cx.global::<Ui>();
        let name = self.label.clone().unwrap_or(self.hint.clone());
        // Words that do not fit scroll along with the place where one types.
        let tall = self.kind == FieldKind::Area;
        let field = if tall {
            text_area_element(self.id.clone())
                .whitespace_normal()
                .w_full()
                .h_full()
                .overflow_y_scroll()
        } else {
            text_input(self.id.clone())
                .whitespace_nowrap()
                .flex_1()
                .overflow_x_scroll()
        };
        let field = field
            .state(self.typed.state.downgrade())
            // Without this, Tab skips it and a screen reader is not told of it.
            .track_focus(&focus.clone().tab_stop(true))
            .placeholder(self.hint)
            .placeholder_color(ui.color(INK_FAINT))
            .caret_color(ui.color(INK_PRIMARY))
            .selection_color(ui.color(TEXT_SELECTION))
            .marked_color(ui.color(INK_MUTED))
            .caret_w(px(BORDER))
            .caret_blink_interval(blinks)
            .aria_label(spoken([name.as_ref(), self.whose.as_ref()]))
            .min_w_0();
        // Going there is all that a press does.
        let field = hears_focus(hears_press(field, &focus, |_, _| {}), &focus);
        // Its words wrap where they were measured the last time. In here nothing asks how
        // wide they would be without an end, only how wide they can be.
        let field = if tall {
            let whole = div().absolute().inset_0().child(field);
            div().relative().size_full().child(whole).into_any_element()
        } else {
            field.into_any_element()
        };
        let clear = (!tall && !empty && self.label.is_none()).then(|| {
            let typed = self.typed.clone();
            round_button("clear", Icon::Close, ui.say(labels::CLEAR))
                .sized(RoundSize::Small)
                .on_press(move |_, window, cx| {
                    typed.set("", cx);
                    typed.focus(window, cx);
                })
        });
        let edge = if focused {
            INK_MUTED
        } else {
            GLASS_CARD.border
        };
        let field = div()
            .id((self.id, "box"))
            .flex()
            .flex_none()
            .w_full()
            .spaced(ITEM_GAP)
            .glass(Glass::Card, ui)
            .hairline(ui.color(edge))
            .corner(Radius::Control)
            .lifted(Depth::Card, Radius::Control)
            .pad_x(CONTROL_PADDING_X)
            .cursor_text()
            .child(field)
            .children(clear);
        let field = if tall {
            field
                .flex_col()
                .h(px(TEXT_AREA_HEIGHT))
                .pad_y(ITEM_GAP)
                // Tab leaves the box, as everywhere else.
                .capture_action(|_: &Tab, window, cx| {
                    cx.stop_propagation();
                    Step::Next.take(window, cx);
                })
        } else {
            field
                .items_center()
                .control_height(ControlSize::Large)
                .text_role(TextRole::Sentence)
        };
        // GPUI never does these two itself: the module `undo` says why. It would also turn a
        // password into the marks that hide it.
        let (typed, typed_too) = (self.typed.clone(), self.typed.clone());
        let field = field
            .capture_action(move |_: &Undo, window, cx| {
                cx.stop_propagation();
                typed.take(Past::undo, window, cx);
            })
            .capture_action(move |_: &Redo, window, cx| {
                cx.stop_propagation();
                typed_too.take(Past::redo, window, cx);
            });
        let (start, end) = (self.typed.clone(), self.typed.clone());
        let field = field
            .on_action(move |_: &MarkToStart, _, cx| start.mark_to(NavigationDirection::Back, cx))
            .on_action(move |_: &MarkToEnd, _, cx| end.mark_to(NavigationDirection::Forward, cx));
        // To GPUI, the hint in an empty box is text that can be marked. It would look for
        // that in what is typed, not find it, and end VRX.
        let (typed, is_password) = (self.typed.clone(), self.kind == FieldKind::Password);
        let keeps = move |cx: &mut App| {
            if is_password || typed.is_empty(cx) {
                cx.stop_propagation();
            }
        };
        let keeps_too = keeps.clone();
        let field = field
            .capture_action(move |_: &Copy, _, cx| keeps(cx))
            .capture_action(move |_: &Cut, _, cx| keeps_too(cx));
        let typed = self.typed.clone();
        let field = field.on_click(move |_, window, cx| typed.focus(window, cx));
        let field = in_sight(field, focus, window);
        let field = match self.submit {
            Some(submit) => field.on_action(move |_: &Enter, window, cx| submit(window, cx)),
            None => field,
        };
        let label = self.label.map(|label| {
            div()
                .text_role(TextRole::Detail)
                .ink(Ink::Muted, ui)
                .child(said(label))
        });
        div()
            .flex()
            .flex_col()
            .w_full()
            .spaced(LIST_GAP)
            .children(label)
            .child(field)
    }
}

/// A field with the button that sends what was typed. The field takes the room
/// that is left.
pub fn field_with_button(field: TextField, button: Button) -> Div {
    div()
        .flex()
        .items_center()
        .spaced(ITEM_GAP)
        .child(div().flex_1().min_w_0().child(field))
        .child(button)
}

#[cfg(test)]
mod tests {
    use gpui::{
        ClipboardItem, MouseButton, MouseDownEvent, MouseUpEvent, Render, TestAppContext,
        VisualTestContext, point,
    };

    use gpui_ce_elements::editable_text::DEFAULT_GROUP_INTERVAL;

    use super::*;

    struct Page {
        typed: Typed,
        kind: FieldKind,
        drawn: usize,
    }

    impl Page {
        fn new(kind: FieldKind, window: &mut Window, cx: &mut App) -> Self {
            let typed = match kind {
                FieldKind::Line | FieldKind::Area => Typed::new("", cx),
                FieldKind::Password => TypedSecret::new("", cx).shown,
            };
            typed.focus(window, cx);
            Self {
                typed,
                kind,
                drawn: 0,
            }
        }
    }

    impl Render for Page {
        fn render(&mut self, _window: &mut Window, _cx: &mut Context<Self>) -> impl IntoElement {
            self.drawn += 1;
            TextField {
                kind: self.kind,
                ..text_field("box", &self.typed, "Search for somebody")
            }
        }
    }

    /// Each blink draws the window, which nobody looks at while they are in another one.
    #[gpui::test]
    fn the_caret_stands_still_in_the_background(cx: &mut TestAppContext) {
        cx.update(|cx| cx.set_global(Ui::default()));
        let page =
            |window: &mut Window, cx: &mut Context<Page>| Page::new(FieldKind::Line, window, cx);
        let (page, cx) = cx.add_window_view(page);
        let blinks = |cx: &mut VisualTestContext| {
            cx.run_until_parked();
            let before = page.read_with(cx, |page, _| page.drawn);
            for _ in 0..8 {
                cx.executor().advance_clock(BLINK_INTERVAL_500MS);
                cx.run_until_parked();
            }
            page.read_with(cx, |page, _| page.drawn) - before
        };
        cx.update(|window, _| window.activate());
        assert!(blinks(cx) > 2);
        cx.deactivate_window();
        assert!(blinks(cx) <= 1);
        cx.update(|window, _| window.activate());
        assert!(blinks(cx) > 2, "it goes on");
    }

    /// Whatever somebody does to mark the hint, there is nothing to take out.
    #[gpui::test]
    fn nothing_can_be_cut_or_copied_from_an_empty_box(cx: &mut TestAppContext) {
        cx.update(|cx| {
            cx.set_global(Ui::default());
            crate::kit::load_keys(cx);
        });
        for kind in [FieldKind::Line, FieldKind::Area, FieldKind::Password] {
            let page = |window: &mut Window, cx: &mut Context<Page>| Page::new(kind, window, cx);
            let (page, cx) = cx.add_window_view(page);
            let typed = page.read_with(cx, |page, _| page.typed.clone());
            cx.update(|window, _| window.activate());
            cx.run_until_parked();
            cx.write_to_clipboard(ClipboardItem::new_string("kept".into()));
            let clipboard = |cx: &mut VisualTestContext| {
                let item = cx.read_from_clipboard();
                item.and_then(|item| item.text()).unwrap_or_default()
            };
            for clicks in 1..=3 {
                let inside = CONTROL_PADDING_X.pixels();
                let (button, position) = (MouseButton::Left, point(inside * 2.0, inside));
                cx.simulate_event(MouseDownEvent {
                    button,
                    position,
                    click_count: clicks,
                    ..Default::default()
                });
                cx.simulate_event(MouseUpEvent {
                    button,
                    position,
                    click_count: clicks,
                    ..Default::default()
                });
                for marks in ["", "secondary-a ", "shift-right "] {
                    cx.simulate_keystrokes(&format!("{marks}secondary-x"));
                    cx.simulate_keystrokes(&format!("{marks}secondary-c"));
                }
                assert_eq!(clipboard(cx), "kept", "{kind:?}, {clicks}");
            }
            let (shown, left, taken) = match kind {
                FieldKind::Line | FieldKind::Area => ("Rin", "", "Rin"),
                FieldKind::Password => ("***", "***", "kept"),
            };
            cx.simulate_input("Rin");
            assert_eq!(cx.update(|_, cx| typed.text(cx)), shown, "{kind:?}");
            // Without anything marked, the whole line goes.
            cx.simulate_keystrokes("secondary-x");
            assert_eq!(cx.update(|_, cx| typed.text(cx)), left, "{kind:?}");
            assert_eq!(clipboard(cx), taken, "{kind:?}");
        }
    }

    /// Until a word is done, an input method puts something else in its place again and again.
    #[gpui::test]
    fn undo_takes_back_a_whole_word_of_an_input_method(cx: &mut TestAppContext) {
        cx.update(|cx| {
            cx.set_global(Ui::default());
            crate::kit::load_keys(cx);
        });
        let kinds = [FieldKind::Line, FieldKind::Area, FieldKind::Password];
        let words = [
            (["n", "ni", "ni'hao"], "你好"),
            (["ｎ", "にほ", "にほん"], "日本"),
            (["ｏ", "おｋ", "ok"], "OK"),
        ];
        for (kind, (steps, word)) in kinds.into_iter().flat_map(|kind| words.map(|w| (kind, w))) {
            let page = |window: &mut Window, cx: &mut Context<Page>| Page::new(kind, window, cx);
            let (page, cx) = cx.add_window_view(page);
            let typed = page.read_with(cx, |page, _| page.typed.clone());
            cx.update(|window, _| window.activate());
            // The next one is another step.
            let shown = |cx: &mut VisualTestContext| {
                cx.executor().advance_clock(DEFAULT_GROUP_INTERVAL);
                cx.update(|_, cx| typed.text(cx))
            };
            let key = |cx: &mut VisualTestContext, key: &str| {
                cx.simulate_keystrokes(key);
                shown(cx)
            };
            cx.simulate_input("a");
            shown(cx);
            cx.simulate_keystrokes("left");
            for step in steps {
                cx.update(|window, cx| {
                    typed.state.update(cx, |state, cx| {
                        state.replace_and_mark_text_in_range(None, step, None, window, cx);
                    });
                });
                let before = shown(cx);
                assert_eq!(key(cx, "secondary-z"), before, "it is not done yet");
            }
            cx.update(|window, cx| {
                typed.state.update(cx, |state, cx| {
                    state.replace_text_in_range(None, word, window, cx);
                });
            });
            let all = shown(cx);
            if kind == FieldKind::Password {
                assert_eq!(key(cx, "secondary-z"), all, "{word}");
                assert_eq!(key(cx, "secondary-shift-z"), all, "{word}");
                continue;
            }
            assert_eq!(all, format!("{word}a"));
            assert_eq!(key(cx, "secondary-z"), "a");
            assert_eq!(key(cx, "secondary-shift-z"), all);
            // One types on where that was.
            assert_eq!(key(cx, "!"), format!("{word}!a"));
            assert_eq!(key(cx, "secondary-z"), all);
            assert_eq!(key(cx, "secondary-z"), "a");
            assert_eq!(key(cx, "secondary-z"), "");
            assert_eq!(key(cx, "secondary-z"), "");
            for _ in 0..3 {
                cx.simulate_keystrokes("secondary-shift-z");
            }
            assert_eq!(shown(cx), format!("{word}!a"));
        }
    }

    /// As somebody does who picks a friend before the name is done.
    #[gpui::test]
    fn a_word_that_was_left_in_the_middle_stays(cx: &mut TestAppContext) {
        cx.update(|cx| cx.set_global(Ui::default()));
        let page =
            |window: &mut Window, cx: &mut Context<Page>| Page::new(FieldKind::Line, window, cx);
        let (page, cx) = cx.add_window_view(page);
        let typed = page.read_with(cx, |page, _| page.typed.clone());
        cx.update(|window, _| window.activate());
        let compose = |cx: &mut VisualTestContext, step: &str| {
            cx.update(|window, cx| {
                typed.state.update(cx, |state, cx| {
                    state.replace_and_mark_text_in_range(None, step, None, window, cx);
                });
            });
            cx.run_until_parked();
        };
        compose(cx, "ｍ");
        compose(cx, "み");
        cx.update(|window, cx| Typed::new("", cx).focus(window, cx));
        cx.run_until_parked();
        cx.update(|window, cx| typed.focus(window, cx));
        compose(cx, "ｋ");
        compose(cx, "か");
        assert_eq!(cx.update(|_, cx| typed.text(cx)), "みか");
    }

    /// Some boxes cut what is too long as soon as it is typed. And VRX empties some.
    #[gpui::test]
    fn undo_goes_on_past_what_vrx_changed_itself(cx: &mut TestAppContext) {
        cx.update(|cx| {
            cx.set_global(Ui::default());
            crate::kit::load_keys(cx);
        });
        let page =
            |window: &mut Window, cx: &mut Context<Page>| Page::new(FieldKind::Line, window, cx);
        let (page, cx) = cx.add_window_view(page);
        let typed = page.read_with(cx, |page, _| page.typed.clone());
        cx.update(|window, _| window.activate());
        let cut = typed.clone();
        let _cuts = cx.update(|_, cx| {
            typed.on_change(cx, move |cx| {
                let text = cut.text(cx);
                if text.len() > 3 {
                    cut.set(&text[..3], cx);
                }
            })
        });
        let shown = |cx: &mut VisualTestContext| cx.update(|_, cx| typed.text(cx));
        for letter in ["a", "b", "c", "d", "e"] {
            cx.executor().advance_clock(DEFAULT_GROUP_INTERVAL);
            cx.simulate_input(letter);
        }
        assert_eq!(shown(cx), "abc");
        cx.simulate_keystrokes("secondary-z");
        assert_eq!(shown(cx), "ab");
        // Quickly, as somebody who sends it with Enter.
        cx.simulate_input("x");
        cx.update(|_, cx| typed.set("", cx));
        cx.run_until_parked();
        assert_eq!(shown(cx), "");
        cx.simulate_keystrokes("secondary-z");
        assert_eq!(shown(cx), "abx");

        // But not to before what a platform has.
        cx.update(|_, cx| typed.fill("Rin", cx));
        cx.run_until_parked();
        cx.simulate_keystrokes("secondary-z");
        assert_eq!(shown(cx), "Rin");
    }

    #[gpui::test]
    fn undo_takes_back_one_place_at_a_time(cx: &mut TestAppContext) {
        cx.update(|cx| {
            cx.set_global(Ui::default());
            crate::kit::load_keys(cx);
        });
        let page =
            |window: &mut Window, cx: &mut Context<Page>| Page::new(FieldKind::Line, window, cx);
        let (page, cx) = cx.add_window_view(page);
        let typed = page.read_with(cx, |page, _| page.typed.clone());
        cx.update(|window, _| window.activate());
        // No time goes by, so somebody very quick.
        cx.simulate_input("in!");
        cx.simulate_keystrokes("left left left");
        cx.simulate_input("R");
        for left in ["Rin!", "in!", ""] {
            assert_eq!(cx.update(|_, cx| typed.text(cx)), left);
            cx.simulate_keystrokes("secondary-z");
        }
    }

    #[gpui::test]
    fn shift_marks_to_the_start_and_the_end_of_a_line(cx: &mut TestAppContext) {
        cx.update(|cx| {
            cx.set_global(Ui::default());
            crate::kit::load_keys(cx);
        });
        let page =
            |window: &mut Window, cx: &mut Context<Page>| Page::new(FieldKind::Area, window, cx);
        let (page, cx) = cx.add_window_view(page);
        let typed = page.read_with(cx, |page, _| page.typed.clone());
        cx.update(|window, _| window.activate());
        for (keys, left) in [
            ("shift-home", "Rin\nxan"),
            ("shift-end", "Rin\nMicx"),
            ("left shift-home", "Rin\nxcan"),
        ] {
            cx.update(|_, cx| typed.fill("Rin\nMican", cx));
            cx.simulate_keystrokes("shift-end left left");
            cx.simulate_keystrokes(keys);
            cx.simulate_input("x");
            assert_eq!(cx.update(|_, cx| typed.text(cx)), left, "{keys}");
            cx.simulate_keystrokes("secondary-z");
            assert_eq!(cx.update(|_, cx| typed.text(cx)), "Rin\nMican", "{keys}");
            cx.simulate_keystrokes("ctrl-y");
            assert_eq!(cx.update(|_, cx| typed.text(cx)), left, "{keys}");
        }
    }

    /// What a box does: it looks for places in what it shows, and changes them.
    #[test]
    fn marks_are_as_long_as_what_they_hide() {
        let mut masked = Masked::default();
        masked.replace_range(0..0, "aé日🎈z");
        assert_eq!(masked.content_utf8(), "*×＊🞰*");
        assert_eq!(masked.content_utf8().len(), "aé日🎈z".len());
        assert_eq!(masked.len_utf16(), "aé日🎈z".encode_utf16().count());

        let third = masked.content_utf8().find('＊').expect("it is there");
        masked.replace_range(third..third + '＊'.len_utf8(), "bc");
        assert_eq!(masked.real.borrow().as_str(), "aébc🎈z");
        assert_eq!(masked.content_utf8(), "*×**🞰*");
        assert_eq!(masked.version(), 2);

        masked.replace_range(0..masked.content_utf8().len(), "");
        assert!(masked.content_utf8().is_empty() && masked.real.borrow().is_empty());
    }
}
