//! A newer VRX: when to look for one, and what became of it. Finding, fetching and
//! installing it is up to `vrx-updates`.

use std::{
    fs, io, mem,
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant, SystemTime},
};

use gpui::{App, AppContext, Task};
use vrx_platforms::{Stop, with_jitter};
use vrx_updates::{Channel, PAGE, Pack, Packed, Release, Source, Trouble, Version};

use crate::{link::away, logbook, report, start, store::Store, undone};

/// How long after VRX opened it looks the first time, and how long after that again.
const FIRST_LOOK_AFTER: Duration = Duration::from_secs(5);
const LOOKS_AGAIN_AFTER: Duration = Duration::from_secs(4 * 60 * 60);
/// The folder in VRX's own where a newer one waits until it is installed.
const FOLDER: &str = "newer";
/// For VRX's own file.
const NOT_INSTALLED: &str = "The newer VRX could not be installed";
const NOT_NEWER: &str = "VRX could not get a newer one than the one that waits";

/// What goes on with a newer VRX.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Now {
    #[default]
    Nothing,
    Looking,
    /// So many percent of it are here.
    Fetching(u8),
    /// It is here, and takes this one's place when VRX ends.
    Ready,
    /// The user wants that now, so VRX is about to end.
    Installing,
}

/// What did not work the last time.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Failed {
    Look,
    Fetch,
    Install,
    /// The user closed the window that asks for the password.
    NoPassword,
}

/// What it takes to put a newer VRX in the place of this one.
#[derive(Clone)]
struct Place {
    pack: Pack,
    running: Version,
    folder: PathBuf,
}

pub struct Updates {
    source: Arc<dyn Source>,
    /// `None` when this copy cannot have a newer one in its place.
    place: Option<Place>,
    /// What the settings said the last time.
    channel: Channel,
    is_automatic: bool,

    newest: Option<Release>,
    /// The user pressed for this one, which comes or is here. Otherwise the settings let it.
    is_asked_for: bool,
    now: Now,
    /// While one waits, VRX looks for one that is newer still.
    looks_on: bool,
    failed: Option<Failed>,
    /// The last look found nothing newer.
    is_newest: bool,
    /// The user ends VRX, not the computer because it turns off.
    leaves: bool,
    /// The newer one opens after that.
    opens: bool,
    /// Ends what is on its way.
    stop: Stop,
    work: Task<()>,
}

impl Updates {
    /// `pack` says how VRX is installed, and `home` is its own folder.
    pub fn new(source: Arc<dyn Source>, pack: Option<Pack>, home: Option<PathBuf>) -> Self {
        let place = || {
            Some(Place {
                pack: pack?,
                running: report::VERSION.parse().ok()?,
                folder: home?.join(FOLDER),
            })
        };
        Self {
            source,
            place: place(),
            channel: Channel::default(),
            is_automatic: false,
            newest: None,
            is_asked_for: false,
            now: Now::Nothing,
            looks_on: false,
            failed: None,
            is_newest: false,
            leaves: false,
            opens: false,
            stop: Stop::default(),
            work: Task::ready(()),
        }
    }

    /// What time it was where they come from, at the last answer from there, and when that
    /// came.
    pub fn time(&self) -> Option<(Instant, SystemTime)> {
        self.source.time()
    }

    /// Whether this copy can have a newer one in its place.
    pub const fn can(&self) -> bool {
        self.place.is_some()
    }

    /// Whether the user has to give the password for it, so that nothing happens by itself.
    pub fn asks_for_password(&self) -> bool {
        self.place
            .as_ref()
            .is_some_and(|place| place.pack == Pack::Deb)
    }

    pub const fn now(&self) -> Now {
        self.now
    }

    /// The newer VRX that there is.
    pub fn newest(&self) -> Option<&Version> {
        self.newest.as_ref().map(|release| &release.version)
    }

    pub const fn failed(&self) -> Option<Failed> {
        self.failed
    }

    pub const fn is_newest(&self) -> bool {
        self.is_newest
    }

    /// Takes what the settings say, before anything else.
    pub const fn begin_with(&mut self, channel: Channel, is_automatic: bool) {
        (self.channel, self.is_automatic) = (channel, is_automatic);
    }

    /// Looks for a newer one soon, and then every few hours.
    pub fn look_now_and_then(cx: &App) {
        if !Store::of(cx).updates.can() {
            return;
        }
        cx.spawn(async move |cx| {
            let mut wait = FIRST_LOOK_AFTER;
            loop {
                cx.background_executor().timer(wait).await;
                cx.update(Self::look);
                wait = with_jitter(LOOKS_AGAIN_AFTER);
            }
        })
        .detach();
    }

