use std::time::{Instant, SystemTime};

use serde_json::json;
use vrx_core::Place;

use super::{
    VrChat,
    account::is_user_id,
    location::{fits_a_link, is_world_id},
    log::{LOG, room_of},
    wire::{INVITE_ME, LAUNCH_LINK, SITE, vrcx},
};
use crate::{
    account::Problem,
    adapter::{Counts, Game, GameLog, LinkTo, OtherApp, Play},
    caller::Caller,
    connection::{Question, encoded},
    gate::{Asked, Pace},
};

impl Counts for VrChat {
    fn asked(&self) -> Asked {
        self.connection.asked()
    }

    fn time(&self) -> Option<(Instant, SystemTime)> {
        self.connection.time()
    }
}

impl Play for VrChat {
    fn game(&self) -> Game {
        Game {
            steam_app: 438_100,
            process: "VRChat.exe",
            links: LAUNCH_LINK,
            pipe: Some(r"\\.\pipe\VRChatURLLaunchPipe"),
        }
    }

    fn log(&self) -> Option<GameLog> {
        Some(LOG)
    }

    fn other_app(&self) -> Option<OtherApp> {
        Some(OtherApp {
            name: vrcx::NAME,
            file: vrcx::FILE,
            room: room_of,
        })
    }

    fn link_to(&self, what: LinkTo<'_>) -> Option<String> {
        match what {
            LinkTo::Person(id) => is_user_id(id).then(|| format!("{SITE}/user/{id}")),
            LinkTo::World(id) => is_world_id(id).then(|| format!("{SITE}/world/{id}")),
            LinkTo::Room { world, room } => fits_a_link(world, room).then(|| {
                let room = encoded(room);
                format!("{SITE}/launch?worldId={world}&instanceId={}", room.as_str())
            }),
        }
    }

    /// VRChat decides itself between VR and desktop.
    fn join_link(&self, place: &Place, _in_vr: bool) -> Option<String> {
        let (world, instance) = (&place.world_id, &place.instance_id);
        fits_a_link(world, instance).then(|| format!("{LAUNCH_LINK}{world}:{instance}"))
    }

    fn invite_me(&self, by: &Caller, place: &Place) -> Result<(), Problem> {
        let (world, instance) = (&place.world_id, &place.instance_id);
        if !fits_a_link(world, instance) {
            return Err(Problem::Refused);
        }
        let (world, instance) = (encoded(world), encoded(instance));
        let path = format!("{INVITE_ME}/{}:{}", world.as_str(), instance.as_str());
        let question = Question::post(path).body(&json!({}))?;
        self.change(by, question.paced(Pace::Invite))
    }
}

#[cfg(test)]
mod tests {
    use vrx_core::{AccessTier, Platform};

    use super::{super::at, *};
    use crate::pretend::{Pretend, caller, reply};

    fn place(world_id: &str, instance_id: &str) -> Place {
        Place {
            world_id: world_id.into(),
            world: String::new(),
            instance_id: instance_id.into(),
            access: AccessTier::Friends.on(Platform::VrChat),
        }
    }

    #[test]
    fn a_link_opens_the_game_in_the_instance() {
        let vrchat = VrChat::new();
        let place = place("wrld_a-1", "123~friends(usr_x)~region(eu)");
        let link = "vrchat://launch?ref=vrchat.com&id=wrld_a-1:123~friends(usr_x)~region(eu)";
        for in_vr in [true, false] {
            assert_eq!(vrchat.join_link(&place, in_vr).as_deref(), Some(link));
        }
    }

    #[test]
    fn a_link_for_somebody_else_leads_to_the_website() {
        let link = |what| VrChat::new().link_to(what);
        let user = "usr_00000000-0000-4000-8000-000000000001";
        let page = |rest: &str| Some(format!("https://vrchat.com/home/{rest}"));
        assert_eq!(link(LinkTo::Person(user)), page(&format!("user/{user}")));
        assert_eq!(link(LinkTo::World("wrld_a-1")), page("world/wrld_a-1"));
        let room = LinkTo::Room {
            world: "wrld_a-1",
            room: "123~friends(usr_x)~region(eu)",
        };
        let launch = "launch?worldId=wrld_a-1&instanceId=123~friends(usr_x)~region(eu)";
        assert_eq!(link(room), page(launch));
        for what in [
            LinkTo::Person("usr_1/../../logout"),
            LinkTo::World("a?b=c"),
            LinkTo::World(""),
            LinkTo::Room {
                world: "wrld_a",
                room: "1&b=c",
            },
        ] {
            assert_eq!(link(what), None, "{what:?}");
        }
    }

    #[test]
    fn where_nobody_can_be_there_is_no_link_and_no_invite() {
        let platform = Pretend::answering([]);
        let vrchat = at(&platform);
        for (world, instance) in [
            ("", ""),
            ("wrld_a", ""),
            ("traveling", "traveling"),
            ("wrld_a", "1&ref=other"),
            ("wrld_a", "1/../../auth"),
            ("wrld_a", "1%2F"),
        ] {
            let place = place(world, instance);
            assert_eq!(vrchat.join_link(&place, false), None);
            assert_eq!(vrchat.invite_me(&caller(), &place), Err(Problem::Refused));
        }
        assert!(platform.asked().is_empty());
    }

    #[test]
    fn an_invite_is_sent_once() {
        let place = place("wrld_a", "123~private(usr_x)");
        for (status, expected) in [
            (200, Ok(())),
            (302, Err(Problem::Unsure)),
            (401, Err(Problem::Ended)),
            (403, Err(Problem::Refused)),
            (429, Err(Problem::TooManyRequests)),
            (500, Err(Problem::Unsure)),
        ] {
            let platform = Pretend::answering([reply(status, "{}"), reply(200, "{}")]);
            assert_eq!(at(&platform).invite_me(&caller(), &place), expected);
            let asked = platform.asked();
            assert_eq!(asked.len(), 1, "{status}");
            assert_eq!(
                asked[0].line,
                "POST /invite/myself/to/wrld_a:123~private(usr_x) HTTP/1.1"
            );
            assert_eq!(asked[0].body, json!({}));
        }
    }
}
