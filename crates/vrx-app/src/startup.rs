//! VRX opens by itself when the user signs in to their computer, if they want that.
//! All this leaves on the computer is one entry under VRX's own name.

use std::{env, io, path::Path};

#[cfg(not(any(windows, target_os = "macos")))]
use crate::start::IS_RELEASED;
#[cfg(any(not(any(windows, target_os = "macos")), test))]
use crate::start::NAME;

/// What VRX is started with then.
const BY_ITSELF: &str = "--launched-at-login";

/// Whether the computer started this VRX, not the user. Only the first word counts: when
/// VRX 1 opens this one after an update, what that was started with comes behind others.
pub fn was_by_itself() -> bool {
    env::args().nth(1).is_some_and(|word| word == BY_ITSELF)
}

/// Whether VRX opens by itself. `None` when this one cannot: one that is still being
/// worked on would leave its entry behind.
pub fn is_on(name: &str) -> Option<bool> {
    let program = program()?;
    Some(system::is_on(name, &program).unwrap_or(false))
}

/// Puts the entry there or takes it away.
pub fn turn(name: &str, on: bool) -> io::Result<()> {
    let program = program().ok_or(io::ErrorKind::Unsupported)?;
    if on {
        system::put(name, &program)?;
        system::allow(name)
    } else {
        system::remove(name)
    }
}

/// What VRX 1 called its entry on Linux.
#[cfg(not(any(windows, target_os = "macos")))]
const FIRST: &str = "vrx";

/// Makes the entry start this VRX, which may be somewhere else than the last one.
/// Whoever turned it off on the computer itself, or took it away, keeps it that way.
pub fn renew(name: &str) -> io::Result<()> {
    #[cfg(not(any(windows, target_os = "macos")))]
    if IS_RELEASED && program().is_some() {
        system::take_over(FIRST, name)?;
    }
    match program() {
        Some(program) if system::may_renew(name) => system::put(name, &program),
        Some(_) | None => Ok(()),
    }
}

fn program() -> Option<String> {
    if cfg!(debug_assertions) {
        return None;
    }
    // An AppImage is only unpacked while it runs.
    let program = vrx_updates::image().or_else(|| env::current_exe().ok())?;
    // When a newer one took its place, this one may be nowhere anymore.
    plain(&program).filter(|_| program.is_file())
}

/// The way to a program, if an entry can say it.
fn plain(program: &Path) -> Option<String> {
    let program = program.to_str()?;
    let is_plain = !program
        .chars()
        .any(|letter| letter.is_control() || letter == '"');
    is_plain.then(|| program.to_owned())
}

#[cfg(windows)]
mod system {
    use std::io;

    use windows_registry::{CURRENT_USER, Key};

    use super::BY_ITSELF;

    const ENTRIES: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    /// Where Windows notes what the user turned off in its own settings.
    const TURNED_OFF: &str =
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";

    fn command(program: &str) -> String {
        format!("\"{program}\" {BY_ITSELF}")
    }

    pub fn is_on(name: &str, program: &str) -> io::Result<bool> {
        let entry = CURRENT_USER.open(ENTRIES)?.get_string(name)?;
        let noted = CURRENT_USER
            .open(TURNED_OFF)
            .and_then(|key| key.get_value(name));
        // The first byte is odd for what is off.
        let is_off = noted.is_ok_and(|noted| noted.first().is_some_and(|byte| byte % 2 == 1));
        Ok(entry == command(program) && !is_off)
    }

    /// What the user turned off stays off, whatever the entry says.
    pub fn may_renew(name: &str) -> bool {
        let entries = CURRENT_USER.open(ENTRIES);
        entries.is_ok_and(|entries| entries.get_type(name).is_ok())
    }

    pub fn put(name: &str, program: &str) -> io::Result<()> {
        let entries = CURRENT_USER.create(ENTRIES)?;
        Ok(entries.set_string(name, command(program))?)
    }

    pub fn allow(name: &str) -> io::Result<()> {
        // Windows makes this place when somebody turns something off.
        if CURRENT_USER.open(TURNED_OFF).is_err() {
            return Ok(());
        }
        let noted = CURRENT_USER.options().read().write().open(TURNED_OFF)?;
        remove_from(&noted, name)
    }

