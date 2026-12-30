//! The popup where the user says which accounts are the same person, and what VRX
//! calls them. No platform hears of it.

use gpui::{App, Context, IntoElement, ParentElement, Render, Subscription, Window};
use vrx_core::{Friend, Person, Platform, find_in, name_order};
use vrx_ui::{
    Ui,
    kit::*,
    labels::{self, Words, fill, words},
    tokens::ControlSize,
};

use crate::{
    data::Key,
    linked::{Account, Linked},
    people::{face_if_here, friend_avatar},
    popups,
    store::Store,
    words::BACK,
};

const TITLE: Words = words("Identities", "アカウントの関連付け");
const INTRO: Words = words(
    "Link this account to a friend on another platform, and VRX shows both as one person.",
    "このアカウントを別のプラットフォームのフレンドにリンクすると、VRXでは1人として表示されます。",
);
const LINK_ONE: Words = words("Link an account", "アカウントをリンク");
const NEEDS_BOTH: Words = words(
    "Sign in to another platform to link.",
    "リンクするには、別のプラットフォームにもサインインしてください。",
);
const CHOOSE: Words = words(
    "Which friend is the same person? Friends who are offline are here too.",
    "同じ人のアカウントを選んでください。オフラインのフレンドも含まれます。",
);
const SEARCH: Words = words("Search friends", "フレンドを検索");
const NO_MATCH: Words = words("No matching friends.", "一致するフレンドがいません。");
const MORE: Words = words(
    "{} more. Type a name to find them.",
    "ほかに{}人います。名前を入力して検索してください。",
);
const LINKED: Words = words("Already linked", "リンク済み");
const LINK_TITLE: Words = words(
    "Link these accounts?",
    "これらのアカウントをリンクしますか？",
);
const LINK_QUESTION: Words = words(
    "Do these accounts belong to the same person? Your notes, star and alerts for them come \
     together.",
    "このアカウントは同じ人のものですか？メモ、星、通知の設定は1つにまとまります。",
);
const LINKED_BEFORE: Words = words(
    "{} is linked to another account now. That link goes away.",
    "{} は別のアカウントとリンクされています。そのリンクは解除されます。",
);
const LINK: Words = words("Link accounts", "リンクする");
const UNLINK: Words = words("Unlink accounts", "リンクを解除");
const UNLINK_TITLE: Words = words("Unlink accounts?", "リンクを解除しますか？");
const UNLINK_DETAIL: Words = words(
    "Each account keeps your note, star and alerts.",
    "メモ、星、通知の設定は、それぞれのアカウントに残ります。",
);
const NAME: Words = words("VRX name", "VRXでの名前");
const NAME_DETAIL: Words = words(
    "Only changes the name in VRX. Empty uses the name on their platform.",
    "VRX内の名前だけを変更します。空にするとプラットフォームでの名前を使います。",
);
const LEADS: Words = words("Preferred platform", "優先プラットフォーム");
const LEADS_DETAIL: Words = words(
    "Whose name shows, and whose status when both are as much around.",
    "名前と、オンライン状況が同じときのステータスに使います。",
);
const BOTH_PICTURES: Words = words("Half of each picture", "両方の画像を半分ずつ");
const NOT_A_FRIEND: Words = words("Not on your friends list", "フレンドリストにいません");
const STILL_LINKED: Words = words(
    "This account is still linked.",
    "このアカウントは引き続きリンクされています。",
);

/// How many friends to choose from show at once.
const CHOICES: usize = 30;
/// The longest name VRX keeps.
const NAME_LENGTH: usize = 64;

enum Step {
    Accounts,
    Choose,
    /// With this friend.
    Link(Key),
    Unlink,
}

pub struct Identities {
    of: Key,
    step: Step,
    search: Typed,
    name: Typed,
    _typing: [Subscription; 2],
}

