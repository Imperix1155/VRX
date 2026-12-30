//! Copies of everything VRX saved about friends: by hand, by themselves, and how one
//! comes back. No platform is asked for anything.
//!
//! A backup has the history and what the settings keep about friends: notes, stars,
//! linked friends. How VRX looks and who is signed in are not in it.

mod export;
mod folder;
pub mod screens;

use std::{
    io::Write,
    mem,
    path::{Path, PathBuf},
    time::{Duration, Instant, SystemTime},
};

use gpui::{App, AsyncApp, Task};
use jiff::ZonedDateTime;
use serde::{Deserialize, Serialize};
use vrx_core::Platform;
use vrx_platforms::{Stop, Urgency};
use vrx_ui::Ui;

use crate::{
    files,
    history::{
        Bringing, Brought, Copying, KeepFor, Left, NotBrought, NotCopied, Restored, Unfit,
        Unsettled,
    },
    link::{Links, away, oldest_kept},
    settings::{AboutFriends, BeganAnew, Known, Settings},
    store::{Popup, Store},
    undone::{self, Undone},
    updates::Now,
};

pub use export::{Counts, NotYet};
pub use folder::{Backup, Why};

/// How often VRX makes a backup by itself.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Every {
    Day,
    ThreeDays,
    Week,
}

impl Every {
    pub const ALL: [Self; 3] = [Self::Day, Self::ThreeDays, Self::Week];

    const fn long(self) -> Duration {
        let days = match self {
            Self::Day => 1,
            Self::ThreeDays => 3,
            Self::Week => 7,
        };
        Duration::from_secs(days * 24 * 60 * 60)
    }
}

/// How often VRX looks whether it is time for another one.
const LOOK_EVERY: Duration = Duration::from_secs(15 * 60);

/// What VRX is busy with. One thing at a time.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Work {
    /// The user picks a file or a folder.
    Asking,
    /// They picked a folder, and VRX looks whether it can use that.
    TakingFolder,
    BackingUp,
    Exporting,
    Restoring,
    /// Reads what the app with this name kept.
    BringingIn(&'static str),
    /// It was time for a backup.
    ByItself,
}

/// How something ended that the user pressed for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Ended {
    BackedUp,
    NotBackedUp,
    /// The folder belongs to a game or to another app, or is not there.
    NotThere,
    Restored(Back),
    /// The history is back, and the settings cannot be saved. VRX has them until it
    /// closes, and gets them from the history when it starts again.
    HalfRestored,
    NotRestored(Unfit),
    /// From the app with this name. When some friends on this platform did not come yet, it
    /// lacks since when they are.
    BroughtIn(&'static str, Brought, Option<Platform>),
    NotBroughtIn(&'static str, NotIn),
    Exported(Counts),
    /// The file did not work, or there is nothing to write yet.
    NotExported(Option<NotYet>),
}

impl Ended {
    /// Whether all of it is as the user wanted.
    pub const fn worked(self) -> bool {
        match self {
            Self::BackedUp | Self::Restored(_) | Self::BroughtIn(..) | Self::Exported(_) => true,
            Self::NotBackedUp
            | Self::NotThere
            | Self::HalfRestored
            | Self::NotRestored(_)
            | Self::NotBroughtIn(..)
            | Self::NotExported(_) => false,
        }
    }
}

/// What there is to say about a restore that worked.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Back {
    /// The history from before was damaged. Its file has another name now, and only the notes,
    /// stars and linked friends are in the copy of what was there.
    pub was_damaged: bool,
    /// That copy is in VRX's own folder, because the chosen one cannot be used.
    pub is_in_own: bool,
    /// Something in the backup is older than the user keeps anything, so it is not back.
    pub lacks_older: bool,
}

/// Why nothing was brought in from another app.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NotIn {
    /// Nobody is signed in to the platform it is about.
    SignedOut(Platform),
    /// VRX does not know yet who the friends are there.
    NoFriends(Platform),
    Because(NotBrought),
}

/// Why there is no new automatic backup.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Trouble {
    /// The folder cannot be used.
    Folder,
    Failed,
    /// It was written, and was not right.
    Broken,
}

#[derive(Default)]
pub struct Backups {
    /// The folder VRX keeps everything in. Without one there are no backups.
    home: Option<PathBuf>,
    /// The backups there are to pick from, the newest first.
    pub copies: Vec<Backup>,
    pub trouble: Option<Trouble>,
    pub ended: Option<Ended>,
    /// What did not work while nobody saw VRX. Every page says so until the user saw that.
    unseen: Option<Ended>,
    busy: Option<Busy>,
    /// Numbers what VRX was busy with.
    began: u64,
    /// Where restores put what was there, and when, since VRX opened. The newest is last.
    safeties: Vec<(PathBuf, Instant)>,
    /// Ends the reading of another app's history.
    stop: Option<Stop>,
    looked_at: Option<Instant>,
}

