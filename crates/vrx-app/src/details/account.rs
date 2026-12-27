//! What the details of a person say about one of their accounts: what they show, and
//! what the user can do about them there.

use gpui::{AnyElement, IntoElement, ParentElement};
use vrx_core::{Friend, Group, Mark, Request, World};
use vrx_platforms::Few;
use vrx_ui::{
    Ui,
    kit::{self, *},
    labels::{Words, fill, words},
    tokens::ControlSize,
};

use super::with_id;
use crate::{
    acts::{Acts, Befriended, Parting},
    asks::{Answer, Question},
    data::Key,
    people::answer_buttons,
    pictures::Shown,
    store::{Details, Part, Popup, Store},
    words::{NOW_FRIENDS, PRONOUNS, REQUEST_SENT, SENDING, members},
    worlds::people_in,
};

const BIO: Words = words("Bio", "自己紹介");
const RANK: Words = words("Rank", "ランク");
const USER_ID: Words = words("User ID", "ユーザー ID");
const NO_BIO: Words = words("No bio.", "自己紹介はありません。");
const NO_PROFILE: Words = words(
    "Couldn’t load this profile.",
    "このプロフィールを読み込めませんでした。",
);
const SHOW_WORLDS: Words = words("Show worlds", "ワールドを表示");
const HIDE_WORLDS: Words = words("Hide worlds", "ワールドを閉じる");
const NO_WORLDS: Words = words("No public worlds.", "公開ワールドはありません。");
const SHOW_GROUPS: Words = words("Show groups", "グループを表示");
const HIDE_GROUPS: Words = words("Hide groups", "グループを閉じる");
const NO_GROUPS: Words = words("No groups shown.", "表示されているグループはありません。");
const ONLY_FIRST: Words = words(
    "Showing the first ones only.",
    "最初の一部だけを表示しています。",
);
const NO_LIST: Words = words(
    "Couldn’t load this list.",
    "この一覧を読み込めませんでした。",
);

const ADD: Words = words("Add friend", "フレンドリクエストを送る");
const ASKED_YOU: Words = words(
    "Sent you a friend request.",
    "フレンドリクエストが届いています。",
);
const PART: Words = words("Unfriend or block", "フレンド解除・ブロック");
const HIDE_PART: Words = words("Hide unfriend and block", "フレンド解除・ブロックを閉じる");
const BLOCK: Words = words("Block or unblock", "ブロック・ブロック解除");
const HIDE_BLOCK: Words = words("Hide block and unblock", "ブロック・ブロック解除を閉じる");
const PART_HINT: Words = words(
    "These change your {} account, one person at a time.",
    "{} のアカウントを変更します。一度に一人ずつです。",
);
const CHECKING: Words = words("Checking…", "確認中…");
const CANNOT_TELL: Words = words(
    "VRX couldn’t tell whether you’ve blocked them.",
    "ブロックしているかどうか VRX では分かりませんでした。",
);

/// How many empty rows show while a list is on its way.
const ROWS: usize = 2;

/// With the platform's name when the person has more than one account.
fn titled(title: &str, friend: &Friend, is_one_of_many: bool) -> String {
    if is_one_of_many {
        format!("{title} · {}", friend.platform.info().acronym)
    } else {
        title.to_owned()
    }
}

/// Shows and hides a part of the details that VRX only asks for when somebody wants
/// to see it.
fn unfolds(who: &Key, part: Part, words: String, ui_open: bool) -> Button {
    let id = format!("unfold {part:?} {who}");
    let who = who.clone();
    button(id, words)
        .sized(ControlSize::Small)
        .chosen(ui_open)
        .on_press(move |_, _, cx| Store::unfold(cx, who.clone(), part))
}

/// The rows of such a part, or how it stands with them.
fn few(
    id: String,
    answer: Answer,
    rows: Option<(Vec<Surface>, bool)>,
    none: Words,
    ui: &Ui,
) -> AnyElement {
    match (rows, answer) {
        (Some((rows, is_all)), _) => {
            let nothing = (rows.is_empty() && is_all).then(|| note(ui.say(none)));
            let more = (!is_all).then(|| note(ui.say(ONLY_FIRST)));
            stack()
                .child(list().children(rows))
                .children(nothing)
                .children(more)
                .into_any_element()
        }
        (None, Answer::Failed(_)) => warning(ui.say(NO_LIST)).into_any_element(),
        (None, Answer::Loading | Answer::Here(_)) => loading_rows(id, ROWS).into_any_element(),
    }
}

