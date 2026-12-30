//! Puts a newer VRX in the place of the one that runs.

use std::{
    env,
    ffi::OsString,
    fs::{self, File, OpenOptions},
    io::{self, Seek},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Mutex, PoisonError},
    time::SystemTime,
};

use crate::{
    Pack, Packed, Trouble,
    packed::{copy, put},
};

/// What the installer leaves beside VRX. A copy that somebody only put there has none, and
/// the preview's has another name.
const UNINSTALLER: &str = "Uninstall vrx.exe";
/// What the installer is told: that this is not the first time, and then either to open
/// VRX in the end, or to show nothing at all.
const AND_OPENS: [&str; 2] = ["--updated", "--force-run"];
const AND_STAYS_AWAY: [&str; 2] = ["--updated", "/S"];

/// Where Debian and its relatives note which files came with the package `vrx`.
const PACKAGE_FILES: &str = "/var/lib/dpkg/info/vrx.list";
/// Asks the user for the password, and then runs something with the rights to install. It
/// must not ask in a terminal that nobody sees.
const ASKS: [&str; 2] = ["/usr/bin/pkexec", "--disable-internal-agent"];
/// How that ends when the user closes the window, and when it may not run anything.
const CLOSED: i32 = 126;
const NOT_ALLOWED: i32 = 127;
/// What it runs. The package comes in through a pipe to a place of the system's own, and is
/// checked there, right before it is installed.
const INSTALLS: &str = r#"
set -e
folder=$(mktemp -d)
trap 'rm -rf "$folder"' EXIT
cat > "$folder/vrx.deb"
echo "$1  $folder/vrx.deb" | sha512sum --check --status
export DEBIAN_FRONTEND=noninteractive
apt-get install --yes --no-remove -o DPkg::Lock::Timeout=60 "$folder/vrx.deb"
"#;

/// The VRX that runs, where a newer one can take its place.
#[derive(Debug)]
pub enum Installed {
    /// By the installer.
    Program,
    /// As one file. `was` is what VRX last knew of it: the one it started from, or a newer one
    /// that it put there itself.
    Image { file: PathBuf, was: Mutex<Seen> },
    /// As a package of the system. This is the program in it.
    Package { program: PathBuf },
}

/// What tells a file from another one that has its name later.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Seen {
    size: u64,
    changed: Option<SystemTime>,
    #[cfg(unix)]
    number: (u64, u64),
}

impl Seen {
    fn at(file: &Path) -> io::Result<Self> {
        let says = file.metadata()?;
        Ok(Self {
            size: says.len(),
            changed: says.modified().ok(),
            #[cfg(unix)]
            number: {
                use std::os::unix::fs::MetadataExt;
                (says.dev(), says.ino())
            },
        })
    }

    fn is_still(&self, file: &Path) -> Result<(), Trouble> {
        let is_it = Self::at(file).is_ok_and(|now| now == *self);
        is_it.then_some(()).ok_or(Trouble::Replaced)
    }
}

impl Installed {
    /// Ask when VRX starts. `None` when a newer one cannot take its place.
    pub fn here() -> Option<Self> {
        match came_as()? {
            Pack::Installer => Some(Self::Program),
            Pack::AppImage => Self::image(image()?),
            Pack::Deb => Self::package(env::current_exe().ok()?),
        }
    }

    fn image(file: PathBuf) -> Option<Self> {
        let was = Mutex::new(Seen::at(&file).ok()?);
        Some(Self::Image { file, was })
    }

    fn package(program: PathBuf) -> Option<Self> {
        let can_ask = Path::new(ASKS[0]).is_file();
        can_ask.then_some(Self::Package { program })
    }

    pub const fn pack(&self) -> Pack {
        match self {
            Self::Program => Pack::Installer,
            Self::Image { .. } => Pack::AppImage,
            Self::Package { .. } => Pack::Deb,
        }
    }

    /// Does what can be done while this VRX runs, so that it can still say what did not
    /// work. On Linux the newer one takes its place then, for a package after the user gave
    /// the password, and what to open next comes back. The installer is only looked at. The
    /// rest is up to [`Self::install`]. All of it takes a while, so `goes_on` says until the
    /// last moment whether the user still wants this one.
    pub fn prepare(
        &self,
        file: &Path,
        packed: &Packed,
        goes_on: &dyn Fn() -> bool,
    ) -> Result<Option<PathBuf>, Trouble> {
        match self {
            Self::Program => {
                packed.is_in(&mut hold(file)?)?;
                Ok(None)
            }
            Self::Image { file: image, was } => {
                replace(file, packed, image, was, goes_on)?;
                Ok(Some(image.clone()))
            }
            Self::Package { program } => {
                let [asks, how] = ASKS;
                let mut asks = Command::new(asks);
                install_package(asks.args([how, "/bin/sh"]), file, packed, goes_on)?;
                Ok(Some(program.clone()))
            }
        }
    }

