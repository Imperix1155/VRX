//! The words in a piece.
//!
//! GPUI keeps the size of words that did not change since the last drawing. It may still ask
//! how wide they would be on one line, and then draws that: they run out of their card, lose
//! the "…" at their end, or are no longer in the middle. So words that were last measured for
//! another width than their box has are written once more, for the box. Words on one line are
//! measured without a width: they are written once more when they were cut, have no room, or
//! have to move to the middle or the end of a wider box.
//!
//! It keeps that size in dots of the screen, also when the window goes to a screen that draws
//! everything larger or smaller. [`measure_for_screen`] makes it forget what it measured for
//! the other one.

use std::{cell::Cell, ops::Range, rc::Rc};

use gpui::{
    AnyElement, App, AvailableSpace, Bounds, Display, Element, ElementId, FlexDirection, Global,
    GlobalElementId, HighlightStyle, InspectorElementId, IntoElement, LayoutId, Pixels, Role,
    SharedString, Style, StyledText, TextAlign, TextLayout, Window, accesskit::Node, px,
};

use crate::tokens::BORDER;

/// How many dots of the screen made one of VRX's when words were measured last.
struct MeasuredFor(f32);

impl Global for MeasuredFor {}

/// Goes before the first word of a drawing. Without it, words that were measured for one
/// screen run out of their buttons on another one. GPUI 0.3.0 only measures them again when
/// they change, or when there may be new fonts, so it hears that there are, and gets none.
pub(super) fn measure_for_screen(window: &Window, cx: &mut App) {
    let scale = window.scale_factor();
    let before = cx.try_global::<MeasuredFor>().map(|before| before.0);
    if before == Some(scale) {
        return;
    }
    cx.set_global(MeasuredFor(scale));
    if before.is_some() {
        // Only a font that cannot be read makes this fail.
        cx.text_system().add_fonts(Vec::new()).ok();
    }
}

/// How every piece puts words into a box.
pub(crate) fn written(words: impl Into<SharedString>) -> Written {
    Written {
        id: None,
        words: words.into(),
        marks: Vec::new(),
        is_cut: Rc::default(),
    }
}

pub(crate) struct Written {
    id: Option<ElementId>,
    words: SharedString,
    marks: Vec<(Range<usize>, HighlightStyle)>,
    is_cut: Rc<Cell<bool>>,
}

impl Written {
    /// Lets a screen reader find it. Without this, its words have to be in the name of what it
    /// is in.
    pub(super) fn found_by(mut self, id: ElementId) -> Self {
        self.id = Some(id);
        self
    }

    /// Writes these parts in another way.
    pub(super) fn marked(mut self, parts: Vec<Range<usize>>, mark: HighlightStyle) -> Self {
        self.marks = parts.into_iter().map(|part| (part, mark)).collect();
        self
    }

    /// Whether not all of it had room. It is known once it is on screen.
    pub(super) fn is_cut(&self) -> Rc<Cell<bool>> {
        self.is_cut.clone()
    }

    fn write(&self) -> (AnyElement, TextLayout) {
        let words = StyledText::new(self.words.clone());
        let words = words.with_highlights(self.marks.iter().cloned());
        let layout = words.layout().clone();
        (words.into_any_element(), layout)
    }
}

/// Whether the words are laid out as they would be for a box that wide.
fn fits(layout: &TextLayout, words: &str, align: TextAlign, width: Pixels) -> bool {
    let lines = layout.line_layouts();
    let Some(lines) = lines.first() else {
        return false;
    };
    if let Some(measured) = lines.wrap_width {
        return (measured - width).abs() < px(BORDER);
    }
    let left_over = width - lines.width();
    let is_in_place = match align {
        TextAlign::Start | TextAlign::Left => true,
        TextAlign::Center | TextAlign::End | TextAlign::Right => left_over < px(BORDER),
    };
    is_in_place && left_over >= Pixels::ZERO && layout.text() == words
}

impl Element for Written {
    /// Empty words have nothing to draw.
    type RequestLayoutState = Option<(LayoutId, AnyElement, TextLayout)>;
    type PrepaintState = ();

    fn id(&self) -> Option<ElementId> {
        self.id.clone()
    }

    fn a11y_role(&self) -> Option<Role> {
        self.id.as_ref().map(|_| Role::Label)
    }