impl Identities {
    pub fn new(of: Key, cx: &mut Context<Self>) -> Self {
        let search = Typed::new("", cx);
        let account = Store::of(cx).account_of(&of);
        let name = account.as_ref().map(|account| name_of(account, cx));
        let name = Typed::new(&name.unwrap_or_default(), cx);
        let typed = name.clone();
        let naming = name.on_change(cx, move |cx| {
            let written = typed.text(cx);
            let kept: String = written.chars().take(NAME_LENGTH).collect();
            if kept != written {
                // This runs again for the shorter one.
                return typed.set(&kept, cx);
            }
            let name = kept.trim().to_owned();
            if let Some(account) = &account {
                change(cx, account, |linked| {
                    linked.name = Some(name).filter(|name| !name.is_empty());
                });
            }
        });
        let typing = [search.redraws(cx), naming];
        Self {
            of,
            step: Step::Accounts,
            search,
            name,
            _typing: typing,
        }
    }

    fn go(&mut self, step: Step, cx: &mut Context<Self>) {
        if matches!(step, Step::Choose) {
            self.search.set("", cx);
        }
        self.step = step;
        cx.notify();
    }

    /// A button that leads to another step.
    fn leads(
        id: &'static str,
        words: Words,
        step: impl Fn() -> Step + 'static,
        cx: &Context<Self>,
    ) -> Button {
        button(id, cx.global::<Ui>().say(words))
            .sized(ControlSize::Large)
            .on_press(cx.listener(move |this, _, _, cx| this.go(step(), cx)))
    }

    /// The accounts there are, and what the user can pick for a linked person.
    fn accounts(&self, cx: &Context<Self>) -> Dialog {
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let accounts = store.data.accounts_with(&self.of);
        let rows = accounts.iter().map(|key| match store.data.friend(key) {
            Some(friend) => account_row(friend, ui, store).into_any_element(),
            None => setting(ui.say(NOT_A_FRIEND), ui.say(STILL_LINKED)).into_any_element(),
        });
        let popup = dialog(ui.say(TITLE), |_, _, cx| Store::close_top(cx));
        let popup = popup.child(list().children(rows));
        let is_there = has_others(&accounts, ui, store);
        let link = Self::leads("link", LINK_ONE, || Step::Choose, cx).off(!is_there);
        let account = store.account_of(&self.of);
        let linked = account.as_ref().zip(store.data.linked(&self.of));
        let popup = match linked {
            Some((account, linked)) => {
                let unlink = Self::leads("unlink", UNLINK, || Step::Unlink, cx);
                let popup = popup.children(self.choices(account, linked, ui, store));
                let popup = popup.answer(unlink.kind(ButtonKind::Bare));
                if is_there { popup.answer(link) } else { popup }
            }
            None => popup
                .child(note(ui.say(if is_there { INTRO } else { NEEDS_BOTH })))
                .answer(link),
        };
        popup.answer(popups::close(ui))
    }

    fn choices(
        &self,
        account: &Account,
        linked: &Linked,
        ui: &Ui,
        store: &Store,
    ) -> Vec<gpui::AnyElement> {
        let platforms = linked.friends().filter_map(|key| Some(key.split()?.0));
        let mut platforms: Vec<Platform> = platforms.collect();
        let Some(&leads) = platforms.first() else {
            return Vec::new();
        };
        platforms.sort_by_key(|one| Platform::ALL.iter().position(|it| it == one));
        let options = platforms.into_iter().map(|one| (one, one.info().name));
        let theirs = linked
            .friends()
            .next()
            .and_then(|key| store.data.friend(key));
        let theirs = theirs.map(|friend| friend.name.clone()).unwrap_or_default();
        let name = text_field("vrx-name", &self.name, theirs).labeled(ui.say(NAME));
        let who = account.clone();
        let leads = segmented(
            "leads",
            options,
            &leads,
            move |platform, _, cx: &mut App| {
                change(cx, &who, |linked| linked.lead_with(*platform));
            },
        );
        let who = account.clone();
        let both = on_off("both", linked.both_pictures, ui, move |both, _, cx| {
            change(cx, &who, |linked| linked.both_pictures = *both);
        });
        vec![
            name.into_any_element(),
            note(ui.say(NAME_DETAIL)).into_any_element(),
            setting(ui.say(LEADS), ui.say(LEADS_DETAIL)).into_any_element(),
            toolbar()
                .child(leads.label(ui.say(LEADS)))
                .into_any_element(),
            setting(ui.say(BOTH_PICTURES), "")
                .child(both.label(ui.say(BOTH_PICTURES)))
                .into_any_element(),
        ]
    }