struct Busy {
    work: Work,
    number: u64,
    task: Task<()>,
}

impl Backups {
    pub fn new(home: Option<PathBuf>) -> Self {
        Self {
            home,
            ..Self::default()
        }
    }

    /// Backups that nobody made. VRX does not look for others, and writes nothing.
    #[cfg(feature = "pretend")]
    pub fn pretend(copies: Vec<Backup>) -> Self {
        let looks = Busy {
            work: Work::ByItself,
            number: 0,
            task: Task::ready(()),
        };
        Self {
            home: Some(PathBuf::new()),
            copies,
            busy: Some(looks),
            ..Self::default()
        }
    }

    pub fn work(&self) -> Option<Work> {
        self.busy.as_ref().map(|busy| busy.work)
    }

    /// Whether a file that the user pressed for is on its way. One that VRX makes by itself
    /// it makes the next time, too.
    pub fn is_writing(&self) -> bool {
        match self.work() {
            Some(Work::TakingFolder | Work::BackingUp | Work::Exporting | Work::Restoring) => true,
            Some(Work::Asking | Work::BringingIn(_) | Work::ByItself) | None => false,
        }
    }

    pub const fn unseen(&self) -> Option<Ended> {
        self.unseen
    }

    /// The copies that restores made of what was there, as far as VRX knows that they are not
    /// old, whatever this computer's clock says.
    fn recent_safeties(&self, now: Instant) -> Vec<PathBuf> {
        let is_recent =
            |(_, made): &&(PathBuf, Instant)| now.duration_since(*made) < folder::SAFETY_STAYS;
        let recent = self.safeties.iter().filter(is_recent);
        recent.map(|(file, _)| file.clone()).collect()
    }

    /// The user saw what did not work.
    pub fn saw(cx: &mut App) {
        Store::change(cx, |store| {
            store.backups.unseen = None;
            undone::forget(store, Undone::Backup);
        });
    }

    /// As if the user had pressed for a backup, and it took this long to end like that. One
    /// that VRX makes by itself ends like nothing.
    #[cfg(test)]
    pub fn takes(cx: &mut App, long: Duration, ended: Option<Ended>) {
        let slow = cx.background_executor().timer(long);
        let work = ended.map_or(Work::ByItself, |_| Work::BackingUp);
        start(cx, work, async move |_| {
            slow.await;
            ended
        });
    }

    /// Whether the user can press for something now. What VRX does by itself goes on to
    /// its end first. A VRX that keeps nothing, because another one is open, has nothing
    /// to copy, and nothing of its own to replace.
    pub fn is_free(&self) -> bool {
        self.home.is_some() && matches!(self.work(), None | Some(Work::ByItself))
    }

    /// Lets the user pick a file and writes everything to it.
    pub fn save_as(cx: &mut App) {
        let store = Store::of(cx);
        let Some(home) = store
            .backups
            .home
            .clone()
            .filter(|_| store.backups.is_free())
        else {
            return;
        };
        let today = ZonedDateTime::now().date();
        let picked = store
            .computer
            .save_as(&format!("vrx-backup-{today}.db"), cx);
        let picked = once_picked(cx, picked, Work::BackingUp);
        start(cx, Work::Asking, async move |cx| {
            let to = picked.await?;
            let may_save = cx.update(|cx| may_save(cx, &to, Some(home.clone())));
            if !may_save.await {
                return Some(Ended::NotThere);
            }
            let made = cx.update(|cx| {
                let what = copying(cx, home, to, true);
                Store::of(cx).history.back_up(cx, what)
            });
            Some(made.await.map_or(Ended::NotBackedUp, |()| Ended::BackedUp))
        });
    }

    /// Shows the backups there are.
    pub fn show(cx: &mut App) {
        Store::ask(cx, Popup::Backups);
        Self::look(cx);
    }

    /// Lets the user pick a backup, and puts it in the place of everything there is.
    pub fn restore_file(cx: &mut App) {
        if !Store::of(cx).backups.is_free() {
            return;
        }
        let picked = Store::of(cx).computer.pick_file(cx);
        let picked = once_picked(cx, picked, Work::Restoring);
        start(cx, Work::Asking, async move |cx| {
            let from = picked.await?;
            Some(restore(cx, from).await)
        });
    }

    /// The same with one from the folder.
    pub fn restore(cx: &mut App, copy: &Backup) {
        let from = copy.file.clone();
        start(cx, Work::Restoring, async move |cx| {
            Some(restore(cx, from).await)
        });
    }

