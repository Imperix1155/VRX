//! Reads single values out of what VRChat sends. Any of them can be missing, or
//! be something else than VRX thinks.

use std::time::SystemTime;

use jiff::Timestamp;
use serde_json::Value;

use super::wire::API_BASE;
use crate::{
    account::{Problem, is_uuid},
    adapter::Few,
    download::safe,
};

/// The most letters VRX keeps of a name or a status, and of a long text.
pub const NAME: usize = 128;
pub const LONG: usize = 2048;

/// How wide a small picture is, and one that fills the top of a page.
pub const SMALL: u16 = 256;
pub const WIDE: u16 = 1024;

/// Text for one line. `None` when there is nothing to see.
pub fn line(value: &Value, most: usize) -> Option<String> {
    line_of(value.as_str()?, most)
}

pub fn line_of(text: &str, most: usize) -> Option<String> {
    let words = plain(text);
    let words: Vec<&str> = words.split_whitespace().collect();
    shortened(&words.join(" "), most)
}

/// What the user wrote about themselves, just as it is, to change it. `null` is
/// nothing, and what is no text cannot be read.
pub fn own_text(value: &Value) -> Result<String, Problem> {
    match value {
        Value::Null => Ok(String::new()),
        Value::String(text) => Ok(text.trim().to_owned()),
        Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_) => {
            Err(Problem::Unexpected)
        }
    }
}

/// Text that keeps its lines, with at most one empty one between two.
pub fn lines(value: &Value, most: usize) -> Option<String> {
    let mut kept = String::new();
    for line in value.as_str()?.lines() {
        let line = plain(line);
        let line = line.trim();
        if line.is_empty() && (kept.is_empty() || kept.ends_with("\n\n")) {
            continue;
        }
        kept.push_str(line);
        kept.push('\n');
    }
    shortened(kept.trim_end(), most)
}

