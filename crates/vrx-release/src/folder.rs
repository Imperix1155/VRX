//! Checks a folder with the files of a release, before anybody gets them.

use std::{
    collections::BTreeMap,
    fs::{self, File},
    io::{self, Read},
    path::Path,
};

use anyhow::{Context, Result, bail};
use sha2::{Digest, Sha256};
use vrx_updates::{Pack, Version, read_list};

use crate::version::{SUMS, files, listed, portable};

/// What only VRX itself has in it, and no preview. As IDENTITY in
/// crates/vrx-app/src/start.rs.
const RELEASED: &str = "com.imperix.vrx";

/// A file as GitHub describes it, too.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Sum {
    pub size: u64,
    pub sha256: String,
}

fn names_in(folder: &Path) -> Result<Vec<String>> {
    let entries =
        fs::read_dir(folder).with_context(|| format!("Cannot open {}", folder.display()))?;
    let mut names = Vec::new();
    for entry in entries {
        names.push(entry?.file_name().to_string_lossy().into_owned());
    }
    names.sort_unstable();
    Ok(names)
}

fn sum(file: &Path) -> io::Result<Sum> {
    let mut file = File::open(file)?;
    let mut hasher = Sha256::new();
    let mut piece = vec![0; 64 * 1024];
    let mut size = 0;
    loop {
        let read = file.read(&mut piece)?;
        let Some(piece) = piece.get(..read).filter(|piece| !piece.is_empty()) else {
            break;
        };
        hasher.update(piece);
        size += read as u64;
    }
    let sha256 = hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    Ok(Sum { size, sha256 })
}

/// The sum of every file, by its name.
pub fn sums(folder: &Path) -> Result<BTreeMap<String, Sum>> {
    let names = names_in(folder)?.into_iter();
    names
        .map(|name| {
            let sum = sum(&folder.join(&name)).with_context(|| format!("Cannot read {name}"))?;
            Ok((name, sum))
        })
        .collect()
}

/// As `sha256sum` writes it, so that `sha256sum --check` reads it.
fn written(sums: &BTreeMap<String, Sum>) -> String {
    let files = sums.iter().filter(|(name, _)| *name != SUMS);
    files
        .map(|(name, sum)| format!("{}  {name}\n", sum.sha256))
        .collect()
}

pub fn write_sums(folder: &Path) -> Result<()> {
    fs::write(folder.join(SUMS), written(&sums(folder)?))?;
    Ok(())
}

/// Looks at everything, and says all that is wrong at once.
pub fn check(folder: &Path, version: &Version) -> Result<()> {
    let mut wrong = Vec::new();
    let mut expected = files(version);
    expected.push(SUMS.to_owned());
    let sums = sums(folder)?;
    for name in &expected {
        match sums.get(name) {
            None => wrong.push(format!("{name} is missing")),
            Some(sum) if sum.size == 0 => wrong.push(format!("{name} is empty")),
            Some(_) => wrong.extend(odd_beginning(folder, name)?),
        }
    }
    let others = sums.keys().filter(|name| !expected.contains(name));
    wrong.extend(others.map(|name| format!("{name} does not belong to a release")));

    let says = fs::read_to_string(folder.join(SUMS)).unwrap_or_default();
    if says != written(&sums) {
        wrong.push(format!("{SUMS} does not have the sums of these files"));
    }
    for packs in [&[Pack::Installer][..], &[Pack::AppImage, Pack::Deb]] {
        wrong.extend(wrong_in_list(folder, packs, version));
    }
    if let Ok(program) = fs::read(folder.join(portable(version))) {
        wrong.extend(wrong_in_program(&program, version));
    }
    if wrong.is_empty() {
        return Ok(());
    }
    bail!(
        "{} cannot be published:\n- {}",
        folder.display(),
        wrong.join("\n- ")
    );
}

/// How a file of this kind begins, and where.
fn beginning(name: &str) -> Option<(usize, &'static [u8])> {
    match name.rsplit_once('.')?.1 {
        "exe" => Some((0, b"MZ")),
        "AppImage" => Some((8, b"AI\x02")),
        "deb" => Some((0, b"!<arch>\ndebian-binary")),
        _ => None,
    }
}

fn odd_beginning(folder: &Path, name: &str) -> Result<Option<String>> {
    let Some((at, begins)) = beginning(name) else {
        return Ok(None);
    };
    let mut first = Vec::new();
    let most = (at + begins.len()) as u64;
    File::open(folder.join(name))?
        .take(most)
        .read_to_end(&mut first)?;
    let is_it = first.get(at..) == Some(begins);
    Ok((!is_it).then(|| format!("{name} is not what its name says")))
}

