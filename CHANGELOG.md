# Changelog

What is new in VRX, for the people who use it. The form is that of
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions count the way
[Semantic Versioning](https://semver.org/) says. This begins with VRX 2. What came before is on
the [page with all releases](https://github.com/Imperix1155/VRX/releases).

## [Unreleased]

## [2.0.0-dev.5] - 2027-01-01

### Security

- On Linux, VRX uses a corrected version of the package that talks to your desktop.

## [2.0.0-dev.4] - 2026-12-30

### Fixed

- **Activity** → **Instances** shows your VRChat instances. It stayed empty, because the game says
  in another way by now who is signed in. **Logging** has to be on **Full** in the game's settings,
  under **Debug**.
- On Windows in Russian, Polish and many other languages, VRX sees again whether a game is open. So
  **Join** takes you there in the open game, and **End when a game starts** works.
- Friends who just hid where they are stay hidden, also when a list from a moment before comes in.
- VRX no longer notes that somebody stopped being your friend when the platform only left them out
  of a list now and then.
- After your computer slept for a while, **Join** no longer leads to where a friend was before. And
  nobody shows as **Private** only because VRX does not know yet where they are now. When it takes a
  while until VRX knows it, a page says so, and **Try again** asks at once.
- VRX no longer says that you have no friends online, or that nothing is hot, when it cannot know
  that, also when only some of your friends loaded. Instead of the number it shows **…**. With
  **Hide empty sections** off, the **Dashboard** says what did not load, not that there is nothing.
- The **Inbox** says **Nothing waiting** only when VRX can know that. On ChilloutVR, it looks again
  after each break of the live connection. When there has been no live connection for two minutes, it
  says so, and so do the pages about friends. It no longer says that something is wrong when only the
  list of friends did not load.
- When your computer's clock is wrong and far ahead, VRX no longer deletes your whole history as too
  old. It goes by the time that VRChat, ChilloutVR and GitHub say, also when you bring in your history
  from VRCX or restore a backup. While none of them ever answered, nothing is too old.
- **Quit VRX** and **Restart to update** wait up to three seconds for what is not saved yet, what you
  deleted, or a sign-out that is not over. A backup that has begun is finished first.
  When something is still not done after that, or a backup did not work while the window was closed,
  the window comes back and says what it is.
- When signing out did not work, VRX keeps saying that your sign-in is still on your computer: also
  when you turn that platform off, when VRX asks it once more whether you are signed in, and when
  only an earlier sign-in of yours is still there. And a backup that fails while **Restart to
  update** waits for it keeps VRX open until you have seen that.
- **Bring in from VRCX** waits until your friends are loaded. Before that, it left out since when
  you are friends. When only some of them loaded, it says so, and you can do it again later. Doing it
  again also adds the instances that were missing right before or after one that you have already.
  When you came to somebody's instance twice, both times are in your history, also when you were back
  within a minute. And when VRCX was cut off and looks open to VRX, the message says what helps.
- Restoring a backup works while nobody may write to your backup folder, or its drive is full: the
  copy of what you had goes to VRX's own folder then. A backup with nothing but earlier names of your
  friends brings those back, too. And that copy stays when your computer's clock leaps before you
  restore another one, or was wrong until you opened VRX again.
- **Clear** on **Activity** can be pressed while the list is empty, because it also deletes what does
  not show there. It deletes all earlier names of your friends, also when your computer's clock was
  wrong for a while.
- With **Automatic updates** off, VRX no longer downloads a still newer version by itself while one
  waits. It offers it to you. When you turn them off, only a version that you pressed for stays ready
  to install. And when you pick another **Update channel** while **Restart to update** is still at
  work, or your computer asks for your password, the version from the old one is not installed.
- The notice about a damaged history stays when a restored backup brought no history back.
- One file that VRX cannot delete no longer keeps it from tidying up the pictures it saved. And a
  picture that a platform does not have is not asked for again when the window moves to another
  screen.
- An alert about an invite names the newest one, as the **Inbox** does, and says nothing about one
  that was taken back. The name somebody gave an instance no longer stands for the world's.
- **Explore** says so when **Favorites** does not show all the worlds from your game account. VRX
  reads the first 400, and of a world that is gone, VRChat does not say which one it was. The star's
  menu counts those that are gone, too, and says no number where it could be too low. **Export…**
  says it as well when some of your favorites are not in the file for that reason.
- The **Inbox** has the newest 100 of each platform. When more waited, it says so now, and no longer
  that nothing is waiting. The number in the sidebar also counts what reached VRX late.
- An instance whose platform does not answer is no longer called gone. VRX says that it couldn’t load
  it.
- **Search** says so when you typed more than 64 letters. Before, it said that it couldn’t search,
  and **Try again** never helped.
- An instance in your log lists the first 200 people who were there. It says so now when there were
  more.
- <kbd>Ctrl</kbd>+<kbd>X</kbd> in an empty box no longer ends VRX, and neither does
  <kbd>Ctrl</kbd>+<kbd>Z</kbd> after typing with an input method, as for Chinese. In Japanese, it
  takes back the whole word, not half of it, and it stops at what VRX filled in, such as your
  **Bio**. And a word that you left in the middle stays when you come back to type more.
- <kbd>Shift</kbd>+<kbd>Home</kbd> and <kbd>Shift</kbd>+<kbd>End</kbd> mark text where you type,
  and <kbd>Ctrl</kbd>+<kbd>Y</kbd> does again what <kbd>Ctrl</kbd>+<kbd>Z</kbd> took back.
- <kbd>Esc</kbd> also puts back the width of a **Dashboard** section while you drag its side.
- On Linux, closing the window right after VRX opened no longer ends it when its icon beside the
  clock is still on its way.
- On Windows, the icon beside the clock says **VRX** when you point at it, also when VRX started
  before the taskbar was there.
- Turning **Save notes to my accounts** off now also stops a note that was still waiting to go out.
- When answers keep breaking off, VRX now leaves the platform alone for a minute, as it does when
  there is no answer at all. When a platform says until when to wait, VRX does so, also while your
  computer's clock is wrong, and also when the platform says that it is down.
- A platform that you turn off is not asked about your account anymore, also when VRX was just about
  to do so.
- **End when a game starts** no longer takes a game that was open all along for a new one after you
  turned its platform off and on.
- Friend requests on ChilloutVR work again at once after you turn it off and on.
- On Linux, VRX notices within a minute that its live connection is dead. It took up to twelve.
- When your settings could not be saved for a moment, VRX tries again by itself within a minute. And
  the notice about it names a full disk as a reason, too.
- Do not disturb says "1 minute left".
- The box for the name of friends you linked takes no more letters than VRX keeps.

### Security

- On Linux, VRX uses newer, corrected versions of the packages that talk to your desktop.

## [2.0.0-dev.3] - 2026-12-28

### Changed

- Hot Instances fills the page: one card takes the whole row, two take half of it each, and three
  a third each. There are never more than three beside each other.
- The Dashboard shows no more than three hot instances. See all leads to the others.
- While you drag a section of the Dashboard to another place, the others make room and an outline
  shows where it will be. Esc puts it back.
- The right-click menu of a Dashboard section is shorter. Point at Reorder for its width and for
  Move up and Move down. Compact is a switch now.

### Security

- On Linux, VRX uses a corrected version of the package that talks to your desktop.

## [2.0.0-dev.2] - 2026-12-28

### Changed

- On a large or wide screen, worlds get larger cards instead of more in a row, and their pictures
  stay sharp.
- Explore fills its last row, as long as there are enough worlds.
- On Explore, what a list is about and how many worlds it shows are on one line.

### Fixed

- Words no longer run out of their buttons, or get cut off, after VRX moves to a screen that draws
  everything larger or smaller.
- On a large or wide screen, a single world under Hot instances or Popular now no longer covers the
  whole Dashboard.

## [2.0.0-dev.1] - 2026-12-27

VRX is built anew, from the ground up. It looks and works like the VRX you know, and is much
lighter. This is the first test version of it, so expect a rough edge here and there, and please
[tell us](https://github.com/Imperix1155/VRX/issues/new/choose) when you find one.

### What to know first

- **Sign in once more.** Nothing is carried over from VRX 1: no sign-ins, settings, notes or
  history. VRX 2 starts fresh and leaves everything of VRX 1 where it is.
- **You can go back.** Download a version 1 from the
  [page with all releases](https://github.com/Imperix1155/VRX/releases). It still has everything
  you had there. Disconnect from the internet before you install or open it, and turn off Automatic
  updates there, under Settings → About. Otherwise it may bring you VRX 2 again.
- **On Linux, look at your system first.** VRX needs Ubuntu 22.04, Debian 12, Fedora 36, Rocky
  Linux 9, or something as new. On older ones it may not open, so stay on VRX 1 there and do not
  update.

### Changed

- The Windows installer is about 13 MB. It was 125 MB. The AppImage is about 23 MB instead of 131,
  and the deb about 18 MB instead of 105.
- VRX needs less than half the memory: 223 MB instead of 544 MB when we measured both on a Mac
  with sample accounts.
- VRX rests while nothing happens, and leaves the processor to your game.
- On Linux, the AppImage no longer needs `libfuse2`. On a desktop that shows no icon beside the
  clock, closing the window now ends VRX.

### Added

- Settings → About → Show performance also counts how often VRX asked VRChat and ChilloutVR for
  something within the last hour.
