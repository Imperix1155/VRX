//! What the user tells a platform to do: put an avatar on, ask somebody to be a
//! friend, change their own profile. Each press sends it once.

use std::collections::{BTreeMap, BTreeSet};

use gpui::App;
use vrx_core::{Avatar, FavoriteChange, FavoriteKind, InboxItem, MyChanges, Platform, Rating};
use vrx_platforms::{Adapter, Caller, News, Problem, Regrouped, Saved, Urgency};
use vrx_ui::{
    Ui,
    labels::{Words, fill, words},
};

use crate::{
    asks::{Asks, Question},
    data::{Data, Key},
    favorites,
    link::{self, Links, away},
    store::Store,
    words::{NOW_FRIENDS, REQUEST_SENT, UNSURE},
};

const WORN: Words = words("You are now wearing {}", "{}に着替えました");
const NOT_WORN: Words = words(
    "Couldn’t switch to {}. Try again in a moment.",
    "{}に着替えられませんでした。少し待ってからもう一度お試しください。",
);
const DECLINED: Words = words(
    "Declined {}’s friend request.",
    "{}のフレンドリクエストを拒否しました。",
);
const NOT_ANSWERED: Words = words(
    "Couldn’t answer {}. It may already be answered.",
    "{}さんに返事できませんでした。すでに返事済みかもしれません。",
);
const NOT_TAKEN: Words = words(
    "{} didn’t take this change. Try again in a moment.",
    "{} がこの変更を受け付けませんでした。少ししてからもう一度お試しください。",
);
const HOME_SET: Words = words(
    "Done. {} will start you here next time.",
    "完了しました。次回 {} はここから始まります。",
);
const HOME_NOT_SET: Words = words(
    "{} didn’t change your home world. Try again.",
    "{} でホームワールドを変更できませんでした。もう一度お試しください。",
);
const NOT_RATED: Words = words(
    "{} didn’t save your rating. Try again.",
    "{} で評価を保存できませんでした。もう一度お試しください。",
);
const NOT_FAVORITE: Words = words(
    "{} didn’t save this favorite. Try again.",
    "{} でお気に入りを保存できませんでした。もう一度お試しください。",
);
const PROFILE_NOT_SAVED: Words = words(
    "Couldn’t save to {}. Check your connection and try again.",
    "{} に保存できませんでした。接続を確認して、もう一度お試しください。",
);

/// What the user can end with somebody, or take back. VRX asks before each.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Parting {
    Unfriend,
    Block,
    Unblock,
}

impl Parting {
    const fn done(self) -> Words {
        match self {
            Self::Unfriend => words("Unfriended on {}.", "{} でフレンドを解除しました。"),
            Self::Block => words("Blocked on {}.", "{} でブロックしました。"),
            Self::Unblock => words("Unblocked on {}.", "{} でブロックを解除しました。"),
        }
    }
}

/// Why a change did not happen. `otherwise` is said when the platform gave no reason
/// that the user can do something about. `{}` is the platform.
const fn why_not(problem: Problem, otherwise: Words) -> Words {
    match problem {
        Problem::Ended => words(
            "You’re signed out of {}. Sign in again, then try once more.",
            "{} からサインアウトしています。もう一度サインインしてからお試しください。",
        ),
        Problem::TooManyRequests => words(
            "{} asked VRX to slow down. Try again in a minute.",
            "{} から間隔をあけるよう求められました。1分ほどしてからもう一度お試しください。",
        ),
        Problem::Offline | Problem::ServiceDown => words(
            "Couldn’t reach {}. Try again.",
            "{} に接続できませんでした。もう一度お試しください。",
        ),
        Problem::Unsure => UNSURE,
        Problem::WrongDetails
        | Problem::WrongCode
        | Problem::Unexpected
        | Problem::Refused
        | Problem::Stopped => otherwise,
    }
}

/// The same for the user's own profile, whose popup stays open.
pub fn why_not_saved(problem: Problem, platform: Platform, ui: &Ui) -> String {
    let words = why_not(problem, PROFILE_NOT_SAVED);
    fill(ui.say(words), platform.info().name)
}

/// Something that is under way, by what it is about.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Doing {
    Wear(Key),
    Answer(Key),
    /// Anything with this person.
    With(Key),
    SetHome(Key),
    Rate(Key),
    /// Putting this friend or world into a group of favorites, or taking it out.
    Favorite(Key),
    /// The note about this friend goes to the user's account.
    Note(Key),
    ChangeMe(Platform),
}

