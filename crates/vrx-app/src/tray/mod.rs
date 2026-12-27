//! VRX's icon beside the clock. While it is there, VRX goes on after its window is
//! closed, so that alerts still come.

use async_channel::Sender;
use gpui::Task;

#[cfg(any(windows, target_os = "macos"))]
mod native;
#[cfg(any(windows, target_os = "macos"))]
use native::Icon;
#[cfg(not(any(windows, target_os = "macos")))]
mod linux;
#[cfg(not(any(windows, target_os = "macos")))]
use linux::Icon;

/// What the user wants from the icon, or what became of it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Wish {
    Show,
    /// Whichever the window is not.
    ShowOrHide,
    Quit,
    /// The icon came or went, because the panel it is in did.
    LookAgain,
}

/// The icon goes when this does.
pub struct Tray {
    icon: Icon,
    /// What happens when nobody can see it for a while.
    pub misses: Task<()>,
}

impl Tray {
    /// `None` when the computer has no place for an icon.
    pub fn new(say: Sender<Wish>) -> Option<Self> {
        Some(Self {
            icon: Icon::new(say)?,
            misses: Task::ready(()),
        })
    }

    /// Whether anybody can see it.
    pub fn is_there(&self) -> bool {
        self.icon.is_there()
    }

    /// What it is called, and what is in its menu.
    pub fn say(&self, name: &str, window: &str, quit: &str) {
        self.icon.say(name, window, quit);
    }
}
