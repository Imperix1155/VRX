# Installing VRX

VRX runs on Windows and Linux. Download it only from its own
[releases page](https://github.com/Imperix1155/VRX/releases). VRX is not an official app: no
platform's team makes or supports it.

What each page and setting does is in the [guide](GUIDE.md). What VRX keeps, and what it sends
to whom, is in [Privacy](PRIVACY.md).

- [Which file to take](#which-file-to-take)
- [Windows](#windows)
- [Linux](#linux)
- [Coming from VRX 1](#coming-from-vrx-1)
- [Updates and channels](#updates-and-channels)
- [Starting with your computer, and the icon beside the
  clock](#starting-with-your-computer-and-the-icon-beside-the-clock)
- [Where the files are](#where-the-files-are)
- [Uninstalling](#uninstalling)
- [When something does not work](#when-something-does-not-work)
- [Reporting a bug](#reporting-a-bug)

## Which file to take

On the [releases page](https://github.com/Imperix1155/VRX/releases), each version has its notes, and
its files under **Assets**. Press that word if you see no files.

- Take the version marked **Latest** if its number begins with 2.
- If it begins with 1, that is VRX 1, and this VRX is not finished yet. Take the newest version
  whose number begins with 2, or wait for the finished one.
- Versions marked **Pre-release** are [for trying out what is new](#channels).

`X.Y.Z` stands for the version.

| File | For | Updates itself |
| --- | --- | --- |
| `vrx-X.Y.Z-setup.exe` | Windows, the installer. Take this one unless you have a reason not to. | Yes |
| `VRX-X.Y.Z.exe` | Windows, the program alone, with nothing installed | No |
| `vrx-X.Y.Z-x86_64.AppImage` | Linux, one file that is the whole app | Yes |
| `vrx_X.Y.Z_amd64.deb` | Linux, a package for Debian, Ubuntu and their relatives | Yes, after your password |
| `SHA256SUMS.txt` | Checking a download | |

The files that end in `.yml` are for the updater. Everything is for 64-bit Intel and AMD
processors. There is no VRX for macOS, phones or headsets.

### Checking a download

`SHA256SUMS.txt` has a long number for each file of its release. The same number has to come
out for your download. Capital and small letters count as the same.

```powershell
Get-FileHash vrx-X.Y.Z-setup.exe -Algorithm SHA256
```

```sh
sha256sum --check --ignore-missing SHA256SUMS.txt
```

Whoever has GitHub's `gh` tool can also ask where a file was built:

```sh
gh attestation verify vrx-X.Y.Z-setup.exe --repo Imperix1155/VRX
```

## Windows

VRX is for 64-bit Windows 10 and 11.

### With the installer

1. Download `vrx-X.Y.Z-setup.exe` and open it. Your browser may warn about the file first. Keep
   it only if it came from VRX's releases page.
2. If Windows says "Windows protected your PC", read [the next part](#windows-protected-your-pc).
3. Wait until VRX opens. The installer asks nothing and needs no administrator rights.
4. VRX begins with a short setup, where you sign in. The [guide](GUIDE.md#the-window) says more.

The installer is for your Windows account only. It puts VRX in `%LOCALAPPDATA%\Programs\vrx`,
with a shortcut on the desktop and in the Start menu. A newer installer can run over it at any
time: your settings and sign-ins stay. If VRX is open, the installer asks before it closes it. VRX
saves what you change within a second, so nothing gets lost.

### "Windows protected your PC"

Windows shows this for programs that are not signed and that it has not seen often. VRX's
files are not signed, so expect it. Go on only with a file that you downloaded from VRX's
releases page yourself.

1. Press **More info**.
2. Press **Run anyway**.

If there is no **Run anyway**, a rule of your organization blocks programs that are not
signed. Ask whoever looks after the computer, and do not change its security settings for VRX.

### The program alone

`VRX-X.Y.Z.exe` is all of VRX in one file. Put it where you like and open it. Nothing is
installed, and there is no shortcut.

- It does not update itself. **Settings** → **About** says "This copy of VRX can’t update
  itself. The releases page has newer ones." and has **Open releases page**. Download the
  newer file and delete the old one.
- It has the same settings and sign-ins as an installed VRX, in
  [the same folder](#where-the-files-are).

## Linux

VRX needs a 64-bit Intel or AMD processor, and a system as new as Ubuntu 22.04, Debian 12,
Fedora 36 or Rocky Linux 9. On Ubuntu 20.04 and Debian 11 it starts, but their graphics drivers can
be too old for its window. It does not start on older ones, whose C library (glibc) is below 2.30.
It works with Wayland and with X11. Please [report](#reporting-a-bug) what does not work.

VRX uses these parts of your desktop. It runs without each of them, with less:

| What | Without it |
| --- | --- |
| A password store (Secret Service, as in GNOME Keyring, KWallet or KeePassXC) | You sign in again each time VRX opens |
| A panel that shows status icons, as in KDE and Ubuntu. Plain GNOME needs an extension for it. | Closing the window ends VRX, and **In the tray** is not offered |
| A service that shows notifications | No alerts show on your desktop |
| A file chooser (`xdg-desktop-portal`) | Nothing opens where VRX lets you pick a file or folder |
| Something that opens links (`xdg-utils`) | Links in VRX may not open |

### AppImage

1. Download `vrx-X.Y.Z-x86_64.AppImage` into a folder of your own, where it can stay.
2. Allow it to run: `chmod +x vrx-X.Y.Z-x86_64.AppImage`, or the switch in your file manager's
   properties.
3. Open it.

VRX is not in your desktop's menu this way. An update puts the newer VRX in the place of this
file and keeps the file's name, so the number in the name can be older than the VRX in it. The
foot of the sidebar says which version runs. While VRX is open, leave the file where it is.

### deb

```sh
sudo apt install ./vrx_X.Y.Z_amd64.deb
```

Then VRX is in your desktop's menu, and `vrx` starts it in a terminal. The program is in
`/opt/VRX`.

For an update, your system asks for your password, as for any package. VRX never sees it. So with
**Automatic updates** on, VRX only downloads the newer one, and installs it when you press
**Restart to update**. Asking takes `pkexec`, which a desktop has. Without it, this VRX cannot
update itself: install the newer package with the line above. If VRX was open while you did that,
quit it and open it again. Until then, the old one runs on.

## Coming from VRX 1

If VRX updated and now greets you as if you were new, everything is as it should be. This VRX is
built anew and starts afresh:

- **Sign in once more.** No sign-in comes along.
- **Settings, notes, stars, linked friends and history begin empty.** Nothing is brought over from
  VRX 1, and a backup made there cannot be restored here. **Automatic updates** is off again, too.
- **What your game accounts keep is still there.** Favorites from the game show once you are signed
  in. A note that VRX 1 saved to your account comes back when you open that friend's details.
- VRX begins on the channel of the version that arrived: a dev version on **Dev**, a beta
  version on **Beta**, a finished one on **Stable**. If you were on Beta or Dev and a finished
  version arrived, choose your [channel](#channels) again.
- If VRX 1 started with your computer, VRX does, too, and with its window. If you had it start in
  the tray, choose [**In the tray**](#starting-with-your-computer-and-the-icon-beside-the-clock)
  again.

Everything VRX 1 saved stays on your computer as it was. VRX never reads or changes it:

| System | VRX 1's folders |
| --- | --- |
| Windows | `%APPDATA%\vrx`, and `%LOCALAPPDATA%\vrx-updater` for its downloads. In that second one, the installer of this VRX keeps a copy of itself, too: `installer.exe`. |
| Linux | `~/.config/vrx`, `~/.config/VRX` for its log, and `~/.cache/vrx-updater` for its downloads |

VRX 1's sign-ins are in there, and so are the backups it made by itself, unless you had picked
another folder for them. Keep the folders for as long as you may want to go back. After that you
can delete them.

### How to get it

If you still have VRX 1, what to do depends on which one:

| VRX 1 | What to do |
| --- | --- |
| The Windows installer, or the deb | Update in VRX 1 as always. This VRX takes its place, so there is still only one. |
| The AppImage | Update in VRX 1 as always. If the file has a version in its name, it goes, and the new one comes into the same folder under [its own name](#which-file-to-take). Make your own shortcuts again. |
| The Windows program alone | It cannot update itself. Download [this VRX](#which-file-to-take), then delete the old file. |

An update comes on the channel that VRX 1 is set to.

**On an older Linux, stay on VRX 1.** It also runs on systems that are older than
[this VRX needs](#linux). Do not press **Update** there, and leave **Automatic updates** off.
Otherwise VRX 1 would go, and the new VRX would not open. Only a deb on a system where VRX cannot
start at all is refused, and VRX 1 stays. If it has happened, VRX 1 comes back with what it had:
[go back to it](#going-back-to-vrx-1), and begin there with step 2.

### Going back to VRX 1

1. Set **Start with your computer** to **Off**, then quit VRX. VRX 1 does not know the entry that
   VRX has for it on Linux. It would stay there, and after a deb it would start VRX 1.
2. Download a version 1 from the [releases page](https://github.com/Imperix1155/VRX/releases). It
   has no `SHA256SUMS.txt`.
3. Disconnect the computer from the internet. If VRX 1 had **Automatic updates** on, it would fetch
   this VRX again within seconds, and install it when you quit.
4. Install VRX 1:
   - **Windows installer**: open it. It opens VRX 1 when it is done.
   - **deb**: `sudo apt install ./vrx_1.Y.Z_amd64.deb`. The system says that this is a downgrade
     and asks whether to go on. If it says that other packages are missing, connect for this step
     only.
   - **AppImage, or the Windows program alone**: VRX 1 is a second file beside this VRX. Open that
     one from now on. If this VRX does not open, delete its file.
5. In VRX 1, turn **Automatic updates** off under **Settings** → **About**. Then connect again.

VRX 1 has everything it had before. What you did in VRX meanwhile stays in
[VRX's own folder](#where-the-files-are), for when you return.

## Updates and channels

Updates are under **Settings** → **About**, in the card with the version.

1. **Check for updates** looks for a newer VRX. VRX also looks by itself, a moment after it
   opens and every few hours.
2. **Update to v…** downloads it.
3. **Restart to update** installs it and opens VRX again. If you quit VRX instead, it installs
   the update then, and stays closed.

Once there is a newer one, the foot of the sidebar has the same button: **Update**, then
**Restart**.

**Automatic updates** is off at first. When it is on, VRX downloads a newer version in the
background, and installs it when you quit VRX.

When a still newer version comes out before that, VRX takes that one instead. With **Automatic
updates** on, it downloads it, too. When that is off, you get the button to download it again, and
the older one is not installed anymore.

While your computer shuts down, VRX installs nothing. The deb never installs when you quit,
because it has to [ask for your password](#deb).

VRX checks each download before it installs it. It never goes to an older version by itself.

### Channels

**Update channel** says how early you get a version.

| Channel | You get | A version looks like |
| --- | --- | --- |
| **Stable** | Finished versions only | `2.1.0` |
| **Beta** | Finished versions, and the beta versions before each | `2.1.0-beta.2` |
| **Dev** | Finished versions, and the dev versions before each, which are the earliest of all | `2.1.0-dev.4` |

- Beta and Dev get new things sooner, and more that does not work yet.
- Dev does not get beta versions, and Beta does not get dev versions.
- After you change the channel, VRX looks at once.
- After a change to **Stable**, you keep the version you have until the finished one of that
  number, or a later one, is out.
- After a change from **Dev** to **Beta**, you may wait, too. A beta version counts as older than
  a dev version of the same number: after `2.1.0-dev.4` comes `2.1.0`, or a beta version with a
  higher number, such as `2.2.0-beta.1`.

How a version gets onto a channel is in [Releasing](RELEASING.md). What each version changed
is in the [changelog](../CHANGELOG.md).

## Starting with your computer, and the icon beside the clock

**Settings** → **Behavior** → **Start with your computer** has three choices:

| Choice | When you sign in to your computer |
| --- | --- |
| **Off** | Nothing |
| **On** | VRX opens |
| **In the tray** | VRX starts without a window, as the icon beside the clock |

Your computer's own list of startup apps counts, too. What you turn off there stays off.

While the icon is there, closing the window does not end VRX, so alerts still come.

- A click on the icon shows the window. On Linux, another click hides it.
- A right click has **Show VRX** or **Hide VRX**, and **Quit VRX**.
- **Quit VRX**, or Ctrl+Q in the window, ends VRX. It saves everything first. When that does not
  work, it stays open and [says so](GUIDE.md#closing-and-quitting).
- Opening VRX while it runs shows the window of the one that is open.
- On Linux, the icon is only there while a panel shows it. Without one, closing the window ends VRX.
  Right after VRX opened, that can take up to 20 seconds, because the icon may still come. When the
  icon goes while the window is closed, the window opens again after a moment.

## Where the files are

| | Windows | Linux |
| --- | --- | --- |
| The program | `%LOCALAPPDATA%\Programs\vrx` | `/opt/VRX` for the deb. The AppImage is where you put it. |
| VRX's folder | `%APPDATA%\com.imperix.vrx` | `~/.local/share/com.imperix.vrx` |
| Sign-ins | Windows Credential Manager | Your desktop's password store |
| The entry that starts VRX with the computer | In the registry, for your account | `~/.config/autostart/com.imperix.vrx.desktop` |

To open a `%…%` folder, paste it into the address bar of File Explorer. On Linux, VRX's folder
is below `$XDG_DATA_HOME`, and the start entry below `$XDG_CONFIG_HOME`, if you set those.

VRX's folder holds your settings and notes (`settings.json`), the history (`history.db`),
pictures VRX has loaded (`pictures`), your background picture (`background`), the backups
unless you chose another folder (`backups`), the log (`logs`), and a downloaded update
(`newer`). [Data](DATA.md) describes each file. [Privacy](PRIVACY.md) says how long things are
kept and how to delete them in VRX.

Your password is never saved. What keeps you signed in is only in the credential store.

## Uninstalling

To take your sign-ins off the computer, first press **Sign out** for each account under
**Settings** → **Accounts**. Then quit VRX.

| You have | Do this |
| --- | --- |
| The Windows installer | In Windows' settings, find **VRX** in the list of installed apps and uninstall it. |
| The program alone, or the AppImage | Set **Start with your computer** to **Off**, quit VRX, and delete the file. |
| The deb | Set **Start with your computer** to **Off**, quit VRX, then `sudo apt remove vrx`. |

On Windows, this takes away the program, its shortcuts, the entry that starts it with the
computer, and the name that its alerts had. The deb takes away the program, the `vrx` command
and the menu entry.

This stays until you delete it by hand:

| What | Where |
| --- | --- |
| Settings, notes, history, pictures, the log, backups that VRX made by itself | [VRX's folder](#where-the-files-are) |
| Backups in a folder you chose, and files you exported | Where you put them |
| Sign-ins, if you did not sign out | Windows: Credential Manager, **Windows Credentials**, the entries that end in `.VRX`. Linux: in your password store, the entries whose names end in `@VRX`. |
| The start entry, if it was on when you removed the program alone, the AppImage or the deb | Linux: `~/.config/autostart/com.imperix.vrx.desktop`. Without VRX it does nothing. Windows: the value `com.imperix.vrx` under `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`. |
| The name that alerts had, if you had the program alone | Windows: the key `HKCU\Software\Classes\AppUserModelId\com.imperix.vrx` in the registry. |
| A copy of the installer | Windows: `%LOCALAPPDATA%\vrx-updater\installer.exe` |
| What VRX 1 saved | [VRX 1's folders](#coming-from-vrx-1) |

Deleting VRX's folder removes your settings, notes and history for good. If you install VRX
again without deleting it, everything is back.

## When something does not work

Words in quotation marks are what VRX shows.

### Installing and opening

| You see | Why | What to do |
| --- | --- | --- |
| "Windows protected your PC" | VRX's files are not signed. | **More info**, then **Run anyway**. See [above](#windows-protected-your-pc). |
| You open VRX, and a window that was open already comes to the front | VRX was running beside the clock. Only one VRX runs at a time. | Nothing. To end it, use **Quit VRX** in the icon's menu. |
| VRX wants you to sign in after the update from VRX 1 | VRX starts afresh. | Sign in once more. See [Coming from VRX 1](#coming-from-vrx-1). |
| No window comes at all | The window could not open. `logs/vrx.log` in [VRX's folder](#where-the-files-are) may say "The window could not open". | On Linux, VRX needs [a system that is new enough](#linux), and something that draws, such as `mesa-vulkan-drivers`. Open it in a terminal: it says there what is missing. If your system is too old, [go back to VRX 1](#going-back-to-vrx-1), from step 2 on. Otherwise [report it](#reporting-a-bug). |
| On Linux, the window stays black | Older versions of Mesa do this where there is no graphics card, as in a virtual machine. | Update the system, or at least Mesa. |
| On Linux, closing the window ends VRX | Your desktop shows no status icons. | Add a panel or an extension that shows them, or leave the window open. |

### Settings and sign-ins

| You see | Why | What to do |
| --- | --- | --- |
| "Your settings cannot be saved. Is VRX open twice, or the disk full? They last until this one closes." | Another VRX has VRX's folder, the disk is full, or the folder cannot be written to. | Quit every VRX, also the icon beside the clock, and open it once. If the words stay, make room on the disk, and make sure that you may write to [VRX's folder](#where-the-files-are). VRX tries again every minute. `logs/vrx.log` or `logs/vrx.second.log` in there says why. |
| "VRX already tried. Try again in a little while." | You pressed **Retry** or **Try again** many times within a minute. | Wait a minute. |
| "No sign-in here. Close the other VRX, then open this one again." | The same. This VRX leaves the sign-ins to the other one. | The same. |
| "A newer VRX saved your settings, so changes made here last only until VRX closes. Update VRX to keep them." | You went back to an older VRX. It does not write over what the newer one saved. | Update VRX. |
| "VRX couldn’t read some or all of your settings and notes, so those start afresh. The old ones stay in VRX’s folder as settings.unread.json." | The settings file is damaged. VRX kept it under the name it shows. | Press **Close**, and keep the file. Your notes are in it, so do not post it where everybody can read it. |
| "Your saved history is damaged, so VRX began a new one. The damaged file stays in VRX’s folder as history.damaged.db. If you have a backup, you can restore it." | The history file could not be read. VRX kept it under the name it shows. | **Restore…**, if you have a backup. Pick one that does not say **Made after your history was damaged**: those have only what came later. Without a backup, press **Close**. The words stay until you do one of the two, also after VRX was closed. Your notes and stars are not in that file, so they are still there. |
| "VRX could not open this computer’s credential store. An older sign-in may still be in it." | The credential store did not answer. On Linux, none is running, or it is locked. | Unlock or install a password store, then open VRX again. |
| "VRX could not save this sign-in on this computer. It lasts until VRX closes." | The same. | The same. Until then you sign in each time. |
| "That is why VRX is still open. Quit or restart again, and it closes all the same." | You ended VRX, and what the words above that name is not done: your settings or your activity are not saved, something you deleted is still in its file, or you are not signed out. | Wait a minute, because VRX keeps trying. Only signing out it does not try again by itself: the next row says what helps. Or end it again: then what was not saved is lost, and what you deleted comes back. |
| "VRX has not signed you out of VRChat yet. Your sign-in is still on this computer, and VRX would use it again." | The credential store did not answer, so the sign-in is still in it. | Unlock the password store, then sign out once more under **Settings** → **Accounts**. When you turned the platform off, turn it on again first. |

### The live connection

| You see | Why | What to do |
| --- | --- | --- |
| "No live connection to VRChat right now, so this may be out of date. VRX keeps trying." | The internet or the platform is away. Or your network only lets programs out through a proxy: VRX uses the one that the variable ALL_PROXY or HTTPS_PROXY names, but not for its live connection. | Wait, and look at the platform's status page. With a proxy, let VRX out without it, or use a VPN. |
| "VRX can’t see yet who is online on ChilloutVR. It keeps trying." | The same. ChilloutVR says who is online only over the live connection, so everybody there looks offline. | The same. |
| "This computer slept, so VRX doesn’t know where your VRChat friends are now. It checks again within the hour." | By itself, VRX asks for your friends only a few times an hour. | Press **Try again**, which asks at once, or wait. |

### Updates

| You see | Why | What to do |
| --- | --- | --- |
| "This copy of VRX can’t update itself. The releases page has newer ones." | It is the program alone, a second VRX that is open, or a deb on a system without `pkexec`. Or, on Linux, it is neither the AppImage nor installed from the deb, such as an AppImage that was unpacked. | **Open releases page**, and install the newer file yourself. |
| "Couldn’t check for updates. Check your connection and try again." | GitHub did not answer. | Try again later. |
| "Couldn’t download the update. Check your connection and available storage, then try again. If it keeps failing, install the latest release yourself." | The download stopped, the disk is full, or the file was not the one that the release names. | Try again, or install the file from the releases page. |
| "Couldn’t install the update. Try again. If it keeps failing, install the latest release yourself." | The downloaded file changed. Or the AppImage was moved or replaced while VRX ran, or its folder cannot be written to. Or, for the deb, the password was wrong, nothing on your desktop could ask for it, or the system did not install the package. | Try again, or install the file from the releases page. |
| "Nothing was installed, because the password was not given. Press Restart to update to try again." | You closed the window that asks for the password for the deb. | Press **Restart to update** and enter your password. |
| No newer version comes, although one is out | It is on another channel, or VRX has not looked yet. | Look at **Update channel**, then press **Check for updates**. |

### Starting with your computer

| You see | Why | What to do |
| --- | --- | --- |
| "This is turned off in your computer’s own settings." | You turned VRX off in the computer's list of startup apps. | Turn it on there, or choose **Off** and then **On** in VRX. |
| "Your computer didn’t accept this. Try it again." | The entry could not be written. | Try again. |
| "This copy of VRX can’t start with your computer." | A second VRX is open, or the path to the program has a quotation mark or a line break in it. | Quit the other VRX, or move the program. |
| VRX no longer starts after you moved the AppImage or the program alone | The entry names the old place. | Open VRX once from the new place. It corrects the entry. |

### Alerts

| You see | Why | What to do |
| --- | --- | --- |
| No alerts show | **Do not disturb** is on, or your computer holds them back. If it refused one, the log says "Windows did not show an alert" or "The desktop did not show an alert". | Press **Show an alert** under **Settings** → **Notifications**, which works during **Do not disturb**, too. If nothing shows, allow VRX's notifications in your computer's settings. On Linux, your desktop needs [a service that shows them](#linux). |

For everything on VRX's pages, see the [guide](GUIDE.md).

## Reporting a bug

You need a GitHub account for this.

1. Open **Settings** → **About** and press **Report a bug**. GitHub opens with your VRX
   version, how you installed it, and your system filled in. Nothing about your accounts is in
   it.
2. Say what you pressed and what happened. Everybody can read that page, so leave out
   passwords, codes, and anything about you or your friends.
3. If it helps, press **Open log folder** and copy the last lines of `vrx.log` into the box
   **Log**. When a second VRX is open, take `vrx.second.log`, too. The log says what went wrong
   and when. It never says who you or your friends are.

When VRX is slow, **Show performance** on the same tab has **Copy report**.

A security problem does not belong on that page. [Security](../SECURITY.md) says how to tell
