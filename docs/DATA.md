# Data

Every file VRX writes: what is in it, which version it has, what happens when it is damaged,
newer or cannot be written, and how to add to it without losing what people have.

[PRIVACY.md](PRIVACY.md) says the same for users: what is kept, for how long, and how to delete
it. Not here: what VRX asks the platforms ([REQUESTS.md](REQUESTS.md)), who runs on which
thread ([ARCHITECTURE.md](ARCHITECTURE.md)), and how an update is packed
([RELEASING.md](RELEASING.md)).

Paths to code are below `crates/vrx-app/src/` unless they name a crate.

## The rules

1. **Nothing a user has is lost by an update.** A name in a file keeps its meaning forever.
2. **A file VRX cannot read stays.** VRX puts it aside or leaves it alone, and starts with less.
3. **What is in a file from a newer VRX is never changed.** An older VRX would drop what it does
   not know.
4. **A file is replaced in one step.** A crash leaves the old one or the new one, never half.
5. **Only VRX's own folder, and folders the user picked.** VRX never writes where a game or
   another app keeps its files. The few exceptions are under "Outside the folder" below.
6. **No sign-in is ever in a file.** It is in the system's credential store only.
7. **A file from elsewhere is not trusted.** A backup is checked completely before one row of
   it is used.

## The folder

`settings::settings_folder` joins the system's folder for app data with a name:

| Build | Name | Windows | Linux | macOS |
| --- | --- | --- | --- | --- |
| Released (`VRX_RELEASED` set when compiling) | `com.imperix.vrx` | `%APPDATA%` | `$XDG_DATA_HOME`, or `~/.local/share` | `~/Library/Application Support` |
| Any other | `vrx-rs-test` | the same | the same | the same |

So a build from `cargo run` never touches what an installed VRX keeps. Neither uses `vrx`,
which is VRX 1's folder: a test in `settings.rs` holds that.

One VRX owns the folder at a time. `SettingsFile::open` locks the file `in-use` for as long as
VRX runs. A second VRX knocks at the socket `door` (`knock.rs`), the first one shows its
window, and the second one ends. A VRX that cannot take the folder for another reason runs
without it: it signs in nowhere, saves no settings and no history, and says on every page that
settings cannot be saved. Its log is a file of its own, if it can write one.

| In the folder | What | Code |
| --- | --- | --- |
| `settings.json` | Settings, and what the user keeps about friends | `settings.rs` |
| `settings.new` | The settings while they are written | `settings.rs` |
| `settings.unread.json`, `settings.unread-2.json` … | Settings VRX could not read | `settings.rs` |
| `in-use`, `door` | The lock, and the socket a second VRX knocks at | `settings.rs`, `knock.rs` |
| `history.db`, with `-wal` and `-shm` | Activity, friends, instances | `history/` |
| `history.damaged.db`, `history.damaged-2.db` …, with the same | A history that was damaged | `history/damaged.rs` |
| `copying.db`, `restoring.db`, `bringing.db` | A backup being made or checked, another app's history being read. Deleted afterwards. | `history/copies.rs`, `history/other_app.rs` |
| `pictures/` | Pictures from the platforms | `pictures.rs` |
| `background`, `background.new` | The user's background picture | `background.rs` |
| `logs/vrx.log`, `logs/vrx.older.log` | The log | `logbook.rs` |
| `logs/vrx.second.log` | The log of the last VRX that could not take the folder | `logbook.rs` |
| `backups/` | Backups, unless the user chose a folder | `backups/folder.rs` |
| `newer/` | A downloaded update | `updates.rs`, `crates/vrx-updates` |
| `<name>.<16 hex digits>.part` | A file `files::put` has not finished | `files.rs` |
| `pictures/…/<name>.new`, `newer/vrx-<random>.part` | A picture or a download that is not finished | `pictures.rs`, `crates/vrx-updates/src/packed.rs` |

Outside the folder:

