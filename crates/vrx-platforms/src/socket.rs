//! A live connection: a WebSocket, only ever over a secure connection.

use std::{
    io::{self, ErrorKind, Read, Write},
    net::{TcpStream, ToSocketAddrs},
    sync::{Arc, LazyLock},
    time::Duration,
};

use rustls::{ClientConfig, ClientConnection, StreamOwned, pki_types::ServerName};
use rustls_platform_verifier::BuilderVerifierExt;
use socket2::{SockRef, TcpKeepalive};
use tungstenite::{
    Error, HandshakeError, Message, WebSocket,
    client::{IntoClientRequest, client_with_config},
    protocol::WebSocketConfig,
};
use ureq::http::{HeaderMap, HeaderValue, StatusCode, Uri, header::USER_AGENT as AGENT};
use zeroize::Zeroizing;

use crate::{
    connection::USER_AGENT,
    limits::{
        KEEP_ALIVE, KEEP_ALIVE_AGAIN_AFTER, KEEP_ALIVE_TRIES, LARGEST_ANSWER, REQUEST_TIMEOUT,
        STOP_IS_SEEN_AFTER,
    },
};

trait Stream: Read + Write + Send {}
impl<T: Read + Write + Send> Stream for T {}

/// It reads a few short messages, so it does not need the usual 128 KiB twice.
const BUFFER: usize = 16 * 1024;

/// Reading the system's certificates takes a moment, so this happens once.
static TLS: LazyLock<Option<Arc<ClientConfig>>> = LazyLock::new(|| {
    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    let config = ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .ok()?
        .with_platform_verifier()
        .ok()?
        .with_no_client_auth();
    Some(Arc::new(config))
});

pub struct Socket {
    socket: WebSocket<Box<dyn Stream>>,
}

/// Why it did not open.
pub enum SocketProblem {
    /// Whoever answered, if anyone did, does not speak the same language.
    Offline,
    /// The platform answered with this instead.
    Refused(StatusCode, HeaderMap),
}

fn lost<T>(_: T) -> SocketProblem {
    SocketProblem::Offline
}

