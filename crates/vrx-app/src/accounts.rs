//! Who is signed in where.
//!
//! Every platform that is on has a [`Seat`]. Everything that waits for a platform
//! or for the computer's credential store is a job of its seat. It runs away from
//! the window, one at a time, and always to its end: a platform may have given a
//! new key that is not saved yet, or a sign-in may be half forgotten. Turning the
//! platform off only hides a seat that is busy. It goes when its job is done, but not
//! while the credential store still has a sign-in the user wanted to be rid of.

use std::{
    collections::BTreeMap,
    sync::Arc,
    time::{Duration, Instant, SystemTime},
};

use gpui::App;
use vrx_core::{Platform, Secret};
use vrx_platforms::{
    Adapter, Folders, MemoryVault, NotFound, Problem, Session, Step, Stop, Vault, VaultClosed,
    Waiting, limits::SIGN_INS_A_MINUTE,
};

use crate::{
    link::{Links, away},
    logbook,
    pages::say_not_again,
    pictures::Pictures,
    store::{Popup, Store},
    undone::{self, Undone},
};

/// A sign-in VRX holds.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Held {
    pub session: Session,
    /// The credential store has it just like this.
    pub saved: bool,
    /// It has that, or an earlier one of the same account, which can work just as well.
    pub is_there: bool,
}

/// How it stands between the user and one platform.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Standing {
    /// Looking for a saved sign-in, or asking whether it still works.
    Checking,
    SignedOut,
    SigningIn,
    /// The platform wants a code. `held` is the sign-in that needs it again.
    NeedsCode {
        waiting: Waiting,
        held: Option<Held>,
        /// A code is on its way.
        busy: bool,
    },
    SignedIn(Held),
    /// There is a sign-in, but the platform did not say whether it works.
    Unreachable {
        held: Held,
        /// Asking once more.
        busy: bool,
    },
    SigningOut,
}

impl Standing {
    pub fn is_busy(&self) -> bool {
        match self {
            Self::Checking | Self::SigningIn | Self::SigningOut => true,
            Self::NeedsCode { busy, .. } | Self::Unreachable { busy, .. } => *busy,
            Self::SignedOut | Self::SignedIn(_) => false,
        }
    }
}

/// What went wrong last.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Trouble {
    With(Problem),
    /// The computer's credential store did not open.
    CannotRead,
    CannotSave,
    CannotForget,
    /// Another program on this computer has no sign-in to use.
    NotElsewhere(NotFound),
    /// It has one, and that does not work anymore.
    EndedElsewhere,
}

struct Seat {
    standing: Standing,
    trouble: Option<Trouble>,
    /// The user signed out, and the credential store still has the sign-in. Whatever a platform
    /// says about that sign-in later does not change this.
    is_to_forget: bool,
    /// Its platform went off while a job is under way.
    stop: Stop,
}

impl Seat {
    /// Whether it stays while its platform is off. A sign-out that did not work is not over
    /// with that: the user has to hear of it, also when they quit.
    fn stays(&self) -> bool {
        self.standing.is_busy() || self.is_to_forget
    }
}

/// Where a job leads.
type Outcome = (Standing, Option<Trouble>);

/// The platform went off before it was asked. When it is on again, that begins anew.
const NOT_ASKED: Outcome = (Standing::Checking, None);

pub struct Accounts {
    adapters: BTreeMap<Platform, Arc<dyn Adapter>>,
    vault: Arc<dyn Vault>,
    seats: BTreeMap<Platform, Seat>,
    /// When the user last had it checked whether a sign-in works.
    pressed: BTreeMap<Platform, Vec<Instant>>,
}

impl Accounts {
    pub fn new(adapter: impl Fn(Platform) -> Arc<dyn Adapter>, vault: Arc<dyn Vault>) -> Self {
        let adapters = Platform::ALL.iter();
        Self {
            adapters: adapters
                .map(|&platform| (platform, adapter(platform)))
                .collect(),
            vault,
            seats: BTreeMap::new(),
            pressed: BTreeMap::new(),
        }
    }