| What | Where | Code |
| --- | --- | --- |
| `door`, when the way to the folder is too long for a socket, which has room for about a hundred letters | `vrx-<16 hex digits>` in `$XDG_RUNTIME_DIR`, or else in the temporary folder. The digits stand for VRX's folder. VRX only uses it when it belongs to the same user and nobody else can open it. | `knock.rs` |
| Sign-ins | The credential store | `crates/vrx-platforms/src/vault.rs` |
| Backups in a folder the user chose, saved backups, exports | Where the user put them | `backups/` |
| The entry that starts VRX with the computer | Windows: a value under `Run` in the user's registry. Linux: `autostart/<identity>.desktop` in the config folder, with a `TryExec` line so that desktops leave it alone once the program is gone. VRX 1's `autostart/vrx.desktop` becomes this one, but only if VRX 1 wrote it. macOS: `~/Library/LaunchAgents/<identity>.plist`. When the user turns it on in VRX, VRX also removes what Windows noted under `StartupApproved\Run` about it being off. | `startup.rs` |
| The AppImage | An update replaces the file VRX runs from. Until it is complete, `vrx-<random>.part` is beside it. | `crates/vrx-updates/src/install.rs` |
| The `.deb` | The system installs it, after the user gave the password. It takes the file into a temporary folder that only it can write to, checks it there and deletes it afterwards. | The same |
| The name alerts show on Windows | A key under `AppUserModelId` in the user's registry | `notices.rs` |

