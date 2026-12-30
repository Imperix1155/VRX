//! VRX's pages, one per file.

mod about;
mod accounts;
mod activity;
mod avatars;
mod dashboard;
mod dates;
mod explore;
mod friends;
mod groups;
mod hot;
mod inbox;
mod instances;
mod older;
mod search;
mod settings;
mod setup;
mod sources;
mod updates;

use gpui::{AnyView, App, AppContext, ParentElement, SharedString, Window};
use vrx_platforms::Problem;
use vrx_ui::{
    Ui,
    kit::*,
    labels::{CLOSE, Words, fill, words},
    tokens::ControlSize,
};

pub use friends::Section;
pub use setup::Setup;
pub use sources::say_not_again;
pub use updates::offer;

use self::sources::Sources;
use crate::{
    accounts::{Standing, Trouble},
    backups::{
        Backups,
        screens::{self, RESTORE},
    },
    store::{PageId, Store},
    undone::{self, Undone},
    words::{
        CONNECTING, DOWN, FRIEND_ONLINE, FRIENDS_ONLINE, LIVE, NEEDS_CODE, SIGNED_OUT, number,
        page_name,
    },
};

const SAVE_FAILED: Words = words(
    "Your settings cannot be saved. Is VRX open twice, or the disk full? They last until this one \
     closes.",
    "設定を保存できません。VRXが2つ開いているか、ディスクがいっぱいかもしれません。\
     このVRXを閉じるまでは有効です。",
);
const FROM_A_NEWER: Words = words(
    "A newer VRX saved your settings, so changes made here last only until VRX closes. Update \
     VRX to keep them.",
    "設定は新しいバージョンのVRXで保存されています。ここでの変更はVRXを閉じるまでの間だけ有効です。\
     保持するにはVRXを更新してください。",
);
const NOT_SIGNED_OUT: Words = words(
    "VRX has not signed you out of {} yet. Your sign-in is still on this computer, and VRX would \
     use it again.",
    "まだ{}からサインアウトできていません。サインイン情報がこのパソコンに残っているため、VRXは再び\
     それを使います。",
);
/// It comes after the notices that say what is not done.
const STAYS_OPEN: Words = words(
    "That is why VRX is still open. Quit or restart again, and it closes all the same.",
    "そのため、VRXはまだ開いています。もう一度終了または再起動すると、そのまま閉じます。",
);
/// `{}` is the name of a file.
const LOST_SETTINGS: Words = words(
    "VRX couldn’t read some or all of your settings and notes, so those start afresh. The old \
     ones stay in VRX’s folder as {}.",
    "設定やメモの一部またはすべてを読み込めなかったため、その部分は新しい状態で始まります。以前の\
     内容はVRXのフォルダーに{}として残ります。",
);
const LOST_HISTORY: Words = words(
    "Your saved history is damaged, so VRX began a new one. The damaged file stays in VRX’s \
     folder as {}. If you have a backup, you can restore it.",
    "保存されていた履歴が壊れているため、新しい履歴を始めました。壊れたファイルはVRXのフォルダーに\
     {}として残ります。バックアップがあれば復元できます。",
);

/// Opens a page. It lives until another one is opened.
pub fn open(page: PageId, window: &mut Window, cx: &mut App) -> AnyView {
    match page {
        PageId::Dashboard => cx.new(|_| dashboard::Dashboard::default()).into(),
        PageId::Friends => cx.new(friends::Friends::new).into(),
        PageId::Hot => cx.new(|_| hot::Hot::default()).into(),
        PageId::Activity => cx.new(activity::Activity::new).into(),
        PageId::Inbox => cx.new(|_| inbox::Inbox::default()).into(),
        PageId::Explore => cx.new(|_| explore::Explore).into(),
        PageId::Search => cx.new(|cx| search::Search::new(window, cx)).into(),
        PageId::Groups => cx.new(|_| groups::Groups).into(),
        PageId::Avatars => cx.new(|_| avatars::Avatars).into(),
        PageId::Settings => cx.new(|cx| settings::SettingsPage::new(window, cx)).into(),
    }
}

/// That the settings are not saved, on every page: it is about notes and stars, too.
fn unsaved(ui: &Ui, store: &Store) -> Option<Warning> {
    let says = if store.has_newer_settings() {
        FROM_A_NEWER
    } else if store.save_failed {
        SAVE_FAILED
    } else {
        return None;
    };
    Some(warning(ui.say(says)))
}

/// What did not work with a backup while nobody saw VRX, until the user has seen it.
fn unseen_backup(ui: &Ui, store: &Store) -> Option<Warning> {
    let ended = store.backups.unseen()?;
    let seen = button("backup-seen", ui.say(CLOSE))
        .sized(ControlSize::Small)
        .on_press(|_, _, cx| Backups::saw(cx));
    Some(warning(screens::says(ended, ui)).child(seen))
}

/// That VRX could not read everything it had saved, until the user has seen it.
fn lost_settings(ui: &Ui, store: &Store) -> Option<Warning> {
    let file = store.lost_settings.as_ref()?;
    let seen = button("lost-settings-seen", ui.say(CLOSE))
        .sized(ControlSize::Small)
        .on_press(|_, _, cx| Store::change(cx, |store| store.lost_settings = None));
    Some(warning(fill(ui.say(LOST_SETTINGS), file)).child(seen))
}

