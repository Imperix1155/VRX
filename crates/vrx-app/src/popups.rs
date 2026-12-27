//! Questions and answers in the middle of the window.

use gpui::{AnyView, App, AppContext, ParentElement};
use vrx_core::{Access, Feature, Happening, Platform, PolicySpace};
use vrx_ui::{
    Ui,
    kit::*,
    labels::{self, Language, Words, fill, words},
    tokens::{AvatarSize, ControlSize},
};

use crate::{
    accounts::{Accounts, Standing},
    acts::{Acts, Parting},
    backups::{Backups, screens},
    data::Key,
    events::{Kind, event_row},
    history::{Facts, KeepFor, Since},
    identities::Identities,
    licenses::LicenseList,
    my_profile::EditProfile,
    people::friend_avatar,
    play::{Destination, Lead, Now, Play, Promised, Ways},
    settings::JoinIn,
    store::{Popup, Store, Told},
    words::{
        ABOUT, ABOUT_SETTINGS, ABOUT_THIS, CANCEL, CLEAR, DESKTOP, JOIN, SIGN_OUT, UNOFFICIAL, VR,
        age, day_of, duration, is_in, number, people, world,
    },
};

const JOIN_TITLE: Words = words(
    "Join this {} instance?",
    "この{}インスタンスに参加しますか？",
);
const JOIN_WORLD: Words = words("Join {}?", "{}に参加しますか？");
/// For an invite that does not say where to.
const JOIN_INVITE: Words = words("Join {}’s invite?", "{}さんの招待に参加しますか？");
/// For a place that is not there to join anymore.
const JOIN_NOTHING: Words = words("Join this instance?", "このインスタンスに参加しますか？");
const INVITED_BY: Words = words("{} invited you here", "{}さんに招待されました");
const CLEAR_TITLE: Words = words(
    "Clear this activity?",
    "このアクティビティをクリアしますか？",
);
const CLEAR_DETAIL: Words = words(
    "This also deletes the saved activity for what this page shows, older entries included. It \
     can’t be undone.",
    "このページに表示される範囲の保存済みアクティビティも、古いものを含めて削除されます。\
     元に戻せません。",
);
/// Only the entries say when somebody became a friend, and what they were called.
const CLEAR_TELLS: Words = words(
    "“Friends since” and “Earlier names” in your friends’ histories go with it.",
    "フレンドの履歴にある「フレンドになった日」と「以前の名前」も一緒に消えます。",
);
const CLEAR_ROOMS: Words = words(
    "This deletes the instance log shown here from this computer, who was there included. It \
     can’t be undone.",
    "ここに表示されているインスタンスの記録を、いた人も含めてこのパソコンから削除します。\
     元に戻せません。",
);
pub const KEEP_TITLE: Words = words("Keep activity for", "アクティビティの保存期間");
const KEEP_DETAIL: Words = words(
    "Activity and your instance log are saved on this computer only, for each account. Picking \
     a shorter time deletes what is older.",
    "アクティビティとインスタンスの記録はこのパソコンにだけ、アカウントごとに保存されます。\
     短い期間を選ぶと、それより古いものは削除されます。",
);
const KEEP_SHORTER: Words = words(
    "Switching to {} deletes saved activity, instance log entries and earlier names of friends \
     that are older than that. It can’t be undone.",
    "「{}」に切り替えると、それより古い保存済みのアクティビティ、インスタンスの記録、フレンドの\
     以前の名前が削除されます。元に戻せません。",
);
const KEEP_NOTHING: Words = words(
    "Switching to “Until VRX closes” deletes everything saved here, friends list history \
     included. It can’t be undone.",
    "「VRXを閉じるまで」に切り替えると、フレンドリストの履歴も含め、ここに保存されているものが\
     すべて削除されます。元に戻せません。",
);
const SWITCH: Words = words("Switch and delete", "切り替えて削除");
const SIGN_OUT_TITLE: Words = words("Sign out of {}?", "{}からサインアウトしますか？");
const SIGN_OUT_DETAIL: Words = words(
    "VRX forgets this sign-in. To come back, you have to sign in again.",
    "VRXに保存したサインインを削除します。もう一度使うにはサインインが必要です。",
);
const UNFRIEND: Words = words("Unfriend {}?", "{} とのフレンドを解除しますか？");
const BLOCK: Words = words("Block {}?", "{} をブロックしますか？");
const UNBLOCK: Words = words("Unblock {}?", "{} のブロックを解除しますか？");
const UNFRIEND_DETAIL: Words = words(
    "This removes them from your {} friends. To be friends again, one of you has to send a new \
     friend request.",
    "{} のフレンドから外れます。もう一度フレンドになるには、どちらかが新しくフレンドリクエストを\
     送る必要があります。",
);
const BLOCK_DETAIL: Words = words(
    "This blocks them on your {} account. You can unblock them later from their profile.",
    "{} のアカウントでこの人をブロックします。あとでプロフィールからブロックを解除できます。",
);
const UNBLOCK_DETAIL: Words = words(
    "This unblocks them on your {} account.",
    "{} のアカウントでこの人のブロックを解除します。",
);
const HOME_TITLE: Words = words("Set as home world", "ホームワールドに設定");
const HOME_DETAIL: Words = words(
    "Make this your {} home world? It replaces the one you have now.",
    "このワールドを {} のホームワールドにしますか？今のホームワールドと置き換わります。",
);
const MAKE_HOME: Words = words("Make home", "ホームにする");
const MODE: Words = words("Launch mode", "起動モード");
const GAME_DECIDES: Words = words(
    "{} chooses VR or desktop from its own launch settings.",
    "{}側の起動設定でVRかデスクトップかが決まります。",
);
const GOES: Words = words(
    "{} is open, so Join takes you there in the game.",
    "{}が起動中のため、ゲーム内でそのまま移動します。",
);
const GOES_OR_INVITES: Words = words(
    "{} is open, so Join takes you there in the game, or sends you an invite if that \
     doesn’t work.",
    "{}が起動中のため、ゲーム内でそのまま移動します。できない場合は招待を送ります。",
);
const INVITES: Words = words(
    "{} is open, so Join sends you an invite to accept in the game.",
    "{}が起動中のため、ゲーム内で承認する招待を送ります。",
);
const MORE_INFO: Words = words("More info", "詳しく");
const LESS_INFO: Words = words("Less info", "詳細を隠す");
const PUBLIC_RULES: Words = words(
    "Public spaces use stricter public-instance moderation rules. Conduct allowed in a private \
     space may still be moderated here.",
    "公開スペースでは、公開インスタンス向けのより厳しいモデレーション規則が適用されます。非公開\
     スペースで許される行為でも、ここではモデレーションの対象になる場合があります。",
);
const PRIVATE_RULES_REPORTS: Words = words(
    "{} uses different moderation rules in private spaces. Some public-space restrictions do not \
     apply, but reports are handled under public-instance moderation rules. Platform-wide rules \
     still apply.",
    "{}の非公開スペースでは、公開スペースとは異なるモデレーション規則が適用されます。公開\
     スペースの一部の制限は適用されませんが、報告は公開インスタンス向けのモデレーション規則に\
     基づいて処理されます。プラットフォーム全体の規則は引き続き適用されます。",
);
const PRIVATE_RULES: Words = words(
    "{} uses different moderation rules in private spaces. Some public-space restrictions do not \
     apply, and moderation relies more on local safety and instance-management tools. \
     Platform-wide rules and enforcement still apply.",
    "{}の非公開スペースでは、公開スペースとは異なるモデレーション規則が適用されます。公開\
     スペースの一部の制限は適用されず、モデレーションではローカルの安全機能やインスタンス管理\
     ツールがより重視されます。プラットフォーム全体の規則と措置は引き続き適用されます。",
);
const UNKNOWN_RULES: Words = words(
    "VRX couldn’t confirm which moderation context applies. Platform-wide rules still apply.",
    "どのモデレーション区分が適用されるか、VRXでは確認できませんでした。プラットフォーム全体の\
     規則は引き続き適用されます。",
);
const STOP_ASKING: Words = words(
    "Don’t ask again (turn it back on in Settings → Behavior)",
    "次から確認しない（「設定」→「動作」でいつでも戻せます）",
);
const MOVED: Words = words(
    "{} moved to a different instance — review before joining",
    "{}さんが別のインスタンスに移動しました — 参加前に確認してください",
);
const REVIEW: Words = words("Review updated location", "更新された場所を確認");
const GONE: Words = words(
    "{} is no longer available to join.",
    "{}さんには現在参加できません。",
);
const INVITE_GONE: Words = words(
    "This invite is no longer here.",
    "この招待はもうありません。",
);
const ROOM_GONE: Words = words(
    "This room is full or closed by now.",
    "このルームは満員になったか、閉じられました。",
);
const PARTIAL: Words = words(
    "VRX could not read all of the saved history.",
    "保存された履歴の一部を読み込めませんでした。",
);
const HISTORY: Words = words("History", "履歴");
const SINCE: Words = words("Friends since", "フレンドになった日");
const SINCE_BEFORE: Words = words(
    "Before {}, when VRX started keeping history",
    "{}より前（VRXが履歴の保存を始めた日）",
);
const LAST_TOGETHER: Words = words("Last together", "最後に一緒だった日");
const ROOMS_TOGETHER: Words = words("Instances together", "一緒のインスタンス");
const TIME_TOGETHER: Words = words("Time together", "一緒にいた時間");
const EARLIER_NAMES: Words = words("Earlier names", "以前の名前");
const UNTIL: Words = words("until {}", "{}まで");
const ALL_NAMES: Words = words("Show all {}", "{}件すべて表示");
const NO_HISTORY: Words = words("Nothing saved yet", "まだ保存された履歴はありません");
const NO_HISTORY_DETAIL: Words = words(
    "Coming online, joining worlds, going offline and friends list changes are saved here from \
     now on.",
    "これからのオンライン、ワールド移動、オフライン、フレンドリストの変化がここに保存されます。",
);

