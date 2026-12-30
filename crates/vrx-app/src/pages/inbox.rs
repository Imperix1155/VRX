//! The Inbox page: invites and friend requests that wait for an answer.

use std::time::{Duration, Instant};

use gpui::{App, Context, IntoElement, ParentElement, Render, WeakEntity, Window};
use vrx_core::{InboxItem, Platform, Request};
use vrx_ui::{
    Ui,
    kit::*,
    labels::{Words, fill, words},
    tokens::{AvatarSize, ControlSize},
};

use super::{
    page_with_top,
    sources::{self, Sources},
};
use crate::{
    data::Key,
    people::{answer_buttons, friend_avatar},
    play::{Destination, Lead},
    store::{PageId, Store},
    words::{ago, sender},
    worlds::join_button,
};

const INVITES: Words = words("Invites", "招待");
const REQUESTS: Words = words("Friend requests", "フレンドリクエスト");
const WAITING: Words = words("{} waiting", "{}件");
const HIDE: Words = words("Hide", "非表示");
const HIDE_ALL: Words = words("Hide all", "すべて非表示");
const INVITED_TO: Words = words("Invited you to {}", "{}に招待されました");
const INVITED: Words = words("Invited you", "招待されました");
const ASKED: Words = words("Asked you for an invite", "招待を求めています");
const REQUESTED: Words = words(
    "Sent you a friend request",
    "フレンドリクエストが届きました",
);
const EMPTY: Words = words("Nothing waiting", "届いているものはありません");
const EMPTY_DETAIL: Words = words(
    "Invites and friend requests that arrive while VRX is connected show up here. Look for \
     earlier ones in the game.",
    "VRXが接続している間に届いた招待とフレンドリクエストがここに表示されます。それより前のものは\
     ゲーム内で確認してください。",
);
const MORE: Words = words(
    "More waited on {} than VRX shows. Look for the older ones in the game.",
    "{}には、VRXに表示されているより多くのものが届いています。古いものはゲーム内で確認してください。",
);
const HELP: Words = words("About the inbox", "受信箱について");
const HELP_ANSWER: Words = words(
    "Accept or Decline answers a friend request on its platform. Join on an invite opens the \
     game in that instance, and tells the sender nothing. Other invites are only shown here: \
     answer them in the game. Hide takes a row out of VRX and sends nothing.",
    "承認・拒否はフレンドリクエストにそのプラットフォームで返事をします。招待の「参加」はその\
     インスタンスでゲームを開き、相手には何も送信されません。それ以外の招待は表示するだけなので、\
     ゲーム内で返事をしてください。非表示にするとVRXから消えるだけで、何も送信されません。",
);

const JUST_MOVED: Words = words(
    "The list moved just then, so VRX did nothing. Press again.",
    "一覧がちょうど動いたため、何もしていません。もう一度押してください。",
);

/// How many empty rows show while the platforms are asked.
const ROWS: usize = 3;

#[derive(Default)]
pub struct Inbox {
    /// The answer behind the question mark is showing.
    explaining: bool,
    /// What stands on the page, from the top, and how many notices are over it.
    drawn: Vec<Key>,
    notices: usize,
    /// When something else came to stand where one of those was, without a press on it.
    moved_at: Option<Instant>,
}

impl Inbox {
    /// This stands on the page from now on.
    fn draws(&mut self, rows: Vec<Key>, notices: usize, cx: &App) {
        let is_other = self.drawn.iter().zip(&rows).any(|(was, is)| was != is);
        if is_other || !self.drawn.is_empty() && self.notices != notices {
            self.moved_at = Some(cx.background_executor().now());
        }
        (self.drawn, self.notices) = (rows, notices);
    }

    /// Whether a press is meant for the row that it is on. News can move the rows just
    /// before it, and so can the answer to an earlier press.
    fn takes_press(page: &WeakEntity<Self>, cx: &mut App) -> bool {
        let now = cx.background_executor().now();
        let moved_at = page.read_with(cx, |page, _| page.moved_at).ok().flatten();
        // For so long, it may be meant for whoever was there before.
        let moment = Duration::from_secs(1) / 2;
        let is_new = |at| now.saturating_duration_since(at) < moment;
        let is_meant = !moved_at.is_some_and(is_new);
        if !is_meant {
            let words = cx.global::<Ui>().say(JUST_MOVED);
            Store::say(cx, words);
        }
        is_meant
    }

    fn hide(&mut self, item: &InboxItem, cx: &mut Context<Self>) {
        // The rows after it move, as the user knows.
        let hidden = Key::new(item.platform, &item.id);
        self.drawn.retain(|key| *key != hidden);
        Store::change(cx, |store| store.data.hide(item));
    }
}

/// What someone wants, in words.
pub(super) fn request(ui: &Ui, what: &Request) -> String {
    match what {
        Request::Friend => ui.say(REQUESTED).to_owned(),
        Request::Invite(Some(place)) if !place.world.is_empty() => {
            fill(ui.say(INVITED_TO), &place.world)
        }
        Request::Invite(_) => ui.say(INVITED).to_owned(),
        Request::AsksForInvite => ui.say(ASKED).to_owned(),
    }
}

/// Who sent something, with their picture and status if they are a friend.
pub(super) fn sender_avatar(item: &InboxItem, ui: &Ui, store: &Store) -> Avatar {
    let friend = store.data.friend(&Key::new(item.platform, &item.from_id));
    match friend {
        Some(friend) => friend_avatar(friend, store),
        None => person(sender(ui, store, item).to_owned()),
    }
}

