use serde::de::DeserializeOwned;

use self::account::{copy, is_user_id};
use crate::{
    account::Problem,
    caller::Caller,
    connection::{Answer, Question, encoded},
    gate::Pace,
};

mod account;
mod belongings;
mod elsewhere;
mod favorites;
mod fields;
mod friends;
mod location;
mod log;
mod me;
mod news;
mod notes;
mod people;
mod person;
mod play;
mod presence;
mod rooms;
pub mod wire;
mod worlds;

pub use account::VrChat;
pub use location::{Location, parse_location};
pub use presence::parse_status;

impl VrChat {
    /// Asks as whoever is signed in.
    fn ask(&self, by: &Caller, question: Question) -> Result<Answer, Problem> {
        let question = question.header("Cookie", copy(&by.session.key));
        self.connection.ask(by, &question)
    }

    /// Reads one thing. A world that is gone or a room that closed says nothing
    /// about how VRChat is doing.
    #[track_caller]
    fn read<T: DeserializeOwned>(&self, by: &Caller, path: String) -> Result<T, Problem> {
        self.ask(by, Question::get(path).optional())?.read()
    }

    /// The same for a world, a list of worlds or a room, which have a limit of their
    /// own.
    #[track_caller]
    fn look<T: DeserializeOwned>(
        &self,
        by: &Caller,
        path: String,
        pace: Pace,
    ) -> Result<T, Problem> {
        let question = Question::get(path).optional();
        self.ask(by, question.paced(pace))?.read()
    }

    /// Changes something, once. Only that it worked is of interest.
    fn change(&self, by: &Caller, question: Question) -> Result<(), Problem> {
        self.ask(by, question.optional()).map(drop)
    }
}

/// Where VRChat keeps something of whoever asks, below `place`.
fn own_path(by: &Caller, place: &str) -> Result<String, Problem> {
    let me = &by.session.account.id;
    let path = || format!("{place}/{}", encoded(me).as_str());
    is_user_id(me).then(path).ok_or(Problem::Refused)
}

/// VRChat, played by a pretend platform on this computer.
#[cfg(test)]
fn at(platform: &crate::pretend::Pretend) -> VrChat {
    VrChat::over(crate::connection::Connection::for_test(
        &platform.address,
        &[],
    ))
}
