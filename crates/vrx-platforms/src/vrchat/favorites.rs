use std::collections::{BTreeMap, BTreeSet};

use serde_json::{Value, json};
use vrx_core::{
    FavoriteChange, FavoriteGroup, FavoriteKind, FavoriteWorld, FavoriteWorlds, Favorites, InGroup,
};

use super::{
    VrChat,
    account::is_user_id,
    fields::{NAME, count, is_id, line},
    wire::{
        FAVORITE_FRIENDS, FAVORITE_GROUPS, FAVORITE_ID_PREFIX, FAVORITE_LIMITS, FAVORITE_WORLDS,
        FAVORITES, WORLD_ID_PREFIX, favorite,
    },
    worlds::{nameless, world},
};
use crate::{
    account::Problem,
    adapter::{self, Regrouped},
    caller::Caller,
    connection::{Question, encoded},
    gate::Pace,
    limits::{self, FAVORITE_WORLD_PAGES},
};

/// How many favorites VRChat sends at once.
const PAGE: usize = 100;
/// The most letters in the name of a group that VRX puts into a request.
const LONGEST_GROUP: usize = 32;
/// The most that VRX believes to fit in one group.
const MOST_IN_ONE: u32 = 1000;

/// How many groups of a kind there are and how many fit in each, when VRChat does not
/// say it. VRCX counts with the same.
struct Limit {
    kind: FavoriteKind,
    /// As VRChat calls it.
    name: &'static str,
    groups: usize,
    holds: u32,
}

const FRIENDS: Limit = Limit {
    kind: FavoriteKind::Friend,
    name: favorite::FRIEND,
    groups: 3,
    holds: 150,
};
const WORLDS: Limit = Limit {
    kind: FavoriteKind::World,
    name: favorite::WORLD,
    groups: 4,
    holds: 100,
};
/// An account that has none of these cannot fill them.
const MORE_WORLDS: Limit = Limit {
    kind: FavoriteKind::World,
    name: favorite::MORE_WORLDS,
    groups: 0,
    holds: 100,
};

impl adapter::Favorites for VrChat {
    fn favorites(&self, by: &Caller) -> Result<Favorites, Problem> {
        let limits: Value = self.read(by, FAVORITE_LIMITS.to_owned())?;
        let made: Vec<Value> = self.read(by, FAVORITE_GROUPS.to_owned())?;
        let (groups, has_more) = groups(&limits, &made);
        let friends = groups.iter().filter(|it| it.kind == FavoriteKind::Friend);
        let most = friends.filter_map(|it| it.holds).sum::<u32>() as usize;
        let mut friends: BTreeMap<String, Vec<InGroup>> = BTreeMap::new();
        for start in (0..most.min(limits::FAVORITE_FRIENDS)).step_by(PAGE) {
            let page: Vec<Value> = self.read(by, format!("{FAVORITE_FRIENDS}{start}"))?;
            for (id, group) in page.iter().filter_map(friend) {
                friends.entry(id).or_insert_with(|| vec![group]);
            }
            if page.len() < PAGE {
                break;
            }
        }
        Ok(Favorites {
            one_group_each: true,
            groups,
            has_more,
            friends,
        })
    }

    fn favorite_worlds(&self, by: &Caller, groups: &[String]) -> Result<FavoriteWorlds, Problem> {
        let (mut worlds, mut unknown) = (Vec::<FavoriteWorld>::new(), Vec::new());
        let mut all_say_where = true;
        // Only a page with room left on it says that nothing comes after it.
        let mut is_end = false;
        for start in (0..limits::FAVORITE_WORLDS)
            .step_by(PAGE)
            .take(FAVORITE_WORLD_PAGES)
        {
            let path = format!("{FAVORITE_WORLDS}{start}");
            let page: Vec<Value> = self.look(by, path, Pace::Look)?;
            for raw in &page {
                let Some(group) = group_of_world(raw, groups) else {
                    all_say_where = false;
                    continue;
                };
                let Some(world) = world(raw).or_else(|| nameless(raw)) else {
                    unknown.push(group);
                    continue;
                };
                if !worlds.iter().any(|other| other.world.id == world.id) {
                    let groups = vec![group];
                    worlds.push(FavoriteWorld { world, groups });
                }
            }
            is_end = page.len() < PAGE;
            if is_end {
                break;
            }
        }
        Ok(FavoriteWorlds {
            worlds,
            unknown,
            is_all: is_end && all_say_where,
        })
    }