    /// Notes that the user turned it off, as Windows does.
    #[cfg(test)]
    pub fn turn_off(name: &str) -> io::Result<()> {
        let noted = CURRENT_USER.create(TURNED_OFF)?;
        let off = [3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        Ok(noted.set_bytes(name, windows_registry::Type::Bytes, &off)?)
    }

    pub fn remove(name: &str) -> io::Result<()> {
        remove_from(&CURRENT_USER.create(ENTRIES)?, name)
    }

    fn remove_from(key: &Key, name: &str) -> io::Result<()> {
        if key.get_type(name).is_err() {
            return Ok(());
        }
        Ok(key.remove_value(name)?)
    }
}

/// Everywhere else the entry is a file of its own.
#[cfg(not(windows))]
mod system {
    use std::{fs, io, path::PathBuf};

    #[cfg(not(target_os = "macos"))]
    use super::{
        desktop_entry as entry, desktop_entry_is_ours as is_ours, desktop_entry_starts as starts,
    };
    #[cfg(target_os = "macos")]
    use super::{
        launch_agent as entry, launch_agent_is_ours as is_ours, launch_agent_starts as starts,
    };

    #[cfg(target_os = "macos")]
    fn file(name: &str) -> Option<PathBuf> {
        Some(dirs::home_dir()?.join(format!("Library/LaunchAgents/{name}.plist")))
    }

    #[cfg(not(target_os = "macos"))]
    fn file(name: &str) -> Option<PathBuf> {
        Some(dirs::config_dir()?.join(format!("autostart/{name}.desktop")))
    }

    fn read(name: &str) -> io::Result<String> {
        fs::read_to_string(file(name).ok_or(io::ErrorKind::NotFound)?)
    }

    pub fn is_on(name: &str, program: &str) -> io::Result<bool> {
        let entry = read(name)?;
        Ok(starts(&entry, program) && !super::is_turned_off(&entry))
    }

    pub fn may_renew(name: &str) -> bool {
        read(name).is_ok_and(|entry| is_ours(&entry) && !super::is_turned_off(&entry))
    }

    /// Without this there would be two entries, or one that starts a file which is gone.
    /// Whether it is turned off comes along.
    #[cfg(not(target_os = "macos"))]
    pub fn take_over(first: &str, name: &str) -> io::Result<()> {
        if !read(first).is_ok_and(|entry| is_ours(&entry)) {
            return Ok(());
        }
        if read(name).is_ok() {
            return remove(first);
        }
        let places = file(first).zip(file(name));
        let (from, to) = places.ok_or(io::ErrorKind::NotFound)?;
        fs::rename(from, to)
    }

    pub fn put(name: &str, program: &str) -> io::Result<()> {
        if is_on(name, program).unwrap_or(false) {
            return Ok(());
        }
        if read(name).is_ok_and(|entry| !is_ours(&entry)) {
            return Err(io::ErrorKind::AlreadyExists.into());
        }
        let file = file(name).ok_or(io::ErrorKind::NotFound)?;
        if let Some(folder) = file.parent() {
            fs::create_dir_all(folder)?;
        }
        fs::write(file, entry(name, program))
    }

    /// The file is all there is.
    pub fn allow(_name: &str) -> io::Result<()> {
        Ok(())
    }

    /// What somebody else put there stays.
    pub fn remove(name: &str) -> io::Result<()> {
        if read(name).is_ok_and(|entry| !is_ours(&entry)) {
            return Ok(());
        }
        match fs::remove_file(file(name).ok_or(io::ErrorKind::NotFound)?) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
            removed => removed,
        }
    }
}

/// Whether somebody turned an entry off in their desktop's own settings. GNOME writes
/// one of these into it, the others write the other.
#[cfg(any(not(windows), test))]
fn is_turned_off(entry: &str) -> bool {
    let mut lines = entry.lines().map(|line| line.replace(' ', ""));
    lines.any(|line| {
        line.eq_ignore_ascii_case("Hidden=true")
            || line.eq_ignore_ascii_case("X-GNOME-Autostart-enabled=false")
    })
}

#[cfg(any(target_os = "macos", test))]
fn launch_agent_line(word: &str) -> String {
    let word = word.replace('&', "&amp;").replace('<', "&lt;");
    format!("<string>{word}</string>")
}

/// Whether an entry starts this program.
#[cfg(any(target_os = "macos", test))]
fn launch_agent_starts(entry: &str, program: &str) -> bool {
    let line = launch_agent_line(program);
    entry.lines().any(|one| one.trim() == line)
}

