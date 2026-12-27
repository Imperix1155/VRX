//! An avatar's details, in a sheet over the page.

use std::time::SystemTime;

use gpui::{Context, IntoElement, ParentElement, Render, Window};
use vrx_ui::{
    Ui,
    kit::*,
    labels::{Words, fill, words},
    tokens::ControlSize,
};

use super::with_id;
use crate::{
    acts::Acts,
    asks::{Answer, Question},
    data::Key,
    pictures::Shown,
    store::Store,
    words::{CREATOR, DESCRIPTION, DETAILS, day_of},
};

const WEAR: Words = words("Wear this avatar", "このアバターを着る");
const SWITCHING: Words = words("Switching…", "切り替え中…");
const WEAR_HINT: Words = words(
    "Changes the avatar on your {} account.",
    "{} アカウントのアバターを変更します。",
);
const WORN: Words = words("You’re wearing this", "着用中です");
const NO_DESCRIPTION: Words = words("No description", "説明はありません");
const NOT_LOADED: Words = words(
    "VRX couldn’t load everything about this avatar.",
    "このアバターの詳細をすべては読み込めませんでした。",
);
const VISIBILITY: Words = words("Visibility", "公開設定");
const PUBLIC: Words = words("Public", "公開");
const NOT_PUBLIC: Words = words("Private", "非公開");
const UPLOADED: Words = words("Uploaded", "アップロード日");
const UPDATED: Words = words("Updated", "更新日");
const ID: Words = words("Avatar ID", "アバター ID");
const NOT_SHOWN: Words = words("Not shown", "表示なし");

pub struct AvatarDetails {
    key: Key,
}

impl AvatarDetails {
    pub const fn new(key: Key) -> Self {
        Self { key }
    }
}

impl Render for AvatarDetails {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let details = sheet("avatar", |_, _, cx| Store::close_top(cx));
        let Some(avatar) = store.data.avatar(&self.key) else {
            return details;
        };
        let platform = avatar.platform;
        let picture = avatar.picture.as_deref();
        let picture = portrait()
            .picture(store.pictures.get(platform, picture, Shown::Large))
            .pill(platform_name_pill(avatar.platform));
        let about = avatar.about.clone();
        let about = about.unwrap_or_else(|| ui.say(NO_DESCRIPTION).to_owned());
        let visibility = ui.say(match avatar.public {
            Some(true) => PUBLIC,
            Some(false) => NOT_PUBLIC,
            None => NOT_SHOWN,
        });
        let answer = store
            .asks
            .answer(platform, &Question::Avatar(avatar.id.clone()));
        let missing = match answer {
            Answer::Failed(_) | Answer::Here(Some(_)) => Some(warning(ui.say(NOT_LOADED))),
            Answer::Loading | Answer::Here(None) => None,
        };
        let is_worn = store.data.is_worn(avatar);
        let is_busy = store.acts.is_changing(platform);
        let words = match (is_worn, is_busy) {
            (true, _) => WORN,
            (false, true) => SWITCHING,
            (false, false) => WEAR,
        };
        let on = avatar.clone();
        let wear = button("wear", ui.say(words))
            .kind(ButtonKind::Confirm)
            .sized(ControlSize::Large)
            .off(is_worn || is_busy)
            .on_press(move |_, _, cx| Acts::wear(cx, on.clone()));
        let hint = fill(ui.say(WEAR_HINT), platform.info().name);
        let day = |at: Option<SystemTime>| at.map(|at| day_of(ui, at));
        let facts = facts()
            .fact(ui.say(VISIBILITY), Some(visibility))
            .fact(ui.say(CREATOR), avatar.creator.clone())
            .fact(ui.say(UPLOADED), day(avatar.uploaded))
            .fact(ui.say(UPDATED), day(avatar.updated));
        let facts = with_id(facts, ID, &avatar.id, ui);
        details
            .named(avatar.name.clone())
            .header(title_and_detail(avatar.name.clone(), "").big())
            .foot(toolbar().child(page_note(hint)).at_end(wear))
            .children(missing)
            .child(
                columns().child(picture).child(
                    stack()
                        .child(group(ui.say(DESCRIPTION)).child(note(about)))
                        .child(group(ui.say(DETAILS)).child(glass_card().child(facts))),
                ),
            )
    }
}
