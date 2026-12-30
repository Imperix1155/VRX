//! What goes on between VRX and each account that is signed in: the live
//! connection, the list of friends, and the names of the worlds they are in.
//!
//! Everything a [`Link`] waits for belongs to it. When its account signs out or
//! its platform goes off, the link goes, and nothing it asked for arrives
//! anymore.

use std::{
    collections::{BTreeMap, HashSet, VecDeque},
    mem,
    sync::Arc,
    time::{Duration, Instant, SystemTime},
};

use gpui::{App, AsyncApp, Task};
use vrx_core::{Place, Platform, UserStatus};
use vrx_platforms::{
    Adapter, Caller, LooksUp, News, Problem, Sent, Session, Stop, Urgency,
    limits::{
        CONNECTION_IS_STEADY_AFTER, CONNECTION_WORKED_AFTER, FRIENDS_AGAIN_AFTER, LISTS_AN_HOUR,
        RECONNECT_FIRST_WAIT, RECONNECT_LONGEST_WAIT, REFRESH_AGAIN_AFTER, REFUSED_AGAIN_AFTER,
        REST_OF_FRIENDS_AFTER, RETRY_LONGEST_WAIT,
    },
    with_jitter,
};
use vrx_ui::Ui;

use crate::{
    accounts::{Accounts, Standing, Trouble},
    alerts::{self, Fresh, INBOX_SETTLES_FOR, Watch},
    asks::{Answer, Asks},
    data::{Data, Entry, Key},
    history::{Before, FIRST_PAGE, History, KeepFor, Numbers, Owner, Wanted},
    live::{Happened, Live},
    logbook,
    pictures::Pictures,
    rooms::{self, Following, Reads},
    store::Store,
};

/// How long VRX believes a platform that a sign-in works, when something else it
/// says sounds different.
const DOUBT_AGAIN_AFTER: Duration = Duration::from_secs(5 * 60);
/// How often VRX asks about a sign-in at most because the live connection is refused,
/// when no answer is clear. It waits twice as long each time. This begins again when the
/// connection worked in between.
const DOUBTS_MOST: u32 = 3;
/// How long there is no live connection before VRX says so on a page. A short break is
/// common, and the next list brings what it missed.
const OUT_OF_TOUCH_AFTER: Duration = Duration::from_secs(2 * 60);
/// When the computer slept for this long, most friends are somewhere else by now.
const PLACES_LAST: Duration = Duration::from_secs(10 * 60);
/// The most places that wait to be looked up. The oldest are let go.
const LOOK_UPS_MOST: usize = 300;
/// How often VRX asks about one of them that gets no answer. It waits twice as long each
/// time, so a platform that is broken for an hour does not cost a name. After that VRX asks
/// again only when the platform names the place once more.
const LOOK_UP_TRIES: u32 = 7;
/// How much of what the connection says waits at most, and is taken in at once.
/// Until there is room again, VRX does not listen.
const NEWS_AT_ONCE: usize = 256;
/// How often what is too old is forgotten.
const TIDY_AFTER: Duration = Duration::from_secs(60 * 60);

/// Does something that waits, away from the window. It gets a thread of its own,
/// because platforms can take many seconds to answer.
pub fn away<R: Send + Sync + 'static>(
    cx: &App,
    job: impl FnOnce() -> R + Send + 'static,
) -> Task<R> {
    cx.background_executor()
        .spawn_dedicated(move |_| async move { job() })
}

/// After this many tries, VRX waits so many times as long as after the first.
fn doubled(count: u32) -> u32 {
    2_u32.saturating_pow(count.saturating_sub(1))
}

/// How long VRX waits before it asks again for what did not work this many times in
/// a row.
pub fn after_failures(count: u32) -> Duration {
    let wait = REFRESH_AGAIN_AFTER.saturating_mul(doubled(count));
    wait.min(RETRY_LONGEST_WAIT)
}

/// How long VRX waits after it read the list of friends before a new connection is a
/// reason to read it again, when this many broke off one after the other.
fn again_after_breaks(count: u32) -> Duration {
    let wait = REFRESH_AGAIN_AFTER.saturating_mul(doubled(count));
    wait.min(FRIENDS_AGAIN_AFTER)
}

/// How long the computer slept between two moments, each on the clock that VRX waits by and
/// on the one that the user sees. On macOS and Linux the first one stands still in a sleep.
/// Less than a minute is none: the two never fit exactly.
fn slept(before: (Instant, SystemTime), now: (Instant, SystemTime)) -> Option<Duration> {
    let awake = now.0.saturating_duration_since(before.0);
    let passed = now.1.duration_since(before.1).ok()?;
    let slept = passed.checked_sub(awake)?;
    (slept >= Duration::from_secs(60)).then_some(slept)
}

/// The same moment, now that the computer slept for so long after it.
pub fn moved_back(at: Instant, slept: Duration) -> Instant {
    at.checked_sub(slept).unwrap_or(at)
}

/// What VRX knows about who is online and where they are. The later one counts where
/// platforms differ.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Places {
    /// Whatever is not here is not there.
    Known,
    /// That is so for everybody who is here. Some friends did not come, and a notice says so.
    InPart,
    /// It did not come, and a notice says so.
    Missing,
    /// It is on its way.
    Loading,
}

/// A place VRX wants to ask about.
struct LookUp {
    place: Place,
    /// How often there was no answer about it.
    tries: u32,
    /// How many minutes it waits before the next try.
    waits: u32,
}

impl LookUp {
    fn new(place: Place) -> Self {
        Self {
            place,
            tries: 0,
            waits: 0,
        }
    }
}

/// A question about the user's own instance, for the history alone. VRX asks it once,
/// whatever the answer is, and not anymore when the user has left before it went out.
struct AskedMine {
    instance: String,
    stop: Stop,
    sent: Sent,
}

struct Link {
    session: Session,
    adapter: Arc<dyn Adapter>,
    stop: Stop,
    live: Live,
    watch: Watch,
    is_connected: bool,
    /// From when on VRX has heard what waits in the inbox. A platform that repeats that does so
    /// each time it is connected and takes a moment for it. The page is drawn again then.
    inbox_from: Option<Instant>,
    inbox_settles: Option<Task<()>>,
    /// The computer slept for so long that only the next list says where friends are.
    awaits_places: bool,
    /// Since when VRX does not know who is online there, or where they are. `None` while it
    /// does.
    blind_since: Option<Instant>,
    /// Since when there is no live connection. `None` while there is one.
    gone_since: Option<Instant>,
    /// How many connections in a row broke off before they were steady.
    breaks: u32,
    /// The connection has just come back, and VRX has not asked for the list since the last
    /// one got no answer. That is worth one try, however long the wait still is.
    is_back: bool,

    has_list: bool,
    trouble: Option<Problem>,
    /// How many times in a row the list did not come.
    failures: u32,
    /// When VRX asked for the list, or got it.
    read_at: Option<Instant>,
    /// When it asked for the ones that [`LISTS_AN_HOUR`] counts.
    lists: VecDeque<Instant>,
    /// The user accepted a friend request, and nothing has said so far who that friend is.
    awaits_friend: bool,
    /// How long the list is good for.
    list_lasts: Duration,
    /// A part of the list did not come. It is read once more for that, not again and
    /// again: the rest may never come.
    is_partial: bool,
    /// One came whole, so whoever is missing in another is known all the same.
    had_all: bool,
    owes_rest: bool,
    reading: Option<Task<()>>,
    /// Waits until the list can be read again.
    due: Option<Task<()>>,

    /// The newest is last.
    look_ups: VecDeque<LookUp>,
    /// What the platform would not say.
    refused: HashSet<String>,
    looking_up: Option<Task<()>>,
    /// The platform is not itself right now. The next minute tries again.
    look_ups_wait: bool,

    /// Which room the user is in, where the connection says it.
    following: Following,
    /// The same from what the game writes down. It goes on while this is here.
    log: Option<Reads>,
    /// Whether either is saved.
    keeps_rooms: bool,
    asked_mine: Option<AskedMine>,

    /// Older entries are on their way from the file.
    remembering: Option<Task<()>>,
    /// The file did not say what is in it.
    forgot: bool,
    /// Ends the live connection alone.
    line: Stop,
    connection: Task<()>,
}

impl Link {
    fn caller(&self, urgency: Urgency) -> Caller {
        Caller {
            session: self.session.clone(),
            urgency,
            stop: self.stop.clone(),
            sent: Sent::default(),
        }
    }

    /// Whoever listens to the live connection.
    fn listener(&self) -> (Arc<dyn Adapter>, Caller) {
        let caller = Caller {
            stop: self.line.clone(),
            ..self.caller(Urgency::Soon)
        };
        (self.adapter.clone(), caller)
    }

    fn looks_up(&self) -> LooksUp {
        self.adapter.looks_up()
    }

    fn owner(&self, platform: Platform) -> Owner {
        Owner {
            platform,
            account: self.session.account.id.clone(),
        }
    }

    /// Calls off the question about the user's own instance when nobody needs the answer
    /// anymore.
    fn let_go_of_mine(&mut self) {
        let mine = self.live.my_instance().filter(|_| self.keeps_rooms);
        self.asked_mine = self.asked_mine.take().filter(|asked| {
            let is_wanted = mine == Some(asked.instance.as_str());
            let is_called_off = !is_wanted && asked.sent.call_off();
            if !is_wanted {
                asked.stop.now();
            }
            !is_called_off
        });
    }

    fn follow_me(&mut self, platform: Platform, data: &Data, history: &History) {
        self.let_go_of_mine();
        if self.keeps_rooms
            && let Some((place, friends)) = self.live.my_room(data)
        {
            let now = SystemTime::now();
            let moves = self.following.hear(place.as_ref(), friends, now);
            history.visited(&self.owner(platform), moves);
        }
    }

    /// The next place to ask about, how, and whether that is only for the history. The
    /// newest one a friend is at comes first, unless there was no answer about it, and
    /// the user's own last and only while they are there.
    fn next_look_up(&mut self, platform: Platform, data: &Data) -> Option<(LookUp, Caller, bool)> {
        let by = self.looks_up();
        // A name can wait until nothing else has to be asked.
        let mut caller = self.caller(Urgency::Later);
        let next = |all: &VecDeque<LookUp>| all.iter().rposition(|one| one.waits == 0);
        while let Some(one) = next(&self.look_ups).and_then(|at| self.look_ups.remove(at)) {
            let key = by.key(&one.place);
            let is_new = !self.refused.contains(key) && !data.knows(&one.place, by);
            if !key.is_empty() && is_new && data.needs(platform, key, by) {
                return Some((one, caller, false));
            }
        }
        let mine = self.live.mine_unknown(data).filter(|_| self.keeps_rooms)?;
        let key = by.key(mine);
        let asked = self.asked_mine.as_ref();
        let is_asked = asked.is_some_and(|asked| asked.instance == mine.instance_id);
        if key.is_empty() || self.refused.contains(key) || is_asked {
            return None;
        }
        caller.stop = caller.stop.part();
        self.asked_mine = Some(AskedMine {
            instance: mine.instance_id.clone(),
            stop: caller.stop.clone(),
            sent: caller.sent.clone(),
        });
        Some((LookUp::new(mine.clone()), caller, true))
    }

    /// Whether the list can be read again, `after` a while. After a clear no that is a long
    /// one, whoever asks.
    fn can_read(&self, now: Instant, after: Duration) -> bool {
        let after = match self.trouble {
            Some(Problem::Refused) => after.max(REFUSED_AGAIN_AFTER),
            Some(_) | None => after,
        };
        let passed = |at: Instant| now.duration_since(at) >= after;
        !self.stop.is_stopped() && self.reading.is_none() && self.read_at.is_none_or(passed)
    }

    /// Lines up places to ask about. One that waits for another try stays where it is.
    fn look_up(&mut self, places: Vec<Place>) {
        let by = self.looks_up();
        for place in places {
            let key = by.key(&place);
            let is_it = |one: &LookUp| one.tries > 0 && by.key(&one.place) == key;
            if !self.look_ups.iter().any(is_it) {
                self.look_ups.push_back(LookUp::new(place));
            }
        }
        let too_many = self.look_ups.len().saturating_sub(LOOK_UPS_MOST);
        self.look_ups.drain(..too_many);
    }

