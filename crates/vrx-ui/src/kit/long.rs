//! Lists that may be too long to build whole. They take the room that all their
//! rows need, but build only the rows that can be seen.

use std::{collections::BTreeMap, ops::Range, rc::Rc};

use gpui::{
    AnyElement, App, AvailableSpace, Bounds, Element, ElementId, FocusHandle, GlobalElementId,
    InspectorElementId, InteractiveElement, IntoElement, KeyDownEvent, LayoutId, ParentElement,
    Pixels, RenderOnce, ScrollWheelEvent, Size, Style, Styled, Window, div, point, size,
};

use crate::{style::TokenStyle, tokens::*};

use super::{PictureCard, RowWidth, keyboard::RowKeys, page_room, row_width};

/// Makes the row at this place.
type BuildRow = Box<dyn Fn(usize, &mut Window, &mut App) -> AnyElement>;
/// Makes the card at this place, which gets this wide.
type BuildCard = Box<dyn Fn(usize, Pixels, &mut App) -> PictureCard>;

/// Rows close together, however many there are. Rows of the same `kind` are
/// equally tall. It only works on a page, which gives it its width, and in a
/// [`popup_page`](super::popup_page) with rows that never need a second line.
pub fn long_list<T: 'static, Row: IntoElement>(
    rows: Rc<[T]>,
    kind: fn(&T) -> usize,
    build: impl Fn(&T, &mut Window, &mut App) -> Row + 'static,
) -> LongList {
    LongList {
        kinds: rows.iter().map(kind).collect(),
        gap: LIST_GAP,
        build: Box::new(move |index, window, cx| {
            build(&rows[index], window, cx).into_any_element()
        }),
    }
}

pub struct LongList {
    kinds: Vec<usize>,
    gap: Space,
    build: BuildRow,
}

/// Where each row begins, and how tall it is.
pub struct Rows(Vec<(Pixels, Pixels)>);

impl Rows {
    /// The rows between two heights, and one more on both sides for whoever goes
    /// from row to row with the keyboard.
    fn seen(&self, from: Pixels, to: Pixels) -> Range<usize> {
        let over = self
            .0
            .partition_point(|(top, height)| *top + *height < from);
        let last = self.0.partition_point(|(top, _)| *top <= to);
        over.saturating_sub(1)..(last + 1).min(self.0.len())
    }

    /// The rows that are there from top to bottom.
    fn whole(&self, from: Pixels, to: Pixels) -> Range<usize> {
        let first = self.0.partition_point(|(top, _)| *top < from);
        let end = self.0.partition_point(|(top, height)| *top + *height <= to);
        first..end
    }
}

impl LongList {
    /// `place` is where the keyboard finds it, once it is one that shows.
    fn row(
        &self,
        index: usize,
        place: Option<FocusHandle>,
        window: &mut Window,
        cx: &mut App,
    ) -> AnyElement {
        let row = (self.build)(index, window, cx);
        let row = div().w_full().flex().flex_col().child(row);
        match place {
            Some(place) => row.track_focus(&place).into_any_element(),
            None => row.into_any_element(),
        }
    }

    /// Builds one row of each kind to see how tall it gets.
    fn measure(&self, window: &mut Window, cx: &mut App) -> Rows {
        let room = size(
            AvailableSpace::Definite(page_room(window)),
            AvailableSpace::MinContent,
        );
        let mut heights: BTreeMap<usize, Pixels> = BTreeMap::new();
        let mut top = Pixels::ZERO;
        let mut rows = Vec::with_capacity(self.kinds.len());
        for (index, kind) in self.kinds.iter().enumerate() {
            let height = match heights.get(kind) {
                Some(height) => *height,
                None => {
                    let mut row = self.row(index, None, window, cx);
                    let height = row.layout_as_root(room, window, cx).height;
                    heights.insert(*kind, height);
                    height
                }
            };
            rows.push((top, height));
            top += height + self.gap.pixels();
        }
        Rows(rows)
    }
}