    /// Adds what another app kept about this platform's friends and rooms.
    pub fn bring_in(cx: &mut App, platform: Platform) {
        let store = Store::of(cx);
        let app = store.accounts.adapter(platform);
        let app = app.and_then(|adapter| adapter.other_app());
        let Some(app) = app.filter(|_| store.backups.is_free()) else {
            return;
        };
        let home = store.backups.home.clone();
        let from = store.computer.folders().map(|all| all.apps.join(app.file));
        let caller = store.links.caller(platform, Urgency::Now);
        let Some(((_, caller), owner)) = caller.zip(store.links.owner(platform)) else {
            let backups = &mut cx.global_mut::<Store>().backups;
            backups.ended = Some(Ended::NotBroughtIn(app.name, NotIn::SignedOut(platform)));
            return cx.refresh_windows();
        };
        if !store.links.knows_friends(platform) {
            // Since when somebody is a friend is only saved for whom VRX knows as one.
            let backups = &mut cx.global_mut::<Store>().backups;
            backups.ended = Some(Ended::NotBroughtIn(app.name, NotIn::NoFriends(platform)));
            return cx.refresh_windows();
        }
        let lacks = store.links.lacks_some(platform).then_some(platform);
        let (keep, history) = (store.settings.keep_for, store.history.clone());
        // This computer's clock can be wrong, and then nothing would be new enough.
        let by = history.time_by(SystemTime::now(), store.time());
        // Signing out ends it, and so does the wish to keep nothing.
        let stop = caller.stop.part();
        cx.global_mut::<Store>().backups.stop = Some(stop.clone());
        start(cx, Work::BringingIn(app.name), async move |cx| {
            let failed = NotIn::Because(NotBrought::Failed);
            let Some((from, home)) = from.zip(home) else {
                return Some(Ended::NotBroughtIn(app.name, failed));
            };
            let since = by.await.and_then(|by| oldest_kept(keep, by));
            let what = Bringing {
                from,
                home,
                room: app.room,
                since,
                stop,
            };
            let brought = cx.update(|cx| history.bring(cx, owner, what));
            Some(match brought.await {
                Ok(brought) => Ended::BroughtIn(app.name, brought, lacks),
                Err(why) => Ended::NotBroughtIn(app.name, NotIn::Because(why)),
            })
        });
    }

    /// Brings nothing more in from another app.
    pub fn stop_bringing(&self) {
        if let Some(stop) = &self.stop {
            stop.now();
        }
    }

    /// Lets the user pick a file, and writes friends, notes and favorites to it in a way
    /// that other programs understand.
    pub fn export(cx: &mut App) {
        let store = Store::of(cx);
        let home = store.backups.home.clone();
        if !store.backups.is_free() {
            return;
        }
        // Before the user is asked for a file that nothing would go into.
        if let Err(why) = export::write(store, cx.global::<Ui>()) {
            let backups = &mut cx.global_mut::<Store>().backups;
            backups.ended = Some(Ended::NotExported(Some(why)));
            return cx.refresh_windows();
        }
        let today = ZonedDateTime::now().date();
        let name = format!("vrx-export-{today}.json");
        let picked = store.computer.save_as(&name, cx);
        let picked = once_picked(cx, picked, Work::Exporting);
        start(cx, Work::Asking, async move |cx| {
            let to = picked.await?;
            if !cx.update(|cx| may_save(cx, &to, home)).await {
                return Some(Ended::NotThere);
            }
            // By now somebody may have signed out.
            let written = cx.update(|cx| {
                let write = export::write(Store::of(cx), cx.global::<Ui>());
                write.map(|(written, counts)| (away(cx, move || put(&to, &written)), counts))
            });
            Some(match written {
                Ok((saved, counts)) => match saved.await {
                    Ok(()) => Ended::Exported(counts),
                    Err(_) => Ended::NotExported(None),
                },
                Err(why) => Ended::NotExported(Some(why)),
            })
        });
    }

    /// Lets the user pick the folder for automatic backups.
    pub fn pick_folder(cx: &mut App) {
        let store = Store::of(cx);
        let home = store.backups.home.clone();
        if !store.backups.is_free() {
            return;
        }
        let picked = store.computer.pick_folder(cx);
        let picked = once_picked(cx, picked, Work::TakingFolder);
        start(cx, Work::Asking, async move |cx| {
            let folder = picked.await?;
            let fits = {
                let folder = folder.clone();
                cx.update(|cx| away(cx, move || may_write(&folder, home.as_deref())))
            };
            if !fits.await {
                return Some(Ended::NotThere);
            }
            cx.update(|cx| use_folder(cx, Some(folder)));
            None
        });
    }

    /// Goes back to VRX's own folder.
    pub fn use_own_folder(cx: &mut App) {
        start(cx, Work::Asking, async |cx| {
            cx.update(|cx| use_folder(cx, None));
            None
        });
    }

