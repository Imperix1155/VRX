//! Every VRX design value. Change a number here and the whole app follows.
//!
//! No Rust needed:
//!
//! 1. Change a number.
//! 2. Save, then run `cargo run` to see it in VRX.
//! 3. Run `cargo test --workspace`. It fails if a word got too hard to read.
//!
//! Sizes are in pixels. A color is its usual hex code with `0x` in front
//! instead of `#`, and `glass(0x0D0F16, 50)` is that color at 50% strength.
//! Colors used in several places have a name instead: `GLASS_IN_DARK`.
//! Where a value has two sides, dark comes first and light second.
//!
//! docs/DESIGN.md says what each value is for.

use serde::{Deserialize, Serialize};
use vrx_core::Platform;

// ── 1. Spacing ──────────────────────────────────────────────────────────────
//
// The steps are fixed: S16 is always 16. To change a gap, give its name a
// different step, for example `PANEL_PADDING: Space = Space::S20`.

/// The only gaps VRX uses: a 4px grid.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Space {
    S4 = 4,
    S8 = 8,
    S12 = 12,
    S16 = 16,
    S20 = 20,
    S24 = 24,
    S32 = 32,
}

/// Around the whole window.
pub const WINDOW_PADDING: Space = Space::S16;
/// Between panels, and between the sidebar and the page.
pub const PANEL_GAP: Space = Space::S16;
/// Between the sections of a panel.
pub const SECTION_GAP: Space = Space::S32;
/// Between a section's title and what is in it, and between the parts of a
/// list: its controls, its search box and its rows.
pub const PART_GAP: Space = Space::S12;
/// Between a page's top strip and what scrolls under it.
pub const HEAD_GAP: Space = Space::S24;
/// Inside a panel, from its edge to its content.
pub const PANEL_PADDING: Space = Space::S16;
/// Inside a question in the middle of the window.
pub const DIALOG_PADDING: Space = Space::S24;
/// Inside a card.
pub const CARD_PADDING: Space = Space::S16;
/// Inside a row, left and right, and between its avatar, text and pills.
pub const ROW_PADDING_X: Space = Space::S12;
/// Inside a row, top and bottom.
pub const ROW_PADDING_Y: Space = Space::S8;
/// Between cards in a list, and between a control and its words.
pub const ITEM_GAP: Space = Space::S8;
/// Between the rows of a long list, such as Friends.
pub const LIST_GAP: Space = Space::S4;
/// Between picture cards.
pub const PICTURE_GAP: Space = Space::S16;
/// Around the options of a set of tabs, and around a stepper.
pub const TRACK_PADDING: Space = Space::S4;
/// Around a page, so its shadows are not cut off.
pub const PAGE_PADDING: Space = Space::S8;
/// Between pills, and between an icon and its word.
pub const CHIP_GAP: Space = Space::S4;
/// Inside a button or field, left and right.
pub const CONTROL_PADDING_X: Space = Space::S12;
/// Inside a pill, left and right.
pub const CHIP_PADDING_X: Space = Space::S12;
/// Inside a small pill, left and right.
pub const SMALL_CHIP_PADDING_X: Space = Space::S8;

// ── 2. Corners ──────────────────────────────────────────────────────────────

/// The small picture in a pill.
pub const MARK_RADIUS: f32 = 4.0;
/// Pills, and the platform tab on a friend's row.
pub const CHIP_RADIUS: f32 = 10.0;
/// Friend rows, setting cards and Wearing Now cards.
pub const ROW_RADIUS: f32 = 12.0;
/// Buttons and inputs. The same as rows.
pub const CONTROL_RADIUS: f32 = ROW_RADIUS;
/// Outer panels and big picture cards.
pub const PANEL_RADIUS: f32 = 20.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Radius {
    Mark,
    Chip,
    Row,
    Control,
    Panel,
    /// A full capsule: status pills, avatars, round buttons.
    Full,
}

// ── 3. Glass ────────────────────────────────────────────────────────────────

/// The colors most of VRX is mixed from. Change one here and everything made
/// from it follows, each at its own strength.
///
/// Glass itself: panels, cards, popups, typing boxes.
pub const GLASS_IN_DARK: u32 = 0x0D0F16;
pub const GLASS_IN_LIGHT: u32 = 0xFAFBFD;
/// Lines and edges. In dark they are white.
pub const EDGE_IN_LIGHT: u32 = 0x242C40;
/// Words, gray pills and missing pictures.
pub const INK_IN_DARK: u32 = 0xF3F1FB;
pub const INK_IN_LIGHT: u32 = 0x12111A;
/// Buttons and the scroll bar. In dark they are white.
pub const CONTROL_IN_LIGHT: u32 = 0x14131C;
/// Shadows. In dark they are black.
pub const SHADOW_IN_LIGHT: u32 = 0x1F2638;
/// Behind everything. In light it fades through three colors, see `CANVAS`.
pub const CANVAS_IN_DARK: u32 = 0x08080B;

/// The one frosted glass that all of VRX is made of. A piece on another piece is one more
/// pane of the same glass, and popups are a few panes at once, so that nobody reads what is
/// behind them. Change it here and all of it changes.
pub const GLASS_BLUR: f32 = 32.0;
pub const GLASS_TINT: Themed = themed(glass(GLASS_IN_DARK, 50), glass(GLASS_IN_LIGHT, 58));

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Glass {
    /// What a page's cards sit on.
    Panel,
    /// The sidebar, and the first setup.
    Frame,
    /// Rows and small boxes on a panel, and what stands alone at the top of a page.
    Card,
    /// The same, catching more light: setting cards and tabs.
    LitCard,
    /// A strip that hardly shows: the title that folds a list away.
    Strip,
    /// Badges, tags and quiet buttons on a card.
    Chip,
    /// Drawers and sheets.
    Sheet,
    /// Popups. Nothing behind them can be read.
    Modal,
}