/// VRX 1 reads the lists as YAML, which is stricter than VRX 2. Lines like these mean the
/// same to both.
fn is_plain(list: &str) -> bool {
    list.lines().all(|line| {
        let begins = ["  - ", "    ", ""].into_iter();
        let line = begins.filter_map(|begins| line.strip_prefix(begins)).next();
        let Some((name, value)) = line.and_then(|line| line.split_once(':')) else {
            return false;
        };
        let is_name = !name.is_empty() && name.bytes().all(|it| it.is_ascii_alphanumeric());
        is_name && (value.starts_with(' ') || (name == "files" && value.is_empty()))
    })
}

/// `packs` are those that have this list.
fn wrong_in_list(folder: &Path, packs: &[Pack], version: &Version) -> Vec<String> {
    let Some(pack) = packs.first() else {
        return Vec::new();
    };
    let name = pack.list(version);
    let list = match fs::read_to_string(folder.join(&name)) {
        Ok(list) => list,
        // It was said already that it is missing.
        Err(why) if why.kind() == io::ErrorKind::NotFound => return Vec::new(),
        Err(why) => return vec![format!("Nobody can read {name}: {why}")],
    };
    let Some((says, packed)) = read_list(&list).filter(|_| is_plain(&list)) else {
        return vec![format!("VRX cannot read {name}")];
    };
    let mut wrong = Vec::new();
    if says != *version {
        wrong.push(format!("{name} is about {says}"));
    }
    let mut names: Vec<_> = packed.iter().map(|file| file.name.clone()).collect();
    names.sort_unstable();
    let mut expected = listed(*pack, version);
    expected.sort_unstable();
    if names != expected {
        let (names, expected) = (names.join(", "), expected.join(", "));
        wrong.push(format!("{name} lists {names} instead of {expected}"));
    }
    for file in &packed {
        let is_in =
            File::open(folder.join(&file.name)).is_ok_and(|mut it| file.is_in(&mut it).is_ok());
        if !is_in {
            wrong.push(format!(
                "{name} has another size or SHA-512 than {}",
                file.name
            ));
        }
    }
    let finds = |pack: &Pack| {
        let picks = pack.pick(&list, version).map(|file| file.name);
        picks.is_some_and(|picks| expected.contains(&picks))
    };
    if !packs.iter().all(finds) {
        wrong.push(format!("VRX finds nothing for itself in {name}"));
    }
    wrong
}

/// What follows these words, wherever a program has them.
fn after<'a>(program: &'a [u8], words: &'a str) -> impl Iterator<Item = &'a [u8]> {
    let starts = program.windows(words.len()).enumerate();
    let starts = starts.filter(move |(_, part)| *part == words.as_bytes());
    starts.filter_map(move |(at, _)| program.get(at + words.len()..))
}

/// Whether the program was built as VRX itself, with this version.
fn wrong_in_program(program: &[u8], version: &Version) -> Vec<String> {
    let mut wrong = Vec::new();
    // What it calls itself when it asks for a newer one. 2.0.1-dev.1 and 2.0.10 are no 2.0.1.
    let name = format!("VRX/{version}");
    let goes_on = |next: &u8| next.is_ascii_digit() || *next == b'-';
    if !after(program, &name).any(|rest| !rest.first().is_some_and(goes_on)) {
        wrong.push(format!("{} is another version", portable(version)));
    }
    if after(program, RELEASED).next().is_none() {
        let name = portable(version);
        wrong.push(format!("{name} was not built with VRX_RELEASED=1"));
    }
    wrong
}

#[cfg(test)]
pub mod tests {
    use base64::{Engine, prelude::BASE64_STANDARD};
    use sha2::Sha512;
    use tempfile::TempDir;

    use super::*;
    use crate::version::read;

    fn put(folder: &Path, name: &str, what: &[u8]) {
        fs::write(folder.join(name), what).unwrap();
    }

    fn write_list(folder: &Path, pack: Pack, version: &Version) {
        let mut list = format!("version: {version}\nfiles:\n");
        for name in listed(pack, version) {
            let what = fs::read(folder.join(&name)).unwrap();
            let print = BASE64_STANDARD.encode(Sha512::digest(&what));
            let size = what.len();
            list += &format!("  - url: {name}\n    sha512: {print}\n    size: {size}\n");
        }
        list += "releaseDate: '2026-12-01T22:55:24.671Z'\n";
        put(folder, &pack.list(version), list.as_bytes());
    }