impl KeepFor {
    pub const fn label(self) -> Words {
        match self {
            Self::Session => words("Until VRX closes", "VRXを閉じるまで"),
            Self::Month => words("30 days", "30日"),
            Self::Quarter => words("90 days", "90日"),
            Self::Year => words("1 year", "1年"),
            Self::Forever => words("Forever", "無期限"),
        }
    }
}

/// The popup that is open, if any.
pub fn popup(cx: &App) -> Option<Dialog> {
    let ui = cx.global::<Ui>();
    let store = Store::of(cx);
    Some(match store.popup.as_ref()? {
        Popup::Join {
            to,
            in_vr,
            explains,
        } => join(to, *in_vr, *explains, ui, store),
        // These have a view of their own.
        Popup::Identities(_) | Popup::EditProfile(_) | Popup::Licenses => return None,
        Popup::History {
            told, all_names, ..
        } => history(told.as_ref(), *all_names, ui, store),
        Popup::ClearActivity(kind) => clear_activity(*kind, ui, cx),
        Popup::KeepActivity { shorter } => keep_activity(*shorter, ui, cx),
        Popup::Backups => screens::popup(ui, store),
        Popup::Restore(copy) => screens::question(copy.as_ref(), ui, store),
        Popup::SignOut(platform) => sign_out(*platform, ui, store),
        Popup::Part { who, name, how } => part(who, name, *how, ui)?,
        Popup::SetHome { world, name } => set_home(world, name, ui)?,
        Popup::About => closing(ui, ui.say(ABOUT))
            .child(note(ui.say(ABOUT_THIS)))
            .child(note(ui.say(ABOUT_SETTINGS)))
            .child(note(ui.say(UNOFFICIAL))),
    })
}

