//! Raw values VRChat sends or expects. Unofficial, so they can change.

pub const API_BASE: &str = "https://api.vrchat.cloud/api/1";
/// The two parts of [`API_BASE`]. Some pictures are there too.
pub const API_HOST: &str = "api.vrchat.cloud";
pub const API_PATH: &str = "/api/1";
/// Pictures there are below one of these.
pub const PICTURE_PATHS: &[&str] = &["/image/", "/file/"];
/// Where the other pictures are. These want no sign-in.
pub const PICTURE_HOSTS: &[&str] = &["files.vrchat.cloud", "assets.vrchat.com"];
/// Live events. The token goes in `?authToken=`.
pub const PIPELINE_URL: &str = "wss://pipeline.vrchat.cloud/";

/// Signs in, and says who is signed in.
pub const CURRENT_USER: &str = "/auth/user";
/// Where a sign-in code goes: from an authenticator app, or from an email.
pub const APP_CODE: &str = "/auth/twofactorauth/totp/verify";
pub const EMAIL_CODE: &str = "/auth/twofactorauth/emailotp/verify";
/// Says a code was sent by email. Every other kind is from an app.
pub const NEEDS_EMAIL_CODE: &str = "emailOtp";

/// Gives the token for [`PIPELINE_URL`].
pub const LIVE_TOKEN: &str = "/auth";
/// The list of friends, page by page.
pub const FRIENDS: &str = "/auth/user/friends";
/// Friend requests are answered below this, with one of [`answer`].
pub const NOTIFICATIONS: &str = "/auth/user/notifications";
/// Below this are a user, their groups and the avatar they wear.
pub const USERS: &str = "/users";
/// Below this is a user again, only to ask them to be a friend.
pub const USER: &str = "/user";
pub const FRIEND_REQUEST: &str = "/friendRequest";
/// Below this is what a user says about themselves. `?asSelf=true` says all of it.
pub const PROFILE: &str = "/profile";
/// Takes what the user notes about somebody.
pub const NOTES: &str = "/userNotes";
/// How many favorites fit in, and what the user called the groups.
pub const FAVORITE_LIMITS: &str = "/auth/user/favoritelimits";
pub const FAVORITE_GROUPS: &str = "/favorite/groups?n=50&offset=0";
/// Below this is a favorite, to take it out.
pub const FAVORITES: &str = "/favorites";
/// A hundred of them, from the number that comes after it.
pub const FAVORITE_FRIENDS: &str = "/favorites?type=friend&n=100&offset=";
pub const FAVORITE_WORLDS: &str = "/worlds/favorites?n=100&offset=";
/// Everything the user did against others, such as blocking them.
pub const MODERATIONS: &str = "/auth/user/playermoderations";
/// Takes one of those back.
pub const UNMODERATE: &str = "/auth/user/unplayermoderate";
/// The words to look for come after these two.
pub const SEARCH_USERS: &str = "/users?n=10&search=";
pub const SEARCH_WORLDS: &str = "/worlds?sort=relevance&tag=system_approved&n=10&search=";
/// Below this are a world, its rating by the user, and its instances below that.
pub const WORLDS: &str = "/worlds";
pub const RATING: &str = "/rating";
/// The public worlds of the user whose id comes after it.
pub const WORLDS_OF: &str =
    "/worlds?releaseStatus=public&sort=updated&order=descending&n=24&userId=";
pub const POPULAR_WORLDS: &str = "/worlds/active?n=12";
pub const NEW_WORLDS: &str =
    "/worlds?sort=publicationDate&order=descending&tag=system_approved&n=12";
pub const UPDATED_WORLDS: &str = "/worlds?sort=updated&order=descending&tag=system_approved&n=12";
/// What the kinds and moods of instances are called.
pub const INSTANCE_OPTIONS: &str = "/instanceOptions";
/// How many people are playing.
pub const VISITS: &str = "/visits";
/// Below this is a group.
pub const GROUPS: &str = "/groups";
/// Below this is an avatar.
pub const AVATARS: &str = "/avatars";
/// The user's own avatars, a hundred from the number that comes after it.
pub const OWN_AVATARS: &str =
    "/avatars?user=me&releaseStatus=all&sort=updated&order=descending&n=100&offset=";
