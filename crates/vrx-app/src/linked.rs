//! Friends who are the same person on several platforms, because the user said so,
//! and what the user keeps about a friend.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use vrx_core::Platform;

use crate::{
    alerts::AlertKind,
    data::Key,
    settings::{Personal, Settings},
};

/// A friend, and the account of the user that has them.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Account {
    pub mine: Key,
    pub friend: Key,
}

/// Accounts that are one person.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Linked {
    /// At least two, each a friend of another account of the user's. So there can be
    /// two on one platform, of which only one shows: whose account is signed in. The
    /// first one leads: its name and its status show when the others are as much around.
    pub accounts: Vec<Account>,
    /// What the user calls them in VRX.
    pub name: Option<String>,
    /// Shows half of each picture, not the picture of one account.
    pub both_pictures: bool,
}

impl Linked {
    pub fn has(&self, friend: &Key) -> bool {
        self.accounts.iter().any(|one| one.friend == *friend)
    }

    pub fn friends(&self) -> impl Iterator<Item = &Key> {
        self.accounts.iter().map(|one| &one.friend)
    }

    /// Lets the account on this platform go first.
    pub fn lead_with(&mut self, platform: Platform) {
        self.accounts.sort_by_key(|one| !one.friend.is_on(platform));
    }

    /// Whose accounts they are, whichever leads.
    pub fn who(&self) -> BTreeSet<&Account> {
        self.accounts.iter().collect()
    }

    /// Takes over what the user changed about the same person between two moments, and
    /// nothing else.
    fn follow(&mut self, before: &Self, now: &Self) {
        if now.accounts != before.accounts {
            self.accounts.clone_from(&now.accounts);
        }
        if now.name != before.name {
            self.name.clone_from(&now.name);
        }
        if now.both_pictures != before.both_pictures {
            self.both_pictures = now.both_pictures;
        }
    }
}

/// What the user keeps about one friend. Every account of a linked person has all of
/// it, so nothing is lost when they are not one person anymore, or when only one of
/// the platforms is on.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Kept {
    pub note: String,
    pub is_starred: bool,
    /// They alert when only picked friends do.
    pub is_picked: bool,
    /// What they do not alert about, though others do.
    pub alerts_off: BTreeSet<AlertKind>,
    /// They alert during do not disturb, too.
    pub gets_through: bool,
}

/// What is between two paragraphs of a note.
const BETWEEN: &str = "\n\n";

fn paragraphs(note: &str) -> impl Iterator<Item = &str> {
    let all = note.split(BETWEEN).map(str::trim);
    all.filter(|part| !part.is_empty())
}

/// `note` with the paragraphs that came between two moments, and without the ones that
/// went.
fn with_changes(note: &str, before: &str, now: &str) -> String {
    let [was, is]: [BTreeSet<&str>; 2] = [before, now].map(|note| paragraphs(note).collect());
    let stays = paragraphs(note).filter(|part| is.contains(part) || !was.contains(part));
    let mut all: Vec<&str> = stays.collect();
    for part in paragraphs(now).filter(|part| !was.contains(part)) {
        if !all.contains(&part) {
            all.push(part);
        }
    }
    all.join(BETWEEN)
}

impl Kept {
    /// Everything from both, for two accounts that become one person. A paragraph that
    /// is in both notes is there once.
    pub fn with(mut self, other: Self) -> Self {
        if self.note.trim().is_empty() {
            self.note = other.note;
        } else {
            let mine: BTreeSet<&str> = paragraphs(&self.note).collect();
            let new = paragraphs(&other.note).filter(|part| !mine.contains(part));
            let new: String = new.map(|part| format!("{BETWEEN}{part}")).collect();
            self.note += &new;
        }
        self.is_starred |= other.is_starred;
        self.is_picked |= other.is_picked;
        self.alerts_off.extend(other.alerts_off);
        self.gets_through |= other.gets_through;
        self
    }