/// Opens the view of a popup that keeps something while it is open, such as what is
/// typed in it. [`popup`] draws all others.
pub fn open(popup: &Popup, cx: &mut App) -> Option<AnyView> {
    match popup {
        Popup::Identities(key) => Some(cx.new(|cx| Identities::new(key.clone(), cx)).into()),
        Popup::EditProfile(platform) => Some(EditProfile::open(*platform, cx).into()),
        Popup::Licenses => Some(cx.new(LicenseList::new).into()),
        Popup::Join { .. }
        | Popup::History { .. }
        | Popup::ClearActivity(_)
        | Popup::KeepActivity { .. }
        | Popup::Backups
        | Popup::Restore(_)
        | Popup::SignOut(_)
        | Popup::Part { .. }
        | Popup::SetHome { .. }
        | Popup::About => None,
    }
}

/// A popup with nothing to decide.
pub fn closing(ui: &Ui, title: impl Into<gpui::SharedString>) -> Dialog {
    dialog(title, |_, _, cx| Store::close_top(cx)).answer(close(ui))
}

pub fn close(ui: &Ui) -> Button {
    button("popup-close", ui.say(labels::CLOSE))
        .kind(ButtonKind::Confirm)
        .sized(ControlSize::Large)
        .on_press(|_, _, cx| Store::close_top(cx))
}

