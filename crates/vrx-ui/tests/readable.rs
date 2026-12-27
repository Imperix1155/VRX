//! Every word VRX writes in color must reach 4.5:1 against what is behind it
//! (WCAG AA), in both themes, wherever the glow is, and at every frost setting.
//! A sign needs 3:1, as large words do.

#![allow(clippy::unwrap_used)]

use vrx_core::{AccessTier, Platform, PolicySpace, Signal, TagFamily};
use vrx_ui::{
    Mode,
    style::{
        WordOn, access_tone, platform_chip, platform_tab, platform_word, policy_tone, signal_tone,
        tag_tone,
    },
    tokens::*,
};

const READABLE: f32 = 4.5;
const SEEN: f32 = 3.0;

fn at_frost(color: Color, frost: u8) -> Color {
    let percent = u16::from(color.percent) * u16::from(frost) / 100;
    color.at(percent.min(FROST_TINT_MOST.into()) as u8)
}

fn luminance(color: Color) -> f32 {
    let channel = |shift: u32| {
        let value = (color.hex >> shift & 0xFF) as f32 / 255.0;
        if value <= 0.04045 {
            value / 12.92
        } else {
            ((value + 0.055) / 1.055).powf(2.4)
        }
    };
    0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0)
}

fn contrast(word: Color, behind: Color) -> f32 {
    let (word, behind) = (luminance(word.over(behind)), luminance(behind));
    (word.max(behind) + 0.05) / (word.min(behind) + 0.05)
}

/// The canvas from top to bottom with no glow, and under every platform's
/// strongest glow.
fn canvases(mode: Mode) -> Vec<(String, Color)> {
    [CANVAS_TOP, CANVAS, CANVAS_BOTTOM]
        .into_iter()
        .flat_map(|canvas| glows(mode, mode.pick(canvas)))
        .collect()
}

fn glows(mode: Mode, canvas: Color) -> Vec<(String, Color)> {
    let lit = Platform::ALL.iter().map(|&platform| {
        let brand = brand(platform);
        let hue = mode.pick(brand.tone.hue);
        let strength = mode.pick(GLOW_VIVID.strength_of(&brand));
        let name = format!(" on {}'s glow", platform.info().name);
        (name, hue.at(strength).over(canvas))
    });
    [(String::new(), canvas)].into_iter().chain(lit).collect()
}

fn halfway(from: u8, to: u8) -> u8 {
    (from + to) / 2
}

/// Something a word can sit on.
#[derive(Clone)]
struct Surface {
    name: String,
    behind: Color,
    /// Set for the row of one platform.
    row_of: Option<Platform>,
}

/// Where in a piece a word is. A row's wash and the light on glass both fade
/// from left to right.
#[derive(Clone, Copy, PartialEq)]
enum Spot {
    /// Names, details and messages start here.
    Left,
    /// Pills stay in the right half.
    Middle,
}

/// Panels, cards, popups and washed rows.
fn surfaces(mode: Mode, spot: Spot) -> Vec<Surface> {
    let (row_wash, light, pool) = match spot {
        // The pool of light has lost half its strength where words start.
        Spot::Left => (
            mode.pick(ROW_WASH_LEFT),
            mode.pick(LIGHT_FROM).percent,
            mode.pick(LIGHT_POOL).percent / 2,
        ),
        Spot::Middle => (
            halfway(mode.pick(ROW_WASH_LEFT), mode.pick(ROW_WASH_RIGHT)),
            halfway(mode.pick(LIGHT_FROM).percent, mode.pick(LIGHT_TO).percent),
            0,
        ),
    };
    let lit = |glass: Color| {
        let light = mode.pick(LIGHT_FROM).at(light).over(glass);
        mode.pick(LIGHT_POOL).at(pool).over(light)
    };
    let mut surfaces = Vec::new();
    for (under, canvas) in canvases(mode) {
        for frost in [FROST_LEAST, FROST_DEFAULT, FROST_MOST] {
            let mut add = |what: String, behind: Color, row_of: Option<Platform>| {
                let name = format!("{mode:?} {what}{under}, frost {frost}");
                surfaces.push(Surface {
                    name,
                    behind,
                    row_of,
                });
            };
            let panel = at_frost(mode.pick(GLASS_PANEL.tint), frost).over(canvas);
            let card = at_frost(mode.pick(GLASS_CARD.tint), frost);
            let frame = at_frost(mode.pick(GLASS_FRAME.tint), frost).over(canvas);
            let sheet = mode.pick(GLASS_SHEET.tint).over(canvas);
            add("panel".into(), panel, None);
            add("sidebar".into(), lit(frame), None);
            add("card".into(), card.over(panel), None);
            add("lit card".into(), lit(card.over(panel)), None);
            add("sheet".into(), lit(sheet), None);
            add(
                "popup".into(),
                lit(mode.pick(GLASS_MODAL.tint).over(canvas)),
                None,
            );
            for &platform in Platform::ALL {
                let wash = mode.pick(brand(platform).tone.hue).at(row_wash);
                add(
                    format!("{} row", platform.info().name),
                    wash.over(card).over(panel),
                    Some(platform),
                );
            }
        }
    }
    surfaces
}

/// The lowest contrast `word` has on any of `surfaces`, and where that is.
fn lowest(word: Color, fill: Option<Color>, surfaces: &[Surface]) -> (f32, &str) {
    surfaces
        .iter()
        .map(|surface| {
            let behind = fill.map_or(surface.behind, |fill| fill.over(surface.behind));
            (contrast(word, behind), surface.name.as_str())
        })
        .min_by(|a, b| a.0.total_cmp(&b.0))
        .unwrap()
}

