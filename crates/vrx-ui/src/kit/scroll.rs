//! Scrolling, with a bar that shows where you are.

use gpui::{
    AnyElement, App, Bounds, DispatchPhase, Div, ElementId, Empty, Entity, FocusHandle, Global,
    InteractiveElement, IntoElement, KeyDownEvent, Keystroke, MouseButton, MouseDownEvent,
    MouseMoveEvent, MouseUpEvent, PaintQuad, ParentElement, Pixels, RenderOnce, Role, ScrollHandle,
    SharedString, StatefulInteractiveElement, Styled, WeakEntity, Window, canvas, div, point, px,
    size,
};

use crate::{Ui, style::TokenStyle, tokens::*};

use super::{
    keyboard::tab_stop,
    places::Places,
    reader::{begin_part, begin_reading},
};

/// Fills its parent and scrolls what is put in it.
pub(crate) fn scroll_area(id: impl Into<ElementId>) -> ScrollArea {
    ScrollArea {
        id: id.into(),
        kept: None,
        read: None,
        children: Vec::new(),
    }
}

/// A part of a pane that scrolls when there is no room for all of it, while the rest stays.
/// It reaches to the pane's edges, `padding` away, and a little up and down, so that no shadow
/// in it is cut. Its bar takes no room from the rest.
pub(crate) fn scrolling_part(
    id: impl Into<ElementId>,
    padding: Space,
    gap: Space,
    children: Vec<AnyElement>,
) -> Div {
    let content = div()
        .flex()
        .flex_col()
        .spaced(gap)
        .pad_y(ITEM_GAP)
        .pl(padding.pixels())
        .pr(padding.pixels() - px(SCROLLBAR_WIDTH))
        .children(children);
    div()
        .flex()
        .flex_col()
        .min_h_0()
        .mx(-padding.pixels())
        .my(-ITEM_GAP.pixels())
        .child(scroll_area(id).child(content))
}

#[derive(IntoElement)]
pub(crate) struct ScrollArea {
    id: ElementId,
    kept: Option<ScrollHandle>,
    read: Option<SharedString>,
    children: Vec<AnyElement>,
}

impl ScrollArea {
    /// Is where `place` was the last time, even when it was gone in between.
    pub(crate) fn kept_at(mut self, place: Option<ScrollHandle>) -> Self {
        self.kept = place;
        self
    }

    /// For a text with nothing to press: the keyboard can go to it, and scrolls it.
    /// `name` says what it is.
    pub(crate) fn read_by_key(mut self, name: Option<SharedString>) -> Self {
        self.read = name;
        self
    }
}

impl ParentElement for ScrollArea {
    fn extend(&mut self, elements: impl IntoIterator<Item = AnyElement>) {
        self.children.extend(elements);
    }
}

#[derive(Default)]
struct Scrolling {
    handle: ScrollHandle,
    /// Where on the thumb the pointer holds it.
    held: Option<Pixels>,
    /// Where the keyboard was when this was drawn last.
    focused: Option<FocusHandle>,
    /// Whether that was in here.
    has_keyboard: bool,
    /// How far it was scrolled when it was drawn last.
    drawn_at: Pixels,
}

/// Everything on screen that scrolls: what is on the page, and then on each thing that is open
/// over it. What is in something else that scrolls comes after that.
#[derive(Default)]
struct OnScreen {
    layers: Vec<Vec<WeakEntity<Scrolling>>>,
    /// What a screen reader wants to see, which the next drawing shows.
    asks: Option<FocusHandle>,
    /// The one that this drawing shows.
    asked: Option<FocusHandle>,
}

impl Global for OnScreen {}

/// A new drawing of the window begins, and everything in it says anew that it is there.
pub(super) fn begin_drawing(window: &Window, cx: &mut App) {
    begin_reading(cx);
    Places::begin(window, cx);
    let on_screen = cx.default_global::<OnScreen>();
    on_screen.layers = vec![Vec::new()];
    on_screen.asked = on_screen.asks.take();
}

/// Puts the keyboard on something for a screen reader and scrolls to it, as a key does.
pub(super) fn go_to(focus: &FocusHandle, window: &mut Window, cx: &mut App) {
    Places::by_reader(cx);
    cx.default_global::<OnScreen>().asks = Some(focus.clone());
    window.focus(focus, cx);
    window.refresh();
}

