//! One instance of a world, in a sheet over the page: who is there, and a Join.

use gpui::{Context, IntoElement, ParentElement, Render, Window};
use vrx_core::{Friend, TagFamily, find_tag};
use vrx_platforms::{LinkTo, Problem};
use vrx_ui::{
    Ui,
    kit::*,
    labels::{self, Words, fill, words},
    tokens::ControlSize,
};

use super::{copy_link, with_id, world::room_join};
use crate::{
    asks::{Answer, Question},
    data::Key,
    people::friend_avatar,
    pictures::Shown,
    play::Destination,
    store::{Details, Store},
    words::{UNKNOWN_WORLD, number, out_of, people_out_of, region},
    worlds::{join_button, world_picture},
};

const FRIENDS: Words = words("Friends here — {}", "ここにいるフレンド — {}");
const ABOUT: Words = words("About this instance", "このインスタンスについて");
const HOST: Words = words("Hosted by {}", "{} がホスト");
const PEOPLE: Words = words("People here", "ここにいる人数");
const FRIENDS_HERE: Words = words("Friends here", "フレンド");
const REGION: Words = words("Region", "リージョン");
const ACCESS: Words = words("Access", "アクセス");
const ID: Words = words("Instance ID", "インスタンス ID");
const OPEN_WORLD: Words = words("About this world", "このワールドについて");
const GONE: Words = words(
    "This instance is no longer here.",
    "このインスタンスはもうありません。",
);
const NOT_LOADED: Words = words(
    "Couldn’t load this instance.",
    "このインスタンスを読み込めませんでした。",
);

pub struct RoomDetails {
    world: Key,
    room: String,
}

impl RoomDetails {
    pub const fn new(world: Key, room: String) -> Self {
        Self { world, room }
    }
}

impl Render for RoomDetails {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let details = sheet("room", |_, _, cx| Store::close_top(cx));

        // Friends can be somewhere the platform told VRX nothing else about.
        let friends = store.data.friends_at(&self.world, &self.room, ui);
        let room = store.data.room(&self.world, &self.room);
        let seen = friends.first().map(|(_, place)| *place);
        let Some(access) = room
            .map(|room| room.access)
            .or(seen.map(|place| place.access))
        else {
            let (platform, world) = self.world.split().unzip();
            let question = Question::Room {
                world: world.unwrap_or_default().to_owned(),
                room: self.room.clone(),
            };
            let answer = platform.map(|platform| store.asks.answer(platform, &question));
            return match answer {
                Some(Answer::Loading) => details.child(loading_rows("loading", 3)),
                None
                | Some(Answer::Here(None))
                | Some(Answer::Failed(Problem::Refused) | Answer::Here(Some(Problem::Refused))) => {
                    details.child(empty_state(Icon::Hot, ui.say(GONE), ""))
                }
                // It may well be there: the platform has not said.
                Some(Answer::Failed(_) | Answer::Here(Some(_))) => {
                    details.child(warning(ui.say(NOT_LOADED)))
                }
            };
        };
        let name = store.data.world_name(&self.world);
        let name = name.or_else(|| Some(seen?.world.as_str()));
        let name = name.filter(|name| !name.is_empty());
        let name = name.unwrap_or(ui.say(UNKNOWN_WORLD));
        let platform = access.platform;
        let count = room.and_then(|room| {
            let capacity = store.data.capacity(&self.world, room);
            Some((room.people?, capacity))
        });
        let banner = sheet_banner(
            name.to_owned(),
            count
                .map(|(count, capacity)| people_out_of(ui, count, capacity))
                .unwrap_or_default(),
        )
        .picture(world_picture(&self.world, store))
        .pill(platform_name_pill(platform))
        .pill(instance_pill(access));

        let host = store.host(&self.world, &self.room);
        let emblem = host.map(|group| {
            let picture = group.picture.as_deref();
            let picture = store.pictures.get(platform, picture, Shown::Small);
            emblem(group.name.clone(), picture)
        });
        let host = host.map(|group| fill(ui.say(HOST), &group.name));
        let title = room.and_then(|room| room.title.clone());
        let title = match (title, host) {
            (Some(title), host) => Some(title_and_detail(title, host.unwrap_or_default()).big()),
            (None, Some(host)) => Some(title_and_detail(host, "")),
            (None, None) => None,
        };
        let title = title.map(|title| pill_row().children(emblem).child(title.wraps()));
        let about = room.and_then(|room| room.about.clone());
        let language = room.and_then(|room| find_tag(room.language.as_deref()?));
        let vibes = room.map(|room| room.vibes.as_slice()).unwrap_or_default();
        let vibes = vibes
            .iter()
            .map(|vibe| named_tag_pill(TagFamily::Vibe, vibe.clone()));
        let pills = pill_row()
            .child(policy_space_pill(access.policy_space()))
            .children(language.map(tag_pill))
            .children(vibes);

        let chips = friends.iter().map(|(friend, _)| {
            let key = Key::of(friend);
            let picture = friend_avatar(friend, store);
            let id = format!("here {key}");
            let name = store.data.name_of(&key, &friend.name).to_owned();
            person_chip(id, picture, name, move |_, _, cx| {
                Store::open(cx, Details::Person(key.clone()));
            })
        });
        let here = (!friends.is_empty())
            .then(|| group(fill(ui.say(FRIENDS), friends.len())).child(pill_row().children(chips)));
        let region = room.and_then(|room| Some(region(ui, room.region.as_deref()?)));
        let facts = facts()
            .fact(
                ui.say(PEOPLE),
                count.map(|(count, capacity)| out_of(count, capacity)),
            )
            .fact(ui.say(FRIENDS_HERE), Some(number(friends.len() as u32)))
            .fact(ui.say(REGION), region.map(str::to_owned))
            .fact(
                ui.say(ACCESS),
                Some(labels::access(access, ui.access_words, ui.language).to_owned()),
            );
        let facts = with_id(facts, ID, &self.room, ui);

        // Whether a friend's room is open for the user is up to the platform, as with
        // every other Join to a friend.
        let joinable = |(friend, _): &&(&Friend, _)| friend.joinable_place().is_some();
        let join = match friends.iter().find(joinable) {
            Some((friend, place)) => {
                let destination = Destination::together(friend, place);
                Some(join_button("join".into(), destination, ui, store))
            }
            None => room.and_then(|room| room_join("join".into(), &self.world, room, ui, store)),
        };
        let has_id = self.world.split().is_some_and(|(_, id)| !id.is_empty());
        let more = has_id.then(|| {
            let key = self.world.clone();
            button("open-world", ui.say(OPEN_WORLD))
                .kind(ButtonKind::Plain)
                .sized(ControlSize::Large)
                .on_press(move |_, _, cx| Store::open(cx, Details::World(key.clone())))
        });
        let room = LinkTo::Room {
            world: self.world.split().map_or("", |(_, id)| id),
            room: &self.room,
        };
        let mut foot = toolbar().children(more);
        if let Some(copy) = copy_link([(platform, room)], ui, store) {
            foot = foot.at_end(copy);
        }
        if let Some(join) = join {
            foot = foot.at_end(join.sized(ControlSize::Large));
        }
        details
            .named(name.to_owned())
            .banner(banner)
            .foot(foot)
            .child(
                stack()
                    .children(title)
                    .child(pills)
                    .children(about.map(note)),
            )
            .children(here)
            .child(group(ui.say(ABOUT)).child(glass_card().child(facts)))
    }
}
