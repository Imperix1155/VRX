//! What the user wanted and is not done yet when they end VRX: it would be lost, or come back
//! the next time. VRX gives it a while. What is left then it says once, and stays open for
//! that. Whoever ends VRX again after that wants to.

use std::{collections::BTreeSet, time::Duration};

use gpui::{App, AsyncApp};
use vrx_core::Platform;

use crate::{
    history::{KeepFor, Trouble},
    logbook, start,
    store::Store,
};

/// How long VRX waits for what is not over in a moment by itself, and how many times it looks.
/// That is little enough for whoever turns their computer off next.
pub const WITHIN: Duration = Duration::from_secs(3);
pub const LOOKS: u32 = 30;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Undone {
    /// The settings are not saved, and neither are the notes and stars in them.
    Settings,
    /// What the user deleted is still in the history's file. The number says how many times
    /// that file worked again after it had not: whoever knew it before then does not know this.
    Deletion(u64),
    /// Something that happened is not in that file, with the same number.
    Activity(u64),
    /// The computer still has the sign-in that VRX was to forget.
    SignOut(Platform),
    /// Something the user wanted of their backups did not work, and nobody saw VRX then.
    Backup,
}

impl Undone {
    /// Whether every page says so anyway, also when that is not why VRX is still open.
    pub const fn is_on_every_page(self) -> bool {
        match self {
            Self::Settings | Self::Backup => true,
            Self::Deletion(_) | Self::Activity(_) | Self::SignOut(_) => false,
        }
    }

    /// Whether VRX tries it again by itself. The others are up to the user.
    const fn may_pass(self) -> bool {
        match self {
            Self::Settings | Self::Deletion(_) | Self::Activity(_) => true,
            Self::SignOut(_) | Self::Backup => false,
        }
    }
}

impl logbook::Harmless for BTreeSet<Undone> {
    fn says(&self) -> String {
        format!("{self:?}")
    }
}

/// Everything that is not done now.
pub fn all(store: &Store) -> BTreeSet<Undone> {
    // Nothing goes into the settings of a newer VRX, and every page says so all the time.
    let settings = store.save_failed && !store.has_newer_settings();
    let keeps_any = store.settings.keep_for != KeepFor::Session;
    let mended = store.history.mended();
    let history = match store.history.trouble() {
        Some(Trouble::Undeleted) => Some(Undone::Deletion(mended)),
        Some(Trouble::Full | Trouble::Unsaved) => keeps_any.then_some(Undone::Activity(mended)),
        // The same goes for a history of a newer one. What is lost already does not come back.
        Some(Trouble::Newer | Trouble::Lost) | None => None,
    };
    let accounts = Platform::ALL.iter().copied();
    let accounts = accounts.filter(|platform| store.accounts.is_to_forget(*platform));
    let mut all: BTreeSet<Undone> = accounts.map(Undone::SignOut).collect();
    all.extend(settings.then_some(Undone::Settings));
    all.extend(history);
    all.extend(store.backups.unseen().map(|_| Undone::Backup));
    all
}

/// What VRX is still open for, although the user ended it.
pub fn keeps_open(store: &Store) -> Vec<Undone> {
    if !store.stays_for_that {
        return Vec::new();
    }
    all(store).intersection(&store.told).copied().collect()
}

/// Waits a while for all of it. A backup that the user pressed for takes as long as it takes.
pub async fn wait(cx: &mut AsyncApp) {
    let moment = WITHIN / LOOKS;
    while cx.update(|cx| Store::of(cx).backups.is_writing()) {
        cx.background_executor().timer(moment).await;
    }
    let until = cx.background_executor().now() + WITHIN;
    loop {
        // Another program can have had a file for a moment.
        cx.update(Store::finish).await;
        let is_over = cx.update(|cx| {
            let store = Store::of(cx);
            let waits = |one: &Undone| one.may_pass() && !store.told.contains(one);
            !store.accounts.is_busy() && !all(store).iter().any(waits)
        });
        if is_over || cx.background_executor().now() >= until {
            return;
        }
        cx.background_executor().timer(moment).await;
    }
}

/// Whether VRX may end: all of it is done, or the user knows what is not. Otherwise the window
/// comes back, and the pages say it from now on.
pub fn may_end(cx: &mut App) -> bool {
    let store = cx.global_mut::<Store>();
    let undone = all(store);
    let is_known = undone.is_subset(&store.told);
    if !is_known {
        logbook::write_why("VRX stays open, because something is not done", &undone);
        (store.told, store.stays_for_that) = (undone, true);
        start::show_window(cx);
        cx.refresh_windows();
    }
    is_known
}

/// The user knows what every page says. Call it while they see one.
pub fn is_seen(store: &mut Store) {
    let says = all(store).into_iter().filter(|one| one.is_on_every_page());
    store.told.extend(says);
}

/// What the user knew about this is over. Should it go wrong once more, they have to hear of
/// it again.
pub fn forget(store: &mut Store, one: Undone) {
    store.told.remove(&one);
    store.stays_for_that &= !store.told.is_empty();
}

/// Whatever is done by now would have to be told again.
pub fn minute(cx: &mut App) {
    let store = cx.global_mut::<Store>();
    let undone = all(store);
    store.told.retain(|one| undone.contains(one));
    store.stays_for_that &= !store.told.is_empty();
}
