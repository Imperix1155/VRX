//! The sign-in VRCX keeps: the cookies of its session, in the file with its history.

use std::{fs, path::Path, time::SystemTime};

use base64::{Engine, prelude::BASE64_STANDARD};
use rusqlite::{Connection, OpenFlags, config::DbConfig, limits::Limit};
use serde::Deserialize;
use vrx_core::Secret;
use zeroize::Zeroizing;

use super::wire::{
    cookie,
    vrcx::{COOKIES, DOMAINS, FILE, NAME},
};
use crate::{
    account::Session,
    connection::encoded,
    elsewhere::{Elsewhere, Folders, NotFound, session},
};

pub(super) const VRCX: Elsewhere = Elsewhere {
    name: NAME,
    or_else: None,
    has_to_be_closed: true,
    find,
};

/// All cookies together are not longer, in bytes.
const LONGEST: i32 = 256 * 1024;
/// What is written to these is not in the file yet.
const WAITING: [&str; 2] = ["-wal", "-journal"];

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct Cookie {
    name: String,
    value: Secret,
    domain: String,
}

/// Tells whether the file is still the same. `None` when VRCX is writing.
fn stamp(file: &Path) -> Result<(u64, Option<SystemTime>), NotFound> {
    let about = fs::symlink_metadata(file).ok();
    let about = about.filter(fs::Metadata::is_file);
    let about = about.ok_or(NotFound::Nothing)?;
    let is_waiting = WAITING.iter().any(|ending| {
        let mut name = file.as_os_str().to_owned();
        name.push(ending);
        fs::symlink_metadata(name).is_ok_and(|about| about.len() > 0)
    });
    if is_waiting {
        return Err(NotFound::IsOpen);
    }
    Ok((about.len(), about.modified().ok()))
}

fn find(folders: &Folders) -> Result<Session, NotFound> {
    let file = folders.apps.join(FILE);
    let before = stamp(&file)?;
    let cookies = cookies(&file);
    if stamp(&file)? != before {
        return Err(NotFound::IsOpen);
    }
    let cookies = cookies.ok_or(NotFound::Nothing)?;
    key(&cookies)
        .and_then(|key| session("", key))
        .ok_or(NotFound::Nothing)
}

/// Opens the file where it is, in a way that leaves no trace: nothing is locked, and no
/// other file comes to be beside it. So nobody may write to it meanwhile.
fn open(file: &Path) -> Option<Connection> {
    let steps = file.to_str()?.split(std::path::is_separator);
    let steps: Vec<_> = steps.map(|step| encoded(step).to_string()).collect();
    let path = steps.join("/");
    let path = format!("file:///{}?immutable=1", path.trim_start_matches('/'));
    let how = OpenFlags::SQLITE_OPEN_READ_ONLY
        | OpenFlags::SQLITE_OPEN_URI
        | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let source = Connection::open_with_flags(path, how).ok()?;
    source
        .set_db_config(DbConfig::SQLITE_DBCONFIG_TRUSTED_SCHEMA, false)
        .ok()?;
    source.set_limit(Limit::SQLITE_LIMIT_LENGTH, LONGEST).ok()?;
    Some(source)
}

fn cookies(file: &Path) -> Option<Vec<Cookie>> {
    let kept = open(file)?.query_one(COOKIES, [], |row| row.get::<_, String>(0));
    // The log takes only words that never change.
    let kept = match kept {
        Ok(kept) => Zeroizing::new(kept),
        Err(rusqlite::Error::QueryReturnedNoRows) => {
            log::warn!("VRCX keeps no sign-in");
            return None;
        }
        Err(_) => {
            log::warn!("The file of VRCX is damaged, or not built as VRX knows it");
            return None;
        }
    };
    let kept = BASE64_STANDARD.decode(kept.as_bytes()).map(Zeroizing::new);
    let cookies = kept
        .ok()
        .and_then(|kept| serde_json::from_slice(&kept).ok());
    if cookies.is_none() {
        log::warn!("The sign-in of VRCX is not written as VRX knows it");
    }
    cookies
}

/// What VRChat wants to see, made from what VRCX keeps.
fn key(cookies: &[Cookie]) -> Option<Secret> {
    let is_theirs = |cookie: &&Cookie| {
        let domain = cookie.domain.trim_start_matches('.');
        let mut domains = DOMAINS.iter();
        domains.any(|one| one.eq_ignore_ascii_case(domain))
    };
    let named = |name: &str| {
        let theirs = cookies.iter().filter(is_theirs);
        let mut found = theirs.filter(|cookie| cookie.name == name);
        (found.next(), found.next())
    };
    let written = |cookie: &Cookie| {
        let value = cookie.value.reveal();
        is_a_value(value).then(|| Zeroizing::new(format!("{}={value}", cookie.name)))
    };
    let (Some(first), None) = named(cookie::SESSION) else {
        return None;
    };
    let first = written(first)?;
    match named(cookie::SECOND_FACTOR) {
        (None, _) => Some(Secret::new(first.as_str())),
        (Some(second), None) => {
            let second = written(second)?;
            Some(Secret::new(format!("{}; {}", *first, *second)))
        }
        (Some(_), Some(_)) => None,
    }
}

