//! What a page says about the platforms it needs something from: that nobody is
//! signed in, that it is on its way, that it did not come.

use std::time::Instant;

use gpui::{App, ParentElement};
use vrx_core::{FavoriteKind, Platform};
use vrx_platforms::Problem;
use vrx_ui::{
    Ui,
    kit::*,
    labels::{Language, Words, fill, words},
    tokens::ControlSize,
};

use crate::{
    accounts::{Accounts, Standing, Trouble},
    asks::{Answer, Asks, Question},
    favorites,
    link::Links,
    store::{PageId, Store},
    words::{JUST_TRIED, REFRESH, REFRESHING, TRY_AGAIN, UP_TO_DATE},
};

const GO: Words = words("Go to Accounts", "アカウントを開く");
const SLOW_DOWN: Words = words(
    "{} asked VRX to slow down. Try again in a minute.",
    "{}から間隔をあけるよう求められました。1分ほどしてからもう一度お試しください。",
);
const OFFLINE: Words = words("VRX cannot reach {} right now.", "いま{}に接続できません。");

const NOBODY_SEEN: Words = words(
    "VRX can’t see yet who is online on {}. It keeps trying.",
    "{}で誰がオンラインかまだ確認できません。接続を試み続けています。",
);

const OUT_OF_TOUCH: Words = words(
    "No live connection to {} right now, so this may be out of date. VRX keeps trying.",
    "いま{}とのライブ接続が切れているため、最新ではない可能性があります。再接続を続けています。",
);

/// What something is called on one page. Each has a `{}` for the platform.
#[derive(Clone, Copy)]
pub struct Told {
    /// "Connect {} to see your friends here"
    pub connect: Words,
    /// "{} friends could not load. This list is missing them."
    pub missing: Words,
    /// "{} friends could not refresh. Showing the last loaded list."
    pub old: Words,
    /// The same when only a part of it came, where that can be.
    pub in_part: Option<Words>,
}

pub const FRIENDS: Told = Told {
    connect: words(
        "Connect {} to see your friends here",
        "ここでフレンドを確認するには{}に接続してください",
    ),
    missing: words(
        "{} friends could not load, so they are missing here.",
        "{}のフレンドを読み込めなかったため、ここには含まれていません。",
    ),
    old: words(
        "{} friends could not refresh. Showing what loaded last.",
        "{}のフレンドを更新できませんでした。最後に読み込んだ内容を表示しています。",
    ),
    in_part: Some(words(
        "Some {} friends could not load yet, so they are missing here.",
        "{}のフレンドの一部をまだ読み込めていないため、ここには含まれていません。",
    )),
};

pub const INBOX: Told = Told {
    connect: words(
        "Connect {} to see your invites and friend requests here",
        "ここで招待とフレンドリクエストを確認するには{}に接続してください",
    ),
    missing: INBOX_MISSING,
    old: INBOX_MISSING,
    in_part: None,
};

const INBOX_MISSING: Words = words(
    "{} could not be reached, so invites may be missing here.",
    "{}に接続できなかったため、招待が表示されていない可能性があります。",
);

pub const ACTIVITY: Told = Told {
    connect: words(
        "Connect {} to see your friends’ activity here",
        "ここでフレンドのアクティビティを確認するには{}に接続してください",
    ),
    ..FRIENDS
};

/// What only needs to know whose account it is.
pub const INSTANCES: Told = Told {
    missing: words(
        "VRX could not check your {} account, so its instances are missing here.",
        "{}のアカウントを確認できなかったため、そのインスタンスはここに含まれていません。",
    ),
    ..ACTIVITY
};

pub const WORLDS: Told = Told {
    connect: words(
        "Connect {} to see popular worlds here",
        "ここで人気のワールドを確認するには{}に接続してください",
    ),
    missing: words(
        "{} worlds could not load.",
        "{}のワールドを読み込めませんでした。",
    ),
    old: words(
        "{} results may be out of date.",
        "{}の結果は最新ではない可能性があります。",
    ),
    in_part: None,
};

pub const FAVORITES: Told = Told {
    connect: words(
        "Connect {} to see your favorite worlds here",
        "ここでお気に入りのワールドを確認するには{}に接続してください",
    ),
    missing: words(
        "Couldn’t load your {} favorites.",
        "{} のお気に入りを読み込めませんでした。",
    ),
    old: words(
        "Couldn’t refresh your {} favorites. Showing what loaded last.",
        "{} のお気に入りを更新できませんでした。最後に読み込んだ内容を表示しています。",
    ),
    in_part: None,
};

