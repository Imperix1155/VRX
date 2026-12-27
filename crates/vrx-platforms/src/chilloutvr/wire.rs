//! Raw values ChilloutVR sends or expects. Unofficial, so they can change.

pub const API_BASE: &str = "https://api.abinteractive.net/1";
/// Lists of worlds, and what is in them. The paths begin with a version, because
/// there are two.
pub const EXPLORE_BASE: &str = "https://api.chilloutvr.net";
/// Live events. Sign-in goes in the connection's headers.
pub const SOCKET_URL: &str = "wss://api.chilloutvr.net/1/users/ws";
/// What every request carries, as the game sends it.
pub const HEADERS: &[(&str, &str)] = &[
    ("Platform", "pc_standalone"),
    ("CompatibleVersions", "0,1,2"),
    ("MatureContentDlc", "false"),
];

/// Signs in, and checks a saved sign-in.
pub const SIGN_IN: &str = "/users/auth";
/// The `AuthType` of a sign-in: with the key of an earlier one, or with a password.
pub mod auth_type {
    pub const KEY: u8 = 1;
    pub const PASSWORD: u8 = 2;
}

pub const FRIENDS: &str = "/friends";
pub const GROUPS: &str = "/groups";
/// These go on with an id, or with what to search for.
pub const USERS: &str = "/users";
pub const INSTANCES: &str = "/instances";
pub const AVATARS: &str = "/avatars";
pub const SEARCH: &str = "/search";
/// Goes behind a user's id and takes what the user notes about them.
pub const NOTE: &str = "/note";
/// The groups of favorites, which ChilloutVR calls categories.
pub const CATEGORIES: &str = "/categories";
/// Takes all the categories that something is in, of one of these types.
pub const ASSIGN: &str = "/categories/assign";
pub mod category_type {
    pub const FRIENDS: &str = "Friends";
    pub const WORLDS: &str = "Worlds";
}
/// What the ids of the user's own categories start with.
pub mod category_prefix {
    pub const FRIENDS: &str = "friends_";
    pub const WORLDS: &str = "worlds_";
}
/// These start the same, but ChilloutVR fills them by itself.
pub const NO_OWN_CATEGORIES: &[&str] = &["friends_online", "friends_offline"];
/// Goes behind an avatar's id and puts it on, although it is a `GET`.
pub const WEAR: &str = "/switchAvatar";
/// Goes behind a world's id and makes it the user's home, also with a `GET`.
pub const WORLDS: &str = "/worlds";
pub const SET_HOME: &str = "/sethome";
/// Takes what the user says about themselves, each field as a form of its own.
pub const MYSELF: &str = "/users/self";
pub mod my_field {
    pub const ABOUT: &str = "ProfileBio";
    pub const PRONOUNS: &str = "ProfilePronouns";
}

/// At [`EXPLORE_BASE`]. The first two go on with an id.
pub const EXPLORE_WORLDS: &str = "/1/worlds";
pub const EXPLORE_INSTANCES: &str = "/1/instances";
pub const PLAYERS: &str = "/1/public/userstats";
/// The lists of worlds, also there.
pub mod world_list {
    pub const POPULAR: &str = "/2/worlds/list/wrldactive?page=0&sort=Default&direction=Ascending";
    pub const NEW: &str = "/2/worlds/list/wrldnew?page=0&sort=Default&direction=Ascending";
    pub const UPDATED: &str =
        "/2/worlds/list/wrldrecentlyupdated?page=0&sort=Default&direction=Ascending";
}

/// One of the user's own categories comes after this, then a page, then the order.
pub const WORLDS_IN: &str = "/2/worlds/list/";
pub const IN_ORDER: &str = "&sort=Default&direction=Ascending";

/// The `type` of something a search found. It also finds avatars and props.
pub mod found {
    pub const PERSON: &str = "user";
    pub const WORLD: &str = "world";
}

/// The category of avatars the user uploaded.
pub const OWN_AVATARS: &str = "avtrmine";
/// The name of the badge of someone who shows none.
pub const NO_BADGE: &str = "No badge featured";
/// The end of a group's banner when it has none. There is no such picture.
pub const NO_BANNER: &str =
    "/groups/00000000-0000-0000-0000-000000000000/banners/00000000-0000-0000-0000-000000000000.png";

