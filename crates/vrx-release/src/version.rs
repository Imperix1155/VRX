//! Which version this is, which people get it, and what it comes in.

use std::path::{Path, PathBuf};

use anyhow::{Context, Result, bail};
use vrx_updates::{Pack, Version};

/// The list with the SHA-256 of each file, for people who want to check one by hand.
pub const SUMS: &str = "SHA256SUMS.txt";
/// The branches that VRX is published from, and what a version is called there.
const BRANCHES: [(&str, &str); 3] = [("main", "latest"), ("beta", "beta"), ("dev", "dev")];

/// The folder with everything in it, from anywhere inside.
pub fn workspace() -> Result<PathBuf> {
    let here = std::env::current_dir()?;
    let mut folders = here.ancestors();
    let found = folders.find(|folder| version_in(folder).is_ok());
    let found = found.context("This is not inside the folder with VRX's Cargo.toml")?;
    Ok(found.to_owned())
}

pub fn version_in(workspace: &Path) -> Result<Version> {
    let text = std::fs::read_to_string(workspace.join("Cargo.toml"))?;
    version_of(&text).context("Cargo.toml has no version that VRX could be published as")
}

/// The version that every crate of VRX has, out of the text of `Cargo.toml`.
pub fn version_of(cargo_toml: &str) -> Option<Version> {
    let (_, package) = cargo_toml.split_once("[workspace.package]")?;
    let mut lines = package.lines().skip(1);
    let mut lines = lines.by_ref().take_while(|line| !line.starts_with('['));
    let version = lines.find_map(|line| {
        let (name, value) = line.split_once('=')?;
        (name.trim() == "version").then_some(value)
    })?;
    version.trim().trim_matches('"').parse().ok()
}

pub fn read(text: &str) -> Result<Version> {
    let version = text.strip_prefix('v').unwrap_or(text).parse().ok();
    version.with_context(|| format!("{text} is no version: it has to be like 2.0.0 or 2.0.0-dev.1"))
}

pub fn tag(version: &Version) -> String {
    format!("v{version}")
}

/// The only branch that this version may be published from.
pub fn branch(version: &Version) -> Result<&'static str> {
    let channel = version.channel_name();
    let found = BRANCHES.iter().find(|(_, name)| *name == channel);
    let (branch, _) = found.with_context(|| {
        format!("{version} is on no channel: it has to end with -dev.N, -beta.N or nothing")
    })?;
    Ok(branch)
}

pub fn fits(version: &Version, on: &str) -> Result<()> {
    let branch = branch(version)?;
    if branch != on {
        bail!("{version} belongs on the branch {branch}, not on {on}");
    }
    Ok(())
}

pub fn portable(version: &Version) -> String {
    format!("VRX-{version}.exe")
}

/// The files in the update list of this pack. Both for Linux have the same one.
pub fn listed(pack: Pack, version: &Version) -> Vec<String> {
    match pack {
        Pack::Installer => vec![format!("vrx-{version}-setup.exe")],
        Pack::AppImage | Pack::Deb => vec![
            format!("vrx-{version}-x86_64.AppImage"),
            format!("vrx_{version}_amd64.deb"),
        ],
    }
}

/// Everything a release has, but the list with the sums.
pub fn files(version: &Version) -> Vec<String> {
    let mut files = vec![portable(version)];
    for pack in [Pack::Installer, Pack::AppImage] {
        files.extend(listed(pack, version));
        files.push(pack.list(version));
    }
    files.sort_unstable();
    files
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_reads_the_version_of_vrx() {
        let here = version_in(&workspace().unwrap()).unwrap();
        assert_eq!(here.to_string(), env!("CARGO_PKG_VERSION"));
        let odd = "[package]\nversion = \"1.0.0\"\n[workspace.package]\nedition = \"2024\"\n\
                   [dependencies]\nversion = \"3.0.0\"";
        assert_eq!(version_of(odd), None);
        assert_eq!(version_of(""), None);
    }

    #[test]
    fn each_channel_has_its_branch() {
        for (text, right) in [
            ("2.0.0", "main"),
            ("2.0.0-beta.1", "beta"),
            ("2.1.0-dev.12", "dev"),
        ] {
            let version = read(text).unwrap();
            assert_eq!(branch(&version).unwrap(), right);
            for (on, _) in BRANCHES {
                assert_eq!(fits(&version, on).is_ok(), on == right, "{text} on {on}");
            }
            assert!(fits(&version, "feat/something").is_err());
        }
        assert!(branch(&read("2.0.0-rc.1").unwrap()).is_err());
        assert_eq!(read("v2.0.0").unwrap(), read("2.0.0").unwrap());
        assert!(read("2.0").is_err());
    }

    #[test]
    fn a_release_has_these_files() {
        let files = |text: &str| files(&read(text).unwrap());
        assert_eq!(
            files("2.0.0-dev.3"),
            [
                "VRX-2.0.0-dev.3.exe",
                "dev-linux.yml",
                "dev.yml",
                "vrx-2.0.0-dev.3-setup.exe",
                "vrx-2.0.0-dev.3-x86_64.AppImage",
                "vrx_2.0.0-dev.3_amd64.deb",
            ]
        );
        assert!(files("2.0.0").contains(&"latest.yml".to_owned()));
        assert!(files("2.0.0-beta.1").contains(&"beta-linux.yml".to_owned()));
    }
}
