//! A pretend platform on this computer, so tests never touch a real one.

use std::{
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    sync::{Arc, Mutex, PoisonError},
    thread,
};

use serde_json::Value;
use vrx_core::Secret;

use crate::{
    account::{Account, Session},
    caller::{Caller, Sent, Stop, Urgency},
};

/// Someone who is signed in there.
pub fn caller() -> Caller {
    Caller {
        session: Session {
            account: Account {
                id: "me".into(),
                name: "Mica".into(),
            },
            key: Secret::new("key"),
        },
        urgency: Urgency::Now,
        stop: Stop::default(),
        sent: Sent::default(),
    }
}

/// One answer it gives.
pub struct Reply {
    status: u16,
    headers: String,
    body: String,
    /// How much of the body never comes.
    missing: usize,
    /// Happens between the question and the answer.
    before: Box<dyn FnOnce() + Send>,
}

pub fn reply(status: u16, body: &str) -> Reply {
    Reply {
        status,
        headers: String::new(),
        body: body.to_owned(),
        missing: 0,
        before: Box::new(|| {}),
    }
}

impl Reply {
    pub fn with(mut self, name: &str, value: &str) -> Self {
        self.headers += &format!("{name}: {value}\r\n");
        self
    }

    /// Hangs up after the question.
    pub fn silence() -> Self {
        reply(0, "")
    }

    pub fn after(mut self, before: impl FnOnce() + Send + 'static) -> Self {
        self.before = Box::new(before);
        self
    }

    /// Hangs up before the end.
    pub fn cut_off(mut self) -> Self {
        self.missing = 1;
        self
    }
}

/// One request it got.
#[derive(Clone, Debug)]
pub struct Asked {
    pub line: String,
    headers: Vec<(String, String)>,
    pub body: Value,
    /// The same as it came.
    pub text: String,
}

impl Asked {
    /// `name` in lowercase.
    pub fn header(&self, name: &str) -> Option<&str> {
        let header = self.headers.iter().find(|(this, _)| this == name);
        header.map(|(_, value)| value.as_str())
    }
}

/// Gives its answers one after the other, then stops listening.
pub struct Pretend {
    pub address: String,
    asked: Arc<Mutex<Vec<Asked>>>,
}

impl Pretend {
    pub fn answering(replies: impl IntoIterator<Item = Reply>) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").expect("a free port");
        let address = listener.local_addr().expect("an address");
        let asked = Arc::<Mutex<Vec<Asked>>>::default();
        let replies: Vec<Reply> = replies.into_iter().collect();
        let writes = asked.clone();
        thread::spawn(move || {
            for reply in replies {
                let Ok((stream, _)) = listener.accept() else {
                    return;
                };
                if let Some(question) = read(&stream) {
                    let mut asked = writes.lock().unwrap_or_else(PoisonError::into_inner);
                    asked.push(question);
                }
                write(stream, reply);
            }
        });
        Self {
            address: format!("http://{address}"),
            asked,
        }
    }

    pub fn asked(&self) -> Vec<Asked> {
        let asked = self.asked.lock().unwrap_or_else(PoisonError::into_inner);
        asked.clone()
    }
}

fn read(stream: &TcpStream) -> Option<Asked> {
    let mut reader = BufReader::new(stream);
    let mut lines = Vec::new();
    loop {
        let mut line = String::new();
        reader.read_line(&mut line).ok()?;
        let line = line.trim_end();
        if line.is_empty() {
            break;
        }
        lines.push(line.to_owned());
    }
    let mut lines = lines.into_iter();
    let line = lines.next()?;
    let headers: Vec<(String, String)> = lines
        .filter_map(|line| {
            let (name, value) = line.split_once(':')?;
            Some((name.to_lowercase(), value.trim().to_owned()))
        })
        .collect();
    let mut asked = Asked {
        line,
        headers,
        body: Value::Null,
        text: String::new(),
    };
    let length = asked.header("content-length");
    let length = length.and_then(|length| length.parse().ok()).unwrap_or(0);
    let mut body = vec![0; length];
    reader.read_exact(&mut body).ok()?;
    asked.body = serde_json::from_slice(&body).unwrap_or(Value::Null);
    asked.text = String::from_utf8_lossy(&body).into_owned();
    Some(asked)
}

fn write(mut stream: TcpStream, reply: Reply) {
    let Reply {
        status,
        headers,
        body,
        missing,
        before,
    } = reply;
    before();
    if status == 0 {
        return;
    }
    let length = body.len() + missing;
    // Whoever asked may have hung up already, which is theirs to explain.
    write!(
        stream,
        "HTTP/1.1 {status} Pretend\r\n{headers}Content-Length: {length}\r\nConnection: close\r\n\r\n{body}"
    )
    .ok();
}