pub fn cancel(ui: &Ui) -> Button {
    button("popup-cancel", ui.say(CANCEL))
        .kind(ButtonKind::Plain)
        .sized(ControlSize::Large)
        .on_press(|_, _, cx| Store::close_top(cx))
}

/// Forgets everything of this kind that friends did, on the platforms that are
/// showing.
fn clear_activity(kind: Kind, ui: &Ui, cx: &App) -> Dialog {
    let clear = button("popup-clear", ui.say(CLEAR))
        .kind(ButtonKind::Danger)
        .sized(ControlSize::Large)
        .on_press(move |_, _, cx| {
            Store::close_top(cx);
            Store::clear_activity(cx, kind);
        });
    dialog(ui.say(CLEAR_TITLE), |_, _, cx| Store::close_top(cx))
        .child(note(ui.say(if kind == Kind::Rooms {
            CLEAR_ROOMS
        } else {
            CLEAR_DETAIL
        })))
        .children(
            kind.has(&Happening::Added)
                .then(|| warning(ui.say(CLEAR_TELLS))),
        )
        .children(screens::keep_theirs(ui, cx))
        .answer(cancel(ui))
        .answer(clear)
}

/// Longer choices count at once. Shorter ones say first what they delete.
fn keep_activity(shorter: Option<KeepFor>, ui: &Ui, cx: &App) -> Dialog {
    let store = Store::of(cx);
    let now = store.settings.keep_for;
    let choices = KeepFor::ALL.map(|keep| {
        let choose = move |_: &_, _: &mut _, cx: &mut App| {
            let now = Store::of(cx).settings.keep_for;
            let shorter = Some(keep).filter(|keep| keep.deletes(now));
            if shorter == Some(KeepFor::Session) {
                // It says which backups there are.
                Backups::look(cx);
            }
            if shorter.is_none() && keep != now {
                Store::keep_for(cx, keep);
            }
            Store::ask(cx, Popup::KeepActivity { shorter });
        };
        button(format!("keep {keep:?}"), ui.say(keep.label()))
            .chosen(keep == shorter.unwrap_or(now))
            .on_press(choose)
    });
    let popup = |title| dialog(ui.say(title), |_, _, cx| Store::close_top(cx));
    let popup = match shorter {
        None => closing(ui, ui.say(KEEP_TITLE)),
        Some(keep) => {
            let switch = button("popup-switch", ui.say(SWITCH))
                .kind(ButtonKind::Danger)
                .sized(ControlSize::Large)
                .on_press(move |_, _, cx| {
                    Store::close_top(cx);
                    Store::keep_for(cx, keep);
                });
            popup(KEEP_TITLE).answer(cancel(ui)).answer(switch)
        }
    };
    let deletes = shorter.map(|keep| {
        warning(match keep {
            KeepFor::Session => ui.say(KEEP_NOTHING).to_owned(),
            KeepFor::Month | KeepFor::Quarter | KeepFor::Year | KeepFor::Forever => {
                fill(ui.say(KEEP_SHORTER), ui.say(keep.label()))
            }
        })
    });
    let backups = shorter.filter(|keep| *keep == KeepFor::Session);
    let backups = backups.and_then(|_| screens::keep_theirs(ui, cx));
    let moving = shorter.is_none().then(|| screens::moving(ui, store));
    popup
        .child(note(ui.say(KEEP_DETAIL)))
        .child(pill_row().children(choices))
        .children(deletes)
        .children(backups)
        .children(moving)
}

fn sign_out(platform: Platform, ui: &Ui, store: &Store) -> Dialog {
    // VRX may just be asking whether the account is still signed in.
    let is_busy = store
        .accounts
        .standing(platform)
        .is_some_and(Standing::is_busy);
    let sign_out = button("popup-sign-out", ui.say(SIGN_OUT))
        .kind(ButtonKind::Danger)
        .sized(ControlSize::Large)
        .off(is_busy)
        .on_press(move |_, _, cx| {
            Store::close_top(cx);
            Accounts::sign_out(cx, platform);
        });
    let title = fill(ui.say(SIGN_OUT_TITLE), platform.info().name);
    dialog(title, |_, _, cx| Store::close_top(cx))
        .child(note(ui.say(SIGN_OUT_DETAIL)))
        .answer(cancel(ui))
        .answer(sign_out)
}

