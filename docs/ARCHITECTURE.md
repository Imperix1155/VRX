# How VRX is built

This is for people and AI agents who change VRX. It says which part does what, how the parts talk
to each other, and what breaks when a rule is broken. The rules for a change itself are in
[AGENTS.md](../AGENTS.md).

Paths to code are below `crates/vrx-app/src/`, unless they begin with the name of a crate:
`vrx-ui/src/ui.rs` is `crates/vrx-ui/src/ui.rs`.

## The parts

VRX is one program, split into the crates in `crates/`. Of these, a crate uses only the ones in the
last column. The tests of `vrx-ui` use `vrx-platforms`, too.

| Crate | What it is | Uses |
|---|---|---|
| `vrx-core` | Plain values: people, places, who may join, worlds, secrets. No network, no window. | None |
| `vrx-platforms` | Everything VRX says to VRChat and ChilloutVR, and the credential store. No window. | `vrx-core` |
| `vrx-ui` | The look: tokens, glass, controls, languages. It asks for nothing. | `vrx-core` |
| `vrx-updates` | Finds, checks and installs a newer VRX. | None |
| `vrx-licenses` | The licenses of everything VRX is made of. | None |
| `vrx-app` | VRX itself: what it knows, its pages, its files, its start and end. | All above |
| `vrx-gallery` | Shows the pieces of `vrx-ui`. Not part of VRX. | `vrx-core`, `vrx-ui` |
| `vrx-release` | Helps to publish a version. Not part of VRX. | `vrx-updates` |

- **Only `vrx-platforms` talks to a platform.** The rest sees the trait `Adapter`, never an
  address or a field of an answer. [PLATFORMS.md](PLATFORMS.md) describes it.
- **Platforms are data, not cases.** `vrx-core/src/platform.rs` lists them with their name and
  what they support. Pages ask `platform.supports(...)` and go through the platforms that are on.
- **Looks live in `vrx-ui`.** Pages put pieces together and style nothing. See
  [DESIGN.md](DESIGN.md).

`vrx-ui/tests/tokens_only.rs` fails when code elsewhere names a platform or styles something.

## The rules that hold it together

1. **Nothing waits on the window's thread.** That thread draws and takes presses. A request, a
   slow file or another program on it freezes the window. The start and the end are exceptions:
   `take` in `start.rs` waits for another VRX before there is a window, and `Store::save_now`
   writes the settings when VRX ends.
2. **Only the window's thread changes what VRX knows.** Other threads get copies and give back
   values. So friends and settings need no locks.
3. **A place that a friend hides is shown nowhere.** `Friend::place` is private, and
   `Friend::whereabouts` alone decides who may see it. Pages, alerts, history and **Join** read
   it there. `place_mut` is for adding what VRX learns about the world, never for showing it.
   Whoever VRX lost sight of (`Friend::lose`) does not hide: it says nothing about where they are.
4. **What VRX does not know, it does not guess.** A kind of instance it does not know is
   "unknown", not the closest one.