    /// The platform did not answer about this place. The others have their turn first.
    fn look_up_later(&mut self, mut one: LookUp, problem: Problem) {
        let by = self.looks_up();
        let key = by.key(&one.place);
        self.look_ups.retain(|other| by.key(&other.place) != key);
        // That is about VRX, not about the place.
        one.tries += u32::from(problem != Problem::TooManyRequests);
        one.waits = doubled(one.tries);
        if one.tries < LOOK_UP_TRIES {
            self.look_ups.push_front(one);
        }
    }

    /// The same when the user did not press for it. Everything that makes VRX read the
    /// list by itself has to ask here.
    fn can_read_unasked(&self, now: Instant, after: Duration) -> bool {
        let after = match self.trouble {
            // What failed while the line was away says nothing about now.
            Some(Problem::Offline) if self.is_back => after,
            Some(_) => after.max(after_failures(self.failures)),
            None => after,
        };
        let is_lately = |at: &&Instant| now.duration_since(**at) < Duration::from_secs(60 * 60);
        let lately = self.lists.iter().filter(is_lately).count();
        lately < LISTS_AN_HOUR && self.can_read(now, after)
    }

    /// The same when the live connection gives a reason. A friend whom the user accepted is
    /// their own wish, as when they press Refresh, so that goes beyond [`LISTS_AN_HOUR`].
    fn can_read_for_news(&self, now: Instant) -> bool {
        self.can_read_unasked(now, again_after_breaks(self.breaks))
            || self.awaits_friend && self.can_read(now, after_failures(self.failures))
    }

    /// Sees whether VRX knows who is online there and where they are. Call it after anything
    /// that can change that.
    fn look(&mut self, now: Instant) {
        let sees = self.has_list && !self.awaits_places && self.live.sees_who_is_online();
        self.blind_since = if sees {
            None
        } else {
            self.blind_since.or(Some(now))
        };
    }

    /// Whether there has been no live connection for so long that a lot can have happened
    /// without VRX.
    fn is_gone_for_long(&self, now: Instant) -> bool {
        let since = self.gone_since;
        since.is_some_and(|since| now.duration_since(since) >= OUT_OF_TOUCH_AFTER)
    }

    fn is_blind_for_long(&self, now: Instant) -> bool {
        let since = self.blind_since;
        since.is_some_and(|since| now.duration_since(since) >= OUT_OF_TOUCH_AFTER)
    }

    /// Whether VRX is about to know it, without anybody who does something about it.
    fn is_about_to_see(&self, now: Instant) -> bool {
        if !self.awaits_places {
            return !self.is_blind_for_long(now);
        }
        // Without a connection, nothing asks for the list.
        let asks = self.is_connected || !self.is_blind_for_long(now);
        let soon = now + REFRESH_AGAIN_AFTER;
        let is_asked = self.reading.is_some() || asks && self.can_read_for_news(soon);
        is_asked && self.trouble.is_none()
    }

    /// The computer slept for so long, and all that time counts.
    fn slept(&mut self, slept: Duration) {
        for at in self.lists.iter_mut().chain(&mut self.read_at) {
            *at = moved_back(*at, slept);
        }
    }
}

impl Drop for Link {
    fn drop(&mut self) {
        self.stop.now();
    }
}

#[derive(Default)]
pub struct Links {
    links: BTreeMap<Platform, Link>,
    /// Whose things the data has.
    whose: BTreeMap<Platform, String>,
    /// When VRX last asked whether a sign-in works, because it sounded as if not.
    doubted: BTreeMap<Platform, Instant>,
    /// Where the live connection was refused, and how often VRX asked about the sign-in
    /// for that. It can be about the connection alone, so one clear answer is enough until
    /// it works again.
    refused: BTreeMap<Platform, u32>,
    numbers: Numbers,
    /// When VRX tidied last, and whether anybody had said by then what time it is.
    tidied: Option<(Instant, bool)>,
    woke_at: Option<SystemTime>,
    /// When VRX looked at both clocks the last time.
    clocks: Option<(Instant, SystemTime)>,
    /// How often the computer slept for so long that nobody knows anymore where friends are.
    long_sleeps: u32,
}

impl Links {
    /// How it stands with the list of friends. `None` when nobody is signed in
    /// there.
    pub fn list(&self, platform: Platform) -> Option<Answer> {
        let link = self.links.get(&platform)?;
        Some(match (link.has_list, link.trouble) {
            (true, trouble) => Answer::Here(trouble),
            (false, Some(problem)) if link.reading.is_none() => Answer::Failed(problem),
            (false, _) => Answer::Loading,
        })
    }

    /// Whether VRX knows who the friends are, from this time or from an earlier one.
    pub fn knows_friends(&self, platform: Platform) -> bool {
        let link = self.links.get(&platform);
        link.is_some_and(|link| link.had_all || !link.live.listed().is_empty())
    }

    /// How far VRX is with who is online there and where they are, once their list is here.
    pub fn places(&self, platform: Platform, now: Instant) -> Places {
        match self.links.get(&platform) {
            Some(link) if link.blind_since.is_none() => match self.lacks_some(platform) {
                true => Places::InPart,
                false => Places::Known,
            },
            Some(link) if !link.is_about_to_see(now) => Places::Missing,
            Some(_) | None => Places::Loading,
        }
    }

    /// As if the computer had slept for so long since VRX looked at the clocks.
    #[cfg(any(test, feature = "pretend"))]
    pub fn sleeps(cx: &mut App, slept: Duration) {
        let now = cx.background_executor().now();
        let links = &mut cx.global_mut::<Store>().links;
        links.clocks = Some((now, SystemTime::now() - slept));
        links.woke_at = None;
    }

    /// Whether friends are missing, because their list only came in part.
    pub fn lacks_some(&self, platform: Platform) -> bool {
        let link = self.links.get(&platform);
        link.is_some_and(|link| link.is_partial && !link.had_all)
    }

    /// As if the list of friends were still on its way.
    #[cfg(feature = "pretend")]
    pub fn hold_list(cx: &mut App, platform: Platform) {
        let never = cx.spawn(async move |_| std::future::pending().await);
        let store = cx.global_mut::<Store>();
        if let Some(link) = store.links.links.get_mut(&platform) {
            (link.has_list, link.reading) = (false, Some(never));
        }
        let friends = store.data.friends_mut();
        friends.retain(|_, friend| friend.platform != platform);
    }

    /// Whether the list of friends is on its way.
    pub fn is_reading(&self, platform: Platform) -> bool {
        let link = self.links.get(&platform);
        link.is_some_and(|link| link.reading.is_some())
    }

    pub fn is_connected(&self, platform: Platform) -> bool {
        let link = self.links.get(&platform);
        link.is_some_and(|link| link.is_connected)
    }

    /// Whether VRX has heard all it can about what waits in the inbox there. Where the
    /// platform repeats that after a break, it has not until then.
    pub fn knows_inbox(&self, platform: Platform, now: Instant) -> bool {
        let from = self.links.get(&platform).and_then(|link| link.inbox_from);
        from.is_some_and(|from| from <= now)
    }

    /// Whether there has been no live connection for so long that pages say so.
    pub fn is_out_of_touch(&self, platform: Platform, now: Instant) -> bool {
        let link = self.links.get(&platform);
        link.is_some_and(|link| link.is_gone_for_long(now))
    }

    /// Whether the friends are here, but not who of them is online: only the connection
    /// says it there, and that did not come, or says nothing.
    pub fn lacks_who_is_online(&self, platform: Platform, now: Instant) -> bool {
        self.links.get(&platform).is_some_and(|link| {
            let is_told = !link.is_connected || link.is_blind_for_long(now);
            link.has_list && is_told && !link.live.saw_who_is_online()
        })
    }

    pub fn looks_up(&self, platform: Platform) -> Option<LooksUp> {
        Some(self.links.get(&platform)?.looks_up())
    }

    /// The status the user has on each platform that says it.
    pub fn my_statuses(&self) -> impl Iterator<Item = UserStatus> {
        self.links.values().filter_map(|link| link.live.mine)
    }

    /// How much the connection has said so far.
    pub fn heard(&self, platform: Platform) -> u64 {
        let link = self.links.get(&platform);
        link.map_or(0, |link| link.live.now())
    }

    /// The user's status, if the connection said it later than when [`Links::heard`]
    /// was this.
    pub fn mine_since(&self, platform: Platform, heard: u64) -> Option<UserStatus> {
        self.links.get(&platform)?.live.mine_since(heard)
    }

    /// The user put a friend into other groups of favorites. A list that VRX asked for
    /// before may not say so.
    pub fn regrouped(&mut self, platform: Platform, id: &str) {
        if let Some(link) = self.links.get_mut(&platform) {
            link.live.regrouped(id);
        }
    }

    /// Hands out what alerts depend on. Give it back with [`Links::give_watch`].
    /// `None` when nobody is signed in there, or they are signing out.
    pub fn take_watch(cx: &mut App, platform: Platform) -> Option<Watch> {
        let links = &mut cx.global_mut::<Store>().links.links;
        let link = links.get_mut(&platform)?;
        // Whoever signs out hears nothing more of that account.
        let goes_on = !link.stop.is_stopped();
        goes_on.then(|| mem::take(&mut link.watch))
    }

    pub fn give_watch(cx: &mut App, platform: Platform, watch: Watch) {
        let links = &mut cx.global_mut::<Store>().links.links;
        if let Some(link) = links.get_mut(&platform) {
            link.watch = watch;
        }
    }

    pub fn is_remembering(&self) -> bool {
        self.links.values().any(|link| link.remembering.is_some())
    }

    /// Whether the file did not say what friends on this platform did.
    pub fn forgot(&self, platform: Platform) -> bool {
        self.links.get(&platform).is_some_and(|link| link.forgot)
    }

    /// A number for what happens now. All there is so far have lower ones.
    pub fn next_number(&mut self) -> i64 {
        self.numbers.next()
    }

    /// What to ask a platform with. `None` when nobody is signed in there, or
    /// they are signing out.
    pub fn caller(
        &self,
        platform: Platform,
        urgency: Urgency,
    ) -> Option<(Arc<dyn Adapter>, Caller)> {
        let link = self.links.get(&platform)?;
        if link.stop.is_stopped() {
            return None;
        }
        Some((link.adapter.clone(), link.caller(urgency)))
    }

    /// Whose friends VRX shows.
    pub fn owner(&self, platform: Platform) -> Option<Owner> {
        Some(self.links.get(&platform)?.owner(platform))
    }

    /// Stops everything that goes on with an account, because it is signing out.
    /// What VRX knows stays until that has worked.
    pub fn pause(&mut self, platform: Platform) {
        if let Some(link) = self.links.get_mut(&platform) {
            link.stop.now();
            link.is_connected = false;
        }
    }

    /// Makes the links match who is signed in. A platform that does not answer
    /// right now keeps what VRX knows of it.
    pub fn follow(cx: &mut App) {
        for &platform in Platform::ALL {
            let store = cx.global_mut::<Store>();
            let is_on = store.settings.platforms.contains(&platform);
            let standing = store.accounts.standing(platform).filter(|_| is_on);
            let link = store.links.links.get(&platform);
            let link = link.filter(|link| !link.stop.is_stopped());
            let is_same = |session: &Session| link.is_some_and(|link| link.session == *session);
            let new = match standing {
                Some(Standing::SignedIn(held)) if is_same(&held.session) => continue,
                Some(Standing::SignedIn(held)) => Some(held.session.clone()),
                Some(Standing::Unreachable { held, .. }) if is_same(&held.session) => continue,
                Some(Standing::Checking | Standing::SigningIn | Standing::SigningOut) => continue,
                Some(
                    Standing::Unreachable { .. } | Standing::NeedsCode { .. } | Standing::SignedOut,
                )
                | None => None,
            };
            let whose = new.as_ref().map(|session| session.account.id.clone());
            if let Some(link) = store.links.links.remove(&platform) {
                link.live.forget_places(&mut store.data);
            }
            store.asks.forget(platform);
            store.acts.forget(platform);
            store.account_notes.forget(platform);
            let is_other = store.links.whose.get(&platform) != whose.as_ref();
            if is_other {
                store.close_of(platform);
                // That was about whoever was signed in before, or about nobody.
                store.backups.ended = None;
                store.play.forget(platform);
                store.data.forget(platform);
                store.links.doubted.remove(&platform);
                store.links.refused.remove(&platform);
                store.links.whose.remove(&platform);
                if let Some(whose) = whose.clone() {
                    store.links.whose.insert(platform, whose);
                }
            }
            let adapter = store.accounts.adapter(platform);
            if is_other {
                Pictures::belong_to(cx, platform, whose.as_deref());
            }
            if let (Some(session), Some(adapter)) = (new, adapter) {
                begin(cx, platform, session, adapter);
            }
        }
        cx.global_mut::<Store>().put_together();
        cx.refresh_windows();
        Asks::look_after(cx);
    }

