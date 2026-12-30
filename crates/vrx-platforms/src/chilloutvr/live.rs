//! The live connection: what comes over it, and the few things VRX says there.

use std::{
    sync::{
        Mutex, MutexGuard, PoisonError,
        atomic::{AtomicU32, Ordering},
        mpsc::{self, Sender},
    },
    time::SystemTime,
};

use serde_json::json;

use super::{ChilloutVr, ask::sign_in_headers, fields::guid, news::Heard};
use crate::{
    account::Problem,
    adapter::News,
    caller::{Caller, Stop},
    gate::{Pace, Ticket},
};

/// How often in a row VRX connects again because it could not read who is
/// online. After that it makes do with what changes.
const NEW_STARTS: u32 = 2;

pub struct Line {
    address: String,
    /// The way to whoever listens now, and whose connection that is. It leads
    /// nowhere once they stop.
    open: Mutex<Option<(String, Sender<Words>)>>,
    bad_starts: AtomicU32,
}

/// Something to say, its place in the line, and where to tell whether it was said.
struct Words {
    words: String,
    ticket: Ticket,
    stop: Stop,
    said: Sender<Result<(), Problem>>,
}

impl Line {
    pub fn new(address: &str) -> Self {
        Self {
            address: address.to_owned(),
            open: Mutex::default(),
            bad_starts: AtomicU32::new(0),
        }
    }

    fn open(&self) -> MutexGuard<'_, Option<(String, Sender<Words>)>> {
        self.open.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn may_start_again(&self) -> bool {
        self.bad_starts.fetch_add(1, Ordering::Relaxed) < NEW_STARTS
    }
}

impl ChilloutVr {
    /// Connects and passes on what comes, until it ends.
    pub(super) fn stay_on_the_line(&self, by: &Caller, hear: &mut dyn FnMut(News)) -> Problem {
        let headers = sign_in_headers(by);
        let opened = self
            .connection
            .open_socket(by, &self.line.address, &headers);
        let mut socket = match opened {
            Ok(socket) => socket,
            Err(problem) => return problem,
        };
        let (line, to_say) = mpsc::channel::<Words>();
        {
            let mut open = self.line.open();
            // It can take so long that there is a newer one by now.
            if by.stop.is_stopped() {
                return Problem::Stopped;
            }
            *open = Some((by.session.account.id.clone(), line));
        }
        hear(News::Connected);
        let mut heard = Heard::default();
        let mut waiting: Vec<Words> = Vec::new();
        loop {
            if by.stop.is_stopped() {
                return Problem::Stopped;
            }
            // It is said between two messages, one at a time, and like a request
            // only when its turn has come.
            waiting.extend(to_say.try_iter());
            for words in std::mem::take(&mut waiting) {
                // Whoever wants to know waits, so they are still there.
                match words.ticket.turn(&words.stop, false) {
                    Ok(None) => waiting.push(words),
                    Ok(Some(_turn)) => {
                        if socket.say(words.words).is_err() {
                            // Some of it may be out.
                            words.said.send(Err(Problem::Unsure)).ok();
                            return Problem::Offline;
                        }
                        words.said.send(Ok(())).ok();
                    }
                    Err(problem) => {
                        words.said.send(Err(problem)).ok();
                    }
                }
            }
            let message = match socket.hear() {
                Ok(Some(message)) => message,
                Ok(None) => continue,
                Err(_) => return Problem::Offline,
            };
            let Ok(news) = heard.read(&message, SystemTime::now()) else {
                if self.line.may_start_again() {
                    return Problem::Unexpected;
                }
                // Better nobody than whoever was online before, where they were
                // then. Everyone who changes shows up again.
                hear(News::Online(Vec::new()));
                continue;
            };
            for news in news {
                if matches!(news, News::Online(_)) {
                    self.line.bad_starts.store(0, Ordering::Relaxed);
                }
                hear(news);
            }
        }
    }

