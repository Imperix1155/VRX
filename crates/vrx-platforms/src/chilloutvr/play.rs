use std::time::{Instant, SystemTime};

use vrx_core::Place;

use super::{
    ChilloutVr,
    fields::{guid, is_instance_id},
    wire::{DETAILS_LINK, JOIN_LINK},
};
use crate::{
    account::Problem,
    adapter::{Counts, Game, GameLog, LinkTo, OtherApp, Play},
    caller::Caller,
    connection::encoded,
    gate::Asked,
};

impl Counts for ChilloutVr {
    fn asked(&self) -> Asked {
        self.connection.asked()
    }

    fn time(&self) -> Option<(Instant, SystemTime)> {
        self.connection.time()
    }
}

impl Play for ChilloutVr {
    fn game(&self) -> Game {
        Game {
            steam_app: 661_130,
            process: "ChilloutVR.exe",
            links: JOIN_LINK,
            pipe: None,
        }
    }

    /// Where the user is comes over the live connection.
    fn log(&self) -> Option<GameLog> {
        None
    }

    fn other_app(&self) -> Option<OtherApp> {
        None
    }

    fn link_to(&self, what: LinkTo<'_>) -> Option<String> {
        let link = |page: &str, id: &str| format!("{DETAILS_LINK}/{page}?id={id}");
        match what {
            LinkTo::Person(id) => Some(link("user", &guid(id)?)),
            LinkTo::World(id) => Some(link("world", &guid(id)?)),
            LinkTo::Room { room, .. } => {
                is_instance_id(room).then(|| link("instance", encoded(room).as_str()))
            }
        }
    }

    fn join_link(&self, place: &Place, in_vr: bool) -> Option<String> {
        let id = &place.instance_id;
        is_instance_id(id).then(|| {
            let id = encoded(id);
            format!("{JOIN_LINK}?instanceId={}&startInVR={in_vr}", id.as_str())
        })
    }

    /// ChilloutVR has no such thing. A running game takes the same link.
    fn invite_me(&self, _by: &Caller, _place: &Place) -> Result<(), Problem> {
        Err(Problem::Refused)
    }
}

#[cfg(test)]
mod tests {
    use vrx_core::{Access, Platform};

    use super::*;
    use crate::chilloutvr::samples::{INSTANCE, INSTANCE_IN_PATH, mica};

    fn place(instance_id: &str) -> Place {
        Place {
            world_id: String::new(),
            world: "Harbor".into(),
            instance_id: instance_id.into(),
            access: Access::Unknown.on(Platform::ChilloutVr),
        }
    }

    #[test]
    fn the_link_is_the_one_chilloutvr_documents() {
        let link = |in_vr| ChilloutVr::new().join_link(&place(INSTANCE), in_vr);
        let start = format!("chilloutvr://instance/join?instanceId={INSTANCE_IN_PATH}");
        assert_eq!(link(true), Some(format!("{start}&startInVR=true")));
        assert_eq!(link(false), Some(format!("{start}&startInVR=false")));
    }

    #[test]
    fn there_is_no_link_to_what_may_not_be_an_instance() {
        for id in ["", "i+abc", "i+0123456789abcdef-012345-abcdef-01234567&a=b"] {
            assert_eq!(ChilloutVr::new().join_link(&place(id), true), None, "{id}");
        }
    }

    #[test]
    fn a_link_for_somebody_else_opens_the_game() {
        let link = |what| ChilloutVr::new().link_to(what);
        let id = "00000000-0000-4000-8000-00000000000a";
        let details = |rest: &str| Some(format!("chilloutvr://details/{rest}"));
        let person = LinkTo::Person("00000000-0000-4000-8000-00000000000A");
        assert_eq!(link(person), details(&format!("user?id={id}")));
        assert_eq!(link(LinkTo::World(id)), details(&format!("world?id={id}")));
        let room = |room| LinkTo::Room { world: "", room };
        let instance = format!("instance?id={INSTANCE_IN_PATH}");
        assert_eq!(link(room(INSTANCE)), details(&instance));
        for what in [LinkTo::Person("mica"), LinkTo::World("a&b=c"), room("i+1")] {
            assert_eq!(link(what), None, "{what:?}");
        }
    }

    #[test]
    fn nobody_can_be_invited_by_themselves() {
        let invited = ChilloutVr::new().invite_me(&mica(), &place(INSTANCE));
        assert_eq!(invited, Err(Problem::Refused));
    }
}