/// Whether nothing in it would end the cookie.
fn is_a_value(text: &str) -> bool {
    let fits = |byte: u8| byte.is_ascii_graphic() && !b"\",;\\".contains(&byte);
    !text.is_empty() && text.bytes().all(fits)
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;
    use crate::elsewhere::tests::Empty;

    fn cookie(name: &str, value: &str, domain: &str) -> Value {
        json!({ "Name": name, "Value": value, "Domain": domain, "Path": "/", "Expired": false })
    }

    fn signed_in() -> Value {
        json!([
            cookie("auth", "authcookie_1", "api.vrchat.cloud"),
            cookie("twoFactorAuth", "second.1", ".vrchat.cloud"),
            cookie("auth", "somebody else's", "example.com"),
        ])
    }

    /// VRCX with these cookies. It is open as long as nobody lets go of this.
    fn vrcx(computer: &Empty, cookies: &Value) -> Connection {
        let file = computer.0.apps.join(FILE);
        computer.write(&file, "");
        let vrcx = Connection::open(&file).unwrap();
        vrcx.pragma_update(None, "journal_mode", "WAL").unwrap();
        vrcx.execute_batch("CREATE TABLE cookies (`key` TEXT PRIMARY KEY, `value` TEXT)")
            .unwrap();
        let kept = BASE64_STANDARD.encode(cookies.to_string());
        vrcx.execute("INSERT INTO cookies VALUES ('default', ?1)", [kept])
            .unwrap();
        vrcx
    }

    fn found(cookies: &Value) -> Result<String, NotFound> {
        let computer = Empty::new(&format!("vrcx-{:?}", std::thread::current().id()));
        vrcx(&computer, cookies).close().unwrap();
        let found = find(&computer.0);
        found.map(|session| session.key.reveal().to_owned())
    }

    #[test]
    fn it_finds_the_session_of_vrcx() {
        let key = "auth=authcookie_1; twoFactorAuth=second.1";
        assert_eq!(found(&signed_in()).as_deref(), Ok(key));
        let only_one = json!([cookie("auth", "authcookie_1", "vrchat.cloud")]);
        assert_eq!(found(&only_one).as_deref(), Ok("auth=authcookie_1"));
    }

    #[test]
    fn nothing_changes_in_the_folder_of_vrcx() {
        // A name that means something in an address. Windows does not take all of it.
        let name = if cfg!(windows) { "100% #1" } else { "100% #1?" };
        let computer = Empty::new(name);
        vrcx(&computer, &signed_in()).close().unwrap();
        let folder = computer.0.apps.join("VRCX");
        let files = || {
            let files = fs::read_dir(&folder).unwrap().map(Result::unwrap);
            let mut files: Vec<_> = files
                .map(|file| {
                    let about = file.metadata().unwrap();
                    (file.file_name(), about.len(), about.modified().unwrap())
                })
                .collect();
            files.sort();
            files
        };
        let before = files();
        assert_eq!(before.len(), 1);
        assert!(find(&computer.0).is_ok());
        assert_eq!(files(), before);
    }

    #[test]
    fn vrcx_has_to_be_closed() {
        let computer = Empty::new("vrcx-open");
        assert_eq!(find(&computer.0), Err(NotFound::Nothing));
        let open = vrcx(&computer, &signed_in());
        assert_eq!(find(&computer.0), Err(NotFound::IsOpen));
        open.close().unwrap();
        assert!(find(&computer.0).is_ok());
    }

    #[test]
    fn what_is_no_sign_in_is_left_alone() {
        for odd in [
            json!([]),
            json!({}),
            json!([cookie("auth", "authcookie_1", "vrchat.cloud.example.com")]),
            json!([cookie("auth", "", "vrchat.cloud")]),
            json!([cookie("auth", "a; b=c", "vrchat.cloud")]),
            json!([cookie("auth", "a\r\nb", "vrchat.cloud")]),
            json!([cookie("twoFactorAuth", "second.1", "vrchat.cloud")]),
            json!([
                cookie("auth", "one", "vrchat.cloud"),
                cookie("auth", "other", "api.vrchat.cloud"),
            ]),
        ] {
            assert_eq!(found(&odd), Err(NotFound::Nothing), "{odd}");
        }
        let computer = Empty::new("vrcx-odd");
        let file = computer.0.apps.join(FILE);
        computer.write(
            &file,
            "not a history, but long enough to look like one at first",
        );
        assert_eq!(find(&computer.0), Err(NotFound::Nothing));
    }
}
