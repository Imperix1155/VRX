//! What the user sees of backups: a card in the settings, a part of the popup about
//! how long activity is kept, and the questions before something is replaced.

use std::{collections::BTreeSet, path::Path};

use gpui::{AnyElement, App, IntoElement, ParentElement};
use vrx_core::Platform;
use vrx_ui::{
    Ui,
    kit::*,
    labels::{Language, Words, fill, words},
    tokens::ControlSize,
};

use super::{Back, Backup, Backups, Counts, Ended, Every, NotIn, NotYet, Trouble, Why, Work};
use crate::{
    history::{Brought, KeepFor, NotBrought, Unfit},
    popups::{cancel, closing},
    settings::{BACKUPS_FEWEST, BACKUPS_MOST, Settings},
    store::{Popup, Store},
    words::{APP_IS_OPEN, ago, day_and_time, number, size},
};

const EXPORT: Words = words("Export your data", "データを書き出す");
const EXPORT_DETAIL: Words = words(
    "Saves your friends, notes and favorites to a file on this computer.",
    "フレンド、メモ、お気に入りをこのPCのファイルに保存します。",
);
const EXPORT_NOW: Words = words("Export…", "書き出す…");

const BY_ITSELF: Words = words("Back up automatically", "自動でバックアップ");
const BY_ITSELF_DETAIL: Words = words(
    "Saves a copy of your history, notes, stars and linked friends while VRX is open. Nothing is \
     uploaded.",
    "VRXを開いているあいだ、履歴、メモ、星、リンクしたフレンドをコピーします。アップロードは\
     しません。",
);
const HOW_OFTEN: Words = words("How often", "間隔");
const KEPT: Words = words("Copies to keep", "残す数");
const FOLDER: Words = words("Backup folder", "バックアップフォルダー");
const OWN_FOLDER: Words = words("VRX’s folder", "VRXのフォルダー");
const CHANGE_FOLDER: Words = words("Change folder…", "フォルダーを変更…");
const USE_OWN: Words = words("Use VRX’s folder", "VRXのフォルダーを使う");
const LAST: Words = words("Last backup: {}", "前回のバックアップ：{}");
const NONE_YET: Words = words("No backup yet", "まだバックアップはありません");
const WITHOUT_HISTORY: Words = words(
    "Activity is kept only until VRX closes, so copies have your notes, stars and linked friends, \
     but no history.",
    "アクティビティの保存期間が「VRXを閉じるまで」のため、コピーに入るのはメモ、星、リンクした\
     フレンドだけです。履歴は入りません。",
);

const MOVE: Words = words("Move your history", "履歴の移動");
const MOVE_DETAIL: Words = words(
    "A backup holds every platform, and your notes, stars and linked friends. Use it to move to a \
     new computer.",
    "バックアップにはすべてのプラットフォームの履歴、メモ、星、リンクしたフレンドが入ります。\
     新しいパソコンへの移行に使えます。",
);
const BACK_UP: Words = words("Back up…", "バックアップ…");
pub const RESTORE: Words = words("Restore…", "復元…");
const NOTHING_KEPT: Words = words(
    "No history is being saved, so a backup has none, and none can be brought in. Pick a time \
     above to change that.",
    "いまは履歴を保存していないため、バックアップに履歴は入らず、取り込みもできません。変えるには\
     上で期間を選んでください。",
);

const BRING_IN: Words = words("Bring in from {}", "{}から取り込む");
/// `{app}` is the other app, and `{}` the platform.
const BRING_IN_DETAIL: Words = words(
    "{app} has {} history only. Close {app} before bringing it in.",
    "{app}にあるのは{}の履歴だけです。取り込む前に{app}を閉じてください。",
);
const READING: Words = words("Reading {}’s history…", "{}の履歴を読み込み中…");
const BROUGHT_IN: Words = words(
    "Brought in from {}. Rooms: {}, friends since: {}, earlier names: {}.",
    "{}から取り込みました。ルーム：{}、フレンドになった日：{}、以前の名前：{}。",
);
const NOTHING_NEW: Words = words(
    "{} had nothing new to bring in.",
    "{}に新しく取り込むものはありませんでした。",
);
const LEFT_OUT_OLDER: Words = words(
    "What is older than the time you keep was left out.",
    "保存期間より古いものは取り込んでいません。",
);
const LEFT_OUT_OTHERS: Words = words(
    "Rooms that may belong to another account were left out.",
    "別のアカウントの可能性があるルームは取り込んでいません。",
);
const LEFT_OUT_FRIENDS: Words = words(
    "Some of your {} friends aren’t loaded yet. To get since when you are friends with them, too, \
     bring it in again later.",
    "{}のフレンドの一部をまだ読み込めていません。その人たちとフレンドになった日も取り込むには、\
     あとでもう一度取り込んでください。",
);

