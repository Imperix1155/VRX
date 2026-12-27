//! Sizes, corners, colors and shadows live in `tokens.rs`. Any other file that
//! writes a raw one fails here, with the line to fix.
//!
//! Screens are held to more: they put pieces from the kit together and style
//! nothing themselves.

#![allow(clippy::unwrap_used)]

use std::{
    fs,
    path::{Path, PathBuf},
};

use regex::Regex;

/// `tokens.rs` holds the values, `style.rs` hands them to GPUI, and `canvas.rs`
/// draws a picture pixel by pixel.
const ALLOWED: [&str; 3] = ["tokens.rs", "style.rs", "canvas.rs"];

/// GPUI's ways to write a size or color. `_0`, `_full`, `_auto` and fractions
/// such as `w_1_2` are layout, not design values, and stay allowed.
const RAW: &[&str] = &[
    // Numbers: px(12.0), rems(1.5). `px(TOKEN)` names a token and is fine.
    r"\b(px|rems|phi)\(\s*-?[0-9]",
    // Colors.
    r"\b(rgb|rgba|hsla|opaque_grey|black|white|red|green|blue|yellow)\(",
    r"\b0x[0-9A-Fa-f]{6}\b",
    r"\.opacity\(",
    // Named steps: .p_4(), .gap_2(), .size_8(), .w_64(), .inset_1().
    r"\.(p|px|py|pt|pb|pl|pr|ps|pe|m|mx|my|mt|mb|ml|mr|ms|me|gap|gap_x|gap_y|size|w|h|min_w|min_h|max_w|max_h|inset|top|bottom|left|right|start|end)_([1-9][0-9]*|0p5|[0-9]+p5|px)\(",
    // Corners, borders, shadows, text and blur have tokens for everything.
    r"\.rounded\w*\(",
    r"\.border(_[a-z])?_[1-9]\w*\(",
    r"\.shadow\w*\(",
    r"\.(text|line_height)_(xs|sm|base|lg|xl|[2-9]xl)\(",
    r"\baspect_ratio\(|\brelative\(\s*[0-9]|\bDuration::from_millis\(",
    // A step picked by number. Use its name, such as ITEM_GAP.
    r"\bSpace::S[0-9]",
    r"\.(text_size|line_height|font_weight|font_family|letter_spacing|blur|backdrop_blur|backdrop_filter)\(",
];

/// What `style.rs` and `canvas.rs` may not hold either: a value somebody would
/// want to change. Halves, angles and whole gradients are how things are drawn.
const LOOK: &[&str] = &[
    r"\bpx\(\s*-?(0\.0*)?[1-9]",
    r"\b0x[0-9A-Fa-f]{6}\b",
    r"\.opacity\(\s*[0-9]",
    r"\.(min|max)\(\s*([2-9]|[1-9][0-9])\b",
    r"^\s*(pub )?const \w+: \(f32, f32\)",
];

/// What a screen may not do on top of that, because a piece already does it.
const STYLING: &[&str] = &[
    r"\.(bg|text_color|border_color|opacity)\(",
    r"\.(p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|gap_x|gap_y|size|w|h|min_w|min_h|max_w|max_h|top|bottom|left|right|inset)\(",
    r"\bimpl\s+Styled\b|\bStyleRefinement\b",
];

/// Words put right into a box of the kit. GPUI can draw them on one line where they need
/// two, and `written` cannot.
const BARE_WORDS: &[&str] = &[
    r#"\.child\(\s*("|format!|fill\(|ui\.say\(|StyledText)"#,
    r"\.child\(self\.(title|label|detail|name|meaning|number|word)\b",
];

/// Naming a platform. Only its facts, its brand, its words and its parser may,
/// so a new platform appears everywhere else by itself.
const NAMED_PLATFORM: &[&str] = &[r"\bPlatform::[A-Z][a-z]\w*"];

fn may_name_platforms(file: &Path) -> bool {
    file.components()
        .any(|part| part.as_os_str() == "vrx-platforms")
        || [
            "vrx-core/src/platform.rs",
            "vrx-ui/src/tokens.rs",
            "vrx-ui/src/labels.rs",
        ]
        .iter()
        .any(|allowed| file.ends_with(allowed))
}

fn matches(patterns: &[&str], source: &str) -> Vec<(usize, String)> {
    let raw: Vec<Regex> = patterns
        .iter()
        .map(|raw| Regex::new(raw).unwrap())
        .collect();
    source
        .lines()
        .enumerate()
        .filter(|(_, line)| !line.trim_start().starts_with("//"))
        .filter(|(_, line)| raw.iter().any(|raw| raw.is_match(line)))
        .map(|(index, line)| (index + 1, line.trim().to_owned()))
        .collect()
}

fn rust_files(folder: &Path, files: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(folder).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            rust_files(&path, files);
        } else if path.extension().is_some_and(|extension| extension == "rs") {
            files.push(path);
        }
    }
}

fn source_files(crates: &Path) -> Vec<PathBuf> {
    let mut files = Vec::new();
    for member in fs::read_dir(crates).unwrap() {
        let source = member.unwrap().path().join("src");
        if source.is_dir() {
            rust_files(&source, &mut files);
        }
    }
    files
}

