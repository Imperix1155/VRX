# Rules for AI agents

VRX is a desktop companion for VRChat and ChilloutVR, written in Rust with GPUI. People use it with
their own accounts, and VRX offers them every release on their channel. The code is the truth: when
a document says something else, trust the code and correct the document.

The owner does not write Rust and works through agents. Report in plain words what changed, what
you checked, and what you could not check.

| Read | Before you |
| --- | --- |
| [Development](docs/DEVELOPMENT.md) | build, run, test, or look for a recipe |
| [Architecture](docs/ARCHITECTURE.md) | change how the crates, threads or news work together |
| [Design](docs/DESIGN.md) | change anything that can be seen |
| [Platforms](docs/PLATFORMS.md) | touch a parser, or add a platform |
| [Requests](docs/REQUESTS.md) | make VRX ask a platform for anything |
| [Data](docs/DATA.md) | change something that VRX saves |
| [Releasing](docs/RELEASING.md) | touch a version, a package or a workflow |
| [Decisions](docs/DECISIONS.md) | propose something that may be settled already |

## Ask the owner first

Each of these needs the owner's permission for that one action. A good review is no permission.

- Merging a pull request.
- Publishing. A merge that changes `version` in `Cargo.toml` on `dev`, `beta` or `main` publishes
  by itself, so changing the version counts. **Run workflow** on the workflow Release publishes,
  too. Never change the files of a release or move its tag: people may have it already.
- Deleting a release.
- Replacing an installed app, on any computer.
- Raising a limit in `crates/vrx-platforms/src/limits.rs`.
- Changing a design value that exists, or a decision in [Decisions](docs/DECISIONS.md).

Only the owner signs in to a real account.

## Accounts and requests

- Never risk an account. Ask a platform for no more than VRX 1, VRCX or CVRX do. Where they differ,
  take the gentlest.
- Ask when something comes on screen or is pressed, never because time passed. The one exception is
  the list of friends, once an hour. What failed may be asked for again, with longer and longer
  waits. [Requests](docs/REQUESTS.md) has every case.
- Who is online comes from the live connection. Never ask for a status on a timer.
- No mass invites, nothing done to many friends at once, nothing that acts like a bot.
- Every request goes through the platform's queue: one a second at most, with jitter, longer waits
  after failures, pauses when the platform asks for them, and a User-Agent that names VRX. Picture
  files from other servers have limits of their own.
- A change goes out when the user presses for it, once, and is never sent again by itself. A
  sign-in counts as a change.
- Stop work that nobody needs anymore when the account or the sign-in changes. An answer for one
  account must never reach another.
- Never send a request to a real platform to try something. Tests and pictures use the pretend
  ones: `crates/vrx-platforms/src/pretend.rs` for requests, `crates/vrx-app/src/pretend.rs` for
  pages.
- Never look into the real folders of VRX, VRX 1, VRCX or CVRX on the computer you work on, nor at
  the sign-ins in its credential store. Tests make their own files.
- A new kind of request gets a row in [Requests](docs/REQUESTS.md).

## What people have saved

- An update must never lose or misread it. [Data](docs/DATA.md) says how.
- Never rename a setting or a word in `settings.json`. A new one makes a test fail until it is in
  the last list of `SAID` (`crates/vrx-app/src/settings.rs`). Once a VRX with the current `FORMAT`
  is out, it needs a higher `FORMAT` and a new list instead. None is out before 2.0.0-dev.1.
- A change to the history's tables needs a higher `VERSION` in
  `crates/vrx-app/src/history/tables.rs`, and a way up from the older ones.
- Never touch the data of VRX 1. Its folder is called `vrx`.
- A test build stays "VRX Preview", with its own name, folder and sign-ins. Only the workflows
  build VRX itself.

## Security

- Credentials go into the operating system's credential store. Never write a key into the code.
- A password, key or cookie is a `Secret` (`crates/vrx-core/src/secret.rs`) from the moment VRX has
  it: it does not print, and wipes itself.
- Never log credentials, tokens or anything about a person.
- Never write into the folders of VRCX, CVRX or a game. Read other apps only when the user presses
  for it. The one thing VRX follows by itself is a game's own log, for the user's instance log.
