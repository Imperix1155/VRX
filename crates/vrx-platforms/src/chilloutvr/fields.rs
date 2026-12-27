//! Reads single fields of what ChilloutVR sends. What makes no sense counts as
//! not there.

use std::time::SystemTime;

use jiff::{Timestamp, civil::DateTime, tz::TimeZone};
use serde_json::Value;
use vrx_core::Mark;

use crate::{
    account::{Problem, is_uuid},
    download::safe,
};

/// Most letters VRX keeps of a name, of what somebody wrote and of a tag.
const LONGEST_NAME: usize = 128;
const LONGEST_ABOUT: usize = 2048;
const LONGEST_TAG: usize = 32;

/// An id as VRX keeps it. ChilloutVR does not write the same one the same way
/// everywhere.
pub fn guid(id: &str) -> Option<String> {
    let id = id.trim();
    is_uuid(id).then(|| id.to_ascii_lowercase())
}

/// The id of a user, world, group or avatar.
pub fn id(raw: &Value) -> Option<String> {
    guid(raw.as_str()?)
}

/// Whether `id` is written like `i+0123456789abcdef-012345-abcdef-01234567`.
pub fn is_instance_id(id: &str) -> bool {
    let Some((before, digits)) = id.split_once('+') else {
        return false;
    };
    let lengths = digits.split('-').map(str::len);
    let is_plain = |byte: u8| byte == b'-' || byte.is_ascii_hexdigit();
    before.eq_ignore_ascii_case("i") && lengths.eq([16, 6, 6, 8]) && digits.bytes().all(is_plain)
}

pub fn name(raw: &Value) -> Option<String> {
    cut(&one_line(raw.as_str()?), LONGEST_NAME)
}

pub fn tag(raw: &Value) -> Option<String> {
    cut(&one_line(raw.as_str()?), LONGEST_TAG)
}

/// Something longer. It keeps its lines, but only one empty one in a row.
pub fn about(raw: &Value) -> Option<String> {
    let raw = raw.as_str()?.replace("\r\n", "\n");
    let mut lines: Vec<String> = raw.split(['\n', '\r']).map(one_line).collect();
    lines.dedup_by(|line, before| line.is_empty() && before.is_empty());
    cut(lines.join("\n").trim(), LONGEST_ABOUT)
}

/// What an instance is called, without the ` (#12)` that ChilloutVR puts behind
/// it. That is the world's name, unless whoever opened it gave it another one.
pub fn instance_name(raw: &Value) -> Option<String> {
    cut(&one_line(without_number(raw.as_str()?)), LONGEST_NAME)
}

fn without_number(name: &str) -> &str {
    let name = name.trim_end();
    let Some(start) = name.strip_suffix(')') else {
        return name;
    };
    let last = start.rfind(')').map_or(0, |at| at + 1);
    match start[last..].find("(#") {
        Some(at) => start[..last + at].trim_end(),
        None => name,
    }
}

pub fn count(raw: &Value) -> Option<u32> {
    raw.as_u64()?.try_into().ok()
}

/// A time that does not say where its clock is runs on the one all others follow.
pub fn time(raw: &Value) -> Option<SystemTime> {
    let raw = raw.as_str()?;
    let there = || {
        let time: DateTime = raw.parse().ok()?;
        TimeZone::UTC.to_timestamp(time).ok()
    };
    let time: Timestamp = raw.parse().ok().or_else(there)?;
    time.try_into().ok()
}

/// What the user wrote about themselves, just as it is, to change it. `null` is
/// nothing, and what is no text cannot be read.
pub fn own_text(raw: &Value) -> Result<String, Problem> {
    match raw {
        Value::Null => Ok(String::new()),
        Value::String(text) => Ok(text.trim().to_owned()),
        Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_) => {
            Err(Problem::Unexpected)
        }
    }
}

/// The address of a picture, from the first of these fields that has a safe one.
pub fn picture(raw: &Value, fields: &[&str]) -> Option<String> {
    let mut addresses = fields.iter().filter_map(|field| raw[*field].as_str());
    addresses
        .find(|address| safe(address).is_some())
        .map(str::to_owned)
}

/// A badge or a group, by its name and its picture.
pub fn mark(raw: &Value) -> Option<Mark> {
    Some(Mark {
        name: name(&raw["name"])?,
        picture: picture(raw, &["imageUrl", "image"]),
    })
}

/// Reads every record by itself, so that a bad one does not cost the others, and
/// says whether all were good. Only bad ones are no answer.
pub fn each<R, T>(
    records: impl IntoIterator<Item = R>,
    read: impl Fn(R) -> Option<T>,
) -> Result<(Vec<T>, bool), Problem> {
    let mut all_good = true;
    let mut good = Vec::new();
    for record in records {
        match read(record) {
            Some(record) => good.push(record),
            None => all_good = false,
        }
    }
    if good.is_empty() && !all_good {
        return Err(Problem::Unexpected);
    }
    Ok((good, all_good))
}

pub fn list(raw: &Value) -> Result<&[Value], Problem> {
    raw.as_array().map(Vec::as_slice).ok_or(Problem::Unexpected)
}

