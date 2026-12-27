//! Made-up people, places and answers for the tests.

use serde_json::{Value, json};

use crate::{
    caller::Caller,
    pretend::{Reply, caller, reply},
};

pub const ME: &str = "abcdef00-0000-4000-8000-000000000001";
pub const ROBIN: &str = "abcdef00-0000-4000-8000-000000000002";
pub const SAM: &str = "abcdef00-0000-4000-8000-000000000003";
pub const HARBOR: &str = "abcdef00-0000-4000-8000-00000000000a";
pub const CAFE: &str = "abcdef00-0000-4000-8000-00000000000b";
pub const INSTANCE: &str = "i+0123456789abcdef-012345-abcdef-01234567";
pub const OTHER_INSTANCE: &str = "i+0123456789abcdef-012345-abcdef-0123456a";
/// The first one as it looks in an address.
pub const INSTANCE_IN_PATH: &str = "i%2B0123456789abcdef-012345-abcdef-01234567";

/// Mica, who is signed in with an id like ChilloutVR's.
pub fn mica() -> Caller {
    let mut by = caller();
    by.session.account.id = ME.into();
    by
}

/// An answer that worked, wrapped as all of them are.
pub fn answer(data: &Value) -> Reply {
    reply(200, &json!({ "message": null, "data": data }).to_string())
}