const RESTORE_TITLE: Words = words("Restore a backup?", "バックアップを復元しますか？");
const RESTORE_DETAIL: Words = words(
    "This replaces the history, notes, stars and linked friends in VRX with what is in the \
     backup. What you have now is kept as a copy in the backup folder first.",
    "VRXの履歴、メモ、星、リンクしたフレンドが、バックアップの内容に置き換わります。今のデータは\
     先にバックアップフォルダーにコピーして残します。",
);
const RESTORE_NOTES: Words = words(
    "This replaces the notes, stars and linked friends in VRX with what is in the backup. Your \
     history stays as it is. What you have now is kept as a copy in the backup folder first.",
    "VRXのメモ、星、リンクしたフレンドが、バックアップの内容に置き換わります。履歴はそのまま\
     残ります。今のデータは先にバックアップフォルダーにコピーして残します。",
);
const NO_HISTORY_BACK: Words = words(
    "Activity is kept only until VRX closes, so the history in the backup won’t come back. To get \
     it too, first pick how long to keep it on the Activity page.",
    "アクティビティの保存期間が「VRXを閉じるまで」のため、バックアップの履歴は戻りません。履歴も\
     戻すには、先に「アクティビティ」ページで保存期間を選んでください。",
);
/// `{}` is how long the user keeps activity.
const NO_OLDER_BACK: Words = words(
    "VRX keeps activity for {}, so anything older in the backup won’t come back. To get it too, \
     first pick a longer time on the Activity page.",
    "アクティビティの保存期間は{}です。バックアップにそれより古いものがあっても戻りません。それも\
     戻すには、先に「アクティビティ」ページで長い期間を選んでください。",
);
const CHOOSE_FILE: Words = words("Choose a file…", "ファイルを選択…");
const RESTORE_THIS: Words = words("Restore", "復元");
/// `{}` is every folder they are in, and [`BETWEEN`] is between two.
const BACKUPS_STAY: Words = words(
    "Backups you already have keep the history in them until you delete them. They are here: {}",
    "すでにあるバックアップの履歴は、自分で削除するまで残ります。フォルダー：{}",
);
const COPIES: Words = words("Your backups", "バックアップ");
const COPIES_DETAIL: Words = words(
    "Pick the one to go back to, or choose a file from somewhere else.",
    "戻したいバックアップを選ぶか、別の場所のファイルを選択してください。",
);
const NO_COPIES: Words = words("No backups yet.", "バックアップはまだありません。");
const BETWEEN: Words = words(", ", "、");
const NEW_HISTORY: Words = words(
    "Made after your history was damaged",
    "履歴が壊れたあとに作成",
);
const NO_HISTORY: Words = words("Without history", "履歴なし");
const FROM_SAFETY: Words = words("What you had before a restore", "復元する前のデータ");

impl Every {
    const fn label(self) -> Words {
        match self {
            Self::Day => words("Daily", "毎日"),
            Self::ThreeDays => words("Every 3 days", "3日ごと"),
            Self::Week => words("Weekly", "毎週"),
        }
    }
}

impl Trouble {
    const fn says(self) -> Words {
        match self {
            Self::Folder => words(
                "The backup folder can’t be used.",
                "バックアップフォルダーを使えません。",
            ),
            Self::Failed => words(
                "The last backup didn’t finish.",
                "前回のバックアップは完了しませんでした。",
            ),
            Self::Broken => words(
                "The last backup didn’t check out, so it was discarded.",
                "前回のバックアップは確認できなかったので捨てました。",
            ),
        }
    }
}

