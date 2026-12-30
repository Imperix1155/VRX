# Releasing VRX

How a version gets to people, for the owner and for agents. There is one way: **a merge into `dev`,
`beta` or `main` that changes `version` in `Cargo.toml` publishes that version.** GitHub does the
rest. Nobody builds, uploads or tags anything by hand.

- Every such merge needs the owner's OK for that version, on that channel. So does replacing a VRX
  that somebody has installed, and deleting a release.
- What is out stays as it is. Never change the files of a release, and never move its tag.
- **The first merge of this code into `dev` publishes, too.** That branch has no `Cargo.toml` before
  it, so the version in there counts as new. The OK for that merge is the OK for that version.

### How this code gets there

It has a history of its own, so a plain merge would clash with VRX 1 in every file. One commit does
it instead: it comes after VRX 1's `dev` and has exactly the files of this code. The history of this
code stays where it is. In a checkout of this code:

```sh
git fetch https://github.com/Imperix1155/VRX.git dev
git commit-tree 'HEAD^{tree}' -p FETCH_HEAD -m 'feat!: VRX 2.0, rewritten in Rust'
```

That prints the commit. Pushed as a branch, it merges into `dev` like any other. For `beta` and
`main`, which have commits of VRX 1 that `dev` has not, make one with two parents: the branch itself
first and then `dev`. The branch `electron` is to keep the last code of VRX 1: push it before the
first merge.

## Channels

| Channel | Branch | Version | Who gets it | On GitHub | Update lists |
| --- | --- | --- | --- | --- | --- |
| **Stable** | `main` | `X.Y.Z` | Everybody, on every channel | "Latest", unless a higher one is out | `latest.yml`, `latest-linux.yml` |
| **Beta** | `beta` | `X.Y.Z-beta.N` | People on Beta | Pre-release | `beta.yml`, `beta-linux.yml` |
| **Dev** | `dev` | `X.Y.Z-dev.N` | People on Dev | Pre-release | `dev.yml`, `dev-linux.yml` |

- People pick their channel in **Settings** → **About** → **Update channel**.
- Nobody on Beta gets a dev version, or the other way round.
- VRX never goes back to a lower version. `2.0.0` is higher than all of its beta and dev versions.
- `2.0.0-dev.1` is higher than `2.0.0-beta.9`, because `d` comes after `b`. So whoever changes from
  Dev to Beta gets no more betas of `2.0.0`. `2.0.0` itself and `2.0.1-beta.1` do reach them.

## Publish a version

