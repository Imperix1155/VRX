//! The popup where the user changes what they say about themselves on a platform.

use gpui::{
    App, AppContext, Context, Entity, IntoElement, ParentElement, Render, Subscription, Window,
};
use vrx_core::{
    ABOUT_LONGEST, MyChanges, MyProfile, MyStatus, PRONOUNS_LONGEST, Platform, Presence,
    SAYS_LONGEST, Signal, UserStatus,
};
use vrx_platforms::{Problem, Saved};
use vrx_ui::{
    Ui,
    kit::*,
    labels::{self, Words, fill, words},
    tokens::ControlSize,
};

use crate::{
    acts::{Acts, why_not_saved},
    asks::{Answer, Question},
    popups::cancel,
    store::Store,
    words::PRONOUNS,
};

const TITLE: Words = words("Your {} profile", "{} のプロフィール");
const INTRO: Words = words(
    "What you save here changes your profile in {}.",
    "ここで保存すると {} のプロフィールが変わります。",
);
const NOT_LOADED: Words = words(
    "Couldn’t load your {} profile. Check your connection and try again.",
    "{} のプロフィールを読み込めませんでした。接続を確認して、もう一度お試しください。",
);
const ABOUT: Words = words("Bio", "自己紹介");
const ABOUT_HINT: Words = words(
    "Tell people a little about yourself",
    "自分について少し書いてみましょう",
);
const PRONOUNS_HINT: Words = words("For example, they/them", "例: they/them");
const STATUS: Words = words("Status", "ステータス");
const SAYS: Words = words("Status text", "ステータスメッセージ");
const SAYS_HINT: Words = words("For example, Hanging out", "例: まったり中");
const TOO_LONG: Words = words(
    "Some text is too long to save.",
    "長すぎて保存できない項目があります。",
);
const SAVE: Words = words("Save", "保存");
const SAVING: Words = words("Saving…", "保存中…");
const SAVED: Words = words("Profile saved to {}.", "{} にプロフィールを保存しました。");

/// How many empty rows show while the platform is asked.
const ROWS: usize = 3;

pub struct EditProfile {
    platform: Platform,
    /// As the platform has it. `None` until it said so.
    was: Option<MyProfile>,
    about: Typed,
    pronouns: Typed,
    status: Option<UserStatus>,
    says: Typed,
    /// Why the last try to save it did not work.
    trouble: Option<Problem>,
    /// What was sent and may be there, although the platform did not say so.
    tried: MyChanges,
    _watching: [Subscription; 4],
}

impl EditProfile {
    fn new(platform: Platform, cx: &mut Context<Self>) -> Self {
        let boxes = [(); 3].map(|()| Typed::new("", cx));
        let [about, pronouns, says] = boxes;
        let watching = [
            about.redraws(cx),
            pronouns.redraws(cx),
            says.redraws(cx),
            cx.observe_global::<Store>(Self::fill_in),
        ];
        let mut popup = Self {
            platform,
            was: None,
            about,
            pronouns,
            status: None,
            says,
            trouble: None,
            tried: MyChanges::default(),
            _watching: watching,
        };
        popup.fill_in(cx);
        popup
    }

    /// The one that is open, also if its window was gone for a while, or a new one.
    pub fn open(platform: Platform, cx: &mut App) -> Entity<Self> {
        let editing = Store::of(cx).editing.clone();
        let is_it = |popup: &Entity<Self>| popup.read(cx).platform == platform;
        if let Some(popup) = editing.filter(is_it) {
            return popup;
        }
        let popup = cx.new(|cx| Self::new(platform, cx));
        cx.global_mut::<Store>().editing = Some(popup.clone());
        popup
    }

    /// Whether it can close without a word. Otherwise only Cancel throws away what was typed.
    pub fn can_go(&self, cx: &App) -> bool {
        self.changes(cx).is_empty() && !Store::of(cx).acts.is_saving(self.platform)
    }

    /// Takes over what the platform says, once. After that the boxes are the user's.
    fn fill_in(&mut self, cx: &mut Context<Self>) {
        let store = Store::of(cx);
        let answer = store.asks.newest(self.platform, &Question::Me);
        let is_ready = answer == Answer::Here(None) && !store.acts.is_saving(self.platform);
        if self.was.is_some() || !is_ready {
            return;
        }
        let Some(me) = store.data.me.get(&self.platform).cloned() else {
            return;
        };
        self.about.fill(&me.about, cx);
        self.pronouns.fill(&me.pronouns, cx);
        if let Some(status) = &me.status {
            self.status = status.is;
            self.says.fill(&status.says, cx);
        }
        self.was = Some(me);
        cx.notify();
    }