/// What to show about how something ended.
pub fn says(ended: Ended, ui: &Ui) -> String {
    let say = |english, japanese| ui.say(words(english, japanese)).to_owned();
    match ended {
        Ended::BackedUp => say(
            "Backup saved. Keep it private: it holds your friends’ names and your notes.",
            "バックアップを保存しました。フレンドの名前とメモが含まれるため、他の人に渡さないで\
             ください。",
        ),
        Ended::NotBackedUp => say(
            "The backup couldn’t be saved.",
            "バックアップを保存できませんでした。",
        ),
        Ended::NotThere => say(
            "VRX can’t save in that folder. Pick another one, outside the folders of games and \
             other apps.",
            "そのフォルダーには保存できません。ゲームやほかのアプリのフォルダー以外を選んでください。",
        ),
        Ended::Restored(back) => restored(back, ui),
        Ended::HalfRestored => say(
            "The backup is back, but your notes and favorites couldn’t be saved yet. Check that the \
             disk isn’t full.",
            "バックアップを復元しましたが、メモとお気に入りはまだ保存できていません。ディスクの空き容量を確認してください。",
        ),
        Ended::NotRestored(Unfit::NotABackup) => say(
            "That file isn’t a VRX backup, or it is damaged. Nothing was changed.",
            "そのファイルはVRXのバックアップではないか、壊れています。何も変更されていません。",
        ),
        Ended::NotRestored(Unfit::Newer) => say(
            "That backup was made by a newer VRX. Update VRX first.",
            "そのバックアップは新しいバージョンのVRXで作られています。先にVRXを更新してください。",
        ),
        Ended::NotRestored(Unfit::Failed) => say(
            "The backup couldn’t be restored. Nothing was changed.",
            "バックアップを復元できませんでした。何も変更されていません。",
        ),
        Ended::BroughtIn(app, brought, lacks) => brought_in(app, brought, lacks, ui),
        Ended::NotBroughtIn(app, why) => not_brought_in(app, why, ui),
        Ended::Exported(counts) => exported(counts, ui),
        Ended::NotExported(None) => say(
            "Couldn’t save the file. Try another folder.",
            "ファイルを保存できませんでした。別のフォルダーをお試しください。",
        ),
        Ended::NotExported(Some(NotYet::SignedOut)) => say(
            "Sign in to an account first.",
            "先にアカウントにサインインしてください。",
        ),
        Ended::NotExported(Some(NotYet::Loading)) => say(
            "VRX is still loading your friends. Try again in a moment.",
            "フレンドを読み込み中です。少し待ってからもう一度お試しください。",
        ),
    }
}

fn fill_counts(says: &str, counts: [usize; 3]) -> String {
    let count = |count| number(u32::try_from(count).unwrap_or(u32::MAX));
    let counts = counts.into_iter();
    counts.fold(says.to_owned(), |says, one| {
        says.replacen("{}", &count(one), 1)
    })
}

/// Sentences one after the other.
fn together(says: impl IntoIterator<Item = String>, ui: &Ui) -> String {
    let between = match ui.language {
        Language::English => " ",
        Language::Japanese => "",
    };
    says.into_iter().collect::<Vec<_>>().join(between)
}

fn restored(back: Back, ui: &Ui) -> String {
    let done = words("Backup restored.", "バックアップを復元しました。");
    let damaged = back.was_damaged.then_some(words(
        "The history you had was damaged. Its file stays in VRX’s folder, under a name that \
         begins with “history.damaged”.",
        "復元する前の履歴は壊れていました。そのファイルは「history.damaged」で始まる名前で\
         VRXのフォルダーに残ります。",
    ));
    let own = if back.was_damaged {
        words(
            "The backup folder can’t be used right now, so the copy of the notes, stars and \
             linked friends you had is in VRX’s folder, too.",
            "いまはバックアップフォルダーを使えないため、復元する前のメモ、星、リンクしたフレンドも\
             VRXのフォルダーに残しました。",
        )
    } else {
        words(
            "The backup folder can’t be used right now, so the copy of what you had is in VRX’s \
             folder.",
            "いまはバックアップフォルダーを使えないため、復元する前のデータはVRXのフォルダーに\
             残しました。",
        )
    };
    let own = back.is_in_own.then_some(own);
    let older = back.lacks_older.then_some(words(
        "What is older than the time you keep was left out. To get it too, pick a longer time and \
         restore again.",
        "保存期間より古いものは戻していません。それも戻すには、期間を長くしてからもう一度復元して\
         ください。",
    ));
    let all = std::iter::once(done).chain(damaged).chain(own).chain(older);
    together(all.map(|says| ui.say(says).to_owned()), ui)
}

