# Decisions

What is settled about VRX, why, and where it is in the code. Read this before you propose a
change. Changing something here needs the owner, and then this page changes in the same pull
request.

How each thing works is in the document for it: [Design](DESIGN.md), [Requests](REQUESTS.md),
[Data](DATA.md), [Releasing](RELEASING.md). Why the big technical choices were made is in
[Architecture](ARCHITECTURE.md).

Files named without a folder: `settings.rs`, `acts.rs` and `words.rs` are in `crates/vrx-app/src`,
`tokens.rs` in `crates/vrx-ui/src`, `people.rs` in `crates/vrx-core/src`, and `limits.rs` in
`crates/vrx-platforms/src`.

## Platforms

| What | Why | Where |
| --- | --- | --- |
| Any number of platforms, and all are equal | More may come, and VRX belongs to none of them. Pages never name one, so a new one shows up by itself. | `platforms!` in `crates/vrx-core/src/platform.rs`, checked by `crates/vrx-ui/tests/tokens_only.rs` |
| A platform that is off shows only in **Settings** → **Accounts** and is asked for nothing | Who plays one game should not see the other one everywhere | `card` in `crates/vrx-app/src/pages/accounts.rs` |
| The last platform that is on cannot be turned off | VRX would have nothing to show | `LAST_ONE` in the same file |
| Settings that cannot be read turn no platform on | One of them may have been off, and VRX must not sign in there by itself | `Settings::lost` in `crates/vrx-app/src/settings.rs` |
| Ask Me and Do Not Disturb hide the world, also when the platform sends it | Whoever picks them does not want to be followed | `Friend::whereabouts` in `crates/vrx-core/src/people.rs` |

## Accounts and requests

