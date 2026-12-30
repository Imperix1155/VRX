//! What the history file looks like inside, and how an older one becomes a new one.

use rusqlite::{Connection, Error, Transaction, ffi};

/// Every table that a copy of the history brings along. All of them are strict, so a
/// file from elsewhere cannot put words where a number belongs.
pub const TABLES: [&str; 8] = [
    "events",
    "friends",
    "names",
    "worlds",
    "stays",
    "met",
    "logs",
    "forgotten",
];

/// What friends did, and which worlds VRX knows.
const EVENTS_AND_WORLDS: &str = "
    CREATE TABLE events (
        id INTEGER PRIMARY KEY,
        platform TEXT NOT NULL,
        account TEXT NOT NULL,
        friend TEXT NOT NULL,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        world TEXT,
        before TEXT,
        at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX events_of_account ON events (platform, account, id);
    CREATE INDEX events_of_friend ON events (platform, account, friend, id);
    CREATE TABLE worlds (
        platform TEXT NOT NULL,
        id TEXT NOT NULL,
        name TEXT NOT NULL,
        picture TEXT,
        at INTEGER NOT NULL,
        PRIMARY KEY (platform, id)
    ) STRICT, WITHOUT ROWID;
";

/// Who the friends are. `since` is when they became one, if anybody saw it, and
/// `first_seen` when VRX first had them on a list.
const FRIENDS: &str = "
    CREATE TABLE friends (
        platform TEXT NOT NULL,
        account TEXT NOT NULL,
        id TEXT NOT NULL,
        name TEXT NOT NULL,
        missed INTEGER NOT NULL,
        since INTEGER,
        first_seen INTEGER NOT NULL,
        PRIMARY KEY (platform, account, id)
    ) STRICT, WITHOUT ROWID;
";

/// The names friends had, the rooms the user was in and who was there.
///
/// `gone` is empty when nobody saw the end. Then `is_here` says whether the user still
/// is there, as far as VRX can tell, and `last` when something last happened. A stay
/// has the game's log and the place in it where it begins, or what else tells it from
/// all others.
///
/// `logs` says how far each file is saved, and the time on its first line as VRX first
/// read it. `forgotten` says until when the user deleted rooms, so reading a log again
/// changes nothing and brings nothing back.
///
/// `extra` has what the clock said, and takes the settings along in a copy of the file.
const ROOMS: &str = "
    CREATE TABLE names (
        platform TEXT NOT NULL,
        account TEXT NOT NULL,
        friend TEXT NOT NULL,
        name TEXT NOT NULL,
        until INTEGER NOT NULL,
        PRIMARY KEY (platform, account, friend, name, until)
    ) STRICT, WITHOUT ROWID;
    CREATE TABLE stays (
        id INTEGER PRIMARY KEY,
        platform TEXT NOT NULL,
        account TEXT NOT NULL,
        room TEXT NOT NULL,
        world TEXT,
        came INTEGER NOT NULL,
        gone INTEGER,
        last INTEGER NOT NULL,
        is_here INTEGER NOT NULL,
        log TEXT,
        line INTEGER,
        UNIQUE (platform, account, log, line)
    ) STRICT;
    CREATE INDEX stays_of_account ON stays (platform, account, came);
    CREATE INDEX stays_going_on ON stays (platform, account) WHERE is_here;
    CREATE TABLE met (
        stay INTEGER NOT NULL,
        platform TEXT NOT NULL,
        account TEXT NOT NULL,
        person TEXT NOT NULL,
        name TEXT NOT NULL,
        came INTEGER NOT NULL,
        gone INTEGER,
        PRIMARY KEY (stay, person, came)
    ) STRICT, WITHOUT ROWID;
    CREATE INDEX met_of_person ON met (platform, account, person);
    CREATE TABLE logs (
        platform TEXT NOT NULL,
        account TEXT NOT NULL,
        file TEXT NOT NULL,
        began INTEGER NOT NULL,
        until INTEGER NOT NULL,
        PRIMARY KEY (platform, account, file)
    ) STRICT, WITHOUT ROWID;
    CREATE TABLE forgotten (
        platform TEXT NOT NULL,
        account TEXT NOT NULL,
        at INTEGER NOT NULL,
        PRIMARY KEY (platform, account)
    ) STRICT, WITHOUT ROWID;
    CREATE TABLE extra (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT, WITHOUT ROWID;
";

/// The first version had only what friends did, worlds, and friends without the time.
const SET_THE_FIRST_ASIDE: &str = "
    DROP INDEX events_of_account;
    DROP INDEX events_of_friend;
    ALTER TABLE events RENAME TO first_events;
    ALTER TABLE worlds RENAME TO first_worlds;
    ALTER TABLE friends RENAME TO first_friends;
";
const FROM_THE_FIRST: &str = "
    INSERT INTO events SELECT * FROM first_events;
    INSERT INTO worlds SELECT * FROM first_worlds;
    INSERT INTO friends
        SELECT platform, account, id, name, missed,
               (SELECT MAX(at) FROM events
                WHERE kind = 'added' AND events.platform = first.platform
                  AND events.account = first.account AND friend = first.id),
               unixepoch()
        FROM first_friends AS first;
    INSERT OR IGNORE INTO names
        SELECT platform, account, friend, before, at FROM events
        WHERE kind = 'renamed' AND before IS NOT NULL;
    DROP TABLE first_events;
    DROP TABLE first_worlds;
    DROP TABLE first_friends;
";

/// Goes up when the tables change.
pub const VERSION: u32 = 2;
/// Says in the file that it is a history of VRX.
pub const OURS: i32 = i32::from_be_bytes(*b"VRXh");

pub fn version(connection: &Connection) -> rusqlite::Result<u32> {
    connection.pragma_query_value(None, "user_version", |row| row.get(0))
}

/// Which version a file has, before anything in it changes. One that is not VRX's is as
/// good as none, and says so.
pub fn look(connection: &Connection) -> rusqlite::Result<u32> {
    let version = version(connection)?;
    let id: i32 = connection.pragma_query_value(None, "application_id", |row| row.get(0))?;
    let tables =
        "SELECT COUNT(*), COUNT(CASE WHEN name IN ('events', 'friends', 'worlds') THEN 1 END)
         FROM sqlite_master WHERE type = 'table'";
    let (tables, first_ones): (u32, u32) =
        connection.query_row(tables, [], |row| Ok((row.get(0)?, row.get(1)?)))?;
    let is_ours = match version {
        // Nothing is in it yet.
        0 => id == 0 && tables == 0,
        // It did not sign its files.
        1 => id == 0 && first_ones == 3,
        _ => id == OURS,
    };
    if !is_ours {
        let nothing = ffi::Error::new(ffi::SQLITE_NOTADB);
        return Err(Error::SqliteFailure(nothing, None));
    }
    // A newer VRX made it. Writing to it could break it for that one.
    if version > VERSION {
        return Err(Error::InvalidQuery);
    }
    Ok(version)
}

/// Makes the tables, or brings older ones up to date. All of it or nothing, even
/// when VRX is cut off right here.
pub fn bring_up_to_date(connection: &mut Connection) -> rusqlite::Result<()> {
    let version = look(connection)?;
    if version == VERSION {
        return Ok(());
    }
    let all = connection.transaction()?;
    if version == 1 {
        all.execute_batch(SET_THE_FIRST_ASIDE)?;
    }
    for part in [EVENTS_AND_WORLDS, FRIENDS, ROOMS] {
        all.execute_batch(part)?;
    }
    if version == 1 {
        all.execute_batch(FROM_THE_FIRST)?;
    }
    sign(&all)?;
    all.commit()
}

fn sign(all: &Transaction<'_>) -> rusqlite::Result<()> {
    all.pragma_update(None, "application_id", OURS)?;
    all.pragma_update(None, "user_version", VERSION)
}

/// Everything a file is made of, for telling whether two have the same tables and
/// nothing else in them. Of one that has much more than VRX makes, not all.
pub fn made_of(connection: &Connection) -> rusqlite::Result<Vec<(String, String, String)>> {
    let mut found = connection.prepare(
        "SELECT type, name, sql FROM sqlite_master
         WHERE name NOT LIKE 'sqlite!_%' ESCAPE '!' ORDER BY type, name LIMIT 100",
    )?;
    let found = found.query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?;
    found.collect()
}

/// The columns with words in them.
pub fn with_words(connection: &Connection, table: &str) -> rusqlite::Result<Vec<String>> {
    let mut found =
        connection.prepare("SELECT name FROM pragma_table_info(?1) WHERE type = 'TEXT'")?;
    let found = found.query_map([table], |row| row.get(0))?;
    found.collect()
}

#[cfg(test)]
mod tests {
    use sha2::{Digest, Sha256};

    use super::*;

    /// What the first version made.
    const FIRST: &str = "
        CREATE TABLE events (
            id INTEGER PRIMARY KEY,
            platform TEXT NOT NULL,
            account TEXT NOT NULL,
            friend TEXT NOT NULL,
            name TEXT NOT NULL,
            kind TEXT NOT NULL,
            world TEXT,
            before TEXT,
            at INTEGER NOT NULL
        );
        CREATE INDEX events_of_account ON events (platform, account, id);
        CREATE INDEX events_of_friend ON events (platform, account, friend, id);
        CREATE TABLE worlds (
            platform TEXT NOT NULL,
            id TEXT NOT NULL,
            name TEXT NOT NULL,
            picture TEXT,
            at INTEGER NOT NULL,
            PRIMARY KEY (platform, id)
        ) WITHOUT ROWID;
        CREATE TABLE friends (
            platform TEXT NOT NULL,
            account TEXT NOT NULL,
            id TEXT NOT NULL,
            name TEXT NOT NULL,
            missed INTEGER NOT NULL,
            PRIMARY KEY (platform, account, id)
        ) WITHOUT ROWID;
        INSERT INTO friends VALUES ('P', 'me', 'mica', 'Mica', 1), ('P', 'me', 'iris', 'Iris', 0);
        INSERT INTO events VALUES
            (1, 'P', 'me', 'mica', 'Mica', 'added', NULL, NULL, 70),
            (2, 'P', 'me', 'mica', 'Mica', 'renamed', NULL, 'Mika', 80);
        PRAGMA user_version = 1;
    ";

    #[test]
    fn an_older_file_becomes_a_new_one() {
        let mut old = Connection::open_in_memory().unwrap();
        old.execute_batch(FIRST).unwrap();
        bring_up_to_date(&mut old).unwrap();
        let mut new = Connection::open_in_memory().unwrap();
        bring_up_to_date(&mut new).unwrap();
        assert_eq!(made_of(&old).unwrap(), made_of(&new).unwrap());
        assert_eq!(version(&old).unwrap(), VERSION);
        let friends = "SELECT GROUP_CONCAT(name || missed || COALESCE(since, '-')) FROM friends";
        let friends: String = old.query_row(friends, [], |row| row.get(0)).unwrap();
        assert_eq!(friends, "Iris0-,Mica170");
        let names = "SELECT name || until FROM names";
        let names: String = old.query_row(names, [], |row| row.get(0)).unwrap();
        assert_eq!(names, "Mika80");
        // A second time changes nothing.
        bring_up_to_date(&mut old).unwrap();
    }

    #[test]
    fn a_file_that_is_not_this_vrxs_stays_as_it_is() {
        let version = |version: u32| format!("PRAGMA user_version = {version}");
        let theirs = "CREATE TABLE theirs (it TEXT)";
        let ours = format!("PRAGMA application_id = {OURS}");
        for (sql, is_newer) in [
            (theirs.to_owned(), false),
            (format!("{theirs}; {}", version(1)), false),
            (format!("{theirs}; {}", version(VERSION)), false),
            (format!("{theirs}; {}", version(VERSION + 1)), false),
            (format!("{ours}; {}", version(VERSION + 1)), true),
        ] {
            let mut file = Connection::open_in_memory().unwrap();
            file.execute_batch(&sql).unwrap();
            let before = made_of(&file).unwrap();
            let why = bring_up_to_date(&mut file).unwrap_err();
            assert_eq!(why == Error::InvalidQuery, is_newer, "{sql}");
            assert_eq!(super::super::damaged::is_damaged(&why), !is_newer, "{sql}");
            assert_eq!(made_of(&file).unwrap(), before);
        }
    }

    /// The start of a hash of what the tables of each version are made of, letter by letter:
    /// a backup whose tables are written another way is none.
    const SHAPES: [(u32, u64); 1] = [(2, 15_016_953_085_702_606_197)];

    #[test]
    fn other_tables_have_another_version() {
        let mut new = Connection::open_in_memory().unwrap();
        bring_up_to_date(&mut new).unwrap();
        let shape = Sha256::digest(format!("{:?}", made_of(&new).unwrap()));
        let shape = shape.iter().take(8);
        let shape = shape.fold(0, |all, byte| all << 8 | u64::from(*byte));
        assert_eq!(
            SHAPES.last(),
            Some(&(VERSION, shape)),
            "Files and backups that people have look like the old one. So raise VERSION, bring \
             older ones up to date, and add a line to SHAPES."
        );
    }
}
