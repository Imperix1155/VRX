//! The file that says what went wrong, for a bug report.
//!
//! Nothing about a person gets into it: not who they are, not where they are, and not
//! what a folder of theirs is called. That is not left to whoever writes a line. What
//! happened is always a sentence of VRX's own, and why is always something
//! [`Harmless`].

use std::{
    any::Any,
    collections::BTreeMap,
    fs::{self, File},
    io::{self, Write},
    panic::{self, Location},
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, PoisonError, TryLockError},
    time::Duration,
};

use jiff::ZonedDateTime;
use log::{LevelFilter, Log, Metadata, Record};
use vrx_core::Platform;
use vrx_platforms::{Asked, CHECKED, Problem};

use crate::{accounts::Trouble, asks::Question, files};

/// It has VRX's own folder to itself.
const FOLDER: &str = "logs";
const FILE: &str = "vrx.log";
/// What came before that.
const OLDER: &str = "vrx.older.log";
/// That of a VRX that is open beside the one the folder belongs to. It begins anew each time.
const SECOND: &str = "vrx.second.log";
/// How long the file gets, in bytes. Then it is the older one.
const LONGEST: u64 = 256 * 1024;
/// How much of a file's name is enough to find it in the source.
const PARTS: usize = 4;

/// Why something did not work, in words that can be shown to anybody.
pub trait Harmless {
    fn says(&self) -> String;
}

/// The words of the error itself can name the user's folders.
impl Harmless for io::Error {
    fn says(&self) -> String {
        match self.raw_os_error() {
            Some(code) => format!("{}, {code}", self.kind()),
            None => self.kind().to_string(),
        }
    }
}

/// These can also have what is in the file.
impl Harmless for rusqlite::Error {
    fn says(&self) -> String {
        self.sqlite_error().map_or_else(
            || "it is not what it should be".to_owned(),
            |error| format!("{:?} {}", error.code, error.extended_code),
        )
    }
}

impl Harmless for (Platform, Problem) {
    fn says(&self) -> String {
        format!("{}, {:?}", self.0.info().name, self.1)
    }
}

impl Harmless for (Platform, Trouble) {
    fn says(&self) -> String {
        format!("{}, {:?}", self.0.info().name, self.1)
    }
}

/// Of the question only its kind, never whom or what it is about.
impl Harmless for (Platform, &Question, Problem) {
    fn says(&self) -> String {
        let question = format!("{:?}", self.1);
        let kind = question.split(|letter: char| !letter.is_ascii_alphanumeric());
        let kind = kind.into_iter().next().unwrap_or_default();
        format!("{}, {kind}, {:?}", self.0.info().name, self.2)
    }
}

/// With how long it lasted.
impl Harmless for (Platform, Problem, Duration) {
    fn says(&self) -> String {
        format!(
            "{}, {:?}, after {} s",
            self.0.info().name,
            self.1,
            self.2.as_secs()
        )
    }
}

impl Harmless for (Platform, Asked) {
    fn says(&self) -> String {
        let Asked {
            in_all,
            in_a_minute,
        } = self.1;
        let name = self.0.info().name;
        format!("{name}, {in_all}, at most {in_a_minute} in a minute")
    }
}

impl Harmless for Platform {
    fn says(&self) -> String {
        self.info().name.to_owned()
    }
}

struct Book {
    is_second: bool,
    file: File,
    path: PathBuf,
    length: u64,
}

impl Book {
    fn open(folder: &Path, is_second: bool) -> io::Result<Self> {
        let folder = folder.join(FOLDER);
        files::make_folder(&folder)?;
        if is_second {
            let path = folder.join(SECOND);
            return Ok(Self {
                is_second,
                file: files::empty(&path)?,
                path,
                length: 0,
            });
        }
        let path = folder.join(FILE);
        let file = files::private().append(true).create(true).open(&path)?;
        let length = file.metadata()?.len();
        Ok(Self {
            is_second,
            file,
            path,
            length,
        })
    }

    fn write(&mut self, line: &str) -> io::Result<()> {
        if self.length >= LONGEST {
            if !self.is_second {
                fs::rename(&self.path, self.path.with_file_name(OLDER))?;
            }
            let folder = self.path.parent().and_then(Path::parent);
            *self = Self::open(folder.ok_or(io::ErrorKind::NotFound)?, self.is_second)?;
        }
        self.file.write_all(line.as_bytes())?;
        self.length += line.len() as u64;
        Ok(())
    }
}

static BOOK: Mutex<Option<Book>> = Mutex::new(None);

fn book() -> MutexGuard<'static, Option<Book>> {
    BOOK.lock().unwrap_or_else(PoisonError::into_inner)
}