/// Without marks that would turn the words beside it around, and with single
/// spaces.
fn one_line(raw: &str) -> String {
    let plain: String = raw.chars().filter(|letter| !turns_words(*letter)).collect();
    let words = plain.split(|letter: char| letter.is_whitespace() || letter.is_control());
    let words: Vec<&str> = words.filter(|word| !word.is_empty()).collect();
    words.join(" ")
}

/// The marks that set which way the text after them is read.
fn turns_words(letter: char) -> bool {
    matches!(
        letter,
        '\u{61c}' | '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'
    )
}

fn cut(text: &str, longest: usize) -> Option<String> {
    if text.is_empty() {
        return None;
    }
    if text.chars().nth(longest).is_none() {
        return Some(text.to_owned());
    }
    let start: String = text.chars().take(longest - 1).collect();
    Some(format!("{}…", start.trim_end()))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn an_id_is_the_same_however_it_is_written() {
        let lower = "abcdef00-0000-4000-8000-000000000001";
        assert_eq!(guid(lower).as_deref(), Some(lower));
        let shouted = format!(" {} ", lower.to_uppercase());
        assert_eq!(guid(&shouted).as_deref(), Some(lower));
        for bad in ["", "abcdef00", "abcdef00-0000-4000-8000-00000000000g"] {
            assert_eq!(guid(bad), None, "{bad}");
        }
        assert_eq!(id(&json!(7)), None);
    }

    #[test]
    fn only_ids_of_instances_pass_for_one() {
        for good in [
            "i+0123456789abcdef-012345-abcdef-01234567",
            "I+0123456789ABCDEF-012345-ABCDEF-01234567",
        ] {
            assert!(is_instance_id(good), "{good}");
        }
        for bad in [
            "",
            "i+",
            "i+abc",
            "0123456789abcdef-012345-abcdef-01234567",
            "i 0123456789abcdef-012345-abcdef-01234567",
            " i+0123456789abcdef-012345-abcdef-01234567",
            "i+0123456789abcdef-012345-abcdef-0123456g",
            "i+0123456789abcdef-012345-abcdef-01234567-",
            "i+0123456789abcdef-012345-abcdef-01234567&startInVR=true",
            "i+0123456789abcdé-012345-abcdef-01234567",
        ] {
            assert!(!is_instance_id(bad), "{bad}");
        }
    }

    #[test]
    fn names_are_one_line_and_not_endless() {
        let read = |raw: &str| name(&json!(raw));
        assert_eq!(read(" Mi\n ca\t\u{7}!").as_deref(), Some("Mi ca !"));
        assert_eq!(read("\u{202e}Mica").as_deref(), Some("Mica"));
        assert_eq!(read(" \u{200f} "), None);
        assert_eq!(name(&json!(null)), None);
        let long = read(&"ミ".repeat(LONGEST_NAME + 1)).expect("a name");
        assert_eq!(long.chars().count(), LONGEST_NAME);
        assert!(long.ends_with("ミ…"));
        let fits = "ミ".repeat(LONGEST_NAME);
        assert_eq!(read(&fits), Some(fits));
    }

    #[test]
    fn longer_texts_keep_their_lines() {
        let raw = json!("  A quiet place. \r\n\r\n\n\nBring   friends.\n");
        let expected = "A quiet place.\n\nBring friends.";
        assert_eq!(about(&raw).as_deref(), Some(expected));
        assert_eq!(about(&json!("\n \n")), None);
        assert_eq!(about(&json!({ "text": "no" })), None);
    }

    #[test]
    fn an_instance_is_called_like_its_world() {
        for (raw, expected) in [
            ("Harbor (#123456)", Some("Harbor")),
            ("Movie (late) Night (#teehee) ", Some("Movie (late) Night")),
            ("Harbor (old)", Some("Harbor (old)")),
            ("Harbor (#1) more", Some("Harbor (#1) more")),
            ("Harbor (#1) (old)", Some("Harbor (#1) (old)")),
            ("港 (#1)", Some("港")),
            (")", Some(")")),
            ("(#123456)", None),
        ] {
            assert_eq!(instance_name(&json!(raw)).as_deref(), expected, "{raw}");
        }
    }

    #[test]
    fn only_whole_numbers_that_can_be_people_count() {
        assert_eq!(count(&json!(0)), Some(0));
        for bad in [
            json!(-1),
            json!(1.5),
            json!("3"),
            json!(u64::MAX),
            json!(null),
        ] {
            assert_eq!(count(&bad), None, "{bad}");
        }
    }

    #[test]
    fn a_picture_needs_a_safe_address() {
        let good = "https://files.chilloutvr.net/a.png";
        let raw = json!({ "image": "http://files.chilloutvr.net/a.png", "imageUrl": good });
        let found = picture(&raw, &["missing", "image", "imageUrl"]);
        assert_eq!(found.as_deref(), Some(good));
        assert_eq!(picture(&raw, &["image"]), None);
        assert_eq!(picture(&json!(3), &["image"]), None);
    }

    #[test]
    fn one_bad_record_does_not_cost_the_others() {
        let read = |records: &[Value]| each(records, Value::as_u64);
        assert_eq!(read(&[]), Ok((vec![], true)));
        assert_eq!(read(&[json!(1), json!(2)]), Ok((vec![1, 2], true)));
        assert_eq!(read(&[json!("no"), json!(2)]), Ok((vec![2], false)));
        assert_eq!(read(&[json!("no")]), Err(Problem::Unexpected));
    }
}
