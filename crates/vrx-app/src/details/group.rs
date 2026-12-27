//! A group's details, in a sheet over the page.

use gpui::{Context, IntoElement, ParentElement, Render, Window};
use vrx_ui::{
    Ui,
    kit::{self, *},
    labels::{Words, words},
};

use super::with_id;
use crate::{
    data::Key,
    pictures::Shown,
    store::Store,
    words::{DESCRIPTION, DETAILS, MEMBER_ROLE, OWNER_ROLE, members, number},
};

const NO_DESCRIPTION: Words = words("No description.", "説明はありません。");
const CODE: Words = words("Code", "コード");
const MEMBERS: Words = words("Members", "メンバー数");
const ROLE: Words = words("Your role", "あなたの役割");
const ID: Words = words("Group ID", "グループ ID");

pub struct GroupDetails {
    key: Key,
}

impl GroupDetails {
    pub const fn new(key: Key) -> Self {
        Self { key }
    }
}

impl Render for GroupDetails {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let details = sheet("group", |_, _, cx| Store::close_top(cx));
        let Some(group) = store.data.group(&self.key) else {
            return details;
        };
        let count = group.members.map(|count| members(ui, count));
        let picture = |address: &Option<String>| {
            let address = address.as_deref();
            store.pictures.get(group.platform, address, Shown::Large)
        };
        // The icon stands in for a banner that is not there.
        let has_banner = group.picture.as_deref().is_some_and(|address| {
            let pictures = &store.pictures;
            !pictures.is_missing(group.platform, address, Shown::Large)
        });
        let banner = picture(&group.picture);
        let picture = if has_banner {
            banner
        } else {
            picture(&group.icon)
        };
        let banner = sheet_banner(group.name.clone(), count.unwrap_or_default())
            .picture(picture)
            .pill(platform_name_pill(group.platform));
        let about = group.about.clone();
        let about = about.unwrap_or_else(|| ui.say(NO_DESCRIPTION).to_owned());
        // Somebody else may show one that the user is not in.
        let role = store.data.my_group(&self.key).map(|mine| {
            let role = if mine.owned { OWNER_ROLE } else { MEMBER_ROLE };
            ui.say(role)
        });
        let facts = facts()
            .fact(ui.say(CODE), group.code.clone())
            .fact(ui.say(MEMBERS), group.members.map(number))
            .fact(ui.say(ROLE), role);
        let facts = with_id(facts, ID, &group.id, ui);
        details
            .named(group.name.clone())
            .banner(banner)
            .child(kit::group(ui.say(DESCRIPTION)).child(note(about)))
            .child(kit::group(ui.say(DETAILS)).child(glass_card().child(facts)))
    }
}
