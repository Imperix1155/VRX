//! Turns design values into GPUI styling.
//!
//! This is the only place that calls GPUI's raw sizing and color functions.
//! Everything here takes a token, so `.pad(PANEL_PADDING)` compiles and
//! `.pad(17.0)` does not.
//!
//! `TokenStyle` stays inside this crate. A screen that needs it is missing a
//! piece: add the piece to the kit.
//!
//! ```compile_fail
//! use vrx_ui::style::TokenStyle; // private, so a screen cannot style itself
//! ```

use std::{sync::LazyLock, time::Duration};

use gpui::{
    Animation, Background, BoxShadow, Font, FontFallbacks, FontWeight, Hsla, ParentElement, Pixels,
    Styled, TextTransform, ease_out_quint, font, linear_color_stop, linear_gradient,
    pulsating_between, px, relative, rgb_to_hsla, rgba,
};
use vrx_core::{AccessTier, Platform, PolicySpace, Signal, TagFamily};

use crate::{
    Mode, Ui,
    canvas::{GlassLight, GlassShadow},
    frost::is_on_glass,
    tokens::*,
};

/// Who writes what Inter cannot. Left to itself, a system may pick a font
/// without the weight that is asked for and smudge it bold.
static JAPANESE: LazyLock<FontFallbacks> = LazyLock::new(|| {
    let fonts = JAPANESE_FONTS.map(str::to_owned);
    FontFallbacks::from_fonts(fonts.to_vec())
});

impl Color {
    pub fn hsla(self) -> Hsla {
        let alpha = (f32::from(self.percent) / 100.0 * 255.0).round() as u32;
        rgb_to_hsla(rgba(self.hex << 8 | alpha))
    }

    pub const fn at(self, percent: u8) -> Self {
        Self { percent, ..self }
    }

    /// The single color that looks the same as `self` laid over `under`.
    pub fn over(self, under: Self) -> Self {
        let (top, bottom) = (u32::from(self.percent), u32::from(under.percent));
        // Both shares are in hundredths of a percent.
        let top_share = top * 100;
        let bottom_share = bottom * (100 - top);
        let total = top_share + bottom_share;
        if total == 0 {
            return self;
        }
        let mix = |shift: u32| {
            let channel = |hex: u32| hex >> shift & 0xFF;
            let sum = channel(self.hex) * top_share + channel(under.hex) * bottom_share;
            ((sum + total / 2) / total) << shift
        };
        Self {
            hex: mix(16) | mix(8) | mix(0),
            percent: ((total + 50) / 100) as u8,
        }
    }

    fn frosted(self, frost: u8) -> Self {
        let percent = u16::from(self.percent) * u16::from(frost) / 100;
        self.at(percent.min(FROST_TINT_MOST.into()) as u8)
    }
}

impl Ui {
    pub fn color(&self, color: Themed) -> Hsla {
        self.mode.pick(color).hsla()
    }
}

impl Motion {
    pub fn duration(self) -> Duration {
        Duration::from_millis(self as u64)
    }

    /// Starts fast and settles. With reduced motion on, GPUI skips to the end.
    pub(crate) fn once(self) -> Animation {
        Animation::new(self.slide())
    }

    /// The same for something that changes its mind on the way.
    pub(crate) fn slide(self) -> gpui::Motion {
        gpui::Motion::new(self.duration()).with_easing(ease_out_quint())
    }

    /// Back and forth for as long as it shows, everywhere in step.
    pub(crate) fn again_and_again(self) -> Animation {
        Animation::new(self.duration())
            .repeat_synced()
            .with_max_fps(PULSE_FRAMES)
            .with_easing(pulsating_between(0.0, 1.0))
    }
}

pub(crate) trait TokenStyle: Styled {
    fn pad(self, space: Space) -> Self {
        self.p(space.pixels())
    }
    fn pad_x(self, space: Space) -> Self {
        self.px(space.pixels())
    }
    fn pad_y(self, space: Space) -> Self {
        self.py(space.pixels())
    }
    fn spaced(self, space: Space) -> Self {
        self.gap(space.pixels())
    }

