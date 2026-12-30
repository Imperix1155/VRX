# Privacy

VRX is not official. It has no accounts of its own, no ads, and no telemetry or analytics. It
talks to the platforms you turn on, and to GitHub for updates. Everything it saves stays on your
computer.

This page says what VRX keeps, what it sends, and how you see, delete and export it.
[DATA.md](DATA.md) describes the same files for people who change VRX.

## What VRX keeps

All of it is in VRX's folder: `%APPDATA%\com.imperix.vrx` on Windows and
`~/.local/share/com.imperix.vrx` on Linux. [INSTALL.md](INSTALL.md#where-the-files-are) says
where everything else is. On Linux, only your own user can read the files in it. On Windows, that is
so for everything below your user's folder.

| What | File or folder | How long |
| --- | --- | --- |
| Your settings | `settings.json` | Until you change them |
| Your notes, stars, linked friends, favorite worlds, and which friends alert you | `settings.json` | Until you change them |
| Activity: friends who came online, went offline or changed worlds, new and lost friends, earlier names | `history.db` | As long as **Kept** says. It starts as **90 days**. |
| Your instances: where you were, for how long, and who was there | `history.db` | The same |
| Your friends list: the ID and name of each friend, and since when | `history.db` | As long as they are on your list, whatever **Kept** says. Only **Until VRX closes** deletes it. |
| Names of worlds VRX looked up | `history.db` | 24 hours |
| Pictures of friends and worlds | `pictures` | 14 days, and never more than 128 MB or 4,000 files |
| Your background picture, as a copy | `background` | Until you press **Remove** |
| The log | `logs` | Two files of 256 KB each. Older lines fall out. A second VRX that is open beside the first writes a third one, which begins anew each time. |
| Backups | `backups`, or the folder you chose | As many as **Copies to keep** says. It starts as 5. |
| A downloaded update | `newer` | Until it is installed |
| Settings that VRX could not read, notes included | `settings.unread.json`, and more with a number | Until you delete the file |
| A history that was damaged | `history.damaged.db`, and more with a number | Until you delete the file. **Clear** and **Kept** do not reach it. |
| Your sign-ins | Your system's credential store | Until you sign out |

Things to know about activity:

- VRX sees what friends do only while it is open.
- Your VRChat instances can be from before you first opened VRX. It reads VRChat's 8 newest log
  files from their beginning, and saves the name and ID of everybody they say was there, not
  only of friends.
- For a friend who changed worlds, VRX saves the world's name, not which instance it was.
- Activity, notes and stars are kept for each of your accounts by itself. A second account on the
  same computer sees none of them.
- When the saved history is damaged, VRX begins a new one. It does not read again from VRChat's
  log files what was before that, because it no longer knows what you deleted.
- VRX saves at most 1,000,000 activity entries and 100,000 instances. After that, the oldest go.
- Your computer's clock can be wrong. So when VRX deletes what is older than **Kept** says, it goes by
  the time that VRChat, ChilloutVR and GitHub say. While VRX reaches none of them, some of it stays
  longer. **Clear** always works.
- Hiding the **Activity** page does not stop the saving. Only **Until VRX closes** does.

## See it

- The **Activity** page shows the saved activity and instances of the accounts you are signed
  in to. [GUIDE.md](GUIDE.md#activity) explains it.
- **History** in a friend's details shows what is saved about that friend.
- **Open log folder** under **Settings** → **About** shows the log.
- `settings.json` is text. Any editor opens it. Close VRX before you change it.

## Delete it

| To delete | Do this |
| --- | --- |
| One kind of activity | On **Activity**, pick the kind and the platform, then press **Clear**. Older entries of that kind go, too. **All** does not include **Instances**: clear those as well. With **All** and **Friends list**, **Friends since** and **Earlier names** in your friends' histories go, too. **Clear** is off while a search or dates narrow the list. |
| Activity older than a time | On **Activity**, press **Kept** and pick a shorter time. VRX asks first: **Switch and delete**. |
| All activity, instances and the saved friends list, and save none from now on | The same, with **Until VRX closes** |
| A note or a star | Empty the note, or take the star off, in the friend's details. |
| A sign-in | **Sign out** under **Settings** → **Accounts**. This also deletes that platform's saved pictures. Your history and notes stay. |
| Your background picture | **Remove** under **Settings** → **Appearance**. Your own file stays where it is. |
| Everything | Sign out, quit VRX, and delete VRX's folder. See [Uninstalling](INSTALL.md#uninstalling). |

Deleting cannot be undone. Backups and exported files keep what was in them when they were
made. Delete those files yourself. When there are such backups, VRX says so before it deletes,
and names every folder they are in.

Deleting VRX's folder does not touch the notes and favorites in your game accounts. While you
are signed in and **Save notes to my accounts** is on, emptying a note empties it on the
account, too. When it is off, or the friend is linked, the account keeps what it has. To delete a
note everywhere, empty it before you link the friend or turn the setting off. To see which side
changed a note, VRX keeps a hash of what both last had in common, not the note itself.

## Export and back up

- **Export…** under **Settings** → **Accounts** saves your friends, notes and favorites to a
  file that other programs can read. It holds only the accounts that are signed in.
- **Back up…** saves your history for every platform, your notes, stars and linked friends in
  one file. **Restore…** brings such a file back. Both are in the popup that **Kept** opens.
- **Back up automatically** under **Settings** → **Accounts** makes copies while VRX is open. It
  starts as off. Nothing is uploaded.
- With **Until VRX closes**, automatic backups have no history in them, and a restore brings
  none back.

A backup does not hold how VRX looks, and no sign-in. It does hold the IDs of your own
accounts, your friends' names, your notes, your favorite worlds and which friends alert you, so
keep it to yourself.

Before a restore replaces anything, VRX puts a copy of what you had in the backup folder, or in
its own `backups` folder when it cannot use the one you chose. Such a copy stays for at least 7
days, unless there are more than 5 of them. Then the oldest goes.

## What goes to VRChat and ChilloutVR

VRX talks to a platform only when it is turned on. Each request says that it comes from VRX,
and which version.

| What | When |
| --- | --- |
| Your username or email, your password, and a verification code | When you press **Connect** or **Verify**. Only the platform they are for gets them. |
| The key that keeps you signed in | With each request to that platform |
| Questions about your friends, favorites, invites, worlds and groups | While you are signed in. [REQUESTS.md](REQUESTS.md) lists each one and how often. |
| What you type into a search | When you search |
| Changes, such as an invite, a friend request or your profile | Only when you press for them |
| A note | When you write one while **Save notes to my accounts** is on. It starts as on. |
| A favorite in your game account | When you pick one of its groups in the star's menu. The menu has them while **Use my game favorites** is on. It starts as on. |

Turn **Save notes to my accounts** off, and VRX sends no more notes. The note of a linked
friend never goes to an account: that person has one note for all of their accounts, and it is
in VRX only. **Star in VRX** is always in VRX only. Turn **Use my game favorites** off, and VRX
no longer asks for the favorites in your game accounts.

The pictures of friends and worlds come from their platform, too.

## What goes to GitHub

GitHub learns nothing about your accounts.

- **Looking for a newer version.** VRX asks 5 seconds after it opens, and about every 4 hours
  after that. It does so even when **Automatic updates** is off. The request names VRX and its
  version. A copy that cannot update itself never asks.
- **Downloading it.** Only when **Automatic updates** is on, which it is not at first, or when
  you press the button that names the newer version.
- **Report a bug** opens GitHub in your browser, with your VRX version, your system and how VRX
  was installed filled in. GitHub gets those three when the page opens, and the report itself
  only when you send it.

[INSTALL.md](INSTALL.md#updates-and-channels) says more about updates.

## What never leaves your computer

- Your activity and your instances
- Linked friends, and which friends alert you
- The stars you give in VRX
- Notes, while **Save notes to my accounts** is off, and the notes of linked friends
- Your settings and your background picture
- The log, and what **Show performance** measures
- Backups and exports. VRX only writes them to its own folder, or where you pick.

## What VRX reads from other programs

VRX never writes into the folder of a game or of another app. It also refuses such a folder
for backups.

| What | When | Why |
| --- | --- | --- |
| VRChat's own log files | Every 5 seconds while you are signed in to VRChat and activity is kept | To know which instances you were in, and who was there |
| The sign-in that VRCX keeps | When you press **Use my sign-in from VRCX** | To sign in to VRChat without your password |
| The history that VRCX keeps | When you press **Bring in from VRCX** | To add your VRChat instances, friends since, and earlier names. VRX reads a copy and deletes the copy afterwards. |
| The sign-in that the ChilloutVR game keeps, and the ones CVRX keeps | When you press **Use my sign-in from ChilloutVR** | To sign in to ChilloutVR without your password. To find the game, VRX also reads Steam's list of game folders and CVRX's settings. |
| Which programs are running | When you join or launch a game, while Do not disturb waits for one, and while VRX reads VRChat's log | To see whether a game is open |

The platforms differ here because of what there is to read. VRX reads no log for ChilloutVR:
those instances come over the live connection. VRCX has VRChat history only.

With **Until VRX closes**, VRX does not read VRChat's log.

## What VRX gives to other programs on your computer

- **Your system's notifications** get the text of each alert. After more than 20 since VRX
  opened, it takes the oldest of those away.
- **XSOverlay** gets the same alerts while **Alerts in VR** is on. They go to this computer
  only.
- **The game, or Steam,** gets the instance to open when you press **Join**.
- **Your clipboard** gets what you copy: a link, an ID, or the numbers of **Copy report**.

## Passwords and sign-ins

VRX sends your password to its platform only, and never saves it. The password of your computer,
which an update of the deb on Linux asks for, goes to your system. VRX never sees it.

What keeps you signed in is a key from the platform. VRX keeps it in your system's own
credential store, with your account's ID and name: Windows Credential Manager, or your
desktop's password store on Linux. There is one entry for each platform. It is in no file of
VRX's, in no backup and in no export.

- **Sign out** makes VRX forget the key. VRX does not tell the platform.
- When a platform ends your sign-in, VRX forgets the key, too.
- Turning a platform off keeps its sign-in saved, for when you turn it on again.
- If the credential store cannot be used, VRX says so. You stay signed in until VRX closes.
- A sign-in from VRCX, the game or CVRX is read once, when you press for it. From then on it is
  kept like any other.

## The log

VRX writes what went wrong, and when, to `logs/vrx.log`. It is there for bug reports, and VRX
sends it nowhere. You decide whether to attach it.

A line is a time and a fixed sentence, from VRX or from a library it is built with. With it can
be the kind of an error, a status number, or a place in the code. Once an hour, VRX also writes
how many requests it made. The first line of each start names the VRX version and your system.

The log never holds:

- your name, or anybody else's
- IDs of accounts, friends, worlds or instances
- notes, or anything you typed
- passwords, keys or codes
- the names of your folders