    /// Signs in nowhere, for a VRX that may not be the only one. Two would take
    /// each other's keys away.
    pub fn nowhere() -> Self {
        Self {
            adapters: BTreeMap::new(),
            vault: Arc::new(MemoryVault::default()),
            seats: BTreeMap::new(),
            pressed: BTreeMap::new(),
        }
    }

    /// `None` in a VRX that signs in [nowhere](Self::nowhere).
    pub fn adapter(&self, platform: Platform) -> Option<Arc<dyn Adapter>> {
        self.adapters.get(&platform).cloned()
    }

    /// What time it was by the clock of the platform that answered last, and when that came.
    /// `None` while none did.
    pub fn time(&self) -> Option<(Instant, SystemTime)> {
        let said = self.adapters.values().filter_map(|adapter| adapter.time());
        said.max_by_key(|(at, _)| *at)
    }

    /// Whether a job is under way. A new key may not be saved yet, or a sign-in only be half
    /// forgotten.
    pub fn is_busy(&self) -> bool {
        self.seats.values().any(|seat| seat.standing.is_busy())
    }

    /// Whether the user signed out there, and the credential store still has the sign-in, or
    /// may have it.
    pub fn is_to_forget(&self, platform: Platform) -> bool {
        self.seats
            .get(&platform)
            .is_some_and(|seat| seat.standing == Standing::SigningOut || seat.is_to_forget)
    }

    /// The credential store does not open from now on.
    #[cfg(test)]
    pub fn lock(&mut self) {
        self.vault = Arc::new(tests::Locked);
    }

    /// As if the user were signing out there, until that ends.
    #[cfg(test)]
    pub fn hold(&mut self, platform: Platform, holds: bool) {
        let seat = Seat {
            standing: if holds {
                Standing::SigningOut
            } else {
                Standing::SignedOut
            },
            trouble: None,
            is_to_forget: false,
            stop: Stop::default(),
        };
        self.seats.insert(platform, seat);
    }

    /// `None` for a platform that is off, unless something is still under way or a sign-out
    /// did not work, and for all of them in a VRX that signs in [nowhere](Self::nowhere).
    pub fn standing(&self, platform: Platform) -> Option<&Standing> {
        Some(&self.seats.get(&platform)?.standing)
    }

    pub fn trouble(&self, platform: Platform) -> Option<Trouble> {
        let seat = self.seats.get(&platform)?;
        let to_forget = seat.is_to_forget.then_some(Trouble::CannotForget);
        seat.trouble.or(to_forget)
    }

    /// Gives every platform that is on a seat and takes away the others'. A saved
    /// sign-in stays saved, for when its platform is on again.
    pub fn follow_switches(cx: &mut App) {
        let store = cx.global_mut::<Store>();
        let on = &store.settings.platforms;
        let seats = &mut store.accounts.seats;
        for (platform, seat) in seats.iter() {
            if !on.contains(platform) {
                seat.stop.now();
            }
        }
        seats.retain(|platform, seat| on.contains(platform) || seat.stays());
        let mut new = on.clone();
        new.retain(|platform| !seats.contains_key(platform));
        for platform in new {
            start(cx, platform, Standing::Checking, Desk::restore);
        }
        Links::follow(cx);
    }

    /// `name` is a name or an email, as the platform wants it.
    pub fn sign_in(cx: &mut App, platform: Platform, name: String, password: Secret) {
        if Store::of(cx).accounts.standing(platform) != Some(&Standing::SignedOut) {
            return;
        }
        start(cx, platform, Standing::SigningIn, move |desk| {
            match desk.adapter.sign_in(&name, &password, &desk.stop) {
                Ok(Step::SignedIn(session)) => desk.keep(session, false),
                Ok(Step::NeedsCode(waiting)) => (needs_code(waiting, None), None),
                Err(Problem::Stopped) => NOT_ASKED,
                Err(problem) => (Standing::SignedOut, Some(Trouble::With(problem))),
            }
        });
    }

