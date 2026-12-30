//! Pictures. They come from hosts that ask for no sign-in, so none ever gets one.
//!
//! These hosts only hand out files and are not what the platform itself answers
//! with, so pictures take no turns between other requests. A few load at once
//! (`PICTURES_AT_ONCE`), and a host that wants a pause or keeps failing gets one.

use std::sync::Arc;

use ureq::{
    Agent,
    http::{StatusCode, Uri, uri::Scheme},
};

use crate::{
    account::Problem,
    caller::Caller,
    connection::{TheirClock, agent, problem},
    gate::Gate,
    limits::LARGEST_PICTURE,
};

pub struct Downloads {
    agent: Agent,
    gate: Arc<Gate>,
    time: TheirClock,
    hosts: &'static [&'static str],
}

/// The longest address VRX follows.
const LONGEST: usize = 2048;

/// `address` when it is a plain secure one: the usual port, no name or password
/// in it, and a host that is a name on the internet, not a computer nearby.
pub fn safe(address: &str) -> Option<Uri> {
    if address.len() > LONGEST {
        return None;
    }
    let address: Uri = address.parse().ok()?;
    let (host, authority) = (address.host()?, address.authority()?);
    let is_name = host.contains('.')
        && host.bytes().any(|byte| byte.is_ascii_alphabetic())
        && !host.contains(':')
        && !host.ends_with('.')
        && !host.ends_with(".localhost")
        && !host.ends_with(".local");
    // Without a port and a name, there is only the host in it.
    let is_plain = authority.as_str() == host || authority.as_str() == format!("{host}:443");
    let is_secure = address.scheme() == Some(&Scheme::HTTPS);
    (is_secure && is_plain && is_name).then_some(address)
}

impl Downloads {
    /// `hosts` are where the platform keeps its pictures.
    pub fn new(hosts: &'static [&'static str]) -> Self {
        Self {
            agent: agent(true),
            gate: Arc::new(Gate::open()),
            time: TheirClock::default(),
            hosts,
        }
    }

    /// A picture from one of the platform's hosts.
    pub fn get(&self, by: &Caller, address: &str) -> Result<Vec<u8>, Problem> {
        let address = safe(address).ok_or(Problem::Refused)?;
        let is_theirs = address
            .host()
            .is_some_and(|host| self.hosts.contains(&host));
        if !is_theirs {
            return Err(Problem::Refused);
        }
        self.load(by, address)
    }

    /// A picture where the platform itself just sent VRX. Its hosts change without
    /// notice, so any name on the internet will do. What is there cannot send VRX
    /// on, and never gets a key.
    pub fn follow(&self, by: &Caller, address: &str) -> Result<Vec<u8>, Problem> {
        self.load(by, safe(address).ok_or(Problem::Refused)?)
    }

    fn load(&self, by: &Caller, address: Uri) -> Result<Vec<u8>, Problem> {
        let _turn = self.gate.enter(by.urgency, None, &by.stop, false)?;
        let mut answer = self.agent.get(address).call().map_err(|error| {
            self.gate.failed();
            problem(&error)
        })?;
        let status = answer.status();
        self.time.hears(answer.headers());
        self.gate
            .closes(status, self.time.asked_pause(answer.headers()));
        if status == StatusCode::TOO_MANY_REQUESTS {
            return Err(Problem::TooManyRequests);
        }
        if status.is_server_error() {
            self.gate.failed();
            return Err(Problem::ServiceDown);
        }
        let picture = if status.is_success() {
            let body = answer.body_mut().with_config().limit(LARGEST_PICTURE);
            body.read_to_vec().map_err(|error| problem(&error))
        } else {
            Err(Problem::Refused)
        };
        if matches!(picture, Err(Problem::Offline)) {
            // It broke off.
            self.gate.failed();
        } else {
            self.gate.answered();
        }
        picture
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        limits::FAILURES_IN_A_ROW,
        pretend::{Pretend, caller, reply},
    };

    #[test]
    fn only_plain_secure_addresses_are_followed() {
        for good in [
            "https://files.example.com/a.png",
            "https://files.example.com:443/a.png?x=1",
        ] {
            assert!(safe(good).is_some(), "{good}");
        }
        let long = format!("https://example.com/{}", "a".repeat(LONGEST));
        for bad in [
            "",
            "a.png",
            "http://files.example.com/a.png",
            "https://files.example.com:8443/a.png",
            "https://someone@files.example.com/a.png",
            "https://127.0.0.1/a.png",
            "https://[::1]/a.png",
            "https://localhost/a.png",
            "https://printer.local/a.png",
            "file:///etc/passwd",
            &long,
        ] {
            assert!(safe(bad).is_none(), "{bad}");
        }
    }

    /// Half a picture is none.
    #[test]
    fn hosts_that_keep_breaking_off_are_left_alone() {
        let halves = (0..FAILURES_IN_A_ROW).map(|_| reply(200, "a pic").cut_off());
        let platform = Pretend::answering(halves.chain([reply(200, "a picture")]));
        let downloads = Downloads {
            agent: agent(false),
            ..Downloads::new(&[])
        };
        let load = || downloads.load(&caller(), platform.address.parse().expect("an address"));
        for _ in 0..FAILURES_IN_A_ROW {
            assert_eq!(load(), Err(Problem::Offline));
        }
        assert_eq!(load(), Err(Problem::ServiceDown));
    }

    /// Whether there are too many or they are broken.
    #[test]
    fn hosts_that_want_a_pause_get_one() {
        for (status, problem) in [(429, Problem::TooManyRequests), (503, Problem::ServiceDown)] {
            let wait = reply(status, "").with("Retry-After", "60");
            let platform = Pretend::answering([wait, reply(200, "a picture")]);
            let downloads = Downloads {
                agent: agent(false),
                ..Downloads::new(&[])
            };
            let load = || downloads.load(&caller(), platform.address.parse().expect("an address"));
            assert_eq!(load(), Err(problem));
            assert_eq!(load(), Err(Problem::TooManyRequests));
            assert_eq!(platform.asked().len(), 1);
        }
    }

    /// Its clock counts, also when it only said before what time it is there.
    #[test]
    fn a_pause_until_a_date_goes_by_the_clock_of_the_host() {
        let first = reply(200, "a picture").with("Date", "Sat, 01 Jan 2000 00:00:00 GMT");
        let wait = reply(503, "").with("Retry-After", "Sat, 01 Jan 2000 00:02:00 GMT");
        let host = Pretend::answering([first, wait, reply(200, "a picture")]);
        let downloads = Downloads {
            agent: agent(false),
            ..Downloads::new(&[])
        };
        let load = || downloads.load(&caller(), host.address.parse().expect("an address"));
        assert!(load().is_ok());
        assert_eq!(load(), Err(Problem::ServiceDown));
        assert_eq!(load(), Err(Problem::TooManyRequests));
        assert_eq!(host.asked().len(), 2);
    }

    #[test]
    fn pictures_come_from_the_platform_only() {
        let downloads = Downloads::new(&["files.example.com"]);
        for elsewhere in [
            "https://example.com/a.png",
            "https://files.example.com.evil.net/a",
        ] {
            assert_eq!(downloads.get(&caller(), elsewhere), Err(Problem::Refused));
        }
    }
}