    /// Takes over what the user changed between two moments, and nothing else.
    pub fn follow(&mut self, before: &Self, now: Self) {
        if now.note != before.note {
            self.note = now.note;
        }
        if now.is_starred != before.is_starred {
            self.is_starred = now.is_starred;
        }
        if now.is_picked != before.is_picked {
            self.is_picked = now.is_picked;
        }
        let on_again = &before.alerts_off - &now.alerts_off;
        self.alerts_off.retain(|kind| !on_again.contains(kind));
        self.alerts_off
            .extend(now.alerts_off.difference(&before.alerts_off));
        if now.gets_through != before.gets_through {
            self.gets_through = now.gets_through;
        }
    }

    /// The same for somebody who became one person with others in between, which gave
    /// them the notes of the others. Of `before`, that has to be true already. Nobody
    /// typed that, so only paragraphs that the user changed count.
    pub fn follow_after_linking(&mut self, before: &Self, now: Self) {
        let note = with_changes(&self.note, &before.note, &now.note);
        self.follow(before, now);
        self.note = note;
    }
}

impl Personal {
    pub fn kept(&self, friend: &Key) -> Kept {
        Kept {
            note: self.notes.get(friend).cloned().unwrap_or_default(),
            is_starred: self.starred.contains(friend),
            is_picked: self.alerts.contains(friend),
            alerts_off: self.alerts_off.get(friend).cloned().unwrap_or_default(),
            gets_through: self.gets_through.contains(friend),
        }
    }

    pub fn keep(&mut self, friend: &Key, kept: Kept) {
        let put = |friends: &mut BTreeSet<Key>, is_in: bool| {
            if is_in {
                friends.insert(friend.clone());
            } else {
                friends.remove(friend);
            }
        };
        put(&mut self.starred, kept.is_starred);
        put(&mut self.alerts, kept.is_picked);
        put(&mut self.gets_through, kept.gets_through);
        if kept.alerts_off.is_empty() {
            self.alerts_off.remove(friend);
        } else {
            self.alerts_off.insert(friend.clone(), kept.alerts_off);
        }
        if kept.note.trim().is_empty() {
            self.notes.remove(friend);
        } else {
            self.notes.insert(friend.clone(), kept.note);
        }
    }
}

impl Settings {
    pub fn linked_with(&self, one: &Account) -> Option<&Linked> {
        let mut linked = self.linked.iter();
        linked.find(|linked| linked.accounts.contains(one))
    }

    pub fn kept(&self, one: &Account) -> Kept {
        let mine = self.personal.get(&one.mine);
        mine.map(|mine| mine.kept(&one.friend)).unwrap_or_default()
    }

    /// Changes what the user keeps about a friend, with every account of theirs.
    pub fn keep(&mut self, one: &Account, change: impl FnOnce(&mut Kept)) {
        let mut kept = self.kept(one);
        change(&mut kept);
        let accounts = self.linked_with(one).map(|linked| linked.accounts.clone());
        for one in accounts.unwrap_or_else(|| vec![one.clone()]) {
            self.change_personal(&one.mine, |mine| mine.keep(&one.friend, kept.clone()));
        }
    }

