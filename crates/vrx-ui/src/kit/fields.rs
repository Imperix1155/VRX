//! Places to type. They work with Japanese input.

use std::{cell::RefCell, ops::Range, rc::Rc, time::Duration};

use gpui::{
    App, AppContext, Context, Div, ElementId, Entity, FocusHandle, Focusable, InteractiveElement,
    IntoElement, ParentElement, RenderOnce, SharedString, StatefulInteractiveElement, Styled,
    Window, div, px,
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
    keyboard::{Step, in_sight},
    reader::{hears_focus, hears_press, said, spoken},
    round_button,
};

/// What is typed in a box. A page keeps one for each of its boxes.
#[derive(Clone)]
pub struct Typed(Entity<EditableTextState>);

impl Typed {
    pub fn new(text: &str, cx: &mut App) -> Self {
        Self::keep(StringStorage::from(text), cx)
    }

    fn keep(storage: impl UnicodeTextStorage + 'static, cx: &mut App) -> Self {
        Self(cx.new(|cx| EditableTextState::new(storage, cx)))
    }

    pub fn text(&self, cx: &App) -> String {
        self.0.read(cx).as_str().to_owned()
    }

    pub fn is_empty(&self, cx: &App) -> bool {
        self.0.read(cx).as_str().is_empty()
    }

    pub fn set(&self, text: &str, cx: &mut App) {
        self.0.update(cx, |state, cx| state.emplace(text, cx));
    }

    /// Puts the keyboard in the box.
    pub fn focus(&self, window: &mut Window, cx: &mut App) {
        window.focus(&self.handle(cx), cx);
    }

    pub(super) fn handle(&self, cx: &App) -> FocusHandle {
        self.0.focus_handle(cx)
    }

    pub fn is_focused(&self, window: &Window, cx: &App) -> bool {
        self.0.focus_handle(cx).is_focused(window)
    }

    /// How often the caret blinks. Each time draws the whole window, so it stands still while
    /// the user is in another one, such as a game.
    fn caret_blinks(&self, id: ElementId, window: &mut Window, cx: &mut App) -> Duration {
        let is_here = window.is_window_active();
        let was_here = window.use_keyed_state((id, "caret"), cx, |_, _| is_here);
        let before = was_here.update(cx, |was, _| std::mem::replace(was, is_here));
        if is_here && !before && self.is_focused(window, cx) {
            let typed = self.0.clone();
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
        cx.subscribe(&self.0, move |_, _: &TextChanged, cx| change(cx))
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
        let empty = self.typed.is_empty(cx);
        let focused = self.typed.is_focused(window, cx);
        let focus = self.typed.0.focus_handle(cx);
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
            .state(self.typed.0.downgrade())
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
        // The box remembers the marks, not what they hide. Bringing them back
        // would turn the password into marks.
        let field = if self.kind == FieldKind::Password {
            field
                .capture_action(|_: &Undo, _, cx| cx.stop_propagation())
                .capture_action(|_: &Redo, _, cx| cx.stop_propagation())
                .capture_action(|_: &Copy, _, cx| cx.stop_propagation())
                .capture_action(|_: &Cut, _, cx| cx.stop_propagation())
        } else {
            field
        };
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
    use gpui::{Render, TestAppContext, VisualTestContext};

    use super::*;

    struct Page {
        typed: Typed,
        drawn: usize,
    }

    impl Render for Page {
        fn render(&mut self, _window: &mut Window, _cx: &mut Context<Self>) -> impl IntoElement {
            self.drawn += 1;
            text_field("box", &self.typed, "Search")
        }
    }

    /// Each blink draws the window, which nobody looks at while they are in another one.
    #[gpui::test]
    fn the_caret_stands_still_in_the_background(cx: &mut TestAppContext) {
        cx.update(|cx| cx.set_global(Ui::default()));
        let (page, cx) = cx.add_window_view(|window, cx| {
            let typed = Typed::new("", cx);
            typed.focus(window, cx);
            Page { typed, drawn: 0 }
        });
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
