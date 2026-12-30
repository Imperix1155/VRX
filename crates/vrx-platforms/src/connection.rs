//! The one way VRX asks a platform something: politely, and only over a secure
//! connection.

use std::{
    borrow::Cow,
    cell::Cell,
    fmt::{Display, Write},
    panic::Location,
    sync::{Arc, Mutex, PoisonError},
    time::{Duration, Instant, SystemTime},
};

use jiff::{Timestamp, fmt::rfc2822};
use serde::{Serialize, de::DeserializeOwned};
use ureq::{
    Agent, Body, Error, Timeout,
    config::Config,
    http::{
        HeaderMap, HeaderValue, Method, Request, Response, StatusCode,
        header::{CONTENT_LENGTH, CONTENT_TYPE, DATE, LOCATION, RETRY_AFTER, SET_COOKIE},
    },
    tls::{RootCerts, TlsConfig},
    unversioned::{
        resolver::DefaultResolver,
        transport::{ConnectionDetails, Connector, DefaultConnector, Transport},
    },
};
use zeroize::Zeroizing;

use crate::{
    account::Problem,
    caller::{Caller, Stop, Urgency},
    gate::{Asked, Gate, Pace, Ticket},
    limits::{LARGEST_ANSWER, REQUEST_TIMEOUT, STOP_IS_SEEN_AFTER},
    socket::{Socket, SocketProblem},
};

/// Says which app is asking and where to reach its makers, as VRChat wants.
pub(crate) const USER_AGENT: &str = concat!(
    "VRX/",
    env!("CARGO_PKG_VERSION"),
    " (https://github.com/Imperix1155/VRX)"
);

pub struct Connection {
    agent: Agent,
    base: String,
    /// What every request to this platform carries.
    headers: &'static [(&'static str, &'static str)],
    gate: Arc<Gate>,
    /// What time it was by the platform's clock at its last answer, and when that came.
    time: Arc<TheirClock>,
}

/// What time it was where the answers come from at the last one that said it, and when that
/// came. This computer's clock may be far from it.
#[derive(Default)]
pub struct TheirClock(Mutex<Option<(Instant, SystemTime)>>);

impl TheirClock {
    /// Remembers what time it is there, if an answer says it.
    pub fn hears(&self, headers: &HeaderMap) {
        if let Some(date) = date(headers).and_then(|date| date.try_into().ok()) {
            let mut time = self.0.lock().unwrap_or_else(PoisonError::into_inner);
            *time = Some((Instant::now(), date));
        }
    }

    fn time(&self) -> Option<(Instant, SystemTime)> {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// How long an answer asks to wait.
    pub fn asked_pause(&self, headers: &HeaderMap) -> Option<Duration> {
        // One that does not say what time it is there may have said it before.
        let its_time = self.time().and_then(|(at, time)| {
            let time = time.checked_add(at.elapsed())?;
            Timestamp::try_from(time).ok()
        });
        asked_pause(headers, its_time)
    }
}

/// Something to ask. Nothing in it is ever printed.
pub struct Question {
    method: Method,
    path: Cow<'static, str>,
    headers: Vec<(&'static str, Zeroizing<String>)>,
    body: Option<Told>,
    /// The platform can fail at this one and be fine otherwise.
    is_optional: bool,
    /// What the user does with it, when that has a limit of its own.
    pace: Option<Pace>,
    /// Where in VRX it is asked.
    at: At,
}

/// A line in VRX's source. It says what a request was about, and nothing about whom.
type At = &'static Location<'static>;

/// What goes into the log with something in it that is not always the same says this about
/// itself. Nobody else's words get in like that, so only write to it what says nothing
/// about a person.
pub const CHECKED: &str = "vrx, checked";

/// Writes down that something went wrong with a request. `what` never has anything in
/// it that the user or the platform said, but for the number of a status.
fn write_down(at: At, what: impl Display) {
    let file = at
        .file()
        .rsplit_once("src")
        .map_or(at.file(), |(_, file)| file);
    log::warn!(target: CHECKED, "The request at {file}:{} {what}", at.line());
}

/// What goes with a question, and which kind of writing that is.
struct Told {
    kind: Cow<'static, str>,
    bytes: Zeroizing<Vec<u8>>,
}

impl Question {
    #[track_caller]
    fn new(method: Method, path: impl Into<Cow<'static, str>>) -> Self {
        Self {
            method,
            path: path.into(),
            headers: Vec::new(),
            body: None,
            is_optional: false,
            pace: None,
            at: Location::caller(),
        }
    }

    #[track_caller]
    pub fn get(path: impl Into<Cow<'static, str>>) -> Self {
        Self::new(Method::GET, path)
    }

    #[track_caller]
    pub fn post(path: impl Into<Cow<'static, str>>) -> Self {
        Self::new(Method::POST, path)
    }

    #[track_caller]
    pub fn put(path: impl Into<Cow<'static, str>>) -> Self {
        Self::new(Method::PUT, path)
    }

    #[track_caller]
    pub fn delete(path: impl Into<Cow<'static, str>>) -> Self {
        Self::new(Method::DELETE, path)
    }

    pub fn body(mut self, body: &impl Serialize) -> Result<Self, Problem> {
        let body = serde_json::to_vec(body).map_err(|_| Problem::Unexpected)?;
        self.body = Some(Told {
            kind: "application/json".into(),
            bytes: Zeroizing::new(body),
        });
        Ok(self)
    }