    /// Finds out which backups there are, and makes another one if it is time.
    pub fn look(cx: &mut App) {
        if Store::of(cx).backups.busy.is_some() {
            return;
        }
        let now = cx.background_executor().now();
        cx.global_mut::<Store>().backups.looked_at = Some(now);
        let Some((folder, own)) = the_folder(cx) else {
            return;
        };
        start(cx, Work::ByItself, async move |cx| {
            look(cx, folder, own).await;
            None
        });
    }

    /// Looks again now and then.
    pub fn minute(cx: &mut App) {
        let now = cx.background_executor().now();
        let store = Store::of(cx);
        let looked_at = store.backups.looked_at;
        let is_time = looked_at.is_none_or(|at| now.duration_since(at) >= LOOK_EVERY);
        if store.settings.backs_up && is_time {
            Self::look(cx);
        }
    }

    /// The history is another one from now on. The backups there are have what is gone, so
    /// they are no longer among those that VRX counts and deletes.
    pub fn leave_the_old(cx: &mut App) {
        Store::change_settings(cx, |settings| settings.backup_mark = 0);
    }

    /// Takes over the settings of a backup, if VRX was cut off before it could.
    pub fn finish_restoring(cx: &mut App) {
        let store = Store::of(cx);
        let left = store.history.unsettled(cx);
        let (known, started_with) = (store.known, store.settings.about_friends());
        if !known.is_all() {
            Store::hold_saves(cx, true);
        }
        cx.spawn(async move |cx| {
            let left = left.await;
            if left == Left::Unknown && !known.is_all() {
                // Something may be left, and saving what VRX has now could lose it. The
                // next start tries again, so until then nothing is saved.
                return cx.update(|cx| Store::change(cx, |store| store.save_failed = true));
            }
            cx.update(|cx| Store::hold_saves(cx, false));
            let Left::This(left) = left else {
                return;
            };
            let is_changed = cx.update(|cx| {
                let store = Store::of(cx);
                let number = left.number;
                match still_to_do(left, store.settings.restored, known, started_with) {
                    Some(left) => Store::take_over(cx, left),
                    // Only the history does not know it yet. The user may have changed
                    // something since.
                    None => {
                        store.history.settled(number);
                        return false;
                    }
                }
                true
            });
            if is_changed {
                cx.update(Store::save).await;
            }
        })
        .detach();
    }
}

/// What VRX has to take over from a restore that was cut off. `restored` is the last one
/// its settings know of. Where VRX does not know what they said about friends, it began
/// with `started_with`, and whatever is missing there is nothing the user deleted.
fn still_to_do(
    left: Unsettled,
    restored: u64,
    known: Known,
    started_with: AboutFriends,
) -> Option<Unsettled> {
    let is_to_do = !known.is_all() || restored != left.number;
    is_to_do.then(|| Unsettled {
        before: left.before.known_or(known, started_with),
        ..left
    })
}

/// Does this, if the user can press for it now, or VRX is not busy already.
fn start(
    cx: &mut App,
    work: Work,
    job: impl AsyncFnOnce(&mut AsyncApp) -> Option<Ended> + 'static,
) {
    let backups = &mut cx.global_mut::<Store>().backups;
    let is_by_itself = work == Work::ByItself;
    let may = if is_by_itself {
        backups.busy.is_none()
    } else {
        backups.is_free()
    };
    if !may {
        return;
    }
    let before = mem::take(&mut backups.busy);
    backups.began += 1;
    let number = backups.began;
    let task = cx.spawn(async move |cx| {
        if let Some(before) = before {
            before.task.await;
        }
        let ended = job(cx).await;
        cx.update(|cx| {
            let store = cx.global_mut::<Store>();
            // Right before VRX ends, a sentence that nobody pressed away is no answer.
            let is_seen = store.is_seen() && store.updates.now() != Now::Installing;
            let backups = &mut store.backups;
            // Something else may wait for the end of this already.
            if backups
                .busy
                .as_ref()
                .is_some_and(|busy| busy.number == number)
            {
                backups.busy = None;
            }
            backups.ended = ended.or(backups.ended);
            let is_unseen = |ended: &Ended| !is_seen && !ended.worked();
            backups.unseen = ended.filter(is_unseen).or(backups.unseen);
            // Another folder, or one more backup in it.
            if !is_by_itself {
                Backups::look(cx);
            }
            // The question that led here is closed, so nothing else may say it.
            if let Some(ended) = ended
                && Store::of(cx).popup.is_none()
            {
                let says = screens::says(ended, cx.global::<Ui>());
                Store::say(cx, says);
            }
            cx.refresh_windows();
        });
    });
    let store = cx.global_mut::<Store>();
    if !is_by_itself {
        (store.backups.ended, store.backups.unseen) = (None, None);
        undone::forget(store, Undone::Backup);
    }
    store.backups.busy = Some(Busy { work, number, task });
    cx.refresh_windows();
}

