//! Things the user puts in another order, by dragging them or with the arrow keys,
//! and things of different widths beside each other.

use std::{cell::Cell, collections::HashMap, rc::Rc};

use gpui::{
    AnyElement, App, AppContext, Context, Div, DragMoveEvent, DropListener, ElementId, EmptyView,
    Entity, InteractiveElement, IntoElement, KeyDownEvent, MouseButton, ParentElement, Pixels,
    Point, Render, RenderOnce, Role, SharedString, Stateful, StatefulInteractiveElement, Styled,
    Window, deferred, div, point, px,
};

use crate::{
    Ui, labels,
    style::{Pane, TokenStyle},
    tokens::*,
};

use super::{
    Icon, Pill, RowWidth, controls::tip_view, icon, keyboard::tab_stop, layout::page_room, stepper,
    written,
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
struct Carried {
    name: SharedString,
}

impl Render for Carried {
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
                cx.new(|_| Carried { name: name.clone() })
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

/// Something of a certain width. It hears how wide a row of picture cards in it is.
pub type Tile<'a> = Box<dyn FnOnce(RowWidth) -> AnyElement + 'a>;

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
    let tiles = tiles.map(|(columns, tile)| (columns, tile(width_of(columns, window))));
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
        let press = self.right_press;
        let tiles = self.tiles.into_iter().enumerate();
        let tiles = tiles.map(|(index, (columns, tile))| {
            let tile = in_columns(columns, window).child(tile);
            match press.clone() {
                Some(press) => tile.on_mouse_down(MouseButton::Right, move |event, window, cx| {
                    cx.stop_propagation();
                    press(index, event.position, window, cx);
                }),
                None => tile,
            }
        });
        rows(window).children(tiles)
    }
}

/// Rows of things that share their columns.
fn rows(window: &Window) -> Div {
    let all = if stacks(window) { 1 } else { ROW_COLUMNS };
    div().grid().grid_cols(all).spaced(PANEL_GAP)
}

/// Holds something in [`rows`] that takes this many columns.
fn in_columns(columns: u16, window: &Window) -> Div {
    let columns = if stacks(window) { 1 } else { columns };
    div().min_w_0().flex().flex_col().col_span(columns)
}

/// Whether a page has no room for things beside each other.
fn stacks(window: &Window) -> bool {
    page_room(window) < px(TILES_LEAST)
}

/// How wide one of a row's columns is, with the gap after it.
fn column(window: &Window) -> Pixels {
    (page_room(window) + PANEL_GAP.pixels()) / f32::from(ROW_COLUMNS)
}