    /// Asks once more whether a sign-in works, after a platform said that it does
    /// not. Too soon after the last time, it gives back `false`.
    pub fn doubt(cx: &mut App, platform: Platform) -> bool {
        Self::doubt_after(cx, platform, DOUBT_AGAIN_AFTER)
    }

    fn doubt_after(cx: &mut App, platform: Platform, after: Duration) -> bool {
        let now = cx.background_executor().now();
        let doubted = &mut cx.global_mut::<Store>().links.doubted;
        let last = doubted.get(&platform);
        if last.is_some_and(|last| now.duration_since(*last) < after) {
            return false;
        }
        doubted.insert(platform, now);
        Accounts::doubt(cx, platform);
        true
    }

    /// Reads the list of friends again because the user wants that. Too soon
    /// after the last time, it gives back `false`.
    pub fn refresh(cx: &mut App, platform: Platform) -> bool {
        let now = cx.background_executor().now();
        let link = Store::of(cx).links.links.get(&platform);
        let can = link.is_some_and(|link| link.can_read(now, REFRESH_AGAIN_AFTER));
        if can {
            read_friends(cx, platform);
        }
        can
    }

    /// Begins to follow the user from room to room, or stops, after the user changed
    /// how long that is kept. When it begins, it does so `since` just now.
    pub fn follow_rooms(cx: &mut App, since: Option<SystemTime>) {
        for &platform in Platform::ALL {
            follow_rooms(cx, platform, since);
        }
    }

    /// The same for a history that knows nothing of the rooms the user is in.
    pub fn follow_rooms_anew(cx: &mut App, since: Option<SystemTime>) {
        for link in cx.global_mut::<Store>().links.links.values_mut() {
            link.keeps_rooms = false;
        }
        Self::follow_rooms(cx, since);
    }

    /// The user accepted a friend request there, from somebody with this id.
    pub fn awaits_friend(&mut self, platform: Platform, id: &str) {
        if let Some(link) = self.links.get_mut(&platform) {
            link.awaits_friend = true;
            link.live.accepted(id);
        }
    }

    /// Sees whether the computer slept since the last time, and gives back whether that was
    /// for long. Then nobody knows anymore where friends are.
    pub fn look_at_the_clocks(cx: &mut App) -> bool {
        let now = (cx.background_executor().now(), SystemTime::now());
        let Some(before) = cx.global_mut::<Store>().links.clocks.replace(now) else {
            return false;
        };
        if let Some(slept) = slept(before, now) {
            Self::slept(cx, slept);
        }
        // While the computer is awake, that is a minute at most.
        let passed = now.1.duration_since(before.1);
        let is_long = passed.is_ok_and(|passed| passed >= PLACES_LAST);
        if is_long {
            let Store { links, data, .. } = cx.global_mut::<Store>();
            links.long_sleeps += 1;
            for link in links.links.values_mut() {
                link.live.forget_places(data);
                // Elsewhere, the next connection says it.
                link.awaits_places = link.live.list_says_who_is_online();
                link.look(now.0);
            }
            cx.refresh_windows();
        }
        is_long
    }

    /// Counts that time for everything that gets old. Otherwise what VRX has from yesterday
    /// looks as if it had just come, and four short looks a day use up the lists of an hour.
    pub fn slept(cx: &mut App, slept: Duration) {
        let Store { links, asks, .. } = cx.global_mut::<Store>();
        for link in links.links.values_mut() {
            link.slept(slept);
        }
        asks.slept(slept);
    }

    /// What has to happen now and then. While nobody sees VRX, it asks for less.
    pub fn minute(cx: &mut App, is_seen: bool) {
        if Self::look_at_the_clocks(cx) {
            // A system does not always say that it woke up.
            Self::wake(cx);
        }
        let now = cx.background_executor().now();
        let knows_time = Store::of(cx).time().is_some();
        let Store {
            links, settings, ..
        } = cx.global_mut::<Store>();
        let is_old = |at: Instant, after| now.duration_since(at) >= after;
        // Whatever is too old stays while nobody says what time it is.
        let tidies =
            (links.tidied).is_none_or(|(at, knew)| is_old(at, TIDY_AFTER) || knows_time && !knew);
        if tidies {
            links.tidied = Some((now, knows_time));
        }
        let mut due = Vec::new();
        for (platform, link) in &mut links.links {
            link.look_ups_wait = false;
            for one in &mut link.look_ups {
                one.waits = one.waits.saturating_sub(1);
            }
            if link.read_at.is_none() {
                continue;
            }
            let after = match link.trouble {
                Some(Problem::Offline) => after_failures(link.failures),
                Some(problem) if is_seen && problem.passes() => after_failures(link.failures),
                // What VRX has is whole, and the user wants no other reading.
                None if !settings.reads_friends && !link.owes_rest => continue,
                Some(_) | None => link.list_lasts,
            };
            // Alerts need all of it, also when nobody sees VRX.
            let is_missing = link.owes_rest || link.trouble.is_some();
            if link.can_read_unasked(now, after) && (is_seen || is_missing) {
                due.push(*platform);
            }
        }
        let linked: Vec<Platform> = links.links.keys().copied().collect();
        for platform in due {
            read_friends(cx, platform);
        }
        for platform in linked {
            look_up_next(cx, platform);
        }
        if tidies {
            Store::tidy(cx);
        }
        if Store::of(cx).history.is_behind() {
            Store::catch_up(cx);
        }
    }

    /// The computer slept. After that a connection can look open and never say anything
    /// again, so each one that is there begins anew.
    pub fn wake(cx: &mut App) {
        Self::look_at_the_clocks(cx);
        let now = SystemTime::now();
        let links = &mut cx.global_mut::<Store>().links;
        // The other clock may stand still while the computer sleeps.
        let since = links.woke_at.map(|at| now.duration_since(at));
        if matches!(since, Some(Ok(since)) if since < REFRESH_AGAIN_AFTER) {
            return;
        }
        links.woke_at = Some(now);
        let is_there = |link: &Link| link.is_connected && !link.stop.is_stopped();
        let there = links.links.iter().filter(|(_, link)| is_there(link));
        let there: Vec<Platform> = there.map(|(platform, _)| *platform).collect();
        for platform in there {
            begin_anew(cx, platform);
        }
        // Each gets a moment to come back before a page says that it is gone.
        let now = cx.background_executor().now();
        for link in cx.global_mut::<Store>().links.links.values_mut() {
            link.gone_since = link.gone_since.map(|_| now);
            link.blind_since = link.blind_since.map(|_| now);
        }
    }

    /// Makes the file know who is a friend now, unless nothing is to be saved. That is no
    /// news, whatever the file said before.
    pub fn save_friends(cx: &App) {
        let store = Store::of(cx);
        if store.settings.keep_for == KeepFor::Session {
            return;
        }
        for (platform, link) in &store.links.links {
            let listed = link.live.listed();
            if let Some(owner) = store.links.owner(*platform)
                && !listed.is_empty()
            {
                store.history.list_only(&owner, listed);
            }
        }
    }

    /// Saves what friends did as far as it is in memory, unless nothing is to be saved.
    pub fn save_entries(cx: &App) {
        let store = Store::of(cx);
        if store.settings.keep_for == KeepFor::Session {
            return;
        }
        for owner in Platform::ALL
            .iter()
            .filter_map(|one| store.links.owner(*one))
        {
            let entries = store.data.events.iter();
            let theirs = entries.filter(|entry| entry.event.platform == owner.platform);
            store.history.add(&owner, theirs.cloned().collect());
        }
    }

    /// Reads everything from the file again, after it became another one. `last` is the
    /// highest number in it.
    pub fn look_back(cx: &mut App, last: i64) {
        let store = cx.global_mut::<Store>();
        store.links.numbers.go_on_after(last);
        store.data.clear(|_| true);
        store.data.goes_on.clear();
        let platforms: Vec<Platform> = store.links.links.keys().copied().collect();
        Self::save_friends(cx);
        for platform in platforms {
            remember(cx, platform);
        }
        Self::follow_rooms_anew(cx, None);
        cx.refresh_windows();
    }

    /// Reads what friends did once more, where the file did not say it.
    pub fn remember_again(cx: &mut App) {
        let links = &Store::of(cx).links.links;
        let forgot = links.iter().filter(|(_, link)| link.forgot);
        let forgot: Vec<Platform> = forgot.map(|(platform, _)| *platform).collect();
        for platform in forgot {
            remember(cx, platform);
        }
        cx.refresh_windows();
    }
}

fn begin(cx: &mut App, platform: Platform, session: Session, adapter: Arc<dyn Adapter>) {
    let looks_up = adapter.looks_up();
    let owner = Owner {
        platform,
        account: session.account.id.clone(),
    };
    let before = Store::of(cx).history.before(cx, &owner);
    let connection = cx.spawn(async move |cx| {
        let Before { listed, last } = before.await.unwrap_or_default();
        let caller = cx.update(|cx| {
            let links = &mut cx.global_mut::<Store>().links;
            links.numbers.go_on_after(last);
            let link = links.links.get_mut(&platform)?;
            link.live = Live::new(platform, looks_up, &link.session.account.id, listed);
            Some(link.listener())
        });
        if let Some((adapter, caller)) = caller {
            stay_connected(platform, adapter, caller, cx).await;
        }
    });
    let live = Live::new(platform, looks_up, &session.account.id, Vec::new());
    let stop = Stop::default();
    let link = Link {
        session,
        adapter,
        line: stop.part(),
        stop,
        live,
        watch: Watch::default(),
        is_connected: false,
        inbox_from: None,
        inbox_settles: None,
        awaits_places: false,
        blind_since: Some(cx.background_executor().now()),
        gone_since: Some(cx.background_executor().now()),
        breaks: 0,
        is_back: false,
        has_list: false,
        trouble: None,
        failures: 0,
        read_at: None,
        lists: VecDeque::new(),
        awaits_friend: false,
        list_lasts: with_jitter(FRIENDS_AGAIN_AFTER),
        is_partial: false,
        had_all: false,
        owes_rest: false,
        reading: None,
        due: None,
        look_ups: VecDeque::new(),
        refused: HashSet::new(),
        looking_up: None,
        look_ups_wait: false,
        following: Following::default(),
        log: None,
        keeps_rooms: false,
        asked_mine: None,
        remembering: None,
        forgot: false,
        connection,
    };
    cx.global_mut::<Store>().links.links.insert(platform, link);
    remember(cx, platform);
    follow_rooms(cx, platform, None);
}

/// Begins to follow the user from room to room, or stops when nothing is to be saved.
fn follow_rooms(cx: &mut App, platform: Platform, since: Option<SystemTime>) {
    let store = Store::of(cx);
    let link = store.links.links.get(&platform);
    let Some((link, owner)) = link.zip(store.links.owner(platform)) else {
        return;
    };
    let keeps_rooms = store.settings.keep_for != KeepFor::Session;
    if link.keeps_rooms == keeps_rooms {
        return;
    }
    // Whoever read the log so far says nothing more, before somebody else begins.
    if let Some(link) = cx.global_mut::<Store>().links.links.get_mut(&platform) {
        link.log = None;
    }
    let store = Store::of(cx);
    let Some(link) = store.links.links.get(&platform) else {
        return;
    };
    let log = if !keeps_rooms {
        None
    } else {
        store.history.lose_sight(&owner);
        let (history, computer) = (store.history.clone(), store.computer.clone());
        let log = link.adapter.log().zip(Some(link.adapter.game()));
        log.and_then(|from| rooms::read_log(cx, from, owner, since, history, computer))
    };
    if let Some(link) = cx.global_mut::<Store>().links.links.get_mut(&platform) {
        link.following = Following::default();
        link.log = log;
        link.keeps_rooms = keeps_rooms;
    }
    follow_me(cx, platform);
    look_up_next(cx, platform);
}

