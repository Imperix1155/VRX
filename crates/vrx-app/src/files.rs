//! Writes files where they belong in one step: either all of it is there in the end, or
//! what was there before. What VRX keeps is nobody else's business, so only the user can
//! read it. On Windows that is so for everything below their own folder.

use std::{
    fs::{self, File, OpenOptions},
    hash::{BuildHasher, Hasher, RandomState},
    io,
    path::{Path, PathBuf},
};

/// A file that is not finished has this after its name.
pub const UNFINISHED: &str = "part";

/// A number that nobody can guess.
pub fn random() -> u64 {
    RandomState::new().build_hasher().finish()
}

/// What only the user can do with a file, and with a folder, on a system that has this.
#[cfg(unix)]
const ONLY_THE_USER: (u32, u32) = (0o600, 0o700);

/// For writing to a file that only this user can read, if there is none yet.
pub fn private() -> OpenOptions {
    let mut options = OpenOptions::new();
    options.write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(ONLY_THE_USER.0);
    }
    options
}

/// Makes a folder that only this user can look into, if it is not there.
pub fn make_folder(folder: &Path) -> io::Result<()> {
    let mut maker = fs::DirBuilder::new();
    maker.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        maker.mode(ONLY_THE_USER.1);
    }
    maker.create(folder)
}

/// Closes VRX's own folder to everybody else, and all that is right in it. An earlier VRX
/// left that to the system.
#[cfg(unix)]
pub fn close(folder: &Path) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let may = |mode| fs::Permissions::from_mode(mode);
    fs::set_permissions(folder, may(ONLY_THE_USER.1))?;
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        // Never what a link leads to.
        if kind.is_dir() {
            fs::set_permissions(entry.path(), may(ONLY_THE_USER.1))?;
        } else if kind.is_file() {
            fs::set_permissions(entry.path(), may(ONLY_THE_USER.0))?;
        }
    }
    Ok(())
}

#[cfg(not(unix))]
pub fn close(_folder: &Path) -> io::Result<()> {
    Ok(())
}

/// A new file that only this user can read. When there is one already, or a link, that
/// stays as it is and this fails.
pub fn new_file(file: &Path) -> io::Result<File> {
    private().create_new(true).open(file)
}

/// The same in VRX's own folder, where one with this name is left over from before.
pub fn empty(file: &Path) -> io::Result<File> {
    match fs::remove_file(file) {
        Err(why) if why.kind() != io::ErrorKind::NotFound => return Err(why),
        Ok(()) | Err(_) => {}
    }
    new_file(file)
}

/// Puts a file there with what `fill` writes. Until all of that is safe on the disk, it
/// is beside it under a name of its own.
pub fn put(to: &Path, fill: impl FnOnce(&mut File) -> io::Result<()>) -> io::Result<()> {
    put_if(to, |_| true, fill)
}

/// The same, unless something has that name already.
pub fn put_new(to: &Path, fill: impl FnOnce(&mut File) -> io::Result<()>) -> io::Result<()> {
    let is_free = |to: &Path| {
        let about = fs::symlink_metadata(to);
        about.is_err_and(|why| why.kind() == io::ErrorKind::NotFound)
    };
    put_if(to, is_free, fill)
}

fn put_if(
    to: &Path,
    may: impl FnOnce(&Path) -> bool,
    fill: impl FnOnce(&mut File) -> io::Result<()>,
) -> io::Result<()> {
    let mut name = to.as_os_str().to_owned();
    name.push(format!(".{:016x}.{UNFINISHED}", random()));
    let part = PathBuf::from(name);
    let mut file = new_file(&part)?;
    let filled = fill(&mut file).and_then(|()| file.sync_all());
    drop(file);
    let made = filled.and_then(|()| {
        if may(to) {
            fs::rename(&part, to)
        } else {
            Err(io::ErrorKind::AlreadyExists.into())
        }
    });
    if made.is_err() {
        fs::remove_file(&part).ok();
    }
    made?;
    keep_name(to)
}

/// Makes sure that the file's new name survives a power cut, too.
pub fn keep_name(file: &Path) -> io::Result<()> {
    // Windows writes names down by itself, and opens no folder like a file.
    if cfg!(windows) {
        return Ok(());
    }
    let folder = file.parent().ok_or(io::ErrorKind::NotFound)?;
    File::open(folder)?.sync_all()
}