    fn reads_before_change(&self) -> bool {
        false
    }

    fn change_favorite(&self, by: &Caller, change: &FavoriteChange) -> Result<Regrouped, Problem> {
        let (kind, name) = split(&change.group).ok_or(Problem::Refused)?;
        let is_one = match change.kind {
            FavoriteKind::Friend => kind == favorite::FRIEND && is_user_id(&change.id),
            FavoriteKind::World => kind != favorite::FRIEND && is_id(WORLD_ID_PREFIX, &change.id),
        };
        if !is_one {
            return Err(Problem::Refused);
        }
        let others = change.now.iter().filter(|it| it.group != change.group);
        let mut now: Vec<InGroup> = others.cloned().collect();
        if change.goes_in {
            let body = json!({ "type": kind, "favoriteId": change.id, "tags": [name] });
            let question = Question::post(FAVORITES).body(&body)?;
            let answer = self.ask(by, question.optional().paced(Pace::Favorite))?;
            // It worked, whatever else it says.
            let said: Option<Value> = answer.read().ok();
            let said = said.filter(|said| said["favoriteId"] == change.id.as_str());
            now.push(InGroup {
                group: change.group.clone(),
                entry: said.and_then(|said| entry(&said["id"])),
            });
        } else {
            let mut all = change.now.iter();
            let known = all.find(|it| it.group == change.group);
            // VRCX names the friend or the world itself, and that works as well.
            let id = known.and_then(|it| it.entry.as_deref());
            let id = encoded(id.unwrap_or(&change.id));
            let question = Question::delete(format!("{FAVORITES}/{}", id.as_str()));
            self.change(by, question.paced(Pace::Favorite))?;
        }
        Ok(Regrouped::To(now))
    }
}

fn entry(raw: &Value) -> Option<String> {
    let id = raw.as_str().filter(|id| is_id(FAVORITE_ID_PREFIX, id))?;
    Some(id.to_owned())
}

/// A group's id in VRX is its type and its name, because a name is only one of a kind
/// within its type.
fn group_id(kind: &str, name: &str) -> String {
    format!("{kind}:{name}")
}

fn split(group: &str) -> Option<(&str, &str)> {
    let (kind, name) = group.split_once(':')?;
    let kinds = [favorite::FRIEND, favorite::WORLD, favorite::MORE_WORLDS];
    (kinds.contains(&kind) && is_name(name)).then_some((kind, name))
}

fn is_name(name: &str) -> bool {
    let is_plain = |byte: u8| byte == b'_' || byte.is_ascii_alphanumeric();
    (1..=LONGEST_GROUP).contains(&name.len()) && name.bytes().all(is_plain)
}