impl Doing {
    fn platform(&self) -> Option<Platform> {
        match self {
            Self::Wear(key)
            | Self::Answer(key)
            | Self::With(key)
            | Self::SetHome(key)
            | Self::Rate(key)
            | Self::Favorite(key)
            | Self::Note(key) => Some(key.split()?.0),
            Self::ChangeMe(platform) => Some(*platform),
        }
    }
}

/// What the user did to have somebody as a friend.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Befriended {
    /// They got a friend request.
    Asked,
    /// They sent one, and the user said yes.
    Accepted,
}

struct Soon {
    how: Befriended,
    /// The platform took it. Until then it is on its way.
    is_sure: bool,
}

#[derive(Default)]
pub struct Acts {
    under_way: BTreeSet<Doing>,
    /// Who may be a friend soon. Since the user signed in, and until the platform says
    /// that they are one.
    befriended: BTreeMap<Key, Soon>,
    /// The worlds that the user made their home since they signed in. No platform is
    /// asked which one it is.
    homes: BTreeMap<Platform, Key>,
}

impl Acts {
    fn is_on_it(&self, doing: &Doing) -> bool {
        self.under_way.contains(doing)
    }

    /// An avatar is being put on at this platform.
    pub fn is_changing(&self, platform: Platform) -> bool {
        let wears = |doing: &Doing| matches!(doing, Doing::Wear(key) if key.is_on(platform));
        self.under_way.iter().any(wears)
    }

    pub fn is_answering(&self, item: &InboxItem) -> bool {
        self.is_on_it(&Doing::Answer(Key::new(item.platform, &item.id)))
    }

    /// Something about this person is on its way.
    pub fn is_busy_with(&self, who: &Key) -> bool {
        let is_unsure = self.befriended.get(who).is_some_and(|soon| !soon.is_sure);
        is_unsure || self.is_on_it(&Doing::With(who.clone()))
    }

    /// Whether this person needs no friend request anymore.
    pub fn befriended(&self, who: &Key) -> Option<Befriended> {
        let soon = self.befriended.get(who).filter(|soon| soon.is_sure);
        soon.map(|soon| soon.how)
    }

    /// The platform can say that they are friends now, or not anymore, before it says
    /// how the request went. Then that is over already, and the user can have begun
    /// something else with them.
    fn hear_of(&mut self, who: &Key, how: Befriended, worked: bool) {
        let soon = self.befriended.get_mut(who);
        let Some(soon) = soon.filter(|soon| soon.how == how) else {
            return;
        };
        soon.is_sure = worked;
        if !worked {
            self.befriended.remove(who);
        }
    }

    /// Forgets that for everyone who is a friend now. When that ends, they can be
    /// asked again.
    pub fn meet(&mut self, data: &Data) {
        self.befriended.retain(|who, _| data.friend(who).is_none());
    }

    /// Somebody is no friend anymore.
    pub fn lose(&mut self, who: &Key) {
        self.befriended.remove(who);
    }

    pub fn is_setting_home(&self, world: &Key) -> bool {
        self.is_on_it(&Doing::SetHome(world.clone()))
    }

    /// Whether the user made this world their home.
    pub fn is_home(&self, world: &Key) -> bool {
        self.homes.values().any(|home| home == world)
    }

    pub fn is_rating(&self, world: &Key) -> bool {
        self.is_on_it(&Doing::Rate(world.clone()))
    }

    /// This friend or world is on its way into a group of favorites, or out of it.
    pub fn is_moving(&self, what: &Key) -> bool {
        self.is_on_it(&Doing::Favorite(what.clone()))
    }

    /// The note about this friend is on its way to the user's account.
    pub fn is_noting(&self, who: &Key) -> bool {
        self.is_on_it(&Doing::Note(who.clone()))
    }

    /// The user's own profile on this platform is being saved.
    pub fn is_saving(&self, platform: Platform) -> bool {
        self.is_on_it(&Doing::ChangeMe(platform))
    }