/// One line for the file, whatever is in `words`.
fn line(words: &str) -> String {
    let now = ZonedDateTime::now().strftime("%Y-%m-%d %H:%M:%S");
    let words = words.replace(char::is_control, " ");
    format!("{now} {words}\n")
}

fn put(book: Option<&mut Book>, words: &str) {
    let is_seen = cfg!(debug_assertions) && cfg!(not(feature = "pretend"));
    if book.is_none() || is_seen {
        eprintln!("{words}");
    }
    // There is nobody left to tell when this does not work either.
    if let Some(book) = book {
        book.write(&line(words)).ok();
    }
}

/// Writes down what happened.
pub fn write(what: &'static str) {
    put(book().as_mut(), what);
}

/// The same, and why.
pub fn write_why(what: &'static str, why: &impl Harmless) {
    put(book().as_mut(), &format!("{what}: {}", why.says()));
}

/// The file, once there is one.
pub fn file() -> Option<PathBuf> {
    book().as_ref().map(|book| book.path.clone())
}

/// Writes everything into this folder from now on, also what the libraries say and
/// where VRX crashed. `is_second` when the folder is not this one's, and `system` is what
/// it runs on.
pub fn open(folder: &Path, is_second: bool, version: &str, system: &str) {
    match Book::open(folder, is_second) {
        Ok(opened) => *book() = Some(opened),
        Err(error) => write_why("There is no log", &error),
    }
    put(
        book().as_mut(),
        &format!("VRX {version} starts on {system}"),
    );
    if log::set_logger(&LIBRARIES).is_ok() {
        log::set_max_level(LevelFilter::Warn);
    }
    let before = panic::take_hook();
    panic::set_hook(Box::new(move |crash| {
        let words = crashed(crash.location(), crash.payload());
        match BOOK.try_lock() {
            Ok(mut book) => put(book.as_mut(), &words),
            Err(TryLockError::Poisoned(book)) => put(book.into_inner().as_mut(), &words),
            // It crashed in the middle of a line.
            Err(TryLockError::WouldBlock) => {}
        }
        before(crash);
    }));
}

/// Where in the source something is. On the computer that built VRX the whole name
/// starts with somebody's folders.
fn place(file: &str, line: u32) -> String {
    let parts: Vec<&str> = file.split(['/', '\\']).collect();
    let last = &parts[parts.len().saturating_sub(PARTS)..];
    format!("{}:{line}", last.join("/"))
}

/// What a crash says about itself can have anything in it, unless it always says the
/// same.
fn crashed(at: Option<&Location<'_>>, says: &(dyn Any + Send)) -> String {
    let at = at.map_or("somewhere".into(), |at| place(at.file(), at.line()));
    match says.downcast_ref::<&'static str>() {
        Some(says) => format!("VRX crashed at {at}: {says}"),
        None => format!("VRX crashed at {at}"),
    }
}

/// How often each line of a library had something to say.
type Said = BTreeMap<String, u32>;

/// Takes in what the libraries say, and VRX's crates without this file.
struct Libraries(Mutex<Said>);

static LIBRARIES: Libraries = Libraries(Mutex::new(Said::new()));

/// What says the same with every frame is written the first time, the tenth, the
/// hundredth and so on.
fn is_worth_it(times: u32) -> bool {
    let worth_it = |times: &u32| times.checked_mul(10);
    std::iter::successors(Some(1), worth_it).any(|one| one == times)
}

impl Libraries {
    /// What goes into the file, if anything.
    fn line(&self, record: &Record<'_>) -> Option<String> {
        if record.target() == CHECKED {
            return Some(record.args().to_string());
        }
        // Everything else is only harmless when it is always the same.
        let at = place(
            record.file().unwrap_or_default(),
            record.line().unwrap_or_default(),
        );
        let mut said = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let times = said.entry(at.clone()).or_default();
        *times = times.saturating_add(1);
        is_worth_it(*times).then(|| {
            let says = record.args().as_str().unwrap_or("something is wrong");
            format!("{at}, {times}x: {says}")
        })
    }
}

impl Log for Libraries {
    fn enabled(&self, about: &Metadata<'_>) -> bool {
        about.level() <= LevelFilter::Warn
    }

    fn log(&self, record: &Record<'_>) {
        if !self.enabled(record.metadata()) {
            return;
        }
        if let Some(line) = self.line(record) {
            put(book().as_mut(), &line);
        }
    }

