use serde_json::{Value, json};

use super::{VrChat, people::somebody_else, wire::NOTES};
use crate::{account::Problem, adapter::Notes, caller::Caller, connection::Question, gate::Pace};

/// The most letters VRCX sends, too.
const LONGEST: usize = 256;

/// VRChat puts letters that look the same in the place of these. VRCX has the same
/// list.
const LOOK_ALIKES: [(char, char); 27] = [
    ('＠', '@'),
    ('＃', '#'),
    ('＄', '$'),
    ('％', '%'),
    ('＆', '&'),
    ('＝', '='),
    ('＋', '+'),
    ('⁄', '/'),
    ('＼', '\\'),
    ('\u{37e}', ';'),
    ('˸', ':'),
    ('‚', ','),
    ('？', '?'),
    ('ǃ', '!'),
    ('＂', '"'),
    ('≺', '<'),
    ('≻', '>'),
    ('․', '.'),
    ('＾', '^'),
    ('｛', '{'),
    ('｝', '}'),
    ('［', '['),
    ('］', ']'),
    ('（', '('),
    ('）', ')'),
    ('｜', '|'),
    ('∗', '*'),
];

impl Notes for VrChat {
    fn longest_note(&self) -> Option<usize> {
        Some(LONGEST)
    }

    fn noted(&self, note: &str) -> String {
        readable(note)
    }

    /// A note is one line. With single spaces it is as long as [`Notes::noted`] has it.
    fn write_note(&self, by: &Caller, person_id: &str, note: &str) -> Result<(), Problem> {
        let id = somebody_else(by, person_id)?;
        let words: Vec<&str> = note.split_whitespace().collect();
        let body = json!({ "targetUserId": id, "note": words.join(" ") });
        self.change(by, Question::post(NOTES).body(&body)?.paced(Pace::Note))
    }
}

/// What a profile says that the user noted.
pub fn note(user: &Value) -> Option<String> {
    match user.get("note")? {
        Value::Null => Some(String::new()),
        Value::String(note) => Some(readable(note)),
        Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_) => None,
    }
}

/// One line with single spaces, and with the letters as somebody typed them.
fn readable(note: &str) -> String {
    let typed = |letter: char| {
        let mut all = LOOK_ALIKES.iter();
        let found = all.find(|(looks_alike, _)| *looks_alike == letter);
        found.map_or(letter, |(_, typed)| *typed)
    };
    let note: String = note.chars().map(typed).collect();
    let words: Vec<&str> = note.split_whitespace().collect();
    words.join(" ")
}

#[cfg(test)]
mod tests {
    use super::{super::at, *};
    use crate::{
        adapter::Friends,
        pretend::{Pretend, caller, reply},
    };

    const NOVA: &str = "usr_00000000-0000-4000-8000-000000000002";

    #[test]
    fn a_note_is_written_once_and_in_one_line() {
        let platform = Pretend::answering([reply(200, "{}"), reply(429, "{}")]);
        let vrchat = at(&platform);
        let written =
            vrchat.write_note(&caller(), NOVA, " Met at the pier.\r\n\r\nLikes boats? \n");
        assert_eq!(written, Ok(()));
        let taken_away = vrchat.write_note(&caller(), NOVA, "");
        assert_eq!(taken_away, Err(Problem::TooManyRequests));
        let asked = platform.asked();
        assert_eq!(asked.len(), 2);
        assert_eq!(asked[0].line, "POST /userNotes HTTP/1.1");
        let body = |note: &str| json!({ "targetUserId": NOVA, "note": note });
        assert_eq!(asked[0].body, body("Met at the pier. Likes boats?"));
        assert_eq!(asked[1].body, body(""));
    }

    #[test]
    fn nobody_notes_anything_about_themselves_or_nobody() {
        let platform = Pretend::answering([]);
        let me = caller();
        for id in ["", "../user", &me.session.account.id] {
            let written = at(&platform).write_note(&me, id, "Hi");
            assert_eq!(written, Err(Problem::Refused), "{id}");
        }
        assert!(platform.asked().is_empty());
    }

    #[test]
    fn two_notes_are_the_same_however_vrchat_writes_them() {
        let vrchat = VrChat::new();
        let sent = "Likes boats?  (blue)\nSee: a/b.";
        let back = "Likes boats？ （blue） See˸ a⁄b․";
        assert_eq!(vrchat.noted(sent), vrchat.noted(back));
        assert_eq!(vrchat.noted(back), "Likes boats? (blue) See: a/b.");
        assert_ne!(vrchat.noted(sent), vrchat.noted("Likes boats"));
    }

    #[test]
    fn a_profile_says_the_note_or_that_there_is_none() {
        let says = |note: Value| {
            let user = json!({ "id": NOVA, "note": note });
            let platform = Pretend::answering([reply(200, &user.to_string())]);
            at(&platform).profile(&caller(), NOVA).unwrap().note
        };
        assert_eq!(says(json!("Boats？")), Some("Boats?".into()));
        assert_eq!(says(json!("")), Some(String::new()));
        assert_eq!(says(json!(null)), Some(String::new()));
        assert_eq!(says(json!(4)), None);
        assert_eq!(note(&json!({ "id": NOVA })), None);
    }
}
