//! Things the user puts in another order, by dragging them or with the arrow keys,
//! and things of different widths beside each other.

use std::{cell::Cell, rc::Rc};

use gpui::{
    AnyElement, App, AppContext, Context, Div, DragMoveEvent, ElementId, EmptyView,
    InteractiveElement, IntoElement, KeyDownEvent, MouseButton, ParentElement, Pixels, Point,
    Render, RenderOnce, Role, SharedString, Stateful, StatefulInteractiveElement, Styled, Window,
    div, px,
};

use crate::{
    Ui, labels,
    style::{Pane, TokenStyle},
    tokens::*,
};

use super::{
    Icon, Pill, controls::tip_view, icon, keyboard::tab_stop, layout::page_room, stepper, written,
};

type Move = Rc<dyn Fn(usize, usize, &mut Window, &mut App)>;
type Widen = Rc<dyn Fn(Share, &mut Window, &mut App)>;
type PressOne = Rc<dyn Fn(usize, Point<Pixels>, &mut Window, &mut App)>;

/// A set of things that can change places. Give it to each of them.
///
/// `on_move` gets the place something had, and the one it goes to.
pub fn order(
    name: &'static str,
    count: usize,
    on_move: impl Fn(usize, usize, &mut Window, &mut App) + 'static,
) -> Order {
    Order {
        name,
        count,
        go: Rc::new(on_move),
    }
}

#[derive(Clone)]
pub struct Order {
    name: &'static str,
    count: usize,
    go: Move,
}

/// What the pointer holds.
struct Held {
    order: &'static str,
    from: usize,
}

/// How that looks on its way.
struct Ghost {
    name: SharedString,
}

impl Render for Ghost {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        div()
            .flex()
            .items_center()
            .spaced(ITEM_GAP)
            .control_height(ControlSize::Tall)
            .pad_x(CONTROL_PADDING_X)
            .pane(Glass::Modal, Radius::Control, ui)
            .text_role(TextRole::CardTitle)
            .ink(Ink::Primary, ui)
            .child(icon(Icon::Grip))
            .child(written(self.name.clone()))
    }
}

impl Order {
    /// Lets the pointer take `piece` and put another one of the set there.
    pub(super) fn drags(
        &self,
        piece: Stateful<Div>,
        index: usize,
        name: &SharedString,
        ui: &Ui,
    ) -> Stateful<Div> {
        let (order, go, name) = (self.name, self.go.clone(), name.clone());
        let edge = ui.color(CHOSEN_EDGE);
        let held = Held { order, from: index };
        let takes = move |held: &Held| held.order == order && held.from != index;
        piece
            .on_drag(held, move |_, _, _, cx| {
                cx.new(|_| Ghost { name: name.clone() })
            })
            .can_drop(move |held, _, _| held.downcast_ref::<Held>().is_some_and(takes))
            .drag_over::<Held>(move |style, _, _, _| style.border_color(edge))
            .on_drop(move |held: &Held, window, cx| go(held.from, index, window, cx))
    }

    /// Lets the arrow keys move it, and says where it is.
    pub(super) fn keys(&self, piece: Stateful<Div>, index: usize) -> Stateful<Div> {
        let (go, count) = (self.go.clone(), self.count);
        piece
            // It counts from 0 for the computer.
            .aria_position_in_set(index)
            .aria_size_of_set(count)
            .on_key_down(move |event: &KeyDownEvent, window, cx| {
                let to = match event.keystroke.key.as_str() {
                    _ if event.keystroke.modifiers.modified() => return,
                    "up" => index.checked_sub(1),
                    "down" => Some(index + 1).filter(|to| *to < count),
                    _ => return,
                };
                cx.stop_propagation();
                if let Some(to) = to {
                    go(index, to, window, cx);
                }
            })
    }
}

/// Something of a certain width. It hears how many picture cards fit beside each
/// other in it.
pub type Tile<'a> = Box<dyn FnOnce(usize) -> AnyElement + 'a>;

/// How wide something is among others.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Width {
    pub share: Share,
    /// It takes the room that is left in its row, too.
    pub fills: bool,
}

