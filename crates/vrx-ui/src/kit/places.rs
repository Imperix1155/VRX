//! Where the keyboard goes when the thing it was on is gone.

use gpui::{
    App, Bounds, Context, DispatchPhase, Div, Element, ElementId, FocusHandle, Global,
    InteractiveElement, IntoElement, MouseDownEvent, Pixels, Stateful, Subscription, Window,
    canvas,
};

/// Something the keyboard can be on: where it is on screen, and what it is in.
#[derive(Clone)]
pub(super) struct Place {
    focus: FocusHandle,
    /// The ids of everything around it, and its own. Which view and which kinds of pieces it
    /// is in says nothing: others can take their place.
    path: Vec<ElementId>,
    bounds: Bounds<Pixels>,
    only_by_choice: bool,
}

/// What such things are in: a page, details, a question.
struct Around {
    path: Vec<ElementId>,
    focus: FocusHandle,
}

/// Everything in this drawing that the keyboard can be on.
#[derive(Default)]
pub(super) struct Places {
    all: Vec<Place>,
    /// The page that is open, and then what lies over it.
    around: Vec<Around>,
    /// Where the keyboard was when this drawing began, or something had it before that.
    last: Option<Place>,
    /// A screen reader pressed or went to something after the last press with the pointer.
    by_reader: bool,
}

impl Global for Places {}

/// What is around the piece with this id, and the piece itself.
pub(super) fn path_to(id: ElementId, window: &mut Window) -> Vec<ElementId> {
    window.with_global_id(id, |path, _| {
        let is_view = |id: &ElementId| matches!(id, ElementId::View(_));
        // GPUI puts the name of a piece's type around whatever is in it.
        let is_type = |id: &ElementId| matches!(id, ElementId::Name(name) if name.contains("::"));
        let path = path.iter().filter(|id| !is_view(id) && !is_type(id));
        path.cloned().collect()
    })
}

impl Places {
    /// A new drawing of the window begins.
    pub(super) fn begin(window: &Window, cx: &mut App) {
        let places = cx.default_global::<Self>();
        let mut before = places.all.drain(..);
        let last = before.find(|place| place.focus.is_focused(window));
        drop(before);
        places.last = last.or_else(|| places.last.take());
        places.around.clear();
    }

    /// Something that others are in begins. The keyboard can be on it as a whole.
    pub(super) fn begin_around(
        id: ElementId,
        focus: &FocusHandle,
        window: &mut Window,
        cx: &mut App,
    ) {
        let (path, focus) = (path_to(id, window), focus.clone());
        let places = cx.default_global::<Self>();
        places.around.push(Around { path, focus });
    }

    /// A screen reader does something now, and the pointer does not.
    pub(super) fn by_reader(cx: &mut App) {
        cx.default_global::<Self>().by_reader = true;
    }

    /// Writes down where something is.
    pub(super) fn keep(
        focus: &FocusHandle,
        path: &[ElementId],
        bounds: Bounds<Pixels>,
        only_by_choice: bool,
        cx: &mut App,
    ) {
        cx.default_global::<Self>().all.push(Place {
            focus: focus.clone(),
            path: path.to_vec(),
            bounds,
            only_by_choice,
        });
    }

    /// The user scrolled away from it. It is still there, so nothing takes its place.
    pub(super) fn forget(cx: &mut App) {
        cx.default_global::<Self>().last = None;
    }

    /// Where this one was when the keyboard was on it.
    pub(super) fn of(focus: &FocusHandle, cx: &App) -> Option<Place> {
        let places = cx.try_global::<Self>()?;
        let last = places.last.as_ref();
        last.filter(|place| place.focus == *focus).cloned()
    }

    /// Whether the keyboard is on something that is there.
    pub(super) fn has_keyboard(window: &Window, cx: &App) -> bool {
        let places = cx.try_global::<Self>();
        places.is_some_and(|it| it.all.iter().any(|place| place.focus.is_focused(window)))
    }

    /// Whether it is on a page, details or a question as a whole.
    fn is_around(window: &Window, cx: &App) -> bool {
        let places = cx.try_global::<Self>();
        places.is_some_and(|it| it.around.iter().any(|one| one.focus.is_focused(window)))
    }

