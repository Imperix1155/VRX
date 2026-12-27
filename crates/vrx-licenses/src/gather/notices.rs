//! Finds who made something and which license it has, in its files.

use std::{
    fs,
    path::{Path, PathBuf},
    sync::LazyLock,
};

use anyhow::{Context, Result};

pub(crate) const APACHE: &str = include_str!("../../texts/apache-2.0.txt");

/// How a license begins that is only a few sentences long.
const GRANTS: [&str; 6] = [
    "permission is hereby granted",
    "permission to use, copy",
    "redistribution and use in source",
    "this software is provided 'as-is'",
    "this software is provided \"as is\"",
    "this library is free software",
];

/// What was found out about one part.
#[derive(Debug, Default)]
pub(crate) struct Found {
    pub(crate) notices: Vec<String>,
    pub(crate) texts: Vec<String>,
}

/// Only the letters and numbers. Two texts are the same when these are.
pub(crate) fn key(text: &str) -> String {
    let words = text.split(|letter: char| !letter.is_alphanumeric());
    let words = words.filter(|word| !word.is_empty());
    words.collect::<Vec<_>>().join(" ").to_lowercase()
}

/// The text without what only its layout is.
fn words(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn begins_a_grant(line: &str) -> bool {
    let line = line.trim_start_matches(' ').to_lowercase();
    GRANTS.iter().any(|grant| line.starts_with(grant))
}

/// Whether the line says who has the copyright. Sentences of a license speak about it, too,
/// and `(c)` can be anything in source.
fn is_notice(line: &str) -> bool {
    let line = words(line).replace(['\u{ad}', '`'], "");
    let small = line.to_lowercase();
    if ["yyyy", "<year", "[year", "{year"]
        .iter()
        .any(|blank| small.contains(blank))
    {
        return false;
    }
    let signs = ["copyright", "(c)", "©"];
    let said = signs.iter().filter_map(|sign| {
        let (before, after) = small.split_once(sign)?;
        Some((*sign, before, line.get(small.len() - after.len()..)?))
    });
    said.into_iter().any(|(sign, before, after)| {
        let after = after.trim_start_matches([' ', ':', ',', '-']);
        let year = after.trim_start_matches(['[', '(']).chars().take(4);
        let is_year = year.filter(char::is_ascii_digit).count() == 4;
        let is_sign = ["(c)", "(C)", "©"]
            .iter()
            .any(|sign| after.starts_with(sign));
        let begins = before.trim().is_empty();
        let mut name = after.chars();
        let is_name = name.next().is_some_and(char::is_uppercase)
            && name.next().is_some_and(char::is_lowercase);
        match sign {
            "copyright" => is_sign || is_year || begins && is_name,
            _ => is_year || begins && is_name && sign == "©",
        }
    })
}

/// Without line ends and spaces that only one system writes.
fn plain(text: &str) -> String {
    let lines = text.trim_start_matches('\u{feff}').lines();
    let lines: Vec<_> = lines.map(str::trim_end).collect();
    lines.join("\n").trim_matches('\n').to_owned()
}

impl Found {
    pub(crate) fn notice(&mut self, line: &str) {
        let line = words(line);
        if !line.is_empty() && !self.notices.contains(&line) {
            self.notices.push(line);
        }
    }

    /// Keeps a license. Names and years go to the notices when that is all there is before a
    /// short license, or around the Apache License: so parts with the same one share it.
    pub(crate) fn license(&mut self, text: &str) {
        let text = plain(text);
        let text = self.without_names(&text).unwrap_or(text);
        if !text.is_empty() && !self.texts.contains(&text) {
            self.texts.push(text);
        }
    }

    fn without_names(&mut self, text: &str) -> Option<String> {
        static TERMS: LazyLock<Option<String>> = LazyLock::new(|| terms(APACHE));
        if terms(text).is_some_and(|terms| Some(terms) == *TERMS) {
            let (_, after) = text.split_once("END OF TERMS AND CONDITIONS")?;
            let (before, _) = text.split_once("Definitions.")?;
            let around = before.lines().chain(after.lines());
            // Some have other licenses above or below.
            let has_more = words(before).len() > 900 || words(after).len() > 1_500;
            if has_more || around.clone().any(begins_a_grant) {
                return None;
            }
            around
                .filter(|line| is_notice(line))
                .for_each(|line| self.notice(line));
            return Some(plain(APACHE));
        }
        let mut grants = text.match_indices('\n').map(|(at, _)| at + 1);
        let grants = std::iter::once(0).chain(grants.by_ref());
        let grants: Vec<_> = grants.filter(|at| begins_a_grant(&text[*at..])).collect();
        // The zlib license has its "as is" before the grant, and that is one license.
        let [begin, ..] = grants[..] else { return None };
        let (names, license) = text.split_at(begin);
        let is_title = |line: &str| {
            let line = line.to_lowercase();
            line.len() < 60 && line.contains("license") || line.contains("all rights reserved")
        };
        let mut lines = names.lines().filter(|line| !line.trim().is_empty());
        let is_one = license.len() < 2_500 && license.matches("opyright (").count() == 0;
        let only_names = is_one && lines.all(|line| is_notice(line) || is_title(line));
        only_names.then(|| {
            for line in names.lines().filter(|line| is_notice(line)) {
                self.notice(line);
            }
            license.to_owned()
        })
    }

    /// Everything that a folder with source has to say.
    pub(crate) fn in_folder(folder: &Path) -> Result<Self> {
        let mut files = Vec::new();
        list(folder, folder, &mut files)?;
        files.sort();
        let mut found = Self::default();
        let (licenses, sources): (Vec<_>, Vec<_>) = files
            .into_iter()
            .filter_map(|name| Some((kind(&name)?, name)))
            .partition(|(kind, _)| matches!(kind, Kind::License));
        for (_, name) in licenses {
            found.license(&read(&folder.join(name))?);
        }
        for (_, name) in sources {
            found.in_source(&read(&folder.join(&name))?);
        }
        Ok(found)
    }

    /// Notices that are only in the comments of a source file.
    fn in_source(&mut self, source: &str) {
        for comment in comments(source) {
            if comment.iter().any(|line| begins_a_grant(line)) {
                // What the file is comes first, and who made it after that.
                let begin = |line: &String| is_notice(line) || begins_a_grant(line);
                let begin = comment.iter().position(begin).unwrap_or_default();
                let text = comment[begin..].join("\n");
                let known: Vec<_> = self.texts.iter().map(|text| key(text)).collect();
                let mut alone = Self::default();
                alone.license(&text);
                alone.notices.iter().for_each(|line| self.notice(line));
                let is_new = |text: &String| {
                    let these = key(text);
                    !known.iter().any(|known| known.contains(&these))
                };
                self.texts.extend(alone.texts.into_iter().filter(is_new));
            } else {
                let lines = comment.iter().filter(|line| is_notice(line));
                lines.for_each(|line| self.notice(line));
            }
        }
    }
}

/// The part of the Apache License that has to be the same everywhere.
fn terms(text: &str) -> Option<String> {
    let (_, after) = text.split_once("Definitions.")?;
    let (terms, _) = after.split_once("END OF TERMS AND CONDITIONS")?;
    Some(key(terms))
}

enum Kind {
    License,
    Source,
}

/// What a file is, by its name with `/` between folders.
fn kind(name: &str) -> Option<Kind> {
    let mut folders: Vec<_> = name.split('/').collect();
    let file = folders.pop()?.to_uppercase();
    let not_in_vrx = [
        "tests", "test", "examples", "benches", "fuzz", "docs", ".github",
    ];
    if folders.iter().any(|folder| not_in_vrx.contains(folder)) {
        return None;
    }
    let (stem, end) = file.rsplit_once('.').unwrap_or((&file, ""));
    let names = [
        "LICENSE",
        "LICENCE",
        "COPYING",
        "COPYRIGHT",
        "NOTICE",
        "UNLICENSE",
        "THIRD_PARTY",
        "THIRD-PARTY",
    ];
    let is_source = matches!(
        end,
        "RS" | "C" | "H" | "CC" | "CPP" | "HPP" | "S" | "ASM" | "INC" | "XML" | "WGSL" | "HLSL"
    );
    let in_licenses = folders
        .last()
        .is_some_and(|folder| folder.eq_ignore_ascii_case("licenses"));
    if is_source {
        Some(Kind::Source)
    } else if in_licenses || names.iter().any(|name| stem.contains(name)) {
        Some(Kind::License)
    } else {
        None
    }
}

/// Every file below, with `/` between folders, so that every system sorts them alike.
fn list(root: &Path, folder: &Path, files: &mut Vec<String>) -> Result<()> {
    for entry in fs::read_dir(folder).with_context(|| folder.display().to_string())? {
        let entry = entry?;
        let path: PathBuf = entry.path();
        if entry.file_type()?.is_dir() {
            list(root, &path, files)?;
        } else if let Ok(name) = path.strip_prefix(root) {
            let parts: Vec<_> = name.iter().map(|part| part.to_string_lossy()).collect();
            files.push(parts.join("/"));
        }
    }
    Ok(())
}

pub(crate) fn read(file: &Path) -> Result<String> {
    let bytes = fs::read(file).with_context(|| file.display().to_string())?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// Comments of any language that is in VRX, without the marks around them.
fn comments(source: &str) -> Vec<Vec<String>> {
    let mut comments = vec![Vec::new()];
    let mut is_inside = false;
    for line in source.lines() {
        let line = line.trim();
        let begins = line.contains("/*") || line.contains("<!--") || line.contains("<copyright>");
        let ends = line.contains("*/") || line.contains("-->") || line.contains("</copyright>");
        let is_line = ["//", "#", ";", "*"]
            .iter()
            .any(|mark| line.starts_with(mark))
            && !line.starts_with("#[")
            && !line.starts_with("#![");
        if line.contains("==========") {
            comments.push(Vec::new());
        } else if is_inside || begins || is_line {
            if let Some(comment) = comments.last_mut() {
                comment.push(without_marks(line));
            }
        } else if comments.last().is_some_and(|comment| !comment.is_empty()) {
            comments.push(Vec::new());
        }
        is_inside = (is_inside || begins) && !ends;
    }
    comments
}

fn without_marks(line: &str) -> String {
    let marks: &[_] = &['/', '*', '!', '#', ';', ' ', '\t'];
    let line = line.trim_matches(marks);
    let around = [
        "<!--",
        "-->",
        "<copyright>",
        "</copyright>",
        "<![CDATA[",
        "]]>",
    ];
    let line = around
        .iter()
        .fold(line.to_owned(), |line, mark| line.replace(mark, ""));
    line.trim().to_owned()
}
