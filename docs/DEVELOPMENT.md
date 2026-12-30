# Working on VRX

How to build VRX, run it, look at it, test it and change it. How a change gets in is in
[CONTRIBUTING.md](../CONTRIBUTING.md). Why the code is built the way it is, is in
[ARCHITECTURE.md](ARCHITECTURE.md).

## What you need

VRX is one Rust workspace. [rust-toolchain.toml](../rust-toolchain.toml) names the version of Rust.
With [rustup](https://rustup.rs) installed, the first `cargo` command fetches it.

| System | What else |
| --- | --- |
| Windows | Visual Studio Build Tools with "Desktop development with C++". The scripts run in the Git Bash of Git for Windows. |
| Linux | `scripts/linux-packages.sh` installs what Ubuntu and Debian need |
| macOS | Xcode or its Command Line Tools |

Only packing needs Node, too: [RELEASING.md](RELEASING.md#the-packing-tool).

VRX is made for Windows and Linux. On a Mac you can build, run, draw and test it, but no game runs
there.

## Run it

Type these in the folder of the repository.

| Command | What it does |
| --- | --- |
| `cargo run --example sample` | Opens VRX with invented people. Use this one to look at a change. |
| `cargo run` | Opens the real app, with nobody signed in at first |
| `cargo run -p vrx-gallery` | Opens the gallery: every design value and every piece |

`cargo run` builds **VRX Preview**. It has a name, a folder and sign-ins of its own, so it can be
open beside VRX and never touches what VRX keeps. It talks to the real platforms as soon as somebody
signs in. Only the workflows on GitHub build VRX itself.

Agents never sign in anywhere and never send a request to VRChat or ChilloutVR. The sample, the
pictures and the tests cover everything without that.

### The pretend platforms

The sample, the pictures and the tests use platforms that do not exist. They have the names, colors
and abilities of the real ones, and send nothing.
[sample.json](../crates/vrx-app/assets/sample.json) holds their people, worlds and messages.

Any name and password signs in. Nothing is saved, so the next start begins afresh. Some passwords
make a platform misbehave. To use one in the sample:

1. Open **Settings** → **Accounts**. Press **Sign out**, and again in the question that comes up.
2. Sign in with a password from the table.
3. For `away`, `breaks`, `ends`, `changes` and `down`, set the platform to **Off** and to **On**
   again. Only then does VRX ask whether the sign-in still works.

| Password | What happens |
| --- | --- |
| `wrong` | The password is wrong |
| `code` | It asks for a code. The code `wrong` is wrong. The words below work as codes too, and then VRX asks right away whether the sign-in works. |
| `away` | It gives no answer the first two times VRX asks whether the sign-in works |
| `breaks` | The same, but it says that it is broken |
| `ends` | It has ended the sign-in when VRX asks |
| `changes` | It gives out a new key once, and the old one stops working |
| `down` | It is broken whenever VRX asks whether the sign-in works, or about a world or an instance |
| `silent` | It signs in, and answers nothing else |
| `vague` | It makes a change, but never says so |
| `late` | A profile has a note only after the next one is saved |
| `moody` | The list of friends comes every second time, and then every second time with a part missing |
| `gaps` | The lists of friends, avatars, groups and favorite worlds are never complete, and there are more groups of favorites |
| `deaf` | The live connection never comes. On the second platform, nothing then says who is online |
| `fades` | The same, and the list of friends comes only once |
| `restless` | The groups of favorites are in another order each time |

The code for this is [pretend.rs](../crates/vrx-app/src/pretend.rs). It is behind the feature
`pretend`, which only tests and examples turn on. The app that people get does not contain it.

## Look at it without a window

On macOS and Linux, VRX draws its pages into PNG files in `shots/`. Git ignores that folder.

| Command | What it draws |
| --- | --- |
| `cargo run --example pictures` | Every scene in every look |
| `cargo run --example pictures light-friend` | Only those with "light-friend" in the name |
| `cargo run -p vrx-gallery --example gallery-pictures` | The gallery |
| `scripts/document-pictures.sh` | The pictures that README.md and `docs/` show, on a Mac |

A picture of a page is called `<look>-<scene>.png`, for example `dark-friends.png`. Those of the
gallery begin with `gallery-`. Pages have five looks:

| Look | What it checks |
| --- | --- |
| `dark` | The dark theme with both platforms |
| `light` | The light theme with both platforms |
| `light-japanese` | The light theme in Japanese |
| `dark-one-vrc`, `dark-one-cvr` | Only that platform on. Then the words and colors that tell platforms apart are not needed. |

Look at a change in all five. In Japanese, a scene that presses a button shows what was there before
that. Most pictures show as much as a new window does, 900 by 670. A few are
twice as high, or as large or as low as other screens. GPUI cannot draw without a window on Windows.

## Tests

`cargo test --workspace` runs all of them. No test talks to a real platform.

| Where | What it is for | Run only this |
| --- | --- | --- |
| Beside the code | One rule each: a limit, a file format, a parser | `cargo test -p vrx-core` |
| [pressing.rs](../crates/vrx-app/tests/pressing.rs) | Uses VRX as a person would: finds things by the names a screen reader says, and presses them. Also counts requests. | `cargo test --test pressing` |
| [tokens_only.rs](../crates/vrx-ui/tests/tokens_only.rs) | Design values stand in one file, pages style nothing, and only a few files name a platform | `cargo test -p vrx-ui --test tokens_only` |
| [readable.rs](../crates/vrx-ui/tests/readable.rs) | Every word has enough contrast in both themes, and lines of text stay on the grid | `cargo test -p vrx-ui --test readable` |
| [words.rs](../crates/vrx-ui/tests/words.rs) | The words for instances are those of VRX 1 | `cargo test -p vrx-ui --test words` |
| [parity.rs](../crates/vrx-platforms/tests/parity.rs) | The parsers answer as those of VRX 1 | `cargo test -p vrx-platforms --test parity` |
| [pipe.rs](../crates/vrx-app/tests/pipe.rs) | Handing a link to an open game, on Windows | `cargo test --test pipe` |
| `vrx-licenses` | The license list matches `Cargo.lock` | `cargo test -p vrx-licenses` |
| `vrx-release` | Versions, release notes, links between documents, the bug form | `cargo test -p vrx-release` |

`cargo test --test pressing -- inbox` runs the checks with "inbox" in their name.

One test is left out, because it writes to the credential store of your computer:
`cargo test -p vrx-platforms the_system_keeps_a_sign_in -- --ignored`. GitHub runs it on Windows.

### Everything at once

`scripts/ci.sh` runs what GitHub runs on a pull request. It goes on after a mistake and lists all of
them at the end. In Git Bash on Windows it works too. On the owner's Mac it takes about two and a
half minutes once the packages are built, and `pressing.rs` a minute and a half of that.

| Command | What it checks |
| --- | --- |
| `scripts/ci.sh rules` | Format, packages, secrets in any commit, workflows, scripts. `cargo fmt --all` puts the format right. |
| `scripts/ci.sh clippy` | Rust's own advice. Every warning is a mistake. |
| `scripts/ci.sh tests` | Every test |
| `scripts/ci.sh program` | VRX builds without what only tests need |
| `scripts/ci.sh documents` | What `cargo test -p vrx-release` checks. With `rules`, enough for a change that only touches documents. |
| `scripts/ci.sh` | All of them. The tests include what `documents` checks. |

`rules` fetches its tools into `target/ci-tools` the first time and checks each against a fixed sum.
Nothing is installed. This works on Linux with an x64 processor and on Macs with an Apple chip.
Elsewhere it only checks the format, and GitHub does the rest.

Some things are refused in all of VRX's code, by `Cargo.toml`: `unsafe`, `dbg!`, `todo!`, a `_ =>`
arm for an enum, a `Result` that nobody looks at, and `.unwrap()` outside tests.

Keep a made-up key in a test short, or the search for secrets takes it for a real one. A real one
that got into a commit is no secret anymore: tell the owner at once.

## Try it on a real computer

| Way | What you get |
| --- | --- |
| The label `preview` on a pull request | **VRX Preview** for Windows. On the page of the run, download `VRX-Preview-Windows`. It stays for 14 days. After another push, take the label off and put it on again. |
| `cargo build --release` | The same for the system you are on, in `target/release/` |
| `scripts/build-linux.sh` | The program for Linux as other people get it, in `target/linux/release/`. It needs Docker, and works on every system that has it. |
| `scripts/pack.sh linux target/release/vrx`, on Linux | VRX Preview as an AppImage and a `.deb`, in `dist/`. It needs [what packing needs](RELEASING.md#the-packing-tool). |
| `scripts/mac-app.sh` | `dist/VRX Preview.app` for this Mac |

The label `packages` builds the files that people install, for Windows and Linux, and tries the
update from VRX 1 to them. It publishes nothing. [RELEASING.md](RELEASING.md#the-update-test) has
more about it.

A pull request that changes more than documents also leaves a picture of VRX's window on Windows on
the page of its run, as `window`, for 7 days.

## Find a mistake

**The log.** VRX writes what goes wrong to `logs/vrx.log` in its folder. **Open log folder** in
**Settings** → **About** leads there. [DATA.md](DATA.md) says where that folder is and what is in
it. With `cargo run`, the same lines also show in the terminal. The sample writes them only there. A
crash writes the file and the line it happened in.

A line in the log is always a sentence from VRX's own code, so nothing about a person gets in.
`logbook::write` only takes fixed text, and `logbook::write_why` only takes what is `Harmless`. When
the reason you want to write is not, give it words that say nothing about the user.

**How much it uses.** **Show performance** in **Settings** → **About** shows memory, processor, the
time until the window was ready, the connections, and the requests of the last hour. **Copy report**
turns that into text for a bug report.

**How long pages take.** `cargo run --release --example sample 5000` adds 5000 friends and prints
how long each page takes to draw. It opens no window. Measure before and after a change to a list.

**How much memory it needs.** `cargo run --release --example sample walk` opens a window, goes to
every page once and stays on the Dashboard.

## Recipes

Each one ends the same way: draw the pictures, look at them in every look, run `scripts/ci.sh`,
and change the documents that describe what changed.

Three stand elsewhere:

- [Change a design value](DESIGN.md#change-a-value-by-hand)
- [Add a platform](PLATFORMS.md#adding-a-platform)
- [Change the tables of the history](DATA.md#changing-the-tables)

### Add a page

1. Add it to `PageId` in [store.rs](../crates/vrx-app/src/store.rs), with `ALL` and `MOVABLE`. The
   compiler then points at the places that need an answer for it:

   | What | Where |
   | --- | --- |
   | Its name | `page_name` in [words.rs](../crates/vrx-app/src/words.rs) |
   | Its icon | `icon_of` in [shell.rs](../crates/vrx-app/src/shell.rs) |
   | What it is for, in a line | `about_page` in [pages/setup.rs](../crates/vrx-app/src/pages/setup.rs) |
   | What it asks the platforms | `on_page` in [asks.rs](../crates/vrx-app/src/asks.rs) |
   | How it opens | `open` in [pages/mod.rs](../crates/vrx-app/src/pages/mod.rs) |

   People can hide a new page. If they should not, add it to `can_be_hidden` beside `PageId`. The
   compiler does not remind you of that.
2. Write the page in a file of its own in [pages/](../crates/vrx-app/src/pages). Begin with
   `page_with_top`, and put pieces from the kit together. Two short ones to copy:
   [favorites.rs](../crates/vrx-gallery/src/favorites.rs) in the gallery shows only the layout.
   [groups.rs](../crates/vrx-app/src/pages/groups.rs) also shows what to do while nobody is signed
   in, while things load, when there is nothing, and when something went wrong.
3. Settings remember pages by name. Add the name to `pages:` in the list `SAID` in
   [settings.rs](../crates/vrx-app/src/settings.rs), as under [Add a setting](#add-a-setting).
4. In [pressing.rs](../crates/vrx-app/tests/pressing.rs), add the page to `PAGES`, and write a check
   that uses it. A check is a function with an entry in `SIGNED_IN` or `SIGNED_OUT`.
5. Its picture appears by itself: `cargo run --example pictures <page>`.
6. Describe it in [GUIDE.md](GUIDE.md).

### Add a piece to the kit

A page picks pieces and puts them in order. When no piece fits, add one instead of styling the page.
[DESIGN.md](DESIGN.md) says what a piece has to do.

1. Look through the table at the top of [kit/mod.rs](../crates/vrx-ui/src/kit/mod.rs). It may be
   there under another name.
2. Write the piece in the file in `crates/vrx-ui/src/kit/` that fits. It takes every size and color
   from `tokens.rs`. Give it a name for screen readers, and let the keyboard reach it when it can be
   pressed.
3. Add it to the table, and show it in the gallery, in
   [pieces.rs](../crates/vrx-gallery/src/pieces.rs), or in
   [popups.rs](../crates/vrx-gallery/src/popups.rs) when it opens over a page. What is long or in
   an order of the user's own goes into [arranging.rs](../crates/vrx-gallery/src/arranging.rs). The
   test [gallery.rs](../crates/vrx-ui/tests/gallery.rs) fails for a piece that is not there.
4. Draw the gallery. Run `cargo test -p vrx-ui`.

An icon is a name and a drawing in [icons.rs](../crates/vrx-ui/src/kit/icons.rs), on a sheet of 24
by 24, in black lines. GPUI gives it the color of the words around it. Add the name to `Icon::ALL`,
too, or the gallery does not show it.

### Add a setting

1. Add a field to `Settings` in [settings.rs](../crates/vrx-app/src/settings.rs), and its value for
   a new user to `Default`. The name goes into the file, so renaming it later forgets the choice.
2. Show it in [pages/settings.rs](../crates/vrx-app/src/pages/settings.rs), in the function for its
   tab. `pick` makes a few choices, and `switch` makes **On** and **Off**. Both save through
   `Store::change_settings`.
3. Use it where it matters: `Store::of(cx).settings`. When a piece of the kit has to know it, hand
   it over in `Settings::apply`.
4. Run `cargo test -p vrx-app whatever_is_new`. It fails and names what is new in the file. Add
   those names to `SAID`. The message says when `FORMAT` has to go up, too. [DATA.md](DATA.md) says
   why.
5. Write a check in `pressing.rs` that presses it and looks at what changes.
6. Describe it in [GUIDE.md](GUIDE.md).

### Add or change words

1. Write them as `words("English", "日本語")`. Leaving out a language does not compile. `{}` is the
   place for a number or a name, and `fill` puts it there.
2. Words of one page stand at the top of that page's file. Words that several places need are in
   [words.rs](../crates/vrx-app/src/words.rs), and those of the kit are in
   [labels.rs](../crates/vrx-ui/src/labels.rs).
3. Draw `light-japanese` too, and see whether both languages fit.
4. Checks in `pressing.rs` find things by their English words, so a changed word can need a change
   there.

### Add a request to a platform

Requests can cost people their accounts. Read [REQUESTS.md](REQUESTS.md) first. Only the owner
raises a limit in [limits.rs](../crates/vrx-platforms/src/limits.rs).

1. Add a function to the trait that fits in [adapter.rs](../crates/vrx-platforms/src/adapter.rs).
   Write it for each platform, in the file of that trait in
   [vrchat/](../crates/vrx-platforms/src/vrchat) and
   [chilloutvr/](../crates/vrx-platforms/src/chilloutvr). Addresses and raw values stand in
   `wire.rs`. When only one platform can do it, add a `Feature` in
   [platform.rs](../crates/vrx-core/src/platform.rs), and let the page ask `Platform::supports`.
2. Send it as a `Question` of [connection.rs](../crates/vrx-platforms/src/connection.rs) through the
   platform's `Connection`, which waits its turn and never sends anything twice. What a user can do
   again and again gets a `Pace`. What changes something always does. A new `Pace` needs a limit of
   its own in `limits.rs`, as gentle as the gentlest of VRX 1, VRCX and CVRX.
3. Treat the answer as untrusted: keep only what you need, and check it.
   [PLATFORMS.md](PLATFORMS.md) shows how.
4. Teach the pretend platforms in [pretend.rs](../crates/vrx-app/src/pretend.rs) to answer it. Begin
   with `self.answers(by, "name")?`, which counts it.
5. Call it from the app. What an open page needs is a `Question` in
   [asks.rs](../crates/vrx-app/src/asks.rs), which is another type with the same name. What the user
   presses for is in [acts.rs](../crates/vrx-app/src/acts.rs), and sends once for each press.
6. Test the request itself beside its code, against the pretend server in
   [vrx-platforms/src/pretend.rs](../crates/vrx-platforms/src/pretend.rs). It runs on your own
   computer and gives the replies you tell it to. Test in `pressing.rs` how often VRX asks.
7. Add it to [REQUESTS.md](REQUESTS.md).

### Add a picture

1. In [pictures.rs](../crates/vrx-app/examples/pictures.rs), add `scene("name", |cx| ...)` to
   `scenes()`. Inside, open what it shows: `Store::go` for a page, `Store::open` for details,
   `Store::ask` for a question.
2. When it needs more, a scene has fields for the password, for what is pressed, and for a taller
   window.
3. Draw it: `cargo run --example pictures name`.
4. To show it in a document, write its name with the look: `pictures/dark-name.jpg`. Then run
   `scripts/document-pictures.sh`.

### Change a package

1. Change its version in [Cargo.toml](../Cargo.toml), or run `cargo update -p <name>`.
2. Run `cargo run -p vrx-licenses`, which writes the list of licenses again. Do this after every
   change to `Cargo.lock` or to the version of Rust.
3. Run `scripts/ci.sh rules`. It looks for known problems, and at where packages come from and their
   licenses.

GPUI has a pull request of its own. Draw all pictures before and after, and compare them. `windows`
has to stay at the version that GPUI has. Dependabot leaves these two alone, and opens a pull
request for the others once a month.

The tools of `scripts/ci.sh rules` are updated by hand:
[ci-tools.sh](../scripts/ci-tools.sh) says how.