/// Things of different widths in rows.
pub fn tiles<'a>(tiles: impl IntoIterator<Item = (Width, Tile<'a>)>, window: &Window) -> Tiles {
    let (widths, tiles): (Vec<Width>, Vec<Tile<'a>>) = tiles.into_iter().unzip();
    let columns = if stacks(window) {
        vec![ROW_COLUMNS; widths.len()]
    } else {
        filled(&widths)
    };
    let tiles = columns.into_iter().zip(tiles);
    let tiles = tiles.map(|(columns, tile)| (columns, tile(cards_beside(columns, window))));
    Tiles {
        tiles: tiles.collect(),
        right_press: None,
    }
}

/// The same while the user arranges them: each is as wide as they want it, and a row
/// keeps the room that is left.
pub fn arranged_tiles(tiles: impl IntoIterator<Item = (Share, ArrangedCard)>) -> Tiles {
    let tiles = tiles.into_iter();
    let tiles = tiles.map(|(share, card)| (share.columns(), card.into_any_element()));
    Tiles {
        tiles: tiles.collect(),
        right_press: None,
    }
}

#[derive(IntoElement)]
pub struct Tiles {
    tiles: Vec<(u16, AnyElement)>,
    right_press: Option<PressOne>,
}

impl Tiles {
    /// What the other mouse button does on one of them. It hears which one that is, and
    /// where the pointer is. What they are in hears nothing.
    pub fn on_right_press(
        mut self,
        press: impl Fn(usize, Point<Pixels>, &mut Window, &mut App) + 'static,
    ) -> Self {
        self.right_press = Some(Rc::new(press));
        self
    }
}

impl RenderOnce for Tiles {
    fn render(self, window: &mut Window, _cx: &mut App) -> impl IntoElement {
        let all = if stacks(window) { 1 } else { ROW_COLUMNS };
        let press = self.right_press;
        let tiles = self.tiles.into_iter().enumerate();
        let tiles = tiles.map(|(index, (columns, tile))| {
            let tile = div().min_w_0().flex().flex_col().child(tile);
            let tile = tile.col_span(columns.min(all));
            match press.clone() {
                Some(press) => tile.on_mouse_down(MouseButton::Right, move |event, window, cx| {
                    cx.stop_propagation();
                    press(index, event.position, window, cx);
                }),
                None => tile,
            }
        });
        div()
            .grid()
            .grid_cols(all)
            .spaced(PANEL_GAP)
            .children(tiles)
    }
}

/// Whether a page has no room for things beside each other.
fn stacks(window: &Window) -> bool {
    page_room(window) < px(TILES_LEAST)
}

/// How wide one of a row's columns is, with the gap after it.
fn column(window: &Window) -> Pixels {
    (page_room(window) + PANEL_GAP.pixels()) / f32::from(ROW_COLUMNS)
}

/// How many picture cards fit beside each other in something this wide.
fn cards_beside(columns: u16, window: &Window) -> usize {
    let width = column(window) * f32::from(columns) - PANEL_GAP.pixels();
    let gap = PICTURE_GAP.pixels();
    let cards = (width + gap) / (px(PICTURE_CARD_LEAST) + gap);
    cards.floor().max(1.0) as usize
}

/// How many columns each takes. What is left of a row goes in turns to the things in it
/// that want more.
fn filled(widths: &[Width]) -> Vec<u16> {
    let mut filled = Vec::new();
    let mut row: Vec<(u16, bool)> = Vec::new();
    let taken = |row: &[(u16, bool)]| row.iter().map(|(columns, _)| columns).sum::<u16>();
    let finish = |row: &mut Vec<(u16, bool)>, filled: &mut Vec<u16>| {
        let left = ROW_COLUMNS - taken(row);
        let mut fill: Vec<&mut u16> = row
            .iter_mut()
            .filter_map(|(columns, fills)| fills.then_some(columns))
            .collect();
        for turn in 0..usize::from(left) {
            let count = fill.len().max(1);
            if let Some(columns) = fill.get_mut(turn % count) {
                **columns += 1;
            }
        }
        filled.extend(row.drain(..).map(|(columns, _)| columns));
    };
    for width in widths {
        let columns = width.share.columns();
        if taken(&row) + columns > ROW_COLUMNS {
            finish(&mut row, &mut filled);
        }
        row.push((columns, width.fills));
    }
    finish(&mut row, &mut filled);
    filled
}

/// The share that is nearest to this many columns.
fn nearest(columns: f32) -> Share {
    let off = |share: &Share| (f32::from(share.columns()) - columns).abs();
    let nearest = Share::ALL.into_iter();
    let nearest = nearest.min_by(|one, other| off(one).total_cmp(&off(other)));
    nearest.unwrap_or(Share::Full)
}

/// The side of a card that the pointer holds.
struct HeldEdge {
    card: ElementId,
    /// How wide the card was, and where its side was.
    from: Share,
    at: Cell<Pixels>,
}

impl HeldEdge {
    /// How wide the card is with the pointer here.
    fn share(&self, pointer: Pixels, window: &Window) -> Share {
        let moved = (pointer - self.at.get()) / column(window);
        nearest(f32::from(self.from.columns()) + moved)
    }
}

/// The side of a card. Dragging it makes the card wider or narrower.
fn edge(
    card: ElementId,
    name: &SharedString,
    share: Share,
    widen: Widen,
    ui: &Ui,
) -> Stateful<Div> {
    let held = HeldEdge {
        card: card.clone(),
        from: share,
        at: Cell::default(),
    };
    let by_first = widen.clone();
    let follow = move |event: &DragMoveEvent<HeldEdge>, window: &mut Window, cx: &mut App| {
        // The keyboard can move the card meanwhile, so its place does not say which it is.
        let held = event.drag(cx);
        if held.card != card {
            return;
        }
        let to = held.share(event.event.position.x, window);
        if to != share {
            widen(to, window, cx);
        }
    };
    let tip = ui.say(labels::PULL_WIDER);
    div()
        .id("edge")
        .role(Role::Splitter)
        .aria_label(labels::fill(ui.say(labels::WIDTH_OF), name))
        .group(EDGE)
        .absolute()
        .top_0()
        .bottom_0()
        .right_0()
        .w(CARD_PADDING.pixels())
        .flex()
        .items_center()
        .justify_center()
        .cursor_ew_resize()
        .tooltip(move |_, cx| tip_view(tip.into(), cx))
        .on_drag(held, move |held, inside, window, cx| {
            // A quick pointer is far away already when this begins.
            let pointer = window.mouse_position().x;
            held.at
                .set(pointer - inside.x + CARD_PADDING.pixels() / 2.0);
            let to = held.share(pointer, window);
            if to != share {
                by_first(to, window, cx);
            }
            cx.new(|_| EmptyView)
        })
        .on_drag_move(follow)
        .child(
            div()
                .set_size(EDGE_BAR)
                .corner(Radius::Full)
                .bg(ui.color(SCROLL_THUMB))
                .group_hover(EDGE, |style| style.bg(ui.color(INK_FAINT))),
        )
}

const EDGE: &str = "edge";

/// What stands for something while the user arranges it: its name, how wide it is,
/// and the controls put in it.
pub fn arranged_card(
    id: impl Into<ElementId>,
    name: impl Into<SharedString>,
    (order, index): (&Order, usize),
    share: Share,
    on_widen: impl Fn(Share, &mut Window, &mut App) + 'static,
) -> ArrangedCard {
    ArrangedCard {
        id: id.into(),
        name: name.into(),
        order: order.clone(),
        index,
        share,
        widen: Rc::new(on_widen),
        pill: None,
        children: Vec::new(),
    }
}

#[derive(IntoElement)]
pub struct ArrangedCard {
    id: ElementId,
    name: SharedString,
    order: Order,
    index: usize,
    share: Share,
    widen: Widen,
    pill: Option<Pill>,
    children: Vec<AnyElement>,
}

impl ArrangedCard {
    /// Goes after the name.
    pub fn pill(mut self, pill: Option<Pill>) -> Self {
        self.pill = pill;
        self
    }
}

impl ParentElement for ArrangedCard {
    fn extend(&mut self, elements: impl IntoIterator<Item = AnyElement>) {
        self.children.extend(elements);
    }
}

impl RenderOnce for ArrangedCard {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let words = labels::share(self.share, ui.language);
        // Under each other they all are as wide as the page.
        let edge = (!stacks(window)).then(|| {
            let id = self.id.clone();
            edge(id, &self.name, self.share, self.widen.clone(), ui)
        });
        let at = Share::ALL.iter().position(|share| *share == self.share);
        let at = at.unwrap_or_default();
        let last = Share::ALL.len() - 1;
        let (by_button, by_key) = (self.widen.clone(), self.widen);
        let width = stepper(
            "width",
            labels::fill(ui.say(labels::WIDTH_OF), &self.name),
            at as u32,
            (0, last as u32),
            move |to, window, cx| {
                if let Some(share) = Share::ALL.get(to as usize) {
                    by_button(*share, window, cx);
                }
            },
        );
        let label = SharedString::from(format!("{}, {words}", self.name));
        let handle = div()
            .id("handle")
            .role(Role::Button)
            .aria_label(label)
            .flex()
            .items_center()
            .spaced(ITEM_GAP)
            .corner(Radius::Chip)
            .text_role(TextRole::CardTitle)
            .ink(Ink::Primary, ui)
            .focus_visible(|style| style.focus_ring(ui))
            .on_key_down(move |event: &KeyDownEvent, window, cx| {
                let to = match event.keystroke.key.as_str() {
                    _ if event.keystroke.modifiers.modified() => return,
                    "left" => at.checked_sub(1),
                    "right" => Some(at + 1),
                    _ => return,
                };
                cx.stop_propagation();
                if let Some(share) = to.and_then(|to| Share::ALL.get(to)) {
                    by_key(*share, window, cx);
                }
            })
            .child(icon(Icon::Grip))
            .child(div().min_w_0().truncate().child(written(self.name.clone())));
        let handle = self.order.keys(handle, self.index);
        let card = div()
            .id(self.id)
            .relative()
            .flex_1()
            .flex()
            .flex_col()
            .items_start()
            .spaced(ITEM_GAP)
            .pane(Glass::LitCard, Radius::Row, ui)
            .pad(CARD_PADDING)
            .cursor_grab();
        self.order
            .drags(card, self.index, &self.name, ui)
            .child(tab_stop(handle))
            .children(self.pill)
            .child(width.says(words, (labels::NARROWER, labels::WIDER)))
            .children(self.children)
            .children(edge)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_row_with_room_left_is_filled() {
        use Share::{Full, Half, Third, TwoThirds};
        let cases: [(&[Share], &[u16]); 7] = [
            (&[Full, Full], &[6, 6]),
            (&[Half, Half, Half], &[3, 3, 6]),
            (&[Third, Third], &[3, 3]),
            (&[Third, Half, Full], &[3, 3, 6]),
            (&[TwoThirds, Half, Third], &[6, 4, 2]),
            (&[Third, TwoThirds, Third, Third, Third], &[2, 4, 2, 2, 2]),
            (&[], &[]),
        ];
        for (shares, expected) in cases {
            let widths = shares.iter().map(|&share| Width { share, fills: true });
            let widths: Vec<Width> = widths.collect();
            assert_eq!(filled(&widths), expected, "{shares:?}");
        }
    }

    #[test]
    fn an_edge_goes_to_the_nearest_width() {
        let cases = [
            (-1.0, Share::Third),
            (2.4, Share::Third),
            (2.6, Share::Half),
            (4.4, Share::TwoThirds),
            (5.1, Share::Full),
            (9.0, Share::Full),
        ];
        for (columns, expected) in cases {
            assert_eq!(nearest(columns), expected, "{columns}");
        }
    }

    #[test]
    fn what_keeps_its_width_leaves_the_room_to_others() {
        let wide = |share, fills| Width { share, fills };
        let third = |fills| wide(Share::Third, fills);
        assert_eq!(filled(&[third(false)]), [2]);
        assert_eq!(filled(&[third(false), third(true)]), [2, 4]);
        assert_eq!(filled(&[third(false), third(false)]), [2, 2]);
        let full = wide(Share::Full, false);
        assert_eq!(filled(&[third(false), full, third(true)]), [2, 6, 6]);
    }
}