/// What tells the pieces apart is their edge, their light and their shadow.
pub const GLASS_PANEL: GlassSpec = GlassSpec {
    tint: GLASS_TINT,
    border: themed(glass(0xFFFFFF, 6), glass(EDGE_IN_LIGHT, 8)),
    lit_edge: themed(glass(0xFFFFFF, 4), glass(0xFFFFFF, 60)),
    depth: Depth::None,
};
/// The sidebar: a panel that catches more light.
pub const GLASS_FRAME: GlassSpec = GlassSpec {
    tint: GLASS_TINT,
    border: themed(glass(0xFFFFFF, 10), glass(EDGE_IN_LIGHT, 13)),
    lit_edge: themed(glass(0xFFFFFF, 14), glass(0xFFFFFF, 90)),
    depth: Depth::Panel,
};
pub const GLASS_CARD: GlassSpec = GlassSpec {
    tint: GLASS_TINT,
    border: themed(glass(0xFFFFFF, 10), glass(EDGE_IN_LIGHT, 13)),
    lit_edge: themed(glass(0xFFFFFF, 9), glass(0xFFFFFF, 90)),
    depth: Depth::Card,
};
pub const GLASS_STRIP: GlassSpec = GlassSpec {
    border: themed(glass(0xFFFFFF, 4), glass(EDGE_IN_LIGHT, 6)),
    ..GLASS_CARD
};
/// A chip with no color of its own: a label on the glass. A colored chip uses `CHIP_FILL`
/// below.
pub const GLASS_CHIP: GlassSpec = GlassSpec {
    tint: themed(glass(INK_IN_DARK, 7), glass(INK_IN_LIGHT, 7)),
    border: themed(glass(INK_IN_DARK, 16), glass(INK_IN_LIGHT, 16)),
    lit_edge: themed(glass(0xFFFFFF, 22), glass(0xFFFFFF, 55)),
    depth: Depth::Chip,
};
/// Drawers and sheets that slide over a page.
pub const GLASS_SHEET: GlassSpec = GlassSpec {
    tint: GLASS_TINT.panes(2),
    border: themed(glass(0xFFFFFF, 13), glass(EDGE_IN_LIGHT, 13)),
    lit_edge: themed(glass(0xFFFFFF, 14), glass(0xFFFFFF, 90)),
    depth: Depth::Modal,
};
pub const GLASS_MODAL: GlassSpec = GlassSpec {
    tint: GLASS_TINT.panes(4),
    border: themed(glass(0xFFFFFF, 13), glass(EDGE_IN_LIGHT, 13)),
    lit_edge: themed(glass(0xFFFFFF, 12), glass(0xFFFFFF, 90)),
    depth: Depth::Modal,
};

/// The light on a frame, drawer or setting card: white, falling from the top
/// left to the bottom right, with a softer pool of it in the top left corner.
pub const LIGHT_FROM: Themed = themed(glass(0xFFFFFF, 6), glass(0xFFFFFF, 60));
pub const LIGHT_TO: Themed = themed(glass(0xFFFFFF, 1), glass(0xFFFFFF, 30));
pub const LIGHT_POOL: Themed = themed(glass(0xFFFFFF, 9), glass(0xFFFFFF, 60));
/// How far the pool reaches, as a share of the piece's width and height.
pub const LIGHT_POOL_REACH: (f32, f32) = (0.575, 0.368);

/// How strongly a chip's own color fills it and edges it, in percent.
pub const CHIP_FILL: Themed<u8> = themed(16, 17);
pub const CHIP_EDGE: Themed<u8> = themed(42, 55);
/// The gloss on the top of a chip. It is gone `CHIP_GLOSS_END` percent down,
/// before it gets behind the word.
pub const CHIP_GLOSS: Themed = themed(glass(0xFFFFFF, 14), glass(0xFFFFFF, 32));
pub const CHIP_GLOSS_END: u8 = 50;
/// A platform row's wash, falling from left to right, and its edge.
pub const ROW_WASH_LEFT: Themed<u8> = themed(24, 28);
pub const ROW_WASH_RIGHT: Themed<u8> = themed(12, 12);
pub const ROW_EDGE: Themed<u8> = themed(34, 72);
/// The platform tab on a friend's row. In light it is a solid fill, and its edge is the
/// same.
pub const TAB_FILL: Themed<u8> = themed(34, 100);
pub const TAB_EDGE_IN_DARK: u8 = 70;

/// The picked one of a set: a page in the sidebar, the bubble in a set of tabs.
pub const CHOSEN_FROM: Themed = themed(glass(0xFFFFFF, 16), glass(0xFFFFFF, 98));
pub const CHOSEN_TO: Themed = themed(glass(0xFFFFFF, 5), glass(0xFFFFFF, 80));
pub const CHOSEN_EDGE: Themed = themed(glass(0xFFFFFF, 16), glass(EDGE_IN_LIGHT, 14));

/// A chip over a picture blurs the picture and gets this backing.
pub const PICTURE_CHIP_BLUR: f32 = 12.0;
pub const PICTURE_CHIP_BACKING: Themed = themed(glass(GLASS_IN_DARK, 74), glass(0xFFFFFF, 74));
/// Over a wide card's picture, from left to right, so the words on the left
/// stay readable.
pub const BAR_VEIL_LEFT: Themed = themed(glass(GLASS_IN_DARK, 88), glass(0xFFFFFF, 88));
pub const BAR_VEIL_RIGHT: Themed = themed(glass(GLASS_IN_DARK, 40), glass(0xFFFFFF, 40));
/// Behind words that lie on a picture, at its bottom edge.
pub const PICTURE_SHADE: Themed = themed(glass(0x000000, 60), glass(0x000000, 60));
/// Over a page while a drawer is open, and while a popup is.
pub const DIM_DRAWER: Themed = themed(glass(0x000000, 14), glass(0x000000, 8));
pub const DIM_POPUP: Themed = themed(glass(0x000000, 44), glass(0x000000, 30));

