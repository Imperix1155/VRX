# Helping with VRX

VRX is free and made by fans. You can help without writing code.

| You want to | Do this |
| --- | --- |
| Report a mistake in VRX | Open **Settings** → **About** in VRX and press **Report a bug**. That fills in your version and system. Or use the [form](https://github.com/Imperix1155/VRX/issues/new?template=bug_report.yml). |
| Ask for something new | Use the [form](https://github.com/Imperix1155/VRX/issues/new?template=feature_request.yml) |
| Report a security problem | Keep it private. [SECURITY.md](SECURITY.md) says how. |
| Correct a word, in English or Japanese | Open an issue, or change it: [how](docs/DEVELOPMENT.md#add-or-change-words) |
| Change the code | Read on |

VRX is not official. The teams of VRChat and ChilloutVR do not make it and cannot help with it, so
please do not ask them about it.

Be kind to each other: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Before you change the code

- Open an issue first for anything larger than a small fix. The owner decides what goes into VRX and
  how it looks. [DECISIONS.md](docs/DECISIONS.md) says what is settled already, and what was left
  out on purpose.
- Bots, mass invites and anything done to many friends at once will not get in. Neither will asking
  a platform for more than the gentlest of VRX 1, VRCX and CVRX does.
- [DEVELOPMENT.md](docs/DEVELOPMENT.md) says how to build, run and test VRX, and has a recipe for
  each common change.
- [AGENTS.md](AGENTS.md) has the rules. They hold for people and for AI agents.

## How a change gets in

1. Make a branch from `dev`.
2. Make one change per pull request, with its tests and the documents that describe it. Say under
   "Unreleased" in [CHANGELOG.md](CHANGELOG.md) what people will notice.
3. Write [Conventional Commits](https://www.conventionalcommits.org/), for example
   `fix: keep the chosen platform after a restart`.
4. Run `scripts/ci.sh`. It checks what GitHub checks.
5. Open a pull request into `dev`. The template asks what to say.
6. GitHub checks it on Linux and on Windows. `ci-success` has to be green. When only documents
   change, the check is short.
7. The owner looks at it and decides about the merge.

| Branch | Holds |
| --- | --- |
| `dev` | Everything that got in. Work goes here. |
| `beta` | What people on the Beta channel try |
| `main` | What people have |

Merging a new version number in `Cargo.toml` into one of these publishes that version. Change it
only for a release: [RELEASING.md](docs/RELEASING.md).

## What is expected

- **Nobody's account is put at risk.** VRX asks the platforms as little as it can. A new request
  needs a reason, a limit, a test that counts it, and a place in [REQUESTS.md](docs/REQUESTS.md).
  Only the owner raises a limit.
- **No real data.** Tests and pictures use invented people. Never put a sign-in, a name, an ID or an
  answer of a real account into the code, an issue or a pull request.
- **Both platforms count the same.** A change works for VRChat and for ChilloutVR, or says why one
  of them cannot do it.
- **Everybody can use it.** The keyboard reaches everything, a screen reader has a name for it,
  words are readable in both themes, and they are there in English and Japanese.
- **You looked at it.** Draw the pictures and look at them in both themes, with one platform on and
  with both. Put a picture into the pull request when something looks different.
- **You say what you did not check**, such as a system you do not have.

If an AI wrote the change, name the model and the tool in the description. You answer for the change
either way.

What you add goes out under VRX's [MIT License](LICENSE).