fn world_row(key: &Key, world: &World, ui: &Ui, store: &Store) -> Surface {
    let name = world.name.clone();
    let people = people_in(key, ui, store);
    let label = spoken([name.as_str(), &people]);
    let details = Details::World(key.clone());
    platform_row(world.platform)
        .child(title_and_detail(name, people))
        .on_press(format!("their {key}"), label, move |_, _, cx| {
            Store::open(cx, details.clone());
        })
}

fn group_row(shown: &Group, ui: &Ui) -> Surface {
    let name = shown.name.clone();
    let count = shown.members.map(|count| members(ui, count));
    let count = count.unwrap_or_default();
    let label = spoken([name.as_str(), &count]);
    let key = Key::new(shown.platform, &shown.id);
    platform_row(shown.platform)
        .child(title_and_detail(name, count))
        .on_press(format!("their {key}"), label, move |_, _, cx| {
            Store::open(cx, Details::Group(key.clone()));
        })
}

/// The worlds and groups somebody shows, each behind a button.
fn shows(who: &Key, friend: &Friend, ui: &Ui, store: &Store) -> gpui::Div {
    let (worlds, groups) = (
        store.is_unfolded(who, Part::Worlds),
        store.is_unfolded(who, Part::Groups),
    );
    let words = |is_open, show, hide| ui.say(if is_open { hide } else { show }).to_owned();
    let buttons = pill_row()
        .child(unfolds(
            who,
            Part::Worlds,
            words(worlds, SHOW_WORLDS, HIDE_WORLDS),
            worlds,
        ))
        .child(unfolds(
            who,
            Part::Groups,
            words(groups, SHOW_GROUPS, HIDE_GROUPS),
            groups,
        ));
    let answer = |question| store.asks.answer(friend.platform, &question);
    let worlds = worlds.then(|| {
        let theirs = store.data.worlds_of.get(who);
        let rows = theirs.map(|Few { first, is_all }| {
            let rows = first.iter();
            let rows =
                rows.filter_map(|key| Some(world_row(key, store.data.world(key)?, ui, store)));
            (rows.collect(), *is_all)
        });
        let answer = answer(Question::WorldsOf(friend.id.clone()));
        few(format!("worlds of {who}"), answer, rows, NO_WORLDS, ui)
    });
    let groups = groups.then(|| {
        let theirs = store.data.groups_of.get(who);
        let rows = theirs.map(|Few { first, is_all }| {
            let rows = first.iter().map(|shown| group_row(shown, ui));
            (rows.collect(), *is_all)
        });
        let answer = answer(Question::GroupsOf(friend.id.clone()));
        few(format!("groups of {who}"), answer, rows, NO_GROUPS, ui)
    });
    stack().child(buttons).children(worlds).children(groups)
}

/// What somebody says about themselves on one platform.
pub fn profile(friend: &Friend, is_one_of_many: bool, ui: &Ui, store: &Store) -> Section {
    let (platform, key) = (friend.platform, Key::of(friend));
    let section = kit::group(titled(ui.say(BIO), friend, is_one_of_many));
    let answer = store
        .asks
        .answer(platform, &Question::Profile(friend.id.clone()));
    let section = match (store.data.profiles.get(&key), answer) {
        (Some(profile), _) => {
            let about = profile.about.as_deref().map(str::trim);
            let about = about.filter(|about| !about.is_empty());
            let about = about.unwrap_or(ui.say(NO_BIO)).to_owned();
            let (pronouns, rank) = (profile.pronouns.clone(), profile.rank.clone());
            let said = (pronouns.is_some() || rank.is_some()).then(|| {
                facts()
                    .fact(ui.say(PRONOUNS), pronouns)
                    .fact(ui.say(RANK), rank)
            });
            let badge = |Mark { name, picture }: &Mark| {
                let picture = picture.as_deref();
                let picture = store.pictures.get(platform, picture, Shown::Small);
                plain_pill(name.clone()).picture(picture)
            };
            let badges = profile.badges.iter().map(badge);
            let badges = (!profile.badges.is_empty()).then(|| pill_row().children(badges));
            section.child(note(about)).children(said).children(badges)
        }
        (None, Answer::Failed(_)) => section.child(warning(ui.say(NO_PROFILE))),
        (None, Answer::Loading | Answer::Here(_)) => {
            section.child(loading_rows(format!("profile {key}"), 1))
        }
    };
    section
        .child(shows(&key, friend, ui, store))
        .child(with_id(facts(), USER_ID, &friend.id, ui))
}