/// An instance comes after this.
pub const INVITE_ME: &str = "/invite/myself/to";
/// Opens the game in the instance that comes after it.
pub const LAUNCH_LINK: &str = "vrchat://launch?ref=vrchat.com&id=";
/// Where the website has a page for a person, a world and an instance.
pub const SITE: &str = "https://vrchat.com/home";

/// How to answer a friend request.
pub mod answer {
    pub const ACCEPT: &str = "accept";
    /// VRChat has no other way to decline one.
    pub const HIDE: &str = "hide";
}

/// The `type` of a moderation: the user blocks somebody.
pub const BLOCK: &str = "block";

/// The `value` of a rating. Without one it is `null`.
pub mod rating {
    pub const LIKE: &str = "like";
    pub const DISLIKE: &str = "dislike";
}

/// The `type` of a favorite and of a group.
pub mod favorite {
    pub const FRIEND: &str = "friend";
    pub const WORLD: &str = "world";
    /// More room for worlds, which only some accounts have.
    pub const MORE_WORLDS: &str = "vrcPlusWorld";
}

/// The cookies that keep someone signed in.
pub mod cookie {
    pub const SESSION: &str = "auth";
    pub const SECOND_FACTOR: &str = "twoFactorAuth";
}

/// What a user's id starts with. Very old accounts have a short one without it.
pub const USER_ID_PREFIX: &str = "usr_";
/// Every real world id starts with this. Placeholders such as `traveling` and
/// `private` do not.
pub const WORLD_ID_PREFIX: &str = "wrld_";
pub const GROUP_ID_PREFIX: &str = "grp_";
pub const AVATAR_ID_PREFIX: &str = "avtr_";
pub const FAVORITE_ID_PREFIX: &str = "fvrt_";
/// What stands where an instance's name would be when there is none.
pub const NO_INSTANCE: &[&str] = &["offline", "private", "traveling"];

/// The `~name(value)` tags at the end of an instance id.
pub mod tag {
    pub const REGION: &str = "region";
    /// Friends+, despite the name.
    pub const HIDDEN: &str = "hidden";
    pub const FRIENDS: &str = "friends";
    /// Invite, or Invite+ when [`CAN_REQUEST_INVITE`] is also there.
    pub const PRIVATE: &str = "private";
    pub const CAN_REQUEST_INVITE: &str = "canRequestInvite";
    pub const GROUP: &str = "group";
    pub const GROUP_ACCESS_TYPE: &str = "groupAccessType";
    /// Only for adults, unless it says [`NOT_GATED`].
    pub const AGE_GATE: &str = "ageGate";
    pub const GATED: &str = "true";
    pub const NOT_GATED: &str = "false";
    /// Makes the id hard to guess.
    pub const NONCE: &str = "nonce";
}

/// Values of [`tag::REGION`].
pub const REGIONS: &[&str] = &["us", "use", "usw", "eu", "jp"];

/// An instance's `type` field.
pub mod instance_type {
    pub const PUBLIC: &str = "public";
    /// [`group_access`] says for whom.
    pub const GROUP: &str = "group";
}

/// Values of [`tag::GROUP_ACCESS_TYPE`].
pub mod group_access {
    pub const PUBLIC: &str = "public";
    pub const PLUS: &str = "plus";
}

/// A friend's `status` field.
pub mod status {
    pub const JOIN_ME: &str = "join me";
    /// Means Online, not "active on the website".
    pub const ACTIVE: &str = "active";
    pub const ASK_ME: &str = "ask me";
    pub const BUSY: &str = "busy";
    pub const OFFLINE: &str = "offline";
}

/// Where a user is, as the arrays of ids under [`CURRENT_USER`] say it.
pub mod bucket {
    /// In a world.
    pub const ONLINE: &str = "onlineFriends";
    /// On the website or the phone app.
    pub const ACTIVE: &str = "activeFriends";
    pub const OFFLINE: &str = "offlineFriends";
}

/// The same as a user's `state` field.
pub mod state {
    pub const ONLINE: &str = "online";
    pub const OFFLINE: &str = "offline";
}

/// The `tags` that say how far VRChat trusts somebody. Each is one step below
/// what its name says.
pub mod trust {
    pub const NEW_USER: &str = "system_trust_basic";
    pub const USER: &str = "system_trust_known";
    pub const KNOWN_USER: &str = "system_trust_trusted";
    pub const TRUSTED_USER: &str = "system_trust_veteran";
    pub const NUISANCE: &[&str] = &["system_troll", "system_probable_troll"];
}

