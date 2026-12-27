//! Where a piece of glass lies.
//!
//! All of VRX is made of one frosted glass, `GLASS_BLUR` and `GLASS_TINT`, and a piece on
//! another piece is one more pane of it. Glass that lies on the background blurs that. Glass
//! on other glass has nothing left to blur, and every blur costs the graphics card a pass
//! over the whole window. So a piece finds out here which of the two it is, and no page and
//! no other piece has to say.

use std::cell::Cell;

use gpui::{
    AnyElement, App, Bounds, Element, ElementId, GlobalElementId, InspectorElementId, IntoElement,
    LayoutId, Pixels, Window,
};

thread_local! {
    /// GPUI draws the window on one thread, each piece inside the one it is in.
    static ON_GLASS: Cell<bool> = const { Cell::new(false) };
}

/// Whether what is drawn right now lies on glass that is frosted already.
pub(crate) fn is_on_glass() -> bool {
    ON_GLASS.get()
}

fn on_glass<R>(draw: impl FnOnce() -> R) -> R {
    let before = ON_GLASS.replace(true);
    let drawn = draw();
    ON_GLASS.set(before);
    drawn
}

/// Goes around a pane that holds other pieces. Without it, they would look the same and
/// cost more.
pub(crate) fn holds_glass(pane: impl IntoElement) -> HoldsGlass {
    HoldsGlass(pane.into_any_element())
}

pub(crate) struct HoldsGlass(AnyElement);

impl IntoElement for HoldsGlass {
    type Element = Self;

    fn into_element(self) -> Self {
        self
    }
}

impl Element for HoldsGlass {
    type RequestLayoutState = ();
    type PrepaintState = ();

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
    ) -> (LayoutId, ()) {
        (on_glass(|| self.0.request_layout(window, cx)), ())
    }

    fn prepaint(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&InspectorElementId>,
        _bounds: Bounds<Pixels>,
        (): &mut (),
        window: &mut Window,
        cx: &mut App,
    ) {
        // A long list makes its rows only now.
        on_glass(|| self.0.prepaint(window, cx));
    }

    fn paint(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&InspectorElementId>,
        _bounds: Bounds<Pixels>,
        (): &mut (),
        (): &mut (),
        window: &mut Window,
        cx: &mut App,
    ) {
        self.0.paint(window, cx);
    }
}

#[cfg(test)]
mod tests {
    use std::{cell::RefCell, rc::Rc};

    use gpui::{AppContext, Context, ParentElement, Render, RenderOnce, TestAppContext, div};

    use super::*;

    type Heard = Rc<RefCell<Vec<(&'static str, bool)>>>;

    /// A piece that says where it thinks it lies.
    #[derive(IntoElement)]
    struct Piece(&'static str, Heard);

    impl RenderOnce for Piece {
        fn render(self, _window: &mut Window, _cx: &mut App) -> impl IntoElement {
            self.1.borrow_mut().push((self.0, is_on_glass()));
            div()
        }
    }

    struct Page(Heard);

    impl Render for Page {
        fn render(&mut self, _window: &mut Window, _cx: &mut Context<Self>) -> impl IntoElement {
            let piece = |name| Piece(name, self.0.clone());
            let card = holds_glass(div().child(piece("on a card on a panel")));
            let panel = div().child(piece("on a panel")).child(card);
            let panel = panel.child(piece("after the card"));
            div()
                .child(piece("before"))
                .child(holds_glass(panel))
                .child(piece("after"))
        }
    }

    #[gpui::test]
    fn a_piece_knows_whether_it_lies_on_glass(cx: &mut TestAppContext) {
        let heard = Heard::default();
        let window = cx.add_window(|_, _| Page(heard.clone()));
        cx.update_window(window.into(), |_, window, cx| {
            heard.borrow_mut().clear();
            window.refresh();
            window.draw(cx).clear(cx);
        })
        .unwrap();
        let says = [
            ("before", false),
            ("on a panel", true),
            ("on a card on a panel", true),
            ("after the card", true),
            ("after", false),
        ];
        assert_eq!(*heard.borrow(), says);
    }
}