fn exported(counts: Counts, ui: &Ui) -> String {
    let done = words(
        "Saved. Friends: {}, notes: {}, favorites: {}.",
        "保存しました（フレンド：{}、メモ：{}、お気に入り：{}）。",
    );
    let favorites = words(
        "Some of your game favorites aren’t in it, because VRX hasn’t loaded them. Open Explore → \
         Favorites, then export again.",
        "ゲームのお気に入りの一部は、まだ読み込まれていないため入っていません。「探索」の\
         「お気に入り」を開いてから、もう一度書き出してください。",
    );
    let more_favorites = words(
        "VRX doesn’t know all of your {} favorites, so some aren’t in it.",
        "VRXは{}のお気に入りをすべて読み込めていないため、一部は入っていません。",
    );
    let no_friends = words(
        "Your {} friends aren’t in it, because their list isn’t loaded. Try again later.",
        "{}のフレンドは、一覧が読み込まれていないため入っていません。あとでもう一度お試しください。",
    );
    let some_friends = words(
        "Some of your {} friends aren’t in it, because their list didn’t load completely. Try \
         again later.",
        "{}のフレンドの一部は、一覧をすべて読み込めなかったため入っていません。あとでもう一度\
         お試しください。",
    );
    let count = [counts.friends, counts.notes, counts.favorites];
    let done = fill_counts(ui.say(done), count);
    let friends = counts.lacks_friends.into_iter().flatten();
    let friends = friends.map(|(platform, has_some)| {
        let words = if has_some { some_friends } else { no_friends };
        fill(ui.say(words), platform.info().name)
    });
    let lacks = counts.lacks_favorites.into_iter().flatten();
    let (has_more, not_loaded): (Vec<_>, Vec<_>) = lacks.partition(|(_, is_read)| *is_read);
    let not_loaded = (!not_loaded.is_empty()).then(|| ui.say(favorites).to_owned());
    let has_more = has_more.into_iter();
    let has_more = has_more.map(|(one, _)| fill(ui.say(more_favorites), one.info().name));
    let favorites = not_loaded.into_iter().chain(has_more);
    together(std::iter::once(done).chain(friends).chain(favorites), ui)
}

fn brought_in(app: &str, brought: Brought, lacks: Option<Platform>, ui: &Ui) -> String {
    let counts = [brought.rooms, brought.friends, brought.names];
    let first = if counts == [0; 3] {
        fill(ui.say(NOTHING_NEW), app)
    } else {
        fill_counts(&fill(ui.say(BROUGHT_IN), app), counts)
    };
    let older = brought.has_older.then_some(LEFT_OUT_OLDER);
    let others = brought.has_others.then_some(LEFT_OUT_OTHERS);
    let more = older.into_iter().chain(others);
    let more = more.map(|says| ui.say(says).to_owned());
    let friends = lacks.map(|platform| fill(ui.say(LEFT_OUT_FRIENDS), platform.info().name));
    together(std::iter::once(first).chain(more).chain(friends), ui)
}

fn not_brought_in(app: &str, why: NotIn, ui: &Ui) -> String {
    let (says, about) = match why {
        NotIn::SignedOut(platform) => (
            words("Sign in to {} first.", "先に{}にサインインしてください。"),
            platform.info().name,
        ),
        NotIn::NoFriends(platform) => (
            words(
                "Your {} friends aren’t loaded yet. Try again in a moment.",
                "{}のフレンドをまだ読み込めていません。少ししてからもう一度お試しください。",
            ),
            platform.info().name,
        ),
        NotIn::Because(why) => {
            let says = match why {
                NotBrought::IsOpen => APP_IS_OPEN,
                NotBrought::NotFound => words(
                    "No {} history was found on this computer.",
                    "このパソコンに{}の履歴は見つかりませんでした。",
                ),
                NotBrought::NoHistory => words(
                    "{} has no history for this account.",
                    "{}にこのアカウントの履歴はありません。",
                ),
                NotBrought::Failed => words(
                    "That didn’t finish. Try again.",
                    "最後まで終わりませんでした。もう一度お試しください。",
                ),
            };
            (says, app)
        }
    };
    fill(ui.say(says), about)
}

