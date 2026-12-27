//! What screen readers meet: which words they find, what they say by themselves, and how
//! they press.

use std::{
    cell::{Cell, RefCell},
    collections::{HashMap, HashSet},
    hash::{DefaultHasher, Hash, Hasher},
    rc::Rc,
};

use gpui::{
    AnyElement, AnyView, App, Div, ElementId, FocusHandle, Global, InteractiveElement, IntoElement,
    ParentElement, RenderOnce, Role, SharedString, Stateful, StatefulInteractiveElement, Styled,
    Window,
    accesskit::{Action, Live},
    div,
};

use super::{
    controls::tip_view, keyboard::is_answered_first, scroll::go_to, written, written::Written,
};

/// Words that a question says when it opens.
type Body = Rc<RefCell<Vec<SharedString>>>;

/// What was drawn so far. What comes after it has to know.
#[derive(Default)]
struct Read {
    /// The pieces whose name has every word in them already.
    whole: HashSet<u64>,
    /// How often the same words were at the same place.
    times: HashMap<u64, u64>,
    /// The newest question.
    question: Option<(u64, Body)>,
    /// The lists and long texts in it. It does not say them when it opens.
    unsaid: HashSet<u64>,
    /// Everything that scrolls: a page, details, a question. And what did in the drawing
    /// before.
    parts: HashSet<u64>,
    parts_before: HashSet<u64>,
}

impl Global for Read {}

/// A new drawing of the window begins, and nothing was read in it yet.
pub(super) fn begin_reading(cx: &mut App) {
    let read = cx.default_global::<Read>();
    let parts_before = std::mem::take(&mut read.parts);
    *read = Read {
        parts_before,
        ..Read::default()
    };
}

/// A number for each thing around a piece that is about to be drawn, and for the piece itself
/// at the end.
fn around(id: ElementId, window: &mut Window) -> Vec<u64> {
    window.with_global_id(id, |path, _| {
        let mut so_far = DefaultHasher::new();
        let steps = path.iter().map(|id| {
            id.hash(&mut so_far);
            so_far.finish()
        });
        steps.collect()
    })
}

/// Says that the name of the piece with this id has every word in it. They are not read
/// again one by one.
pub(super) fn reads_whole(id: ElementId, window: &mut Window, cx: &mut App) {
    let itself = around(id, window).pop();
    cx.default_global::<Read>().whole.extend(itself);
}

/// A part of the window with this id begins: a page, details, a question.
pub(super) fn begin_part(id: ElementId, window: &mut Window, cx: &mut App) {
    let itself = around(id, window).pop();
    cx.default_global::<Read>().parts.extend(itself);
}

/// Whether the words with this id came after what they are in. What was there when it opened
/// is no news.
fn is_news(id: &ElementId, window: &mut Window, cx: &mut App) -> bool {
    let around = around(id.clone(), window);
    let is_news = window.use_keyed_state((id.clone(), "news"), cx, |_, cx| {
        let read = cx.default_global::<Read>();
        let part = around.iter().rfind(|one| read.parts.contains(one));
        part.is_none_or(|part| read.parts_before.contains(part))
    });
    *is_news.read(cx)
}

/// The id with which a screen reader finds these words. The same ones can be at one place
/// twice, and an id cannot. `None` when they need none: a name has them already.
pub(super) fn found_by(
    words: &SharedString,
    window: &mut Window,
    cx: &mut App,
) -> Option<ElementId> {
    if words.is_empty() {
        return None;
    }
    let around = around(words.clone().into(), window);
    let read = cx.default_global::<Read>();
    if around.iter().any(|one| read.whole.contains(one)) {
        return None;
    }
    Some(counted(words.clone(), window, cx))
}

/// An id with this name for something of which there can be several at one place.
fn counted(name: SharedString, window: &mut Window, cx: &mut App) -> ElementId {
    let itself = around(name.clone().into(), window).pop();
    let times = &mut cx.default_global::<Read>().times;
    let times = times.entry(itself.unwrap_or_default()).or_default();
    *times += 1;
    ElementId::NamedInteger(name, *times)
}

/// Words that a screen reader finds. All plain words in the kit are made with this, or are in
/// a piece that has a name.
pub(super) fn said(words: impl Into<SharedString>) -> Said {
    Said {
        words: words.into(),
        level: None,
        live: None,
        explains: false,
        cut: false,
    }
}

#[derive(IntoElement)]
pub(super) struct Said {
    words: SharedString,
    level: Option<usize>,
    live: Option<Live>,
    explains: bool,
    cut: bool,
}

impl Said {
    /// The title of a page is on the first level, and what is on the page on the second.
    pub(super) fn heading(mut self, level: usize) -> Self {
        self.level = Some(level);
        self
    }

    /// Says them by itself when they come after what they are in. `Assertive` ones do not
    /// wait until it has said the rest.
    pub(super) fn live(mut self, live: Option<Live>) -> Self {
        self.live = live;
        self
    }

    /// A question that they are in says them when it opens.
    pub(super) fn explains(mut self) -> Self {
        self.explains = true;
        self
    }

    /// Stays on one line. When it is cut, all of it appears beside the pointer.
    pub(super) fn cut(mut self) -> Self {
        self.cut = true;
        self
    }
}