/// A button at rest, and under the pointer.
pub const CONTROL_FILL: Themed = themed(glass(0xFFFFFF, 5), glass(CONTROL_IN_LIGHT, 5));
pub const CONTROL_HOVER: Themed = themed(glass(0xFFFFFF, 10), glass(CONTROL_IN_LIGHT, 10));
/// How much is left of a button that cannot be pressed right now, in percent.
pub const CONTROL_OFF_STRENGTH: u8 = 50;
/// The line around a group's icon.
pub const EMBLEM_EDGE: Themed = themed(glass(0xFFFFFF, 22), glass(0xFFFFFF, 90));
/// Where a picture is still missing: an avatar's disc, a card's picture.
pub const PICTURE_MISSING: Themed = themed(glass(INK_IN_DARK, 10), glass(INK_IN_LIGHT, 10));
/// A thin line between two parts of a card.
pub const LINE: Themed = themed(glass(0xFFFFFF, 8), glass(EDGE_IN_LIGHT, 12));
pub const SCROLL_THUMB: Themed = themed(glass(0xFFFFFF, 14), glass(CONTROL_IN_LIGHT, 20));
/// A panel in one of the small pictures that a theme is picked by.
pub const LOOK_PANE: Themed = themed(glass(0xFFFFFF, 9), glass(0xFFFFFF, 85));
/// Selected words in a typing box.
pub const TEXT_SELECTION: Themed = themed(glass(0x2B7CE8, 45), glass(0x1769E8, 25));
/// Behind the letters of a name that a search found.
pub const FOUND_LETTERS: Themed = themed(glass(INK_IN_DARK, 16), glass(INK_IN_LIGHT, 16));

/// The three choices of glass frost, in percent. They scale every blur and tint except
/// popups. Below 85, words on the brightest part of the glow get hard to read.
pub const FROST_LEAST: u8 = 85;
pub const FROST_DEFAULT: u8 = 100;
pub const FROST_MOST: u8 = 150;
/// Whatever is chosen, a tint gets no thicker than this, in percent.
pub const FROST_TINT_MOST: u8 = 96;

// ── 4. Text ─────────────────────────────────────────────────────────────────

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TextRole {
    /// VRX's name where it stands alone: when VRX starts for the first time.
    BigDisplay,
    /// The VRX wordmark and big numbers. Nothing else.
    Display,
    PageTitle,
    /// The name on a wide picture card.
    BigTitle,
    /// The name on a picture card or in a popup.
    Title,
    /// A group's name on the Dashboard.
    SectionHeader,
    /// A smaller group's name: FAVORITES (3).
    Caps,
    /// Names, card titles and sidebar pages.
    CardTitle,
    /// The same but calmer, where every row has one: a setting, an event.
    RowTitle,
    /// A sentence on a page, the name of a control, and what is typed.
    Sentence,
    Body,
    /// The quieter line under a name.
    Detail,
    /// Words in big buttons.
    BigLabel,
    /// The platforms in the filter at the top of a page.
    FilterLabel,
    /// Words in buttons, tabs and pills.
    Label,
    /// Words in small pills.
    Badge,
    /// The line under VRX's name.
    Tagline,
}

/// The fonts that Japanese is written in, on macOS, Windows and Linux.
pub const JAPANESE_FONTS: [&str; 4] = [
    "Hiragino Sans",
    "Yu Gothic UI",
    "Noto Sans CJK JP",
    "Noto Sans JP",
];

pub const TEXT_BIG_DISPLAY: TextSpec = TextSpec {
    letter_spacing: 2.0,
    ..text(Face::Pixel, 64.0, 64.0, 400)
};
pub const TEXT_DISPLAY: TextSpec = TextSpec {
    letter_spacing: 1.5,
    ..text(Face::Pixel, 40.0, 40.0, 400)
};
pub const TEXT_PAGE_TITLE: TextSpec = text(Face::Sans, 25.0, 36.0, 800);
pub const TEXT_BIG_TITLE: TextSpec = text(Face::Sans, 25.0, 32.0, 700);
pub const TEXT_TITLE: TextSpec = text(Face::Sans, 18.0, 24.0, 700);
pub const TEXT_SECTION_HEADER: TextSpec = TextSpec {
    uppercase: true,
    letter_spacing: 2.0,
    ..text(Face::Pixel, 18.0, 24.0, 400)
};
pub const TEXT_CAPS: TextSpec = TextSpec {
    uppercase: true,
    letter_spacing: 1.2,
    ..text(Face::Sans, 12.0, 16.0, 600)
};
pub const TEXT_CARD_TITLE: TextSpec = text(Face::Sans, 14.0, 20.0, 600);
pub const TEXT_ROW_TITLE: TextSpec = text(Face::Sans, 14.0, 20.0, 500);
pub const TEXT_SENTENCE: TextSpec = text(Face::Sans, 14.0, 20.0, 400);
pub const TEXT_BODY: TextSpec = text(Face::Sans, 13.0, 20.0, 400);
pub const TEXT_DETAIL: TextSpec = text(Face::Sans, 12.5, 16.0, 400);
pub const TEXT_BIG_LABEL: TextSpec = text(Face::Sans, 13.0, 20.0, 600);
pub const TEXT_FILTER_LABEL: TextSpec = TextSpec {
    letter_spacing: 0.5,
    ..text(Face::Sans, 13.0, 16.0, 700)
};
pub const TEXT_LABEL: TextSpec = text(Face::Sans, 12.0, 16.0, 600);
pub const TEXT_BADGE: TextSpec = text(Face::Sans, 10.0, 12.0, 700);
pub const TEXT_TAGLINE: TextSpec = TextSpec {
    letter_spacing: 0.5,
    ..text(Face::Sans, 11.0, 16.0, 400)
};
/// The upright word on a platform tab: its size, and how far its letters stand apart. A
/// drawing, always from Inter SemiBold, so it is not a `TextRole`.
pub const TEXT_TAB: (f32, f32) = (10.5, 0.9);

// ── 5. Colors ───────────────────────────────────────────────────────────────

