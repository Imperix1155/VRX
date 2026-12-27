//! Finds everything that others made and that is in VRX, wherever people get it.

mod notices;
mod others;
mod packages;
mod rust;

use anyhow::Result;
use vrx_licenses::{Licenses, Part};

use notices::Found;

/// A part, before its texts have numbers.
struct Gathered {
    part: Part,
    found: Found,
}

pub(crate) fn everything() -> Result<Licenses> {
    let mut gathered = vec![others::made_here()];
    let mut others = others::others();
    others.push(rust::standard_library()?);
    others.extend(packages::linked()?);
    others.sort_by_cached_key(|one| {
        let part = &one.part;
        (part.name.to_lowercase(), part.version.clone())
    });
    gathered.extend(others);

    let mut licenses = Licenses::default();
    // A text with other line breaks is the same text.
    let mut known: Vec<String> = Vec::new();
    for Gathered { mut part, found } in gathered {
        part.notices.extend(found.notices);
        for text in found.texts {
            let key = notices::key(&text);
            let index = known.iter().position(|one| *one == key);
            let index = index.unwrap_or_else(|| {
                known.push(key);
                licenses.texts.push(text);
                licenses.texts.len() - 1
            });
            if !part.texts.contains(&index) {
                part.texts.push(index);
            }
        }
        licenses.parts.push(part);
    }
    Ok(licenses)
}