/// What the user picks. From then on VRX is busy with this, also while something that it does
/// by itself still goes on to its end first.
fn once_picked(cx: &App, picks: Task<Option<PathBuf>>, work: Work) -> Task<Option<PathBuf>> {
    cx.spawn(async move |cx| {
        let picked = picks.await?;
        cx.update(|cx| now_is(cx, work));
        Some(picked)
    })
}

/// Goes on to something else without ending in between.
fn now_is(cx: &mut App, work: Work) {
    if let Some(busy) = &mut cx.global_mut::<Store>().backups.busy {
        busy.work = work;
    }
    cx.refresh_windows();
}

fn may_write(folder: &Path, home: Option<&Path>) -> bool {
    folder::may_write(folder, home, &folder::off_limits())
}

/// Whether VRX may write this file.
pub fn may_save(cx: &App, file: &Path, home: Option<PathBuf>) -> Task<bool> {
    let folder = file.parent().map(Path::to_owned);
    away(cx, move || {
        folder.is_some_and(|folder| may_write(&folder, home.as_deref()))
    })
}

/// A backup of what VRX knows now, to this file. Only when the user picked it, it may be
/// there already.
fn copying(cx: &App, home: PathBuf, to: PathBuf, replaces: bool) -> Copying {
    Copying {
        home,
        to,
        or_to: None,
        replaces,
        settings: Store::of(cx).settings.about_friends(),
    }
}

fn put(to: &Path, written: &str) -> std::io::Result<()> {
    files::put(to, |file| file.write_all(written.as_bytes()))
}

fn use_folder(cx: &mut App, folder: Option<PathBuf>) {
    cx.global_mut::<Store>().backups.trouble = None;
    Store::change_settings(cx, |settings| settings.backup_folder = folder);
}

/// Where automatic backups go, and whether that is VRX's own folder.
fn the_folder(cx: &App) -> Option<(PathBuf, bool)> {
    let store = Store::of(cx);
    let home = store.backups.home.as_ref()?;
    let chosen = store.settings.backup_folder.clone();
    let is_own = chosen.is_none();
    Some((chosen.unwrap_or_else(|| folder::own(home)), is_own))
}

/// The number that says which backups are from this VRX.
fn mark(cx: &mut App) -> u32 {
    let mark = Store::of(cx).settings.backup_mark;
    if mark != 0 {
        return mark;
    }
    // Any number will do, if another computer hardly has the same.
    let mark = files::random() as u32 | 1;
    Store::change_settings(cx, |settings| settings.backup_mark = mark);
    mark
}

/// Which kind of backup VRX makes by itself now.
fn due(settings: &Settings) -> Why {
    if settings.keep_for == KeepFor::Session {
        Why::DueWithoutHistory
    } else {
        Why::Due
    }
}

async fn look(cx: &mut AsyncApp, folder: PathBuf, is_own: bool) {
    let mark = cx.update(mark);
    let (home, why) = cx.update(|cx| {
        let store = Store::of(cx);
        (store.backups.home.clone(), due(&store.settings))
    });
    let Some(home) = home else {
        return;
    };
    let looked = {
        let (folder, home) = (folder.clone(), home.clone());
        cx.update(|cx| {
            away(cx, move || {
                let ready = || {
                    if is_own {
                        files::make_folder(&folder)?;
                    }
                    if !may_write(&folder, Some(&home)) {
                        return Err(std::io::Error::from(std::io::ErrorKind::PermissionDenied));
                    }
                    folder::clear_unfinished(&folder, mark)?;
                    let next = folder::next(&folder, why, mark, SystemTime::now());
                    Ok((folder::to_pick(&folder, &home)?, next))
                };
                // What a restore put in VRX's own folder is there all the same.
                ready().map_err(|_| folder::set_aside(&home))
            })
        })
    };
    let (copies, next) = match looked.await {
        Ok(ready) => ready,
        Err(set_aside) => {
            return cx.update(|cx| {
                let store = cx.global_mut::<Store>();
                store.backups.copies = set_aside;
                store.backups.trouble = store.settings.backs_up.then_some(Trouble::Folder);
            });
        }
    };
    let made = cx.update(|cx| {
        let store = Store::of(cx);
        let settings = &store.settings;
        // It would be of the new history when that began anew just now.
        let is_mine = settings.backup_mark == mark;
        let is_on = settings.backs_up && is_mine && why == due(settings);
        let is_due = is_on && folder::is_due(&copies, why, mark, settings.backup_every.long());
        is_due.then(|| {
            let what = copying(cx, home.clone(), next, false);
            store.history.back_up(cx, what)
        })
    });
    let was_due = made.is_some();
    let trouble = match made {
        Some(made) => made.await.err().map(|error| match error {
            NotCopied::Failed => Trouble::Failed,
            NotCopied::Broken => Trouble::Broken,
        }),
        None => None,
    };
    let looked = cx.update(|cx| {
        let settings = &Store::of(cx).settings;
        // Turned off in the meantime, everything stays, and so do those of a history from
        // before this one.
        let goes = settings.backs_up && settings.backup_mark == mark;
        let keep = goes.then_some(settings.backups_kept as usize);
        let (recent, now) = (recent_safeties(cx), at_least(cx));
        away(cx, move || {
            let copies = folder::to_pick(&folder, &home)?;
            let Some(keep) = keep else {
                return Ok(copies);
            };
            folder::thin_out(&copies, &recent, mark, keep, now);
            folder::to_pick(&folder, &home)
        })
    });
    let copies = looked.await.unwrap_or_default();
    cx.update(|cx| {
        let backups = &mut cx.global_mut::<Store>().backups;
        backups.copies = copies;
        // One that failed is still missing when it is not time for the next.
        if was_due || backups.trouble == Some(Trouble::Folder) {
            backups.trouble = trouble;
        }
    });
}

