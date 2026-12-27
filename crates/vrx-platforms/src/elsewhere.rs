//! Sign-ins that other programs keep on this computer, so that whoever has one needs no
//! password.
//!
//! VRX looks for one only when the user presses for it. It only reads, changes nothing
//! there, and puts none of it into a file of its own. The platform then says whether it
//! works, and whose it is.

use std::{
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
};

use vrx_core::Secret;
use zeroize::Zeroizing;

use crate::account::{Account, Session, fits_a_header};

/// Where this computer keeps things.
#[derive(Clone, Debug)]
pub struct Folders {
    /// What apps save.
    pub apps: PathBuf,
    /// What is the user's.
    pub home: PathBuf,
    /// The programs themselves, on a system that has places for them.
    pub programs: Vec<PathBuf>,
}

/// Another program with a sign-in to the platform.
#[derive(Clone, Copy, Debug)]
pub struct Elsewhere {
    /// What the user knows it as.
    pub name: &'static str,
    /// Another program whose sign-in counts when that one has none.
    pub or_else: Option<&'static str>,
    /// Its file has everything only when it is closed.
    pub has_to_be_closed: bool,
    /// Reads the sign-in, and waits for the disk. Whose it is can be missing.
    pub find: fn(&Folders) -> Result<Session, NotFound>,
}

/// Why there is none to use.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NotFound {
    Nothing,
    /// The program has to be closed first.
    IsOpen,
    /// Nothing says which one is the user's.
    Several,
}

/// Reads a small file as text. `None` when it is none, or has more than `most` bytes.
pub(crate) fn read(file: &Path, most: u64) -> Option<Zeroizing<String>> {
    let about = fs::symlink_metadata(file).ok()?;
    if !about.is_file() || about.len() > most {
        return None;
    }
    // It never has to move while it grows, or parts of it would stay behind.
    let room = usize::try_from(most).ok()? + 1;
    let mut text = Zeroizing::new(String::with_capacity(room));
    let read = File::open(file).ok()?.take(most + 1);
    let mut read = read;
    let length = read.read_to_string(&mut text).ok()?;
    (length as u64 <= most).then_some(text)
}

/// A sign-in as it was found, if it is one that can be sent.
pub(crate) fn session(name: &str, key: Secret) -> Option<Session> {
    let account = Account {
        id: String::new(),
        name: name.to_owned(),
    };
    fits_a_header(key.reveal()).then_some(Session { account, key })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A computer with nothing on it. Its folder goes with it.
    pub struct Empty(pub Folders);

    impl Empty {
        pub fn new(name: &str) -> Self {
            let all = std::env::temp_dir().join(format!("vrx-{name}-{}", std::process::id()));
            fs::remove_dir_all(&all).ok();
            let folder = |name: &str| {
                let folder = all.join(name);
                fs::create_dir_all(&folder).unwrap();
                folder
            };
            Self(Folders {
                apps: folder("apps"),
                home: folder("home"),
                programs: vec![folder("programs")],
            })
        }

        pub fn write(&self, file: &Path, text: &str) {
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, text).unwrap();
        }
    }

    impl Drop for Empty {
        fn drop(&mut self) {
            if let Some(all) = self.0.apps.parent() {
                fs::remove_dir_all(all).ok();
            }
        }
    }

    #[test]
    fn only_a_small_file_is_read() {
        let computer = Empty::new("read");
        let file = computer.0.apps.join("file");
        computer.write(&file, "four");
        assert_eq!(read(&file, 4).as_deref().map(String::as_str), Some("four"));
        assert_eq!(read(&file, 3), None);
        assert_eq!(read(&computer.0.apps, 1_000), None);
        assert_eq!(read(&computer.0.apps.join("nothing"), 1_000), None);
        fs::write(&file, [0xff, 0xfe]).unwrap();
        assert_eq!(read(&file, 1_000), None);
    }
}