impl IntoElement for LongList {
    type Element = Self;

    fn into_element(self) -> Self {
        self
    }
}

impl Element for LongList {
    type RequestLayoutState = Rows;
    type PrepaintState = Vec<AnyElement>;

    fn id(&self) -> Option<ElementId> {
        None
    }

    fn source_location(&self) -> Option<&'static std::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, Rows) {
        let rows = self.measure(window, cx);
        let height = rows
            .0
            .last()
            .map_or(Pixels::ZERO, |(top, height)| *top + *height);
        let mut style = Style {
            size: Size::full(),
            flex_shrink: 0.0,
            ..Style::default()
        };
        style.size.height = height.into();
        (window.request_layout(style, None, cx), rows)
    }

    fn prepaint(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        rows: &mut Rows,
        window: &mut Window,
        cx: &mut App,
    ) -> Vec<AnyElement> {
        let seen = window.content_mask().bounds;
        let drawn = rows.seen(seen.top() - bounds.top(), seen.bottom() - bounds.top());
        let keys = RowKeys::of(window, cx);
        let mut built = Vec::new();
        for index in drawn.clone() {
            let (top, height) = &rows.0[index];
            let place = keys.update(cx, |keys, cx| keys.row(index, cx));
            let mut row = self.row(index, Some(place), window, cx);
            let at = point(bounds.left(), bounds.top() + *top);
            let room: Size<AvailableSpace> = size(bounds.size.width.into(), (*height).into());
            row.prepaint_as_root(at, room, window, cx);
            built.push(row);
        }
        let in_sight = rows.whole(seen.top() - bounds.top(), seen.bottom() - bounds.top());
        keys.update(cx, |keys, cx| {
            keys.only(self.kinds.len(), drawn, in_sight, window, cx)
        });
        built
    }

    fn paint(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&InspectorElementId>,
        _bounds: Bounds<Pixels>,
        _rows: &mut Rows,
        built: &mut Vec<AnyElement>,
        window: &mut Window,
        cx: &mut App,
    ) {
        let keys = RowKeys::of(window, cx);
        let wheeled = keys.clone();
        window.on_mouse_event(move |_: &ScrollWheelEvent, phase, _, cx| {
            if phase.capture() {
                wheeled.update(cx, |keys, _| keys.turned(true));
            }
        });
        window.on_key_event(move |event: &KeyDownEvent, phase, window, cx| {
            if phase.capture() {
                keys.update(cx, |keys, _| keys.turned(false));
            }
            if phase.bubble() && RowKeys::take(&keys, &event.keystroke, window, cx) {
                cx.stop_propagation();
            }
        });
        for row in built {
            row.paint(window, cx);
        }
    }
}

/// A [`card_grid`](super::card_grid) with however many cards. `build` hears how wide the card
/// gets.
pub fn long_card_grid<T: 'static>(
    items: Rc<[T]>,
    build: impl Fn(&T, Pixels, &mut App) -> PictureCard + 'static,
) -> LongCardGrid {
    LongCardGrid {
        count: items.len(),
        across: RowWidth::fit,
        shares: false,
        build: Box::new(move |index, width, cx| build(&items[index], width, cx)),
    }
}

#[derive(IntoElement)]
pub struct LongCardGrid {
    count: usize,
    /// The most cards in a row.
    across: fn(RowWidth) -> usize,
    /// The cards of a row take all of it, however few there are.
    shares: bool,
    build: BuildCard,
}

impl LongCardGrid {
    /// For smaller cards, such as avatars.
    pub fn small(mut self) -> Self {
        self.across = RowWidth::fit_small;
        self
    }

    /// See [`CardGrid::growing`](super::CardGrid::growing).
    pub fn growing(mut self) -> Self {
        self.across = RowWidth::growing;
        self
    }

