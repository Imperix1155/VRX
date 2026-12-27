//! Everything in VRX that others made, and the licenses of it.
//!
//! `LICENSES.txt` beside this crate's `src` has all of it, for people and for this file to
//! read. It goes into the program and beside it. `main.rs` writes it and finds out when it
//! is not right anymore.

use std::{fmt, io::Read, sync::LazyLock};

use flate2::read::DeflateDecoder;

/// Where a part of VRX is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Place {
    /// In the program, on every system.
    Everywhere,
    Windows,
    Linux,
    /// Only in the file that installs VRX on Windows.
    Installer,
    /// Only in the file that is all of VRX on Linux.
    AppImage,
}

impl Place {
    pub const ALL: [Self; 5] = [
        Self::Everywhere,
        Self::Windows,
        Self::Linux,
        Self::Installer,
        Self::AppImage,
    ];

    const fn name(self) -> &'static str {
        match self {
            Self::Everywhere => "Windows and Linux",
            Self::Windows => "Windows",
            Self::Linux => "Linux",
            Self::Installer => "the installer for Windows",
            Self::AppImage => "the AppImage for Linux",
        }
    }
}

/// Something in VRX that has a license.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Part {
    pub name: String,
    /// Or which part of something else it is. Nothing when that is clear.
    pub version: String,
    /// Its short name, or a few of them: `MIT OR Apache-2.0`.
    pub license: String,
    pub place: Place,
    /// Where it comes from, and where its source is.
    pub source: String,
    /// Who made it, in their own words, and what else has to be said about it.
    pub notices: Vec<String>,
    /// Which of [`Licenses::texts`] are about it.
    pub texts: Vec<usize>,
}

/// Every part, and every text that one of them needs. Many need the same one.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Licenses {
    pub parts: Vec<Part>,
    pub texts: Vec<String>,
}

const HEAD: &str = "\
VRX and the software in it
==========================

VRX is under the MIT License. It is built with software, fonts and data that others
made, and each has a license of its own. This file has all of them: first the parts,
then the texts that they name by number.

A program that `cargo run -p vrx-licenses` starts writes this file. Do not change it
by hand.
";

/// Before each part, and between the parts and the texts.
const PART: &str = "----------------------------------------";

fn text_line(number: usize) -> String {
    format!("======================================== Text {number}")
}

/// Writes itself like `LICENSES.txt`.
impl fmt::Display for Licenses {
    fn fmt(&self, file: &mut fmt::Formatter<'_>) -> fmt::Result {
        writeln!(file, "{HEAD}")?;
        for part in &self.parts {
            let texts: Vec<_> = part
                .texts
                .iter()
                .map(|text| (text + 1).to_string())
                .collect();
            writeln!(file, "{PART}")?;
            writeln!(file, "Part: {}", part.name)?;
            writeln!(file, "Version: {}", part.version)?;
            writeln!(file, "License: {}", part.license)?;
            writeln!(file, "In: {}", part.place.name())?;
            writeln!(file, "Source: {}", part.source)?;
            writeln!(file, "Texts: {}", texts.join(", "))?;
            for notice in &part.notices {
                writeln!(file, "  {notice}")?;
            }
        }
        for (index, text) in self.texts.iter().enumerate() {
            write!(file, "\n{}\n\n{text}\n", text_line(index + 1))?;
        }
        Ok(())
    }
}

impl Licenses {
    /// What this VRX has in it.
    pub fn here() -> &'static Self {
        static HERE: LazyLock<Licenses> = LazyLock::new(|| {
            let small: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/licenses.deflate"));
            let mut file = String::new();
            let read = DeflateDecoder::new(small).read_to_string(&mut file);
            // A check reads this very file, so it can be read.
            read.ok()
                .and_then(|_| Licenses::read(&file))
                .unwrap_or_default()
        });
        &HERE
    }

    /// The other way round. `None` when it is written in another way.
    pub fn read(file: &str) -> Option<Self> {
        let (parts, mut rest) = match file.split_once(&format!("\n{}\n\n", text_line(1))) {
            Some((parts, texts)) => (parts, Some(texts)),
            None => (file, None),
        };
        let line = format!("{PART}\n");
        let parts: Option<Vec<Part>> = parts.split(&line).skip(1).map(Part::read).collect();
        let mut texts = Vec::new();
        while let Some(this) = rest {
            let next = format!("\n\n{}\n\n", text_line(texts.len() + 2));
            let (text, after) = match this.split_once(&next) {
                Some((text, after)) => (text, Some(after)),
                None => (this.strip_suffix('\n')?, None),
            };
            texts.push(text.to_owned());
            rest = after;
        }
        let parts = parts?;
        let mut named = parts.iter().flat_map(|part| &part.texts);
        let are_there = named.all(|text| *text < texts.len());
        are_there.then_some(Self { parts, texts })
    }
}

