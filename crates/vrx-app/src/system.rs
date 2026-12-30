//! What VRX asks the computer itself.

use std::{
    env, io,
    path::{Path, PathBuf},
    process::Command,
};

use gpui::{App, PathPromptOptions, Task, Window};
use vrx_platforms::{Folders, Game};
use vrx_ui::Mode;
use vrx_updates::{Installed, Pack, Packed, Trouble};

use crate::{
    alerts::Alert,
    headset::{self, StaysFor},
    logbook,
    notices::Notices,
    play::{Chance, Computer, Handed},
    report::{self, Meter},
    start::{IDENTITY, IS_RELEASED},
    startup,
};

/// Makes the bar at the top of a window light or dark on Windows, where GPUI only has it
/// follow the computer.
#[cfg(windows)]
pub fn color_title_bar(window: &Window, mode: Mode) {
    // Calling Windows itself needs `unsafe`. This is somebody else's safe way to do it, and
    // on Windows 11 it brings an effect behind the bar along, which goes again at once.
    // Windows 10 has no such effect, so both say there that they did not work.
    window_vibrancy::apply_tabbed(window, Some(mode == Mode::Dark)).ok();
    window_vibrancy::clear_tabbed(window).ok();
}

#[cfg(not(windows))]
pub const fn color_title_bar(_window: &Window, _mode: Mode) {}

/// This computer, with the games on it.
pub struct ThisComputer {
    /// This VRX is the one that saves the settings. Another one that is open too
    /// leaves alone what the computer keeps for them.
    keeps_settings: bool,
    /// From when it started: a newer VRX may be in its place by now.
    came_as: Option<Pack>,
    /// Where a newer VRX can take the place of this one.
    installed: Option<Installed>,
    notices: Notices,
}

impl ThisComputer {
    pub fn new(keeps_settings: bool) -> Self {
        // What comes is VRX itself, so it never takes the place of a preview.
        let takes_updates = IS_RELEASED && keeps_settings;
        Self {
            keeps_settings,
            came_as: vrx_updates::came_as(),
            installed: takes_updates.then(Installed::here).flatten(),
            notices: Notices::default(),
        }
    }
}

impl Computer for ThisComputer {
    /// No game runs on macOS.
    fn open_games(&self, games: &[Game]) -> Option<Vec<Game>> {
        let running = if cfg!(target_os = "windows") {
            let answer = run("tasklist", &["/FO", "CSV", "/NH"]);
            listed(&answer?)
        } else if cfg!(target_os = "linux") {
            linux_processes()?
        } else {
            Vec::new()
        };
        let of = |name: String| {
            let mut games = games.iter();
            games.find(|game| name.eq_ignore_ascii_case(game.process))
        };
        Some(running.into_iter().filter_map(of).copied().collect())
    }

    #[cfg(windows)]
    fn hand_over(&self, game: &Game, link: &str, chance: &Chance) -> Handed {
        let me = std::env::current_exe().ok();
        let line = me.zip(game.pipe);
        line.map_or(Handed::Not, |(me, pipe)| {
            crate::pipe::hand_over(&me, pipe, link, chance)
        })
    }

    /// Elsewhere the game runs in a world of its own, where VRX cannot reach it.
    #[cfg(not(windows))]
    fn hand_over(&self, _game: &Game, _link: &str, _chance: &Chance) -> Handed {
        Handed::Not
    }

    fn reaches_games(&self) -> bool {
        cfg!(windows)
    }

    fn open(&self, link: &str, cx: &App) {
        cx.open_url(link);
    }

    #[cfg(windows)]
    fn has_steam(&self) -> bool {
        // What Windows opens its links with.
        let opens = r"steam\shell\open\command";
        windows_registry::CLASSES_ROOT.open(opens).is_ok()
    }

    /// Elsewhere nothing says it, so VRX tries.
    #[cfg(not(windows))]
    fn has_steam(&self) -> bool {
        true
    }

    fn starts_vrx(&self) -> Option<bool> {
        startup::is_on(IDENTITY).filter(|_| self.keeps_settings)
    }

