use serde::Deserialize;
use serde_json::Value;
use zeroize::Zeroizing;

use crate::{
    account::Problem,
    caller::Caller,
    connection::{Connection, Question},
};

/// Every answer comes wrapped. The message beside `data` is for the game.
#[derive(Deserialize)]
struct Envelope {
    data: Value,
}

/// What says who asks. It goes with everything but signing in.
pub fn sign_in_headers(by: &Caller) -> [(&'static str, Zeroizing<String>); 2] {
    let copy = |text: &str| Zeroizing::new(text.to_owned());
    [
        ("Username", copy(&by.session.account.name)),
        ("AccessKey", copy(by.session.key.reveal())),
    ]
}

pub fn signed(question: Question, by: &Caller) -> Question {
    let headers = sign_in_headers(by).into_iter();
    headers.fold(question, |question, (name, value)| {
        question.header(name, value)
    })
}

/// Changes something, once. Only that it worked is of interest.
pub fn change(at: &Connection, by: &Caller, question: Question) -> Result<(), Problem> {
    at.ask(by, &signed(question, by)).map(drop)
}

/// Asks something and unwraps the answer.
pub fn read(at: &Connection, by: &Caller, question: Question) -> Result<Value, Problem> {
    let answer = at.ask(by, &signed(question, by))?;
    Ok(answer.read::<Envelope>()?.data)
}
