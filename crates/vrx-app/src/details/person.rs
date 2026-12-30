//! A friend's details, in a drawer beside the page.

use std::rc::Rc;

use gpui::{App, Context, IntoElement, ParentElement, Render, Subscription, Window};
use vrx_core::{FavoriteKind, Friend, Signal, TrustRank, Whereabouts};
use vrx_platforms::LinkTo;
use vrx_ui::{
    Ui,
    kit::*,
    labels::{self, Words, fill, words},
    tokens::ControlSize,
};

use super::{
    account::{befriending, parting, profile},
    copy_link,
    note::other_note,
};
use crate::{
    account_notes::{self, NOTE_LENGTH},
    alerts::{AlertKind, WhoAlerts, can_alert},
    data::Key,
    favorites,
    linked::{Account, Kept},
    people::{face, person_avatar},
    play::Destination,
    store::{Choosing, Popup, SettingsTab, Store},
    words::{PRIVATE, people, world},
    worlds::{join_button, world_picture},
};

const WHERE: Words = words("Where", "場所");
const HIDDEN: Words = words(
    "In a world they keep to themselves",
    "ワールドにいますが、場所は非公開です",
);
const NOTES: Words = words("Notes (yours, private)", "メモ（自分用、非公開）");
const ADD_NOTE: Words = words("Add a private note…", "非公開メモを追加…");
const TOO_LONG: Words = words(
    "This note is over 500 characters. Shorten it to save your changes.",
    "このメモは500文字を超えています。変更を保存するには短くしてください。",
);
const TRUST: Words = words("Trust: {}", "トラスト: {}");
const GONE: Words = words(
    "This profile is no longer available.",
    "このプロフィールはもう表示できません。",
);
const IDENTITIES: Words = words("Identities", "アカウントの関連付け");
const HISTORY: Words = words("History", "履歴");
const STAR: Words = words("Star in VRX", "VRXで星を付ける");
const UNSTAR: Words = words("Remove the star", "星を外す");
const ALERTS: Words = words("Alerts", "通知");
const ALERT_ME: Words = words("Alert me about this friend", "このフレンドを通知する");
const EVERYONE_ALERTS: Words = words(
    "Every friend can alert you. To pick only some friends, change Who alerts you in Settings.",
    "すべてのフレンドが通知の対象です。一部のフレンドだけにするには、設定の「通知の対象」を\
     変更してください。",
);
const NEEDS_SETTING: Words = words(
    "Also needs that alert on in Settings.",
    "設定でその通知がオンのときだけ届きます。",
);
const GETS_THROUGH: Words = words("Bypass Do not disturb", "取り込み中でも通知する");
const ALERT_SETTINGS: Words = words("Alert settings", "通知の設定");
const ALERTS_ON: Words = words("Alerts for {}: on", "{} の通知: オン");
const ALERTS_OFF: Words = words("Alerts for {}: off", "{} の通知: オフ");

/// What a friend can alert about, in a word or two.
const KINDS: [(AlertKind, Words); 3] = [
    (AlertKind::Online, words("Comes online", "オンライン")),
    (AlertKind::World, words("Joins a world", "ワールド参加")),
    (AlertKind::Offline, words("Goes offline", "オフライン")),
];

/// What a status means for whoever wants to join.
const fn meaning(signal: Signal) -> Words {
    match signal {
        Signal::JoinMe => words("Open to joins — hop in freely", "参加歓迎 — 気軽にどうぞ"),
        Signal::Online => words("Around and reachable", "オンライン、連絡できます"),
        Signal::AskMe => words("Ask before joining", "参加する前に確認してください"),
        Signal::Busy => words("Not accepting joins", "参加を受け付けていません"),
        Signal::Active => words("Online, not in a world", "オンライン、ワールドにはいません"),
        Signal::Offline => words("Not connected", "未接続"),
    }
}

pub struct PersonDetails {
    /// One of their accounts.
    key: Key,
    /// The same, as whoever was signed in when this opened has it.
    account: Option<Account>,
    note: Typed,
    /// The note from before the user began to write. What they write goes to their account
    /// when they are done.
    before: Option<String>,
    _hears: [Subscription; 4],
}