/// Every account has the same groups, whether something is in them or not. VRChat only
/// lists those that the user named or filled. With them, the kinds that have more.
fn groups(limits: &Value, made: &[Value]) -> (Vec<FavoriteGroup>, BTreeSet<FavoriteKind>) {
    let own = |limit: &Limit| {
        let of_kind = made.iter().filter(|raw| raw["type"] == limit.name);
        let named = of_kind.filter_map(|raw| {
            let name = raw["name"].as_str().filter(|name| is_name(name))?;
            Some((name.to_owned(), line(&raw["displayName"], NAME)))
        });
        named.collect::<Vec<_>>()
    };
    let holds = |limit: &Limit| {
        let said = count(&limits["maxFavoritesPerGroup"][limit.name]);
        said.filter(|holds| *holds <= MOST_IN_ONE)
            .unwrap_or(limit.holds)
    };
    let mut all = Vec::new();
    let mut add = |limit: &Limit, name: String, called: Option<String>| {
        all.push(FavoriteGroup {
            kind: limit.kind,
            id: group_id(limit.name, &name),
            name: called,
            holds: Some(holds(limit)),
        });
    };
    for (limit, usual) in [
        (
            FRIENDS,
            (|index| format!("group_{index}")) as fn(usize) -> String,
        ),
        (WORLDS, |index| format!("worlds{}", index + 1)),
    ] {
        let many = count(&limits["maxFavoriteGroups"][limit.name]);
        let many = many.map(|many| many as usize);
        let many = many.filter(|many| *many <= limits::FAVORITE_GROUPS);
        let names: Vec<String> = (0..many.unwrap_or(limit.groups)).map(usual).collect();
        let mut own = own(&limit);
        for name in &names {
            // One with another name has the place of one that nobody used yet.
            let place = own.iter().position(|(own, _)| own == name);
            let place = place.or_else(|| own.iter().position(|(own, _)| !names.contains(own)));
            match place.map(|place| own.remove(place)) {
                Some((name, called)) => add(&limit, name, called),
                None => add(&limit, name.clone(), None),
            }
        }
    }
    for (name, called) in own(&MORE_WORLDS) {
        add(&MORE_WORLDS, name, called);
    }
    // The ones for worlds are last.
    let is_friends = |group: &&FavoriteGroup| group.kind == FavoriteKind::Friend;
    let friends = all.iter().filter(is_friends).count();
    let most = friends + limits::FAVORITE_GROUPS;
    let has_more = all.len() > most;
    all.truncate(most);
    (
        all,
        has_more
            .then_some(FavoriteKind::World)
            .into_iter()
            .collect(),
    )
}

fn friend(raw: &Value) -> Option<(String, InGroup)> {
    let id = raw["favoriteId"].as_str().filter(|id| is_user_id(id))?;
    let mut tags = raw["tags"].as_array()?.iter().filter_map(Value::as_str);
    let name = tags.next().filter(|name| is_name(name))?;
    let group = InGroup {
        group: group_id(favorite::FRIEND, name),
        entry: entry(&raw["id"]),
    };
    (raw["type"] == favorite::FRIEND).then(|| (id.to_owned(), group))
}

/// A world only says what its group is called, not of which type that is.
fn group_of_world(raw: &Value, groups: &[String]) -> Option<InGroup> {
    let name = raw["favoriteGroup"].as_str().filter(|name| is_name(name))?;
    let is_it = |id: &&String| split(id).is_some_and(|(_, own)| own == name);
    let known = groups.iter().find(is_it).cloned();
    Some(InGroup {
        group: known.unwrap_or_else(|| group_id(favorite::WORLD, name)),
        entry: entry(&raw["favoriteId"]),
    })
}

#[cfg(test)]
mod tests {
    use super::{super::at, *};
    use crate::{
        adapter::Favorites as _,
        pretend::{Pretend, Reply, caller, reply},
    };

    const NOVA: &str = "usr_00000000-0000-4000-8000-000000000002";
    const SAM: &str = "usr_00000000-0000-4000-8000-000000000003";
    const HARBOR: &str = "wrld_00000000-0000-4000-8000-000000000001";
    const ENTRY: &str = "fvrt_00000000-0000-4000-8000-000000000009";

    fn answer(body: &Value) -> Reply {
        reply(200, &body.to_string())
    }

    fn limits(groups: usize, holds: u32) -> Value {
        json!({
            "maxFavoriteGroups": { "friend": groups, "world": groups },
            "maxFavoritesPerGroup": { "friend": holds, "world": holds, "vrcPlusWorld": 40 },
        })
    }

    fn in_group(group: &str, entry: Option<&str>) -> InGroup {
        InGroup {
            group: group.into(),
            entry: entry.map(str::to_owned),
        }
    }