/// What time it is at least, and at most, by this computer's clock and whoever else says it.
/// What a restore puts aside goes by the later one, and what is old by the earlier one. So it
/// does not go too soon, also when the clock was wrong and VRX was closed since.
fn time(now: SystemTime, told: Option<SystemTime>) -> (SystemTime, SystemTime) {
    let told = told.unwrap_or(now);
    (now.min(told), now.max(told))
}

fn at_least(cx: &App) -> SystemTime {
    time(SystemTime::now(), Store::of(cx).time()).0
}

fn recent_safeties(cx: &App) -> Vec<PathBuf> {
    let now = cx.background_executor().now();
    Store::of(cx).backups.recent_safeties(now)
}

/// Puts a backup in the place of everything there is. A copy of that goes to the folder
/// first, or to VRX's own when the chosen one cannot be used.
async fn restore(cx: &mut AsyncApp, from: PathBuf) -> Ended {
    let failed = Ended::NotRestored(Unfit::Failed);
    let started = cx.update(|cx| {
        now_is(cx, Work::Restoring);
        let mark = mark(cx);
        let store = Store::of(cx);
        let home = store.backups.home.clone()?;
        let chosen = store.settings.backup_folder.clone();
        let (_, now) = time(SystemTime::now(), store.time());
        let is_chosen = chosen.is_some();
        let ready = away(cx, move || {
            let named = |folder: PathBuf| {
                let fits = may_write(&folder, Some(&home));
                fits.then(|| folder::next(&folder, Why::Safety, mark, now))
            };
            let own = folder::own(&home);
            files::make_folder(&own).ok();
            (chosen.and_then(named), named(own), home)
        });
        Some((ready, mark, is_chosen))
    });
    let Some((ready, mark, is_chosen)) = started else {
        return failed;
    };
    let (in_chosen, in_own, home) = ready.await;
    let Some(to) = in_chosen.clone().or_else(|| in_own.clone()) else {
        return failed;
    };
    // Exactly what is in the copy is in the file, too. After a crash, whatever is
    // different there is what the user changed since.
    let (safety, is_saved) = cx.update(|cx| {
        let safety = Copying {
            or_to: in_own,
            ..copying(cx, home.clone(), to, false)
        };
        (safety, Store::save(cx))
    });
    if !is_saved.await {
        return failed;
    }
    let restored = cx.update(|cx| {
        let store = Store::of(cx);
        let (keep, told) = (store.settings.keep_for, store.time());
        store.history.restore(cx, from, (keep, told), safety)
    });
    match restored.await {
        Ok(Restored {
            left,
            last,
            set_aside,
            has_history,
            has_older,
            safety,
        }) => {
            let was_damaged = set_aside.is_some();
            let is_in_own = is_chosen && in_chosen.as_ref() != Some(&safety);
            cx.update(|cx| {
                let now = cx.background_executor().now();
                let backups = &mut cx.global_mut::<Store>().backups;
                backups.safeties.push((safety, now));
                if was_damaged {
                    Backups::leave_the_old(cx);
                }
                // The answer says it already.
                let is_seen = true;
                let began = set_aside.map(|file| BeganAnew { file, is_seen });
                if has_history || began.is_some() {
                    let began = began.filter(|_| !has_history);
                    Store::change_settings(cx, |settings| settings.history_began_anew = began);
                }
                Store::take_over(cx, left);
                // While nothing is kept, no history comes back, and what VRX only has in
                // memory stays.
                if Store::of(cx).settings.keep_for != KeepFor::Session {
                    Links::look_back(cx, last);
                }
                Store::tidy(cx);
            });
            let is_saved = cx.update(Store::save).await;
            if is_saved {
                let cleared = cx.update(|cx| {
                    let (recent, now) = (recent_safeties(cx), at_least(cx));
                    away(cx, move || {
                        folder::clear_safeties(&recent, &home, mark, now)
                    })
                });
                cleared.await;
                Ended::Restored(Back {
                    was_damaged,
                    is_in_own,
                    lacks_older: has_older,
                })
            } else {
                Ended::HalfRestored
            }
        }
        Err(why) => Ended::NotRestored(why),
    }
}