/// Saves which room the user is in and which friends are there, where the connection
/// says it.
fn follow_me(cx: &mut App, platform: Platform) {
    let Store {
        data,
        links,
        history,
        ..
    } = cx.global_mut::<Store>();
    if let Some(link) = links.links.get_mut(&platform) {
        link.follow_me(platform, data, history);
    }
}

/// Gets what friends did last from the file.
fn remember(cx: &mut App, platform: Platform) {
    let store = Store::of(cx);
    let Some(owner) = store.links.owner(platform) else {
        return;
    };
    let history = &store.history;
    let entries = history.entries(cx, &owner, Wanted::default(), FIRST_PAGE);
    let deletions = store.history.deletions();
    let task = cx.spawn(async move |cx| {
        let entries = entries.await;
        cx.update(|cx| {
            let store = cx.global_mut::<Store>();
            if store.history.deletions() != deletions {
                // Some of these may be deleted by now.
                return remember(cx, platform);
            }
            let forgot = entries.is_none();
            match entries {
                Some(entries) => {
                    let goes_on = entries.len() == FIRST_PAGE;
                    store.data.remember(platform, entries, goes_on);
                }
                // The user can ask for it again.
                None => {
                    let end = store.links.numbers.next();
                    store.data.goes_on.entry(platform).or_insert(end);
                }
            }
            if let Some(link) = store.links.links.get_mut(&platform) {
                link.remembering = None;
                link.forgot = forgot;
            }
            cx.refresh_windows();
        });
    });
    if let Some(link) = cx.global_mut::<Store>().links.links.get_mut(&platform) {
        link.remembering = Some(task);
    }
}

/// Lets the live connection go and opens another one, once that one is closed and after
/// the usual wait. There are never two at a time.
fn begin_anew(cx: &mut App, platform: Platform) {
    let links = &mut cx.global_mut::<Store>().links;
    let Some(link) = links.links.get_mut(&platform) else {
        return;
    };
    link.line.now();
    link.line = link.stop.part();
    let before = mem::replace(&mut link.connection, Task::ready(()));
    let (adapter, caller) = link.listener();
    let connection = cx.spawn(async move |cx| {
        before.await;
        let wait = with_jitter(RECONNECT_FIRST_WAIT);
        cx.background_executor().timer(wait).await;
        stay_connected(platform, adapter, caller, cx).await;
    });
    let links = &mut cx.global_mut::<Store>().links;
    if let Some(link) = links.links.get_mut(&platform) {
        link.connection = connection;
    }
    let why = "The computer slept, so the live connection begins anew";
    logbook::write_why(why, &platform);
    // That is no reason to think that they keep breaking off.
    cut_off(cx, platform, Problem::Offline, CONNECTION_IS_STEADY_AFTER);
}

/// Keeps the live connection open, and opens another one when it ends.
async fn stay_connected(
    platform: Platform,
    adapter: Arc<dyn Adapter>,
    caller: Caller,
    cx: &mut AsyncApp,
) {
    let mut wait = RECONNECT_FIRST_WAIT;
    loop {
        let (say, heard) = async_channel::bounded(NEWS_AT_ONCE);
        let began = cx.background_executor().now();
        let connection = {
            let (adapter, caller) = (adapter.clone(), caller.clone());
            cx.background_executor()
                .spawn_dedicated(move |_| async move {
                    adapter.listen(&caller, &mut |news| {
                        say.send_blocking(news).ok();
                    })
                })
        };
        while let Ok(first) = heard.recv().await {
            if caller.stop.is_stopped() {
                // It is about to close, and what it says no longer counts.
                continue;
            }
            // Whatever came at once is taken in at once.
            let more = std::iter::from_fn(|| heard.try_recv().ok());
            let news = std::iter::once(first).chain(more.take(NEWS_AT_ONCE));
            let news = news.collect();
            cx.update(|cx| hear(cx, platform, news));
        }
        let why = connection.await;
        if why == Problem::Stopped || caller.stop.is_stopped() {
            return;
        }
        let lasted = cx.background_executor().now().duration_since(began);
        logbook::write_why("The live connection ended", &(platform, why, lasted));
        cx.update(|cx| cut_off(cx, platform, why, lasted));
        if lasted >= CONNECTION_WORKED_AFTER {
            wait = RECONNECT_FIRST_WAIT;
        }
        if matches!(why, Problem::Ended | Problem::TooManyRequests) {
            wait = RECONNECT_LONGEST_WAIT;
        }
        cx.background_executor().timer(with_jitter(wait)).await;
        wait = (wait * 2).min(RECONNECT_LONGEST_WAIT);
    }
}

/// Takes in what the connection said.
pub fn hear(cx: &mut App, platform: Platform, news: Vec<News>) {
    let now = cx.background_executor().now();
    let Store {
        data,
        links,
        asks,
        acts,
        history,
        ..
    } = cx.global_mut::<Store>();
    let Some(link) = links.links.get_mut(&platform) else {
        return;
    };
    data.forget_answered(now);
    let connects = news.contains(&News::Connected);
    // What only brings VRX up to date is not news.
    let (heard_news, knew_rooms) = (link.live.hears_news(), link.live.knows_rooms());
    for news in news {
        if news == News::Connected {
            logbook::write_why("The live connection is there", &platform);
            let repeats = link.adapter.repeats_inbox();
            let takes = if repeats {
                INBOX_SETTLES_FOR
            } else {
                Duration::ZERO
            };
            link.inbox_from = Some(now + takes);
            (link.is_connected, link.gone_since) = (true, None);
            // When they keep breaking off, one more says nothing.
            link.is_back = link.trouble == Some(Problem::Offline) && link.breaks <= 1;
            links.refused.remove(&platform);
            if repeats {
                link.watch.hears_inbox_again(now);
            }
            // When they keep breaking off, that is no reason to ask for more.
            if link.breaks == 0 {
                asks.is_back(platform);
            }
        }
        if matches!(news, News::Added(_)) {
            link.awaits_friend = false;
        }
        if let News::Removed(id) = &news {
            acts.lose(&Key::new(platform, id));
        }
        let before = link.live.my_instance().map(str::to_owned);
        link.live.hear(data, news);
        // Somebody can go through a room faster than VRX hears of it.
        if link.live.my_instance() != before.as_deref() {
            link.follow_me(platform, data, history);
        }
    }
    let fresh = Fresh {
        news: heard_news && link.live.hears_news(),
        rooms: knew_rooms && link.live.knows_rooms(),
    };
    settle(cx, platform, fresh);
    follow_me(cx, platform);
    if connects {
        let settles = cx.spawn(async move |cx| {
            cx.background_executor().timer(INBOX_SETTLES_FOR).await;
            cx.update(|cx| cx.refresh_windows());
        });
        let links = &mut cx.global_mut::<Store>().links;
        if let Some(link) = links.links.get_mut(&platform) {
            link.inbox_settles = Some(settles);
        }
    }
}

/// The connection ended after a while.
pub fn cut_off(cx: &mut App, platform: Platform, why: Problem, lasted: Duration) {
    let now = cx.background_executor().now();
    let Store {
        data,
        links,
        accounts,
        ..
    } = cx.global_mut::<Store>();
    let Some(link) = links.links.get_mut(&platform) else {
        return;
    };
    let was_there = mem::take(&mut link.is_connected);
    link.gone_since.get_or_insert(now);
    link.is_back = false;
    // It will say what comes from now on, and until then nobody knows whether that is
    // nothing. From a platform that does not repeat it, VRX has all it can have.
    if link.adapter.repeats_inbox() {
        link.inbox_from = None;
    }
    link.live.cut_off(data);
    link.look(now);
    link.let_go_of_mine();
    if was_there {
        link.breaks = if lasted >= CONNECTION_IS_STEADY_AFTER {
            0
        } else {
            link.breaks.saturating_add(1)
        };
    }
    let never_read = link.read_at.is_none();
    // Without an answer about the sign-in, VRX still does not know.
    let is_unsure = matches!(accounts.trouble(platform), Some(Trouble::With(_)));
    let doubts = links.refused.get(&platform).copied().unwrap_or_default();
    let wants_to_know = doubts == 0 || (is_unsure && doubts < DOUBTS_MOST);
    let after = DOUBT_AGAIN_AFTER.saturating_mul(doubled(doubts));
    if why == Problem::Ended && wants_to_know && Links::doubt_after(cx, platform, after) {
        let links = &mut cx.global_mut::<Store>().links;
        links.refused.insert(platform, doubts + 1);
    } else if never_read {
        // Who the friends are can still be shown.
        read_friends(cx, platform);
    }
    cx.refresh_windows();
}

/// Does what follows from something the platform said.
fn settle(cx: &mut App, platform: Platform, fresh: Fresh) {
    let now = cx.background_executor().now();
    let store = cx.global_mut::<Store>();
    let Some(link) = store.links.links.get_mut(&platform) else {
        return;
    };
    link.look(now);
    let live = &mut link.live;
    let (save, forget) = (mem::take(&mut live.to_save), mem::take(&mut live.to_forget));
    let unknown = mem::take(&mut live.unknown);
    let wants_list = live.wants_list;
    let happened = mem::take(&mut live.happened);
    let mut inbox = mem::take(&mut live.arrived);
    // Something newer can have replaced it already, or whoever sent it took it back.
    inbox.retain(|item| store.data.inbox.contains(item));
    link.look_up(unknown);
    let numbers = &mut store.links.numbers;
    let entries: Vec<Entry> = happened
        .into_iter()
        .map(|Happened { event, nameless }| Entry {
            id: numbers.next(),
            event,
            nameless,
        })
        .collect();
    store.data.note(entries.clone());
    store.acts.meet(&store.data);
    let ui = cx.global::<Ui>().clone();
    cx.global_mut::<Store>().close_gone(&ui);
    let new = alerts::New {
        entries: &entries,
        inbox,
        fresh,
    };
    alerts::tell(cx, platform, new);
    let store = Store::of(cx);
    if let Some(owner) = store.links.owner(platform)
        && store.settings.keep_for != KeepFor::Session
    {
        store.history.list(&owner, save, forget);
        store.history.add(&owner, entries);
    }
    if wants_list {
        read_when_due(cx, platform);
    }
    look_up_next(cx, platform);
    cx.refresh_windows();
    Asks::look_after(cx);
}

/// Reads the list now, or as soon as enough time has passed since the last one.
/// Every new connection is a reason to read it, so when they keep breaking off,
/// more has to pass.
fn read_when_due(cx: &mut App, platform: Platform) {
    let now = cx.background_executor().now();
    let link = Store::of(cx).links.links.get(&platform);
    if link.is_some_and(|link| link.can_read_for_news(now)) {
        return read_friends(cx, platform);
    }
    let waits = cx.spawn(async move |cx| {
        cx.background_executor().timer(REFRESH_AGAIN_AFTER).await;
        cx.update(|cx| {
            let links = &mut cx.global_mut::<Store>().links;
            let Some(link) = links.links.get_mut(&platform) else {
                return;
            };
            link.due = None;
            if link.live.wants_list {
                read_when_due(cx, platform);
            }
        });
    });
    let links = &mut cx.global_mut::<Store>().links;
    let Some(link) = links.links.get_mut(&platform) else {
        return;
    };
    // While a list is on its way, the end of that comes back here.
    if link.reading.is_none() && link.due.is_none() && link.read_at.is_some_and(|at| at <= now) {
        link.due = Some(waits);
    }
}

