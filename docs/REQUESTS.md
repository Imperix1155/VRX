# What VRX asks, and how often

The owner's rule: VRX asks a platform for no more than the gentlest of VRX 1, VRCX and CVRX.
People's accounts depend on that. This document says what VRX sends, how often at most, and how the
others do it. VRX does not keep the rule everywhere:
[the exceptions](#where-vrx-is-not-the-gentlest).

- Most limits are in [`limits.rs`](../crates/vrx-platforms/src/limits.rs). Names in capitals below
  are from there, unless a file stands beside them. The same limits hold for both platforms.
- Raising a limit needs the owner's approval. A new kind of request gets a row here.
- What is in an answer and how VRX reads it: [PLATFORMS.md](PLATFORMS.md). What leaves the
  computer, for users: [PRIVACY.md](PRIVACY.md).

## Limits for everything

Each platform has one queue ([`gate.rs`](../crates/vrx-platforms/src/gate.rs)). Every request to it
takes a turn there, also opening the live connection, and so does everything VRX says over that
connection. Only pictures from the platform's file hosts [go beside it](#pictures).

| Rule | Limit |
| --- | --- |
| Between two requests to one platform | 1 s, plus up to 10% (`REQUEST_SPACING`, `JITTER`) |
| Requests that wait for an answer | 4 (`REQUESTS_AT_ONCE`) |
| Longest wait for an answer | 15 s (`REQUEST_TIMEOUT`) |
| Changes the user makes | One at a time. The next of the same kind waits [a few seconds](#what-the-user-presses) |
| Changes in the queue | 5 (`CHANGES_AT_ONCE`). More are not sent, and VRX says so |

What the user waits for goes first. What nobody needs anymore leaves the queue before it is sent.
Reconnecting, the hourly list and pauses also get up to 10% longer at random, so that many copies of
VRX do not ask in step.

### After an error

| What happened | What VRX does |
| --- | --- |
| "Too many requests" | Nothing goes to that platform for as long as it asks. Without a time: 1 s, then doubling up to 30 s (`COOLDOWN_FIRST`, `COOLDOWN_LONGEST`) |
| The platform is broken and says for how long | Nothing goes to it for that long, either |
| 3 failures in a row: no answer, only a part of one, or the platform is broken | 60 s of rest (`FAILURES_IN_A_ROW`, `PAUSE_AFTER_FAILURES`). Only signing in, checking a sign-in and the live connection go through |
| No answer to something on screen | Asks again after 1, 2, 4, 8 and then every 10 minutes, while it stays on screen (`REFRESH_AGAIN_AFTER`, `RETRY_LONGEST_WAIT`) |
| The platform is broken, or wants a pause | The same waits, but only when it comes on screen again |
| An answer VRX cannot read | Asks again after 5 minutes, or 30 s for the user's own profile, but only when it comes on screen again |
| The platform says no | Not again for 15 minutes, also when the user presses (`REFUSED_AGAIN_AFTER`) |
| "You are not signed in" | Checks the sign-in, at most once in 5 minutes (`DOUBT_AGAIN_AFTER` in [`link.rs`](../crates/vrx-app/src/link.rs)) |
| A change without a clear answer | Never sent again. VRX says that it does not know, and looks when that comes on screen the next time |

A platform can also say until when, instead of for how long. That goes by its own clock, as this
answer or an earlier one gives it, because the computer's may be wrong.

**Refresh** and **Try again** do not wait as long. They ask again
[after 60 s](#what-vrx-asks-because-it-is-on-screen), except after a no.

When a live connection that was steady comes back, VRX asks at once for what failed on screen. The
queue itself never repeats anything.

## What VRX asks by itself

| What | When | How often at most | VRChat | ChilloutVR |
| --- | --- | --- | --- | --- |
| Check of the saved sign-in | VRX opens, or the platform is turned on | Once. If the platform cannot be reached, once a minute, and when the user presses **Retry** or **Try again**, then at most 6 times a minute (`SIGN_INS_A_MINUTE`) | `GET /auth/user` | `POST /users/auth` |
| Live connection | Somebody is signed in | One at a time. It stays open | `GET /auth`, then the connection | The connection |
| Friends list | A new live connection, a first one that fails, a sign that the list changed, and once an hour (`FRIENDS_AGAIN_AFTER`) | 4 an hour by itself (`LISTS_AN_HOUR`). One more for a friend request that the user accepted | `GET /auth/user`, then `GET /auth/user/friends`: 100 at a time, first who is online, then who is not | `GET /friends`, once for all |
| Name of the place a friend is in | VRX does not know it | 20 a minute (`LOOK_UPS_A_MINUTE`), one after the other | `GET /worlds/{id}`, kept for 24 hours (`WORLD_CACHE`) | `GET /instances/{id}` |

**Sign-in.** While VRX is in the background, the check each minute goes on only when there was no
answer at all. A press sends a check at once, but only one at a time. After 6 presses within a minute,
VRX sends nothing and asks the user to wait a little. If a platform refuses the live connection, VRX
checks the sign-in at once. If that brings no clear answer, it tries twice more, 5 and 10 minutes
later (`DOUBTS_MOST` in `link.rs`), and then not again until the connection worked in between.

**Off and on.** Turning a platform on in Settings is like opening VRX for it: one check, one friends
list, one connection.

**Live connection.** When it ends, VRX waits 5 s, then doubles that up to 60 s
(`RECONNECT_FIRST_WAIT`, `RECONNECT_LONGEST_WAIT`), and goes on until it is back. After one that
lasted a minute, the waits begin at 5 s again. After a refusal or "too many requests" it is 60 s at
once. When the computer wakes up, each connection is closed and opened once. VRX says nothing on
VRChat's connection. On ChilloutVR's it says
[what the user pressed](#what-the-user-presses). If ChilloutVR's first list of who is online cannot
be read, VRX connects again at most twice in a row (`NEW_STARTS` in
[`live.rs`](../crates/vrx-platforms/src/chilloutvr/live.rs)).

**Friends list.** The connection brings what changes. The list is there for what got lost.

- With up to 99 friends online and up to 99 offline, a list on VRChat is 3 requests. Every 100 more
  are one more. VRX stops at 5000 friends (`MAX_FRIENDS`).
- The 4 an hour hold whatever the reasons are. **Refresh** on **Friends** reads the list, too, and so
  does **Try again** beside a notice about friends on any page. That counts, so VRX then reads fewer
  by itself.
- There is one exception. ChilloutVR only says that the list changed, not how. So after the user
  accepts a friend request, VRX may read the list once more, as if they had pressed **Refresh**, but
  not within a minute of the last one.
- The time in which the computer sleeps counts. Whoever opens it four times a day for a few minutes
  gets the list each time.
- A try without any answer does not count. The next one waits
  [as long as for anything else](#after-an-error). Each time the live connection comes back,
  one try goes out without that wait, unless connections keep breaking off.
- When connections keep breaking off before they lasted an hour (`CONNECTION_IS_STEADY_AFTER`), a
  new one is a reason for another list only after 1 minute, then 2, 4 and so on, up to an hour.
- When a part is missing, VRX reads the list once more after 5 minutes (`REST_OF_FRIENDS_AFTER`).
- The hourly list waits while VRX is in the background. **Manual only** turns it off, in
  **Settings**, **Behavior**, **Friends background re-sync**. VRX then still reads the list after a
  new connection, and after a reading that failed or came in part. There is no choice for more than
  once an hour: that would be more than VRCX asks.

**Names of places.** A place without an answer is tried 7 times (`LOOK_UP_TRIES` in `link.rs`): at
once, then after 1, 2, 4, 8, 16 and 32 minutes. After a no, not again until the next sign-in or
start. VRX asks about the room the user is in once, and only if it saves which rooms they were in.

## What VRX asks because it is on screen

VRX asks for something when it comes on screen and what it has is too old. That it gets older while
it is there is no reason. Nothing here is asked while the window is closed, minimized or completely
covered. **Refresh** asks for the same again, once in 60 s for each (`REFRESH_AGAIN_AFTER`).

The columns for the platforms name the requests. "Look" means that it counts toward 20 a minute
(`LOOKS_A_MINUTE`): more have to wait.

| What | Where | Kept for | VRChat | ChilloutVR |
| --- | --- | --- | --- | --- |
| Player counts | Every page, unless **Player counts** is off | 5 min | `GET /visits` | `GET /1/public/userstats` |
| List of worlds | **Dashboard** and **Explore** | 5 min | Look: `GET /worlds/active` or `/worlds`, 12 worlds | Look: `GET /2/worlds/list/{name}`, first page |
| Avatar the user wears | **Dashboard**, **Avatars** | 5 min | `GET /users/{me}/avatar` | `GET /users/{me}` |
| The user's avatars | **Avatars** | 5 min | `GET /avatars`: 100 at a time, up to 500 (`MOST_AVATARS` in `vrchat/belongings.rs`) | `GET /avatars` |
| The user's groups | **Groups** | 5 min | `GET /users/{me}/groups` | `GET /groups` |
| Favorites: groups, and friends in them | **Friends**, details of a friend or world, **Explore** with **Favorites** | Until the next sign-in | `GET /auth/user/favoritelimits`, `/favorite/groups`, `/favorites`: 100 at a time, up to 1000 | `GET /categories` |
| Favorite worlds | **Explore** with **Favorites**, details of a world | Until the next sign-in | Look: `GET /worlds/favorites`, up to 4 | Look: `GET /2/worlds/list/{group}`, up to 8 for a group and 20 in all |
| The last search | **Search** | 5 min | [As when it is pressed](#what-the-user-presses) | The same |
| Profile of a person | Their details, open for 1 s (`PROFILE_AFTER`) | 5 min | `GET /users/{id}` | `GET /users/{id}` |
| Their worlds | The user unfolds them there | 5 min | Look: `GET /worlds`, 24 | Look: `GET /users/{id}/worlds` |
| Their groups | The user unfolds them there | 5 min | `GET /users/{id}/groups` | `GET /users/{id}/groups` |
| Whom the user blocks | The user unfolds **Unfriend or block** there | 5 min | `GET /auth/user/playermoderations` | Nothing: the profile says it |
| A world | Its details | 5 min | Look: `GET /worlds/{id}` | Look: `GET /1/worlds/{id}` |
| A room | Its details, those of a friend in it, and 6 rooms of an open world (`ROOMS_ASKED`) | 5 min | Look: `GET /worlds/{id}/{room}`. Once in 24 hours also `GET /instanceOptions` (`NAMES_CACHE` in `vrchat/rooms.rs`). After a try that brought no names, also a no, not before 60 s (`NAMES_AGAIN_AFTER`), as in VRX 1 | Look: `GET /1/instances/{id}` |
| The group that hosts a room | Details of the room | 24 hours | Look: `GET /groups/{id}` | Nothing: the room says it |
| The user's rating of a world | Its details, open for 1 s (`RATING_AFTER`) | 5 min | Look: `GET /worlds/{id}/rating` | Does not exist |
| An avatar | Its details | Until the next sign-in | Nothing: the list says it | `GET /avatars/{id}` |
| The user's own profile | **Edit profile** | 30 s | `GET /profile/{me}` | `GET /users/{me}` |

- Opening a world is at most 7 looks, the world and 6 rooms, plus the rating on VRChat. **Refresh**
  in it goes on to the next 6 rooms. The first world after a sign-in can bring the favorites, too.
- Reading all favorites is up to 12 requests and 4 looks on VRChat, and 1 request and up to 20 looks
  on ChilloutVR.
- **Hot Instances**, **Activity**, **Inbox** and **Settings** ask for nothing but the player counts.
- Favorites are asked for again only by **Refresh** on **Explore** with **Favorites** open. After
  trouble they wait 5 minutes (`FAVORITES_AFTER_TROUBLE`). **Use my game favorites** turns them off.

## What the user presses

Each press is sent once, for one person, avatar or world. The wait is until the next of the same
kind. For changes it begins with the answer, whatever that is, so a slow platform gets the next one
later. VRX asks before it unfriends, blocks or unblocks somebody, and before it changes the home
world.

| What | Wait after it | VRChat | ChilloutVR |
| --- | --- | --- | --- |
| Search, on each platform that is shown | 2 s (`SEARCH_SPACING`) | `GET /users` and `GET /worlds`, 10 of each | `GET /search/{words}` |
| Friend request, **Accept**, **Decline** | 2 s (`ANSWER_SPACING`) | `POST /user/{id}/friendRequest`, `PUT …/notifications/{id}/accept` or `/hide` | One message on the live connection |
| **Unfriend**, **Block**, **Unblock** | 3 s (`PART_SPACING`) | `DELETE /auth/user/friends/{id}`, `POST …/playermoderations`, `PUT …/unplayermoderate` | One message on the live connection |
| **Wear this avatar** | 5 s (`WEAR_SPACING`) | `PUT /avatars/{id}/select` | `GET /avatars/{id}/switchAvatar` |
| **Set as home world** | 5 s (`HOME_SPACING`) | `PUT /users/{me}` | `GET /worlds/{id}/sethome` |
| **Save** in **Edit profile** | 5 s (`PROFILE_SPACING`) | Only what changed: `PUT /users/{me}`, `PUT /profile/{me}` | Only what changed: `POST /users/self` for each of the 2 fields |
| **Like**, **Dislike** | 1 s (`RATING_SPACING`) | `PUT` or `DELETE /worlds/{id}/rating` | Does not exist |
| A note, with **Save notes to my accounts** on | 2 s (`NOTE_SPACING`) | Reads the profile, then `POST /userNotes` | Reads the profile, then `POST /users/{id}/note` |
| A favorite | 2 s (`FAVORITE_SPACING`) | `POST /favorites` or `DELETE /favorites/{id}` | Reads the friend or world, then `POST /categories/assign` |
| An invite to oneself: the user joins a room, and the open game cannot take the link, or **Send invite** is picked | 3 s (`INVITE_SPACING`) | `POST /invite/myself/to/{world}:{room}` | Does not exist |
| Password, or the sign-in of another program | 6 a minute (`SIGN_INS_A_MINUTE`) | `GET /auth/user` | `POST /users/auth` |
| Code | 10 a minute (`CODES_A_MINUTE`) | `POST /auth/twofactorauth/…/verify`, then a check | Does not exist |

- Passwords and codes over the limit are not sent later. VRX says that there were too many tries.
- Without a live connection, VRX does not keep a message to ChilloutVR for later. It says that it
  did not work.
- A note goes out when the user is done writing, not while they write. One that is the same or too
  long is not sent. Neither is one that would replace a note on the account the user has not seen.
  One that still waits is called off when the user turns **Save notes to my accounts** off, or
  links that friend.
- Joining goes to the game on this computer, not to the platform. The invite is the one exception.
- Signing out tells the platform nothing.

## Pictures

VRX loads the pictures that the last drawing needed, 4 at once for each platform
(`PICTURES_AT_ONCE`), up to 3 MiB each. They stay on the computer for 14 days (`PICTURE_CACHE`).
One that failed waits 60 s, one that does not exist an hour (`AGAIN_AFTER`, `GONE_FOR` in
[`pictures.rs`](../crates/vrx-app/src/pictures.rs)).

Most lie on hosts that only hand out files. They do not go through the platform's queue, and VRX
never sends the sign-in there. "Too many requests", a pause they ask for and failures pause those
hosts the same way. Pictures at VRChat's own address do go through the queue, one at a time. Their
failures do not count as failures of the platform, but "too many requests" or a pause that VRChat
asks for stops everything.

## Other limits

These do not say how often VRX asks, but how much it reads, how long it keeps something, or how it
notices the end of a connection.

| Name | Value | What it is for |
| --- | --- | --- |
| `LARGEST_ANSWER` | 8 MiB | The most VRX reads of one answer |
| `LARGEST_PICTURE` | 3 MiB | The most it reads of one picture |
| `WORLDS_LISTED` | 12 | Worlds in one answer, so the most a list shows with one platform on |
| `OF_A_PERSON` | 24 | Worlds, and groups, that VRX shows of one person |
| `FAVORITE_GROUPS` | 20 | Groups of favorites of one kind |
| `FAVORITE_FRIENDS` | 1000 | Favorite friends |
| `FAVORITE_WORLDS` | 400 | Favorite worlds |
| `FAVORITE_WORLD_PAGES` | 20 | Requests for favorite worlds in all |
| `FAVORITE_GROUP_PAGES` | 8 | Requests for one group of them, where each group is asked for by itself |
| `LISTS_CACHE` | 5 min | Lists, groups, avatars and player counts. [On screen](#what-vrx-asks-because-it-is-on-screen) says when VRX asks again |
| `INSTANCE_CACHE` | 5 min | The same for a room |
| `MY_PROFILE_CACHE` | 30 s | The same for the user's own profile, before they change it |
| `CONNECTION_WORKED_AFTER` | 60 s | A live connection that lasted this long worked, so the waits for the next one start over |
| `KEEP_ALIVE` | 30 s | How often the system looks whether the other side is still there. The platform does not see it |
| `KEEP_ALIVE_AGAIN_AFTER`, `KEEP_ALIVE_TRIES` | 10 s, 3 | When it gets no answer to that: how soon it looks again, and how many times in all before the connection is over |
| `STOP_IS_SEEN_AFTER` | 1 s | How soon work that nobody needs anymore ends |

## Counted

[`pressing.rs`](../crates/vrx-app/tests/pressing.rs) and the tests in
[`link.rs`](../crates/vrx-app/src/link.rs) let hours pass with invented platforms and count. "List"
is one reading of the friends list. The numbers are for the platform that got the most. The tests
check only what stands under "The test allows". What stands under "Counted" was printed once, at
`a2fddff`, so it can be out of date without a test that fails.

| What happens | Counted | The test allows |
| --- | --- | --- |
| VRX opens on **Dashboard** | 1 check, 1 connection, 1 list, player counts, popular worlds, the avatar | 1 check, 1 connection, 1 list, player counts once |
| An hour on any one page | 1 list or none, and nothing else | 1 list |
| 3 hours with **Manual only** | Nothing | Nothing |
| An hour with the window closed | Nothing | 1 list |
| Going through all pages once | Avatars, the avatar worn, groups, favorites, popular worlds, player counts: 1 of each | 1 of each |
| Going through all pages 5 more times | Nothing | Nothing |
| Going through friends quickly | No profile | No profile |
| An hour in which a platform never answers | 59 or 60 tries to connect, 8 for the list, 8 for the player counts | 60, 9 and 9 |
| The connection breaks every 66 s for 5 hours | Lists for each hour: 3, 1, 1, 1, 1 | 4 in the first hour, then 2 |
| The same, and the list comes only every second time | Lists for each hour: 4, 1, 4, 4, 4 | 4 |

In requests, opening VRX is 9 for VRChat with up to 99 friends online and 99 offline, and 6 for
ChilloutVR. After that an hour is 3 for VRChat and 1 for ChilloutVR. Names of places VRX does not
know yet, favorites and pictures come on top. While VRChat does not answer, each try to connect is
up to 2 requests, so an hour can have about twice as many requests as tries.

To run them:

```sh
cargo test -p vrx-app --all-features --test pressing -- "costs little"
cargo test -p vrx-app --all-features --test pressing -- "without its window"
cargo test -p vrx-app --all-features --lib nothing_makes_vrx_read_more_lists
```

The second is for the closed window, the third for the last two rows, the first for all others.

VRX counts in real use, too. Every hour, and when it ends, it writes one line for each platform to
its log: "Requests within the last hour", with how many there were and the most within one minute.
**Show performance** in **Settings**, **About** shows the same.

## Compared

Read from the source of each app at these commits:

- VRX 1: 1.6.0-dev.18, `8e08562a62589be4032f3a871e7276bdf8f67221`
- VRCX, for VRChat: `d3a4de583c45287e943147cf266d8d7418326478`
- CVRX, for ChilloutVR: `f00dafd83d1b0c46ec2e1aba8bdce1d26c8ca565`

| What | VRX | VRX 1 | VRCX | CVRX |
| --- | --- | --- | --- | --- |
| Between two requests | 1 s | 1 s | None | None |
| Waiting for an answer | 4 | No limit | Up to 10 connections to a server | No limit |
| "Too many requests" | Stops everything, as long as asked or 1 to 30 s | The same. Some reads are tried up to 3 more times | No general pause. A page of friends is tried up to 5 more times | No pause |
| 3 failures in a row | 60 s of rest | 60 s of rest | No rest | No rest |
| Friends list by itself | Every hour, at most 4 an hour whatever happens | Every hour, or as set: 5, 10 or 30 min, or never. Again with every new connection | Every hour. Again when the connection broke | Every 10 min. Again with every new connection and every change |
| One friends list | 100 a page | 100 a page | 50 a page, up to 5 at once, then a profile for each friend whose state does not fit | One request |
| New live connection | After 5 s, doubling to 60 s | After 1 s, doubling to 60 s | Every 5 s | After 5 s, up to 5 times, then it asks the user |
| Saved sign-in, when VRX opens and the platform cannot be reached | Once a minute until it can | The same | Not again by itself | Not again by itself |
| The user's own account | At the start. On VRChat with each list. On ChilloutVR for **Edit profile**, and for the avatar worn when on screen and 5 min old | The same | Every 5 min | At the start, and when the user refreshes it |
| Player counts | When on screen and 5 min old | The same | When asked for, kept for 4 min | Every 5 min |
| Names of places | 20 a minute, one after the other | 20 at once, no limit for a minute | No limit | No limit |
| Rooms | The ones on screen, 20 looks a minute | 20 looks a minute | Rooms of groups every 5 min, and the ones on screen | Every room of every active world at the start and when the window is used again, once a minute at most |
| Profiles | One, when its details are open for 1 s | One, when opened | One when opened, and for the friends list above | One when opened. With its relationship check on, 2 a minute more |
| Whom the user blocks | When unfolded | When unfolded | At the start, and every hour while the user is active | With the sign-in |
| Search | 2 s apart | 2 s apart | No limit | No limit |
| Changes | 1 to 5 s apart, from the answer on | 1 to 5 s apart | No limit | No limit |
| Favorites | Once for each sign-in, 100 a page | Once for each sign-in, 100 a page | Once for each sign-in, 300 a page | All pages of what is open, 6 at once |
| Pictures | 4 at once, kept for 14 days | 4 at once, kept for 14 days. In Explore 2 at once and 24 a minute | No limit | 6 at once |
| Passwords and codes | 6 and 10 a minute | 6 and 10 a minute | No limit by hand, 3 an hour by itself | No limit |
| New version | Every 4 hours | Every 4 hours | Every hour, if on | Every 15 min |

### Where VRX is not the gentlest

- **A long outage.** CVRX stops after 5 tries to connect and asks the user. VRX tries about once a
  minute until the platform is back, as VRX 1 does, so that friends and alerts come back by
  themselves. When VRX opens during an outage, it checks the saved sign-in once a minute in the same
  way. VRCX and CVRX then wait for the user.
- **Pictures of worlds.** In Explore, VRX 1 loads 2 at once and at most 24 new ones a minute. VRX
  loads 4 at once, without a limit for a minute. This is about the file hosts, not the platforms.
- **A refused live connection.** VRX checks the sign-in on both platforms, up to 3 times when no
  answer is clear. CVRX never does. VRX 1 does once on ChilloutVR, and on VRChat only when
  `GET /auth` is refused, too.
- **Large favorites on VRChat.** VRCX reads 300 a page. VRX reads 100, as VRX 1 does, so many
  favorites are a few more requests, a second apart. With VRC+ an account can have 800 favorite
  worlds. VRX reads the first 400 (`FAVORITE_WORLDS`) and says that some are missing.

No decision about these is written down. For each one, the owner decides whether it stays or VRX
changes.

## What never happens

- On an open page, VRX asks for nothing because time passes. The exceptions are the hourly friends
  list and what got no answer.
- VRX never asks for the profiles of all friends. It asks for one that is open.
- VRX never sends a change that the user did not make, and never sends one twice by itself.
- VRX never changes anything for several people at once.
- VRX never has two live connections to one account. A second VRX that is opened signs in nowhere.
- VRX never sends a password by itself. It does not save it.
- VRX never sends the sign-in to a file host, or to wherever an answer leads.
- VRX never asks how something is after it changed it. It knows what it sent. The exceptions are a
  change without a clear answer, and a question that was on its way already.
- VRX never asks which world is the user's home.
- VRX never asks for anything because of an alert.
- VRX never asks a platform that is turned off.

## GitHub

GitHub gets no sign-in and nothing about the user, only VRX's name and version. The code is in
[`github.rs`](../crates/vrx-updates/src/github.rs) and
[`updates.rs`](../crates/vrx-app/src/updates.rs), and how versions get there in
[RELEASING.md](RELEASING.md).

| What | When | Requests |
| --- | --- | --- |
| Is there a newer VRX? | 5 s after opening, then every 4 hours plus up to 10%. When the user presses **Check for updates** or picks another **Update channel** | **Stable**: 1. **Beta** and **Dev**: 1, or 2 when that page has no finished version |
| Which file is it? | There is a newer one | 1, or up to 3 when a release has no files yet |
| The file | The user presses **Update to v…**, or **Automatic updates** is on. It is off at first. When it is on, also when a still newer one is out while one waits | 1 |

- GitHub keeps files elsewhere, so each request for one can lead on up to 3 times. VRX follows only
  to `github.com` and `githubusercontent.com`.
- After an error VRX does nothing until the next look or press.
- A copy that a newer one cannot replace never looks: a test build, a second VRX that is open, the
  Windows program alone, a `.deb` on a system without `pkexec`, which asks for the password, and any
  other copy on Linux that is neither the AppImage nor installed from the `.deb`.
- **Open releases page** and a bug report only open the browser.