    fn corner(self, radius: Radius) -> Self {
        self.rounded(px(radius.pixels()))
    }
    /// For what fills a piece right up to its border: a curve that much tighter.
    fn corner_inside(self, radius: Radius) -> Self {
        self.rounded(px(radius.pixels() - BORDER))
    }
    /// The same, for a picture at the top of a card.
    fn corner_top(self, radius: Radius) -> Self {
        self.rounded_t(px(radius.pixels() - BORDER))
    }

    /// The same, for a picture at the left of a card.
    fn corner_left(self, radius: Radius) -> Self {
        self.rounded_l(px(radius.pixels() - BORDER))
    }

    fn control_height(self, size: ControlSize) -> Self {
        self.h(px(f32::from(size as u8)))
    }
    fn round_size(self, size: RoundSize) -> Self {
        self.size(px(f32::from(size as u8))).flex_none()
    }
    fn avatar_size(self, size: AvatarSize) -> Self {
        self.size(px(f32::from(size as u8))).flex_none()
    }
    fn icon_size(self, size: IconSize) -> Self {
        self.size(px(f32::from(size as u8))).flex_none()
    }
    /// A set width and height from `tokens.rs`.
    fn set_size(self, (width, height): (f32, f32)) -> Self {
        self.w(px(width)).h(px(height)).flex_none()
    }

    fn text_role(self, role: TextRole) -> Self {
        let spec = role.spec();
        let family = match spec.face {
            Face::Sans => "Inter",
            Face::Pixel => "VT323",
        };
        let case = if spec.uppercase {
            TextTransform::Uppercase
        } else {
            TextTransform::None
        };
        self.font(Font {
            fallbacks: Some(JAPANESE.clone()),
            weight: FontWeight(f32::from(spec.weight)),
            ..font(family)
        })
        .text_size(px(spec.size))
        .line_height(px(spec.line_height))
        .letter_spacing(px(spec.letter_spacing))
        .text_transform(case)
    }

    /// A platform's own name, in its color.
    fn platform_word(self, platform: Platform, on: WordOn, ui: &Ui) -> Self {
        self.font_weight(FontWeight::BOLD)
            .text_color(platform_word(platform, on, ui.mode).hsla())
    }

    fn ink(self, ink: Ink, ui: &Ui) -> Self {
        self.text_color(ui.color(ink.color()))
    }

    fn hairline(self, color: Hsla) -> Self {
        self.border(px(BORDER)).border_color(color)
    }

    /// Frost, tint, border and lit edge. [`Pane::pane`] adds the rest.
    fn glass(self, glass: Glass, ui: &Ui) -> Self {
        let spec = glass.spec();
        let (frost, blurs) = match glass {
            // Popups must stay readable over anything, so the frost skips them. They lie
            // over words, whatever else is behind them.
            Glass::Sheet | Glass::Modal => (FROST_DEFAULT, true),
            Glass::Panel | Glass::Frame | Glass::Card | Glass::LitCard | Glass::Strip => {
                (ui.frost, !is_on_glass())
            }
            Glass::Chip => (ui.frost, false),
        };
        let styled = self
            .bg(ui.mode.pick(spec.tint).frosted(frost).hsla())
            .hairline(ui.color(spec.border))
            .lit_edge(spec.lit_edge, ui);
        if blurs {
            styled.backdrop_blur(px(GLASS_BLUR * f32::from(frost) / 100.0))
        } else {
            styled
        }
    }

    /// The thin line of light along the top edge.
    fn lit_edge(self, light: Themed, ui: &Ui) -> Self {
        self.shadow(vec![
            BoxShadow::new(px(0.0), px(BORDER), ui.color(light)).inset(),
        ])
    }