/// Names the person and the platform before anything happens.
fn part(who: &Key, name: &str, how: Parting, ui: &Ui) -> Option<Dialog> {
    let (platform, _) = who.split()?;
    let (title, detail) = match how {
        Parting::Unfriend => (UNFRIEND, UNFRIEND_DETAIL),
        Parting::Block => (BLOCK, BLOCK_DETAIL),
        Parting::Unblock => (UNBLOCK, UNBLOCK_DETAIL),
    };
    let who = who.clone();
    let yes = button("popup-part", ui.say(how.label()))
        .kind(how.kind())
        .sized(ControlSize::Large)
        .on_press(move |_, _, cx| {
            Store::close_top(cx);
            Acts::part(cx, who.clone(), how);
        });
    let popup = dialog(fill(ui.say(title), name), |_, _, cx| Store::close_top(cx))
        .pill(platform_name_pill(platform))
        .child(note(fill(ui.say(detail), platform.info().name)))
        .answer(cancel(ui))
        .answer(yes);
    Some(popup)
}

fn set_home(world: &Key, name: &str, ui: &Ui) -> Option<Dialog> {
    let (platform, _) = world.split()?;
    let world = world.clone();
    let yes = button("popup-home", ui.say(MAKE_HOME))
        .kind(ButtonKind::Confirm)
        .sized(ControlSize::Large)
        .on_press(move |_, _, cx| {
            Store::close_top(cx);
            Acts::set_home(cx, &world);
        });
    let detail = fill(ui.say(HOME_DETAIL), platform.info().name);
    let popup = dialog(ui.say(HOME_TITLE), |_, _, cx| Store::close_top(cx))
        .pill(platform_name_pill(platform))
        .child(title_and_detail(name.to_owned(), ""))
        .child(note(detail))
        .answer(cancel(ui))
        .answer(yes);
    Some(popup)
}

/// How many of the friends who are there the question shows.
const FACES: usize = 4;

fn join_title(to: &Destination, ui: &Ui) -> String {
    let access = to.place.access;
    match &to.lead {
        Lead::Friend { .. } | Lead::Together { .. } if access.access != Access::Unknown => {
            let word = labels::access(access, ui.access_words, ui.language);
            fill(ui.say(JOIN_TITLE), word)
        }
        Lead::Invite { from, .. } if to.place.world.is_empty() => fill(ui.say(JOIN_INVITE), from),
        Lead::Room { .. } | Lead::Friend { .. } | Lead::Together { .. } | Lead::Invite { .. } => {
            fill(ui.say(JOIN_WORLD), world(ui, &to.place))
        }
    }
}

/// Why VRX offers to go there.
fn join_reason(to: &Destination, ui: &Ui) -> String {
    match &to.lead {
        Lead::Room { name, people: None } => name.clone(),
        Lead::Room {
            name,
            people: Some(count),
        } => format!("{name} · {}", people(ui, *count)),
        Lead::Friend { name, .. } | Lead::Together { name, .. } => {
            is_in(ui, name, world(ui, &to.place))
        }
        Lead::Invite { from, .. } => fill(ui.say(INVITED_BY), from),
    }
}

/// The place the question was about is gone. It says nothing about where that was:
/// a friend may be hiding it by now.
fn nowhere(to: &Destination, ui: &Ui) -> Dialog {
    let gone = match &to.lead {
        Lead::Friend { name, .. } | Lead::Together { name, .. } => fill(ui.say(GONE), name),
        Lead::Invite { .. } => ui.say(INVITE_GONE).to_owned(),
        Lead::Room { .. } => ui.say(ROOM_GONE).to_owned(),
    };
    dialog(ui.say(JOIN_NOTHING), |_, _, cx| Store::close_top(cx))
        .pill(platform_name_pill(to.platform()))
        .child(warning(gone))
        .answer(cancel(ui))
        .answer(join_answer(ui).off(true))
}

fn join_answer(ui: &Ui) -> Button {
    button("popup-join", ui.say(JOIN))
        .kind(ButtonKind::Join)
        .sized(ControlSize::Large)
}

/// Which rules count there.
fn rules(space: PolicySpace, platform: Platform, ui: &Ui) -> String {
    match space {
        PolicySpace::Public => ui.say(PUBLIC_RULES).to_owned(),
        PolicySpace::Private if platform.supports(Feature::StrictReports) => {
            fill(ui.say(PRIVATE_RULES_REPORTS), platform.info().name)
        }
        PolicySpace::Private => fill(ui.say(PRIVATE_RULES), platform.info().name),
        PolicySpace::Unknown => ui.say(UNKNOWN_RULES).to_owned(),
    }
}

