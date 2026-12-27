//! Pills say one word.

use gpui::{
    App, ClickEvent, ElementId, Empty, ImageSource, InteractiveElement, IntoElement, ObjectFit,
    ParentElement, RenderOnce, SharedString, Styled, StyledImage, Window, div, img, px,
};
use vrx_core::{Access, InstanceAccess, Platform, PolicySpace, Signal, TagDef, TagFamily};

use crate::{
    Ui, labels,
    style::{Pane, TokenStyle, access_tone, platform_chip, policy_tone, signal_tone, tag_tone},
    tokens::*,
};

use super::{Press, pressable, reader::said};

/// Which platform something is from, by its short form: VRC. For rows and small
/// cards. Disappears while only one platform is on.
pub fn platform_acronym_pill(platform: Platform) -> Pill {
    Pill::new(PillKind::Platform(platform, PlatformWord::Acronym))
}

/// Which platform something is from, by its full name: VRChat. For popups,
/// details and anywhere else with room. Disappears while only one platform is
/// on.
pub fn platform_name_pill(platform: Platform) -> Pill {
    Pill::new(PillKind::Platform(platform, PlatformWord::Name))
}

/// Who may join an instance.
pub fn instance_pill(access: InstanceAccess) -> Pill {
    Pill::new(PillKind::Instance(access))
}

/// What a friend is up to.
pub fn status_pill(signal: Signal) -> Pill {
    Pill::new(PillKind::Status(signal))
}

/// Which moderation rules apply in an instance.
pub fn policy_space_pill(space: PolicySpace) -> Pill {
    Pill::new(PillKind::Policy(space))
}

/// A tag from the `vrx_core::TAGS` table.
pub fn tag_pill(tag: &'static TagDef) -> Pill {
    named_tag_pill(tag.family, tag.label)
}

/// A tag whose name came from the platform, such as a vibe.
pub fn named_tag_pill(family: TagFamily, name: impl Into<SharedString>) -> Pill {
    Pill::new(PillKind::Tag(family, name.into()))
}

/// A few words with no color of their own, such as "2 locations".
pub fn plain_pill(words: impl Into<SharedString>) -> Pill {
    Pill::new(PillKind::Plain(words.into()))
}

/// Someone who can be joined in two places: a few words over the colors of who
/// may join each. The same for both is one color.
pub fn places_pill(
    words: impl Into<SharedString>,
    (first, last): (InstanceAccess, InstanceAccess),
) -> Pill {
    Pill::new(PillKind::Places(words.into(), (first, last)))
}

/// The color of who may join. None when the platform did not say.
const fn tone_of(access: InstanceAccess) -> Option<Tone> {
    match access.access {
        Access::Tier(tier) => Some(access_tone(tier)),
        Access::OfflineInstance | Access::Unknown => None,
    }
}

#[derive(IntoElement)]
pub struct Pill {
    kind: PillKind,
    size: PillSize,
    on_picture: bool,
    picture: Option<ImageSource>,
    press: Option<(ElementId, SharedString, Press)>,
}

enum PillKind {
    Platform(Platform, PlatformWord),
    Instance(InstanceAccess),
    Status(Signal),
    Policy(PolicySpace),
    Tag(TagFamily, SharedString),
    Plain(SharedString),
    Places(SharedString, (InstanceAccess, InstanceAccess)),
}

/// Both look the same but for the word and the width, and each has one width
/// for every platform.
#[derive(Clone, Copy)]
enum PlatformWord {
    Acronym,
    Name,
}

impl PlatformWord {
    const fn of(self, platform: Platform) -> &'static str {
        match self {
            Self::Acronym => platform.info().acronym,
            Self::Name => platform.info().name,
        }
    }

    const fn width(self) -> f32 {
        match self {
            Self::Acronym => PLATFORM_ACRONYM_WIDTH,
            Self::Name => PLATFORM_NAME_WIDTH,
        }
    }
}

#[derive(Clone, Copy)]
enum PillSize {
    Regular,
    Small,
    /// Inside a line of words.
    Tiny,
}

impl Pill {
    fn new(kind: PillKind) -> Self {
        // The short platform pill and tags are always the small size.
        let size = match kind {
            PillKind::Platform(_, PlatformWord::Acronym) | PillKind::Tag(..) => PillSize::Small,
            PillKind::Platform(_, PlatformWord::Name)
            | PillKind::Instance(_)
            | PillKind::Status(_)
            | PillKind::Policy(_)
            | PillKind::Plain(_)
            | PillKind::Places(..) => PillSize::Regular,
        };
        Self {
            kind,
            size,
            on_picture: false,
            picture: None,
            press: None,
        }
    }

    /// Adds a frosted backing so the word stays readable on a picture.
    pub fn on_picture(mut self) -> Self {
        self.on_picture = true;
        self
    }

    /// Goes before the word, such as that of a badge.
    pub fn picture(mut self, picture: Option<ImageSource>) -> Self {
        self.picture = picture;
        self
    }