    /// A chip filled with `fill`, glossy at the top.
    fn chip(self, fill: Color, edge: Color, word: Color, ui: &Ui) -> Self {
        let gloss = ui.mode.pick(CHIP_GLOSS).over(fill);
        self.glass(Glass::Chip, ui)
            .bg(linear_gradient(
                180.0,
                linear_color_stop(gloss.hsla(), 0.0),
                linear_color_stop(fill.hsla(), f32::from(CHIP_GLOSS_END) / 100.0),
            ))
            .border_color(edge.hsla())
            .text_color(word.hsla())
    }

    /// A chip in one of the palette's colors.
    fn chip_tone(self, tone: Tone, ui: &Ui) -> Self {
        let hue = ui.mode.pick(tone.hue);
        self.chip(
            hue.at(ui.mode.pick(CHIP_FILL)),
            hue.at(ui.mode.pick(CHIP_EDGE)),
            ui.mode.pick(tone.word),
            ui,
        )
    }

    /// A chip with no color of its own.
    fn chip_plain(self, ink: Ink, ui: &Ui) -> Self {
        let spec = GLASS_CHIP;
        self.chip(
            ui.mode.pick(spec.tint),
            ui.mode.pick(spec.border),
            ui.mode.pick(ink.color()),
            ui,
        )
    }

    /// The picked one of a set.
    fn chosen(self, ui: &Ui) -> Self {
        self.bg(fade_down_right(
            ui.mode.pick(CHOSEN_FROM),
            ui.mode.pick(CHOSEN_TO),
        ))
        .lit_edge(GLASS_CHIP.lit_edge, ui)
    }

    /// A row or card washed in its platform's color. For a linked person the
    /// first platform is on the left and the last on the right.
    fn platform_wash(self, (left, right): (Platform, Platform), ui: &Ui) -> Self {
        let hue = |platform| ui.mode.pick(brand(platform).tone.hue);
        let card = ui.mode.pick(GLASS_CARD.tint).frosted(ui.frost);
        self.bg(fade_right(
            hue(left).at(ui.mode.pick(ROW_WASH_LEFT)).over(card),
            hue(right).at(ui.mode.pick(ROW_WASH_RIGHT)).over(card),
        ))
        .border_color(hue(left).at(ui.mode.pick(ROW_EDGE)).hsla())
    }

    /// A chip in two colors, split along its diagonal: someone in two places.
    fn chip_halves(self, (first, last): (Tone, Tone), ui: &Ui) -> Self {
        let half = |tone: Tone| ui.mode.pick(tone.hue).at(ui.mode.pick(CHIP_FILL)).hsla();
        let edge = ui.mode.pick(first.hue).at(ui.mode.pick(CHIP_EDGE));
        self.chip_plain(Ink::Primary, ui)
            .bg(split(half(last), half(first)))
            .border_color(edge.hsla())
    }

    /// Two platforms' colors running into each other, top to bottom.
    fn platform_blend(self, (top, bottom): (Platform, Platform), percent: u8, ui: &Ui) -> Self {
        let hue = |platform| ui.mode.pick(brand(platform).tone.hue).at(percent).hsla();
        self.bg(linear_gradient(
            180.0,
            linear_color_stop(hue(top), 0.0),
            linear_color_stop(hue(bottom), 1.0),
        ))
    }

    /// The canvas of one mode with a breath of the platforms' colors on it, for a small
    /// picture of VRX.
    fn platform_canvas(self, mode: Mode, ui: &Ui) -> Self {
        let (first, last) = ui.platforms.ends();
        let glow = |platform| {
            let brand = brand(platform);
            let strength = mode.pick(GLOW_STANDARD.strength_of(&brand));
            let hue = mode.pick(brand.tone.hue).at(strength);
            hue.over(mode.pick(CANVAS))
        };
        self.bg(fade_down_right(glow(first), glow(last)))
    }

    /// A box that stands for a pane in such a picture.
    fn small_pane(self, mode: Mode) -> Self {
        self.corner(Radius::Chip)
            .bg(mode.pick(LOOK_PANE).hsla())
            .hairline(mode.pick(GLASS_CARD.border).hsla())
    }