fn join(to: &Destination, in_vr: bool, explains: bool, ui: &Ui, store: &Store) -> Dialog {
    // The friend may have gone somewhere else while the question was open.
    let shown = move |to: &Destination, in_vr, explains, cx: &mut App| {
        let to = to.clone();
        Store::ask(
            cx,
            Popup::Join {
                to,
                in_vr,
                explains,
            },
        );
    };
    let (to, moved) = match to.now(store, ui) {
        Now::Same(to) => (to, None),
        Now::Moved(there) => (to.clone(), Some(there)),
        Now::Nowhere => return nowhere(to, ui),
    };
    let access = to.place.access;
    let platform = to.platform();
    let mut question = dialog(join_title(&to, ui), |_, _, cx| Store::close_top(cx))
        .pill(platform_name_pill(platform))
        .child(note(join_reason(&to, ui)));
    if access.access != Access::Unknown {
        let space = access.policy_space();
        let there = to.clone();
        let more = button(
            "popup-more",
            ui.say(if explains { LESS_INFO } else { MORE_INFO }),
        )
        .kind(ButtonKind::Bare)
        .sized(ControlSize::Small)
        .on_press(move |_, _, cx| shown(&there, in_vr, !explains, cx));
        question = question
            .pill(instance_pill(access))
            .child(pill_row().child(policy_space_pill(space)).child(more))
            .children(explains.then(|| note(rules(space, platform, ui))));
    }

    let world_key = Key::new(platform, &to.place.world_id);
    let friends = store.data.friends_at(&world_key, &to.place.instance_id, ui);
    if !friends.is_empty() {
        let faces = friends.iter().take(FACES);
        let faces = faces.map(|(friend, _)| friend_avatar(friend, store).sized(AvatarSize::Small));
        let more = friends.len().saturating_sub(FACES);
        let more = (more > 0).then(|| note(format!("+{more}")));
        question = question.child(pill_row().children(faces).children(more));
    }

    let is_same = moved.is_none();
    // Until VRX knows what a Join does, there is nothing to agree to.
    let ways = Play::ways(store, platform);
    let promised = ways.map_or(Promised::NotHow, Promised::Does);
    let (change, answer) = match moved {
        None => {
            let there = to.clone();
            let answer = join_answer(ui).off(ways.is_none());
            let answer = answer.on_press(move |_, _, cx| {
                Store::close_top(cx);
                Play::join(cx, &there, in_vr, promised);
            });
            (None, answer)
        }
        Some(there) => {
            let name = there.who().to_owned();
            let review = button("popup-review", ui.say(REVIEW))
                .kind(ButtonKind::Confirm)
                .sized(ControlSize::Large)
                .on_press(move |_, _, cx| {
                    shown(&there, in_vr, explains, cx);
                });
            (Some(fill(ui.say(MOVED), name)), review)
        }
    };
    let question = question.children(change.map(warning));

    let picks_mode = platform.supports(Feature::LaunchMode);
    let name = platform.info().name;
    let does = match ways {
        Some(Ways::Goes) => Some(GOES),
        Some(Ways::GoesOrInvites) => Some(GOES_OR_INVITES),
        Some(Ways::Invites) => Some(INVITES),
        Some(Ways::Starts) | None => None,
    };
    let is_choice = picks_mode && does.is_none();
    let question = if let Some(does) = does {
        question.child(note(fill(ui.say(does), name)))
    } else if picks_mode {
        let modes = [(true, ui.say(VR)), (false, ui.say(DESKTOP))];
        let there = to.clone();
        let pick = move |in_vr: &bool, _: &mut _, cx: &mut App| {
            shown(&there, *in_vr, explains, cx);
        };
        let modes = segmented("mode", modes, &in_vr, pick).label(ui.say(MODE));
        question.child(unseen_until(ways.is_some(), toolbar().child(modes)))
    } else {
        let decides = note(fill(ui.say(GAME_DECIDES), name));
        question.child(unseen_until(ways.is_some(), decides))
    };
    let there_always = to;
    let stop_asking = button("popup-stop-asking", ui.say(STOP_ASKING))
        .kind(ButtonKind::Bare)
        .sized(ControlSize::Small)
        .off(!is_same || ways.is_none())
        .on_press(move |_, _, cx| {
            // What the window shows can be a moment old, and this choice stays.
            let now = there_always.now(Store::of(cx), cx.global::<Ui>());
            if !matches!(now, Now::Same(_)) {
                return cx.refresh_windows();
            }
            Store::change_settings(cx, |settings| {
                settings.ask_before_joining = false;
                // Only what the user saw is their choice.
                if is_choice {
                    settings.join_in = if in_vr { JoinIn::Vr } else { JoinIn::Desktop };
                }
            });
            Store::close_top(cx);
            Play::join(cx, &there_always, in_vr, promised);
        });
    question
        .answer(cancel(ui))
        .answer(answer)
        .footnote(stop_asking)
}