/// How wide something is that takes this many columns.
fn width_of(columns: u16, window: &Window) -> RowWidth {
    RowWidth(column(window) * f32::from(columns) - PANEL_GAP.pixels())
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

/// The same while the user arranges them: each is as wide as they want it, and a row keeps
/// the room that is left.
///
/// The pointer takes a card along. An outline is where it would go, and the others make room.
pub fn arranged_tiles(
    order: &Order,
    cards: impl IntoIterator<Item = ArrangedCard>,
) -> ArrangedTiles {
    ArrangedTiles {
        order: order.clone(),
        cards: cards.into_iter().collect(),
    }
}

#[derive(IntoElement)]
pub struct ArrangedTiles {
    order: Order,
    cards: Vec<ArrangedCard>,
}

/// The card that the pointer holds.
struct HeldCard {
    card: ElementId,
    /// Where on the card that is.
    grip: Cell<Point<Pixels>>,
}

/// How many columns a card takes, and how tall it is by itself. Beside a taller one it gets
/// as tall as that.
type CardSize = (u16, Pixels);

/// What the cards were like when they were drawn last.
#[derive(Default)]
struct Drawn {
    /// The corner that they all begin at.
    corner: Point<Pixels>,
    order: Vec<ElementId>,
    heights: HashMap<ElementId, Pixels>,
    /// The one that the pointer took last. It lies over the others until it is in its place.
    taken: Option<ElementId>,
    is_held: bool,
    /// Where the pointer was pressed last.
    pressed: Point<Pixels>,
}

/// Where the pointer takes a card.
struct Way {
    from: usize,
    to: usize,
    /// Where its corner is now.
    at: Point<Pixels>,
}

impl ArrangedTiles {
    fn sizes(&self, drawn: &Drawn, window: &Window) -> Vec<CardSize> {
        let is_stacked = stacks(window);
        let sizes = self.cards.iter().map(|card| {
            let columns = if is_stacked {
                ROW_COLUMNS
            } else {
                card.share.columns()
            };
            let height = drawn.heights.get(&card.id).copied();
            (columns, height.unwrap_or_default())
        });
        sizes.collect()
    }

    /// `None` while the pointer holds none of these.
    fn way(&self, drawn: &Drawn, window: &Window, cx: &App) -> Option<Way> {
        let drag = cx.active_drag()?;
        let held: &HeldCard = drag.value.downcast_ref()?;
        let from = self.cards.iter().position(|card| card.id == held.card)?;
        let at = window.mouse_position() - held.grip.get() - drawn.corner;
        let to = landing(&self.sizes(drawn, window), from, at, column(window));
        Some(Way { from, to, at })
    }
}

impl RenderOnce for ArrangedTiles {
    fn render(mut self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let drawn = window.use_keyed_state(self.order.name, cx, |_, _| Drawn::default());
        let way = self.way(drawn.read(cx), window, cx);
        if let Some(Way { from, to, .. }) = way {
            put(&mut self.cards, from, to);
        }
        let places = placed(self.sizes(drawn.read(cx), window), column(window));
        let held = way.as_ref().map(|way| way.to);
        let (slides, taken) = drawn.update(cx, |drawn, _| {
            let now: Vec<_> = self.cards.iter().map(|card| card.id.clone()).collect();
            // Also from where the pointer let go.
            let slides = drawn.order != now || drawn.is_held;
            if let Some(held) = held.and_then(|held| now.get(held)) {
                drawn.taken = Some(held.clone());
            }
            drawn.is_held = held.is_some();
            drawn.order = now;
            (slides, drawn.taken.clone())
        });

        let cards = self.cards.into_iter().zip(places).enumerate();
        let cards = cards.map(|(index, (card, place))| {
            let at = way.as_ref().filter(|way| way.to == index).map(|way| way.at);
            let off = slid(&card.id, place, at, slides, window, cx);
            let is_on_its_way = at.is_some() || off != Point::default();
            let is_over = is_on_its_way && taken.as_ref() == Some(&card.id);
            let ui = cx.global::<Ui>();
            let outline = at.map(|_| div().absolute().inset_0().outline(Radius::Row, ui));
            let cell = in_columns(card.share.columns(), window).relative();
            let card = div()
                .relative()
                .left(off.x)
                .top(off.y)
                .flex()
                .flex_col()
                .child(card.drawn(is_over, &drawn, window, cx));
            let cell = cell.children(outline);
            if is_over {
                cell.child(deferred(card))
            } else {
                cell.child(card.flex_1())
            }
        });
        let cards: Vec<_> = cards.collect();

        let go = self.order.go;
        let is_held = held.is_some();
        // Anywhere in the window, the pointer is nearest to one of the places.
        let lands = DropListener::<HeldCard>::default()
            .can_drop_anywhere(move |_, _, _, _| is_held)
            .on_drop(move |_, _, window, cx| {
                if let Some(Way { from, to, .. }) = way
                    && from != to
                {
                    go(from, to, window, cx);
                }
            });
        rows(window)
            .id(self.order.name)
            .on_prepaint(move |rows, _, cx| {
                drawn.update(cx, |drawn, _| drawn.corner = rows.bounds.origin);
            })
            .on_drop_alt(lands)
            .children(cards)
    }
}

/// How far a card is from its `place` right now: where the pointer holds it, or on its way.
/// Without `slides` it is there at once, as when another card gets wider or taller.
fn slid(
    card: &ElementId,
    place: Point<Pixels>,
    held_at: Option<Point<Pixels>>,
    slides: bool,
    window: &mut Window,
    cx: &mut App,
) -> Point<Pixels> {
    let slide = window.use_keyed_transition(
        (card.clone(), "place"),
        cx,
        Motion::Smooth.slide(),
        move |_, _| place,
    );
    if let Some(at) = held_at {
        slide.jump_to(at, cx);
    } else if slides && !cx.reduce_motion() {
        slide.update(cx, |goal, _| *goal = place);
    } else if *slide.read_goal(cx) != place {
        slide.jump_to(place, cx);
    }
    let now = *slide.evaluate(window, cx);
    now - place
}

/// Takes one out and puts it where it is number `to`.
fn put<T>(all: &mut Vec<T>, from: usize, to: usize) {
    let one = all.remove(from);
    all.insert(to.min(all.len()), one);
}

/// Where the corner of each card is, as [`rows`] place them.
fn placed(cards: impl IntoIterator<Item = CardSize>, column: Pixels) -> Vec<Point<Pixels>> {
    let mut places = Vec::new();
    let (mut taken, mut top, mut tallest) = (0, Pixels::ZERO, Pixels::ZERO);
    for (columns, height) in cards {
        if taken + columns > ROW_COLUMNS {
            top += tallest + PANEL_GAP.pixels();
            (taken, tallest) = (0, Pixels::ZERO);
        }
        places.push(point(column * f32::from(taken), top));
        taken += columns;
        tallest = tallest.max(height);
    }
    places
}

/// Which place a card gets when its corner is `at`: the one that is nearest to there. Of
/// several, it is the one that moves the others least.
///
/// It only depends on where the pointer is and not on how the cards lie meanwhile, so they
/// never jump back and forth under it.
fn landing(cards: &[CardSize], from: usize, at: Point<Pixels>, column: Pixels) -> usize {
    let home = placed(cards.iter().copied(), column);
    let far = |to: usize| {
        let mut order: Vec<_> = cards.iter().copied().zip(home.iter().copied()).collect();
        put(&mut order, from, to);
        let places = placed(order.iter().map(|(card, _)| *card), column);
        let off = places.get(to).map(|place| (*place - at).magnitude());
        let moves = order.iter().zip(&places);
        let moves = moves.map(|((_, home), place)| (*place - *home).magnitude());
        (off.unwrap_or(f64::MAX).round(), moves.sum::<f64>())
    };
    let places = (0..cards.len()).map(|to| (to, far(to)));
    let nearest = places.min_by(|(_, one), (_, other)| {
        let by_place = one.0.total_cmp(&other.0);
        by_place.then(one.1.total_cmp(&other.1))
    });
    nearest.map_or(from, |(to, _)| to)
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
    widen: Widen,
}

impl HeldEdge {
    /// How wide the card is with the pointer here.
    fn share(&self, pointer: Pixels, window: &Window) -> Share {
        let moved = (pointer - self.at.get()) / column(window);
        nearest(f32::from(self.from.columns()) + moved)
    }
}

/// Lets go of what the pointer drags, as if it had never been taken. `false` when that is
/// nothing.
pub(super) fn put_back(window: &mut Window, cx: &mut App) -> bool {
    let Some(held) = cx.stop_drag(window) else {
        return false;
    };
    window.refresh();
    // A card gets wider while its side is held. Everything else waits until it is let go.
    if let Some(edge) = held.downcast_ref::<HeldEdge>() {
        (edge.widen)(edge.from, window, cx);
    }
    true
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
        widen: widen.clone(),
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

impl ArrangedCard {
    /// `is_over` while the pointer takes it over the others.
    fn drawn(
        self,
        is_over: bool,
        drawn: &Entity<Drawn>,
        window: &Window,
        cx: &App,
    ) -> impl IntoElement + use<> {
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
        let content = div()
            .w_full()
            .flex()
            .flex_col()
            .items_start()
            .spaced(ITEM_GAP)
            .child(tab_stop(handle))
            .children(self.pill)
            .child(width.says(words, (labels::NARROWER, labels::WIDER)))
            .children(self.children);
        let content = measured(content, self.id.clone(), drawn);
        let held = HeldCard {
            card: self.id.clone(),
            grip: Cell::default(),
        };
        let (pressing, pressed) = (drawn.clone(), drawn.clone());
        let glass = if is_over {
            Glass::Modal
        } else {
            Glass::LitCard
        };
        div()
            .id(self.id.clone())
            .relative()
            .flex_1()
            .pane(glass, Radius::Row, ui)
            .pad(CARD_PADDING)
            .cursor_grab()
            .capture_any_mouse_down(move |event, _, cx| {
                pressing.update(cx, |drawn, _| drawn.pressed = event.position);
            })
            .on_drag(held, move |held, inside, window, cx| {
                // A quick pointer is far away already when this begins.
                let ahead = window.mouse_position() - pressed.read(cx).pressed;
                held.grip.set(inside - ahead);
                cx.new(|_| EmptyView)
            })
            .child(content)
            .children(edge)
    }
}

/// Writes down how tall a card is with this in it.
fn measured(content: Div, card: ElementId, drawn: &Entity<Drawn>) -> Div {
    let drawn = drawn.clone();
    content.on_children_prepainted(move |parts, _, cx| {
        let Some((first, last)) = parts.first().zip(parts.last()) else {
            return;
        };
        let around = (CARD_PADDING.pixels() + px(BORDER)) * 2.0;
        let height = last.bottom() - first.top() + around;
        drawn.update(cx, |drawn, _| drawn.heights.insert(card.clone(), height));
    })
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

    /// How wide a column is in these checks, and how tall a card.
    const SIDE: f32 = 100.0;

    /// Cards of these widths.
    fn cards(shares: &[Share]) -> Vec<CardSize> {
        shares.iter().map(|it| (it.columns(), px(SIDE))).collect()
    }

    /// The top of a row.
    fn row(number: u16) -> Pixels {
        (px(SIDE) + PANEL_GAP.pixels()) * f32::from(number)
    }

    #[test]
    fn a_card_goes_where_its_corner_is_nearest() {
        use Share::{Full, Half, Third, TwoThirds};
        let column = px(SIDE);
        let shares = [Full, Half, Half, Third, TwoThirds];
        let little = PANEL_GAP.pixels();
        // From which place, to which corner, and the place it gets.
        let cases = [
            (0, (Pixels::ZERO, row(0)), 0),
            (0, (Pixels::ZERO, row(0) + little), 0),
            // The two that share a row stay together.
            (0, (Pixels::ZERO, row(1)), 2),
            (0, (Pixels::ZERO, row(2) + little), 4),
            (1, (Pixels::ZERO, row(0)), 0),
            // Left and right in a row are two places.
            (1, (column * 3.0, row(1)), 2),
            (2, (Pixels::ZERO, row(1)), 1),
            (4, (Pixels::ZERO, row(2)), 3),
            // Far outside, it is still the nearest one.
            (3, (px(SIDE * -9.0), px(SIDE * -9.0)), 0),
            (0, (px(SIDE * 9.0), px(SIDE * 90.0)), 4),
        ];
        for (from, (x, y), expected) in cases {
            let to = landing(&cards(&shares), from, point(x, y), column);
            assert_eq!(to, expected, "{from} at {x}, {y}");
        }
        assert_eq!(landing(&[], 0, Point::default(), column), 0);
    }

    #[test]
    fn a_card_that_is_not_moved_stays() {
        use Share::{Full, Half, Third, TwoThirds};
        let column = px(SIDE);
        for shares in [
            [Full, Full, Full, Full],
            [Half, Half, Half, Half],
            [Full, Third, TwoThirds, Half],
            [Third, Third, Third, Third],
            [TwoThirds, Half, Third, Full],
        ] {
            let cards = cards(&shares);
            let places = placed(cards.iter().copied(), column);
            for (from, place) in places.into_iter().enumerate() {
                assert_eq!(landing(&cards, from, place, column), from, "{shares:?}");
            }
        }
    }

    #[test]
    fn a_row_is_as_tall_as_the_tallest_in_it() {
        let gap = PANEL_GAP.pixels();
        let cards = [(3, 1.0), (3, 2.0), (6, 1.0), (2, 1.0)];
        let cards = cards.map(|(columns, tall)| (columns, px(SIDE * tall)));
        let places = placed(cards, px(SIDE));
        let below = px(SIDE * 2.0) + gap;
        let expected = [
            point(Pixels::ZERO, Pixels::ZERO),
            point(px(SIDE * 3.0), Pixels::ZERO),
            point(Pixels::ZERO, below),
            point(Pixels::ZERO, below + px(SIDE) + gap),
        ];
        assert_eq!(places, expected);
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