/// Goes before something that lies over everything drawn so far.
#[derive(IntoElement)]
pub(super) struct Above;

impl RenderOnce for Above {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        cx.default_global::<OnScreen>().layers.push(Vec::new());
        Empty
    }
}

/// Scrolls with a key that nothing else took: what the keyboard is in, or else what is on
/// top. What is at its end already leaves the key to the next one.
pub(super) fn take_key(key: &Keystroke, window: &mut Window, cx: &mut App) {
    // A space presses a button.
    if key.key == "space" && window.focused(cx).is_some_and(|focus| focus.tab_stop) {
        return;
    }
    let Some(OnScreen { layers, .. }) = cx.try_global::<OnScreen>() else {
        return;
    };
    let areas = layers.iter().flatten().rev();
    let areas = areas.filter_map(WeakEntity::upgrade);
    let around = areas.filter(|area| area.read(cx).has_keyboard);
    let on_top = layers.iter().rev().find(|layer| !layer.is_empty());
    let on_top = on_top.into_iter().flatten().filter_map(WeakEntity::upgrade);
    let mut areas = around.chain(on_top);
    if areas.any(|area| scroll_by_key(&area.read(cx).handle, key)) {
        window.refresh();
    }
}

/// Brings what the keyboard just went to into sight. It stays where it is while the
/// user scrolls away from it.
fn follow_keyboard(state: &Entity<Scrolling>, window: &mut Window, cx: &mut App) {
    let wanted = window.take_autoscroll();
    let focused = window.focused(cx);
    let before = state.update(cx, |state, _| {
        state.has_keyboard = wanted.is_some();
        std::mem::replace(&mut state.focused, focused.clone())
    });
    let Some(mut wanted) = wanted else {
        return;
    };
    let is_asked = cx.default_global::<OnScreen>().asked == focused;
    if is_asked || focused != before && window.last_input_was_keyboard() {
        let handle = &state.read(cx).handle;
        let (view, edge) = (handle.bounds(), LIST_GAP.pixels());
        let over = view.top() - (wanted.top() - edge);
        let under = wanted.bottom() + edge - view.bottom();
        let down = if over > Pixels::ZERO {
            over
        } else {
            // One taller than the view shows its top.
            -under.max(Pixels::ZERO).min(-over)
        };
        if down != Pixels::ZERO {
            let offset = handle.offset();
            handle.set_offset(point(offset.x, offset.y + down));
            wanted.origin.y += down;
            window.defer(cx, |window, _| window.refresh());
        }
    }
    // This can be in something that scrolls, too.
    window.request_autoscroll(wanted);
}

/// Scrolls as far as the key says. Returns whether that was anywhere.
fn scroll_by_key(handle: &ScrollHandle, key: &Keystroke) -> bool {
    if key.modifiers.modified() {
        return false;
    }
    let (now, most) = (handle.offset(), handle.max_offset().y);
    // A little of what was there stays, to go on reading from.
    let page = handle.bounds().size.height - px(KEY_SCROLL);
    let to = match key.key.as_str() {
        "down" => now.y - px(KEY_SCROLL),
        "up" => now.y + px(KEY_SCROLL),
        "pagedown" | "space" => now.y - page,
        "pageup" => now.y + page,
        "home" => Pixels::ZERO,
        "end" => -most,
        _ => return false,
    };
    let to = to.clamp(-most, Pixels::ZERO);
    handle.set_offset(point(now.x, to));
    to != now.y
}