    /// Friends on the other platforms. The ones who sound like this person are first.
    fn choose(&self, person: &Person, cx: &Context<Self>) -> Dialog {
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let typed = self.search.text(cx).trim().to_owned();
        let accounts = store.data.accounts_with(&self.of);
        let mut friends: Vec<(&Key, &Friend)> = store.data.friends().iter().collect();
        friends.retain(|(_, friend)| {
            let is_other = !accounts.iter().any(|key| key.is_on(friend.platform));
            let is_on = ui.platforms.contains(friend.platform);
            let is_found = typed.is_empty() || !find_in(&friend.name, &typed).is_empty();
            is_other && is_on && is_found
        });
        friends.sort_by_cached_key(|(_, friend)| {
            (unlike(person, &friend.name), name_order(&friend.name))
        });
        let more = friends.len().saturating_sub(CHOICES);
        let rows = friends.iter().take(CHOICES).map(|(key, friend)| {
            // So many pictures are not worth asking for.
            let name = store.data.name_of(key, &friend.name).to_owned();
            let picture = avatar(name, friend.signal()).picture(face_if_here(friend, store));
            let row = friend_row(picture, friend.name.clone(), friend.platform)
                .detail(labels::signal(friend.signal(), ui.language));
            let row = if store.data.linked(key).is_some() {
                row.detail(ui.say(LINKED))
            } else {
                row
            };
            let chosen = (*key).clone();
            let choose = cx.listener(move |this, _, _, cx| this.go(Step::Link(chosen.clone()), cx));
            row.on_press(format!("choose {key}"), choose)
        });
        let rows: Vec<_> = rows.collect();
        let nobody = rows.is_empty().then(|| note(ui.say(NO_MATCH)));
        dialog(ui.say(LINK_ONE), |_, _, cx| Store::close_top(cx))
            .starts_in(&self.search)
            .child(note(ui.say(CHOOSE)))
            .child(text_field("find", &self.search, ui.say(SEARCH)))
            .child(popup_list("choices").children(rows))
            .children(nobody)
            .children((more > 0).then(|| note(fill(ui.say(MORE), more))))
            .answer(Self::leads("back", BACK, || Step::Accounts, cx).kind(ButtonKind::Bare))
    }

    fn link(&self, person: &Person, other: &Friend, cx: &Context<Self>) -> Dialog {
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let key = Key::of(other);
        let pair = store.account_of(&self.of).zip(store.account_of(&key));
        let leaves = pair.as_ref();
        let leaves = leaves.is_some_and(|(one, other)| store.settings.has_to_leave(one, other));
        let along = store.data.accounts_with(&key).into_iter();
        let along = along.filter(|one| !leaves && **one != key);
        let along = along.filter_map(|key| store.data.friend(key));
        let accounts = person.accounts().iter().chain([other]).chain(along);
        let rows = accounts.map(|friend| account_row(friend, ui, store));
        let before = leaves.then(|| warning(fill(ui.say(LINKED_BEFORE), &other.name)));
        let link = button("link-them", ui.say(LINK))
            .kind(ButtonKind::Confirm)
            .sized(ControlSize::Large)
            .off(pair.is_none())
            .on_press(cx.listener(move |this, _, _, cx| {
                if let Some((one, other)) = &pair {
                    Store::change_settings(cx, |settings| settings.link(one, other));
                    // The other one may have had a name already.
                    this.name.fill(&name_of(one, cx), cx);
                }
                this.go(Step::Accounts, cx);
            }));
        dialog(ui.say(LINK_TITLE), |_, _, cx| Store::close_top(cx))
            .child(note(ui.say(LINK_QUESTION)))
            .child(list().children(rows))
            .children(before)
            .answer(Self::leads("back", BACK, || Step::Choose, cx).kind(ButtonKind::Bare))
            .answer(link)
    }