    /// Hands in a form with one field, as a website does.
    pub fn form(mut self, field: &'static str, value: &str) -> Self {
        let value = value.replace("\r\n", "\n").replace('\n', "\r\n");
        // It ends the field, so it cannot be anywhere in it.
        let edge = loop {
            let edge = format!("----vrx{:032x}", fastrand::u128(..));
            if !value.contains(&edge) {
                break edge;
            }
        };
        let form = format!(
            "--{edge}\r\nContent-Disposition: form-data; name=\"{field}\"\r\n\r\n\
             {value}\r\n--{edge}--\r\n"
        );
        self.body = Some(Told {
            kind: format!("multipart/form-data; boundary={edge}").into(),
            bytes: Zeroizing::new(form.into_bytes()),
        });
        self
    }

    pub fn header(mut self, name: &'static str, value: Zeroizing<String>) -> Self {
        self.headers.push((name, value));
        self
    }

    /// For something small that often is not there, such as the name of a world.
    pub fn optional(mut self) -> Self {
        self.is_optional = true;
        self
    }

    /// For what the user can do again and again.
    pub fn paced(mut self, pace: Pace) -> Self {
        self.pace = Some(pace);
        self
    }

    /// Whether it changes something at the platform. That is not up to the method:
    /// ChilloutVR changes some things when they are looked at.
    fn is_change(&self) -> bool {
        self.pace.is_some_and(Pace::is_change)
    }
}

/// `text` as one step of a path or one value after a `?`. The same letters stay
/// as in VRX 1, which uses `encodeURIComponent`.
pub fn encoded(text: &str) -> Zeroizing<String> {
    let mut encoded = Zeroizing::new(String::with_capacity(text.len() * 3));
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
            encoded.push(byte.into());
        } else {
            // Writing to a string cannot fail.
            write!(encoded, "%{byte:02X}").ok();
        }
    }
    encoded
}

/// What came back, with any status but "too many requests" and "I am broken".
pub struct Answer {
    pub status: StatusCode,
    headers: HeaderMap,
    body: Zeroizing<Vec<u8>>,
    at: At,
}

impl Answer {
    /// The answer of a request that worked.
    pub fn read<T: DeserializeOwned>(&self) -> Result<T, Problem> {
        if !self.status.is_success() {
            return Err(Problem::Unexpected);
        }
        serde_json::from_slice(&self.body).map_err(|error| {
            write_down(self.at, unreadable(&error));
            Problem::Unexpected
        })
    }

    /// Where a redirect leads.
    pub fn leads_to(&self) -> Option<&str> {
        let location = self
            .headers
            .get(LOCATION)
            .filter(|_| self.status.is_redirection());
        location?.to_str().ok()
    }

    pub fn bytes(self) -> Vec<u8> {
        self.body.to_vec()
    }

    /// The value of a cookie the platform just set.
    pub fn cookie(&self, name: &str) -> Option<&str> {
        let set = self.headers.get_all(SET_COOKIE).iter();
        set.filter_map(|line| line.to_str().ok())
            .filter_map(|line| line.split(';').next()?.split_once('='))
            .find(|(this, value)| this.trim() == name && !value.is_empty())
            .map(|(_, value)| value)
    }
}

impl Connection {
    pub fn new(base: &str, headers: &'static [(&'static str, &'static str)]) -> Self {
        Self::with(base, headers, Gate::new(), true)
    }

    /// Talks to a pretend platform on this computer, without a secure
    /// connection and without waiting.
    #[cfg(test)]
    pub fn for_test(base: &str, headers: &'static [(&'static str, &'static str)]) -> Self {
        Self::with(base, headers, Gate::open(), false)
    }

    fn with(
        base: &str,
        headers: &'static [(&'static str, &'static str)],
        gate: Gate,
        https_only: bool,
    ) -> Self {
        Self {
            agent: agent(https_only),
            base: base.to_owned(),
            headers,
            gate: Arc::new(gate),
            time: Arc::default(),
        }
    }

    /// The same platform at another address. Both keep to the same limits.
    pub fn beside(&self, base: &str) -> Self {
        Self {
            agent: self.agent.clone(),
            base: base.to_owned(),
            headers: self.headers,
            gate: self.gate.clone(),
            time: self.time.clone(),
        }
    }

    /// Asks once and waits for the answer. Nothing is ever asked again here:
    /// whether that is right depends on what was asked. An answer that comes back
    /// worked. Only that of a question can lead somewhere else instead.
    pub fn ask(&self, by: &Caller, question: &Question) -> Result<Answer, Problem> {
        let is_known = question.is_change() || question.method == Method::GET;
        debug_assert!(is_known, "a change needs a pace");
        let gate = &self.gate;
        let _turn = gate.enter(by.urgency, question.pace, &by.stop, false)?;
        if !by.sent.now() {
            return Err(Problem::Stopped);
        }
        let answer = self.answer(question)?;
        // What nobody waits for anymore is not read. A change was made all the
        // same, so it still says how that went.
        if by.stop.is_stopped() && !question.is_change() {
            return Err(Problem::Stopped);
        }
        match answer.status {
            StatusCode::UNAUTHORIZED => Err(Problem::Ended),
            status if status.is_client_error() => Err(Problem::Refused),
            // Leading somewhere else is a way to say that it worked, too.
            status if question.is_change() && !status.is_success() => Err(Problem::Unsure),
            _ => Ok(answer),
        }
    }

