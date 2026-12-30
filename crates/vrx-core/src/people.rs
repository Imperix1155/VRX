//! Friends, and the people behind them.

use crate::{InstanceAccess, Platform, Presence, Signal, UserStatus, find_in};

/// A world somebody is in, and who may follow.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Place {
    /// Empty until the platform said which world the instance is of.
    pub world_id: String,
    /// Its name. Empty until the platform said it. Without `world_id` it may only be what
    /// somebody called the instance: [`Place::world_name`] never is.
    pub world: String,
    /// Tells two instances of one world apart.
    pub instance_id: String,
    pub access: InstanceAccess,
}

impl Place {
    /// Whether two places are one instance. On some platforms its id is only
    /// unique in its world, and a platform can say which instance it is before it
    /// says of what world.
    pub fn is_same_room(&self, other: &Self) -> bool {
        let worlds = [&self.world_id, &other.world_id];
        self.access.platform == other.access.platform
            && self.instance_id == other.instance_id
            && (worlds[0] == worlds[1] || worlds.iter().any(|world| world.is_empty()))
    }

    /// The world's own name. `None` until the platform said which world it is.
    pub fn world_name(&self) -> Option<&str> {
        let is_known = !self.world_id.is_empty() && !self.world.is_empty();
        is_known.then_some(&self.world)
    }
}

/// What VRX can say about where a friend is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Whereabouts<'a> {
    At(&'a Place),
    /// In a world, but it is not for others to see.
    Private,
    /// Not in a world. Or in one, and VRX does not know anymore in which.
    Nowhere,
}

/// How far a platform trusts an account, where it says that.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum TrustRank {
    Visitor,
    NewUser,
    User,
    KnownUser,
    TrustedUser,
    Nuisance,
}

impl TrustRank {
    pub const ALL: [Self; 6] = [
        Self::Visitor,
        Self::NewUser,
        Self::User,
        Self::KnownUser,
        Self::TrustedUser,
        Self::Nuisance,
    ];
}

/// Somebody's account on one platform.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Friend {
    pub platform: Platform,
    /// The platform's own id. Only unique together with `platform`.
    pub id: String,
    pub name: String,
    /// The address of their picture.
    pub picture: Option<String>,
    pub presence: Presence,
    pub status: Option<UserStatus>,
    /// What they wrote as their status.
    pub says: Option<String>,
    pub trust: Option<TrustRank>,
    /// The ids of the groups of favorites they are in, in the game. `None` when that is
    /// not known from here: [`Favorites`](crate::Favorites) may say it.
    pub favorite_groups: Option<Vec<String>>,
    /// Private, so that every reader goes through [`Friend::whereabouts`].
    place: Option<Place>,
    /// VRX has no place for them because it lost sight of them, not because they hide it.
    is_lost: bool,
}

impl Friend {
    pub fn new(platform: Platform, id: String, name: String, presence: Presence) -> Self {
        Self {
            platform,
            id,
            name,
            picture: None,
            presence,
            status: None,
            says: None,
            trust: None,
            favorite_groups: None,
            place: None,
            is_lost: false,
        }
    }

    /// Where the platform says they are. `None` when it keeps that to itself.
    #[must_use]
    pub fn in_place(mut self, place: Option<Place>) -> Self {
        self.place = place;
        self
    }

    pub fn move_to(&mut self, place: Option<Place>) {
        (self.place, self.is_lost) = (place, false);
    }

    /// They can be anywhere by now, until the platform says it again.
    pub fn lose(&mut self) {
        (self.place, self.is_lost) = (None, self.presence == Presence::InGame);
    }

    /// They are where they were `before`: whatever is new about them does not say it.
    pub fn stay_as(&mut self, before: &Self) {
        self.place.clone_from(&before.place);
        self.is_lost = before.is_lost;
    }

    /// Where the platform says they are, for VRX to fill in what it learns about
    /// the world. Pages ask [`Friend::whereabouts`].
    pub const fn place_mut(&mut self) -> Option<&mut Place> {
        self.place.as_mut()
    }

    pub const fn signal(&self) -> Signal {
        Signal::new(self.presence, self.status)
    }

    /// Whether they keep where they are to themselves. As long as VRX does not
    /// know their status, they may.
    fn hides_location(&self) -> bool {
        match self.status {
            Some(status) => status.hides_location(),
            None => self.platform.lets_hide(),
        }
    }

    /// Where they are, as far as they let it show. Ask Me and Do Not Disturb
    /// hide it even when the platform sent it. This is the one place that
    /// decides, so no page can get it wrong.
    pub fn whereabouts(&self) -> Whereabouts<'_> {
        match self.presence {
            Presence::Active | Presence::Offline => Whereabouts::Nowhere,
            Presence::InGame if self.hides_location() => Whereabouts::Private,
            Presence::InGame => match &self.place {
                Some(place) => Whereabouts::At(place),
                None if self.is_lost => Whereabouts::Nowhere,
                None => Whereabouts::Private,
            },
        }
    }

    /// The place a Join would go to, if there is one.
    pub fn joinable_place(&self) -> Option<&Place> {
        match self.whereabouts() {
            Whereabouts::At(place) if place.access.can_be_joined() => Some(place),
            Whereabouts::At(_) | Whereabouts::Private | Whereabouts::Nowhere => None,
        }
    }
}