fn read_friends(cx: &mut App, platform: Platform) {
    let now = cx.background_executor().now();
    let links = &mut cx.global_mut::<Store>().links;
    let Some(link) = links.links.get_mut(&platform) else {
        return;
    };
    if link.reading.is_some() || link.stop.is_stopped() {
        return;
    }
    link.live.wants_list = false;
    link.awaits_friend = false;
    link.is_back = false;
    link.read_at = Some(now);
    link.lists.push_back(now);
    if link.lists.len() > LISTS_AN_HOUR {
        link.lists.pop_front();
    }
    link.due = None;
    let asked = link.live.now();
    let long_sleeps = links.long_sleeps;
    let (adapter, caller) = (link.adapter.clone(), link.caller(Urgency::Soon));
    let roster = away(cx, move || adapter.friends(&caller));
    let reading = cx.spawn(async move |cx| {
        let roster = roster.await;
        cx.update(|cx| {
            let now = cx.background_executor().now();
            let Store { data, links, .. } = cx.global_mut::<Store>();
            let Some(link) = links.links.get_mut(&platform) else {
                return;
            };
            link.reading = None;
            link.read_at = Some(now);
            let problem = match roster {
                Err(Problem::Stopped) => return,
                Ok(mut roster) => {
                    link.awaits_places = roster.has_presence && links.long_sleeps != long_sleeps;
                    if link.awaits_places {
                        // It comes in parts, and some can be from before.
                        for friend in &mut roster.friends {
                            friend.lose();
                        }
                        link.live.wants_list = true;
                    }
                    let was_partial = mem::replace(&mut link.is_partial, !roster.complete);
                    link.owes_rest = link.is_partial && !was_partial;
                    link.list_lasts = with_jitter(if link.owes_rest {
                        REST_OF_FRIENDS_AFTER
                    } else {
                        FRIENDS_AGAIN_AFTER
                    });
                    link.has_list = true;
                    link.had_all |= !link.is_partial;
                    link.live.read(data, roster, asked);
                    None
                }
                Err(problem) => Some(problem),
            };
            if problem == Some(Problem::Offline) {
                // Then none of it got there.
                link.lists.pop_back();
            }
            if let Some(problem) = problem {
                logbook::write_why("The friends could not be read", &(platform, problem));
            }
            link.trouble = problem;
            link.failures = problem.map_or(0, |_| link.failures.saturating_add(1));
            if problem == Some(Problem::Ended) {
                Links::doubt(cx, platform);
            }
            settle(cx, platform, Fresh::default());
        });
    });
    let links = &mut cx.global_mut::<Store>().links;
    if let Some(link) = links.links.get_mut(&platform) {
        link.reading = Some(reading);
    }
    cx.refresh_windows();
}

/// Asks about the newest place VRX does not know, one after the other.
fn look_up_next(cx: &mut App, platform: Platform) {
    let store = cx.global_mut::<Store>();
    let Some(link) = store.links.links.get_mut(&platform) else {
        return;
    };
    if link.looking_up.is_some() || link.look_ups_wait || link.stop.is_stopped() {
        return;
    }
    let by = link.looks_up();
    let Some((one, caller, is_mine)) = link.next_look_up(platform, &store.data) else {
        return;
    };
    let adapter = link.adapter.clone();
    let history = store.history.clone();
    // An instance is only for now, so only worlds are on file.
    let on_file = match by {
        LooksUp::Worlds => Some(history.world(cx, platform, &one.place.world_id)),
        LooksUp::Instances => None,
    };
    let looking_up = cx.spawn(async move |cx| {
        let on_file = match on_file {
            Some(on_file) => on_file.await.flatten(),
            None => None,
        };
        let asked = by.key(&one.place).to_owned();
        let known = match on_file {
            Some(known) => Ok(known),
            None => {
                let place = one.place.clone();
                let asks = cx.update(|cx| away(cx, move || adapter.look_up(&caller, &place)));
                let known = asks.await;
                if let Ok(known) = &known {
                    history.keep_world(platform, known);
                }
                known
            }
        };
        cx.update(|cx| {
            let Store { data, links, .. } = cx.global_mut::<Store>();
            let Some(link) = links.links.get_mut(&platform) else {
                return;
            };
            link.looking_up = None;
            match known {
                Ok(mut known) => {
                    let world = known.world.clone();
                    // Only the history wants to know who was there.
                    let here = mem::take(&mut known.here);
                    if by == LooksUp::Instances && link.keeps_rooms {
                        link.following.saw(&asked, here, SystemTime::now());
                    }
                    let named = data.learn(platform, &asked, known, by);
                    history.name_world(&link.owner(platform), named, world);
                }
                Err(Problem::Stopped) if link.stop.is_stopped() => return,
                // Only this one is not wanted anymore.
                Err(Problem::Stopped) => {}
                Err(Problem::Ended) => {
                    link.look_ups_wait = true;
                    Links::doubt(cx, platform);
                }
                Err(problem) if problem.passes() => {
                    if !is_mine {
                        link.look_up_later(one, problem);
                    }
                    link.look_ups_wait = true;
                }
                Err(_) => {
                    link.refused.insert(asked);
                }
            }
            alerts::tell_named(cx, platform);
            follow_me(cx, platform);
            cx.refresh_windows();
            look_up_next(cx, platform);
        });
    });
    let links = &mut cx.global_mut::<Store>().links;
    if let Some(link) = links.links.get_mut(&platform) {
        link.looking_up = Some(looking_up);
    }
}

/// When entries become too old to keep, if it is `now`. `None` keeps them all.
pub fn oldest_kept(keep: KeepFor, now: SystemTime) -> Option<SystemTime> {
    let days = match keep {
        // What happens now stays until VRX closes.
        KeepFor::Session | KeepFor::Forever => return None,
        KeepFor::Month | KeepFor::Quarter | KeepFor::Year => keep.days()?,
    };
    Some(now - Duration::from_secs(days * 24 * 60 * 60))
}

#[cfg(test)]
mod tests {
    use gpui::TestAppContext;
    use vrx_core::{Event, Friend, Happening, Secret, Whereabouts};

    use super::*;
    use crate::{
        pretend,
        settings::SettingsFile,
        start::{set_up_sample, tests::Vrx},
    };

    const PLATFORM: Platform = Platform::ALL[0];

    fn vrx(signed_in: bool) -> Vrx {
        let cx = TestAppContext::single();
        cx.update(|cx| set_up_sample(cx, signed_in)).unwrap();
        cx.run_until_parked();
        Vrx(cx)
    }

    fn sign_in(cx: &TestAppContext, name: &str) {
        cx.update(|cx| Accounts::sign_in(cx, PLATFORM, name.into(), Secret::new("key")));
        cx.run_until_parked();
    }

    fn sign_out(cx: &TestAppContext) {
        cx.update(|cx| Accounts::sign_out(cx, PLATFORM));
        cx.run_until_parked();
    }

    fn count(cx: &TestAppContext) -> usize {
        let on = |entry: &&Entry| entry.event.platform == PLATFORM;
        cx.read(|cx| Store::of(cx).data.events.iter().filter(on).count())
    }

    /// Puts this many entries on the file of an account.
    fn did(cx: &TestAppContext, name: &str, many: i64) {
        let entry = |id| Entry {
            id,
            event: Event {
                platform: PLATFORM,
                friend_id: "mica".into(),
                name: "Mica".into(),
                what: Happening::Offline,
                at: SystemTime::now(),
            },
            nameless: None,
        };
        cx.update(|cx| {
            let owner = Owner {
                platform: PLATFORM,
                account: pretend::session(name, "key").account.id,
            };
            let entries = (1..=many).map(entry).collect();
            Store::of(cx).history.add(&owner, entries);
        });
        cx.run_until_parked();
    }

    #[test]
    fn every_friend_gets_the_name_of_their_world() {
        let cx = vrx(true);
        cx.read(|cx| {
            let friends = Store::of(cx).data.friends().values();
            let places: Vec<_> = friends.filter_map(|one| one.joinable_place()).collect();
            assert!(!places.is_empty());
            assert!(places.iter().all(|place| !place.world.is_empty()));
        });
    }

    /// After a no, a press does not ask for the list sooner than for anything else.
    #[test]
    fn a_refused_list_is_not_read_again_in_a_hurry() {
        let cx = vrx(true);
        let refresh = || cx.update(|cx| Links::refresh(cx, PLATFORM));
        for (trouble, first) in [
            (Problem::ServiceDown, REFRESH_AGAIN_AFTER),
            (Problem::Refused, REFUSED_AGAIN_AFTER),
        ] {
            cx.update(|cx| {
                let now = cx.background_executor().now();
                let links = &mut cx.global_mut::<Store>().links.links;
                let link = links.get_mut(&PLATFORM).unwrap();
                (link.trouble, link.read_at, link.reading) = (Some(trouble), Some(now), None);
            });
            let second = Duration::from_secs(1);
            cx.executor().advance_clock(first - second);
            assert!(!refresh(), "{trouble:?}");
            cx.executor().advance_clock(second);
            assert!(refresh(), "{trouble:?}");
        }
    }

    #[test]
    fn what_the_file_did_not_say_can_be_read_again() {
        let cx = vrx(false);
        did(&cx, "Rin", 450);
        let history = cx.update(pretend::break_history);
        sign_in(&cx, "Rin");
        let forgot = || cx.read(|cx| Store::of(cx).links.forgot(PLATFORM));
        assert!(forgot() && count(&cx) == 0);
        cx.update(|cx| {
            cx.global_mut::<Store>().history = history;
            Links::remember_again(cx);
        });
        cx.run_until_parked();
        assert!(!forgot());
        // The rest stays on file until somebody looks for it.
        assert_eq!(count(&cx), FIRST_PAGE);
        assert!(cx.read(|cx| Store::of(cx).data.goes_on.contains_key(&PLATFORM)));
    }

    #[test]
    fn what_is_deleted_while_it_is_read_does_not_come_back() {
        let cx = vrx(false);
        did(&cx, "Rin", 450);
        sign_in(&cx, "Rin");
        cx.update(|cx| {
            Links::look_back(cx, 450);
            Store::keep_for(cx, KeepFor::Session);
        });
        cx.run_until_parked();
        assert_eq!(count(&cx), 0);
        assert!(cx.read(|cx| Store::of(cx).data.goes_on.is_empty()));
    }

    /// The same account goes on after a sign-out that did not work.
    #[test]
    fn a_new_link_knows_nothing_of_where_friends_are() {
        let cx = vrx(true);
        for &platform in Platform::ALL {
            let joinable = |cx: &App| {
                let friends = Store::of(cx).data.friends().values();
                let there = friends.filter(|one| one.platform == platform);
                there.filter(|one| one.joinable_place().is_some()).count()
            };
            let before = cx.read(joinable);
            assert!(before > 0);
            cx.update(|cx| {
                cx.global_mut::<Store>().links.pause(platform);
                Links::follow(cx);
                assert_eq!(joinable(cx), 0);
            });
            cx.run_until_parked();
            assert_eq!(cx.read(joinable), before, "the new link says it again");
        }
    }

    #[test]
    fn another_account_sees_nothing_of_the_last_one() {
        let cx = vrx(false);
        did(&cx, "Rin", 3);
        sign_in(&cx, "Rin");
        assert_eq!(count(&cx), 3);
        sign_out(&cx);
        assert_eq!(count(&cx), 0);
        sign_in(&cx, "Kai");
        assert_eq!(count(&cx), 0);
        sign_out(&cx);
        sign_in(&cx, "Rin");
        assert_eq!(count(&cx), 3, "it is still on file for them");
    }

    /// How many times VRX reads the list of friends in each of these hours, a minute
    /// short, while the connection breaks off after so many seconds again and again.
    fn lists(key: &str, breaks_after: u64) -> [usize; 5] {
        let cx = TestAppContext::single();
        let (asked, _) = cx.update(|cx| set_up_sample(cx, false)).unwrap();
        cx.run_until_parked();
        let cx = Vrx(cx);
        cx.update(|cx| Accounts::sign_in(cx, PLATFORM, "Rin".into(), Secret::new(key)));
        cx.run_until_parked();
        std::array::from_fn(|_| {
            for _ in 0..59 * 60 / (breaks_after + 6) {
                let wait = |seconds| {
                    cx.executor().advance_clock(Duration::from_secs(seconds));
                    cx.run_until_parked();
                    cx.update(|cx| Links::minute(cx, true));
                    cx.run_until_parked();
                };
                wait(breaks_after);
                let lasted = Duration::from_secs(breaks_after);
                cx.update(|cx| cut_off(cx, PLATFORM, Problem::Offline, lasted));
                wait(6);
                cx.update(|cx| hear(cx, PLATFORM, vec![News::Connected]));
                cx.run_until_parked();
            }
            asked.take().get("friends").copied().unwrap_or_default()
        })
    }

