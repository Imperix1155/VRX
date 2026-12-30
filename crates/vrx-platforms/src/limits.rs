//! How gently VRX talks to the platforms. The same limits apply to all of them.
//!
//! These protect people's accounts. The aim is to ask for no more than the gentlest of
//! VRX 1, VRCX and CVRX. In a few places VRX does as VRX 1 did instead:
//! `docs/REQUESTS.md` compares them all and names those. Raising a limit needs the
//! owner's approval.

use std::time::Duration;

/// Shortest gap between two requests to one platform.
pub const REQUEST_SPACING: Duration = Duration::from_secs(1);
/// The most that is added to a wait at random, as a share of it, so that many
/// VRXs do not ask in step.
pub const JITTER: f64 = 0.1;
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
/// How many requests to one platform wait for their answer at most. A slow
/// platform gets no more until it answers.
pub const REQUESTS_AT_ONCE: usize = 4;

/// How long VRX asks nothing after a platform said "too many requests" without
/// saying for how long. It doubles from the first to the longest.
pub const COOLDOWN_FIRST: Duration = Duration::from_secs(1);
pub const COOLDOWN_LONGEST: Duration = Duration::from_secs(30);

/// After this many failures in a row, VRX leaves a platform alone for a while.
/// Signing in and asking whether a sign-in works go through anyway.
/// Pictures do not count: they can fail while everything else works, and the other way
/// round.
pub const FAILURES_IN_A_ROW: u32 = 3;
pub const PAUSE_AFTER_FAILURES: Duration = Duration::from_secs(60);
/// How soon work that nobody wants anymore notices it.
pub const STOP_IS_SEEN_AFTER: Duration = Duration::from_secs(1);

/// Most bytes VRX reads of one answer. An account with [`MAX_FRIENDS`] friends
/// needs under one million.
pub const LARGEST_ANSWER: u64 = 8 * 1024 * 1024;

/// Reconnect waits double from the first to the longest, plus a random extra.
pub const RECONNECT_FIRST_WAIT: Duration = Duration::from_secs(5);
pub const RECONNECT_LONGEST_WAIT: Duration = Duration::from_secs(60);

/// A live connection that lasted this long worked, so the waits start over.
pub const CONNECTION_WORKED_AFTER: Duration = Duration::from_secs(60);
/// Every new connection is a reason to read the list of friends again. When the last
/// one ended sooner than this, the wait between two such reads doubles, from
/// [`REFRESH_AGAIN_AFTER`] to [`FRIENDS_AGAIN_AFTER`].
pub const CONNECTION_IS_STEADY_AFTER: Duration = Duration::from_secs(60 * 60);
/// When nothing comes, the system asks this often whether the other side is still
/// there. The platform does not see it.
pub const KEEP_ALIVE: Duration = Duration::from_secs(30);
/// Without an answer it asks again after this long, and so many times in all. Then the
/// connection is over. By itself, Linux would go on for eleven minutes.
pub const KEEP_ALIVE_AGAIN_AFTER: Duration = Duration::from_secs(10);
pub const KEEP_ALIVE_TRIES: u32 = 3;

