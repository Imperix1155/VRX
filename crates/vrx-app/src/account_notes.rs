//! The same note in VRX and on the user's account.
//!
//! VRX has its own copy of every note, and some platforms keep one, too. The user can
//! change that one in the game, so VRX remembers what both said when they were the same
//! the last time. When only one of them is something else now, that is the newer one.
//! When both are, the user picks.
//!
//! What the account says comes with the profile that open details ask for anyway. A note
//! goes out once, after the user wrote it or pressed for it, and never over one that VRX
//! did not just read.

use std::{collections::BTreeMap, sync::Arc};

use base64::{Engine, engine::general_purpose::STANDARD};
use gpui::App;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use vrx_core::{Feature, MyProfile, Platform, Profile};
use vrx_platforms::{Adapter, Caller, Problem, Stop, Urgency};

use crate::{
    acts::Acts,
    asks::{Asks, Question},
    data::Key,
    link::Links,
    linked::Account,
    store::Store,
};

/// The longest note VRX keeps.
pub const NOTE_LENGTH: usize = 500;

pub fn is_too_long(note: &str) -> bool {
    note.chars().count() > NOTE_LENGTH
}

/// What a note says, without its words. That is enough to see whether another one says the
/// same, and a note that the user deleted can be read nowhere.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(from = "String")]
pub struct Print(String);

impl Print {
    const BEGINS: &str = "sha256:";

    /// No note is no secret.
    pub fn of(note: &str) -> Self {
        if note.is_empty() {
            return Self::default();
        }
        let print = STANDARD.encode(Sha256::digest(note));
        Self(format!("{}{print}", Self::BEGINS))
    }
}

impl From<String> for Print {
    /// The first previews of VRX 2 saved the words.
    fn from(saved: String) -> Self {
        if saved.starts_with(Self::BEGINS) {
            Self(saved)
        } else {
            Self::of(&saved)
        }
    }
}

/// What VRX and the account said in a note when both were the same the last time.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Agreed {
    pub note: Print,
    /// VRX wrote it there, and the platform has not said it itself since. Until it does,
    /// anything else it says can be from before that as well as from the game.
    pub is_unheard: bool,
}

/// How it stands with the note about a friend, for what is said under it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Standing {
    /// On its way to the account.
    Saving,
    Same,
    /// The account has not got what the user wrote.
    OnlyHere,
    /// The same, because it takes no more letters than this.
    TooLong(usize),
    /// It could not be saved there.
    Failed(Problem),
    /// The account has a newer one. VRX takes it.
    Newer(String),
    /// VRX would, but does not keep one that long.
    TheirsTooLong,
    /// Both changed. The user picks, and this is what the account says.
    Differs(String),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Copies {
    Same,
    MineIsNewer,
    TheirsIsNewer,
    Differ,
}

/// Which copy is the newer one. VRX only takes the place of a note that it knows, and
/// only takes one from the account that is newer for sure. A note that is gone from there
/// takes none away here.
fn compare(mine: &str, theirs: &str, agreed: &Agreed) -> Copies {
    let was = |note: &str| Print::of(note) == agreed.note;
    if was(theirs) {
        if mine == theirs {
            Copies::Same
        } else {
            Copies::MineIsNewer
        }
    } else if mine == theirs {
        // It may say the other one in a moment, and writing the same takes nothing away.
        if agreed.is_unheard {
            Copies::MineIsNewer
        } else {
            Copies::Same
        }
    } else if was(mine) && !agreed.is_unheard && !theirs.is_empty() {
        Copies::TheirsIsNewer
    } else {
        Copies::Differ
    }
}

/// A note on its way to the account.
struct Written {
    /// As it was when the user was done with it.
    mine: String,
    /// The user saw this other note, and gave it up.
    over: Option<String>,
}

#[derive(Default)]
pub struct AccountNotes {
    /// Why the last save did not work.
    trouble: BTreeMap<Key, Problem>,
    /// What the user wrote while another note was on its way.
    again: BTreeMap<Key, Written>,
    /// Calls off the one that is on its way.
    stops: BTreeMap<Key, Stop>,
}

impl AccountNotes {
    pub fn forget(&mut self, platform: Platform) {
        self.trouble.retain(|who, _| !who.is_on(platform));
        self.again.retain(|who, _| !who.is_on(platform));
        self.stops.retain(|who, _| !who.is_on(platform));
    }
}