    /// Sends something once, unless the same is under way already. Gives back whether it
    /// goes out.
    fn send<T: Send + Sync + 'static>(
        cx: &mut App,
        doing: Doing,
        job: impl FnOnce(&dyn Adapter, &Caller) -> Result<T, Problem> + Send + 'static,
        then: impl FnOnce(&mut App, Result<T, Problem>) + 'static,
    ) -> bool {
        let Some(platform) = doing.platform() else {
            return false;
        };
        if Store::of(cx).acts.is_on_it(&doing) {
            return false;
        }
        let done = doing.clone();
        let is_sent = act(cx, platform, job, move |cx, outcome| {
            cx.global_mut::<Store>().acts.under_way.remove(&done);
            cx.refresh_windows();
            then(cx, outcome);
        });
        if is_sent {
            Store::change(cx, |store| {
                store.acts.under_way.insert(doing);
            });
        }
        is_sent
    }

    /// The same for what makes this person a friend.
    fn send_to_befriend(
        cx: &mut App,
        doing: Doing,
        (who, how): (Key, Befriended),
        job: impl FnOnce(&dyn Adapter, &Caller) -> Result<(), Problem> + Send + 'static,
        then: impl FnOnce(&mut App, Result<(), Problem>) + 'static,
    ) {
        let whom = who.clone();
        let is_sent = Self::send(cx, doing, job, move |cx, outcome| {
            let acts = &mut cx.global_mut::<Store>().acts;
            acts.hear_of(&whom, how, outcome.is_ok());
            then(cx, outcome);
        });
        if is_sent {
            Store::change(cx, |store| {
                let is_sure = false;
                store.acts.befriended.insert(who, Soon { how, is_sure });
            });
        }
    }

    pub fn wear(cx: &mut App, avatar: Avatar) {
        let platform = avatar.platform;
        if Store::of(cx).acts.is_changing(platform) {
            return;
        }
        let (doing, id) = (
            Doing::Wear(Key::new(platform, &avatar.id)),
            avatar.id.clone(),
        );
        let wears = move |of: &dyn Adapter, by: &Caller| of.wear(by, &id);
        Self::send(cx, doing, wears, move |cx, outcome| {
            let ui = cx.global::<Ui>();
            let words = match outcome {
                Ok(()) => fill(ui.say(WORN), &avatar.name),
                Err(Problem::Unsure) => fill(ui.say(UNSURE), platform.info().name),
                Err(_) => fill(ui.say(NOT_WORN), &avatar.name),
            };
            let now = cx.background_executor().now();
            match outcome {
                Ok(()) => {
                    let store = cx.global_mut::<Store>();
                    store.data.worn.insert(platform, avatar);
                    store.asks.knows(platform, &Question::Worn, now);
                }
                Err(problem) => doubts(cx, platform, problem, [Question::Worn]),
            }
            Store::say(cx, words);
            Asks::look_after(cx);
        });
    }

    /// Accepts or declines a friend request.
    pub fn answer(cx: &mut App, item: InboxItem, accept: bool) {
        let doing = Doing::Answer(Key::new(item.platform, &item.id));
        let request = item.clone();
        let answers = move |of: &dyn Adapter, by: &Caller| of.answer(by, &request, accept);
        let who = Key::new(item.platform, &item.from_id);
        let whom = who.clone();
        let then = move |cx: &mut App, outcome: Result<(), Problem>| {
            if outcome.is_ok() {
                let now = cx.background_executor().now();
                cx.global_mut::<Store>().data.answered(&item, now);
            }
            // That can be over before the platform says that it worked.
            let is_friend = Store::of(cx).data.friend(&whom).is_some();
            if accept && outcome.is_ok() && !is_friend {
                let links = &mut cx.global_mut::<Store>().links;
                links.awaits_friend(item.platform, &item.from_id);
            }
            let ui = cx.global::<Ui>();
            let store = Store::of(cx);
            let is_soon = store.acts.befriended(&whom) == Some(Befriended::Accepted);
            let words = match outcome {
                Ok(()) if !accept => DECLINED,
                Ok(()) if is_friend || is_soon => NOW_FRIENDS,
                Ok(()) => return,
                Err(
                    problem @ (Problem::Unsure
                    | Problem::Ended
                    | Problem::TooManyRequests
                    | Problem::Offline
                    | Problem::ServiceDown),
                ) => return say(cx, why_not(problem, NOT_ANSWERED), item.platform),
                Err(
                    Problem::WrongDetails
                    | Problem::WrongCode
                    | Problem::Unexpected
                    | Problem::Refused
                    | Problem::Stopped,
                ) => NOT_ANSWERED,
            };
            let name = crate::words::sender(ui, store, &item);
            Store::say(cx, fill(ui.say(words), name));
        };
        if accept {
            Self::send_to_befriend(cx, doing, (who, Befriended::Accepted), answers, then);
        } else {
            Self::send(cx, doing, answers, then);
        }
    }

    /// Asks somebody to be a friend.
    pub fn befriend(cx: &mut App, who: Key) {
        let Some((platform, id)) = who.split() else {
            return;
        };
        let store = Store::of(cx);
        let is_friend = store.data.friend(&who).is_some();
        if store.is_me(&who) || is_friend || store.acts.befriended.contains_key(&who) {
            return;
        }
        let (id, about) = (id.to_owned(), Question::Profile(id.to_owned()));
        let asks = move |of: &dyn Adapter, by: &Caller| of.befriend(by, &id);
        let doing = Doing::With(who.clone());
        let soon = (who, Befriended::Asked);
        Self::send_to_befriend(cx, doing, soon, asks, move |cx, outcome| {
            let words = match outcome {
                Ok(()) => REQUEST_SENT,
                Err(problem) => {
                    doubts(cx, platform, problem, [about]);
                    why_not(problem, NOT_TAKEN)
                }
            };
            say(cx, words, platform);
        });
    }

    /// Unfriends, blocks or unblocks one person, after the user said yes to that.
    pub fn part(cx: &mut App, who: Key, how: Parting) {
        let Some((platform, id)) = who.split() else {
            return;
        };
        let store = Store::of(cx);
        let is_friend = store.data.friend(&who).is_some();
        if store.is_me(&who) || (how == Parting::Unfriend && !is_friend) {
            return;
        }
        let (id, gone) = (id.to_owned(), id.to_owned());
        let parts = move |of: &dyn Adapter, by: &Caller| match how {
            Parting::Unfriend => of.unfriend(by, &id),
            Parting::Block => of.block(by, &id, true),
            Parting::Unblock => of.block(by, &id, false),
        };
        Self::send(cx, Doing::With(who.clone()), parts, move |cx, outcome| {
            if let Err(problem) = outcome {
                let about = [Question::Blocked, Question::Profile(gone)];
                doubts(cx, platform, problem, about);
                if problem == Problem::Unsure && how == Parting::Unfriend {
                    // Only the list of friends says how that went, as soon as VRX may
                    // read it again.
                    link::hear(cx, platform, vec![News::OtherFriends]);
                }
                return say(cx, why_not(problem, NOT_TAKEN), platform);
            }
            match how {
                // The connection says the same in a moment, or does not work now.
                Parting::Unfriend => link::hear(cx, platform, vec![News::Removed(gone)]),
                Parting::Block | Parting::Unblock => {
                    let store = cx.global_mut::<Store>();
                    store.data.block(&who, how == Parting::Block);
                    store.asks.overtake(platform, &Question::Blocked);
                    store.asks.overtake(platform, &Question::Profile(gone));
                    Asks::look_after(cx);
                }
            }
            say(cx, how.done(), platform);
        });
    }

    /// Makes a world the one that the game starts in.
    pub fn set_home(cx: &mut App, world: &Key) {
        let Some((platform, id)) = world.split() else {
            return;
        };
        let id = id.to_owned();
        let sets = move |of: &dyn Adapter, by: &Caller| of.set_home(by, &id);
        let home = world.clone();
        let then = move |cx: &mut App, outcome| {
            let homes = &mut cx.global_mut::<Store>().acts.homes;
            let words = match outcome {
                Ok(()) => {
                    homes.insert(platform, home);
                    HOME_SET
                }
                Err(problem) => {
                    if problem == Problem::Unsure {
                        // It can be this one or the one before.
                        homes.remove(&platform);
                    }
                    why_not(problem, HOME_NOT_SET)
                }
            };
            say(cx, words, platform);
        };
        Self::send(cx, Doing::SetHome(world.clone()), sets, then);
    }

    /// Rates a world, or takes that back.
    pub fn rate(cx: &mut App, world: Key, rating: Option<Rating>) {
        let Some((platform, id)) = world.split() else {
            return;
        };
        let (id, about) = (id.to_owned(), Question::Rating(id.to_owned()));
        let rates = move |of: &dyn Adapter, by: &Caller| of.rate(by, &id, rating);
        Self::send(cx, Doing::Rate(world.clone()), rates, move |cx, outcome| {
            match outcome {
                // It says itself which rating the world has now.
                Ok(rating) => {
                    let store = cx.global_mut::<Store>();
                    store.data.ratings.insert(world, rating);
                    store.asks.overtake(platform, &about);
                    Asks::look_after(cx);
                }
                Err(problem) => {
                    doubts(cx, platform, problem, [about]);
                    say(cx, why_not(problem, NOT_RATED), platform);
                }
            }
        });
    }

    /// Puts a friend or a world into a group of favorites that the user has in the game,
    /// or takes it out.
    pub fn favorite(cx: &mut App, kind: FavoriteKind, what: Key, group: String, goes_in: bool) {
        let Some((platform, id)) = what.split() else {
            return;
        };
        let store = Store::of(cx);
        // The last one says what is in the groups.
        let about = favorites::questions(store, platform, kind).pop();
        let change = FavoriteChange {
            kind,
            id: id.to_owned(),
            group,
            goes_in,
            now: favorites::now(&store.data, kind, &what),
        };
        // On some platforms the list of friends says it, and not that answer.
        let is_listed = kind == FavoriteKind::Friend
            && (store.data.friend(&what)).is_some_and(|friend| friend.favorite_groups.is_some());
        let id = id.to_owned();
        let itself = match kind {
            FavoriteKind::Friend => Question::Profile(id.clone()),
            FavoriteKind::World => Question::World(id.clone()),
        };
        let adapter = store.accounts.adapter(platform);
        let reads = adapter.is_some_and(|adapter| adapter.reads_before_change());
        let now = cx.background_executor().now();
        if reads && store.asks.is_refused(platform, &itself, now) {
            return say(cx, NOT_FAVORITE, platform);
        }
        let changes = move |of: &dyn Adapter, by: &Caller| of.change_favorite(by, &change);
        let doing = Doing::Favorite(what.clone());
        Self::send(cx, doing, changes, move |cx, outcome| match outcome {
            Ok(Regrouped::Unread(problem)) => {
                let now = cx.background_executor().now();
                let asks = &mut cx.global_mut::<Store>().asks;
                asks.did_not_work(platform, &itself, problem, now);
                if problem == Problem::Ended {
                    Links::doubt(cx, platform);
                }
                say(cx, why_not(problem, NOT_FAVORITE), platform);
            }
            Ok(Regrouped::To(groups)) => {
                let Store {
                    data, links, asks, ..
                } = cx.global_mut::<Store>();
                favorites::put(data, kind, &what, groups);
                if is_listed {
                    links.regrouped(platform, &id);
                } else if let Some(about) = &about {
                    asks.overtake(platform, about);
                }
                Asks::look_after(cx);
            }
            Err(problem) => {
                if is_listed && problem == Problem::Unsure {
                    link::hear(cx, platform, vec![News::OtherFriends]);
                } else {
                    doubts(cx, platform, problem, about);
                }
                say(cx, why_not(problem, NOT_FAVORITE), platform);
            }
        });
    }

    /// Does what saving a note about this friend takes. `then` hears how that went.
    pub fn note<T: Send + Sync + 'static>(
        cx: &mut App,
        who: Key,
        saves: impl FnOnce(&dyn Adapter, &Caller) -> Result<T, Problem> + Send + 'static,
        then: impl FnOnce(&mut App, Result<T, Problem>) + 'static,
    ) {
        Self::send(cx, Doing::Note(who), saves, then);
    }

    /// Changes the user's own profile. `then` hears how that went.
    pub fn change_me(
        cx: &mut App,
        platform: Platform,
        changes: MyChanges,
        then: impl FnOnce(&mut App, Saved) + 'static,
    ) {
        let heard = Store::of(cx).links.heard(platform);
        let saves = move |of: &dyn Adapter, by: &Caller| {
            // It says itself which half of it worked.
            Ok(of.change_me(by, &changes))
        };
        Self::send(cx, Doing::ChangeMe(platform), saves, move |cx, outcome| {
            let saved = outcome.unwrap_or_else(Saved::not);
            let Store { data, links, .. } = cx.global_mut::<Store>();
            // The user can have changed it in the game since, and that is newer.
            let newer = links.mine_since(platform, heard);
            if let Some(before) = data.me.remove(&platform) {
                let now = MyChanges {
                    status: newer.or(saved.done.status),
                    ..saved.done.clone()
                };
                data.me.insert(platform, before.with(&now));
            }
            if let Some(status) = saved.done.status.filter(|_| newer.is_none()) {
                // Alerts go by it, and not every platform says it again.
                link::hear(cx, platform, vec![News::Mine(status)]);
            }
            if let Some(problem) = saved.problem {
                doubts(cx, platform, problem, [Question::Me]);
                if problem == Problem::Ended {
                    Links::doubt(cx, platform);
                }
            }
            then(cx, saved);
        });
    }

    /// Forgets what is under way on a platform. It still happens there, but
    /// nobody is told.
    pub fn forget(&mut self, platform: Platform) {
        self.under_way
            .retain(|doing| doing.platform() != Some(platform));
        self.befriended.retain(|who, _| !who.is_on(platform));
        self.homes.remove(&platform);
    }
}