/// What everything sits on. It shifts slightly down the window: the first at
/// the top edge, the last at the bottom edge.
pub const CANVAS_TOP: Themed = themed(solid(CANVAS_IN_DARK), solid(0xF3F6FA));
pub const CANVAS: Themed = themed(solid(CANVAS_IN_DARK), solid(0xE7ECF3));
pub const CANVAS_BOTTOM: Themed = themed(solid(CANVAS_IN_DARK), solid(0xDFE5EE));

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Ink {
    /// Names, titles and values.
    Primary,
    /// Everything quieter.
    Muted,
    /// The quietest: what an empty typing box says.
    Faint,
    /// As quiet, in the sidebar and the setup: the line under VRX's name, and the steps
    /// still to come.
    FaintOnFrame,
}

pub const INK_PRIMARY: Themed = themed(solid(INK_IN_DARK), solid(INK_IN_LIGHT));
pub const INK_MUTED: Themed = themed(glass(0xE7E1FA, 72), glass(0x1A1826, 76));
pub const INK_FAINT: Themed = themed(glass(0xD8D0F2, 62), glass(0x2C293E, 68));
/// Glass that catches more light needs a little more in dark.
pub const INK_FAINT_ON_FRAME: Themed = themed(glass(0xD8D0F2, 68), INK_FAINT.light);
/// Words on a picture's shaded edge, in both themes.
pub const INK_ON_PICTURE: Themed = themed(solid(0xFFFFFF), solid(0xFFFFFF));

// Each color below is a pair: the hue that fills and edges things, and the
// version of it that words are written in.
//
//                                       dark hue   dark word  light hue  light word

pub const STATUS_JOIN_ME: Tone = tone(0x3AA0FF, 0x62B3FF, 0x1772E0, 0x114A8A);
pub const STATUS_ONLINE: Tone = tone(0x43C95A, 0x43C95A, 0x13A04B, 0x0C582A);
pub const STATUS_ASK_ME: Tone = tone(0xFF9A3D, 0xFF9D43, 0xE46A0E, 0x773B0B);
pub const STATUS_BUSY: Tone = tone(0xE5484B, 0xEF8F91, 0xD9363B, 0x862226);
pub const STATUS_ACTIVE: Tone = tone(0x2DD4BF, 0x2DD4BF, 0x0A9A8F, 0x05554F);
pub const STATUS_OFFLINE: Tone = tone(0x6B6480, 0xA8A4B5, 0x868A97, 0x4A4D54);

// Who may join, green (open) to orange (locked). Groups are purple.
pub const ACCESS_PUBLIC: Tone = tone(0x3EE36A, 0x3EE36A, 0x16AD48, 0x0F5928);
pub const ACCESS_FRIENDS_PLUS: Tone = tone(0xB7DE4F, 0xB7DE4F, 0x7BA51A, 0x40550F);
pub const ACCESS_FRIENDS: Tone = tone(0xE6C353, 0xE6C353, 0xC29410, 0x604B0E);
pub const ACCESS_INVITE_PLUS: Tone = tone(0xFFC172, 0xFFC172, 0xE58A1F, 0x72440E);
pub const ACCESS_INVITE: Tone = tone(0xFFA14E, 0xFFA14E, 0xDD6A14, 0x753C0F);
pub const ACCESS_GROUP_PUBLIC: Tone = tone(0xBFA0FF, 0xC1A3FF, 0x7D5CE0, 0x523A92);
pub const ACCESS_GROUP_PLUS: Tone = tone(0x9D80F6, 0xB6A0F8, 0x6C48D6, 0x4A3399);
pub const ACCESS_GROUP: Tone = tone(0x8D61F0, 0xB897FF, 0x5C37CF, 0x412B8F);

// Which moderation rules apply. Rose is public, ice is private.
pub const POLICY_PUBLIC: Tone = tone(0xED7AB6, 0xF093C4, 0xC84F91, 0x7C2C5A);
pub const POLICY_PRIVATE: Tone = tone(0x62D3E8, 0x62D3E8, 0x228EAA, 0x135363);

// Tag families.
pub const TAG_LANGUAGE: Tone = POLICY_PRIVATE;
pub const TAG_VIBE: Tone = POLICY_PUBLIC;
pub const TAG_AI: Tone = ACCESS_GROUP_PUBLIC;

pub const FEEDBACK_ERROR: Tone = tone(0xFCA5A5, 0xFCA5A5, 0xB4232C, 0x831A20);
pub const FEEDBACK_WARNING: Tone = tone(0xF59E0B, 0xF59E0B, 0xA15C00, 0x774400);
/// The favorite star.
pub const FAVORITE: Themed = themed(solid(0xFCD34D), solid(0xA16207));
/// The same beside a name, which can be on a row in a platform's color.
pub const FAVORITE_BESIDE_NAME: Themed = themed(FAVORITE.dark, solid(0x965B07));

/// The three letters of the VRX wordmark. They stay whichever platforms are on:
/// the name is VRX's own.
pub const WORDMARK: [Themed; 3] = [
    themed(solid(0x2B7CE8), solid(0x1769E8)),
    themed(solid(0xE8E8F0), solid(0x30323B)),
    themed(solid(0xF3711E), solid(0xEC6210)),
];

// Platforms, following each brand. In light, a platform pill is a solid fill
// with a white word, so it reads at a glance down a list.
pub const VRCHAT: Brand = Brand {
    tone: tone(0x2B7CE8, 0x80B0F1, 0x1769E8, 0x1155C8),
    light_badge: 0x1769E8,
    dark_picked_word: 0xB7D2F7,
    dark_tab_word: 0x98BFF4,
    light_players_word: 0x1050BC,
    glow: themed(100, 100),
};
pub const CHILLOUTVR: Brand = Brand {
    tone: tone(0xF3711E, 0xF7A16A, 0xEC6210, 0xB03C08),
    light_badge: 0xC84C08,
    dark_picked_word: 0xFAC4A1,
    dark_tab_word: 0xFAC29E,
    light_players_word: 0x9B3507,
    glow: themed(77, 89),
};
pub const LIGHT_BADGE_WORD: Color = solid(0xFFFFFF);