- Check a link before the computer opens it: a fixed address, or the beginning that belongs to that
  game.
- No secrets in a commit, and nothing personal about the owner or anybody else.
- Describe security work in generic words, everywhere. Never say how a weakness could be used.
- `unsafe` is forbidden in the whole workspace.

## Platforms

- Platforms are equal: same layout, order, weight of words and features, wherever both support
  them. Never invent a feature to hide a real difference.
- There can be any number of them, and people turn off what they do not use. Pages ask
  `Ui::platforms` and `Platform::supports`, and never name one. A test checks that.
- One that is off asks for nothing and shows only in **Settings** → **Accounts**. With one on, the
  filter, the pills and the row colors disappear.
- Name the platforms, never the companies behind them.
- What a platform sends is a named constant in its `wire` module, and nothing else sees it. Parsers
  turn it into the enums in `vrx-core`, which all platforms share. Use a value that exists before
  adding one, and never add a copy for one platform.
- Match enums without a `_ =>` arm, so that a new value shows every place it needs.
- Trust nothing a platform sends. A parser never panics and never invents a status or a place:
  unknown stays unknown.
- Ask Me and Do Not Disturb never show a world or an instance.
- `crates/vrx-platforms/tests/fixtures` holds what VRX 1 answers. A difference is a mistake unless
  the owner approved it.

## Pages

A page is made by picking up pieces and putting them down, so that one value changes all of VRX.

- Pages use `vrx_ui::kit` and nothing else. Look in `crates/vrx-gallery/src/favorites.rs` first.
  Never write the same layout twice: two buttons are one `button()` with two labels.
- A page never sets a size, gap, corner, color, font or shadow. `flex_1()` and the like are fine.
- A missing piece goes into the kit, the gallery and the table in `crates/vrx-ui/src/kit/mod.rs`.
- A missing value goes into `crates/vrx-ui/src/tokens.rs`, with a comment that a non-programmer can
  follow, and into [Design](docs/DESIGN.md). Use one that exists first.
- `crates/vrx-ui/tests/tokens_only.rs` checks this. Never loosen it to get a change through.
- A new tag is one line in `crates/vrx-core/src/tags.rs`.
- Do not give a color a second meaning. It never stands alone: a word, shape or glyph says the
  same. Only the ring and dot of an avatar do, and there the row's accessible label has the status.
- Few words up front. The rest goes behind **Show more**, **?** or **Settings**.
- Every word is in English and Japanese.
- Look at the result at 900×670, in dark and light, with one platform and with all. That it builds
  says nothing about how it looks.

## Working

- Branch from `dev`, and open the pull request into `dev`. Write Conventional Commits. Name the
  model and the tool in the description.
- Before you build something that VRX 1 had, read how it did it.
  [Decisions](docs/DECISIONS.md#from-vrx-1-to-vrx-2) says where its source is.
- Documents change in the same pull request as what they describe. "Unreleased" in `CHANGELOG.md`
  says what people will notice.
- GPUI is pinned to one version. Update it alone, and compare the pictures before and after.
- After a change to `Cargo.lock` or the Rust version, run `cargo run -p vrx-licenses` and commit
  `crates/vrx-licenses/LICENSES.txt`.
- Actions are pinned to full SHAs with the version in a comment, and checkouts keep no credentials.

## Done means

- `scripts/ci.sh` passes. When only `*.md`, `docs/` or the issue forms change, `scripts/ci.sh rules`
  and `scripts/ci.sh documents` are enough.
- You looked at the pictures of everything that can be seen: `cargo run --example pictures`, then
  `shots/`. For a piece: `cargo run -p vrx-gallery --example gallery-pictures`. They cannot be drawn
  on Windows; say so if you work there.
- A page that does something new has a check in `crates/vrx-app/tests/pressing.rs`.
- Windows and Linux are what people use. A change to windows, typing or drawing was tried on a real
  computer, or you say that it was not.
- Two labels on a pull request build VRX on GitHub, and publish nothing. `preview` builds VRX
  Preview for Windows, to try the change. `packages` is for a change to packing, updates or the
  version: it packs VRX as people get it, for Windows and Linux, and lets VRX 1 update itself to it.
  After another push, take the label off and put it on again.