pub const SEARCH: Told = Told {
    connect: words(
        "Connect {} to search for people and worlds here",
        "ここで人とワールドを検索するには{}に接続してください",
    ),
    missing: words("Couldn’t search {}.", "{}を検索できませんでした。"),
    old: WORLDS.old,
    in_part: None,
};

pub const GROUPS: Told = Told {
    connect: words(
        "Connect {} to see your groups here",
        "ここでグループを確認するには{}に接続してください",
    ),
    missing: words(
        "Couldn’t load your {} groups.",
        "{}のグループを読み込めませんでした。",
    ),
    old: words(
        "Couldn’t refresh your {} groups. Showing what loaded last.",
        "{}のグループを更新できませんでした。最後に読み込んだ内容を表示しています。",
    ),
    in_part: None,
};

pub const AVATARS: Told = Told {
    connect: words(
        "Connect {} to see your avatars here",
        "ここでアバターを確認するには{}に接続してください",
    ),
    missing: words(
        "Couldn’t load your {} avatars.",
        "{}のアバターを読み込めませんでした。",
    ),
    old: words(
        "Couldn’t refresh your {} avatars. Showing what loaded last.",
        "{}のアバターを更新できませんでした。最後に読み込んだ内容を表示しています。",
    ),
    in_part: None,
};

/// How far every platform that is showing is. `None` for one where nobody is
/// signed in.
pub struct Sources {
    all: Vec<(Platform, Option<Answer>)>,
    /// The ones whose friends only came in part.
    in_part: Vec<Platform>,
    /// What to ask again when that did not work.
    about: About,
    told: Told,
}

/// What VRX knows about where friends are.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Places {
    /// Whatever is not here is not there.
    Known,
    /// It is on its way.
    Loading,
    /// It did not come, and a notice says so.
    Missing,
}

#[derive(Clone)]
enum About {
    Friends,
    One(Question),
    FavoriteWorlds,
}

impl Sources {
    /// For a page about friends.
    pub fn friends(told: Told, ui: &Ui, store: &Store) -> Self {
        let answer = |platform| store.links.list(platform);
        let mut sources = Self::new(About::Friends, told, ui, store, answer);
        let shown = sources.all.iter().map(|(platform, _)| *platform);
        sources.in_part = shown.filter(|one| store.links.lacks_some(*one)).collect();
        sources
    }

    /// For what only the live connection brings. While there is one, it does not matter how
    /// it stands with the list of friends. Before the first one, nobody knows.
    pub fn live(told: Told, ui: &Ui, store: &Store) -> Self {
        let links = &store.links;
        let answer = |platform| {
            let list = links.list(platform)?;
            Some(if links.is_connected(platform) {
                Answer::Here(None)
            } else if list == Answer::Here(None) && !links.was_connected(platform) {
                Answer::Loading
            } else {
                list
            })
        };
        Self::new(About::Friends, told, ui, store, answer)
    }

    /// For what this computer knows about the user's own accounts.
    pub fn accounts(told: Told, ui: &Ui, store: &Store) -> Self {
        let is_known = |platform| store.links.owner(platform).map(|_| Answer::Here(None));
        Self::new(About::Friends, told, ui, store, is_known)
    }

    /// For a page about what `question` asks.
    pub fn of(question: &Question, told: Told, ui: &Ui, store: &Store) -> Self {
        let about = About::One(question.clone());
        Self::new(about, told, ui, store, |platform| {
            store.links.list(platform)?;
            Some(store.asks.answer(platform, question))
        })
    }

    /// For the user's favorite worlds. The stars in VRX are always here.
    pub fn favorites(told: Told, ui: &Ui, store: &Store) -> Self {
        Self::new(About::FavoriteWorlds, told, ui, store, |platform| {
            store.links.list(platform)?;
            let in_game = favorites::answer(store, platform, FavoriteKind::World);
            Some(in_game.unwrap_or(Answer::Here(None)))
        })
    }

    fn new(
        about: About,
        told: Told,
        ui: &Ui,
        store: &Store,
        answer: impl Fn(Platform) -> Option<Answer>,
    ) -> Self {
        let shown = ui.platforms.iter().filter(|one| ui.shows(*one));
        let answer = |platform| answer(platform).or_else(|| before_link(platform, store));
        Self {
            all: shown.map(|one| (one, answer(one))).collect(),
            in_part: Vec::new(),
            about,
            told,
        }
    }