impl PersonDetails {
    pub fn new(key: Key, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let store = Store::of(cx);
        let account = store.account_of(&key);
        let note = Typed::new(&store.kept(&key).note, cx);
        let view = cx.weak_entity();
        let changes = note.on_change(cx, move |cx| {
            view.update(cx, Self::typed).ok();
        });
        let view = cx.weak_entity();
        // Not while this is being drawn.
        cx.defer(move |cx| {
            view.update(cx, Self::follow).ok();
        });
        Self {
            key,
            account,
            _hears: [
                changes,
                note.on_leave(window, cx, Self::is_done),
                cx.on_release(|this, cx| this.is_done(cx)),
                cx.observe_global::<Store>(Self::follow),
            ],
            note,
            before: None,
        }
    }

    fn typed(&mut self, cx: &mut Context<Self>) {
        let text = self.note.text(cx);
        let Some(about) = &self.account else {
            return;
        };
        let saved = Store::of(cx).settings.kept(about).note;
        if text == saved {
            return cx.notify();
        }
        let before = self.before.get_or_insert_with(|| saved.clone());
        if text.chars().count() <= longest_note(before) {
            return Store::keep(cx, about, |kept| kept.note = text);
        }
        // One that is too long is not kept, and neither is what was left of the note a
        // moment ago. That can be on the disk already, and VRX can be gone before the user
        // is done.
        let before = before.clone();
        if saved != before {
            Store::keep(cx, about, |kept| kept.note = before);
            Store::save_now(cx);
        }
        cx.notify();
    }

    /// The user went on to something else, so what they wrote goes to their account. When
    /// it is too long, it goes nowhere, and neither does a part of it.
    fn is_done(&mut self, cx: &mut App) {
        let Some((about, before)) = self.account.as_ref().zip(self.before.take()) else {
            return;
        };
        if self.note.text(cx) == Store::of(cx).settings.kept(about).note {
            account_notes::save(cx, about, None);
        } else {
            Store::keep(cx, about, |kept| kept.note = before);
        }
    }

    /// Shows a newer note from the account, but not while the user writes one, or while
    /// theirs is too long to be saved.
    fn follow(&mut self, cx: &mut Context<Self>) {
        let is_saved = self.note.text(cx) == Store::of(cx).kept(&self.key).note;
        let about = self.account.as_ref();
        let Some(about) = about.filter(|_| is_saved && self.before.is_none()) else {
            return;
        };
        if let Some(theirs) = account_notes::settle(cx, about) {
            self.note.fill(&theirs, cx);
        }
    }
}

/// How long a note can be. One that came together from two can be longer, but only
/// gets shorter.
fn longest_note(saved: &str) -> usize {
    saved.chars().count().max(NOTE_LENGTH)
}

/// Where one of a person's accounts is, with a Join when that can work.
fn whereabouts(friend: &Friend, ui: &Ui, store: &Store) -> Option<gpui::AnyElement> {
    let key = Key::of(friend).to_string();
    match friend.whereabouts() {
        Whereabouts::Nowhere => None,
        Whereabouts::Private => Some(
            glass_card()
                .child(setting(ui.say(PRIVATE), ui.say(HIDDEN)))
                .into_any_element(),
        ),
        Whereabouts::At(place) => {
            let here = store.data.people_at(place);
            let here = here.map(|count| people(ui, count)).unwrap_or_default();
            let key_of_world = Key::new(friend.platform, &place.world_id);
            let banner = picture_banner(world(ui, place).to_owned(), here)
                .picture(world_picture(&key_of_world, store))
                .pill(platform_name_pill(friend.platform))
                .pill(instance_pill(place.access));
            let join = friend.joinable_place().map(|place| {
                let destination = Destination::friend(friend, place);
                join_button(format!("join {key}"), destination, ui, store)
                    .sized(ControlSize::Tall)
                    .wide()
            });
            Some(stack().child(banner).children(join).into_any_element())
        }
    }
}

fn trusted(rank: Option<TrustRank>, ui: &Ui) -> Option<Note> {
    rank.map(|rank| note(fill(ui.say(TRUST), labels::trust(rank))))
}

