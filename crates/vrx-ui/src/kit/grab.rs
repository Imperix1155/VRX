//! The bar at the top of a sheet. Pulled up, the sheet shows more. Pulled down, it shows
//! less, and then it closes.

use std::rc::Rc;

use gpui::{
    App, ClickEvent, Div, ElementId, Entity, FocusHandle, InteractiveElement, KeyDownEvent,
    MouseButton, MouseDownEvent, MouseMoveEvent, MouseUpEvent, ParentElement, Pixels, Role,
    StatefulInteractiveElement, Styled, Window, canvas, div, px,
};

use super::{controls::tip_view, keyboard::in_sight, reader::hears_press};
use crate::{Ui, labels, style::TokenStyle, tokens::*};

/// How far the sheet reaches up from where it ends below. Less than its height while it
/// slides out of the window.
pub(super) struct Reach {
    pub(super) now: Pixels,
    /// Its height when it opens.
    pub(super) low: Pixels,
}

impl Reach {
    /// How tall the sheet is, and how much of that is below where it ends.
    pub(super) fn height_and_hidden(&self) -> (Pixels, Pixels) {
        let height = self.now.max(self.low);
        (height, height - self.now)
    }
}

pub(super) type Close = Rc<dyn Fn(&ClickEvent, &mut Window, &mut App)>;

struct Grab {
    is_tall: bool,
    held: Option<Held>,
    focus: FocusHandle,
}

/// The pointer holds the bar.
#[derive(Clone, Copy)]
struct Held {
    at: Pixels,
    /// How far the sheet reached then.
    from: Pixels,
    /// How far the pointer wants it to, once that moved.
    to: Option<Pixels>,
}

/// What a sheet does when the pointer lets go of its bar.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Rest {
    Low,
    Tall,
    Closed,
}

impl Rest {
    fn after(was_tall: bool, from: Pixels, to: Pixels, low: Pixels) -> Self {
        let up = to - from;
        let enough = px(GRAB_CHANGES_AFTER);
        if to <= low - px(GRAB_CLOSES_AFTER) {
            Self::Closed
        } else if up >= enough || (was_tall && up > -enough) {
            Self::Tall
        } else {
            Self::Low
        }
    }
}

/// The bar, and how far its sheet reaches now.
pub(super) fn grab_bar(
    sheet: impl Into<ElementId>,
    close: Close,
    window: &mut Window,
    cx: &mut App,
) -> (Div, Reach) {
    let sheet = sheet.into();
    let grab = window.use_keyed_state((sheet.clone(), "grab"), cx, |_, cx| Grab {
        is_tall: false,
        held: None,
        focus: cx.focus_handle(),
    });
    let (edge, all) = (WINDOW_PADDING.pixels(), window.viewport_size().height);
    let low = px(SHEET_HEIGHT).min(all - edge * 2.0);
    let tall = (all - edge - px(SHEET_GAP)).max(low);
    let Grab {
        is_tall,
        held,
        ref focus,
    } = *grab.read(cx);
    let focus = focus.clone().tab_index(0).tab_stop(true);

    // It comes from below the window.
    let slide =
        window.use_keyed_transition((sheet, "reach"), cx, Motion::Smooth.slide(), |_, _| {
            -WINDOW_PADDING.pixels()
        });
    let goal = if is_tall { tall } else { low };
    match held.and_then(|held| held.to) {
        Some(to) => slide.jump_to(to.min(tall), cx),
        None if cx.reduce_motion() => slide.jump_to(goal, cx),
        None => {
            slide.update(cx, |reach, _| *reach = goal);
        }
    }
    let now = *slide.evaluate(window, cx);

    let ui = cx.global::<Ui>();
    let (label, tip) = if is_tall {
        (labels::SHOW_LESS, labels::PULL_DOWN)
    } else {
        (labels::SHOW_MORE, labels::PULL_UP)
    };
    let tip = ui.say(tip);
    let (width, height) = GRAB_BAR;
    let color = if held.is_some() {
        INK_MUTED
    } else {
        SCROLL_THUMB
    };
    let line = div()
        .w(px(width))
        .h(px(height))
        .corner(Radius::Full)
        .bg(ui.color(color));
    let line = if focus.is_focused(window) && window.last_input_was_keyboard() {
        line.focus_ring(ui)
    } else {
        line.group_hover(GROUP, |style| style.bg(ui.color(INK_FAINT)))
    };
    let feels = {
        let grab = grab.clone();
        canvas(
            |_, _, _| {},
            move |_, (), window, _| follow_pointer(&grab, low, &close, window),
        )
    };
    let bar = div()
        .id("grab-bar")
        .group(GROUP)
        .role(Role::Button)
        .aria_label(ui.say(label))
        .aria_expanded(is_tall)
        .track_focus(&focus)
        .flex()
        .justify_center()
        .pt(PART_GAP.pixels())
        .pb(ITEM_GAP.pixels())
        .tooltip(move |_, cx| tip_view(tip.into(), cx))
        .child(line)
        .child(feels.absolute());
    let bar = if held.is_some() {
        bar.cursor_grabbing()
    } else {
        bar.cursor_grab()
    };
    let (by_key, by_reader) = (grab.clone(), grab.clone());
    let by_arrow = grab.clone();
    let bar = bar
        .on_mouse_down(
            MouseButton::Left,
            move |event: &MouseDownEvent, window, cx| {
                let held = Held {
                    at: event.position.y,
                    from: now,
                    to: None,
                };
                grab.update(cx, |grab, _| grab.held = Some(held));
                window.refresh();
            },
        )
        .on_click(move |event, window, cx| match event {
            ClickEvent::Keyboard(_) => set(&by_key, None, window, cx),
            // Letting go of the bar does this already.
            ClickEvent::Mouse(_) | ClickEvent::Touch(_) => {}
        })
        .on_key_down(move |event: &KeyDownEvent, window, cx| {
            let is_tall = match event.keystroke.key.as_str() {
                _ if event.keystroke.modifiers.modified() => return,
                "up" => true,
                "down" => false,
                _ => return,
            };
            cx.stop_propagation();
            set(&by_arrow, Some(is_tall), window, cx);
        });
    let bar = hears_press(bar, &focus, move |window, cx| {
        set(&by_reader, None, window, cx);
    });
    let bar = in_sight(bar, focus, window);
    (div().flex_none().child(bar), Reach { now, low })
}