    /// For the few that matter most, such as hot instances: no row has room left. One card
    /// takes all of it, two take a half each, and three a third each.
    pub fn sharing(mut self) -> Self {
        (self.across, self.shares) = (RowWidth::sharing, true);
        self
    }
}

/// Which cards are in each row when every row is full. Where it does not come out even, the
/// last rows have one card less, so four are two and two: none is alone, unless no more than two
/// fit beside each other.
fn shared(count: usize, most: usize) -> Vec<Range<usize>> {
    let rows = count.div_ceil(most);
    // The first rows take what is left over, one card each.
    let first = |row: usize| row * (count / rows) + row.min(count % rows);
    (0..rows).map(|row| first(row)..first(row + 1)).collect()
}

impl RenderOnce for LongCardGrid {
    fn render(self, window: &mut Window, _cx: &mut App) -> impl IntoElement {
        let width = row_width(window);
        let most = (self.across)(width);
        let Self {
            count,
            shares,
            build,
            ..
        } = self;
        let rows = if shares {
            shared(count, most)
        } else {
            let rows = (0..count).step_by(most);
            rows.map(|first| first..count.min(first + most)).collect()
        };
        let columns = move |row: &Range<usize>| if shares { row.len() } else { most };
        LongList {
            // Wider cards can be taller.
            kinds: rows.iter().map(columns).collect(),
            gap: PICTURE_GAP,
            build: Box::new(move |row, _, cx| {
                let row = &rows[row];
                let columns = columns(row);
                let cards = row.clone().map(|index| {
                    let card = build(index, width.each(columns), cx);
                    if shares { card.low() } else { card }
                });
                let cards: Vec<_> = cards.collect();
                div()
                    .grid()
                    .grid_cols(columns as u16)
                    .spaced(PICTURE_GAP)
                    .children(cards)
                    .into_any_element()
            }),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_rows_in_sight_are_built_however_tall_the_ones_before_are() {
        let rows = [80.0, 10.0, 10.0, 80.0, 10.0];
        let mut top = 0.0;
        let rows = rows.map(|height| {
            let row = (Pixels::from(top), Pixels::from(height));
            top += height;
            row
        });
        let rows = Rows(rows.to_vec());
        let seen = |from: f32, to: f32| rows.seen(from.into(), to.into());
        assert_eq!(seen(0.0, 50.0), 0..2);
        // The first one is out of sight, but not by twice its height.
        assert_eq!(seen(150.0, 170.0), 2..5);
        assert_eq!(seen(95.0, 98.0), 1..4);
        assert_eq!(seen(500.0, 600.0), 4..5);
        assert_eq!(Rows(Vec::new()).seen(0.0.into(), 9.0.into()), 0..0);

        let whole = |from: f32, to: f32| rows.whole(from.into(), to.into());
        assert_eq!(whole(0.0, 95.0), 0..2);
        assert_eq!(whole(10.0, 190.0), 1..5);
        assert!(whole(110.0, 150.0).is_empty());
    }

    #[test]
    fn cards_that_share_leave_no_room_and_nobody_alone() {
        let rows = |count, most| -> Vec<usize> {
            let rows = shared(count, most);
            let cards: Vec<usize> = rows.iter().cloned().flatten().collect();
            assert_eq!(cards, (0..count).collect::<Vec<_>>(), "each once, in order");
            rows.iter().map(Range::len).collect()
        };
        let of_three = [
            vec![],
            vec![1],
            vec![2],
            vec![3],
            vec![2, 2],
            vec![3, 2],
            vec![3, 3],
            vec![3, 2, 2],
            vec![3, 3, 2],
            vec![3, 3, 3],
        ];
        for (count, expected) in of_three.into_iter().enumerate() {
            assert_eq!(rows(count, SHARING_CARDS), expected);
        }
        // In the smallest window only two fit, and with one more somebody has to be alone.
        assert_eq!(rows(5, 2), [2, 2, 1]);
        assert_eq!(rows(3, 1), [1, 1, 1]);
    }
}
