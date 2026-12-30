//! VRX's releases on GitHub.

use std::{
    path::Path,
    sync::{Arc, Mutex, PoisonError},
    time::{Duration, Instant, SystemTime},
};

use jiff::fmt::rfc2822;
use ureq::{
    Agent, Body,
    http::{
        Response, StatusCode, Uri,
        header::{DATE, LOCATION},
    },
    tls::{RootCerts, TlsConfig},
};

use crate::{
    Channel, Pack, Packed, Release, Source, Trouble, Version,
    feed::{self, version_of},
    packed,
};

/// The page with all releases, which a browser can open, too.
pub const PAGE: &str = "https://github.com/Imperix1155/VRX/releases";

const USER_AGENT: &str = concat!("VRX/", env!("CARGO_PKG_VERSION"));
/// How long the answer to a question may take.
const ANSWERS_WITHIN: Duration = Duration::from_secs(15);
/// How long nothing may come in the middle of a file, and how long all of it may take.
const NOTHING_FOR: Duration = Duration::from_secs(30);
const FETCHED_WITHIN: Duration = Duration::from_secs(60 * 60);
/// Most bytes VRX reads of the page, of a list of files, and of a file.
const LARGEST_PAGE: u64 = 4 * 1024 * 1024;
const LARGEST_LIST: u64 = 64 * 1024;
const LARGEST_FILE: u64 = 1024 * 1024 * 1024;
/// GitHub keeps files somewhere else and sends VRX there. Not further than this.
const REDIRECTS: usize = 3;
/// A release can be on the page before its files are. Then the one before it counts, for
/// so many of them.
const TRIES: usize = 3;

pub struct GitHub {
    agent: Agent,
    page: String,
    is_theirs: fn(&Uri) -> bool,
    /// What time it was by its clock at its last answer, and when that came.
    time: Mutex<Option<(Instant, SystemTime)>>,
}

impl Default for GitHub {
    fn default() -> Self {
        Self {
            agent: agent(true),
            page: PAGE.to_owned(),
            is_theirs,
            time: Mutex::default(),
        }
    }
}

fn agent(https_only: bool) -> Agent {
    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    let tls = TlsConfig::builder()
        .unversioned_rustls_crypto_provider(provider)
        .root_certs(RootCerts::PlatformVerifier)
        .build();
    let config = Agent::config_builder()
        .tls_config(tls)
        .https_only(https_only)
        // `open` looks where one leads before it goes there.
        .max_redirects(0)
        .max_redirects_will_error(false)
        .http_status_as_error(false)
        .timeout_connect(Some(ANSWERS_WITHIN))
        .timeout_recv_response(Some(ANSWERS_WITHIN))
        .timeout_per_read(Some(NOTHING_FOR))
        .timeout_global(Some(FETCHED_WITHIN))
        .user_agent(USER_AGENT)
        .build();
    config.into()
}

/// Whether GitHub keeps releases there.
fn is_theirs(address: &Uri) -> bool {
    let is_secure = address.scheme_str() == Some("https");
    // Neither a name nor a port stands beside the host.
    let host = address.authority().map(|authority| authority.as_str());
    let is_host = |host: &str| host == "github.com" || host.ends_with(".githubusercontent.com");
    is_secure && host.is_some_and(is_host)
}

fn read(mut answer: Response<Body>, most: u64) -> Result<String, Trouble> {
    let body = answer.body_mut().with_config().limit(most);
    body.read_to_string().map_err(|error| {
        if matches!(error, ureq::Error::BodyExceedsLimit(_)) {
            Trouble::Odd
        } else {
            Trouble::Unreachable
        }
    })
}

impl GitHub {
    fn ask(&self, address: &str) -> Result<Response<Body>, Trouble> {
        let answer = self.agent.get(address).call();
        let answer = answer.map_err(|_| Trouble::Unreachable)?;
        if let Some(date) = date(&answer) {
            let mut time = self.time.lock().unwrap_or_else(PoisonError::into_inner);
            *time = Some((Instant::now(), date));
        }
        Ok(answer)
    }

    /// Goes where GitHub keeps it. `None` when it is not there.
    fn open(&self, address: String) -> Result<Option<Response<Body>>, Trouble> {
        let mut address = address;
        for _ in 0..=REDIRECTS {
            let answer = self.ask(&address)?;
            let status = answer.status();
            if status.is_success() {
                return Ok(Some(answer));
            } else if status == StatusCode::NOT_FOUND {
                return Ok(None);
            } else if !status.is_redirection() {
                return Err(Trouble::Unreachable);
            }
            let to: Uri = leads_to(&answer)
                .and_then(|to| to.parse().ok())
                .filter(self.is_theirs)
                .ok_or(Trouble::Odd)?;
            address = to.to_string();
        }
        Err(Trouble::Odd)
    }