/// The same about the history, with the way to a backup. It also shows after VRX was closed:
/// VRX may have found that out while nobody saw it.
fn lost_history(ui: &Ui, store: &Store) -> Option<Warning> {
    let began = store.settings.history_began_anew.as_ref();
    let began = began.filter(|began| !began.is_seen)?;
    let restore = button("lost-history-restore", ui.say(RESTORE))
        .sized(ControlSize::Small)
        .off(!store.backups.is_free())
        .on_press(|_, _, cx| Backups::show(cx));
    let seen = button("lost-history-seen", ui.say(CLOSE))
        .sized(ControlSize::Small)
        .on_press(|_, _, cx| {
            Store::change_settings(cx, |settings| {
                let began = settings.history_began_anew.as_mut();
                began.into_iter().for_each(|began| began.is_seen = true);
            });
        });
    let says = warning(fill(ui.say(LOST_HISTORY), &began.file));
    Some(says.child(restore).child(seen))
}

/// Why VRX is still open, although the user wanted it to end.
fn not_done(ui: &Ui, store: &Store) -> Vec<Warning> {
    let undone = undone::all(store);
    let left: Vec<Undone> = undone.intersection(&store.told).copied().collect();
    if left.is_empty() || !store.stays_for_that {
        return Vec::new();
    }
    let says = left.into_iter().filter_map(|one| match one {
        Undone::Settings | Undone::Backup => None,
        Undone::Deletion(_) | Undone::Activity(_) => {
            let trouble = store.history.trouble()?;
            Some(ui.say(activity::says(trouble)).to_owned())
        }
        Undone::SignOut(platform) => Some(fill(ui.say(NOT_SIGNED_OUT), platform.info().name)),
    });
    let stays = ui.say(STAYS_OPEN).to_owned();
    says.chain([stays]).map(warning).collect()
}

/// What is wrong with the settings, what did not work with a backup, and why VRX did not end.
/// It comes before everything else on a page.
fn settings_trouble(ui: &Ui, store: &Store) -> impl Iterator<Item = Warning> {
    let notices = unsaved(ui, store).into_iter();
    let notices = notices.chain(unseen_backup(ui, store));
    notices
        .chain(not_done(ui, store))
        .chain(lost_settings(ui, store))
}

/// A page with the top every page has: its name, the platform filter, how many
/// friends are around and how many people are playing. What is wrong with what VRX saved
/// comes before everything else.
pub fn page_with_top(page: PageId, cx: &App) -> Page {
    let ui = cx.global::<Ui>();
    let store = Store::of(cx);
    let data = &store.data;
    let people = data.people(ui);
    let online = people.iter().filter(|person| person.is_online()).count();
    let word = if online == 1 {
        FRIEND_ONLINE
    } else {
        FRIENDS_ONLINE
    };
    let show_players = store.settings.show_players;
    let players = data
        .players
        .iter()
        .filter(|(platform, _)| show_players && ui.shows(**platform))
        .map(|(platform, count)| (*platform, SharedString::from(number(*count))));
    let top = vrx_ui::kit::page(ui.say(page_name(page)));
    // Settings are the same whichever platform is showing.
    let top = if page == PageId::Settings {
        top
    } else {
        top.header(platform_filter(|only, _, cx| Store::show_only(cx, only)))
    };
    let (worst, words) = connection(ui, store);
    let friends = Sources::friends(sources::FRIENDS, ui, store);
    let places = friends.places(store, cx.background_executor().now());
    let count = friends_count(friends.count(online, places), ui.say(word));
    let count = count.connection(worst, words);
    let notices = settings_trouble(ui, store).chain(lost_history(ui, store));
    top.header(count.players(players))
        .children(notices.map(|notice| glass_card().child(notice)))
}

/// The platforms take turns, so a big list does not push a small one off.
fn in_turns<T, List: IntoIterator<Item = T>>(lists: impl IntoIterator<Item = List>) -> Vec<T> {
    let lists = lists.into_iter();
    let mut turns: Vec<(usize, T)> = lists
        .flat_map(|list| list.into_iter().enumerate())
        .collect();
    turns.sort_by_key(|(place, _)| *place);
    turns.into_iter().map(|(_, one)| one).collect()
}

/// How the live connections are doing, in words, and the worst of them. A
/// platform nobody is signed in on does not count, unless VRX lost the sign-in
/// by itself.
fn connection(ui: &Ui, store: &Store) -> (Connection, String) {
    let mut worst = None;
    let mut words = Vec::new();
    for platform in ui.platforms.iter() {
        let Some(standing) = store.accounts.standing(platform) else {
            continue;
        };
        let has_ended = store.accounts.trouble(platform) == Some(Trouble::With(Problem::Ended));
        let (how, word) = match standing {
            Standing::SignedIn(_) if store.links.is_connected(platform) => {
                (Some(Connection::Live), LIVE)
            }
            Standing::SignedIn(_) | Standing::Checking => {
                (Some(Connection::Connecting), CONNECTING)
            }
            Standing::Unreachable { .. } => (Some(Connection::Down), DOWN),
            Standing::NeedsCode { .. } => (None, NEEDS_CODE),
            Standing::SignedOut | Standing::SigningIn | Standing::SigningOut => {
                (has_ended.then_some(Connection::Down), SIGNED_OUT)
            }
        };
        worst = worst.max(how);
        words.push(format!("{}: {}", platform.info().name, ui.say(word)));
    }
    (worst.unwrap_or(Connection::Down), words.join(" · "))
}