    /// Something can be shown.
    pub fn is_here(&self) -> bool {
        let mut answers = self.all.iter();
        answers.any(|(_, answer)| matches!(answer, Some(Answer::Here(_))))
    }

    /// Nothing is on its way anymore, so what is not here is not there.
    pub fn is_all_here(&self) -> bool {
        self.is_here() && !self.is_loading()
    }

    pub fn is_loading(&self) -> bool {
        let mut answers = self.all.iter();
        answers.any(|(_, answer)| *answer == Some(Answer::Loading))
    }

    /// How far VRX is with where friends are. After a long sleep, only the next list says it.
    pub fn places(&self, store: &Store, now: Instant) -> Places {
        let waits = |platform| store.links.awaits_places(platform);
        let comes = |(platform, answer): &(Platform, Option<Answer>)| {
            let is_told = store.links.is_out_of_touch(*platform, now);
            waits(*platform) && *answer == Some(Answer::Here(None)) && !is_told
        };
        if self.is_loading() || self.all.iter().any(comes) {
            Places::Loading
        } else if !self.is_here() || self.all.iter().any(|(one, _)| waits(*one)) {
            Places::Missing
        } else {
            Places::Known
        }
    }

    /// What the page shows instead, when nobody is signed in on any platform that
    /// it would show.
    pub fn connect(&self, icon: Icon, ui: &Ui) -> Option<EmptyState> {
        if self.all.iter().any(|(_, answer)| answer.is_some()) {
            return None;
        }
        let names: Vec<&str> = self.all.iter().map(|(one, _)| one.info().name).collect();
        let or = match ui.language {
            Language::English => " or ",
            Language::Japanese => "または",
        };
        let words = fill(ui.say(self.told.connect), names.join(or));
        let go = button("go-to-accounts", ui.say(GO))
            .kind(ButtonKind::Confirm)
            .sized(ControlSize::Large)
            .on_press(|_, _, cx| Store::go_to_accounts(cx));
        Some(empty_state(icon, words, "").child(go))
    }

    /// A line for every platform that did not answer, with a way to ask again.
    pub fn notices(&self, ui: &Ui) -> Vec<Warning> {
        let notice = |(platform, answer): &(Platform, Option<Answer>)| {
            let in_part = self.told.in_part;
            let in_part = in_part.filter(|_| self.in_part.contains(platform));
            let (words, problem) = match answer {
                Some(Answer::Failed(problem)) => (self.told.missing, Some(problem)),
                Some(Answer::Here(problem)) => match (in_part, problem) {
                    (Some(in_part), problem) => (in_part, problem.as_ref()),
                    (None, Some(problem)) => (self.told.old, Some(problem)),
                    (None, None) => return None,
                },
                Some(Answer::Loading) | None => return None,
            };
            let platform = *platform;
            let name = platform.info().name;
            let why = match problem {
                Some(Problem::Offline) => Some(OFFLINE),
                Some(Problem::TooManyRequests) => Some(SLOW_DOWN),
                Some(
                    Problem::WrongDetails
                    | Problem::WrongCode
                    | Problem::Ended
                    | Problem::ServiceDown
                    | Problem::Unexpected
                    | Problem::Refused
                    | Problem::Stopped
                    | Problem::Unsure,
                )
                | None => None,
            };
            let words = fill(ui.say(words), name);
            let words = match why {
                Some(why) => format!("{words} {}", fill(ui.say(why), name)),
                None => words,
            };
            let about = self.about.clone();
            let again = button(
                format!("again {}", platform.info().acronym),
                ui.say(TRY_AGAIN),
            )
            .sized(ControlSize::Small)
            .on_press(move |_, _, cx| try_again(cx, platform, &about));
            Some(warning(words).child(again))
        };
        self.all.iter().filter_map(notice).collect()
    }
}

/// Says where everybody looks offline because VRX does not know better, and where they
/// may have gone somewhere else since.
pub fn unseen(ui: &Ui, store: &Store, now: Instant) -> Vec<Warning> {
    let lacks = |platform: &Platform| store.links.lacks_who_is_online(*platform);
    let shown = ui.platforms.iter().filter(|one| ui.shows(*one));
    let nobody = shown.filter(lacks).map(|one| said_of(NOBODY_SEEN, one, ui));
    let old = without_touch(ui, store, now).filter(|one| !lacks(one));
    let old = old.map(|one| said_of(OUT_OF_TOUCH, one, ui));
    nobody.chain(old).collect()
}