/// A name with a small picture: a badge somebody shows, or the group a room belongs to.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Mark {
    pub name: String,
    /// The address of the picture.
    pub picture: Option<String>,
}

/// What somebody says about themselves on one platform.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Profile {
    pub about: Option<String>,
    pub pronouns: Option<String>,
    /// What the platform calls them for what they are there, in its own words. How far
    /// it trusts them is in [`Friend::rank`].
    pub rank: Option<String>,
    /// Badges they show.
    pub badges: Vec<Mark>,
    /// Whether the user blocks them. `None` when their profile does not say it.
    pub is_blocked: Option<bool>,
    /// What the user noted about them on the platform, or nothing. `None` when their
    /// profile does not say it.
    pub note: Option<String>,
}

/// One person: an account, or several that the user linked.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Person {
    /// At least one, in [`Platform::ALL`] order.
    accounts: Vec<Friend>,
    /// The one that leads when others are as much around.
    leads: Platform,
    /// What the user calls them.
    name: Option<String>,
    both_pictures: bool,
}

impl Person {
    /// `None` without any account.
    pub fn new(mut accounts: Vec<Friend>) -> Option<Self> {
        let order = |friend: &Friend| Platform::ALL.iter().position(|one| *one == friend.platform);
        accounts.sort_by_key(order);
        Some(Self {
            leads: accounts.first()?.platform,
            accounts,
            name: None,
            both_pictures: false,
        })
    }

    /// The name the user has for them. `None` is the one of the account that leads.
    pub fn called(mut self, name: Option<String>) -> Self {
        self.name = name;
        self
    }

    /// Lets the account on this platform lead.
    pub fn led_by(mut self, platform: Platform) -> Self {
        self.leads = platform;
        self
    }

    /// Whether to show half of each picture.
    pub fn with_both_pictures(mut self, both: bool) -> Self {
        self.both_pictures = both;
        self
    }

    pub fn shows_both_pictures(&self) -> bool {
        self.both_pictures && self.is_linked()
    }

    /// What VRX calls them.
    pub fn name(&self) -> &str {
        let mut accounts = self.accounts.iter();
        let leads = accounts.find(|one| one.platform == self.leads);
        let leads = &leads.unwrap_or(&self.accounts[0]).name;
        self.name.as_ref().unwrap_or(leads)
    }

    pub fn accounts(&self) -> &[Friend] {
        &self.accounts
    }

    /// The account that stands for them: the one that is most around.
    pub fn main(&self) -> &Friend {
        let around = |friend: &&Friend| {
            let around = Signal::ALL.iter().position(|one| *one == friend.signal());
            (around, friend.platform != self.leads)
        };
        self.accounts
            .iter()
            .min_by_key(around)
            .unwrap_or(&self.accounts[0])
    }

    pub fn is_linked(&self) -> bool {
        self.accounts.len() > 1
    }

    /// The first and last platform they are on, the same one when not linked.
    pub fn platforms(&self) -> (Platform, Platform) {
        let last = self.accounts.len() - 1;
        (self.accounts[0].platform, self.accounts[last].platform)
    }

    pub fn is_online(&self) -> bool {
        self.signal() != Signal::Offline
    }

    /// Whether any of their accounts is in its game.
    pub fn is_in_game(&self) -> bool {
        self.accounts
            .iter()
            .any(|friend| friend.presence == Presence::InGame)
    }

    pub fn signal(&self) -> Signal {
        self.main().signal()
    }

    /// Every place a Join could go to.
    pub fn joinable_places(&self) -> impl Iterator<Item = (&Friend, &Place)> {
        self.accounts
            .iter()
            .filter_map(|friend| Some((friend, friend.joinable_place()?)))
    }

    /// Whether any of their names has `words` in it.
    pub fn is_called(&self, words: &str) -> bool {
        words.trim().is_empty() || self.name_with(words).is_some()
    }

    /// The name that has `words` in it: the one VRX shows, or else another one.
    pub fn name_with(&self, words: &str) -> Option<&str> {
        let names = self.accounts.iter().map(|friend| friend.name.as_str());
        let mut names = std::iter::once(self.name()).chain(names);
        names.find(|name| !find_in(name, words).is_empty())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Access, AccessTier};

    fn place(platform: Platform, access: Access) -> Option<Place> {
        Some(Place {
            world_id: "world".into(),
            world: "Harbor".into(),
            instance_id: "1".into(),
            access: access.on(platform),
        })
    }

    fn friend(presence: Presence, status: Option<UserStatus>, access: Access) -> Friend {
        let platform = Platform::ALL[0];
        let mut friend = Friend::new(platform, "id".into(), "Sample".into(), presence);
        friend.status = status;
        friend.in_place(place(platform, access))
    }