impl Part {
    fn read(written: &str) -> Option<Self> {
        let mut lines = written.lines();
        let mut fact = |name: &str| {
            let line = lines.next()?.strip_prefix(name)?;
            Some(line.strip_prefix(':')?.trim().to_owned())
        };
        let (name, version, license) = (fact("Part")?, fact("Version")?, fact("License")?);
        let place = fact("In")?;
        let place = Place::ALL.into_iter().find(|one| one.name() == place)?;
        let source = fact("Source")?;
        let texts = fact("Texts")?;
        let texts = texts.split(", ").filter(|number| !number.is_empty());
        let texts = texts.map(|number| number.parse::<usize>().ok()?.checked_sub(1));
        let notices = lines.map(|line| Some(line.strip_prefix("  ")?.to_owned()));
        Some(Self {
            name,
            version,
            license,
            place,
            source,
            texts: texts.collect::<Option<_>>()?,
            notices: notices.collect::<Option<_>>()?,
        })
    }

    /// All there is to read about it, one part after another.
    pub fn read_out(&self, licenses: &Licenses) -> Vec<String> {
        let mut said = Vec::new();
        if !self.notices.is_empty() {
            said.push(self.notices.join("\n"));
        }
        let texts = self
            .texts
            .iter()
            .filter_map(|text| licenses.texts.get(*text));
        said.extend(texts.cloned());
        said
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_program_has_all_of_the_file() {
        let here = Licenses::here();
        assert!(here.parts.len() > 400 && here.texts.len() > 50);
        let file = include_str!("../LICENSES.txt").replace("\r\n", "\n");
        assert_eq!(here.to_string(), file);
    }

    #[test]
    fn every_part_says_something_and_every_text_is_for_one() {
        let here = Licenses::here();
        for part in &here.parts {
            let is_said = !part.read_out(here).is_empty();
            assert!(is_said && !part.license.is_empty(), "{part:?}");
        }
        for index in 0..here.texts.len() {
            let mut parts = here.parts.iter();
            assert!(parts.any(|part| part.texts.contains(&index)), "{index}");
        }
    }

    /// What is in VRX without being a package of its own.
    #[test]
    fn what_cargo_does_not_know_is_there() {
        let here = Licenses::here();
        let of = |name: &str| here.parts.iter().find(|part| part.name == name);
        for name in [
            "VRX",
            "Rust's standard library",
            "SQLite",
            "Inter",
            "VT323",
            "NSIS",
        ] {
            assert!(of(name).is_some(), "{name}");
        }
        let says = |name: &str, words: &str| {
            let said = of(name).map(|part| part.read_out(here).join(" "));
            said.is_some_and(|said| said.contains(words))
        };
        assert!(says("aws-lc-sys", "The OpenSSL Project"));
        assert!(says("image", "Independent JPEG Group"));
        assert!(says(
            "wayland-protocols-plasma",
            "GNU LESSER GENERAL PUBLIC LICENSE"
        ));
        assert!(says("option-ext", "Mozilla Public License Version 2.0"));
    }

    #[test]
    fn a_file_that_is_not_whole_is_not_read() {
        let file = Licenses::here().to_string();
        let (half, _) = file.split_at(file.find("Text 2\n").unwrap_or_default());
        assert_eq!(Licenses::read(half), None);
        assert_eq!(Licenses::read(&file.replacen("In: ", "On: ", 1)), None);
    }
}
