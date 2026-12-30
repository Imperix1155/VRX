//! What ChilloutVR's live messages mean.

use std::{collections::BTreeMap, slice, time::SystemTime};

use serde_json::Value;
use vrx_core::{Access, InboxItem, Place, Platform, Request};

use super::{
    fields::{id, instance_name, is_instance_id, name},
    privacy::{access_from_code, access_from_name},
    wire::response_type,
};
use crate::adapter::News;

/// Most invites and requests VRX reads from one message. That is more than it shows, so it knows
/// when there are more.
const MOST_AT_ONCE: usize = 200;
/// The longest id of an instance or an invite.
const LONGEST_ID: usize = 128;

/// What one live connection said so far. The next one starts over.
#[derive(Default)]
pub struct Heard {
    /// The first list has everyone. Those after it only have who changed.
    has_everyone: bool,
}

/// The first list was unreadable, and there is no way to ask for it again.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct NoStart;

impl Heard {
    /// Reads a message. One that VRX does not know says nothing.
    pub fn read(&mut self, message: &str, now: SystemTime) -> Result<Vec<News>, NoStart> {
        let message: Value = serde_json::from_str(message).unwrap_or_default();
        let data = field(&message, "Data").unwrap_or(&Value::Null);
        let Some(kind) = field(&message, "ResponseType").and_then(Value::as_i64) else {
            return Ok(Vec::new());
        };
        Ok(match kind {
            response_type::ONLINE_FRIENDS => self.friends(data)?,
            response_type::FRIEND_LIST_UPDATED => vec![News::OtherFriends],
            response_type::INVITES
            | response_type::REQUEST_INVITES
            | response_type::FRIEND_REQUESTS => {
                // One thing alone may come without a list around it.
                let records = data.as_array().map_or(slice::from_ref(data), Vec::as_slice);
                let records = records.iter().take(MOST_AT_ONCE);
                let items = records.filter_map(|record| item(kind, record, now));
                items.map(News::Inbox).collect()
            }
            _ => Vec::new(),
        })
    }

    fn friends(&mut self, data: &Value) -> Result<Vec<News>, NoStart> {
        let Some(entries) = data.as_array() else {
            return Ok(Vec::new());
        };
        if self.has_everyone {
            return Ok(entries.iter().filter_map(change).collect());
        }
        self.has_everyone = true;
        // Someone who is in it twice is where the later one says.
        let mut online = BTreeMap::new();
        let mut understood = entries.is_empty();
        for entry in entries {
            let Some(who) = who(entry) else {
                continue;
            };
            understood = true;
            match field(entry, "IsOnline") {
                None | Some(Value::Bool(true)) => online.insert(who, where_in(entry)),
                Some(Value::Bool(false)) => online.remove(&who),
                // Being in this list means being online, but nothing else in such
                // an entry can be trusted.
                Some(_) => online.insert(who, None),
            };
        }
        if understood {
            Ok(vec![News::Online(online.into_iter().collect())])
        } else {
            Err(NoStart)
        }
    }
}

/// What an entry of a later list says. `None` when that is nothing.
fn change(entry: &Value) -> Option<News> {
    let who = who(entry)?;
    match field(entry, "IsOnline") {
        None | Some(Value::Bool(true)) => Some(News::Here(who, where_in(entry))),
        Some(Value::Bool(false)) => Some(News::Offline(who)),
        Some(_) => None,
    }
}

fn who(entry: &Value) -> Option<String> {
    field(entry, "Id").and_then(id)
}

fn where_in(entry: &Value) -> Option<Place> {
    field(entry, "Instance").and_then(place)
}

/// The names of the fields begin with a capital or not, and both have been seen.
fn field<'a>(record: &'a Value, name: &str) -> Option<&'a Value> {
    let mut fields = record.as_object()?.iter();
    fields
        .find(|(this, _)| this.eq_ignore_ascii_case(name))
        .map(|(_, value)| value)
}

