//! Getting around without a mouse.

use std::{collections::BTreeMap, ops::Range, rc::Rc};

use gpui::{
    App, Context, Div, Element, ElementId, Entity, EntityId, FocusHandle, Global,
    InteractiveElement, IntoElement, KeyBinding, KeyContext, Keystroke, RenderOnce, SharedString,
    Stateful, StatefulInteractiveElement, Subscription, WeakEntity, Window,
};
use gpui_ce_elements::editable_text::actions::{DEFAULT_INPUT_CONTEXT, Redo, default_bindings};

use super::{
    Typed,
    arrange::put_back,
    places::{Place, Places, path_to},
    reader::{hears_focus, hears_press, reads_whole},
    scroll,
};

gpui::actions!(
    vrx,
    [
        /// Marks from the caret to the start of its line.
        MarkToStart,
        /// Marks from the caret to the end of its line.
        MarkToEnd,
    ]
);

/// Makes typing boxes work, Tab go from button to button, and the keys that nothing else
/// takes scroll. Call once, before the first window opens.
pub fn load_keys(cx: &mut App) {
    let typing = Some(DEFAULT_INPUT_CONTEXT);
    cx.bind_keys(default_bindings().as_keybindings(typing));
    // GPUI's own only move the caret, unlike in every other program. The last one counts.
    cx.bind_keys([
        KeyBinding::new("shift-home", MarkToStart, typing),
        KeyBinding::new("shift-end", MarkToEnd, typing),
        KeyBinding::new("ctrl-y", Redo, typing),
    ]);
    #[cfg(target_os = "macos")]
    cx.bind_keys([
        KeyBinding::new("cmd-shift-left", MarkToStart, typing),
        KeyBinding::new("cmd-shift-right", MarkToEnd, typing),
    ]);
    // What the pointer holds goes back before anything closes.
    cx.intercept_keystrokes(|event, window, cx| {
        if event.keystroke.key == "escape" && put_back(window, cx) {
            cx.stop_propagation();
        }
    })
    .detach();
    // This hears a key after everything else, so an open popup comes first.
    cx.observe_keystrokes(|event, window, cx| {
        if event.action.is_some() {
            return;
        }
        match Step::of(&event.keystroke) {
            // What the keyboard was on can go away while a question is open.
            Some(step) => match Popups::question(cx) {
                Some(popup) => step.take_inside(&popup, window, cx),
                None => step.take(window, cx),
            },
            None if is_typing(&event.context_stack) => {}
            None => scroll::take_key(&event.keystroke, window, cx),
        }
    })
    .detach();
}

/// Whether the keyboard is in a box to type in.
fn is_typing(contexts: &[KeyContext]) -> bool {
    let mut contexts = contexts.iter();
    contexts.any(|one| one.contains(DEFAULT_INPUT_CONTEXT))
}

impl Typed {
    /// Lets "/" put the keyboard in this box. Not while one types somewhere else,
    /// or while `is_covered` says that something is open over the page. Keep what
    /// it returns as long as it should.
    pub fn on_slash(&self, cx: &mut App, is_covered: fn(&App) -> bool) -> Subscription {
        let typed = self.clone();
        // Before anything else hears it, or the slash would end up in the box.
        cx.intercept_keystrokes(move |event, window, cx| {
            let Keystroke { key, key_char, .. } = &event.keystroke;
            let held = event.keystroke.modifiers;
            // Some keyboards need Shift for it.
            let is_plain = held.number_of_modifiers() == u8::from(held.shift);
            let is_slash = is_plain && key_char.as_ref().unwrap_or(key) == "/";
            if is_slash && !is_typing(&event.context_stack) && !is_covered(cx) {
                typed.focus(window, cx);
                cx.stop_propagation();
            }
        })
    }
}

/// Makes a piece a place where Tab stops. It is scrolled to when it is out of
/// sight, as long as it is on a page or in a popup.
pub(super) fn tab_stop(piece: Stateful<Div>) -> TabStop {
    TabStop {
        piece,
        press: None,
        is_whole: true,
        only_by_choice: false,
    }
}

/// What a screen reader's press does.
type ByReader = Rc<dyn Fn(&mut Window, &mut App)>;

#[derive(IntoElement)]
pub(crate) struct TabStop {
    piece: Stateful<Div>,
    press: Option<ByReader>,
    is_whole: bool,
    only_by_choice: bool,
}

impl TabStop {
    /// What it does when a screen reader presses it.
    pub(super) fn on_press(mut self, press: impl Fn(&mut Window, &mut App) + 'static) -> Self {
        self.press = Some(Rc::new(press));
        self
    }

    /// Its name does not have the words in it, so they are read one by one.
    pub(super) fn with_words(mut self) -> Self {
        self.is_whole = false;
        self
    }