    #[test]
    fn the_favorites_come_in_a_few_requests() {
        let nova = json!({
            "id": ENTRY, "type": "friend", "favoriteId": NOVA, "tags": ["group_1"],
        });
        let mut page: Vec<Value> = vec![nova; PAGE];
        page[3] = json!({ "type": "friend", "favoriteId": "../x", "tags": ["group_0"] });
        page[4] = json!({ "type": "world", "favoriteId": SAM, "tags": ["group_0"] });
        let rest = json!([{ "type": "friend", "favoriteId": SAM, "tags": ["group_0"] }]);
        let made = json!([
            { "type": "friend", "name": "group_1", "displayName": " Close  friends " },
            { "type": "avatar", "name": "avatars1", "displayName": "Mine" },
        ]);
        let platform = Pretend::answering([
            answer(&limits(2, 150)),
            answer(&made),
            answer(&json!(page)),
            answer(&rest),
        ]);
        let read = at(&platform).favorites(&caller()).unwrap();
        assert!(read.one_group_each);
        let friends: Vec<_> = read.of(FavoriteKind::Friend).collect();
        assert_eq!(friends.len(), 2);
        assert_eq!(friends[0].name, None);
        assert_eq!(friends[1].id, "friend:group_1");
        assert_eq!(friends[1].name.as_deref(), Some("Close friends"));
        assert_eq!(friends[1].holds, Some(150));
        assert_eq!(
            read.friends[NOVA],
            [in_group("friend:group_1", Some(ENTRY))]
        );
        assert_eq!(read.friends[SAM], [in_group("friend:group_0", None)]);
        assert_eq!(read.friends.len(), 2);
        let asked = platform.asked();
        let lines: Vec<&str> = asked.iter().map(|asked| asked.line.as_str()).collect();
        assert_eq!(
            lines,
            [
                "GET /auth/user/favoritelimits HTTP/1.1",
                "GET /favorite/groups?n=50&offset=0 HTTP/1.1",
                "GET /favorites?type=friend&n=100&offset=0 HTTP/1.1",
                "GET /favorites?type=friend&n=100&offset=100 HTTP/1.1",
            ]
        );
    }

    /// However many pages are full, VRX stops at what can be in the groups.
    #[test]
    fn no_more_is_read_than_fits_in_the_groups() {
        let full = json!(vec![json!({ "type": "friend" }); PAGE]);
        let mut answers = vec![answer(&limits(1, 150)), answer(&json!([]))];
        answers.extend((0..5).map(|_| answer(&full)));
        let platform = Pretend::answering(answers);
        let read = at(&platform).favorites(&caller()).unwrap();
        assert!(read.friends.is_empty());
        assert_eq!(platform.asked().len(), 4);
    }

    #[test]
    fn a_group_with_another_name_has_the_place_of_an_empty_one() {
        let made = [
            json!({ "type": "world", "name": "worlds2", "displayName": "Calm" }),
            json!({ "type": "world", "name": "old_ones", "displayName": "Old" }),
            json!({ "type": "world", "name": "no/name", "displayName": "Bad" }),
            json!({ "type": "vrcPlusWorld", "name": "vrcPlusWorlds1", "displayName": "More" }),
        ];
        let (all, has_more) = groups(&json!({}), &made);
        assert!(has_more.is_empty());
        let of = |kind| {
            let of_kind = all.iter().filter(move |it| it.kind == kind);
            of_kind.map(|it| (it.id.as_str(), it.name.as_deref(), it.holds))
        };
        let friends: Vec<_> = of(FavoriteKind::Friend).collect();
        assert_eq!(friends.len(), 3);
        assert_eq!(friends[0], ("friend:group_0", None, Some(150)));
        let worlds: Vec<_> = of(FavoriteKind::World).collect();
        assert_eq!(
            worlds,
            [
                ("world:old_ones", Some("Old"), Some(100)),
                ("world:worlds2", Some("Calm"), Some(100)),
                ("world:worlds3", None, Some(100)),
                ("world:worlds4", None, Some(100)),
                ("vrcPlusWorld:vrcPlusWorlds1", Some("More"), Some(100)),
            ]
        );
    }

