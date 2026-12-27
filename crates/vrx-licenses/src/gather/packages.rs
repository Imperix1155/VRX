//! The packages that Cargo builds into VRX.

use std::{
    collections::{BTreeMap, BTreeSet},
    env,
    path::Path,
    process::Command,
};

use anyhow::{Context, Result, ensure};
use serde::Deserialize;
use vrx_licenses::{Part, Place};

use super::{
    Gathered,
    notices::{self, Found},
    others,
};

const SYSTEMS: [(Place, &str); 2] = [
    (Place::Windows, "x86_64-pc-windows-msvc"),
    (Place::Linux, "x86_64-unknown-linux-gnu"),
];

#[derive(Deserialize)]
struct Metadata {
    packages: Vec<Package>,
}

#[derive(Deserialize)]
struct Package {
    name: String,
    version: String,
    license: Option<String>,
    authors: Vec<String>,
    manifest_path: String,
    /// `None` for what is in this repository.
    source: Option<String>,
}

fn cargo(options: &[&str]) -> Result<String> {
    let cargo = env::var("CARGO").unwrap_or_else(|_| "cargo".into());
    let output = Command::new(cargo)
        .args(options)
        .arg("--locked")
        .current_dir(env!("CARGO_MANIFEST_DIR"))
        .output()?;
    let problem = String::from_utf8_lossy(&output.stderr);
    ensure!(output.status.success(), "cargo {options:?}: {problem}");
    Ok(String::from_utf8(output.stdout)?)
}

/// Name and version of everything that is linked, and of the macros whose code is.
fn on(system: &str) -> Result<BTreeSet<String>> {
    let tree = |edges: &str, format: &str| {
        cargo(&[
            "tree",
            "--package",
            "vrx-app",
            "--edges",
            edges,
            "--target",
            system,
            "--prefix",
            "none",
            "--no-dedupe",
            "--format",
            format,
        ])
    };
    let mut linked = tree("normal,no-proc-macro", "{p}")?;
    // What a macro itself is built with never gets into VRX.
    let with_macros = tree("normal", "{p}")?;
    let macros = with_macros
        .lines()
        .filter(|line| line.contains("(proc-macro)"));
    macros.for_each(|line| linked.extend(["\n", line]));
    let names = linked.lines().filter(|line| !line.is_empty());
    let names = names.map(|line| line.split(' ').take(2).collect::<Vec<_>>().join(" "));
    Ok(names.collect())
}

pub(super) fn linked() -> Result<Vec<Gathered>> {
    let mut places: BTreeMap<String, Place> = BTreeMap::new();
    let mut packages: BTreeMap<String, Package> = BTreeMap::new();
    for (place, system) in SYSTEMS {
        for name in on(system)? {
            let both = |known: &mut Place| *known = Place::Everywhere;
            places.entry(name).and_modify(both).or_insert(place);
        }
        let metadata = cargo(&[
            "metadata",
            "--format-version",
            "1",
            "--filter-platform",
            system,
        ])?;
        let metadata: Metadata = serde_json::from_str(&metadata)?;
        let named = metadata.packages.into_iter();
        packages.extend(named.map(|one| (format!("{} v{}", one.name, one.version), one)));
    }
    let mut parts = Vec::new();
    for (name, place) in places {
        let package = packages
            .get(&name)
            .with_context(|| format!("where is {name}?"))?;
        if package.source.is_some() {
            parts.push(package.gather(place).with_context(|| name)?);
        }
    }
    Ok(parts)
}

impl Package {
    fn gather(&self, place: Place) -> Result<Gathered> {
        let Self { name, version, .. } = self;
        let license = self
            .license
            .as_deref()
            .context("it does not say its license")?;
        let folder = Path::new(&self.manifest_path)
            .parent()
            .context("no folder")?;
        let mut found = Found::in_folder(folder)?;
        let is_alone = found.texts.is_empty();
        others::texts_of(name)
            .iter()
            .for_each(|text| found.license(text));
        if is_alone && license.contains("Apache-2.0") {
            found.license(notices::APACHE);
        }
        ensure!(
            !found.texts.is_empty(),
            "it is under {license}, without its text: put that into texts/ and gather/others.rs"
        );
        if found.notices.is_empty() && !self.authors.is_empty() {
            let authors = self.authors.iter().map(|author| without_address(author));
            found.notice(&format!(
                "Made by {}",
                authors.collect::<Vec<_>>().join(", ")
            ));
        }
        let part = Part {
            name: name.clone(),
            version: version.clone(),
            license: license.replace('/', " OR ").replace("  ", " ") + others::license_beside(name),
            place,
            source: format!("https://crates.io/crates/{name}/{version}"),
            notices: others::notices_of(name)
                .iter()
                .map(|line| (*line).to_owned())
                .collect(),
            texts: Vec::new(),
        };
        Ok(Gathered { part, found })
    }
}

fn without_address(author: &str) -> &str {
    author.split(" <").next().unwrap_or(author)
}
