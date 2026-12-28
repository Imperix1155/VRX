//! What the documents say has to be there, and what is there has to be in them.
#![allow(clippy::unwrap_used)]

use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    process::Command,
};

/// What people and agents look up, in one place for all of it.
const CODE: [&str; 9] = [
    ".rs", ".toml", ".yml", ".json", ".sh", ".mjs", ".ps1", ".nsh", ".txt",
];

fn workspace() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// Every file of VRX, as it is called from the root: `docs/GUIDE.md`. New ones count, too. What git
/// ignores does not: it was built, or somebody keeps it beside the code for themselves.
fn files() -> Vec<String> {
    let git = Command::new("git")
        .args([
            "ls-files",
            "-z",
            "--cached",
            "--others",
            "--exclude-standard",
        ])
        .current_dir(workspace())
        .output()
        .unwrap();
    assert!(git.status.success(), "git says which files are VRX's");
    let found = String::from_utf8(git.stdout).unwrap();
    let found = found.split_terminator('\0').map(str::to_owned);
    // Git still names a file that was deleted and not committed yet.
    let found = found.filter(|file| workspace().join(file).is_file());
    found.collect()
}

fn read(file: &str) -> String {
    fs::read_to_string(workspace().join(file)).unwrap()
}

/// Every document, with what it says.
fn documents() -> Vec<(String, String)> {
    let found = files().into_iter().filter(|file| file.ends_with(".md"));
    let found: Vec<_> = found.map(|file| (read(&file), file)).collect();
    assert!(found.len() > 15, "it finds the documents");
    found.into_iter().map(|(text, file)| (file, text)).collect()
}

/// A document without what stands between lines of ```.
fn prose(document: &str) -> String {
    let mut parts = document.split("\n```");
    let first = parts.next().unwrap_or_default().to_owned();
    first + &parts.skip(1).step_by(2).collect::<String>()
}

/// What stands between two backticks on a line.
fn code_in(document: &str) -> Vec<String> {
    let prose = prose(document);
    let lines = prose
        .lines()
        .flat_map(|line| line.split('`').skip(1).step_by(2));
    lines.map(str::to_owned).collect()
}

/// What `#…` in a link has to say, for each heading.
fn places(document: &str) -> Vec<String> {
    let mut places: Vec<String> = Vec::new();
    let prose = prose(document);
    for heading in prose.lines().filter(|line| line.starts_with('#')) {
        let heading = heading.trim_start_matches('#').trim().to_lowercase();
        let place = heading.chars().filter_map(|it| match it {
            ' ' => Some('-'),
            it if it.is_alphanumeric() || it == '-' || it == '_' => Some(it),
            _ => None,
        });
        let place: String = place.collect();
        let as_before = |it: &&String| {
            let rest = it.strip_prefix(&place);
            rest.is_some_and(|rest| {
                let number = rest.strip_prefix('-').unwrap_or("0");
                number.parse::<usize>().is_ok()
            })
        };
        places.push(match places.iter().filter(as_before).count() {
            0 => place,
            again => format!("{place}-{again}"),
        });
    }
    places
}

fn complain(wrong: &[String]) {
    assert!(wrong.is_empty(), "\n{}\n", wrong.join("\n"));
}

#[test]
fn links_lead_somewhere() {
    let documents = documents();
    let mut wrong = Vec::new();
    for (file, text) in &documents {
        let folder = file.rsplit_once('/').map_or("", |(folder, _)| folder);
        let prose = prose(text);
        let links = prose.split("](").skip(1);
        let links = links.filter_map(|rest| Some(rest.split_once(')')?.0));
        for link in links.filter(|link| !link.contains(':')) {
            let (path, place) = link.split_once('#').unwrap_or((link, ""));
            let target = match path {
                "" => workspace().join(file),
                path => workspace().join(folder).join(path),
            };
            let is_there = target.exists()
                && (place.is_empty()
                    || fs::read_to_string(&target)
                        .is_ok_and(|text| places(&text).iter().any(|it| it == place)));
            if !is_there {
                wrong.push(format!("{file} leads to {link}"));
            }
        }
    }
    complain(&wrong);
}