/// Whether this is what [`put`] calls a file while it is not finished. Gives back what
/// it would have been called.
pub fn unfinished(name: &str) -> Option<&str> {
    let name = name.strip_suffix(UNFINISHED)?.strip_suffix('.')?;
    let (name, number) = name.rsplit_once('.')?;
    let is_number = number.len() == 16 && number.bytes().all(|one| one.is_ascii_hexdigit());
    is_number.then_some(name)
}

#[cfg(test)]
mod tests {
    use std::io::Write;

    use super::*;

    /// What an earlier VRX left open is closed, and nothing new is open to others.
    #[cfg(unix)]
    #[test]
    fn nobody_else_can_read_what_vrx_keeps() {
        use std::os::unix::fs::PermissionsExt;

        use crate::{
            history::History,
            pictures,
            settings::{Settings, SettingsFile},
        };

        let folder = std::env::temp_dir().join(format!("vrx-private-{}", std::process::id()));
        fs::create_dir_all(folder.join("pictures")).unwrap();
        let elsewhere = folder.with_extension("elsewhere");
        for file in [&folder.join("settings.json"), &elsewhere] {
            fs::write(file, "{}").unwrap();
            fs::set_permissions(file, fs::Permissions::from_mode(0o644)).unwrap();
        }
        std::os::unix::fs::symlink(&elsewhere, folder.join("link")).unwrap();
        fs::set_permissions(&folder, fs::Permissions::from_mode(0o755)).unwrap();
        let mode = |file: &Path| fs::metadata(file).unwrap().permissions().mode() & 0o777;

        let settings = SettingsFile::open(&folder).unwrap();
        assert_eq!(mode(&folder), 0o700);
        assert_eq!(mode(&folder.join("settings.json")), 0o600);
        settings.save(&Settings::default(), 1).unwrap();
        pictures::save(
            &folder.join("new/one"),
            &image::DynamicImage::new_rgb8(1, 1),
        )
        .unwrap();
        let cx = gpui::TestAppContext::single();
        let history = cx.update(|cx| History::open(Some(&folder.join("history.db")), cx));
        let done = cx.update(|cx| history.finish(cx));
        cx.run_until_parked();
        cx.foreground_executor().block_test(done);
        let mut names = Vec::new();
        for entry in fs::read_dir(&folder).unwrap() {
            let entry = entry.unwrap();
            let expected = match entry.file_type().unwrap() {
                kind if kind.is_dir() => 0o700,
                kind if kind.is_file() => 0o600,
                _ => 0o644,
            };
            let name = entry.file_name().into_string().unwrap();
            assert_eq!(mode(&entry.path()), expected, "{name}");
            names.push(name);
        }
        assert!(
            names.iter().any(|name| name == "history.db-wal"),
            "{names:?}"
        );
        assert_eq!(mode(&folder.join("new/one")), 0o600);
        drop(history);
        cx.run_until_parked();
        fs::remove_dir_all(folder).unwrap();
        fs::remove_file(elsewhere).unwrap();
    }

    #[test]
    fn a_file_is_there_as_a_whole_or_not_at_all() {
        let folder = std::env::temp_dir().join(format!("vrx-files-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let file = folder.join("mine.txt");
        let theirs = folder.join("mine.txt.part");
        fs::write(&theirs, "not VRX's").unwrap();
        put(&file, |file| file.write_all(b"one")).unwrap();
        let full = put(&file, |file| {
            file.write_all(b"tw")?;
            Err(io::ErrorKind::StorageFull.into())
        });
        assert_eq!(full.unwrap_err().kind(), io::ErrorKind::StorageFull);
        assert_eq!(fs::read(&file).unwrap(), b"one");
        put(&file, |file| file.write_all(b"two")).unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"two");
        let taken = put_new(&file, |file| file.write_all(b"three"));
        assert_eq!(taken.unwrap_err().kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(fs::read(&file).unwrap(), b"two");
        assert_eq!(fs::read(&theirs).unwrap(), b"not VRX's");
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 2);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn it_knows_its_own_unfinished_files() {
        assert_eq!(unfinished("a.db.0123456789abcdef.part"), Some("a.db"));
        for other in ["a.db.part", "a.db", "a.0123456789abcdeg.part", "part"] {
            assert_eq!(unfinished(other), None, "{other}");
        }
    }
}