    /// Half of a disc, for one side of a picture that fills all of it. What sticks
    /// out does not show.
    fn left_half(self) -> Self {
        let half = self.absolute().top_0().left_0().h_full().w_1_2();
        half.overflow_hidden()
    }
    fn right_half(self) -> Self {
        let half = self.absolute().top_0().right_0().h_full().w_1_2();
        half.overflow_hidden()
    }
    fn twice_as_wide(self) -> Self {
        self.absolute().top_0().h_full().w(relative(2.0))
    }

    /// A linked person's disc without a picture: one platform's color up to the
    /// diagonal, the other's after it.
    fn platform_halves(self, (first, last): (Platform, Platform), ui: &Ui) -> Self {
        let half = |platform| {
            let hue = ui.mode.pick(brand(platform).tone.hue);
            hue.at(ui.mode.pick(ROW_WASH_LEFT)).hsla()
        };
        self.bg(split(half(last), half(first)))
    }
    /// A letter in place of a group's icon, on the fill of a platform tab.
    fn letter_color(self, platform: Option<Platform>, ui: &Ui) -> Self {
        let Some(platform) = platform else {
            return self.ink(Ink::Muted, ui);
        };
        let fill = ui.mode.pick(TAB_FILL);
        let (fill, _, word) = platform_chip(platform, ui.mode, fill, TAB_EDGE_IN_DARK);
        self.bg(fill.hsla()).text_color(word.hsla())
    }

    /// The group's icon where its banner would be, and what blurs it.
    fn banner_stand_in_strength(self) -> Self {
        self.opacity(f32::from(BANNER_STAND_IN_STRENGTH) / 100.0)
    }
    fn banner_stand_in_blur(self) -> Self {
        self.backdrop_blur(px(BANNER_STAND_IN_BLUR))
    }
    /// Where a group's banner would be: its platform's color, fading out.
    fn banner_stand_in_color(self, platform: Platform, ui: &Ui) -> Self {
        let hue = ui.mode.pick(brand(platform).tone.hue);
        self.bg(fade_down_right(
            hue.at(ui.mode.pick(BANNER_STAND_IN)),
            hue.at(0),
        ))
    }

    /// Over a wide card's picture, so the words on it stay readable. Washed in
    /// the platform's color like a row.
    fn picture_veil(self, platform: Platform, ui: &Ui) -> Self {
        let hue = ui.mode.pick(brand(platform).tone.hue);
        let wash = |share: Themed<u8>, veil: Themed| {
            let veil = ui.mode.pick(veil);
            if ui.platforms.is_mono() {
                veil
            } else {
                hue.at(ui.mode.pick(share)).over(veil)
            }
        };
        self.bg(fade_right(
            wash(ROW_WASH_LEFT, BAR_VEIL_LEFT),
            wash(ROW_WASH_RIGHT, BAR_VEIL_RIGHT),
        ))
    }
    /// Behind a chip that sits on a picture.
    fn picture_backing(self, ui: &Ui) -> Self {
        self.bg(ui.color(PICTURE_CHIP_BACKING))
            .backdrop_blur(px(PICTURE_CHIP_BLUR))
    }
    /// Darkens a picture towards its bottom edge, for words on it.
    fn picture_shade(self, ui: &Ui) -> Self {
        let shade = ui.mode.pick(PICTURE_SHADE);
        self.bg(linear_gradient(
            180.0,
            linear_color_stop(shade.at(0).hsla(), 0.0),
            linear_color_stop(shade.hsla(), 1.0),
        ))
    }
    fn picture_shape(self, (width, height): (f32, f32)) -> Self {
        self.w_full().aspect_ratio(width / height)
    }