impl RenderOnce for ScrollArea {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let kept = self.kept;
        let state = window.use_keyed_state((self.id.clone(), "scroll"), cx, |_, _| Scrolling {
            handle: kept.unwrap_or_default(),
            ..Scrolling::default()
        });
        begin_part(self.id.clone(), window, cx);
        let on_screen = cx.default_global::<OnScreen>();
        if let Some(layer) = on_screen.layers.last_mut() {
            layer.push(state.downgrade());
        }
        let handle = state.read(cx).handle.clone();
        let its_state = state.clone();
        let on_wheel = state.clone();
        let bar = canvas(
            |_, _, _| {},
            move |track, (), window, cx| draw_bar(&state, track, window, cx),
        );
        let id = self.id.clone();
        let its_handle = handle.clone();
        let area = div()
            .size_full()
            .min_h_0()
            .flex()
            .child(
                div()
                    .on_children_prepainted(move |_, window, cx| {
                        follow_keyboard(&its_state, window, cx);
                    })
                    .id(self.id)
                    // What asked before is not in here.
                    .on_prepaint(|_, window, _| {
                        window.take_autoscroll();
                    })
                    .flex_1()
                    .min_w_0()
                    .overflow_y_scroll()
                    .track_scroll(&handle)
                    // GPUI moved it before this. What it is in stays, until this is at its end.
                    .on_scroll_wheel(move |_, _, cx| {
                        let state = on_wheel.read(cx);
                        let most = state.handle.max_offset().y;
                        let now = state.handle.offset().y.clamp(-most, Pixels::ZERO);
                        if now != state.drawn_at {
                            cx.stop_propagation();
                        }
                    })
                    .children(self.children),
            )
            .child(bar.flex_none().w(px(SCROLLBAR_WIDTH)).corner(Radius::Full));
        let Some(name) = self.read else {
            return area.into_any_element();
        };
        let area = area
            .id((id, "read"))
            .role(Role::Document)
            .aria_label(name)
            .corner(Radius::Chip)
            .focus_visible(|style| style.focus_ring(cx.global::<Ui>()))
            .on_key_down(move |event: &KeyDownEvent, window, cx| {
                if scroll_by_key(&its_handle, &event.keystroke) {
                    cx.stop_propagation();
                    window.refresh();
                }
            });
        tab_stop(area).with_words().into_any_element()
    }
}

/// The part of the track the thumb covers. `None` when everything fits.
fn thumb(handle: &ScrollHandle, track: Bounds<Pixels>) -> Option<Bounds<Pixels>> {
    let hidden = handle.max_offset().y;
    if hidden <= Pixels::ZERO {
        return None;
    }
    let share = track.size.height / (track.size.height + hidden);
    let length = (track.size.height * share).max(px(SCROLL_THUMB_LEAST));
    let along = (-handle.offset().y / hidden).clamp(0.0, 1.0);
    let top = track.top() + (track.size.height - length) * along;
    Some(Bounds::new(
        point(track.left(), top),
        size(track.size.width, length),
    ))
}

fn draw_bar(state: &Entity<Scrolling>, track: Bounds<Pixels>, window: &mut Window, cx: &mut App) {
    let handle = state.update(cx, |state, _| {
        state.drawn_at = state.handle.offset().y;
        state.handle.clone()
    });
    let Some(thumb) = thumb(&handle, track) else {
        return;
    };
    window.paint_quad(
        PaintQuad::new(thumb)
            .corner_radii(track.size.width / 2.0)
            .background(cx.global::<Ui>().color(SCROLL_THUMB)),
    );

    let scroll_to = move |top: Pixels, window: &mut Window| {
        let along = (top - track.top()) / (track.size.height - thumb.size.height);
        let down = handle.max_offset().y * along.clamp(0.0, 1.0);
        handle.set_offset(point(handle.offset().x, -down));
        window.refresh();
    };
    window.on_mouse_event({
        let state = state.clone();
        let scroll_to = scroll_to.clone();
        move |event: &MouseDownEvent, phase, window, cx| {
            if phase != DispatchPhase::Bubble
                || event.button != MouseButton::Left
                || !track.contains(&event.position)
            {
                return;
            }
            cx.stop_propagation();
            let held = if thumb.contains(&event.position) {
                event.position.y - thumb.top()
            } else {
                // Beside the thumb: its middle jumps to the pointer.
                scroll_to(event.position.y - thumb.size.height / 2.0, window);
                thumb.size.height / 2.0
            };
            state.update(cx, |state, _| state.held = Some(held));
        }
    });
    window.on_mouse_event({
        let state = state.clone();
        move |event: &MouseMoveEvent, _, window, cx| {
            if let Some(held) = state.read(cx).held {
                scroll_to(event.position.y - held, window);
            }
        }
    });
    window.on_mouse_event({
        let state = state.clone();
        move |_: &MouseUpEvent, _, _, cx| state.update(cx, |state, _| state.held = None)
    });
}