/// How many of them a small popup shows.
const LATEST: usize = 40;

/// How many earlier names show at first.
const NAMES: usize = 3;

/// Since when somebody is a friend, their earlier names, and what the user and they
/// did together. `None` when VRX knows none of it.
fn friendship(platform: Platform, known: &Facts, all_names: bool, ui: &Ui) -> Option<gpui::Div> {
    let since = known.since.map(|since| match since {
        Since::On(at) => match age(ui, at) {
            Some(age) => format!("{} ({age})", day_of(ui, at)),
            None => day_of(ui, at),
        },
        Since::Before(at) => fill(ui.say(SINCE_BEFORE), day_of(ui, at)),
    });
    let together = known.together.as_ref();
    let last = together.map(|together| {
        let date = day_of(ui, together.last);
        let world = together.world.as_deref().unwrap_or_default();
        match ui.language {
            _ if world.is_empty() => date,
            Language::English => format!("{date} in {world}"),
            Language::Japanese => format!("{date}（{world}）"),
        }
    });
    let shown = facts()
        .wide_names()
        .fact(ui.say(SINCE), since)
        .fact(ui.say(LAST_TOGETHER), last)
        .fact(
            ui.say(ROOMS_TOGETHER),
            together.map(|together| number(together.rooms)),
        )
        .fact(
            ui.say(TIME_TOGETHER),
            together.map(|together| duration(ui, together.long)),
        );
    let names = if all_names { known.names.len() } else { NAMES };
    let names = known.names.iter().take(names).enumerate();
    let shown = names.fold(shown, |shown, (index, (name, until))| {
        let label = if index == 0 {
            ui.say(EARLIER_NAMES)
        } else {
            ""
        };
        let until = fill(ui.say(UNTIL), day_of(ui, *until));
        shown.fact(label, Some(format!("{name} · {until}")))
    });
    let hides_some = !all_names && known.names.len() > NAMES;
    let more = hides_some.then(|| {
        let more = fill(ui.say(ALL_NAMES), known.names.len());
        button(format!("all-names {platform:?}"), more)
            .sized(ControlSize::Small)
            .on_press(|_, _, cx| {
                Store::change(cx, |store| {
                    if let Some(Popup::History { all_names, .. }) = &mut store.popup {
                        *all_names = true;
                    }
                });
            })
    });
    (*known != Facts::default()).then(|| {
        stack()
            .child(shown)
            .children(more.map(|more| pill_row().child(more)))
    })
}

fn history(told: Option<&Told>, all_names: bool, ui: &Ui, store: &Store) -> Dialog {
    let popup = closing(ui, ui.say(HISTORY));
    let Some(told) = told else {
        return popup.child(loading_rows("history", 3));
    };
    let known = told.facts.iter().filter_map(|(platform, known)| {
        let known = friendship(*platform, known, all_names, ui)?;
        // One account needs no name.
        let is_one = told.facts.len() == 1;
        let whose = (!is_one).then(|| pill_row().child(platform_name_pill(*platform)));
        Some(stack().children(whose).child(known))
    });
    let popup = popup
        .children(told.is_partial.then(|| warning(ui.say(PARTIAL))))
        .children(known);
    match told.entries.as_slice() {
        // What could not be read may not be nothing.
        [] if told.is_partial => popup,
        [] => popup.child(empty_state(
            Icon::Activity,
            ui.say(NO_HISTORY),
            ui.say(NO_HISTORY_DETAIL),
        )),
        entries => {
            let rows = entries.iter().take(LATEST);
            let rows = rows.map(|entry| event_row(&entry.event, ui, store));
            popup.child(popup_list("history").children(rows))
        }
    }
}