    /// Asks something about a sign-in, which goes first and through any rest. It
    /// can come back with every status but "too many requests" and "I am broken".
    /// `stop` only counts until it goes out.
    pub fn ask_about_sign_in(&self, question: &Question, stop: &Stop) -> Result<Answer, Problem> {
        let gate = &self.gate;
        let _turn = gate.enter(Urgency::Now, question.pace, stop, true)?;
        self.answer(question)
    }

    /// Gets a place in the line for something said over a live connection.
    pub fn line_up(&self, urgency: Urgency, pace: Pace) -> Result<Ticket, Problem> {
        self.gate.line_up(urgency, Some(pace))
    }

    fn answer(&self, question: &Question) -> Result<Answer, Problem> {
        let is_change = question.is_change();
        // Pictures can fail while everything else works, and the other way round.
        let is_picture = question.pace == Some(Pace::Picture);
        let mut answer = self.send(question).map_err(|error| {
            // First of all: writing to a file can take a moment, and the next request
            // would go out in it. The same goes for everything below.
            if !is_picture {
                self.gate.failed();
            }
            write_down(question.at, unanswered(&error));
            if is_change && may_have_arrived(&error, IS_CONNECTING.get()) {
                Problem::Unsure
            } else {
                problem(&error)
            }
        })?;
        self.time.hears(answer.headers());
        // What the platform wants counts, even if the rest cannot be read.
        let status = answer.status();
        self.pauses(status, answer.headers());
        // This one can mean that only what was asked about is broken.
        let is_only_this = question.is_optional && status == StatusCode::INTERNAL_SERVER_ERROR;
        if status.is_server_error() && !is_picture && !is_only_this {
            self.gate.failed();
        }
        if status.is_client_error() || status.is_server_error() {
            write_down(question.at, format_args!("got {}", status.as_u16()));
        }
        if status == StatusCode::TOO_MANY_REQUESTS {
            return Err(Problem::TooManyRequests);
        }
        if status.is_server_error() {
            return Err(if is_change {
                Problem::Unsure
            } else {
                Problem::ServiceDown
            });
        }
        let body = answer.body_mut().with_config().limit(LARGEST_ANSWER);
        let body = body.read_to_vec();
        let has_broken_off = |error: &Error| problem(error) == Problem::Offline;
        if is_picture {
            // It says nothing about how the platform is doing.
        } else if body.as_ref().is_err_and(has_broken_off) {
            self.gate.failed();
        } else {
            self.gate.answered();
        }
        let body = match body {
            // The status says already how it went.
            Err(_) if is_change => Vec::new(),
            Err(error) => {
                write_down(question.at, unanswered(&error));
                return Err(problem(&error));
            }
            Ok(body) => body,
        };
        Ok(Answer {
            status,
            headers: std::mem::take(answer.headers_mut()),
            body: Zeroizing::new(body),
            at: question.at,
        })
    }