    fn flush(&self) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_line_never_says_whom_or_where() {
        let denied = io::Error::from_raw_os_error(13).says();
        assert!(denied.ends_with(", 13"), "{denied}");
        let other = io::Error::other("/Users/mika/secret").says();
        assert!(!other.contains("mika"), "{other}");
        let platform = Platform::ALL[0];
        let name = platform.info().name;
        for (question, kind) in [
            (Question::Search("mika".into()), "Search"),
            (
                Question::Room {
                    world: "mika".into(),
                    room: "mika".into(),
                },
                "Room",
            ),
            (Question::Me, "Me"),
        ] {
            let says = (platform, &question, Problem::Unexpected).says();
            assert_eq!(says, format!("{name}, {kind}, Unexpected"));
        }
    }

    #[test]
    fn a_crash_says_where_and_only_words_that_never_change() {
        let built = r"C:\Users\mika\.cargo\registry\src\index\gpui-0.3.0\src\app.rs";
        assert_eq!(place(built, 7), "index/gpui-0.3.0/src/app.rs:7");
        assert_eq!(place("src/main.rs", 1), "src/main.rs:1");
        let here = Some(Location::caller());
        let says = crashed(here, &"it is empty");
        assert!(says.ends_with(": it is empty"), "{says}");
        let says = crashed(here, &"no friend called mika".to_owned());
        assert!(!says.contains("mika") && says.contains("logbook.rs"));
    }

    /// Not even VRX's own crates can write down what they just put together.
    #[test]
    fn only_what_was_checked_can_say_something_new() {
        let libraries = Libraries(Mutex::new(Said::new()));
        let line = |target: &str, folder: &str| {
            let words = format_args!("There is no {folder}");
            let record = Record::builder().target(target).args(words).build();
            libraries.line(&record).unwrap()
        };
        assert!(!line("vrx_ui::launch", "mika").contains("mika"));
        assert_eq!(line(CHECKED, "404"), "There is no 404");
    }

    /// Whatever else they put into a line, the file would only say that something is wrong.
    #[test]
    fn vrxs_own_crates_say_what_never_changes() {
        fn look(folder: &Path, lines: &mut usize) {
            for entry in fs::read_dir(folder).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    look(&path, lines);
                    continue;
                }
                let source = fs::read_to_string(&path).unwrap_or_default();
                for says in source.split("log::").skip(1) {
                    let says = says.split(';').next().unwrap();
                    if says.starts_with("warn!(") || says.starts_with("error!(") {
                        *lines += 1;
                        let is_right = says.contains("CHECKED") || !says.contains('{');
                        assert!(is_right, "{}: {says}", path.display());
                    }
                }
            }
        }
        let mut lines = 0;
        for one in ["vrx-core", "vrx-platforms", "vrx-ui", "vrx-updates"] {
            let crates = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
            look(&crates.join(one).join("src"), &mut lines);
        }
        assert!(lines > 0, "it finds them");
    }

    #[test]
    fn what_goes_on_and_on_is_written_now_and_then() {
        let written: Vec<u32> = (1..=1_000).filter(|times| is_worth_it(*times)).collect();
        assert_eq!(written, [1, 10, 100, 1_000]);
    }

    #[test]
    fn a_full_file_becomes_the_older_one() {
        let folder = std::env::temp_dir().join(format!("vrx-logbook-{}", std::process::id()));
        let mut book = Book::open(&folder, false).unwrap();
        book.write(&line("one\nline")).unwrap();
        let read = |name: &str| fs::read_to_string(folder.join(FOLDER).join(name));
        let first = read(FILE).unwrap();
        assert!(first.ends_with(" one line\n"), "{first}");
        drop(book);
        // It goes on where the last VRX ended.
        let mut book = Book::open(&folder, false).unwrap();
        assert_eq!(book.length, first.len() as u64);
        for text in ["two", "three"] {
            book.length = LONGEST;
            book.write(&line(text)).unwrap();
        }
        assert!(read(FILE).unwrap().ends_with(" three\n"));
        assert!(read(OLDER).unwrap().ends_with(" two\n"));
        assert_eq!(fs::read_dir(folder.join(FOLDER)).unwrap().count(), 2);
        // A second VRX leaves both alone, also when its own is full.
        let mut second = Book::open(&folder, true).unwrap();
        for text in ["four", "five"] {
            second.length = LONGEST;
            second.write(&line(text)).unwrap();
        }
        let last = read(SECOND).unwrap();
        assert!(last.ends_with(" five\n") && !last.contains("four"));
        assert!(read(FILE).unwrap().ends_with(" three\n"));
        assert!(read(OLDER).unwrap().ends_with(" two\n"));
        drop((book, second));
        fs::remove_dir_all(folder).unwrap();
    }
}