/// When a change may have happened or not, VRX does not know anymore how this is. It
/// asks when that comes on screen the next time.
fn doubts(
    cx: &mut App,
    platform: Platform,
    problem: Problem,
    about: impl IntoIterator<Item = Question>,
) {
    if problem != Problem::Unsure {
        return;
    }
    let asks = &mut cx.global_mut::<Store>().asks;
    for question in about {
        asks.is_old_next_time(platform, &question);
    }
}

/// `{}` in `words` is the platform.
fn say(cx: &mut App, words: Words, platform: Platform) {
    let words = fill(cx.global::<Ui>().say(words), platform.info().name);
    Store::say(cx, words);
}

/// Sends something once, as whoever is signed in. `then` only hears of it if they
/// have been all along: after signing out and in again, all of it begins anew. Gives
/// back whether there is anyone.
pub fn act<T: Send + Sync + 'static>(
    cx: &mut App,
    platform: Platform,
    job: impl FnOnce(&dyn Adapter, &Caller) -> Result<T, Problem> + Send + 'static,
    then: impl FnOnce(&mut App, Result<T, Problem>) + 'static,
) -> bool {
    let Some((adapter, by)) = Store::of(cx).links.caller(platform, Urgency::Now) else {
        return false;
    };
    let stop = by.stop.clone();
    let outcome = away(cx, move || job(&*adapter, &by));
    cx.spawn(async move |cx| {
        let outcome = outcome.await;
        cx.update(|cx| {
            if stop.is_stopped() {
                return;
            }
            if outcome.as_ref().err() == Some(&Problem::Ended) {
                Links::doubt(cx, platform);
            }
            then(cx, outcome);
        });
    })
    .detach();
    true
}

