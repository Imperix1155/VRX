# Changelog

All notable changes to VRX are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- VRX takes about 12 MB less space: libraries it carried twice are in the app
  once now.
- Activity, Instances and a friend's History open with the newest 300 entries,
  and Show older adds 300 more.
- Choosing "Until VRX closes" for Keep activity for empties the lists at once.
  Activity used to go on showing what it had just deleted.
- Every button that asks again says "Retry". Some said "Try again".
- Refresh looks the same on Friends, Explore, Groups and Avatars, and says
  "Refreshing…" while it runs.
- Avatars and the Dashboard's Wearing now say what is loading, missing or out of
  date in the same words as Groups and Search.
- Settings → Accounts keeps the password you typed when a sign-in fails, as the
  sign-in screen does.
- The sign-in screen stays on the ChilloutVR tab while you use it, also when
  VRChat asks for a code in the meantime.
- On Linux, only your own user account can read VRX's settings and sign-in
  files.
- One sheet, friend details, panel or menu is open at a time, also when you open
  them with the keyboard. Escape closes the newest one first.
- A sheet also slides in the first time you open one.
- After VRX reconnects, you can join a friend as soon as VRX hears where they
  are. It used to wait for the whole friends list.
- Identities: the list to choose an account from leaves out the one that is
  linked already. The question before you replace or end a link shows the shared
  note as you typed it, also when it could not be saved. It used to send you
  back to the note first.
- Unfriend, Block and Unblock wait their turn when you press one right after
  another, as Accept, Decline and Add friend do. They used to be refused for
  three seconds.
- Inbox: when Accept or Decline doesn't work, the reason shows on that request.

### Fixed

- While your settings file can't be read, saved history stays as it is: VRX adds
  nothing, since you may have turned it off, and deletes nothing, since a choice
  made then can't be saved.
- VRX stays in your computer's startup list when its settings file can't be
  read. Changing any setting then used to take it out.
- Notes and stars stay in VRX when your settings file can't be read, or was
  damaged and started over, until you turn on saving them to your accounts
  again. You may have turned that off, and VRX used to go by the default, on.
- Searching Activity for a few letters that happen to be in "VRChat" or
  "ChilloutVR", like "cha", no longer lists everything on that platform. The
  whole name does, and so do "VRC" and "CVR".
- A note or a favorite that waits its turn is not sent to your account when that
  person has left your friends list, or the setting was turned off, in the
  meantime.
- With more than 2,048 friends, everyone's alerts and Activity entries come
  through. VRX used to lose track of some of them.
- A favorite you add while Refresh is running stays. It could disappear from VRX
  until the next Refresh.
- A world or group name VRX knows no longer turns into "Unknown World" for a
  moment, once a day or after a restart, while VRX looks it up again.
- Like and Dislike on a world keep keyboard focus while your rating is saved.
- Favorite groups you never named are called "Group 1" and so on in VRX's own
  language. They were always in English.
- Search results say Friend, and a profile offers Add friend or Unfriend, by your
  friends list as it is now, not as it was when you searched.
- Someone you unfriend on VRChat leaves your friends list at once, also while
  the live connection is down.
- ChilloutVR: a friend request, Unfriend or Block pressed just as the live
  connection closes says it was not sent. VRX used to say it was.
- ChilloutVR: when VRX cannot read the list of who is online that comes with a
  new connection, it asks for it again. The next change used to show everyone
  else as offline.
- Setting your computer's clock back no longer holds up everything VRX loads
  until the clock has caught up. When a platform keeps failing, requests that
  were already waiting stop too.
- A friend note longer than 500 characters, brought in from your account, keeps
  what you already cut from it when you close the friend before it fits.
- When VRChat or ChilloutVR refuses one request while you are still signed in,
  VRX says it couldn't load or save instead of asking you to sign in again. This
  covers profiles, search, groups, avatars, notes and game favorites.
- A VRChat sign-in that fails, for example while you are offline, no longer
  throws away the sign-in VRX had saved.
- VRChat sign-in: when your code was right but VRChat doesn't answer right after
  it, press Verify again to finish. You used to have to start over.
- ChilloutVR: one refused request no longer signs you out. VRX first asks once
  more whether your sign-in still works.
- When a platform asks VRX to slow down just as VRX starts, it tries again a
  minute later, also while VRX is hidden in the tray.
- Friends in a few private worlds or groups in a row no longer keep VRX from
  asking VRChat for anything for a minute.
- A linked friend's details no longer switch to one of the two accounts while
  they slide out.
- An invite or friend request that a mute kept quiet no longer counts toward
  the limit on alerts, so the next one after the mute shows.
- "Use my sign-in from VRCX" and "Bring in from VRCX" no longer fail because
  another program saved something beside VRCX's folder, or because that folder
  is a link to another drive. The sign-in also works when VRCX's database is
  larger than 512 MB.
- On Linux, "Use my sign-in from ChilloutVR" also finds the game when Steam was
  installed as a Flatpak.
- Dashboard: in a window with room for one column, reordering no longer offers
  edges to drag on blocks that are always as wide as the page.
- Changing the update channel while VRX is checking for updates now checks the
  new channel as well. It used to wait for the next check, hours later.
- Joining a friend who just moved no longer waits for their new instance forever
  when the friends list can't be read. The confirmation says that you can't join
  them there any more.
- Choosing where to join a linked friend: a place they left and came back to can
  be chosen again without opening the list anew.
- Export says so when the file with your linked people can't be read. It used
  to leave them out without a word.
- Identities stays open when your other platform signs in meanwhile. Linking
  works while a friends list VRX already has could not be refreshed.
- Friends: a linked person who left your friends list is gone from it at once,
  also under the pointer.
- Escape no longer closes friend details while a dialog above them is saving.
- Dialogs like Identities, History and Edit profile show their whole soft
  shadow. It was cut off in square corners.
- Activity:
  - What you see is what is saved. Deleted entries leave every list at once, also
    a search, Show older and a friend's History, and a world or a name VRX learns
    later shows in all of them.
  - A friend's History has a Retry button when it can't be loaded.
  - VRX says that someone left your friends list only after two readings of the
    list without them. It could count the same one twice.
  - VRChat's instances are kept when another program holds the history file
    for a moment, and when an older VRChat log cannot be read. A failed look
    at what is running no longer ends the room you are in.
- Automatic backups: old copies are cleared away only right after a new one was
  made and checked. Choosing fewer copies to keep deletes nothing until then.
  After you change the folder, Last backup no longer shows the time of a copy in
  the old one.
- Bring in from VRCX: a room whose end VRCX never saw now lasts until you left
  it, not until the last other person was seen.

## [1.6.0-dev.18] - 2026-12-25

### Fixed

- Beta updates: a check no longer fails, or misses a new stable release, once
  ten dev builds have been published since.
- Saved history is no longer trimmed to 90 days when your settings file could
  not be read, or was damaged and started over. VRX keeps everything until you
  choose again how long to keep it.
- ChilloutVR: while you are signed out, VRX no longer wakes up every minute to
  retry a live connection it has no account for.
- A saved history file that another program holds open is left where it is.
  VRX used to set it aside as damaged and start an empty one.