    /// Every new connection is a reason to read it again. So is one that did not come,
    /// or not whole.
    #[test]
    fn nothing_makes_vrx_read_more_lists_than_it_may() {
        for breaks_after in [66, 600, 58 * 60] {
            let [first, rest @ ..] = lists("key", breaks_after);
            assert!((1..=LISTS_AN_HOUR).contains(&first), "{first} at first");
            assert!(rest.iter().all(|count| *count <= 2), "{rest:?} after that");
            let all = lists(pretend::MOODY, breaks_after);
            assert!(all.iter().all(|count| *count <= LISTS_AN_HOUR), "{all:?}");
            assert!(all.iter().sum::<usize>() >= all.len(), "{all:?}");
        }
        let [first, ..] = lists(pretend::SILENT, 66);
        assert!(first <= 9, "{first} that never got there");
    }

    #[test]
    fn a_line_that_was_steady_brings_the_list_at_once() {
        let cx = TestAppContext::single();
        let (asked, _) = cx.update(|cx| set_up_sample(cx, true)).unwrap();
        cx.run_until_parked();
        let cx = Vrx(cx);
        let breaks_after = |seconds| {
            let lasted = Duration::from_secs(seconds);
            cx.executor().advance_clock(lasted);
            cx.update(|cx| {
                cut_off(cx, PLATFORM, Problem::Offline, lasted);
                hear(cx, PLATFORM, vec![News::Connected]);
            });
            cx.run_until_parked();
            asked.take().get("friends").copied().unwrap_or_default()
        };
        asked.take();
        assert_eq!(breaks_after(2 * 60 * 60), 1);
        assert_eq!(breaks_after(30), 0, "it has just come");
    }

    #[test]
    fn only_a_clock_that_stood_still_says_that_the_computer_slept() {
        let (at, clock) = (Instant::now(), SystemTime::now());
        let seconds = Duration::from_secs;
        let after = |awake, passed| slept((at, clock), (at + awake, clock + passed));
        assert_eq!(after(seconds(600), seconds(7800)), Some(seconds(7200)));
        assert_eq!(after(seconds(600), seconds(630)), None);
        assert_eq!(
            after(seconds(600), seconds(10)),
            None,
            "somebody set it back"
        );
        let earlier = clock - seconds(9000);
        assert_eq!(slept((at, clock), (at + seconds(600), earlier)), None);
    }

    /// Somebody looks for ten minutes and closes the lid, again and again. `slept` is what
    /// passes in between. Gives back how often each look brought the list.
    fn looks(times: usize, slept: Duration) -> Vec<usize> {
        let cx = TestAppContext::single();
        let (asked, _) = cx.update(|cx| set_up_sample(cx, true)).unwrap();
        cx.run_until_parked();
        let cx = Vrx(cx);
        asked.take();
        let mut looks = Vec::new();
        for _ in 0..times {
            cx.update(|cx| {
                Links::slept(cx, slept);
                cx.global_mut::<Store>().links.woke_at = None;
                Links::wake(cx);
            });
            for _ in 0..10 {
                cx.executor().advance_clock(Duration::from_secs(60));
                cx.run_until_parked();
            }
            looks.push(asked.take().get("friends").copied().unwrap_or_default());
        }
        looks
    }

    #[test]
    fn every_look_after_a_sleep_brings_the_list() {
        let hours = Duration::from_secs(3 * 60 * 60);
        assert_eq!(looks(7, hours), [1; 7]);
        // An hour in which the lid was hardly closed is still an hour. One list is from
        // before the first look.
        let lists: usize = looks(6, Duration::ZERO).iter().sum();
        assert_eq!(lists, LISTS_AN_HOUR - 1);
    }

    /// Nobody may be sent to where a friend was the evening before.
    #[test]
    fn a_long_sleep_leaves_nobody_where_they_were() {
        let cx = TestAppContext::single();
        cx.update(|cx| set_up_sample(cx, true)).unwrap();
        cx.run_until_parked();
        let cx = Vrx(cx);
        let can_be_joined = || {
            cx.read(|cx| {
                let friends = Store::of(cx).data.friends().values();
                let theirs = friends.filter(|friend| friend.platform == PLATFORM);
                theirs.filter_map(Friend::joinable_place).count()
            })
        };
        let hide = || {
            cx.read(|cx| {
                let friends = Store::of(cx).data.friends().values();
                let hide = friends.filter(|friend| friend.whereabouts() == Whereabouts::Private);
                hide.count()
            })
        };
        let (all, hid) = (can_be_joined(), hide());
        assert!(all > 0);
        // A system does not always say that it woke up. Then VRX sees it by itself.
        let unsaid: fn(&mut App) = |cx| Links::minute(cx, false);
        // VRX looks when it opens, so the first sleep counts before a minute is over.
        assert!(cx.read(|cx| Store::of(cx).links.clocks.is_some()));
        let is_unknown = || {
            let now = cx.executor().now();
            cx.read(|cx| Store::of(cx).links.places(PLATFORM, now)) != Places::Known
        };
        for (slept, wakes, stay) in [
            (PLACES_LAST / 2, Links::wake as fn(&mut App), all),
            (PLACES_LAST / 2, unsaid, all),
            (PLACES_LAST, Links::wake, 0),
            (PLACES_LAST, unsaid, 0),
        ] {
            cx.update(|cx| {
                Links::sleeps(cx, slept);
                wakes(cx);
            });
            assert_eq!(can_be_joined(), stay, "{slept:?}");
            assert_eq!(is_unknown(), stay == 0);
            assert_eq!(hide(), hid, "nobody hides because the computer slept");
            cx.executor().advance_clock(Duration::from_secs(10));
            cx.run_until_parked();
            assert_eq!(can_be_joined(), all, "the list says it again");
            assert!(!is_unknown());
        }
        // One that was on its way then says where they were. The ones until now do not count
        // anymore.
        cx.executor().advance_clock(Duration::from_secs(60 * 60));
        cx.update(|cx| {
            assert!(Links::refresh(cx, PLATFORM));
            Links::sleeps(cx, PLACES_LAST);
            Links::wake(cx);
        });
        cx.run_until_parked();
        let is_reading = cx.read(|cx| Store::of(cx).links.is_reading(PLATFORM));
        assert_eq!((is_reading, can_be_joined(), hide()), (false, 0, hid));
        assert!(is_unknown());
        cx.executor().advance_clock(REFRESH_AGAIN_AFTER);
        cx.run_until_parked();
        assert_eq!(can_be_joined(), all, "and the next one where they are");
        assert!(!is_unknown());
    }

    /// A connection can be there and say nothing, or break off again and again. Either way,
    /// it is not on its way for good.
    #[test]
    fn who_is_online_is_only_on_its_way_for_a_while() {
        let other = Platform::ALL[1];
        for breaks_off in [false, true] {
            let cx = TestAppContext::single();
            cx.update(|cx| set_up_sample(cx, true)).unwrap();
            cx.run_until_parked();
            let cx = Vrx(cx);
            let state = || {
                let now = cx.executor().now();
                cx.read(|cx| {
                    let links = &Store::of(cx).links;
                    (
                        links.places(other, now),
                        links.lacks_who_is_online(other, now),
                    )
                })
            };
            let connects = || cx.update(|cx| hear(cx, other, vec![News::Connected]));
            let ends = || {
                cx.update(|cx| cut_off(cx, other, Problem::Offline, Duration::ZERO));
            };
            assert_eq!(state(), (Places::Known, false));
            ends();
            assert_eq!(state(), (Places::Loading, false));
            connects();
            for _ in 0..4 {
                assert_eq!(state(), (Places::Loading, false));
                cx.executor().advance_clock(OUT_OF_TOUCH_AFTER / 4);
                if breaks_off {
                    ends();
                    connects();
                }
            }
            assert_eq!(state(), (Places::Missing, true));
            cx.update(|cx| hear(cx, other, vec![News::Online(Vec::new())]));
            assert_eq!(state(), (Places::Known, false));
        }
    }

    /// While the computer's clock is wrong and ahead, everything looks too old.
    #[test]
    fn nothing_is_too_old_right_after_the_clock_leapt() {
        let cx = TestAppContext::single();
        let (asked, _) = cx.update(|cx| set_up_sample(cx, false)).unwrap();
        cx.run_until_parked();
        let cx = Vrx(cx);
        let day = Duration::from_secs(24 * 60 * 60);
        let old = Entry {
            id: 1,
            event: Event {
                platform: PLATFORM,
                friend_id: "mica".into(),
                name: "Mica".into(),
                what: Happening::Offline,
                at: SystemTime::now() - 100 * day,
            },
            nameless: None,
        };
        cx.update(|cx| cx.global_mut::<Store>().data.note(vec![old]));
        // What a platform said the last time that VRX was open.
        let before = SystemTime::now() - 100 * day;
        let by = cx.read(|cx| Store::of(cx).history.time_by(before, Some(before)));
        cx.run_until_parked();
        assert!(cx.foreground_executor().block_test(by) <= Some(before));
        let tidies = || {
            cx.update(|cx| {
                cx.global_mut::<Store>().links.tidied = None;
                Links::minute(cx, true);
            });
            cx.run_until_parked();
            count(&cx) == 0
        };
        assert!(!tidies());
        assert!(!tidies(), "an hour says nothing either");
        cx.update(|cx| Store::keep_for(cx, KeepFor::Month));
        assert!(!tidies(), "nor does the user know what time it is");
        asked.say_that_it_is(Some(before));
        assert!(
            !tidies(),
            "a platform does, and says that the clock is wrong"
        );
        asked.say_that_it_is(Some(SystemTime::now()));
        assert!(tidies(), "or that it is right");
    }

    #[test]
    fn the_list_comes_as_soon_as_the_line_is_back() {
        let cx = TestAppContext::single();
        let (asked, _) = cx.update(|cx| set_up_sample(cx, true)).unwrap();
        cx.run_until_parked();
        let cx = Vrx(cx);
        let answers_to = |key: &str| {
            cx.update(|cx| {
                let links = &mut cx.global_mut::<Store>().links;
                links.links.get_mut(&PLATFORM).unwrap().session.key = Secret::new(key);
            });
        };
        let lists = || asked.take().get("friends").copied().unwrap_or_default();
        let minutes = |many: usize| {
            for _ in 0..many {
                cx.executor().advance_clock(Duration::from_secs(60));
                cx.update(|cx| Links::minute(cx, true));
                cx.run_until_parked();
            }
        };
        minutes(20);
        answers_to(pretend::SILENT);
        cx.update(|cx| {
            let lasted = Duration::from_secs(20 * 60);
            cut_off(cx, PLATFORM, Problem::Offline, lasted);
        });
        // The hourly list falls into it, and then every try takes longer.
        minutes(120);
        let has_failed = |cx: &App| {
            let answer = Store::of(cx).links.list(PLATFORM);
            answer == Some(Answer::Here(Some(Problem::Offline)))
        };
        assert!(cx.read(has_failed));
        // Right after a try, so that the next one is minutes away.
        lists();
        while lists() == 0 {
            minutes(1);
        }
        answers_to("key");
        minutes(1);
        assert!(cx.read(has_failed));
        cx.update(|cx| hear(cx, PLATFORM, vec![News::Connected]));
        cx.run_until_parked();
        assert_eq!(lists(), 1);
        assert!(!cx.read(has_failed));
    }