    /// Does to who is one person what the user did between two moments.
    pub fn follow_linked(&mut self, before: &[Linked], now: &[Linked]) {
        let by_who = |all: &'_ [Linked]| -> BTreeMap<BTreeSet<Account>, Linked> {
            let all = all.iter().cloned();
            all.map(|linked| (linked.accounts.iter().cloned().collect(), linked))
                .collect()
        };
        let (before, now) = (by_who(before), by_who(now));
        for apart in before.keys().filter(|who| !now.contains_key(*who)) {
            let was_one = |linked: &Linked| apart.iter().all(|one| linked.accounts.contains(one));
            self.linked.retain(|linked| !was_one(linked));
        }
        for (who, now) in &now {
            let before = before.get(who);
            if before == Some(now) {
                continue;
            }
            let who: BTreeSet<&Account> = who.iter().collect();
            let mut linked = self.linked.iter_mut();
            let linked = linked.find(|linked| linked.who() == who);
            match linked.zip(before) {
                Some((linked, before)) => linked.follow(before, now),
                // They became one person since, or are not one here and the user goes on
                // with it.
                None => {
                    for one in &now.accounts {
                        self.take_out(one);
                    }
                    self.linked.push(now.clone());
                    self.share(&now.accounts);
                }
            }
        }
    }

    /// Gives all accounts of a person what is kept about any of them.
    fn share(&mut self, accounts: &[Account]) {
        let kept = accounts.iter().map(|one| self.kept(one));
        if let Some((kept, first)) = kept.reduce(Kept::with).zip(accounts.first()) {
            self.keep(first, |it| *it = kept);
        }
    }

    /// Whoever has this account, also when that is all they have.
    fn person_with(&self, one: &Account) -> Linked {
        self.linked_with(one).cloned().unwrap_or(Linked {
            accounts: vec![one.clone()],
            name: None,
            both_pictures: false,
        })
    }

    /// Whether `other` has to leave somebody to become one person with `one`. Mostly
    /// whoever it is linked with comes along.
    pub fn has_to_leave(&self, one: &Account, other: &Account) -> bool {
        let (ours, theirs) = (self.person_with(one), self.person_with(other));
        let ours: Vec<&Key> = ours.accounts.iter().map(|it| &it.mine).collect();
        theirs.accounts.iter().any(|it| ours.contains(&&it.mine))
    }

    /// Says that two accounts are one person. Nothing happens when that person has a
    /// friend of the same account already.
    pub fn link(&mut self, one: &Account, other: &Account) {
        let mut linked = self.person_with(one);
        if linked.accounts.iter().any(|it| it.mine == other.mine) {
            return;
        }
        let kept = self.kept(one).with(self.kept(other));
        if self.has_to_leave(one, other) {
            self.take_out(other);
            linked.accounts.push(other.clone());
        } else {
            let theirs = self.person_with(other);
            self.unlink(other);
            linked.accounts.extend(theirs.accounts);
            linked.name = linked.name.or(theirs.name);
            linked.both_pictures |= theirs.both_pictures;
        }
        self.unlink(one);
        self.linked.push(linked);
        self.keep(one, |it| *it = kept);
    }

    /// Whoever had this account is themselves without it.
    fn take_out(&mut self, one: &Account) {
        for linked in &mut self.linked {
            linked.accounts.retain(|it| it != one);
        }
        self.linked.retain(|linked| linked.accounts.len() > 1);
    }

    /// The person with this account becomes one person for each account again.
    pub fn unlink(&mut self, one: &Account) {
        self.linked.retain(|linked| !linked.accounts.contains(one));
    }

    /// Ends what the user sees as one person: `shown` are the accounts of it that are
    /// signed in. What they linked as somebody else on the same platform stays.
    pub fn unlink_shown(&mut self, one: &Account, shown: &[Account]) {
        let linked = self.person_with(one);
        let hidden = |it: &&Account| !shown.contains(it);
        let hidden: Vec<_> = linked.accounts.iter().filter(hidden).collect();
        let stands_for_hidden = |it: &Account| {
            let mut hidden = hidden.iter();
            hidden.any(|other| other.friend.platform() == it.friend.platform())
        };
        let goes = |it: &&Account| shown.contains(it) && stands_for_hidden(it);
        let (go, stay): (Vec<_>, Vec<_>) = linked.accounts.iter().partition(goes);
        let still_shown = stay.iter().filter(|it| shown.contains(it)).count();
        if stay.len() < 2 || still_shown > 1 {
            self.unlink(one);
        } else {
            go.into_iter().for_each(|one| self.take_out(one));
        }
    }

    pub fn change_linked(&mut self, one: &Account, change: impl FnOnce(&mut Linked)) {
        let mut linked = self.linked.iter_mut();
        if let Some(linked) = linked.find(|linked| linked.accounts.contains(one)) {
            change(linked);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn account(platform: usize, friend: &str) -> Account {
        let platform = Platform::ALL[platform];
        Account {
            mine: Key::new(platform, "me"),
            friend: Key::new(platform, friend),
        }
    }

    #[test]
    fn nothing_kept_about_somebody_is_lost() {
        let mut settings = Settings::default();
        let [one, other, third] = [account(0, "a"), account(1, "b"), account(1, "c")];
        settings.keep(&one, |kept| kept.note = "Likes boats".into());
        settings.keep(&other, |kept| {
            kept.note = "Has a dog".into();
            kept.is_starred = true;
        });
        settings.link(&one, &other);
        let both = settings.kept(&one);
        assert_eq!(both.note, "Likes boats\n\nHas a dog");
        assert!(both.is_starred && settings.kept(&other) == both);

        settings.keep(&other, |kept| kept.is_starred = false);
        assert!(!settings.kept(&one).is_starred);
        // They have an account on that platform already.
        settings.link(&one, &third);
        assert!(settings.linked_with(&third).is_none());
        // Somebody else gets this one.
        settings.link(&account(0, "d"), &other);
        assert!(settings.linked_with(&one).is_none() && settings.linked.len() == 1);

        settings.unlink(&other);
        assert_eq!(settings.linked, []);
        for account in [one, other, account(0, "d")] {
            assert_eq!(settings.kept(&account).note, both.note);
            settings.keep(&account, |kept| *kept = Kept::default());
        }
        assert!(settings.personal.is_empty());
    }

    /// Somebody with two accounts on a platform finds everybody as they left them.
    #[test]
    fn a_link_from_another_account_stays() {
        let mut settings = Settings::default();
        let of = |mine: &str, friend: &str| Account {
            mine: Key::new(Platform::ALL[1], mine),
            friend: Key::new(Platform::ALL[1], friend),
        };
        let (one, first, second) = (account(0, "a"), of("me", "b"), of("also me", "b"));
        settings.link(&one, &first);
        settings.change_linked(&one, |linked| linked.name = Some("Tea friend".into()));
        assert!(!settings.has_to_leave(&one, &second));
        settings.link(&one, &second);
        assert_eq!(settings.linked[0].accounts.len(), 3);

        settings.unlink(&one);
        settings.link(&one, &first);
        settings.change_linked(&one, |linked| linked.name = Some("Tea friend".into()));
        // The other way round, they all come along.
        settings.link(&second, &one);
        let [linked] = settings.linked.as_slice() else {
            panic!("{:?}", settings.linked);
        };
        assert_eq!(linked.accounts, [second.clone(), one.clone(), first]);
        assert_eq!(linked.name.as_deref(), Some("Tea friend"));
        // Two of one account's friends are never the same person.
        let another = account(0, "c");
        assert!(settings.has_to_leave(&another, &second));
        settings.link(&another, &second);
        assert!(settings.linked_with(&one).unwrap().accounts.len() == 2);
        assert_eq!(
            settings.linked_with(&another).unwrap().accounts,
            [another, second]
        );
    }

    /// Unlinking says nothing about a link that only shows under another account.
    #[test]
    fn unlinking_leaves_the_link_from_another_account() {
        let of = |mine: &str, friend: &str| Account {
            mine: Key::new(Platform::ALL[0], mine),
            friend: Key::new(Platform::ALL[0], friend),
        };
        let (rins, kais, other) = (of("Rin", "a"), of("Kai", "b"), account(1, "c"));
        let linked = |shown: &[&Account]| {
            let mut settings = Settings::default();
            settings.link(&other, &rins);
            settings.change_linked(&rins, |linked| linked.name = Some("Tea friend".into()));
            settings.link(&other, &kais);
            let shown: Vec<Account> = shown.iter().copied().cloned().collect();
            settings.unlink_shown(&other, &shown);
            settings.linked
        };
        let left = linked(&[&kais, &other]);
        assert_eq!(left[0].accounts, [other.clone(), rins.clone()]);
        assert_eq!(left[0].name.as_deref(), Some("Tea friend"));
        // Where all of it shows, all of it goes.
        assert_eq!(linked(&[&kais, &rins, &other]), []);
    }

    #[test]
    fn a_note_that_is_the_same_is_there_once() {
        let kept = |note: &str| Kept {
            note: note.into(),
            ..Kept::default()
        };
        assert_eq!(kept("").with(kept("a")).note, "a");
        assert_eq!(kept("a").with(kept("")).note, "a");
        assert_eq!(kept("same").with(kept("same")).note, "same");
        assert_eq!(kept("one").with(kept("two")).note, "one\n\ntwo");
        assert_eq!(kept("a\n\nb").with(kept("b\n\nc")).note, "a\n\nb\n\nc");
        // One that is inside of another says something else.
        let both = kept("Not available Friday").with(kept("available Friday"));
        assert_eq!(both.note, "Not available Friday\n\navailable Friday");
    }
}
