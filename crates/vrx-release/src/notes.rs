//! What CHANGELOG.md says about a version.

use std::path::Path;

use anyhow::{Context, Result, ensure};
use jiff::civil::Date;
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
    let date = first.strip_prefix(&heading);
    let date = date.and_then(|rest| rest.strip_prefix(" - "));
    ensure!(
        date.is_some_and(is_date),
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

/// Whether there is such a day, written like that and in no other way.
fn is_date(text: &str) -> bool {
    let day = text.parse::<Date>();
    day.is_ok_and(|day| day.to_string() == text)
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

    #[test]
    fn a_version_came_out_on_a_day_that_there_is() {
        let version = read("2.0.0").unwrap();
        let says = |day: &str| notes(&format!("## [2.0.0]{day}\n- New."), &version);
        for day in [" - 2026-12-31", " - 2028-02-29"] {
            assert_eq!(says(day).unwrap(), "- New.", "{day}");
        }
        for none in [
            " - 2026-02-31",
            " - 2026-02-29",
            " - 2026-13-01",
            " - 2026-00-10",
            " - 2026-1-2",
            " - 20260102",
            " - 2026-01-02 or so",
            " - soon",
            "2026-01-02",
            "",
        ] {
            assert!(says(none).is_err(), "{none}");
        }
    }

    /// Whoever changes the version writes down what is new, too.
    #[test]
    fn this_version_has_notes() {
        let workspace = workspace().unwrap();
        let version = version_in(&workspace).unwrap();
        notes_in(&workspace, &version).unwrap();
    }
}
