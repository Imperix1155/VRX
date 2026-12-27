//! The sign-in that the game keeps to open without a password, and the ones CVRX keeps.

use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};

use serde::{Deserialize, de::DeserializeOwned};
use vrx_core::Secret;
use zeroize::Zeroizing;

use super::wire::{cvrx, sign_in_file as wire};
use crate::{
    account::{Session, fits_a_header},
    elsewhere::{Elsewhere, Folders, NotFound, read, session},
};

pub(super) const GAME: Elsewhere = Elsewhere {
    name: wire::NAME,
    or_else: Some(cvrx::NAME),
    has_to_be_closed: false,
    find,
};

/// No file is larger, in bytes.
const SIGN_IN_MOST: u64 = 128 * 1024;
const LIST_MOST: u64 = 1024 * 1024;
/// How much VRX looks at. With more than that, nothing says which one is the user's.
const LIBRARIES_MOST: usize = 16;
const FILES_MOST: usize = 512;
const SIGN_INS_MOST: usize = 32;

/// What both files of CVRX look like.
#[derive(Deserialize)]
struct Versioned<T> {
    #[serde(rename = "FileVersion")]
    version: u32,
    data: T,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Config {
    #[serde(rename = "ActiveUsername")]
    active: Option<String>,
    #[serde(rename = "CVRExecutable")]
    game: Option<PathBuf>,
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct Kept {
    username: String,
    access_key: Secret,
}

/// The game's own sign-in counts first. When there are several, the one that CVRX uses
/// is the user's.
fn find(folders: &Folders) -> Result<Session, NotFound> {
    let kept = folders.apps.join(cvrx::FOLDER);
    let config: Config = json(&kept.join(cvrx::CONFIG)).unwrap_or_default();
    let mut games = games(folders)?;
    games.extend(config.game.as_deref().and_then(folder_of));
    let mut of_game = Vec::new();
    for game in games {
        of_game.extend(sign_ins(&game.join(wire::DATA))?);
    }
    let of_cvrx: BTreeMap<String, Kept> = json(&kept.join(cvrx::KEYS)).unwrap_or_default();
    let of_cvrx = of_cvrx.into_values();
    let of_cvrx = of_cvrx.filter_map(|one| sign_in(&one.username, one.access_key));
    let of_cvrx = all(of_cvrx, SIGN_INS_MOST)?;

    let active = config.active.as_deref();
    let is_active = |one: &&Session| active.is_none_or(|name| one.account.name == name);
    only(of_game.iter())
        .or_else(|why| only(of_game.iter().filter(is_active)).map_err(|_| why))
        .or_else(|why| {
            let found = only(of_cvrx.iter().filter(is_active));
            found.map_err(|other| if why == NotFound::Several { why } else { other })
        })
}

/// All of them, or none when there are more than `most`: whoever VRX did not look at
/// could be the user.
fn all<T>(found: impl Iterator<Item = T>, most: usize) -> Result<Vec<T>, NotFound> {
    let all: Vec<T> = found.take(most + 1).collect();
    if all.len() > most {
        return Err(NotFound::Several);
    }
    Ok(all)
}

/// The one there is. The same one twice is one.
fn only<'a>(mut found: impl Iterator<Item = &'a Session>) -> Result<Session, NotFound> {
    let first = found.next().ok_or(NotFound::Nothing)?;
    let is_only = found.all(|other| other == first);
    is_only.then(|| first.clone()).ok_or(NotFound::Several)
}

fn json<T: DeserializeOwned>(file: &Path) -> Option<T> {
    let text = read(file, LIST_MOST)?;
    let kept: Versioned<T> = serde_json::from_str(&text).ok()?;
    (kept.version == cvrx::VERSION).then_some(kept.data)
}

/// Where the game itself is, from the place of its program.
fn folder_of(program: &Path) -> Option<PathBuf> {
    let name = program.file_stem()?.to_str()?;
    let is_it = name.eq_ignore_ascii_case(wire::PROGRAM) && is_on_this_computer(program);
    program.parent().filter(|_| is_it).map(Path::to_owned)
}

/// Another computer in the network could take forever to answer.
fn is_on_this_computer(path: &Path) -> bool {
    let goes_out = |text: &str| text.starts_with(r"\\") || text.starts_with("//");
    path.is_absolute() && !path.to_str().is_none_or(goes_out)
}

/// Where Steam may have put the game.
fn games(folders: &Folders) -> Result<Vec<PathBuf>, NotFound> {
    let steam = ["", ".local/share", ".steam"]
        .iter()
        .zip(["Steam", "Steam", "steam"]);
    let steam = steam.map(|(within, steam)| match *within {
        "" => folders.apps.join(steam),
        within => folders.home.join(within).join(steam),
    });
    let programs = folders.programs.iter().map(|all| all.join("Steam"));
    let mut games = Vec::new();
    for steam in steam.chain(programs) {
        let list = read(&steam.join(wire::LIBRARIES), LIST_MOST);
        let more = list.iter().flat_map(|list| libraries(list));
        let more = all(more, LIBRARIES_MOST)?;
        games.extend([steam].into_iter().chain(more));
    }
    let games = games.iter().map(|library| library.join(wire::GAME));
    Ok(games.collect())
}

/// The folders in Steam's own list, which has a line for each: `"path"  "D:\\Games"`.
fn libraries(list: &str) -> impl Iterator<Item = PathBuf> {
    let paths = list.lines().filter_map(|line| {
        let mut parts = line.trim().split('"');
        let is_path = parts.next() == Some("") && parts.next() == Some("path");
        let path = parts.nth(1).filter(|_| is_path)?;
        Some(PathBuf::from(path.replace(r"\\", r"\")))
    });
    paths.filter(|path| is_on_this_computer(path))
}

/// Every account the game keeps in its folder.
fn sign_ins(folder: &Path) -> Result<Vec<Session>, NotFound> {
    let files = fs::read_dir(folder).into_iter().flatten();
    let files = all(files, FILES_MOST)?.into_iter().filter_map(|file| {
        let file = file.ok()?;
        let name = file.file_name().to_str()?.to_ascii_lowercase();
        let is_one = name.starts_with(wire::BEGINS) && name.ends_with(wire::ENDS);
        is_one.then(|| file.path())
    });
    let texts = files.filter_map(|file| read(&file, SIGN_IN_MOST));
    all(texts.filter_map(|text| in_file(&text)), SIGN_INS_MOST)
}

/// Reads the plainest XML there is, as the game writes it. Anything else is no sign-in.
fn in_file(text: &str) -> Option<Session> {
    let text = text.trim_start_matches('\u{feff}').trim();
    let ends = format!("</{}>", wire::ROOT);
    let is_plain = !text.contains("<!") && text.ends_with(&ends);
    let has_root = text.matches(&format!("<{}", wire::ROOT)).count() == 1;
    if !is_plain || !has_root {
        return None;
    }
    let name = inside(text, wire::USERNAME)?;
    sign_in(&name, Secret::new(inside(text, wire::KEY)?.as_str()))
}

/// What is between the only two tags with this name.
fn inside(text: &str, tag: &str) -> Option<Zeroizing<String>> {
    let (_, rest) = text.split_once(&format!("<{tag}>"))?;
    let (value, rest) = rest.split_once(&format!("</{tag}>"))?;
    let is_only = !rest.contains(&format!("<{tag}"));
    let value = value.trim();
    // Neither a name nor a key has a letter that XML writes in another way.
    (is_only && !value.contains(['<', '&'])).then(|| Zeroizing::new(value.to_owned()))
}

fn sign_in(name: &str, key: Secret) -> Option<Session> {
    session(name, key).filter(|_| fits_a_header(name))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::elsewhere::tests::Empty;

    fn written(name: &str, key: &str) -> String {
        format!(
            "\u{feff}<?xml version=\"1.0\" encoding=\"utf-8\"?>\r\n\
             <LoginProfile xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\">\r\n  \
             <Username>{name}</Username>\r\n  <AccessKey>{key}</AccessKey>\r\n</LoginProfile>"
        )
    }

    fn found(computer: &Empty) -> Result<(String, String), NotFound> {
        find(&computer.0).map(|it| (it.account.name, it.key.reveal().to_owned()))
    }

    fn is(name: &str, key: &str) -> Result<(String, String), NotFound> {
        Ok((name.into(), key.into()))
    }

    /// The game keeps this sign-in, in a library of Steam's.
    fn play(computer: &Empty, library: &Path, file: &str, name: &str, key: &str) {
        let folder = library.join(wire::GAME).join(wire::DATA);
        computer.write(&folder.join(file), &written(name, key));
    }

    fn use_cvrx(computer: &Empty, active: Option<&str>, all: &[(&str, &str)]) {
        let folder = computer.0.apps.join(cvrx::FOLDER);
        let config = json!({ "FileVersion": 1, "data": {
            "ActiveUsername": active,
            "CVRExecutable": computer.0.home.join("Games/ChilloutVR.exe"),
        } });
        computer.write(&folder.join(cvrx::CONFIG), &config.to_string());
        let all = all.iter().map(|(name, key)| {
            let kept = json!({ "Username": name, "AccessKey": key, "ImageUrl": null });
            ((*name).to_owned(), kept)
        });
        let all: BTreeMap<_, _> = all.collect();
        let keys = json!({ "FileVersion": 1, "data": all });
        computer.write(&folder.join(cvrx::KEYS), &keys.to_string());
    }

    #[test]
    fn the_games_own_sign_in_counts_first() {
        let computer = Empty::new("game");
        assert_eq!(found(&computer), Err(NotFound::Nothing));
        use_cvrx(&computer, Some("Mica"), &[("Mica", "key-0")]);
        assert_eq!(found(&computer), is("Mica", "key-0"));
        let steam = computer.0.programs[0].join("Steam");
        play(&computer, &steam, "autologin.profile", "Mica", "key-1");
        assert_eq!(found(&computer), is("Mica", "key-1"));
    }

    #[test]
    fn it_looks_in_every_library_and_where_cvrx_says() {
        for steam in [
            "apps/Steam",
            "home/.local/share/Steam",
            "home/.steam/steam",
            "programs/Steam",
        ] {
            let computer = Empty::new("libraries");
            let all = computer.0.apps.parent().unwrap().to_owned();
            let library = all.join("more games");
            let list = format!(
                "\"libraryfolders\"\n{{\n\t\"0\"\n\t{{\n\t\t\"path\"\t\t\"{}\"\n\
                 \t\t\"label\"\t\t\"\"\n\t}}\n}}\n",
                library.to_str().unwrap().replace('\\', r"\\")
            );
            computer.write(&all.join(steam).join(wire::LIBRARIES), &list);
            play(
                &computer,
                &library,
                "AutoLogin-mica.profile",
                "Mica",
                "key-1",
            );
            assert_eq!(found(&computer), is("Mica", "key-1"), "{steam}");
        }
        let computer = Empty::new("cvrx-game");
        use_cvrx(&computer, None, &[]);
        let game = computer.0.home.join("Games").join(wire::DATA);
        computer.write(&game.join("autologin.profile"), &written("Mica", "key-1"));
        assert_eq!(found(&computer), is("Mica", "key-1"));
    }

    #[test]
    fn of_several_the_one_cvrx_uses_is_the_users() {
        let computer = Empty::new("several");
        let steam = computer.0.apps.join("Steam");
        play(&computer, &steam, "autologin.profile", "Mica", "key-1");
        play(&computer, &steam, "autologin-2.profile", "Mica", "key-1");
        assert_eq!(found(&computer), is("Mica", "key-1"), "the same one twice");
        play(&computer, &steam, "autologin-3.profile", "Iris", "key-2");
        assert_eq!(found(&computer), Err(NotFound::Several));
        use_cvrx(
            &computer,
            Some("Iris"),
            &[("Mica", "key-3"), ("Iris", "key-4")],
        );
        assert_eq!(found(&computer), is("Iris", "key-2"));
        // The game does not know the one of CVRX.
        use_cvrx(&computer, Some("Rin"), &[("Rin", "key-5")]);
        assert_eq!(found(&computer), is("Rin", "key-5"));
        use_cvrx(&computer, Some("Rin"), &[]);
        assert_eq!(found(&computer), Err(NotFound::Several));
    }

    #[test]
    fn among_too_many_nobody_is_the_user() {
        let computer = Empty::new("too-many");
        let steam = computer.0.apps.join("Steam");
        for number in 0..SIGN_INS_MOST {
            let file = format!("autologin-{number}.profile");
            play(&computer, &steam, &file, "Mica", "key-1");
        }
        assert_eq!(found(&computer), is("Mica", "key-1"));
        play(&computer, &steam, "autologin.profile", "Mica", "key-1");
        assert_eq!(found(&computer), Err(NotFound::Several));
    }

    #[test]
    fn what_is_no_sign_in_is_left_alone() {
        let whole = written("Mica", "key-1");
        assert!(in_file(&whole).is_some());
        for odd in [
            String::new(),
            "<LoginProfile></LoginProfile>".to_owned(),
            whole.replace("</LoginProfile>", ""),
            whole.replace("LoginProfile", "Other"),
            whole.replace("<AccessKey>", "<AccessKey><AccessKey>"),
            whole.replace("</Username>", "</Username><Username>Iris</Username>"),
            whole.replace("<Username>", "<!-- --><Username>"),
            written("", "key-1"),
            written("Mica", ""),
            written("Mica", "a\r\nb"),
            written("Mica", "&#13;"),
            written("ミカ", "key-1"),
        ] {
            assert_eq!(in_file(&odd), None, "{odd}");
        }
        let computer = Empty::new("cvrx-odd");
        let folder = computer.0.apps.join(cvrx::FOLDER);
        let newer = r#"{"FileVersion":2,"data":{"Mica":{"Username":"Mica","AccessKey":"key"}}}"#;
        for odd in ["", "{}", "[]", newer] {
            computer.write(&folder.join(cvrx::KEYS), odd);
            assert_eq!(found(&computer), Err(NotFound::Nothing), "{odd}");
        }
    }

    #[test]
    fn nothing_leads_to_another_computer() {
        for away in [r"\\server\share", "//server/share", "games", r"..\games"] {
            assert!(!is_on_this_computer(Path::new(away)), "{away}");
        }
    }
}
