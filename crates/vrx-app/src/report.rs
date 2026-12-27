//! What helps to find a problem: the page to report one on, and how much memory and
//! processor VRX uses. Nothing here is about the user, and nothing is sent by itself.

use std::{
    sync::OnceLock,
    time::{Duration, Instant},
};

use gpui::App;
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

use vrx_platforms::Asked;
use vrx_updates::Pack;

use crate::{
    start::{IS_RELEASED, NAME},
    store::Store,
    words::size,
};

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
/// Where problems are reported.
const REPORT_PAGE: &str = "https://github.com/Imperix1155/VRX/issues/new?";
/// The most letters of one answer that is filled in already.
const ANSWER_MOST: usize = 80;
/// Windows 11 still calls itself 10, from this build on.
const WINDOWS_11: u32 = 22_000;

/// How much VRX uses right now.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Used {
    /// In bytes.
    pub memory: u64,
    /// Percent of one core since the last look. `None` at the first one.
    pub processor: Option<f32>,
}

/// Looks how much VRX uses. It can wait a moment. `None` when the computer does not
/// say.
pub type Meter = Box<dyn FnMut() -> Option<Used> + Send>;

/// The meter for this program on this computer.
pub fn meter() -> Meter {
    let mut system = System::new().ok();
    let me = Pid::from_u32(std::process::id());
    let mut has_looked = false;
    Box::new(move || {
        let system = system.as_mut()?;
        let what = ProcessRefreshKind::nothing().with_memory().with_cpu();
        system.refresh_processes_specifics(ProcessesToUpdate::Some(&[me]), false, what);
        let process = system.process(me)?;
        let processor = has_looked.then(|| process.cpu_usage());
        has_looked = true;
        Some(Used {
            memory: process.memory(),
            processor,
        })
    })
}

/// The computer's system, as a bug report says it: "Windows 11 (10.0.22631, x64)".
pub fn system() -> String {
    let release = System::kernel_version().unwrap_or_default();
    named(std::env::consts::OS, &release, std::env::consts::ARCH)
}

/// Only the numbers at the beginning. Whoever builds a kernel can write anything after
/// them, also what the computer or its owner is called.
fn numbers(release: &str) -> &str {
    let end = release.find(|letter: char| !letter.is_ascii_digit() && letter != '.');
    end.map_or(release, |end| &release[..end])
        .trim_end_matches('.')
}

fn named(system: &str, release: &str, processor: &str) -> String {
    let release = numbers(release);
    let processor = match processor {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        other => other,
    };
    match system {
        "windows" => {
            let is_new = release.parse().is_ok_and(|build: u32| build >= WINDOWS_11);
            let name = if is_new { "11" } else { "10" };
            format!("Windows {name} (10.0.{release}, {processor})")
        }
        "linux" => format!("Linux (kernel {release}, {processor})"),
        "macos" => format!("macOS (Darwin {release}, {processor})"),
        other => format!("{other} ({release}, {processor})"),
    }
}

/// How VRX came onto the computer, for whoever reads a report. The form names them all.
const fn install(is_released: bool, came_as: Option<Pack>) -> &'static str {
    match came_as {
        _ if !is_released => "Test build",
        Some(Pack::Installer) => "Windows installer",
        Some(Pack::AppImage) => "Linux AppImage",
        Some(Pack::Deb) => "Linux deb",
        None if cfg!(windows) => "Windows portable",
        None => "By hand",
    }
}

/// The page with the version and the system filled in.
fn report_page(system: &str, install: &str) -> String {
    let answers = [
        ("template", "bug_report.yml"),
        ("version", VERSION),
        ("install", install),
        ("os", system),
    ];
    let answers = answers.map(|(name, answer)| format!("{name}={}", in_link(answer)));
    format!("{REPORT_PAGE}{}", answers.join("&"))
}

/// An answer as a link says it. Only plain letters, digits and a few signs stay.
fn in_link(answer: &str) -> String {
    let stays = |letter: &char| letter.is_ascii_alphanumeric() || " _.()+-".contains(*letter);
    let letters = answer.chars().filter(stays).take(ANSWER_MOST);
    let mut link = String::new();
    for letter in letters {
        if letter.is_ascii_alphanumeric() || "_.-".contains(letter) {
            link.push(letter);
        } else {
            link.push_str(&format!("%{:02X}", u32::from(letter)));
        }
    }
    link
}

