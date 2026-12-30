# Platforms

A platform is a social VR game whose friends and worlds VRX shows. There are two: VRChat and
ChilloutVR. This document says how VRX describes a platform, how it talks to one, what each of the
two offers, and how to add another.

VRX is not official. What it knows about a platform comes from no published contract and can change
without notice.

| For | Read |
| --- | --- |
| How a request and a piece of news travel through the app | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Every request, when it goes out, and every limit as a number | [REQUESTS.md](REQUESTS.md) |
| Running the pretend platforms, and the recipe for one new request | [DEVELOPMENT.md](DEVELOPMENT.md) |
| Colors, pills and the glow | [DESIGN.md](DESIGN.md) |
| The settings file and the credential store | [DATA.md](DATA.md) |

## Where it is

| Place | Holds |
| --- | --- |
| [vrx-core/src/platform.rs](../crates/vrx-core/src/platform.rs) | Which platforms exist, and the facts about each |
| [vrx-core/src/](../crates/vrx-core/src) | The words all platforms share: presence, status, access, friends, worlds |
| [vrx-platforms/src/adapter.rs](../crates/vrx-platforms/src/adapter.rs) | The traits: everything VRX can do on a platform |
| [vrx-platforms/src/vrchat/](../crates/vrx-platforms/src/vrchat), [chilloutvr/](../crates/vrx-platforms/src/chilloutvr) | One platform each: raw values, parsers, requests |
| `connection.rs`, `gate.rs`, `limits.rs`, `socket.rs`, `download.rs` in `vrx-platforms/src` | How every platform is asked |
| `account.rs`, `caller.rs`, `vault.rs`, `elsewhere.rs` in `vrx-platforms/src` | What a sign-in is, who asks, where a sign-in is kept |
| [vrx-platforms/src/pretend.rs](../crates/vrx-platforms/src/pretend.rs) | A pretend platform for the tests of requests |
| [vrx-platforms/tests/](../crates/vrx-platforms/tests) | The parity test and its fixtures |
| [vrx-ui/src/tokens.rs](../crates/vrx-ui/src/tokens.rs), [labels.rs](../crates/vrx-ui/src/labels.rs) | A platform's color, and its words for who may join |

Everything a platform sends is read in `vrx-platforms` and nowhere else. `vrx-core` has no network,
no files and no screen.

## What VRX knows about a platform

The macro `platforms!` in `platform.rs` writes the enum `Platform` from one list, so a platform
cannot be half added. `Platform::ALL` is that list, in the order VRX shows platforms.
`Platform::info` gives a `PlatformInfo`:

| Field | Is |
| --- | --- |
| `name` | Its name, up to 12 letters, to fit its pill |
| `acronym` | The short pill, 2 to 4 letters, different for each platform |
| `signs_in_with` | What goes with the password: `NameOrEmail` or `Email` |
| `signals` | What a friend's status can be there |
| `features` | What only some platforms have |
| `public_spaces` | The kinds of instances where its public moderation rules apply. All others are private spaces. |

A `Feature` is something only some platforms have. A page asks `Platform::supports`, or
`ActivePlatforms::any_supports` for a whole section, and leaves the control out when the answer is
no.

| Feature | Means | On | Read by |
| --- | --- | --- | --- |
| `WorldVoting` | Rating a world | VRChat | A world's details |
| `LaunchMode` | Desktop or VR is chosen in the join link | ChilloutVR | Join, and its setting |
| `Favorites` | Groups of favorite friends and worlds in the game | Both | Favorites |
| `Notes` | A note about somebody that the account keeps | Both | Notes |
| `StrictReports` | Reports from private spaces follow the rules of public ones | VRChat | The words about rules before a join |

What a platform says about a friend, such as how far it trusts them, is no `Feature`. It is an
`Option`, and a page shows it where it is there.

`Platform::lets_hide` is true when `signals` has Ask Me or Do Not Disturb.