    /// Signs in as whoever is signed in to another program on this computer.
    pub fn sign_in_from_elsewhere(cx: &mut App, platform: Platform) {
        let store = Store::of(cx);
        if store.accounts.standing(platform) != Some(&Standing::SignedOut) {
            return;
        }
        let folders = store.computer.folders();
        start(cx, platform, Standing::SigningIn, move |desk| {
            desk.sign_in_from_elsewhere(folders)
        });
    }

    pub fn enter_code(cx: &mut App, platform: Platform, code: String) {
        let Some(Standing::NeedsCode {
            waiting,
            held,
            busy: false,
        }) = Store::of(cx).accounts.standing(platform).cloned()
        else {
            return;
        };
        let during = Standing::NeedsCode {
            waiting: waiting.clone(),
            held: held.clone(),
            busy: true,
        };
        start(cx, platform, during, move |desk| {
            desk.enter_code(waiting, held, &code)
        });
    }

    /// Asks whether whoever is signed in still is, because the platform said
    /// something that sounds as if not.
    pub fn doubt(cx: &mut App, platform: Platform) {
        let standing = Store::of(cx).accounts.standing(platform).cloned();
        if let Some(Standing::SignedIn(held)) = standing {
            let during = Standing::Unreachable {
                held: held.clone(),
                busy: true,
            };
            start(cx, platform, during, move |desk| desk.confirm(held));
        }
    }

    /// Asks a platform that could not be reached once more.
    fn try_again(cx: &mut App, platform: Platform) {
        let Some(Standing::Unreachable { held, busy: false }) =
            Store::of(cx).accounts.standing(platform).cloned()
        else {
            return;
        };
        let during = Standing::Unreachable {
            held: held.clone(),
            busy: true,
        };
        start(cx, platform, during, move |desk| desk.check(held));
    }

    /// The same because the user presses for it. During an outage that can be again and
    /// again, and each is a sign-in for the platform, so there are only as many of them.
    pub fn retry(cx: &mut App, platform: Platform) {
        let standing = Store::of(cx).accounts.standing(platform);
        if !matches!(standing, Some(Standing::Unreachable { busy: false, .. })) {
            return;
        }
        let now = cx.background_executor().now();
        let pressed = &mut cx.global_mut::<Store>().accounts.pressed;
        let pressed = pressed.entry(platform).or_default();
        pressed.retain(|at| now.duration_since(*at) < Duration::from_secs(60));
        if pressed.len() >= SIGN_INS_A_MINUTE {
            return say_not_again(cx, true);
        }
        pressed.push(now);
        Self::try_again(cx, platform);
    }

    /// Asks the platforms again that may be back by now. While nobody sees VRX,
    /// that is only those that gave no answer at all. One that answered, but not
    /// in a way VRX knows, waits for the user.
    pub fn try_all_again(cx: &mut App, is_seen: bool) {
        let store = Store::of(cx);
        if matches!(store.popup, Some(Popup::SignOut(_))) {
            // The answer to that comes first.
            return;
        }
        let may_be_back = |seat: &Seat| match seat.trouble {
            Some(Trouble::With(Problem::Offline)) => true,
            Some(Trouble::With(problem)) => is_seen && problem.passes(),
            Some(
                Trouble::CannotRead
                | Trouble::CannotSave
                | Trouble::CannotForget
                | Trouble::NotElsewhere(_)
                | Trouble::EndedElsewhere,
            )
            | None => false,
        };
        let seats = store.accounts.seats.iter();
        let again: Vec<Platform> = seats
            .filter(|(_, seat)| may_be_back(seat))
            .map(|(platform, _)| *platform)
            .collect();
        for platform in again {
            Self::try_again(cx, platform);
        }
    }