    /// What is different from what the platform has.
    fn changes(&self, cx: &App) -> MyChanges {
        let Some(was) = &self.was else {
            return MyChanges::default();
        };
        let new = MyProfile {
            about: self.about.text(cx),
            pronouns: self.pronouns.text(cx),
            status: was.status.as_ref().map(|_| MyStatus {
                is: self.status,
                says: self.says.text(cx),
            }),
        };
        was.changes_to(&new, &self.tried)
    }

    /// Closes when that worked. Otherwise everything that was typed stays.
    fn save(&mut self, cx: &mut Context<Self>) {
        let (platform, changes) = (self.platform, self.changes(cx));
        self.trouble = None;
        let popup = cx.weak_entity();
        Acts::change_me(cx, platform, changes, move |cx, saved| {
            let words = match saved.problem {
                None => fill(cx.global::<Ui>().say(SAVED), platform.info().name),
                Some(problem) => {
                    let stays = popup.update(cx, |popup, cx| {
                        popup.trouble = Some(problem);
                        popup.keep(saved);
                        cx.notify();
                    });
                    if stays.is_ok() {
                        return;
                    }
                    why_not_saved(problem, platform, cx.global::<Ui>())
                }
            };
            Store::say(cx, words);
            if popup.upgrade().is_some() {
                Store::close_top(cx);
            }
        });
    }

    /// What worked is how it is now. What may have worked goes out again the next time,
    /// even if the user puts it back to how it was, and the rest only if it is different.
    fn keep(&mut self, saved: Saved) {
        self.was = self.was.take().map(|was| was.with(&saved.done));
        let tried = std::mem::take(&mut self.tried);
        self.tried = tried.without(&saved.done).and(saved.unsure);
    }

    /// What the user can type and pick.
    fn boxes(&self, was: &MyProfile, cx: &Context<Self>) -> gpui::Div {
        let ui = cx.global::<Ui>();
        let length = |typed: &Typed, longest: usize| {
            let length = MyProfile::length(typed.text(cx).trim());
            toolbar().at_end(note(format!("{length}/{longest}")))
        };
        let boxes = stack()
            .child(text_area("about", &self.about, ui.say(ABOUT_HINT)).labeled(ui.say(ABOUT)))
            .child(length(&self.about, ABOUT_LONGEST))
            .child(
                text_field("pronouns", &self.pronouns, ui.say(PRONOUNS_HINT))
                    .labeled(ui.say(PRONOUNS)),
            )
            .child(length(&self.pronouns, PRONOUNS_LONGEST));
        if was.status.is_none() {
            return boxes;
        }
        let choices = UserStatus::CHOICES.map(|status| {
            let signal = Signal::new(Presence::InGame, Some(status));
            let pick = move |popup: &mut Self, _: &_, _: &mut _, cx: &mut Context<Self>| {
                popup.status = Some(status);
                cx.notify();
            };
            button(
                format!("status {signal:?}"),
                labels::signal(signal, ui.language),
            )
            .status(signal)
            .chosen(self.status == Some(status))
            .on_press(cx.listener(pick))
        });
        boxes
            .child(group(ui.say(STATUS)).child(pill_row().children(choices)))
            .child(text_field("says", &self.says, ui.say(SAYS_HINT)).labeled(ui.say(SAYS)))
            .child(length(&self.says, SAYS_LONGEST))
    }
}

impl Render for EditProfile {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let (platform, name) = (self.platform, self.platform.info().name);
        let changes = self.changes(cx);
        let is_saving = store.acts.is_saving(platform);
        let can_go = self.can_go(cx);
        let popup = dialog(fill(ui.say(TITLE), name), move |_, _, cx| {
            if can_go {
                Store::close_top(cx);
            }
        })
        .answer(cancel(ui));
        let Some(was) = &self.was else {
            return match store.asks.newest(platform, &Question::Me) {
                Answer::Failed(_) | Answer::Here(Some(_)) => {
                    popup.child(warning(fill(ui.say(NOT_LOADED), name)))
                }
                Answer::Loading | Answer::Here(None) => {
                    popup.child(loading_rows("my-profile", ROWS))
                }
            };
        };
        let too_long = changes.is_too_long().then(|| warning(ui.say(TOO_LONG)));
        let trouble = self.trouble.filter(|_| !is_saving);
        let trouble = trouble.map(|problem| warning(why_not_saved(problem, platform, ui)));
        let save = button("save", ui.say(if is_saving { SAVING } else { SAVE }))
            .kind(ButtonKind::Confirm)
            .sized(ControlSize::Large)
            .off(is_saving || changes.is_empty() || changes.is_too_long())
            .on_press(cx.listener(|popup, _, _, cx| popup.save(cx)));
        popup
            .starts_in(&self.about)
            .child(note(fill(ui.say(INTRO), name)))
            .child(self.boxes(was, cx))
            .problem(too_long)
            .problem(trouble)
            .answer(save)
    }
}