`ActivePlatforms` holds the platforms the user turned on: at least one, none twice, in the order of
`Platform::ALL`. Pages read it as `Ui::platforms`. With one platform on, `is_mono` is true, and the
platform filter and the platform pills are gone.

Three rules keep a new platform cheap:

- **Nothing outside names a platform.** Only `vrx-platforms`, `platform.rs`, `tokens.rs` and
  `labels.rs` may write `Platform::VrChat` or `Platform::ChilloutVr`. The test
  `only_platform_files_name_a_platform` in
  [tokens_only.rs](../crates/vrx-ui/tests/tokens_only.rs) reads every `src` folder and fails for
  any other file. Comments, tests and examples may name one.
- **No `_ =>` arm on these enums.** The lint `wildcard_enum_match_arm` is set to deny in
  [Cargo.toml](../Cargo.toml). A new variant then makes the compiler list every place that must
  handle it.
- **A name never changes.** Renaming one loses what was saved under it:

  | Name | Stands in |
  | --- | --- |
  | `acronym` | The rows of `history.db`, the folder of saved pictures, and every `Key` (`acronym:id`). Stars, notes, alerts and linked friends are saved by `Key`, in the settings and in backups. |
  | The variant | The settings: which platforms are on, the one picked in the filter, and whose words to use |
  | `name` | The credential store and the export file |

### Color and words

`brand(platform)` in `tokens.rs` gives a platform's `Brand`: its color for the dark and the light
look, the fill of its pill in the light look, three versions of its word for where that would be hard
to read, and how much of the background glow it gets. VRChat is blue and ChilloutVR is orange.
[DESIGN.md](DESIGN.md) has the values.

`labels::access` gives the word on an instance pill. VRChat uses the shared words (Friends+,
Invite+). ChilloutVR has its own for five steps (Friends of Friends, Everyone Can Invite, Owner Must
Invite, Friends of Members, Members Only). The setting `AccessWords` picks one platform's words for
all, or each platform's own. The colors of the steps never change with it.

## The words every platform shares

Each platform names things its own way and means the same few things. `vrx-core` has one set of
words, so color, order and wording are written once. A parser picks the word.

- **Presence** is where the platform says a friend is: `InGame`, `Active` (website or phone app) or
  `Offline`.
- **UserStatus** is what the friend chose: `JoinMe`, `Online`, `AskMe`, `Busy` (shown as Do Not
  Disturb) or `Other` for one VRX does not know.
- **Signal** is the one thing the ring, the dot and the status pill show. `Signal::new` puts
  presence first: a friend who went offline keeps their last status, and it must not make them look
  online. In a world without a status counts as Online.
- **AccessTier** is a ladder of eight steps for who may join: `Public`, `FriendsPlus`, `Friends`,
  `InvitePlus`, `Invite`, then `GroupPublic`, `GroupPlus`, `Group`. **Access** adds
  `OfflineInstance` and `Unknown`.
- **PolicySpace** says which moderation rules apply: `Public`, `Private` or `Unknown`. It comes
  from the platform's `public_spaces`, not from who may join.
- **Place** is where a friend is: the world's id and name, the instance's id, and its access. The
  world can be empty until the platform said it.

Use an existing value before adding one, and never add a copy for one platform.

## Raw values and parsers

Each platform folder has a `wire.rs` with raw values as named constants: addresses, paths, field
values, id prefixes, numbers of message kinds. Parsers beside it turn them into the shared words,
and `fields.rs` reads single values. The names of the fields in an answer stand in the parsers. The
game's Steam number, process and pipe stand in `play.rs`. The rest of VRX gets a raw value only
from the adapter, such as in `Game`.

Platform values are untrusted. These rules hold for every parser:

- **It never panics.** What is missing, or is something else than expected, counts as not there.
- **One bad record does not cost the others.** A list is read one by one (`each` in both
  `fields.rs`). The answer says when something is missing: `Roster::complete`, `Few::is_all`,
  `Favorites::has_more`. A friend whom the platform names without saying more is in
  `Roster::only_named`, so that nobody takes them for gone.