/// Nobody else writes one with this name.
#[cfg(target_os = "macos")]
const fn launch_agent_is_ours(_entry: &str) -> bool {
    true
}

#[cfg(any(target_os = "macos", test))]
fn launch_agent(name: &str, program: &str) -> String {
    let program = launch_agent_line(program);
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>{name}</string>
	<key>ProgramArguments</key>
	<array>
		{program}
		<string>{BY_ITSELF}</string>
	</array>
	<key>RunAtLoad</key>
	<true/>
</dict>
</plist>
"#
    )
}

/// Tells VRX's own entry from one that the user or another program wrote. VRX 1 had
/// the same.
#[cfg(any(not(any(windows, target_os = "macos")), test))]
const OURS: &str = "X-VRX-Managed=true";

#[cfg(any(not(any(windows, target_os = "macos")), test))]
fn desktop_entry_is_ours(entry: &str) -> bool {
    entry.lines().any(|line| line.trim() == OURS)
}

#[cfg(any(not(any(windows, target_os = "macos")), test))]
fn desktop_entry(_name: &str, program: &str) -> String {
    let lines = desktop_entry_lines(program).join("\n");
    format!(
        "[Desktop Entry]\nType=Application\nVersion=1.0\nName={NAME}\n{lines}\n\
         Terminal=false\n{OURS}\n"
    )
}

/// Whether an entry starts this program, and only when it is there. A desktop can add lines
/// of its own to one.
#[cfg(any(not(any(windows, target_os = "macos")), test))]
fn desktop_entry_starts(entry: &str, program: &str) -> bool {
    let has = |line: &String| entry.lines().any(|one| one.trim() == line);
    desktop_entry_lines(program).iter().all(has)
}

