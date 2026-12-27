use std::{borrow::Cow, sync::Arc};

use gpui::{App, BorrowAppContext, Global, RenderImage};
use vrx_core::{ActivePlatforms, Platform};

use crate::{
    labels::{AccessWords, Language, Words},
    tokens::{FROST_DEFAULT, Fade, Glow, Themed},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Mode {
    Dark,
    Light,
}

impl Mode {
    pub fn pick<T>(self, value: Themed<T>) -> T {
        match self {
            Self::Dark => value.dark,
            Self::Light => value.light,
        }
    }
}

/// The choices every component reads. One per app: set it once at startup with
/// `cx.set_global(Ui::default())`, and change it with [`Ui::change`].
#[derive(Clone, Debug)]
pub struct Ui {
    pub mode: Mode,
    pub glow: Glow,
    /// The user's own picture behind everything, and how much it fades.
    pub background: Option<Arc<RenderImage>>,
    pub fade: Fade,
    /// Percent, from `FROST_LEAST` to `FROST_MOST`.
    pub frost: u8,
    pub platforms: ActivePlatforms,
    /// The one platform picked in the filter at the top, or `None` for all.
    pub only: Option<Platform>,
    pub language: Language,
    pub access_words: AccessWords,
}

impl Global for Ui {}

impl Ui {
    /// Whether pages show things from `platform` right now: it is on, and the
    /// filter at the top lets it through.
    pub fn shows(&self, platform: Platform) -> bool {
        self.platforms.contains(platform) && self.only.is_none_or(|only| only == platform)
    }

    /// The first and last platform whose colors stand for what is shown.
    pub fn shown_ends(&self) -> (Platform, Platform) {
        self.only
            .map_or_else(|| self.platforms.ends(), |only| (only, only))
    }

    /// Turns platforms on or off. A platform that is off leaves nothing behind,
    /// so the filter lets go of it too.
    pub fn set_platforms(&mut self, platforms: ActivePlatforms) {
        let keep = |only: &Platform| platforms.contains(*only) && !platforms.is_mono();
        self.only = self.only.filter(keep);
        self.platforms = platforms;
    }

    /// Picks the words of the language in use.
    pub const fn say(&self, words: Words) -> &'static str {
        words.in_language(self.language)
    }

    /// Changes a setting and redraws every window.
    pub fn change(cx: &mut App, change: impl FnOnce(&mut Self)) {
        cx.update_global(|ui: &mut Self, _| change(ui));
        cx.refresh_windows();
    }
}

impl Default for Ui {
    fn default() -> Self {
        Self {
            mode: Mode::Dark,
            glow: Glow::Standard,
            background: None,
            fade: Fade::Medium,
            frost: FROST_DEFAULT,
            platforms: ActivePlatforms::all(),
            only: None,
            language: Language::English,
            access_words: AccessWords::Of(Platform::ALL[0]),
        }
    }
}

/// Registers Inter and VT323. Call once, before the first window opens.
pub fn load_fonts(cx: &App) -> gpui::Result<()> {
    cx.text_system().add_fonts(vec![
        Cow::Borrowed(include_bytes!("../assets/fonts/Inter-Regular.ttf")),
        Cow::Borrowed(include_bytes!("../assets/fonts/Inter-Medium.ttf")),
        Cow::Borrowed(include_bytes!("../assets/fonts/Inter-SemiBold.ttf")),
        Cow::Borrowed(include_bytes!("../assets/fonts/Inter-Bold.ttf")),
        Cow::Borrowed(include_bytes!("../assets/fonts/Inter-ExtraBold.ttf")),
        Cow::Borrowed(include_bytes!("../assets/fonts/VT323-Regular.ttf")),
    ])
}

/// macOS thickens words unless an app says no. Windows and Linux do not, so
/// without this the same weight looks bolder on a Mac. Call it before the first
/// word is drawn. macOS remembers the answer among this program's own
/// preferences.
pub fn draw_words_as_designed() {
    #[cfg(target_os = "macos")]
    {
        use objc2_foundation::{NSUserDefaults, ns_string};
        NSUserDefaults::standardUserDefaults()
            .setInteger_forKey(0, ns_string!("AppleFontSmoothing"));
    }
}