    #[test]
    fn ask_me_and_do_not_disturb_never_show_a_place() {
        let open = Access::Tier(AccessTier::Public);
        for status in [UserStatus::AskMe, UserStatus::Busy, UserStatus::Other] {
            let friend = friend(Presence::InGame, Some(status), open);
            assert_eq!(friend.whereabouts(), Whereabouts::Private, "{status:?}");
            assert_eq!(friend.joinable_place(), None, "{status:?}");
        }
        for status in [UserStatus::Online, UserStatus::JoinMe] {
            let friend = friend(Presence::InGame, Some(status), open);
            assert!(friend.joinable_place().is_some(), "{status:?}");
        }
    }

    #[test]
    fn whoever_vrx_lost_sight_of_does_not_hide() {
        let open = Access::Tier(AccessTier::Public);
        let mut one = friend(Presence::InGame, Some(UserStatus::Online), open);
        let before = one.clone();
        one.lose();
        assert_eq!(one.whereabouts(), Whereabouts::Nowhere);
        // Something else about them says as little.
        let mut newer = before.clone();
        newer.stay_as(&one);
        assert_eq!(newer.whereabouts(), Whereabouts::Nowhere);
        one.move_to(None);
        assert_eq!(one.whereabouts(), Whereabouts::Private, "now they do");
        one.stay_as(&before);
        assert_eq!(one.whereabouts(), before.whereabouts());

        // A status that hides says so, wherever they are.
        let mut one = friend(Presence::InGame, Some(UserStatus::AskMe), open);
        one.lose();
        assert_eq!(one.whereabouts(), Whereabouts::Private);
        // And whoever comes into the game later is not lost.
        let mut one = friend(Presence::Offline, Some(UserStatus::Online), open);
        one.lose();
        one.presence = Presence::InGame;
        assert_eq!(one.whereabouts(), Whereabouts::Private);
    }

    #[test]
    fn a_status_vrx_does_not_know_may_be_one_that_hides() {
        for &platform in Platform::ALL {
            let mut friend = friend(Presence::InGame, None, Access::Tier(AccessTier::Public));
            friend.platform = platform;
            assert_eq!(friend.joinable_place().is_none(), platform.lets_hide());
        }
    }

    #[test]
    fn the_same_number_in_another_world_is_another_room() {
        let in_world = |world: &str, instance: &str| Place {
            world_id: world.into(),
            world: String::new(),
            instance_id: instance.into(),
            access: AccessTier::Public.on(Platform::ALL[0]),
        };
        let here = in_world("harbor", "1");
        assert!(here.is_same_room(&in_world("harbor", "1")));
        assert!(here.is_same_room(&in_world("", "1")), "not known yet");
        assert!(!here.is_same_room(&in_world("garden", "1")));
        assert!(!here.is_same_room(&in_world("harbor", "2")));
        for &platform in &Platform::ALL[1..] {
            let mut there = in_world("harbor", "1");
            there.access.platform = platform;
            assert!(!here.is_same_room(&there));
        }
    }

    #[test]
    fn a_place_left_over_from_before_is_not_shown() {
        for presence in [Presence::Active, Presence::Offline] {
            let friend = friend(presence, None, Access::Tier(AccessTier::Public));
            assert_eq!(friend.whereabouts(), Whereabouts::Nowhere, "{presence:?}");
            assert_eq!(friend.joinable_place(), None, "{presence:?}");
        }
    }

    #[test]
    fn a_local_instance_is_shown_but_nobody_can_join_it() {
        let online = Some(UserStatus::Online);
        let friend = friend(Presence::InGame, online, Access::OfflineInstance);
        assert!(matches!(friend.whereabouts(), Whereabouts::At(_)));
        assert_eq!(friend.joinable_place(), None);
    }

    #[test]
    fn a_linked_person_is_as_around_as_their_most_present_account() {
        let accounts = Platform::ALL.iter().rev().enumerate().map(|(index, one)| {
            let presence = if index == 0 {
                Presence::InGame
            } else {
                Presence::Offline
            };
            Friend::new(*one, "id".into(), format!("Name {index}"), presence)
        });
        let person = Person::new(accounts.collect()).unwrap();
        assert_eq!(person.signal(), Signal::Online);
        assert_eq!(person.accounts()[0].platform, Platform::ALL[0]);
        assert!(person.is_linked() && person.is_online() && person.is_in_game());
        assert!(person.is_called("name 1") && !person.is_called("nobody"));
        assert!(person.is_called(" ") && person.name_with("").is_none());
        // Whoever is found by another of their names shows which.
        let person = person.called(Some("Taro タロウ".into()));
        assert_eq!(person.name_with("たろう"), Some("Taro タロウ"));
        assert_eq!(person.name_with("name 1"), Some("Name 1"));
        assert_eq!(Person::new(Vec::new()), None);
    }
}