/// Where a friend is. Which world that is, only the instance itself says.
fn place(instance: &Value) -> Option<Place> {
    let instance_id = field(instance, "Id")?.as_str()?.trim();
    if instance_id.is_empty() || instance_id.len() > LONGEST_ID {
        return None;
    }
    let world = field(instance, "Name").and_then(instance_name);
    let access = field(instance, "Privacy").map_or(Access::Unknown, access);
    Some(Place {
        world_id: String::new(),
        world: world.unwrap_or_default(),
        instance_id: instance_id.to_owned(),
        access: access.on(Platform::ChilloutVr),
    })
}

fn access(privacy: &Value) -> Access {
    let code = privacy.as_i64().map(access_from_code);
    code.or_else(|| privacy.as_str().map(access_from_name))
        .unwrap_or(Access::Unknown)
}

fn item(kind: i64, record: &Value, at: SystemTime) -> Option<InboxItem> {
    let (sender, what) = match kind {
        response_type::INVITES => (field(record, "User")?, Request::Invite(invited_to(record))),
        response_type::REQUEST_INVITES => (field(record, "Sender")?, Request::AsksForInvite),
        response_type::FRIEND_REQUESTS => (record, Request::Friend),
        _ => return None,
    };
    let from_id = field(sender, "Id").and_then(id)?;
    let id = match &what {
        // It has no id of its own, only whoever sent it.
        Request::Friend => from_id.clone(),
        Request::Invite(_) | Request::AsksForInvite => {
            let id = field(record, "Id")?.as_str()?;
            is_item_id(id).then(|| id.to_owned())?
        }
    };
    Some(InboxItem {
        platform: Platform::ChilloutVr,
        id,
        from: field(sender, "Name").and_then(name).unwrap_or_default(),
        from_id,
        what,
        at,
    })
}

fn is_item_id(id: &str) -> bool {
    let simple = |byte: u8| byte.is_ascii_alphanumeric() || b"_:.-".contains(&byte);
    (1..=LONGEST_ID).contains(&id.len()) && id.bytes().all(simple)
}