    /// The name of the newest finished one, which GitHub says without a long answer.
    fn newest_finished(&self) -> Result<Option<String>, Trouble> {
        let answer = self.ask(&format!("{}/latest", self.page))?;
        let status = answer.status();
        if status == StatusCode::NOT_FOUND {
            return Ok(None);
        } else if !status.is_redirection() {
            return Err(Trouble::Unreachable);
        }
        let to = leads_to(&answer).ok_or(Trouble::Odd)?;
        let tag = to.strip_prefix(&format!("{}/tag/", self.page));
        // Without any release, it leads back to the page.
        Ok(tag.map(str::to_owned))
    }

    /// All it may be, the newest first.
    fn may_be(&self, channel: Channel, running: &Version) -> Result<Vec<Named>, Trouble> {
        let mut tags = Vec::new();
        if channel != Channel::Stable {
            let answer = self.open(format!("{}.atom", self.page))?;
            let page = read(answer.ok_or(Trouble::Odd)?, LARGEST_PAGE)?;
            let theirs = feed::tags(&page, &format!("{}/tag/", self.page));
            tags.extend(theirs.into_iter().map(str::to_owned));
        }
        let is_finished = |tag: &String| version_of(tag).is_some_and(|it| it.is_finished());
        // The page only has the last few.
        if !tags.iter().any(is_finished) {
            tags.extend(self.newest_finished()?);
        }
        let named = tags.into_iter().filter_map(|tag| {
            let version = version_of(&tag)?;
            Some(Named { version, tag })
        });
        let is_wanted = |named: &Named| channel.takes(&named.version) && named.version > *running;
        let mut named: Vec<Named> = named.filter(is_wanted).collect();
        named.sort_unstable_by(|one, other| other.version.cmp(&one.version));
        named.truncate(TRIES);
        Ok(named)
    }
}

struct Named {
    version: Version,
    tag: String,
}

fn leads_to(answer: &Response<Body>) -> Option<&str> {
    answer.headers().get(LOCATION)?.to_str().ok()
}

/// What time it is, as an answer says.
fn date(answer: &Response<Body>) -> Option<SystemTime> {
    let date = answer.headers().get(DATE)?.to_str().ok()?;
    let date = rfc2822::parse(date.trim()).ok()?;
    date.timestamp().try_into().ok()
}

impl Pack {
    /// The list of files that has this one. Every channel has a list of its own.
    pub fn list(self, version: &Version) -> String {
        let channel = version.channel_name();
        match self {
            Self::Installer => format!("{channel}.yml"),
            Self::AppImage | Self::Deb => format!("{channel}-linux.yml"),
        }
    }

    /// The file in this list that VRX fetches. The release workflow asks the same, before
    /// anybody gets that release.
    pub fn pick(self, list: &str, version: &Version) -> Option<Packed> {
        let (says, files) = feed::read(list)?;
        let file = files.into_iter().find(|file| self.is_it(file));
        file.filter(|_| says == *version)
    }

    fn is_it(self, file: &Packed) -> bool {
        let ends = match self {
            Self::Installer => "-setup.exe",
            Self::AppImage => "-x86_64.AppImage",
            Self::Deb => "_amd64.deb",
        };
        file.name.ends_with(ends) && (1..=LARGEST_FILE).contains(&file.size)
    }
}

impl Source for GitHub {
    fn newest(
        &self,
        channel: Channel,
        running: &Version,
        pack: Pack,
    ) -> Result<Option<Release>, Trouble> {
        let mut trouble = None;
        for Named { version, tag } in self.may_be(channel, running)? {
            let list = pack.list(&version);
            let Some(answer) = self.open(format!("{}/download/{tag}/{list}", self.page))? else {
                trouble = Some(Trouble::Odd);
                continue;
            };
            let list = read(answer, LARGEST_LIST)?;
            let file = pack.pick(&list, &version).ok_or(Trouble::Odd)?;
            return Ok(Some(Release { version, tag, file }));
        }
        trouble.map_or(Ok(None), Err)
    }

