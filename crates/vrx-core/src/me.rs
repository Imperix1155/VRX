//! What the user says about themselves on one platform, and changing it.

use crate::UserStatus;

/// The most letters of each, as the platforms' own editors have it.
pub const ABOUT_LONGEST: usize = 512;
pub const PRONOUNS_LONGEST: usize = 32;
pub const SAYS_LONGEST: usize = 32;

/// All of it as the user wrote it. Empty is nothing.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct MyProfile {
    pub about: String,
    pub pronouns: String,
    /// `None` on a platform where nobody has a status.
    pub status: Option<MyStatus>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct MyStatus {
    /// One of [`UserStatus::CHOICES`]. `None` when it is one that VRX does not know.
    pub is: Option<UserStatus>,
    /// The words beside it.
    pub says: String,
}

/// Only what the user changed. Everything else stays as the platform has it.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct MyChanges {
    pub about: Option<String>,
    pub pronouns: Option<String>,
    pub status: Option<UserStatus>,
    pub says: Option<String>,
}

impl MyProfile {
    /// How many letters the platforms count.
    pub fn length(text: &str) -> usize {
        text.encode_utf16().count()
    }

    /// What makes this one into `new`, which the user typed. Whatever was `tried`
    /// before may be there already, so it goes along even if it is as in this one.
    pub fn changes_to(&self, new: &Self, tried: &MyChanges) -> MyChanges {
        let changed = |was: &str, is: String, tried: &Option<String>| {
            (was != is || tried.is_some()).then_some(is)
        };
        let status = self.status.as_ref().zip(new.status.as_ref());
        let is_other = |was: &MyStatus, is| was.is != Some(is) || tried.status.is_some();
        MyChanges {
            about: changed(&self.about, tidy(&new.about), &tried.about),
            pronouns: changed(&self.pronouns, one_line(&new.pronouns), &tried.pronouns),
            status: status.and_then(|(was, new)| new.is.filter(|is| is_other(was, *is))),
            says: status
                .and_then(|(was, new)| changed(&was.says, one_line(&new.says), &tried.says)),
        }
    }

    #[must_use]
    pub fn with(mut self, changes: &MyChanges) -> Self {
        let put = |place: &mut String, new: &Option<String>| {
            if let Some(new) = new {
                place.clone_from(new);
            }
        };
        put(&mut self.about, &changes.about);
        put(&mut self.pronouns, &changes.pronouns);
        if let Some(status) = &mut self.status {
            status.is = changes.status.or(status.is);
            put(&mut status.says, &changes.says);
        }
        self
    }
}

impl MyChanges {
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }

    /// These and `others`, which are newer.
    #[must_use]
    pub fn and(self, others: Self) -> Self {
        Self {
            about: others.about.or(self.about),
            pronouns: others.pronouns.or(self.pronouns),
            status: others.status.or(self.status),
            says: others.says.or(self.says),
        }
    }

    /// Without whatever `others` change, to anything.
    #[must_use]
    pub fn without(self, others: &Self) -> Self {
        Self {
            about: self.about.filter(|_| others.about.is_none()),
            pronouns: self.pronouns.filter(|_| others.pronouns.is_none()),
            status: self.status.filter(|_| others.status.is_none()),
            says: self.says.filter(|_| others.says.is_none()),
        }
    }

    /// A platform would not take it, or cut it off.
    pub fn is_too_long(&self) -> bool {
        let is_too_long = |text: &Option<String>, longest| {
            text.as_ref()
                .is_some_and(|text| MyProfile::length(text) > longest)
        };
        is_too_long(&self.about, ABOUT_LONGEST)
            || is_too_long(&self.pronouns, PRONOUNS_LONGEST)
            || is_too_long(&self.says, SAYS_LONGEST)
    }
}

/// Without what nobody can see, and with the same line ends everywhere.
fn tidy(text: &str) -> String {
    let text = text.replace("\r\n", "\n").replace('\r', "\n");
    let seen = |letter: &char| *letter == '\n' || !letter.is_ascii_control();
    text.chars().filter(seen).collect::<String>().trim().into()
}