/// `None` when an invite says nothing about where it leads.
fn invited_to(invite: &Value) -> Option<Place> {
    let of_world = |name| field(field(invite, "World")?, name);
    let world_id = of_world("Id").and_then(id).unwrap_or_default();
    let mut world = of_world("Name").and_then(name);
    if world.is_none() && world_id.is_empty() {
        // Whoever opened the instance can have called it something else.
        world = field(invite, "InstanceName").and_then(instance_name);
    }
    let instance_id = field(invite, "InstanceId").and_then(Value::as_str);
    let instance_id = instance_id.filter(|id| is_instance_id(id));
    let place = Place {
        world_id,
        world: world.unwrap_or_default(),
        instance_id: instance_id.unwrap_or_default().to_owned(),
        access: Access::Unknown.on(Platform::ChilloutVr),
    };
    let said = [&place.world_id, &place.world, &place.instance_id];
    said.iter().any(|part| !part.is_empty()).then_some(place)
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use vrx_core::AccessTier;

    use super::*;
    use crate::chilloutvr::samples::{HARBOR, INSTANCE, OTHER_INSTANCE, ROBIN, SAM};

    const NOW: SystemTime = SystemTime::UNIX_EPOCH;

    fn read(heard: &mut Heard, kind: i64, data: &Value) -> Result<Vec<News>, NoStart> {
        let message = json!({ "ResponseType": kind, "Message": null, "Data": data });
        heard.read(&message.to_string(), NOW)
    }

    /// Who is online after a list, or `None` when it says nothing.
    fn online(heard: &mut Heard, data: &Value) -> Option<Vec<(String, Option<Place>)>> {
        let mut news = read(heard, response_type::ONLINE_FRIENDS, data).expect("a start");
        assert!(news.len() <= 1);
        let news = news.pop()?;
        let News::Online(everyone) = news else {
            panic!("{news:?}");
        };
        Some(everyone)
    }

    fn harbor(instance_id: &str, access: Access) -> Place {
        Place {
            world_id: String::new(),
            world: "Harbor".into(),
            instance_id: instance_id.into(),
            access: access.on(Platform::ChilloutVr),
        }
    }

    fn inbox(kind: i64, data: &Value) -> Vec<InboxItem> {
        let news = read(&mut Heard::default(), kind, data).expect("no list of friends");
        let item = |news| {
            let News::Inbox(item) = news else {
                panic!("{news:?}");
            };
            item
        };
        news.into_iter().map(item).collect()
    }

    /// Where an invite with these fields leads.
    fn leads_to(more: &Value) -> Option<Place> {
        let mut invite = json!({ "Id": "inv-1", "User": { "Id": ROBIN, "Name": "Robin" } });
        for (name, value) in more.as_object().expect("fields") {
            invite[name] = value.clone();
        }
        let mut items = inbox(response_type::INVITES, &json!([invite]));
        assert_eq!(items.len(), 1);
        let Request::Invite(place) = items.remove(0).what else {
            panic!("it is an invite");
        };
        place
    }

    #[test]
    fn the_first_list_has_everyone_and_where_they_are() {
        let everyone = online(
            &mut Heard::default(),
            &json!([
                {
                    "Id": ROBIN.to_uppercase(),
                    "IsOnline": true,
                    "IsConnected": true,
                    "Instance": { "Id": INSTANCE, "Name": "Harbor (#123456)", "Privacy": 2 },
                },
                { "Id": SAM, "IsOnline": true, "Instance": null },
            ]),
        );
        let robin = harbor(INSTANCE, Access::Tier(AccessTier::Friends));
        let expected = vec![(ROBIN.into(), Some(robin)), (SAM.into(), None)];
        assert_eq!(everyone, Some(expected));
    }

    #[test]
    fn fields_can_begin_with_a_small_letter() {
        let message = json!({
            "responseType": response_type::ONLINE_FRIENDS,
            "data": [{
                "id": ROBIN,
                "isOnline": true,
                "instance": { "id": INSTANCE, "name": "Harbor", "privacy": "Public" },
            }],
        });
        let news = Heard::default().read(&message.to_string(), NOW);
        let robin = harbor(INSTANCE, Access::Tier(AccessTier::Public));
        let expected = News::Online(vec![(ROBIN.into(), Some(robin))]);
        assert_eq!(news, Ok(vec![expected]));
    }

    #[test]
    fn later_lists_only_change_who_is_in_them() {
        let mut heard = Heard::default();
        assert!(online(&mut heard, &json!([{ "Id": ROBIN }])).is_some());
        let mut then = |data| read(&mut heard, response_type::ONLINE_FRIENDS, &data);
        let moved = json!([{
            "Id": SAM,
            "IsOnline": true,
            "Instance": { "Id": OTHER_INSTANCE, "Name": "Harbor", "Privacy": 0 },
        }]);
        let place = harbor(OTHER_INSTANCE, Access::Tier(AccessTier::Public));
        let expected = News::Here(SAM.into(), Some(place));
        assert_eq!(then(moved), Ok(vec![expected]));
        let left = json!([{ "Id": ROBIN, "IsOnline": false }, { "Id": SAM }]);
        let expected = vec![News::Offline(ROBIN.into()), News::Here(SAM.into(), None)];
        assert_eq!(then(left), Ok(expected));
        for nothing in [
            json!([]),
            json!([{ "nope": true }]),
            json!([{ "Id": SAM, "IsOnline": "yes" }]),
        ] {
            assert_eq!(then(nothing), Ok(vec![]));
        }
    }

    #[test]
    fn nobody_online_is_an_answer() {
        assert_eq!(online(&mut Heard::default(), &json!([])), Some(vec![]));
        let left = json!([{ "Id": ROBIN, "IsOnline": false }]);
        assert_eq!(online(&mut Heard::default(), &left), Some(vec![]));
    }

    #[test]
    fn a_friend_in_a_place_that_makes_no_sense_is_still_online() {
        for instance in [
            json!(42),
            json!({ "Name": "no id" }),
            json!({ "Id": 7 }),
            json!({ "Id": " " }),
            json!({ "Id": "i".repeat(LONGEST_ID + 1) }),
        ] {
            let entry = json!([{ "Id": ROBIN, "IsOnline": true, "Instance": instance }]);
            let everyone = online(&mut Heard::default(), &entry);
            assert_eq!(everyone, Some(vec![(ROBIN.into(), None)]), "{instance}");
        }
    }

    #[test]
    fn what_vrx_does_not_know_about_a_place_stays_unknown() {
        for privacy in [json!(8), json!("Friends2"), json!(null), json!([0])] {
            let instance = json!({ "Id": INSTANCE, "Name": "Harbor", "Privacy": privacy });
            let place = place(&instance).expect("a place");
            assert_eq!(place, harbor(INSTANCE, Access::Unknown), "{privacy}");
        }
        let nameless = place(&json!({ "Id": INSTANCE, "Name": "(#1)" })).expect("a place");
        assert_eq!(nameless.world, "");
    }

    #[test]
    fn a_bad_entry_does_not_cost_the_others() {
        let entries = json!([
            { "nope": true },
            { "Id": "not-an-id", "IsOnline": true },
            { "Id": ROBIN, "IsOnline": true },
            42,
        ]);
        let everyone = online(&mut Heard::default(), &entries);
        assert_eq!(everyone, Some(vec![(ROBIN.into(), None)]));
    }

    #[test]
    fn whoever_is_in_the_first_list_is_online_even_if_the_rest_is_odd() {
        let instance = json!({ "Id": INSTANCE, "Name": "Harbor", "Privacy": 0 });
        let odd = json!([{ "Id": ROBIN, "IsOnline": "yes", "Instance": instance }]);
        let robin = vec![(ROBIN.to_owned(), None)];
        let everyone = online(&mut Heard::default(), &odd);
        assert_eq!(everyone, Some(robin), "but not where");
    }

    #[test]
    fn a_first_list_that_makes_no_sense_is_no_start() {
        let nonsense = json!([{ "nope": true }, { "Id": "not-an-id" }]);
        let mut heard = Heard::default();
        let start = read(&mut heard, response_type::ONLINE_FRIENDS, &nonsense);
        assert_eq!(start, Err(NoStart));
        // From then on it is only a change nobody understands.
        let mut then = |data| read(&mut heard, response_type::ONLINE_FRIENDS, data);
        assert_eq!(then(&nonsense), Ok(vec![]));
        let robin = json!([{ "Id": ROBIN, "IsOnline": true }]);
        assert_eq!(then(&robin), Ok(vec![News::Here(ROBIN.into(), None)]));
    }

    #[test]
    fn something_that_is_no_list_is_not_the_first_one() {
        let mut heard = Heard::default();
        for nothing in [json!(null), json!({ "Id": ROBIN })] {
            assert_eq!(online(&mut heard, &nothing), None);
        }
        let nonsense = json!([7]);
        let start = read(&mut heard, response_type::ONLINE_FRIENDS, &nonsense);
        assert_eq!(start, Err(NoStart));
    }

    #[test]
    fn a_new_list_of_friends_is_only_announced() {
        let news = read(
            &mut Heard::default(),
            response_type::FRIEND_LIST_UPDATED,
            &json!(null),
        );
        assert_eq!(news, Ok(vec![News::OtherFriends]));
    }

    #[test]
    fn messages_vrx_does_not_know_say_nothing() {
        for message in [
            "",
            "hello",
            "7",
            "[]",
            "{}",
            r#"{"ResponseType":"10","Data":[]}"#,
            r#"{"ResponseType":0,"Data":{"popup":true}}"#,
            r#"{"ResponseType":50,"Data":[]}"#,
            r#"{"ResponseType":15}"#,
            r#"{"ResponseType":10"#,
        ] {
            let news = Heard::default().read(message, NOW);
            assert_eq!(news, Ok(vec![]), "{message}");
        }
    }

    #[test]
    fn an_invite_says_where_it_leads() {
        let place = |world_id: &str, world: &str, instance_id: &str| {
            Some(Place {
                world_id: world_id.into(),
                world: world.into(),
                instance_id: instance_id.into(),
                access: Access::Unknown.on(Platform::ChilloutVr),
            })
        };
        let world = json!({ "Id": HARBOR.to_uppercase(), "Name": "Harbor" });
        let everything = json!({
            "World": world,
            "InstanceId": INSTANCE,
            "InstanceName": "Movie Night (#1)",
        });
        assert_eq!(leads_to(&everything), place(HARBOR, "Harbor", INSTANCE));
        let small = json!({ "world": { "id": HARBOR }, "instanceId": INSTANCE });
        assert_eq!(leads_to(&small), place(HARBOR, "", INSTANCE));
        let mut nameless = everything.clone();
        nameless["World"] = json!({ "Id": HARBOR });
        assert_eq!(leads_to(&nameless), place(HARBOR, "", INSTANCE));
        let no_world = json!({ "InstanceId": INSTANCE, "InstanceName": "Harbor (#1)" });
        assert_eq!(leads_to(&no_world), place("", "Harbor", INSTANCE));
        for bad in [
            json!(42),
            json!("i+abc"),
            json!(format!("{INSTANCE}&startInVR=true")),
        ] {
            let only_world = json!({ "World": world, "InstanceId": bad });
            assert_eq!(leads_to(&only_world), place(HARBOR, "Harbor", ""));
            assert_eq!(leads_to(&json!({ "World": "x", "InstanceId": bad })), None);
        }
    }

    #[test]
    fn invites_and_requests_go_to_the_inbox() {
        let item = |id: &str, from: &str, what| InboxItem {
            platform: Platform::ChilloutVr,
            id: id.into(),
            from: from.into(),
            from_id: ROBIN.into(),
            what,
            at: NOW,
        };
        let robin = json!({ "Id": ROBIN.to_uppercase(), "Name": "Robin" });
        let invites = inbox(
            response_type::INVITES,
            &json!([{ "Id": "inv-1", "User": robin }]),
        );
        assert_eq!(invites, [item("inv-1", "Robin", Request::Invite(None))]);
        let asks = json!([{ "Id": "req-1", "Sender": robin, "InstanceId": INSTANCE }]);
        let asks = inbox(response_type::REQUEST_INVITES, &asks);
        assert_eq!(asks, [item("req-1", "Robin", Request::AsksForInvite)]);
        // One alone, without a list around it.
        let request = inbox(response_type::FRIEND_REQUESTS, &robin);
        assert_eq!(request, [item(ROBIN, "Robin", Request::Friend)]);
        let nameless = inbox(response_type::FRIEND_REQUESTS, &json!([{ "Id": ROBIN }]));
        assert_eq!(nameless, [item(ROBIN, "", Request::Friend)]);
    }

    #[test]
    fn a_bad_invite_is_left_out() {
        let robin = json!({ "Id": ROBIN, "Name": "Robin" });
        let invites = json!([
            { "User": robin },
            { "Id": "no spaces", "User": robin },
            { "Id": "a".repeat(LONGEST_ID + 1), "User": robin },
            { "Id": "inv-1", "User": { "Id": "robin" } },
            { "Id": "inv-2" },
            7,
            { "Id": "inv-3", "User": robin },
        ]);
        let items = inbox(response_type::INVITES, &invites);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].id, "inv-3");
        let many = vec![robin; MOST_AT_ONCE + 1];
        let items = inbox(response_type::FRIEND_REQUESTS, &many.into());
        assert_eq!(items.len(), MOST_AT_ONCE);
    }
}