[INSTALL.md](INSTALL.md#uninstalling) says what an uninstall removes.

### Writing a file

Use `files::put` for a new kind of file. It writes beside the target under a `.part` name,
syncs, and renames. `put_new` does the same and fails when the name is taken.

On Linux and macOS only the user can read what VRX keeps: a file has the mode 0600 and a folder
0700. `files::put`, `files::new_file`, `files::private` and `files::make_folder` see to that, so
use one of them, not `fs::write` or `fs::create_dir`. When VRX takes its folder, `files::close`
sets the same modes for the folder and for what is right in it, because an earlier VRX left them
to the system. It never follows a link. On Windows the user's own folder is closed to others
already.

## settings.json

One JSON object, written with indentation. It has `format` and every field of `Settings`,
under the field's Rust name:

```json
{
  "format": 1,
  "theme": "…",
  "keep_for": "Quarter",
  "platforms": ["VrChat", "ChilloutVr"],
  "personal": { "VRC:usr_…": { "notes": { "VRC:usr_…": "…" }, "starred": [] } },
  "linked": []
}
```

`Store` saves 1 second after a change (`SAVE_AFTER` in `store.rs`), so that several changes
make one write, and once more when VRX ends. `SettingsFile::save` writes `settings.new`, syncs
it, and renames it over `settings.json`. Each save has a number, and an older one never
replaces a newer one.

### What is in it

A `Key` is a platform's short name, a colon and an ID: `VRC:…` or `CVR:…` (`data.rs`). The same
form names accounts, friends and worlds.

| Field | What it holds |
| --- | --- |
| `personal` | By the user's account: `notes`, `starred`, `favorite_worlds` (name and picture address), `alerts`, `alerts_off`, `gets_through`, each by friend or world |
| `linked` | People with several accounts: `accounts` (each `mine` and `friend`), `name`, `both_pictures` |
| `agreed_notes` | By account and friend: a SHA-256 of what the note said when VRX and the account last agreed. That is enough to see which side changed, and a deleted note can be read nowhere. A file with the words themselves is still read, and has the hash after the next save. About the account, so no backup has it. |
| `platforms`, `only` | The platforms that are on, and the one the pages show |
| `keep_for` | How long history stays: `Session`, `Month`, `Quarter`, `Year`, `Forever` |
| `account_notes`, `game_favorites`, `reads_friends` | What VRX may send to or read from the accounts |
| `backs_up`, `backup_every`, `backups_kept`, `backup_folder` | Automatic backups. No folder means `backups/`. |
| `backup_mark` | A random number that tells this VRX's backups from another's in the same folder. 0 is none yet. |
| `history_began_anew` | The history was damaged and a new one began: `file`, the name of the damaged one, and `is_seen`, whether the user closed the notice. Empty again once a restore brought a history back, which it does not while `keep_for` is `Session`. |
| `restored` | The number of the restore these settings are from. See [Restoring](#restoring). |
| `is_set_up` | The first-time setup is done |
| `updates_itself`, `channel`, `with_computer` | Updates, and starting with the computer |
| `window`, `window_at` | The window's size, screen and place |
| Everything else | How VRX looks and behaves: theme, pages, Dashboard, alerts, joining |

`personal` and `linked` together are `AboutFriends`. That part goes into every backup. It may
be 32 MiB at most, with 10,000 linked people and 64 accounts for one of them.

### Reading it

`Settings::read_well` starts from the defaults and takes one key at a time. A key it cannot
read keeps its default, and the others still count. On top of that:

- In `pages`, `dashboard`, `compact`, `hidden_pages`, `hidden_sections`, `alerts` and
  `alerts_off`, a word VRX does not know is left out, and the rest of the list stays (`known`).
- Numbers are brought into their range: `frost`, `hot_least`, `worlds_most`, `backups_kept`.
- A file without `is_set_up` is from somebody who has settings, so they get no setup.
- A file without `language` means English. The computer's language counts only without a file.
- Three keys fail to the safe side, because the default would do harm:

| Key | Unreadable | Missing | Why |
| --- | --- | --- | --- |
| `platforms` | None on | None on | The user may have turned one off. VRX signs in nowhere until they choose. |
| `keep_for` | `Forever` | `Forever` | A shorter time would delete history. |
| `account_notes` | Off | The default, on | A note must not go to an account the user kept it from. |

When `personal` is unreadable or missing, `agreed_notes` is emptied, too. Otherwise the missing
notes would look as if the user had deleted them, and VRX would delete them on the accounts.

### When the file is not as expected

| The file | What VRX does | The user sees |
| --- | --- | --- |
| Is not there | Starts with the defaults and the first-time setup, in the first of the computer's languages that VRX has, or English | The setup |
| Is no JSON object, or cannot be read | Starts with `Settings::lost()`: defaults, with the three safe values above. Keeps the file as `settings.unread.json`. | The setup, with a notice that names the copy |
| Has `personal` or `linked` that cannot be read | Reads the rest, starts those empty, and keeps the file as `settings.unread.json` | The same notice |
| Has a `format` above `FORMAT` | Reads what it knows. Never writes: `save` fails with `Unsupported`. | A notice to update VRX. Changes last until VRX closes. |
| Cannot be written (read-only, disk full) | Keeps the settings in memory, and tries again every minute and with the next change. The log says why, once. At the end VRX tries for three seconds. When that fails, the window comes back if no page has said so before. | A notice that settings cannot be saved |
| Belongs to another VRX that does not answer | Runs without the folder, with the defaults | The setup, then the same notice |

An unread copy is a second name for the same file where the disk allows it, and a copy
otherwise. It gets the first free name of `settings.unread.json`, `settings.unread-2.json` up
to `-99`, and VRX never writes over one. If the copy could not be made at load, `save` makes
it before it replaces the file.

### Adding to it

[DEVELOPMENT.md](DEVELOPMENT.md#add-a-setting) has the steps. These are the reasons:

- **A new field needs a default** in `impl Default for Settings`. Files without it read as
  that. Only the keys under [Reading it](#reading-it) differ.
- **Never rename a field or a word of an enum.** The old name would no longer be read, and the
  choice is gone. Keep the name and change only what shows on screen.
- **Never give a name a second meaning.** An older VRX may still write the first one.
- **The test `whatever_is_new_in_the_file_has_a_format`** compares everything the file can say
  with the list `SAID`. It fails for each new name and each new word. While no VRX with the
  current `FORMAT` is out, add them to the last list. After that, raise `FORMAT` and start a
  list of its own. A higher `FORMAT` is what stops an older VRX from writing the file and
  dropping the new part.
- **A new word in a list** that should survive an older VRX goes through `known`. Without it,
  one unknown word makes the whole key unreadable.
- **A new thing about friends** belongs in `Personal` or `Linked`, so backups carry it.
  `Personal` has `#[serde(default)]`, so older backups read without it. Check
  `AboutFriends::read` and its limits.

## history.db

A SQLite file. One thread owns the connection (`history/mod.rs`).

`application_id` is `VRXh` and `user_version` is the version of the tables, `VERSION` in
`history/tables.rs`. It is 2. `tables::look` reads both before anything in the file changes, so
the file of a newer VRX stays as it is to the last byte. Version 1 did not set the
`application_id`, so VRX knows it by its tables.

Then `prepare` sets: `journal_mode = WAL`, `synchronous = NORMAL`, `fullfsync` and
`secure_delete` on, and `auto_vacuum = INCREMENTAL` for a new file. After a cleanup, VRX gives
freed pages back and cuts the `-wal` file.

### The tables

All tables are `STRICT`. `platform` is `VRC` or `CVR`, and `account` is the ID of the user's
own account, so each account has its own history. Times are seconds since 1970.

| Table | One row is | Columns that matter |
| --- | --- | --- |
| `events` | Something a friend did | `id`: a time in microseconds, made unique. `friend`, `name`. `kind`: `online`, `offline`, `world`, `renamed`, `added`, `removed`. `world`: the world's name, never the instance. `before`: the earlier name. `at`. |
| `friends` | A friend on the list | `id`, `name`, which is empty while the platform names only the ID. `missed`: how many lists in a row they were not on. `since`: when they became a friend, if anybody saw it. `first_seen`: when VRX first had them on a list. |
| `names` | A name a friend had | `friend`, `name`, `until` |
| `worlds` | A world VRX looked up | `id`, `name`, `picture`, `at`. Deleted after 24 hours. |
| `stays` | An instance the user was in | `room`, `world`, `came`, `gone`, `last`, `is_here`. `log` and `line` tell a stay from all others of the account. VRChat: the game's log file, and where the stay begins in it. ChilloutVR: `live <time>` and a count. Brought in from VRCX: empty. |
| `met` | Somebody who was in that instance | `stay`, `person`, `name`, `came`, `gone` |
| `logs` | A game log file VRX has read | `file`, `began`, `until`: how far it is saved |
| `forgotten` | Until when instances were deleted, by the user or because they were too old or too many | `at`. A row with empty `platform` and `account` is for all accounts. Reading a log again brings nothing back. |
| `extra` | A named value | In `history.db`: `clock`, which is [what time it was at least](#how-much-stays) when VRX tidied last, and `restored` during a restore. A backup has the settings here. |

In code, an instance is a room and a visit is a stay.

### How much stays

- `keep_for` decides how old a row in `events`, `names` and `stays` may be. `friends` follows
  the friends list instead.
- While the computer's clock is wrong and ahead, everything looks too old. So somebody else has to
  say what time it is (`history/clock.rs`): every answer of a platform and of GitHub does. While none
  comes, VRX goes by the last one there was, and adds how long VRX has been open since. Before the
  first one ever, nothing is too old. While the clock is behind, VRX goes by the clock.
- `Session` saves none of these four and deletes what is in them, and in `logs`. `forgotten`
  stays.
- When a longer time follows, VRX saves what it has in memory, friends and entries. It passes
  over everything that is in the game's log files already, so nothing deleted comes back
  (`Reading::passes_over` in `rooms.rs`).
- 1,000,000 events and 100,000 stays at most. The oldest go first (`EVENTS_MOST`,
  `STAYS_MOST`).
- `Store::tidy` applies both, and the 24 hours for `worlds`. It runs once an hour, when VRX first
  hears what time it is, and when the user picks a shorter time.
- VRX keeps the last 300 events of each account in memory when it starts, and what happens then.
  Of more than 3,000 (`ENTRIES_MOST`) it lets the oldest go, which are on file. Of those, it still
  keeps the last one of each friend (`Data::let_go`).
- The order **Recent** on **Friends** asks the file once when the page opens, for the last time each
  friend did something (`LAST_TIMES`). What they do after that comes from memory.
- Each **Show older** on the **Activity** page reads 100 more from the file. They stay until the
  user leaves the page.

### When the file is not as expected

| The file | What VRX does | The user sees |
| --- | --- | --- |
| Is not there | Makes it, with all tables | Nothing |
| Has `user_version` 1 | Brings it to 2 in one transaction: all of it or nothing | Nothing |
| Has a higher version | Leaves it as it is. Keeps history in memory until VRX closes. Writes "The history cannot be saved" to the log. | A notice on **Activity** to update VRX |
| Is damaged, is no SQLite file, or is not VRX's | Sets it aside and begins a new one. See [below](#a-damaged-history). | A notice on every page that names the file, with **Restore…** and **Close** |
| Is damaged in a part that VRX only reads | What cannot be read is not shown. The log has SQLite's code. | A notice on **Activity** that the saved activity could not be read |
| Cannot be opened for another reason | Keeps history in memory until VRX closes | A notice on **Activity** that it cannot save |
| Is read-only, locked, or the disk is full | Still reads. Up to 500 writes wait and are tried again. Beyond that, the oldest additions are dropped. A deletion is never dropped. | A notice on **Activity** that fits: the disk is full, cannot save, still to delete, or a part is missing. When the user ends VRX before it is over, the same on every page |

A row whose `kind` VRX does not know is left out when reading. The other rows show.

### A damaged history

VRX sets a damaged file aside (`history/damaged.rs`) when it opens it, when a write finds the
damage, and when a restore does. The file and what SQLite has beside it get the first free name
of `history.damaged.db`, `history.damaged-2.db` up to `-100`. VRX never deletes or reads it
again. While it is open, VRX does this once. If the new file is damaged, too, the disk is the
reason, and the history stays as it is.

A new file takes its place (`connect_anew` in `history/mod.rs`). `Store::begin_history_anew` does
the rest:

- **What was deleted stays deleted.** The damaged file knew that, and a game's log still has the
  instances. So the new file begins with a row in `forgotten` for all accounts, with the time of
  now. Instances from before that do not come back, whether they were deleted or not. The one the
  user is in is saved from then on.
- **Nobody looks like a new friend.** VRX saves the friends and entries that are in memory.
- **The backups there are stay.** They have what is gone. `backup_mark` becomes 0, so VRX no longer
  counts or deletes them, and new ones get another mark. The next automatic backup is due at once.
  It is the newest in the list, and has only the new history. So the list and the question before
  a restore say **Made after your history was damaged** about each that has the new mark.
- **The user hears of it.** `history_began_anew` in the settings keeps the notice until **Close**,
  also after VRX was closed. A restore that brings a history back ends the notice and those words.

### Changing the tables

1. Raise `VERSION` and add a step to `bring_up_to_date` in `history/tables.rs` that turns the
   version before it into the new one. Look at how 1 becomes 2. It runs in one transaction with
   the new `user_version`. The test `other_tables_have_another_version` fails until you did, and
   until `SHAPES` has a line for the new tables. It compares them letter by letter, as `check`
   does with a backup.
2. Keep every earlier step. Somebody may come from any version.
3. Add a new table to `TABLES` if backups should carry it.
4. Decide what `check` in `history/copies.rs` does with a backup of the version before. Today
   it accepts `VERSION` only, and there has been one version of backups. After a change,
   backups people already have must still restore: check one as the version it is, then bring
   it up to date.
5. A new column with text is checked for length in backups by itself (`with_words`).
6. New data for a new `kind` needs no new version. Remember that an older VRX leaves such rows
   out.

## Backups

A backup is a copy of `history.db`, made with `VACUUM INTO`, whose `extra` table has one row
`settings` with `AboutFriends` as JSON. So it holds the history of every platform and account,
and all of `personal` and `linked`. It does not hold the rest of the settings, and no sign-in.
The IDs of the user's own accounts are in it.

| Name | Made |
| --- | --- |
| `vrx-backup-<mark>-<time>.db` | By itself, with history |
| `vrx-notes-<mark>-<time>.db` | By itself while `keep_for` is `Session`: no history in it |
| `vrx-safety-<mark>-<time>.db` | Before a restore, from what was there |
| `vrx-backup-<date>.db` | By **Back up…**, where the user saves it |

`<mark>` is `backup_mark` as 8 hex digits and `<time>` is UTC, as in
`vrx-backup-0a1b2c3d-20261226T021530Z.db`. VRX deletes only files with its own mark.

- VRX looks every 15 minutes whether a backup is due (`backup_every`), and keeps `backups_kept`
  of each of the first two kinds.
- A restore that worked deletes earlier safety copies (`clear_safeties`): those older than 7
  days, and beyond 5 the oldest. So somebody who tries one backup after another can still go back
  to what they had first. Without another restore, one goes with the automatic backups: after 7
  days, once `backups_kept` newer backups with history are there. When the computer's clock leaps,
  VRX still knows how old a copy is that it made since it opened. Beyond that it goes by what the
  platforms and GitHub say (`Store::time`): a copy gets the later of both times, and only the
  earlier of both makes one old.
- The list to restore from has the safety copies in VRX's own folder whatever their mark is.
- A copy is written to `copying.db`, checked like a backup that is to be restored, and only
  then put in place.
- The folder may not be inside the folders of VRCX, CVRX or VRX 1, where games save, in a
  Steam library, or in VRX's own folder outside `backups/` (`backups/folder.rs`).

### Restoring

`check` in `history/copies.rs` decides whether a file is a backup. It refuses a file that:

- is larger than 4 GiB, or does not have VRX's `application_id`
- has a higher version (the user hears that a newer VRX made it)
- does not have exactly the tables, indexes and columns this VRX makes
- has text longer than 64 KiB, more than 200,000 friends, or fails SQLite's integrity check
- has rows in `met` without their stay, or no readable `settings`
- has an `id` in `events` so high that new ones could run out

The file is copied to `restoring.db` first and opened so that nothing in it can run. Then:

1. VRX makes a safety copy of what is there now. It goes to `backups/` when it cannot be written
   to the chosen folder. When the history is damaged, VRX sets it aside, and the copy has only
   `AboutFriends`.
2. `replace` swaps the tables in one transaction. A backup without history leaves the history
   as it is, and so does `keep_for` when it is `Session`. `forgotten` is merged, so a game's log
   does not bring back what the user deleted. What is in the backup does come back.
3. The same transaction writes the backup's `AboutFriends` to `extra` as `restored`, with a
   number.
4. `Store::take_over` puts them into the settings, with that number in `restored`. Once
   `settings.json` is saved, the row in `extra` is deleted.

What is older than `keep_for` says goes with the next `Store::tidy`. The question before a
restore says so, and the answer does when the backup had something older (`Restored::has_older`).

If VRX is cut off between 3 and 4, it finds the row at the next start and finishes. That is why
`extra` exists in `history.db`.

## The export

**Export…** writes `vrx-export-<date>.json` where the user saves it (`backups/export.rs`). It
is for other programs, and VRX never reads it back.

```json
{
  "app": "VRX",
  "format": 2,
  "exportedAt": "…",
  "platforms": {
    "<platform>": {
      "friendsListLoaded": true,
      "gameFavorites": "included",
      "friends": [
        { "id": "…", "name": "…", "favorite": true, "favoriteGroups": [], "note": "…" }
      ],
      "favoriteWorlds": [
        { "id": "…", "name": "…", "favorite": true, "favoriteGroups": [] }
      ]
    }
  },
  "linkedFriends": [{ "name": null, "accounts": [{ "platform": "…", "id": "…" }] }]
}
```

`gameFavorites` is `included`, `off` or `unavailable`. The last one also stands for a platform on
which the user has more favorites than VRX reads, or one that is gone. What VRX has of them is in the file, and the
answer on screen says that some are missing. Only accounts that are signed in are in it, and nothing
says whose accounts they are. `friends` also has people who are not in the friends list, but have a
note, a star or a place in a favorite group of the game. Their `name` is null, and so is that of a
world whose name VRX does not know. While the friends list of a platform is not loaded, or only a
part of it, `friendsListLoaded` is false, and the answer on screen names the platform. VRX 1 wrote
format 1. Raise `FORMAT` in `export.rs` when the file is put together in another way.

## Bringing in another app's history

**Bring in from VRCX** reads the tables `gamelog_location`, `gamelog_join_leave` and the account's
`_friend_log_history` (`history/other_app.rs`). VRX copies the file to `bringing.db`, opens the copy
read-only, and deletes it afterwards. It refuses while the other app has unsaved changes beside its
file. One that was cut off leaves such changes behind, too, until somebody opens and closes it, and
VRX cannot tell the two apart. It also refuses before VRX knows who the friends are: it saves the
date somebody became a friend only for them. When some of them did not come yet, the answer on screen
says so, and doing it again later adds the rest. That date is taken however old it is, if VRX has
none.
Names and stays older than `keep_for` are left out, by [the same time](#how-much-stays) as
everywhere. Nobody is in an instance twice at the same time. So a stay is not added when VRX has one
in the same instance that overlaps with it, or one from the user's own log that began within 60
seconds of it. The other app has one log for everybody who plays on the computer. When the user was
only a guest in somebody else's instance, each time they came is a stay of its own.

## pictures/

`pictures/<VRC or CVR>/<hash>-<width>x<height>`: a JPEG, or a PNG when the picture has
transparency. The hash is SHA-256 of the account and the picture's address, so no file name
says who or what it shows. The one for a card is large enough for the widest card, so VRX does
not ask for it again when the window gets wider. A picture is used for 14 days. Once an hour
VRX deletes what is older, and the oldest beyond 128 MiB or 4,000 files. Signing out deletes the
platform's folder. A file that is missing or cannot be decoded counts as not there.

## background

The picture the user chose, resized and saved anew, so what a camera wrote into the original
is not in it. The original is not touched. **Remove** deletes VRX's copy. When the copy cannot be
read, VRX shows no picture, writes a line to the log and says so under **Background picture**.

## The log

`logs/vrx.log`. At 256 KiB it becomes `vrx.older.log`, which replaces the one before, and a
new file begins. Each line is the local time and a sentence. A VRX that could not take the folder
writes `logs/vrx.second.log` instead, which begins anew each time. Its first lines say why.

The log must never say who the user or a friend is. The code holds that by its types:

- `logbook::write` takes fixed text only.
- `logbook::write_why` takes a reason that is `Harmless`. An I/O error gives its kind and the
  system's number, not its words, which can name a folder. A SQLite error gives its code. A
  problem with a platform gives the platform and the kind of problem.
- A message from a library is written only if it is a fixed string. Anything with a value in
  it becomes "something is wrong", with the place in the code.
- The platform crate's own lines (`CHECKED`) hold the place of the request in the code, a
  status number or the name of a missing field. No address and no answer.
- A crash writes the file and line, and its message only if that is fixed text.

To write something new, give it a `Harmless` reason whose words VRX chooses. Do not implement
`Harmless` for a type that carries a name, an ID, an address or a path. The tests at the end
of `logbook.rs` show what must not get in. [DEVELOPMENT.md](DEVELOPMENT.md#find-a-mistake)
says how to use the log.

## newer/

The update VRX fetched, until it is installed: with **Restart to update**, or when VRX ends. A
`.deb` waits for the button. VRX empties the folder when
nothing newer is out. The file is checked against its SHA-512 before it is used
(`crates/vrx-updates`). [RELEASING.md](RELEASING.md) describes the packages.

## The credential store

`SystemVault` keeps one entry for each platform: the service is the app's name (`VRX`, or
`VRX Preview` for a build that is not released), the user is the platform's name, and the
secret is JSON with `id`, `name` and `key`. An entry VRX cannot read counts as no sign-in, and
signing in replaces it. If the store does not answer, the sign-in lasts until VRX closes. On Linux
another program is the store, so VRX looks for it each time, and finds one that opened later.

Windows lists an entry as `VRChat.VRX`, and a password store on Linux as `keyring:VRChat@VRX`.

A password is handed to the platform's sign-in and kept nowhere. Do not add a field to the
entry without need: Windows holds 2,560 bytes at most.

## Reading other programs' files

VRX reads from games and other apps, and never writes there:

| File | Read by | When |
| --- | --- | --- |
| VRChat's log files | `rooms.rs`, `crates/vrx-platforms/src/vrchat/log.rs` | Every 5 seconds while signed in and `keep_for` is not `Session`. The 8 newest files. |
| VRCX's file | `crates/vrx-platforms/src/vrchat/elsewhere.rs`, `history/other_app.rs` | On a press: for its sign-in, or for its history |
| The ChilloutVR game's saved sign-in, and CVRX's | `crates/vrx-platforms/src/chilloutvr/elsewhere.rs` | On a press |

ChilloutVR has no log to read. Its instances come from the live connection.

A sign-in found this way goes to the credential store and into no file.
[PLATFORMS.md](PLATFORMS.md) says what a new platform has to bring.

## Before you add a file

- Does it hold something about a person? Then say in [PRIVACY.md](PRIVACY.md) what, for how
  long, and how to delete it. Signing out or **Clear** may have to delete it.
- Put it in VRX's folder and write it with `files::put`.
- Give it a version from the start, and decide what a damaged and a newer one do. Follow
  `settings.json` and `history.db`: keep what cannot be read, and never write to what is newer.
- Should it move to a new computer? Then it belongs in the backup, not beside it.
- Add it to the table at the top of this page, and to
  [INSTALL.md](INSTALL.md#where-the-files-are) if users should know it.