/// The bell, and over it what this friend alerts about.
fn alerts(
    account: Option<&Account>,
    kept: &Kept,
    name: &str,
    ui: &Ui,
    store: &Store,
) -> impl IntoElement + use<> {
    let can_alert = |(kind, _): &(AlertKind, Words)| {
        account.is_some_and(|account| can_alert(store, &account.friend, *kind))
    };
    let is_on = KINDS.iter().any(can_alert);
    let (icon, words) = if is_on {
        (Icon::Bell, ALERTS_ON)
    } else {
        (Icon::BellOff, ALERTS_OFF)
    };
    let is_open = store.choosing == Some(Choosing::Alerts);
    let bell = round_button("alerts", icon, fill(ui.say(words), name))
        .chosen(is_on)
        .opens_menu(is_open)
        .on_press(|_, _, cx| Store::choose(cx, Some(Choosing::Alerts)));
    let switch = |id: &'static str, words: Words, on: bool, pick: fn(&mut Kept, bool)| {
        let account = account.cloned();
        let switch = on_off(id, on, ui, move |on, _, cx| {
            if let Some(account) = &account {
                Store::keep(cx, account, |kept| pick(kept, *on));
            }
        });
        setting(ui.say(words), "").child(switch.label(ui.say(words)))
    };
    let who = match store.settings.who_alerts {
        WhoAlerts::Everyone => note(ui.say(EVERYONE_ALERTS)).into_any_element(),
        WhoAlerts::Picked => {
            let pick = |kept: &mut Kept, on| kept.is_picked = on;
            switch("picked", ALERT_ME, kept.is_picked, pick).into_any_element()
        }
    };
    let kinds = KINDS.map(|(kind, words)| {
        let on = !kept.alerts_off.contains(&kind);
        let icon = if on { Icon::Check } else { Icon::Close };
        let account = account.cloned();
        button(format!("kind {kind:?}"), ui.say(words))
            .sized(ControlSize::Small)
            .icon(icon)
            .chosen(on)
            .on_press(move |_, _, cx| {
                if let Some(account) = &account {
                    Store::keep(cx, account, |kept| {
                        if !kept.alerts_off.remove(&kind) {
                            kept.alerts_off.insert(kind);
                        }
                    });
                }
            })
    });
    let through = |kept: &mut Kept, on| kept.gets_through = on;
    let through = switch("through", GETS_THROUGH, kept.gets_through, through);
    let settings = button("alert settings", ui.say(ALERT_SETTINGS))
        .kind(ButtonKind::Bare)
        .on_press(|_, _, cx| Store::go_to(cx, SettingsTab::Notifications));
    settings_menu(bell, is_open, |_, cx| Store::choose(cx, None)).child(
        group(ui.say(ALERTS))
            .child(who)
            .child(pill_row().children(kinds))
            .child(note(ui.say(NEEDS_SETTING)))
            .child(through)
            .child(toolbar().child(settings)),
    )
}

fn nobody(ui: &Ui) -> Drawer {
    let details = drawer("person", |_, _, cx| Store::close_top(cx));
    let details = details.named(ui.say(GONE));
    details.child(empty_state(Icon::Friends, ui.say(GONE), ""))
}

/// Somebody a search found. VRX knows only what they show everyone.
pub struct StrangerDetails {
    key: Key,
}

impl StrangerDetails {
    pub const fn new(key: Key) -> Self {
        Self { key }
    }
}

impl Render for StrangerDetails {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let Some(friend) = store.data.stranger(&self.key) else {
            return nobody(ui);
        };
        let picture = person(friend.name.clone()).picture(face(friend, store));
        let header = person_header(picture, friend.name.clone());
        let copy = copy_link([(friend.platform, LinkTo::Person(&friend.id))], ui, store);
        let details = drawer("person", |_, _, cx| Store::close_top(cx));
        let details = match copy {
            Some(copy) => details.foot(toolbar().at_end(copy)),
            None => details,
        };
        details
            .named(friend.name.clone())
            .header(header.pill(platform_name_pill(friend.platform)))
            .children(befriending(friend, ui, store))
            .children(trusted(friend.trust, ui))
            .child(profile(friend, false, ui, store))
            .children(parting(friend, false, ui, store))
    }
}

