//! Somebody who changes a piece looks at it in the gallery, so every piece is there.

#![allow(clippy::unwrap_used)]

use std::{fs, path::Path};

use regex::Regex;

/// The table at the top of `kit/mod.rs` names the pieces that a page can use.
#[test]
fn every_piece_is_in_the_gallery() {
    let ui = Path::new(env!("CARGO_MANIFEST_DIR"));
    let kit = fs::read_to_string(ui.join("src/kit/mod.rs")).unwrap();
    let table = kit.lines().filter(|line| line.starts_with("//! |"));
    let table: String = table.collect();
    let piece = Regex::new(r"\[`(\w+::)?(\w+)(\(\))?`\]").unwrap();

    let mut gallery = String::new();
    for file in fs::read_dir(ui.join("../vrx-gallery/src")).unwrap() {
        gallery += &fs::read_to_string(file.unwrap().path()).unwrap();
    }
    // What it calls its own is no piece.
    let own = Regex::new(r"\bfn \w+").unwrap();
    let gallery = own.replace_all(&gallery, "");

    let missing = |found: &regex::Captures<'_>| {
        let name = &found[2];
        let call = match found.get(1) {
            Some(_) => format!(r"\.{name}\("),
            // Called, or given to `map`.
            None => format!(r"(^|[^.\w]){name}[()]"),
        };
        !Regex::new(&call).unwrap().is_match(&gallery)
    };
    let pieces: Vec<_> = piece.captures_iter(&table).collect();
    assert!(pieces.len() > 60, "the table is gone");
    let missing = pieces.iter().filter(|found| missing(found));
    let missing: Vec<&str> = missing
        .map(|found| found.get(2).unwrap().as_str())
        .collect();
    assert!(
        missing.is_empty(),
        "Show these in crates/vrx-gallery/src/, too: {missing:?}"
    );
}