impl Ended {
    /// It is about a file for other programs, not about a backup.
    const fn is_export(self) -> bool {
        matches!(self, Self::Exported(_) | Self::NotExported(_))
    }
}

/// How it goes with what the user pressed for, or how it ended.
fn progress(backups: &Backups, ui: &Ui, is_export: bool) -> Vec<AnyElement> {
    let exports = backups.work() == Some(Work::Exporting);
    let work = match backups.work() {
        Some(Work::BackingUp) => Some(words("Saving the backup…", "バックアップを保存中…")),
        Some(Work::Exporting) => Some(words("Saving the file…", "ファイルを保存中…")),
        Some(Work::Restoring) => Some(words("Restoring…", "復元中…")),
        Some(Work::BringingIn(_)) => Some(READING),
        Some(Work::Asking | Work::TakingFolder | Work::ByItself) | None => None,
    };
    let app = match backups.work() {
        Some(Work::BringingIn(app)) => app,
        Some(_) | None => "",
    };
    let work = work.filter(|_| exports == is_export);
    let work = work.map(|work| note(fill(ui.say(work), app)).into_any_element());
    let ended = backups.ended;
    let ended = ended.filter(|ended| ended.is_export() == is_export);
    let ended = ended.map(|ended| {
        let says = says(ended, ui);
        if ended.worked() {
            note(says).into_any_element()
        } else {
            warning(says).into_any_element()
        }
    });
    work.into_iter().chain(ended).collect()
}

/// The line under a backup's time.
fn about(copy: &Backup, ui: &Ui, settings: &Settings) -> String {
    let what = match copy.why {
        Why::Due => None,
        Why::DueWithoutHistory => Some(NO_HISTORY),
        Why::Safety => Some(FROM_SAFETY),
    };
    // A new history has a new mark. Whoever wants the old one back picks another backup,
    // however new this one is.
    let is_new = settings.history_began_anew.is_some() && copy.mark == settings.backup_mark;
    let new = (is_new && copy.why.has_history()).then_some(NEW_HISTORY);
    let says = what.into_iter().chain(new);
    let says = says.map(|says| ui.say(says).to_owned());
    let says: Vec<_> = says.chain([size(copy.bytes)]).collect();
    says.join(" · ")
}

fn keeps_history(store: &Store) -> bool {
    store.settings.keep_for != KeepFor::Session
}

/// The cards in the settings.
pub fn cards(ui: &Ui, store: &Store) -> [Surface; 2] {
    let backups = &store.backups;
    let export = button("export", ui.say(EXPORT_NOW))
        .off(!backups.is_free())
        .on_press(|_, _, cx| Backups::export(cx));
    let export = glass_card()
        .child(setting(ui.say(EXPORT), ui.say(EXPORT_DETAIL)).child(export))
        .children(progress(backups, ui, true));
    [export, by_itself(ui, store)]
}