5. **A change is sent once.** Nothing sends it again by itself.
6. **Every request to a platform goes through its gate.** See [One request](#one-request).
7. **Work belongs to an account.** When it signs out, everything in its name stops, and answers
   that still come are thrown away.
8. **Every case is named.** A `match` over VRX's own kinds has no `_` arm. When somebody adds a
   kind, the build fails in each place that has to handle it.

## What VRX knows

`Store` in `store.rs` holds the state of the app. It is a GPUI global, so any page can
read it with `Store::of(cx)`.

| In it | What that is | File |
|---|---|---|
| `data` | Friends, worlds, instances, profiles, inbox, the newest activity | `data.rs` |
| `accounts` | Who is signed in where | `accounts.rs` |
| `links` | One link per account: live connection, list of friends, look-ups | `link.rs`, `live.rs` |
| `asks` | What was asked for the screen, and when | `asks.rs` |
| `acts`, `play` | What the user pressed for and is under way | `acts.rs`, `play.rs` |
| `settings` | What the user chose, and what they keep about friends | `settings.rs`, `linked.rs` |
| `history` | The way to the history file | `history/` |
| `pictures`, `background`, `backups`, `updates` | What their names say | The same names |
| `computer` | What VRX wants from the system, as the trait `Computer` | `play.rs`, `system.rs` |
| `page`, `details`, `popup` | What is open | `store.rs` |

`Ui` in `vrx-ui/src/ui.rs` is a second global: theme, language, platforms. That is all the pieces of
`vrx-ui` know of the app. `Store::show_settings` fills it.

**Change the store through its functions.** They redraw the window and do what has to follow:

| Function | For | What else it does |
|---|---|---|
| `Store::change` | Anything on screen | Redraws |
| `Store::show` | Anything that may need something new from a platform | Redraws, and asks for that |
| `Store::go`, `Store::open` | Opens a page, or the details of something | The same |
| `Store::ask`, `Store::close_top` | Opens a popup, or closes what is on top | The same |
| `Store::change_settings` | A setting | Also saves it, and starts or stops what depends on it |

Whoever uses `global_mut` instead has to call `cx.refresh_windows()`. Friends change through
`Data::friends_mut`, which also throws away the lists made from them.

**Names of things.** A `Key` is a platform and the platform's own id. An id alone is not unique.

**What the user keeps about a friend** (note, star, alerts) belongs to the user's own account that
has this friend. Accounts that are linked as one person share it: `Settings::keep` writes it for
each of them, so nothing is lost when the user unlinks them.

**The note on the account** is a second one, which the game can change. `account_notes.rs` compares
the two with what both said last, and asks the user when both changed. Read its first lines before
you touch notes.

### How the screen follows

`Shell` in `shell.rs` is the window. Each time it draws, it opens what the store says is open. A
page is a view that lives until another page opens, and what it holds goes with it. What should
stay belongs in `Store`, such as the search on **Friends**. During the first-time setup
(`Store::setup`), the setup stands in the place of every page.

A redraw builds the whole page again, so a page does no long work in it:

- `Data::people` keeps its list until a friend, a link or a favorite changes.
- **Friends** keeps its sorted lines together with everything they depend on (`Asked` in
  `pages/friends.rs`). If you add something they depend on, add it there, or the page shows old
  lines.
- `long_list` and `long_card_grid` build only the rows in sight.

## One request

`Connection::ask` in `vrx-platforms/src/connection.rs` sends a `Question` for a `Caller`. The
caller says whose sign-in it is, how urgent it is, and how to stop it. This `Question` is one
request, and only `vrx-platforms` knows it. The one in `asks.rs` is
[something else](#what-a-page-needs).

1. The question waits at the platform's gate (`vrx-platforms/src/gate.rs`). The gate leaves time
   between two requests, and only a few can wait for their answers at once. `Urgency` says who is
   next: `Now` for what the user looks at, `Soon` for what VRX needs to show what is true, `Later`
   for what is only nice to have.
2. What a user can do again and again has a limit of its own, its `Pace`. A change also waits
   until the one before it is answered.
3. When its turn comes, it goes out or was called off, never both. `Sent` decides that in one
   step. It also numbers what goes out, so that an older answer cannot replace a newer one.
4. It goes out once, over a secure connection. The connection follows no redirects.
5. Back comes an answer or a `Problem`. When the platform wants a pause, the gate closes for
   everything. When it fails several times in a row, VRX leaves it alone for a while. An answer also
   says what time it is, which `Counts::time` keeps for
   [what is too old](DATA.md#how-much-stays).

[REQUESTS.md](REQUESTS.md) has every number. `vrx-platforms/src/account.rs` lists every `Problem`,
`Problem::passes` says which may be gone in a minute, and `why_not` in `acts.rs` puts them into
words for the user. Two need care:

- `Problem::Ended` sounds as if the sign-in is over. Whoever gets it calls `Links::doubt`, which
  asks the platform once. Only a clear no signs the user out.
- `Problem::Unsure` means that a change may have happened. Do not send it again. Mark what VRX
  knows about it as old (`doubts` in `acts.rs`), and VRX reads it the next time it is on screen.

Most pictures come from file hosts. They go through `vrx-platforms/src/download.rs`, never with a
sign-in, and through a gate of their own.

## One piece of news

A friend goes to another world. This is how it gets to the screen:

1. **The connection.** `stay_connected` in `link.rs` runs the adapter's `listen` on a thread of
   its own. That reads the socket until it ends and says why. `stay_connected` waits and opens the
   next one.
2. **Into VRX's words.** The platform's own `news.rs` in `vrx-platforms` turns the message into
   `News`. A message that VRX does not know becomes nothing. From here on, no code knows how a
   platform puts it.
3. **To the window's thread.** The news goes through a channel with room for 256. When that is
   full, VRX stops listening until there is room again. What came together is taken in together,
   for one redraw.
4. **What it means.** `hear` in `link.rs` gives each one to `Live::hear`. `Live` knows how the
   friend was before, and `Live::note` decides what happened. A place that the friend hides is in
   none of it.
5. **What follows.** `settle` in `link.rs` puts it into the data, tells `alerts.rs`, saves it in
   the history, and looks up the name of a world that VRX does not know.
6. **The screen.** The window draws again. `Data::people` was thrown away in step 4, so the page
   builds it anew.

Three things here break easily:

- **The list of friends and the live connection overlap.** Something can happen while the list is
  on its way. What came after VRX asked for the list is newer than the list. Take `Live::now`
  before you ask, and give it to `Live::read` with the answer.
- **Not everything that arrives is new.** After it connects, VRX hears how things are already.
  That is no reason for an alert. `Live::hears_news` and `Live::knows_rooms` say from when on it
  is.
- **One missing name does not end a friendship.** VRX says that a friend is gone when two whole
  lists in a row are without them. After the first one, nobody can join them. An empty list where
  there were friends proves nothing, however often it comes. Only the last friend can go that way,
  and only after the platform said that the list changed. Whoever the platform names without saying
  more (`Roster::only_named`) is still a friend. After an empty list, whoever is on the next one is
  new only when the user accepted their request, because the empty one can have been the mistake.
  When it is not clear, VRX says nothing: that is better than a wrong entry.

## One press

### Something for the platform

The user presses **Unfriend** in the details of a friend and says yes to the question.

1. The popup calls `Acts::part` in `acts.rs`. It checks that this is a friend, and not the user.
2. `Acts::send` remembers that this is under way. Until it is done, the same press does nothing,
   and the details say that VRX is sending it.
3. `act` takes a `Caller` from the link of the account and calls `unfriend` of the adapter away
   from the window. It waits at the gate like everything else.
4. The answer comes back to the window's thread. If the account signed out in between, it is
   thrown away.
5. If it worked, VRX gives itself `News::Removed` through `link::hear`. That is what the live
   connection says, too, so the data, the history and the page follow in the usual way.
6. If VRX is unsure, it says so, and reads the list of friends again as soon as it may.
7. `Store::say` shows one sentence at the bottom of the window.

Nothing on screen changes before the platform has answered. Keep it that way for a new action.

### Join

Between the press and the game, a friend can hide or leave, and the game can open or close. So
`Play::join` in `play.rs` checks at each step:

1. `Destination` remembers what the user pressed on: a friend, friends who are together, an
   invite or an instance. `Destination::now` says whether it still leads there.
2. `may_open` checks that the link starts this game and nothing else.
3. VRX looks whether the game is open. That decides what **Join** does (`Ways`): start the game,
   give it the link, or have the platform send an invite. If the question said something else,
   nothing happens, and the question comes back.
4. `Trip::watch` calls it off as soon as it leads nowhere anymore, until the game has the link.

On Windows, VRX gives the link to an open game over a pipe (`pipe.rs`). A game can take the call
and say nothing. Code that waits there cannot be stopped without `unsafe`, but a program can end.
So VRX starts itself a second time with `--talks-to-game`, without a window, for that one call.
When the game got the link and does not answer, VRX sends no invite, or the user could end up
there twice.

## What a page needs

Pages ask for nothing. `wanted` in `asks.rs` lists the `Question`s of the open page and its
details, and `Asks::look_after` compares them with what is there:

- What comes on screen and is missing or old is asked for. While it stays there, it is not asked
  for again.
- What leaves the screen before it went out is called off.
- When nobody sees the window, or it shows the first-time setup, nothing is wanted.

A page reads the answers from `data`. `Asks::answer` says whether one is on its way, here or
failed. A page says that a list is empty only when a platform said so. For something new, add a
`Question`, say how it is asked and where it is wanted, and write it into
[REQUESTS.md](REQUESTS.md).

Pictures work in a similar way. A page calls `Pictures::get` while it draws, and gets the picture
or nothing. After the drawing, `Pictures::load` fetches what was missing, the last one asked for
first, and the window draws again.

## Threads and time

| Thread | What it does |
|---|---|
| The window's | Draws, takes presses, changes `Store` |
| One for each job (`away` in `link.rs`) | A question to a platform, a sign-in, a picture, looking for open games |
| One per account | The live connection |
| One | Everything with the history file (`history/mod.rs`) |
| One while it lasts | A backup, a restore, or bringing in another app's history |
| One where a platform's game writes a log | Which rooms the user was in (`rooms.rs`) |
| One | Waits for a second VRX (`knock.rs`) |
| Two more on Linux | The icon beside the clock (`tray/linux.rs`) and alerts (`notices.rs`). Both talk to the desktop over D-Bus. |
| GPUI's shared ones | Saving the settings |

**How work stops.** GPUI's `Task` stops when it is dropped, but a thread that waits for an answer
does not notice. `Stop` is for that. Each link has one, and what it asks gets that or a part of
it. When the link goes, all of it stops. Each seat of an account has one, too, for what it asks about
a sign-in. What waits in line or for news looks at it every second, and a request that is out already
ends by itself. A `Task` that nobody keeps needs `detach()`, or it ends right away.

**What happens by itself.** `a_minute_passed` in `start.rs` runs every minute, and `Links::minute`
does what is due. While nobody sees the window, it does less. Waits between requests are a little
longer at random (`with_jitter`), so that many copies of VRX do not ask at the same moment. After
the computer slept, `Links::wake` opens each live connection anew, because an old one can look open
and never say anything again. On macOS and Linux the clock that VRX waits by stands still in a
sleep. `Links::slept` moves back whatever VRX remembers the time of, so that it gets old all the
same. After 10 minutes or more (`PLACES_LAST` in `link.rs`), VRX also forgets where friends are
until the next list or connection says it. VRX sees a sleep by itself every minute, too, because a
system does not always say that it woke up. Take the time from `cx.background_executor().now()` where
a test should be able to move it.

**What VRX does not know.** Who is online, and where, can be known, on its way or missing. When only a
part of the friends list came, it is known in part: right for whoever is here. `Links` keeps that for
each platform (`Links::places`), and `Sources::places` puts it together for a page. Only when all of
it is known may a page say that there is nothing. `Sources::count` writes "…" where a zero would be a
guess, and `Sources::notices` and `sources::unseen` say why something is missing.

The Inbox goes only by the live connection (`Sources::live`). A platform that repeats what waits there
(`repeats_inbox`) does so after each break, so until then VRX does not know whether that is nothing.

## Accounts

Each platform that is on has a `Standing` in `accounts.rs`, such as signed in, needs a code or
unreachable. After each change, `Links::follow` makes the links match. Nothing else begins or ends
a link. When somebody else signs in, it also forgets what belonged to the account before.

- One job per platform at a time, and always to its end. Otherwise a new key could be lost before
  it is saved. That is why a platform that is turned off keeps its seat until its job is done, and
  as long as the computer still has a sign-in that the user wanted to be rid of (`Seat::stays`). What
  still waits in line then does not go out. So a saved sign-in is left alone until the platform is on
  again, and so is the key that a code just gave: no code works twice.
- The sign-in is in the credential store of the computer (`vrx-platforms/src/vault.rs`). A `Secret`
  is never printed and is wiped from memory. The password goes to the platform and nowhere else.
- When a platform cannot be reached, the user stays signed in and sees what VRX knows.

[PRIVACY.md](PRIVACY.md) says what stays on the computer and what does not.

## Files

[DATA.md](DATA.md) describes each file. What to keep in mind when you change code:

- **One VRX has the folder.** It holds a lock on the file `in-use`. A VRX without that lock saves
  nothing and signs in nowhere.
- **A file is replaced, never changed halfway.** VRX writes a new one, waits until it is on the
  disk and gives it the name of the old one. `files.rs` does that. The settings do it themselves.
- **Settings are saved one second after the last change,** and again every minute while that does
  not work. Each save has a number, so a slow one cannot replace a newer one. A choice that VRX
  cannot read goes back to its default and leaves the others alone. For three of them the default
  could do harm, so they take [a safe value](DATA.md#reading-it).
- **VRX never writes over the settings of a newer VRX.**
- **The history file has one thread,** which does everything in the order it was asked to. When
  the file is damaged, VRX [sets it aside and begins a new one](DATA.md#a-damaged-history). When it
  does not open for another reason, the history is in memory until VRX ends.
- **What the user deletes stays deleted.** What was read before a deletion can arrive after it. So
  `remember` in `link.rs` compares `History::deletions` and reads again.
- **A backup is a copy of the history file,** with what the settings keep about friends in it.
  `backups/` decides when and where, and `history/copies.rs` makes it and puts it back.
  [DATA.md](DATA.md#restoring) has the steps of a restore.
- **The log is for bug reports.** `logbook::write_why` takes a sentence of VRX's own and a reason
  that is `Harmless`. Nothing about a person can get in, not even by mistake. Keep it like that.

## One start and one end

`main.rs` first looks whether this start is for something else: on Windows [the call to a
game](#join), on Linux what VRX 1 still wants from its own program after this one took its place
(`first.rs`). Then it starts GPUI, and `open_app` in `start.rs` does the rest, in this order:

1. **Take the folder.** If another VRX has it, this one knocks. The other one shows its window,
   and this one ends. If nobody answers within 5 seconds, this one opens and saves nothing.
2. **Log and listen.** A VRX without the folder has a log of its own there. One that has it
   answers from here on when another one knocks. That comes before anything slow, because people
   who see nothing yet open VRX again.
3. **Put the `Parts` together:** accounts, history, pictures, background, backups, updates, the
   computer and the settings. Tests give other parts to the same code.
4. **`set_up`** loads the fonts and keys, makes the two globals and starts the clock.
5. **`Backups::finish_restoring`** looks whether VRX ended in the middle of a restore. If the
   settings file did not say everything about friends, no setting is saved until that is known.
6. **`Accounts::follow_switches`** checks the saved sign-ins. For one that works, `begin` in
   `link.rs` reads from the history who was a friend last time, and then connects.
7. **The window** opens, unless VRX started with the computer and the user wants it in the tray.
8. **The tray icon** appears. While it is there, VRX goes on without its window, and alerts still
   come. Without one, the window always opens, and closing it ends VRX. On Linux the icon comes and
   goes with the panel that shows it. When it is gone for 20 seconds and there is no window, the
   window opens. Closing the window within these 20 seconds does not end VRX right away: it waits
   20 more, and when the icon comes by then, VRX stays.

`leave` in `start.rs` ends VRX. It saves everything first, because GPUI gives the code that runs
at the end only 200 milliseconds. `undone.rs` knows what is not done by then: settings or activity
that are not saved, something the user deleted that is still in its file, a sign-out that is not
over, a backup that did not work while nobody saw VRX. `undone::wait` gives what VRX tries again by
itself three seconds, and a backup that the user pressed for as long as it takes. The history does
one thing after another, so a backup that is due and has begun is finished first, too. What is left
after that and was not said before, `undone::may_end` has every page say, and the window comes back.
Whoever quits again after that wants to. When something works in between and goes wrong once more, VRX
says it once more. **Restart to update** goes the same way. `on_app_quit` saves once more, for when
the computer ends VRX.
A newer VRX that waits is installed after that, as the last thing: its installer ends what is left
of this one. On Linux, **Restart to update** puts the newer one in its place while VRX still runs,
so that VRX can say when that did not work. A `.deb` only goes this way. Until all of it has arrived
there, the user can pick another channel, and then nothing is installed.

A build is a preview unless `VRX_RELEASED` is set. On GitHub only
[packages.yml](../.github/workflows/packages.yml) does that, and the release workflow runs it. A
preview has its own name, folder and sign-ins, so it can be open beside VRX. It installs no
updates, and neither does a VRX that cannot save.

## Alerts and updates

`alerts.rs` hears of everything the live connection brings, right after the data has it. It asks
a platform for nothing. It leaves out what is not new, keeps the number down, and waits up to 10
seconds for the name of a world, also of a hot instance. By then the friend may hide or be gone, so
it looks again before it speaks.

`updates.rs` decides when VRX looks for a newer one, and what happens with it. `vrx-updates`
finds, downloads, checks and installs it. It checks the file again right before it is used. A
version that waits stays until all of a newer one is here.
[RELEASING.md](RELEASING.md#how-vrx-finds-a-newer-one) has the times, channels and steps.

## Where tests take over

Behind these traits, a test can put something that pretends:

| Trait | What is behind it |
|---|---|
| `Adapter` in `vrx-platforms` | A platform |
| `Vault` in `vrx-platforms` | The credential store |
| `Computer` in `vrx-app` | Games, files, alerts, installing an update |
| `Source` in `vrx-updates` | Where newer versions come from |

The feature `pretend` of `vrx-app` brings all four, for pictures and tests. The real app is built
without it. [DEVELOPMENT.md](DEVELOPMENT.md) says how to use them.

## What GPUI cannot do

GPUI draws VRX. These are the limits of version 0.3.0 that VRX works around. The code looks
strange without the reason. Take one out only when an update makes it needless and you have seen
that in the real app.

| Limit | What VRX does | Where |
|---|---|---|
| On macOS, opening a window while the program starts waits forever. | Opens it in a task right after. | `vrx-ui/src/launch.rs` |
| Gradients are straight and have two colors. | Draws the background and the light on glass as pictures, once per look. | `vrx-ui/src/canvas.rs` |
| Each blur costs a pass over the whole window. | Panels, cards and strips blur only on the background, not on other glass. They find out by themselves. Sheets and popups always blur, chips never. | `vrx-ui/src/frost.rs`, `vrx-ui/src/style.rs` |
| A shadow is also under its piece, where glass shows it. | Draws shadows with a hole. | `vrx-ui/src/canvas.rs` |
| Text that did not change can be drawn on one line, though it needs two. | Every piece puts its words into `written`, which writes them again when they were measured for another width than their box has. Words on one line are written again when they were cut, have no room, or have to move to the middle or the end. | `vrx-ui/src/kit/written.rs` |
| On a screen that draws everything larger or smaller, words keep the size they had on the last one, and run out of their buttons. | Says that there are new fonts, and brings none, so all words are measured again. | `vrx-ui/src/kit/written.rs` |
| A picture in the flow keeps its own shape, and hangs out of a box that is less tall. | A picture that fills a box is `absolute` in it. | `vrx-ui/src/kit/pictures.rs` |
| Text cannot be turned. | Turns the outlines of the letters. | `vrx-ui/src/upright.rs` |
| macOS thickens words. | Turns that off before the first word is drawn. | `vrx-ui/src/ui.rs` |
| Scroll areas have no bar and no keys. | Brings both, and follows the keyboard. | `vrx-ui/src/kit/scroll.rs` |
| Arrow keys do not go from row to row in a long list. | Takes them there, and keeps the keyboard in sight. | `vrx-ui/src/kit/keyboard.rs` |
| Tab leaves an open popup. | Keeps the keyboard in, and puts it back after. | `vrx-ui/src/kit/keyboard.rs` |
| The keyboard is on nothing when what it was on goes away. | Finds what is nearest to it. | `vrx-ui/src/kit/places.rs` |
| Screen readers find no plain words. | Gives them an id and a role, and says new ones. | `vrx-ui/src/kit/reader.rs` |
| A screen reader presses where a thing is, and not the thing. | Hears the press itself, also for what is out of sight. | `vrx-ui/src/kit/reader.rs` |
| Tab and screen readers skip a box to type in. | Tells GPUI about each one. | `vrx-ui/src/kit/fields.rs` |
| There is no box for passwords. | Shows marks, each as long as its letter, because the box counts places in what it shows. Stops undo, copy and cut. | `vrx-ui/src/kit/fields.rs` |
| The hint in an empty box can be marked like text. Cutting or copying it ends the program. | Stops both while the box is empty. | `vrx-ui/src/kit/fields.rs` |
| Undo loses count when an input method types, as for Japanese. It leaves half a word, or ends the program. | Remembers the whole text of each step itself. | `vrx-ui/src/kit/undo.rs` |
| Shift with Home or End only moves the caret, and Ctrl+Y does nothing. | Marks to the start or the end of the line, and does it again. | `vrx-ui/src/kit/keyboard.rs` |
| What an input method types next takes the place of an unfinished word, however long ago somebody left it. | Makes that word ordinary text when the keyboard leaves the box. | `vrx-ui/src/kit/fields.rs` |
| A blinking caret draws the whole window. | Lets it stand still while the window is not active. | `vrx-ui/src/kit/fields.rs` |
| It does not know that the user wants less motion. | Asks the computer whenever the window comes to the front. | `system.rs` |
| On Windows, the title bar follows the computer's theme only. | Colors it itself, after GPUI did. | `start.rs`, `system.rs` |
| On Windows, alerts make no sound. | Asks Windows for them itself. | `notices.rs` |
| On Linux, a newer alert does not take the place of the older one about the same, old ones never go, and a desktop can read a name as more than letters. | Asks the desktop for them itself. | `notices.rs` |
| The smallest size of a window is fixed when it opens. | Takes one that fits every screen. | `start.rs` |
| On Windows, half of the window's frame is above the corner that GPUI is given. | Leaves room for it. | `start.rs` |
| On macOS, a window's size has the title bar in it, but not when it opens. | Remembers the inside. | `shell.rs` |
| On Windows, it cannot draw without a window. | Makes pictures of pages on macOS and Linux. | `vrx-app/examples/pictures.rs` |

GPUI also brings the manifest that Windows wants. `vrx-app/build.rs` adds an icon and a
version, never a second manifest.

### Updating GPUI

The packages `gpui-ce`, `gpui_ce_platform` and `gpui_ce_elements` are pinned to one version and
change together. `windows` has to be the version that GPUI has. Dependabot leaves all of them
alone.

1. Update them in a pull request with nothing else in it.
2. Make the pictures before and after, and compare them.
3. Go through the table above.
4. Open VRX on each system. Type, press Tab, open a popup, look at an alert, and move the window
   to another screen.

## Why it is like this

The reasons for plain code that waits and for one store are read from the code. The owner has not
confirmed them yet.

**Why `gpui-ce`.** VRX's look is frosted glass, so a piece has to blur what is behind it. The
community edition of GPUI can do that on Windows, macOS and Linux. The original GPUI 0.3.0 has no
such blur. The price is that ready-made pieces for the original GPUI may not work with it. It is
not at version 1 yet, so VRX pins it.

**Why the gate is below everything.** VRX is not official and depends on being a gentle guest. A
mistake in a page must not become a flood of requests. So the limits are where no page can go
around them.

**Why plain code that waits, and no async runtime.** Platform code reads from top to bottom, and
its tests need no window. The price is one thread for each wait, also for a wait at the gate. Their
number stays small because VRX asks for the same thing once at a time, lets only a few changes wait
and loads only a few pictures at once.

**Why one store on one thread.** Almost everything on screen depends on several things VRX knows.
A page never sees half of a change.

**Why no `unsafe`.** The workspace forbids it. Where a system asks for it, VRX uses a library or a
second program.

**Why SQLite on one thread.** The history can have a million entries, so nothing on screen waits
for it. One thread also keeps the order: what was written before a question is in the answer.

## Where to change what

| You want to | Begin with |
|---|---|
| Show something VRX knows already | `pages/` or `details/` |
| Show something new from a platform | The trait in `vrx-platforms/src/adapter.rs`, then `asks.rs` |
| Follow something new on a live connection | `News` in `vrx-platforms/src/adapter.rs`, then `live.rs` |
| Let the user change something on a platform | The trait, a `Pace` in `vrx-platforms/src/gate.rs`, then `acts.rs` |
| Add a setting | `settings.rs`, then `pages/settings.rs` |
| Save something new in the history | `history/tables.rs` and [DATA.md](DATA.md) |
| Add or change a control | `vrx-ui/src/kit/` and [DESIGN.md](DESIGN.md) |
| Add a platform | [PLATFORMS.md](PLATFORMS.md) |
| Use something of the computer | `Computer` in `play.rs`, then `system.rs` |
| Change how a friend, a world or an event looks in every list | `people.rs`, `worlds.rs` or `events.rs` |
| Change a question in the middle of the window | `popups.rs`, or `identities.rs` and `my_profile.rs` |
| Change words that several pages use | `words.rs` |
| Change favorites in a game | `favorites.rs` |
| Move pages and sections around | `arrange.rs` |
| Change alerts in VR | `headset.rs` |
| Start VRX with the computer | `startup.rs` |
| Change the icon beside the clock | `tray/native.rs` for Windows and macOS, `tray/linux.rs` |

Each file in `vrx-app` begins with what it is for, and `lib.rs` with how they belong together.
