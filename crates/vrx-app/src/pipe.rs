//! Gives a link to an open game over the pipe it listens on. Only Windows has these.
//!
//! A game can take the call and then say nothing, or not even listen. What waits
//! for it then cannot be called back without `unsafe`, but when a program ends,
//! Windows closes all it had open. So a second VRX without a window does the
//! talking, and ends in time whatever the game does.

use std::{
    env,
    fs::OpenOptions,
    io::{self, Read, Write},
    os::windows::fs::OpenOptionsExt,
    path::Path,
    process::{self, Child, Command, Stdio},
    thread,
};

use crate::{
    play::{ANSWERS_WITHIN, Chance, Handed},
    system::hide,
};

/// Makes VRX the one that talks. The name of the pipe comes after it.
const TALKS: &str = "--talks-to-game";
const PIPES: &str = r"\\.\pipe\";
/// What it says when it has the game on the line.
const READY: u8 = 2;
/// What the game answers when it goes there.
const YES: u8 = 1;
/// Whoever answers learns who asked, and can do nothing in their name.
const SECURITY_IDENTIFICATION: u32 = 0x0001_0000;

/// Gives a link to whoever listens on the pipe `name`, if `chance` is still there
/// right before that. `vrx` is the program that talks to them. When this comes
/// back, nothing of it goes on.
pub fn hand_over(vrx: &Path, name: &str, link: &str, chance: &Chance) -> Handed {
    let mut talker = Command::new(vrx);
    talker.args([TALKS, name]);
    talker.stdin(Stdio::piped()).stdout(Stdio::piped());
    talker.stderr(Stdio::null());
    hide(&mut talker);
    let Ok(mut talker) = talker.spawn() else {
        return Handed::Not;
    };
    let handed = tell(&mut talker, link, chance);
    talker.wait().ok();
    handed
}

fn tell(talker: &mut Child, link: &str, chance: &Chance) -> Handed {
    let (Some(mut says), Some(mut hears)) = (talker.stdout.take(), talker.stdin.take()) else {
        return Handed::Not;
    };
    // `None` when it ended.
    let mut next = || {
        let mut byte = [0];
        says.read_exact(&mut byte).ok().map(|()| byte[0])
    };
    // Whoever hears no link says none.
    if next() != Some(READY) || !chance.take() || hears.write_all(link.as_bytes()).is_err() {
        return Handed::Not;
    }
    drop(hears);
    match next() {
        Some(YES) => Handed::Took,
        Some(_) => Handed::Not,
        None => Handed::Silent,
    }
}

/// Talks to a game, if that is all this VRX was started for. `main` calls it first,
/// and ends when it gives back `true`.
pub fn talks_to_game() -> bool {
    let mut words = env::args().skip(1);
    if words.next().is_none_or(|word| word != TALKS) {
        return false;
    }
    thread::spawn(|| {
        thread::sleep(ANSWERS_WITHIN);
        process::exit(1);
    });
    if let Some(name) = words.next().filter(|name| name.starts_with(PIPES)) {
        // Whoever started this sees that it ends without an answer.
        talk(&name).ok();
    }
    true
}

fn talk(name: &str) -> io::Result<()> {
    let mut pipe = OpenOptions::new();
    pipe.read(true).write(true);
    let mut pipe = pipe
        .security_qos_flags(SECURITY_IDENTIFICATION)
        .open(name)?;
    let mut says = io::stdout();
    says.write_all(&[READY])?;
    says.flush()?;
    let mut link = Vec::new();
    io::stdin().read_to_end(&mut link)?;
    if link.is_empty() {
        return Ok(());
    }
    pipe.write_all(&link)?;
    let mut answer = [0];
    pipe.read_exact(&mut answer)?;
    says.write_all(&answer)?;
    says.flush()
}