    /// The keyboard does not come here by itself when what it was on is gone.
    pub(super) fn only_by_choice(mut self, only_by_choice: bool) -> Self {
        self.only_by_choice = only_by_choice;
        self
    }
}

impl RenderOnce for TabStop {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let piece = self.piece;
        let id = Element::id(&piece).unwrap_or_else(|| "stop".into());
        let focus = stop_focus(id.clone(), window, cx);
        if self.is_whole {
            reads_whole(id, window, cx);
        }
        let piece = match self.press {
            Some(press) => hears_press(piece, &focus, move |window, cx| press(window, cx)),
            None => piece,
        };
        let piece = piece.track_focus(&focus);
        kept_in_sight(piece, focus, self.only_by_choice, window)
    }
}

/// The place that something with this id has for the keyboard.
pub(super) fn stop_focus(
    id: impl Into<ElementId>,
    window: &mut Window,
    cx: &mut App,
) -> FocusHandle {
    let focus = window.use_keyed_state((id.into(), "focus"), cx, |_, cx| cx.focus_handle());
    focus.read(cx).clone().tab_index(0).tab_stop(true)
}

/// Asks what `piece` scrolls in to show it while the keyboard is there, and writes down where
/// it is.
pub(super) fn in_sight(
    piece: Stateful<Div>,
    focus: FocusHandle,
    window: &mut Window,
) -> Stateful<Div> {
    kept_in_sight(piece, focus, false, window)
}

fn kept_in_sight(
    piece: Stateful<Div>,
    focus: FocusHandle,
    only_by_choice: bool,
    window: &mut Window,
) -> Stateful<Div> {
    let id = Element::id(&piece).unwrap_or_else(|| "stop".into());
    let path = path_to(id, window);
    hears_focus(piece, &focus).on_prepaint(move |piece, window, cx| {
        Places::keep(&focus, &path, piece.bounds, only_by_choice, cx);
        if focus.is_focused(window) {
            window.request_autoscroll(piece.bounds);
        }
    })
}

/// Lets the arrow keys go from one row of a long list to the next. Each row is a
/// place of its own, with one or more buttons in it.
#[derive(Default)]
pub(super) struct RowKeys {
    rows: BTreeMap<usize, FocusHandle>,
    /// The wheel was turned after the last key.
    by_wheel: bool,
}

/// More buttons than any row has, so that looking for the next row always ends.
const BUTTONS_MOST: usize = 24;

impl RowKeys {
    pub(super) fn of(window: &mut Window, cx: &mut App) -> Entity<Self> {
        window.use_keyed_state("rows", cx, |_, _| Self::default())
    }

    /// The place of a row that is about to be drawn.
    pub(super) fn row(&mut self, index: usize, cx: &mut Context<Self>) -> FocusHandle {
        let row = self.rows.entry(index);
        row.or_insert_with(|| cx.focus_handle()).clone()
    }

    /// The wheel moves the rows, and not the keyboard.
    pub(super) fn turned(&mut self, by_wheel: bool) {
        self.by_wheel = by_wheel;
    }

    /// Forgets the rows that are not drawn anymore, of `count`. When a key scrolled away from
    /// the one the keyboard was in, it goes to the one nearest to it that is still in sight.
    pub(super) fn only(
        &mut self,
        count: usize,
        drawn: Range<usize>,
        in_sight: Range<usize>,
        window: &Window,
        cx: &mut App,
    ) {
        let by_key = !self.by_wheel && window.last_input_was_keyboard();
        let gone = self.focused(window, cx);
        let gone = gone.filter(|index| *index < count && !drawn.contains(index));
        if gone.is_some() {
            Places::forget(cx);
        }
        let gone = gone.filter(|_| by_key && !in_sight.is_empty());
        let nearest = gone.map(|index| index.clamp(in_sight.start, in_sight.end - 1));
        if let Some(row) = nearest.and_then(|index| self.rows.get(&index)).cloned() {
            window.defer(cx, move |window, cx| {
                window.focus(&row, cx);
                Step::Next.take(window, cx);
            });
        }
        self.rows.retain(|index, _| drawn.contains(index));
    }

    fn focused(&self, window: &Window, cx: &App) -> Option<usize> {
        let mut rows = self.rows.iter();
        let (index, _) = rows.find(|(_, row)| row.contains_focused(window, cx))?;
        Some(*index)
    }