    /// Does what comes next, when the user presses for it.
    pub fn go_on(cx: &mut App) {
        let store = Store::of(cx);
        let updates = &store.updates;
        match updates.now {
            _ if !updates.can() => store.computer.open(PAGE, cx),
            Now::Nothing if updates.newest.is_some() => Self::fetch(true, cx),
            Now::Nothing => Self::look(cx),
            Now::Ready => Self::restart(cx),
            Now::Looking | Now::Fetching(_) | Now::Installing => {}
        }
    }

    /// Takes in what the user changed about it in the settings.
    pub fn follow_settings(cx: &mut App) {
        let store = cx.global_mut::<Store>();
        let (channel, is_automatic) = (store.settings.channel, store.settings.updates_itself);
        let updates = &mut store.updates;
        let is_other = mem::replace(&mut updates.channel, channel) != channel;
        let was_automatic = mem::replace(&mut updates.is_automatic, is_automatic);
        if is_other {
            updates.newest = None;
            match updates.now {
                // Each of them looks again when it hears that.
                Now::Looking | Now::Fetching(_) | Now::Installing => updates.stop.now(),
                Now::Ready if updates.looks_on => updates.stops_looking_on(),
                Now::Nothing | Now::Ready => {
                    updates.now = Now::Nothing;
                    Self::look(cx);
                }
            }
        } else if is_automatic && !was_automatic {
            Self::fetch(false, cx);
        } else if was_automatic && !is_automatic {
            // It is still offered.
            match updates.now {
                Now::Ready if updates.is_asked_for => updates.stays_with_this_one(),
                Now::Fetching(_) if !updates.is_asked_for => updates.stop.now(),
                Now::Ready if updates.looks_on => updates.stops_looking_on(),
                // What was said about a password names the button that goes.
                Now::Ready => (updates.now, updates.failed) = (Now::Nothing, None),
                Now::Nothing | Now::Looking | Now::Fetching(_) | Now::Installing => {}
            }
        }
    }

    /// The user pressed for the one that waits. A still newer one is not that.
    fn stays_with_this_one(&mut self) {
        if mem::take(&mut self.looks_on) {
            mem::take(&mut self.stop).now();
            self.work = Task::ready(());
        }
    }

    /// The one that waits is not wanted anymore. [`Self::begin_again`] comes next.
    fn stops_looking_on(&mut self) {
        self.stop.now();
        (self.now, self.failed) = (Now::Looking, None);
    }

    /// Goes on after something was stopped.
    fn begin_again(cx: &mut App) {
        let updates = &mut cx.global_mut::<Store>().updates;
        // What was said about a password was about the one that is gone.
        (updates.now, updates.looks_on, updates.failed) = (Now::Nothing, false, None);
        if updates.newest.is_none() {
            Self::look(cx);
        } else if updates.is_automatic {
            Self::fetch(false, cx);
        }
        cx.refresh_windows();
    }

    pub fn look(cx: &mut App) {
        let updates = &mut cx.global_mut::<Store>().updates;
        if updates.now == Now::Ready {
            return Self::look_on(cx);
        }
        let Some(place) = updates
            .place
            .clone()
            .filter(|_| updates.now == Now::Nothing)
        else {
            return;
        };
        (updates.now, updates.failed, updates.is_newest) = (Now::Looking, None, false);
        updates.stop = Stop::default();
        let (source, stop) = (updates.source.clone(), updates.stop.clone());
        let channel = updates.channel;
        let looks = away(cx, move || {
            let newest = source.newest(channel, &place.running, place.pack);
            if newest == Ok(None) {
                // Whatever waited there is what runs now, or older.
                clear(&place.folder).ok();
            }
            newest
        });
        let work = cx.spawn(async move |cx| {
            let found = looks.await;
            cx.update(|cx| {
                if stop.is_stopped() {
                    return Self::begin_again(cx);
                }
                let updates = &mut cx.global_mut::<Store>().updates;
                updates.now = Now::Nothing;
                match found {
                    Ok(newest) => {
                        updates.is_newest = newest.is_none();
                        updates.newest = newest;
                        if updates.is_automatic {
                            Self::fetch(false, cx);
                        }
                    }
                    // What it found before is still there.
                    Err(why) => updates.fails(Failed::Look, why),
                }
                cx.refresh_windows();
            });
        });
        cx.global_mut::<Store>().updates.work = work;
        cx.refresh_windows();
    }

