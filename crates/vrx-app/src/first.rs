//! What VRX 1 still wants from its own program when VRX 2 is there already, on Linux. The
//! package takes its place while it runs, and it goes on starting that program for parts
//! of itself. An AppImage it starts once when it ends.

use std::{
    env,
    fs::OpenOptions,
    io::{self, Write},
    os::unix::process::parent_id,
    path::Path,
    thread,
    time::Duration,
};

use crate::{start::IDENTITY, startup};

/// VRX 1 only wants to see that the AppImage runs, and waits until it ends. It has put it
/// there under another name than its own, which its entry for the computer's start has.
const ONLY_ONCE: &str = "APPIMAGE_EXIT_AFTER_INSTALL";

/// The first word such a part is started with: `--type=zygote`, for one.
const PART: &str = "--type=";
/// This one waits until VRX 1 is gone, and then opens it again.
const OPENS_AGAIN: &str = "relauncher";
/// Where that one says that it is there. Until then VRX 1 does nothing at all.
const IS_THERE: &str = "/proc/self/fd/3";
/// How long VRX 1 may take to end, and how often this looks. The user waits for this one.
const ENDS_WITHIN: Duration = Duration::from_secs(20);
const LOOKS: u32 = 400;

/// Whether VRX 1 started this one, but not to open it. `main` calls it first, and ends then.
/// When VRX should open again, this comes back once VRX 1 is gone.
pub fn is_part_of_first() -> bool {
    if env::var_os(ONLY_ONCE).is_some() {
        // Whoever opens VRX next does it again.
        startup::renew(IDENTITY).ok();
        return true;
    }
    let word = env::args().nth(1).unwrap_or_default();
    match word.strip_prefix(PART) {
        None => false,
        Some(OPENS_AGAIN) => {
            let first = parent_id();
            // Whoever does not listen does not wait either.
            say_so(Path::new(IS_THERE)).ok();
            wait_until(|| parent_id() != first);
            false
        }
        Some(_) => true,
    }
}

/// It reads one byte, whatever that is.
fn say_so(to: &Path) -> io::Result<()> {
    OpenOptions::new().write(true).open(to)?.write_all(&[0])
}

fn wait_until(is_so: impl Fn() -> bool) {
    for _ in 0..LOOKS {
        if is_so() {
            return;
        }
        thread::sleep(ENDS_WITHIN / LOOKS);
    }
}