impl Render for PersonDetails {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let details = drawer("person", |_, _, cx| Store::close_top(cx));
        let Some(person) = store.data.person(&self.key, ui) else {
            return nobody(ui);
        };
        let main = person.main();
        let signal = person.signal();
        let mut header = person_header(person_avatar(&person, store), person.name().to_owned());
        for account in person.accounts() {
            header = header.pill(platform_name_pill(account.platform));
        }
        let trust = person.accounts().iter().find_map(|one| one.trust);
        let trust = trusted(trust, ui);
        let says = main.says.clone().map(note);

        let places: Vec<_> = person
            .accounts()
            .iter()
            .filter_map(|friend| whereabouts(friend, ui, store))
            .collect();
        let places = (!places.is_empty()).then(|| group(ui.say(WHERE)).children(places));

        let accounts = person.accounts().iter();
        let profiles = accounts.map(|one| profile(one, person.is_linked(), ui, store));
        let profiles: Vec<_> = profiles.collect();
        let accounts = person.accounts().iter();
        let partings = accounts.filter_map(|one| parting(one, person.is_linked(), ui, store));
        let partings: Vec<_> = partings.collect();

        let length = self.note.text(cx).chars().count();
        let longest = longest_note(&store.kept(&self.key).note);
        let too_long = (length > longest).then(|| warning(ui.say(TOO_LONG)));
        // Until it is shorter, the note in the box is not the one that VRX has.
        let one = self.account.as_ref().filter(|_| too_long.is_none());
        let other = one
            .and_then(|one| other_note(one, self.before.is_some(), &self.note, ui, store))
            .unwrap_or_default();
        let length = note(format!("{length}/{NOTE_LENGTH}"));
        let notes = group(ui.say(NOTES))
            .child(text_area("note", &self.note, ui.say(ADD_NOTE)))
            .child(toolbar().children(other.beside).at_end(length))
            .children(too_long)
            .children(other.below);

        let kept = store.kept(&self.key);
        let starred = kept.is_starred;
        let account = self.account.clone();
        let about = favorites::About {
            kind: FavoriteKind::Friend,
            name: person.name(),
            accounts: person.accounts().iter().map(Key::of).collect(),
            is_starred: starred,
            words: if starred { UNSTAR } else { STAR },
            followed_by: 1,
        };
        let toggle = move |cx: &mut App| {
            if let Some(account) = &account {
                Store::keep(cx, account, |kept| kept.is_starred = !starred);
            }
        };
        let star = favorites::star(&about, Rc::new(toggle), ui, store);
        let bell = alerts(self.account.as_ref(), &kept, person.name(), ui, store);
        let accounts = person.accounts().iter();
        let links = accounts.map(|one| (one.platform, LinkTo::Person(&one.id)));
        let copy = copy_link(links, ui, store);
        let (linked, theirs) = (self.key.clone(), self.key.clone());
        let can_link = !ui.platforms.is_mono();
        let identities = can_link.then(|| {
            button("identities", ui.say(IDENTITIES))
                .kind(ButtonKind::Bare)
                .on_press(move |_, _, cx| Store::ask(cx, Popup::Identities(linked.clone())))
        });
        let history = button("history", ui.say(HISTORY))
            .kind(ButtonKind::Bare)
            .on_press(move |_, _, cx| Store::show_history(cx, theirs.clone()));

        let foot = toolbar().children(identities).child(history);
        let foot = match copy {
            Some(copy) => foot.at_end(copy),
            None => foot,
        };
        details
            .named(person.name().to_owned())
            .header(header)
            .foot(foot.at_end(star).at_end(bell))
            .child(
                stack()
                    .child(status_band(
                        signal,
                        labels::signal(signal, ui.language),
                        ui.say(meaning(signal)),
                    ))
                    .children(says)
                    .children(trust),
            )
            .children(places)
            .children(profiles)
            .child(notes)
            .children(partings)
    }
}
