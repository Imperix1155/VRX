//! Finds a newer VRX, fetches it, makes sure that it is the right one, and puts it in the
//! place of the one that runs. When to do any of it is up to the app.
//!
//! It reads the same files as the updater of VRX 1, so whoever has that one can come here,
//! and the other way round nothing changes for them.

mod feed;
mod github;
mod install;
mod packed;
mod version;

use std::{
    io,
    path::Path,
    time::{Instant, SystemTime},
};

pub use feed::read as read_list;
pub use github::{GitHub, PAGE};
pub use install::{Installed, came_as, image};
pub use packed::Packed;
pub use version::{Channel, Version};

/// A VRX that somebody can have.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Release {
    pub version: Version,
    /// What it is called where it comes from.
    pub tag: String,
    pub file: Packed,
}

/// How VRX is installed here, which says what a newer one has to come in.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Pack {
    /// Windows, with the installer.
    Installer,
    /// Linux, as one file that is the whole app.
    AppImage,
    /// Linux, as a package for Debian and its relatives.
    Deb,
}

/// Why there is no newer VRX, although there may be one.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Trouble {
    /// Nobody answered, or not in time.
    Unreachable,
    /// What came back makes no sense.
    Odd,
    /// It is not the file that belongs to the release.
    Broken,
    /// Somebody put another VRX in the place of the one that runs, and that one stays.
    Replaced,
    /// The user closed the window that asks for the password.
    NoPassword,
    /// The password was wrong, or there was nothing that could ask for it.
    NotAllowed,
    /// The system did not install it.
    Refused,
    Disk(io::ErrorKind),
    /// Nobody waits for it anymore.
    Stopped,
}

impl From<io::Error> for Trouble {
    fn from(error: io::Error) -> Self {
        Self::Disk(error.kind())
    }
}

/// Where a newer VRX comes from.
pub trait Source: Send + Sync {
    /// The newest one on this channel, when that is newer than the one that is running.
    fn newest(
        &self,
        channel: Channel,
        running: &Version,
        pack: Pack,
    ) -> Result<Option<Release>, Trouble>;

    /// Puts its file at `to`, once all of it is there and right. `goes_on` hears how many
    /// bytes there are so far, and stops it by saying no.
    fn fetch(
        &self,
        release: &Release,
        to: &Path,
        goes_on: &mut dyn FnMut(u64) -> bool,
    ) -> Result<(), Trouble>;

    /// What time it was by its clock at its last answer, and when that came.
    fn time(&self) -> Option<(Instant, SystemTime)> {
        None
    }
}
