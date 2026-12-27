//! Plays an open game on Windows, and has VRX hand it a link.

#![cfg(windows)]
#![allow(
    clippy::unwrap_used,
    reason = "a test stops at the first surprise, also in what it calls"
)]

use std::{
    path::Path,
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::windows::named_pipe::{NamedPipeServer, ServerOptions},
    runtime, time,
};
use vrx_app::{Chance, Handed, hand_over};

const LINK: &str = "vrchat://launch?id=wrld-1:1";
/// By then VRX has long hung up.
const LONG: Duration = Duration::from_secs(20);
/// How long Windows may take to tell the game.
const SOON: Duration = Duration::from_secs(1);

fn name(of: &str) -> String {
    format!(r"\\.\pipe\vrx-test-{of}-{}", std::process::id())
}

fn join(name: &str, chance: &Chance) -> Handed {
    hand_over(Path::new(env!("CARGO_BIN_EXE_vrx")), name, LINK, chance)
}

/// Runs a game that listens on this pipe, from before this comes back.
fn game<T: Send + 'static>(
    name: &str,
    plays: impl AsyncFnOnce(NamedPipeServer) -> T + Send + 'static,
) -> thread::JoinHandle<T> {
    let (say, ready) = mpsc::channel();
    let name = name.to_owned();
    let game = thread::spawn(move || {
        let mut runtime = runtime::Builder::new_current_thread();
        let runtime = runtime.enable_all().build().unwrap();
        runtime.block_on(async {
            // Without room for what nobody listens to, VRX has to wait to say it.
            let mut pipe = ServerOptions::new();
            let pipe = pipe.max_instances(1).in_buffer_size(0).create(name);
            say.send(()).unwrap();
            plays(pipe.unwrap()).await
        })
    });
    ready.recv().unwrap();
    game
}

async fn hear(pipe: &mut NamedPipeServer) -> String {
    let mut link = vec![0; LINK.len()];
    pipe.read_exact(&mut link).await.unwrap();
    String::from_utf8(link).unwrap()
}

/// Waits until VRX hangs up, and drops what it still says.
async fn hang_up(pipe: &mut NamedPipeServer, within: Duration) -> bool {
    let hears = async { while pipe.read_u8().await.is_ok() {} };
    time::timeout(within, hears).await.is_ok()
}

#[test]
fn a_game_says_yes_or_no() {
    for (answer, handed) in [(1, Handed::Took), (0, Handed::Not)] {
        let name = name(&format!("says-{answer}"));
        let game = game(&name, async move |mut pipe| {
            pipe.connect().await.unwrap();
            let link = hear(&mut pipe).await;
            pipe.write_u8(answer).await.unwrap();
            (link, hang_up(&mut pipe, LONG).await)
        });
        assert_eq!(join(&name, &Chance::default()), handed);
        assert_eq!(game.join().unwrap(), (LINK.to_owned(), true));
    }
}

#[test]
fn vrx_hangs_up_on_a_game_that_does_not_answer() {
    let name = name("silent");
    let game = game(&name, async |mut pipe| {
        pipe.connect().await.unwrap();
        let link = hear(&mut pipe).await;
        assert!(hang_up(&mut pipe, LONG).await);
        (link, Instant::now())
    });
    let chance = Chance::default();
    assert_eq!(join(&name, &chance), Handed::Silent);
    let over = Instant::now();
    assert!(!chance.call_off(), "the game has it");
    let (link, hung_up) = game.join().unwrap();
    assert_eq!(link, LINK);
    assert!(hung_up < over + SOON);
}

/// Such a game does not even take the link. Later it listens again.
#[test]
fn the_next_join_works_after_a_game_that_did_not_listen() {
    let name = name("stalled");
    let (say, over) = mpsc::channel();
    let (listens, again) = mpsc::channel();
    let game = game(&name, async move |mut pipe| {
        pipe.connect().await.unwrap();
        over.recv().unwrap();
        let is_over = hang_up(&mut pipe, SOON).await;
        pipe.disconnect().unwrap();
        listens.send(()).unwrap();
        pipe.connect().await.unwrap();
        let link = hear(&mut pipe).await;
        pipe.write_u8(1).await.unwrap();
        assert!(hang_up(&mut pipe, LONG).await);
        (is_over, link)
    });
    assert_eq!(join(&name, &Chance::default()), Handed::Silent);
    say.send(()).unwrap();
    again.recv().unwrap();
    assert_eq!(join(&name, &Chance::default()), Handed::Took);
    assert_eq!(game.join().unwrap(), (true, LINK.to_owned()));
}

#[test]
fn a_join_that_was_called_off_says_nothing() {
    let chance = Chance::default();
    assert_eq!(join(&name("nobody"), &chance), Handed::Not);
    assert!(chance.call_off(), "nobody has it");

    let name = name("off");
    let game = game(&name, async |mut pipe| {
        pipe.connect().await.unwrap();
        pipe.read_u8().await.is_err()
    });
    assert_eq!(join(&name, &chance), Handed::Not);
    assert!(game.join().unwrap(), "it heard something");
}