/// The platform that has a note about this friend, too. `None` when there is none, or
/// the user does not want it. A person with several accounts has one note for all of
/// them, which is on none.
fn keeper(store: &Store, one: &Account) -> Option<(Platform, Arc<dyn Adapter>)> {
    let who = &one.friend;
    let (platform, _) = who.split()?;
    let settings = &store.settings;
    let has_one = settings.account_notes
        && platform.supports(Feature::Notes)
        && settings.linked_with(one).is_none()
        && store.keeper(who).as_ref() == Some(&one.mine)
        && store.data.friend(who).is_some();
    let adapter = store.accounts.adapter(platform).filter(|_| has_one)?;
    Some((platform, adapter))
}

/// Calls off every note that waits, but that the user does not want on their account
/// anymore. One that waits for another one that is already called off counts, too.
pub fn follow_settings(cx: &mut App) {
    let store = Store::of(cx);
    let goes_there = |who: &Key| {
        let one = store.account_of(who);
        one.is_some_and(|one| keeper(store, &one).is_some())
    };
    let AccountNotes { stops, again, .. } = &store.account_notes;
    let waiting = stops.keys().chain(again.keys());
    let called_off: Vec<_> = waiting.filter(|who| !goes_there(who)).cloned().collect();
    let notes = &mut cx.global_mut::<Store>().account_notes;
    for who in called_off {
        notes.again.remove(&who);
        if let Some(stop) = notes.stops.remove(&who) {
            stop.now();
        }
    }
}

/// How many letters the platform takes, when this note has more.
fn too_long_for(platform: &dyn Adapter, noted: &str) -> Option<usize> {
    let longest = platform.longest_note();
    longest.filter(|longest| MyProfile::length(noted) > *longest)
}

/// The same for the note that VRX has about a friend.
pub fn too_long_there(store: &Store, one: &Account) -> Option<usize> {
    let (_, adapter) = keeper(store, one)?;
    too_long_for(&*adapter, &adapter.noted(&store.settings.kept(one).note))
}

/// `None` when nothing is to say about it, or VRX does not know yet.
pub fn standing(store: &Store, one: &Account) -> Option<Standing> {
    let (_, adapter) = keeper(store, one)?;
    let who = &one.friend;
    if store.acts.is_noting(who) {
        return Some(Standing::Saving);
    }
    let trouble = store.account_notes.trouble.get(who);
    let failed = trouble.map(|problem| Standing::Failed(*problem));
    if trouble == Some(&Problem::Unsure) {
        return failed;
    }
    let profile = store.data.profiles.get(who);
    let Some(theirs) = profile.and_then(|profile| profile.note.clone()) else {
        return failed;
    };
    let mine = adapter.noted(&store.settings.kept(one).note);
    let agreed = store.settings.agreed_note(one);
    let longest = too_long_for(&*adapter, &mine);
    Some(match compare(&mine, &adapter.noted(&theirs), &agreed) {
        Copies::Same => Standing::Same,
        Copies::MineIsNewer => match longest {
            Some(longest) => Standing::TooLong(longest),
            None => failed.unwrap_or(Standing::OnlyHere),
        },
        Copies::TheirsIsNewer if is_too_long(&theirs) => Standing::TheirsTooLong,
        Copies::TheirsIsNewer => Standing::Newer(theirs),
        Copies::Differ => Standing::Differs(theirs),
    })
}

/// Takes a newer note from the account, and remembers when both are the same. Gives back
/// the note it took.
pub fn settle(cx: &mut App, one: &Account) -> Option<String> {
    match standing(Store::of(cx), one)? {
        Standing::Newer(theirs) => {
            take(cx, one, &theirs);
            Some(theirs)
        }
        Standing::Same => {
            agree(cx, one);
            None
        }
        Standing::Saving
        | Standing::OnlyHere
        | Standing::TooLong(_)
        | Standing::Failed(_)
        | Standing::TheirsTooLong
        | Standing::Differs(_) => None,
    }
}

/// Puts the account's note in the place of the user's.
pub fn take(cx: &mut App, one: &Account, theirs: &str) {
    Store::keep(cx, one, |kept| theirs.clone_into(&mut kept.note));
    agree(cx, one);
}

/// Remembers what VRX has as what both say.
fn agree(cx: &mut App, one: &Account) {
    let store = Store::of(cx);
    let Some((_, adapter)) = keeper(store, one) else {
        return;
    };
    let note = Print::of(&adapter.noted(&store.settings.kept(one).note));
    let agreed = store.settings.agreed_note(one);
    if agreed.note != note {
        let agreed = Agreed { note, ..agreed };
        Store::change_settings(cx, |settings| settings.agree_on_note(one, agreed));
    }
}

