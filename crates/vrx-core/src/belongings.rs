//! What an account has: avatars and groups.

use std::time::SystemTime;

use crate::Platform;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Avatar {
    pub platform: Platform,
    pub id: String,
    pub name: String,
    /// The address of its picture.
    pub picture: Option<String>,
    pub about: Option<String>,
    /// Whether anyone can wear it. `None` until the platform said so.
    pub public: Option<bool>,
    /// Who made it.
    pub creator: Option<String>,
    pub uploaded: Option<SystemTime>,
    pub updated: Option<SystemTime>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Group {
    pub platform: Platform,
    pub id: String,
    pub name: String,
    /// The short code others find it by, such as `ABCD.1234`.
    pub code: Option<String>,
    /// The addresses of its icon and of the wide picture behind its name.
    pub icon: Option<String>,
    pub picture: Option<String>,
    pub about: Option<String>,
    pub members: Option<u32>,
    /// The user owns it.
    pub owned: bool,
}