#[cfg(test)]
mod tests {
    use gpui::TestAppContext;
    use vrx_core::{Friend, MyProfile, MyStatus, Presence, Request, Secret, UserStatus};

    use super::*;
    use crate::{
        accounts::Accounts,
        pretend,
        start::{set_up_sample, tests::Vrx},
    };

    const PLATFORM: Platform = Platform::ALL[0];

    /// Someone who is signed in with this key, and what VRX asks from now on.
    fn vrx(key: &str) -> (Vrx, pretend::Asked) {
        let cx = TestAppContext::single();
        let (asked, _) = cx.update(|cx| set_up_sample(cx, false)).unwrap();
        cx.run_until_parked();
        cx.update(|cx| Accounts::sign_in(cx, PLATFORM, "Mica".into(), Secret::new(key)));
        cx.run_until_parked();
        asked.take();
        (Vrx(cx), asked)
    }

    fn said(cx: &TestAppContext) -> String {
        cx.run_until_parked();
        let said = cx.read(|cx| {
            Store::of(cx)
                .said
                .as_ref()
                .map(|said| said.words.to_string())
        });
        said.unwrap_or_default()
    }

    fn somebody(cx: &TestAppContext) -> Key {
        cx.read(|cx| {
            let mut friends = Store::of(cx).data.friends().keys();
            friends.find(|key| key.is_on(PLATFORM)).cloned().unwrap()
        })
    }

