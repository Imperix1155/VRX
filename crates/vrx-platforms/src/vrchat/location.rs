//! Reads VRChat's `location` text: `<world id>:<instance id>~tag(value)…`.

use vrx_core::{AccessTier, Place, Platform};

use super::{
    fields::is_id,
    wire::{GROUP_ID_PREFIX, NO_INSTANCE, REGIONS, WORLD_ID_PREFIX, group_access, tag},
};

/// An instance a VRChat friend is in.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Location {
    pub world_id: String,
    /// Everything after the world id, tags included. Joining needs all of it.
    pub instance_id: String,
    pub access: AccessTier,
    pub group_id: Option<String>,
    pub region: Option<String>,
}

/// `None` when the text names no instance: hidden, offline, traveling between
/// worlds, or malformed.
pub fn parse_location(location: &str) -> Option<Location> {
    let (world_id, instance_id) = location.split_once(':')?;
    if !world_id.starts_with(WORLD_ID_PREFIX) || instance_id.is_empty() {
        return None;
    }
    let tags = Tags::parse(instance_id);
    let present = |value: &str| (!value.is_empty()).then(|| value.to_owned());
    Some(Location {
        world_id: world_id.to_owned(),
        instance_id: instance_id.to_owned(),
        access: tags.access(),
        group_id: tags.last(tag::GROUP).and_then(present),
        region: tags.first(tag::REGION).and_then(present),
    })
}

/// The group that an instance belongs to.
pub(super) fn group_of(instance_id: &str) -> Option<String> {
    let group = Tags::parse(instance_id).last(tag::GROUP)?;
    is_id(GROUP_ID_PREFIX, group).then(|| group.to_owned())
}

/// More letters than any real location has.
const LONGEST: usize = 1024;

/// Where somebody is, without the name of the world, which VRChat does not send.
pub(super) fn place(location: &str) -> Option<Place> {
    let location = parse_location(location).filter(|_| location.len() <= LONGEST)?;
    Some(Place {
        world_id: location.world_id,
        world: String::new(),
        instance_id: location.instance_id,
        access: location.access.on(Platform::VrChat),
    })
}

fn is_simple(text: &str, longest: usize) -> bool {
    let simple = |byte: u8| byte.is_ascii_alphanumeric() || b"_-".contains(&byte);
    (1..=longest).contains(&text.len()) && text.bytes().all(simple)
}

pub(super) fn is_world_id(id: &str) -> bool {
    let rest = id.strip_prefix(WORLD_ID_PREFIX);
    rest.is_some_and(|rest| is_simple(rest, 128))
}

/// Whether an instance is written the way VRChat writes them in its own links.
/// Only these go into a link or a request.
pub(super) fn fits_a_link(world_id: &str, instance_id: &str) -> bool {
    let allowed = |byte: u8| byte.is_ascii_alphanumeric() || b"_~().-".contains(&byte);
    let first = instance_id.bytes().next();
    is_world_id(world_id)
        && instance_id.len() <= 768
        && first.is_some_and(|byte| byte.is_ascii_alphanumeric())
        && instance_id.bytes().all(allowed)
}

/// Public or group public, when the instance's id leaves no doubt: VRX knows
/// every part of it, and none is there twice. [`parse_location`] takes a tag it
/// does not know for a public instance. That will do for showing where a friend
/// is, but not for telling a stranger that they can go there.
pub(super) fn open_to_strangers(instance_id: &str) -> Option<AccessTier> {
    let mut parts = instance_id.split('~');
    let name = parts.next().filter(|name| is_simple(name, 80))?;
    if NO_INSTANCE.contains(&name) {
        return None;
    }
    let mut seen = Vec::new();
    for part in parts {
        let (tag, value) = match part.split_once('(') {
            Some((tag, rest)) => {
                let value = rest.strip_suffix(')');
                (tag, Some(value.filter(|value| is_simple(value, 160))?))
            }
            None => (part, None),
        };
        let is_known = match (tag, value) {
            (tag::REGION, Some(region)) => REGIONS.contains(&region),
            (tag::GROUP, Some(group)) => is_id(GROUP_ID_PREFIX, group),
            (tag::NONCE, Some(_))
            | (tag::AGE_GATE, None | Some(tag::GATED | tag::NOT_GATED))
            | (tag::GROUP_ACCESS_TYPE, Some(group_access::PUBLIC)) => true,
            _ => false,
        };
        if !is_known || seen.contains(&tag) {
            return None;
        }
        seen.push(tag);
    }
    let has = |tag| seen.contains(&tag);
    match (has(tag::GROUP), has(tag::GROUP_ACCESS_TYPE)) {
        (true, true) => Some(AccessTier::GroupPublic),
        (false, false) => Some(AccessTier::Public),
        (true, false) | (false, true) => None,
    }
}

/// Whether the id says that the instance is only for adults.
pub(super) fn is_age_gated(instance_id: &str) -> bool {
    let tags = Tags::parse(instance_id);
    let gate = tags.first(tag::AGE_GATE);
    gate.is_some_and(|value| value != tag::NOT_GATED)
}