/// Unfriend and Block, behind a quiet button. Whether somebody is blocked is only
/// asked when that is pressed. `None` for the user themselves.
pub fn parting(friend: &Friend, is_one_of_many: bool, ui: &Ui, store: &Store) -> Option<gpui::Div> {
    let (platform, key) = (friend.platform, Key::of(friend));
    if store.is_me(&key) {
        return None;
    }
    let is_friend = store.data.friend(&key).is_some();
    let is_open = store.is_unfolded(&key, Part::Parting);
    let words = match (is_friend, is_open) {
        (true, false) => PART,
        (true, true) => HIDE_PART,
        (false, false) => BLOCK,
        (false, true) => HIDE_BLOCK,
    };
    let words = titled(ui.say(words), friend, is_one_of_many);
    let head = pill_row().child(unfolds(&key, Part::Parting, words, is_open));
    let part = stack().child(head);
    if !is_open {
        return Some(part);
    }
    let part = part.child(note(fill(ui.say(PART_HINT), platform.info().name)));
    if store.acts.is_busy_with(&key) {
        return Some(part.child(note(ui.say(SENDING))));
    }
    let is_blocked = store.data.is_blocked(&key);
    let is_loading = |question| store.asks.answer(platform, &question) == Answer::Loading;
    let is_checking =
        is_loading(Question::Profile(friend.id.clone())) || is_loading(Question::Blocked);
    if is_blocked.is_none() && is_checking {
        return Some(part.child(note(ui.say(CHECKING))));
    }
    let ways = [
        (Parting::Unfriend, is_friend),
        (Parting::Block, is_blocked != Some(true)),
        (Parting::Unblock, is_blocked != Some(false)),
    ];
    let ways = ways.into_iter().filter(|(_, is_there)| *is_there);
    let ways = ways.map(|(how, _)| {
        let (who, name) = (key.clone(), friend.name.clone());
        button(format!("{how:?} {key}"), ui.say(how.label()))
            .kind(how.kind())
            .sized(ControlSize::Small)
            .on_press(move |_, _, cx| {
                let (who, name) = (who.clone(), name.clone());
                Store::ask(cx, Popup::Part { who, name, how });
            })
    });
    let unknown = is_blocked.is_none().then(|| note(ui.say(CANNOT_TELL)));
    Some(part.child(pill_row().children(ways)).children(unknown))
}

/// Asks somebody to be a friend, or answers when they asked first. `None` when there is
/// nothing to ask: they are a friend, blocked, or the user themselves.
pub fn befriending(stranger: &Friend, ui: &Ui, store: &Store) -> Option<gpui::Div> {
    let key = Key::of(stranger);
    let is_friend = store.data.friend(&key).is_some();
    if is_friend || store.is_me(&key) || store.data.is_blocked(&key) == Some(true) {
        return None;
    }
    let mut waiting = store.data.inbox.iter();
    let request = waiting
        .find(|item| item.what == Request::Friend && Key::new(item.platform, &item.from_id) == key);
    if let Some(request) = request {
        return Some(
            stack()
                .child(note(ui.say(ASKED_YOU)))
                .child(pill_row().children(answer_buttons(request, ui, store))),
        );
    }
    if let Some(how) = store.acts.befriended(&key) {
        let words = match how {
            Befriended::Asked => ui.say(REQUEST_SENT).to_owned(),
            Befriended::Accepted => fill(ui.say(NOW_FRIENDS), &stranger.name),
        };
        return Some(stack().child(note(words)));
    }
    let is_busy = store.acts.is_busy_with(&key);
    let add = button("add-friend", ui.say(if is_busy { SENDING } else { ADD }))
        .kind(ButtonKind::Confirm)
        .off(is_busy)
        .only_by_choice()
        .on_press(move |_, _, cx| Acts::befriend(cx, key.clone()));
    Some(stack().child(pill_row().child(add)))
}

impl Parting {
    pub const fn label(self) -> Words {
        match self {
            Self::Unfriend => words("Unfriend", "フレンド解除"),
            Self::Block => words("Block", "ブロック"),
            Self::Unblock => words("Unblock", "ブロック解除"),
        }
    }

    /// What the user may not get back alone is red.
    pub const fn kind(self) -> ButtonKind {
        match self {
            Self::Unfriend | Self::Block => ButtonKind::Danger,
            Self::Unblock => ButtonKind::Plain,
        }
    }
}