    fn start_vrx(&self, starts: bool) -> bool {
        self.keeps_settings && startup::turn(IDENTITY, starts).is_ok()
    }

    fn pick_file(&self, cx: &App) -> Task<Option<PathBuf>> {
        pick(false, cx)
    }

    fn pick_folder(&self, cx: &App) -> Task<Option<PathBuf>> {
        pick(true, cx)
    }

    fn folders(&self) -> Option<Folders> {
        // Only Windows says where programs are.
        let programs = ["ProgramFiles(x86)", "ProgramFiles"].iter();
        let programs = programs.filter_map(env::var_os).map(PathBuf::from);
        Some(Folders {
            apps: dirs::config_dir()?,
            home: dirs::home_dir()?,
            programs: programs.collect(),
        })
    }

    fn save_as(&self, name: &str, cx: &App) -> Task<Option<PathBuf>> {
        let folder = dirs::document_dir().or_else(dirs::home_dir);
        let picked = cx.prompt_for_new_path(&folder.unwrap_or_default(), Some(name));
        cx.spawn(async move |_| said(picked.await.ok()?))
    }

    fn alert(&self, alert: &Alert, cx: &App) {
        self.notices.show(alert, cx);
    }

    fn alert_in_vr(&self, alert: &Alert, stays_for: StaysFor) -> bool {
        headset::show(alert, stays_for)
    }

    fn show_log(&self, cx: &App) -> bool {
        let file = logbook::file().filter(|file| file.exists());
        if let Some(file) = &file {
            cx.reveal_path(file);
        }
        file.is_some()
    }

    fn system(&self) -> String {
        report::system()
    }

    /// GPUI does not know. A computer that gives no answer gets full motion.
    fn reduces_motion(&self) -> bool {
        if cfg!(target_os = "macos") {
            let answer = run(
                "defaults",
                &["read", "com.apple.universalaccess", "reduceMotion"],
            );
            answer.is_some_and(|answer| answer.trim() == "1")
        } else if cfg!(target_os = "windows") {
            let desktop = r"HKCU\Control Panel\Desktop";
            run("reg", &["query", desktop, "/v", "UserPreferencesMask"])
                .is_some_and(|answer| animations_are_off(&answer))
        } else {
            let schema = "org.gnome.desktop.interface";
            run("gsettings", &["get", schema, "enable-animations"])
                .is_some_and(|answer| answer.trim() == "false")
        }
    }

    fn came_as(&self) -> Option<Pack> {
        self.came_as
    }

    fn pack(&self) -> Option<Pack> {
        self.installed.as_ref().map(Installed::pack)
    }

    fn prepare(
        &self,
        file: &Path,
        packed: &Packed,
        goes_on: &dyn Fn() -> bool,
    ) -> Result<Option<PathBuf>, Trouble> {
        let installed = self.installed.as_ref().ok_or(Trouble::Stopped)?;
        installed.prepare(file, packed, goes_on)
    }

    fn install(&self, file: &Path, packed: &Packed, opens: bool) -> Result<(), Trouble> {
        let installed = self.installed.as_ref().ok_or(Trouble::Stopped)?;
        installed.install(file, packed, opens)
    }

    fn meter(&self) -> Meter {
        report::meter()
    }
}

/// Lets the user pick one folder, or one file.
fn pick(folder: bool, cx: &App) -> Task<Option<PathBuf>> {
    let picked = cx.prompt_for_paths(PathPromptOptions {
        files: !folder,
        directories: folder,
        multiple: false,
        prompt: None,
    });
    cx.spawn(async move |_| said(picked.await.ok()?)?.pop())
}

/// What the user picked. A small desktop on Linux may have nothing to pick with.
fn said<T>(picked: anyhow::Result<Option<T>>) -> Option<T> {
    picked
        .inspect_err(|_| logbook::write("The computer has no window to pick a file in"))
        .ok()?
}

/// The names of the programs in what `tasklist` says: the first of the quoted
/// words on every line.
fn listed(answer: &str) -> Vec<String> {
    let names = answer.lines().filter_map(|line| line.split('"').nth(1));
    names.map(str::to_owned).collect()
}