    fn write_a11y_info(&self, node: &mut Node) {
        node.set_value(self.words.as_ref());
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
    ) -> (LayoutId, Self::RequestLayoutState) {
        // In a box of their own they would still be a line tall.
        if self.words.is_empty() {
            return (window.request_layout(Style::default(), [], cx), None);
        }
        let (mut words, layout) = self.write();
        let id = words.request_layout(window, cx);
        // Right in a block, GPUI would take the words out and write them itself.
        let around = Style {
            display: Display::Flex,
            flex_direction: FlexDirection::Column,
            ..Style::default()
        };
        let around = window.request_layout(around, [id], cx);
        (around, Some((id, words, layout)))
    }

    fn prepaint(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&InspectorElementId>,
        _bounds: Bounds<Pixels>,
        written: &mut Self::RequestLayoutState,
        window: &mut Window,
        cx: &mut App,
    ) {
        let Some((id, words, layout)) = written else {
            return;
        };
        let bounds = window.parent_relative_layout_bounds(*id);
        let align = window.text_style().text_align;
        if fits(layout, &self.words, align, bounds.size.width) {
            words.prepaint(window, cx);
        } else {
            (*words, *layout) = self.write();
            let room = bounds.size.map(AvailableSpace::Definite);
            words.prepaint_as_root(bounds.origin, room, window, cx);
        }
        self.is_cut.set(layout.text() != self.words.as_ref());
    }

    fn paint(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&InspectorElementId>,
        _bounds: Bounds<Pixels>,
        written: &mut Self::RequestLayoutState,
        (): &mut (),
        window: &mut Window,
        cx: &mut App,
    ) {
        if let Some((_, words, _)) = written {
            words.paint(window, cx);
        }
    }
}

impl IntoElement for Written {
    type Element = Self;

    fn into_element(self) -> Self {
        self
    }
}

#[cfg(test)]
mod tests {
    use gpui::{Div, ParentElement, Point, Styled, TestAppContext, canvas, div, size};

    use super::*;

    const WORDS: &str = "Harbor at night";

    /// The words as they are measured in a box that wide, or as wide as they want to be.
    fn measured(around: Div, width: AvailableSpace) -> TextLayout {
        let mut cx = TestAppContext::single();
        let cx = cx.add_empty_window();
        let words = StyledText::new(WORDS);
        let layout = words.layout().clone();
        let space = size(width, AvailableSpace::MaxContent);
        cx.draw(Point::default(), space, |_, _| {
            around.flex().flex_col().child(words)
        });
        layout
    }

    #[test]
    fn one_line_with_room_is_written_once() {
        let layout = measured(div().whitespace_nowrap(), AvailableSpace::MaxContent);
        let width = layout.line_layouts()[0].width();
        let fits = |align, width| fits(&layout, WORDS, align, width);
        for align in [TextAlign::Start, TextAlign::Center, TextAlign::Right] {
            assert!(fits(align, width), "{align:?}");
            assert!(!fits(align, width - px(BORDER)), "{align:?}");
        }
        assert!(fits(TextAlign::Start, width * 2.0));
        assert!(!fits(TextAlign::Center, width * 2.0));
        assert!(!fits(TextAlign::Right, width * 2.0));
    }

    #[test]
    fn cut_words_are_written_again() {
        let whole = measured(div(), AvailableSpace::MaxContent);
        let narrow = whole.line_layouts()[0].width() / 2.0;
        let around = div().w(narrow).truncate();
        let layout = measured(around, AvailableSpace::Definite(narrow));
        assert_ne!(layout.text(), WORDS);
        assert!(!fits(&layout, WORDS, TextAlign::Start, narrow * 2.0));
    }

    #[test]
    fn empty_words_take_no_room() {
        // Where the next thing begins.
        let height = |words: &'static str| {
            let mut cx = TestAppContext::single();
            let cx = cx.add_empty_window();
            let below = Rc::new(Cell::new(Pixels::ZERO));
            let found = below.clone();
            let next = canvas(
                move |bounds, _, _| found.set(bounds.top()),
                |_, (), _, _| {},
            );
            let space = size(AvailableSpace::MaxContent, AvailableSpace::MaxContent);
            cx.draw(Point::default(), space, |_, _| {
                div().child(div().child(written(words))).child(next)
            });
            below.get()
        };
        assert_eq!(height(""), Pixels::ZERO);
        assert!(height(WORDS) > Pixels::ZERO);
    }
}
