//! What scripts/pack.sh looks at before it packs anything.
#![cfg(unix)]
#![allow(clippy::unwrap_used)]

use std::{fs, path::Path, process::Command};

/// What the script says about files that are in `dist/` already. It is alone in its folder, so
/// that it comes no further than that.
fn says(there: &[(&str, &str)]) -> String {
    let folder = tempfile::tempdir().unwrap();
    let at = |name: &str| folder.path().join(name);
    for name in ["scripts", "dist"] {
        fs::create_dir(at(name)).unwrap();
    }
    let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../scripts/pack.sh");
    fs::copy(script, at("scripts/pack.sh")).unwrap();
    fs::write(at("vrx"), "").unwrap();
    for (name, text) in there {
        fs::write(at("dist").join(name), text).unwrap();
    }
    let mut packs = Command::new("/bin/sh");
    packs.arg(at("scripts/pack.sh")).arg("linux").arg(at("vrx"));
    let ended = packs.env("VRX_VERSION", "2.0.0").output().unwrap();
    assert!(!ended.status.success());
    for (name, text) in there {
        assert_eq!(fs::read_to_string(at("dist").join(name)).unwrap(), *text);
    }
    String::from_utf8(ended.stderr).unwrap()
}

#[test]
fn two_versions_never_get_into_one_folder() {
    let stops = |there: &[_]| says(there).contains("is not of 2.0.0.");
    let these = [
        ("vrx-2.0.0-setup.exe", ""),
        ("VRX-2.0.0.exe", ""),
        ("vrx-2.0.0-x86_64.AppImage", ""),
        ("vrx_2.0.0_amd64.deb", ""),
        ("VRX-Preview-2.0.0-setup.exe", ""),
        ("latest.yml", "version: 2.0.0\nfiles:\n"),
        ("notes.txt", ""),
    ];
    assert!(!stops(&[]) && !stops(&these));
    for other in [
        ("vrx-2.0.0-dev.1-setup.exe", ""),
        ("VRX-2.0.0-dev.1.exe", ""),
        ("vrx-1.6.0-x86_64.AppImage", ""),
        ("vrx_12.0.0_amd64.deb", ""),
        ("dev.yml", "version: 2.0.0-dev.1\nfiles:\n"),
    ] {
        assert!(stops(&[other]), "{other:?}");
    }
}