| What | Why | Where |
| --- | --- | --- |
| The gentlest rate among VRX 1, VRCX and CVRX is the hard limit | Nobody's account may be at risk because of VRX | `crates/vrx-platforms/src/limits.rs` |
| The whole list of friends is read again once an hour. **Manual only** turns that off, but VRX still reads it after a new connection, or when a reading failed ([Requests](REQUESTS.md#what-vrx-asks-by-itself)). | Friends are live, so this only finds what a lost message missed. More often is more than VRCX asks, the gentlest of the three. | `RE_SYNCS` in `crates/vrx-app/src/pages/settings.rs`, `FRIENDS_AGAIN_AFTER` in `limits.rs` |
| A change is sent once, also when no answer came | It may have worked, and the same again could count twice. VRX says that it does not know. | `Acts::send` in `crates/vrx-app/src/acts.rs`, `UNSURE` in `words.rs` |
| A sign-in that another app keeps is used only when pressed for | VRX reads what belongs to another app only when somebody asks for that | `crates/vrx-platforms/src/elsewhere.rs` |

## How it looks

| What | Why | Where |
| --- | --- | --- |
| The name VRX is in three colors, whichever platforms are on | The name is VRX's own and stands for no platform | `WORDMARK` in `crates/vrx-ui/src/tokens.rs`, `wordmark` in `crates/vrx-ui/src/kit/layout.rs` |
| A dot with the status on avatars, besides the ring | It is seen at a glance. The biggest avatar has none, because the status is written beside it, and neither has a friend who is offline. | `Avatar` in `crates/vrx-ui/src/kit/pictures.rs`, `STATUS_DOT` in `tokens.rs` |
| The platform's tab stands at the left of a friend's row, written upwards | It is at the same place in every row and takes no room from the name. For a person linked on several platforms it says VRX. | `PlatformTab` in `crates/vrx-ui/src/kit/rows.rs` |
| One frosted glass everywhere, stacked | A clearer piece looks as if it did not belong. One value changes all of it, and no panel, row or popup gets a tint or blur of its own. Sheets and popups are several panes of it, so nobody reads what is behind them. | `GLASS_BLUR` and `GLASS_TINT` in `tokens.rs`, `crates/vrx-ui/src/frost.rs` |
| The glow behind VRX follows the platforms that are on | A platform that is off leaves nothing behind | `Look::of` in `crates/vrx-ui/src/canvas.rs` |

## Pages

| What | Why | Where |
| --- | --- | --- |
| Favorites who are offline wait in a fold that starts closed | Favorites are there to see who is around | `Asked::lines` in `crates/vrx-app/src/pages/friends.rs`, `offline_favorites` in `settings.rs` |
| Every section and every group of favorites can be folded, and stays so | A long list is easier when it shows only what matters to that person | `folded` in `settings.rs` |
| Every alert is off until it is turned on | An alert interrupts, so everybody picks their own | `alerts` in `settings.rs`, `crates/vrx-app/src/alerts.rs` |
| On **Hot Instances**, one card takes the whole row, two take a half each, and three a third each. There are never more than three beside each other. | One or two small cards left most of a large screen empty | `LongCardGrid::sharing` in `crates/vrx-ui/src/kit/long.rs`, `SHARING_CARDS` in `tokens.rs` |
| The Dashboard shows no more than three hot instances | It is for the big ones. **See all** leads to the others. | `hot` in `crates/vrx-app/src/pages/dashboard.rs`, `SHARING_CARDS` in `tokens.rs` |

## From VRX 1 to VRX 2

| What | Why | Where |
| --- | --- | --- |
| Nothing is brought over from VRX 1. People sign in once more. | It took some 2,000 lines, for few people, who would each run them once. The same goes for anything like it. | `FROM_THE_FIRST` in `crates/vrx-app/src/pages/setup.rs` |
| VRX 1's data stays as it is | Whoever goes back finds everything there | `settings_folder` in `settings.rs` |
| VRX comes through VRX 1's own updater and takes its place | Nobody has to look for it, and nobody ends up with two | `packaging/electron-builder.yml`, the jobs `update` and `update-linux` in `.github/workflows/packages.yml` |
| Dev gets it first, then Beta and Stable together | The way from VRX 1 has to work on Dev before everybody takes it | Nothing in the code checks this. It is the order in which to [publish](RELEASING.md#publish-a-version). |

VRX 1's source is in Imperix1155/VRX under the tags of its versions, such as `v1.6.0-dev.18`.

Bringing in the history of VRCX is something else: a button that anybody may press, in
`crates/vrx-app/src/history/other_app.rs`.

## Settled along the way

These came up while VRX was compared with VRX 1. The owner has not confirmed them yet and can still
say otherwise.

| What | Why | Where |
| --- | --- | --- |
| Where a platform does not say how many people are in a world, VRX adds up its public rooms once it knows all of them. Until then: **Count unknown**. | A new kind of request for one number is not worth it, and a number is never made up | `Data::people_in` in `crates/vrx-app/src/data.rs` |
| The group of a room is asked for once, when the room's details open, and kept for 24 hours | VRX 1 asked for every friend's room | `Question::Host` in `crates/vrx-app/src/asks.rs`, `WORLD_CACHE` in `limits.rs` |
| After a change of avatar that worked, nothing is asked | VRX knows what it sent | `Acts::wear` in `acts.rs` |
| Hiding **Activity** deletes nothing, and saving goes on. **Keep activity for** has its own place in **Settings**. | Hiding a page says nothing about what is saved | `KEEP_DETAIL` in `crates/vrx-app/src/pages/settings.rs` |
| "Came online" is said only when the platform said that, not when a friend moved | A friend who has been online for hours did not come online now | `News` in `crates/vrx-platforms/src/adapter.rs` |
| The name somebody gave a room never stands for the world's name in **Activity** or an alert | It is another thing, and anybody can write anything there | `Place::world_name` in `people.rs` |
| Notes, stars and linked friends can always be backed up and restored | They are the user's own work | `crates/vrx-app/src/backups/mod.rs` |
| A damaged history gets another name, and a new one begins. VRX never deletes the old file. | Activity goes on, a backup can be restored, and nobody loses what could still be saved | `crates/vrx-app/src/history/damaged.rs` |
| After that, no instance from before comes back from a game's log | The damaged file knew which ones the user had deleted. What was deleted stays deleted, even if others are missing with it | `connect_anew` in `crates/vrx-app/src/history/mod.rs` |
| Copies that restores made stay for 7 days, but no more than 5 of them | Whoever tries one backup after another can go back to what they had first | `clear_safeties` in `crates/vrx-app/src/backups/folder.rs` |
| **Hot instance threshold** goes from 1 and starts at 2 | One friend in an instance can be reason enough to go there | `HOT_FEWEST` and `HOT_USUAL` in `settings.rs` |
| **Hot Instances** comes before **Popular now** on a new Dashboard | VRX 1 had them in this order | `DashboardSection::ALL` in `settings.rs` |
| Where cards with pictures share the whole row, on the Dashboard and on **Hot Instances**, a picture gets no taller than 268, or 18% of the window | VRX 1 did the same on its Dashboard. Without that, one world covers a large screen. | `low_picture` in `crates/vrx-ui/src/kit/pictures.rs`, `LOW_PICTURE_HEIGHT` in `tokens.rs` |
| Four hot instances are two and two, not three and one. With more, too, the last rows share what is left. | A card alone under three small ones would look like the most important one, and the busiest come first | `shared` in `crates/vrx-ui/src/kit/long.rs` |
| In a grid, the cards of worlds get wider on a large screen, up to 730. Groups and avatars stay small, so more of them fit. | VRX 1 did the same. A world is picked by its picture, the others are looked for by name. | `RowWidth::growing` in `crates/vrx-ui/src/kit/layout.rs`, `GROWING_CARDS` in `tokens.rs` |
| **Worlds shown** goes row by row, and says how many worlds there are | In VRX 1 the owner wanted no half-empty rows on wide screens | `full_rows` in `crates/vrx-app/src/pages/explore.rs` |
| `unsafe` stays forbidden, also where a system offers nothing else | A small package with a safe function does it, or VRX goes without | `Cargo.toml`, `color_title_bar` in `crates/vrx-app/src/system.rs` |
| `tray-icon` makes the icon beside the clock on Windows and macOS, but is not used on Linux | It would bring GTK along | `Cargo.toml`, `crates/vrx-app/src/tray/linux.rs` |

## What VRX 1 had, left out on purpose

| What | Why |
| --- | --- |
| Reading the list of friends every 5, 10 or 30 minutes | It is more than VRCX asks. Once an hour and **Manual only** are left: `RE_SYNCS` in `crates/vrx-app/src/pages/settings.rs`. |
| Bringing over what an older VRX saved | See [above](#from-vrx-1-to-vrx-2) |
| Stronger colors behind the glass | GPUI's blur cannot do it |
| Fine lines over the background | They change a color by one or two steps of 255, which nobody sees |
| Updates that fetch only what changed | VRX is small enough to fetch whole: `differentialPackage` in `packaging/electron-builder.yml` |

This is all that was decided. When something else is missing, ask the owner.

## Open

- **Three or more platforms.** Only the colors of the first and the last one are in the glow
  (`ActivePlatforms::ends` in `crates/vrx-core/src/platform.rs`). What the others get is for the
  owner to decide.
- **AI labels for worlds.** The color is ready (`TAG_AI` in `tokens.rs`), but no platform's ids are
  confirmed, so `TAGS` in `crates/vrx-core/src/tags.rs` has none.