#[test]
fn only_tokens_hold_raw_values() {
    let crates = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let files = source_files(crates);
    let is_allowed = |file: &Path| {
        file.starts_with(crates.join("vrx-ui"))
            && ALLOWED.iter().any(|allowed| file.ends_with(allowed))
    };
    assert_eq!(
        files.iter().filter(|file| is_allowed(file)).count(),
        ALLOWED.len()
    );

    let mut found = Vec::new();
    for file in files.iter().filter(|file| !is_allowed(file)) {
        let source = fs::read_to_string(file).unwrap();
        let mut lines = matches(RAW, &source);
        if !file.starts_with(crates.join("vrx-ui")) {
            lines.extend(matches(STYLING, &source));
        }
        for (line, text) in lines {
            let file = file.strip_prefix(crates).unwrap().display();
            found.push(format!("crates/{file}:{line}  {text}"));
        }
    }
    assert!(
        found.is_empty(),
        "Screens use a piece from crates/vrx-ui/src/kit, and pieces use a value from \
         crates/vrx-ui/src/tokens.rs. These lines do neither:\n{}",
        found.join("\n")
    );
}

#[test]
fn the_kit_writes_every_word_the_same_way() {
    let kit = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/kit");
    let mut files = Vec::new();
    rust_files(&kit, &mut files);
    for file in files {
        let found = matches(BARE_WORDS, &fs::read_to_string(&file).unwrap());
        let file = file.display();
        assert!(found.is_empty(), "Use written(…), in {file}: {found:?}");
    }
    for bare in [
        "div().child(ui.say(ROOMS))",
        "div().child(self.title.clone())",
    ] {
        assert_eq!(
            matches(BARE_WORDS, bare).len(),
            1,
            "should be caught: {bare}"
        );
    }
}

/// In the flow, GPUI keeps the picture's own shape, and a tall one hangs out of its box.
#[test]
fn a_picture_that_fills_its_box_lies_in_it() {
    let kit = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/kit");
    let mut files = Vec::new();
    rust_files(&kit, &mut files);
    let in_the_flow = Regex::new(r"\bimg\([\w.]+\)\s*\.size_full\(").unwrap();
    for file in files {
        let source = fs::read_to_string(&file).unwrap();
        let found = in_the_flow.find(&source).map(|found| found.as_str());
        assert_eq!(
            found,
            None,
            "Add .absolute().inset_0(), in {}",
            file.display()
        );
    }
}

#[test]
fn drawing_files_hold_no_look() {
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    for file in ["style.rs", "canvas.rs"] {
        let found = matches(LOOK, &fs::read_to_string(source.join(file)).unwrap());
        assert!(
            found.is_empty(),
            "Move to tokens.rs, from {file}: {found:?}"
        );
    }
    for look in [
        "self.opacity(0.5)",
        "self.at(percent.min(96) as u8)",
        "const TOP_LEFT: (f32, f32) = (0.12, 0.06);",
        "BoxShadow::new(px(0.0), px(2.0), color)",
    ] {
        assert_eq!(matches(LOOK, look).len(), 1, "should be caught: {look}");
    }
}

#[test]
fn only_platform_files_name_a_platform() {
    let crates = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let mut found = Vec::new();
    for file in source_files(crates) {
        if !may_name_platforms(&file) {
            for (line, text) in matches(NAMED_PLATFORM, &fs::read_to_string(&file).unwrap()) {
                let file = file.strip_prefix(crates).unwrap().display();
                found.push(format!("crates/{file}:{line}  {text}"));
            }
        }
    }
    assert!(
        found.is_empty(),
        "Ask Ui::platforms or Platform::supports instead of naming one:\n{}",
        found.join("\n")
    );
}

/// One that nothing asks for misleads whoever adds a platform.
#[test]
fn every_feature_changes_something() {
    let pages = Path::new(env!("CARGO_MANIFEST_DIR")).join("../vrx-app/src");
    let mut files = Vec::new();
    rust_files(&pages, &mut files);
    let sources = files.iter().map(|file| fs::read_to_string(file).unwrap());
    let sources: String = sources.collect();
    for platform in vrx_core::Platform::ALL {
        for feature in platform.info().features {
            let asks = Regex::new(&format!(r"\bFeature::{feature:?}\b")).unwrap();
            assert!(asks.is_match(&sources), "Nothing asks for {feature:?}");
        }
    }
}

#[test]
fn catches_raw_values_and_lets_layout_through() {
    for raw in [
        "div().p(px(17.0))",
        "div().p_4()",
        "div().gap_2()",
        "div().rounded_lg()",
        "div().rounded(radius)",
        "div().bg(rgb(0x2B7CE8))",
        "div().bg(gpui::white())",
        "let blue = 0x2B7CE8;",
        "div().shadow_md()",
        "div().text_sm()",
        "div().border_2()",
        "div().backdrop_blur(blur)",
        "div().pad(Space::S20)",
        "div().w(relative(0.37))",
    ] {
        assert_eq!(matches(RAW, raw).len(), 1, "should be caught: {raw}");
    }
    for styling in [
        "div().bg(ui.color(CANVAS))",
        "div().gap(px(ITEM_GAP))",
        "div().w(width)",
    ] {
        assert_eq!(
            matches(STYLING, styling).len(),
            1,
            "should be caught: {styling}"
        );
    }
    for layout in [
        "div().flex().flex_1().size_full().min_w_0().inset_0()",
        "div().pad(PANEL_PADDING).corner(Radius::Panel)",
        "size(px(WINDOW_WIDTH), px(WINDOW_HEIGHT))",
        "div().w_1_2()",
        "// px(17.0) in a comment",
    ] {
        assert!(matches(RAW, layout).is_empty(), "should be fine: {layout}");
        assert!(
            matches(STYLING, layout).is_empty(),
            "should be fine: {layout}"
        );
    }
}