    /// The new sign-in can be the same one again.
    #[test]
    fn what_was_sent_before_signing_out_says_nothing_after() {
        let (cx, _) = vrx("key");
        let (say, heard) = async_channel::unbounded();
        let sends = |cx: &mut App| {
            let say = say.clone();
            let then = move |_: &mut App, outcome| say.try_send(outcome).unwrap();
            assert!(act(cx, PLATFORM, |_, _| Ok(()), then));
        };
        cx.update(|cx| {
            sends(cx);
            cx.global_mut::<Store>().links.pause(PLATFORM);
            Links::follow(cx);
        });
        cx.run_until_parked();
        assert!(heard.try_recv().is_err());
        cx.update(sends);
        cx.run_until_parked();
        assert_eq!(heard.try_recv(), Ok(Ok(())));
    }

    /// It may have worked, so VRX says neither that it did nor that it did not. It looks
    /// again, and never sends it twice.
    #[test]
    fn a_change_that_nobody_confirms_is_looked_at_again() {
        let (cx, asked) = vrx(pretend::VAGUE);
        let friend = somebody(&cx);
        let unsure = "didn’t confirm this";
        cx.update(|cx| Acts::part(cx, friend.clone(), Parting::Unfriend));
        assert!(said(&cx).contains(unsure));
        assert_eq!(asked.take().get("unfriend"), Some(&1));
        assert!(cx.read(|cx| Store::of(cx).data.friend(&friend).is_some()));
        cx.executor()
            .advance_clock(std::time::Duration::from_secs(120));
        cx.run_until_parked();
        assert_eq!(asked.take().get("friends"), Some(&1));

        let stranger = Key::new(PLATFORM, "somebody");
        cx.update(|cx| Acts::befriend(cx, stranger.clone()));
        assert!(said(&cx).contains(unsure));
        assert_eq!(cx.read(|cx| Store::of(cx).acts.befriended(&stranger)), None);
        cx.update(|cx| Acts::rate(cx, stranger.clone(), Some(Rating::Like)));
        assert!(said(&cx).contains(unsure));
        assert!(cx.read(|cx| Store::of(cx).data.ratings.is_empty()));
    }

