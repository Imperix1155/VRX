//! A second VRX knocks at the one that is open, which then shows its window. Only
//! programs of the same user on this computer reach that door, and showing the
//! window is all there is behind it.

use std::{
    env, fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    time::Duration,
};

use sha2::{Digest, Sha256};
use socket2::{Domain, SockAddr, Socket, Type};

use crate::files::make_folder;

/// The door's name in the settings folder.
const DOOR: &str = "door";
/// How long the open VRX has to answer.
const ANSWERS_WITHIN: Duration = Duration::from_secs(3);
const HERE: [u8; 1] = [1];

/// Where the door of this folder is: in there, or in a folder of its own when a system has
/// no room for a way that long. That is about a hundred letters.
fn place(folder: &Path) -> PathBuf {
    if SockAddr::unix(folder.join(DOOR)).is_ok() {
        return folder.to_owned();
    }
    let print = Sha256::digest(folder.as_os_str().as_encoded_bytes());
    let print = print.iter().take(8);
    let number = print.fold(0_u64, |number, byte| (number << 8) | u64::from(*byte));
    let short = dirs::runtime_dir().filter(|short| short.is_dir());
    let short = short.unwrap_or_else(env::temp_dir);
    short.join(format!("vrx-{number:016x}"))
}

/// Everybody on this computer may write to the short place. So the folder there only counts
/// when it belongs to whom the settings belong to, and nobody else gets in.
#[cfg(unix)]
fn is_safe(place: &Path, folder: &Path) -> io::Result<()> {
    use std::os::unix::fs::MetadataExt;
    const OTHERS: u32 = 0o077;
    let about = fs::symlink_metadata(place)?;
    let is_ours = about.is_dir() && about.uid() == folder.metadata()?.uid();
    let is_safe = place == folder || (is_ours && about.mode() & OTHERS == 0);
    is_safe
        .then_some(())
        .ok_or(io::ErrorKind::PermissionDenied.into())
}

/// Elsewhere every user has a short place that is their own.
#[cfg(not(unix))]
fn is_safe(_place: &Path, _folder: &Path) -> io::Result<()> {
    Ok(())
}

/// Asks the VRX that uses this folder to show itself. `false` when none answers.
pub fn knock(folder: &Path) -> bool {
    let knocks = || -> io::Result<bool> {
        let place = place(folder);
        is_safe(&place, folder)?;
        let mut door = Socket::new(Domain::UNIX, Type::STREAM, None)?;
        // Before it connects: macOS refuses this once the other end has hung up, and
        // that one may be quick.
        door.set_read_timeout(Some(ANSWERS_WITHIN))?;
        door.connect(&SockAddr::unix(place.join(DOOR))?)?;
        let mut answer = [0; 1];
        door.read_exact(&mut answer)?;
        Ok(answer == HERE)
    };
    knocks().unwrap_or(false)
}

/// Calls `shows` whenever another VRX knocks, as long as this one runs. It says whether
/// the window comes: a VRX that is ending answers nobody. Only for whoever has the
/// folder. Without a door, a second VRX opens as before.
pub fn listen(folder: &Path, shows: impl Fn() -> bool + Send + 'static) -> io::Result<()> {
    let place = place(folder);
    make_folder(&place)?;
    is_safe(&place, folder)?;
    let door = place.join(DOOR);
    // The last VRX left it there.
    fs::remove_file(&door).ok();
    let address = SockAddr::unix(door)?;
    let door = Socket::new(Domain::UNIX, Type::STREAM, None)?;
    door.bind(&address)?;
    door.listen(1)?;
    std::thread::spawn(move || {
        while let Ok((mut visitor, _)) = door.accept() {
            if shows() {
                visitor.write_all(&HERE).ok();
            }
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc;

    use super::*;

    #[test]
    fn a_second_vrx_reaches_the_first() {
        let all = env::temp_dir().join(format!("vrx-{}", std::process::id()));
        // One where the door fits, and one where it has to be elsewhere.
        for folder in [all.join("a"), all.join("a".repeat(120))] {
            fs::create_dir_all(&folder).unwrap();
            let place = place(&folder);
            assert_eq!(place == folder, folder.ends_with("a"));
            assert!(!knock(&folder), "nobody is there");
            let (say, hear) = mpsc::channel();
            make_folder(&place).unwrap();
            fs::write(place.join(DOOR), "").unwrap();
            listen(&folder, move || say.send(()).is_ok()).unwrap();
            for _ in 0..2 {
                assert!(knock(&folder));
                assert_eq!(hear.try_recv(), Ok(()));
            }
            drop(hear);
            assert!(!knock(&folder), "the first one is ending");
            fs::remove_dir_all(place).unwrap();
        }
        fs::remove_dir_all(all).ok();
    }

    /// Anybody can put something there before VRX does.
    #[cfg(unix)]
    #[test]
    fn a_door_that_others_can_reach_is_none() {
        use std::os::unix::fs::{PermissionsExt, symlink};
        let folder = env::temp_dir().join(format!("vrx-{}-others", std::process::id()));
        let folder = folder.join("a".repeat(120));
        fs::create_dir_all(&folder).unwrap();
        let place = place(&folder);
        let refuses = || listen(&folder, || true).is_err() && !knock(&folder);
        make_folder(&place).unwrap();
        fs::set_permissions(&place, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(refuses());
        fs::remove_dir(&place).unwrap();
        symlink(&folder, &place).unwrap();
        assert!(refuses());
        fs::remove_file(place).unwrap();
        fs::remove_dir_all(folder.parent().unwrap()).unwrap();
    }
}