The first VRX after VRX 1 goes to Dev, and then to Beta and Stable together.
[Decisions](DECISIONS.md#from-vrx-1-to-vrx-2) says why. When a version goes to both, Beta comes
first: a beta of `2.0.0` cannot come out after `2.0.0` itself. If it is too late for that, leave the
beta out. People on Beta get `2.0.0`, too.

### Dev

1. Branch from `dev`. In `Cargo.toml`, set `version` under `[workspace.package]` to `X.Y.Z-dev.N`.
   It has to be higher than what people on Dev have. New features raise `Y`, repairs raise `Z`.
2. Run `cargo check`. It writes the version to `Cargo.lock`, too.
3. In `CHANGELOG.md`, move what is under `[Unreleased]` to a new part
   `## [X.Y.Z-dev.N] - YYYY-MM-DD`. People read it on the page of the release.
4. Open a pull request into `dev`, and [look at it](#before-the-merge).
5. Merge. That publishes it. [Look at the result](#after-the-merge).

### Beta

The same, with a pull request into `beta` and `X.Y.Z-beta.N`. Branch from `dev`, so that the pull
request brings everything along. When GitHub shows a conflict about the version, the new one stays.

### Stable

1. Branch from `dev` or `beta` and set `X.Y.Z`. Write one part `## [X.Y.Z] - YYYY-MM-DD` that sums
   up what its beta and dev versions brought. Their own parts stay below it.
2. Open a pull request into `main`, look at it, and merge.
3. When the release is out, and not before, bring `main` into `dev` and into `beta`. That publishes
   nothing, because the version is out already.
4. The next dev version is higher: after `2.0.0` comes `2.0.1-dev.1` or `2.1.0-dev.1`.

### Before the merge

- **`ci-success` is green.** In the job `check (linux)`, the step "See whether this publishes a
  version" says "X.Y.Z-dev.N goes to everybody on dev, with these notes", and the notes. When the
  version, the branch or the notes are wrong, the step fails and says why.
- **The packages work.** Put the label `packages` on the pull request. That builds every file and
  runs [the update test](#the-update-test), and publishes nothing. The release does it again anyway,
  but here a mistake shows before the merge. After another push, take the label off and put it on
  again.
- **The pictures look right.** They are at the foot of the page of that run: `window`,
  `pictures-from-…` for Windows and `pictures-of-…` for Linux.
- **For a stable version, somebody tried it on a real Windows PC**: install, open, sign in, still
  signed in after opening it again, the icon beside the clock, an update from an older version with
  settings kept, uninstall, and the program alone. No run on GitHub signs in anywhere. Say in the
  pull request what was not tried.

### After the merge

- On GitHub, **Actions** → **Release** has a run for the merge. All of it should be green.
- The [page with all releases](https://github.com/Imperix1155/VRX/releases) shows the version with
  its notes, seven files, and "Pre-release" or "Latest" as in the table above. GitHub adds two
  archives with the source.
- On a computer with an older VRX on that channel, **Settings** → **About** →
  **Check for updates** offers it.

## What GitHub does

The run "Release" (`.github/workflows/release.yml`) has these jobs. Everything that decides is in
`crates/vrx-release`; the workflows only call it.

| Job | What it does |
| --- | --- |
| `plan` | Is the version new, on its branch, higher than what its people have, its tag free, and are there notes with a date? If the version is not new, the run ends here, green. |
| `packages` | Runs `packages.yml`: `windows` and `linux` build and pack, `check` writes `SHA256SUMS.txt` and looks whether all files are there and VRX finds the right ones, `update from …` and `update of the …` are the update test. |
| `ci` | Waits until `ci-success` passed for this very commit after the merge. |
| `publish` | Puts it on GitHub, as below. Only one at a time, whichever branch it is for. |
| `provenance` | Signs where the files were built, for anybody to look up. |

`publish` goes in this order, so that nobody ever sees half a release:

1. It checks all files again, also against the `SHA256SUMS.txt` that `check` wrote.
2. It makes a draft with all files. Only maintainers see drafts.
3. It asks GitHub whether every file arrived whole.
4. It makes the tag, `vX.Y.Z`. A release could make its own, but GitHub refuses that when the
   workflows of the commit are not those of `main`.
5. It turns the draft into a release. From here on people get it.

What people get never comes out of a cache.

## When something fails

Before the last step of `publish`, nobody can get a file. **Re-run failed jobs** on the page of the
run is always safe: it goes on from what is there. The first red job says what is wrong.

To begin again with a newer commit and the same version, use **Actions** → **Release** → **Run
workflow** and choose the branch. A push without a change in `Cargo.toml` does not start it by
itself.

| Where, or what it says | What to do |
| --- | --- |
| "… belongs on the branch …", "People have … already", or something about `CHANGELOG.md` | Correct the version or the notes with a pull request. |
| "The tag … is on another commit, without a release" | An earlier try left it. Take the next version. |
| `windows`, `linux`, `check`, `update from …`, `update of the …` | GitHub or the network had a hiccup: **Re-run failed jobs**. A mistake in VRX: a pull request, then **Run workflow**. |
| `ci`: "CI did not pass on …" | Look at the run "CI" of that commit. A hiccup: re-run it, and when it is green, **Re-run failed jobs** here. A mistake: a pull request, then **Run workflow**. |
| `ci`: "CI never ran for …", after ten minutes, or "CI took too long on …", after an hour and a half | Look under **Actions** → **CI** for the run of that commit. When it is green, **Re-run failed jobs** here. If there is none, merge something else into the branch, then **Run workflow**. |
| "Somebody made a draft for this version already" | A person made it, so nothing deletes it. Delete it on the page with all releases, then **Re-run failed jobs**. |
| "GitHub does not say whether it is out", or "The tag is there without a release" | **Re-run failed jobs**, and soon: it publishes what is not out yet. Until then the tag can be there without files, and looking for updates can fail on Beta and Dev. |
| "… is out, but not with these files", or "… is published already, with other files" | Somebody changed the release. Take the next version. |
| Anything else in `publish` | **Re-run failed jobs**. It throws away its own draft and makes a new one. |
| `publish` never began and says canceled | A third release came while this one waited. **Re-run failed jobs**. |
| `provenance` | The release is out and works. **Re-run failed jobs** adds the signature. |

GitHub lets a run be re-run for 30 days. After that, use **Run workflow**.

## Take a bad version back

Nothing brings people back to a lower version, so the way out is a higher one.

1. **Publish the next version** on the same channel. When the repair takes long, take the old code
   back in and publish that under the higher number. Look first whether the bad version changed how
   files are kept: [Data](DATA.md) says what an older VRX does with those of a newer one.
2. **To keep others from getting it until then**, which only the owner decides:
   - Stable: edit the release before it on GitHub and set it as the latest one. VRX and VRX 1 on
     Stable look only there. People on Beta and Dev still get the bad one.
   - Beta and Dev: only deleting the release helps. Until the next one is out, looking for updates
     can fail for people there. The tool does not know a deleted version anymore, so make sure
     yourself that the next one is higher.
3. Whoever's VRX has downloaded the bad one already gets the next one instead, if VRX is open for
   up to about 4 hours after that is out. Whoever quits VRX before that gets the bad one first.
   Taking the release away does not change that: a downloaded version goes only when a newer one is
   there.

How people go back to VRX 1 by themselves is in [Install](INSTALL.md).

## What people get

[Install](INSTALL.md#which-file-to-take) says what each file is, which ones update themselves, and
how to check a download. Beyond that:

- The update lists have the version, and the name, size and SHA-512 of each file. A release has the
  two of its channel, as in [the table above](#channels).
- Inside each package are the program, `LICENSE.txt` and `LICENSES.txt`. The program brings its
  fonts and SQLite along, and on Windows Microsoft's runtime.
- Linux files run where the C library (glibc) is as new as what the program met when it was built.
  So `scripts/build-linux.sh` builds it on an old system on purpose, with Docker.
  `packaging/linux/Dockerfile` is the one place that says which: Ubuntu 20.04. VRX needs glibc 2.30
  from there. `pack.sh` reads that from the program and writes it into the `.deb`, so `apt` refuses
  it on an older system.
- The files have no Windows signature. What Windows shows about that is in Install, too.
- `gh attestation verify` says whether GitHub built a file from this code. It works for every file,
  also for `SHA256SUMS.txt`.

`VRX_RELEASED=1` makes a build VRX itself. Without it, a build is "VRX Preview", with a name, folder
and sign-ins of its own, and never updates itself. [Development](DEVELOPMENT.md) says how to try
one.

### Look at a release by hand

`cargo run -p vrx-release -- help` lists what the tool can do. These need no GitHub:

| `cargo run -p vrx-release --` | Says |
| --- | --- |
| `version`, `channel [VERSION] [BRANCH]` | Which version this is, its channel and branch |
| `notes [VERSION]` | What people read about it |
| `files [VERSION]` | Which files it has, besides `SHA256SUMS.txt` |
| `sums FOLDER`, then `check FOLDER [VERSION]` | Whether a folder with files could be published |

`publish` refuses to run anywhere but in the workflow.

## How VRX finds a newer one

The code is in `crates/vrx-updates` and `crates/vrx-app/src/updates.rs`.

1. **When**: 5 seconds after VRX opens, then about every 4 hours, and when the user presses **Check
   for updates** or picks another channel.
2. **Which**: Stable asks GitHub which release is the latest one. Beta and Dev read the feed of
   releases, and ask for the latest one when no finished version is in it. The feed only has the ten
   newest releases. A beta with ten newer releases after it reaches nobody anymore: VRX then says
   that there is nothing newer.
3. **The file**: VRX reads the update list of that release, `dev.yml` for one from Dev. If a release
   has no list, the one before it counts, for three releases at most. On Stable there is only the
   latest one.
4. **Fetching**: with **Automatic updates** on, right away. That is off at first, and then the user
   presses **Update** in the sidebar, or **Update to v…** in the settings. The file waits in the
   folder `newer` in VRX's own folder. Its size and SHA-512 have to fit, and VRX looks at them once
   more before it uses the file.
5. **Installing**: when the user quits VRX, or right away with **Restart to update**. Not when the
   computer turns off: that would stop the installer halfway, so it waits for the next time. A
   `.deb` is installed only with **Restart to update**, because the system asks for the password,
   and nobody expects that from a VRX that is gone.

While a downloaded version waits, VRX goes on looking. With **Automatic updates** on, it fetches a
still newer one right away. The one that waits stays until all of the newer one is here and right. If
that fails, only the log says so, and VRX tries again 4 hours later. When the setting is off, VRX
fetches nothing by itself. It offers the newer one in place of the one that waits.

## How VRX 1 finds this one

VRX 1 reads the same page and the same lists, and its installer has the same identity, so VRX takes
its place. What VRX 1 saved stays, and VRX does not read it.

- VRX 1 also looks 5 seconds after it opens and about every 4 hours. It fetches by itself only with
  **Automatic updates** on.
- VRX 1.5.2 on Beta or Dev knows only the ten newest releases on the page. When ten dev versions
  came after the last beta or stable one, it finds nothing on Beta until another one is out.
- The program alone of VRX 1 does not update itself. Those people have to download VRX.
- On Linux, VRX 1 looks for its AppImage or `.deb` in the Linux list, so both have to be in it.
  Before it ends, it can start the new program for work of its own. `first.rs` in
  `crates/vrx-app/src` answers that, and `startup.rs` there takes over the entry that starts VRX 1
  with the computer.
- **VRX 1 runs on older Linux systems than VRX does, and does not look before it updates.** On one
  with a glibc below 2.30, the new AppImage takes the old one's place and does not open. The `.deb`
  names glibc under `Pre-Depends`, so that `dpkg` refuses it while VRX 1 is still whole.
  [Install](INSTALL.md#how-to-get-it) tells these people to stay on VRX 1, and how to get it back.

As long as somebody has VRX 1, these must stay: `appId`, `productName`, `executableName` and
`packageName` in `packaging/electron-builder.yml`, `first.rs`, the names of the update lists, and
their plain form. `check` refuses a list that VRX 1 might not read. Only the update test shows
whether the rest is right. The size of each file in the lists has to stay for good: VRX itself takes
no file without it.

## The update test

`scripts/try-update.mjs` installs a VRX 1 that people have on a computer without VRX, lets it find
the new files, and looks at what happens. That computer plays GitHub for itself, so nothing has to
be public. What is different on Linux is in `scripts/try-update-linux.mjs`. The test runs in every
release and with the label `packages`:

| Job | What VRX 1 does |
| --- | --- |
| `update from v1.5.2, pressed` | The user presses for each step |
| `update from v1.6.0-dev.18, when it ends` | Downloads by itself, installs when it is closed |
| `update of the AppImage, …` and `update of the deb, …` | The same two ways on Linux, each from v1.6.0-dev.18 |

All of them have to show that:

- VRX 1 takes the file as the right one, and there is one VRX then, the new one: in the list of
  Windows, among the packages of Linux, or as the one file in the folder of the AppImage;
- nothing of VRX 1 is left in the folder of the program, and what it saved is still there;
- on Linux, one VRX starts with the computer, the new one;
- the new VRX opens and goes on running;
- the new VRX then updates itself to a still newer one after **Restart** was pressed, and that
  opens, too. The newer one is the same program, packed under the next number.

It does not show everything. On Linux nobody sees the icon beside the clock there, and a rule says
yes where a person would type the password.

When it fails, the log says what it waited for and what GitHub was asked, and `failed.png` in
`pictures-from-…` or `pictures-of-…` shows the screen. The pictures stay for 14 days. The versions
of VRX 1 are in `packages.yml`.

To run it without a release, use the label, or **Actions** → **Packages** → **Run workflow**. To run
it yourself, you need Node 22 or newer and a computer that is there for nothing else: for a while
the test changes whom the computer trusts and where `github.com` leads, and VRX stays installed. It
refuses to begin where a VRX is installed already.

On Windows, be administrator and use Git Bash. Put the installer of VRX 1 into `old/`, and begin
without `dist/`, `new/` and `newer/`.

```bash
export VRX_RELEASED=1
cargo build --release
scripts/pack.sh windows target/release/vrx.exe && mv dist new
# The same program again. X.Y.Z-dev.N is the next number.
VRX_VERSION=X.Y.Z-dev.N scripts/pack.sh windows target/release/vrx.exe && mv dist newer
node scripts/try-update.mjs old/vrx-1.5.2-setup.exe new newer --pictures pictures
```

`--when-it-ends` is the second kind. `--wine` is for a system without Windows, but cannot say
whether the new VRX opens.

On Linux it is the same with `scripts/build-linux.sh`,
`scripts/pack.sh linux target/linux/release/vrx`, and VRX 1's AppImage or
`.deb`, as somebody who may use `sudo` without a password. The job `update-linux` in `packages.yml`
says what to install first, and how to run it on a screen that nobody sees.

## The packing tool

`scripts/pack.sh` packs a program that is built already into `dist/`. It empties nothing, and stops
when files of another version are in there. Set `VRX_RELEASED=1` for building and for packing, or
for neither. The script uses electron-builder, the tool that packed VRX 1, because the new packages
have to take the place of the old ones, and because the tool writes the update lists. There is no
Electron in VRX.

| Command | What it packs |
| --- | --- |
| `scripts/pack.sh windows target/release/vrx.exe` | The installer, its update list, and the program alone |
| `scripts/pack.sh linux target/release/vrx` | The AppImage, the `.deb`, and their update list. It also needs `curl` and `openssl`. What `scripts/build-linux.sh` builds for other people is `target/linux/release/vrx`. |
| The same without `VRX_RELEASED` | VRX Preview: an installer, or an AppImage and a `.deb`. They can be installed beside VRX, and have no update list. |

- `packaging/package.json` and `package-lock.json` name the exact version of the tool and of all it
  brings. It needs Node. None of its packages may run anything while it is fetched.
- `packaging/electron-builder.yml` has the settings and their reasons. `packaging/windows.nsh`
  removes what VRX itself told Windows, when it is uninstalled and not when it is updated.
- `packaging/linux/` has what the `.deb` does after it is installed and removed, which is only about
  the command `vrx`, and what a software center says about VRX.
- What an AppImage begins with is fetched by `pack.sh` itself, which knows its sum. The libraries
  that the tool would put in beside it are only for Electron and stay out.
- The tool never publishes. Only `publish` does.
- `ELECTRON_BUILDER="node …/cli.js"` uses a copy that is there already.

For a newer electron-builder, which Dependabot does not look after: change both files in
`packaging/`, look at what the new one puts into an installer and an AppImage, bring `PACKING_TOOL`
and the list in `crates/vrx-licenses/src/gather/others.rs` up to date, and put the label `packages`
on the pull request. A test fails until the numbers agree.

## Licenses

`crates/vrx-licenses/LICENSES.txt` names everything in VRX that others made, with its license, who
made it, where its source is, and the whole text. It is in the program (**Settings** → **About** →
**Show licenses**) and beside it in every package.

**When a package in `Cargo.lock` or the Rust version changes**, run this and commit the file. A pull
request from Dependabot needs it, too:

```bash
cargo run -p vrx-licenses              # writes it
cargo run -p vrx-licenses -- --check   # only looks whether it is right
```

The tests look, too, so a change with an old list does not get in. Never change the file by hand.
The tool reads what Cargo links for Windows and Linux. What Cargo does not know stands in
`src/gather/others.rs`: fonts, SQLite, and the parts of the installer and the AppImage. When a
package has no license text, or a new Rust brings a new part, the tool stops and says where to put
it.

`deny.toml` lists the licenses that packages may have, and `scripts/ci.sh rules` refuses any other.
Do not add one to get a change through: find out first what it asks of VRX. These ask for more than
their text, so `LICENSES.txt` also says where their source is:

| License | What is under it |
| --- | --- |
| MPL-2.0 | `option-ext`. `dwrote`, too, but only in builds for a Mac |
| LGPL | StdUtils and Nsis7z in the Windows installer, libfuse in the AppImage, a description of KDE's blur in the program for Linux |

## What has to be set on GitHub

These are not in the repository, so look at them when something does not start:

- `dev`, `beta` and `main` are protected, and `ci-success` has to pass before a merge.
- The labels `packages` and `preview` exist.
- **Run workflow** and Dependabot follow what is on `main`. A workflow that is not there yet has no
  button; the label works all the same.
- Everything happens in Imperix1155/VRX. In a copy of the repository, "Release" does nothing.