    /// The colored ring around an avatar.
    fn status_ring(self, tone: Tone, width: f32, ui: &Ui) -> Self {
        self.border(px(width)).border_color(ui.color(tone.hue))
    }
    /// The light around a status dot.
    fn dot_glow(self, tone: Tone, ui: &Ui) -> Self {
        let glow = BoxShadow::new(px(0.0), px(0.0), ui.color(tone.hue));
        self.shadow(vec![glow.blur_radius(px(DOT_GLOW))])
    }
    /// The line around whatever the keyboard is on. It is drawn inside the edge: outside, it
    /// would be a whole shape behind the piece, and most pieces let through what is behind.
    /// A picture that fills the piece covers it, but not the piece's border.
    fn focus_ring(self, ui: &Ui) -> Self {
        let ring = BoxShadow::new(px(0.0), px(0.0), ui.color(INK_MUTED));
        self.shadow(vec![ring.spread_radius(px(FOCUS_RING)).inset()])
            .border_color(ui.color(INK_MUTED))
    }

    /// The place that something gets when the pointer lets go of it.
    fn outline(self, radius: Radius, ui: &Ui) -> Self {
        let (length, gap) = OUTLINE_DASH;
        self.bg(ui.color(CONTROL_FILL))
            .hairline(ui.color(INK_FAINT))
            .border_dashed()
            .border_dashed_length(length)
            .border_dashed_gap(gap)
            .corner(radius)
    }

    /// Something that is on its way, `along` one breath.
    fn breathing(self, along: f32) -> Self {
        let least = f32::from(PULSE_LEAST) / 100.0;
        self.opacity(least + (1.0 - least) * along)
    }

    /// Something that comes into view, `along` its way.
    fn appearing(self, along: f32) -> Self {
        self.opacity(along)
    }

    /// Something that cannot be pressed right now.
    fn faded(self) -> Self {
        self.opacity(f32::from(CONTROL_OFF_STRENGTH) / 100.0)
    }
}

impl<T: Styled> TokenStyle for T {}

/// A whole piece of glass. Goes before anything is put in the piece, because
/// the light and the shadow lie under its content.
pub(crate) trait Pane: Styled + ParentElement {
    fn pane(self, glass: Glass, radius: Radius, ui: &Ui) -> Self {
        let spec = glass.spec();
        let light = match glass {
            Glass::Frame | Glass::LitCard | Glass::Sheet | Glass::Modal => Some(GlassLight {
                radius,
                corner_only: false,
            }),
            Glass::Panel | Glass::Card | Glass::Strip | Glass::Chip => None,
        };
        self.glass(glass, ui)
            .corner(radius)
            .lifted(spec.depth, radius)
            .children(light)
    }

    /// A pane washed in a platform's color, or in the colors of a linked
    /// person's platforms. With one platform on, the color would say nothing, so
    /// it is plain glass.
    fn platform_pane(
        self,
        platforms: Option<(Platform, Platform)>,
        radius: Radius,
        ui: &Ui,
    ) -> Self {
        match platforms {
            Some(platforms) if !ui.platforms.is_mono() => self
                .glass(Glass::Card, ui)
                .platform_wash(platforms, ui)
                .corner(radius)
                .lifted(GLASS_CARD.depth, radius)
                .child(GlassLight {
                    radius,
                    corner_only: true,
                }),
            Some(_) | None => self.pane(Glass::Card, radius, ui),
        }
    }

    fn lifted(self, depth: Depth, radius: Radius) -> Self {
        self.children(depth.shadow().map(|shadow| GlassShadow { shadow, radius }))
    }
}

impl<T: Styled + ParentElement> Pane for T {}

impl Space {
    pub(crate) fn pixels(self) -> Pixels {
        px(f32::from(self as u8))
    }
}

/// The color of a friend's ring, dot and status pill.
pub const fn signal_tone(signal: Signal) -> Tone {
    match signal {
        Signal::JoinMe => STATUS_JOIN_ME,
        Signal::Online => STATUS_ONLINE,
        Signal::AskMe => STATUS_ASK_ME,
        Signal::Busy => STATUS_BUSY,
        Signal::Active => STATUS_ACTIVE,
        Signal::Offline => STATUS_OFFLINE,
    }
}

