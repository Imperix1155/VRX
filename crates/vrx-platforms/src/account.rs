//! What signing in means on every platform.

use vrx_core::Secret;

/// Whose account it is. The default is nobody's yet: the platform still has to
/// say.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Account {
    /// The platform's own id. It never changes, while the name can.
    pub id: String,
    pub name: String,
}

/// Someone who is signed in. It is made from an answer of the platform and never
/// changes, so work that began with an old one cannot touch a new one.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Session {
    pub account: Account,
    /// What the platform wants to see instead of the password. Only its own
    /// adapter knows what is in it.
    pub key: Secret,
}

/// Where the code the platform asks for comes from.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CodeFrom {
    /// An authenticator app.
    App,
    Email,
}

/// A sign-in that waits for a code.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Waiting {
    pub code_from: CodeFrom,
    pub key: Secret,
}

/// What signing in led to.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Step {
    SignedIn(Session),
    NeedsCode(Waiting),
}

/// Why it did not work. Each asks something else of the user.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Problem {
    /// The name or the password is wrong. The platforms do not say which.
    WrongDetails,
    WrongCode,
    /// The saved sign-in does not work anymore.
    Ended,
    /// The platform asked VRX to wait, or VRX still does.
    TooManyRequests,
    /// The platform did not answer.
    Offline,
    /// The platform answered that it is broken.
    ServiceDown,
    /// The platform said something VRX does not know.
    Unexpected,
    /// The platform does not have this, or keeps it from the user.
    Refused,
    /// Nobody waits for the answer anymore, so nothing was asked.
    Stopped,
    /// A change went out, and no answer says whether it happened. It is not sent again
    /// before somebody looked.
    Unsure,
}

impl Problem {
    /// Whether it may be gone in a minute without the user doing anything.
    pub fn passes(self) -> bool {
        match self {
            Self::TooManyRequests | Self::Offline | Self::ServiceDown => true,
            Self::WrongDetails
            | Self::WrongCode
            | Self::Ended
            | Self::Unexpected
            | Self::Refused
            | Self::Stopped
            | Self::Unsure => false,
        }
    }
}

/// Whether something that was typed can be sent. Control characters could change
/// what the request says.
pub(crate) fn can_be_sent(typed: &str) -> bool {
    !typed.trim().is_empty() && !typed.chars().any(|letter| letter.is_ascii_control())
}

/// Whether a value from a platform can go into a request's headers.
pub(crate) fn fits_a_header(value: &str) -> bool {
    !value.is_empty() && value.bytes().all(|byte| (b' '..=b'~').contains(&byte))
}

/// Whether `id` is written like `0f0f0f0f-1111-2222-3333-444455556666`.
pub(crate) fn is_uuid(id: &str) -> bool {
    let lengths = id.split('-').map(str::len);
    let digits = id.bytes().filter(|byte| *byte != b'-');
    lengths.eq([8, 4, 4, 4, 12]) && digits.into_iter().all(|byte| byte.is_ascii_hexdigit())
}