impl Socket {
    /// `address` begins with `wss://`. Tests may also use a pretend platform on
    /// this computer.
    pub(crate) fn open(
        address: &str,
        always: &[(&'static str, &'static str)],
        headers: &[(&'static str, Zeroizing<String>)],
    ) -> Result<Self, SocketProblem> {
        let address: Uri = address.parse().map_err(lost)?;
        let host = address.host().ok_or(SocketProblem::Offline)?.to_owned();
        let secure = address.scheme_str() == Some("wss");
        if !secure && !cfg!(test) {
            return Err(SocketProblem::Offline);
        }
        let port = address.port_u16().unwrap_or(443);

        let mut request = address.into_client_request().map_err(lost)?;
        let to_send = request.headers_mut();
        to_send.insert(AGENT, HeaderValue::from_static(USER_AGENT));
        for (name, value) in always {
            to_send.insert(*name, HeaderValue::from_static(value));
        }
        for (name, value) in headers {
            let mut value = HeaderValue::from_str(value).map_err(lost)?;
            value.set_sensitive(true);
            to_send.insert(*name, value);
        }

        let stream = connect(&host, port).map_err(lost)?;
        let waits = stream.try_clone().map_err(lost)?;
        let stream: Box<dyn Stream> = if secure {
            let config = TLS.clone().ok_or(SocketProblem::Offline)?;
            let name = ServerName::try_from(host).map_err(lost)?;
            let tls = ClientConnection::new(config, name).map_err(lost)?;
            Box::new(StreamOwned::new(tls, stream))
        } else {
            Box::new(stream)
        };
        let config = WebSocketConfig::default()
            .read_buffer_size(BUFFER)
            .write_buffer_size(0)
            .max_message_size(Some(LARGEST_ANSWER as usize))
            .max_frame_size(Some(LARGEST_ANSWER as usize));
        let opened = client_with_config(request, stream, Some(config));
        let (socket, _) = opened.map_err(|error| match error {
            HandshakeError::Failure(Error::Http(answer)) => {
                let (answer, _) = answer.into_parts();
                SocketProblem::Refused(answer.status, answer.headers)
            }
            HandshakeError::Failure(_) | HandshakeError::Interrupted(_) => SocketProblem::Offline,
        })?;
        // From now on nothing coming for a while is normal.
        waits
            .set_read_timeout(Some(STOP_IS_SEEN_AFTER))
            .map_err(lost)?;
        Ok(Self { socket })
    }

    /// Waits a moment for the next message. `None` when nothing came in that
    /// time, so that whoever listens can look whether they still should.
    pub fn hear(&mut self) -> Result<Option<String>, Closed> {
        match self.socket.read() {
            Ok(Message::Text(text)) => Ok(Some(text.as_str().to_owned())),
            // Reading also answers a ping.
            Ok(Message::Binary(_) | Message::Ping(_) | Message::Pong(_) | Message::Frame(_)) => {
                Ok(None)
            }
            Ok(Message::Close(_)) => Err(Closed),
            Err(Error::Io(error)) if is_only_quiet(&error) => Ok(None),
            Err(_) => Err(Closed),
        }
    }

    pub fn say(&mut self, words: String) -> Result<(), Closed> {
        self.socket.send(Message::text(words)).map_err(|_| Closed)
    }
}

/// The connection is over.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Closed;

fn is_only_quiet(error: &io::Error) -> bool {
    // Windows calls it a timeout, the others say that reading would block.
    let quiet = [
        ErrorKind::WouldBlock,
        ErrorKind::TimedOut,
        ErrorKind::Interrupted,
    ];
    quiet.contains(&error.kind())
}

/// Tries every address of `host` until one answers.
fn connect(host: &str, port: u16) -> io::Result<TcpStream> {
    // A host that is an IPv6 address comes in brackets.
    let host = host.trim_start_matches('[').trim_end_matches(']');
    let mut last = io::Error::from(ErrorKind::NotFound);
    for address in (host, port).to_socket_addrs()? {
        match TcpStream::connect_timeout(&address, connect_timeout()) {
            Ok(stream) => {
                stream.set_nodelay(true)?;
                stream.set_read_timeout(Some(REQUEST_TIMEOUT))?;
                stream.set_write_timeout(Some(REQUEST_TIMEOUT))?;
                let keep_alive = TcpKeepalive::new()
                    .with_time(KEEP_ALIVE)
                    .with_interval(KEEP_ALIVE_AGAIN_AFTER)
                    .with_retries(KEEP_ALIVE_TRIES);
                // An old Windows 10 does not know how often to try. Then it uses its own number.
                if SockRef::from(&stream)
                    .set_tcp_keepalive(&keep_alive)
                    .is_err()
                {
                    log::warn!("The system cannot look after the live connection as VRX wants");
                }
                return Ok(stream);
            }
            Err(error) => last = error,
        }
    }
    Err(last)
}

/// A host often has two addresses, and one of them may not work here.
fn connect_timeout() -> Duration {
    REQUEST_TIMEOUT / 2
}

#[cfg(test)]
mod tests {
    use std::{net::TcpListener, thread};

    use super::*;

    /// Answers one connection with `messages`, then passes on what it hears.
    fn platform(messages: &'static [&'static str]) -> (String, thread::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("a free port");
        let address = listener.local_addr().expect("an address");
        let heard = thread::spawn(move || {
            let (stream, _) = listener.accept().expect("a connection");
            let mut socket = tungstenite::accept(stream).expect("a handshake");
            for message in messages {
                socket.send(Message::text(*message)).expect("it is open");
            }
            let mut heard = Vec::new();
            while let Ok(message) = socket.read() {
                if let Message::Text(text) = message {
                    heard.push(text.as_str().to_owned());
                }
            }
            heard
        });
        (format!("ws://{address}"), heard)
    }

    #[test]
    fn it_hears_and_speaks_until_it_is_closed() {
        let (address, heard) = platform(&["one", "two"]);
        let key = Zeroizing::new("key-1".to_owned());
        let opened = Socket::open(&address, &[("Always", "here")], &[("AccessKey", key)]);
        let mut socket = opened.ok().expect("it opens");
        assert_eq!(socket.hear(), Ok(Some("one".into())));
        assert_eq!(socket.hear(), Ok(Some("two".into())));
        assert_eq!(socket.hear(), Ok(None), "nothing came, and that is fine");
        assert_eq!(socket.say("hello".into()), Ok(()));
        drop(socket);
        assert_eq!(heard.join().expect("no panic"), ["hello"]);
    }

    /// Otherwise a line that is dead looks open for minutes.
    #[cfg(unix)]
    #[test]
    fn the_system_looks_whether_the_other_side_is_there() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("a free port");
        let port = listener.local_addr().expect("an address").port();
        let stream = connect("127.0.0.1", port).expect("a connection");
        let socket = SockRef::from(&stream);
        assert_eq!(socket.keepalive().ok(), Some(true));
        assert_eq!(socket.tcp_keepalive_time().ok(), Some(KEEP_ALIVE));
        assert_eq!(
            (
                socket.tcp_keepalive_interval().ok(),
                socket.tcp_keepalive_retries().ok()
            ),
            (Some(KEEP_ALIVE_AGAIN_AFTER), Some(KEEP_ALIVE_TRIES))
        );
    }

    #[test]
    fn it_says_how_it_was_refused() {
        let slow_down = crate::pretend::reply(429, "").with("Retry-After", "60");
        let platform = crate::pretend::Pretend::answering([slow_down]);
        let address = platform.address.replace("http", "ws");
        let refused = Socket::open(&address, &[], &[]);
        let Err(SocketProblem::Refused(status, headers)) = refused else {
            panic!("it was not refused");
        };
        assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(headers["Retry-After"], "60");
        let nobody = Socket::open("ws://127.0.0.1:1", &[], &[]);
        assert!(matches!(nobody, Err(SocketProblem::Offline)));
    }
}