/// `text` without the marks that would turn the words beside it around.
fn plain(text: &str) -> String {
    let turns = |letter: &char| {
        matches!(letter,
            '\u{61c}' | '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
    };
    let visible = text.chars().filter(|letter| !turns(letter));
    visible
        .map(|letter| if letter.is_control() { ' ' } else { letter })
        .collect()
}

fn shortened(text: &str, most: usize) -> Option<String> {
    if text.is_empty() {
        return None;
    }
    if text.chars().nth(most).is_none() {
        return Some(text.to_owned());
    }
    let start: String = text.chars().take(most - 1).collect();
    Some(format!("{}…", start.trim_end()))
}

pub fn count(value: &Value) -> Option<u32> {
    value.as_u64()?.try_into().ok()
}

pub fn time(value: &Value) -> Option<SystemTime> {
    let time: Timestamp = value.as_str()?.parse().ok()?;
    time.try_into().ok()
}

/// Whether `id` is `prefix` and a UUID, as the ids of most things are.
pub fn is_id(prefix: &str, id: &str) -> bool {
    id.strip_prefix(prefix).is_some_and(is_uuid)
}

pub fn id(value: &Value, prefix: &str) -> Option<String> {
    let id = value.as_str().filter(|id| is_id(prefix, id))?;
    Some(id.to_owned())
}

/// The address of a picture that is `width` wide, if VRChat makes one. Otherwise
/// it is the one it sent.
pub fn picture(value: &Value, width: u16) -> Option<String> {
    let address = value.as_str()?;
    safe(address)?;
    Some(sized(address, width).unwrap_or_else(|| address.to_owned()))
}

/// An uploaded file can have any size. VRChat has smaller copies of those that
/// are pictures: `/file/<file>/<version>/file` is `/image/<file>/<version>/256`.
fn sized(address: &str, width: u16) -> Option<String> {
    let file = address.strip_prefix(API_BASE)?.strip_prefix("/file/")?;
    let file = file.strip_suffix('/').unwrap_or(file);
    let file = file.strip_suffix("/file").unwrap_or(file);
    let (id, version) = file.split_once('/')?;
    let is_file = id.strip_prefix("file_").is_some_and(is_uuid);
    let is_version = !version.is_empty() && version.bytes().all(|byte| byte.is_ascii_digit());
    (is_file && is_version).then(|| format!("{API_BASE}/image/{id}/{version}/{width}"))
}

/// Reads a list one by one, at most `most` of it. What cannot be read is left
/// out, and so is what is in it twice.
pub fn each<T>(
    list: &[Value],
    most: usize,
    read: impl Fn(&Value) -> Option<T>,
    id: impl Fn(&T) -> &str,
) -> Vec<T> {
    let mut kept: Vec<T> = Vec::new();
    for one in list.iter().take(most).filter_map(read) {
        if !kept.iter().any(|other| id(other) == id(&one)) {
            kept.push(one);
        }
    }
    kept
}

/// The same, and whether that is everything.
pub fn few<T>(
    list: &[Value],
    most: usize,
    read: impl Fn(&Value) -> Option<T>,
    id: impl Fn(&T) -> &str,
) -> Few<T> {
    let is_good = |raw: &Value| read(raw).is_some();
    Few {
        is_all: list.len() <= most && list.iter().all(is_good),
        first: each(list, most, &read, id),
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use serde_json::json;

    use super::*;

    const FILE: &str = "file_00000000-0000-4000-8000-00000000000a";

    #[test]
    fn a_name_is_one_line_that_turns_nothing_around() {
        let name = |text: &str| line(&json!(text), 10);
        assert_eq!(name(" Bui\u{202e}lder\tOne "), Some("Builder O…".into()));
        assert_eq!(name("Mi\u{0}ca\n\u{2066}2"), Some("Mi ca 2".into()));
        assert_eq!(
            name("ミカミカミカミカミカ"),
            Some("ミカミカミカミカミカ".into())
        );
        assert_eq!(
            name("ミカミカミカミカミカミ"),
            Some("ミカミカミカミカミ…".into())
        );
        for nothing in ["", "  ", "\u{202e}\u{7}"] {
            assert_eq!(name(nothing), None);
        }
        for other in [json!(null), json!(4), json!(["a"]), json!({ "a": "b" })] {
            assert_eq!(line(&other, 10), None);
        }
    }

    #[test]
    fn a_long_text_keeps_its_lines() {
        let text = json!("\nFirst.  \r\nSecond.\n\n \n\n\u{202e}Third.\u{7}\n");
        assert_eq!(
            lines(&text, 99).as_deref(),
            Some("First.\nSecond.\n\nThird.")
        );
        assert_eq!(lines(&text, 8).as_deref(), Some("First.…"));
        assert_eq!(lines(&json!("\n \n"), 99), None);
        assert_eq!(lines(&json!(1), 99), None);
    }

    #[test]
    fn a_number_or_a_time_that_makes_no_sense_is_none() {
        assert_eq!(count(&json!(12)), Some(12));
        for odd in [
            json!(-1),
            json!(1.5),
            json!("12"),
            json!(u64::MAX),
            json!(null),
        ] {
            assert_eq!(count(&odd), None, "{odd}");
        }
        let day = Duration::from_secs(24 * 60 * 60);
        assert_eq!(
            time(&json!("1970-01-02T00:00:00.000Z")),
            Some(SystemTime::UNIX_EPOCH + day)
        );
        for odd in [json!("none"), json!(""), json!(0), json!("1970-01-02")] {
            assert_eq!(time(&odd), None, "{odd}");
        }
        // Some computers have no such year. Asking must not hurt.
        time(&json!("0001-01-01T00:00:00Z"));
    }

    #[test]
    fn an_uploaded_file_becomes_a_small_picture() {
        let small = format!("{API_BASE}/image/{FILE}/2/256");
        for end in ["/2/file", "/2", "/2/", "/2/file/"] {
            let address = json!(format!("{API_BASE}/file/{FILE}{end}"));
            assert_eq!(picture(&address, SMALL), Some(small.clone()), "{end}");
        }
        for other in [
            small.clone(),
            format!("{API_BASE}/file/{FILE}/x/file"),
            format!("{API_BASE}/file/{FILE}/2/other"),
            format!("{API_BASE}/file/other/2/file"),
            "https://files.vrchat.cloud/a.png".into(),
        ] {
            assert_eq!(picture(&json!(other), WIDE), Some(other));
        }
        for bad in ["", "a.png", "http://files.vrchat.cloud/a.png"] {
            assert_eq!(picture(&json!(bad), SMALL), None, "{bad}");
        }
    }

    #[test]
    fn a_list_is_read_one_by_one() {
        let list = [json!("a"), json!(1), json!("a"), json!("b"), json!("c")];
        let read = |most| {
            let text = |value: &Value| value.as_str().map(str::to_owned);
            each(&list, most, text, |text| text)
        };
        assert_eq!(read(4), ["a", "b"]);
        assert_eq!(read(9), ["a", "b", "c"]);
    }
}
