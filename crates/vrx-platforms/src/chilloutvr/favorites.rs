use serde_json::{Value, json};
use vrx_core::{
    FavoriteChange, FavoriteGroup, FavoriteKind, FavoriteWorld, FavoriteWorlds, Favorites, InGroup,
};

use super::{
    ChilloutVr,
    ask::{change, read},
    fields::{count, guid, id, list, name},
    wire::{
        ASSIGN, CATEGORIES, EXPLORE_WORLDS, IN_ORDER, NO_OWN_CATEGORIES, WORLDS_IN,
        category_prefix, category_type,
    },
    worlds::{nameless, world},
};
use crate::{
    account::Problem,
    adapter::{self, Regrouped},
    caller::Caller,
    connection::{Question, encoded},
    gate::Pace,
    limits::{FAVORITE_GROUP_PAGES, FAVORITE_GROUPS, FAVORITE_WORLD_PAGES, FAVORITE_WORLDS},
};

/// The most letters of a category's id after its beginning, and the most of the user's
/// categories that one friend or world can be in.
const LONGEST_ID: usize = 96;
const MOST_OF_ONE: usize = 64;

/// Favorites are whatever is in the categories that the user made.
impl adapter::Favorites for ChilloutVr {
    fn favorites(&self, by: &Caller) -> Result<Favorites, Problem> {
        let raw = read(&self.connection, by, Question::get(CATEGORIES))?;
        if !raw.is_object() {
            return Err(Problem::Unexpected);
        }
        let mut favorites = Favorites::default();
        for (raw, kind) in [
            (&raw["friends"], FavoriteKind::Friend),
            (&raw["worlds"], FavoriteKind::World),
        ] {
            let mut groups = groups(raw, kind);
            if groups.len() > FAVORITE_GROUPS {
                favorites.has_more.insert(kind);
                groups.truncate(FAVORITE_GROUPS);
            }
            favorites.groups.extend(groups);
        }
        Ok(favorites)
    }

    fn favorite_worlds(&self, by: &Caller, groups: &[String]) -> Result<FavoriteWorlds, Problem> {
        let (mut worlds, mut unknown) = (Vec::<FavoriteWorld>::new(), Vec::new());
        let mut is_all = true;
        let mut pages_left = FAVORITE_WORLD_PAGES;
        let groups = groups.iter();
        for group in groups.filter(|id| is_own(FavoriteKind::World, id)) {
            let in_group = InGroup {
                group: group.clone(),
                entry: None,
            };
            let (mut page, mut pages) = (0, 1);
            while page < pages.min(FAVORITE_GROUP_PAGES as u32) && pages_left > 0 {
                if worlds.len() >= FAVORITE_WORLDS {
                    return Ok(FavoriteWorlds {
                        worlds,
                        unknown,
                        is_all: false,
                    });
                }
                let path = encoded(group);
                let path = format!("{WORLDS_IN}{}?page={page}{IN_ORDER}", path.as_str());
                let raw = read(&self.explore, by, Question::get(path).paced(Pace::Look))?;
                (page, pages_left) = (page + 1, pages_left - 1);
                pages = count(&raw["totalPages"]).unwrap_or(1);
                for raw in list(&raw["entries"])? {
                    let Some(one) = world(raw).or_else(|| nameless(raw)) else {
                        unknown.push(in_group.clone());
                        continue;
                    };
                    let known = worlds.iter_mut().find(|known| known.world.id == one.id);
                    if let Some(known) = known {
                        if !known.groups.contains(&in_group) {
                            known.groups.push(in_group.clone());
                        }
                    } else if worlds.len() < FAVORITE_WORLDS {
                        worlds.push(FavoriteWorld {
                            world: one,
                            groups: vec![in_group.clone()],
                        });
                    } else {
                        is_all = false;
                    }
                }
            }
            is_all &= page >= pages;
        }
        Ok(FavoriteWorlds {
            worlds,
            unknown,
            is_all,
        })
    }

    fn reads_before_change(&self) -> bool {
        true
    }

