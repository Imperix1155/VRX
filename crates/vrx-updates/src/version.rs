//! Which VRX is newer, and who gets it.

use std::{cmp::Ordering, fmt, str::FromStr};

use serde::{Deserialize, Serialize};

/// `2.1.0`, or `2.1.0-beta.3` for one that comes before it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Version {
    numbers: [u32; 3],
    /// What kind of an early one it is, and which of those.
    early: Option<(String, u32)>,
}

/// It is written in another way.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct NoVersion;

/// Only the one way to write a number, so that a version is always the same words.
fn number(text: &str) -> Option<u32> {
    let is_plain = text == "0" || !text.starts_with('0');
    let is_plain = is_plain && text.bytes().all(|byte| byte.is_ascii_digit());
    text.parse().ok().filter(|_| is_plain)
}

impl FromStr for Version {
    type Err = NoVersion;

    fn from_str(text: &str) -> Result<Self, NoVersion> {
        let read = || {
            let (numbers, early) = match text.split_once('-') {
                Some((numbers, early)) => (numbers, Some(early.split_once('.')?)),
                None => (text, None),
            };
            let numbers: Option<Vec<u32>> = numbers.split('.').map(number).collect();
            let early = match early {
                Some((kind, which)) => {
                    let is_kind =
                        !kind.is_empty() && kind.bytes().all(|it| it.is_ascii_lowercase());
                    Some((kind.to_owned(), number(which).filter(|_| is_kind)?))
                }
                None => None,
            };
            Some(Self {
                numbers: numbers?.try_into().ok()?,
                early,
            })
        };
        read().ok_or(NoVersion)
    }
}

impl Version {
    /// What it is called when it is an early one, such as `beta`.
    pub(crate) fn kind(&self) -> Option<&str> {
        self.early.as_ref().map(|(kind, _)| kind.as_str())
    }

    /// What its channel is called in the names of files.
    pub fn channel_name(&self) -> &str {
        self.kind().unwrap_or("latest")
    }

    pub const fn is_finished(&self) -> bool {
        self.early.is_none()
    }
}

impl fmt::Display for Version {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        let [first, second, third] = self.numbers;
        write!(out, "{first}.{second}.{third}")?;
        match &self.early {
            Some((kind, which)) => write!(out, "-{kind}.{which}"),
            None => Ok(()),
        }
    }
}

impl Ord for Version {
    fn cmp(&self, other: &Self) -> Ordering {
        let early = match (&self.early, &other.early) {
            // What came before it is older than the thing itself.
            (None, Some(_)) => Ordering::Greater,
            (Some(_), None) => Ordering::Less,
            (one, other) => one.cmp(other),
        };
        self.numbers.cmp(&other.numbers).then(early)
    }
}

impl PartialOrd for Version {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

/// How early the user wants a new VRX.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum Channel {
    /// Only what is done.
    #[default]
    Stable,
    Beta,
    Dev,
}

impl Channel {
    pub const ALL: [Self; 3] = [Self::Stable, Self::Beta, Self::Dev];

    /// What the early ones of this channel are called in a version.
    const fn kind(self) -> Option<&'static str> {
        match self {
            Self::Stable => None,
            Self::Beta => Some("beta"),
            Self::Dev => Some("dev"),
        }
    }

    /// The channel that this one came from.
    pub fn of(version: &Version) -> Self {
        let mut all = Self::ALL.into_iter();
        all.find(|channel| channel.kind() == version.kind())
            .unwrap_or_default()
    }

    /// Everybody gets what is done. Nobody gets the early ones of another channel.
    pub fn takes(self, version: &Version) -> bool {
        version.is_finished() || version.kind() == self.kind()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn version(text: &str) -> Version {
        text.parse().unwrap()
    }

    #[test]
    fn a_version_is_written_in_one_way() {
        for text in ["0.0.0", "2.0.0", "10.20.30", "2.0.0-dev.0", "1.6.0-beta.12"] {
            assert_eq!(version(text).to_string(), text);
        }
        for odd in [
            "",
            "2",
            "2.0",
            "2.0.0.0",
            "v2.0.0",
            "02.0.0",
            "2.0.0-",
            "2.0.0-dev",
            "2.0.0-dev.",
            "2.0.0-dev.01",
            "2.0.0-Dev.1",
            "2.0.0-.1",
            "2.0.0-dev.1.2",
            "2.0.0+1",
            "2.0.-1",
            "2.0.0 ",
            "2.0.99999999999",
            "+2.0.0",
        ] {
            assert_eq!(odd.parse::<Version>(), Err(NoVersion), "{odd}");
        }
    }

    #[test]
    fn newer_ones_come_later() {
        let in_order = [
            "1.9.9",
            "2.0.0-beta.2",
            "2.0.0-beta.10",
            "2.0.0-dev.1",
            "2.0.0",
            "2.0.1-dev.0",
            "2.0.1",
            "2.0.10",
            "2.1.0",
            "10.0.0",
        ];
        let versions = in_order.map(version);
        assert!(versions.is_sorted());
    }

    #[test]
    fn an_early_one_says_where_it_came_from() {
        for (text, channel) in [
            ("2.0.0", Channel::Stable),
            ("2.0.0-beta.1", Channel::Beta),
            ("2.0.0-dev.12", Channel::Dev),
            ("2.0.0-rc.1", Channel::Stable),
        ] {
            assert_eq!(Channel::of(&version(text)), channel, "{text}");
        }
    }

    #[test]
    fn nobody_gets_what_they_did_not_ask_for() {
        let versions = ["2.0.0", "2.0.0-beta.1", "2.0.0-dev.1", "2.0.0-rc.1"].map(version);
        for (channel, takes) in [
            (Channel::Stable, [true, false, false, false]),
            (Channel::Beta, [true, true, false, false]),
            (Channel::Dev, [true, false, true, false]),
        ] {
            let taken = versions.each_ref().map(|version| channel.takes(version));
            assert_eq!(taken, takes, "{channel:?}");
        }
    }
}