    /// A folder as the release workflow makes it, with tiny files.
    pub fn release(version: &Version) -> TempDir {
        let folder = TempDir::new().unwrap();
        let path = folder.path();
        let program = format!("MZ {RELEASED} VRX/{version}https");
        put(path, &portable(version), program.as_bytes());
        put(path, &format!("vrx-{version}-setup.exe"), b"MZ installer");
        put(
            path,
            &format!("vrx-{version}-x86_64.AppImage"),
            b"\x7fELF\x02\x01\x01\0AI\x02 all",
        );
        put(
            path,
            &format!("vrx_{version}_amd64.deb"),
            b"!<arch>\ndebian-binary   ",
        );
        write_list(path, Pack::Installer, version);
        write_list(path, Pack::AppImage, version);
        write_sums(path).unwrap();
        folder
    }

    /// Checks a release after something happened to it. The sums are right again.
    fn after(happens: impl FnOnce(&Path)) -> String {
        let version = read("2.0.1").unwrap();
        let folder = release(&version);
        happens(folder.path());
        write_sums(folder.path()).unwrap();
        check(folder.path(), &version).map_or_else(|why| why.to_string(), |()| String::new())
    }

    #[test]
    fn a_whole_release_is_right() {
        for version in ["2.0.0", "2.1.0-beta.3", "2.0.0-dev.1"] {
            let version = read(version).unwrap();
            let folder = release(&version);
            check(folder.path(), &version).unwrap();
            assert!(check(folder.path(), &read("2.0.2").unwrap()).is_err());
        }
        assert_eq!(after(|_| {}), "");
    }

    #[test]
    fn it_finds_what_is_wrong() {
        let rewrite = |name: &'static str, from: &'static str, to: &'static str| {
            move |folder: &Path| {
                let old = fs::read_to_string(folder.join(name)).unwrap();
                assert!(old.contains(from), "{from}");
                put(folder, name, old.replacen(from, to, 1).as_bytes());
            }
        };
        let remove =
            |name: &'static str| move |folder: &Path| fs::remove_file(folder.join(name)).unwrap();
        for (says, wrong) in [
            (after(remove("latest.yml")), "latest.yml is missing"),
            (
                after(|folder| put(folder, "latest.yml", b"version: \xff")),
                "Nobody can read latest.yml",
            ),
            (
                after(remove("vrx_2.0.1_amd64.deb")),
                "vrx_2.0.1_amd64.deb is missing",
            ),
            (
                after(|it| put(it, "dev.yml", b"x")),
                "dev.yml does not belong",
            ),
            (
                after(|it| put(it, "VRX-2.0.1.exe", b"")),
                "VRX-2.0.1.exe is empty",
            ),
            // Another file than the one the list was made for.
            (
                after(|it| put(it, "vrx-2.0.1-setup.exe", b"MZ other one!")),
                "latest.yml has another size or SHA-512 than vrx-2.0.1-setup.exe",
            ),
            (
                after(|it| put(it, "vrx_2.0.1_amd64.deb", b"MZ")),
                "is not what its name says",
            ),
            (
                after(rewrite("latest.yml", "2.0.1", "2.0.0")),
                "latest.yml is about 2.0.0",
            ),
            (
                after(rewrite("latest.yml", "-setup.exe", ".exe")),
                "lists vrx-2.0.1.exe instead of",
            ),
            (
                after(rewrite("latest.yml", "-setup.exe", ".exe")),
                "finds nothing for itself",
            ),
            (
                after(rewrite("latest-linux.yml", "    size", "\tsize")),
                "cannot read latest-linux.yml",
            ),
            (
                after(rewrite("latest-linux.yml", "version:", "# note\nversion:")),
                "cannot read",
            ),
            (
                after(rewrite("VRX-2.0.1.exe", RELEASED, "VRX.Preview")),
                "VRX_RELEASED=1",
            ),
            (
                after(rewrite("VRX-2.0.1.exe", "2.0.1", "2.0.10")),
                "is another version",
            ),
            (
                after(rewrite("VRX-2.0.1.exe", "2.0.1", "2.0.1-dev.1")),
                "is another version",
            ),
        ] {
            assert!(says.contains(wrong), "{wrong}: {says}");
        }
    }

    #[test]
    fn the_sums_are_those_that_everybody_makes() {
        let folder = TempDir::new().unwrap();
        put(folder.path(), "b", b"abc");
        put(folder.path(), "a", b"");
        write_sums(folder.path()).unwrap();
        write_sums(folder.path()).unwrap();
        let sums = fs::read_to_string(folder.path().join(SUMS)).unwrap();
        assert_eq!(
            sums,
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855  a\n\
             ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  b\n"
        );
        let version = read("2.0.1").unwrap();
        let folder = release(&version);
        put(folder.path(), SUMS, b"nothing");
        let why = check(folder.path(), &version).unwrap_err().to_string();
        assert!(why.contains("does not have the sums"), "{why}");
    }
}