    #[test]
    fn numbers_that_make_no_sense_do_not_count() {
        let made: Vec<_> = (0..40)
            .map(|one| json!({ "type": "vrcPlusWorld", "name": format!("more{one}") }))
            .collect();
        let many = u32::MAX as usize;
        let (all, has_more) = groups(&limits(many, u32::MAX), &made);
        let of = |kind| all.iter().filter(move |group| group.kind == kind);
        let friends: Vec<_> = of(FavoriteKind::Friend).map(|it| it.holds).collect();
        assert_eq!(friends, [Some(150); 3]);
        assert_eq!(of(FavoriteKind::World).count(), limits::FAVORITE_GROUPS);
        assert_eq!(has_more, BTreeSet::from([FavoriteKind::World]));
    }

    #[test]
    fn a_world_says_which_group_it_is_in() {
        let harbor = json!({
            "id": HARBOR, "name": "Harbor", "favoriteId": ENTRY, "favoriteGroup": "more1",
        });
        let platform = Pretend::answering([answer(&json!([harbor, harbor, { "id": SAM }]))]);
        let more = "vrcPlusWorld:more1".to_owned();
        let worlds = at(&platform).favorite_worlds(&caller(), &[more]).unwrap();
        // The last one says neither where nor what it is.
        assert!(!worlds.is_all && worlds.unknown.is_empty());
        let worlds = worlds.worlds;
        assert_eq!(worlds.len(), 1);
        assert_eq!(worlds[0].world.id, HARBOR);
        let expected = [in_group("vrcPlusWorld:more1", Some(ENTRY))];
        assert_eq!(worlds[0].groups, expected);
        let asked = platform.asked();
        assert_eq!(asked.len(), 1);
        assert_eq!(
            asked[0].line,
            "GET /worlds/favorites?n=100&offset=0 HTTP/1.1"
        );
    }

    fn change(kind: FavoriteKind, id: &str, group: &str, goes_in: bool) -> FavoriteChange {
        let now = if goes_in {
            Vec::new()
        } else {
            vec![in_group(group, None)]
        };
        FavoriteChange {
            kind,
            id: id.into(),
            group: group.into(),
            goes_in,
            now,
        }
    }

    #[test]
    fn a_favorite_changes_once() {
        let said = json!({ "id": ENTRY, "favoriteId": NOVA });
        let platform = Pretend::answering([
            answer(&said),
            reply(200, ""),
            reply(200, "{}"),
            reply(200, "{}"),
            reply(500, "{}"),
        ]);
        let vrchat = at(&platform);
        let friend = |goes_in| change(FavoriteKind::Friend, NOVA, "friend:group_0", goes_in);
        let world = |goes_in| change(FavoriteKind::World, HARBOR, "world:worlds1", goes_in);
        let went = vrchat.change_favorite(&caller(), &friend(true));
        let known = vec![in_group("friend:group_0", Some(ENTRY))];
        assert_eq!(went, Ok(Regrouped::To(known.clone())));
        // It worked, but nobody knows what VRChat calls it.
        let went = vrchat.change_favorite(&caller(), &world(true));
        let there = vec![in_group("world:worlds1", None)];
        assert_eq!(went, Ok(Regrouped::To(there)));
        let mut out = friend(false);
        out.now = known;
        let nowhere = Ok(Regrouped::To(Vec::new()));
        assert_eq!(vrchat.change_favorite(&caller(), &out), nowhere);
        let went = vrchat.change_favorite(&caller(), &world(false));
        assert_eq!(went, nowhere);
        let went = vrchat.change_favorite(&caller(), &friend(true));
        assert_eq!(went, Err(Problem::Unsure));

        let asked = platform.asked();
        assert_eq!(asked.len(), 5);
        assert_eq!(asked[0].line, "POST /favorites HTTP/1.1");
        let body = json!({ "type": "friend", "favoriteId": NOVA, "tags": ["group_0"] });
        assert_eq!(asked[0].body, body);
        let body = json!({ "type": "world", "favoriteId": HARBOR, "tags": ["worlds1"] });
        assert_eq!(asked[1].body, body);
        assert_eq!(asked[2].line, format!("DELETE /favorites/{ENTRY} HTTP/1.1"));
        assert_eq!(
            asked[3].line,
            format!("DELETE /favorites/{HARBOR} HTTP/1.1")
        );
    }