    /// Opens a live connection. It takes a turn like everything else, and waits
    /// out a pause the platform asked for. `address` can have a key in it, so it
    /// is never printed.
    #[track_caller]
    pub fn open_socket(
        &self,
        by: &Caller,
        address: &str,
        headers: &[(&'static str, Zeroizing<String>)],
    ) -> Result<Socket, Problem> {
        let at = Location::caller();
        let _turn = loop {
            match self.gate.enter(by.urgency, None, &by.stop, true) {
                Err(Problem::TooManyRequests) => {
                    std::thread::sleep(self.gate.opens_in().min(STOP_IS_SEEN_AFTER));
                }
                entered => break entered?,
            }
        };
        self.gate.count();
        let opened = Socket::open(address, self.headers, headers);
        opened.map_err(|problem| {
            let (status, headers) = match problem {
                SocketProblem::Offline => {
                    write_down(at, "got no answer");
                    return Problem::Offline;
                }
                SocketProblem::Refused(status, headers) => (status, headers),
            };
            self.time.hears(&headers);
            self.pauses(status, &headers);
            write_down(at, format_args!("got {}", status.as_u16()));
            match status {
                StatusCode::TOO_MANY_REQUESTS => Problem::TooManyRequests,
                StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => Problem::Ended,
                status if status.is_server_error() => Problem::ServiceDown,
                _ => Problem::Unexpected,
            }
        })
    }

    /// Lets nothing more through for as long as the platform wants, if it does.
    fn pauses(&self, status: StatusCode, headers: &HeaderMap) {
        self.gate.closes(status, self.time.asked_pause(headers));
    }

    /// How many requests went out.
    pub fn asked(&self) -> Asked {
        self.gate.asked()
    }

    /// What time it was by the platform's clock at its last answer, and when that came.
    pub fn time(&self) -> Option<(Instant, SystemTime)> {
        self.time.time()
    }

    /// Whether the platform asked VRX to wait.
    pub fn is_paused(&self) -> bool {
        !self.gate.opens_in().is_zero()
    }

    fn send(&self, question: &Question) -> Result<Response<Body>, Error> {
        // One from before can still be open, and then nothing connects.
        IS_CONNECTING.set(false);
        let mut request = Request::builder()
            .method(question.method.clone())
            .uri(format!("{}{}", self.base, question.path));
        for (name, value) in self.headers {
            request = request.header(*name, *value);
        }
        for (name, value) in &question.headers {
            let mut value =
                HeaderValue::from_str(value).map_err(|error| Error::Http(error.into()))?;
            value.set_sensitive(true);
            request = request.header(*name, value);
        }
        self.gate.count();
        match &question.body {
            Some(body) => {
                let request = request.header(CONTENT_TYPE, body.kind.as_ref());
                self.agent.run(request.body(body.bytes.as_slice())?)
            }
            None => {
                // Without this, a change that has nothing to say with it would
                // announce something to come.
                let changes = question.method != Method::GET;
                let request = if changes {
                    request.header(CONTENT_LENGTH, "0")
                } else {
                    request
                };
                self.agent.run(request.body(())?)
            }
        }
    }
}

thread_local! {
    /// There is no secure connection yet for what this thread sends, so nothing of it
    /// is out.
    static IS_CONNECTING: Cell<bool> = const { Cell::new(false) };
}

/// Notes that a new connection begins.
#[derive(Debug)]
struct Begins;

/// Notes that it is there, with everything that makes it secure.
#[derive(Debug)]
struct IsThere;

impl Connector<()> for Begins {
    type Out = ();

    fn connect(&self, _: &ConnectionDetails<'_>, _: Option<()>) -> Result<Option<()>, Error> {
        IS_CONNECTING.set(true);
        Ok(None)
    }
}

impl<In: Transport> Connector<In> for IsThere {
    type Out = In;

    fn connect(&self, _: &ConnectionDetails<'_>, it: Option<In>) -> Result<Option<In>, Error> {
        IS_CONNECTING.set(false);
        Ok(it)
    }
}

/// How VRX talks to everyone.
pub fn agent(https_only: bool) -> Agent {
    let tls = TlsConfig::builder()
        .unversioned_rustls_crypto_provider(Arc::new(rustls::crypto::aws_lc_rs::default_provider()))
        .root_certs(RootCerts::PlatformVerifier)
        .build();
    let config = Config::builder()
        .tls_config(tls)
        .https_only(https_only)
        // A sign-in must not follow the platform to somewhere else.
        .max_redirects(0)
        .max_redirects_will_error(false)
        .http_status_as_error(false)
        .timeout_global(Some(REQUEST_TIMEOUT))
        .user_agent(USER_AGENT)
        .build();
    let connector = Begins.chain(DefaultConnector::new()).chain(IsThere);
    Agent::with_parts(config, connector, DefaultResolver::default())
}

/// Anything but an answer VRX cannot use means it did not reach the platform.
pub fn problem(error: &Error) -> Problem {
    let unusable = matches!(
        error,
        Error::Http(_) | Error::Protocol(_) | Error::BadUri(_) | Error::BodyExceedsLimit(_)
    );
    if unusable {
        Problem::Unexpected
    } else {
        Problem::Offline
    }
}

/// Why there is no answer. The words of the error itself can have an address in them.
fn unanswered(error: &Error) -> String {
    if let Error::Io(error) = error {
        return format!("got no answer: {}", error.kind());
    }
    let words = if matches!(error, Error::Timeout(_)) {
        "got no answer in time"
    } else if matches!(error, Error::HostNotFound) {
        "did not find the platform"
    } else if matches!(error, Error::ConnectionFailed) {
        "could not connect"
    } else if matches!(error, Error::Tls(_) | Error::Rustls(_)) {
        "got no secure connection"
    } else if matches!(error, Error::BodyExceedsLimit(_)) {
        "got too long an answer"
    } else {
        "got nothing VRX can use"
    };
    words.to_owned()
}

/// What is wrong with an answer. The words of the error can have a part of it in them,
/// unless they are about something that is not there: that is a name VRX knows.
fn unreadable(error: &serde_json::Error) -> String {
    let words = error.to_string();
    let missing = words.strip_prefix("missing field `");
    let missing = missing.and_then(|rest| rest.split_once('`'));
    let what = match missing {
        Some((name, _)) => format!("without {name}"),
        None => format!("with {:?} trouble", error.classify()),
    };
    format!("got an answer {what}, {} letters in", error.column())
}

/// Whether the platform may have got something, although VRX got no answer.
fn may_have_arrived(error: &Error, is_connecting: bool) -> bool {
    // These come before there is anything to connect to.
    let never_left = matches!(
        error,
        Error::HostNotFound
            | Error::ConnectionFailed
            | Error::Timeout(Timeout::Resolve | Timeout::Connect)
            | Error::BadUri(_)
            | Error::Http(_)
    );
    !never_left && !is_connecting
}

/// What time it is, as an answer says.
fn date(headers: &HeaderMap) -> Option<Timestamp> {
    let date = headers.get(DATE)?.to_str().ok()?;
    Some(rfc2822::parse(date.trim()).ok()?.timestamp())
}

/// How long an answer asks to wait. `its_time` is what time it is there, as far as VRX knows.
fn asked_pause(headers: &HeaderMap, its_time: Option<Timestamp>) -> Option<Duration> {
    let wait = headers.get(RETRY_AFTER)?;
    // Whoever says until when goes by their own clock. This computer's may be far from it.
    let now = date(headers).or(its_time);
    pause(wait.to_str().ok()?, now.unwrap_or_else(Timestamp::now))
}

/// How long `Retry-After` asks to wait: a number of seconds, or until a date.
fn pause(asked: &str, now: Timestamp) -> Option<Duration> {
    let asked = asked.trim();
    if let Ok(seconds) = asked.parse::<u32>() {
        return Some(Duration::from_secs(seconds.into()));
    }
    let until = rfc2822::parse(asked).ok()?.timestamp();
    // One that is over already says nothing.
    Duration::try_from(until.duration_since(now)).ok()
}

#[cfg(test)]
mod tests {
    use std::{cell::RefCell, io::Write as _, net::TcpListener, rc::Rc, thread};

    use super::*;
    use crate::{
        limits::{FAILURES_IN_A_ROW, REQUESTS_AT_ONCE},
        pretend::{Pretend, Reply, caller, reply},
    };

    const PATH: &str = "/hello";

    fn ask(platform: &Pretend) -> Result<Answer, Problem> {
        ask_over(&Connection::for_test(
            &platform.address,
            &[("Always", "here")],
        ))
    }

    fn ask_over(connection: &Connection) -> Result<Answer, Problem> {
        connection.ask_about_sign_in(&Question::get(PATH), &Stop::default())
    }

    /// The user can turn a platform off while the question about their sign-in waits.
    #[test]
    fn a_question_about_a_sign_in_that_nobody_needs_does_not_go_out() {
        let platform = Pretend::answering([reply(200, "{}")]);
        let connection = Connection::for_test(&platform.address, &[]);
        let enter = |_| {
            let (gate, stop) = (&connection.gate, Stop::default());
            gate.enter(Urgency::Now, None, &stop, false)
        };
        // All of these wait for their answers, so nothing else can go out.
        let others: Vec<_> = (0..REQUESTS_AT_ONCE).map(enter).collect();
        let stop = Stop::default();
        let asked = thread::scope(|scope| {
            let asks = scope.spawn(|| connection.ask_about_sign_in(&Question::get(PATH), &stop));
            stop.now();
            drop(others);
            asks.join().expect("an end")
        });
        assert_eq!(asked.err(), Some(Problem::Stopped));
        assert!(platform.asked().is_empty());
        assert!(ask_over(&connection).is_ok());
    }

    #[test]
    fn a_wait_is_a_number_of_seconds_or_a_date() {
        let now: Timestamp = "2026-01-01T00:00:00Z".parse().expect("a time");
        let seconds = |asked| pause(asked, now).map(|pause| pause.as_secs());
        assert_eq!(seconds(" 60 "), Some(60));
        assert_eq!(seconds("Thu, 01 Jan 2026 00:01:30 GMT"), Some(90));
        assert_eq!(seconds("Thu, 01 Jan 2026 00:00:00 GMT"), Some(0));
        let is_over = "Wed, 31 Dec 2025 23:00:00 GMT";
        for nonsense in ["", "-1", "soon", "1.5", "99999999999", is_over] {
            assert_eq!(seconds(nonsense), None, "{nonsense}");
        }
    }

    #[test]
    fn a_wait_until_a_date_goes_by_the_clock_of_whoever_asks() {
        let headers = |date: Option<&'static str>| {
            let until = "Thu, 01 Jan 2026 00:02:00 GMT";
            let mut headers = HeaderMap::new();
            headers.insert(RETRY_AFTER, HeaderValue::from_static(until));
            headers.extend(date.map(|date| (DATE, HeaderValue::from_static(date))));
            headers
        };
        let earlier: Timestamp = "2026-01-01T00:01:00Z".parse().expect("a time");
        let says = headers(Some("Thu, 01 Jan 2026 00:00:00 GMT"));
        for known in [None, Some(earlier)] {
            assert_eq!(asked_pause(&says, known), Some(Duration::from_secs(120)));
        }
        for nothing in [None, Some("soon")] {
            let says = headers(nothing);
            let asked = asked_pause(&says, Some(earlier));
            assert_eq!(asked, Some(Duration::from_secs(60)));
            // By this computer's clock, that is over.
            assert_eq!(asked_pause(&says, None), None);
        }
    }

    /// What time it is there, it can have said with another answer.
    #[test]
    fn a_wait_until_a_date_goes_by_what_the_platform_said_before() {
        let until = |status| reply(status, "").with("Retry-After", "Thu, 01 Jan 2026 00:02:00 GMT");
        for status in [429, 503] {
            let first = reply(200, "{}").with("Date", "Thu, 01 Jan 2026 00:00:00 GMT");
            let platform = Pretend::answering([first, until(status), until(status)]);
            let connection = Connection::for_test(&platform.address, &[]);
            let ask = || ask_over(&connection);
            assert!(ask().is_ok());
            assert!(ask().is_err() && connection.gate.opens_in() > Duration::from_secs(110));
            // While it lasts, nothing goes out.
            assert_eq!(ask().err(), Some(Problem::TooManyRequests));
            assert_eq!(platform.asked().len(), 2, "{status}");
        }
    }

    /// Also when it only said it to a live connection that it refused.
    #[test]
    fn a_refused_live_connection_says_what_time_it_is() {
        let platform = Pretend::answering([
            reply(200, "{}"),
            reply(503, "").with("Date", "Thu, 01 Jan 2026 00:00:00 GMT"),
            reply(503, "").with("Retry-After", "Thu, 01 Jan 2026 00:02:00 GMT"),
        ]);
        let connection = Connection::for_test(&platform.address, &[]);
        assert!(ask_over(&connection).is_ok());
        let address = platform.address.replace("http", "ws");
        for _ in 0..2 {
            let opened = connection.open_socket(&caller(), &address, &[]);
            assert_eq!(opened.err(), Some(Problem::ServiceDown));
        }
        assert!(connection.gate.opens_in() > Duration::from_secs(110));
    }

    /// One that is broken can say for how long, too. Without that, VRX tries again.
    #[test]
    fn a_broken_platform_can_ask_for_a_pause() {
        for (wait, is_paused) in [(Some("120"), true), (Some("soon"), false), (None, false)] {
            let broken = || {
                let broken = reply(503, "");
                match wait {
                    Some(wait) => broken.with("Retry-After", wait),
                    None => broken,
                }
            };
            let platform = Pretend::answering([broken()]);
            let connection = Connection::for_test(&platform.address, &[]);
            let answer = ask_over(&connection);
            assert_eq!(answer.err(), Some(Problem::ServiceDown));
            assert_eq!(connection.is_paused(), is_paused, "{wait:?}");
            // The live connection is asked for in another way.
            let platform = Pretend::answering([broken()]);
            let connection = Connection::for_test(&platform.address, &[]);
            let address = platform.address.replace("http", "ws");
            let opened = connection.open_socket(&caller(), &address, &[]);
            assert_eq!(opened.err(), Some(Problem::ServiceDown));
            assert_eq!(connection.is_paused(), is_paused, "{wait:?}");
        }
    }

    #[test]
    fn a_request_says_who_asks() {
        let platform = Pretend::answering([reply(200, "{}")]);
        assert!(ask(&platform).is_ok());
        let asked = platform.asked();
        assert_eq!(asked[0].line, "GET /hello HTTP/1.1");
        assert_eq!(asked[0].header("always"), Some("here"));
        let agent = asked[0].header("user-agent").expect("a user agent");
        assert!(agent.starts_with("VRX/") && agent.contains("https://"));
    }

    #[test]
    fn too_many_requests_stops_the_next_one_before_it_is_sent() {
        let slow_down = reply(429, "").with("Retry-After", "60");
        let platform = Pretend::answering([slow_down, reply(200, "{}")]);
        let connection = Connection::for_test(&platform.address, &[]);
        for _ in 0..2 {
            let answer = ask_over(&connection);
            assert_eq!(answer.err(), Some(Problem::TooManyRequests));
        }
        assert_eq!(platform.asked().len(), 1);
    }

    thread_local! {
        /// What a test wants to know at the moment something is written down.
        static WRITES: RefCell<Option<Box<dyn Fn()>>> = const { RefCell::new(None) };
    }

    struct Listens;

    impl log::Log for Listens {
        fn enabled(&self, _: &log::Metadata<'_>) -> bool {
            true
        }

        fn log(&self, record: &log::Record<'_>) {
            if record.target() == CHECKED {
                WRITES.with_borrow(|asks| asks.iter().for_each(|ask| ask()));
            }
        }

        fn flush(&self) {}
    }

    /// A slow disk would let the next request out in between.
    #[test]
    fn it_waits_first_and_then_writes_it_down() {
        log::set_logger(&Listens).ok();
        log::set_max_level(log::LevelFilter::Warn);
        let was_first = Rc::new(Cell::new(0));
        let when_written = |connection: &Rc<Connection>, is_first: fn(&Connection) -> bool| {
            let (connection, was_first) = (connection.clone(), was_first.clone());
            let ask = move || was_first.set(was_first.get() + u32::from(is_first(&connection)));
            WRITES.set(Some(Box::new(ask)));
        };
        let slow_down = reply(429, "").with("Retry-After", "60");
        let platform = Pretend::answering([slow_down]);
        let connection = Rc::new(Connection::for_test(&platform.address, &[]));
        when_written(&connection, Connection::is_paused);
        assert!(connection.ask(&caller(), &Question::get(PATH)).is_err());
        assert_eq!(was_first.get(), 1);

        let broken =
            std::array::from_fn::<_, { FAILURES_IN_A_ROW as usize }, _>(|_| reply(503, ""));
        let platform = Pretend::answering(broken);
        let connection = Rc::new(Connection::for_test(&platform.address, &[]));
        when_written(&connection, |connection| {
            let stop = Stop::default();
            let next = connection.gate.enter(Urgency::Now, None, &stop, false);
            next.err() == Some(Problem::ServiceDown)
        });
        for _ in 0..FAILURES_IN_A_ROW {
            assert!(connection.ask(&caller(), &Question::get(PATH)).is_err());
        }
        assert_eq!(was_first.get(), 2, "the last one makes it rest");
        WRITES.set(None);
    }

    #[test]
    fn only_what_goes_out_is_counted() {
        let platform = Pretend::answering([reply(200, "{}")]);
        let connection = Connection::for_test(&platform.address, &[]);
        let by = caller();
        assert!(by.sent.call_off());
        let answer = connection.ask(&by, &Question::get(PATH));
        assert_eq!(answer.err(), Some(Problem::Stopped));
        assert_eq!(connection.asked().in_all, 0);
        assert!(connection.ask(&caller(), &Question::get(PATH)).is_ok());
        assert_eq!(connection.asked().in_all, 1);
    }

    #[test]
    fn what_the_platform_wants_counts_without_the_rest_of_its_answer() {
        let slow_down = reply(429, "").with("Retry-After", "60").cut_off();
        let platform = Pretend::answering([slow_down, reply(200, "{}")]);
        let connection = Connection::for_test(&platform.address, &[]);
        for _ in 0..2 {
            let answer = ask_over(&connection);
            assert_eq!(answer.err(), Some(Problem::TooManyRequests));
        }
        assert_eq!(platform.asked().len(), 1);
        for (status, problem) in [(503, Problem::ServiceDown), (200, Problem::Offline)] {
            let platform = Pretend::answering([reply(status, "{").cut_off()]);
            assert_eq!(ask(&platform).err(), Some(problem));
        }
    }

    #[test]
    fn a_form_has_its_field_between_two_edges() {
        let platform = Pretend::answering([reply(200, ""), reply(200, "")]);
        let connection = Connection::for_test(&platform.address, &[]);
        for _ in 0..2 {
            let question = Question::post(PATH).form("About", "Hi!\nミカ");
            let question = question.paced(Pace::Profile);
            assert!(connection.ask(&caller(), &question).is_ok());
        }
        let asked = platform.asked();
        let edges = asked.iter().map(|asked| {
            let kind = asked.header("content-type").expect("a kind");
            let edge = kind.strip_prefix("multipart/form-data; boundary=");
            let edge = edge.expect("an edge");
            let field = "Content-Disposition: form-data; name=\"About\"";
            let expected = format!("--{edge}\r\n{field}\r\n\r\nHi!\r\nミカ\r\n--{edge}--\r\n");
            assert_eq!(asked.text, expected);
            edge
        });
        let edges: Vec<&str> = edges.collect();
        assert_ne!(edges[0], edges[1]);
    }

    #[test]
    fn a_redirect_is_not_followed() {
        let elsewhere = Pretend::answering([reply(200, "{}")]);
        let redirect = reply(302, "").with("Location", &elsewhere.address);
        let platform = Pretend::answering([redirect]);
        let answer = ask(&platform).expect("an answer");
        assert_eq!(answer.status, StatusCode::FOUND);
        assert_eq!(answer.leads_to(), Some(elsewhere.address.as_str()));
        assert_eq!(answer.read::<()>(), Err(Problem::Unexpected));
        assert!(elsewhere.asked().is_empty());
    }

    #[test]
    fn a_broken_platform_and_no_platform_are_told_apart() {
        let platform = Pretend::answering([reply(503, "")]);
        assert_eq!(ask(&platform).err(), Some(Problem::ServiceDown));
        let nobody = Connection::for_test("http://127.0.0.1:1", &[]);
        let answer = ask_over(&nobody);
        assert_eq!(answer.err(), Some(Problem::Offline));
    }

    #[test]
    fn only_secure_connections_are_used() {
        let platform = Pretend::answering([reply(200, "{}")]);
        let connection = Connection::new(&platform.address, &[]);
        assert!(ask_over(&connection).is_err());
        assert!(platform.asked().is_empty());
    }

    #[test]
    fn every_no_means_the_same_everywhere() {
        for (status, expected) in [
            (200, None),
            (302, None),
            (401, Some(Problem::Ended)),
            (403, Some(Problem::Refused)),
            (404, Some(Problem::Refused)),
            (429, Some(Problem::TooManyRequests)),
            (500, Some(Problem::ServiceDown)),
        ] {
            let platform = Pretend::answering([reply(status, "{}")]);
            let connection = Connection::for_test(&platform.address, &[]);
            let answer = connection.ask(&caller(), &Question::get(PATH));
            assert_eq!(answer.err(), expected, "{status}");
        }
    }

    #[test]
    fn something_small_that_keeps_failing_only_counts_when_the_platform_is_down() {
        for (status, last) in [(500, None), (503, Some(Problem::ServiceDown))] {
            let fails = (0..FAILURES_IN_A_ROW).map(|_| reply(status, ""));
            let platform = Pretend::answering(fails.chain([reply(200, "{}")]));
            let connection = Connection::for_test(&platform.address, &[]);
            for _ in 0..FAILURES_IN_A_ROW {
                let answer = connection.ask(&caller(), &Question::get(PATH).optional());
                assert_eq!(answer.err(), Some(Problem::ServiceDown));
            }
            let answer = connection.ask(&caller(), &Question::get(PATH));
            assert_eq!(answer.err(), last, "{status}");
        }
    }

    /// Every answer says what time it is, whatever else is in it.
    #[test]
    fn the_platform_says_what_time_it_is() {
        let date = |date: &str| reply(404, "").with("Date", date);
        let new_year = "Thu, 01 Jan 2026 00:00:00 GMT";
        let platform = Pretend::answering([reply(200, ""), date(new_year), date("soon")]);
        let connection = Connection::for_test(&platform.address, &[]);
        let beside = connection.beside("");
        let new_year: Timestamp = "2026-01-01T00:00:00Z".parse().expect("a time");
        let new_year = Some(new_year.try_into().expect("a year this computer knows"));
        for expected in [None, new_year, new_year] {
            connection.ask(&caller(), &Question::get(PATH)).ok();
            assert_eq!(beside.time().map(|(_, date)| date), expected);
        }
    }

    /// Half an answer is none, whatever its status says. That of a change says how it went all
    /// the same.
    #[test]
    fn a_platform_that_keeps_breaking_off_is_left_alone() {
        let read = || Question::get(PATH);
        let change = || Question::post(PATH).paced(Pace::Note);
        let asks: [(fn() -> Question, _); 2] = [(read, Some(Problem::Offline)), (change, None)];
        for (question, expected) in asks {
            let halves = (0..FAILURES_IN_A_ROW).map(|_| reply(200, "{").cut_off());
            let platform = Pretend::answering(halves.chain([reply(200, "{}")]));
            let connection = Connection::for_test(&platform.address, &[]);
            for _ in 0..FAILURES_IN_A_ROW {
                assert_eq!(connection.ask(&caller(), &question()).err(), expected);
            }
            let answer = connection.ask(&caller(), &read());
            assert_eq!(answer.err(), Some(Problem::ServiceDown));
            assert_eq!(platform.asked().len(), FAILURES_IN_A_ROW as usize);
        }
    }

    #[test]
    fn nobody_gets_an_answer_they_no_longer_wait_for() {
        let platform = Pretend::answering([reply(200, "{}")]);
        let connection = Connection::for_test(&platform.address, &[]);
        let by = caller();
        by.stop.now();
        let answer = connection.ask(&by, &Question::get(PATH));
        assert_eq!(answer.err(), Some(Problem::Stopped));
        assert!(platform.asked().is_empty());
    }

    /// Nobody can tell whether it happened, so nobody may say that it did not.
    #[test]
    fn a_change_without_a_clear_answer_may_have_happened() {
        let change = |at: &Connection| {
            let question = Question::get(PATH).paced(Pace::Wear);
            at.ask(&caller(), &question).map(|answer| answer.status)
        };
        let ok = Ok(StatusCode::OK);
        for (reply, expected) in [
            (reply(200, "{").cut_off(), ok),
            (
                reply(303, "").with("Location", "/done"),
                Err(Problem::Unsure),
            ),
            (reply(500, ""), Err(Problem::Unsure)),
            (reply(503, ""), Err(Problem::Unsure)),
            (Reply::silence(), Err(Problem::Unsure)),
            (reply(404, "{").cut_off(), Err(Problem::Refused)),
            (reply(429, ""), Err(Problem::TooManyRequests)),
        ] {
            let platform = Pretend::answering([reply]);
            let connection = Connection::for_test(&platform.address, &[]);
            assert_eq!(change(&connection), expected);
            assert_eq!(platform.asked().len(), 1);
        }
        // Nothing goes out before there is a secure connection.
        let listener = TcpListener::bind("127.0.0.1:0").expect("a free port");
        let not_secure = listener.local_addr().expect("an address");
        thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("a connection");
            stream.write_all(b"HTTP/1.1 200 OK\r\n\r\n").ok();
        });
        let not_secure = format!("https://{not_secure}");
        for nobody in ["http://127.0.0.1:1", &not_secure] {
            let nobody = Connection::for_test(nobody, &[]);
            assert_eq!(change(&nobody), Err(Problem::Offline), "it never left");
        }
    }

    /// Either it goes out or it was called off in time, and never both.
    #[test]
    fn what_was_called_off_never_goes_out() {
        let platform = Pretend::answering([reply(200, "{}"), reply(200, "{}")]);
        let connection = Connection::for_test(&platform.address, &[]);
        let by = caller();
        assert!(by.sent.call_off());
        let answer = connection.ask(&by, &Question::get(PATH));
        assert_eq!(answer.err(), Some(Problem::Stopped));
        assert!(platform.asked().is_empty());
        let by = caller();
        for _ in 0..2 {
            assert!(connection.ask(&by, &Question::get(PATH)).is_ok());
            assert!(!by.sent.call_off(), "it is out");
        }
    }

    /// Whoever asks for something stops listening. A change has happened all the same.
    #[test]
    fn what_was_changed_is_said_even_if_nobody_waits_anymore() {
        for (pace, expected) in [(Pace::Look, Some(Problem::Stopped)), (Pace::Wear, None)] {
            let by = caller();
            let stop = by.stop.clone();
            let platform = Pretend::answering([reply(200, "{}").after(move || stop.now())]);
            let connection = Connection::for_test(&platform.address, &[]);
            let answer = connection.ask(&by, &Question::get(PATH).paced(pace));
            assert_eq!(answer.err(), expected, "{pace:?}");
        }
    }

    #[test]
    fn two_addresses_of_a_platform_share_its_limits() {
        let platform = Pretend::answering([reply(429, "").with("Retry-After", "60")]);
        let connection = Connection::for_test(&platform.address, &[]);
        let other = connection.beside(&platform.address);
        for connection in [other, connection] {
            let answer = connection.ask(&caller(), &Question::get(PATH));
            assert_eq!(answer.err(), Some(Problem::TooManyRequests));
        }
        assert_eq!(platform.asked().len(), 1);
    }

    #[test]
    fn what_goes_into_an_address_is_encoded() {
        assert_eq!(encoded("a:b c").as_str(), "a%3Ab%20c");
        assert_eq!(encoded("ミカ+é").as_str(), "%E3%83%9F%E3%82%AB%2B%C3%A9");
        assert_eq!(encoded("-_.!~*'()").as_str(), "-_.!~*'()");
    }

    #[test]
    fn a_cookie_is_read_without_its_rules() {
        let answer = reply(200, "{}")
            .with("Set-Cookie", "empty=; Path=/")
            .with("Set-Cookie", "auth=abc123; Path=/; HttpOnly");
        let platform = Pretend::answering([answer]);
        let answer = ask(&platform).expect("an answer");
        assert_eq!(answer.cookie("auth"), Some("abc123"));
        assert_eq!(answer.cookie("empty"), None);
        assert_eq!(answer.cookie("Path"), None);
    }

    #[test]
    fn what_is_wrong_with_an_answer_never_has_a_part_of_it() {
        #[derive(Debug, serde::Deserialize)]
        struct Read {
            #[expect(dead_code, reason = "only whether it is there matters")]
            place: u32,
        }
        let wrong = |answer: &str| {
            let error = serde_json::from_str::<Read>(answer).expect_err("a problem");
            unreadable(&error)
        };
        assert!(wrong("{}").contains("without place"));
        for answer in [r#"{"place":"mika"}"#, "mika"] {
            assert!(!wrong(answer).contains("mika"), "{}", wrong(answer));
        }
    }
}