    /// Goes to the first button of the next row that has one. Returns whether the
    /// key was for that.
    pub(super) fn take(
        keys: &Entity<Self>,
        key: &Keystroke,
        window: &mut Window,
        cx: &mut App,
    ) -> bool {
        let step = match key.key.as_str() {
            _ if key.modifiers.modified() => return false,
            "down" => Step::Next,
            "up" => Step::Back,
            _ => return false,
        };
        let before = window.focused(cx);
        let Some(from) = keys.read(cx).focused(window, cx) else {
            return false;
        };
        let leave = |row: usize, step: Step, window: &mut Window, cx: &mut App| {
            for _ in 0..BUTTONS_MOST {
                step.take(window, cx);
                let now = keys.read(cx).focused(window, cx);
                if now != Some(row) {
                    return now;
                }
            }
            None
        };
        let to = leave(from, step, window, cx);
        let is_further = |to: &usize| match step {
            Step::Next => *to > from,
            Step::Back => *to < from,
        };
        match (to.filter(is_further), step) {
            (Some(_), Step::Next) => {}
            (Some(to), Step::Back) => {
                // This is its last button. The first one is after what comes
                // before the row.
                leave(to, Step::Back, window, cx);
                Step::Next.take(window, cx);
            }
            // This was the last row, or the first.
            (None, _) => {
                if let Some(before) = before {
                    window.focus(&before, cx);
                }
            }
        }
        true
    }
}

/// Where Tab goes from here.
#[derive(Clone, Copy)]
pub(super) enum Step {
    Next,
    Back,
}

impl Step {
    pub(super) fn of(key: &Keystroke) -> Option<Self> {
        let held = key.modifiers;
        let only_shift = held.shift && held.number_of_modifiers() == 1;
        match key.key.as_str() {
            "tab" if only_shift => Some(Self::Back),
            "tab" if !held.modified() => Some(Self::Next),
            _ => None,
        }
    }

    pub(super) fn take(self, window: &mut Window, cx: &mut App) {
        match self {
            Self::Next => window.focus_next(cx),
            Self::Back => window.focus_prev(cx),
        }
    }

    /// Stays inside `popup`.
    pub(super) fn take_inside(self, popup: &FocusHandle, window: &mut Window, cx: &mut App) {
        self.take_until(|window, cx| popup.contains_focused(window, cx), window, cx);
    }

    /// Passes everything until `is_there`.
    pub(super) fn take_until(
        self,
        is_there: impl Fn(&Window, &App) -> bool,
        window: &mut Window,
        cx: &mut App,
    ) {
        let mut first = None;
        loop {
            self.take(window, cx);
            let now = window.focused(cx);
            // Back where it started: there is nothing to go to.
            if is_there(window, cx) || now == first {
                return;
            }
            first = first.or(now);
        }
    }
}

/// Puts the keyboard in a popup when it opens, and back where it was after that.
pub(super) struct PopupKeys {
    pub(super) popup: FocusHandle,
    before: Option<FocusHandle>,
    /// Where that was, for when it is gone after this.
    place: Option<Place>,
    /// The popup the keyboard was in then. It can be gone earlier than this one.
    under: Option<EntityId>,
    title: SharedString,
    rest: Rest,
    /// The last press was in it, or in what was open over it. So nobody pressed something
    /// beside it, and it goes together with what the keyboard was on.
    is_left: bool,
}

/// What a popup leaves of the rest of the window.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Rest {
    /// Nothing answers until it is closed.
    Waits,
    /// All of it, for details. A question can open over them, or they under a question.
    Beside,
    /// All of it. Whoever closes the popup by pressing something else is there already.
    Stays,
}

/// Every popup that is open, the one on top last. That is the newest one, but details always
/// lie under a question.
#[derive(Default)]
struct Popups(Vec<WeakEntity<PopupKeys>>);

impl Global for Popups {}

impl Popups {
    fn open(cx: &App) -> impl DoubleEndedIterator<Item = Entity<PopupKeys>> {
        let open = cx.try_global::<Self>().map(|popups| &popups.0[..]);
        open.unwrap_or_default()
            .iter()
            .filter_map(WeakEntity::upgrade)
    }

    /// The one that has to be answered first.
    fn question(cx: &App) -> Option<FocusHandle> {
        let mut open = Self::open(cx).rev();
        let question = open.find(|keys| keys.read(cx).rest == Rest::Waits)?;
        Some(question.read(cx).popup.clone())
    }
}

/// Whether a question over this has to be answered before it. What closes when a screen
/// reader presses in it was not left for something beside it.
pub(super) fn is_answered_first(focus: &FocusHandle, window: &Window, cx: &mut App) -> bool {
    let open: Vec<_> = Popups::open(cx).rev().collect();
    for keys in open {
        if keys.read(cx).popup.contains(focus, window) {
            PopupKeys::leave(&keys, cx);
            return false;
        }
        if keys.read(cx).rest == Rest::Waits {
            return true;
        }
    }
    false
}

/// Whether a question is open that lies over the popup with these `keys`, or over the page.
pub(super) fn is_behind(keys: Option<&Entity<PopupKeys>>, cx: &App) -> bool {
    let mut over = Popups::open(cx).rev().take_while(|open| Some(open) != keys);
    over.any(|open| open.read(cx).rest == Rest::Waits)
}