    #[test]
    fn what_makes_no_sense_is_not_sent() {
        let platform = Pretend::answering([]);
        for (kind, id, group) in [
            (FavoriteKind::Friend, "../x", "friend:group_0"),
            (FavoriteKind::Friend, NOVA, "world:worlds1"),
            (FavoriteKind::World, HARBOR, "friend:group_0"),
            (FavoriteKind::World, "../x", "world:worlds1"),
            (FavoriteKind::World, HARBOR, "avatar:avatars1"),
            (FavoriteKind::World, HARBOR, "world:a/b"),
            (FavoriteKind::World, HARBOR, "worlds1"),
        ] {
            let change = change(kind, id, group, true);
            let went = at(&platform).change_favorite(&caller(), &change);
            assert_eq!(went, Err(Problem::Refused), "{id} {group}");
        }
        assert!(platform.asked().is_empty());
    }

    #[test]
    fn a_world_without_a_name_is_a_favorite_all_the_same() {
        let harbor = json!({ "id": HARBOR, "favoriteId": ENTRY, "favoriteGroup": "worlds1" });
        let platform = Pretend::answering([answer(&json!([harbor]))]);
        let groups = ["world:worlds1".to_owned()];
        let worlds = at(&platform).favorite_worlds(&caller(), &groups).unwrap();
        assert!(worlds.is_all && worlds.unknown.is_empty());
        let worlds = worlds.worlds;
        assert_eq!(worlds.len(), 1);
        assert_eq!((&*worlds[0].world.id, &*worlds[0].world.name), (HARBOR, ""));
        let there = [in_group("world:worlds1", Some(ENTRY))];
        assert_eq!(worlds[0].groups, there);
    }

    /// VRChat does not say which world it was, but it has a place in its group.
    #[test]
    fn worlds_that_are_gone_are_counted() {
        let gone = json!({
            "id": "???", "name": "???", "favoriteId": ENTRY, "favoriteGroup": "worlds1",
        });
        let platform = Pretend::answering([answer(&json!([gone, gone]))]);
        let groups = ["world:worlds1".to_owned()];
        let read = at(&platform).favorite_worlds(&caller(), &groups).unwrap();
        let there = in_group("world:worlds1", Some(ENTRY));
        let expected = FavoriteWorlds {
            worlds: Vec::new(),
            unknown: vec![there.clone(), there],
            is_all: true,
        };
        assert_eq!(read, expected);
    }

    #[test]
    fn worlds_that_are_not_read_are_said() {
        let some = |first: usize, many: usize| {
            let worlds = (first..first + many).map(|one| {
                let id = format!("wrld_{one:08x}-0000-4000-8000-000000000001");
                json!({ "id": id, "name": "World", "favoriteGroup": "worlds1" })
            });
            answer(&json!(worlds.collect::<Vec<_>>()))
        };
        let most = limits::FAVORITE_WORLDS;
        let full = || (0..most).step_by(PAGE).map(|start| some(start, PAGE));
        for (answers, there, is_all) in [
            (vec![answer(&json!([]))], 0, true),
            (vec![some(0, PAGE - 1)], PAGE - 1, true),
            (vec![some(0, PAGE), answer(&json!([]))], PAGE, true),
            (full().collect(), most, false),
        ] {
            let pages = answers.len();
            let platform = Pretend::answering(answers.into_iter().chain([some(most, 1)]));
            let groups = ["world:worlds1".to_owned()];
            let read = at(&platform).favorite_worlds(&caller(), &groups).unwrap();
            assert_eq!((read.worlds.len(), read.is_all), (there, is_all));
            assert_eq!(platform.asked().len(), pages);
        }
    }
}
