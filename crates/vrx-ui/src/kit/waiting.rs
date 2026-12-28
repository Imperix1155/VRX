//! What shows while something is on its way, and what says how it went.

use gpui::{
    AnimationExt, App, Div, ElementId, InteractiveElement, IntoElement, ParentElement, RenderOnce,
    Role, SharedString, StatefulInteractiveElement, Styled, Window, accesskit::Live, div, px,
};

use crate::{
    Ui, labels,
    style::{Pane, TokenStyle},
    tokens::*,
};

use super::{card_grid, list, pictures::low_picture, reader::said, small_card_grid};

/// Holds the place of something until VRX knows that it belongs there. Until then
/// nobody sees it or can press it.
pub fn unseen_until(is_known: bool, it: impl IntoElement) -> Div {
    let place = div().child(it);
    if is_known { place } else { place.invisible() }
}

/// Empty rows that breathe, in the place of a list that is on its way.
pub fn loading_rows(id: impl Into<ElementId>, count: usize) -> Loading {
    Loading {
        id: id.into(),
        shape: Shape::Rows,
        count,
    }
}

/// The same for a [`card_grid`].
pub fn loading_cards(id: impl Into<ElementId>, count: usize) -> Loading {
    Loading {
        shape: Shape::Cards,
        ..loading_rows(id, count)
    }
}

/// The same for a [`small_card_grid`].
pub fn loading_small_cards(id: impl Into<ElementId>, count: usize) -> Loading {
    Loading {
        shape: Shape::SmallCards,
        ..loading_rows(id, count)
    }
}

#[derive(Clone, Copy)]
enum Shape {
    Rows,
    Cards,
    GrowingCards,
    SharingCards,
    SmallCards,
}

#[derive(IntoElement)]
pub struct Loading {
    id: ElementId,
    shape: Shape,
    count: usize,
}

impl Loading {
    /// For cards in a grid that is [`growing`](super::CardGrid::growing).
    pub fn growing(mut self) -> Self {
        self.shape = Shape::GrowingCards;
        self
    }

    /// For cards in a grid that is [`sharing`](super::LongCardGrid::sharing). All of these
    /// share one row.
    pub fn sharing(mut self) -> Self {
        self.shape = Shape::SharingCards;
        self
    }
}

impl RenderOnce for Loading {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let row = || {
            let row = div().flex_none().h(px(FRIEND_ROW_HEIGHT));
            row.pane(Glass::Card, Radius::Row, ui)
        };
        let card = |picture: Div| {
            let words = div().h(px(LOADING_WORDS_HEIGHT));
            div()
                .pane(Glass::Card, Radius::Panel, ui)
                .child(picture)
                .child(words)
        };
        let shaped = |ratio| card(div().picture_shape(ratio));
        let count = 0..self.count;
        let shapes = match self.shape {
            Shape::Rows => list().children(count.map(|_| row())).into_any_element(),
            Shape::Cards => card_grid()
                .children(count.map(|_| shaped(PICTURE_RATIO)))
                .into_any_element(),
            Shape::GrowingCards => card_grid()
                .growing()
                .children(count.map(|_| shaped(PICTURE_RATIO)))
                .into_any_element(),
            Shape::SharingCards => div()
                .grid()
                .grid_cols(self.count as u16)
                .spaced(PICTURE_GAP)
                .children(count.map(|_| card(low_picture(window))))
                .into_any_element(),
            Shape::SmallCards => small_card_grid()
                .children(count.map(|_| shaped(SMALL_PICTURE_RATIO)))
                .into_any_element(),
        };
        let shapes = div()
            .id(self.id.clone())
            .role(Role::ProgressIndicator)
            .aria_label(ui.say(labels::LOADING))
            .child(shapes);
        shapes.with_animation(self.id, Motion::Pulse.again_and_again(), |shapes, along| {
            shapes.breathing(along)
        })
    }
}

/// A short word on how something went, at the bottom of the window. Give it to
/// [`AppWindow::over`](super::AppWindow::over) for a few seconds.
pub fn toast(words: impl Into<SharedString>) -> Toast {
    Toast {
        words: words.into(),
    }
}

#[derive(IntoElement)]
pub struct Toast {
    words: SharedString,
}

impl RenderOnce for Toast {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let words = div()
            .occlude()
            .max_w(px(TOAST_WIDTH))
            .pane(Glass::Modal, Radius::Control, ui)
            .pad_x(CARD_PADDING)
            .pad_y(PART_GAP)
            .text_role(TextRole::CardTitle)
            .child(said(self.words.clone()).live(Some(Live::Polite)));
        let edge = WINDOW_PADDING.pixels() * 2.0;
        div()
            .absolute()
            .left(px(SIDEBAR_WIDTH) + WINDOW_PADDING.pixels())
            .right(WINDOW_PADDING.pixels())
            .flex()
            .justify_center()
            .child(words)
            .with_animation(self.words, Motion::Smooth.once(), move |toast, along| {
                toast.bottom(edge * along)
            })
    }
}
