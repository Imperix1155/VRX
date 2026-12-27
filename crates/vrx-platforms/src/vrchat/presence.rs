use vrx_core::UserStatus;

use super::wire::status;

/// A friend's `status` field. `None` when it is missing or "offline".
pub fn parse_status(raw: Option<&str>) -> Option<UserStatus> {
    match raw?.to_lowercase().as_str() {
        status::JOIN_ME => Some(UserStatus::JoinMe),
        status::ASK_ME => Some(UserStatus::AskMe),
        status::BUSY => Some(UserStatus::Busy),
        status::ACTIVE => Some(UserStatus::Online),
        status::OFFLINE => None,
        _ => Some(UserStatus::Other),
    }
}