/// Accept and Decline, or a Join when the game can be opened there.
fn answers(item: &InboxItem, ui: &Ui, store: &Store) -> Vec<Button> {
    let key = Key::new(item.platform, &item.id);
    match &item.what {
        Request::Friend => answer_buttons(item, ui, store).into(),
        Request::Invite(Some(place)) => {
            let adapter = store.accounts.adapter(item.platform);
            let link = adapter.and_then(|adapter| adapter.join_link(place, true));
            if link.is_none() {
                return Vec::new();
            }
            let destination = Destination {
                place: place.clone(),
                lead: Lead::Invite {
                    id: item.id.clone(),
                    from: sender(ui, store, item).to_owned(),
                },
            };
            let join = join_button(format!("join {key}"), destination, ui, store);
            vec![join.sized(ControlSize::Small).only_by_choice()]
        }
        Request::Invite(None) | Request::AsksForInvite => Vec::new(),
    }
}

fn row(item: &InboxItem, page: &WeakEntity<Inbox>, ui: &Ui, store: &Store) -> Surface {
    let (hidden, of) = (item.clone(), page.clone());
    let key = Key::new(item.platform, &item.id);
    let (from, what) = (sender(ui, store, item), request(ui, &item.what));
    let when = ago(ui, item.at);
    let hide = button(format!("hide {key}"), ui.say(HIDE))
        .named(spoken([ui.say(HIDE), from, &what]))
        .kind(ButtonKind::Bare)
        .sized(ControlSize::Small)
        .on_press(move |_, _, cx| {
            of.update(cx, |page, cx| page.hide(&hidden, cx)).ok();
        });
    let buttons = answers(item, ui, store).into_iter().chain([hide]);
    let buttons = buttons.map(|button| {
        let page = page.clone();
        button.only_if(move |_, cx| Inbox::takes_press(&page, cx))
    });
    platform_card(item.platform)
        .named(format!("item {key}"), spoken([from, &what, &when]))
        .child(sender_avatar(item, ui, store).sized(AvatarSize::Small))
        .child(
            title_and_detail(from.to_owned(), what)
                .pill(platform_name_pill(item.platform))
                .trail(format!(" · {when}")),
        )
        .children(buttons)
}

/// What shows on this page is no longer new.
fn see(cx: &mut App) {
    let store = Store::of(cx);
    if store.data.new_in_inbox(cx.global::<Ui>()) > 0 {
        cx.defer(|cx| {
            let ui = cx.global::<Ui>().clone();
            Store::change(cx, |store| store.data.see_inbox(&ui));
        });
    }
}

impl Render for Inbox {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        if window.is_visible() {
            see(cx);
        }
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let page = page_with_top(PageId::Inbox, cx);
        let now = cx.background_executor().now();
        let sources = Sources::live(sources::INBOX, ui, store, now);
        if let Some(connect) = sources.connect(Icon::Inbox, ui) {
            return page.child(glass_panel().child(connect));
        }
        let shown = store.data.waiting(ui);
        let (requests, invites): (Vec<_>, Vec<_>) =
            shown.partition(|item| matches!(item.what, Request::Friend));
        let waiting = requests.len() + invites.len();
        let mut notices = sources.notices(ui);
        notices.extend(sources::out_of_touch(ui, store, now));
        let there = Platform::ALL.iter().filter(|platform| ui.shows(**platform));
        let more = there.filter(|platform| store.data.waits_for_more(**platform));
        notices.extend(more.map(|platform| warning(fill(ui.say(MORE), platform.info().name))));
        let rows = invites.iter().chain(&requests);
        let rows = rows.map(|item| Key::new(item.platform, &item.id));
        self.draws(rows.collect(), notices.len(), cx);
        let weak = cx.weak_entity();
        let part = |title: Words, items: &[&InboxItem]| {
            let rows = items.iter().map(|item| row(item, &weak, ui, store));
            (!items.is_empty()).then(|| group(ui.say(title)).child(list().children(rows)))
        };

        let hide_all = button("hide-all", ui.say(HIDE_ALL))
            .sized(ControlSize::Small)
            .off(waiting == 0)
            .on_press(|_, _, cx| {
                let ui = cx.global::<Ui>().clone();
                Store::change(cx, |store| store.data.hide_inbox(&ui));
            });
        let help = round_button("help", Icon::Help, ui.say(HELP))
            .chosen(self.explaining)
            .on_press(cx.listener(|page, _, _, cx| {
                page.explaining = !page.explaining;
                cx.notify();
            }));
        let answer = self.explaining.then(|| note(ui.say(HELP_ANSWER)));
        // Nothing is only nothing once every platform answered, and when nothing may be missing.
        let is_nothing = waiting == 0 && notices.is_empty();
        let is_certain = is_nothing && sources.is_all_here();
        let empty =
            is_certain.then(|| empty_state(Icon::Inbox, ui.say(EMPTY), ui.say(EMPTY_DETAIL)));
        let count = if waiting > 0 || is_certain {
            waiting.to_string()
        } else {
            sources::NOT_YET.to_owned()
        };
        let loading = (is_nothing && sources.is_loading()).then(|| loading_rows("loading", ROWS));
        page.child(
            glass_panel().child(
                stack()
                    .child(
                        toolbar()
                            .child(page_note(fill(ui.say(WAITING), count)))
                            .at_end(hide_all)
                            .at_end(help),
                    )
                    .children(answer)
                    .children(notices)
                    .children(part(INVITES, &invites))
                    .children(part(REQUESTS, &requests))
                    .children(loading)
                    .children(empty),
            ),
        )
    }
}