    fn unlink(&self, cx: &Context<Self>) -> Dialog {
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let account = store.account_of(&self.of);
        let shown = store.data.linked(&self.of);
        let shown = shown.map(|linked| linked.accounts.clone());
        let pair = account.zip(shown);
        let unlink = button("unlink-them", ui.say(UNLINK))
            .kind(ButtonKind::Danger)
            .sized(ControlSize::Large)
            .on_press(cx.listener(move |this, _, _, cx| {
                if let Some((account, shown)) = &pair {
                    Store::change_settings(cx, |settings| settings.unlink_shown(account, shown));
                    // A link that only shows under another account keeps its name.
                    this.name.fill(&name_of(account, cx), cx);
                }
                this.go(Step::Accounts, cx);
            }));
        dialog(ui.say(UNLINK_TITLE), |_, _, cx| Store::close_top(cx))
            .child(note(ui.say(UNLINK_DETAIL)))
            .answer(Self::leads("back", BACK, || Step::Accounts, cx).kind(ButtonKind::Bare))
            .answer(unlink)
    }
}

/// What the user calls whoever has this account, if they picked a name.
fn name_of(account: &Account, cx: &App) -> String {
    let linked = Store::of(cx).settings.linked_with(account);
    let name = linked.and_then(|linked| linked.name.clone());
    name.unwrap_or_default()
}

fn change(cx: &mut App, account: &Account, change: impl FnOnce(&mut Linked)) {
    Store::change_settings(cx, |settings| settings.change_linked(account, change));
}

fn account_row(friend: &Friend, ui: &Ui, store: &Store) -> FriendRow {
    let status = labels::signal(friend.signal(), ui.language);
    let picture = friend_avatar(friend, store);
    friend_row(picture, friend.name.clone(), friend.platform).detail(status)
}

/// Whether the user is signed in to a platform that none of these accounts is on.
fn has_others(accounts: &[&Key], ui: &Ui, store: &Store) -> bool {
    let is_other = |platform: &Platform| !accounts.iter().any(|key| key.is_on(*platform));
    let mut others = ui.platforms.iter().filter(is_other);
    others.any(|platform| store.links.owner(platform).is_some())
}

/// Only the letters and digits of a name: people decorate them.
fn plain(name: &str) -> String {
    let letters = name.chars().filter(|letter| letter.is_alphanumeric());
    letters.flat_map(char::to_lowercase).collect()
}

/// How little a name sounds like one of this person's: 0 is the same.
fn unlike(person: &Person, name: &str) -> usize {
    /// Shorter names are inside of many others.
    const SAYS_ENOUGH: usize = 3;
    let name = plain(name);
    let names = person.accounts().iter().map(|one| plain(&one.name));
    let unlike = names.map(|one| {
        let shorter = one.chars().count().min(name.chars().count());
        if one == name {
            0
        } else if shorter >= SAYS_ENOUGH && (one.contains(&name) || name.contains(&one)) {
            1
        } else {
            2
        }
    });
    unlike.min().unwrap_or(2)
}

impl Render for Identities {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let person = Store::of(cx).data.person(&self.of, cx.global::<Ui>());
        // Whoever it is about may be gone by now.
        let Some(person) = person else {
            return self.accounts(cx);
        };
        match &self.step {
            Step::Accounts => self.accounts(cx),
            Step::Choose => self.choose(&person, cx),
            Step::Link(other) => match Store::of(cx).data.friend(other) {
                Some(other) => self.link(&person, other, cx),
                None => self.choose(&person, cx),
            },
            Step::Unlink => self.unlink(cx),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use vrx_core::Presence;

    #[test]
    fn whoever_sounds_the_same_comes_first() {
        let platform = Platform::ALL[0];
        let friend =
            |name: &str| Friend::new(platform, name.into(), name.into(), Presence::Offline);
        let person = Person::new(vec![friend("~Nyx Hyper~")]).unwrap();
        assert_eq!(unlike(&person, "nyxhyper"), 0);
        assert_eq!(unlike(&person, "Nyx"), 1);
        assert_eq!(unlike(&person, "ny"), 2);
        assert_eq!(unlike(&person, "Marlow"), 2);
    }
}