fn by_itself(ui: &Ui, store: &Store) -> Surface {
    let (backups, settings) = (&store.backups, &store.settings);
    let switch = on_off("back up", settings.backs_up, ui, |on, _, cx| {
        let on = *on;
        Store::change_settings(cx, |settings| settings.backs_up = on);
        Backups::look(cx);
    });
    let restore = button("restore", ui.say(RESTORE))
        .off(!backups.is_free())
        .on_press(|_, _, cx| Backups::show(cx));
    let newest = backups.copies.iter().find(|copy| copy.why != Why::Safety);
    let last = newest.map_or_else(
        || ui.say(NONE_YET).to_owned(),
        |copy| fill(ui.say(LAST), ago(ui, copy.at)),
    );
    let card = glass_card()
        .child(
            setting(ui.say(BY_ITSELF), ui.say(BY_ITSELF_DETAIL))
                .child(restore)
                .child(switch.label(ui.say(BY_ITSELF))),
        )
        .children(progress(backups, ui, false));
    if !settings.backs_up {
        return card;
    }
    let often = Every::ALL.map(|every| (every, ui.say(every.label())));
    let often = segmented(
        "how often",
        often,
        &settings.backup_every,
        |every, _, cx| {
            let every = *every;
            Store::change_settings(cx, |settings| settings.backup_every = every);
            Backups::look(cx);
        },
    );
    let kept = stepper(
        "backups kept",
        ui.say(KEPT),
        settings.backups_kept,
        (BACKUPS_FEWEST, BACKUPS_MOST),
        |kept, _, cx| Store::change_settings(cx, |settings| settings.backups_kept = kept),
    );
    let chosen = settings.backup_folder.as_ref();
    let folder = chosen.map(|folder| {
        // The root of a drive has no name of its own.
        let name = folder.file_name().unwrap_or(folder.as_os_str());
        name.to_string_lossy().into_owned()
    });
    let folder = folder.unwrap_or_else(|| ui.say(OWN_FOLDER).to_owned());
    let change = button("change backup folder", ui.say(CHANGE_FOLDER))
        .off(!backups.is_free())
        .on_press(|_, _, cx| Backups::pick_folder(cx));
    let own = chosen.map(|_| {
        button("own backup folder", ui.say(USE_OWN))
            .off(!backups.is_free())
            .on_press(|_, _, cx| Backups::use_own_folder(cx))
    });
    card.child(line())
        .child(setting(ui.say(HOW_OFTEN), "").child(often.label(ui.say(HOW_OFTEN))))
        .child(setting(ui.say(KEPT), "").child(kept))
        .child(setting(ui.say(FOLDER), folder).children(own).child(change))
        .child(note(last))
        .children((!keeps_history(store)).then(|| note(ui.say(WITHOUT_HISTORY))))
        .children(backups.trouble.map(|it| warning(ui.say(it.says()))))
}

/// The part of the popup about how long activity is kept that takes it elsewhere.
pub fn moving(ui: &Ui, store: &Store) -> Section {
    let backups = &store.backups;
    let (is_kept, is_off) = (keeps_history(store), !backups.is_free());
    let back_up = button("back up", ui.say(BACK_UP))
        .off(is_off)
        .on_press(|_, _, cx| Backups::save_as(cx));
    let restore = button("restore", ui.say(RESTORE))
        .off(is_off)
        .on_press(|_, _, cx| Backups::show(cx));
    let apps = ui.platforms.iter().filter_map(|platform| {
        let app = store.accounts.adapter(platform)?.other_app()?;
        Some((platform, app.name))
    });
    let apps: Vec<(Platform, &str)> = apps.collect();
    let hints = apps.iter().map(|(platform, app)| {
        let hint = fill(ui.say(BRING_IN_DETAIL), platform.info().name);
        note(hint.replace("{app}", app))
    });
    let bring_in = apps.iter().map(|(platform, app)| {
        let platform = *platform;
        button(format!("bring in {app}"), fill(ui.say(BRING_IN), app))
            .off(is_off || !is_kept)
            .on_press(move |_, _, cx| Backups::bring_in(cx, platform))
    });
    group(ui.say(MOVE))
        .child(note(ui.say(MOVE_DETAIL)))
        .children(hints)
        .child(pill_row().children(bring_in).child(back_up).child(restore))
        .children((!is_kept).then(|| warning(ui.say(NOTHING_KEPT))))
        .children(progress(backups, ui, false))
}

/// That backups keep what the user is about to delete, when there are some with a history.
pub fn keep_theirs(ui: &Ui, cx: &App) -> Option<Warning> {
    let copies = Store::of(cx).backups.copies.iter();
    let copies = copies.filter(|copy| copy.why.has_history());
    // Some may be in VRX's own folder, whichever the user chose.
    let folders: BTreeSet<_> = copies.filter_map(|copy| copy.file.parent()).collect();
    let folders = folders.into_iter().map(Path::to_string_lossy);
    let folders = folders.collect::<Vec<_>>().join(ui.say(BETWEEN));
    let has_some = !folders.is_empty();
    has_some.then(|| warning(fill(ui.say(BACKUPS_STAY), folders)))
}