pub const fn brand(platform: Platform) -> Brand {
    match platform {
        Platform::VrChat => VRCHAT,
        Platform::ChilloutVr => CHILLOUTVR,
    }
}

// ── 6. Sizes, borders and depth ─────────────────────────────────────────────

/// Button and input heights.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum ControlSize {
    /// Quiet words beside a heading, such as "See all".
    Small = 24,
    /// In rows and on cards.
    Medium = 28,
    /// On their own: Refresh, a popup's answers, typing boxes.
    Large = 36,
    /// Sidebar pages, and a drawer's one big button.
    Tall = 40,
}

/// One of a set of tabs, inside its track.
pub const TAB_OPTION_HEIGHT: f32 = 30.0;

/// Round buttons.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum RoundSize {
    /// The − and + of a stepper.
    Small = 24,
    Medium = 32,
    /// In the sidebar.
    Large = 36,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum AvatarSize {
    /// Chips and lines of an activity list.
    Tiny = 28,
    /// Cards and short rows.
    Small = 36,
    /// Friend rows.
    Medium = 48,
    /// Friend details and profiles.
    Large = 72,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum IconSize {
    /// The favorite star beside a name.
    Tiny = 12,
    Small = 16,
    Large = 18,
}

pub const BORDER: f32 = 1.0;
/// The line around whatever the keyboard is on.
pub const FOCUS_RING: f32 = 2.0;
/// The status ring around an avatar, in rows and details, and when it is small.
pub const STATUS_RING: f32 = 2.5;
pub const STATUS_RING_SMALL: f32 = 1.5;
/// The status dot on an avatar, with the gap cut out around it. A tiny avatar's
/// is small enough to stay off its letter.
pub const STATUS_DOT: f32 = 16.0;
pub const STATUS_DOT_SMALL: f32 = 12.0;
pub const STATUS_DOT_TINY: f32 = 10.0;
pub const STATUS_DOT_GAP: f32 = 2.0;
pub const STATUS_DOT_GAP_TINY: f32 = 1.5;
/// The dot beside a status word, and how far its light reaches.
pub const DOT: f32 = 8.0;
pub const DOT_GLOW: f32 = 6.0;
/// How thick an icon's lines are, on a drawing 24 wide, and those of the − and +
/// in a stepper.
pub const ICON_LINE: f32 = 1.8;
pub const ICON_LINE_BOLD: f32 = 3.0;

/// Pill heights: in rows and on cards, and the small one on pictures.
pub const PILL_HEIGHT: f32 = 28.0;
pub const SMALL_PILL_HEIGHT: f32 = 20.0;
/// In a line of words, so no taller than the line.
pub const TINY_PILL_HEIGHT: f32 = 16.0;
/// The picture of a badge, before its name in a pill.
pub const PILL_PICTURE: (f32, f32) = (16.0, 16.0);
/// The two platform pills: the short one (VRC) and the full name (VRChat). Each
/// is one size for every platform, which brings only its words and its color.
/// They fit 4 and 12 letters.
pub const PLATFORM_ACRONYM_WIDTH: f32 = 40.0;
pub const PLATFORM_NAME_WIDTH: f32 = 88.0;
/// A name with a pill goes under the picture beside it when it would get less.
pub const NAME_LEAST: f32 = 120.0;
/// A friend's row, and the platform tab at its left end.
pub const FRIEND_ROW_HEIGHT: f32 = 60.0;
pub const PLATFORM_TAB: (f32, f32) = (21.0, 52.0);
/// The line at the sidebar's edge beside the page that is open.
pub const SPINE: (f32, f32) = (3.0, 20.0);

pub const SIDEBAR_WIDTH: f32 = 248.0;
/// A page's name, the filter and the counts sit in a strip this tall.
pub const TOP_BAR_HEIGHT: f32 = 52.0;
/// Friend details slide in from the right, this wide.
pub const DRAWER_WIDTH: f32 = 372.0;
/// A question in the middle of the window.
pub const DIALOG_WIDTH: f32 = 400.0;
/// One with a long text in it.
pub const WIDE_DIALOG_WIDTH: f32 = 600.0;
/// A few steps one after another, in the middle of the window: at most this wide and
/// this tall. A bar over each step's name says how far the user is.
pub const STEP_CARD: (f32, f32) = (640.0, 660.0);
pub const STEP_BAR_HEIGHT: f32 = 3.0;
/// The small pictures of VRX that a theme is picked by, and the share of one that its
/// sidebar takes.
pub const LOOK_PICTURE_HEIGHT: f32 = 64.0;
pub const LOOK_SIDEBAR: f32 = 0.22;
/// A small list of choices beside a button.
pub const MENU_WIDTH: f32 = 220.0;
/// The same with a few settings in it.
pub const SETTINGS_MENU_WIDTH: f32 = 340.0;
/// A month of days, seven beside each other.
pub const CALENDAR_WIDTH: f32 = 320.0;
/// The most of the page a sheet from the bottom covers. In the smallest window
/// it ends right under the page's top strip.
pub const SHEET_HEIGHT: f32 = 554.0;
/// Pulled up, it covers all but this much of the window above it.
pub const SHEET_GAP: f32 = 64.0;
/// The bar that a sheet is pulled by, wide and tall.
pub const GRAB_BAR: (f32, f32) = (44.0, 4.0);
/// The same bar on end, at the side of something that is dragged wider.
pub const EDGE_BAR: (f32, f32) = (GRAB_BAR.1, GRAB_BAR.0);
/// The dashed line where a card would go: how long a dash is, and the gap after it. Both
/// count in how thick the line is.
pub const OUTLINE_DASH: (f32, f32) = (6.0, 4.0);
/// Pressing the bar is not pulling it until the pointer moved this far.
pub const GRAB_SLACK: f32 = 4.0;
/// How far to pull it for more or less, and how far down for the sheet to close.
pub const GRAB_CHANGES_AFTER: f32 = 56.0;
pub const GRAB_CLOSES_AFTER: f32 = 72.0;
pub const SCROLLBAR_WIDTH: f32 = 8.0;
/// The shortest the scrollbar's thumb gets.
pub const SCROLL_THUMB_LEAST: f32 = 32.0;

/// Things beside each other share a row evenly, as many as fit at this width: words
/// with a number, and cards with a picture beside them.
pub const COLUMN_LEAST: f32 = 120.0;
pub const WIDE_COLUMN_LEAST: f32 = 200.0;
/// A row of the Dashboard has this many columns, and what is in it takes a share of
/// them. A page narrower than this puts everything under each other.
pub const ROW_COLUMNS: u16 = 6;
pub const TILES_LEAST: f32 = 520.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Share {
    Third,
    Half,
    TwoThirds,
    Full,
}

/// Picture cards share a row evenly, as many as fit at this width: two beside
/// the sidebar in the smallest window. Small ones, such as avatars, fit three.
pub const PICTURE_CARD_LEAST: f32 = 256.0;
pub const SMALL_CARD_LEAST: f32 = 164.0;
/// Worlds are worth a closer look. On a large screen their cards get wider instead of more: this
/// many share a row until each is this wide.
pub const GROWING_CARDS: usize = 5;
pub const GROWING_CARD_MOST: f32 = 730.0;
/// Hot instances are few, so their cards share the whole row: one alone takes all of it, two take
/// a half each, and never more than this many are beside each other.
pub const SHARING_CARDS: usize = 3;
/// A card picture's width to its height.
pub const PICTURE_RATIO: (f32, f32) = (16.0, 7.0);
/// Where a few cards share the whole row, one alone is as wide as the page. A picture there gets
/// no taller than this, and takes no more than this share of the window's height.
pub const LOW_PICTURE_HEIGHT: f32 = 268.0;
pub const LOW_PICTURE_SHARE: f32 = 0.18;
pub const SMALL_PICTURE_RATIO: (f32, f32) = (4.0, 3.0);
/// The same for the world in a friend's details.
pub const DRAWER_PICTURE_RATIO: (f32, f32) = (16.0, 9.0);
/// How large pictures from the platforms are kept: enough for the largest round
/// one, for one across a card or a drawer, and for one across a card on a large screen.
pub const KEPT_SMALL: (f32, f32) = (
    AvatarSize::Large as u8 as f32,
    AvatarSize::Large as u8 as f32,
);
pub const KEPT_LARGE: (f32, f32) = (420.0, 315.0);
pub const KEPT_WIDE: (f32, f32) = (
    GROWING_CARD_MOST,
    GROWING_CARD_MOST * PICTURE_RATIO.1 / PICTURE_RATIO.0,
);
/// A picture beside words.
pub const THUMB: (f32, f32) = (60.0, 45.0);
/// A group's own icon, and the line around it.
pub const EMBLEM: f32 = 56.0;
pub const EMBLEM_RING: f32 = 2.0;
/// A group without a banner gets its icon instead, this blurred and this strong
/// in percent.
pub const BANNER_STAND_IN_BLUR: f32 = 40.0;
pub const BANNER_STAND_IN_STRENGTH: u8 = 60;
/// A group without either gets its platform's color, falling from the top left.
pub const BANNER_STAND_IN: Themed<u8> = themed(17, 50);
/// A Dashboard card that is one wide line.
pub const BAR_CARD_HEIGHT: f32 = 112.0;
/// The picture across the top of a sheet.
pub const BANNER_HEIGHT: f32 = 132.0;
/// A card with its picture beside the name.
pub const SIDE_CARD_HEIGHT: f32 = 96.0;
/// The names in a list of facts, so the values line up.
pub const FACT_NAME_WIDTH: f32 = 96.0;
/// The same for names of a few words.
pub const WIDE_FACT_NAME_WIDTH: f32 = 136.0;
/// When something happened, at the end of a row: "Dec 23, 12:34 PM". With a year it is
/// two lines.
pub const WHEN_WIDTH: f32 = 108.0;
/// Room to type a few lines.
pub const TEXT_AREA_HEIGHT: f32 = 96.0;
/// Where the name goes on a picture card that is on its way.
pub const LOADING_WORDS_HEIGHT: f32 = 68.0;
/// The most a list in a popup takes before it scrolls.
pub const POPUP_LIST_HEIGHT: f32 = 320.0;
/// The same for the choices in a menu.
pub const CHOICE_LIST_HEIGHT: f32 = 164.0;
/// The most of a small row that what it says at its end takes.
pub const ROW_DETAIL_SHARE: f32 = 0.6;
/// A long list or a long text in a popup always takes this much.
pub const POPUP_PAGE_HEIGHT: f32 = 360.0;
/// How far an arrow key scrolls a text.
pub const KEY_SCROLL: f32 = 48.0;
/// A short word on how something went, at the most.
pub const TOAST_WIDTH: f32 = 440.0;
/// A number between − and +.
pub const STEPPER_VALUE_WIDTH: f32 = 32.0;
/// A word or two between them.
pub const STEPPER_WORDS_WIDTH: f32 = 72.0;

/// The window opens at this size and cannot get smaller.
pub const WINDOW_WIDTH: f32 = 900.0;
pub const WINDOW_HEIGHT: f32 = 670.0;
/// How much higher than the page the whole window is, with the bar at its top. On Windows
/// that is 39.
pub const WINDOW_FRAME: f32 = 40.0;
/// The same on macOS, where all of it is the bar at the top. For a program that was built
/// with older tools it is 28.
pub const WINDOW_FRAME_ON_MAC: f32 = 32.0;

/// How far a surface floats above what is under it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Depth {
    None,
    Chip,
    Card,
    Panel,
    Modal,
}

