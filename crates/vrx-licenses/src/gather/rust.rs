//! Rust's own library, which is in every program that Rust makes. Rust brings a file with
//! the licenses of it, the same one for every system.

use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};

use anyhow::{Context, Result, ensure};
use vrx_licenses::{Part, Place};

use super::{
    Gathered,
    notices::{self, Found},
};

/// Other packages that are in the library. Rust's file has many more: they are for other
/// systems, and for building the library.
const PACKAGES: [&str; 17] = [
    "addr2line",
    "adler2",
    "cfg-if",
    "foldhash",
    "getopts",
    "gimli",
    "hashbrown",
    "libc",
    "libm",
    "memchr",
    "miniz_oxide",
    "object",
    "rustc-demangle",
    "rustc-literal-escaper",
    "unwinding",
    "windows-link",
    "windows-sys",
];

/// Parts of the library that Rust's own people make.
const OWN: [&str; 14] = [
    "alloc",
    "compiler_builtins",
    "core",
    "panic_abort",
    "panic_unwind",
    "proc_macro",
    "profiler_builtins",
    "rustc_std_workspace_alloc",
    "rustc_std_workspace_core",
    "rustc_std_workspace_std",
    "std",
    "std_detect",
    "sysroot",
    "unwind",
];

fn rustc(option: &[&str]) -> Result<String> {
    let rustc = env::var("RUSTC").unwrap_or_else(|_| "rustc".into());
    let output = Command::new(rustc)
        .args(option)
        .current_dir(env!("CARGO_MANIFEST_DIR"))
        .output()?;
    ensure!(output.status.success(), "rustc does not answer");
    Ok(String::from_utf8(output.stdout)?)
}

pub(super) fn standard_library() -> Result<Gathered> {
    let version = rustc(&["--version"])?;
    let version = version.split(' ').nth(1).context("which Rust?")?.to_owned();
    let folder = PathBuf::from(rustc(&["--print", "sysroot"])?.trim());
    all_are_known(&folder)?;

    let documents = folder.join("share/doc/rust");
    let page = notices::read(&documents.join("COPYRIGHT-library.html"))?;
    let (own, others) = page
        .split_once("id=\"out-of-tree-dependencies\"")
        .context("Rust's file about licenses is written in another way")?;
    let mut found = Found::default();
    for line in own
        .lines()
        .filter(|line| line.contains("<b>Copyright:</b>"))
    {
        found.notice(&format!(
            "Copyright {}",
            without_tags(line).replace("Copyright:", "")
        ));
    }
    for text in ["MIT", "Apache-2.0", "Unicode-3.0", "LLVM-exception"] {
        found.license(&notices::read(
            &documents.join(format!("licenses/{text}.txt")),
        )?);
    }
    for package in others.split("<h3>").skip(1) {
        let (title, about) = package
            .split_once("</h3>")
            .context("a package without a name")?;
        let title = title.trim_start_matches(|it: char| !it.is_ascii_alphanumeric());
        let (name, _) = title
            .rsplit_once('-')
            .context("a package without a version")?;
        if !PACKAGES.contains(&name) {
            continue;
        }
        for text in about.split("<pre>").skip(1) {
            let (text, _) = text.split_once("</pre>").context("a text without an end")?;
            found.license(&without_tags(text));
        }
    }
    let part = Part {
        name: "Rust's standard library".into(),
        version,
        license: "MIT OR Apache-2.0, and others for parts of it".into(),
        place: Place::Everywhere,
        source: "https://github.com/rust-lang/rust".into(),
        notices: Vec::new(),
        texts: Vec::new(),
    };
    Ok(Gathered { part, found })
}

/// A new Rust may bring something new.
fn all_are_known(folder: &Path) -> Result<()> {
    for system in fs::read_dir(folder.join("lib/rustlib"))? {
        let Ok(files) = fs::read_dir(system?.path().join("lib")) else {
            continue;
        };
        for file in files {
            let file = file?.file_name().to_string_lossy().into_owned();
            let Some(file) = file.strip_suffix(".rlib") else {
                continue;
            };
            let name = file.rsplit_once('-').map_or(file, |(name, _)| name);
            let name = name.strip_prefix("lib").unwrap_or(name);
            let is_known = OWN.contains(&name)
                || name == "test"
                || PACKAGES.iter().any(|one| one.replace('-', "_") == name);
            ensure!(
                is_known,
                "Rust brings {name} now: put it into gather/rust.rs"
            );
        }
    }
    Ok(())
}

fn without_tags(page: &str) -> String {
    let mut pieces = page.split('<');
    let mut text = pieces.next().unwrap_or_default().to_owned();
    for piece in pieces {
        text.push_str(piece.split_once('>').map_or("", |(_, after)| after));
    }
    let signs = [
        ("&#60;", "<"),
        ("&#62;", ">"),
        ("&#34;", "\""),
        ("&#39;", "'"),
        ("&#38;", "&"),
    ];
    signs
        .iter()
        .fold(text, |text, (sign, is)| text.replace(sign, is))
}