    /// Tells ChilloutVR something about somebody else, once. It never replies, so
    /// that it went out is all there is to know. Its next list of friends and their
    /// profile say how it really is.
    pub(super) fn say_about(
        &self,
        by: &Caller,
        person_id: &str,
        what: u8,
        pace: Pace,
    ) -> Result<(), Problem> {
        let id = guid(person_id).ok_or(Problem::Refused)?;
        if id == by.session.account.id {
            return Err(Problem::Refused);
        }
        let words = json!({ "RequestType": what, "Data": { "id": id } });
        self.say_on_the_line(by, pace, words.to_string())
    }

    /// Says something over the live connection of the same account, and waits
    /// until it is out. Without one it is not kept for later.
    fn say_on_the_line(&self, by: &Caller, pace: Pace, words: String) -> Result<(), Problem> {
        if by.stop.is_stopped() {
            return Err(Problem::Stopped);
        }
        if self.connection.is_paused() {
            return Err(Problem::TooManyRequests);
        }
        let (said, was_said) = mpsc::channel();
        let words = Words {
            words,
            // From here on it counts like everything else that waits.
            ticket: self.connection.line_up(by.urgency, pace)?,
            stop: by.stop.clone(),
            said,
        };
        match self.line.open().as_ref() {
            Some((whose, line)) if *whose == by.session.account.id => {
                line.send(words).map_err(|_| Problem::Offline)?;
            }
            Some(_) | None => return Err(Problem::Offline),
        }
        // When the connection ends first, so does the other end of this.
        was_said.recv().map_err(|_| Problem::Offline)?
    }
}

#[cfg(test)]
mod tests {
    use std::{
        net::TcpListener,
        thread::{self, JoinHandle},
    };

    use serde_json::Value;
    use tungstenite::Message;
    use vrx_core::{InboxItem, Platform, Request};

    use super::*;
    use crate::{
        adapter::{Friends, People},
        caller::Urgency,
        chilloutvr::{
            samples::{ME, ROBIN, SAM, mica},
            wire::response_type,
        },
        limits::CHANGES_AT_ONCE,
        pretend::{Pretend, reply},
    };

    /// A platform whose live connection says `messages` every time somebody
    /// connects, `times` in all. It gives back what it heard.
    fn platform(messages: Vec<String>, times: usize) -> (ChilloutVr, JoinHandle<Vec<Value>>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("a free port");
        let address = listener.local_addr().expect("an address");
        let heard = thread::spawn(move || {
            let mut heard = Vec::new();
            for _ in 0..times {
                let (stream, _) = listener.accept().expect("a connection");
                let mut socket = tungstenite::accept(stream).expect("a handshake");
                for message in &messages {
                    // Whoever listens may hang up before the last one.
                    socket.send(Message::text(message)).ok();
                }
                while let Ok(message) = socket.read() {
                    if let Message::Text(text) = message {
                        heard.push(serde_json::from_str(&text).expect("JSON"));
                    }
                }
            }
            heard
        });
        (ChilloutVr::for_test(&format!("http://{address}")), heard)
    }

    fn says(kind: i64, data: &Value) -> String {
        json!({ "ResponseType": kind, "Data": data }).to_string()
    }

    fn request() -> InboxItem {
        InboxItem {
            platform: Platform::ChilloutVr,
            id: ROBIN.into(),
            from: "Robin".into(),
            from_id: ROBIN.to_uppercase(),
            what: Request::Friend,
            at: SystemTime::UNIX_EPOCH,
        }
    }