impl PopupKeys {
    fn new(rest: Rest, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let open: Vec<_> = Popups::open(cx).collect();
        let mut newest = open.iter().rev();
        let under = newest.find(|keys| keys.read(cx).popup.contains_focused(window, cx));
        let under = under.map(Entity::entity_id);
        let lies_over_it =
            |keys: &Entity<Self>| rest == Rest::Beside && keys.read(cx).rest == Rest::Waits;
        let place = open.iter().position(lies_over_it).unwrap_or(open.len());
        let (itself, weak) = (cx.entity_id(), cx.weak_entity());
        let mut open: Vec<_> = open.iter().map(Entity::downgrade).collect();
        open.insert(place, weak);
        cx.set_global(Popups(open));
        // What is behind it was drawn already, as if it were not there.
        window.defer(cx, |window, _| window.refresh());
        cx.on_release_in(window, move |keys, window, cx| {
            keys.closes(itself, window, cx);
        })
        .detach();
        let before = window.focused(cx);
        Self {
            popup: cx.focus_handle(),
            place: before.as_ref().and_then(|before| Places::of(before, cx)),
            before,
            under,
            title: SharedString::default(),
            rest,
            is_left: false,
        }
    }

    fn closes(&self, itself: EntityId, window: &mut Window, cx: &mut App) {
        let popups = &mut cx.default_global::<Popups>().0;
        let place = popups.iter().position(|keys| keys.entity_id() == itself);
        let place = place.unwrap_or(popups.len());
        let is_newest = place + 1 >= popups.len();
        popups.retain(|keys| keys.entity_id() != itself && keys.upgrade().is_some());
        // Whatever opened from in here goes back to where this one would have.
        let above: Vec<_> = Popups::open(cx).collect();
        for keys in above {
            keys.update(cx, |keys, _| {
                if keys.under == Some(itself) {
                    keys.before.clone_from(&self.before);
                    keys.place.clone_from(&self.place);
                    keys.under = self.under;
                }
            });
        }
        let under = self.under;
        let under = Popups::open(cx).find(|keys| Some(keys.entity_id()) == under);
        if let Some(under) = under {
            Self::leave(&under, cx);
        }
        let is_left = match self.rest {
            Rest::Waits => true,
            Rest::Beside | Rest::Stays => self.is_left || window.last_input_was_keyboard(),
        };
        // The user can have gone on with something beside it.
        if is_newest && is_left && !Places::has_keyboard(window, cx) {
            let place = self.place.as_ref();
            let instead = place.and_then(|place| Places::instead_of(place, window, cx));
            if let Some(to) = instead.or_else(|| self.before.clone()) {
                window.focus(&to, cx);
            }
        }
        // What was behind it is there again.
        window.defer(cx, |window, _| window.refresh());
    }

    /// For a popup that has to be answered. One can take the place of another, with a `title`
    /// of its own.
    pub(super) fn of(
        title: &SharedString,
        first: Option<&Typed>,
        window: &mut Window,
        cx: &mut App,
    ) -> Entity<Self> {
        let keys = window.use_keyed_state("popup-keys", cx, |window, cx| {
            Self::new(Rest::Waits, window, cx)
        });
        let popup = keys.read(cx).popup.clone();
        if keys.read(cx).title != *title {
            keys.update(cx, |keys, _| keys.title = title.clone());
            let first = first.map_or(popup, |field| field.handle(cx));
            window.focus(&first, cx);
        }
        keys
    }

    /// For details beside the page. They do not take the keyboard from a question that is
    /// open over them.
    pub(super) fn of_details(window: &mut Window, cx: &mut App) -> Entity<Self> {
        window.use_keyed_state("details-keys", cx, |window, cx| {
            let is_asked = Popups::question(cx).is_some();
            let keys = Self::new(Rest::Beside, window, cx);
            if !is_asked {
                window.focus(&keys.popup, cx);
            }
            keys
        })
    }

    /// The user pressed something in it, and nothing beside it.
    pub(super) fn leave(keys: &Entity<Self>, cx: &mut App) {
        keys.update(cx, |keys, _| keys.is_left = true);
    }

    /// For a small menu. The keyboard begins on the first thing in it.
    pub(super) fn of_menu(window: &mut Window, cx: &mut App) -> FocusHandle {
        let keys = window.use_keyed_state("menu-keys", cx, |window, cx| {
            let keys = Self::new(Rest::Stays, window, cx);
            window.focus(&keys.popup, cx);
            let popup = keys.popup.clone();
            // It is there after this drawing.
            window.defer(cx, move |window, cx| {
                Step::Next.take_inside(&popup, window, cx);
            });
            keys
        });
        keys.read(cx).popup.clone()
    }
}