/// The most programs VRX looks at.
const MOST_PROCESSES: usize = 20_000;

/// Windows games on Linux keep their names. `None` when one of them did not say it.
fn linux_processes() -> Option<Vec<String>> {
    let mut names = Vec::new();
    for entry in std::fs::read_dir("/proc").ok()?.take(MOST_PROCESSES) {
        let entry = entry.ok()?;
        let is_number = |name: &str| name.bytes().all(|byte| byte.is_ascii_digit());
        if !entry.file_name().to_str().is_some_and(is_number) {
            continue;
        }
        match std::fs::read(entry.path().join("comm")) {
            Ok(name) => names.push(String::from_utf8_lossy(&name).trim().to_owned()),
            Err(why) if is_no_game(&why) => {}
            Err(_) => return None,
        }
    }
    Some(names)
}

/// Whether a program that did not say its name has just ended, or is somebody else's.
fn is_no_game(why: &io::Error) -> bool {
    const HAS_ENDED: i32 = 3;
    matches!(
        why.kind(),
        io::ErrorKind::NotFound | io::ErrorKind::PermissionDenied
    ) || why.raw_os_error() == Some(HAS_ENDED)
}

/// Windows keeps many switches in one value. "Animation effects" is the second
/// bit of the fifth byte.
fn animations_are_off(answer: &str) -> bool {
    let switches = answer.split_whitespace().last().unwrap_or_default();
    let fifth = switches.get(8..10);
    fifth
        .and_then(|byte| u8::from_str_radix(byte, 16).ok())
        .is_some_and(|byte| byte & 0b10 == 0)
}

/// Keeps a black console window from flashing up.
#[cfg(windows)]
pub fn hide(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(CREATE_NO_WINDOW);
}

/// What a program of the system answers. What VRX looks for in it is always in plain
/// letters, so nothing is lost when the rest cannot be read.
fn run(program: &str, arguments: &[&str]) -> Option<String> {
    let mut command = Command::new(program);
    command.args(arguments);
    #[cfg(windows)]
    hide(&mut command);
    let output = command.output().ok()?;
    let answer = String::from_utf8_lossy(&output.stdout).into_owned();
    output.status.success().then_some(answer)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_names_of_programs_on_windows() {
        let answer = "\"System\",\"4\",\"Services\",\"0\",\"144 K\"\r\n\
                      \"VRChat.exe\",\"812\",\"Console\",\"1\",\"2,104,332 K\"\r\n\r\nINFO: none";
        assert_eq!(listed(answer), ["System", "VRChat.exe"]);
    }

    /// `tasklist` writes as the console does, which is not the same letters everywhere: the
    /// byte 0xFF parts the thousands in Polish, 0x8A 0x81 says "KB" in Russian, and any
    /// program can have a name in Japanese.
    #[cfg(unix)]
    #[test]
    fn reads_the_names_of_programs_on_windows_in_any_language() {
        for before in [r#""\203Q.exe","4","Console","1","144 K"\r\n"#, ""] {
            for size in [r"2\377104 K", r"2\377104 \212\201"] {
                let answer = format!(r#"{before}"VRChat.exe","812","Console","1","{size}"\r\n"#);
                let answer = run("printf", &[&answer]).unwrap_or_default();
                let last = listed(&answer).pop();
                assert_eq!(last.as_deref(), Some("VRChat.exe"), "{answer}");
            }
        }
    }

    #[test]
    fn reads_the_animation_switch_on_windows() {
        let answer = |mask: &str| {
            format!(
                "\r\nHKEY_CURRENT_USER\\Control Panel\\Desktop\r\n    UserPreferencesMask    REG_BINARY    {mask}\r\n"
            )
        };
        assert!(!animations_are_off(&answer("9E1E078012000000")));
        assert!(animations_are_off(&answer("9012038010000000")));
        assert!(!animations_are_off("nothing useful"));
        assert!(!animations_are_off(""));
    }
}