- Settings → Accounts → Back up automatically:
  - A restore that fails no longer removes the safety copy from the restore
    before it.
  - A backup with a file missing or cut short no longer pushes out a complete
    one, and VRX no longer makes a backup without history while it cannot read
    the history you keep.
  - A backup made while history was not being kept no longer offers a Restore
    that could only fail. The list says it has no saved history.
  - Only copies of the history you have now are counted and cleared away. When a
    damaged history file is started over, or another installation used the same
    folder, the copies made before stay until you delete them.
  - A chosen backup folder is no longer forgotten when VRX cannot read its own
    note of it. If the note is damaged, VRX asks you to choose the folder again.
  - The safety copy holds everything saved up to the moment a restore replaces
    it, also what came in while the restore was getting ready.
  - The safety copy is in the Restore… list, as "What you had before the last
    restore", so you can undo a restore. It is cleared away in time, like the
    other copies. It used to stay in the folder unseen.
  - Restore… keeps keyboard focus: it goes to Cancel when VRX asks, and back to
    the button when you cancel. The Restore… on the Activity page does the same.
  - A backup dated by a wrong clock no longer stops new backups.
  - A folder that belongs to a game, VRCX or CVRX is refused, and so is one VRX
    can write to but not list, which used to get a new backup every 15 minutes.
    The safety copy a restore makes keeps to the same rule.
  - New backup folders on Linux can be opened only by you.
  - A drive on which VRX could never find its own backups again is refused. They
    used to pile up there, uncounted.
  - A whole drive such as `D:\` can be the backup folder.
  - Switching it off, or choosing to keep more copies, counts at once, also
    while a copy is being made or old ones are being cleared away.
  - After you choose a folder, the card always shows that one, never the one
    from before. The earlier problem is gone too, also when you choose the same
    folder again, and a backup that is due is made at once.
- Activity:
  - Turning the Activity page off, pressing Clear, or choosing a shorter Keep
    activity for while another program holds the history file open deletes the
    saved history as soon as the file is free, or when VRX closes. It used to
    stay in the file and come back.
  - The welcome setup says that turning the Activity page off deletes what was
    saved, as Settings → Appearance does.
  - Clear is off from the first letter of a search. Pressing it at once used to
    delete entries the search was about to hide.
  - Clear also empties the page when something new arrives just as you press it.
  - The older entries you opened stay on screen when something new happens, also
    after an account signs in or out, and a search no longer flashes "Loading"
    with each new entry.
  - What a shorter Keep activity for deletes also leaves the list you are
    looking at, and is never saved again, also when you choose it while VRCX
    history is being brought in. The same goes for entries that get too old
    while VRX is open.
  - A shorter Keep activity for also removes a room you were still in when VRX
    closed. Rooms it removed no longer come back from VRChat's own log file
    when you choose a longer one later.
  - The list no longer shows deleted entries again when you come back to it
    after a restore, also one that is still running, or after turning the
    Activity page off and on.
  - Show older reaches every entry after you restore a history backup, and a
    search every match, also one that starts to match while you are looking.
    Under Instances it no longer skips a room entered in the same second as
    another, and lists the rooms you bring in from VRCX right away.
  - A search finds a name or a world in small or capital letters in any
    alphabet, so "élodie" finds Élodie. It used to do so only for A to Z.
- The alert bell on a linked friend no longer reads On when neither account
  can alert you. Turning a type on or off with the keyboard keeps your place.
- Activity → Instances, a friend's History and who was there no longer stop
  loading more after a minute with many friends coming and going.
- Follow my status notices a VRChat status you changed while VRX was offline,
  and an answer that comes late no longer undoes a newer one.
- Dashboard: the number cards and the Launch buttons stack in a narrow
  section instead of being cut off, and "Worlds loading…" no longer touches
  the cards under it. While reordering, dragging a block's left edge no longer
  pushes it out of the list, a block dropped beside another always lands on
  its row, and the spoken message names the block you moved. A block dropped
  in a row's empty space joins that row, one let go over its own place stays
  there (both used to jump to the top), one dropped between rows gets a row of
  its own, and the six dots move a block instead of resizing it. Reorder also
  works while your friends are loading or cannot be loaded, and with the filter
  on a platform you are not signed in to.
- Dashboard: right-clicking an icon inside a block opens that block's menu.
  Move up and Move down go past blocks that are not on screen, and are dimmed
  when there is nowhere to go. The menu always opens where you can see all of it.
- Dashboard: a card at the edge of a section shows its whole keyboard focus line
  and its soft shadow, which used to be cut off.
- Dashboard: with room for one Hot Instance, it is the fullest on either
  platform. It used to be VRChat's.
- The sidebar fits the default window again. Do not disturb is now a bell beside
  the VRX name, with the time left under it; as a row of its own it pushed the
  version and the update button out of the window. On a small or scaled screen
  the pages sit closer together, and the list scrolls if it still does not fit.
- The Do not disturb menu works with the arrow keys, and Escape closes only the
  menu.
- "End when a game starts" no longer ends Do not disturb for a game that was
  already open when you turned it on, also when you turn it off and straight
  back on, or choose a time again just as the last one runs out.
- Settings: Dashboard, Behavior and About fit the default window again without
  scrolling. Some of their notes are shorter.
- Bringing in VRCX history says so when it could not save, instead of reporting
  that nothing was new.
- VRX no longer rewrites an unchanged settings file each time it starts, and
  no longer says changes are unsaved when that file is read-only.
- VRX no longer warns about a newer settings file just because a game start
  turned Do not disturb off.

## [1.6.0-dev.17] - 2026-12-24

### Fixed

- The sidebar, the platform filter, and the Settings category tabs now use
  the same frosted panel tint as Dashboard, Friends, and Settings. Over a
  bright background picture those chrome pieces stay readable, and nested
  segmented controls and steppers on a page panel keep their lighter glass.

## [1.6.0-dev.16] - 2026-12-23

### Fixed

- ChilloutVR Friends of Friends instances now show as Friends of Friends
  (Friends+), not Friends. Every ChilloutVR privacy number and name maps to
  the matching instance type, including Everyone Can Invite, Friends of
  Members and Group Public.
- Explore no longer treats a ChilloutVR public-openness alias such as
  `GroupsPublic` as a private room. Those rooms stay incomplete until the
  strict Public or Group Public name is present.

## [1.6.0-dev.15] - 2026-12-22

### Fixed

- Dashboard, Hot Instances, Explore, Search, Groups, Avatars, Inbox and
  Activity now sit on the same padded back panel as Friends. The Dashboard
  panel hugs its cards, section titles stay plain text, and quiet buttons
  use the same frost as Friends Refresh.

## [1.6.0-dev.14] - 2026-12-21

### Fixed

- Search, page headings, hints and small controls stay readable over a busy
  background picture by stacking frosted glass: each page sits on a back
  panel, and fields, headings and canvas controls use the same Layer 3 pane
  as the Friends search field and section headers. Placeholders keep a
  clearer edge on those frosted fields.

## [1.6.0-dev.13] - 2026-12-21

### Security

- Build tooling pins plist 5.2.2 (GHSA-rwwr-mcmf-whxp). The package is not
  part of the installed app.

### Fixed

- Groups: opening a group now shows its banner on the sheet. A ChilloutVR
  group with no banner of its own no longer asks for the missing placeholder
  picture, and if a banner cannot be loaded the sheet shows the group icon
  instead of an empty box.

## [1.6.0-dev.12] - 2026-12-20

### Changed

- In Dashboard Reorder mode, Compact for Hot Instances and Popular now sits
  in the block header, directly left of the width label. A switched-off
  section keeps its name visible on a narrow block.

## [1.6.0-dev.11] - 2026-12-17

### Fixed

- Dashboard sections on one row share one header height, so paired sections
  line up at the top and the bottom for full cards and compact cards. That
  includes Hot Instances and Popular now. The Hot Instances header stays on
  one line, and its controls stay inside a narrow section. In a one-third
  section, See all shortens and the stepper tightens so See all, the stepper,
  and ? stay inside the section. A Join pill's focus ring is no longer clipped
  by the title row.
- Hot Instances and Popular now picture cards are the same height. A half-width
  Hot Instances or Popular now section shows at most two cards.

### Changed

- Electron is 45.7.0, with the other minor and patch dependency updates.
  Drag-reorder still finishes a drop when pointer capture is rejected.

## [1.6.0-dev.10] - 2026-12-16

### Added

- Hot Instances and Popular each have their own Compact switch, in Settings,
  in Reorder mode and in the right-click menu.

### Changed

- Settings → Dashboard → Sections drops the up and down arrows and gains a
  Reorder button that opens the Dashboard in Reorder mode.

## [1.6.0-dev.9] - 2026-12-09

### Fixed

- Dashboard sections and the cards inside them fill the window width again.
  Heights stay capped at the established size.
- An empty section hides, and the sections on its row expand to fill.

### Changed

- Right-click any section to set its width to one third, half, two thirds or
  full, and whether it expands to fill when it is alone.
- Reorder shows the real grid at the requested widths. The spare space is a
  hatched fill area. The drag ghost keeps the grab point. A drop on either
  side pairs the blocks at half width. Resizing snaps as you drag. Arrow keys
  move a block and change its width, and Escape cancels a drag.

## [1.6.0-dev.8] - 2026-12-08

### Fixed

- Dashboard cards grow to share a row and stop near the previous ultrawide
  size, instead of stretching with the window or staying a fixed thumbnail.
  Wearing now and Latest invites span the full width, with their two
  platform rows as halves. Hot Instances comes before Popular now.
- Dragging a section's right edge in reorder mode changes its width and
  leaves the order where it was.

### Added

- Any dashboard section can sit beside any other at one column, two
  columns or full width. Drag a section to move it, or its right edge to
  change the width. Arrow keys do both.

## [1.6.0-dev.7] - 2026-12-03

### Fixed

- Dashboard sections share one column grid with the number cards. Wearing
  now, Popular now and the launch buttons keep the same edges when a latest
  invite is present and when it is not.

### Added

- Reorder sections shows the dashboard's real columns. A section can take
  one, two or three of them, so Quick launch, Wearing now and Latest invites
  can sit in one row. A saved order is unchanged until someone moves it.

## [1.6.0-dev.6] - 2026-12-01

### Security

- Build tooling uses minimatch 11.0.10 (GHSA-cf2h-pxjq-68xw,
  GHSA-c859-jr93-m5j4) and tar 8.0.4 (GHSA-25mm-r35j-6hgm). Neither package
  is part of the installed app.

## [1.6.0-dev.5] - 2026-12-01

### Security

- Build and lint tooling uses fixed releases of cross-spawn
  (GHSA-ghv9-86vm-4v8m, CVE-2026-137199) and glob (GHSA-qxr8-q827-836c,
  CVE-2026-137196). Neither package is part of the installed app.

## [1.6.0-dev.4] - 2026-11-25

### Changed

- Settings → Performance is now a closed section on About. The Performance
  tab is gone. The readings are the same, and they update only while that
  section is open. A leftover choice of the old tab opens About.

## [1.6.0-dev.3] - 2026-11-25

### Added

- The sidebar Do not disturb button can be hidden in Settings → Appearance,
  under Sidebar pages. Hiding it leaves Do not disturb as it is. It stays in
  Settings → Notifications.
- A friend's Alerts panel can turn Comes online, Joins a world and Goes
  offline on or off for that friend. Each starts on, so alerts keep working
  as they do now. An alert still needs its switch on in Settings →
  Notifications. Bypass Do not disturb, off until you turn it on, lets that
  friend's enabled alerts through while Do not disturb is on, including
  Follow my status. Other friends, and invites and requests, stay quiet.

## [1.6.0-dev.2] - 2026-11-25

### Added

- A VRChat room in Explore shows its category and up to three vibes, on the
  room row and in the Join dialog. The words, such as Hangout or adventure,
  come from VRChat. If they are missing, the room looks as it did before.
  ChilloutVR rooms do not show them.

## [1.6.0-dev.1] - 2026-11-25

Dev test build. It has everything in 1.5.0 plus the changes below.

### Added

- Do not disturb, in Settings → Notifications and on the sidebar. It mutes
  every desktop alert and every VR alert for 1 hour, 3 hours, or until you
  turn it off. It shows how long is left. Two switches sit under it, and
  both stay off until you turn them on. "End when a game starts" turns the
  mute off when VRChat or ChilloutVR starts on this computer. "Follow my
  status" also mutes while your VRChat status is Ask Me or Do Not Disturb.
  ChilloutVR has no status for that. VRX does not change your status. A
  timed mute stays on across a restart until it ends. Send a test still
  sends a VR alert.
- The Activity page can narrow the list by a name, a world or a platform,
  and by a date: Today, the last 7 days, the last 30 days, All, or two dates
  you pick. The search waits a moment while you type. Show and Show older
  stay inside that search and those dates. Clear stays off while a search
  or dates narrow the list. It is read on this computer only.
- Settings → Performance, after About. It shows VRX's memory and CPU,
  measured on this computer, and only while that page is open. Startup time
  is recorded as VRX opens. Copy report puts an English snapshot on the
  clipboard. Nothing is sent.
- Automatic local backups, in Settings → Accounts, off until you turn them
  on. While VRX is open it keeps a copy of history, settings, notes, stars
  and linked people on this computer. You pick daily, every 3 days, or
  weekly. You also pick how many copies to keep, and the folder. Restore…
  keeps a copy of what you have now, then puts saved history back. Restore
  does not change settings, notes, stars, or linked people. A copy is still kept
  when the Activity page is off, or when Kept is "Until VRX closes". That
  copy has no history, so Restore cannot use it. While activity is not
  being saved, Restore does nothing. Nothing is uploaded, and sign-in
  details are not in the copy. Keep the folder private: it holds your
  friends' names.

### Fixed

- Settings → Performance keeps the last numbers when a refresh fails, says
  when that reading was taken, and the copied report includes that same line.
- A settings save that did not stick no longer makes the next Kept choice
  take effect early. History is read again only after that choice's own save
  has been answered, so visits the new choice deletes do not stay listed.
- Changing how long activity is kept no longer drops the oldest entry on a
  full Activity list. When the next activity arrives, that entry stays, and
  Show older can still reach what was below it.

## [1.5.2] - 2026-12-01

### Security

- Security hardening for the live socket library: `ws` 8.23.1. This package
  is part of the installed app.
- Security hardening for build tooling: `minimatch` 11.0.10 and `tar` 8.0.4.
  Neither package is part of the installed app.

## [1.5.1] - 2026-12-01

### Security

- Build and lint tooling pins `glob` 14.0.6 for requests from 9.0.0 through
  14.0.5, and updates `cross-spawn` to 7.1.2 for the critical Windows
  batch-file advisory. `glob` 7.2.3 stays. The running app does not ship
  these packages.

## [1.5.0] - 2026-11-19

Saved history, quick reorder and quick launch, on top of 1.4.5.

### Added

- Saved history, on both platforms. Activity now remembers after a restart,
  with "Show older" for what the list no longer holds and "Kept" to pick how
  long: until VRX closes, 30 days, 90 days (the default), 1 year or forever.
  A shorter choice asks before it deletes anything. Everything stays on your
  computer, and neither platform is asked for anything extra.
- Friends list history: Activity gets a "Friends list" tab that shows a new
  friend, someone no longer on your list, and a friend's new name with the
  old one.
- An instance log: the "Instances" tab in Activity lists the instances you
  were in, how long you stayed and who was there. VRChat's comes from the
  game's own log file on your computer, which VRX only reads. ChilloutVR's
  comes from your live connection, so friends' times are exact and everyone
  else is listed for the whole stay.
- A small "History" button in a friend's side card, on a VRChat friend, a
  ChilloutVR friend and a linked profile. It shows friends since, earlier
  names, when you were last together, how many instances you shared and for
  how long, and that friend's saved activity.
- Move your history (Activity → Kept): "Back up…" saves everything VRX
  remembers to one file and "Restore…" brings it back on another computer.
  "Bring in from VRCX" adds VRCX's saved VRChat history. VRX only reads
  VRCX's file, from a private copy, when you press the button. VRCX has to be
  closed, and it keeps no ChilloutVR history. If you used more than one
  VRChat account in VRCX, only the instances this account was seen in are
  brought in, and the result says when some were left out.
- Quick reorder: right-click the sidebar or the Dashboard and pick Reorder,
  then drag the sidebar pages and the Dashboard sections where you want
  them. The arrow keys move them too. Settings always stays last in the
  sidebar. Esc puts back a row you are dragging, "Done" or Esc ends
  reordering, and "Reset order" puts everything back. Settings → Appearance
  → Sidebar pages → Order turns the right-click off.
- Quick launch on the Dashboard: "Launch VRChat" and "Launch ChilloutVR"
  start that game through Steam, the same as pressing Play there, without
  joining anyone. A game that is already open is left alone, and VRX says
  so. Settings → Dashboard → Sections turns the row off or moves it.

### Changed

- Settings → Dashboard: the notes under "Player counts" and "Hot instance
  threshold" are shorter, so the page still fits the smallest window.

### Fixed

Found after the last test builds (1.5.0-dev.4 and 1.5.0-beta.3):

- The Instances tab on the Activity page keeps every instance listed. With
  "Show older" pressed, each new instance you entered made one older
  instance drop out of the middle of the list until the page was reopened.
- After a shorter "Kept" choice deletes saved history, the Activity page
  stops showing the older rows it had already loaded. Before, they stayed
  on screen until the page was reopened.

### Security

- The dependency check has one dated exception for a development-only build
  tool that has no fixed release yet. The tool is not part of the installed
  app. The exception ends on its review date; SECURITY.md has the entry.

## [1.5.0-beta.3] - 2026-11-18

The third beta of 1.5.0. It adds two fixes to "Bring in from VRCX" on top
of 1.5.0-beta.2.

### Fixed

- "Bring in from VRCX" saves nothing if you turn saved activity off, sign
  out of VRChat or switch accounts while it is still reading VRCX's file.
  Before, a small import could still finish and say it worked. "Back up…"
  and "Restore…" check the same way right before they write.
- "Bring in from VRCX" keeps each VRChat account's instances apart. If you
  used more than one VRChat account in VRCX, only the instances this
  account was seen in are brought in, and the result says when some were
  left out. With one account in VRCX, everything is brought in as before.

## [1.5.0-dev.4] - 2026-11-18

### Fixed

- "Bring in from VRCX" saves nothing if you turn saved activity off, sign
  out of VRChat or switch accounts while it is still reading VRCX's file.
  Before, a small import could still finish and say it worked. "Back up…"
  and "Restore…" check the same way right before they write.
- "Bring in from VRCX" keeps each VRChat account's instances apart. If you
  used more than one VRChat account in VRCX, only the instances this
  account was seen in are brought in, and the result says when some were
  left out. With one account in VRCX, everything is brought in as before.

## [1.5.0-beta.2] - 2026-11-18

The second beta of 1.5.0. It adds a polish pass on top of 1.5.0-beta.1.

### Changed

- "Kept" on the Activity page asks before a shorter choice deletes saved
  history. Picking a shorter time, or "Until VRX closes", now shows what
  will be deleted with "Cancel" and "Switch and delete". A longer choice
  still applies at once.
- Pressing Esc while you drag a page or a Dashboard section puts it back
  and keeps reorder mode on. Press Esc again to leave the mode.

### Fixed

- Saved activity shows as soon as VRX knows which account is signed in.
  After a restart the Activity page no longer says "No activity yet" for a
  few seconds before your saved history appears.
- A right-click on the empty space under a short Dashboard offers "Reorder"
  too, not only a right-click on a card.
- Cancelling a drag with Esc no longer opens the page you were dragging.

## [1.5.0-dev.3] - 2026-11-18

### Changed

- "Kept" on the Activity page asks before a shorter choice deletes saved
  history. Picking a shorter time, or "Until VRX closes", now shows what
  will be deleted with "Cancel" and "Switch and delete". A longer choice
  still applies at once.
- Pressing Esc while you drag a page or a Dashboard section puts it back
  and keeps reorder mode on. Press Esc again to leave the mode.

### Fixed

- Saved activity shows as soon as VRX knows which account is signed in.
  After a restart the Activity page no longer says "No activity yet" for a
  few seconds before your saved history appears.
- A right-click on the empty space under a short Dashboard offers "Reorder"
  too, not only a right-click on a card.
- Cancelling a drag with Esc no longer opens the page you were dragging.
- The VRChat instance log is saved only under the account that was in the
  game. After switching accounts in VRX, the other account's instances no
  longer show up in yours.
- Instances older than your "Kept" choice no longer come back for a while
  after VRX starts.
- Restoring a backup also brings back when you last cleared the instance
  log, so cleared instances stay cleared.
- After a restore, the Activity page shows the restored history right away
  instead of keeping rows from before it.

## [1.5.0-beta.1] - 2026-11-18

The first beta of 1.5.0. It holds everything from dev builds 1.5.0-dev.1 and
1.5.0-dev.2, on top of 1.4.5, and four fixes to saved history found since.

### Added

- Saved history, on both platforms. Activity now remembers after a restart,
  with "Kept" to pick how long. It has a "Friends list" tab (new friends,
  people no longer on your list, new names) and an "Instances" tab (where
  you were, how long, and who was there). A friend's side card gets a small
  "History" button. Activity → Kept can back up and restore your history,
  and bring in VRCX's saved VRChat history. Everything stays on your
  computer, and neither platform is asked for anything extra.
- Quick reorder: right-click the sidebar or the Dashboard and pick Reorder,
  then drag the sidebar pages and the Dashboard sections where you want
  them. Settings always stays last in the sidebar. "Reset order" puts
  everything back, and Settings → Appearance → Sidebar pages → Order turns
  the right-click off.
- Quick launch on the Dashboard: "Launch VRChat" and "Launch ChilloutVR"
  start that game through Steam, the same as pressing Play there, without
  joining anyone. Settings → Dashboard → Sections turns the row off.

### Changed

- Settings → Dashboard: the notes under "Player counts" and "Hot instance
  threshold" are shorter, so the page still fits the smallest window.

### Fixed

- The VRChat instance log is saved only under the account that was in the
  game. After switching accounts in VRX, the other account's instances no
  longer show up in yours.
- Instances older than your "Kept" choice no longer come back for a while
  after VRX starts.
- Restoring a backup also brings back when you last cleared the instance
  log, so cleared instances stay cleared.
- After a restore, the Activity page shows the restored history right away
  instead of keeping rows from before it.

### Security

- The dependency check has one dated exception for a development-only build
  tool that has no fixed release yet. The tool is not part of the installed
  app. The exception ends on its review date; SECURITY.md has the entry.

## [1.5.0-dev.2] - 2026-11-18

### Added

- Quick launch on the Dashboard: a slim row under the numbers with "Launch
  VRChat" and "Launch ChilloutVR". A press starts that game through Steam,
  the same as pressing Play there, without joining anyone. A game that is
  already open is left alone, and VRX says so. A platform gets a button once
  you are signed in to it. Settings → Dashboard → Sections turns the row off
  or moves it, and Quick reorder can drag it like any other section.

### Changed

- Settings → Dashboard: the notes under "Player counts" and "Hot instance
  threshold" are shorter, so the page still fits the smallest window with
  the new Quick launch row in the list.

### Security

- The dependency check has one dated exception for a development-only build
  tool that has no fixed release yet. The tool is not part of the installed
  app. The exception ends on its review date; SECURITY.md has the entry.

## [1.5.0-dev.1] - 2026-11-15

### Added

- Quick reorder: right-click the sidebar or the Dashboard and pick Reorder,
  then drag the sidebar pages and the Dashboard sections where you want
  them. The arrow keys move them too. Settings always stays last in the
  sidebar. "Done" or Esc ends it, and "Reset order" puts the sidebar and the
  Dashboard back the way they came. Settings → Appearance → Sidebar pages →
  Order turns the right-click off, starts reordering from there, and resets
  the order. The up and down buttons in Settings → Dashboard still work.
- Activity now remembers. It is saved on your computer for each account and
  comes back after a restart, with "Show older" for what the list no longer
  holds. "Kept" picks how long: until VRX closes, 30 days, 90 days (the
  default), 1 year or forever. Nothing is sent anywhere, and neither
  platform is asked for anything extra.
- Friends list history, on both platforms: Activity gets a "Friends list"
  tab that shows a new friend, someone no longer on your list, and a
  friend's new name with the old one.
- An instance log, on both platforms: the "Instances" tab in Activity lists
  the instances you were in, how long you stayed and who was there. VRChat's
  comes from the game's own log file on your computer, which VRX only reads.
  ChilloutVR's comes from your live connection, so friends' times are exact
  and everyone else is listed for the whole stay.
- A small "History" button in a friend's side card, on a VRChat friend, a
  ChilloutVR friend and a linked profile. It shows friends since, earlier
  names, when you were last together, how many instances you shared and for
  how long, and that friend's saved activity.
- Move your history (Activity → Kept): "Back up…" saves everything VRX
  remembers to one file and "Restore…" brings it back on another computer.
  "Bring in from VRCX" adds VRCX's saved VRChat history (friends since,
  earlier names, instances and who was there). VRX only reads VRCX's file,
  from a private copy, when you press the button. VRCX has to be closed, and
  it keeps no ChilloutVR history.

## [1.4.5] - 2026-11-13

Two small additions and a polish pass on top of 1.4.4.

### Added

- Explore: a VRChat public room shows its instance name, a short description
  and its language by name, when VRChat sends them. A room without those
  still looks the same. ChilloutVR rooms do not have them.
- Rate a VRChat world from its sheet. Like and Dislike show your own rating,
  and pressing the one you already chose clears it. A change that does not
  go through puts the previous rating back and says so, then the message
  clears. If your rating cannot be read, the sheet says so and "Try again"
  reads it once more. ChilloutVR worlds have no rating, so those buttons are
  not on that sheet. There is no public like count.

### Changed

- The desktop shell now uses Electron 45.2.3. The app build uses Vite 8.3.7
  and the TypeScript lint rules from typescript-eslint 8.72.2.
- The top bar says "Connecting" while VRX is setting up its live connection,
  in place of "Reconnecting".
- Friends: while you type in Search, groups with no match are hidden, so you
  no longer see "ONLINE (0)" above the one person you looked for.
- Alerts: a friend who comes online straight into a world now gives one
  alert ("joined …"), not two. "Came online" still shows when the joined
  alert is off.
- Alerts: VRChat and ChilloutVR each have their own limit of three alerts of
  a kind in ten seconds, so a busy moment on one no longer silences the other.

### Fixed

- Export your data: if an account signs in or out while VRX is getting the
  file ready, the export stops and asks you to press Export again, so the
  file always matches the accounts you pressed it for.
- The top bar no longer says "Down" for the first seconds after VRX opens
  while it is still connecting. "Down" now only means there is no connection.
- Keyboard: every button and control now shows the same thin line when you
  reach it with Tab. A few looked different from the rest.

## [1.4.5-dev.3] - 2026-11-13

One more fix for the new world rating buttons.

### Fixed

- World rating: on a world sheet left open for about half an hour, Like and
  Dislike could switch off under "Loading your rating…" and stay that way.
  The sheet now keeps the rating it shows. If a rating is ever missing with
  nothing on its way, the line says so and offers "Try again".

## [1.4.5-dev.2] - 2026-11-13

One fix for the new world rating buttons.

### Fixed

- World rating: when VRX could not read your rating of a world, Like and
  Dislike stayed switched off under "Loading your rating…" until the sheet
  was closed and opened again. The line now says the rating could not be
  loaded, and "Try again" reads it once more.

## [1.4.5-dev.1] - 2026-11-13

Two small additions and a polish pass on top of 1.4.4.

### Added

- Explore: a VRChat public room shows its instance name, a short description
  and its language, when VRChat sends them. The language is the tag VRChat
  sends, including one like pt-BR. A room without those still looks the same.
  ChilloutVR rooms do not have them.
- Rate a VRChat world from its sheet. Like and Dislike show your own rating,
  and pressing the one you already chose clears it. A change that does not
  go through puts the previous rating back and says so, then the message
  clears. ChilloutVR worlds have no rating, so those buttons are not on
  that sheet. There is no public like count.

### Changed

- The desktop shell now uses Electron 45.2.3. The app build uses Vite 8.3.7
  and the TypeScript lint rules from typescript-eslint 8.72.2.
- The top bar says "Connecting" while VRX is setting up its live connection,
  in place of "Reconnecting".
- Friends: while you type in Search, groups with no match are hidden, so you
  no longer see "ONLINE (0)" above the one person you looked for.
- Alerts: a friend who comes online straight into a world now gives one
  alert ("joined …"), not two. "Came online" still shows when the joined
  alert is off.
- Alerts: VRChat and ChilloutVR each have their own limit of three alerts of
  a kind in ten seconds, so a busy moment on one no longer silences the other.

### Fixed

- Export your data: if an account signs in or out while VRX is getting the
  file ready, the export stops and asks you to press Export again, so the
  file always matches the accounts you pressed it for.
- The top bar no longer says "Down" for the first seconds after VRX opens
  while it is still connecting. "Down" now only means there is no connection.
- Keyboard: every button and control now shows the same thin line when you
  reach it with Tab. A few looked different from the rest.

## [1.4.4] - 2026-11-12

Six small new features and a clean-up and bug fix pass on top of 1.4.3.

### Added

- Export your data: Settings → Accounts has an "Export…" button that saves
  your friends, notes and favorites to a file you pick on your computer. The
  file holds no sign-in details.
- Start with your computer: Settings → About can open VRX when you sign in
  to your computer, in a window or in the tray. It is Off by default.
- Join from an invite: an invite in the Inbox that names its instance has a
  Join button, with the same join steps as a friend's Join.
- Favorites by group: in-game favorites on the Friends page are listed
  under each of your account's favorite groups.
- World details: Show more in a world's sheet lists its creator,
  description, tags and room size.
- Copy link: people, worlds and instances have a "Copy link" button beside
  their ID.

### Fixed

- Join no longer answers "Live connection not ready" after starting VRX
  with a saved sign-in while the top bar shows the connection as live.
- Starting VRX reads your friends list once instead of twice, and the
  favorite star's groups load sooner after launch.
- VRX asks less of the platforms: a burst of friends changing worlds runs in
  small batches behind your own actions, and after a slow-down the friends
  list waits longer between tries.
- When VRX pauses a platform after repeated failures, the friends list says
  to wait, and a sign-out by the platform is still noticed. Signing out of
  VRChat shows its live connection as stopped right away.
- Damaged settings, account or linked-profile files are kept beside a fresh
  one instead of blocking saves, and Settings tells you when it started
  from defaults.
- Smaller fixes: a ChilloutVR friend the platform lists twice shows once, a
  quick second press on a favorite gives the right answer, linking dialogs
  keep keyboard focus, and a few look fixes.

### Changed

- The line under a Join that did not go through clears on its own after 10
  seconds and has more room on a friend's row.

### Security

- Security hardening for links VRX opens in your browser.

## [1.4.4-dev.3] - 2026-11-11

### Fixed

- Join no longer answers "Live connection not ready" while the top bar shows
  the connection as live. After starting VRX with a saved sign-in, joins on
  VRChat or ChilloutVR could stay refused until the friends list was next
  read; now the read at launch counts, and if VRX is ever still catching up
  when you press Join, it reads the list once so the next press works.

### Changed

- The line under a Join that did not go through now clears on its own after
  10 seconds (or as soon as you press Join again). On a friend's row it
  lines up under the name with a little space around it instead of sitting
  on the edge of the card.

## [1.4.4-dev.2] - 2026-11-11

### Added

- Export your data: Settings → Accounts has a new "Export…" button that
  saves your friends, notes and favorites to a file you pick on your
  computer. VRChat and ChilloutVR are written the same way and the file holds
  no sign-in details. It is made from what VRX already has; with "Use my game
  favorites" on it first waits for the one favorites read VRX makes per
  sign-in, and tells you if your game favorites could not be included.
- Start with your computer: Settings → About has a new choice, Off by
  default. On opens VRX when you sign in to your computer; In the tray does
  the same but keeps the window closed until you open it from the tray icon.
  It works on Windows and Linux, and Settings tells you if your computer did
  not accept it.
- Join from an invite: an invite in the Inbox that names its instance now
  has a Join button. It opens the game in that instance through the same
  join steps as a friend's Join (with the confirmation, when you keep it
  on), sends nothing to the person who invited you, and leaves the row where
  it is. It works the same for VRChat and ChilloutVR.
- Favorites by group: when your in-game favorites sit in more than one of
  your account's favorite groups, the Favorites section on the Friends page
  now lists them under each group's name, with friends starred only in VRX
  last. VRChat groups and ChilloutVR categories work the same way, and it
  uses the groups VRX already read at sign-in.
- World details: Show more in a world's sheet now lists its creator,
  description, tags and room size, the same way for VRChat and ChilloutVR.
  They come with the read VRX already makes when the sheet opens, so nothing
  extra is asked of either platform.
- Copy link: a quiet "Copy link" button now sits beside the ID under Show
  more in the world sheet and the hot instance sheet, in a person's sheet
  from Search, and under Show full profile in friend details. It copies a
  link to that person, world or instance to paste to a friend. VRChat links
  open its website; ChilloutVR links open the page in the game.

## [1.4.4-dev.1] - 2026-11-11

### Fixed

- Signing out of VRChat now shows its live connection as stopped right away
  instead of leaving the last state on screen.
- A burst of VRChat friends changing worlds no longer queues hundreds of
  lookups ahead of what you press; they run in small batches behind your
  own actions.
- A ChilloutVR friend the platform lists twice shows once.
- After a platform asks VRX to slow down, the friends list waits longer
  between tries (30 seconds, doubling up to 10 minutes) instead of asking
  every 30 seconds, and a failed friends read is tried once more, not three
  times.
- When VRX pauses a platform after repeated failures, the friends list says
  to wait instead of "could not refresh", the pause is written to the log,
  and a sign-out by the platform is still noticed during the pause. Refused
  VRChat invites no longer cause that pause.
- Starting VRX with a saved sign-in reads your friends list once instead of
  twice, so the list is current sooner and VRX asks the platforms for less.
- The favorite star's groups load sooner after launch instead of waiting
  behind world-name lookups.
- Pressing a favorite twice quickly gives the right answer for the second
  press.
- If the settings file is damaged, VRX keeps the old file, starts from
  defaults and now tells you so. Damaged account and linked-profile files
  are also kept beside a fresh one instead of blocking saves.
- A failed save of notes and favorites data is written to the log.
- Small look fixes: the Dashboard's "Popular now" heading matches the other
  section headings, the welcome summary lists pages in sidebar order, and
  the light theme's window background matches the app while it loads.
- Linking dialogs keep keyboard focus when they move to the next step, and
  screen readers name which account a profile section belongs to when two
  accounts are shown.

### Security

- Security hardening for links VRX opens in your browser.

## [1.4.3] - 2026-11-10

A polish and bug fix release on top of 1.4.2.

### Fixed

- When VRChat or ChilloutVR signs you out by itself, VRX now says so: a
  notice names the platform with Go to Accounts, the status dot turns red,
  and the sign-in screen opens on that platform. A ChilloutVR sign-in that
  stopped working no longer leaves the live connection retrying forever.
- Unfriend, Block and Unblock on a VRChat profile work again, and the
  profile's options stay current when a friendship starts or ends.
- Friends list: a removed friend stays removed, ChilloutVR friends keep
  showing where they are after a window reload, the list loads again on its
  own after a platform slow-down, and frequent refreshes no longer show a
  false "could not refresh".
- Profiles: a profile VRX couldn't read offers Try again instead of saying
  it's gone, a profile opened right after launch no longer gets stuck, and
  Add friend goes away once you block someone.
- Join: after a failed Join, focus stays in the world sheet and the message
  shows; a failed invite is never sent again by itself; long world names
  wrap in the join dialogs.
- Dashboard and Explore: Popular now and Wearing now offer a retry when
  they fail, and Favorites says when your starred worlds couldn't load.
- Sign-in and settings: mistyped sign-ins on one platform never block the
  other, a damaged local sign-in key or notes file no longer stops saving,
  and settings from a newer VRX say so.
- Looks: no thin seam near the right edge of glass cards on scaled displays,
  no shift under Hot instance cards on hover, the top bar no longer shows a
  red "Down" at launch, and several Japanese layout fixes.
- Many smaller fixes to wording, keyboard focus and accessibility.
- Security hardening.

## [1.4.3-dev.5] - 2026-11-10

### Fixed

- Friends list:
  - A friend you removed no longer comes back for a while when a late
    VRChat update about them arrives.
  - After a reload of the window, ChilloutVR friends show where they are
    again instead of everyone looking offline.
  - When a platform asks VRX to slow down while loading friends, VRX loads
    them again on its own once the wait is over.
  - Refreshing often while one platform is failing no longer shows a false
    "could not refresh" for the other one.
  - A burst of ChilloutVR friend list changes turns into one reload, and
    linked profiles load once per burst of renames.
  - Names sort the way they show, and initials skip invisible marks.
- Profiles:
  - A profile VRX couldn't read says "Couldn't load this profile" with Try
    again, instead of "no longer available".
  - Unfriend for someone who already left your list says you're not friends
    anymore. Add friend goes away once you block someone.
  - Saving your own profile while another profile opens no longer reads it
    twice, and a profile you close while it waits stops asking.
- Join and invites:
  - After a failed Join, focus stays in the world sheet and the failure
    message scrolls into view.
  - A failed invite is never sent again by itself, and the next one waits
    the same short pause as after a success.
  - Long world names wrap in the join dialogs instead of pushing labels out.
- Dashboard: Popular now has a Retry for a platform whose worlds didn't
  load, and Wearing now shows Try again when the reply couldn't be read.
- Explore: Favorites says when your starred worlds couldn't load instead of
  calling the list empty, and worlds whose name is only spaces are skipped.
- Search marks ChilloutVR friends like VRChat ones, and a long notice wraps
  beside its platform dot.
- Notes: a note save the platform slowed down says so, and the shared note
  hint says notes are private.
- Inbox: a reused record from a new sender replaces the old row.
- Avatars: a just-worn avatar stays when an older Refresh answers after it.
- Top bar: the status dot follows the live connection at once, so launch no
  longer shows a red "Down" for several seconds.
- Sign-in:
  - Mistyped sign-ins on one platform never block the other.
  - A damaged local sign-in key is replaced at the next sign-in instead of
    failing every time.
  - When VRChat refuses the sign-in mid-session, VRX stops the live
    connection instead of retrying it.
- Settings:
  - Settings saved by a newer VRX say so, instead of offering a Retry that
    can't work.
  - A damaged notes and stars file is set aside so saving works again.
  - The alert threshold buttons keep focus at their ends, Escape cancels
    Sign out, and sign-in fields stop at the length VRX accepts.
- About: a double click on Report a bug or Open logs folder opens one window.
- Accessibility: tiles read their detail line after the name.
- Security hardening.

## [1.4.3-dev.4] - 2026-11-10

### Fixed

- When VRChat or ChilloutVR signs you out by itself (an expired or refused
  sign-in), VRX now says so: a notice names the platform with Go to Accounts
  and Hide, the status dot in the top bar turns red, and the sign-in screen
  names the platform and opens on its tab. Before, that platform's friends
  just disappeared under a green dot. Signing out yourself shows nothing.
- A ChilloutVR sign-in that stopped working no longer leaves the live
  connection retrying forever: VRX checks the sign-in once and signs you out
  if ChilloutVR refuses it.

## [1.4.3-dev.3] - 2026-11-10

### Fixed

- Unfriend, Block and Unblock on a VRChat profile now work. VRX no longer
  says "You're signed out of VRChat" while you are signed in: it now asks
  VRChat whether you block someone the same way VRCX does, and if VRChat
  still won't say, the buttons stay with a note that VRX couldn't tell.
- After you unfriend one account of a linked person, that account's part of
  the full profile stays open with "Unfriended" and Block until you close the
  profile.
- A friend's full profile opened right after VRX starts no longer gets stuck
  on "Search for this person again"; it shows once your friends list is in.
- Unfriend appears or goes away as soon as a friendship starts or ends while
  VRX is open, and opening "Unfriend or block" scrolls its buttons into view.

## [1.4.3-dev.2] - 2026-11-09

### Fixed

- On a scaled display, the bottom edge of a Hot instance card no longer
  shifts slightly when you hover another card. Explore, avatar and group
  cards get the same fix.

## [1.4.3-dev.1] - 2026-11-09

### Fixed

- On a scaled display (125%, 150%) a thin seam no longer shows near the right
  edge of a glass card over a background picture, such as the Dashboard's
  counts. The same goes for the friends and Settings panels and the bottom
  sheets.
- In Japanese at the smallest window size, the Dashboard's Hot instances
  controls now move to their own line instead of pushing the "?" button off
  the edge.

## [1.4.2] - 2026-11-09

A new app icon.

### Changed

- New app icon: the VRX letters as frosted glass on a frosted glass chat
  bubble, over the same blue and orange glow as the app. The blue V and
  orange X sit over the R at equal size, and the R shows through them. The
  taskbar and tray sizes have their own simpler drawings so they stay
  readable.

### Known limits

- On Windows, a taskbar pin or desktop shortcut made before this update can
  keep showing the old icon for a while, because Windows caches shortcut
  icons. Unpinning VRX and pinning it again shows the new icon.

## [1.4.1] - 2026-11-08

A small look refresh on top of 1.4.0.

### Changed

- Cards, rows, sheets and confirmations no longer have a solid colored line
  along their top or left edge. Friends, activity, inbox, hot instances,
  Popular now, Explore, avatars and groups now show their platform through
  the frosted tint and the VRC or CVR label alone, for a cleaner look.

## [1.4.0] - 2026-11-06

VRX 1.4 brings VRChat and ChilloutVR closer to what VRCX and CVRX users
expect: Search, full profiles, Groups, favorites, notes saved to your
accounts, friend requests, unfriend and block, home worlds, editing your own
profile and alerts in VR. It also adds a layered frosted glass look across
the app and a long polish round. It is everything from the 1.4.0 dev builds
(dev.1 to dev.15) plus a few last fixes. Each dev build's notes in
CHANGELOG.md list every change in detail.

### Added

- **Search.** Find people and worlds on both platforms by name. A person opens
  their full profile; a world opens the same panel as Explore, with Join.
- **Full profiles.** Bio, pronouns, rank and badges, with public worlds and
  groups a click away, from Search or from a friend's details.
- **Groups page.** The groups you belong to on both platforms, as banner cards
  with each group's code, member count, your role and description. View only.
- **Explore** has New, Recently updated and Favorites tabs beside Popular now.
- **Favorites.** Star a friend or a world. Starred friends in game get their
  own Favorites group at the top of Friends, starred worlds are under Explore →
  Favorites, and the star can also use your VRChat favorite groups and
  ChilloutVR categories (Settings → Behavior → Use my game favorites).
- **Friends Order control.** Sort each group by Name, Recent, World or
  Joinable. It is remembered.
- **Notes saved to your accounts.** A friend's note also saves to your VRChat
  or ChilloutVR account, so it matches the game. If both changed, VRX lets you
  choose which to keep (Settings → Behavior → Save notes to my accounts).
- **Friend requests.** Accept or decline them in the Inbox, and send Add friend
  from a profile in Search.
- **Unfriend or block.** Every full profile ends with an Unfriend or block
  button, on both platforms. Each change asks first.
- **Set as home world** on every world panel, after one confirmation.
- **Edit profile.** Settings → Accounts → Edit profile changes your bio and
  pronouns on both platforms, and your VRChat status and status text.
- **Alerts in VR.** Settings → Notifications can show your alerts inside your
  headset through XSOverlay. It is off until you turn it on.
- **Live player counts** for VRChat and ChilloutVR sit in the top bar under
  the friend count (Settings → Dashboard → Player counts).
- **Bottom panels grow.** Drag a panel's grab bar up for a bigger picture and
  more details, down to shrink or close it.

### Changed

- **Layered frosted glass.** The sidebar's frosted blur now sits behind the
  Friends list, Settings, friend details and every bottom panel, with cards,
  rows, pills and badges stacked on top as frosted layers. The welcome setup
  and sign-in screens use the same look, with titles, the step count and the
  logo matching the rest of the app. Names and status text stay plain.
- **Sidebar order.** Friends now sits right under Dashboard, above Hot
  Instances.
- **Sharper pictures.** World and avatar pictures load at full size, and wide
  windows add more columns instead of stretching cards.
- **Pictures load faster** on Groups, Search and other pages: pictures for what
  is on screen go first, and pictures for a page you left are skipped. While a
  picture is on its way its box shows a soft loading look, then the picture
  fades in. VRX still asks VRChat for at most one thing per second.
- **Polish round.** Clearer sign-in errors, steadier keyboard focus in dialogs
  and sheets, better screen reader names, matching access pills, slimmer
  scrollbars that follow the theme, Japanese wording fixes and many smaller
  layout fixes. See the dev build notes below for the full list.

### Fixed

- Settings → Accounts → Edit profile: your VRChat bio loads into the editor
  again, and saving a new bio reaches VRChat. VRChat moved bios to a separate
  profile, so VRX now reads and saves the bio there; pronouns and status save
  as before.
- Search: world pictures further down the results no longer stay blank after
  waiting their turn behind the others.
- Groups: many VRChat group pictures that never loaded now do.
- Favorites: when VRChat or ChilloutVR briefly drops your session and you are
  back on the same account, the star's game favorite groups load again, so
  adding or removing a favorite there no longer keeps failing until a restart.

### Security

- Security hardening of build and lint tooling dependencies. The running app
  does not ship these packages.

## [1.4.0-dev.15] - 2026-11-05

### Changed

- The welcome setup now uses the same stacked frosted glass as the rest of
  the app: the setup card is frosted like Settings, with its cards and theme
  choices as frosted panes on top. Sign-in fields on the sign-in screen and
  account cards are frosted panes too.

## [1.4.0-dev.14] - 2026-11-05

### Changed

- The sidebar now lists Friends right under Dashboard, above Hot Instances,
  since the Dashboard already shows hot instances at a glance.

## [1.4.0-dev.13] - 2026-11-04

### Changed

- The sidebar's frosted blur now also sits behind the Friends list, the
  Settings panel, friend details, and the world, hot instance, avatar and
  group sheets, so your background shows through as soft color.
- Cards and rows across the app (friends, activity, inbox, settings,
  statistics, hot instances, Popular now, Explore, avatars, groups and
  accounts) are now frosted glass of their own, stacked on the frosted
  panels with a soft shadow, for a layered look.
- Pills, platform badges, the friends list's platform stripe and other small
  labels are now glossy frosted glass on top of the cards, so the whole app
  reads as stacked layers. Names, custom status messages and other details
  stay plain and easy to read.

## [1.4.0-dev.12] - 2026-11-04

### Added

- Friends: an Order control above Search friends sorts each group by Name,
  Recent (the newest Activity first), World (friends in the same instance
  together) or Joinable (the most open instance you can join first). It works
  the same for VRChat and ChilloutVR and is remembered.

### Changed

- Friends: the Favorites group now lists only favorites who are in game, the
  ones you can jump in with. They also stay in In-Game, and online and offline
  favorites stay in their own group with the star.
- Groups: each card now shows the group's wide banner picture across the top,
  with its square icon in the corner, instead of a square icon on a wide card.
  Icons still load first and the banners fill in after. A group without a
  banner keeps a soft blurred copy of its icon behind it.

## [1.4.0-dev.11] - 2026-11-04

### Changed

- Dashboard: the section headings (Wearing now, Latest invites, Popular now
  and Hot Instances) use the same dim gray as other labels, so they're easier
  to read.

### Fixed

- Friend notes: Keep mine, Use the VRChat or ChilloutVR note, Save to
  VRChat or ChilloutVR, and Retry on the line about your account's copy of a
  note move keyboard focus to that line when pressed, instead of dropping it
  to the page.

## [1.4.0-dev.10] - 2026-11-03

### Fixed

- Japanese: a group's details call its member count メンバー数, so it no
  longer reads the same as the メンバー role shown below it.

## [1.4.0-dev.9] - 2026-11-03

### Fixed

- Unfriend, Block and Unblock: an answer that arrives after its
  confirmation closed, as when friend details close while the change is
  sent, no longer closes a confirmation opened since.

## [1.4.0-dev.8] - 2026-11-03

### Fixed

- Keyboard: the favorites menu's choices, Join on a room in Explore, and
  Retry on the account, settings and linked-profiles notices keep keyboard
  focus while they work, instead of dropping it to the page, so Escape still
  folds the favorites menu and a Retry that fails again leaves focus on
  Retry. A Retry that fails again no longer flickers the account or linked
  profiles notice away and back.
- Sign-in: when a platform's sign-in check fails and the other platform is
  signed out, Retry no longer swaps the window for the start-up screen until
  the check answers; the account notice, with keyboard focus on its Retry,
  stays.
- Contrast: the access word beside a linked friend's world picture sits on
  an opaque card-colored backing in both themes, and so do the VRC and CVR
  badges on picture cards in the dark theme, so they keep 4.5:1 contrast on
  any picture.
- Dialogs: a tap outside one on a touch screen closes it without also
  pressing whatever was under your finger, and keyboard focus goes back to
  the button that opened it.
- Join confirmation: a press outside it closes only the confirmation, so
  the friend details or the Explore or Hot Instances sheet behind it stay
  open.
- Join confirmation, Unfriend, Block and Unblock: after a press outside
  closes the confirmation, keyboard focus goes back to the button that
  opened it instead of the page.
- Unfriend, Block and Unblock: the confirmation's buttons keep keyboard
  focus while the change is sent, even after a double-click, and after a
  refusal focus stays on the button you pressed, instead of dropping to the
  page behind the dialog. After a click on the confirmation's text,
  Shift+Tab no longer leaves it.

## [1.4.0-dev.7] - 2026-11-03

### Fixed

- Screen readers: each Activity row says its platform, so one friend's
  VRChat and ChilloutVR rows no longer sound the same, and Japanese reads it
  with Japanese punctuation.
- Screen readers and voice control: world cards, Wear this avatar and Set as
  home world now start their spoken names with the words they show ("Pug
  Lounge on VRChat. View rooms"), and a linked friend's "2 locations" pill
  says it chooses where to join them, instead of only "2 locations".
- Friend and avatar counts of a thousand or more are grouped, as player
  counts are: "Offline (1,200)", "1,234 friends" and "1,234 avatars", also on
  the Dashboard and in Japanese.
- Edit profile: when VRChat or ChilloutVR asks VRX to slow down while your
  profile loads or saves, it says so, instead of "Saving too often".
- Japanese: the alert setting calls Hot Instances ホットインスタンス, as
  everywhere else, instead of 人気インスタンス, which read like Popular now;
  Explore's empty line says 公開ワールド like the line above it; a world's
  regions are listed with 、; the privacy note uses full-width brackets
  like the rest of the Japanese text; and Who alerts you is called 通知の対象
  instead of 通知する相手, which read like the people VRX sends alerts to.
- Instance labels are called instance labels everywhere, in Settings and the
  welcome setup, instead of also "pills" and "tags".
- Hot Instances: the help says the Dashboard shows the busiest few,
  instead of always two, since it shows more when Hot Instances has the
  picture cards on a wide window.
- Screen readers: each account card, in Settings and the welcome setup, is
  named by its platform, and so is its sign-in form, so the two cards'
  Password, Connect and Sign out no longer sound the same.
- Accounts: "Profile saved" goes away when you sign out, so it no longer
  shows again after signing back in, even as another account.
- Friend details: when a linked friend is in two worlds, each half of the
  Where picture says VRC or CVR beside its access, instead of only its
  color, on a backing that keeps the word readable on bright pictures.
- Friend details: a world name cut to fit the Where picture shows in full in
  its tooltip.
- Edit profile: a stray press outside the dialog, or Escape, however many
  times, no longer throws away what you typed, and after the press outside
  you keep typing where you were; ✕ and Cancel still close it. If you are
  signed out while it is open, it no longer opens by itself at your next
  sign-in.
- Dialogs (Edit profile, Identities, Picked friends, Choose a destination):
  Escape pressed several times in a row can no longer close one while it is
  saving, and if the window ever closes one itself, VRX closes it too, so its
  button opens it again.
- Welcome setup: the summary lists every Dashboard section that's on, in
  its Dashboard order, instead of only Popular now and Hot Instances, so it
  no longer says "Friend counts only" while Wearing now and Latest invites
  are on.
- Friend details: a long custom status takes up to two lines, like the
  name, and shows in full in its tooltip, instead of being cut after one
  line with no way to read the rest.
- Keyboard and screen readers: Wear, Activity's Clear, Add friend, Accept
  and Decline (in profiles and the Inbox), the Inbox's Hide and Join in
  friend details keep keyboard focus while they work, instead of dropping it
  to the page, and a failed answer leaves it on the button. When Wear or Add
  friend gives way to "You're wearing this" or the sent line, focus moves
  there; after Hide, focus you moved elsewhere while the row was leaving
  stays there.
- Picked friends: after a Remove, keyboard focus goes to the next Remove
  (the other platform's when this one's list is empty), instead of jumping to
  the dialog's ✕, so pressing Enter again no longer closes the dialog. A
  Remove that doesn't go through leaves focus on that friend.
- Screen readers and voice control: Settings controls are named with the
  words they show ("Join in", "Who alerts you", "Use my game favorites…")
  instead of other words such as "Join launch mode", in English and
  Japanese, and so is the welcome setup's "Which comes first?"; each
  switch's note is read with it; and moving a Dashboard section says
  "Wearing now: 2 of 4" instead of "Wearing now is now 2 of 4".
- Keyboard and screen readers: when the hot instance card that has focus
  goes away because its friends moved on, on the Dashboard or the Hot
  Instances page, focus moves to the card in its place instead of falling to
  the page; and when a newer invite from the same person replaces an Inbox
  row, focus stays on that row.
- Dialogs: pressing a dialog's own scrollbar no longer closes it; after a
  press outside closes one, keyboard focus goes back to the button that
  opened it instead of the page; and only the main mouse button closes one.
- Explore: a world's rooms close on Escape or a press outside from the
  moment they show, instead of a moment later.
- Keyboard: holding Enter presses a button, or sends a form, once. Before, a
  held Enter pressed it again each time it was free, so one held key could
  send the same join, favorite or sign-in many times.

## [1.4.0-dev.6] - 2026-11-03

### Changed

- Identities: Link an account lists the other platform's friends in name
  order, as the friends list does, instead of in the order the platform sent
  them.
- Identities: opened from one account's own view, the dialog no longer offers
  View for that same account, which only closed the dialog.
- Friend details: for a linked person, the VRChat and ChilloutVR buttons under
  the name say "View VRChat profile" or "View ChilloutVR profile" to screen
  readers and in their tooltip, and show the drawer's focus ring.
- Japanese: Identities is 「アカウントの関連付け」 everywhere, including its
  Back button, and a friend request is always 「フレンドリクエスト」 as in the
  Inbox, so Add friend in a full profile reads 「フレンドリクエストを送る」.
- Identities: its dialogs close with the same ✕ button and keyboard focus
  ring as friend details, and so do a linked person's Choose a destination,
  Your VRChat or ChilloutVR profile in Accounts, and Picked friends.
- Friend details: in a linked person's Choose a destination, each Join on
  button looks like the drawer's own Join, and Cancel is a button like the
  other buttons in Identities, both with the keyboard focus ring.
- Friends search: a linked person found by another of their names, such as
  their ChilloutVR account's name, shows that name beside the row's name with
  the match marked, so the row no longer looks like a false match.

### Fixed

- Search, Groups, Explore's New and Recently updated, and Avatars: when one
  platform couldn't answer and the other has nothing, the page shows only the
  failure line instead of also saying there is nothing at all.
- Notes: a note you are typing in friend details is saved when you quit VRX
  with Ctrl+Q, Cmd+Q or Quit in the tray, instead of being lost.
- Friend details: after you unfriend someone there, their full profile no
  longer offers Add friend while friend details still show them.
- Full profiles: Add friend right after Unfriend in the same profile sends
  the request, also to someone you sent one earlier, instead of answering
  "You're already friends." until your friends list caught up.
- Dashboard: Latest invites keeps the time each invite came in whole in a
  narrow window; the invite's words shorten first, instead of cutting off the
  time.
- Friend details: an open Unfriend or Block question closes with friend
  details when that friend leaves your list, instead of staying on screen with
  keyboard focus lost after Cancel.
- Friend details: the star panel of the next friend you open no longer shows a
  "Couldn't save" left from another friend's star, and it doesn't wait for
  another friend's star to finish saving.
- Friend details: when one of a linked friend's accounts leaves your list
  (you unfriended it there, say), their full profile and star panel stay
  open, and keyboard focus stays in friend details instead of falling to the
  page.
- Full profiles: when a platform asks you to sign in again, the profile
  offers Go to Accounts, like the pages. So does the block check behind
  Unfriend or block, instead of a Try again that couldn't help.
- Screen readers and voice control: the Join pills on friend rows and hot
  cards, and Add friend, now say the words they show ("Public: Join Amy in
  SunDown"), so saying what you see presses them. They say those words first;
  in Japanese, Add friend says them last.
- High Contrast (Windows): keyboard focus shows a ring again on every control,
  and what is chosen shows in the system highlight color: the current page in
  the sidebar, the picked side of VRC / ALL / CVR and the other switches,
  toggles that are on, the status chosen in Edit profile, and the welcome
  setup's choices and progress. The presence ring and status dot on pictures
  keep their colors.
- Full profiles: Retry keeps keyboard focus on the profile's line and shows
  Loading until the platform answers, then moves focus to the profile, worlds
  or groups that loaded. A profile, or its worlds or groups, that couldn't
  load is red, like the pages; an answer such as "This profile is no longer
  available." stays dim.
- Explore: when keyboard focus falls back to the page, after a panel closes
  for example, the page no longer draws a focus ring around everything.
- Screen readers: the platform's loading or failure line on Search, Explore,
  Groups and Avatars is read once when it changes, while keyboard focus rests
  on it.
- Screen readers: the sign-in screen and the welcome setup are the page's main
  area, headed by the VRX mark and by each step's title, and the Hot
  Instances page puts its cards' headings under a page heading, so jumping by
  heading or to the main area works there too. They look the same.

## [1.4.0-dev.5] - 2026-11-03

### Changed

- Settings: every page switch (Hot Instances, Activity, Inbox, Explore, Search
  and Groups) is now in one Sidebar pages card under Appearance, in sidebar
  order. Behavior keeps notes and game favorites together in one card, and
  every Settings page fits the window again, in English and Japanese, with or
  without a background picture.
- Welcome setup: the Pages step lists all six pages in one card, so it fits
  without scrolling.
- Sign-in screen: the storage note is one short line, with the details behind
  Show more, like the welcome setup.
- Explore: the room list uses the same colored access pills, access words and
  green Join as the rest of the app, Refresh looks like the other Refresh
  buttons, Popular now says what it shows like the other tabs, and an unknown
  player count reads "Count unknown".
- Hot Instances: the friends stepper is labeled "Min. friends".
- Groups: a group you own shows "Owner" and its code, like every other group.
- Avatars: the avatar you are wearing shows a check and no longer says that
  wearing it would change your account.
- Join dialog: friends are listed in name order like the instance panel, and
  hovering a face shows the name.
- Accounts: the platform name lines up with the text and buttons under it.
- Scrollbars are slim and follow the theme in every list and panel, like the
  main page.
- Welcome setup: the first screen sits in the middle of the window.
- Join dialog: while the game starts, Join reads "Joining…", as it already
  did when joining from Explore.
- Explore: the Join dialog shows the room's access as the same colored pill
  as the room list, under the platform.
- Join dialog: while VRX checks whether the game is already open, the VR or
  Desktop choice stays hidden in its place, so the dialog no longer shows it
  for a moment and then jumps to the "is open" note. When ChilloutVR asks
  each time, Join waits for that check instead of starting the game in a
  mode picked for you while the answer is out.
- Window: the box shown when the VRX window stops working says so in plain
  words, in English and Japanese, and says Reload brings it back. It no longer
  shows a developer reason code.
- Error screen: Copy diagnostics says "Copied" when it worked, and says so
  when it couldn't copy.
- Updates: the sidebar update button says "try again" only after a download
  or install failed, not after a background check couldn't connect.
- Updates: Automatic updates says new versions install when you quit VRX,
  since closing the window only hides it in the tray.
- Welcome setup: the summary reads "no glow" when the background glow is off,
  instead of "Off glow".
- Alerts: with Min. friends set to 1, the hot instance alert reads "1 friend
  is in Pug Lounge", not "1 friend is together in Pug Lounge".
- Activity and Inbox: the empty page's hint wraps into even lines instead of
  leaving one word on a line of its own.
- Inbox: with a platform not connected, the page says connecting shows your
  invites and friend requests there, not only your invites.
- Search, Explore, Groups and Avatars: Try again now shows the platform's
  loading line until the platform answers, so a second refusal no longer
  looks like an ignored press. Keyboard focus stays on that line instead of
  dropping to the top of the window.
- Explore: a world panel keeps a plain space for the world's picture until it
  arrives, so the rooms and Join buttons no longer jump down when it does.
- Explore: Refresh reads "Refreshing…" and waits until the worlds or favorites
  it asked for arrive, like Groups and Avatars, so it is clear the press did
  something.
- Search: the hint under the search box says it searches people and worlds by
  name, instead of naming VRChat and ChilloutVR even when the filter shows
  only one.
- Search: in Japanese, an empty People section now says no people were found,
  so it no longer reads as if the whole search found nothing.
- Search: one kanji, such as 猫, is enough to search, since it is often a whole
  word. Other text still needs at least 2 characters.
- Search, Groups and Explore's New and Recently updated: the button to
  Accounts reads "Go to Accounts", like everywhere else.
- Avatars: the cards in the Wearing now row no longer repeat "Wearing now"
  under the heading that already says it.
- Avatars: with ALL selected, a platform you aren't signed in to no longer
  adds a "Connect" line, like every other page. Picking that platform in the
  filter still shows it with Go to Accounts.

### Fixed

- Friend details: opening another friend starts at the top of their card
  instead of where the last one was scrolled.
- Friend details: the full profile no longer repeats the VRChat trust rank
  shown just above it.
- Search: a profile of someone who is not your friend offers "Block or
  unblock", not "Unfriend or block".
- Sign-in: a long error keeps its warning sign beside the first line.
- Screen readers: every page switch in Settings → Appearance reads its note,
  and the Hot Instances friends stepper is named "Min. friends for a hot
  instance", starting with its visible label.
- High Contrast: scrollbars stay visible in every panel.
- Explore: world pictures VRX already keeps show at once, instead of waiting
  their turn behind new downloads, so cards no longer sit without a picture.
- Friends: the background re-sync now runs on time while friends' live
  updates keep arriving.
- Dashboard and Hot Instances: right after you sign in or switch accounts they
  say Loading until your friends arrive, instead of showing 0 friends online.
- Dashboard and Hot Instances: when one platform's friends could not load or
  refresh, a line names it with its own Retry, like the Friends list.
- Friends: when the first read after a sign-in fails, the line says that
  platform's friends could not load, not that an older list is shown.
- Friends search: hiragana finds katakana and the other way round, so たろう
  finds タロウ.
- Dashboard: with one hot instance or invite the button reads "See 1", not
  "See all 1".
- Top bar: the connection dot is never the green live dot while no platform
  is signed in.
- Notes: VRX no longer takes a note from your account that is longer than
  the 500 characters it keeps, so editing it can never cut the end off and
  send the shorter copy back. Deleting text from an over-long note never cuts
  its end either, and the note says to shorten it to 500 characters before a
  change can be saved. When both copies changed and the account's is too
  long, the choice offers only Keep mine and says why.
- Sign-in: errors say what went wrong: wrong details, a wrong or old 2FA
  code, too many tries, no internet connection, or the sign-in service being
  down, instead of one general message.
- Sign-in: a sign-in or 2FA code that VRChat or ChilloutVR asks to slow down
  is never sent again on its own. The form says to wait a minute instead of
  calling it a network problem.
- Sign-in: after a rejected password or 2FA code, typing replaces it, so you
  don't have to clear the field first.
- Sign-in: 2FA codes typed with full-width digits, spaces or a dash work, and
  spaces around the username are ignored.
- Sign-in: when VRX can't save your session on this computer, the message
  says to check that the disk isn't full and VRX can write to its folder.
- Sign-in: while the VRChat code prompt is open, the platform tabs stay put,
  so a glance at ChilloutVR no longer throws the prompt away. Back unlocks
  them.
- Sign-in: Back from the code prompt puts the cursor in the empty password
  field, and the button reads "Sign in" like "Sign out".
- Sign-in: a VRChat account id that VRX can't store now stops the sign-in
  before anything is saved, instead of failing after it on every start.
- Avatars and Groups: the count beside each heading is as easy to read as
  the other counts.
- Avatars: when VRChat or ChilloutVR asks VRX to slow down, the avatar list
  and Wearing now stop and say to try again in a minute, instead of showing
  Loading while they ask up to three more times.
- Alerts: if VRChat or ChilloutVR can't be reached at all when VRX starts
  (no connection), VRX keeps checking once a minute while it sits in the
  tray, so live updates and friend alerts start as soon as the platform
  answers, without opening the window. A platform that answers but refuses
  (for example asking VRX to slow down) is not asked again from the tray.
- Friends: when the computer reports no internet connection, the list says
  it couldn't refresh, with Retry, instead of showing an old list as if it
  were current or saying Loading with no end.
- Friends: a new ChilloutVR friend who arrives while VRX is still reading the
  list after another change now appears, instead of staying missing until the
  next refresh. VRX reads the list once more for it (never after the platform
  asked it to slow down).
- Friend details: the note check, the full profile and, on ChilloutVR, the
  block options share one look-up of the person, instead of asking VRChat or
  ChilloutVR up to three times.
- Join: when this PC can't start the game, the message says to check that
  the game is installed, instead of telling you to check your connection and
  try again.
- Join: with Confirm before joining off, "Location changed — try Join again"
  now has VRX read the friend list once when the list still shows the old
  place, so the next Join works even when the background re-sync is set to
  manual. When the friend's update has already arrived, nothing is read.
- Hot Instances: the instance panel's Join keeps keyboard focus while a join
  runs, so the next Tab stays in the panel instead of starting over at the
  top of the window.
- Hot Instances: after Join on a hot card, its message gets its own line under
  the world name, so the name and the access pill keep their size.
- Hot Instances: with a screen reader, a hot card's world name is a button that
  also says the platform, the access and who is there, and Join is no longer
  inside another button.
- Hot Instances: if the friend a hot card's Join went through leaves before you
  confirm, the Join dialog joins through a friend still there, instead of
  offering that friend's new place or saying the instance can't be joined.
- Hot Instances: a hot card and its panel show what the last Join said even
  when it went through a different friend in the same instance.
- Window: after you dismiss the box that says the VRX window stopped working,
  opening VRX again from the tray, its shortcut or an alert brings the window
  back instead of leaving it empty.
- Window: the "not responding" box closes by itself once VRX answers again, so
  pressing Enter on it can no longer reload a window that works.
- Window: a window VRX opens again (on macOS after you closed it) appears once
  it is drawn, without an empty flash first.
- Error screen: copied diagnostics leave out folder names.
- Updates: Check for updates in Settings → About now says "VRX is up to date"
  when there is nothing newer, instead of looking like nothing happened.
- Updates: the portable Windows build no longer lets you switch the update
  channel or Automatic updates, since it can't update itself.
- Updates: screen readers now hear when an update check, download or install
  fails in Settings → About.
- Welcome setup: when a choice can't be saved, the setup says so and offers
  Retry, like the rest of the app, instead of finishing as if it was saved.
- Settings: when VRX can't read your saved settings at start, a notice says it
  is showing the defaults for now and that your saved settings are kept,
  instead of quietly looking as if your choices were forgotten.
- Accounts: Sign out now asks once before it signs you out, so a stray click
  beside Edit profile no longer ends your session.
- Language: on a computer set to a language VRX doesn't offer, such as German
  or Korean, times and numbers are in English like the rest of VRX, so the
  Inbox, Dashboard and Activity no longer mix "vor 2 Stunden" in with "Just
  now".
- Activity: Clear takes away only what the page shows. With VRChat picked in
  the top bar it no longer wipes your ChilloutVR history too, or the kinds the
  Show filter hides, and it is off while nothing shows.
- Inbox: after you accept or decline a ChilloutVR friend request, a new
  request from the same person shows up and alerts you again, instead of
  staying hidden until VRX restarts.
- Alerts: on a Mac with the VRX window closed, friends coming online alert you
  again and show in Activity after the connection drops and comes back,
  instead of each friend's first change being missed. VRX reads the friend
  list once when the connection comes back, as an open window does.
- Inbox: ChilloutVR invites and requests that come in the first seconds after
  VRX connects show without an alert, so ones still waiting from before no
  longer alert you again each time VRX starts.
- Search: after "One moment. Wait a second, then search again.", pressing
  Search again searches, instead of doing nothing for up to two minutes. The
  same text searched again later asks again too.
- Explore, Groups and Avatars: when a Refresh or a later read fails, the
  worlds, groups or avatars that loaded stay on screen with a dim line saying
  so, instead of being replaced by an error. When the platform asked VRX to
  slow down, the line also says to try again in a minute.
- Explore: picking another world while a world panel is open switches the
  panel in place and shows the new world from its top, instead of sliding the
  panel away and back and moving focus to the world you had open before.
- Search: searching for ".." shows no ChilloutVR results instead of "Couldn't
  reach ChilloutVR", and sends nothing to ChilloutVR.
- Explore → Favorites: when your VRChat or ChilloutVR favorites couldn't load,
  the line saying so is red, and the page no longer also says you have no
  favorite worlds yet.
- Search and Groups: opening another person or group, or the same one again,
  starts at the top of its panel instead of where the last one was scrolled.
- Search: a person without a picture, or whose picture can't load, shows the
  first letter of their name instead of an empty box.
- Search, Groups, Explore's New and Recently updated, and Avatars: lines such
  as "You aren't in any groups yet." wait until every platform shown has
  answered, instead of showing while the other one is still loading.
- Search, Groups, Explore's New and Recently updated, and Avatars: when a
  platform asks you to sign in again, the line offers Go to Accounts instead
  of a Try again that couldn't help.
- Dashboard: in Wearing now, a platform that asks you to sign in again
  offers Go to Accounts instead of Try again, like the Avatars page.
- Avatars: when the sign-in check can't reach a platform, the page no longer
  says it is loading that platform's avatars without end, and the other
  platform's "no uploads" line no longer waits for it.
- Hot Instances and Explore: the panel opens each instance or world at its
  top, also when you open the same one again, instead of where you last
  scrolled.

## [1.4.0-dev.4] - 2026-11-01

Dev test build. It has everything in 1.4.0-dev.3 plus the changes below.

### Added

- Worlds: a **Set as home world** button on every world panel (Explore's
  Popular now, New and Recently updated, and Search results), for VRChat and
  ChilloutVR alike. VRX asks once before it changes anything, because the new
  home replaces the one you have now, then sends a single request. The panel
  then says "Your home world".
- Favorites: star a friend or a world to keep them close. Press the star at
  the bottom of a friend's details (next to the bell), or beside a world's
  name on its panel. Starred friends who are on now get their own Favorites
  group at the top of the Friends page, and every starred friend has a small
  star after their name. Starred worlds are listed under Explore → Favorites.
  A linked friend is one star for both platforms. VRX's own star is kept on
  this computer, for each signed-in account.
- Favorites: the star now also shows your own VRChat and ChilloutVR favorite
  groups, like VRCX and CVRX. Press it to put a friend or world in one of your
  groups (or take it out), next to VRX's own star. Friends in your game
  favorites join the Favorites group on the Friends page, and your game's
  favorite worlds show under Explore → Favorites. VRX reads your favorites once
  when you sign in, sends one change per press, and never makes or renames a
  group. Settings → Behavior → **Use my game favorites** turns it off.
- Friend notes now save to your VRChat or ChilloutVR account too, like VRCX and
  CVRX do, so you see them in the game and they come back on a new PC. A small
  line under the note says when it is saved there. If you changed a note in the
  game, VRX picks up the newer one; if both changed, it shows the account's
  note and lets you choose which to keep, so no note is lost. VRChat keeps one
  line of up to 256 characters, so a longer note stays on this PC with a note
  saying why. Settings → Behavior → Save notes to my accounts turns this off.
- Unfriend and block: every full profile (in friend details and in Search)
  now ends with an "Unfriend or block" button, on VRChat and ChilloutVR
  alike. Press it and VRX checks whether you've blocked that person, then
  shows Unfriend (for friends), Block or Unblock. Each one asks first in a
  small window that names the person and the platform, and Cancel is the
  default. It changes one person at a time, with a short pause between
  changes, and never retries on its own. On ChilloutVR the change goes over
  VRX's live connection, so if that connection is down VRX says so and sends
  nothing.
- Settings → Accounts: **Edit profile** on each signed-in account. Change your
  bio and pronouns on VRChat and ChilloutVR, and your status (Join Me, Online,
  Ask Me or Do Not Disturb) and status text on VRChat. ChilloutVR has no
  status to set, so its editor shows only the bio and pronouns. VRX reads
  your profile when the editor opens and saves only the fields you changed
  when you press Save, at most once every 5 seconds per platform.
- Inbox: friend requests now have Accept and Decline buttons, on VRChat and
  ChilloutVR alike. One press sends one answer to that platform, and the row
  leaves once it went through. If it can't, VRX says why and keeps the row.
  Invites are still answered in the game.
- Profiles: someone who isn't your friend yet now has an Add friend button
  when you open them from Search. If they already sent you a request, you get
  Accept and Decline there instead. VRX sends each request once, and spaces
  friend actions a couple of seconds apart, like a person would.

## [1.4.0-dev.3] - 2026-11-01

Dev test build. It has everything in 1.4.0-dev.2 plus the changes below.

### Added

- Bottom panels: the grab bar at the top of every panel that slides up (Hot
  Instances, Explore and Popular now worlds, Avatars, Search people and
  Groups) now works. Drag it up for a taller panel with a bigger picture and
  more details, drag it down to shrink it again, or keep pulling down to
  close. A click on the bar, Enter, or the arrow keys do the same. The extra
  details are: for a hot instance, how many people are there, the region,
  access, group and the full instance ID; for a world, people now, the room
  regions and when it was last checked; for an avatar, its full description
  and avatar ID; for a person or group, their user or group ID. Nothing new is
  loaded from VRChat or ChilloutVR to show them.

### Changed

- Top bar: the friend count now reads "13 friends", and right under it are
  how many people are playing VRChat and ChilloutVR right now, so they are
  always in view. Both follow the platform filter. Hover over them (or focus
  them with Tab) for a small panel that explains each number. This replaces
  the Playing now line under the Dashboard cards, and Settings → Dashboard →
  Player counts turns the numbers off.
- Dashboard: the Friends online, In game and Hot instances cards now look like
  one matching set: the same layout and a white (dark in light mode) number
  on each, instead of three slightly different number colors.
- Groups page: group cards are taller, with the group's picture on top and the
  name, platform and code (or Owner) underneath. A group with no picture shows its first
  letter instead of an empty box.

### Fixed

- Groups page: many VRChat group pictures never loaded, because VRX asked for
  the full-size upload, which can be too big. It now asks VRChat for a
  smaller copy, as it already does for friend pictures. The same fix applies
  to group pictures elsewhere in the app.
- World and avatar pictures are sharp on big screens. VRChat pictures now load
  at full size instead of a small thumbnail (still one request each), and on
  wide windows Explore, Popular now, Hot Instances and world results add more
  columns instead of stretching two huge cards, so an ultrawide, a TV or a
  fullscreen 1080p window shows more cards rather than blurry ones. Explore and
  the Dashboard show enough cards to fill whole rows, so wide screens don't get
  half-empty rows.

## [1.4.0-dev.2] - 2026-11-01

Dev test build. It has everything in 1.4.0-dev.1 plus the change below.

### Fixed

- Friends list: the VRC and CVR tab on each friend card no longer touches the
  colored stripe on the card's left edge, and in dark mode it stands out more
  from the card, with a firmer outline and brighter letters.

## [1.4.0-dev.1] - 2026-10-31

Dev test build. It has everything in 1.3.0 plus the changes below.

### Added

- Search page: find people and worlds on VRChat and ChilloutVR by name. Press
  Enter to search; nothing is sent while you type. A person opens their full
  profile, and a world opens the same panel as Explore, with its rooms and
  Join.
- Full profiles: a person's bio, pronouns, rank and badges, with their public
  worlds and groups a click away. Open it from Search, or from a friend's
  details with Show full profile.
- Groups page: the groups you belong to on both platforms, with each group's
  code, member count, your role and its description. View only.
- Explore has New and Recently updated tabs beside Popular now.
- Dashboard: an optional Playing now line under the counts shows how many
  people are online on each platform (Settings → Dashboard).
- Search and Groups can be hidden from the sidebar like the other optional
  pages (Settings → Appearance, or the welcome setup).
- Alerts in VR: Settings → Notifications can also show your alerts inside
  your VR headset through XSOverlay, the same way VRCX and CVRX do, for
  VRChat and ChilloutVR alike. It is off until you turn it on, uses the same
  alert switches and words as your desktop alerts, and has a Time on screen
  choice and a Send a test button. VRX only talks to XSOverlay on your own
  computer.

### Changed

- The Activity page and Inbox page switches moved from Settings →
  Notifications to the bottom of Settings → Appearance, to make room for
  Alerts in VR. They now sit with the Search and Groups switches in one
  compact Sidebar pages card.

### Security

- Build and lint tooling pins `minimatch` 11.0.1 and `glob` 14.0.2 anywhere
  the installed copy is inside the moderate `glob` advisory (9.0.0 through
  14.0.1). `minimatch` below 11.0.1 is the other moderate advisory. The
  running app does not ship these packages.

## [1.3.0] - 2026-10-31

VRX 1.3 reworks light mode so VRChat and ChilloutVR read apart at a glance,
gives every list the same platform-colored rows, and adds a Report a bug
button. It is everything from the 1.3.0 dev builds (dev.1 to dev.3) plus a
final polish round, listed in detail below.

### Added

- **Report a bug.** Settings → About has a Report a bug button. It opens VRX's
  bug report form on GitHub in your browser with the VRX version, install type
  and system already filled in. Nothing from your accounts is added. (#481)
- **Background picture in the welcome setup.** The Pick a look step can set
  your own background picture, with the same checks and notes as Settings →
  Appearance. It's optional like the rest of setup. (#478)

### Changed

- **Light mode is reworked.** Cards are white on a slightly darker page,
  VRChat blue and ChilloutVR orange are much stronger, and platform labels are
  solid blue or orange with white words. A background picture keeps its
  colours instead of turning milky white, and words over it stay crisp: page
  titles and headings sit on a small light backing. Dark mode keeps its look.
  (#480, #483, #498)
- **Platform-colored rows everywhere.** Friends, Inbox, and the Dashboard's
  Wearing now and Latest invites rows use the same soft blue or orange card as
  Activity, in both themes. A friend linked on both platforms gets a card that
  runs from blue into orange. (#498)

### Fixed

- On Linux, the background picture no longer shifts slightly in the
  top-right corner. The live dot next to the online count stays steady on
  Linux instead of pulsing; its color and shape still show the connection.
  (#479)
- Settings → About: the Open logs folder and Report a bug buttons no longer
  break onto two lines, including in Japanese. (#500)
- Light mode: the soft shadow around choices that open inside a settings
  card, such as Picture fade, no longer ends on a hard line. (#500)

## [1.3.0-dev.3] - 2026-10-30

Dev test build. It has everything in 1.3.0-dev.2 plus the changes below.

### Changed

- Friends, Inbox and the Dashboard's Wearing now and Latest invites rows now
  use the same soft blue or orange card as Activity, so every list shows the
  platform the same way. A friend linked on both platforms gets a card that
  runs from blue into orange.
- Light mode text is sharper. Words over a background picture no longer have
  a soft white glow around them, which made them look fuzzy. Page titles and
  headings set straight on the picture sit on a small light backing instead,
  so they stay readable on a dark picture too.

## [1.3.0-dev.2] - 2026-10-28

Dev test build. It has everything in 1.3.0-dev.1 plus the change below.

### Changed

- Light mode shows each platform much more clearly. Platform labels are now
  solid VRChat blue or ChilloutVR orange with white words: the strip at the
  start of each friend row, the VRChat and ChilloutVR pills, and the small
  VRC / CVR badge on world and avatar pictures. Platform cards and the
  background glow are also stronger, so you can tell the platform at a glance
  without reading the label. Dark mode is unchanged.

## [1.3.0-dev.1] - 2026-10-28

Dev test build. It has everything in 1.2.0 plus the changes below.

### Added

- The welcome setup's Pick a look step can now set your own background
  picture, with the same checks and notes as Settings → Appearance. It's
  optional like the rest of setup, and the summary says when a picture is
  set.
- Settings → About has a Report a bug button. It opens VRX's bug report
  form on GitHub in your browser with the VRX version, install type and
  system already filled in. Nothing from your accounts is added. The form
  on GitHub is now a short set of fields instead of a blank template.

### Changed

- Light mode is reworked. Cards are now white on a slightly darker page so
  they stand out, VRChat blue and ChilloutVR orange are stronger everywhere
  (glow, card tints, Activity entries, platform and instance pills), and the
  platform words read as blue and orange instead of navy and brown. A
  background picture keeps its colours in light mode instead of turning
  milky white; page titles and headings over it get a soft halo so they stay
  readable. Dark mode is unchanged.

### Fixed

- On Linux, the background picture no longer shifts slightly in the top-right
  corner, around the platform filter. The live dot next to the online count
  now stays steady on Linux instead of pulsing; its color and shape still
  show the connection the same way. Windows is unchanged.

## [1.2.0] - 2026-10-28

VRX 1.2 adds three new pages, a smarter Dashboard, and a few things that make
joining and alerts work the way VRCX and CVRX users expect. It is everything
from the 1.2.0 dev builds (dev.1 to dev.4), listed in detail below.

### Added

- **Avatars page.** The avatars you uploaded on VRChat and ChilloutVR, the one
  you're wearing now on each, details for every avatar, and a Wear button to
  switch. Favorites are not included yet. (#464, #474)
- **Activity page.** Friends coming online, joining a world, and going offline
  on both platforms, newest first, tinted with each platform's color. It uses
  the live connection VRX already has, so it adds no requests, and it is kept
  only while VRX is open. Friends set to Ask Me or Do Not Disturb never show a
  world. (#467, #472)
- **Inbox page.** Invites, invite requests, and friend requests from both
  platforms that arrive while VRX is open. VRX only shows them; you answer in
  the game. Two new optional alerts, Invite received and Friend request
  received, are off until you turn them on. (#469)
- **Join in the game that's already open.** When VRChat or ChilloutVR is
  running, Join takes you there instead of starting a second copy. In VRChat
  it goes straight there on Windows, or sends you an invite to accept (always
  on Linux). Choose in Settings → Behavior → When the game is already open.
  (#468, #471)
- **Alerts for picked friends.** Settings → Notifications → Who alerts you can
  be set to Picked friends. The new bell at the bottom of a friend's details
  shows whether that friend can alert you and lets you pick them. Everyone
  stays the default. (#466, #473)
- **Your own background picture** in Settings → Appearance, with a picture
  fade to keep text readable, and an Off choice for the background glow.
  Pictures that can't fill the window are refused with the reason. (#458,
  #465)
- **Dashboard: Wearing now and Latest invites.** Two new sections under the
  numbers show your worn avatar and the newest invite from each platform.
  (#475)

### Changed

- The Dashboard fits what it has: a section with nothing to show steps aside
  and the rest move up. Move any section up or down, or turn it off, in
  Settings → Dashboard → Sections. (#475)
- Settings → Notifications and the welcome setup's alerts step group every
  alert in one card. (#469)
- Checking for updates never offers a release older than the one that is
  running, on any channel. (#461, #462)
- The app is built with Vite 8, linted with ESLint 10, and type-checked with
  TypeScript 7. (#455, #456, #457)

### Known limits

- Activity and Inbox show only what arrives while VRX is open. Answer invites
  and friend requests in the game or on the platform's site.
- The avatar list doesn't include favorites yet.

## [1.2.0-dev.4] - 2026-10-27

Dev test build. It has everything in 1.2.0-dev.3 plus the changes below.

### Added

- Two new Dashboard sections under the numbers, side by side: Wearing now
  shows the avatar you're wearing on VRChat and ChilloutVR, and Latest
  invites shows the newest invite from each platform. A row opens the
  Avatars page or the Inbox. Each can be turned off in Settings → Dashboard.
  Wearing now asks each platform for your worn avatar only (one request,
  none if the Avatars page just loaded it), and invites come from what VRX
  already received. (#475)
- The Dashboard now fits what it has. A section with nothing to show (no
  invites, no hot instances) steps aside and the rest move up to use the
  space; the first section shown gets the big picture cards. Turn off
  Settings → Dashboard → Hide empty sections to always see every section.
  (#475)
- Move any Dashboard section up or down. Settings → Dashboard → Sections
  lists Wearing now, Latest invites, Popular now and Hot Instances in their
  Dashboard order, each with up and down buttons and its On/Off switch.
  (#475)

### Changed

- Friend alerts moved to a bell in the friend details panel, at the bottom
  across from Identities. The bell shows waves when that friend can alert you
  and a slash when they can't. Pressing it pops open a small panel with Alert
  me about this friend (while alerts are limited to picked friends), which
  friend alerts are on, and a shortcut to Settings → Notifications. The panel
  springs out of the bell, or simply appears with reduced motion on. (#473)
- The Avatars page opens faster. Avatars you already loaded stay ready for
  the rest of the session instead of loading again after a few minutes away,
  big libraries show the first screenful at once and fill in the rest without
  freezing the window, and opening an avatar's details or pressing Refresh no
  longer redraws every card. The worn avatar loads alongside your uploads, and
  Wear works even while a refresh is still running. Nothing extra is sent to
  VRChat or ChilloutVR. (#474)
- Activity entries are now tinted with their platform's color, VRChat blue
  and ChilloutVR orange, with a colored edge on the left, so the two are easy
  to tell apart at a glance. The VRChat and ChilloutVR labels stay, now the
  same size as each other. (#472)

## [1.2.0-dev.3] - 2026-10-27

Dev test build. It has everything in 1.2.0-dev.2 plus the changes below.

### Added

- New Avatars page in the sidebar. It shows the avatars you uploaded on VRChat
  and ChilloutVR, the one you are wearing now on each, and a details panel for
  each avatar with a Wear button to switch to it. Both platforms share one
  page, sorted by name. Avatars load when you open the page or press Refresh,
  and switching is limited to one every 5 seconds per platform. Favorites are
  not included yet. (#464)
- Alerts for picked friends. Settings → Notifications → Who alerts you can be
  set to Picked friends; then only the friends you choose send the online,
  joins-a-world and offline alerts. Pick a friend with Alert me about this
  friend in their details, for VRChat and ChilloutVR alike, and review or
  remove picks with Show. Picks stay on this PC, per account, and nothing is
  sent to either platform. Everyone stays the default. (#466)
- Activity page: friends coming online, joining a world, and going offline on
  VRChat and ChilloutVR, newest first, in one list with each platform named.
  Show picks All, Online, Worlds, or Offline; Clear empties the list; a row
  opens that friend on the Friends page. It is built from the live connection
  VRX already has, so it makes no extra requests, and it stays in memory only
  until VRX closes or you sign out. Friends set to Ask Me or Do Not Disturb
  never show a world or a move. Turn it off in Settings → Notifications →
  Activity page or in the welcome setup; off also stops VRX keeping it. (#467)
- Join uses the game that's already open. When VRChat or ChilloutVR is running,
  Join takes you there in that game instead of starting a second copy, the way
  VRCX and CVRX do. In VRChat it goes straight there on Windows, or sends you
  an invite to accept in the game (always on Linux, or if you pick Send
  invite). The join dialog says which will happen, and the line under Join
  confirms it. Pick Go there, Send invite, or Off in Settings → Behavior →
  When the game is already open. (#468, #471)
- Inbox page: invites, invite requests and friend requests from VRChat and
  ChilloutVR that arrive while VRX is open, in one list that follows the
  platform filter. It only shows them; answer in the game or on the
  platform's site. Hide takes a row out of VRX and sends nothing. The sidebar
  shows how many are new. Turn the page off in Settings → Notifications. (#469)
- Two optional alerts in Settings → Notifications and the welcome setup:
  Invite received and Friend request received. Both are off until you turn
  them on. (#469)

### Changed

- Settings → Notifications puts every alert in one card, with Who alerts you
  on top and the Activity and Inbox page switches in a second card, so the
  page fits the window without scrolling. With Picked friends, the pick counts
  and Show sit under Who alerts you. The welcome setup's alerts step groups
  its alerts the same way. (#469)
- Background picture explains pictures that cannot fill the window: too small
  (under 640 × 360), too tall (like a phone screenshot) or too wide (like a
  long panorama) are refused with the reason. A usable picture that will be
  cropped a lot or may look blurry gets one short note in Settings. (#465)

## [1.2.0-dev.2] - 2026-10-27

Dev test build. It has everything in 1.2.0-dev.1 plus the fix below.

### Fixed

- Checking for updates no longer offers a release older than the one that is
  running. On Beta and Dev, VRX stays on the current build when nothing newer
  is published, including right after a channel change. (#461)

## [1.2.0-dev.1] - 2026-10-26

Dev test build. It has everything in 1.1.1 plus the changes below.

### Added

- Settings → Appearance → Background picture puts a picture of your choice
  behind VRX. Choose any PNG or JPEG; VRX keeps its own resized copy and never
  changes your file. Picture fade (Low, Medium, High) keeps text easy to read,
  and Remove goes back to the normal background. (#458)
- Background glow has an Off choice for a plain background, in Settings →
  Appearance and in the welcome setup. (#458)

### Changed

- Lint runs on ESLint 10. React component rules come from `@eslint-react`,
  because `eslint-plugin-react` does not load on ESLint 10.
- Typecheck uses the TypeScript 7 compiler. Lint and the design-token scanner
  still import the TypeScript 6 API, because TypeScript 7 does not ship that API.
- The desktop app is built with Vite 8. Vite 8 does not ship esbuild, so the
  esbuild override is gone.

## [1.1.0] - 2026-10-26

### Added

- Settings → About → Automatic updates can follow Stable, Beta, or Dev. Stable
  stays the default and does not install pre-release builds. Beta and Dev also
  follow a newer stable release. Switching the channel cancels a download that
  is still in progress. (#442)

### Security

- Packaging and native-build tools use the patched `undici` releases for a
  high-severity denial-of-service advisory. `@electron/get` is pinned to
  `undici` 7.30.1 and `node-gyp` to `undici` 6.29.1. (#442)
- `http-cache-semantics` is updated to 4.3.0, which is outside the high-severity
  advisory through 4.2.0. The temporary audit exception for that advisory is
  removed. (#453)

### Changed

- GitHub CodeQL actions are updated from 4.39.0 to 4.39.1. (#444)

## [1.0.0] - 2026-10-23

VRX 1.0 is the first full release: one window for your VRChat and ChilloutVR
friends, so you don't need VRCX and CVRX open side by side. It is 1.0.0-beta.5
plus a shorter notice, a new Legal section, and one onboarding line (below).
Coming from 0.23.0, the [changelog](https://github.com/Imperix1155/VRX/blob/main/CHANGELOG.md)
lists every change from the betas in detail.

**Highlights**

- **Both platforms, side by side.** Friends, presence, and instances from
  VRChat and ChilloutVR, with equal weight and live updates from each
  platform's own live connection.
- **Dashboard and Hot Instances.** Friends online and in game at a glance,
  instances where your friends gather, and Popular now worlds. You choose the
  section order.
- **Friends and linked profiles.** One list with search and friend details
  (where they are, notes, and Join). You can link a friend's two accounts into
  one person by hand.
- **Explore.** Popular public worlds from both platforms, with room details.
- **A short welcome setup.** Sign in, pick your pages and look, and turn on the
  alerts you want. Every step can be skipped, and you can run it again from
  Settings → About.
- **Sign in your way.** Sign in with your password, or reuse a sign-in already
  saved on this PC by VRCX or ChilloutVR. Saved sessions use your system's
  secure storage when it is available.
- **Gentle on the platforms.** VRX checks in no more often than VRCX and CVRX
  do: a full friend re-sync once an hour, with live updates in between.
- **Polish everywhere.** Readable text in light and dark themes, screen reader
  support, English and Japanese, a tray icon, and in-app updates.

**Known limits**

- VRX isn't code-signed yet. Windows may show "Windows protected your PC" the
  first time; choose More info → Run anyway. The install guide explains it.
- Windows 10 or newer (64-bit) and x64 Linux only. There are no macOS builds.
- Linux builds are less tested than Windows. The AppImage needs `libfuse2`
  (`libfuse2t64` on newer Ubuntu), and some desktops (such as GNOME) need an
  extension to show the tray icon.
- The portable Windows build doesn't update itself. Use the installer for
  in-app updates.
- VRX is unofficial. Both platforms' APIs are unofficial and can change
  without notice, which can break a feature until VRX is updated.

### Added

- Settings → About → Legal, closed until you open it: who makes VRX (and who
  doesn't), where to report a problem, each platform's terms, privacy, and the
  license.

### Changed

- The unofficial-app notice is now one line: VRX is not affiliated with the
  VRChat team nor the ChilloutVR team.
- The welcome setup mentions that you can link a friend's VRChat and ChilloutVR
  accounts.

## [1.0.0-beta.5] - 2026-10-23

### Changed

- The welcome setup says less. The welcome screen is one line plus a one-line
  unofficial-app notice, the sign-in note is one line, and the longer details
  (the full notice and how sign-ins are stored) sit behind Show more. The
  Dashboard and Alerts steps have shorter intros too.
- Explore filtered to a platform you aren't signed in to shows the same
  Connect card with Go to Accounts as the Dashboard. With All selected, a
  platform you aren't signed in to no longer adds a line to Explore or Popular
  now.
- Room lists show region names (US East, Europe, Japan…) instead of codes, and
  people counts use your language's number format.
- A linked friend in two joinable places now shows each place's access, such as
  Public, in words next to its platform tag, not only as color on the
  "2 locations" button.
- "Sign out" is the name for signing out everywhere in Accounts; the connected
  card no longer says "Disconnect".
- Clearer wording: an empty friends list says "No friends yet", the Hot
  Instances help says the Dashboard shows the top instance from each platform
  when both have one (otherwise the top two), and Japanese uses one spelling of
  the app's subtitle.
- Small text such as the unofficial-app notice, setup labels and step count,
  the notes counter, the app version and loading lines is easier to read.
  Instance labels and Join have more contrast in light mode, error messages
  are brighter in dark mode, and the VRChat and ChilloutVR words on the
  sign-in tabs and friend rows read equally well.
- Long friend names wrap to a second line in friend details instead of being
  cut off, and hovering the name shows it in full.
- Japanese text no longer breaks in the middle of a word.
- The "settings could not be saved" notice is a slim one-line strip with a
  warning sign, so it takes far less room.
- The install guide covers Linux setup, uninstalling, and where VRX keeps its
  data.

### Fixed

- On Windows, one click on the VRX tray icon now opens the window. When the
  window is minimized, the tray menu offers Show VRX instead of Hide VRX.
- If VRX can't start, or hits a serious error and has to close, it now shows a
  short message instead of disappearing without a word.
- If part of VRX is ended from outside (for example in Task Manager), VRX now
  offers to reload the window instead of leaving it blank.
- If VRX's saved sign-in file gets damaged, VRX clears it so you can sign in
  again, instead of every sign-in failing.
- A brief file lock at startup can no longer reset your settings.
- VRX reconnects right away after your PC wakes from sleep, so friends' status
  doesn't freeze while VRX still says it's live.
- A few VRChat worlds or groups that can't be loaded no longer make VRChat look
  disconnected for a minute.
- When your VRChat sign-in expires, VRX now notices as soon as the live
  connection tries to reconnect and asks you to sign in again, instead of
  retrying quietly until the next full re-sync.
- A VRChat friend whose profile is missing its trust information no longer
  disappears from your friends list.
- A VRChat sign-in that needs a new code is no longer invisible while
  ChilloutVR stays signed in: a short notice says so with a Go to Accounts
  button, and the connection tooltip says "Needs code" instead of "Signed out".
- Explore room details no longer say they are refreshing when nothing is. Older
  results say "Showing saved results." next to Refresh, and rooms you could
  join ask you to refresh first instead of saying "Unavailable".
- A friend who moved or went offline before you joined now gets "No longer
  joinable" instead of being told to check the game and connection.
- Identities says why Link an account is unavailable instead of hiding the
  reason in a tooltip.
- Screen readers no longer announce every change to the online count or the
  note counter, and more buttons say what they do: world cards and room Join
  buttons describe their people count and room, join review notices are read
  aloud, focus returns to the code field after a wrong sign-in code, and the
  VRX logo and Hot Instance friend chips are named once.
- The VRX window is now 900×670 inside its title bar and borders, so Settings
  and sign-in fit without scrolling at the default size. The window can't be
  shrunk below that either.
- Searching friends with no matches shows only the "No friends match" line,
  without three empty section headers under it.
- The pinned section header in the friends list no longer lets a thin strip
  of the rows scrolling past show above it.

### Security

- Security hardening.

## [1.0.0-beta.4] - 2026-10-22

### Added

- The welcome setup's Look step also asks which instance labels to use
  (VRChat, Per platform or ChilloutVR). Skipping setup keeps VRChat labels.

### Changed

- Settings → Appearance is just the look now (Theme, Background glow,
  Instance labels). The Hot Instances page and Explore page switches moved to
  Settings → Behavior, and Run setup again moved to Settings → About. Saved
  choices don't change.
- The login screen now opens on the platform you last signed in to, instead of
  always opening on VRChat. First run still starts on VRChat.
- Friends background re-sync now defaults to once an hour, the same pace VRCX
  uses for its full friend list, instead of every 5 minutes. Live updates still
  arrive instantly; the re-sync is only a safety net. Settings → Behavior has a
  new 1h choice, and anyone on the old 5-minute default moves to it (you can
  still pick 5m).
- VRX no longer re-checks your VRChat sign-in each time you switch between
  Friends, Hot Instances and Dashboard. Sign-in, sign-out and an expired
  session still update it right away.
- The unofficial-app notice now uses the exact disclaimer ChilloutVR's terms ask
  third-party apps to show, with a matching sentence for VRChat. It names only
  the platforms, not the companies behind them.
- Security hardening, including an updated app runtime.
- VRX uses less memory, CPU and graphics work. Friend pictures are kept as
  small copies sized for the round avatars instead of full-size profile icons,
  a live update for one friend no longer redraws every visible row, and solid
  panels skip a background blur that was never visible. Nothing looks
  different, and VRX makes no extra requests to VRChat or ChilloutVR.
- VRX does less background disk work. It saves its offline copy of your
  friends and worlds at most once a minute (and always when it closes), only
  rewrites its settings file when something in it changed, and pauses the
  game-status check in the top bar while the window is hidden.
- The live dot next to the online count now pulses only while VRX is the
  focused window. When you're in a game it holds still, so VRX stops redrawing
  itself 60 times a second in the background.

### Fixed

- The login screen scrolls when it doesn't fit the window, so the bottom of
  the card (the notices, an error message) is no longer cut off in a short
  window or in Japanese.
- The welcome setup no longer says Explore shows "new" worlds; it shows the
  worlds that are popular right now.
- The welcome setup's summary lists pages with Japanese punctuation in Japanese,
  and its "Instance labels" row no longer breaks the label onto two lines.
- Friend names listed on Hot Instances cards and in the join dialog use
  Japanese punctuation in Japanese.
- The join dialog's "Don't ask again" option and the Hot Instances help now
  name the exact Settings section to change them in (Behavior, Notifications).

## [1.0.0-beta.3] - 2026-10-20

### Added

- A welcome setup greets new installs. It walks through signing in to VRChat
  and ChilloutVR side by side, then which pages to show, what the Dashboard
  shows, desktop alerts, and the look, with each choice applied right away.
  Skip setup is on every screen before the summary. Settings → Appearance has
  Run setup again.
- Settings → Appearance can hide the Hot Instances and Explore pages from the
  sidebar. Their Dashboard sections and alerts keep their own switches.
- "Use my sign-in from VRCX" and "Use my sign-in from ChilloutVR" sit under
  each sign-in form (login screen, Settings → Accounts, welcome setup). They
  reuse a sign-in VRCX, CVRX or the game already saved on this PC, so you don't
  have to type your password. VRX only looks when you press the button and
  never changes those files; the platform checks the sign-in before VRX saves
  it. Signing in with your password stays the main way.

### Changed

- VRX opens faster: the window appears about a fifth sooner (about 0.47s
  instead of 0.59s in a test run), and the app's screen code is about half its
  previous size. The update check now starts a few seconds after launch.
- The friend list sorts much faster with many friends (about 2ms instead of
  40-70ms for 1,000 friends), so live status changes and tab switches feel
  smoother. Saved friends are also rewritten to disk less often.
- VRChat's Popular now list loads earlier after opening the app. It now waits
  in line with the friend list and world names instead of behind every
  picture. VRX still sends at most one VRChat request per second.
- The "Link an account" picker opens and searches quickly even with thousands
  of friends, because it only draws the rows near what you can see. Live
  status changes also do less work checking linked-profile names.
- VRChat friend and world pictures, and the names of the worlds and groups
  friends are in, show right away when you open VRX. VRX now remembers what it
  already loaded (pictures for up to 14 days, names for a day) instead of
  asking VRChat for each one again, one per second, on every launch. Signing
  out of VRChat deletes them.
- Replaced the default Electron app icon with a VRX monogram: a blue V, silver
  R, and orange X at equal size in a smoked-glass case, with colored rails and
  softened chamfers. Windows, Linux, macOS, and tray assets now share that
  design, with dedicated small-size lettering.
- Settings has a new About tab holding automatic updates, the installed version
  and the logs folder, so Behavior fits the default window without scrolling.
  The category tabs sit on their own row under the title.
- The window frame, title bar and menus now follow the Theme setting, and the
  window no longer flashes white while resizing or reloading.
- Dashboard cards lay out the same whichever section is on top: picture cards
  two across, compact bars stacked. Explore's compact bars match.
- The VRC and CVR words in the top bar, Accounts and sign-in tabs are equally
  readable in both themes, and status words in friend details are easier to
  read in dark mode. Hints and error messages that must be read use the
  stronger secondary text color.
- The installed app no longer carries the project's developer documents,
  contributor tooling, and old planning notes, which never had a use inside it.

### Removed

- The ChilloutVR popup at startup ("Allow VRX to find and use an existing
  ChilloutVR session?") and the External ChilloutVR session setting in
  Accounts. The new button replaces both, so VRX never reads other apps' files
  unless you ask.

### Fixed

- On beta and rc builds, the sidebar's update button no longer covers the end of
  the version number. The version moves to its own line while the button shows.
- Clicking a hot-instance notification opens the Hot Instances page instead of
  the Dashboard.
- An open Popular now world sheet on the Dashboard no longer closes by itself
  when your friends finish loading.
- Explore says worlds haven't loaded yet (and to use Refresh) instead of showing
  an empty page, and a failed game launch from a world sheet says so plainly.
- ChilloutVR friends who are online in an instance no longer flicker to offline
  (losing their Join button) when a friends-list refresh lands just after their
  live status.
- A damaged settings file is set aside as `settings.corrupt-<time>.json` so VRX
  can save settings again, instead of resetting them on every launch.
- People upgrading from beta.1 or older who had turned Hot Instances off no
  longer start getting hot-instance alerts.
- The friends list says "Loading..." rather than "No friends online" while a
  new friends list is still loading, for example right after switching
  accounts.
- VRChat friends who come online on the website now update right away.
- A saved VRChat sign-in that needs a 2FA code now has a Sign out button in
  Settings → Accounts.
- Friend notes, person notes, and linked profiles save even when Windows or
  Linux reports no internet connection.
- Profile placeholders show a whole emoji or styled first letter instead of a
  broken character.
- Searching friends with a leading or trailing space finds and highlights the
  same people as the trimmed search.
- Windows and Linux builds no longer show Electron's default File/Edit/View menu
  bar. Ctrl+Q still quits VRX, which matters on Linux desktops without a tray
  icon.
- Logs replace your home folder path with `~`, so a shared log doesn't show your
  computer account name.
- In light theme the VRX logo and other text on glass no longer look washed out,
  and the Hot Instance sheet's world name is readable over bright pictures.
- The Explore room sheet's close button no longer sits on top of the picture.
- The join dialog no longer shows a stray "·" before the people count, and
  English uses "1 friend" and "1 hot instance" instead of "1 friends".
- With Hot Instances first and none found, the Popular now heading no longer
  touches the empty-state card.
- Settings → Accounts asks ChilloutVR for an email address, the same as the
  sign-in screen, instead of "Username or email".
- A linked person's two accounts now appear in the same order everywhere (the
  friend details chips, the "2 locations" tooltip, the destination chooser,
  and the link dialogs), instead of the order the link was made in.
- When VRChat's 2FA code expires while VRX is running, VRX asks for a new code
  instead of showing a friends list that won't load.
- If VRX starts offline or while VRChat or ChilloutVR is down, it keeps checking
  once a minute and loads your friends when the platform is reachable again,
  instead of staying broken until you press Retry.
- Switching pages opens the new page at the top instead of partway down.
- Turning on Automatic updates while an update is offered starts the download
  right away instead of hours later.
- A failed Join on a Hot Instance card or sheet shows its message under the
  button instead of covering it.
- A linked person's Join choices say "Joining is disabled in Settings" when
  joining is off, instead of being greyed out with no reason.
- A few closed rooms or removed worlds in Explore no longer stop the friends
  list from refreshing for a minute.
- One private world or group no longer stops world and group names loading for
  other friends, and private ChilloutVR instances are not re-requested on every
  status update.
- ChilloutVR sign-in no longer depends on reply fields VRX doesn't use, so a
  small ChilloutVR change can't block every sign-in.
- Japanese uses the same name for Popular now in Settings and on the Dashboard.
- When a hot instance stops being hot while its Join confirmation is open, focus
  stays in the confirmation instead of jumping behind it.
- On a multi-monitor setup, VRX's minimum window size follows the screen the
  window is on, so it always fits on a smaller second screen.
- The tray's Show brings VRX back even after the window was closed or
  minimized.
- A ChilloutVR friend who went offline before the first friends list loaded no
  longer shows as online.
- A routine ChilloutVR sign-in refresh no longer clears Explore and open panels
  as if you had switched accounts.
- Switching away from Explore or Popular now while it is still loading no longer
  leaves it saying "Worlds haven't loaded yet" with a Refresh button that does
  nothing. An open world sheet also picks up its rooms again when you come
  back, and no longer closes by itself after a few minutes.
- The message shown if VRX fails to start is in Japanese on Japanese systems.
- A ChilloutVR friends list over 5,000 friends no longer stops the saved
  friends list loading on start for both platforms.
- Rejoining the same instance in VRChat no longer repeats its hot-instance
  alert.
- VRChat friends marked as confirmed trolls show as Nuisance, like probable
  trolls already did.
- Signing in and signing out work even while Windows or Linux reports that
  the PC is offline, instead of waiting forever.
- When VRChat needs a fresh two-factor code, the friends list says to connect
  VRChat in Accounts instead of "No friends online".
- The two-factor code box gets keyboard focus when it opens, and Back returns
  focus to the username box.
- Verify can't be pressed while a saved VRChat session waiting for a code is
  signing out.
- Clicking a hot-instance alert for a platform the top-bar filter hides
  switches the filter to All, so the gathering is on the page. On Windows, an
  alert that moved to the notification centre still opens it.
- On a test build, Settings → About's releases link lists test builds instead
  of the latest full release. The install guide says the .deb updates in-app.
- If the settings file was ever damaged, VRX no longer shows the welcome setup
  again as if it were a new install.
- Refresh, Retry, Join and Clear search keep keyboard focus after being
  pressed, and Clear search puts focus back in the search box.
- Searching friends in Japanese matches by letter, so full-width, half-width
  and voiced kana forms find the same names.
- An offline VRChat friend never shows an old custom status.
- An empty friends list no longer flashes "Loading…" every time it refreshes.
- In a linked profile, switching to one account and back keeps keyboard focus
  in the profile panel. An offline friend's profile panel no longer shows an
  old custom status.
- A VRChat two-factor code pasted with spaces (like "123 456") is accepted.
- "Use my sign-in from VRCX" says to quit VRCX first. VRX can't read VRCX's
  saved sign-in while VRCX is running, even from the tray.
- Signing in keeps keyboard focus after a failed attempt, both for the
  password form and the "Use my sign-in" button. World and group names show
  right away after signing in that way.
- Typing a shared note back to its saved text while the previous edit was
  still saving now saves that text too.
- A failed update download can be retried straight away from the sidebar or
  Settings → About, instead of the update button disappearing.
- Check for updates and the Identities controls keep keyboard focus while
  they work.
- Clicking a hot-instance alert opens Hot Instances even when that page is
  hidden from the sidebar.
- A routine ChilloutVR sign-in refresh no longer makes the next friend note
  save fail with Retry.

## [1.0.0-beta.2] - 2026-10-19

### Added

- A new Hot Instances page in the sidebar lists every hot instance, most
  friends first. The Dashboard's Hot Instances section has a See all button
  that opens it.
- Settings → Dashboard has a Section order choice to put Hot Instances above
  Popular now (Popular now stays first by default). The top section uses
  picture cards; the bottom one uses compact bars with the world picture behind
  them, still tinted in the platform's color.
- The sign-in screen and Settings → Accounts now say that VRX is an unofficial
  app, not affiliated with or endorsed by VRChat or Alpha Blend Interactive
  (ChilloutVR).
- The install guide explains the Windows "Windows protected your PC" warning
  for unsigned builds, and what to do on Linux desktops without a tray icon.

### Changed

- The Dashboard shows two cards per section: the top one from each platform
  when both have one, otherwise the top two.
- The hot instance alert now lives in Settings → Notifications and works on its
  own. Turning off Hot Instances in Settings → Dashboard only hides the
  Dashboard section; the page and alerts stay available. The hot instance
  threshold is now its own row in Settings → Dashboard.
- Avatar images kept in memory are now capped at about 48 MB per cache (one in
  the background process, one in the window), so long sessions with many large
  avatars can't grow memory without limit.
- Updated Electron from 44.5.1 to 44.7.0.

### Removed

- VRX no longer keeps a separate credential-owner file next to saved sign-ins.
  It was never read. An existing file is deleted the next time VRX starts.

### Fixed

- "Friend came online" alerts now fire for friends who were offline when VRX
  started. Before, a friend's first sign-in each session was skipped on both
  platforms.
- Coming back to the same VRChat instance after a world reload no longer sends a
  second "joined a world" alert.
- The join dialog no longer shows a friend's new world when they switch to Ask Me
  or Do Not Disturb while the dialog is open.
- A friend who is on the website, in the app, or offline no longer shows an old
  world and access pill in the friends list.
- VRChat friends who are traveling between worlds no longer show up as being in a
  public world called "traveling" or "private".
- A friend you just added on VRChat now shows their real status and world instead
  of always appearing as "on the website".
- A VRChat friend who changed status while the list was loading no longer appears
  twice, and the friend list no longer drops someone because of it.
- A few private ChilloutVR rooms, or a short Wi-Fi drop on VRChat, no longer stop
  the friend list from loading for a minute afterwards.
- Unlinking or editing a linked profile no longer fails with "review expired"
  just because the friend changed their name.
- A failed join from a friend's side panel keeps its message on screen even after
  the friend stops being joinable.
- A refused Explore room join now says why (for example, joining is switched off
  in Settings) instead of always suggesting a refresh.
- The connection indicator in the top bar now changes shape as well as color
  (dot, ring, square), and the "2 locations" button names both access types in
  its tooltip, so neither relies on color alone.
- If ChilloutVR sends an unreadable friend list when VRX connects, VRX now
  reconnects (at most twice) to get a fresh one instead of showing every
  ChilloutVR friend as offline.
- After a reconnect, a ChilloutVR friend whose entry in the presence update is
  garbled stays online instead of dropping to offline.
- An avatar that failed to load (for example during a brief network hiccup)
  now tries again while it stays on screen, instead of keeping the placeholder
  until the list is reopened.
- When one platform's friends fail to load or refresh, the Friends list now says
  so (for example "ChilloutVR friends could not refresh") and offers a Retry for
  just that platform, instead of silently showing a partial or outdated list.
- When one VRChat request comes back as signed out, VRX now checks your sign-in
  before acting like you switched accounts. It no longer asks VRChat for the
  friend list again right away, and if your sign-in turns out to be fine, a note
  you were still typing is kept.
- ChilloutVR no longer signs you out when it refuses one thing you don't have
  access to (such as a private instance). VRX now checks your sign-in first and
  only signs you out if ChilloutVR rejects that too. A few of those refusals in a
  row also no longer pause all ChilloutVR requests for a minute.
- Signing out of ChilloutVR now stays signed out. Before, if you had allowed
  session import, the next launch quietly signed you back in with the game's
  or CVRX's session, which could be a different account.
- If the system keychain is locked when VRX starts, VRX no longer replaces your
  saved ChilloutVR sign-in with an imported one. Your saved sign-in works again
  the next time VRX starts with the keychain unlocked.

### Security

- The app window's content security policy no longer allows inline styles, so
  injected style markup can't take effect.
- When VRChat asks you to re-enter your two-factor code, VRX now stops all
  account activity in the background (friend updates, image requests) until the
  code is verified, instead of only blocking the window.

## [1.0.0-beta.1] - 2026-10-12

### Added

- Settings → Behavior has an Open logs folder button for bug reports. The log no
  longer records its own full file path, which included the OS account name.
- Japanese systems now get Japanese text in the ChilloutVR session-import prompt,
  window recovery dialogs, desktop friend notifications and the tray menu.

### Changed

- Updated the Electron runtime to 44.5.1.

### Fixed

- Only VRX's own window can talk to the app's background process; other local
  files opened in an installed build are refused.
- Updater check, download and install failures now show a message in Settings
  instead of failing silently. The window also declares its language for screen
  readers.
- A settings change still takes effect (for example, notifications) when the
  settings file can't be read, instead of the app keeping the old behavior.
- Reconnect roster freshness: a newer VRChat follow-up roster now supersedes older live deltas, while partial results and events received after that read retain their correct order. This also covers older native IPC pushes delivered after the roster response. Partial rosters preserve earlier freshness for friends and absences they did not refresh, so delayed updates are not lost.

- Stop flashing a "Settings have unsaved changes" banner on every settings change.
  The notice now appears only if a save is still pending after about two seconds
  (failed saves still show immediately with Retry), and only once, app-wide.

- Reduce time spent validating large linked-profile lists.

- Show roster failures when the other platform is signed out, and restrict Friends
  refresh to enabled platforms so recovery does not bypass the sign-in gate.

- Preserve loaded preferences when settings normalization cannot be saved, and retain
  the unsaved snapshot for retry instead of replacing choices with defaults.
- Retry failed account-history writes without publishing uncommitted account entries.
- Keep newer live friend updates when an older VRChat roster response finishes,
  including cancelled/replaced queries, without publishing an intermediate stale roster.
- Treat missing VRChat presence buckets as unavailable data instead of marking
  every friend offline.

- Avoid a duplicate VRChat presence-bucket request immediately after successful
  session validation when fresh, account-bound bucket data is already available.
- Stable installations no longer opt into prerelease updates; beta and rc builds
  retain their existing updater channel behavior.
- Built local previews can use IPC from their exact renderer entry without a
  development server.
- Release tags select stable, beta, or rc metadata and artifact validation;
  generated coverage and test reports are excluded from application packages.
- Require explicit, remembered consent before discovering or importing external
  ChilloutVR sessions. Add a revocable Accounts preference and preserve direct
  sign-in and valid existing VRX sessions.
- Mask Ask Me/DND world names in desktop friend alerts, including cached world
  metadata, while preserving online alerts and default-off notification settings.
- Explain OS-backed session encryption and the weaker per-installation local
  encryption fallback in sign-in copy and the user documentation.
- Preserve newly typed VRX names when an earlier platform-name reset completes.
- Match Greek Sigma consistently in friend search and preserve original Hangul
  spelling when highlighting decomposed matches.
- Offer an explicit local-read retry when linked profiles cannot load or reload.
- Keep actionable join failures readable until another attempt or account boundary;
  friend rows wrap feedback below their controls without covering Join.

- Keep failed settings saves visibly unsaved with explicit retry and retain the latest pending snapshot for another disk flush (VRX-271).
- Commit account notes to memory only after storage succeeds, preventing rejected edits from leaking into later reads or unrelated writes.
- Keep healthy platform sessions usable while the other starts, and expose failed initial auth checks with retry instead of a signed-out form.
- Recover healthy tabs after a panel failure and prevent duplicate renderer recovery dialogs.

## [0.23.0] - 2026-09-24

### Fixed

- Keep the platform filter in the same position across social tabs. Move the
  Dashboard’s compact Settings shortcut below its content. (VRX-285)

### Added

- A quiet circular question-mark button beside the Hot Instances selector
  explains how instances qualify and what the threshold controls. (VRX-285)

## [0.22.0] - 2026-09-23

### Added

- Dashboard settings with independent Popular now and Hot Instances controls and a Dashboard shortcut. Hot Instances off hides its Dashboard content and suppresses its alerts while retaining the saved notification preference and threshold.

### Changed

- Settings uses compact individual cards and labeled On/Off glass controls. Hot Instances and Joining expand their dependent settings with smooth height changes, keyboard-safe collapse, and reduced-motion support. Existing preferences and Explore remain available.

- Remove the unfinished Activity and Groups tabs from navigation. Dashboard,
  Friends, Explore, and Settings remain available; the removed concepts are
  deferred for a future design decision. (VRX-281)

### Fixed

- Sign-in can stay remembered when an OS credential wallet is disabled or
  unavailable. VRX prefers OS protection and otherwise encrypts the session with
  a local installation key automatically. Local protection is weaker: copying
  both the key and session files allows session recovery. Existing OS-protected
  sessions and logout remain supported. (VRX-282)

- Restore VRChat profile pictures from the current friend and live-event image
  fields. Recognized full-size file URLs use thumbnails; older responses keep
  their existing image fallback order. (VRX-283)

## [0.21.0] - 2026-09-17

### Added

- Explore public worlds in VRChat and ChilloutVR from the sidebar or Dashboard.
  The mixed grid shares cached results, keeps the platform filter and 2/4/6
  world choice between launches, and opens room details without covering the
  sidebar. Refreshes have bounded work and keep the last good results when a
  platform is unavailable. Room Join uses the existing confirmation, mode and
  permission settings; stale or unavailable targets cannot launch. Manual room
  refresh renews expired references without dismissing the selected world. (VRX-270)

- Manually link a friend's VRChat and ChilloutVR identities from the friend
  drawer. Combined profiles support a custom name, preferred platform, optional
  merged picture and a shared private note separate from both account notes.
  Replacement and unlink confirmations show the exact affected pairs and shared
  notes before requiring acknowledgement. Links stay local and account-scoped.
  Unsaved shared-note drafts block destructive changes until resolved; automatic
  names retain the latest verified preferred-account name for unavailable states.
  Saved links remain readable if that automatic name refresh cannot be written.
  Replacement disables when its retained account is unavailable, and unnamed
  account drawers keep a localized accessible name.
  (VRX-143)
- Linked roster rows show both visible worlds and offer a destination chooser
  before the existing Join flow. Live presence changes keep an interacted row
  in place for up to five seconds while unsafe destinations disable immediately.
  Drawer world images use single or diagonal platform outlines; rule context
  remains in the Join flow and trust information sits quietly below Notes.
  Destination labels and failed-join feedback follow the selected account.
  Account changes discard stale join feedback, including one-click joins.
  Temporary connection errors preserve linked rows, open profiles and people counts
  while the account session remains valid.
  (VRX-143)

### Changed

- Rebuilt the contributor design guide with real component examples, local
  sample data, and dark/light comparisons. The synchronized agent design
  contract points to production components and tokens. (VRX-273)

- Updated the Electron runtime to 44.3.0. Upstream now requires macOS 13 or later
  and provides only 64-bit x64 and arm64 binaries.

### Fixed

- Explore artwork waits for platform reactivation when returning to the app, preventing a temporary inactive state from permanently hiding images (VRX-278).

- Dashboard Popular now and Explore show one “Worlds loading…” message while
  any selected platform initially loads, keeping available cards visible and
  routine background refresh quiet. (VRX-277)

- Information cards and panels keep their own colors over the aurora in both
  themes. Platform tints, neutral highlights and decorative glass remain. (VRX-276)
- Visible Explore and Dashboard artwork can recover after a temporary image
  admission delay, within the existing request limits. Hidden or replaced
  selections stop recovery; unavailable artwork keeps its placeholder. (VRX-275)

- Dashboard Popular now headings use the same subdued color and normal weight
  as Hot Instances in both themes. (VRX-272)
- Explore and Dashboard world cards fill equal columns, use a shared People
  count, and stay quiet during routine background refreshes. Explore has one
  page heading. (VRX-272)
- Room sheets use readable frosted glass and keep Close visible while scrolling.
  Restored the compiled glass blur used by Friends drawers and other glass
  panels in Electron 44. (VRX-272)

- Brief socket connections no longer reset reconnect backoff. Rejected upgrades
  honor server cooldowns across the affected platform's API traffic. (VRX-218)

- Concurrent friend refreshes and CVR name warming share one request per session.
  Reconnect and roster-event bursts coalesce into one follow-up refresh. (VRX-218)

- Friend refreshes and background metadata stop when the platform rate-limits
  them. Partial refreshes retain omitted cached friends, and repeated refresh
  triggers cannot bypass the cooldown. Queued and active batches stop launching
  further work even when another request's 429 supplies an immediate retry time. (VRX-218)

- Logout, account switching and newer login attempts cancel obsolete queued
  requests. Images retain their original account lease, and stale responses
  cannot repopulate the replacement session's cache. (VRX-218)

- API-backed images and normal API requests now share each platform's pacing
  and cooldown. A rate-limit response holds affected API traffic across both
  paths, and CDN images respect their own host cooldowns. Other platforms stay
  independent. (VRX-218)

- Linked friends retain a neutral Private instance pill when their in-game
  location is unavailable, without enabling Join. Known non-joinable instances
  retain their existing labels. The initial Identities dialog now says Close
  instead of Done. (VRX-143)

## [0.19.2] - 2026-09-04

### Fixed

- Update failures now show fixed, localized retry guidance instead of raw updater exceptions. The renderer receives only check/network, download/write, or staged-install categories, while third-party updater payloads are discarded. On macOS, Restart stays disabled until the current native Squirrel stage is proven ready; stale signals cannot mark a retry ready, and an unconfirmed stage returns to retry after five minutes. (VRX-268)
- Private-note saves no longer fail silently. If a save is rejected, the friend drawer keeps the newest draft visible, explains that it remains only on this device and will be lost if VRX closes, and offers an explicit Retry. Until the note bridge supplies a current save revision, the editor stays read-only instead of accepting text it cannot save; a failed initial load explains the problem and offers its own Retry. (VRX-269)

- VRX no longer reports a successful VRChat or ChilloutVR sign-in until it has
  saved the encrypted session. This fixes Linux sessions that worked until quit
  when the OS credential store was unavailable. If secure storage fails, VRX
  clears the new session and explains how to unlock or configure the OS
  credential store before retrying. A completed VRChat 2FA attempt that cannot
  be saved now clears its one-time code and returns to full sign-in. Concurrent
  session checks and sign-ins can no longer replace, cancel, or misidentify the
  newer account; the latest requested VRChat sign-in owns persistence even if
  an earlier request was already waiting on its response, and a rejected latest
  sign-in cannot leave that earlier account stored or active. A verified VRChat
  2FA result also now requires a validated
  account owner before it can persist; an unavailable owner removes the
  tentative and prior stored session rather than allowing an unowned restart.
  Validated restored VRChat and ChilloutVR sessions likewise stay disconnected
  unless their owner binding can be saved. Credential replacement and removal
  now write a non-secret invalidation marker first, preventing an older account
  from returning after restart even if later cleanup deletion fails. Starting a
  replacement VRChat sign-in that reaches 2FA also revokes the prior stored
  account before showing the code prompt, so quitting mid-switch cannot revive
  that account; a failed revocation ends the attempt safely. Once a fresh
  VRChat session is durably saved, ordinary status refreshes validate it without
  rewriting the same credential, so a later transient secure-store outage does
  not erase an established sign-in.
  Restored VRChat cookies stay quarantined from avatar, authenticated REST, and
  live pipeline consumers until their validated owner backfill is durably
  saved; waiting live subscriptions start only after that succeeds. Restored
  ChilloutVR sessions likewise cannot reach friends, instance details, or the
  live pipeline until ACCESS_KEY validation and durable owner binding succeed.
  Tentative
  VRChat cookies also remain unavailable to status, roster,
  self-invite, background metadata, and avatar calls until owner validation and
  encrypted persistence settle. Old roster pages and queued metadata work also
  stop at an account boundary instead of continuing with the newer durable
  account's cookie, and cached world/group metadata is cleared and write-fenced
  so access-controlled details cannot carry between accounts. Late metadata
  completions also cannot erase a replacement account's in-flight marker or
  overwrite a newer same-world cache result. A 2FA prompt is
  rejected if its direct-login
  response did not issue the replacement cookie needed to verify that account.
  Terminal failures clear submitted passwords and codes and synchronously settle
  local auth state, including a malformed response after VRChat replaces its
  session cookie, so remounting a login tab or account card cannot revive a
  stale code prompt, and the retry explanation remains visible while that state
  settles. If a restored VRChat session starts requiring 2FA while the
  ChilloutVR tab is selected, VRX brings the VRChat code prompt forward only
  after any non-terminal active submit; a terminal ChilloutVR failure keeps its
  error visible and leaves the prompt pending until a later non-terminal retry
  settles. Re-selecting ChilloutVR cannot dismiss that error or release the
  pending prompt. (VRX-34)

## [0.19.1] - 2026-08-27

### Fixed

- ChilloutVR Members Only and Offline Instance rule-context pills now show **Private space**. Every recognized platform-valid instance type with successfully read openness now resolves to Public or Private; group membership and join settings do not affect the result. The `opennessUnknown` integrity flag overrides the type mapping, so **Unknown** remains only for degraded, unexpected, impossible, or conflicting data. (VRX-245)
- Windows prerelease packaging now recognizes platform-native ASAR paths when verifying bundled fonts, so a valid font-provenance check no longer stops installer creation. (VRX-32)

## [0.19.0] - 2026-08-25

### Added

- VRX can reuse an existing ChilloutVR session from the game's auto-login profile or CVRX's credential store. It reads those files only when VRX has no usable stored CVR session, rejects malformed, unsafe, or ambiguous credentials and unsafe Electron path roots, encrypts the selected username and access key before use, and validates the key through the existing one-shot CVR re-authentication path before the live socket can use it. Missing sources still fall through to direct sign-in. (VRX-56)
- Linux packages now carry launcher search metadata, a stable desktop identity, and the VRX icon explicitly. AppImage filenames include the architecture, and electron-builder generates their update metadata for electron-updater 2.16 or newer. (VRX-101)
- Settings → Behavior now includes an **Allow joining friends** switch. It defaults to ON; turning it off makes the main process reject every Join action before resolving a friend or constructing a launch URL, while VRChat self-invites and ordinary web links remain available. (VRX-39)
- The friends list now renders only the visible row window, stays responsive with large rosters, and supports Up/Down arrow navigation through one roving friend-details opener. Section headers remain sticky, virtual rows announce their logical list position, only visible section and Join buttons enter the Tab order, focus follows the sticky header when a focused section scrolls away, and the list keeps its scroll position when live friend data refreshes. (VRX-63)

### Changed

- Join confirmations, friend details, and hot-instance details now show moderation context separately from instance access: Rose **Public space**, Ice **Private space**, or neutral **Unknown**. Join confirmation's More-info text explains that public and private spaces use different moderation approaches without behavior examples. Hot-instance details fall back to **Unknown** if member data disagrees, instead of letting friend arrival order choose the moderation context. (VRX-245)
- VRX now bundles Latin and supported-symbol coverage for its Inter UI face and VT323 accent face as local WOFF2 files. Japanese and other unsupported scripts still use the operating system's fallback fonts. The standalone design references now use the bundled files instead of Google Fonts. (VRX-32)

### Hardening

- Renderer-created windows and off-origin frame navigations remain blocked and now log only their scheme and host. Dropping local files or HTML into VRX can no longer replace the app document. (VRX-30)

### Fixed

- Direct sign-in now rejects control characters before a request is made, while retaining valid Unicode input exactly as entered. VRChat and ChilloutVR also reject non-printable platform-issued session values before they can be used in headers or saved. (VRX-38)
- ChilloutVR world and group details no longer blink away when their five-minute background cache refreshes. (VRX-265)

## [0.18.1] - 2026-08-14

### Fixed

- Friends-list, drawer, dashboard-card, hot-instance-sheet, and dialog pills now say "Unknown" instead of asserting "Invite" when ChilloutVR reports a privacy value VRX can't read. (VRX-244)

## [0.18.0] - 2026-08-13

### Added

- ChilloutVR group instances now show the hosting group's name and image in the hot-instance sheet — same card as VRChat. (VRX-263)

### Removed

- The one-time `CVR-GROUP-PROBE` diagnostic log line — its question is answered (ChilloutVR's instance details carry the hosting group), so the probe is retired. (VRX-262/VRX-263)

## [0.17.1] - 2026-08-13

### Changed

- Internal diagnostic: when a ChilloutVR group-type instance is resolved, VRX logs a one-time `CVR-GROUP-PROBE` line containing only the response's field NAMES (never values) — one live capture settles whether CVR's API identifies the hosting group, which decides if the group card can ever work on CVR. (VRX-262)

## [0.17.0] - 2026-08-12

### Added

- Group instances now show their real group name and icon in the hot-instance sheet. VRChat group metadata is resolved in the background through a bounded TTL cache and patched live as friends move between group instances; the parser extracts `groupId` from `~group(grp_x)` and leaves `groupName`/`groupImageUrl` for enrichment. CVR continues to report no group identity explicitly. (VRX-260)

### Fixed

- The hot-instance sheet's platform stripe now stays inside the panel's rounded corners instead of spanning the window. (vrx-259)

### Changed

- The hot-instance sheet no longer covers the sidebar, gives the world banner more room, carries the instance-type and platform pills on the banner, and moves the openness note next to the friends list. (vrx-259)

## [0.16.0] - 2026-08-11

### Added

- Click anywhere on a hot-instance card to open its detail sheet — world banner, every friend in the instance, instance ID, group, a Join button, and a quiet openness line. (VRX-250)
- The friend panel now shows the current world's image, the instance ID, and a quiet openness line for friends in visible instances — hidden locations stay hidden. (VRX-251)

### Changed

- The sidebar update button now sits on the footer's grid — its top and bottom edges align with the VRX wordmark and version lines instead of floating between them (owner ruling from the 0.15.1 update test). (VRX-255)

### Fixed

- The friends list no longer regresses to 'Unknown World' right after launch — world names already on screen survive the first refresh while the resolver warms up. (VRX-258)

- A crash inside one live-event consumer no longer stops the event from reaching the UI — each consumer is isolated and the renderer broadcast always runs. (VRX-248)
- Friends moving to a world VRX has already seen no longer flash "Unknown World" until a manual refresh — live events now carry the cached world name, and unknown worlds are fetched immediately through the normal rate-limited lane. (VRX-254)
- Reconciling the VRChat friends list no longer re-fetches a world that failed within the last 60 seconds; the negative-cache window is now respected during roster refreshes. (VRX-254)

## [0.15.1] - 2026-08-08

### Fixed

- The friends cache's 24-hour limit now measures the age of the roster data itself, not the last time the file was written — a days-old roster can no longer restore as fresh just because an unrelated event re-saved the cache. (VRX-253)

## [0.15.0] - 2026-08-08

### Added

- **Consent-based auto-updates (VRX-113).** VRX now surfaces update state in Settings → Behavior and the sidebar footer instead of downloading silently. A new `Automatic updates` toggle defaults to OFF (settings v7). When toggled ON, VRX will auto-download available updates; a consented download applies when VRX next closes, and **Restart to update** applies it immediately. Nothing downloads or installs without your download consent. The sidebar footer shows a collapsed update button that expands on hover/focus; state (update available, downloading, ready to install) is carried by glyph + label, with neutral control styling.
- **Friends now appear immediately from the last successful cache when VRX launches.** The cache is validated before use and rechecked in the background; a signed-out or 2FA-blocked platform is cleared instead of painting stale presence, and switching one platform's account no longer blanks or deletes the other platform's roster, and a temporary outage or rate-limit during the background recheck leaves the last good roster cached for the next launch. (VRX-155)

### Fixed

- A platform the user never signed into no longer gets a fabricated empty friends roster written to disk just because auth settled while another platform was loading. (VRX-155)
- Logging out now persists the emptied roster synchronously, so quitting right after disconnect no longer restores the previous account's friends on the next launch. (VRX-155)
- Transient update-check failures and post-download install failures no longer replace an existing update-available state with a generic error; the update stays visible with a sanitized error note, and absolute filesystem paths are stripped from the message. (VRX-113)

### Changed

- **The sidebar's active-item indicator now echoes the global platform filter.** When the filter is set to VRChat or ChilloutVR, the left spine turns solid platform blue or orange; "All" keeps the existing blue→orange gradient. Position still means "active page" — color is a reinforcing cue, not the sole signal. (VRX-172)

## [0.14.0] - 2026-08-03

### Hardening

- Added regression guards for external-window URL allowlisting and hardcoded local paths in source. (VRX-33, VRX-99)

### Changed

- **Renderer-to-main IPC is now bounded per action.** Every project-owned request channel has a fixed, process-lifetime sliding-window ceiling (including capacity for three full 200-friend avatar paints), while a runaway renderer loop is contained without log storms. Expected action denials stay structured and background query failures preserve cached data. Budgets do not reset on renderer reload, denials do not carry `retryAfterMs`, and repeated dual-platform retry/reconnect cycles can exhaust the current `get-friends` ceiling; those sizing/recovery changes are deferred. (VRX-28)
- **Join confirmation dialog polish (VRX-245).** The dialog is now heavier frosted glass so the busy background behind it reads as a soft glow instead of garbled text. The platform stripe at the top is clipped cleanly into the panel's corner radius. The openness line is quieter (no tier color, dim text) and uses an open/closed vocabulary axis, while the instance type itself appears as the familiar colored pill under the platform pill. Group instances still get their accurate detail inside the "More info" expander.
- **Socket handshake construction is now directly unit-tested.** The already-bounded VRChat and ChilloutVR opening handshakes were extracted into dedicated socket factories without changing their approximately 15-second network timeout behavior.

### Fixed

- **A partial friend sync no longer removes friends it did not receive.** If VRChat loses a page or either platform skips a malformed record, VRX keeps previously known friends and still applies the valid entries it received. A slower, older complete sync cannot remove friends fenced as stale by a newer partial reconnect sync.
- **Live VRChat profile updates are no longer lost while the first friend list is loading.** A status or display-name change received after loading starts is merged into the REST profile when it arrives, without displacing a newer live location, trusting location fields from the profile event, or making a pre-reconnect location fresh.
- **A temporary VRChat presence-probe failure no longer makes every friend look offline.** VRX keeps the last known roster and presence until a reliable snapshot arrives.
- **Join confirmation now stays live with the friend's current instance (VRX-239 / VRX-241).** If a friend's instance changes while the dialog is open, VRX shows a drift notice and asks you to review the new target instead of launching the old one. The renderer and main process compare the expected instance identity before any launch, so the dialog never describes one instance and launches another.
- **Join confirmation focus no longer jumps when the friend's target changes mid-flight.** A `target-changed` response from main used to reset focus to the Cancel button while the user was reading the drift notice; focus now stays where the user put it. The focus trap also excludes disabled, hidden, and `aria-disabled` controls and anchors on the dialog panel during an in-flight launch so focus can never escape to the background. (VRX-239 / VRX-241)
- **Cache updates arriving during the join-instance IPC can no longer strand the dialog.** When main returns `target-changed`, the renderer immediately re-reads the cache; if it already contains a healthy, different target, the dialog enters Review right away instead of waiting for a further update that may never come. (VRX-239 / VRX-241)
- **Identity boundary, auth-invalidated, and unmount now clear the dialog even mid-launch.** A session/invalidation generation fences in-flight completions so a late `target-changed` response after the boundary cannot reconstruct the previous account's pending dialog state. (VRX-239 / VRX-241)
- **Unhealthy query state now wins over drift.** A failed background query that retained stale friend data used to let both an unavailable notice and a drift notice render, exposing Review in a non-joinable state; state precedence is now exclusive, and acknowledgment also requires a healthy query. (VRX-239 / VRX-241)
- **Non-joinable friends (Ask Me / Do Not Disturb / offline) cannot open the confirmation gate anymore — they show an honest "not joinable" blip at the click site instead.** (VRX-239 / VRX-241)
- **IPC throttling and settings persistence are hardened at their process boundaries.** Sender trust is checked before any rate-limit state changes. electron-log now uses its main-only surface, electron-store's unused renderer bootstrap listener is removed during central IPC wiring, and a literal registration audit pins the remaining 15 invoke channels plus `renderer-hydrated`. The preload converts Electron's wrapped invoke rejection into `Error('rate_limited')`; queries stop retrying that normalized denial, while settings startup recognizes it and makes two fixed 250ms/500ms retries (which may still expire before the process-lifetime budget recovers). Settings snapshots now reach main immediately, where disk writes coalesce for 250ms and flush synchronously on `before-quit`. Join limits explain “Too many attempts — try again shortly” instead of showing the generic failure. (VRX-28)
- **The window can no longer be resized smaller than it works at.** VRX had no minimum window size, so shrinking it could squeeze Settings' tallest page below its content height and force it to scroll — breaking the "control surfaces never scroll" rule. The window now refuses to shrink below its own shipped default (900×670), clamped to the display's work area so small or DPI-scaled screens keep a fully visible, resizable window. (VRX-243)

## [0.13.0] - 2026-08-02

### Added

- **A formatting gate.** `npm run format:check` (Prettier, no auto-fix) now runs in CI alongside lint and type-check, so a formatting regression in source or locale files fails the build instead of slipping through silently. (VRX-236)
- **Join straight from a hot-instance card.** When several friends are in the same instance, the instance pill on that Dashboard card is now a Join button — same confirmation dialog as every other Join in the app. If nobody there is joinable, the card stays read-only. (VRX-237)
- **VRX now asks before it launches a game.** Clicking Join opens a confirmation that names the instance type, says in plain words whether strangers can get in ("Effectively public — people you don't know can get in"), shows which of your friends are already there, and — on ChilloutVR — lets you pick VR or desktop for that launch. VRChat picks its own mode from its launch settings, and the dialog says so rather than offering a switch that does nothing. Group instances describe group access accurately instead of borrowing friends-and-invites wording. Prefer the old one-click behavior? The dialog's "Don't ask again" footnote turns it off, and Settings → Behavior turns it back on (along with a Join in: Always ask / VR / Desktop preference). (VRX-210)

### Changed

- **Settings has a Behavior category now.** The old "Dashboard" settings page is renamed **Behavior**, and it now groups everything about how VRX acts: the hot-instance threshold, "Friend details open from", "Friends background re-sync", and the join preferences (Confirm before joining / Join in) that were temporarily parked there. Appearance keeps Theme, Background glow, and Instance labels. All settings keep their saved values. (VRX-231)

### Fixed

- **Unknown ChilloutVR privacy is no longer mislabeled private.** If CVR sends a privacy value VRX does not recognize, the join confirmation now says "Openness unknown — treat it as public." and its headline stays neutral ("Join this instance?") instead of naming the type the parser safely degraded to. Recognized Invite instances keep their existing effectively-private wording. (VRX-240)
- **Hot instances no longer claim friends are together when they aren't.** The Dashboard used to call a world "hot" when enough friends were anywhere in that world — so two friends in _different_ instances of the same world looked like they were hanging out together when they couldn't even see each other. Now a card (and the "friends gathering" notification) only appears when friends are in the exact same instance, and the wording says exactly that. (VRX-237)
- **Friends who hide their location stay hidden from hot instances too.** If a friend sets Ask Me or Do Not Disturb, they no longer count toward a hot instance and never appear on its card or notification — their location stays as private there as the friends list already kept it. (VRX-237)
- **Launching VRX twice no longer opens a second copy of the app.** Starting VRX while it's already running now brings the existing window to the front instead — including restoring it from the tray or from minimized. Duplicate copies used to stack without limit, each one opening its own connections to VRChat and ChilloutVR behind the scenes. (VRX-230)

## [0.12.0] - 2026-07-29

### Added

- **ChilloutVR players can finally sign in.** The sign-in screen now has two tabs — VRChat and ChilloutVR — sharing one form, so a CVR-only player is no longer locked out of the app entirely. The card retints to match the platform you pick, and switching tabs always gives you a fresh form (your password never carries across, and password managers keep the two accounts separate). (VRX-217)
- **Open a friend's card by clicking anywhere on their row.** The details panel now opens from the whole friend card, not just the profile picture — and clicking a different friend's card switches the panel in place. The Join button always wins over opening. Prefer the old behavior? Settings → Appearance → "Open details with: Profile picture only". (VRX-228)
- **The status dot in the top bar is real now.** Green means every signed-in platform's live connection is up, amber means reconnecting, red means one is down — it used to be decoration that always pulsed green. Join failures caused by a not-yet-ready live connection also say so now, instead of a generic "Join failed". (VRX-223)
- **A proper "Connecting…" screen on launch** instead of a blank window while the app checks your sessions on a slow network. (VRX-223)

### Changed

- **Joining two different friends back-to-back works now** — the 3-second join cooldown is per-friend instead of app-wide, and if you do hit it, the message says so. (VRX-223)
- **Politer to the platforms' servers** (account-safety hardening): rate-limit waits can no longer be skipped by a rare retry timing race; profile-picture fetches to VRChat's API host are paced like every other API call; background refreshes are slightly randomized so many copies of VRX don't sync up. None of this changes what you see — it protects your account. (VRX-218)
- **About 150 lines of dead code removed** and internal simplification of the sign-in forms and the friend-note editor — same behavior, much less machinery. (VRX-221)

## [0.11.1] - 2026-07-28

### Fixed

- **Email-code sign-in works now.** If your VRChat account gets its 2FA codes by email, sign-in always failed at the code step — the app was sending your code to VRChat's recovery-code endpoint instead of the email-code one, so a correct code was always rejected. Authenticator-app codes were never affected. (VRX-229 — thanks to our first external tester for catching it.)

## [0.11.0] - 2026-07-27

### Added

- **The friend card is properly frosted now.** The pop-out friend card used to be so transparent that the list behind it read straight through the panel — text on text. It now has a real frosted-glass backing (both themes): what's behind reads as a soft glow, never as words. (VRX-226)

### Changed

- **Your friends appear instantly when the app opens.** The friend list used to wait for every world name to be looked up — up to 40+ seconds staring at "Loading friends" on a big list. Rows now appear immediately and world names fill in quietly, one per second, as lookups complete. Joining works during that window too. (VRX-214)
- **Signing in and joining no longer wait in line behind background work.** Actions you trigger — sign-in, 2FA, self-invite — now take the very next request slot instead of queueing behind background lookups (which could stall them ~40 seconds with zero feedback). The gentle 1-request-per-second pace the platforms expect is fully unchanged. (VRX-216)

### Fixed

- **The release pipeline can no longer publish an empty release.** The v0.10.0 cut published a release with zero installers while the real files sat on a hidden draft (recovered by hand). The pipeline now has exactly one release creator, publishes by ID, verifies every expected installer by name before going live, and fails loudly instead of shipping anything partial. Publishing is once-per-tag by design now. (VRX-224)

## [0.10.1] - 2026-07-23

### Changed

- **Faster and lighter under the hood** (from the full codebase review): the friends list no longer redoes its filtering and grouping work on every little update — typing in search and live presence changes feel snappier on big friend lists; presence bookkeeping got a faster lookup path; and the app stops making a hidden sign-in status check every time you flip between tabs.
- **The app now tells VRChat and ChilloutVR which version it really is.** It was introducing itself as version 0.1.0 forever; now the version in every request always matches the release, so platform operators can attribute our traffic correctly. A test makes sure it can never drift again.
- **A dead network connection now gives up in seconds, not minutes.** If the live-updates connection hangs while connecting (strict firewalls, captive portals), the app now cuts it off after ~15 seconds and retries on its normal schedule, instead of waiting out a minutes-long system timeout with presence frozen.

### Fixed

- **An expired ChilloutVR sign-in no longer hides behind "instance is private".** If your CVR access key expires, the app used to keep showing the account as connected while quietly failing — now the Accounts card flips to reconnect right away, exactly like VRChat does. (VRX-215)
- **Favouriting a friend will stick.** Groundwork for the upcoming favourites feature: live presence updates used to silently reset per-friend local data (favourites, groups, cross-platform links) every time that friend moved worlds — fixed before the feature ships, so it can never be bitten by it.

- **The friend details card now floats over the list on the right, where it was always meant to be.** In 0.10.0 it wrongly rendered inline at the very bottom of the friends list, yanked your scroll position down to it when opened, and left an empty card ghost at the list's end — a CSS conflict between the glass material and the panel's positioning that only showed up in the real app. The list no longer moves at all when you open or close the card. (VRX-225)

### Changed

- **The friend card opens from the profile picture now, not the whole row** — clicking a friend's avatar opens their card; clicking anywhere else on the row does nothing (the Join pill still joins). No more accidental card-opens from stray clicks. Keyboard users: Tab to the avatar and press Enter/Space, same as before.
- **The list stays alive while the card is open.** The background dimming is much lighter, and you can still scroll, hover, and use the list behind the card — clicking another friend's picture switches the card to them in place. Close it with ✕, Esc, or a click anywhere else. (VRX-225)

## [0.10.0] - 2026-07-22

### Added

- **You can now set how often the friends list does its full re-sync.** Settings → General → Re-sync cadence: every 5 minutes (default), 10, 30, or manual-only. Real-time updates still arrive instantly over the live connection — this only controls the background safety-net that catches anything missed while disconnected. Manual-only also stays quiet after leaving and returning to a social view. (VRX-77)

- **Private notes on friends.** The friend drawer's Notes section is live: write up to 500 characters about any friend (with a live counter) and it saves automatically when you click away. Notes are private to you, stored per account, and keyed to the friend's ID — they survive display-name changes and app restarts. (VRX-72)

- **The background glow is now yours to set.** Settings → Appearance → Background glow: Muted (the old quieter look), Standard (the new default — the corner auroras reach further across the window), or Vivid (bigger, brighter, with extra organic wisps of color). Applies instantly, works in both themes, and your choice is remembered. (VRX-211)

- **Click a friend to open their details drawer.** A glass panel slides in from the right with the friend's avatar, name, and platform; their status spelled out in words ("Join Me — Open to joins, hop in freely", "Ask Me — Ask before joining", …); where they are (world + instance type, "Hidden" when their status hides it); their VRChat trust rank when known; and a Join button when they're actually joinable. Fully keyboard-accessible: Enter/Space on a row opens it, Esc or clicking outside closes it, and focus returns to the row. (VRX-69)

### Changed

- Sign-in failures now show one consistent message ("Sign-in failed. Check your details and connection, then try again.") instead of hinting at what specifically went wrong — deliberately generic so a failed attempt reveals nothing about the account. The 2FA step still knows when to re-prompt. (VRX-36)

- Cleaner status dots: the little icon inside the avatar's corner status badge is gone — the badge is now a simple colored dot. The status in words now lives in the friend drawer, so the meaning is still never carried by color alone. (VRX-69)

### Fixed

- No more wrong-look flash at startup: if you saved the Light theme or a different background glow, the app now applies your choices before showing anything, instead of flashing the dark/default look for a moment while your settings load. (VRX-212)
- An offline friend can no longer show a live status color: the avatar ring now follows presence first, so a friend who went offline while VRX still remembered their last status ("Ask Me", "Join Me", …) correctly shows the gray offline ring with no badge. A friend browsing the VRChat website shows the teal Active ring the same way. (Pre-existing latent bug caught in the VRX-69 review round.)
- A failed self-invite no longer hides a logged-out session: if VRChat rejects the call because the session died, the app now flips to the reconnect state immediately instead of showing a generic "invite failed" while still claiming to be connected. (VRX-42)
- A VRChat API outage or schema drift now shows a "can't reach platform" state instead of the login screen or endless loading — a live session is no longer mistaken for a dead one just because its status reply couldn't be read. The app stays in the shell, the account card offers Retry and Sign out, and the friends list still tries to load (recovering by itself when the platform comes back). Works identically for ChilloutVR. (VRX-201)
- ChilloutVR friends now show their profile pictures — CVR's roster serves images from `files.chilloutvr.net`, which the avatar fetcher's host allowlist didn't include, so every CVR avatar was silently rejected. (VRX-62)
- VRChat friends with a profile picture set no longer show the default gray robot: the friend list now prefers the user's profile icon/picture over the avatar thumbnail. (VRX-62)

## [0.9.1] - 2026-07-13

### Added

- Added internal multi-account data groundwork: a durable account registry, account-scoped bounded social storage, and epoch guards that reject stale writes across identity changes. (VRX-24)
- Added ciphertext-bound credential-owner groundwork so main can prove offline which account owns the exact currently stored credential and treats overwritten or mismatched slots as unknown. (VRX-24)

### Fixed

- Credential ownership is now recorded only after the matching ciphertext write succeeds; failed VRChat, VRChat 2FA, and ChilloutVR saves leave the slot owner unknown instead of binding a new account to old ciphertext. Successful restores backfill ownership through the same write-gated path. (VRX-24)
- Relogging into a different account now clears the previous account's friends list immediately instead of briefly showing stale friends. (VRX-24)
- Hardened multi-account isolation: authenticated registry adoption is identity-and-epoch atomic, unsafe account ids are rejected consistently, future store formats remain read-only even with incompatible payloads, logged-out callers cannot enumerate account history, stale same-account writes are fenced, and unchanged auth polls no longer rewrite the registry. (VRX-24)

## [0.9.0] - 2026-07-12

### Added

- Internal identity groundwork now tracks each platform's authenticated account id in main for future favorites and multi-account work, with no UI or persistence changes yet. (VRX-24)
- **You can now join a friend directly from the Friends list.** A joinable friend's instance-type pill is a keyboard-accessible button that launches the correct game; if the join is denied, the pill briefly says it couldn't join and then restores its usual label. Private, offline, and otherwise unavailable locations remain non-interactive. (VRX-166)

### Fixed

- **A ChilloutVR friend who's online now shows the same green as a VRChat friend who's online.** Previously CVR friends got a slightly different (mintier) ring and a gamepad icon — an internal modeling difference leaking into the UI as an inconsistency. Statuses are now an ordered cross-platform "privacy tier" (Join Me < Online < Ask Me < Do Not Disturb), and a platform without statuses maps its plain online onto the Online tier. (VRX-207, VRX-208)
- **Friend profile pictures actually load now.** The avatar fetcher was rejecting exactly what the real services send: VRChat's image links need your login session and answer with a redirect (both now handled, with the session sent only to VRChat's own API host), and ChilloutVR's pictures live on a host that wasn't on the security allowlist (now added). Failures still fall back to the letter placeholder. (VRX-202)

### Changed

- **Notification toasts read better.** Headers are Title Case and name the event ("Friend Joined a World", "Friends Gathering"), with the specifics in the body ("Ross came online", "Ross joined Suburban Lakehouse 06"). (VRX-204)
- **All notifications now start switched off.** Fresh installs get no friend or hot-instance alerts until you enable them in Settings → Notifications — quiet by default, opt in to what you want. If you've already changed any switch, your choice is kept. (VRX-205)
- **The friends list now names each friend's platform.** The thin colored edge on each friend row grew into a small vertical "VRC" / "CVR" tab on the row's left end — readable even in black and white, so you can tell platforms apart without relying on color (colorblind-safe). Owner-designed in a live mock round. (VRX-206)

## [0.8.0] - 2026-07-11

### Added

- **Both accounts now work the same way.** Settings → Accounts shows a card for VRChat and ChilloutVR, including a real Disconnect button; VRChat keeps its 2FA step. You now stay in VRX while either account is connected — the full login screen appears only when neither is connected. (VRX-191)
- **A platform filter now tells you how to connect.** If you select VRChat or ChilloutVR before that account is connected, Friends and Dashboard show a Connect action that takes you straight to Settings → Accounts instead of a generic load error. (VRX-192)
- **VRX can alert you when a world gets hot.** When enough friends gather in the same instance, you can receive a desktop notification and turn it on or off in Settings → Notifications. Clicking it opens Dashboard; notification toasts now also use the VRX app icon. (VRX-85, VRX-82)
- **Desktop notifications when friends come online or join a world.** "FriendName is now online" / "FriendName joined WorldName" — real transitions only (no spam when the app first connects or reconnects), mass-login bursts are rate-limited, and each alert type has its own switch on the new **Settings → Notifications** page (friend-offline alerts exist but start off — they're noisy). Clicking a notification brings VRX to the front. (VRX-84)
- **Real avatars in the friends list.** Friend profile pictures now load (both platforms) — lazily, only as rows scroll into view, cached for the session, with the letter placeholder staying in place while loading or if an image fails. (VRX-48)

### Fixed

- **A flaky network can no longer briefly block a correct login.** Background session checks that failed due to network hiccups could trip a safety breaker that then rejected a real login attempt for up to a minute. Automatic checks no longer count against that breaker. (VRX-189)

## [0.7.0] - 2026-07-10

### Added

- **You can now search your friends list.** A search box above the sections filters as you type (accent-insensitive — "Chloe" finds "Chloé"), highlights the matching part of each name, and clears instantly with the × or by emptying the box. Press `/` anywhere in the list to jump to it. While you're searching, collapsed sections open up so a match can never hide. (VRX-65)

- **The friends list is now grouped into In-Game / Online / Offline sections** with live counts in each header. Every section can be collapsed (Offline starts collapsed so the people you can actually join lead the list), the headers stay pinned while you scroll, and your collapse choices are remembered across restarts. (VRX-67)
- **ChilloutVR worlds now show their real name and group correctly on the Dashboard.** The app looks up each CVR instance's details, so hot-instance cards use the world's actual name (no more instance tags sneaking in) and friends in different instances of the same world finally merge into one card — matching how VRChat behaves. Also fetches the world image and player count for upcoming features. (VRX-59)

### Changed

- **The top bar's platform switch no longer shifts around.** It now sits anchored to the right edge next to the online counter — which reads "N online" (we dropped the word "friends" — it's assumed) and reserves fixed space so a growing number can't nudge anything. Same position on every view. (VRX-188)
- **The Dashboard hot-instance cards read better at every window size.** They now lay out **two to a row** and fill the width (instead of three cards squished together), collapse to a single column on a narrow window, and a lone hot instance stretches to fill the row. The world name is sized so the tails on letters like "y" and "g" are no longer clipped. (VRX-199)

### Fixed

- **The window and taskbar now read "VRX" instead of "Electron."** (VRX-199)
- **Custom instance tags in a world name are tucked away on the card face** (e.g. "Bono's Movie Night (#teehee)" shows as just "Bono's Movie Night"), the same as the plain instance numbers already were — the full name still shows on hover. (VRX-199)

## [0.6.0] - 2026-07-09

### Changed

- **The Dashboard's "hot instance" cards got a cleaner, more consistent redesign.** Each card now leads with the **world name** (bigger, up top), shows the **instance type** as the same pill you already see on the Friends tab (so they match everywhere), lists **who's actually there** by name (the first few, then "+N more") instead of a bare count, and tucks the platform into a quiet label in the corner — the card's color already tells you VRChat vs ChilloutVR. The old "C"/"V" box and the long instance-ID number on the card face are gone (the number moves to a details view later). Reads clearer at a glance. (VRX-198)

### Fixed

- **Neither account shows "Connected" after the session quietly expires.** If your ChilloutVR or VRChat session died while the app was open, Settings → Accounts kept saying you were connected — showing a stale friends list with no way to reconnect. Now the app notices the moment a request is rejected, drops the stale roster, and flips the account back to a sign-in prompt. (VRX-195, VRX-197)
- **The friends list no longer says "no friends" when a platform actually failed to load.** With the filter on ALL, if one platform errored while the other had nobody online, you'd see a misleading empty list instead of an error. It now surfaces the failure so you know to retry. (VRX-196)

## [0.5.0] - 2026-07-08

### Fixed

- **Your ChilloutVR friends now load, show correct presence, and stay accurate.** The first real ChilloutVR session surfaced several places where our code assumed the wrong shape for CVR's (undocumented) API, so the friends list either failed to load or showed everyone offline. All fixed: the list loads (a `null` status field no longer breaks the whole fetch); friends show the right **online / in-game** state and their **world names**; presence updates live as friends move between worlds instead of flipping everyone offline; and instance types (**Public / Friends / Group / Invite**) read correctly. Presence also no longer gets stuck showing a stale "in-game" while the live connection is down. (CVR live-data hardening)

### Added

- **Friends are now sorted online-first.** The list orders in-game friends at the top, then online, then offline — alphabetically within each group — so you're not scrolling past offline friends to find who's around. Applies to both platforms.

- **The platform filter now works — everywhere.** The VRC / ALL / CVR slider in the top bar is now a global filter across every social view: VRC shows only VRChat, CVR shows only ChilloutVR, ALL shows both. It filters the **friends list** (your ChilloutVR friends now appear — ALL lists VRChat first, then ChilloutVR), the **Dashboard** stat cards and hot instances, and the **online count**. Before, the slider was cosmetic and the friends list only ever showed VRChat. The selection is remembered as you move between views; Settings is the only place it doesn't apply (it's app settings, not social data). (VRX-66)

## [0.4.2] - 2026-07-07

### Fixed

- **ChilloutVR login no longer falsely reports "cannot connect."** A safety mechanism that backs off after repeated request failures could get tripped by background activity on startup and then block your login for up to a minute — even with the right password and healthy servers. A deliberate login now clears that backoff first, so it always reaches ChilloutVR. (VRX-190)

## [0.4.1] - 2026-07-07

### Fixed

- **ChilloutVR login now sticks.** Connecting your CVR account stayed connected only until you left the Accounts page — navigating away and back asked you to log in again. VRX was re-checking your session by fully re-logging-in on every screen change, which ChilloutVR rejected. It now trusts your session once you're in and only re-checks when something actually fails. (VRX-190)

## [0.4.0] - 2026-07-06

### Added

- **Connect your ChilloutVR account.** Settings → Accounts now has a ChilloutVR sign-in. Once connected, your CVR friends and their live presence show up alongside VRChat, and the session is remembered across restarts — stored encrypted, and your password is never saved. (VRX-37 / VRX-57 / VRX-58 / VRX-174)

## [0.3.0] - 2026-07-05

### Changed

- Settings is now organized into **category pages** (Appearance, Dashboard) — one page at a time, no scrolling, ready to grow as more settings arrive. The category selector lives in the **top bar**, replacing the platform filter while you're in Settings (it has no meaning there). The theme control is reordered to **Dark | System | Light** with System in the middle. (VRX-186)
- The instance-labels selector is reordered to **VRChat | Per-platform | ChilloutVR** — every selector now follows the same design rule: the neutral/combined option sits in the center, matching the platform filter and the theme control.
- The hot-instance threshold stepper's **− / + buttons are now circles**, seated concentrically in the pill like every other control, and the value keeps a **fixed three-digit-wide cell** — the control never changes shape as the number moves. (VRX-187)

## [0.2.0] - 2026-07-05

### Added

- VRX now lives in the **system tray**: closing the window on Windows/Linux minimizes to the tray instead of quitting, double-clicking the tray icon brings VRX back, and the tray menu offers Show/Hide and Quit. macOS keeps its native close behavior. (VRX-112)

- The dashboard's **hot instance threshold is now configurable** (1–10 friends, default 2) — a small −/+ stepper sits right on the Hot Instances header for quick tweaks, with the same setting in Settings → Dashboard. Changes apply instantly and persist across restarts. (VRX-78)

- Settings now **persist across restarts** — the theme and instance-label choices are saved to disk the moment you change them and load back on launch. Older settings files migrate automatically, and a file written by a newer version of VRX is never overwritten by an older one (safe rollbacks). (VRX-184)

- New setting: **Instance labels** (Settings → Appearance) — choose which naming scheme the instance-type pills use: VRChat terms everywhere (the default), ChilloutVR terms everywhere, or each platform's own terms. Applies to the friends list and the dashboard's hot-instance cards. (VRX-183)

- Live presence: VRX now connects to VRChat's real-time event stream (the Pipeline WebSocket) — friends going online/offline, changing worlds, or updating their status appear in the list within seconds, without polling. The connection reconnects automatically with backoff and re-syncs the full list on every (re)connect. (VRX-146)

### Fixed

- When your VRChat two-factor cookie expires (roughly monthly), VRX now asks for just a fresh 2FA code instead of a full username-and-password re-login — the session cookie is still valid, so only the second factor is re-verified. Also fixed a cookie-rebuild bug that could have made the reprompt loop forever. (VRX-173)

### Changed

- Upgraded the app runtime to Electron 43 (Chromium 150, Node 24.17) — no user-visible behavior changes expected; verified against the 43.0 breaking-changes list, the full test suite, and a packaged-app smoke run. (VRX-176)

- Instance-type pills now use one naming scheme across both platforms — the shorter, more widely known VRChat labels ("Friends of Friends" → "Friends+", "Everyone Can Invite" → "Invite+", "Owner Must Invite" → "Invite", "Friends of Members" → "Group+", "Members Only" → "Group"). ChilloutVR's "Offline Instance" keeps its name (it has no VRChat equivalent). A setting to choose the label scheme (VRChat / ChilloutVR / platform-native) is planned. (VRX-182)

### Added

- Instance-type pills in the friends list are now color-coded by openness: green (Public) through orange (Invite) for the friend ladder — the more locked, the warmer — and shades of purple for the group family, so the instance type reads at a glance without reading the label. Private stays neutral but is now clearly readable.

### Fixed

- Friends who are in a private world now always show a "Private" pill, whatever their status — previously only Ask Me / Do Not Disturb friends did, so an "Online" friend in a private instance showed no instance type at all. Friends online on the website/app (not in a world) intentionally show no pill.

- The platform toggle's selection bubble now seats into the track's rounded corners (the track renders at the 20px panel radius; the bubble is 16px to nest concentrically) — in both the top-bar platform filter and the Settings theme control.

## [0.1.1] - 2026-06-27

The first social-features release after the foundation: the friends list got its
real-data redesign.

### Changed

- Redesigned the friends list (design spec §9.1): each friend's avatar now carries a status-colored ring with a status glyph — replacing the separate presence dot and status pill — with the custom status beside the name and the world on the line beneath. The instance type shows as a single pill on the right (reading "Private" when an Ask Me / Do Not Disturb friend's world is hidden), and the platform is carried by the colored left spine.
- Reordered the platform toggle to VRChat | All | ChilloutVR (All in the middle), with text-only `VRC` / `ALL` / `CVR` labels.
- The app now opens on the Dashboard.

### Fixed

- Hot instances now require at least two friends in the same world (a lone friend no longer counts), and the empty state reads "No hot instances currently."
- The platform toggle's selection indicator now aligns exactly to the active segment instead of overhanging the wider labels.

## [0.1.0] - 2026-06-11

First foundation release: the app builds, ships installers, auto-updates, and
logs safely. No end-user social features yet.

### Added

- Electron + React 19 + TypeScript scaffold (electron-vite, three-process architecture).
- Liquid-glass design system and design tokens (Tailwind v4, dark default + light override).
- Structured logging with credential redaction (electron-log).
- Internationalization (i18next + react-i18next): OS-locale detection, English fallback.
- Cross-platform installers (electron-builder): Windows (NSIS + portable), Linux (AppImage + deb).
- Auto-update via electron-updater wired to GitHub Releases.
- Tag-triggered release pipeline (GitHub Actions) that publishes installers and update manifests.
- Supply-chain security in CI: Dependabot, an `npm audit` gate, and CodeQL scanning.
- Automated secret scanning (gitleaks): a CI gate that fails the build if a credential, token, or key is committed, plus a local pre-commit hook wired up by `npm install`. Config and the test-fixture allowlist live in `.gitleaks.toml`.
- Open-source governance: MIT license, contributing/security/code-of-conduct, issue + PR templates.