/// The platform just said what is on the account. When that is what VRX wrote there the
/// last time, whatever else it says from now on is new.
pub fn heard(cx: &mut App, who: &Key) {
    let store = cx.global_mut::<Store>();
    store.account_notes.trouble.remove(who);
    let Some(one) = store.account_of(who) else {
        return;
    };
    let Some((_, adapter)) = keeper(store, &one) else {
        return;
    };
    let profile = store.data.profiles.get(who);
    let Some(theirs) = profile.and_then(|profile| profile.note.as_ref()) else {
        return;
    };
    let agreed = store.settings.agreed_note(&one);
    if agreed.is_unheard && Print::of(&adapter.noted(theirs)) == agreed.note {
        let agreed = Agreed {
            is_unheard: false,
            ..agreed
        };
        Store::change_settings(cx, |settings| settings.agree_on_note(&one, agreed));
    }
}

/// What VRX has to know to save a note, away from the screen.
struct Save {
    id: String,
    written: Written,
    agreed: Agreed,
}

struct Tried {
    /// The profile, which says what was there before.
    read: Option<Profile>,
    /// Whether the note went out.
    outcome: Result<bool, Problem>,
}

impl Tried {
    const fn not(problem: Problem) -> Self {
        Self {
            read: None,
            outcome: Err(problem),
        }
    }
}

impl Save {
    fn go(self, of: &dyn Adapter, by: &Caller) -> Tried {
        match of.profile(by, &self.id) {
            Ok(profile) => {
                // One that does not say is not one without a note.
                let theirs = profile.note.as_ref();
                let outcome = theirs.map(|theirs| self.write(theirs, of, by));
                Tried {
                    outcome: outcome.unwrap_or(Err(Problem::Unexpected)),
                    read: Some(profile),
                }
            }
            Err(problem) => Tried::not(problem),
        }
    }

    /// Only when the user's is the newer one, or they saw the one it takes the place of.
    fn write(&self, theirs: &str, of: &dyn Adapter, by: &Caller) -> Result<bool, Problem> {
        let Written { mine, over } = &self.written;
        let noted = of.noted(mine);
        let goes = match (compare(&noted, &of.noted(theirs), &self.agreed), over) {
            (Copies::Same, _) => false,
            // What they did not see stays, to the letter, also when VRX knows it.
            (_, Some(over)) => over == theirs,
            (Copies::MineIsNewer, None) => true,
            (Copies::TheirsIsNewer | Copies::Differ, None) => false,
        };
        if !goes || too_long_for(of, &noted).is_some() {
            return Ok(false);
        }
        of.write_note(by, &self.id, mine)?;
        Ok(true)
    }
}

/// Puts the user's note on their account, unless something newer is there. `over` is the
/// other note that they saw and do not want.
pub fn save(cx: &mut App, one: &Account, over: Option<String>) {
    let note = Store::of(cx).settings.kept(one).note;
    let mine = note.trim().to_owned();
    send(cx, one, Written { mine, over });
}

