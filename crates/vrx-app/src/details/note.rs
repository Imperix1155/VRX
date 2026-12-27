//! What is said under a note that the user's account keeps, too.

use gpui::{AnyElement, IntoElement, ParentElement};
use vrx_platforms::Problem;
use vrx_ui::{
    Ui,
    kit::*,
    labels::{Words, fill, words},
    tokens::ControlSize,
};

use crate::{
    account_notes::{self, NOTE_LENGTH, Standing},
    linked::Account,
    store::Store,
    words::TRY_AGAIN,
};

const SAME_NOTE: Words = words("Also saved to your {} account", "{} アカウントにも保存済み");
const SAVING_NOTE: Words = words("Saving to your {} account…", "{} アカウントに保存中…");
const ONLY_HERE: Words = words(
    "Only on this PC so far.",
    "今はこの PC のみに保存されています。",
);
const SAVE_NOTE: Words = words("Save to {}", "{} に保存");
const LONGER_THAN_THEIRS: Words = words(
    "Only on this PC: {} keeps notes up to {} characters.",
    "この PC のみに保存: {} のメモは {} 文字までです。",
);
const LONGER_THAN_OURS: Words = words(
    "Your {} account has a longer note for this friend than VRX keeps ({} characters), so it \
     stays there.",
    "{} アカウントには、このフレンドの VRX で保存できる長さ（{} 文字）を超えるメモがあるため、\
     そのまま残しています。",
);
const NOTE_NOT_SAVED: Words = words(
    "Couldn’t reach {}. Saved on this PC.",
    "{} に接続できませんでした。この PC には保存済みです。",
);
const NOTE_REFUSED: Words = words(
    "{} didn’t accept this note. Saved on this PC.",
    "{} にこのメモを保存できませんでした。この PC には保存済みです。",
);
const NOTE_UNSURE: Words = words(
    "{} didn’t confirm this note, so it may or may not be there. Saved on this PC.",
    "{} からの確認が届かなかったため、メモが保存されたかどうかわかりません。\
     この PC には保存済みです。",
);
const NOTE_TOO_SOON: Words = words(
    "{} asked VRX to slow down. Saved on this PC; try again in a minute.",
    "{} から間隔をあけるよう求められました。この PC には保存済みです。\
     1分ほどしてからもう一度お試しください。",
);
const OTHER_NOTE: Words = words(
    "Your {} account has a different note for this friend:",
    "{} アカウントには、このフレンドの別のメモがあります:",
);
const EMPTY_NOTE: Words = words("(no note)", "（メモなし）");
const NOT_FOR_VRX: Words = words(
    "VRX can’t take this one: it keeps notes up to {} characters.",
    "このメモは VRX で保存できる長さ（{} 文字）を超えるため、取り込めません。",
);
const NOT_FOR_THEM: Words = words(
    "{} can’t take yours: it keeps notes up to {} characters.",
    "{} のメモは {} 文字までのため、自分のメモは保存できません。",
);
const TAKE_NOTE: Words = words("Use the {} note", "{} のメモを使う");
const KEEP_MINE: Words = words("Keep mine", "自分のメモを残す");

/// How much of another note is shown.
const EXCERPT_LINES: usize = 3;
const EXCERPT_LENGTH: usize = 200;

/// What is said about the note on the user's account.
#[derive(Default)]
pub struct Said {
    /// A few words, beside how long the note is.
    pub beside: Option<AnyElement>,
    /// Which of two notes the user wants, or what went wrong.
    pub below: Option<AnyElement>,
}

impl Said {
    fn beside(what: impl IntoElement) -> Self {
        Self {
            beside: Some(what.into_any_element()),
            below: None,
        }
    }

    fn below(what: impl IntoElement) -> Self {
        Self {
            beside: None,
            below: Some(what.into_any_element()),
        }
    }
}