    /// The line stays, but the list gets no answer. That VRX was away once is a reason for
    /// one try, not for one with everything that the platform says from then on.
    #[test]
    fn a_line_that_stays_is_no_reason_to_try_more_often() {
        let cx = TestAppContext::single();
        let (asked, _) = cx.update(|cx| set_up_sample(cx, true)).unwrap();
        cx.run_until_parked();
        let cx = Vrx(cx);
        cx.update(|cx| {
            let links = &mut cx.global_mut::<Store>().links;
            let link = links.links.get_mut(&PLATFORM).unwrap();
            assert!(link.is_connected);
            link.session.key = Secret::new(pretend::SILENT);
        });
        let lists = || asked.take().get("friends").copied().unwrap_or_default();
        lists();
        let hour = || {
            for minute in 0..60 {
                cx.executor().advance_clock(Duration::from_secs(60));
                cx.update(|cx| {
                    Links::minute(cx, true);
                    if minute % 2 == 0 {
                        hear(cx, PLATFORM, vec![News::OtherFriends]);
                    }
                });
                cx.run_until_parked();
            }
            assert!(cx.read(|cx| Store::of(cx).links.is_connected(PLATFORM)));
            lists()
        };
        let first = hour();
        assert!((1..=9).contains(&first), "{first} at first");
        let usual = hour();
        assert!((1..=6).contains(&usual), "{usual} after that");
        cx.update(|cx| {
            let lasted = Duration::from_secs(2 * 60 * 60);
            cut_off(cx, PLATFORM, Problem::Offline, lasted);
            hear(cx, PLATFORM, vec![News::Connected]);
        });
        cx.run_until_parked();
        let back = lists() + hour();
        assert!(back <= usual + 1, "{back} once it was back");
    }

    /// The list was empty by mistake. When it comes back with everybody, only the one whom
    /// the user accepted is new.
    #[test]
    fn only_whom_the_user_accepted_is_new_after_an_empty_list() {
        let cx = vrx(true);
        let pixel = cx.update(|cx| {
            let Store { data, links, .. } = cx.global_mut::<Store>();
            let on = |friend: &&vrx_core::Friend| friend.platform == PLATFORM;
            let pixel = data.friends().values().find(on).unwrap().clone();
            data.forget(PLATFORM);
            let link = links.links.get_mut(&PLATFORM).unwrap();
            link.live = Live::new(PLATFORM, link.adapter.looks_up(), "me", Vec::new());
            let nobody = vrx_platforms::Roster {
                friends: Vec::new(),
                complete: true,
                only_named: Vec::new(),
                has_presence: true,
                mine: None,
            };
            link.live.read(data, nobody, 0);
            pixel
        });
        let request = vrx_core::InboxItem {
            platform: PLATFORM,
            id: "request".into(),
            from: pixel.name.clone(),
            from_id: pixel.id.clone(),
            what: vrx_core::Request::Friend,
            at: SystemTime::now(),
        };
        cx.update(|cx| crate::acts::Acts::answer(cx, request, true));
        cx.run_until_parked();
        cx.update(|cx| hear(cx, PLATFORM, vec![News::OtherFriends]));
        for _ in 0..2 {
            cx.executor().advance_clock(Duration::from_secs(60));
            cx.run_until_parked();
        }
        cx.read(|cx| {
            let data = &Store::of(cx).data;
            let on = |friend: &&vrx_core::Friend| friend.platform == PLATFORM;
            assert!(data.friends().values().filter(on).count() > 1);
            let new = data.events.iter().map(|entry| &entry.event);
            let new =
                new.filter(|event| event.platform == PLATFORM && event.what == Happening::Added);
            let new: Vec<&str> = new.map(|event| event.friend_id.as_str()).collect();
            assert_eq!(new, [pixel.id.as_str()]);
        });
    }

    /// On a platform that only says that the list is another one, each new friend takes a
    /// list. What others do does not count as the user's own wish.
    #[test]
    fn whom_the_user_accepts_shows_up_however_many_lists_there_were() {
        let cx = TestAppContext::single();
        let (asked, _) = cx.update(|cx| set_up_sample(cx, true)).unwrap();
        cx.run_until_parked();
        let cx = Vrx(cx);
        let lists = || asked.take().get("friends").copied().unwrap_or_default();
        let round = |accepts: bool| {
            let request = vrx_core::InboxItem {
                platform: PLATFORM,
                id: "request".into(),
                from: "Pixel".into(),
                from_id: "pixel".into(),
                what: vrx_core::Request::Friend,
                at: SystemTime::now(),
            };
            cx.update(|cx| crate::acts::Acts::answer(cx, request, accepts));
            cx.run_until_parked();
            cx.update(|cx| hear(cx, PLATFORM, vec![News::OtherFriends]));
            for _ in 0..2 {
                cx.executor().advance_clock(Duration::from_secs(60));
                cx.run_until_parked();
            }
            lists()
        };
        lists();
        assert_eq!(std::array::from_fn(|_| round(true)), [1; 6]);
        assert_eq!(std::array::from_fn(|_| round(false)), [0; 3]);
    }

    /// How many times VRX asks in half an hour for a list that never comes whole, while
    /// nobody sees it.
    #[test]
    fn the_rest_of_a_list_is_asked_for_once_also_when_nobody_sees_vrx() {
        let cx = TestAppContext::single();
        let (asked, _) = cx.update(|cx| set_up_sample(cx, false)).unwrap();
        cx.run_until_parked();
        let cx = Vrx(cx);
        cx.update(|cx| Accounts::sign_in(cx, PLATFORM, "Rin".into(), Secret::new(pretend::GAPS)));
        cx.run_until_parked();
        let lists = || asked.take().get("friends").copied().unwrap_or_default();
        assert_eq!(lists(), 1);
        for _ in 0..30 {
            cx.executor().advance_clock(Duration::from_secs(60));
            cx.run_until_parked();
        }
        assert_eq!(lists(), 1);
    }

    /// Two friends go to places VRX does not know, and the platform never says anything
    /// about the newer one.
    #[test]
    fn a_place_that_gets_no_answer_does_not_hold_up_the_others() {
        for &platform in Platform::ALL {
            let cx = TestAppContext::single();
            let (asked, _) = cx.update(|cx| set_up_sample(cx, true)).unwrap();
            cx.run_until_parked();
            let cx = Vrx(cx);
            let by = cx.read(|cx| Store::of(cx).links.looks_up(platform).unwrap());
            let goes = |cx: &mut App, who: &str, to: &str| {
                let place = Place {
                    world_id: if by == LooksUp::Worlds { to } else { "" }.into(),
                    world: String::new(),
                    instance_id: to.into(),
                    access: vrx_core::AccessTier::Public.on(platform),
                };
                let online = vrx_core::Presence::InGame;
                let mut friend = vrx_core::Friend::new(platform, who.into(), who.into(), online)
                    .in_place(Some(place));
                friend.status = Some(UserStatus::Online);
                hear(cx, platform, vec![News::Added(friend)]);
            };
            let look_ups = || {
                cx.run_until_parked();
                asked.take().get("look_up").copied().unwrap_or_default()
            };
            let minutes = |many: usize| {
                for _ in 0..many {
                    cx.executor().advance_clock(Duration::from_secs(60));
                    cx.run_until_parked();
                }
            };
            look_ups();
            // Nobody has to know either of these anymore when their turn comes.
            cx.update(|cx| {
                goes(cx, "ash", pretend::LOST);
                goes(cx, "bo", "nowhere");
                goes(cx, "cy", pretend::LOST);
            });
            assert_eq!(look_ups(), 1, "that one gets no answer");
            minutes(1);
            assert_eq!(look_ups(), 2, "the other one has its turn, then this again");
            minutes(30);
            assert_eq!(look_ups(), 4, "but less and less often");
            minutes(180);
            assert_eq!(look_ups(), 1, "and not without end");
            cx.update(|cx| goes(cx, "di", pretend::LOST));
            assert_eq!(look_ups(), 1, "somebody else is there");
            cx.update(|cx| {
                for who in ["ash", "cy", "di"] {
                    hear(cx, platform, vec![News::Offline(who.into())]);
                }
                cx.global_mut::<Store>().data.clear(|_| true);
            });
            minutes(5);
            assert_eq!(look_ups(), 0, "nobody is there anymore");
        }
    }

    /// The platform is broken for some minutes while the live connection stays.
    #[test]
    fn a_world_gets_its_name_when_the_platform_is_back() {
        let sample = crate::sample::sample().unwrap();
        for &platform in Platform::ALL {
            let cx = TestAppContext::single();
            let (asked, _) = cx.update(|cx| set_up_sample(cx, true)).unwrap();
            cx.run_until_parked();
            let cx = Vrx(cx);
            let looks_up = |cx: &mut App, key: &str| {
                let links = &mut cx.global_mut::<Store>().links;
                links.links.get_mut(&platform).unwrap().session.key = Secret::new(key);
            };
            let minutes = |many: usize| {
                for _ in 0..many {
                    cx.executor().advance_clock(Duration::from_secs(60));
                    cx.run_until_parked();
                }
            };
            // Nobody was in these so far.
            let places = cx.read(|cx| {
                let store = Store::of(cx);
                let by = store.links.looks_up(platform).unwrap();
                let worlds = sample.worlds.iter().filter(|one| one.platform == platform);
                let places = worlds.filter_map(|world| {
                    let room = world.rooms.first()?;
                    let world_id = match by {
                        LooksUp::Worlds => world.id.clone(),
                        LooksUp::Instances => String::new(),
                    };
                    let place = Place {
                        world_id,
                        world: String::new(),
                        instance_id: room.id.clone(),
                        access: vrx_core::AccessTier::Public.on(platform),
                    };
                    (!store.data.knows(&place, by)).then_some((place, world.name.clone()))
                });
                places.take(3).collect::<Vec<_>>()
            });
            assert!(!places.is_empty());
            asked.take();
            cx.update(|cx| {
                looks_up(cx, pretend::DOWN);
                let who = places.iter().enumerate().map(|(index, (place, _))| {
                    let (id, online) = (format!("new-{index}"), vrx_core::Presence::InGame);
                    let mut friend = vrx_core::Friend::new(platform, id.clone(), id, online)
                        .in_place(Some(place.clone()));
                    friend.status = Some(UserStatus::Online);
                    News::Added(friend)
                });
                let who = who.collect();
                hear(cx, platform, who);
            });
            cx.run_until_parked();
            minutes(9);
            let look_ups = asked.take().get("look_up").copied().unwrap_or_default();
            assert!(
                (4..=10).contains(&look_ups),
                "{look_ups} while it is broken"
            );
            cx.update(|cx| looks_up(cx, "key"));
            minutes(9);
            cx.read(|cx| {
                let friends = Store::of(cx).data.friends();
                for (index, (_, name)) in places.iter().enumerate() {
                    let friend = &friends[&Key::new(platform, &format!("new-{index}"))];
                    assert_eq!(&friend.joinable_place().unwrap().world, name);
                }
            });
        }
    }

    /// The live connection is refused, and so is every question about the sign-in.
    #[test]
    fn a_sign_in_nobody_answers_about_is_not_asked_about_without_end() {
        let cx = TestAppContext::single();
        let (asked, _) = cx.update(|cx| set_up_sample(cx, false)).unwrap();
        cx.run_until_parked();
        let cx = Vrx(cx);
        cx.update(|cx| Accounts::sign_in(cx, PLATFORM, "Rin".into(), Secret::new(pretend::DOWN)));
        cx.run_until_parked();
        let checks_in_a_quarter = || {
            for _ in 0..15 {
                cx.executor().advance_clock(Duration::from_secs(60));
                cx.update(|cx| cut_off(cx, PLATFORM, Problem::Ended, Duration::ZERO));
                cx.run_until_parked();
            }
            asked.take().get("check").copied().unwrap_or_default()
        };
        asked.take();
        for _ in 0..2 {
            assert_eq!(std::array::from_fn(|_| checks_in_a_quarter()), [2, 1, 0, 0]);
            let standing = |cx: &App| Store::of(cx).accounts.standing(PLATFORM).cloned();
            assert!(matches!(cx.read(standing), Some(Standing::SignedIn(_))));
            cx.update(|cx| hear(cx, PLATFORM, vec![News::Connected]));
        }
    }

    /// The live connection is refused again and again. That can be about it alone.
    #[test]
    fn a_refused_connection_is_a_reason_to_ask_once_until_it_works_again() {
        let cx = TestAppContext::single();
        let (asked, _) = cx.update(|cx| set_up_sample(cx, false)).unwrap();
        cx.run_until_parked();
        let cx = Vrx(cx);
        let checks = |refused: usize| {
            for _ in 0..refused {
                cx.executor().advance_clock(DOUBT_AGAIN_AFTER);
                cx.update(|cx| cut_off(cx, PLATFORM, Problem::Ended, Duration::ZERO));
                cx.run_until_parked();
            }
            asked.take().get("check").copied().unwrap_or_default()
        };
        let sign_in = |key: &str| {
            cx.update(|cx| Accounts::sign_in(cx, PLATFORM, "Rin".into(), Secret::new(key)));
            cx.run_until_parked();
        };
        sign_in("key");
        for _ in 0..2 {
            assert_eq!(checks(5), 1);
            cx.update(|cx| hear(cx, PLATFORM, vec![News::Connected]));
        }
        sign_out(&cx);
        // The first answers say nothing about the sign-in, so VRX has to ask again.
        sign_in(pretend::BREAKS);
        let tries = usize::try_from(pretend::TIMES_AWAY).unwrap();
        assert_eq!(checks(5), tries + 1);
    }