    /// A repaired version can come after the one that waits here. With automatic updates,
    /// that one stays until all of the newer one is here, and is right. Until then nothing
    /// looks different. Without them, the newer one is only offered in its place.
    fn look_on(cx: &mut App) {
        let updates = &mut cx.global_mut::<Store>().updates;
        let what = updates.place.clone().zip(updates.newest.clone());
        let Some((place, waits)) = what.filter(|_| !updates.looks_on) else {
            return;
        };
        updates.looks_on = true;
        updates.stop = Stop::default();
        let (source, stop) = (updates.source.clone(), updates.stop.clone());
        let (channel, goes_on) = (updates.channel, stop.clone());
        let fetches = updates.is_automatic;
        let old = place.folder.join(&waits.file.name);
        let looks = away(cx, move || {
            let newer = source.newest(channel, &waits.version, place.pack)?;
            if let Some(newer) = newer.as_ref().filter(|_| fetches) {
                let to = place.folder.join(&newer.file.name);
                source.fetch(newer, &to, &mut |_| !goes_on.is_stopped())?;
            }
            Ok::<_, Trouble>(newer)
        });
        let work = cx.spawn(async move |cx| {
            let found = looks.await;
            cx.update(|cx| {
                if stop.is_stopped() {
                    return Self::begin_again(cx);
                }
                let updates = &mut cx.global_mut::<Store>().updates;
                updates.looks_on = false;
                match found {
                    Ok(None) => {}
                    Ok(newer) => {
                        // Whoever pressed for the other one did not ask for this one.
                        (updates.newest, updates.is_asked_for) = (newer, false);
                        cx.background_spawn(async move { fs::remove_file(old).ok() })
                            .detach();
                        if !fetches {
                            Self::begin_again(cx);
                        }
                    }
                    Err(why) => logbook::write_why(NOT_NEWER, &why),
                }
                cx.refresh_windows();
            });
        });
        cx.global_mut::<Store>().updates.work = work;
    }

    fn fetch(is_asked_for: bool, cx: &mut App) {
        let updates = &mut cx.global_mut::<Store>().updates;
        let what = updates.place.clone().zip(updates.newest.clone());
        let Some((place, release)) = what.filter(|_| updates.now == Now::Nothing) else {
            return;
        };
        (updates.now, updates.failed) = (Now::Fetching(0), None);
        updates.is_asked_for = is_asked_for;
        updates.stop = Stop::default();
        let (source, stop) = (updates.source.clone(), updates.stop.clone());
        let goes_on = stop.clone();
        let (say, percent) = async_channel::unbounded();
        let fetches = away(cx, move || {
            let mut said = 0;
            fetch(&*source, &release, &place.folder, &mut |bytes| {
                let share = bytes.saturating_mul(100) / release.file.size.max(1);
                let share = u8::try_from(share).unwrap_or(100);
                if share != said {
                    said = share;
                    say.try_send(share).ok();
                }
                !goes_on.is_stopped()
            })
        });
        let work = cx.spawn(async move |cx| {
            while let Ok(share) = percent.recv().await {
                cx.update(|cx| {
                    cx.global_mut::<Store>().updates.now = Now::Fetching(share);
                    cx.refresh_windows();
                });
            }
            let fetched = fetches.await;
            cx.update(|cx| {
                if stop.is_stopped() {
                    return Self::begin_again(cx);
                }
                let updates = &mut cx.global_mut::<Store>().updates;
                match fetched {
                    Ok(()) => updates.now = Now::Ready,
                    Err(why) => updates.fails(Failed::Fetch, why),
                }
                cx.refresh_windows();
            });
        });
        cx.global_mut::<Store>().updates.work = work;
        cx.refresh_windows();
    }