#[cfg(test)]
mod tests {
    use std::{
        fs,
        future::{Future as _, poll_fn},
        pin::pin,
        slice,
        task::Poll,
    };

    use gpui::TestAppContext;

    use super::*;
    use crate::{
        data::Key,
        history::History,
        linked::Account,
        settings::{Loaded, Settings, SettingsFile},
        start::{set_up_sample, tests::Vrx},
    };

    /// Two restores, and VRX was closed in between, so it did not see when the first was.
    #[test]
    fn a_wrong_clock_makes_no_copy_old_when_somebody_knows_the_time() {
        const WRONG: Duration = Duration::from_secs(30 * 24 * 60 * 60);
        let home = std::env::temp_dir().join(format!("vrx-wrong-{}", std::process::id()));
        let own = folder::own(&home);
        fs::create_dir_all(&own).unwrap();
        let right = SystemTime::now();
        let (behind, ahead) = (right - WRONG, right + WRONG);
        for (clock, later) in [(behind, right), (right, ahead)] {
            let copy = |clock| {
                let (_, now) = time(clock, Some(right));
                let file = folder::next(&own, Why::Safety, 5, now);
                let made = rusqlite::Connection::open(&file).unwrap();
                let ours = "PRAGMA application_id = 0x56525868; CREATE TABLE kept (it)";
                made.execute_batch(ours).unwrap();
                file
            };
            let (first, second) = (copy(clock), copy(later));
            let (now, _) = time(later, Some(right));
            folder::clear_safeties(slice::from_ref(&second), &home, 5, now);
            assert!(first.exists() && second.exists());
            for file in [first, second] {
                fs::remove_file(file).unwrap();
            }
        }
        fs::remove_dir_all(home).unwrap();
    }