pub const DEPTH_CHIP: Shadow = Shadow {
    down: 3.0,
    blur: 8.0,
    color: themed(glass(0x000000, 38), glass(SHADOW_IN_LIGHT, 22)),
};
pub const DEPTH_CARD: Shadow = Shadow {
    down: 5.0,
    blur: 16.0,
    color: themed(glass(0x000000, 30), glass(SHADOW_IN_LIGHT, 12)),
};
pub const DEPTH_PANEL: Shadow = Shadow {
    down: 12.0,
    blur: 40.0,
    color: themed(glass(0x000000, 50), glass(SHADOW_IN_LIGHT, 13)),
};
pub const DEPTH_MODAL: Shadow = Shadow {
    down: 12.0,
    blur: 44.0,
    color: themed(glass(0x000000, 50), glass(SHADOW_IN_LIGHT, 24)),
};

// ── 7. Motion ───────────────────────────────────────────────────────────────

/// How long things take, in milliseconds. With reduced motion on, everything
/// happens at once.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u16)]
pub enum Motion {
    /// Panels, drawers and anything that slides.
    Smooth = 220,
    /// One breath of a loading placeholder.
    Pulse = 1800,
}

/// How strong a loading placeholder is when it is faintest, in percent, and how
/// often it is drawn each second.
pub const PULSE_LEAST: u8 = 45;
pub const PULSE_FRAMES: f32 = 30.0;