/// How often VRX reads the whole list of friends again, in case a live message
/// got lost. VRCX does it as often.
pub const FRIENDS_AGAIN_AFTER: Duration = Duration::from_secs(60 * 60);
/// How many times VRX reads that list at most within any hour by itself, whatever the
/// reasons are. Each read counts, also one the user pressed for, unless the platform
/// did not answer at all.
pub const LISTS_AN_HOUR: usize = 4;
/// How long VRX waits before it reads the list of friends once more when a part of
/// it did not come.
pub const REST_OF_FRIENDS_AFTER: Duration = Duration::from_secs(5 * 60);
/// The shortest wait before the user can ask for the same thing again. When
/// something did not work, VRX waits as long before it asks by itself, and twice as
/// long each time after that, up to [`RETRY_LONGEST_WAIT`].
pub const REFRESH_AGAIN_AFTER: Duration = Duration::from_secs(60);
pub const RETRY_LONGEST_WAIT: Duration = Duration::from_secs(10 * 60);
/// How long VRX does not ask again for what a platform said no to, even if the user
/// presses for it. It would say the same.
pub const REFUSED_AGAIN_AFTER: Duration = Duration::from_secs(15 * 60);
/// How old lists, groups, avatars and player counts are when VRX asks again. It
/// does that when the user opens the page they are on, never because time passes.
pub const LISTS_CACHE: Duration = Duration::from_secs(5 * 60);
/// How long a friend's details are open before VRX asks for their profile, so that
/// going through the list asks nothing.
pub const PROFILE_AFTER: Duration = Duration::from_secs(1);
/// How many worlds, lists of worlds and instances the user looks at on one platform
/// within any minute. More of them wait.
pub const LOOKS_A_MINUTE: usize = 20;
/// The same for the worlds that friends are in, whose names VRX looks up by itself.
/// They count on their own, so that the user never waits for them.
pub const LOOK_UPS_A_MINUTE: usize = 20;
/// The shortest wait between two searches.
pub const SEARCH_SPACING: Duration = Duration::from_secs(2);
/// How many changes the user made wait for one platform at most, with the one that is on
/// its way. More are not sent, and VRX says so.
pub const CHANGES_AT_ONCE: usize = 5;
/// The shortest wait after the user changed their avatar. It begins when the platform
/// answered, however that went, as after every other change.
pub const WEAR_SPACING: Duration = Duration::from_secs(5);
/// The shortest wait after a friend request, or after an answer to one.
pub const ANSWER_SPACING: Duration = Duration::from_secs(2);
/// The shortest wait after unfriending, blocking or unblocking somebody.
pub const PART_SPACING: Duration = Duration::from_secs(3);
/// The shortest wait after the user chose another home world, and after they changed
/// their own profile.
pub const HOME_SPACING: Duration = Duration::from_secs(5);
pub const PROFILE_SPACING: Duration = Duration::from_secs(5);
/// The shortest wait after the user rated a world.
pub const RATING_SPACING: Duration = Duration::from_secs(1);
/// The shortest wait after a note was saved on the account, and after a favorite changed
/// in the game.
pub const NOTE_SPACING: Duration = Duration::from_secs(2);
pub const FAVORITE_SPACING: Duration = Duration::from_secs(2);
/// The shortest wait after the user had themselves invited somewhere.
pub const INVITE_SPACING: Duration = Duration::from_secs(3);
/// How many passwords and how many codes one platform gets within any minute, and how
/// often the user can have a sign-in checked in that time. More are not sent, and VRX
/// says so.
pub const SIGN_INS_A_MINUTE: usize = 6;
pub const CODES_A_MINUTE: usize = 10;
/// How many worlds a platform is asked for at a time, so the most that a list can
/// show with one platform on.
pub const WORLDS_LISTED: usize = 12;
/// How many worlds and how many groups of somebody VRX shows.
pub const OF_A_PERSON: usize = 24;
/// How old the user's own profile is when VRX reads it again before they change it.
pub const MY_PROFILE_CACHE: Duration = Duration::from_secs(30);
/// How long VRX asks nothing about the user's favorites after that did not work. Once
/// they are here, only Refresh asks again until the user signs in the next time.
pub const FAVORITES_AFTER_TROUBLE: Duration = Duration::from_secs(5 * 60);
/// How many groups of favorites of one kind VRX reads, how many friends in them, and how
/// many worlds.
pub const FAVORITE_GROUPS: usize = 20;
pub const FAVORITE_FRIENDS: usize = 1000;
pub const FAVORITE_WORLDS: usize = 400;
/// How often VRX asks for more of the favorite worlds, at most, and how often for more of
/// one group where each is asked for by itself.
pub const FAVORITE_WORLD_PAGES: usize = 20;
pub const FAVORITE_GROUP_PAGES: usize = 8;
/// How long a world is open before VRX asks how the user rated it, as with
/// [`PROFILE_AFTER`].
pub const RATING_AFTER: Duration = Duration::from_secs(1);
/// How many of a world's instances VRX asks about when its details open.
pub const ROOMS_ASKED: usize = 6;

/// Most bytes of a picture, and how many load at once from the hosts a platform
/// keeps its pictures on. Those only hand out files, so pictures take no turns
/// between the requests to the platform itself, as in VRX 1. Those that the
/// platform hands out itself do, one at a time.
pub const LARGEST_PICTURE: u64 = 3 * 1024 * 1024;
pub const PICTURES_AT_ONCE: usize = 4;
/// How long a picture stays on this computer.
pub const PICTURE_CACHE: Duration = Duration::from_secs(14 * 24 * 60 * 60);

/// How long a world's name and picture stay fresh, and those of a room's group.
pub const WORLD_CACHE: Duration = Duration::from_secs(24 * 60 * 60);
/// How old an instance's details are when VRX asks again, as with [`LISTS_CACHE`].
pub const INSTANCE_CACHE: Duration = Duration::from_secs(5 * 60);

/// Most friends VRX reads for one account.
pub const MAX_FRIENDS: usize = 5000;