    /// Forgets the saved sign-in, or stops waiting for a code. The platform is
    /// not told, as in VRX 1.
    pub fn sign_out(cx: &mut App, platform: Platform) {
        let before = Store::of(cx).accounts.standing(platform);
        let Some(before) = before.filter(|before| !before.is_busy()).cloned() else {
            return;
        };
        // From here on nothing may happen in their name anymore, however long the
        // credential store takes.
        let store = cx.global_mut::<Store>();
        undone::forget(store, Undone::SignOut(platform));
        store.links.pause(platform);
        store.asks.forget(platform);
        store.play.forget(platform);
        start(cx, platform, Standing::SigningOut, |desk| {
            desk.sign_out(before)
        });
    }
}

const fn needs_code(waiting: Waiting, held: Option<Held>) -> Standing {
    Standing::NeedsCode {
        waiting,
        held,
        busy: false,
    }
}

/// Shows `during`, then does the job and shows where it led. Only for a seat that
/// is not busy.
fn start(
    cx: &mut App,
    platform: Platform,
    during: Standing,
    job: impl FnOnce(&Desk) -> Outcome + Send + 'static,
) {
    let accounts = &Store::of(cx).accounts;
    let Some(adapter) = accounts.adapters.get(&platform).cloned() else {
        return;
    };
    let stop = Stop::default();
    let desk = Desk {
        platform,
        adapter,
        vault: accounts.vault.clone(),
        stop: stop.clone(),
    };
    let is_leaving = during == Standing::SigningOut;
    let before = accounts.seats.get(&platform);
    let before = before.filter(|seat| seat.is_to_forget && !is_leaving);
    let before = before.map(|seat| seat.standing.clone());
    let seat = Seat {
        standing: during,
        trouble: None,
        is_to_forget: before.is_some(),
        stop,
    };
    Store::change(cx, |store| {
        store.accounts.seats.insert(platform, seat);
    });
    let job = away(cx, move || job(&desk));
    cx.spawn(async move |cx| {
        let (standing, trouble) = job.await;
        if let Some(trouble) = trouble {
            logbook::write_why("The account is not as it should be", &(platform, trouble));
        }
        let is_gone = is_leaving || trouble == Some(Trouble::With(Problem::Ended));
        let is_gone = is_gone && standing == Standing::SignedOut;
        cx.update(|cx| {
            let is_asked = standing != NOT_ASKED.0;
            Store::change(cx, |store| {
                let is_to_forget = trouble == Some(Trouble::CannotForget)
                    || before.is_some() && standing != Standing::SignedOut;
                // Without an answer, it is as it was.
                let standing = before.filter(|_| !is_asked).unwrap_or(standing);
                let seat = Seat {
                    standing,
                    trouble,
                    is_to_forget,
                    stop: Stop::default(),
                };
                let is_on = store.settings.platforms.contains(&platform);
                let seats = &mut store.accounts.seats;
                if is_asked && is_on || seat.is_to_forget {
                    seats.insert(platform, seat);
                } else {
                    seats.remove(&platform);
                }
            });
            if !is_asked {
                return Accounts::follow_switches(cx);
            }
            Links::follow(cx);
            // Also when the platform is off by now. But not when only the credential
            // store does not open: the account may be back in a moment.
            if is_gone {
                Pictures::delete(cx, platform);
            }
        });
    })
    .detach();
}

/// What a job works with. All of it waits.
struct Desk {
    platform: Platform,
    adapter: Arc<dyn Adapter>,
    vault: Arc<dyn Vault>,
    stop: Stop,
}

impl Desk {
    /// The credential store can ask the user first, so that takes as long as they do.
    fn restore(&self) -> Outcome {
        match self.vault.load(self.platform) {
            Ok(Some(_)) if self.stop.is_stopped() => NOT_ASKED,
            Ok(Some(session)) => self.check(Held {
                session,
                saved: true,
                is_there: true,
            }),
            Ok(None) => (Standing::SignedOut, None),
            Err(VaultClosed) => (Standing::SignedOut, Some(Trouble::CannotRead)),
        }
    }