pub const fn access_tone(tier: AccessTier) -> Tone {
    match tier {
        AccessTier::Public => ACCESS_PUBLIC,
        AccessTier::FriendsPlus => ACCESS_FRIENDS_PLUS,
        AccessTier::Friends => ACCESS_FRIENDS,
        AccessTier::InvitePlus => ACCESS_INVITE_PLUS,
        AccessTier::Invite => ACCESS_INVITE,
        AccessTier::GroupPublic => ACCESS_GROUP_PUBLIC,
        AccessTier::GroupPlus => ACCESS_GROUP_PLUS,
        AccessTier::Group => ACCESS_GROUP,
    }
}

/// `None` for unknown: a neutral pill, never a confident color.
pub const fn policy_tone(space: PolicySpace) -> Option<Tone> {
    match space {
        PolicySpace::Public => Some(POLICY_PUBLIC),
        PolicySpace::Private => Some(POLICY_PRIVATE),
        PolicySpace::Unknown => None,
    }
}

pub const fn tag_tone(family: TagFamily) -> Tone {
    match family {
        TagFamily::Language => TAG_LANGUAGE,
        TagFamily::Vibe => TAG_VIBE,
        TagFamily::Ai => TAG_AI,
    }
}

/// One color up to the diagonal, from the lower left, and the other after it.
fn split(lower_left: Hsla, upper_right: Hsla) -> Background {
    linear_gradient(
        45.0,
        linear_color_stop(lower_left, 0.498),
        linear_color_stop(upper_right, 0.502),
    )
}

fn fade_right(from: Color, to: Color) -> Background {
    linear_gradient(
        90.0,
        linear_color_stop(from.hsla(), 0.0),
        linear_color_stop(to.hsla(), 1.0),
    )
}

fn fade_down_right(from: Color, to: Color) -> Background {
    linear_gradient(
        135.0,
        linear_color_stop(from.hsla(), 0.0),
        linear_color_stop(to.hsla(), 1.0),
    )
}

/// What a platform's name in its color stands on.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WordOn {
    /// The track of the filter.
    Track,
    /// The bubble that says what is picked there.
    Bubble,
    /// The strip with the numbers of players.
    Strip,
}

pub fn platform_word(platform: Platform, on: WordOn, mode: Mode) -> Color {
    let brand = brand(platform);
    let hex = match (on, mode) {
        (WordOn::Bubble, Mode::Dark) => brand.dark_picked_word,
        (WordOn::Strip, Mode::Light) => brand.light_players_word,
        (WordOn::Track, _) | (WordOn::Bubble, Mode::Light) | (WordOn::Strip, Mode::Dark) => {
            return mode.pick(brand.tone.word);
        }
    };
    Color { hex, percent: 100 }
}

/// The fill, edge and word of the tab on a platform's row.
pub fn platform_tab(platform: Platform, mode: Mode) -> (Color, Color, Color) {
    let (fill, edge, word) = platform_chip(platform, mode, mode.pick(TAB_FILL), TAB_EDGE_IN_DARK);
    match mode {
        Mode::Dark => {
            let hex = brand(platform).dark_tab_word;
            (fill, edge, Color { hex, ..word })
        }
        Mode::Light => (fill, edge, word),
    }
}

/// A platform chip's fill, edge and word, at `fill` and `edge` percent in dark.
/// In light it is a solid fill with a white word.
pub fn platform_chip(platform: Platform, mode: Mode, fill: u8, edge: u8) -> (Color, Color, Color) {
    let brand = brand(platform);
    match mode {
        Mode::Dark => {
            let hue = brand.tone.hue.dark;
            (hue.at(fill), hue.at(edge), brand.tone.word.dark)
        }
        Mode::Light => {
            let solid = Color {
                hex: brand.light_badge,
                percent: 100,
            };
            (solid, solid, LIGHT_BADGE_WORD)
        }
    }
}