fn send(cx: &mut App, one: &Account, written: Written) {
    let now = cx.background_executor().now();
    let store = Store::of(cx);
    let who = one.friend.clone();
    let (Some((platform, adapter)), Some((_, id))) = (keeper(store, one), who.split()) else {
        return;
    };
    if store.acts.is_noting(&who) {
        Store::change(cx, |store| {
            store.account_notes.again.insert(who, written);
        });
        return;
    }
    let noted = adapter.noted(&written.mine);
    let agreed = store.settings.agreed_note(one);
    let profile = store.data.profiles.get(&who);
    if let Some(theirs) = profile.and_then(|profile| profile.note.as_ref()) {
        let is_next = match compare(&noted, &adapter.noted(theirs), &agreed) {
            Copies::Same => false,
            Copies::MineIsNewer => true,
            // The user has to pick first.
            Copies::TheirsIsNewer | Copies::Differ => written.over.is_some(),
        };
        if !is_next || too_long_for(&*adapter, &noted).is_some() {
            return;
        }
    }
    let about = Question::Profile(id.to_owned());
    if store.asks.is_refused(platform, &about, now) {
        Store::change(cx, |store| {
            store.account_notes.trouble.insert(who, Problem::Refused);
        });
        return;
    }
    let Some((_, by)) = store.links.caller(platform, Urgency::Now) else {
        return;
    };
    let stop = by.stop.part();
    let mine = written.mine.clone();
    let what = Save {
        id: id.to_owned(),
        written,
        agreed,
    };
    let one = one.clone();
    let stops = &mut cx.global_mut::<Store>().account_notes.stops;
    stops.insert(who.clone(), stop.clone());
    let job = move |of: &dyn Adapter, by: &Caller| {
        let by = Caller { stop, ..by.clone() };
        Ok(what.go(of, &by))
    };
    Acts::note(cx, who.clone(), job, move |cx, tried| {
        let Tried { read, outcome } = tried.unwrap_or_else(Tried::not);
        let now = cx.background_executor().now();
        let store = cx.global_mut::<Store>();
        store.account_notes.stops.remove(&who);
        match (read, outcome) {
            (Some(profile), _) => {
                store.asks.knows(platform, &about, now);
                store.data.profiles.insert(who.clone(), profile);
                heard(cx, &who);
            }
            (None, Err(problem)) => store.asks.did_not_work(platform, &about, problem, now),
            (None, Ok(_)) => {}
        }
        let store = cx.global_mut::<Store>();
        match outcome {
            Ok(true) => {
                if let Some(profile) = store.data.profiles.get_mut(&who) {
                    profile.note = Some(mine);
                }
            }
            Ok(false) | Err(Problem::Stopped) => {}
            Err(problem) => {
                store.account_notes.trouble.insert(who.clone(), problem);
                if problem == Problem::Unsure {
                    store.asks.is_old_next_time(platform, &about);
                }
                if problem == Problem::Ended {
                    Links::doubt(cx, platform);
                }
            }
        }
        if matches!(outcome, Ok(true) | Err(Problem::Unsure)) {
            // It is there, or it may be.
            let agreed = Agreed {
                note: Print::of(&noted),
                is_unheard: true,
            };
            Store::change_settings(cx, |settings| settings.agree_on_note(&one, agreed));
        }
        Asks::look_after(cx);
        let mut again = None;
        Store::change(cx, |store| again = store.account_notes.again.remove(&who));
        if let Some(written) = again {
            send(cx, &one, written);
        }
    });
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use gpui::TestAppContext;
    use vrx_core::Secret;
    use vrx_platforms::limits::REFUSED_AGAIN_AFTER;

    use super::*;
    use crate::{
        accounts::Accounts,
        asks::Answer,
        linked::Linked,
        pretend::{self, LONGEST_NOTE, REWRITTEN, REWRITTEN_AS},
        settings::Settings,
        start::{set_up_sample, tests::Vrx},
    };

    /// The one that takes only so many letters.
    const PLATFORM: Platform = Platform::ALL[0];

    /// Somebody who is signed in with this key, a friend without a note, and what VRX
    /// asks from now on.
    fn vrx(key: &str) -> (Vrx, Account, pretend::Asked) {
        let cx = TestAppContext::single();
        let (asked, _) = cx.update(|cx| set_up_sample(cx, false)).unwrap();
        cx.run_until_parked();
        cx.update(|cx| Accounts::sign_in(cx, PLATFORM, "Mica".into(), Secret::new(key)));
        cx.run_until_parked();
        asked.take();
        let mica = Key::new(PLATFORM, "usr-mica");
        let one = cx.read(|cx| Store::of(cx).account_of(&mica)).unwrap();
        (Vrx(cx), one, asked)
    }

    fn write(cx: &TestAppContext, one: &Account, note: &str) {
        cx.update(|cx| {
            Store::keep(cx, one, |kept| note.clone_into(&mut kept.note));
            save(cx, one, None);
        });
        cx.run_until_parked();
    }

    fn on_account(cx: &TestAppContext, one: &Account) -> Option<String> {
        cx.read(|cx| Store::of(cx).data.profiles[&one.friend].note.clone())
    }

    fn stands(cx: &TestAppContext, one: &Account) -> Option<Standing> {
        cx.read(|cx| standing(Store::of(cx), one))
    }

    fn wait(cx: &TestAppContext, time: Duration) {
        cx.executor().advance_clock(time);
        cx.run_until_parked();
    }

    /// How often VRX asked for a profile, and how often it wrote a note.
    fn sent(asked: &pretend::Asked) -> (usize, usize) {
        let asked = asked.take();
        let of = |what| asked.get(what).copied().unwrap_or_default();
        (of("profile"), of("write_note"))
    }

    #[test]
    fn what_changed_since_both_were_the_same_is_newer() {
        let heard = |note: &str| Agreed {
            note: Print::of(note),
            is_unheard: false,
        };
        for (mine, theirs, agreed, copies) in [
            ("", "", "", Copies::Same),
            ("a", "a", "", Copies::Same),
            ("a", "a", "b", Copies::Same),
            ("a", "", "", Copies::MineIsNewer),
            ("b", "a", "a", Copies::MineIsNewer),
            ("", "a", "a", Copies::MineIsNewer),
            ("", "a", "", Copies::TheirsIsNewer),
            ("a", "b", "a", Copies::TheirsIsNewer),
            ("a", "b", "", Copies::Differ),
            ("a", "b", "c", Copies::Differ),
            ("", "b", "c", Copies::Differ),
            // What is gone from the account is not taken away here.
            ("a", "", "a", Copies::Differ),
        ] {
            let found = compare(mine, theirs, &heard(agreed));
            assert_eq!(found, copies, "{mine:?} {theirs:?} {agreed:?}");
        }
        // Until the account has said "c" itself, it may only be late.
        let agreed = Agreed {
            is_unheard: true,
            ..heard("c")
        };
        for (mine, theirs, copies) in [
            ("c", "c", Copies::Same),
            ("d", "c", Copies::MineIsNewer),
            // It may say "c" in a moment.
            ("a", "a", Copies::MineIsNewer),
            ("c", "a", Copies::Differ),
            ("d", "a", Copies::Differ),
            ("c", "", Copies::Differ),
        ] {
            let found = compare(mine, theirs, &agreed);
            assert_eq!(found, copies, "{mine:?} {theirs:?}");
        }
    }

    #[test]
    fn a_note_goes_out_once_after_vrx_looked_what_is_there() {
        let (cx, one, asked) = vrx("key");
        write(&cx, &one, "tea");
        assert_eq!(sent(&asked), (1, 1));
        assert_eq!(stands(&cx, &one), Some(Standing::Same));
        write(&cx, &one, "tea with milk");
        assert_eq!(sent(&asked), (1, 1));
        // Nothing changed for the platform.
        write(&cx, &one, " tea  with milk ");
        assert_eq!(sent(&asked), (0, 0));
        write(&cx, &one, "");
        assert_eq!(sent(&asked), (1, 1));
        assert_eq!(stands(&cx, &one), Some(Standing::Same));
        wait(&cx, Duration::from_secs(60 * 60));
        assert_eq!(sent(&asked), (0, 0));
    }

    /// And as it was when the user was done with it, not half of the next one.
    #[test]
    fn what_the_user_writes_meanwhile_goes_out_after() {
        let (cx, one, asked) = vrx("key");
        cx.update(|cx| {
            for note in ["tea", "coffee", "water"] {
                Store::keep(cx, &one, |kept| note.clone_into(&mut kept.note));
                save(cx, &one, None);
            }
            Store::keep(cx, &one, |kept| kept.note.clear());
            assert_eq!(standing(Store::of(cx), &one), Some(Standing::Saving));
        });
        cx.run_until_parked();
        assert_eq!(sent(&asked), (2, 2));
        assert_eq!(on_account(&cx, &one).as_deref(), Some("water"));
        assert_eq!(stands(&cx, &one), Some(Standing::OnlyHere));
    }

    /// The user changed it in the game, however short a while ago.
    #[test]
    fn a_note_from_the_game_is_never_written_over() {
        for note in ["tea", ""] {
            let (cx, one, asked) = vrx("key");
            write(&cx, &one, REWRITTEN);
            sent(&asked);
            write(&cx, &one, note);
            assert_eq!(sent(&asked), (1, 0));
            let differs = |theirs: &str| Some(Standing::Differs(theirs.into()));
            assert_eq!(stands(&cx, &one), differs(REWRITTEN_AS));
            // It is up to the user now, so there is nothing to look at.
            cx.update(|cx| save(cx, &one, None));
            cx.run_until_parked();
            assert_eq!(sent(&asked), (0, 0));
            // Giving up something else than what is there takes no effect either.
            let over = |other: &str| {
                cx.update(|cx| save(cx, &one, Some(other.into())));
                cx.run_until_parked();
            };
            over("something else");
            assert_eq!(sent(&asked), (1, 0));
            assert_eq!(stands(&cx, &one), differs(REWRITTEN_AS));
            over(REWRITTEN_AS);
            assert_eq!(sent(&asked), (1, 1));
            assert_eq!(stands(&cx, &one), Some(Standing::Same));
        }
    }

    /// The account still says the note from before the last one. That takes nothing from
    /// the user, and keeps nothing from getting there.
    #[test]
    fn an_account_that_is_late_takes_nothing_back() {
        let (cx, one, asked) = vrx(pretend::LATE);
        let mine = || cx.read(|cx| Store::of(cx).settings.kept(&one).note);
        // As when their details open.
        let says = |note: &str| {
            cx.update(|cx| {
                let profile = Profile {
                    note: Some(note.into()),
                    ..Profile::default()
                };
                let store = cx.global_mut::<Store>();
                store.data.profiles.insert(one.friend.clone(), profile);
                heard(cx, &one.friend);
                settle(cx, &one);
            });
        };
        let differs = |theirs: &str| Some(Standing::Differs(theirs.into()));
        write(&cx, &one, "tea");
        assert_eq!(sent(&asked), (1, 1));
        assert_eq!(stands(&cx, &one), Some(Standing::Same));
        // Nobody knows whether that is from before or from the game, so the user picks.
        says("milk");
        assert_eq!((mine(), stands(&cx, &one)), ("tea".into(), differs("milk")));
        // What the user puts back may be there or not, so it goes out again.
        write(&cx, &one, "milk");
        assert_eq!(sent(&asked), (1, 0), "it is late");
        assert_eq!(stands(&cx, &one), differs(""));
        cx.update(|cx| save(cx, &one, Some(String::new())));
        cx.run_until_parked();
        assert_eq!(sent(&asked), (1, 1));
        // From the moment it said that, everything else is new.
        says("milk");
        says("coffee");
        assert_eq!(
            (mine(), stands(&cx, &one)),
            ("coffee".into(), Some(Standing::Same))
        );
        assert!(
            !cx.read(|cx| Store::of(cx).settings.agreed_note(&one))
                .is_unheard
        );
    }

    /// However many notes ago that was.
    #[test]
    fn what_the_game_put_back_is_never_written_over() {
        let (cx, one, asked) = vrx("key");
        for note in ["one", "two", "three", REWRITTEN_AS] {
            write(&cx, &one, note);
            assert_eq!(sent(&asked), (1, 1), "{note}");
        }
        // From here on the account has the one from before.
        write(&cx, &one, REWRITTEN);
        sent(&asked);
        write(&cx, &one, "water");
        assert_eq!(sent(&asked), (1, 0));
        let differs = Some(Standing::Differs(REWRITTEN_AS.into()));
        assert_eq!(stands(&cx, &one), differs);
    }

    /// The user gave up what they saw, and nothing else.
    #[test]
    fn a_choice_is_about_the_note_that_was_shown() {
        let (cx, one, asked) = vrx("key");
        write(&cx, &one, "tea");
        sent(&asked);
        cx.update(|cx| {
            let profiles = &mut cx.global_mut::<Store>().data.profiles;
            profiles.entry(one.friend.clone()).or_default().note = Some("coffee".into());
            Store::keep(cx, &one, |kept| kept.note = "water".into());
            save(cx, &one, Some("coffee".into()));
        });
        cx.run_until_parked();
        assert_eq!(sent(&asked), (1, 0), "it says tea again");
        write(&cx, &one, "tea\nand milk");
        assert_eq!(sent(&asked), (1, 1));
        // On another line is not what they saw either.
        let over = |note: &str| {
            cx.update(|cx| {
                Store::keep(cx, &one, |kept| kept.note = "water".into());
                save(cx, &one, Some(note.into()));
            });
            cx.run_until_parked();
            sent(&asked)
        };
        assert_eq!(over("tea and milk"), (1, 0));
        assert_eq!(over("tea\nand milk"), (1, 1));
    }

    /// A platform that said no is not asked again just because the user wrote more.
    #[test]
    fn a_note_does_not_get_around_a_no() {
        let (cx, one, asked) = vrx("key");
        let about = Question::Profile(one.friend.split().unwrap().1.to_owned());
        let fails = |problem| {
            cx.update(|cx| {
                let now = cx.background_executor().now();
                let asks = &mut cx.global_mut::<Store>().asks;
                asks.did_not_work(PLATFORM, &about, problem, now);
            });
        };
        fails(Problem::Refused);
        write(&cx, &one, "tea");
        assert_eq!(sent(&asked), (0, 0));
        assert_eq!(stands(&cx, &one), Some(Standing::Failed(Problem::Refused)));
        wait(&cx, REFUSED_AGAIN_AFTER);
        write(&cx, &one, "tea");
        assert_eq!(sent(&asked), (1, 1));

        // And a save that did not get through counts as a question, too.
        let mica = cx.read(|cx| Store::of(cx).data.friend(&one.friend).cloned());
        let (cx, one, asked) = vrx(pretend::SILENT);
        cx.update(|cx| {
            let friends = cx.global_mut::<Store>().data.friends_mut();
            friends.extend(mica.map(|mica| (one.friend.clone(), mica)));
        });
        write(&cx, &one, "tea");
        assert_eq!(sent(&asked), (1, 0));
        let answer = cx.read(|cx| Store::of(cx).asks.answer(PLATFORM, &about));
        assert_eq!(answer, Answer::Failed(Problem::Offline));
    }

    #[test]
    fn a_newer_note_is_taken_and_only_one_that_fits() {
        let (cx, one, asked) = vrx("key");
        let says = |note: &str| {
            cx.update(|cx| {
                let profiles = &mut cx.global_mut::<Store>().data.profiles;
                let profile = profiles.entry(one.friend.clone()).or_default();
                profile.note = Some(note.into());
                settle(cx, &one)
            })
        };
        let mine = || cx.read(|cx| Store::of(cx).settings.kept(&one).note);
        assert_eq!(says("tea\nand milk"), Some("tea\nand milk".into()));
        assert_eq!(mine(), "tea\nand milk");
        assert_eq!(stands(&cx, &one), Some(Standing::Same));
        assert_eq!(says(&"m".repeat(NOTE_LENGTH + 1)), None);
        assert_eq!(stands(&cx, &one), Some(Standing::TheirsTooLong));
        // Nothing takes a note away.
        assert_eq!(says(""), None);
        assert_eq!(stands(&cx, &one), Some(Standing::Differs(String::new())));
        assert_eq!(mine(), "tea\nand milk");
        assert_eq!(sent(&asked), (0, 0));
    }

    #[test]
    fn a_note_that_is_too_long_for_the_account_stays_here() {
        let (cx, one, asked) = vrx("key");
        write(&cx, &one, &"m".repeat(LONGEST_NOTE + 1));
        assert_eq!(sent(&asked), (1, 0));
        assert_eq!(stands(&cx, &one), Some(Standing::TooLong(LONGEST_NOTE)));
    }

    /// It never goes out again by itself.
    #[test]
    fn a_note_that_nobody_confirms_is_looked_at_first() {
        let (cx, one, asked) = vrx(pretend::VAGUE);
        write(&cx, &one, "tea");
        assert_eq!(sent(&asked), (1, 1));
        let failed = Some(Standing::Failed(Problem::Unsure));
        assert_eq!(stands(&cx, &one), failed);
        wait(&cx, Duration::from_secs(60 * 60));
        assert_eq!(sent(&asked), (0, 0));
        cx.update(|cx| save(cx, &one, Some(String::new())));
        cx.run_until_parked();
        // It was there all along.
        assert_eq!(sent(&asked), (1, 0));
        assert_eq!(stands(&cx, &one), Some(Standing::Same));

        let (cx, one, asked) = vrx(pretend::SILENT);
        write(&cx, &one, "tea");
        assert_eq!(sent(&asked), (0, 0), "nobody is a friend yet");
        assert_eq!(stands(&cx, &one), None);
    }

    #[test]
    fn nothing_goes_out_when_the_user_does_not_want_it() {
        let (cx, one, asked) = vrx("key");
        cx.update(|cx| Store::change_settings(cx, |settings| settings.account_notes = false));
        write(&cx, &one, "tea");
        assert_eq!((sent(&asked), stands(&cx, &one)), ((0, 0), None));
        cx.update(|cx| {
            Store::change_settings(cx, |settings| {
                settings.account_notes = true;
                settings.linked.push(with_another(&one));
            });
        });
        write(&cx, &one, "coffee");
        assert_eq!((sent(&asked), stands(&cx, &one)), ((0, 0), None));
    }

    /// One note for two accounts belongs to neither.
    fn with_another(one: &Account) -> Linked {
        let mut other = one.clone();
        other.mine = Key::new(PLATFORM, "another-me");
        Linked {
            accounts: vec![one.clone(), other],
            name: None,
            both_pictures: false,
        }
    }

    /// The user kept it from the account while it was on its way there.
    #[test]
    fn a_note_that_still_waits_is_called_off() {
        for is_linked in [false, true] {
            let (cx, one, asked) = vrx("key");
            let keep_from_account = |keeps: bool| {
                cx.update(|cx| {
                    Store::change_settings(cx, |settings| {
                        if is_linked {
                            let linked = keeps.then(|| with_another(&one));
                            settings.linked = linked.into_iter().collect();
                        } else {
                            settings.account_notes = !keeps;
                        }
                    });
                });
            };
            cx.update(|cx| {
                for note in ["tea", "coffee"] {
                    Store::keep(cx, &one, |kept| note.clone_into(&mut kept.note));
                    save(cx, &one, None);
                }
                assert_eq!(standing(Store::of(cx), &one), Some(Standing::Saving));
            });
            keep_from_account(true);
            // Nor does it go out after all when that is undone at once.
            keep_from_account(false);
            // The same goes for what the user writes before the first one is gone.
            cx.update(|cx| {
                Store::keep(cx, &one, |kept| "milk".clone_into(&mut kept.note));
                save(cx, &one, None);
            });
            keep_from_account(true);
            keep_from_account(false);
            cx.run_until_parked();
            assert_eq!(sent(&asked), (0, 0), "linked: {is_linked}");
            assert_eq!(stands(&cx, &one), None, "nothing went wrong");
            write(&cx, &one, "water");
            assert_eq!(sent(&asked), (1, 1));
            assert_eq!(stands(&cx, &one), Some(Standing::Same));
        }
    }

    /// The account still has it, so VRX has to know that it is the older one. But nobody
    /// reads it in the file anymore.
    #[test]
    fn a_deleted_note_is_nowhere_in_the_settings() {
        const SECRET: &str = "a word that is nowhere else";
        let (cx, one, _) = vrx("key");
        write(&cx, &one, SECRET);
        let saved = || cx.read(|cx| serde_json::to_string(&Store::of(cx).settings).unwrap());
        assert!(saved().contains(SECRET));
        cx.update(|cx| {
            Store::change_settings(cx, |settings| settings.account_notes = false);
            Store::keep(cx, &one, |kept| kept.note.clear());
        });
        assert!(!saved().contains(SECRET));
        cx.update(|cx| Store::change_settings(cx, |settings| settings.account_notes = true));
        cx.run_until_parked();
        assert_eq!(on_account(&cx, &one).as_deref(), Some(SECRET));
        assert_eq!(stands(&cx, &one), Some(Standing::OnlyHere));
    }

    /// Without the notes, what both said the last time would make them look deleted.
    #[test]
    fn what_both_said_goes_with_the_notes() {
        let one = Account {
            mine: Key::new(PLATFORM, "me"),
            friend: Key::new(PLATFORM, "friend"),
        };
        let tea = Agreed {
            note: Print::of("tea"),
            is_unheard: true,
        };
        let mut settings = Settings::default();
        settings.keep(&one, |kept| kept.note = "tea".into());
        settings.agree_on_note(&one, tea.clone());
        let mut saved = serde_json::to_value(&settings).unwrap();
        let read = |saved: &serde_json::Value| Settings::read(&saved.to_string());
        assert_eq!(read(&saved).agreed_note(&one), tea);
        // With the words, as the first previews had it.
        for by_account in saved["agreed_notes"].as_object_mut().unwrap().values_mut() {
            for agreed in by_account.as_object_mut().unwrap().values_mut() {
                agreed["note"] = "tea".into();
            }
        }
        assert_eq!(read(&saved).agreed_note(&one), tea);
        saved["account_notes"] = "maybe".into();
        assert!(!read(&saved).account_notes);
        saved["personal"] = 4.into();
        assert_eq!(read(&saved).agreed_note(&one), Agreed::default());
        saved.as_object_mut().unwrap().remove("account_notes");
        assert!(read(&saved).account_notes);
        assert!(!Settings::read("not even that").account_notes);

        let about = settings.about_friends();
        settings.keep_about_friends(about.clone(), &about);
        assert_eq!(settings.agreed_note(&one), Agreed::default());
        assert_eq!(settings.kept(&one).note, "tea");
        settings.agree_on_note(&one, tea.clone());
        settings.agree_on_note(&one, Agreed::default());
        assert!(settings.agreed_notes.is_empty());
    }
}