    /// The one VRX has itself counts first, now that the credential store may open again.
    /// Nothing is saved before the platform says whose it is, or takes a code that only
    /// they can have.
    fn sign_in_from_elsewhere(&self, folders: Option<Folders>) -> Outcome {
        let own = self.restore();
        if own != (Standing::SignedOut, None) {
            return own;
        }
        let not = |trouble| (Standing::SignedOut, Some(trouble));
        let elsewhere = self.adapter.elsewhere().zip(folders);
        let found = elsewhere.map_or(Err(NotFound::Nothing), |(it, folders)| (it.find)(&folders));
        let found = match found {
            Ok(_) if self.stop.is_stopped() => return NOT_ASKED,
            Ok(found) => found,
            Err(why) => return not(Trouble::NotElsewhere(why)),
        };
        match self.adapter.sign_in_with(&found, &self.stop) {
            Ok(Step::SignedIn(session)) => self.keep(session, false),
            Ok(Step::NeedsCode(waiting)) => (needs_code(waiting, None), None),
            Err(Problem::Stopped) => NOT_ASKED,
            Err(Problem::Ended) => not(Trouble::EndedElsewhere),
            Err(problem) => not(Trouble::With(problem)),
        }
    }

    fn check(&self, held: Held) -> Outcome {
        match self.adapter.check(&held.session, &self.stop) {
            Ok(Step::SignedIn(session)) if held.saved && session == held.session => {
                (Standing::SignedIn(held), None)
            }
            // The platform gave a new key, or the user has a new name.
            Ok(Step::SignedIn(session)) => self.keep(session, held.is_there),
            Ok(Step::NeedsCode(waiting)) => (needs_code(waiting, Some(held)), None),
            Err(Problem::Ended) => {
                // If it stays, the platform says the same thing next time.
                self.vault.forget(self.platform).ok();
                (Standing::SignedOut, Some(Trouble::With(Problem::Ended)))
            }
            Err(Problem::Stopped) => {
                // No code works twice, so the key that came for one waits until then.
                if !held.saved {
                    self.save(held.session, held.is_there);
                }
                NOT_ASKED
            }
            Err(problem) => {
                // The next VRX can ask again, if this one closes before.
                let held = if held.saved {
                    held
                } else {
                    self.save(held.session, held.is_there)
                };
                let standing = Standing::Unreachable { held, busy: false };
                (standing, Some(Trouble::With(problem)))
            }
        }
    }

    /// Asks about a sign-in that worked until now. Only a clear no ends it.
    /// Without any answer it goes on, and the trouble says that nobody knows.
    fn confirm(&self, held: Held) -> Outcome {
        match self.check(held) {
            (Standing::Unreachable { held, .. }, why) => (Standing::SignedIn(held), why),
            outcome => outcome,
        }
    }

    fn enter_code(&self, waiting: Waiting, held: Option<Held>, code: &str) -> Outcome {
        let key = match self.adapter.enter_code(&waiting, code, &self.stop) {
            Ok(key) => key,
            Err(Problem::Stopped) => return NOT_ASKED,
            Err(problem) => return (needs_code(waiting, held), Some(Trouble::With(problem))),
        };
        // The platform only said that the code was right, not whose it was.
        let is_there = held.as_ref().is_some_and(|held| held.is_there);
        let account = held.map(|held| held.session.account).unwrap_or_default();
        let (standing, trouble) = self.check(Held {
            session: Session { account, key },
            saved: false,
            is_there,
        });
        // It wants another one, so this one did not count.
        let wants_another = matches!(standing, Standing::NeedsCode { .. });
        let did_not_count = wants_another.then_some(Trouble::With(Problem::WrongCode));
        (standing, trouble.or(did_not_count))
    }

    /// `was_there` says whether the credential store has an earlier one, which stays when it
    /// does not take this one.
    fn save(&self, session: Session, was_there: bool) -> Held {
        let saved = self.vault.save(self.platform, &session).is_ok();
        Held {
            session,
            saved,
            is_there: saved || was_there,
        }
    }