    /// Makes the pill a button: the one on a friend's row joins them. `label`
    /// says what pressing it does.
    pub fn on_press(
        mut self,
        id: impl Into<ElementId>,
        label: impl Into<SharedString>,
        press: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    ) -> Self {
        self.press = Some((id.into(), label.into(), Box::new(press)));
        self
    }

    /// Its word and color. `None` when it disappears.
    fn shown(&self, ui: &Ui) -> Option<(SharedString, Option<Tone>)> {
        Some(match &self.kind {
            PillKind::Platform(..) if ui.platforms.is_mono() => return None,
            PillKind::Platform(platform, word) => {
                (word.of(*platform).into(), Some(brand(*platform).tone))
            }
            PillKind::Instance(access) => (
                labels::access(*access, ui.access_words, ui.language).into(),
                tone_of(*access),
            ),
            PillKind::Status(signal) => (
                labels::signal(*signal, ui.language).into(),
                Some(signal_tone(*signal)),
            ),
            PillKind::Policy(space) => (
                labels::policy(*space, ui.language).into(),
                policy_tone(*space),
            ),
            PillKind::Tag(family, name) => (name.clone(), Some(tag_tone(*family))),
            PillKind::Plain(words) => (words.clone(), None),
            PillKind::Places(words, (first, _)) => (words.clone(), tone_of(*first)),
        })
    }

    /// What it says in the name of the thing it is on. A platform has its whole name there.
    pub(super) fn spoken(&self, ui: &Ui) -> Option<SharedString> {
        let (word, _) = self.shown(ui)?;
        Some(match &self.kind {
            PillKind::Platform(platform, _) => platform.info().name.into(),
            PillKind::Instance(_)
            | PillKind::Status(_)
            | PillKind::Policy(_)
            | PillKind::Tag(..)
            | PillKind::Plain(_)
            | PillKind::Places(..) => word,
        })
    }

    /// No taller than the line of words it is in.
    pub(super) fn tiny(mut self) -> Self {
        self.size = PillSize::Tiny;
        self
    }
}

impl RenderOnce for Pill {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let Some((label, tone)) = self.shown(ui) else {
            return Empty.into_any_element();
        };
        let label = said(label);
        let radius = match self.kind {
            PillKind::Status(_) => Radius::Full,
            PillKind::Platform(..)
            | PillKind::Instance(_)
            | PillKind::Policy(_)
            | PillKind::Tag(..)
            | PillKind::Plain(_)
            | PillKind::Places(..) => Radius::Chip,
        };
        let (height, role, padding) = match self.size {
            PillSize::Regular => (PILL_HEIGHT, TextRole::Label, CHIP_PADDING_X),
            PillSize::Small => (SMALL_PILL_HEIGHT, TextRole::Badge, SMALL_CHIP_PADDING_X),
            PillSize::Tiny => (TINY_PILL_HEIGHT, TextRole::Badge, SMALL_CHIP_PADDING_X),
        };

        let pill = div()
            .flex()
            .flex_none()
            .items_center()
            .justify_center()
            .h(px(height))
            .text_role(role)
            .whitespace_nowrap();
        // Platform pills have a set width. Other pills are as wide as their word.
        let pill = match self.kind {
            PillKind::Platform(_, word) => pill.w(px(word.width())),
            PillKind::Instance(_)
            | PillKind::Status(_)
            | PillKind::Policy(_)
            | PillKind::Tag(..)
            | PillKind::Plain(_)
            | PillKind::Places(..) => pill.pad_x(padding),
        };
        let pill = match (&self.kind, tone) {
            (PillKind::Platform(platform, _), _) => {
                let (fill, edge) = (ui.mode.pick(CHIP_FILL), ui.mode.pick(CHIP_EDGE));
                let (fill, edge, word) = platform_chip(*platform, ui.mode, fill, edge);
                pill.chip(fill, edge, word, ui)
            }
            (PillKind::Places(_, (first, last)), _) => match tone_of(*first).zip(tone_of(*last)) {
                Some((first, last)) => pill.chip_halves((first, last), ui),
                None => pill.chip_plain(Ink::Muted, ui),
            },
            (_, Some(tone)) => pill.chip_tone(tone, ui),
            (_, None) => pill.chip_plain(Ink::Muted, ui),
        };
        let picture = self.picture.map(|picture| {
            img(picture)
                .set_size(PILL_PICTURE)
                .corner(Radius::Mark)
                .object_fit(ObjectFit::Cover)
        });
        let pill = pill.corner(radius).spaced(CHIP_GAP).children(picture);
        let pill = if self.on_picture {
            div()
                .flex_none()
                .corner(radius)
                .picture_backing(ui)
                .lifted(Depth::Chip, radius)
                .child(pill.child(label))
        } else {
            pill.lifted(Depth::Chip, radius).child(label)
        };
        match self.press {
            Some((id, label, press)) => {
                let edge = tone.map_or(INK_MUTED, |tone| tone.hue);
                let pill = pill
                    .id(id)
                    .hover(|style| style.border_color(ui.color(edge)));
                pressable(pill, label, press, ui).into_any_element()
            }
            None => pill.into_any_element(),
        }
    }
}