/// Without this, a document that nobody can find looks as if it were there.
#[test]
fn every_document_is_on_the_list() {
    let list = read("docs/README.md");
    let mut wrong = Vec::new();
    for (file, _) in documents() {
        let link = match file.strip_prefix("docs/") {
            Some("README.md") => continue,
            Some(name) => format!("]({name})"),
            None if file.contains('/') || file == "README.md" || file == "CLAUDE.md" => continue,
            None => format!("](../{file})"),
        };
        if !list.contains(&link) {
            wrong.push(format!("docs/README.md has no link to {file}"));
        }
    }
    complain(&wrong);
}

/// A document that names a file or something in the code is only true while that is there.
#[test]
fn what_documents_name_is_in_the_code() {
    let files = files();
    let is_code = |name: &str| CODE.iter().any(|end| name.ends_with(end));
    // This file names what must be in the code, so it cannot be a proof of that.
    let sources = files.iter().filter(|file| is_code(file));
    let sources = sources.filter(|file| !file.ends_with("tests/documents.rs"));
    let source: String = sources.map(|file| read(file) + "\n").collect();
    let is_word = |it: char| it.is_alphanumeric() || it == '_';
    let words: HashSet<&str> = source.split(|it| !is_word(it)).collect();

    let mut wrong = Vec::new();
    for (document, text) in documents() {
        for name in code_in(&text) {
            let is_plain = name.chars().all(|it| is_word(it) || "./:-".contains(it));
            let is_there = if !is_plain {
                true
            } else if name.contains('/') && is_code(&name) {
                let end = format!("/{name}");
                files.iter().any(|it| *it == name || it.ends_with(&end))
            } else if name.ends_with(".rs") {
                let end = format!("/{name}");
                files.iter().any(|it| it.ends_with(&end))
            } else if let Some((_, last)) = name.rsplit_once("::") {
                words.contains(last)
            } else {
                let is_constant = name.contains('_') && name == name.to_uppercase();
                !is_constant || words.contains(name.as_str())
            };
            if !is_there {
                wrong.push(format!("{document} names `{name}`, which is nowhere"));
            }
        }
    }
    complain(&wrong);
}

/// The names behind `pub const` and `pub static` in a file.
fn constants(file: &str) -> Vec<String> {
    let text = read(file);
    let names = text.lines().filter_map(|line| {
        let rest = line
            .strip_prefix("pub const ")
            .or_else(|| line.strip_prefix("pub static "))?;
        let name = rest.split(|it: char| !it.is_alphanumeric() && it != '_');
        name.into_iter().next().map(str::to_owned)
    });
    let names: Vec<_> = names.filter(|name| *name == name.to_uppercase()).collect();
    assert!(names.len() > 20, "it finds what is in {file}");
    names
}

#[test]
fn every_design_value_and_every_limit_is_explained() {
    let mut wrong = Vec::new();
    for (file, document) in [
        ("crates/vrx-ui/src/tokens.rs", "docs/DESIGN.md"),
        ("crates/vrx-platforms/src/limits.rs", "docs/REQUESTS.md"),
    ] {
        let named: HashSet<String> = code_in(&read(document)).into_iter().collect();
        for name in constants(file) {
            if !named.iter().any(|it| *it == name) {
                wrong.push(format!("{document} does not explain `{name}`"));
            }
        }
    }
    complain(&wrong);
}

/// VRX is not official, and says so in the words that were asked for.
#[test]
fn it_says_that_it_is_not_official() {
    let sentence = "This application is not created by or affiliated with ChilloutVR or the \
                    ChilloutVR team in any way.";
    assert!(read("README.md").contains(sentence));
}

/// VRX opens this form with some answers filled in. GitHub drops those that it does not have.
#[test]
fn the_form_has_a_place_for_what_vrx_fills_in() {
    let report = read("crates/vrx-app/src/report.rs");
    assert!(report.contains(r#"("template", "bug_report.yml")"#));
    let form = read(".github/ISSUE_TEMPLATE/bug_report.yml");
    let ids: Vec<_> = form
        .lines()
        .filter_map(|line| line.trim().strip_prefix("id: "))
        .collect();
    for answer in ["version", "install", "os"] {
        assert!(
            report.contains(&format!("(\"{answer}\",")),
            "VRX says {answer}"
        );
        assert!(ids.contains(&answer), "the form asks for {answer}");
    }
}