- **Unknown stays unknown.** An unknown privacy value is `Access::Unknown`, never a guess. An
  unknown status is `UserStatus::Other`. A place is never invented: without an instance there is no
  `Place`.
- **Showing is not inviting.** VRChat has no tag for a public instance, so `parse_location` reads
  an id with a tag it does not know as public. Before VRX says that a stranger can walk in, the
  stricter `open_to_strangers` has to know every part of the id.
- **An id is checked before it goes anywhere.** Only an id written the way the platform writes them
  goes into a request or a link (`is_user_id`, `fits_a_link`, `guid`, `is_instance_id`). Anything
  else is `Problem::Refused`, and nothing is asked.
- **An answer has to be about what was asked.** A profile, a world or a room with another id is
  `Problem::Unexpected`.
- **Text is cleaned and has an end.** Names become one line, lose the marks that turn text around,
  and are cut at a set length with `…`.
- **A picture's address is kept only when it is a plain secure one** (`safe` in `download.rs`).

## The adapter

`vrx_platforms::adapter(platform)` gives the way to a platform as an `Adapter`. The app makes one
for each platform at the start and keeps it, because it remembers when it last asked and whether
the platform wants VRX to wait.

`Adapter` is ten traits together. Each platform has a file for each:

| Trait | File | Does |
| --- | --- | --- |
| `SignIn` | `account.rs`, `elsewhere.rs` | Signs in, takes a code, asks whether a saved sign-in still works, and names another program whose sign-in the user can use, with the one that counts when that has none |
| `Friends` | `friends.rs`, `news.rs` | Reads the list of friends, listens to the live connection, reads a profile, answers a friend request |
| `People` | `people.rs` | Friend request, unfriend, block and unblock, the list of blocked people, somebody's worlds and groups |
| `Notes` | `notes.rs` | The note the account keeps about somebody |
| `Worlds` | `worlds.rs` | Looks up a friend's place, lists of worlds, one world, one room, its group, search, the number of players, home world, rating |
| `Favorites` | `favorites.rs` | The groups of favorites in the game, and what is in them |
| `Belongings` | `belongings.rs` | The user's groups and avatars, the avatar they wear, wearing one, the bytes of a picture |
| `Me` | `me.rs` | What the user says about themselves, and changing it |
| `Play` | `play.rs` | The game on this computer, its log file, links, and asking for an invite to oneself |
| `Counts` | `play.rs` | How many requests went out within the last hour, and what time the platform says it is |

What holds for all of them:

- A `Caller` says whose sign-in it is, how urgent the question is, and how to stop it.
  [ARCHITECTURE.md](ARCHITECTURE.md#one-request) says what `Urgency`, `Stop` and `Sent` do.
- Everything that takes a `Caller` or a `Stop` waits for the platform. Call it away from the
  window. `SignIn` has only the `Stop`, because nobody is signed in yet.
- Nothing is sent twice. Whether to ask again is for the caller to decide.
- What changes something happens only after the user pressed for it, once.
- What a platform does not have answers `Problem::Refused`, as ChilloutVR's `rating`, `invite_me`,
  `blocked` and `host` do, or `None`, as its `log` does. It is never made up. `enter_code` is
  different: only a `Step::NeedsCode` leads to it. ChilloutVR never gives one, so its `enter_code`
  answers `Problem::Unexpected`.

Some functions take no `Caller` and ask nothing. They say how the platform works, so the app need
not know which one it is: `repeats_inbox`, `looks_up`, `host_id`, `reads_before_change`,
`has_more_about_avatars`, `longest_note`, `noted`, `game`, `log`, `other_app`, `link_to`,
`join_link` and `elsewhere`.

A `Session` is an account with its key. Only the platform's own adapter knows what is in the key.
It is a `Secret`: it prints as nothing and wipes itself. `Vault` keeps one session per platform in
the computer's credential store, never in a file.

## Asking

A platform's struct owns one `Connection`. Every request goes through it, and it keeps to the
limits. A second address of the same platform comes from `Connection::beside` and shares them, as
ChilloutVR's address for lists of worlds does. [ARCHITECTURE.md](ARCHITECTURE.md#one-request) says
what happens at the gate.

An adapter builds a `Question` and hands it to `Connection::ask` with the `Caller`:

| On `Question` | For |
| --- | --- |
| `get`, `post`, `put`, `delete` | The method and the path |
| `body` | JSON to send |
| `form` | One field, sent as a website's form does |
| `header` | A header that is never printed, such as the key |
| `optional` | Something small that often is not there. A failure of only this says nothing about the platform. |
| `paced` | What the user can do again and again, and every change |

The platform's answer becomes this:

| The platform says | `ask` gives |
| --- | --- |
| 401 | `Problem::Ended` |
| Any other 4xx | `Problem::Refused` |
| 429 | `Problem::TooManyRequests`, and nothing more goes out until the pause is over |
| 5xx | `Problem::ServiceDown`. For a change, `Problem::Unsure`. |
| Something else than success, to a change | `Problem::Unsure` |
| Nothing | `Problem::Offline`. For a change that may have arrived, `Problem::Unsure`. |
| Anything else | An `Answer`. `Answer::read` gives `Problem::Unexpected` when it is not what the adapter expects. |

`Problem::Stopped` means that nobody waited for the answer anymore, so nothing was asked.
[account.rs](../crates/vrx-platforms/src/account.rs) lists every `Problem`.

A redirect is never followed. `ask_about_sign_in` is for signing in and for checking a sign-in. It
goes first, also while VRX leaves a failing platform alone, and hands back every status but 429 and
5xx. The adapter decides what a 401 means there: `Problem::WrongDetails` at a sign-in, `WrongCode`
for a code, `Ended` at a check.

A `Pace` is a limit of its own on top of the wait between two requests:

| Pace | For | A change |
| --- | --- | --- |
| `Look` | A world, a list of worlds or an instance the user looks at | No |
| `LookUp` | The name of a world a friend is in, which VRX finds by itself | No |
| `Search` | A search | No |
| `Picture` | A picture the platform hands out itself. One at a time. | No |
| `SignIn`, `Code` | A password, a code. Too many are turned away, not kept waiting. | No |
| `Answer` | A friend request, and the answer to one | Yes |
| `Part` | Unfriend, block, unblock | Yes |
| `Wear`, `Home`, `Rate`, `Note`, `Favorite`, `Invite` | What the names say | Yes |
| `Profile`, `RestOfProfile` | The user's own profile, which can take two requests | Yes |

Whether a request is a change is up to its pace, not its method. ChilloutVR puts an avatar on and
sets the home world with a `GET`, and both have a change pace. One change waits for the answer to
the one before it. `ask` stops a debug build when a request with another method than `GET` has no
change pace.

The numbers are in [limits.rs](../crates/vrx-platforms/src/limits.rs), and
[REQUESTS.md](REQUESTS.md) explains them. Raising one needs the owner.

Pictures from a platform's file hosts go through `Downloads::get`. `Downloads` is made with the
list of hosts from `wire.rs`, and `get` refuses an address on any other host. `Downloads::follow`
is for an address the platform itself sent VRX on to, and takes any plain secure one.

## The live connection

`Friends::listen` opens the platform's socket, passes on what it says as `News`, and returns why it
ended. Connecting again is the app's work.
[ARCHITECTURE.md](ARCHITECTURE.md#one-piece-of-news) follows the news from there.

- `Connection::open_socket` takes a turn like a request and waits out a pause the platform asked
  for. The address begins with `wss://`. A 401 or 403 is `Problem::Ended`.
- `Socket::hear` gives `None` when nothing came for a moment. The loop then looks whether
  `by.stop` was set.
- The first thing to pass on is `News::Connected`.

| `News` | Says | Sent by |
| --- | --- | --- |
| `Connected` | The connection works | Both |
| `CameOnline(Friend)` | A friend came online, with all about them | VRChat |
| `Friend(Friend)` | A friend went somewhere or left a world | VRChat |
| `Changed(Friend)` | A friend changed something about themselves. Where they are is not in it. | VRChat |
| `Offline(id)` | A friend went offline | Both |
| `Added(Friend)`, `Removed(id)` | A new friend, a friend less | VRChat |
| `Online(list)` | Everyone who is online, and where. Everybody else is offline. | ChilloutVR |
| `Here(id, place)` | Somebody is online, and where. Nothing else about them. | ChilloutVR |
| `OtherFriends` | The list of friends changed, but not how | ChilloutVR |
| `Inbox(item)` | A friend request, an invite, or a request for one | Both |
| `InboxGone(id)`, `InboxEmpty` | Something in the inbox was answered, or all of it | VRChat |
| `Mine(status)` | The user's own status | VRChat |

The two platforms show the two shapes a new one can have. VRChat's list of friends says who is
online and where (`Roster::has_presence`), and its socket then says each change with the whole
friend. ChilloutVR's list says nothing about presence. Its socket first names everyone who is
online, and later only who changed. The parser keeps which of the two a message is in `Heard`. When
it cannot read the first list, the connection starts over, at most twice in a row. After that it
passes on an empty `Online` and goes by what changes.

ChilloutVR also takes changes about people over its socket and never replies to them. Such words
get a place in the same line as requests (`Connection::line_up`) and go out between two messages.
Without a connection they are not kept for later.

## A hidden place stays hidden

Ask Me and Do Not Disturb never reveal a world or an instance: not in a list, not in details, not
in an alert, not in the history, not through Join. One function decides that for the whole app.

This is about where the platform says a friend is. Whoever was in the same instance as the user is
in the user's own list of instances, whatever their status.

1. **The parser keeps what the platform sent.** It does not decide what shows. It leaves out a
   place only when there is none: the text names no instance, or the friend is not in a world.
2. **`Friend` keeps its place private.** Every reader goes through `Friend::whereabouts` in
   [people.rs](../crates/vrx-core/src/people.rs), which answers one of three:

   | Answer | When |
   | --- | --- |
   | `Nowhere` | The friend is not in a world. A place left over from before does not count. Also when they are in one, and VRX lost sight of them: after a long sleep, or without a connection where only that says it. |
   | `Private` | The status is Ask Me, Do Not Disturb or one VRX does not know, even when the platform sent the place. Also when no status is known on a platform that has such statuses, and when the platform sent no place. |
   | `At(place)` | Everything else |

3. **Join builds on it.** `Friend::joinable_place` is `whereabouts` without the instances nobody can
   reach.
4. **The app goes by it.** The history, the alerts, the look-up of a world's name and every page
   match on `whereabouts`. So VRX asks the platform nothing about a hidden place, saves none and
   announces none.

A friend's details then say **Private**, "In a world they keep to themselves".

`Friend::place_mut` hands out the place without asking, and the compiler does not stop a page from
calling it. It and `Friend::move_to` are for the code that takes in news and fills in a world's
name. Never use them to show anything.

A status VRX does not know hides the place, because it may be a new way to hide.

These tests hold the rule: `ask_me_and_do_not_disturb_never_show_a_place` and
`a_status_vrx_does_not_know_may_be_one_that_hides` in `people.rs`,
`a_hidden_place_is_in_nothing_that_is_noted` in
[live.rs](../crates/vrx-app/src/live.rs), and `a_hidden_place_is_in_no_alert` in
[alerts.rs](../crates/vrx-app/src/alerts.rs).

## The two platforms

The columns are in the order of `Platform::ALL`. Both have lists of popular, new and updated worlds,
a home world, groups, avatars, notes and favorites. The table says where they differ.

| | VRChat | ChilloutVR |
| --- | --- | --- |
| **Signing in** | | |
| With | Name or email, and a password | Email and a password |
| A code | Often, from an authenticator app or an email | Never |
| The key | Cookies, sent as the `Cookie` header | An access key, sent with the name as two headers |
| A saved sign-in ends on | 401, or an answer that wants a code again | 401, and at a check also 403. A check can also bring a new key. |
| Another program's sign-in | VRCX, which has to be closed first | The game's own, then the one CVRX keeps. Both may be open. |
| Besides the `User-Agent`, every request carries | Nothing | Three headers, as the game sends them |
| **Friends** | | |
| Statuses | Join Me, Online, Ask Me, Do Not Disturb, Active, Offline | Online, Offline |
| A friend can hide where they are | Yes | No |
| The list of friends | Pages of 100, first who is around, then who is offline | One request |
| The list says who is online | Yes, and where, and the user's own status | No. Only the live connection does. |
| Where a friend is | One text: world, instance and who may join | A record of the instance. Which world it is of, only a look-up says. |
| A look-up is about | A world | An instance. The answer also says who is in it. |
| Trust rank | Yes | No |
| The words beside a status | Yes | No |
| The inbox is said again on a new connection | No | Yes |
| **People** | | |
| Friend request, unfriend, block | Requests | Words over the live connection, without a reply |
| Declining a friend request | Hides it. There is no other way. | Declines it |
| Whom the user blocks | One list | Each profile says it |
| A profile has | About, pronouns, up to 8 badges, the note | About, pronouns, a rank in the platform's words, one badge, the note |
| A note | One line, up to 256 letters | Keeps its lines. No limit that VRX knows of. |
| **Worlds** | | |
| A world says | Name, creator, about, tags, how many fit and are there, dates, its public instances with their people | Name, creator, about, tags, its instances by id only |
| An instance says | Door, people, how many fit, title, about, group, language, kind and moods, region | Door, people, how many fit, title, group, region |
| A door can be | Open, full, shut or unknown | Open, shut or unknown. Full rooms still let people in. |
| The group of a room | Its id is in the instance's id. One more request names it. | The room says it itself |
| Search | Two requests: people, then worlds | One request |
| Rating a world | Like, dislike or none | No |
| **The user's own** | | |
| Favorites | A favorite is in one group | A favorite can be in several. A change sends all of them, so VRX reads them first. |
| Friends in groups of favorites | A list of their own | The list of friends says it |
| Avatars | Read in pages. The list says everything. | One list. An avatar's own page says more. |
| Profile | About, pronouns, status, the words beside it | About, pronouns |
| Pictures | Some are behind the sign-in at the platform's own address. The rest are on file hosts. | All on file hosts |
| **The game** | | |
| Join link | The game decides between desktop and VR | The link says desktop or VR |
| Links on Windows | Also through a pipe of the running game | Only the link |
| Asking for an invite to oneself | Yes | No. A running game takes the same link. |
| A link for somebody else | A page on the website | A link that opens the game. No website shows these. |
| Where the user is | The game's log file on this computer | The live connection |
| Another app's history to bring in | VRCX | No |
| **Rules** | | |
| Public spaces | Public, Group Public | Public, Friends+, Group Public, Group+ |
| Reports from private spaces follow public rules | Yes | No |

## Tests

**The pretend platform for requests** is
[vrx-platforms/src/pretend.rs](../crates/vrx-platforms/src/pretend.rs). It listens on this computer
and gives the replies a test tells it to, one after the other:

- `Pretend::answering([reply(200, body), …])` starts one. `address` is where it listens.
- `asked()` gives every request it got: `line`, `header(name)`, `body`, `text`.
- `Reply::with` adds a header, `silence` hangs up after the question, `cut_off` hangs up before the
  end, and `after` does something between question and answer.
- `caller()` is someone who is signed in there.
- `Connection::for_test` talks to it without a secure connection and without waiting.

Each platform has a helper that points its adapter there (`at` in `vrchat/mod.rs`,
`ChilloutVr::for_test`). A test of a request sits beside its code and checks the request line, what
went with it, and what each kind of answer becomes. A test of a change also checks that it went out
once.

**The pretend platforms for pages** are in the app.
[DEVELOPMENT.md](DEVELOPMENT.md#the-pretend-platforms) has them. There is one for each entry of
`Platform::ALL`, with the invented people of that platform from
[sample.json](../crates/vrx-app/assets/sample.json). It takes `looks_up`, `repeats_inbox` and
`reads_before_change` from the real adapter. Other differences go by the place in the list
(`has_lists`): only the first platform has one list of blocked people, friends listed by groups of
favorites, a list of friends that says who is online, a longest note, and groups of rooms that are
asked for. Every other one behaves like the second, whatever its adapter says: there, only the live
connection says who is online.

**The fixtures** in [tests/fixtures](../crates/vrx-platforms/tests/fixtures) record what VRX 1's
parsers answer:

| File | Rows | Input | Checked |
| --- | --- | --- | --- |
| `vrchat-locations.json` | 41 | A location text | World, instance, access, group, region, policy space |
| `chilloutvr-privacy.json` | 34 | A privacy number or name | Access, policy space |
| `vrchat-presence.json` | 27 | A status and a presence | The status read, and the signal |

[parity.rs](../crates/vrx-platforms/tests/parity.rs) runs the parsers over them. The first two files
also hold the pill words in English and Japanese under each **Instance labels** setting, which
`instance_words_match_vrx_1` in [words.rs](../crates/vrx-ui/tests/words.rs) checks.

A difference from a fixture is a bug unless the owner approved it. `parity.rs` names two in its
comments: an empty region is no region, and a status VRX does not know hides the place.

## Adding a platform

Pages stay untouched. With three platforms on, only the colors of the first and the last one are in
the glow. What the others get is [open](DECISIONS.md#open), so ask the owner first.

1. **Describe it.** Add a block at the end of `platforms!` in
   [platform.rs](../crates/vrx-core/src/platform.rs). The order there is the order everywhere, and
   tests and pictures mean the two platforms by `Platform::ALL[0]` and `[1]`. List only the
   features it has. List Ask Me or Do Not Disturb in `signals` only if a friend can hide there.
   Done when `cargo test -p vrx-core` passes: `names_and_acronyms_fit_their_pills` checks the
   name and the acronym. The rest of the workspace now stops compiling in exactly three places:
   `brand` (step 2), `access` (step 3) and `adapter` (step 5). Nothing in steps 2 to 4 can be
   tested before all three have an arm. The one in `adapter` can be `todo!()` until step 5. From
   step 6 on it cannot: the pretend platforms of `vrx-app` ask the adapter what it can do.
2. **Give it a color.** Add a `Brand` and its arm in `brand` in
   [tokens.rs](../crates/vrx-ui/src/tokens.rs), and add it to [DESIGN.md](DESIGN.md). Pick a color
   people can tell from the platforms and statuses that exist. `cargo test -p vrx-release` fails
   until DESIGN.md has its name.
   Done when `cargo test -p vrx-ui --test readable` passes, once step 3 is done, too.
   `every_word_is_readable` puts every pill, also those of the statuses, on the platform's row and
   glow in both looks and wants a contrast of 4.5. What helps depends on the line that fails:

   | The line has | Change |
   | --- | --- |
   | `<name> row` | The hue: darker in the dark look, lighter in the light one. The row does not use `glow`. |
   | Only `on <name>'s glow` | The hue in the same way, or a lower `glow` |

   For a line about `<name> badge`, the word on its own pill can also change. The lines about its
   name in the filter, on its tab and beside its players each have a word of their own.
3. **Give it words.** Add its arm in `access` in [labels.rs](../crates/vrx-ui/src/labels.rs): the
   shared words, or a function of its own with English and Japanese for every step.
   Done when it compiles: the match is over step and language together, so a missing word is an
   error. No test knows the words of a new platform.
4. **Write down its raw values and read them.** Make `crates/vrx-platforms/src/<name>/` with a
   `wire.rs` and the parsers, by the rules under [Raw values and parsers](#raw-values-and-parsers).
   Map every status and every kind of instance to a shared word. What has none becomes
   `UserStatus::Other` or `Access::Unknown`.
   Done when tests beside each parser pass for good input, for input that makes no sense, and for
   values the parser does not know. Use made-up or recorded answers with nothing personal in
   them. VRX 1 never read this platform, so there is no fixture.
5. **Write the adapter.** A struct with a `Connection` and a `Downloads`, the ten traits in their
   files, `pub mod <name>` and the real arm in `adapter` in
   [lib.rs](../crates/vrx-platforms/src/lib.rs). Ask for no more than the game or the gentlest
   known app for that platform does, and give every change a pace.
   Done when the workspace compiles, and each request has a test against the pretend platform of
   [Tests](#tests). `cargo test -p vrx-platforms` runs them.
6. **Name it in the settings test.** Add the variant's name to the lines `only:` and `platforms:`
   of `SAID` in [settings.rs](../crates/vrx-app/src/settings.rs).
   Done when `whatever_is_new_in_the_file_has_a_format` passes. Its message says whether the name
   goes into the last list or needs a higher `FORMAT`.
   [DATA.md](DATA.md#adding-to-it) has the reasons.
7. **Invent its people.** Add entries with its acronym to
   [sample.json](../crates/vrx-app/assets/sample.json): a number of players, friends, two worlds,
   groups, avatars with one that is worn, and groups of favorites if it has
   `Feature::Favorites`. Give them names that nobody else has there: the checks press what has a
   name. One friend has to show a place that can be joined. On a platform where
   friends can hide, that friend needs a status. One world has to be without friends, but with a
   room, and that room's id must be in no other world of the platform.
   Done when `cargo test -p vrx-app --lib` passes. These fail until then:
   `the_sample_loads_and_every_platform_has_some_of_it`,
   `a_new_link_knows_nothing_of_where_friends_are`,
   `a_world_gets_its_name_when_the_platform_is_back` and `platforms_take_turns`.
8. **Walk the pages.** `cargo test -p vrx-app --test pressing` presses through the app with every
   platform on, and stops at the first failure. Its checks name invented people and worlds, and
   most need no change for one more platform. When one stops with `nothing is called "…"`, what it
   presses moved off a list, because platforms take turns there. Then change what the check
   presses, not the page: `open_world` and `press_first` are for that.
   Done when it runs to the end.
9. **Name it where words name platforms.** No compiler and no test asks for these:
   - Every kind of request gets a row in [REQUESTS.md](REQUESTS.md), and the platform gets a column
     in the table [above](#the-two-platforms).
   - [README.md](../README.md), and the tables in [GUIDE.md](GUIDE.md) and
     [PRIVACY.md](PRIVACY.md).
   - The lists of platforms in the [issue forms](../.github/ISSUE_TEMPLATE), and the
     [pull request template](../.github/PULL_REQUEST_TEMPLATE.md).
   - How a sign-in to it looks, in [gitleaks.toml](../.github/gitleaks.toml).
   - `APPS` in [folder.rs](../crates/vrx-app/src/backups/folder.rs), when another app for it keeps
     its settings on the computer. VRX then puts no backups into that app's folder.
10. **Look at it.** Run `scripts/ci.sh`, and look at the pictures in every look.
    [DEVELOPMENT.md](DEVELOPMENT.md#look-at-it-without-a-window) has both. A new platform gets a
    look of its own, `dark-one-` and its acronym, in which only that one is on.

Never send a request to a real platform to try something out. Only the owner signs in. Say in the
pull request what only pretend platforms have proved.

What then happens by itself:

| The user has on | What shows |
| --- | --- |
| Only the new platform | No platform filter and no platform pills. Only its statuses in the filters, and only its features. |
| It and others | Its pills and its entry in the filter join the rest. Its color joins the glow only when it is the first or the last one that is on. |
| Everything but it | Nothing, except its entry in **Settings** → **Accounts**, to turn it on |