/// Where pictures come from.
pub const PICTURE_HOSTS: &[&str] = &[
    "files.chilloutvr.net",
    "files.abidata.io",
    "files.abinteractive.net",
];

/// Opens the game in an instance.
pub const JOIN_LINK: &str = "chilloutvr://instance/join";
/// Shows a person, a world or an instance in the game. No website does.
pub const DETAILS_LINK: &str = "chilloutvr://details";

/// The `ResponseType` of a live message: what it is about. Others are popups and
/// settings.
pub mod response_type {
    /// Everyone who is online, right after connecting. Later only who changed.
    pub const ONLINE_FRIENDS: i64 = 10;
    pub const FRIEND_LIST_UPDATED: i64 = 11;
    pub const INVITES: i64 = 15;
    pub const REQUEST_INVITES: i64 = 20;
    pub const FRIEND_REQUESTS: i64 = 25;
}

/// The `RequestType` of what VRX sends over the live connection.
pub mod request_type {
    pub const ADD_FRIEND: u8 = 5;
    pub const ACCEPT_FRIEND: u8 = 6;
    pub const DECLINE_FRIEND: u8 = 7;
    pub const UNFRIEND: u8 = 8;
    pub const BLOCK: u8 = 30;
    pub const UNBLOCK: u8 = 31;
}

/// `InstancePrivacy`, as the live connection sends it.
pub mod privacy_code {
    pub const PUBLIC: i64 = 0;
    pub const FRIENDS_OF_FRIENDS: i64 = 1;
    pub const FRIENDS: i64 = 2;
    pub const GROUP: i64 = 3;
    pub const EVERYONE_CAN_INVITE: i64 = 4;
    pub const OWNER_MUST_INVITE: i64 = 5;
    pub const GROUPS_PLUS: i64 = 6;
    pub const GROUP_PUBLIC: i64 = 7;
}

/// The same setting as web requests send it, lowercased with everything but
/// letters and digits removed.
pub mod privacy_name {
    pub const PUBLIC: &str = "public";
    pub const FRIENDS_OF_FRIENDS: &str = "friendsoffriends";
    pub const FRIENDS: &str = "friends";
    pub const GROUP: &str = "group";
    pub const GROUPS_ONLY: &str = "groupsonly";
    pub const EVERYONE_CAN_INVITE: &str = "everyonecaninvite";
    pub const OWNER_MUST_INVITE: &str = "ownermustinvite";
    pub const GROUP_PLUS: &str = "groupplus";
    pub const GROUPS_PLUS: &str = "groupsplus";
    pub const GROUP_PUBLIC: &str = "grouppublic";
    pub const GROUPS_PUBLIC: &str = "groupspublic";
}

/// How the game keeps a sign-in, to open without asking for the password.
pub mod sign_in_file {
    pub const NAME: &str = "ChilloutVR";
    /// The program, without its ending.
    pub const PROGRAM: &str = "ChilloutVR";
    /// Where Steam puts the game, and where it says which other places it uses.
    pub const GAME: &str = "steamapps/common/ChilloutVR";
    pub const LIBRARIES: &str = "steamapps/libraryfolders.vdf";
    /// The folder in the game's that has the files, and how their names begin and end.
    pub const DATA: &str = "ChilloutVR_Data";
    pub const BEGINS: &str = "autologin";
    pub const ENDS: &str = ".profile";
    pub const ROOT: &str = "LoginProfile";
    pub const USERNAME: &str = "Username";
    pub const KEY: &str = "AccessKey";
}

/// The app that others use for ChilloutVR.
pub mod cvrx {
    /// What the user knows it as.
    pub const NAME: &str = "CVRX";
    /// What it keeps, from where this computer keeps what apps save.
    pub const FOLDER: &str = "CVRX/CVRConfigs";
    pub const CONFIG: &str = "config.json";
    pub const KEYS: &str = "credentials.json";
    pub const VERSION: u32 = 1;
}