/// `None` when there is nothing to say.
pub fn other_note(
    one: &Account,
    is_writing: bool,
    typed: &Typed,
    ui: &Ui,
    store: &Store,
) -> Option<Said> {
    let name = one.friend.split()?.0.info().name;
    let on_account = |words: Words| fill(ui.say(words), name);
    let saves = |label: String, over: Option<String>| {
        let one = one.clone();
        button("save-note", label)
            .sized(ControlSize::Small)
            .on_press(move |_, _, cx| account_notes::save(cx, &one, over.clone()))
    };
    let up_to = |words: Words, most: usize| fill(&on_account(words), most.to_string());
    let standing = account_notes::standing(store, one)?;
    if let Standing::Differs(theirs) = &standing {
        let shown = match excerpt(theirs) {
            shown if shown.is_empty() => ui.say(EMPTY_NOTE).to_owned(),
            shown => shown,
        };
        let (takes, typed, other) = (one.clone(), typed.clone(), theirs.clone());
        let take = button("take-note", on_account(TAKE_NOTE))
            .sized(ControlSize::Small)
            .on_press(move |_, _, cx| {
                account_notes::take(cx, &takes, &other);
                typed.set(&other, cx);
            });
        let not_here = account_notes::is_too_long(theirs);
        let not_here = not_here.then(|| fill(ui.say(NOT_FOR_VRX), NOTE_LENGTH.to_string()));
        let not_there = account_notes::too_long_there(store, one);
        let not_there = not_there.map(|most| up_to(NOT_FOR_THEM, most));
        let keep = saves(ui.say(KEEP_MINE).to_owned(), Some(theirs.clone()));
        let buttons = pill_row()
            .children(not_here.is_none().then_some(take))
            .children(not_there.is_none().then_some(keep));
        let why_not = [not_here, not_there].into_iter().flatten();
        let card = glass_card()
            .child(note(on_account(OTHER_NOTE)).spoken())
            .child(page_note(shown))
            .children(why_not.map(note))
            .child(buttons);
        return Some(Said::below(card));
    }
    // It would be about what was there before.
    if is_writing {
        return None;
    }
    let has_note = !store.settings.kept(one).note.is_empty();
    let quiet = |words: String| Said::beside(note(words));
    Some(match standing {
        Standing::Same if has_note => quiet(on_account(SAME_NOTE)),
        Standing::Same | Standing::Newer(_) | Standing::Differs(_) => return None,
        Standing::Saving => Said::beside(note(on_account(SAVING_NOTE)).spoken()),
        Standing::OnlyHere => Said::beside(
            pill_row()
                .child(note(ui.say(ONLY_HERE)))
                .child(saves(on_account(SAVE_NOTE), None)),
        ),
        Standing::TooLong(most) => quiet(up_to(LONGER_THAN_THEIRS, most)),
        Standing::TheirsTooLong => quiet(up_to(LONGER_THAN_OURS, NOTE_LENGTH)),
        Standing::Failed(problem) => {
            let words = match problem {
                Problem::TooManyRequests => NOTE_TOO_SOON,
                Problem::Unsure => NOTE_UNSURE,
                // VRX does not ask again until it was closed for a while.
                Problem::Refused => return Some(Said::below(warning(on_account(NOTE_REFUSED)))),
                Problem::Offline
                | Problem::ServiceDown
                | Problem::Ended
                | Problem::WrongDetails
                | Problem::WrongCode
                | Problem::Unexpected
                | Problem::Stopped => NOTE_NOT_SAVED,
            };
            // Only over what was there when the user wrote it.
            let known = store.data.profiles.get(&one.friend);
            let known = known.and_then(|profile| profile.note.clone());
            let again = saves(ui.say(TRY_AGAIN).to_owned(), known);
            Said::below(warning(on_account(words)).child(again))
        }
    })
}

/// The first lines of a note, for a card beside the user's own.
fn excerpt(note: &str) -> String {
    let lines: Vec<&str> = note.trim().lines().take(EXCERPT_LINES).collect();
    let lines = lines.join("\n");
    let short: String = lines.chars().take(EXCERPT_LENGTH).collect();
    if short.len() < note.trim().len() {
        format!("{}…", short.trim_end())
    } else {
        short
    }
}