/// Every backup there is, to pick one.
pub fn popup(ui: &Ui, store: &Store) -> Dialog {
    let backups = &store.backups;
    let choose = button("popup-choose", ui.say(CHOOSE_FILE))
        .kind(ButtonKind::Plain)
        .sized(ControlSize::Large)
        .off(!backups.is_free())
        .on_press(|_, _, cx| Store::ask(cx, Popup::Restore(None)));
    let popup = closing(ui, ui.say(COPIES))
        .answer(choose)
        .child(note(ui.say(COPIES_DETAIL)));
    if backups.copies.is_empty() {
        return popup.child(note(ui.say(NO_COPIES)));
    }
    let rows = backups.copies.iter().enumerate().map(|(index, copy)| {
        let ask = copy.clone();
        let restore = button(("restore", index), ui.say(RESTORE_THIS))
            .named(format!(
                "{} {}",
                ui.say(RESTORE_THIS),
                day_and_time(ui, copy.at)
            ))
            .off(!backups.is_free())
            .on_press(move |_, _, cx| Store::ask(cx, Popup::Restore(Some(ask.clone()))));
        glass_card().child(
            setting(day_and_time(ui, copy.at), about(copy, ui, &store.settings)).child(restore),
        )
    });
    popup.child(popup_list("backups").children(rows))
}

/// Asks before everything is replaced. Without a `copy` the user picks a file.
pub fn question(copy: Option<&Backup>, ui: &Ui, store: &Store) -> Dialog {
    let has_history = copy.is_none_or(|copy| copy.why.has_history());
    let detail = if has_history {
        RESTORE_DETAIL
    } else {
        RESTORE_NOTES
    };
    let keep_for = store.settings.keep_for;
    let loses = match keep_for {
        KeepFor::Session => Some(ui.say(NO_HISTORY_BACK).to_owned()),
        KeepFor::Month | KeepFor::Quarter | KeepFor::Year => {
            Some(fill(ui.say(NO_OLDER_BACK), ui.say(keep_for.label())))
        }
        KeepFor::Forever => None,
    };
    let when = copy.map(|copy| {
        let about = about(copy, ui, &store.settings);
        glass_card().child(setting(day_and_time(ui, copy.at), about))
    });
    let words = if copy.is_some() {
        RESTORE_THIS
    } else {
        CHOOSE_FILE
    };
    let copy = copy.cloned();
    let restore = button("popup-restore", ui.say(words))
        .kind(ButtonKind::Danger)
        .sized(ControlSize::Large)
        .on_press(move |_, _, cx| {
            Store::close_top(cx);
            match &copy {
                Some(copy) => Backups::restore(cx, copy),
                None => Backups::restore_file(cx),
            }
        });
    dialog(ui.say(RESTORE_TITLE), |_, _, cx| Store::close_top(cx))
        .children(when)
        .child(note(ui.say(detail)))
        .children(loses.filter(|_| has_history).map(warning))
        .answer(cancel(ui))
        .answer(restore)
}

#[cfg(test)]
mod tests {
    use std::time::SystemTime;

    use super::*;
    use crate::settings::BeganAnew;

    /// The newest is not the best one to go back to when the history was damaged.
    #[test]
    fn a_backup_says_that_it_is_of_a_new_history() {
        let ui = Ui::default();
        let mut settings = Settings {
            backup_mark: 2,
            ..Settings::default()
        };
        let is_new = |settings: &Settings, why, mark| {
            let copy = Backup {
                file: "copy.db".into(),
                why,
                mark,
                at: SystemTime::now(),
                bytes: 5,
            };
            about(&copy, &ui, settings).contains(ui.say(NEW_HISTORY))
        };
        assert!(!is_new(&settings, Why::Due, 2));
        let (file, is_seen) = ("history.damaged.db".into(), true);
        settings.history_began_anew = Some(BeganAnew { file, is_seen });
        for (why, mark, says) in [
            (Why::Due, 2, true),
            (Why::Safety, 2, true),
            (Why::DueWithoutHistory, 2, false),
            (Why::Due, 1, false),
        ] {
            assert_eq!(is_new(&settings, why, mark), says, "{why:?} {mark}");
        }
    }

    /// A damaged history and a folder that nobody may write to can come together.
    #[test]
    fn a_restore_says_where_everything_from_before_is() {
        let ui = Ui::default();
        for (was_damaged, is_in_own) in [(false, false), (false, true), (true, false), (true, true)]
        {
            let back = Back {
                was_damaged,
                is_in_own,
                lacks_older: false,
            };
            let says = restored(back, &ui);
            assert_eq!(says.contains("history.damaged"), was_damaged, "{says}");
            let folder = "backup folder can’t be used";
            assert_eq!(says.contains(folder), is_in_own, "{says}");
        }
    }
}
