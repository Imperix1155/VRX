use serde_json::{Value, json};

use super::{
    ChilloutVr,
    ask::change,
    fields::guid,
    wire::{NOTE, USERS},
};
use crate::{
    account::Problem,
    adapter::Notes,
    caller::Caller,
    connection::{Question, encoded},
    gate::Pace,
};

impl Notes for ChilloutVr {
    /// ChilloutVR says of none.
    fn longest_note(&self) -> Option<usize> {
        None
    }

    fn noted(&self, note: &str) -> String {
        let words: Vec<&str> = note.split_whitespace().collect();
        words.join(" ")
    }

    fn write_note(&self, by: &Caller, person_id: &str, note: &str) -> Result<(), Problem> {
        let id = guid(person_id).ok_or(Problem::Refused)?;
        let path = format!("{USERS}/{}{NOTE}", encoded(&id).as_str());
        let question = Question::post(path).body(&json!({ "note": lines(note) }))?;
        change(&self.connection, by, question.paced(Pace::Note))
    }
}

/// What a profile says that the user noted.
pub fn note(user: &Value) -> Option<String> {
    match user.get("note")? {
        Value::Null => Some(String::new()),
        Value::String(note) => Some(lines(note)),
        Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_) => None,
    }
}

/// With the same line ends everywhere.
fn lines(note: &str) -> String {
    let note = note.replace("\r\n", "\n").replace('\r', "\n");
    note.trim().to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        chilloutvr::samples::{ROBIN, answer, mica},
        pretend::Pretend,
    };

    #[test]
    fn a_note_is_written_once_and_keeps_its_lines() {
        let platform = Pretend::answering([answer(&json!(null))]);
        let chilloutvr = ChilloutVr::for_test(&platform.address);
        let shouted = ROBIN.to_uppercase();
        let written = chilloutvr.write_note(&mica(), &shouted, "Builds boats.\r\nAsk first. ");
        assert_eq!(written, Ok(()));
        let asked = platform.asked();
        assert_eq!(asked.len(), 1);
        assert_eq!(asked[0].line, format!("POST /users/{ROBIN}/note HTTP/1.1"));
        let body = json!({ "note": "Builds boats.\nAsk first." });
        assert_eq!(asked[0].body, body);
        let nobody = chilloutvr.write_note(&mica(), "../self", "Hi");
        assert_eq!(nobody, Err(Problem::Refused));
    }

    #[test]
    fn a_profile_says_the_note_or_that_there_is_none() {
        assert_eq!(note(&json!({ "note": " A\r\nB " })), Some("A\nB".into()));
        assert_eq!(note(&json!({ "note": null })), Some(String::new()));
        assert_eq!(note(&json!({ "note": ["A"] })), None);
        assert_eq!(note(&json!({})), None);
        let chilloutvr = ChilloutVr::new();
        assert_eq!(chilloutvr.noted("A\n\nB  C "), chilloutvr.noted("A B C"));
    }
}