    /// Puts the newer VRX in `file` in the place of this one, if it is still the right one.
    /// Do that last: whatever still runs of this VRX a moment later is ended by the
    /// installer. `opens` is for that one, too.
    pub fn install(&self, file: &Path, packed: &Packed, opens: bool) -> Result<(), Trouble> {
        match self {
            Self::Program => {
                run(file, packed, if opens { AND_OPENS } else { AND_STAYS_AWAY })?;
                Ok(())
            }
            Self::Image { file: image, was } => replace(file, packed, image, was, &|| true),
            // Nobody expects to be asked for a password by a VRX that is gone. So it waits
            // until the user presses for it.
            Self::Package { .. } => Ok(()),
        }
    }
}

/// What the VRX that runs came onto this computer in. `None` for the program alone.
pub fn came_as() -> Option<Pack> {
    let me = env::current_exe().ok()?;
    if cfg!(windows) {
        let is_installed = me.with_file_name(UNINSTALLER).is_file();
        is_installed.then_some(Pack::Installer)
    } else if image().is_some() {
        Some(Pack::AppImage)
    } else {
        let files = fs::read_to_string(PACKAGE_FILES).ok()?;
        has(&files, &me).then_some(Pack::Deb)
    }
}

/// The one file that the VRX that runs is in, on Linux.
pub fn image() -> Option<PathBuf> {
    let me = env::current_exe().ok()?;
    image_of(&me, env::var_os("APPIMAGE")?, env::var_os("APPDIR")?)
}

/// Whether a package brought this program.
fn has(files: &str, program: &Path) -> bool {
    files.lines().any(|file| Path::new(file) == program)
}

/// The one file that all of VRX is in, on Linux. Whatever starts another program hands on
/// what it was told itself. So this only counts when `me` is in the folder it is about.
fn image_of(me: &Path, image: OsString, folder: OsString) -> Option<PathBuf> {
    let (image, folder) = (PathBuf::from(image), PathBuf::from(folder));
    let is_mine = folder.is_absolute() && me.starts_with(folder);
    (is_mine && image.is_absolute() && image.is_file()).then_some(image)
}

/// Opens a file that nobody can change until it is let go, where a system can do that.
fn hold(file: &Path) -> io::Result<File> {
    let mut open = OpenOptions::new();
    open.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        const OTHERS_ONLY_READ: u32 = 1;
        open.share_mode(OTHERS_ONLY_READ);
    }
    open.open(file)
}

fn run(file: &Path, packed: &Packed, how: [&str; 2]) -> Result<Child, Trouble> {
    let mut held = hold(file)?;
    packed.is_in(&mut held)?;
    Ok(Command::new(file).args(how).spawn()?)
}

/// `shell` is one with the rights to install.
fn install_package(
    shell: &mut Command,
    file: &Path,
    packed: &Packed,
    goes_on: &dyn Fn() -> bool,
) -> Result<(), Trouble> {
    let mut held = hold(file)?;
    packed.is_in(&mut held)?;
    held.rewind()?;
    let print: String = packed.print.iter().map(|it| format!("{it:02x}")).collect();
    let mut installs = shell
        .args(["-c", INSTALLS, "vrx", &print])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    // The script takes the file once it has the password. Whoever says no to that also stops
    // listening here, and the end says which it was. The script installs only all of the file,
    // so nothing happens when the user wants another one by then.
    if let Some(mut into) = installs.stdin.take() {
        copy(&mut held, &mut into, packed, &mut |_| goes_on()).ok();
    }
    match installs.wait()?.code() {
        Some(0) => Ok(()),
        Some(CLOSED) => Err(Trouble::NoPassword),
        Some(NOT_ALLOWED) => Err(Trouble::NotAllowed),
        Some(_) | None => Err(Trouble::Refused),
    }
}