    /// Where the user is, in an instance that VRX knows nothing of.
    fn in_my(cx: &App, platform: Platform, instance: &str) -> News {
        let mine = Store::of(cx).links.owner(platform).unwrap().account;
        let place = Place {
            world_id: String::new(),
            world: "Our room".into(),
            instance_id: instance.into(),
            access: vrx_core::AccessTier::Public.on(platform),
        };
        News::Here(mine, Some(place))
    }

    /// How often VRX asks about the instance the user is in, over ten minutes with news
    /// about it all the time.
    fn look_ups_of_mine(key: &str, keep: KeepFor) -> usize {
        let cx = TestAppContext::single();
        let (asked, _) = cx.update(|cx| set_up_sample(cx, false)).unwrap();
        cx.run_until_parked();
        let cx = Vrx(cx);
        let looks_up = |platform: &Platform| {
            cx.update(|cx| {
                Accounts::sign_in(cx, *platform, "Rin".into(), Secret::new(key));
                Store::keep_for(cx, keep);
            });
            cx.run_until_parked();
            let by = cx.read(|cx| Store::of(cx).links.looks_up(*platform));
            by == Some(LooksUp::Instances)
        };
        let platform = *Platform::ALL.iter().find(|one| looks_up(one)).unwrap();
        asked.take();
        for _ in 0..10 {
            cx.update(|cx| {
                hear(cx, platform, vec![News::Online(Vec::new())]);
                let mine = in_my(cx, platform, "mine");
                hear(cx, platform, vec![mine]);
            });
            cx.run_until_parked();
            cx.executor().advance_clock(Duration::from_secs(60));
            cx.update(|cx| Links::minute(cx, true));
            cx.run_until_parked();
        }
        asked.take().get("look_up").copied().unwrap_or_default()
    }

    #[test]
    fn vrx_asks_about_the_users_own_room_once_and_only_to_save_it() {
        for key in ["key", pretend::SILENT] {
            assert_eq!(look_ups_of_mine(key, KeepFor::Month), 1, "{key}");
            assert_eq!(look_ups_of_mine(key, KeepFor::Session), 0, "{key}");
        }
    }

    #[test]
    fn a_question_about_a_room_the_user_has_left_never_goes_out() {
        let cx = TestAppContext::single();
        let (asked, _) = cx.update(|cx| set_up_sample(cx, true)).unwrap();
        cx.run_until_parked();
        let cx = Vrx(cx);
        let platform = *Platform::ALL
            .iter()
            .find(|one| {
                let by = cx.read(|cx| Store::of(cx).links.looks_up(**one));
                by == Some(LooksUp::Instances)
            })
            .unwrap();
        let goes = |cx: &mut App, to: Option<&str>| {
            let to = to.map(|to| in_my(cx, platform, to));
            let everyone = std::iter::once(News::Online(Vec::new()));
            hear(cx, platform, everyone.chain(to).collect());
        };
        let look_ups = || {
            cx.run_until_parked();
            asked.take().get("look_up").copied().unwrap_or_default()
        };
        look_ups();
        cx.update(|cx| {
            goes(cx, Some("one"));
            // It waits in line, and this is all faster.
            goes(cx, None);
        });
        assert_eq!(look_ups(), 0, "the user left");
        cx.update(|cx| {
            goes(cx, Some("one"));
            goes(cx, Some("two"));
        });
        assert_eq!(look_ups(), 1, "only where the user is");
        cx.update(|cx| {
            goes(cx, Some("three"));
            cut_off(cx, platform, Problem::Offline, Duration::ZERO);
        });
        assert_eq!(look_ups(), 0, "nobody knows where the user is");
        cx.update(|cx| {
            goes(cx, Some("three"));
            Store::keep_for(cx, KeepFor::Session);
        });
        assert_eq!(look_ups(), 0, "nothing is saved");
        cx.update(|cx| Store::keep_for(cx, KeepFor::Month));
        assert_eq!(look_ups(), 1);
    }

    /// Otherwise the next start would take all of them for new.
    #[test]
    fn friends_are_known_again_once_something_is_kept() {
        let cx = vrx(true);
        let on_file = |keep| {
            cx.update(|cx| Store::keep_for(cx, keep));
            cx.run_until_parked();
            let before = cx.update(|cx| {
                let store = Store::of(cx);
                store
                    .history
                    .before(cx, &store.links.owner(PLATFORM).unwrap())
            });
            cx.run_until_parked();
            let before = cx.foreground_executor().block_test(before).unwrap();
            before.listed.len()
        };
        let friends = cx.read(|cx| Store::of(cx).links.links[&PLATFORM].live.listed().len());
        assert!(friends > 1);
        assert_eq!(on_file(KeepFor::Session), 0);
        assert_eq!(on_file(KeepFor::Quarter), friends);
    }

    /// How many entries of an account are in the file, and in memory.
    fn entries(cx: &TestAppContext) -> (usize, usize) {
        let on_file = cx.update(|cx| {
            let store = Store::of(cx);
            let owner = store.links.owner(PLATFORM).unwrap();
            let most = usize::MAX >> 1;
            store.history.entries(cx, &owner, Wanted::default(), most)
        });
        cx.run_until_parked();
        let on_file = cx.foreground_executor().block_test(on_file).unwrap();
        let in_memory = cx.read(|cx| {
            let entries = Store::of(cx).data.events.iter();
            entries.filter(|one| one.event.platform == PLATFORM).count()
        });
        (on_file.len(), in_memory)
    }

    /// What the page shows does not vanish with the next start.
    #[test]
    fn what_is_there_is_saved_once_something_is_kept() {
        let cx = vrx(true);
        cx.update(|cx| {
            Store::keep_for(cx, KeepFor::Session);
            pretend::takes_name(cx, PLATFORM, "Somebody else");
        });
        cx.run_until_parked();
        assert_eq!(entries(&cx), (0, 1));
        cx.update(|cx| Store::keep_for(cx, KeepFor::Quarter));
        cx.run_until_parked();
        assert_eq!(entries(&cx), (1, 1));
    }

    /// VRX goes on with a new history that knows all that VRX does, and lets go of the
    /// backups that have the rest.
    #[test]
    fn a_new_history_begins_with_what_vrx_knows() {
        let cx = vrx(true);
        let folder = std::env::temp_dir().join(format!("vrx-anew-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let file = folder.join("history.db");
        std::fs::write(&file, "damaged").unwrap();
        cx.update(|cx| {
            Store::change_settings(cx, |settings| settings.backup_mark = 7);
            let mine = in_my(cx, PLATFORM, "mine");
            hear(cx, PLATFORM, vec![News::Online(Vec::new()), mine]);
            pretend::use_history(cx, &file);
        });
        // The history says so from a thread of its own.
        cx.executor().allow_parking();
        let began = |cx: &App| Store::of(cx).settings.history_began_anew.clone();
        while cx.read(began).is_none() {
            cx.run_until_parked();
        }
        let (on_file, in_memory) = entries(&cx);
        assert!(on_file > 0 && on_file == in_memory);
        let (before, friends, mark) = cx.update(|cx| {
            let store = Store::of(cx);
            let owner = store.links.owner(PLATFORM).unwrap();
            let friends = store.links.links[&PLATFORM].live.listed().len();
            let mark = store.settings.backup_mark;
            (store.history.before(cx, &owner), friends, mark)
        });
        cx.run_until_parked();
        let before = cx.foreground_executor().block_test(before).unwrap();
        assert_eq!((before.listed.len(), mark), (friends, 0));
        // The user is still in the room they were in.
        cx.run_until_parked();
        let stays = stays(&cx);
        assert!(stays.len() == 1 && stays[0].room == "mine" && stays[0].gone.is_none());
        // Whoever sees VRX only after the next start hears of it, too.
        let settings = SettingsFile::open(&folder).unwrap();
        let saved = cx.update(|cx| {
            cx.global_mut::<Store>().saves_to(Some(settings.clone()));
            Store::save(cx)
        });
        assert!(cx.foreground_executor().block_test(saved));
        let next = settings.load().settings.history_began_anew.unwrap();
        assert_eq!(
            (next.file.as_str(), next.is_seen),
            ("history.damaged.db", false)
        );
        drop(cx);
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_room_counts_from_the_moment_rooms_are_saved() {
        let cx = vrx(true);
        cx.update(|cx| {
            Store::keep_for(cx, KeepFor::Session);
            let mine = in_my(cx, PLATFORM, "mine");
            hear(cx, PLATFORM, vec![News::Online(Vec::new()), mine]);
        });
        assert_eq!(stays(&cx).len(), 0);
        cx.update(|cx| Store::keep_for(cx, KeepFor::Month));
        cx.run_until_parked();
        let stays = stays(&cx);
        assert_eq!(stays.len(), 1);
        assert!(stays[0].room == "mine" && stays[0].gone.is_none());
    }

    fn stays(cx: &TestAppContext) -> Vec<crate::history::Stay> {
        let stays = cx.update(|cx| {
            let store = Store::of(cx);
            let search = crate::history::Search {
                of: vec![(store.links.owner(PLATFORM).unwrap(), Vec::new())],
                ..Default::default()
            };
            store.history.stays(cx, search, 3)
        });
        cx.run_until_parked();
        cx.foreground_executor().block_test(stays).unwrap()
    }

    #[test]
    fn every_room_counts_and_none_twice() {
        let cx = vrx(true);
        cx.update(|cx| {
            Store::keep_for(cx, KeepFor::Month);
            // Both come at once.
            let rooms = ["one", "two"].map(|room| in_my(cx, PLATFORM, room));
            let everyone = std::iter::once(News::Online(Vec::new()));
            hear(cx, PLATFORM, everyone.chain(rooms).collect());
            // It is kept for longer now, and the user is still there.
            Store::keep_for(cx, KeepFor::Year);
        });
        cx.run_until_parked();
        let stays = stays(&cx);
        let rooms: Vec<_> = stays.iter().map(|stay| stay.room.as_str()).collect();
        assert_eq!(rooms[..2], ["two", "one"]);
        assert_ne!(rooms[2], "two");
        assert!(stays[0].gone.is_none() && stays[1].gone.is_some());
    }

    #[test]
    fn a_new_connection_waits_until_the_one_before_is_closed() {
        let cx = vrx(true);
        let is_there = || cx.read(|cx| Store::of(cx).links.is_connected(PLATFORM));
        assert!(is_there());
        let (close, is_closed) = async_channel::bounded::<()>(1);
        cx.update(|cx| {
            let closes = cx.spawn(async move |_| {
                is_closed.recv().await.ok();
            });
            let links = &mut cx.global_mut::<Store>().links;
            links.links.get_mut(&PLATFORM).unwrap().connection = closes;
            Links::wake(cx);
        });
        let wait = || {
            cx.executor().advance_clock(RECONNECT_FIRST_WAIT * 2);
            cx.run_until_parked();
        };
        wait();
        assert!(!is_there());
        close.try_send(()).unwrap();
        cx.run_until_parked();
        assert!(!is_there());
        wait();
        assert!(is_there());
    }

    #[test]
    fn waits_get_longer_but_not_forever() {
        assert_eq!(after_failures(0), REFRESH_AGAIN_AFTER);
        assert_eq!(after_failures(1), REFRESH_AGAIN_AFTER);
        assert_eq!(after_failures(2), REFRESH_AGAIN_AFTER * 2);
        assert_eq!(after_failures(u32::MAX), RETRY_LONGEST_WAIT);
        assert_eq!(again_after_breaks(0), REFRESH_AGAIN_AFTER);
        assert_eq!(again_after_breaks(u32::MAX), FRIENDS_AGAIN_AFTER);
    }
}
