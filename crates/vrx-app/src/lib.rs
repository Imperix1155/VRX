//! VRX itself.
//!
//! - [`Store`] holds everything the app knows: the data, the settings, and which
//!   page and popup are open. Whoever changes it goes through its functions,
//!   which redraw the windows.
//! - `accounts.rs` is who is signed in where. `link.rs` keeps the live
//!   connection and the list of friends of each account, `asks.rs` gets what the
//!   open page needs, `acts.rs` and `play.rs` do what the user pressed for.
//!   What waits for a platform happens away from the window.
//! - `alerts.rs` says on the computer itself what friends do. `start.rs` starts
//!   VRX and keeps it going beside the clock when its window is closed.
//! - `history/` has what friends did and which rooms the user was in, on this
//!   computer. `rooms.rs` follows the user from room to room for it.
//! - `pages/` has one file per page and `details/` one per drawer or sheet. They
//!   place pieces from `vrx_ui::kit`.
//! - `pretend.rs` and `sample.rs` stand in for the platforms in pictures and
//!   tests. The real app is built without them.

mod account_notes;
mod accounts;
mod acts;
mod alerts;
mod arrange;
mod asks;
mod background;
mod backups;
mod data;
mod details;
mod events;
mod favorites;
mod files;
#[cfg(target_os = "linux")]
mod first;
mod headset;
mod history;
mod identities;
mod knock;
mod licenses;
mod link;
mod linked;
mod live;
mod logbook;
mod my_profile;
mod notices;
mod pages;
mod people;
mod pictures;
#[cfg(windows)]
mod pipe;
mod play;
mod popups;
#[cfg(feature = "pretend")]
pub mod pretend;
mod report;
mod rooms;
#[cfg(feature = "pretend")]
mod sample;
mod settings;
mod shell;
mod start;
mod startup;
mod store;
mod system;
mod tray;
mod undone;
mod updates;
mod words;
mod worlds;

pub use accounts::{Accounts, Held, Standing, Trouble};
pub use acts::Parting;
pub use alerts::{About, Alert, AlertKind, WhoAlerts};
pub use arrange::PointedAt;
pub use asks::{Answer, Asks};
pub use background::Background;
pub use backups::{Backup, Backups, Why};
pub use data::{Data, HotRoom, Key};
#[cfg(target_os = "linux")]
pub use first::is_part_of_first;
pub use history::KeepFor;
pub use link::Links;
pub use linked::{Account, Kept, Linked};
#[cfg(all(windows, feature = "pretend"))]
pub use pipe::hand_over;
#[cfg(windows)]
pub use pipe::talks_to_game;
#[cfg(all(windows, feature = "pretend"))]
pub use play::{Chance, Handed};
pub use play::{Destination, Lead, OpenGame, Play, Ways};
pub use report::starts;
pub use settings::{
    BeganAnew, Block, DashboardSection, JoinIn, Known, Motion, Personal, Quiet, Settings,
    SettingsFile, Theme, WithComputer,
};
pub use shell::Shell;
#[cfg(feature = "pretend")]
pub use start::set_up_sample;
pub use start::{open_app, open_window, show_window, stay};
pub use store::{Choosing, Details, PageId, Part, Popup, SettingsTab, SetupStep, Store};
pub use updates::{Failed, Now, Updates};