const GROUP: &str = "grab-bar";

/// Makes the sheet tall or not, or the other one of the two.
fn set(grab: &Entity<Grab>, is_tall: Option<bool>, window: &mut Window, cx: &mut App) {
    grab.update(cx, |grab, _| {
        grab.is_tall = is_tall.unwrap_or(!grab.is_tall);
    });
    window.refresh();
}

/// Hears the pointer wherever it goes while it holds the bar.
fn follow_pointer(grab: &Entity<Grab>, low: Pixels, close: &Close, window: &mut Window) {
    window.on_mouse_event({
        let (grab, close) = (grab.clone(), close.clone());
        move |event: &MouseMoveEvent, _, window, cx| {
            let Some(held) = grab.read(cx).held else {
                return;
            };
            if event.pressed_button != Some(MouseButton::Left) {
                return let_go(&grab, low, &close, window, cx);
            }
            let up = held.at - event.position.y;
            if held.to.is_some() || up.abs() >= px(GRAB_SLACK) {
                let to = Some(held.from + up);
                grab.update(cx, |grab, _| grab.held = Some(Held { to, ..held }));
                window.refresh();
            }
        }
    });
    window.on_mouse_event({
        let (grab, close) = (grab.clone(), close.clone());
        move |event: &MouseUpEvent, _, window, cx| {
            if event.button == MouseButton::Left {
                let_go(&grab, low, &close, window, cx);
            }
        }
    });
}

fn let_go(grab: &Entity<Grab>, low: Pixels, close: &Close, window: &mut Window, cx: &mut App) {
    let (was_tall, held) = grab.update(cx, |grab, _| (grab.is_tall, grab.held.take()));
    let Some(held) = held else {
        return;
    };
    let Some(to) = held.to else {
        return set(grab, None, window, cx);
    };
    match Rest::after(was_tall, held.from, to, low) {
        Rest::Low => set(grab, Some(false), window, cx),
        Rest::Tall => set(grab, Some(true), window, cx),
        Rest::Closed => close(&ClickEvent::default(), window, cx),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LITTLE: Pixels = px(GRAB_SLACK);
    const ENOUGH: Pixels = px(GRAB_CHANGES_AFTER);
    const LOW: Pixels = px(SHEET_HEIGHT);

    #[test]
    fn a_short_pull_changes_nothing() {
        let (tall, closes) = (LOW * 2.0, px(GRAB_CLOSES_AFTER));
        let cases = [
            (false, LOW, LOW + ENOUGH - LITTLE, Rest::Low),
            (false, LOW, LOW + ENOUGH, Rest::Tall),
            (false, LOW, LOW - closes + LITTLE, Rest::Low),
            (false, LOW, LOW - closes, Rest::Closed),
            (true, tall, tall - ENOUGH + LITTLE, Rest::Tall),
            (true, tall, tall - ENOUGH, Rest::Low),
            (true, tall, LOW - closes, Rest::Closed),
        ];
        for (was_tall, from, to, expected) in cases {
            assert_eq!(Rest::after(was_tall, from, to, LOW), expected, "{to}");
        }
    }

    #[test]
    fn a_sheet_slides_out_below() {
        let reach = |now| Reach { now, low: LOW }.height_and_hidden();
        assert_eq!(reach(LOW + ENOUGH), (LOW + ENOUGH, Pixels::ZERO));
        assert_eq!(reach(LOW - ENOUGH), (LOW, ENOUGH));
    }
}
