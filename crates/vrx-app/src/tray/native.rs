//! The icon on Windows and macOS.

use std::sync::Arc;

use async_channel::Sender;
use tray_icon::{
    Icon as Picture, MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent,
    menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem},
};

use super::Wish;
use crate::start::NAME;

const WINDOW: &str = "window";
const QUIT: &str = "quit";

pub struct Icon {
    icon: TrayIcon,
    window: MenuItem,
    quit: MenuItem,
}

impl Icon {
    pub fn new(say: Sender<Wish>) -> Option<Self> {
        let window = MenuItem::with_id(WINDOW, "", true, None);
        let quit = MenuItem::with_id(QUIT, "", true, None);
        let menu = Menu::with_items(&[&window, &PredefinedMenuItem::separator(), &quit]).ok()?;
        // Whoever listens comes before the icon. After its first news, nobody new can.
        let clicks = say.clone();
        TrayIconEvent::set_event_handler(Some(move |event| {
            if cfg!(windows) && is_a_click(&event) {
                clicks.try_send(Wish::Show).ok();
            }
        }));
        MenuEvent::set_event_handler(Some(Arc::new(move |event: MenuEvent| {
            let wish = if event.id == QUIT {
                Wish::Quit
            } else {
                Wish::ShowOrHide
            };
            say.try_send(wish).ok();
        })));
        let icon = TrayIconBuilder::new()
            .with_menu(Box::new(menu))
            // On Windows a click shows the window, and the other button the menu.
            .with_menu_on_left_click(cfg!(target_os = "macos"))
            // When VRX starts before the taskbar is there, this is what the icon comes with.
            .with_tooltip(NAME)
            .with_icon(picture()?)
            .build()
            .ok()?;
        Some(Self { icon, window, quit })
    }

    #[expect(clippy::unused_self, reason = "it can be gone on Linux")]
    pub const fn is_there(&self) -> bool {
        true
    }

    pub fn say(&self, name: &str, window: &str, quit: &str) {
        self.icon.set_tooltip(Some(name)).ok();
        self.window.set_text(window);
        self.quit.set_text(quit);
    }
}

fn is_a_click(event: &TrayIconEvent) -> bool {
    matches!(
        event,
        TrayIconEvent::Click {
            button: MouseButton::Left,
            button_state: MouseButtonState::Up,
            ..
        }
    )
}

/// The program's own icon has a picture for every size. Without one named here, Windows
/// says which it shows beside the clock, on whatever screen VRX's window is.
#[cfg(windows)]
fn picture() -> Option<Picture> {
    /// Its number in `assets/windows/vrx.rc`.
    const NUMBER: u16 = 1;
    Picture::from_resource(NUMBER, None).ok()
}

#[cfg(target_os = "macos")]
fn picture() -> Option<Picture> {
    let picture = image::load_from_memory(include_bytes!("../../assets/tray.png")).ok()?;
    let picture = picture.into_rgba8();
    let (width, height) = picture.dimensions();
    Picture::from_rgba(picture.into_raw(), width, height).ok()
}