    /// Signed in, and saved for the next time VRX opens.
    fn keep(&self, session: Session, was_there: bool) -> Outcome {
        let held = self.save(session, was_there);
        let trouble = (!held.saved).then_some(Trouble::CannotSave);
        (Standing::SignedIn(held), trouble)
    }

    /// Whoever is saved stays signed in until the credential store forgets them,
    /// or VRX would sign them in again the next time it opens.
    fn sign_out(&self, before: Standing) -> Outcome {
        let is_there = match &before {
            Standing::SignedIn(held)
            | Standing::Unreachable { held, .. }
            | Standing::NeedsCode {
                held: Some(held), ..
            } => held.is_there,
            Standing::NeedsCode { held: None, .. }
            | Standing::Checking
            | Standing::SignedOut
            | Standing::SigningIn
            | Standing::SigningOut => return (Standing::SignedOut, None),
        };
        match self.vault.forget(self.platform) {
            Ok(()) => (Standing::SignedOut, None),
            Err(VaultClosed) if is_there => (before, Some(Trouble::CannotForget)),
            Err(VaultClosed) => (Standing::SignedOut, Some(Trouble::CannotRead)),
        }
    }
}

#[cfg(test)]
mod tests {
    use vrx_platforms::{Account, CodeFrom};

    use super::*;
    use crate::{
        pretend::{self, GOES_AWAY, NEEDS_CODE, Pretend},
        sample::Sample,
    };

    /// A credential store that is locked, or not there at all.
    pub struct Locked;

    impl Vault for Locked {
        fn load(&self, _: Platform) -> Result<Option<Session>, VaultClosed> {
            Err(VaultClosed)
        }

        fn save(&self, _: Platform, _: &Session) -> Result<(), VaultClosed> {
            Err(VaultClosed)
        }

        fn forget(&self, _: Platform) -> Result<(), VaultClosed> {
            Err(VaultClosed)
        }
    }

    fn desk(vault: Arc<dyn Vault>) -> Desk {
        let platform = Platform::ALL[0];
        Desk {
            platform,
            adapter: Arc::new(Pretend::new(
                platform,
                Arc::<Sample>::default(),
                pretend::Asked::default(),
            )),
            vault,
            stop: Stop::default(),
        }
    }

    fn waiting() -> Waiting {
        Waiting {
            code_from: CodeFrom::App,
            key: Secret::new("mica"),
        }
    }

    #[test]
    fn without_a_credential_store_a_sign_in_can_still_end() {
        let desk = desk(Arc::new(Locked));
        let (standing, trouble) = desk.keep(pretend::session("mica", "key"), false);
        assert_eq!(trouble, Some(Trouble::CannotSave));
        let after = desk.sign_out(standing);
        assert_eq!(after, (Standing::SignedOut, Some(Trouble::CannotRead)));
    }

    /// The credential store was locked when VRX opened, so it seemed as if nobody was in.
    #[test]
    fn a_sign_in_from_elsewhere_never_replaces_the_one_vrx_has() {
        let vault = Arc::new(MemoryVault::default());
        let own = pretend::session(pretend::SOMEONE, "key");
        let first = desk(vault.clone());
        vault.save(first.platform, &own).unwrap();
        let (standing, trouble) = first.sign_in_from_elsewhere(None);
        assert_eq!(trouble, None);
        let Standing::SignedIn(held) = standing else {
            panic!("not signed in but {standing:?}");
        };
        assert_eq!(held.session.key, own.key);
        let locked = desk(Arc::new(Locked)).sign_in_from_elsewhere(None);
        assert_eq!(locked, (Standing::SignedOut, Some(Trouble::CannotRead)));
    }

    #[test]
    fn what_is_saved_stays_until_it_is_forgotten() {
        let desk = desk(Arc::new(Locked));
        let signed_in = Standing::SignedIn(Held {
            session: pretend::session("mica", "key"),
            saved: true,
            is_there: true,
        });
        let after = desk.sign_out(signed_in.clone());
        assert_eq!(after, (signed_in, Some(Trouble::CannotForget)));
    }