/// What to start, and the file that has to be there for it. Without that, a desktop leaves
/// the entry alone: nobody takes it away together with a package or an AppImage. The quotes
/// and signs are as the Desktop Entry Specification wants them.
#[cfg(any(not(any(windows, target_os = "macos")), test))]
fn desktop_entry_lines(program: &str) -> [String; 2] {
    let mut quoted = String::new();
    for letter in program.chars() {
        match letter {
            '%' => quoted.push_str("%%"),
            '\\' => quoted.push_str(r"\\\\"),
            '`' | '$' => {
                quoted.push_str(r"\\");
                quoted.push(letter);
            }
            _ => quoted.push(letter),
        }
    }
    [
        format!("Exec=\"{quoted}\" {BY_ITSELF}"),
        format!("TryExec={}", program.replace('\\', r"\\")),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_vrx_that_is_worked_on_leaves_nothing_behind() {
        assert_eq!(is_on("VRX.Test"), None);
        assert!(turn("VRX.Test", true).is_err());
        assert!(renew("VRX.Test").is_ok());
        assert!(!was_by_itself());
    }

    #[test]
    fn an_entry_says_where_vrx_is() {
        let entry = desktop_entry("VRX.Test", r"/home/a b/100%/$x\y/vrx");
        let line = r#"Exec="/home/a b/100%%/\\$x\\\\y/vrx" --launched-at-login"#;
        assert!(entry.lines().any(|one| one == line), "{entry}");
        let line = r"TryExec=/home/a b/100%/$x\\y/vrx";
        assert!(entry.lines().any(|one| one == line), "{entry}");
        let entry = launch_agent("VRX.Test", "/Users/a & b/vrx");
        assert!(entry.contains("<string>/Users/a &amp; b/vrx</string>"));
        assert!(entry.contains("<string>--launched-at-login</string>"));
    }

    #[test]
    fn what_was_turned_off_on_the_desktop_stays_off() {
        let entry = desktop_entry("VRX.Test", "/home/a/vrx");
        assert!(desktop_entry_starts(&entry, "/home/a/vrx"));
        assert!(!desktop_entry_starts(&entry, "/home/b/vrx"));
        let with = |line: &str| format!("{entry}{line}\n");
        let kept = with("X-GNOME-Autostart-enabled=true");
        assert!(!is_turned_off(&kept) && desktop_entry_starts(&kept, "/home/a/vrx"));
        for line in [
            "Hidden=true",
            "Hidden = true",
            "X-GNOME-Autostart-enabled=false",
        ] {
            assert!(is_turned_off(&with(line)), "{line}");
        }
        let entry = launch_agent("VRX.Test", "/Users/a & b/vrx");
        assert!(launch_agent_starts(&entry, "/Users/a & b/vrx"));
        assert!(!launch_agent_starts(&entry, "/Users/a/vrx") && !is_turned_off(&entry));
    }

    /// As VRX 1 wrote it.
    #[test]
    fn it_knows_its_own_entries() {
        let first = "[Desktop Entry]\nType=Application\nVersion=1.0\nName=VRX\n\
                     Exec=\"/home/a/vrx-1.6.0-x86_64.AppImage\" --launched-at-login\n\
                     Terminal=false\nX-GNOME-Autostart-enabled=true\nX-VRX-Managed=true\n";
        assert!(desktop_entry_is_ours(first) && !is_turned_off(first));
        // It has to be written anew, also when its program is where this one is.
        let program = "/home/a/vrx-1.6.0-x86_64.AppImage";
        assert!(!desktop_entry_starts(first, program));
        let now = desktop_entry("VRX.Test", program);
        assert!(desktop_entry_starts(&now, program));
        assert!(desktop_entry_is_ours(&desktop_entry("VRX.Test", "/vrx")));
        for theirs in ["", "[Desktop Entry]\nExec=vrx\n#X-VRX-Managed=true"] {
            assert!(!desktop_entry_is_ours(theirs));
        }
    }

    #[test]
    fn a_strange_way_is_in_no_entry() {
        assert_eq!(plain(Path::new("/a b/vrx")).as_deref(), Some("/a b/vrx"));
        for way in ["/a\nExec=b", "C:\\a\" b"] {
            assert_eq!(plain(Path::new(way)), None);
        }
    }

    /// The real place of the desktop, under names only this test has.
    #[cfg(target_os = "linux")]
    #[test]
    fn the_entry_of_the_first_vrx_becomes_this_ones() {
        let [first, name] =
            ["first", "now"].map(|it| format!("VRX.Test.{it}.{}", std::process::id()));
        let file = |name| {
            dirs::config_dir()
                .unwrap()
                .join(format!("autostart/{name}.desktop"))
        };
        system::put(&first, "/gone").unwrap();
        system::take_over(&first, &name).unwrap();
        assert!(!file(&first).exists() && system::may_renew(&name));
        system::put(&name, "/vrx").unwrap();
        assert!(system::is_on(&name, "/vrx").unwrap());

        // This one's own counts when there are both.
        system::put(&first, "/gone").unwrap();
        system::take_over(&first, &name).unwrap();
        assert!(!file(&first).exists() && system::is_on(&name, "/vrx").unwrap());
        system::remove(&name).unwrap();

        // Turned off stays turned off, and what is not VRX's stays as it is.
        let off = desktop_entry(&first, "/gone") + "Hidden=true\n";
        std::fs::write(file(&first), &off).unwrap();
        system::take_over(&first, &name).unwrap();
        assert!(!system::may_renew(&name) && !system::is_on(&name, "/gone").unwrap());
        system::remove(&name).unwrap();
        let theirs = "[Desktop Entry]\nExec=vrx\n";
        std::fs::write(file(&first), theirs).unwrap();
        system::take_over(&first, &name).unwrap();
        system::remove(&first).unwrap();
        assert!(system::put(&first, "/vrx").is_err());
        assert_eq!(std::fs::read_to_string(file(&first)).unwrap(), theirs);
        assert!(!file(&name).exists());
        std::fs::remove_file(file(&first)).unwrap();
    }

    /// The real place of Windows, under a name only this test has.
    #[cfg(windows)]
    #[test]
    fn windows_keeps_the_entry_until_it_goes() {
        let name = format!("VRX.Test.{}", std::process::id());
        assert!(!system::is_on(&name, "vrx").unwrap_or(false));
        system::put(&name, "vrx").unwrap();
        system::allow(&name).unwrap();
        assert!(system::is_on(&name, "vrx").unwrap());
        assert!(!system::is_on(&name, "another").unwrap());
        assert!(system::may_renew(&name));
        system::turn_off(&name).unwrap();
        system::put(&name, "vrx").unwrap();
        assert!(!system::is_on(&name, "vrx").unwrap());
        system::allow(&name).unwrap();
        assert!(system::is_on(&name, "vrx").unwrap());
        system::remove(&name).unwrap();
        system::remove(&name).unwrap();
        assert!(!system::may_renew(&name));
        assert!(!system::is_on(&name, "vrx").unwrap_or(false));
    }
}
