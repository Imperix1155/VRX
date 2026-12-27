//! Alerts in the user's headset, by way of XSOverlay. It listens on this computer
//! only: each alert is one message that never leaves it, and nothing answers.

use std::{
    net::{Ipv4Addr, UdpSocket},
    sync::LazyLock,
};

use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};

use crate::alerts::Alert;

/// Where XSOverlay listens.
const PORT: u16 = 42069;
/// The most letters of a title and of what is under it.
const TITLE_MOST: usize = 80;
const WORDS_MOST: usize = 240;
/// Longer words get a taller alert.
const LONG: usize = 100;
const HEIGHT: f32 = 110.0;
const TALL: f32 = 150.0;

static ICON: LazyLock<String> =
    LazyLock::new(|| STANDARD.encode(include_bytes!("../assets/tray.png")));

/// How long an alert stays in view.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum StaysFor {
    Short,
    Medium,
    Long,
}

impl StaysFor {
    const fn seconds(self) -> f32 {
        match self {
            Self::Short => 3.0,
            Self::Medium => 5.0,
            Self::Long => 8.0,
        }
    }
}

/// What XSOverlay understands. The names are its own.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Message<'a> {
    /// 1 is an alert.
    message_type: u8,
    index: u8,
    timeout: f32,
    height: f32,
    opacity: f32,
    volume: f32,
    audio_path: &'a str,
    title: &'a str,
    content: &'a str,
    use_base64_icon: bool,
    icon: &'a str,
    source_app: &'a str,
}

/// At most this many letters. XSOverlay reads `<` as the start of a command, so a
/// name with one in it gets a letter that looks the same.
fn shortened(words: &str, most: usize) -> String {
    let words = words.replace('<', "‹");
    if words.chars().count() <= most {
        return words;
    }
    let mut short: String = words.chars().take(most - 1).collect();
    short.push('…');
    short
}

fn message(alert: &Alert, stays_for: StaysFor) -> Vec<u8> {
    let title = shortened(&alert.title, TITLE_MOST);
    let content = shortened(&alert.says, WORDS_MOST);
    let is_long = content.chars().count() > LONG;
    let message = Message {
        message_type: 1,
        index: 0,
        timeout: stays_for.seconds(),
        height: if is_long { TALL } else { HEIGHT },
        opacity: 1.0,
        volume: 0.0,
        audio_path: "",
        title: &title,
        content: &content,
        use_base64_icon: true,
        icon: &ICON,
        source_app: "VRX",
    };
    serde_json::to_vec(&message).unwrap_or_default()
}

/// Sends an alert to XSOverlay. Whether that is open nobody can say: `false` only
/// means that the computer did not let VRX send it.
pub fn show(alert: &Alert, stays_for: StaysFor) -> bool {
    send(&message(alert, stays_for), PORT)
}

fn send(message: &[u8], port: u16) -> bool {
    let here = Ipv4Addr::LOCALHOST;
    // What went wrong may repeat the alert, so nobody writes it down.
    UdpSocket::bind((here, 0))
        .and_then(|socket| socket.send_to(message, (here, port)))
        .is_ok()
}

#[cfg(test)]
mod tests {
    use serde_json::Value;

    use super::*;
    use crate::alerts::About;

    fn alert(title: &str, says: &str) -> Alert {
        Alert {
            about: About::Nothing,
            title: title.into(),
            says: says.into(),
        }
    }

    #[test]
    fn xsoverlay_gets_what_it_understands() {
        let listens = UdpSocket::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let alert = alert("Friend Online", "Mica <3 came online");
        let port = listens.local_addr().unwrap().port();
        assert!(send(&message(&alert, StaysFor::Medium), port));
        let mut heard = vec![0; 65_536];
        let (length, from) = listens.recv_from(&mut heard).unwrap();
        assert!(from.ip().is_loopback());
        let heard: Value = serde_json::from_slice(&heard[..length]).unwrap();
        assert_eq!(heard["messageType"], 1);
        assert_eq!(heard["timeout"], 5.0);
        assert_eq!(heard["title"], "Friend Online");
        assert_eq!(heard["content"], "Mica ‹3 came online");
        assert_eq!(heard["sourceApp"], "VRX");
        assert_eq!(heard["useBase64Icon"], true);
        let names = heard.as_object().unwrap().keys();
        assert_eq!(names.len(), 12);
        let icon = STANDARD.decode(heard["icon"].as_str().unwrap()).unwrap();
        assert!(icon.starts_with(b"\x89PNG"));
    }

    #[test]
    fn long_words_are_cut_between_letters() {
        let alert = alert(&"猫".repeat(100), &"🦊".repeat(300));
        let message: Value = serde_json::from_slice(&message(&alert, StaysFor::Long)).unwrap();
        let title = message["title"].as_str().unwrap();
        assert_eq!(title.chars().count(), TITLE_MOST);
        assert!(title.ends_with("猫…"));
        assert_eq!(
            message["content"].as_str().unwrap().chars().count(),
            WORDS_MOST
        );
        assert_eq!(message["height"], 150.0);
    }
}