    fn fetch(
        &self,
        release: &Release,
        to: &Path,
        goes_on: &mut dyn FnMut(u64) -> bool,
    ) -> Result<(), Trouble> {
        let Release { tag, file, .. } = release;
        let answer = self.open(format!("{}/download/{tag}/{}", self.page, file.name))?;
        let mut answer = answer.ok_or(Trouble::Odd)?;
        // What is longer than it says is not the file either.
        let body = answer.body_mut().with_config().limit(file.size + 1);
        packed::put(to, |into| {
            packed::copy(&mut body.reader(), into, file, goes_on)
        })
    }

    fn time(&self) -> Option<(Instant, SystemTime)> {
        *self.time.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

#[cfg(test)]
mod tests {
    use std::{
        collections::HashMap,
        fs::{self, File},
        io::{BufRead, BufReader, Seek, Write},
        net::{TcpListener, TcpStream},
        path::PathBuf,
        sync::Mutex,
        thread,
    };

    use base64::{Engine, prelude::BASE64_STANDARD};
    use sha2::{Digest, Sha512};

    use super::*;

    const PAGE: &str = "/vrx/releases";
    const FILE: &[u8] = b"the newest VRX";

    /// Stands in for GitHub on this computer. What it has is at a path: a status, where
    /// that leads, and what is there.
    #[derive(Default)]
    struct Pretend {
        has: HashMap<String, (u16, String, Vec<u8>)>,
    }

    struct Runs {
        github: GitHub,
        asked: Arc<Mutex<Vec<String>>>,
    }

    impl Pretend {
        fn says(mut self, path: &str, what: impl Into<Vec<u8>>) -> Self {
            self.has
                .insert(format!("{PAGE}{path}"), (200, String::new(), what.into()));
            self
        }

        /// `HERE` in `to` is its own address.
        fn leads(mut self, path: &str, to: &str) -> Self {
            let to = (302, to.to_owned(), Vec::new());
            self.has.insert(format!("{PAGE}{path}"), to);
            self
        }

        /// A release of this version with its list and a file.
        fn release(self, version: &str, list: &str) -> Self {
            let print = BASE64_STANDARD.encode(Sha512::digest(FILE));
            let name = format!("vrx-{version}-setup.exe");
            let size = FILE.len();
            let files = format!(
                "version: {version}\nfiles:\n  - url: {name}\n    sha512: {print}\n    size: {size}\n"
            );
            self.says(&format!("/download/v{version}/{list}"), files)
                .says(&format!("/download/v{version}/{name}"), FILE)
        }

        /// The page with these.
        fn lists(self, versions: &[&str]) -> Self {
            let entry = |version: &&str| format!("<link href=\"HERE{PAGE}/tag/v{version}\"/>\n");
            let page: String = versions.iter().map(entry).collect();
            self.says(".atom", page)
        }

        fn run(self) -> Runs {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let here = format!("http://{}", listener.local_addr().unwrap());
            let asked = Arc::<Mutex<Vec<String>>>::default();
            let github = GitHub {
                agent: agent(false),
                page: format!("{here}{PAGE}"),
                is_theirs: |address| address.host() == Some("127.0.0.1"),
                time: Mutex::default(),
            };
            let hears = asked.clone();
            thread::spawn(move || {
                for stream in listener.incoming() {
                    self.answer(stream.unwrap(), &here, &hears);
                }
            });
            Runs { github, asked }
        }

        fn answer(&self, mut stream: TcpStream, here: &str, asked: &Mutex<Vec<String>>) {
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            let path = line.split(' ').nth(1).unwrap_or_default().to_owned();
            while reader.read_line(&mut line).unwrap() > 2 {}
            let nothing = (404, String::new(), Vec::new());
            let (status, to, what) = self.has.get(&path).unwrap_or(&nothing);
            let what = match String::from_utf8(what.clone()) {
                Ok(words) => words.replace("HERE", here).into_bytes(),
                Err(_) => what.clone(),
            };
            asked.lock().unwrap().push(path.replace(PAGE, ""));
            let to = to.replace("HERE", here);
            write!(
                stream,
                "HTTP/1.1 {status} OK\r\nLocation: {to}\r\nContent-Length: {}\r\n\
                 Date: Thu, 01 Jan 2026 00:01:30 GMT\r\nConnection: close\r\n\r\n",
                what.len()
            )
            .unwrap();
            stream.write_all(&what).ok();
        }
    }

    impl Runs {
        fn newest(&self, channel: Channel, running: &str) -> Result<Option<String>, Trouble> {
            let running = running.parse().unwrap();
            let found = self.github.newest(channel, &running, Pack::Installer)?;
            Ok(found.map(|release| release.version.to_string()))
        }

        fn asked(&self) -> Vec<String> {
            std::mem::take(&mut self.asked.lock().unwrap())
        }
    }

    fn found(version: &str) -> Result<Option<String>, Trouble> {
        Ok(Some(version.to_owned()))
    }

    #[test]
    fn only_a_newer_one_is_found() {
        let pretend = Pretend::default()
            .leads("/latest", "HERE/vrx/releases/tag/v2.0.1")
            .release("2.0.1", "latest.yml");
        let runs = pretend.run();
        assert_eq!(runs.newest(Channel::Stable, "2.0.0"), found("2.0.1"));
        assert_eq!(runs.asked(), ["/latest", "/download/v2.0.1/latest.yml"]);
        assert_eq!(runs.newest(Channel::Stable, "2.0.1-beta.4"), found("2.0.1"));
        runs.asked();
        for running in ["2.0.1", "2.0.2-dev.0", "3.0.0"] {
            assert_eq!(runs.newest(Channel::Stable, running), Ok(None));
            assert_eq!(runs.asked(), ["/latest"], "nothing more to know");
        }
    }

    #[test]
    fn every_answer_says_what_time_it_is() {
        let runs = Pretend::default().run();
        assert_eq!(runs.github.time(), None);
        assert_eq!(runs.newest(Channel::Stable, "2.0.0"), Ok(None));
        let new_year = SystemTime::UNIX_EPOCH + Duration::from_secs(1_767_225_600);
        let (at, said) = runs.github.time().unwrap();
        assert_eq!(said, new_year + Duration::from_secs(90));
        assert!(at.elapsed() < ANSWERS_WITHIN);
    }

    #[test]
    fn a_channel_has_early_ones_and_the_finished_ones() {
        let lists = |versions: &[&str]| {
            let pretend = Pretend::default().lists(versions);
            let pretend = pretend.leads("/latest", "HERE/vrx/releases/tag/v2.0.1");
            pretend
                .release("2.0.1", "latest.yml")
                .release("2.1.0", "latest.yml")
                .release("2.1.0-beta.2", "beta.yml")
                .release("2.1.0-dev.7", "dev.yml")
                .run()
        };
        let runs = lists(&["2.1.0-dev.7", "2.1.0-beta.2", "2.1.0-beta.1", "2.0.1"]);
        assert_eq!(runs.newest(Channel::Beta, "2.0.0"), found("2.1.0-beta.2"));
        assert_eq!(runs.asked(), [".atom", "/download/v2.1.0-beta.2/beta.yml"]);
        assert_eq!(runs.newest(Channel::Dev, "2.0.0"), found("2.1.0-dev.7"));
        let runs = lists(&["2.1.0", "2.1.0-beta.2"]);
        assert_eq!(runs.newest(Channel::Beta, "2.1.0-beta.2"), found("2.1.0"));
        // The page is full of the ones of another channel.
        let runs = lists(&["2.1.0-dev.7", "2.1.0-dev.6"]);
        assert_eq!(runs.newest(Channel::Beta, "2.0.0"), found("2.0.1"));
        assert_eq!(runs.asked()[..2], [".atom", "/latest"]);
    }

    /// Its name is there first, then its files.
    #[test]
    fn one_without_files_does_not_count_yet() {
        let pretend = Pretend::default().lists(&["2.2.0-beta.1", "2.1.0"]);
        let runs = pretend.release("2.1.0", "latest.yml").run();
        assert_eq!(runs.newest(Channel::Beta, "2.0.0"), found("2.1.0"));
        let runs = Pretend::default().lists(&["2.2.0-beta.1", "2.1.0"]).run();
        let newest = runs.newest(Channel::Beta, "2.0.0");
        assert_eq!(newest, Err(Trouble::Odd));
    }

    #[test]
    fn what_makes_no_sense_is_no_release() {
        assert_eq!(
            Pretend::default().run().newest(Channel::Stable, "2.0.0"),
            Ok(None)
        );
        let leads = |to: &str| Pretend::default().leads("/latest", to);
        for to in [
            "HERE/vrx/releases",
            "https://example.com/vrx/releases/tag/v9.0.0",
        ] {
            assert_eq!(leads(to).run().newest(Channel::Stable, "2.0.0"), Ok(None));
        }
        let newer = || leads("HERE/vrx/releases/tag/v2.0.1");
        let odd = [
            newer().says("/download/v2.0.1/latest.yml", "nothing of use"),
            newer().says("/download/v2.0.1/latest.yml", "version: 2.0.1\n"),
            newer().says(
                "/download/v2.0.1/latest.yml",
                vec![b'a'; LARGEST_LIST as usize + 1],
            ),
            // Somebody else's list.
            newer().release("2.0.9", "latest.yml").leads(
                "/download/v2.0.1/latest.yml",
                "HERE/vrx/releases/download/v2.0.9/latest.yml",
            ),
            newer().leads(
                "/download/v2.0.1/latest.yml",
                "http://example.com/latest.yml",
            ),
            newer().leads(
                "/download/v2.0.1/latest.yml",
                "HERE/vrx/releases/download/v2.0.1/latest.yml",
            ),
        ];
        for (index, pretend) in odd.into_iter().enumerate() {
            let newest = pretend.run().newest(Channel::Stable, "2.0.0");
            assert_eq!(newest, Err(Trouble::Odd), "{index}");
        }
    }

    #[test]
    fn it_only_goes_where_github_keeps_things() {
        let goes = |address: &str| is_theirs(&address.parse().unwrap());
        for right in [
            "https://github.com/Imperix1155/VRX/releases/tag/v2.0.0",
            "https://release-assets.githubusercontent.com/file?sig=a%2Fb",
        ] {
            assert!(goes(right), "{right}");
        }
        for wrong in [
            "http://github.com/file",
            "https://github.com.example.com/file",
            "https://example.com/github.com",
            "https://evilgithubusercontent.com/file",
            "https://github.com:8443/file",
            "https://somebody@github.com/file",
            "/file",
        ] {
            assert!(!goes(wrong), "{wrong}");
        }
        let unsafe_page = agent(true).get("http://127.0.0.1:1/").call();
        assert!(matches!(unsafe_page, Err(ureq::Error::RequireHttpsOnly(_))));
    }

    fn place(name: &str) -> PathBuf {
        let name = format!("vrx-updates-{name}-{}", std::process::id());
        std::env::temp_dir().join(name)
    }

    #[test]
    fn the_file_is_there_once_all_of_it_is_right() {
        let pretend = Pretend::default()
            .leads("/latest", "HERE/vrx/releases/tag/v2.0.1")
            .release("2.0.1", "latest.yml")
            .says("/elsewhere", FILE)
            .leads(
                "/download/v2.0.1/vrx-2.0.1-setup.exe",
                "HERE/vrx/releases/elsewhere",
            );
        let runs = pretend.run();
        let newest =
            runs.github
                .newest(Channel::Stable, &"2.0.0".parse().unwrap(), Pack::Installer);
        let release = newest.unwrap().unwrap();
        let to = place("right");
        let mut heard = Vec::new();
        let fetched = runs.github.fetch(&release, &to, &mut |done| {
            heard.push(done);
            true
        });
        assert_eq!(fetched, Ok(()));
        assert_eq!(heard.last(), Some(&(FILE.len() as u64)));
        assert_eq!(fs::read(&to).unwrap(), FILE);
        assert!(!to.with_extension("part").exists());

        let mut file = File::open(&to).unwrap();
        assert_eq!(release.file.is_in(&mut file), Ok(()));
        fs::write(&to, b"some other VRX").unwrap();
        file.rewind().unwrap();
        assert_eq!(release.file.is_in(&mut file), Err(Trouble::Broken));
        fs::remove_file(&to).unwrap();
    }

    #[test]
    fn another_file_never_gets_the_name() {
        let release = |size: u64, says: &[u8]| Release {
            version: "2.0.1".parse().unwrap(),
            tag: "v2.0.1".into(),
            file: Packed {
                name: "vrx-2.0.1-setup.exe".into(),
                size,
                print: Sha512::digest(says).into(),
            },
        };
        let whole = FILE.len() as u64;
        let runs = Pretend::default().release("2.0.1", "latest.yml").run();
        let to = place("wrong");
        for (release, goes_on, trouble) in [
            (release(whole, b"another"), true, Trouble::Broken),
            (release(whole - 1, FILE), true, Trouble::Broken),
            (release(whole + 1, FILE), true, Trouble::Broken),
            (release(whole, FILE), false, Trouble::Stopped),
        ] {
            let fetched = runs.github.fetch(&release, &to, &mut |_| goes_on);
            assert_eq!(fetched, Err(trouble));
            assert!(!to.exists() && !to.with_extension("part").exists());
        }
        let nowhere = to.join("no").join("folder");
        let fetched = runs
            .github
            .fetch(&release(whole, FILE), &nowhere, &mut |_| true);
        let is_missing = Trouble::Disk(std::io::ErrorKind::NotFound);
        assert_eq!(fetched, Err(is_missing));
    }
}