    /// Now it is clear whose sign-in it is, and the credential store does not take that. The one
    /// from before is still there, and would sign them in again.
    #[test]
    fn an_earlier_sign_in_counts_as_saved() {
        struct Full(Session);

        impl Vault for Full {
            fn load(&self, _: Platform) -> Result<Option<Session>, VaultClosed> {
                Ok(Some(self.0.clone()))
            }

            fn save(&self, _: Platform, _: &Session) -> Result<(), VaultClosed> {
                Err(VaultClosed)
            }

            fn forget(&self, _: Platform) -> Result<(), VaultClosed> {
                Err(VaultClosed)
            }
        }

        let of_nobody_yet = Session {
            account: Account::default(),
            ..pretend::session(pretend::SOMEONE, "key")
        };
        let desk = desk(Arc::new(Full(of_nobody_yet)));
        let (standing, trouble) = desk.restore();
        assert_eq!(trouble, Some(Trouble::CannotSave));
        let after = desk.sign_out(standing.clone());
        assert_eq!(after, (standing, Some(Trouble::CannotForget)));
    }

    /// The code would not work a second time, so its key must not get lost.
    #[test]
    fn a_right_code_counts_even_if_the_platform_goes_away_then() {
        let vault = Arc::new(MemoryVault::default());
        let desk = desk(vault.clone());
        let (standing, trouble) = desk.enter_code(waiting(), None, GOES_AWAY);
        assert_eq!(trouble, Some(Trouble::With(Problem::Offline)));
        let Standing::Unreachable { held, .. } = standing else {
            panic!("not unreachable but {standing:?}");
        };
        assert_eq!(vault.load(desk.platform), Ok(Some(held.session.clone())));
        let mut last = (Standing::SignedOut, None);
        for _ in 0..pretend::TIMES_AWAY {
            last = desk.check(held.clone());
        }
        let (Standing::SignedIn(held), None) = last else {
            panic!("not signed in but {last:?}");
        };
        assert_eq!(held.session.account.name, pretend::SOMEONE);
        assert_eq!(vault.load(desk.platform), Ok(Some(held.session)));
    }

    #[test]
    fn no_answer_does_not_end_a_sign_in_that_worked() {
        let desk = desk(Arc::new(MemoryVault::default()));
        let held = |key: &str| Held {
            session: pretend::session("mica", key),
            saved: true,
            is_there: true,
        };
        let away = held(GOES_AWAY);
        assert!(matches!(
            desk.check(away.clone()).0,
            Standing::Unreachable { .. }
        ));
        let after = desk.confirm(away.clone());
        let why = Some(Trouble::With(Problem::Offline));
        assert_eq!(after, (Standing::SignedIn(away), why));
    }

    /// The user turned it off while a question about their sign-in waited in line.
    #[test]
    fn a_platform_that_is_off_is_not_asked_and_no_sign_in_gets_lost() {
        let vault = Arc::new(MemoryVault::default());
        let desk = desk(vault.clone());
        let held = |saved| Held {
            session: pretend::session("mica", "key"),
            saved,
            is_there: saved,
        };
        desk.stop.now();
        assert_eq!(desk.check(held(true)), NOT_ASKED);
        assert_eq!(desk.confirm(held(true)), NOT_ASKED);
        assert_eq!(desk.enter_code(waiting(), None, "123456"), NOT_ASKED);
        assert_eq!(vault.load(desk.platform), Ok(None));
        // Right after a code was right, its key is nowhere else.
        assert_eq!(desk.check(held(false)), NOT_ASKED);
        assert_eq!(vault.load(desk.platform), Ok(Some(held(false).session)));
    }

    #[test]
    fn a_platform_that_wants_another_code_did_not_take_this_one() {
        let desk = desk(Arc::new(MemoryVault::default()));
        let (standing, trouble) = desk.enter_code(waiting(), None, NEEDS_CODE);
        assert!(matches!(standing, Standing::NeedsCode { busy: false, .. }));
        assert_eq!(trouble, Some(Trouble::With(Problem::WrongCode)));
    }
}