/// Opens the page where the user can report a problem.
pub fn report_bug(cx: &App) {
    let computer = &Store::of(cx).computer;
    let page = report_page(&computer.system(), install(IS_RELEASED, computer.came_as()));
    computer.open(&page, cx);
}

static STARTED: OnceLock<Instant> = OnceLock::new();
static OPENED_AFTER: OnceLock<Duration> = OnceLock::new();

/// VRX starts now.
pub fn starts() {
    STARTED.get_or_init(Instant::now);
}

/// The window VRX started with has everything in it for the first time.
pub fn window_is_there() {
    if let Some(started) = STARTED.get() {
        OPENED_AFTER.get_or_init(|| started.elapsed());
    }
}

/// How long the user waited for the window. `None` when VRX started without one.
pub fn opened_after() -> Option<Duration> {
    OPENED_AFTER.get().copied()
}

/// "0.4 s"
pub fn seconds(time: Duration) -> String {
    format!("{:.1} s", time.as_secs_f32())
}

/// "0.3%"
pub fn percent(share: f32) -> String {
    format!("{share:.1}%")
}

/// Everything above in a few lines, to paste into a report. In English, whatever VRX
/// speaks. `connections` is what the top of a page says, and `requests` how many went
/// to each platform.
pub fn written(used: Used, system: &str, connections: &str, requests: &[(&str, Asked)]) -> String {
    let processor = used.processor.map_or("not measured yet".into(), |share| {
        format!("{} of one core", percent(share))
    });
    let window = opened_after().map_or("started without it".into(), seconds);
    let mut lines = vec![
        format!("{NAME} {VERSION}"),
        format!("System: {system}"),
        format!("Memory: {}", size(used.memory)),
        format!("Processor: {processor}"),
        format!("Window open after: {window}"),
        format!("Connections: {connections}"),
    ];
    lines.extend(requests.iter().map(|(name, asked)| {
        let Asked {
            in_all,
            in_a_minute,
        } = asked;
        format!("{name} requests: {in_all} in the last hour, at most {in_a_minute} in a minute")
    }));
    lines.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_the_system() {
        assert_eq!(
            named("windows", "22631", "x86_64"),
            "Windows 11 (10.0.22631, x64)"
        );
        assert_eq!(
            named("windows", "19045", "x86_64"),
            "Windows 10 (10.0.19045, x64)"
        );
        assert_eq!(
            named("macos", "27.0.0", "aarch64"),
            "macOS (Darwin 27.0.0, arm64)"
        );
        for release in ["6.8.0-45-generic", "6.8.0.iris-laptop", "6.8.0"] {
            let system = named("linux", release, "x86_64");
            assert_eq!(system, "Linux (kernel 6.8.0, x64)");
        }
    }

    #[test]
    fn a_report_says_only_what_the_computer_is() {
        let link = report_page("Windows 11 (10.0.22631, x64)&title=x#y", "Test build");
        let rest = link.strip_prefix(REPORT_PAGE).unwrap();
        let version = VERSION.replace('+', "%2B");
        assert_eq!(
            rest,
            format!(
                "template=bug_report.yml&version={version}&install=Test%20build\
                 &os=Windows%2011%20%2810.0.22631%20x64%29titlexy"
            )
        );
        assert!(in_link(&"a".repeat(500)).len() == ANSWER_MOST);
    }

    #[test]
    fn a_report_says_how_vrx_got_there() {
        let form = include_str!("../../../.github/ISSUE_TEMPLATE/bug_report.yml");
        let packs = [Pack::Installer, Pack::AppImage, Pack::Deb].map(Some);
        for came_as in packs.into_iter().chain([None]) {
            let says = install(true, came_as);
            assert!(form.contains(says), "{says}");
            assert_eq!(install(false, came_as), "Test build");
        }
        let alone = if cfg!(windows) {
            "Windows portable"
        } else {
            "By hand"
        };
        assert_eq!(install(true, None), alone);
    }

    #[test]
    fn measures_itself() {
        let mut meter = meter();
        let first = meter().unwrap();
        assert!(first.memory > 0 && first.processor.is_none());
        assert!(meter().unwrap().processor.is_some());
    }
}