// ── 8. Background glow ──────────────────────────────────────────────────────

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Glow {
    Off,
    Muted,
    Standard,
    Vivid,
}

/// Where the first and the last platform's glows are centered, as a share of the
/// window's width and height.
pub const GLOW_FIRST_AT: (f32, f32) = (0.12, 0.06);
pub const GLOW_LAST_AT: (f32, f32) = (0.92, 0.96);

/// A wisp is a small second glow between the first one and the middle of the
/// window. Where the two are, how far they reach and where they have faded to
/// nothing, in the same shares.
pub const WISP_FIRST_AT: (f32, f32) = (0.30, 0.22);
pub const WISP_LAST_AT: (f32, f32) = (0.74, 0.78);
pub const WISP_REACH: (u8, u8) = (32, 25);
pub const WISP_FADE: u8 = 68;

/// Two glows in the colors of the platforms that are on: the first one's at the
/// top left, the last one's at the bottom right. Strengths and reach are
/// percentages; reach is of the window's width and height.
pub const GLOW_OFF: GlowSpec = GlowSpec {
    reach: (0, 0),
    fade: 0,
    strength: themed(0, 0),
    wisps: themed(0, 0),
};
pub const GLOW_MUTED: GlowSpec = GlowSpec {
    reach: (58, 50),
    fade: 60,
    strength: themed(26, 30),
    wisps: themed(0, 0),
};
pub const GLOW_STANDARD: GlowSpec = GlowSpec {
    reach: (95, 78),
    fade: 74,
    strength: themed(30, 42),
    wisps: themed(0, 0),
};
pub const GLOW_VIVID: GlowSpec = GlowSpec {
    reach: (120, 95),
    fade: 82,
    strength: themed(39, 54),
    wisps: themed(15, 15),
};

/// How much of the canvas's color lies over the user's own background picture, in
/// percent, so that words on it stay easy to read.
pub const PICTURE_FADE_LOW: Themed<u8> = themed(35, 18);
pub const PICTURE_FADE_MEDIUM: Themed<u8> = themed(55, 34);
pub const PICTURE_FADE_HIGH: Themed<u8> = themed(75, 55);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Fade {
    Low,
    Medium,
    High,
}

/// The most dots VRX keeps along the longer side of that picture.
pub const KEPT_BACKGROUND: u32 = 2560;

// ════════════════════════════════════════════════════════════════════════════
// Nothing to change below here: the shapes the values above are written in.
// ════════════════════════════════════════════════════════════════════════════

/// A color and how strong it is, 0 to 100.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Color {
    pub hex: u32,
    pub percent: u8,
}