    /// The user turned the platform off and on again while the first one still opened.
    #[test]
    fn a_connection_that_comes_too_late_takes_nobodys_place() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("a free port");
        let address = listener.local_addr().expect("an address");
        let adapter = ChilloutVr::for_test(&format!("http://{address}"));
        let (before, by) = (mica(), mica());
        thread::scope(|scope| {
            let late = scope.spawn(|| adapter.listen(&before, &mut |_| {}));
            let (slow, _) = listener.accept().expect("a connection");
            before.stop.now();
            let (say, heard) = mpsc::channel();
            let listening = scope.spawn(|| {
                let say = say;
                adapter.listen(&by, &mut |news| say.send(news).expect("someone waits"))
            });
            let (stream, _) = listener.accept().expect("a connection");
            let _open = tungstenite::accept(stream).expect("a handshake");
            assert_eq!(heard.recv(), Ok(News::Connected));
            let _slow = tungstenite::accept(slow).expect("a handshake");
            assert_eq!(late.join().expect("no panic"), Problem::Stopped);
            let answered = adapter.answer(&by, &request(), true);
            by.stop.now();
            assert_eq!(listening.join().expect("no panic"), Problem::Stopped);
            assert_eq!(answered, Ok(()));
        });
    }

    #[test]
    fn it_passes_on_what_comes_until_it_is_stopped() {
        let robin = json!([{ "Id": ROBIN, "IsOnline": true }]);
        let sam = json!([{ "Id": SAM, "IsOnline": true }]);
        let messages = vec![
            says(response_type::ONLINE_FRIENDS, &robin),
            says(response_type::ONLINE_FRIENDS, &sam),
            "nonsense".to_owned(),
            says(response_type::FRIEND_LIST_UPDATED, &Value::Null),
        ];
        let (adapter, heard) = platform(messages, 1);
        let by = mica();
        let mut news = Vec::new();
        let problem = adapter.listen(&by, &mut |it| {
            if it == News::OtherFriends {
                by.stop.now();
            }
            news.push(it);
        });
        assert_eq!(problem, Problem::Stopped);
        let robin = (ROBIN.to_owned(), None);
        let expected = [
            News::Connected,
            News::Online(vec![robin]),
            News::Here(SAM.into(), None),
            News::OtherFriends,
        ];
        assert_eq!(news, expected);
        assert!(heard.join().expect("no panic").is_empty());
    }

    #[test]
    fn it_connects_with_the_sign_in_and_says_why_it_was_refused() {
        for (status, problem) in [
            (401, Problem::Ended),
            (429, Problem::TooManyRequests),
            (503, Problem::ServiceDown),
        ] {
            let platform = Pretend::answering([reply(status, "")]);
            let adapter = ChilloutVr::for_test(&platform.address);
            let refused = adapter.listen(&mica(), &mut |news| panic!("{news:?}"));
            assert_eq!(refused, problem);
            let asked = &platform.asked()[0];
            assert_eq!(asked.header("username"), Some("Mica"));
            assert_eq!(asked.header("accesskey"), Some("key"));
            assert_eq!(asked.header("platform"), Some("pc_standalone"));
        }
    }

    #[test]
    fn it_starts_over_when_it_cannot_read_who_is_online_but_not_forever() {
        let nonsense = says(response_type::ONLINE_FRIENDS, &json!([{ "nope": true }]));
        let last = says(response_type::FRIEND_LIST_UPDATED, &Value::Null);
        let (adapter, _) = platform(vec![nonsense, last], 3);
        let by = mica();
        for _ in 0..NEW_STARTS {
            let problem = adapter.listen(&by, &mut |news| assert_eq!(news, News::Connected));
            assert_eq!(problem, Problem::Unexpected);
        }
        let mut news = Vec::new();
        let problem = adapter.listen(&by, &mut |it| {
            if it == News::OtherFriends {
                by.stop.now();
            }
            news.push(it);
        });
        assert_eq!(problem, Problem::Stopped);
        let nobody = News::Online(Vec::new());
        assert_eq!(news, [News::Connected, nobody, News::OtherFriends]);
    }

    #[test]
    fn what_is_about_somebody_goes_out_over_the_live_connection() {
        let (adapter, heard) = platform(Vec::new(), 1);
        let by = mica();
        thread::scope(|scope| {
            let (connected, is_connected) = mpsc::channel();
            let listening = scope.spawn(|| {
                let connected = connected;
                adapter.listen(&by, &mut |_| connected.send(()).expect("someone waits"))
            });
            is_connected.recv().expect("a connection");
            assert_eq!(adapter.answer(&by, &request(), true), Ok(()));
            assert_eq!(adapter.answer(&by, &request(), false), Ok(()));
            assert_eq!(adapter.befriend(&by, ROBIN), Ok(()));
            assert_eq!(adapter.unfriend(&by, ROBIN), Ok(()));
            assert_eq!(adapter.block(&by, &ROBIN.to_uppercase(), true), Ok(()));
            assert_eq!(adapter.block(&by, ROBIN, false), Ok(()));
            // Nobody has to do with themselves.
            assert_eq!(adapter.block(&by, ME, true), Err(Problem::Refused));
            let mut somebody_else = mica();
            somebody_else.session.account.id = SAM.into();
            let answered = adapter.answer(&somebody_else, &request(), true);
            assert_eq!(answered, Err(Problem::Offline));
            by.stop.now();
            assert_eq!(listening.join().expect("no panic"), Problem::Stopped);
        });
        let expected = [6, 7, 5, 8, 30, 31];
        let expected = expected.map(|it| json!({ "RequestType": it, "Data": { "id": ROBIN } }));
        assert_eq!(heard.join().expect("no panic"), expected);
    }

    /// What waits to be said counts like every other change that waits.
    #[test]
    fn only_so_much_waits_to_be_said() {
        const TRIED: usize = CHANGES_AT_ONCE + 2;
        let (adapter, heard) = platform(Vec::new(), 1);
        let by = mica();
        thread::scope(|scope| {
            let (connected, is_connected) = mpsc::channel();
            let listening = scope.spawn(|| {
                let connected = connected;
                adapter.listen(&by, &mut |_| connected.send(()).expect("someone waits"))
            });
            is_connected.recv().expect("a connection");
            let ticket = adapter.connection.line_up(Urgency::Now, Pace::Wear);
            let ticket = ticket.expect("a place in the line");
            let under_way = ticket.turn(&Stop::default(), false).expect("no pause");
            assert!(under_way.is_some());
            let (say, outcomes) = mpsc::channel();
            for _ in 0..TRIED {
                let (say, adapter, by) = (say.clone(), &adapter, &by);
                scope.spawn(move || say.send(adapter.befriend(by, ROBIN)));
            }
            let mut turned_away = outcomes.iter().take(TRIED - (CHANGES_AT_ONCE - 1));
            assert!(turned_away.all(|it| it == Err(Problem::TooManyRequests)));
            drop(under_way);
            let mut said = outcomes.iter().take(CHANGES_AT_ONCE - 1);
            assert!(said.all(|it| it == Ok(())));
            by.stop.now();
            assert_eq!(listening.join().expect("no panic"), Problem::Stopped);
        });
        assert_eq!(heard.join().expect("no panic").len(), CHANGES_AT_ONCE - 1);
    }

    #[test]
    fn nothing_is_said_without_a_connection() {
        let (adapter, heard) = platform(Vec::new(), 1);
        let by = mica();
        let answered = |by| adapter.answer(by, &request(), true);
        assert_eq!(answered(&by), Err(Problem::Offline), "never connected");
        let problem = adapter.listen(&by, &mut |_| by.stop.now());
        assert_eq!(problem, Problem::Stopped);
        assert_eq!(answered(&by), Err(Problem::Stopped));
        assert_eq!(answered(&mica()), Err(Problem::Offline), "not anymore");
        assert!(heard.join().expect("no panic").is_empty());
    }

    #[test]
    fn nothing_is_said_while_chilloutvr_wants_vrx_to_wait() {
        let slow_down = reply(429, "").with("Retry-After", "60");
        let platform = Pretend::answering([slow_down]);
        let adapter = ChilloutVr::for_test(&platform.address);
        assert_eq!(adapter.friends(&mica()), Err(Problem::TooManyRequests));
        let answered = adapter.answer(&mica(), &request(), true);
        assert_eq!(answered, Err(Problem::TooManyRequests));
    }

    #[test]
    fn a_connection_that_closes_is_over() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("a free port");
        let address = listener.local_addr().expect("an address");
        thread::spawn(move || {
            let (stream, _) = listener.accept().expect("a connection");
            drop(tungstenite::accept(stream));
        });
        let adapter = ChilloutVr::for_test(&format!("http://{address}"));
        let problem = adapter.listen(&mica(), &mut |news| assert_eq!(news, News::Connected));
        assert_eq!(problem, Problem::Offline);
    }
}