    /// Ends VRX so that the newer one can take its place, and opens that. When it cannot,
    /// VRX says so instead.
    fn restart(cx: &mut App) {
        let store = cx.global_mut::<Store>();
        let (updates, computer) = (&mut store.updates, store.computer.clone());
        let Some((file, packed)) = updates.waits() else {
            return;
        };
        (updates.now, updates.failed) = (Now::Installing, None);
        updates.stays_with_this_one();
        let stop = updates.stop.clone();
        let work = cx.spawn(async move |cx| {
            // VRX ends here just as when the user quits it.
            undone::wait(cx).await;
            let prepares = cx.update(|cx| {
                // Meanwhile the user may have changed their mind about which one they want.
                let may = !stop.is_stopped() && undone::may_end(cx);
                let goes_on = stop.clone();
                let prepare = move || computer.prepare(&file, &packed, &|| !goes_on.is_stopped());
                may.then(|| away(cx, prepare))
            });
            let prepared = match prepares {
                Some(prepares) => Some(prepares.await),
                None => None,
            };
            // The user may have needed a while for the password.
            undone::wait(cx).await;
            cx.update(|cx| {
                let is_in_place = matches!(prepared, Some(Ok(Some(_))));
                if stop.is_stopped() && !is_in_place {
                    return Self::begin_again(cx);
                }
                // Without a newer one to open, VRX does not end.
                let may = matches!(prepared, Some(Ok(_))) && undone::may_end(cx);
                let updates = &mut cx.global_mut::<Store>().updates;
                match prepared {
                    // It is there already, and only has to open.
                    Some(Ok(Some(image))) if may => {
                        cx.set_restart_path(image);
                        cx.restart();
                    }
                    Some(Ok(None)) if may => {
                        updates.opens = true;
                        start::end(cx);
                    }
                    Some(Ok(Some(_))) if stop.is_stopped() => return Self::begin_again(cx),
                    // The page says why VRX stays. The newer one still waits.
                    None | Some(Ok(_)) => updates.now = Now::Ready,
                    Some(Err(Trouble::NoPassword)) => updates.put_off(),
                    Some(Err(why)) => updates.fails(Failed::Install, why),
                }
                cx.refresh_windows();
            });
        });
        cx.global_mut::<Store>().updates.work = work;
        cx.refresh_windows();
    }

    /// The user ends VRX. Call it before that. When the computer turns off, it would end
    /// the installer halfway. So a newer VRX waits for the next time then.
    pub const fn user_leaves(&mut self) {
        self.leaves = true;
    }

    #[cfg(test)]
    pub const fn leaves(&self) -> bool {
        self.leaves
    }

    /// What there is left to do with a newer VRX when this one ends. Do that last.
    pub fn at_the_end(cx: &App) -> impl FnOnce() + use<> {
        let Store {
            updates, computer, ..
        } = Store::of(cx);
        let is_there = matches!(updates.now, Now::Ready | Now::Installing);
        let goes = is_there && updates.leaves && !updates.stop.is_stopped();
        let what = updates.waits().filter(|_| goes);
        let (computer, opens) = (computer.clone(), updates.opens);
        move || {
            let installed = what.map(|(file, packed)| computer.install(&file, &packed, opens));
            if let Some(Err(why)) = installed {
                logbook::write_why(NOT_INSTALLED, &why);
            }
        }
    }

    /// The file that the newest one comes in, and where that is once it is here.
    fn waits(&self) -> Option<(PathBuf, Packed)> {
        let (place, release) = self.place.as_ref().zip(self.newest.as_ref())?;
        let packed = release.file.clone();
        Some((place.folder.join(&packed.name), packed))
    }

    fn fails(&mut self, what: Failed, why: Trouble) {
        let says = match what {
            Failed::Look => "VRX could not look for a newer one",
            Failed::Fetch => "The newer VRX did not come",
            Failed::Install | Failed::NoPassword => NOT_INSTALLED,
        };
        logbook::write_why(says, &why);
        (self.now, self.failed) = (Now::Nothing, Some(what));
    }

    /// The user did not give the password. The newer one still waits for it.
    fn put_off(&mut self) {
        self.fails(Failed::NoPassword, Trouble::NoPassword);
        self.now = Now::Ready;
    }

    /// Something that goes on, for a picture.
    #[cfg(feature = "pretend")]
    pub fn pretend(cx: &mut App, release: Option<Release>, (now, failed): (Now, Option<Failed>)) {
        let updates = &mut cx.global_mut::<Store>().updates;
        (updates.newest, updates.now, updates.failed) = (release, now, failed);
        cx.refresh_windows();
    }
}

impl logbook::Harmless for Trouble {
    fn says(&self) -> String {
        format!("{self:?}")
    }
}

/// Makes room for another one.
fn clear(folder: &Path) -> io::Result<()> {
    match fs::remove_dir_all(folder) {
        Err(why) if why.kind() != io::ErrorKind::NotFound => Err(why),
        Ok(()) | Err(_) => Ok(()),
    }
}

/// Gets the file of a release, unless it is there from the last time.
fn fetch(
    source: &dyn Source,
    release: &Release,
    folder: &Path,
    goes_on: &mut dyn FnMut(u64) -> bool,
) -> Result<(), Trouble> {
    let to = folder.join(&release.file.name);
    let is_there = |mut file| release.file.is_in(&mut file).is_ok();
    if fs::File::open(&to).is_ok_and(is_there) {
        return Ok(());
    }
    clear(folder)?;
    fs::create_dir_all(folder)?;
    source.fetch(release, &to, goes_on)
}
