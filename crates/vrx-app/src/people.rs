//! How a friend looks in a list, on every page that has one.

use gpui::{App, ImageSource};
use vrx_core::{Friend, InboxItem, Person, Place, Whereabouts};
use vrx_ui::{
    Ui,
    kit::*,
    labels::{self, Words, fill, words},
    tokens::ControlSize,
};

use crate::{
    acts::Acts,
    data::Key,
    favorites::is_favorite,
    pictures::Shown,
    play::Destination,
    settings::FriendOpens,
    store::{Details, Store},
    words::{ACCEPT, DECLINE, PRIVATE, sender, whereabouts, world},
};

const LOCATIONS: Words = words("{} locations", "{}か所");
const JOIN_PERSON: Words = words("Join {} in {}", "{}さんがいる{}に参加");

/// The picture of one account, with its status.
pub fn friend_avatar(friend: &Friend, store: &Store) -> Avatar {
    let name = store.data.name_of(&Key::of(friend), &friend.name);
    avatar(name.to_owned(), friend.signal()).picture(face(friend, store))
}

pub fn face(friend: &Friend, store: &Store) -> Option<ImageSource> {
    let address = friend.picture.as_deref();
    store.pictures.get(friend.platform, address, Shown::Small)
}

/// The same without asking for it. For lists of friends the user only looks through.
pub fn face_if_here(friend: &Friend, store: &Store) -> Option<ImageSource> {
    let address = friend.picture.as_deref();
    store.pictures.here(friend.platform, address, Shown::Small)
}

/// A person's own picture. A linked one can have half of each, or half a letter when
/// there is none.
pub fn person_avatar(person: &Person, store: &Store) -> Avatar {
    let main = person.main();
    if person.shows_both_pictures() {
        let mut faces = person.accounts().iter().filter_map(|one| face(one, store));
        if let (Some(first), Some(last)) = (faces.next(), faces.next()) {
            return avatar(person.name().to_owned(), person.signal()).halves(first, last);
        }
    }
    let faces = person.accounts().iter().filter(|one| one.id != main.id);
    let face = face(main, store).or_else(|| faces.into_iter().find_map(|one| face(one, store)));
    let picture = avatar(person.name().to_owned(), person.signal());
    let other = person.accounts().iter().find(|one| one.id != main.id);
    let other = other.filter(|_| face.is_none());
    match other {
        Some(other) => {
            // The first platform's letter goes in the first platform's half.
            let first = &person.accounts()[0].name;
            let last = if *first == main.name {
                &other.name
            } else {
                &main.name
            };
            avatar(first.clone(), person.signal()).linked(last.clone(), person.platforms())
        }
        None => picture.picture(face),
    }
}

/// A friend's row. Pressing it opens their details, and pressing the pill joins
/// them.
pub fn person_row(id: String, person: &Person, ui: &Ui, store: &Store) -> FriendRow {
    let main = person.main();
    let (first, last) = person.platforms();
    let visible: Vec<(&Friend, &Place)> = person
        .accounts()
        .iter()
        .filter_map(|friend| match friend.whereabouts() {
            Whereabouts::At(place) => Some((friend, place)),
            Whereabouts::Private | Whereabouts::Nowhere => None,
        })
        .collect();
    let key = Key::of(main);
    let starred = is_favorite(person, store);
    let row = friend_row(
        person_avatar(person, store),
        person.name().to_owned(),
        first,
    )
    .linked(last)
    .starred(starred)
    .says(main.says.clone());
    let row = if visible.len() > 1 {
        visible.iter().fold(row, |row, (_, place)| {
            row.place(place.access, world(ui, place).to_owned())
        })
    } else {
        let where_they_are = visible.first().map(|(friend, _)| whereabouts(ui, friend));
        row.detail(where_they_are.unwrap_or_default().to_owned())
    };
    let pill = place_pill(&id, person, &visible, ui);
    let by_avatar = store.settings.friend_opens == FriendOpens::Avatar;
    row.pill(pill)
        .by_avatar(by_avatar)
        .on_press(id, move |_, _, cx| {
            Store::open(cx, Details::Person(key.clone()));
        })
}

/// The same for somebody who was searched for with these words. It shows which of their
/// names has them.
pub fn found_row(id: String, person: &Person, words: &str, ui: &Ui, store: &Store) -> FriendRow {
    let other = person
        .name_with(words)
        .filter(|name| *name != person.name());
    let row = person_row(id, person, ui, store);
    row.found_by(words.to_owned(), other.map(str::to_owned))
}

/// Accept and Decline, for a friend request.
pub fn answer_buttons(request: &InboxItem, ui: &Ui, store: &Store) -> [Button; 2] {
    let key = Key::new(request.platform, &request.id);
    let is_busy = store.acts.is_answering(request);
    let from = sender(ui, store, request);
    let answer = |name: &str, label: Words, accept: bool, kind: ButtonKind| {
        let request = request.clone();
        button(format!("{name} {key}"), ui.say(label))
            .named(spoken([ui.say(label), from]))
            .kind(kind)
            .sized(ControlSize::Small)
            .off(is_busy)
            .only_by_choice()
            .on_press(move |_, _, cx| Acts::answer(cx, request.clone(), accept))
    };
    [
        answer("accept", ACCEPT, true, ButtonKind::Confirm),
        answer("decline", DECLINE, false, ButtonKind::Bare),
    ]
}

/// Says who may join, and joins. Someone in two places has to be asked which.
fn place_pill(id: &str, person: &Person, visible: &[(&Friend, &Place)], ui: &Ui) -> Option<Pill> {
    let id = format!("join {id}");
    let joinable: Vec<_> = person.joinable_places().collect();
    match (joinable.as_slice(), visible) {
        ([(friend, place)], _) => {
            let destination = Destination::friend(friend, place);
            let (before, after) = ui.say(JOIN_PERSON).split_once("{}").unwrap_or_default();
            let label = format!("{before}{}{}", person.name(), fill(after, world(ui, place)));
            let access = labels::access(place.access, ui.access_words, ui.language);
            let join = move |_: &_, _: &mut _, cx: &mut App| Store::join(cx, destination.clone());
            Some(instance_pill(place.access).on_press(id, format!("{access}: {label}"), join))
        }
        ([(_, first), .., (_, last)], _) => {
            let words = fill(ui.say(LOCATIONS), joinable.len());
            let doors = (first.access, last.access);
            let key = Key::of(person.main());
            let open = move |_: &_, _: &mut _, cx: &mut App| {
                Store::open(cx, Details::Person(key.clone()));
            };
            Some(places_pill(words.clone(), doors).on_press(id, words, open))
        }
        ([], [(_, place), ..]) => Some(instance_pill(place.access)),
        ([], []) => {
            let hides = |friend: &Friend| friend.whereabouts() == Whereabouts::Private;
            let hides = person.accounts().iter().any(hides);
            hides.then(|| plain_pill(ui.say(PRIVATE)))
        }
    }
}