/// A value for the dark theme and one for the light theme.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Themed<T = Color> {
    pub dark: T,
    pub light: T,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Tone {
    pub hue: Themed,
    pub word: Themed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Brand {
    pub tone: Tone,
    pub light_badge: u32,
    /// `tone.word` where that is too hard to read: in dark picked in the filter and on the
    /// tab of a row, in light beside the number of players.
    pub dark_picked_word: u32,
    pub dark_tab_word: u32,
    pub light_players_word: u32,
    /// Percent of the glow's strength. Bright colors need less.
    pub glow: Themed<u8>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct GlassSpec {
    pub tint: Themed,
    pub border: Themed,
    /// The thin line of light along the top edge.
    pub lit_edge: Themed,
    pub depth: Depth,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Shadow {
    pub down: f32,
    /// How far it takes to fade out, as design tools and CSS count it.
    pub blur: f32,
    pub color: Themed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Face {
    /// Inter.
    Sans,
    /// VT323, the pixel face.
    Pixel,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TextSpec {
    pub face: Face,
    pub size: f32,
    pub line_height: f32,
    pub weight: u16,
    pub letter_spacing: f32,
    pub uppercase: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct GlowSpec {
    pub reach: (u8, u8),
    /// Where the glow has faded to nothing, as a share of its reach.
    pub fade: u8,
    pub strength: Themed<u8>,
    /// How strong the two wisps are at their centers.
    pub wisps: Themed<u8>,
}

const fn solid(hex: u32) -> Color {
    Color { hex, percent: 100 }
}

const fn glass(hex: u32, percent: u8) -> Color {
    Color { hex, percent }
}

const fn themed<T: Copy>(dark: T, light: T) -> Themed<T> {
    Themed { dark, light }
}

const fn tone(dark_hue: u32, dark_word: u32, light_hue: u32, light_word: u32) -> Tone {
    Tone {
        hue: themed(solid(dark_hue), solid(light_hue)),
        word: themed(solid(dark_word), solid(light_word)),
    }
}

const fn text(face: Face, size: f32, line_height: f32, weight: u16) -> TextSpec {
    TextSpec {
        face,
        size,
        line_height,
        weight,
        letter_spacing: 0.0,
        uppercase: false,
    }
}

impl Space {
    pub const ALL: [Self; 7] = [
        Self::S4,
        Self::S8,
        Self::S12,
        Self::S16,
        Self::S20,
        Self::S24,
        Self::S32,
    ];
}

impl Themed {
    /// As strong as this many panes of it on one another.
    const fn panes(self, count: u32) -> Self {
        const fn stacked(one: Color, count: u32) -> Color {
            // What one pane lets through, of what the ones before let through.
            let whole = 100_u32.pow(count - 1);
            let through = (100 - one.percent as u32).pow(count);
            let through = (through + whole / 2) / whole;
            glass(one.hex, (100 - through) as u8)
        }
        themed(stacked(self.dark, count), stacked(self.light, count))
    }
}

impl Glass {
    pub const fn spec(self) -> GlassSpec {
        match self {
            Self::Panel => GLASS_PANEL,
            Self::Frame => GLASS_FRAME,
            Self::Card | Self::LitCard => GLASS_CARD,
            Self::Strip => GLASS_STRIP,
            Self::Chip => GLASS_CHIP,
            Self::Sheet => GLASS_SHEET,
            Self::Modal => GLASS_MODAL,
        }
    }
}

impl Radius {
    pub const fn pixels(self) -> f32 {
        match self {
            Self::Mark => MARK_RADIUS,
            Self::Chip => CHIP_RADIUS,
            Self::Row => ROW_RADIUS,
            Self::Control => CONTROL_RADIUS,
            Self::Panel => PANEL_RADIUS,
            Self::Full => 9999.0,
        }
    }
}

impl TextRole {
    pub const ALL: [Self; 17] = [
        Self::BigDisplay,
        Self::Display,
        Self::PageTitle,
        Self::BigTitle,
        Self::Title,
        Self::SectionHeader,
        Self::Caps,
        Self::CardTitle,
        Self::RowTitle,
        Self::Sentence,
        Self::Body,
        Self::Detail,
        Self::BigLabel,
        Self::FilterLabel,
        Self::Label,
        Self::Badge,
        Self::Tagline,
    ];

    pub const fn spec(self) -> TextSpec {
        match self {
            Self::BigDisplay => TEXT_BIG_DISPLAY,
            Self::Display => TEXT_DISPLAY,
            Self::PageTitle => TEXT_PAGE_TITLE,
            Self::BigTitle => TEXT_BIG_TITLE,
            Self::Title => TEXT_TITLE,
            Self::SectionHeader => TEXT_SECTION_HEADER,
            Self::Caps => TEXT_CAPS,
            Self::CardTitle => TEXT_CARD_TITLE,
            Self::RowTitle => TEXT_ROW_TITLE,
            Self::Sentence => TEXT_SENTENCE,
            Self::Body => TEXT_BODY,
            Self::Detail => TEXT_DETAIL,
            Self::BigLabel => TEXT_BIG_LABEL,
            Self::FilterLabel => TEXT_FILTER_LABEL,
            Self::Label => TEXT_LABEL,
            Self::Badge => TEXT_BADGE,
            Self::Tagline => TEXT_TAGLINE,
        }
    }
}

impl Ink {
    pub const fn color(self) -> Themed {
        match self {
            Self::Primary => INK_PRIMARY,
            Self::Muted => INK_MUTED,
            Self::Faint => INK_FAINT,
            Self::FaintOnFrame => INK_FAINT_ON_FRAME,
        }
    }
}

impl Depth {
    pub const fn shadow(self) -> Option<Shadow> {
        match self {
            Self::None => None,
            Self::Chip => Some(DEPTH_CHIP),
            Self::Card => Some(DEPTH_CARD),
            Self::Panel => Some(DEPTH_PANEL),
            Self::Modal => Some(DEPTH_MODAL),
        }
    }
}

impl GlowSpec {
    /// How strong one platform's glow is at its center.
    pub fn strength_of(&self, brand: &Brand) -> Themed<u8> {
        brand.share_of(self.strength)
    }

    /// How strong one platform's wisp is at its center.
    pub fn wisp_of(&self, brand: &Brand) -> Themed<u8> {
        brand.share_of(self.wisps)
    }
}

impl Brand {
    fn share_of(&self, strength: Themed<u8>) -> Themed<u8> {
        let share = |strength: u8, glow: u8| (u16::from(strength) * u16::from(glow) / 100) as u8;
        Themed {
            dark: share(strength.dark, self.glow.dark),
            light: share(strength.light, self.glow.light),
        }
    }
}

impl Share {
    pub const ALL: [Self; 4] = [Self::Third, Self::Half, Self::TwoThirds, Self::Full];

    pub const fn columns(self) -> u16 {
        match self {
            Self::Third => ROW_COLUMNS / 3,
            Self::Half => ROW_COLUMNS / 2,
            Self::TwoThirds => ROW_COLUMNS * 2 / 3,
            Self::Full => ROW_COLUMNS,
        }
    }
}

impl Fade {
    /// What lies over the picture.
    pub const fn color(self) -> Themed {
        let percent = match self {
            Self::Low => PICTURE_FADE_LOW,
            Self::Medium => PICTURE_FADE_MEDIUM,
            Self::High => PICTURE_FADE_HIGH,
        };
        themed(
            glass(CANVAS.dark.hex, percent.dark),
            glass(CANVAS.light.hex, percent.light),
        )
    }
}

impl Glow {
    pub const ALL: [Self; 4] = [Self::Off, Self::Muted, Self::Standard, Self::Vivid];

    pub const fn spec(self) -> GlowSpec {
        match self {
            Self::Off => GLOW_OFF,
            Self::Muted => GLOW_MUTED,
            Self::Standard => GLOW_STANDARD,
            Self::Vivid => GLOW_VIVID,
        }
    }
}
