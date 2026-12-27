//! A word written from bottom to top, for the platform tab on a friend's row.
//!
//! GPUI cannot turn text, so this takes the letters' outlines from the font and
//! makes a drawing of them. Any platform's acronym works.

use std::{
    collections::HashMap,
    fmt::Write,
    sync::{Arc, LazyLock, Mutex, PoisonError},
};

use skrifa::{
    FontRef, MetadataProvider,
    instance::{LocationRef, Size},
    outline::{DrawSettings, OutlinePen},
};

use crate::tokens::{PLATFORM_TAB, TEXT_TAB};

const FONT: &[u8] = include_bytes!("../assets/fonts/Inter-SemiBold.ttf");

/// The word as an SVG the size of the tab.
pub(crate) fn upright(word: &'static str) -> Arc<[u8]> {
    type Words = HashMap<&'static str, Arc<[u8]>>;
    static DRAWN: LazyLock<Mutex<Words>> = LazyLock::new(Mutex::default);
    let mut drawn = DRAWN.lock().unwrap_or_else(PoisonError::into_inner);
    let svg = drawn
        .entry(word)
        .or_insert_with(|| draw(word).unwrap_or_default().into_bytes().into());
    svg.clone()
}

fn draw(word: &str) -> Option<String> {
    let font = FontRef::new(FONT).ok()?;
    let (size, upright) = (Size::new(TEXT_TAB.0), LocationRef::default());
    let (letters, widths) = (font.charmap(), font.glyph_metrics(size, upright));
    let glyphs: Vec<_> = word.chars().filter_map(|c| letters.map(c)).collect();
    let width = |glyph| widths.advance_width(glyph).unwrap_or(0.0);
    let gaps = TEXT_TAB.1 * glyphs.len().saturating_sub(1) as f32;
    let length = glyphs.iter().copied().map(width).sum::<f32>() + gaps;

    let (tab_width, tab_height) = PLATFORM_TAB;
    let mut outline = Outline {
        baseline: (tab_width + font.metrics(size, upright).cap_height?) / 2.0,
        start: (tab_height + length) / 2.0,
        path: String::new(),
    };
    let outlines = font.outline_glyphs();
    for glyph in glyphs {
        let settings = DrawSettings::unhinted(size, upright);
        outlines.get(glyph)?.draw(settings, &mut outline).ok()?;
        outline.start -= width(glyph) + TEXT_TAB.1;
    }
    Some(format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {tab_width} {tab_height}"><path d="{}"/></svg>"#,
        outline.path
    ))
}

/// Turns each point a quarter turn: along the word goes up, and up goes left.
struct Outline {
    baseline: f32,
    start: f32,
    path: String,
}

impl Outline {
    fn add(&mut self, command: char, points: &[(f32, f32)]) {
        self.path.push(command);
        for (along, up) in points {
            let x = self.baseline - up;
            let y = self.start - along;
            // Writing to a String cannot fail.
            let _ = write!(self.path, "{x:.3} {y:.3} ");
        }
    }
}

impl OutlinePen for Outline {
    fn move_to(&mut self, x: f32, y: f32) {
        self.add('M', &[(x, y)]);
    }
    fn line_to(&mut self, x: f32, y: f32) {
        self.add('L', &[(x, y)]);
    }
    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        self.add('Q', &[(x1, y1), (x, y)]);
    }
    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        self.add('C', &[(x1, y1), (x2, y2), (x, y)]);
    }
    fn close(&mut self) {
        self.path.push('Z');
    }
}