    /// A friend request that waits.
    fn friend_request(cx: &TestAppContext) -> InboxItem {
        cx.read(|cx| {
            let mut inbox = Store::of(cx).data.inbox.iter();
            let is_one =
                |item: &&InboxItem| item.platform == PLATFORM && item.what == Request::Friend;
            inbox.find(is_one).cloned().unwrap()
        })
    }

    /// Without a connection nobody knows whether a request is answered already.
    #[test]
    fn why_a_request_is_not_answered_is_said() {
        let request = friend_request(&vrx("key").0);
        for (key, why) in [
            (pretend::SILENT, "Couldn’t reach"),
            (pretend::VAGUE, "didn’t confirm this"),
        ] {
            let (cx, _) = vrx(key);
            cx.update(|cx| Acts::answer(cx, request.clone(), false));
            cx.run_until_parked();
            assert!(said(&cx).contains(why), "{key}: {}", said(&cx));
        }
    }

    /// From the moment VRX knows of it until that ends, they are not asked again.
    #[test]
    fn whoever_is_a_friend_soon_is_not_asked() {
        let (cx, asked) = vrx("key");
        let item = friend_request(&cx);
        let who = Key::new(PLATFORM, &item.from_id);
        let how = || cx.read(|cx| Store::of(cx).acts.befriended(&who));
        let befriends = || {
            cx.update(|cx| Acts::befriend(cx, who.clone()));
            cx.run_until_parked();
            asked.take().get("befriend").copied().unwrap_or_default()
        };
        cx.update(|cx| Acts::answer(cx, item.clone(), true));
        cx.run_until_parked();
        assert_eq!((how(), befriends()), (Some(Befriended::Accepted), 0));
        let hears = |news| {
            cx.update(|cx| link::hear(cx, PLATFORM, vec![news]));
            cx.run_until_parked();
        };
        let friend = || {
            Friend::new(
                PLATFORM,
                item.from_id.clone(),
                "Mica".into(),
                Presence::Active,
            )
        };
        hears(News::Added(friend()));
        assert_eq!((how(), befriends()), (None, 0));
        hears(News::Removed(item.from_id.clone()));
        assert_eq!((befriends(), how()), (1, Some(Befriended::Asked)));
        // Even if VRX only hears that this is over.
        hears(News::Removed(item.from_id.clone()));
        assert_eq!(befriends(), 1);
    }

    /// The connection can be faster than the answer. What it said counts, and nobody is
    /// asked a second time meanwhile.
    #[test]
    fn what_the_connection_says_first_counts() {
        let (cx, asked) = vrx("key");
        let item = friend_request(&cx);
        let who = Key::new(PLATFORM, &item.from_id);
        let friend = Friend::new(
            PLATFORM,
            item.from_id.clone(),
            "Mica".into(),
            Presence::Active,
        );
        cx.update(|cx| {
            Acts::answer(cx, item.clone(), true);
            let now = cx.background_executor().now();
            cx.global_mut::<Store>().data.answered(&item, now);
            assert!(Store::of(cx).acts.is_busy_with(&who));
            Acts::befriend(cx, who.clone());
            // All of this before the answer.
            link::hear(cx, PLATFORM, vec![News::Added(friend)]);
            link::hear(cx, PLATFORM, vec![News::Removed(item.from_id.clone())]);
        });
        assert_eq!(said(&cx), "", "nobody is a friend now");
        let sent = asked.take();
        assert_eq!((sent.get("answer"), sent.get("befriend")), (Some(&1), None));
        assert_eq!(cx.read(|cx| Store::of(cx).acts.befriended(&who)), None);
        cx.update(|cx| {
            assert!(!Store::of(cx).acts.is_busy_with(&who));
            Acts::befriend(cx, who.clone());
        });
        cx.run_until_parked();
        assert_eq!(asked.take().get("befriend"), Some(&1));
    }