    /// ChilloutVR takes all the categories of something at once. So VRX reads them
    /// first, and one that the user added in the game stays.
    fn change_favorite(
        &self,
        by: &Caller,
        change_to: &FavoriteChange,
    ) -> Result<Regrouped, Problem> {
        let FavoriteChange { kind, group, .. } = change_to;
        let kind = *kind;
        let item = guid(&change_to.id).filter(|_| is_own(kind, group));
        let item = item.ok_or(Problem::Refused)?;
        let was = match self.categories_now(by, kind, &item) {
            Ok(was) => was,
            Err(problem) => return Ok(Regrouped::Unread(problem)),
        };
        let what = match kind {
            FavoriteKind::Friend => category_type::FRIENDS,
            FavoriteKind::World => category_type::WORLDS,
        };
        let mut now = was.clone();
        now.retain(|one| one != group);
        if change_to.goes_in {
            now.push(group.clone());
        }
        if now.len() != was.len() {
            let body = json!({ "Uuid": item, "CategoryType": what, "Categories": now });
            let question = Question::post(ASSIGN).body(&body)?;
            change(&self.connection, by, question.paced(Pace::Favorite))?;
        }
        let now = now.into_iter();
        let now = now.map(|group| InGroup { group, entry: None });
        Ok(Regrouped::To(now.collect()))
    }
}

impl ChilloutVr {
    /// All of the user's own categories that this friend or world is in.
    fn categories_now(
        &self,
        by: &Caller,
        kind: FavoriteKind,
        item: &str,
    ) -> Result<Vec<String>, Problem> {
        let raw = match kind {
            FavoriteKind::Friend => self.user(by, item)?,
            FavoriteKind::World => {
                let path = format!("{EXPLORE_WORLDS}/{}", encoded(item).as_str());
                read(&self.explore, by, Question::get(path).paced(Pace::Look))?
            }
        };
        if id(&raw["id"]).as_deref() != Some(item) {
            return Err(Problem::Unexpected);
        }
        all_categories(&raw, kind).ok_or(Problem::Unexpected)
    }
}

/// How a category of the user's begins.
const fn prefix(kind: FavoriteKind) -> &'static str {
    match kind {
        FavoriteKind::Friend => category_prefix::FRIENDS,
        FavoriteKind::World => category_prefix::WORLDS,
    }
}

/// Whether the user made this category. ChilloutVR fills others by itself.
fn is_own(kind: FavoriteKind, category: &str) -> bool {
    let is_plain = |byte: u8| matches!(byte, b'_' | b'-') || byte.is_ascii_alphanumeric();
    let rest = category.strip_prefix(prefix(kind));
    let fits = |rest: &str| (1..=LONGEST_ID).contains(&rest.len());
    rest.is_some_and(|rest| fits(rest) && rest.bytes().all(is_plain))
        && !NO_OWN_CATEGORIES.contains(&category)
}

fn groups(raw: &Value, kind: FavoriteKind) -> Vec<FavoriteGroup> {
    let mut groups: Vec<FavoriteGroup> = Vec::new();
    for raw in raw.as_array().into_iter().flatten() {
        let Some(id) = raw["id"].as_str().filter(|id| is_own(kind, id)) else {
            continue;
        };
        if !groups.iter().any(|other| other.id == id) {
            groups.push(FavoriteGroup {
                kind,
                id: id.to_owned(),
                name: name(&raw["name"]),
                holds: None,
            });
        }
    }
    groups
}

/// The user's own categories that somebody or something is in. `None` when ChilloutVR
/// does not say it.
pub fn categories(raw: &Value, kind: FavoriteKind) -> Option<Vec<String>> {
    let mut own: Vec<String> = Vec::new();
    let all = raw["categories"].as_array()?.iter();
    for one in all.filter_map(Value::as_str) {
        let is_new = is_own(kind, one) && !own.iter().any(|other| other == one);
        if is_new && own.len() < MOST_OF_ONE {
            own.push(one.to_owned());
        }
    }
    Some(own)
}

