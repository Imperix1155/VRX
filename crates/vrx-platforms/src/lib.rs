//! The edge of VRX: everything VRChat and ChilloutVR send is read here and
//! nowhere else.
//!
//! Each platform has a `wire` module with its raw values as named constants,
//! and parsers that turn them into `vrx-core` enums. Platform values are
//! untrusted: a parser never panics and never invents a status or a place to
//! join.
//!
//! Each also has an [`Adapter`], which is all VRX can do there. Its requests go
//! through one `Connection`, which keeps to [`limits`]. Everything in this crate
//! waits for its answer, so call it away from the window.

use std::sync::Arc;

use vrx_core::Platform;

mod account;
mod adapter;
mod caller;
pub mod chilloutvr;
mod connection;
mod download;
mod elsewhere;
mod gate;
pub mod limits;
#[cfg(test)]
mod pretend;
mod socket;
mod vault;
pub mod vrchat;

pub use account::{Account, CodeFrom, Problem, Session, Step, Waiting};
pub use adapter::{
    Adapter, Belongings, Counts, Favorites, Few, Found, Friends, Game, GameLog, Here, Known,
    LinkTo, LogLine, Logged, LooksUp, Me, News, Notes, OtherApp, People, Play, Regrouped, Roster,
    Saved, SignIn, WorldList, Worlds,
};
pub use caller::{Caller, Sent, Stop, Urgency};
pub use connection::CHECKED;
pub use elsewhere::{Elsewhere, Folders, NotFound};
pub use gate::{Asked, with_jitter};
pub use vault::{MemoryVault, SystemVault, Vault, VaultClosed};

/// The way to a platform. Keep one for as long as VRX runs: it remembers when it
/// last asked something, and whether the platform wants VRX to wait.
pub fn adapter(platform: Platform) -> Arc<dyn Adapter> {
    match platform {
        Platform::VrChat => Arc::new(vrchat::VrChat::new()),
        Platform::ChilloutVr => Arc::new(chilloutvr::ChilloutVr::new()),
    }
}