/// Says from where VRX has heard nothing for a while, also about what only the live
/// connection brings.
pub fn out_of_touch(ui: &Ui, store: &Store, now: Instant) -> Vec<Warning> {
    let platforms = without_touch(ui, store, now);
    platforms
        .map(|one| said_of(OUT_OF_TOUCH, one, ui))
        .collect()
}

/// When the list did not come either, the page says that already.
fn without_touch(ui: &Ui, store: &Store, now: Instant) -> impl Iterator<Item = Platform> {
    let is_said = |one| {
        let list = store.links.list(one);
        matches!(list, Some(Answer::Failed(_) | Answer::Here(Some(_))))
    };
    let shown = ui.platforms.iter().filter(|one| ui.shows(*one));
    shown.filter(move |one| store.links.is_out_of_touch(*one, now) && !is_said(*one))
}

fn said_of(words: Words, platform: Platform, ui: &Ui) -> Warning {
    warning(fill(ui.say(words), platform.info().name))
}

/// How it stands before there is a link to an account, or when it broke.
pub(super) fn before_link(platform: Platform, store: &Store) -> Option<Answer> {
    match store.accounts.standing(platform)? {
        Standing::Checking | Standing::SigningIn | Standing::Unreachable { busy: true, .. } => {
            Some(Answer::Loading)
        }
        Standing::Unreachable { busy: false, .. } => {
            let problem = match store.accounts.trouble(platform) {
                Some(Trouble::With(problem)) => problem,
                Some(
                    Trouble::CannotRead
                    | Trouble::CannotSave
                    | Trouble::CannotForget
                    | Trouble::NotElsewhere(_)
                    | Trouble::EndedElsewhere,
                )
                | None => Problem::Offline,
            };
            Some(Answer::Failed(problem))
        }
        // The next moment there is a link.
        Standing::SignedIn(_) => Some(Answer::Loading),
        Standing::SignedOut | Standing::NeedsCode { .. } | Standing::SigningOut => None,
    }
}

/// Asks one platform again for what did not work, and nobody for anything else.
fn try_again(cx: &mut App, platform: Platform, about: &About) {
    Accounts::retry(cx, platform);
    let store = Store::of(cx);
    if store.links.list(platform).is_none() {
        return;
    }
    let is_anything = match about {
        About::Friends => Links::refresh(cx, platform),
        About::One(question) => Asks::again(cx, platform, std::slice::from_ref(question)),
        About::FavoriteWorlds => {
            let questions = favorites::questions(store, platform, FavoriteKind::World);
            Asks::again(cx, platform, &questions)
        }
    };
    if !is_anything {
        say_not_again(cx, true);
    }
}

/// VRX does not ask for this again yet: it is new, or VRX tried and that `has_failed`.
pub fn say_not_again(cx: &mut App, has_failed: bool) {
    let words = if has_failed { JUST_TRIED } else { UP_TO_DATE };
    let words = cx.global::<Ui>().say(words);
    Store::say(cx, words);
}

/// Asks for the newest of what is on screen.
fn refresh_all(cx: &mut App, platforms: &[Platform]) {
    let mut is_anything = Asks::refresh(cx);
    let shows_friends = matches!(
        Store::of(cx).page,
        PageId::Dashboard | PageId::Friends | PageId::Hot
    );
    for platform in platforms.iter().filter(|_| shows_friends) {
        is_anything |= Links::refresh(cx, *platform);
    }
    if !is_anything {
        let store = Store::of(cx);
        let lists = platforms.iter().filter(|_| shows_friends);
        let mut lists = lists.filter_map(|platform| store.links.list(*platform));
        let has_failed =
            Asks::has_failed(store, cx.global::<Ui>()) || lists.any(Answer::has_failed);
        say_not_again(cx, has_failed);
    }
}

pub fn refresh(ui: &Ui, store: &Store) -> Button {
    let shown: Vec<Platform> = ui.platforms.iter().filter(|one| ui.shows(*one)).collect();
    let is_reading = |platform: &Platform| store.links.is_reading(*platform);
    let is_busy = if store.page == PageId::Friends {
        shown.iter().any(is_reading)
    } else {
        Asks::is_busy(store, ui)
    };
    let is_in = shown.iter().any(|one| store.links.list(*one).is_some());
    let words = if is_busy { REFRESHING } else { REFRESH };
    button("refresh", ui.say(words))
        .kind(ButtonKind::Plain)
        .sized(ControlSize::Large)
        .off(is_busy || !is_in)
        .on_press(move |_, _, cx| refresh_all(cx, &shown))
}