/// The same before VRX sends them all back. `None` also when it could not send back each
/// of them, because ChilloutVR takes away whatever is missing.
fn all_categories(raw: &Value, kind: FavoriteKind) -> Option<Vec<String>> {
    let own = categories(raw, kind)?;
    let mut all = raw["categories"].as_array()?.iter();
    let is_safe = |one: &Value| {
        one.as_str().is_some_and(|one| {
            let is_theirs = !one.starts_with(prefix(kind)) || NO_OWN_CATEGORIES.contains(&one);
            is_theirs || own.iter().any(|own| own == one)
        })
    };
    all.all(is_safe).then_some(own)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        adapter::Favorites as _,
        chilloutvr::samples::{CAFE, HARBOR, ROBIN, answer, mica},
        pretend::{Pretend, reply},
    };

    fn group(kind: FavoriteKind, id: &str) -> FavoriteGroup {
        FavoriteGroup {
            kind,
            id: id.into(),
            name: None,
            holds: None,
        }
    }

    fn in_group(group: &str) -> InGroup {
        InGroup {
            group: group.into(),
            entry: None,
        }
    }

    #[test]
    fn only_the_users_own_categories_are_groups() {
        let platform = Pretend::answering([answer(&json!({
            "friends": [
                { "id": "friends_online", "name": "Online" },
                { "id": "friends_a1", "name": " Besties " },
                { "id": "friends_a1", "name": "Twice" },
                { "id": "worlds_b1", "name": "Wrong kind" },
                { "id": "friends_", "name": "Nothing" },
                { "id": "friends_a/b", "name": "Bad" },
                { "id": format!("friends_{}", "a".repeat(LONGEST_ID + 1)) },
            ],
            "worlds": [
                { "id": "wrldactive" },
                { "id": format!("worlds_{}", "a".repeat(LONGEST_ID + 1)) },
                { "id": "worlds_b1" },
            ],
            "avatars": [{ "id": "avtrmine" }],
        }))]);
        let chilloutvr = ChilloutVr::for_test(&platform.address);
        let read = chilloutvr.favorites(&mica()).unwrap();
        assert!(!read.one_group_each && read.friends.is_empty());
        let expected = [
            FavoriteGroup {
                name: Some("Besties".into()),
                ..group(FavoriteKind::Friend, "friends_a1")
            },
            group(FavoriteKind::World, "worlds_b1"),
        ];
        assert_eq!(read.groups, expected);
        let asked = platform.asked();
        assert_eq!(asked.len(), 1);
        assert_eq!(asked[0].line, "GET /categories HTTP/1.1");
    }

    #[test]
    fn groups_that_are_left_out_are_said() {
        let some = |prefix: &str, many: usize| -> Vec<Value> {
            let ids = (0..many).map(|one| format!("{prefix}{one}"));
            ids.map(|id| json!({ "id": id })).collect()
        };
        for (friends, more) in [(0, None), (1, Some(FavoriteKind::Friend))] {
            let platform = Pretend::answering([answer(&json!({
                "friends": some("friends_", FAVORITE_GROUPS + friends),
                "worlds": some("worlds_", FAVORITE_GROUPS),
            }))]);
            let chilloutvr = ChilloutVr::for_test(&platform.address);
            let read = chilloutvr.favorites(&mica()).unwrap();
            assert_eq!(read.groups.len(), 2 * FAVORITE_GROUPS);
            assert!(read.has_more.iter().eq(more.iter()));
        }
    }

    #[test]
    fn worlds_come_group_by_group_and_page_by_page() {
        let page = |pages: u32, worlds: &[&str]| {
            let entries: Vec<Value> = worlds
                .iter()
                // One without a name is a favorite all the same.
                .map(|id| json!({ "id": id, "name": (*id != CAFE).then_some("World") }))
                .collect();
            answer(&json!({ "totalPages": pages, "entries": entries }))
        };
        let platform = Pretend::answering([
            page(2, &[HARBOR]),
            page(2, &[CAFE]),
            page(1, &[HARBOR, HARBOR]),
        ]);
        let chilloutvr = ChilloutVr::for_test(&platform.address);
        let groups = ["friends_a1", "worlds_b1", "worlds_b2"].map(str::to_owned);
        let worlds = chilloutvr.favorite_worlds(&mica(), &groups).unwrap();
        assert!(worlds.is_all && worlds.unknown.is_empty());
        let worlds = worlds.worlds;
        assert_eq!(worlds.len(), 2);
        assert_eq!(worlds[0].world.id, HARBOR);
        assert_eq!(
            worlds[0].groups,
            [in_group("worlds_b1"), in_group("worlds_b2")]
        );
        assert_eq!(worlds[1].groups, [in_group("worlds_b1")]);
        let asked = platform.asked();
        let lines: Vec<&str> = asked.iter().map(|asked| asked.line.as_str()).collect();
        let line = |id: &str, page: u32| {
            format!("GET /2/worlds/list/{id}?page={page}&sort=Default&direction=Ascending HTTP/1.1")
        };
        let expected = [
            line("worlds_b1", 0),
            line("worlds_b1", 1),
            line("worlds_b2", 0),
        ];
        assert_eq!(lines, expected);
    }

    #[test]
    fn there_is_an_end_to_the_pages() {
        let page = |_| answer(&json!({ "totalPages": 99, "entries": [] }));
        for (groups, pages) in [
            (1, FAVORITE_GROUP_PAGES),
            (2, 2 * FAVORITE_GROUP_PAGES),
            (4, FAVORITE_WORLD_PAGES),
        ] {
            let platform = Pretend::answering((0..FAVORITE_WORLD_PAGES + 5).map(page));
            let chilloutvr = ChilloutVr::for_test(&platform.address);
            let groups: Vec<_> = (0..groups).map(|one| format!("worlds_{one}")).collect();
            let worlds = chilloutvr.favorite_worlds(&mica(), &groups).unwrap();
            assert!(worlds.worlds.is_empty() && !worlds.is_all);
            assert_eq!(platform.asked().len(), pages);
        }
        // And to the worlds.
        let worlds = |first: usize| {
            let worlds = first..first + FAVORITE_WORLDS / 2;
            let worlds = worlds.map(|one| {
                json!({ "id": format!("{one:08x}-0000-4000-8000-000000000001"), "name": "World" })
            });
            let entries: Vec<Value> = worlds.collect();
            answer(&json!({ "totalPages": 5, "entries": entries }))
        };
        let pages = (0..5).map(|page| worlds(page * FAVORITE_WORLDS / 2));
        let platform = Pretend::answering(pages);
        let chilloutvr = ChilloutVr::for_test(&platform.address);
        let read = chilloutvr.favorite_worlds(&mica(), &["worlds_b1".to_owned()]);
        let read = read.unwrap();
        assert_eq!((read.worlds.len(), read.is_all), (FAVORITE_WORLDS, false));
        assert_eq!(platform.asked().len(), 2);
    }

    /// Whichever limit ends it. One that does not say which it is has a place all the same.
    #[test]
    fn worlds_that_are_not_read_are_said() {
        let most = FAVORITE_GROUP_PAGES;
        let last = FAVORITE_WORLD_PAGES - 2 * most;
        for (groups, is_all) in [
            (vec![1], true),
            (vec![most], true),
            (vec![most + 1], false),
            (vec![most, most, last], true),
            (vec![most, most, last + 1], false),
            (vec![most, most, last, 1], false),
        ] {
            let page = |pages: usize| answer(&json!({ "totalPages": pages, "entries": [] }));
            let pages = groups
                .iter()
                .flat_map(|pages| (0..*pages).map(|_| page(*pages)));
            // A group with more pages than VRX reads leaves some of them over.
            let platform = Pretend::answering(pages.chain([page(1)]));
            let chilloutvr = ChilloutVr::for_test(&platform.address);
            let ids = (0..groups.len()).map(|one| format!("worlds_{one}"));
            let ids: Vec<_> = ids.collect();
            let read = chilloutvr.favorite_worlds(&mica(), &ids).unwrap();
            assert_eq!(read.is_all, is_all, "{groups:?}");
        }
        let entries = json!([{ "id": HARBOR, "name": "Harbor" }, { "name": "No id" }]);
        let platform = Pretend::answering([answer(&json!({ "entries": entries }))]);
        let chilloutvr = ChilloutVr::for_test(&platform.address);
        let read = chilloutvr.favorite_worlds(&mica(), &["worlds_b1".to_owned()]);
        let read = read.unwrap();
        assert_eq!((read.worlds.len(), read.is_all), (1, true));
        assert_eq!(read.unknown, [in_group("worlds_b1")]);
    }

    fn change_of(kind: FavoriteKind, id: &str, group: &str, goes_in: bool) -> FavoriteChange {
        FavoriteChange {
            kind,
            id: id.into(),
            group: group.into(),
            goes_in,
            now: Vec::new(),
        }
    }

    /// What VRX knew does not count: somebody may have changed it in the game.
    #[test]
    fn a_change_leaves_the_other_groups_alone() {
        let robin = json!({
            "id": ROBIN, "categories": ["friends_online", "friends_a1", "friends_a2"],
        });
        let platform = Pretend::answering([
            answer(&robin),
            answer(&json!(null)),
            answer(&robin),
            answer(&json!({ "id": HARBOR, "categories": ["wrldactive"] })),
            answer(&json!(null)),
        ]);
        let chilloutvr = ChilloutVr::for_test(&platform.address);
        let change = |kind, id: &str, group: &str, goes_in| {
            chilloutvr.change_favorite(&mica(), &change_of(kind, id, group, goes_in))
        };
        let to = |groups: &[&str]| {
            let groups = groups.iter().map(|one| in_group(one));
            Ok(Regrouped::To(groups.collect()))
        };
        let friend = FavoriteKind::Friend;
        let went = change(friend, ROBIN, "friends_a1", false);
        assert_eq!(went, to(&["friends_a2"]));
        // Robin is in it already, so there is nothing to send.
        let went = change(friend, ROBIN, "friends_a2", true);
        assert_eq!(went, to(&["friends_a1", "friends_a2"]));
        let went = change(FavoriteKind::World, HARBOR, "worlds_b1", true);
        assert_eq!(went, to(&["worlds_b1"]));

        let asked = platform.asked();
        assert_eq!(asked.len(), 5);
        assert_eq!(asked[0].line, format!("GET /users/{ROBIN} HTTP/1.1"));
        assert_eq!(asked[1].line, "POST /categories/assign HTTP/1.1");
        let body = |id: &str, what: &str, group: &str| json!({ "Uuid": id, "CategoryType": what, "Categories": [group] });
        assert_eq!(asked[1].body, body(ROBIN, "Friends", "friends_a2"));
        assert_eq!(asked[3].line, format!("GET /1/worlds/{HARBOR} HTTP/1.1"));
        assert_eq!(asked[4].body, body(HARBOR, "Worlds", "worlds_b1"));
    }

    /// ChilloutVR can say more than VRX looks at, and each of them has to be in the answer.
    #[test]
    fn no_group_gets_lost_among_others() {
        let mut categories = vec!["friends_online"; 200];
        categories.push("friends_a2");
        let platform = Pretend::answering([
            answer(&json!({ "id": ROBIN, "categories": categories })),
            answer(&json!(null)),
        ]);
        let chilloutvr = ChilloutVr::for_test(&platform.address);
        let change = change_of(FavoriteKind::Friend, ROBIN, "friends_a1", true);
        chilloutvr.change_favorite(&mica(), &change).unwrap();
        let sent = &platform.asked()[1].body["Categories"];
        assert_eq!(*sent, json!(["friends_a2", "friends_a1"]));
    }

    #[test]
    fn without_knowing_the_other_groups_nothing_is_sent() {
        let too_many: Vec<_> = (0..=MOST_OF_ONE)
            .map(|one| format!("friends_{one}"))
            .collect();
        for unsure in [
            answer(&json!({ "id": ROBIN, "categories": ["friends_a2", 4] })),
            answer(&json!({ "id": ROBIN, "categories": ["friends_a2", "friends_a/b"] })),
            answer(&json!({ "id": ROBIN, "categories": too_many })),
            answer(&json!({ "id": ROBIN })),
            answer(&json!({ "id": HARBOR, "categories": [] })),
            reply(404, "{}"),
        ] {
            let platform = Pretend::answering([unsure]);
            let chilloutvr = ChilloutVr::for_test(&platform.address);
            let change = change_of(FavoriteKind::Friend, ROBIN, "friends_a1", true);
            let went = chilloutvr.change_favorite(&mica(), &change);
            assert!(matches!(went, Ok(Regrouped::Unread(_))), "{went:?}");
            assert_eq!(platform.asked().len(), 1);
        }
        let platform = Pretend::answering([]);
        let chilloutvr = ChilloutVr::for_test(&platform.address);
        for (id, group) in [(ROBIN, "friends_online"), ("../x", "friends_a1")] {
            let change = change_of(FavoriteKind::Friend, id, group, true);
            let went = chilloutvr.change_favorite(&mica(), &change);
            assert_eq!(went, Err(Problem::Refused));
        }
    }
}