    /// VRX cannot tell whether a restore was cut off, and does not know what its own
    /// settings said. Saving them now could empty what the next start can still get.
    #[test]
    fn nothing_is_saved_while_vrx_cannot_know_what_that_loses() {
        let folder = std::env::temp_dir().join(format!("vrx-unknown-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let (newer, fine) = (folder.join("newer.db"), folder.join("fine.db"));
        let made = rusqlite::Connection::open(&newer).unwrap();
        made.execute_batch("PRAGMA application_id = 1448237160; PRAGMA user_version = 99")
            .unwrap();
        drop(made);
        let everything = Loaded::from(Settings::default()).known;
        for (history, known, is_saved) in [
            (&newer, Known::default(), false),
            (&newer, everything, true),
            (&fine, Known::default(), true),
        ] {
            let cx = TestAppContext::single();
            cx.update(|cx| set_up_sample(cx, true)).unwrap();
            cx.run_until_parked();
            let cx = Vrx(cx);
            let home = folder.join("home");
            cx.update(|cx| {
                let history = History::open(Some(history), cx);
                let store = cx.global_mut::<Store>();
                (store.history, store.known) = (history, known);
                store.saves_to(Some(SettingsFile::open(&home).unwrap()));
                Backups::finish_restoring(cx);
            });
            // The history says so from a thread of its own.
            cx.executor().allow_parking();
            let told = cx.update(|cx| Store::of(cx).history.unsettled(cx));
            cx.foreground_executor().block_test(told);
            cx.run_until_parked();
            let saves = cx.update(|cx| {
                Store::change_settings(cx, |all| all.is_set_up = true);
                Store::save(cx)
            });
            assert_eq!(cx.foreground_executor().block_test(saves), is_saved);
            cx.update(Store::save_now);
            assert_eq!(home.join("settings.json").exists(), is_saved);
            assert_eq!(cx.read(|cx| Store::of(cx).save_failed), !is_saved);
            drop(cx);
            fs::remove_dir_all(home).unwrap();
        }
        fs::remove_dir_all(folder).unwrap();
    }

    /// The history began anew while VRX was looking for what there is to do. What it would
    /// copy now is new and nearly empty, and what it would delete is all that has the old one.
    #[test]
    fn backups_of_a_lost_history_are_no_longer_counted() {
        const OLD: u32 = 7;
        let folder =
            std::env::temp_dir().join(format!("vrx-no-longer-counted-{}", std::process::id()));
        let own = folder::own(&folder);
        fs::create_dir_all(&own).unwrap();
        let cx = TestAppContext::single();
        cx.update(|cx| set_up_sample(cx, true)).unwrap();
        cx.run_until_parked();
        let cx = Vrx(cx);
        let old =
            [2, 3].map(|day| own.join(format!("vrx-backup-{OLD:08x}-2026010{day}T000000Z.db")));
        cx.executor().allow_parking();
        for to in &old {
            let what = cx.update(|cx| copying(cx, folder.clone(), to.clone(), false));
            let made = cx.update(|cx| Store::of(cx).history.back_up(cx, what));
            cx.foreground_executor().block_test(made).unwrap();
        }
        cx.update(|cx| {
            Store::change_settings(cx, |settings| {
                settings.backup_mark = OLD;
                (settings.backs_up, settings.backups_kept) = (true, 1);
            });
            cx.global_mut::<Store>().backups = Backups::new(Some(folder.clone()));
        });
        let looks = |anew: bool| {
            let to = cx.to_async();
            let folder = own.clone();
            let done = cx.foreground_executor().spawn(async move {
                let mut it = to.clone();
                let mut looking = pin!(look(&mut it, folder, true));
                // It has the mark, and waits for what is in the folder.
                poll_fn(|cx| Poll::Ready(looking.as_mut().poll(cx).is_ready())).await;
                if anew {
                    to.update(Backups::leave_the_old);
                }
                looking.await;
            });
            cx.foreground_executor().block_test(done);
            fs::read_dir(&own).unwrap().count()
        };
        assert_eq!(looks(true), 2);
        assert!(old.iter().all(|file| file.exists()));
        // Otherwise it was time for one, and only that stays.
        cx.update(|cx| Store::change_settings(cx, |settings| settings.backup_mark = OLD));
        assert_eq!(looks(false), 1);
        assert!(!old.iter().any(|file| file.exists()));
        drop(cx);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn damaged_settings_do_not_empty_a_backup_that_was_cut_off() {
        let iris = Account {
            mine: Key::new(Platform::ALL[0], "me"),
            friend: Key::new(Platform::ALL[0], "iris"),
        };
        let with = |note: &str| {
            let mut settings = Settings::default();
            settings.keep(&iris, |kept| kept.note = note.into());
            settings
        };
        let left = Unsettled {
            number: 7,
            settings: with("from the backup").about_friends(),
            before: with("before").about_friends(),
        };
        let nothing = Known::default();
        let everything = Loaded::from(Settings::default()).known;
        // Nobody deleted that note: VRX could not read it.
        for restored in [0, 7] {
            let mut settings = Settings::default();
            let now = settings.about_friends();
            let left = still_to_do(left.clone(), restored, nothing, now).unwrap();
            settings.keep_about_friends(left.settings, &left.before);
            assert_eq!(settings.kept(&iris).note, "from the backup");
        }
        let mut settings = with("typed since");
        let now = settings.about_friends();
        let to_do = still_to_do(left.clone(), 0, everything, now.clone()).unwrap();
        settings.keep_about_friends(to_do.settings, &to_do.before);
        assert_eq!(settings.kept(&iris).note, "typed since");
        assert_eq!(still_to_do(left, 7, everything, now), None);
    }

    /// Who is linked could not be read, and that note could.
    #[test]
    fn half_damaged_settings_keep_the_other_half() {
        let account = |platform: usize| Account {
            mine: Key::new(Platform::ALL[platform], "me"),
            friend: Key::new(Platform::ALL[platform], "iris"),
        };
        let mut settings = Settings::default();
        settings.link(&account(0), &account(1));
        settings.keep(&account(0), |kept| kept.note = "before".into());
        let before = settings.about_friends();
        settings.keep(&account(0), |kept| kept.note = "typed since".into());
        let saved = serde_json::to_string(&settings).unwrap();
        let folder = std::env::temp_dir().join(format!("vrx-half-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let damaged = saved.replacen("\"linked\":[", "\"linked\":[7,", 1);
        assert_ne!(damaged, saved);
        fs::write(folder.join("settings.json"), damaged).unwrap();
        let Loaded {
            mut settings,
            known,
            ..
        } = SettingsFile::open(&folder).unwrap().load();
        fs::remove_dir_all(folder).unwrap();
        assert!(settings.linked.is_empty() && !known.is_all());
        let left = Unsettled {
            number: 7,
            settings: before.clone(),
            before,
        };
        let now = settings.about_friends();
        let left = still_to_do(left, 0, known, now).unwrap();
        settings.keep_about_friends(left.settings, &left.before);
        assert_eq!(settings.linked.len(), 1);
        assert_eq!(settings.kept(&account(0)).note, "typed since");
    }
}
