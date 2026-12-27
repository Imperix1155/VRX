//! Whether a push publishes a version.

use anyhow::{Result, bail};
use vrx_updates::{Channel, Version};

use crate::version::{fits, tag};

/// All that counts for it.
pub struct Facts<'a> {
    pub version: &'a Version,
    /// What it was before this push. `None` when there was none that anybody can read.
    pub was: Option<Version>,
    /// Somebody pressed the button, instead of pushing.
    pub by_hand: bool,
    pub branch: &'a str,
    pub commit: &'a str,
    /// The commit that has the tag of this version already.
    pub tagged: Option<String>,
    /// All that anybody can have.
    pub published: &'a [Version],
}

#[derive(Debug, PartialEq, Eq)]
pub enum Decision {
    Publish,
    /// With the reason.
    Nothing(String),
}

pub fn decide(facts: &Facts) -> Result<Decision> {
    let Facts {
        version, branch, ..
    } = facts;
    if facts.published.contains(version) {
        if facts.by_hand {
            bail!("{version} is published already. Change the version to publish again.");
        }
        return Ok(Decision::Nothing(format!(
            "{version} is published already."
        )));
    }
    if !facts.by_hand && facts.was.as_ref() == Some(version) {
        return Ok(Decision::Nothing(format!(
            "The version is still {version}."
        )));
    }
    fits(version, branch)?;
    if facts
        .tagged
        .as_deref()
        .is_some_and(|commit| commit != facts.commit)
    {
        let tag = tag(version);
        bail!("The tag {tag} is on another commit, without a release. Take another version.");
    }
    is_newest(version, facts.published)?;
    Ok(Decision::Publish)
}

/// Nobody gets an older one than they have, so it would be published for no one.
pub fn is_newest(version: &Version, published: &[Version]) -> Result<()> {
    let channel = Channel::of(version);
    let theirs = published.iter().filter(|other| channel.takes(other));
    if let Some(newest) = theirs.max().filter(|newest| *newest > version) {
        bail!("People have {newest} already, which is newer than {version}.");
    }
    Ok(())
}

/// Whether GitHub calls it the latest one. VRX on Stable looks there.
pub fn is_latest(version: &Version, published: &[Version]) -> bool {
    let mut finished = published.iter().filter(|other| other.is_finished());
    version.is_finished() && finished.all(|other| other <= version)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::version::read;

    const HERE: &str = "a1";

    struct Case {
        version: &'static str,
        was: Option<&'static str>,
        by_hand: bool,
        branch: &'static str,
        tagged: Option<&'static str>,
    }

    /// Somebody merged 2.1.0-dev.3 into dev.
    const MERGED: Case = Case {
        version: "2.1.0-dev.3",
        was: Some("2.1.0-dev.2"),
        by_hand: false,
        branch: "dev",
        tagged: None,
    };

    /// `Some` with whether it publishes, `None` when it stops with an error.
    fn publishes(case: &Case) -> Option<bool> {
        let published =
            ["1.9.0", "2.0.0", "2.1.0-dev.2", "2.2.0-beta.1"].map(|it| read(it).unwrap());
        let decision = decide(&Facts {
            version: &read(case.version).unwrap(),
            was: case.was.map(|was| read(was).unwrap()),
            by_hand: case.by_hand,
            branch: case.branch,
            commit: HERE,
            tagged: case.tagged.map(str::to_owned),
            published: &published,
        });
        Some(decision.ok()? == Decision::Publish)
    }

    #[test]
    fn a_new_version_on_its_branch_is_published() {
        assert_eq!(publishes(&MERGED), Some(true));
        assert_eq!(
            publishes(&Case {
                was: None,
                ..MERGED
            }),
            Some(true)
        );
        let stable = Case {
            version: "2.1.0",
            branch: "main",
            ..MERGED
        };
        assert_eq!(publishes(&stable), Some(true));
        let beta = Case {
            version: "2.2.0-beta.2",
            branch: "beta",
            ..MERGED
        };
        assert_eq!(publishes(&beta), Some(true));
        // An earlier try got as far as the tag.
        assert_eq!(
            publishes(&Case {
                tagged: Some(HERE),
                ..MERGED
            }),
            Some(true)
        );
    }

    #[test]
    fn other_pushes_publish_nothing() {
        let same = Some("2.1.0-dev.3");
        assert_eq!(
            publishes(&Case {
                was: same,
                ..MERGED
            }),
            Some(false)
        );
        // By hand it works all the same, when an earlier try failed.
        assert_eq!(
            publishes(&Case {
                was: same,
                by_hand: true,
                ..MERGED
            }),
            Some(true)
        );
        // The stable one comes back into dev and beta.
        for branch in ["dev", "beta"] {
            let back = Case {
                version: "2.0.0",
                branch,
                tagged: Some("b2"),
                ..MERGED
            };
            assert_eq!(publishes(&back), Some(false));
            assert_eq!(
                publishes(&Case {
                    by_hand: true,
                    ..back
                }),
                None
            );
        }
    }

    #[test]
    fn a_mistake_stops_it() {
        for wrong in [
            Case {
                branch: "main",
                ..MERGED
            },
            Case {
                branch: "feat/x",
                by_hand: true,
                ..MERGED
            },
            Case {
                version: "2.1.0",
                ..MERGED
            },
            Case {
                version: "2.1.0-rc.1",
                branch: "main",
                ..MERGED
            },
            // Older than what its people have.
            Case {
                version: "2.1.0-dev.1",
                ..MERGED
            },
            Case {
                version: "2.0.0-dev.9",
                ..MERGED
            },
            Case {
                version: "1.9.1",
                branch: "main",
                ..MERGED
            },
            Case {
                tagged: Some("b2"),
                ..MERGED
            },
        ] {
            assert_eq!(
                publishes(&wrong),
                None,
                "{} on {}",
                wrong.version,
                wrong.branch
            );
        }
    }

    #[test]
    fn only_the_newest_finished_one_is_the_latest() {
        let published = ["2.0.0", "2.2.0-beta.1"].map(|it| read(it).unwrap());
        for (version, latest) in [
            ("2.0.1", true),
            ("2.0.0", true),
            ("1.9.1", false),
            ("2.3.0-dev.1", false),
        ] {
            assert_eq!(
                is_latest(&read(version).unwrap(), &published),
                latest,
                "{version}"
            );
        }
        assert!(is_latest(&read("2.0.0").unwrap(), &[]));
    }
}