/// The file that runs stays there for whoever has it open, so this works while it does. VRX
/// may stay open after that, and do it once more.
fn replace(
    file: &Path,
    packed: &Packed,
    image: &Path,
    was: &Mutex<Seen>,
    goes_on: &dyn Fn() -> bool,
) -> Result<(), Trouble> {
    let mut was = was.lock().unwrap_or_else(PoisonError::into_inner);
    let mut from = hold(file)?;
    let runs = image.metadata()?.permissions();
    put(image, |into| {
        copy(&mut from, into, packed, &mut |_| goes_on())?;
        into.set_permissions(runs)?;
        into.sync_all()?;
        // All of that takes a while. So this comes last.
        goes_on().then_some(()).ok_or(Trouble::Stopped)?;
        was.is_still(image)
    })?;
    if let Ok(newer) = Seen::at(image) {
        *was = newer;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;

    use sha2::{Digest, Sha512};

    use super::*;

    fn folder(name: &str) -> PathBuf {
        let folder = env::temp_dir().join(format!("vrx-install-{name}-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        folder
    }

    fn packed(what: &str) -> Packed {
        Packed {
            name: "newer".into(),
            size: what.len() as u64,
            print: Sha512::digest(what).into(),
        }
    }

    #[test]
    fn a_newer_one_takes_the_place_of_the_file_only_when_it_is_right() {
        let folder = folder("replace");
        let (newer, image) = (folder.join("newer"), folder.join("VRX.AppImage"));
        fs::write(&newer, "2").unwrap();
        fs::write(&image, "1").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&image, fs::Permissions::from_mode(0o755)).unwrap();
        }
        let before = image.metadata().unwrap().permissions();
        // Whatever else is there belongs to somebody.
        let theirs = folder.join("VRX.AppImage.part");
        fs::write(&theirs, "theirs").unwrap();
        let runs = Installed::image(image.clone()).unwrap();
        let install = |what| runs.install(&newer, &packed(what), true);
        let prepare = |what| runs.prepare(&newer, &packed(what), &|| true);
        assert_eq!(install("3"), Err(Trouble::Broken));
        assert_eq!(prepare("3"), Err(Trouble::Broken));
        // At any moment, the user can want another one.
        for moments in 0_u32..2 {
            let left = Cell::new(moments);
            let goes_on = || left.replace(left.get().saturating_sub(1)) > 0;
            let stopped = runs.prepare(&newer, &packed("2"), &goes_on);
            assert_eq!(stopped, Err(Trouble::Stopped), "{moments}");
        }
        assert_eq!(fs::read(&image).unwrap(), b"1");
        // VRX can stay open after that, and then it is the same once more.
        for _ in 0..2 {
            assert_eq!(prepare("2"), Ok(Some(image.clone())));
            assert_eq!(fs::read(&image).unwrap(), b"2");
            assert_eq!(image.metadata().unwrap().permissions(), before);
        }
        assert_eq!(install("2"), Ok(()));

        // The user put another one there.
        fs::write(&image, "their own").unwrap();
        fs::write(&newer, "4").unwrap();
        assert_eq!(prepare("4"), Err(Trouble::Replaced));
        assert_eq!(install("4"), Err(Trouble::Replaced));
        assert_eq!(fs::read(&image).unwrap(), b"their own");
        assert_eq!(fs::read(&theirs).unwrap(), b"theirs");
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 3);
        fs::remove_dir_all(folder).unwrap();
    }

    /// Another program from such a file can have started this one.
    #[test]
    fn only_vrxs_own_file_counts() {
        let folder = folder("image");
        let image = folder.join("VRX.AppImage");
        fs::write(&image, "1").unwrap();
        let mounted = folder.join("mounted");
        let of = |me: &Path, image: &Path, folder: &Path| image_of(me, image.into(), folder.into());
        let me = mounted.join("vrx");
        assert_eq!(of(&me, &image, &mounted), Some(image.clone()));
        assert_eq!(of(&folder.join("vrx"), &image, &mounted), None);
        assert_eq!(of(&me, &folder.join("gone"), &mounted), None);
        assert_eq!(of(&me, &image, Path::new("")), None);
        fs::remove_dir_all(folder).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn the_installer_only_runs_when_it_is_right() {
        use std::os::unix::fs::PermissionsExt;
        let folder = folder("run");
        let (file, said) = (folder.join("setup"), folder.join("said"));
        let does = format!("#!/bin/sh\necho \"$@\" > '{}'\n", said.display());
        fs::write(&file, &does).unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o755)).unwrap();
        let other = run(&file, &packed("3"), AND_OPENS);
        assert_eq!(other.err(), Some(Trouble::Broken));
        let ended = run(&file, &packed(&does), AND_OPENS).unwrap().wait();
        assert!(ended.unwrap().success());
        assert_eq!(fs::read_to_string(said).unwrap(), "--updated --force-run\n");
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_package_knows_its_files() {
        let files = "/.\n/opt\n/opt/VRX\n/opt/VRX/vrx\n";
        assert!(has(files, Path::new("/opt/VRX/vrx")));
        for other in ["/opt/VRX/vrx-preview", "/home/a/vrx", ""] {
            assert!(!has(files, Path::new(other)), "{other}");
        }
    }

    /// With something in the place of what asks for the password.
    #[cfg(unix)]
    #[test]
    fn a_closed_window_is_no_mistake_of_the_system() {
        let folder = folder("asks");
        let newer = folder.join("newer");
        fs::write(&newer, "2").unwrap();
        let ends = |how: &str| {
            let mut asks = Command::new("/bin/sh");
            install_package(asks.args(["-c", how]), &newer, &packed("2"), &|| true)
        };
        assert_eq!(ends("exit 0"), Ok(()));
        assert_eq!(ends("exit 126"), Err(Trouble::NoPassword));
        assert_eq!(ends("exit 127"), Err(Trouble::NotAllowed));
        assert_eq!(ends("exit 100"), Err(Trouble::Refused));
        fs::remove_dir_all(folder).unwrap();
    }

    /// The window that asks for the password can stay open for as long as the user likes.
    #[cfg(unix)]
    #[test]
    fn a_package_that_nobody_wants_anymore_does_not_come_in_whole() {
        let folder = folder("unwanted");
        let (newer, came) = (folder.join("newer"), folder.join("came"));
        // More than waits for the script to listen.
        let what = "2".repeat(1024 * 1024);
        fs::write(&newer, &what).unwrap();
        for is_wanted in [true, false] {
            let mut takes = Command::new("/bin/sh");
            takes.args(["-c", &format!("cat > '{}'", came.display())]);
            let taken = install_package(&mut takes, &newer, &packed(&what), &|| is_wanted);
            assert_eq!(taken, Ok(()), "that script takes anything");
            let is_whole = fs::read_to_string(&came).unwrap() == what;
            assert_eq!(is_whole, is_wanted);
        }
        fs::remove_dir_all(folder).unwrap();
    }

    /// With a tool in the place of the system's that only says what it was given.
    #[cfg(target_os = "linux")]
    #[test]
    fn a_package_is_only_installed_when_it_is_right() {
        use std::os::unix::fs::PermissionsExt;
        let folder = folder("package");
        let (newer, said) = (folder.join("newer"), folder.join("said"));
        fs::write(&newer, "2").unwrap();
        let tool = folder.join("apt-get");
        let does = format!(
            "#!/bin/sh\nfor last; do :; done\ncat \"$last\" > '{}'\n",
            said.display()
        );
        fs::write(&tool, does).unwrap();
        fs::set_permissions(&tool, fs::Permissions::from_mode(0o755)).unwrap();
        let install = |script_gets: &str, what: &str| {
            fs::write(&newer, script_gets).unwrap();
            let path = format!("{}:/usr/bin:/bin", folder.display());
            install_package(
                Command::new("/bin/sh").env("PATH", path),
                &newer,
                &packed(what),
                &|| true,
            )
        };
        assert_eq!(install("2", "3"), Err(Trouble::Broken));
        assert!(!said.exists());
        assert_eq!(install("2", "2"), Ok(()));
        assert_eq!(fs::read(&said).unwrap(), b"2");
        // The rest is up to the script: what comes in is another file than the one it is
        // told about.
        fs::remove_file(&said).unwrap();
        let mut script = Command::new("/bin/sh");
        script.args(["-c", INSTALLS, "vrx", &"0".repeat(128)]);
        script.env("PATH", format!("{}:/usr/bin:/bin", folder.display()));
        assert!(!script.stdin(Stdio::null()).status().unwrap().success());
        assert!(!said.exists());
        fs::write(&tool, "#!/bin/sh\nexit 100\n").unwrap();
        assert_eq!(install("2", "2"), Err(Trouble::Refused));
        fs::remove_dir_all(folder).unwrap();
    }
}