struct Tags<'a>(Vec<(&'a str, &'a str)>);

impl<'a> Tags<'a> {
    fn parse(instance_id: &'a str) -> Self {
        let mut tags = Vec::new();
        let mut rest = instance_id;
        while let Some((_, after)) = rest.split_once('~') {
            let end = after
                .find(|c: char| !c.is_ascii_alphabetic())
                .unwrap_or(after.len());
            let (name, tail) = after.split_at(end);
            let closed = tail.strip_prefix('(').and_then(|t| t.split_once(')'));
            let (value, tail) = closed.unwrap_or(("", tail));
            if !name.is_empty() {
                tags.push((name, value));
            }
            rest = tail;
        }
        Self(tags)
    }

    fn first(&self, name: &str) -> Option<&'a str> {
        let mut values = self.0.iter().filter(|(tag, _)| *tag == name);
        values.next().map(|(_, value)| *value)
    }

    fn last(&self, name: &str) -> Option<&'a str> {
        let mut values = self.0.iter().filter(|(tag, _)| *tag == name);
        values.next_back().map(|(_, value)| *value)
    }

    fn has(&self, name: &str) -> bool {
        self.first(name).is_some()
    }

    /// An unknown group access reads as members only, the most private. With no
    /// access tag the instance is public; other tags say nothing about access.
    fn access(&self) -> AccessTier {
        if self.has(tag::GROUP) {
            match self.last(tag::GROUP_ACCESS_TYPE) {
                Some(group_access::PUBLIC) => AccessTier::GroupPublic,
                Some(group_access::PLUS) => AccessTier::GroupPlus,
                _ => AccessTier::Group,
            }
        } else if self.has(tag::PRIVATE) {
            if self.has(tag::CAN_REQUEST_INVITE) {
                AccessTier::InvitePlus
            } else {
                AccessTier::Invite
            }
        } else if self.has(tag::HIDDEN) {
            AccessTier::FriendsPlus
        } else if self.has(tag::FRIENDS) {
            AccessTier::Friends
        } else {
            AccessTier::Public
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const GROUP: &str = "~group(grp_00000000-0000-4000-8000-00000000000b)";

    #[test]
    fn only_an_id_without_any_doubt_is_open_to_strangers() {
        for (id, expected) in [
            ("12345", AccessTier::Public),
            ("12345~region(us)", AccessTier::Public),
            (
                "my-room_1~region(jp)~nonce(a-1)~ageGate",
                AccessTier::Public,
            ),
            (
                &format!("1{GROUP}~groupAccessType(public)~region(eu)"),
                AccessTier::GroupPublic,
            ),
        ] {
            assert_eq!(open_to_strangers(id), Some(expected), "{id}");
        }
        for id in [
            "",
            "private",
            "traveling",
            "a b",
            "1~",
            "1~region",
            "1~region(mars)",
            "1~region(us",
            "1~region(us)x",
            "1~region(us)~region(eu)",
            "1~nonce",
            "1~nonce()",
            "1~ageGate(maybe)",
            "1~future(foo)",
            "1~hidden(usr_x)",
            "1~friends(usr_x)",
            "1~private(usr_x)",
            "1~private(usr_x)~canRequestInvite",
            "1~canRequestInvite",
            "1~groupAccessType(public)",
            "1~group(grp_x)~groupAccessType(public)",
            &format!("1{GROUP}"),
            &format!("1{GROUP}~groupAccessType(plus)"),
            &format!("1{GROUP}~groupAccessType(members)"),
            &"1".repeat(81),
        ] {
            assert_eq!(open_to_strangers(id), None, "{id}");
        }
    }

    #[test]
    fn an_id_says_whether_it_is_only_for_adults() {
        for (id, expected) in [
            ("1~ageGate", true),
            ("1~ageGate(true)~region(us)", true),
            ("1~ageGate(false)", false),
            ("1~region(us)", false),
        ] {
            assert_eq!(is_age_gated(id), expected, "{id}");
        }
    }

    #[test]
    fn only_what_vrchat_would_write_goes_into_a_link() {
        for id in ["1", "1~private(usr_x)~canRequestInvite~region(us)", "a.b-c"] {
            assert!(fits_a_link("wrld_a-1", id), "{id}");
        }
        let long = "1".repeat(769);
        for id in [
            "", "~1", "1 2", "1/2", "1?a", "1#a", "1&a=b", "1%20", "1:2", "é", &long,
        ] {
            assert!(!fits_a_link("wrld_a", id), "{id}");
        }
        for world in ["", "wrld_", "a", "wrld_a/b", "wrld_a:b"] {
            assert!(!fits_a_link(world, "1"), "{world}");
        }
    }

    #[test]
    fn a_location_nobody_could_have_is_no_place() {
        assert!(place(&format!("wrld_a:{}", "1".repeat(100))).is_some());
        assert_eq!(place(&format!("wrld_a:{}", "1".repeat(LONGEST))), None);
        assert_eq!(place("private"), None);
    }
}