    /// The user can ask them anew before the platform says how accepting went.
    #[test]
    fn an_earlier_answer_says_nothing_about_a_new_request() {
        let mut acts = Acts::default();
        let who = Key::new(PLATFORM, "somebody");
        let soon = |how| Soon {
            how,
            is_sure: false,
        };
        for worked in [true, false] {
            acts.befriended.insert(who.clone(), soon(Befriended::Asked));
            acts.hear_of(&who, Befriended::Accepted, worked);
            assert!(acts.is_busy_with(&who), "{worked}");
        }
        acts.hear_of(&who, Befriended::Asked, true);
        assert_eq!(acts.befriended(&who), Some(Befriended::Asked));
    }

    /// Alerts are quiet from that moment, not from the next time the platform says it.
    #[test]
    fn a_new_status_counts_at_once() {
        let (cx, _) = vrx("key");
        let mine = || cx.read(|cx| Store::of(cx).links.my_statuses().collect::<Vec<_>>());
        // The second time only a half of it works.
        for (status, pronouns) in [
            (UserStatus::Busy, None),
            (UserStatus::Online, Some(pretend::HALF.to_owned())),
        ] {
            let changes = MyChanges {
                status: Some(status),
                pronouns,
                about: Some("Hi!".into()),
                ..MyChanges::default()
            };
            cx.update(|cx| Acts::change_me(cx, PLATFORM, changes, |_, _| {}));
            cx.run_until_parked();
            assert_eq!(mine(), [status]);
        }
    }

    /// The user can change it in the game while VRX waits for its answer.
    #[test]
    fn a_status_that_the_connection_says_meanwhile_is_newer() {
        let (cx, _) = vrx("key");
        cx.update(|cx| {
            let changes = MyChanges {
                status: Some(UserStatus::Online),
                ..MyChanges::default()
            };
            let before = MyProfile {
                status: Some(MyStatus::default()),
                ..MyProfile::default()
            };
            let me = &mut cx.global_mut::<Store>().data.me;
            me.insert(PLATFORM, before);
            Acts::change_me(cx, PLATFORM, changes, |_, _| {});
            for status in [UserStatus::Online, UserStatus::Busy] {
                link::hear(cx, PLATFORM, vec![News::Mine(status)]);
            }
        });
        cx.run_until_parked();
        cx.read(|cx| {
            let store = Store::of(cx);
            let mine: Vec<_> = store.links.my_statuses().collect();
            assert_eq!(mine, [UserStatus::Busy]);
            let me = store.data.me[&PLATFORM].status.clone().unwrap();
            assert_eq!(me.is, Some(UserStatus::Busy));
        });
    }

    /// Where a change begins with reading somebody's profile, a no to that one counts.
    #[test]
    fn a_favorite_does_not_get_around_a_no() {
        let cx = TestAppContext::single();
        let (asked, _) = cx.update(|cx| set_up_sample(cx, true)).unwrap();
        cx.run_until_parked();
        let cx = Vrx(cx);
        for platform in [Platform::ALL[0], Platform::ALL[1]] {
            let who = Key::new(platform, "somebody");
            asked.take();
            let reads = cx.update(|cx| {
                let now = cx.background_executor().now();
                let store = cx.global_mut::<Store>();
                let about = Question::Profile("somebody".into());
                store
                    .asks
                    .did_not_work(platform, &about, Problem::Refused, now);
                let adapter = store.accounts.adapter(platform).unwrap();
                Acts::favorite(cx, FavoriteKind::Friend, who, "group".into(), true);
                adapter.reads_before_change()
            });
            cx.run_until_parked();
            let sent = asked.take().get("change_favorite").copied();
            assert_eq!(sent, (!reads).then_some(1));
        }
    }
}
