//! What CHANGELOG.md says about a version.

use std::path::Path;

use anyhow::{Context, Result, ensure};
use vrx_updates::Version;

pub fn notes_in(workspace: &Path, version: &Version) -> Result<String> {
    let changelog = std::fs::read_to_string(workspace.join("CHANGELOG.md"))?;
    notes(&changelog, version)
}

/// Everything between the heading of this version and the next one.
pub fn notes(changelog: &str, version: &Version) -> Result<String> {
    let heading = format!("## [{version}]");
    let mut lines = changelog
        .lines()
        .skip_while(|line| !line.starts_with(&heading));
    let first = lines.next();
    let first = first.with_context(|| format!("CHANGELOG.md has no part \"{heading}\""))?;
    let date = first.strip_prefix(&heading).unwrap_or_default();
    ensure!(
        is_date(date.trim_start_matches(" - ")),
        "\"{first}\" in CHANGELOG.md has to end with a date, like \" - 2026-12-31\""
    );
    let lines: Vec<_> = lines.take_while(|line| !line.starts_with("## ")).collect();
    let notes = lines.join("\n").trim().to_owned();
    let says_something = |line: &str| !line.trim().is_empty() && !line.starts_with('#');
    ensure!(
        notes.lines().any(says_something),
        "CHANGELOG.md says nothing about {version}"
    );
    Ok(notes)
}

fn is_date(text: &str) -> bool {
    let shape = "0000-00-00";
    let fits = |(letter, shape): (u8, u8)| match shape {
        b'0' => letter.is_ascii_digit(),
        _ => letter == shape,
    };
    text.len() == shape.len() && text.bytes().zip(shape.bytes()).all(fits)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::version::{read, version_in, workspace};

    const CHANGELOG: &str = "# Changelog\n\n## [Unreleased]\n\n## [2.0.0-dev.10] - 2027-01-02\n\n\
        ### Fixed\n\n- Ten.\n\n## [2.0.0-dev.1] - 2026-12-31\n\nIt is new.\n\n### Added\n\n- One.\n\n\
        ## [2.0.0-dev.0] - 2026-12-30\n\n### Added\n\n## [1.9.0]\n\n- No date.\n";

    #[test]
    fn it_reads_the_part_of_one_version() {
        let of = |version: &str| notes(CHANGELOG, &read(version).unwrap());
        assert_eq!(
            of("2.0.0-dev.1").unwrap(),
            "It is new.\n\n### Added\n\n- One."
        );
        assert_eq!(of("2.0.0-dev.10").unwrap(), "### Fixed\n\n- Ten.");
        for missing in ["2.0.0", "2.0.0-dev.0", "1.9.0", "2.0.0-dev.11"] {
            assert!(of(missing).is_err(), "{missing}");
        }
        let windows = CHANGELOG.replace('\n', "\r\n");
        assert_eq!(
            notes(&windows, &read("2.0.0-dev.10").unwrap()).unwrap(),
            "### Fixed\n\n- Ten."
        );
    }

    /// Whoever changes the version writes down what is new, too.
    #[test]
    fn this_version_has_notes() {
        let workspace = workspace().unwrap();
        let version = version_in(&workspace).unwrap();
        notes_in(&workspace, &version).unwrap();
    }
}