impl Said {
    /// The words as a screen reader finds them. `text` is what is on screen.
    fn say(self, text: Written, window: &mut Window, cx: &mut App) -> AnyElement {
        let words = self.words;
        let Some(id) = found_by(&words, window, cx) else {
            return text.into_any_element();
        };
        if self.explains {
            let around = around(id.clone(), window);
            let Read {
                question, unsaid, ..
            } = cx.global::<Read>();
            let is_unsaid = around.iter().any(|one| unsaid.contains(one));
            let question = question.as_ref().filter(|(it, _)| around.contains(it));
            if let Some((_, body)) = question.filter(|_| !is_unsaid) {
                body.borrow_mut().push(words.clone());
            }
        }
        if let Some(level) = self.level {
            let heading = div().id(id).role(Role::Heading).aria_level(level);
            return heading.aria_label(words).child(text).into_any_element();
        }
        match self.live.filter(|_| is_news(&id, window, cx)) {
            // macOS says the value, and the others the name, which plain words take from it.
            Some(live) => div()
                .id(id)
                .role(Role::Label)
                .aria_value(words)
                .aria_live(live)
                .child(text)
                .into_any_element(),
            None => text.found_by(id).into_any_element(),
        }
    }
}

impl RenderOnce for Said {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let words = self.words.clone();
        let text = written(words.clone());
        if !self.cut {
            return self.say(text, window, cx);
        }
        let is_cut = text.is_cut();
        // One row can have several of these. Each needs an id of its own, or their tips are in
        // each other's way.
        let id = counted("one line".into(), window, cx);
        let said = self.say(text, window, cx);
        // GPUI measures the words alone only as an item of a flex box.
        let line = div().flex().flex_col().truncate().child(said);
        line.id(id)
            .tooltip(whole_when_cut(words, is_cut))
            .into_any_element()
    }
}

/// All the words beside the pointer, when there was no room for them.
pub(super) fn whole_when_cut(
    words: SharedString,
    is_cut: Rc<Cell<bool>>,
) -> impl Fn(&mut Window, &mut App) -> AnyView {
    move |_, cx| {
        let whole = is_cut.get().then(|| words.clone());
        tip_view(whole.unwrap_or_default(), cx)
    }
}

/// Makes several words one thing with one name. What can be pressed in it keeps its own.
/// `id` stays the same when the name changes.
pub(super) fn one_thing(
    piece: Div,
    id: impl Into<SharedString>,
    name: impl Into<SharedString>,
    window: &mut Window,
    cx: &mut App,
) -> Stateful<Div> {
    let id = id.into();
    let Some(id) = found_by(&id, window, cx) else {
        return piece.id(id);
    };
    reads_whole(id.clone(), window, cx);
    piece.id(id).role(Role::Group).aria_label(name)
}

/// A name for whoever cannot see a thing: its own name first, then everything else about it,
/// also what others get from its colors. Empty words are left out.
pub fn spoken<'a>(parts: impl IntoIterator<Item = &'a str>) -> SharedString {
    let parts = parts.into_iter().filter(|part| !part.is_empty());
    parts.collect::<Vec<_>>().join(", ").into()
}

/// Lets a question say what is in it when it opens, and not only its title. Its id is its
/// own.
pub(super) fn says_its_words(
    question: Stateful<Div>,
    id: &'static str,
    window: &mut Window,
    cx: &mut App,
) -> Stateful<Div> {
    let itself = around(id.into(), window).pop();
    let body = Body::default();
    cx.default_global::<Read>().question = itself.map(|itself| (itself, body.clone()));
    // The words in it are drawn after this.
    question.a11y_synthetic_children(move |piece| {
        let body = body.borrow().join("\n");
        if !body.is_empty() {
            piece.parent_node().set_description(body);
        }
    })
}

/// For a list or a long text in a question: nothing that is put in here is said when the
/// question opens. A screen reader finds all of it one by one.
pub(super) fn leaves_unsaid(window: &mut Window, cx: &mut App) -> Stateful<Div> {
    const UNSAID: &str = "unsaid";
    let itself = around(UNSAID.into(), window).pop();
    cx.default_global::<Read>().unsaid.extend(itself);
    div().id(UNSAID)
}

/// Lets a screen reader press a piece. GPUI would press the middle of it with the pointer,
/// and so whatever lies over it there, or nothing when it is out of sight.
pub(super) fn hears_press<Piece: StatefulInteractiveElement>(
    piece: Piece,
    focus: &FocusHandle,
    press: impl Fn(&mut Window, &mut App) + 'static,
) -> Piece {
    let focus = focus.clone();
    piece.on_a11y_action(Action::Click, move |_, window, cx| {
        if !is_answered_first(&focus, window, cx) {
            go_to(&focus, window, cx);
            press(window, cx);
        }
    })
}

/// Lets a screen reader put the keyboard on a piece, and brings it into sight then.
pub(super) fn hears_focus<Piece: StatefulInteractiveElement>(
    piece: Piece,
    focus: &FocusHandle,
) -> Piece {
    let focus = focus.clone();
    piece.on_a11y_action(Action::Focus, move |_, window, cx| {
        if !is_answered_first(&focus, window, cx) {
            go_to(&focus, window, cx);
        }
    })
}