fn one_line(text: &str) -> String {
    let lines = tidy(text);
    let lines: Vec<&str> = lines.split('\n').filter(|line| !line.is_empty()).collect();
    lines.join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mica() -> MyProfile {
        MyProfile {
            about: "Hi!\nI build boats.".into(),
            pronouns: "they/them".into(),
            status: Some(MyStatus {
                is: Some(UserStatus::Online),
                says: "Sailing".into(),
            }),
        }
    }

    #[test]
    fn only_what_changed_is_a_change() {
        let mut new = mica();
        assert!(mica().changes_to(&new, &MyChanges::default()).is_empty());
        // Spaces around it are none.
        new.about += " \r\n";
        new.pronouns = " they/them".into();
        assert!(mica().changes_to(&new, &MyChanges::default()).is_empty());

        new.about = "Hi!\r\n\r\nI \u{7}build kites.\r".into();
        new.pronouns = String::new();
        let status = new.status.as_mut().unwrap();
        status.is = Some(UserStatus::Busy);
        status.says = "Not\nnow".into();
        let changes = mica().changes_to(&new, &MyChanges::default());
        let expected = MyChanges {
            about: Some("Hi!\n\nI build kites.".into()),
            pronouns: Some(String::new()),
            status: Some(UserStatus::Busy),
            says: Some("Not now".into()),
        };
        assert_eq!(changes, expected);
        let after = mica().with(&changes);
        assert!(after.changes_to(&new, &MyChanges::default()).is_empty());
        assert_eq!(after.about, "Hi!\n\nI build kites.");
    }

    #[test]
    fn changes_go_together_and_apart() {
        let about = |text: &str| MyChanges {
            about: Some(text.into()),
            ..MyChanges::default()
        };
        let status = MyChanges {
            status: Some(UserStatus::Busy),
            ..MyChanges::default()
        };
        let both = about("Hi").and(status.clone());
        assert_eq!(both.clone().and(about("Hello")).about, about("Hello").about);
        assert_eq!(both.clone().without(&about("Hello")), status);
        assert_eq!(both.clone().without(&MyChanges::default()), both);
    }

    /// A save can do a half of it, and VRX does not know which one.
    #[test]
    fn what_was_tried_is_sent_again_even_if_it_is_as_before() {
        let mut new = mica();
        new.about = "I build kites.".into();
        new.status.as_mut().unwrap().is = Some(UserStatus::Busy);
        let tried = mica().changes_to(&new, &MyChanges::default());
        let expected = MyChanges {
            about: Some(mica().about),
            status: Some(UserStatus::Online),
            ..MyChanges::default()
        };
        assert_eq!(mica().changes_to(&mica(), &tried), expected);
    }

    #[test]
    fn a_status_is_only_changed_where_there_is_one() {
        let mut before = mica();
        before.status = None;
        assert!(before.changes_to(&mica(), &MyChanges::default()).is_empty());
        assert_eq!(before.clone().with(&MyChanges::default()), before);
        // Not having picked one is no change, whatever it is now.
        let mut unknown = mica();
        unknown.status.as_mut().unwrap().is = None;
        assert!(
            unknown
                .changes_to(&unknown.clone(), &MyChanges::default())
                .is_empty()
        );
        assert!(
            mica()
                .changes_to(&unknown, &MyChanges::default())
                .is_empty()
        );
        let picked = unknown.changes_to(&mica(), &MyChanges::default());
        assert_eq!(picked.status, Some(UserStatus::Online));
    }

    #[test]
    fn what_did_not_change_can_be_as_long_as_it_is() {
        let mut long = mica();
        long.about = "a".repeat(ABOUT_LONGEST + 1);
        let mut new = long.clone();
        new.pronouns = "b".repeat(PRONOUNS_LONGEST);
        assert!(!long.changes_to(&new, &MyChanges::default()).is_too_long());
        new.pronouns.push('b');
        assert!(long.changes_to(&new, &MyChanges::default()).is_too_long());
        assert!(
            mica()
                .changes_to(&long, &MyChanges::default())
                .is_too_long()
        );
        // As the platforms count.
        assert_eq!(MyProfile::length("a🚤"), 3);
    }
}