    /// What takes the place of this one: itself while it is there, or else what is nearest to
    /// it in what it was in. After a press with the pointer it is what it was in, as a whole:
    /// no ring shows then, and the next key must not press something that nobody chose.
    pub(super) fn instead_of(was: &Place, window: &Window, cx: &App) -> Option<FocusHandle> {
        let places = cx.try_global::<Self>()?;
        if places.all.iter().any(|place| place.focus == was.focus) {
            return Some(was.focus.clone());
        }
        let by_pointer = !places.by_reader && !window.last_input_was_keyboard();
        let nearest = (!by_pointer).then(|| places.nearest(was)).flatten();
        nearest.or_else(|| places.around(was)).cloned()
    }

    /// The nearest thing in the same surroundings. On another page it is the first one there.
    fn nearest(&self, was: &Place) -> Option<&FocusHandle> {
        let shared = |place: &Place| {
            let both = place.path.iter().zip(&was.path);
            both.take_while(|(one, other)| one == other).count()
        };
        let all = || self.all.iter().filter(|place| !place.only_by_choice);
        let most = all().map(shared).max().unwrap_or_default();
        // Its popup is gone, and that knows where the keyboard goes.
        if most == 0 {
            return None;
        }
        let page = self.around.first();
        let page = page.filter(|page| most == 1 && page.path.first() == was.path.first());
        if let Some(page) = page {
            let first = all().find(|place| place.path.starts_with(&page.path))?;
            return Some(&first.focus);
        }
        let away = |place: &Place| {
            let apart = place.bounds.center() - was.bounds.center();
            f32::from(apart.x).hypot(f32::from(apart.y))
        };
        let near = all().filter(|place| shared(place) == most);
        let nearest = near.min_by(|one, other| away(one).total_cmp(&away(other)));
        Some(&nearest?.focus)
    }

    /// What it was in. `None` when that is gone, too.
    fn around(&self, was: &Place) -> Option<&FocusHandle> {
        let holds = |around: &&Around| was.path.starts_with(&around.path);
        let around = self.around.iter().filter(holds);
        let around = around.max_by_key(|around| around.path.len())?;
        Some(&around.focus)
    }

    /// The page, or what lies over it.
    fn on_top(cx: &App) -> Option<FocusHandle> {
        let around = cx.try_global::<Self>()?.around.last()?;
        Some(around.focus.clone())
    }
}

/// Lets the keyboard be on a page as a whole. Tab goes on from there to the first thing in it.
pub(super) fn holds_keyboard(
    page: Stateful<Div>,
    window: &mut Window,
    cx: &mut App,
) -> Stateful<Div> {
    let id = Element::id(&page).unwrap_or_else(|| "page".into());
    let focus = window.use_keyed_state((id.clone(), "around"), cx, |_, cx| cx.focus_handle());
    let focus = focus.read(cx).clone();
    Places::begin_around(id, &focus, window, cx);
    // Only while it is there, or a press beside everything would take the keyboard from a box
    // to type in.
    if focus.is_focused(window) {
        page.track_focus(&focus)
    } else {
        page
    }
}

/// Hears every press with the pointer, also over what is open. It has no size.
pub(super) fn hears_pointer() -> impl IntoElement {
    canvas(
        |_, _, _| {},
        |_, (), window, _| {
            window.on_mouse_event(|_: &MouseDownEvent, phase, _, cx| {
                if phase == DispatchPhase::Capture {
                    cx.default_global::<Places>().by_reader = false;
                }
            });
        },
    )
}

/// Hears when the keyboard is on nothing anymore. The window keeps it.
pub(super) struct Lost {
    _heard: Subscription,
}

impl Lost {
    pub(super) fn listen(window: &mut Window, cx: &mut App) {
        window.use_keyed_state("lost", cx, |window, cx| Self {
            _heard: cx.on_focus_lost(window, |_, window, cx| Self::find(window, cx)),
        });
    }

    fn find(window: &mut Window, cx: &mut Context<Self>) {
        let was = window.focused(cx).and_then(|focus| Places::of(&focus, cx));
        let Some(was) = was else {
            return;
        };
        // A popup that closed with it knows better where the keyboard goes, and says so before
        // this or after it.
        window.defer(cx, move |window, cx| {
            if Places::has_keyboard(window, cx) || Places::is_around(window, cx) {
                return;
            }
            let instead = Places::instead_of(&was, window, cx);
            if let Some(to) = instead.or_else(|| Places::on_top(cx)) {
                window.focus(&to, cx);
            }
        });
    }
}