/// What the tags of a world start with that its creator chose.
pub const AUTHOR_TAG_PREFIX: &str = "author_tag_";

/// An avatar's `releaseStatus` field.
pub mod release {
    pub const PUBLIC: &str = "public";
    pub const PRIVATE: &str = "private";
}

/// The `type` of a live message.
pub mod event {
    pub const FRIEND_ONLINE: &str = "friend-online";
    pub const FRIEND_LOCATION: &str = "friend-location";
    pub const FRIEND_ACTIVE: &str = "friend-active";
    pub const FRIEND_OFFLINE: &str = "friend-offline";
    pub const FRIEND_UPDATE: &str = "friend-update";
    pub const FRIEND_ADD: &str = "friend-add";
    pub const FRIEND_DELETE: &str = "friend-delete";
    /// The user changed something about themselves.
    pub const USER_UPDATE: &str = "user-update";
    pub const NOTIFICATION: &str = "notification";
    pub const HIDE_NOTIFICATION: &str = "hide-notification";
    pub const RESPONSE_NOTIFICATION: &str = "response-notification";
    pub const CLEAR_NOTIFICATION: &str = "clear-notification";
}

/// The `type` of a notification.
pub mod notification {
    pub const FRIEND_REQUEST: &str = "friendRequest";
    pub const INVITE: &str = "invite";
    /// Somebody asks for an invite.
    pub const REQUEST_INVITE: &str = "requestInvite";
}

/// The log file that the game writes on this computer.
pub mod log {
    /// Its folder, from the user's own one.
    pub const ON_WINDOWS: &[&str] = &["AppData/LocalLow/VRChat/VRChat"];
    /// Where Steam keeps what a Windows game saves.
    pub const ON_LINUX: &[&str] = &[
        ".local/share/Steam/steamapps/compatdata/438100/pfx/drive_c/users/steamuser/AppData/LocalLow/VRChat/VRChat",
        ".steam/steam/steamapps/compatdata/438100/pfx/drive_c/users/steamuser/AppData/LocalLow/VRChat/VRChat",
        ".var/app/com.valvesoftware.Steam/.local/share/Steam/steamapps/compatdata/438100/pfx/drive_c/users/steamuser/AppData/LocalLow/VRChat/VRChat",
    ];
    pub const FILE_PREFIX: &str = "output_log_";
    pub const FILE_SUFFIX: &str = ".txt";

    /// A line begins with a time like `2026.12.24 21:05:09`.
    pub const TIME: &str = "%Y.%m.%d %H:%M:%S";
    pub const TIME_LENGTH: usize = 19;
    /// Where the message begins in every line.
    pub const MESSAGE_AT: usize = 34;
    pub const BEHAVIOUR: &str = "[Behaviour] ";
    /// Since late in 2026, who signed in is on a line that begins with this. Then come some
    /// other letters each time, and a word that the game does not always spell the same.
    pub const AUTHENTICATION: &str = "[Authentication";
    /// Somebody's name and id come after these.
    pub const CHECKED: &str = " post login checks for ";
    /// The older way to say it, at first with [`BEHAVIOUR`] before it and later without.
    pub const SIGNED_IN: &str = "User Authenticated: ";
    pub const JOINED: &str = "OnPlayerJoined ";
    pub const LEFT: &str = "OnPlayerLeft ";
    /// The name of a world, then a line with the id of the room in it.
    pub const WORLD: &str = "Entering Room: ";
    pub const ROOM: &str = "Joining ";
    pub const LEFT_ROOM: &str = "OnLeftRoom";
    /// The game closes.
    pub const QUIT: &str = "VRCApplication: HandleApplicationQuit";
}

/// The app that most people keep a history of VRChat with.
pub mod vrcx {
    pub const NAME: &str = "VRCX";
    /// Its history, from where this computer keeps what apps save.
    pub const FILE: &str = "VRCX/VRCX.sqlite3";
    /// In the same file, what keeps the user signed in: a list, as JSON in Base64.
    pub const COOKIES: &str = "SELECT value FROM cookies WHERE key = 'default'";
    /// Whom the ones for VRChat are for.
    pub const DOMAINS: [&str; 2] = ["vrchat.cloud", "api.vrchat.cloud"];
}