#[test]
fn every_word_is_readable() {
    let mut tones: Vec<(String, Tone)> = Vec::new();
    tones.extend(Signal::ALL.map(|signal| (format!("{signal:?}"), signal_tone(signal))));
    tones.extend(AccessTier::ALL.map(|tier| (format!("{tier:?} instance"), access_tone(tier))));
    for space in [PolicySpace::Public, PolicySpace::Private] {
        tones.extend(policy_tone(space).map(|tone| (format!("{space:?} space"), tone)));
    }
    for family in [TagFamily::Language, TagFamily::Vibe, TagFamily::Ai] {
        tones.push((format!("{family:?} tag"), tag_tone(family)));
    }
    tones.push(("Danger button".into(), FEEDBACK_ERROR));

    let mut failures = Vec::new();
    for mode in [Mode::Dark, Mode::Light] {
        let mut needs = |least: f32, word: &str, color, fill, surfaces: &[Surface]| {
            let (contrast, surface) = lowest(color, fill, surfaces);
            if contrast < least {
                failures.push(format!("{contrast:.2}, not {least}  {word} on {surface}"));
            }
        };

        let left = surfaces(mode, Spot::Left);
        let star = mode.pick(FAVORITE_BESIDE_NAME);
        needs(SEEN, "Star beside a name", star, None, &left);

        let mut check = |word: &str, color: Color, fill: Option<Color>, surfaces: &[Surface]| {
            needs(READABLE, word, color, fill, surfaces);
        };
        check("Primary text", mode.pick(INK_PRIMARY), None, &left);
        check("Muted text", mode.pick(INK_MUTED), None, &left);
        check("Error text", mode.pick(FEEDBACK_ERROR.word), None, &left);

        // Everything below stays off the rows that have a platform's color.
        let plain: Vec<Surface> = surfaces(mode, Spot::Left)
            .into_iter()
            .filter(|surface| surface.row_of.is_none())
            .collect();
        let warning = mode.pick(FEEDBACK_WARNING.word);
        check("Warning text", warning, None, &plain);
        let picked = mode.pick(CHOSEN_FROM);
        check("Picked page", mode.pick(INK_PRIMARY), Some(picked), &plain);
        let on = |place: &str, surface: &Surface| surface.name.contains(place);
        let (frames, others): (Vec<_>, Vec<_>) =
            plain.into_iter().partition(|one| on(" sidebar", one));
        let tagline = mode.pick(INK_FAINT_ON_FRAME);
        check("Tagline", tagline, None, &frames);
        let panels: Vec<_> = others.into_iter().filter(|one| on(" panel", one)).collect();
        let (hint, field) = (mode.pick(INK_FAINT), mode.pick(GLASS_TINT));
        check("Typing hint", hint, Some(field), &panels);

        // At the top of a page, the filter is glass like the sidebar's, and the strip with
        // the numbers of players like a panel's.
        for &platform in Platform::ALL {
            let name = platform.info().name;
            let word = |on| platform_word(platform, on, mode);
            let filter = format!("{name} in the filter");
            check(&filter, word(WordOn::Track), None, &frames);
            let filter = format!("{name} picked in the filter");
            check(&filter, word(WordOn::Bubble), Some(picked), &frames);
            let players = format!("{name} beside its players");
            check(&players, word(WordOn::Strip), None, &panels);
            let (fill, _, word) = platform_tab(platform, mode);
            let rows = left.iter().filter(|one| one.row_of == Some(platform));
            let rows: Vec<_> = rows.cloned().collect();
            check(&format!("{name} on its tab"), word, Some(fill), &rows);
        }

        // None are in the sidebar.
        let in_page = |surface: &Surface| !surface.name.contains(" sidebar");
        let mut right = surfaces(mode, Spot::Middle);
        right.retain(in_page);
        let chip = mode.pick(GLASS_CHIP.tint);
        check("Neutral pill", mode.pick(INK_MUTED), Some(chip), &right);
        for (name, tone) in &tones {
            let fill = mode.pick(tone.hue).at(mode.pick(CHIP_FILL));
            check(name, mode.pick(tone.word), Some(fill), &right);
        }
        for &platform in Platform::ALL {
            let (fill, edge) = (mode.pick(CHIP_FILL), mode.pick(CHIP_EDGE));
            let (fill, _, word) = platform_chip(platform, mode, fill, edge);
            let own: Vec<Surface> = surfaces(mode, Spot::Middle)
                .into_iter()
                .filter(in_page)
                .filter(|surface| surface.row_of.is_none_or(|row| row == platform))
                .collect();
            check(
                &format!("{} badge", platform.info().name),
                word,
                Some(fill),
                &own,
            );
        }
    }
    failures.sort();
    assert!(
        failures.is_empty(),
        "{} words are too hard to read:\n{}",
        failures.len(),
        failures.join("\n")
    );
}

/// A pill's word fits inside it, and lines of text stay on the 4 px grid.
#[test]
fn text_stays_on_the_grid() {
    for role in TextRole::ALL {
        let spec = role.spec();
        assert_eq!(spec.line_height % 4.0, 0.0, "{role:?}");
        assert!(spec.line_height >= spec.size, "{role:?}");
    }
    let small = 2.0 * BORDER + TEXT_BADGE.line_height;
    assert!(small <= TINY_PILL_HEIGHT && TINY_PILL_HEIGHT < SMALL_PILL_HEIGHT);
    const { assert!(2.0 * BORDER + TEXT_LABEL.line_height <= PILL_HEIGHT) };
    // `every_word_is_readable` leaves the gloss out, so it stays above words.
    const { assert!(CHIP_GLOSS_END <= 50) };
}
