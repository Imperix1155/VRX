//! Surfaces hold things. Each stacks what is put in it, with the right gap.

use gpui::{
    AnyElement, App, ClickEvent, InteractiveElement, IntoElement, ParentElement, RenderOnce,
    SharedString, StyleRefinement, Styled, Window, div,
};
use vrx_core::Platform;

use crate::{
    Ui,
    frost::holds_glass,
    style::{Pane, TokenStyle},
    tokens::*,
};

use super::{
    Press, pressable,
    reader::{one_thing, spoken},
};

/// The frosted panel a page's content sits on.
pub fn glass_panel() -> Surface {
    Surface::new(SurfaceKind::Panel)
}

/// A panel for cards that go one under the other and touch its edges nearly,
/// such as a page of settings.
pub fn card_panel() -> Surface {
    Surface::new(SurfaceKind::CardPanel)
}

/// A card on a panel.
pub fn glass_card() -> Surface {
    Surface::new(SurfaceKind::Card)
}

/// One row of a list.
pub fn glass_row() -> Surface {
    Surface::new(SurfaceKind::Row(None))
}

/// One row of a list, washed in its platform's color. With one platform on, the
/// color would say nothing, so the row is plain glass.
pub fn platform_row(platform: Platform) -> Surface {
    Surface::new(SurfaceKind::Row(Some(platform)))
}

/// A card washed in its platform's color, with what is put in it side by side.
/// For the short cards on the Dashboard.
pub fn platform_card(platform: Platform) -> Surface {
    Surface::new(SurfaceKind::PlatformCard(platform))
}

/// A big card about one platform, with what is put in it one under the other.
/// `None` is plain glass, for one that is off.
pub fn platform_panel(platform: Option<Platform>) -> Surface {
    Surface::new(SurfaceKind::PlatformPanel(platform))
}

#[derive(IntoElement)]
pub struct Surface {
    kind: SurfaceKind,
    layout: StyleRefinement,
    children: Vec<AnyElement>,
    /// Its id and its name, and what pressing it does.
    named: Option<(SharedString, SharedString, Option<Press>)>,
}

enum SurfaceKind {
    Panel,
    CardPanel,
    Card,
    Row(Option<Platform>),
    PlatformCard(Platform),
    PlatformPanel(Option<Platform>),
}

impl Surface {
    fn new(kind: SurfaceKind) -> Self {
        Self {
            kind,
            layout: StyleRefinement::default(),
            children: Vec::new(),
            named: None,
        }
    }

    /// Makes the whole surface a button. `label` has every word that is on it, for whoever
    /// cannot see it. The kit adds the platform.
    pub fn on_press(
        mut self,
        id: impl Into<SharedString>,
        label: impl Into<SharedString>,
        press: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    ) -> Self {
        self.named = Some((id.into(), label.into(), Some(Box::new(press))));
        self
    }

    /// The same for one that cannot be pressed as a whole, such as a row with buttons in it.
    pub fn named(mut self, id: impl Into<SharedString>, label: impl Into<SharedString>) -> Self {
        self.named = Some((id.into(), label.into(), None));
        self
    }
}

/// For layout only: the surface applies its own look last.
impl Styled for Surface {
    fn style(&mut self) -> &mut StyleRefinement {
        &mut self.layout
    }
}

impl ParentElement for Surface {
    fn extend(&mut self, elements: impl IntoIterator<Item = AnyElement>) {
        self.children.extend(elements);
    }
}

impl SurfaceKind {
    const fn platform(&self) -> Option<Platform> {
        match self {
            Self::Panel | Self::CardPanel | Self::Card => None,
            Self::Row(platform) | Self::PlatformPanel(platform) => *platform,
            Self::PlatformCard(platform) => Some(*platform),
        }
    }
}

impl RenderOnce for Surface {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let platform = self.kind.platform().filter(|_| !ui.platforms.is_mono());
        let platform = platform.map(|platform| platform.info().name);
        let mut body = div();
        *body.style() = self.layout;
        let body = match self.kind {
            SurfaceKind::Panel => body
                .flex()
                .flex_col()
                .pane(Glass::Panel, Radius::Panel, ui)
                .pad(PANEL_PADDING)
                .spaced(SECTION_GAP),
            SurfaceKind::CardPanel => body
                .flex()
                .flex_col()
                .pane(Glass::Panel, Radius::Panel, ui)
                .pad(ITEM_GAP)
                .spaced(ITEM_GAP),
            SurfaceKind::Card => body
                .flex()
                .flex_col()
                .flex_none()
                .pane(Glass::LitCard, Radius::Row, ui)
                .pad_x(CONTROL_PADDING_X)
                .pad_y(ITEM_GAP)
                .spaced(ITEM_GAP),
            SurfaceKind::Row(platform) => body
                .flex()
                .flex_none()
                .items_center()
                .platform_pane(platform.map(|one| (one, one)), Radius::Row, ui)
                .pad_x(ROW_PADDING_X)
                .pad_y(ROW_PADDING_Y)
                .spaced(ROW_PADDING_X),
            SurfaceKind::PlatformCard(platform) => body
                .flex()
                .flex_none()
                .flex_wrap()
                .items_center()
                .platform_pane(Some((platform, platform)), Radius::Row, ui)
                .pad_x(CARD_PADDING)
                .pad_y(PART_GAP)
                .spaced(ROW_PADDING_X),
            SurfaceKind::PlatformPanel(platform) => body
                .flex()
                .flex_col()
                .flex_none()
                .platform_pane(platform.map(|one| (one, one)), Radius::Panel, ui)
                .pad(PANEL_PADDING)
                .spaced(PANEL_PADDING),
        };
        let body = body.children(self.children);
        match self.named {
            Some((id, label, press)) => {
                let label = spoken([Some(label.as_ref()), platform].into_iter().flatten());
                let Some(press) = press else {
                    return holds_glass(one_thing(body, id, label, window, cx));
                };
                let body = body
                    .id(id)
                    .hover(|style| style.border_color(ui.color(INK_FAINT)));
                holds_glass(pressable(body, label, press, ui))
            }
            None => holds_glass(body),
        }
    }
}
