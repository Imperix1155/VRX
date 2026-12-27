# VRX

Your VRChat and ChilloutVR friends in one window.

VRX is a free desktop app for Windows and Linux. It shows who is online on both platforms, where
they are, and whether you can join them, without a game open. It runs on your own computer, with
your own accounts.

![VRX on its Dashboard: 12 friends online, 11 in game, buttons to start each game, the avatar worn
on each platform, the latest invites, and instances with several friends](docs/pictures/dark-dashboard.jpg)

## Get it

Download it from the [releases page](https://github.com/Imperix1155/VRX/releases). Take the version
marked **Latest** if its number begins with 2. If it does not, take the newest one that does: it is
marked **Pre-release**, and still a test version. The files are under **Assets**, and `X.Y.Z` stands
for the version:

| You have | Take |
| --- | --- |
| Windows 10 or 11 | `vrx-X.Y.Z-setup.exe` |
| Debian, Ubuntu or a relative | `vrx_X.Y.Z_amd64.deb` |
| Another Linux | `vrx-X.Y.Z-x86_64.AppImage` |

It runs on a computer, not on a phone or in a headset by itself.

[Installing VRX](docs/INSTALL.md) goes through each of them, and says what to do when Windows warns
about the file. If you have VRX 1, update it as always and it becomes this one:
[what stays and what is new](docs/INSTALL.md#coming-from-vrx-1).

## What it does

- **Friends** on both platforms in one list: who is around, in which world, and who may join.
- **Join** them from there. VRX asks first, then takes you there, also when the game is open.
- **Hot Instances**: where several of your friends are together right now.
- **Activity**: who came online, who went where, and which instances you were in yourself.
- **Inbox**: invites and friend requests from both platforms.
- **Explore** and **Search** for worlds and people. **Groups** and **Avatars** for your own.
- **Alerts** when a friend comes online or an invite arrives, on your desktop or in your headset.
  All of them are off until you pick one.
- **Linked friends**: somebody with an account on each platform becomes one person.
- **Notes**, favorites and history that you can back up, export and delete.
- Dark and light, your own background picture, English and Japanese.

| | |
| --- | --- |
| ![The Friends page in light: favorites in their groups, then who is in a game](docs/pictures/light-friends.jpg) | ![The details of a friend: their status, the world they are in with a Join button, and their bio](docs/pictures/dark-friend.jpg) |

Playing only one of the two? Turn the other one off, and it is gone from every page.

The [guide](docs/GUIDE.md) explains every page and every setting.

## What it never does

- It has no server, no ads and no telemetry. What it saves stays on your computer:
  [Privacy](docs/PRIVACY.md).
- It never saves your password. What keeps you signed in is in your computer's credential store.
- It does nothing in the game or on your account that you did not press for.
- It asks each platform for as little as it can, and does not ask over and over who is online:
  [Requests](docs/REQUESTS.md).
- It never shows where a friend is who keeps that to themselves.

## Not an official app

VRX is made by fans. It is not made, endorsed or supported by VRChat or ChilloutVR.

This application is not created by or affiliated with VRChat or the VRChat team in any way.

This application is not created by or affiliated with ChilloutVR or the ChilloutVR team in any way.

VRX uses web services that the platforms do not offer for this officially, and that can change at
any time. Each platform's own terms still apply to you when you use VRX. Please report problems with
VRX [here](docs/INSTALL.md#reporting-a-bug) and not to the platforms.

## Help, or build it yourself

[Helping with VRX](CONTRIBUTING.md) says how to report a mistake, ask for something or change
something. [All documents](docs/README.md) are listed in one place.

VRX is written in Rust with [GPUI](https://www.gpui.rs). With [Rust](https://rustup.rs) and what
your system needs [besides it](docs/DEVELOPMENT.md#what-you-need), this opens VRX with invented
people and no account:

```sh
git clone https://github.com/Imperix1155/VRX.git
cd VRX
cargo run --example sample
```

## License

[MIT](LICENSE). VRX shows the licenses of everything in it that others made under **Settings** →
**About** → **Show licenses**.
