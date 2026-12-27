//! A file that is damaged, or that is something else with its name. It gets a name of its
//! own, so that a new one can begin and nothing is lost that somebody could still save.

use std::{
    fs, io,
    path::{Path, PathBuf},
};

use rusqlite::ErrorCode;

use crate::{files, logbook};

/// How many damaged files VRX keeps. With more, something else is wrong.
const MOST: usize = 100;
/// What SQLite writes beside a file has the same name with this after it.
const BESIDE: [&str; 2] = ["-wal", "-shm"];

/// Whether the file itself is the reason, and not the disk or whoever else has it. Trying
/// again never helps then.
pub fn is_damaged(error: &rusqlite::Error) -> bool {
    let code = error.sqlite_error_code();
    code.is_some_and(|code| matches!(code, ErrorCode::NotADatabase | ErrorCode::DatabaseCorrupt))
}

/// Gives a file that nobody has open a name that nothing else has, and says which.
pub fn set_aside(file: &Path) -> Option<String> {
    let mut names = (1..=MOST).map(|number| match number {
        1 => "history.damaged.db".to_owned(),
        _ => format!("history.damaged-{number}.db"),
    });
    let is_free = |name: &String| {
        let all = all_of(&file.with_file_name(name));
        all.iter().all(|one| one.symlink_metadata().is_err())
    };
    let name = names.find(is_free)?;
    let moved = move_to(file, &file.with_file_name(&name));
    if let Err(error) = &moved {
        logbook::write_why("The damaged history could not get another name", error);
    }
    moved.ok().map(|()| name)
}

/// The file itself comes last: a new one must never find what belongs to the old one
/// beside it.
fn all_of(file: &Path) -> [PathBuf; 3] {
    let beside = |more: &str| {
        let mut name = file.as_os_str().to_owned();
        name.push(more);
        PathBuf::from(name)
    };
    let [first, second] = BESIDE.map(beside);
    [first, second, file.to_owned()]
}

/// All of it moves, or nothing.
fn move_to(from: &Path, to: &Path) -> io::Result<()> {
    let mut moved = Vec::new();
    for (from, to) in all_of(from).into_iter().zip(all_of(to)) {
        match fs::rename(&from, &to) {
            Ok(()) => moved.push((from, to)),
            Err(why) if why.kind() == io::ErrorKind::NotFound => {}
            Err(why) => {
                for (from, to) in moved {
                    fs::rename(to, from).ok();
                }
                return Err(why);
            }
        }
    }
    files::keep_name(to)
}
