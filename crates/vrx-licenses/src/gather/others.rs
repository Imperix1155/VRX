//! What Cargo does not know about: fonts, drawings, data, and what the packing tool puts
//! around VRX. The texts are in `texts/`, as their makers publish them.

use vrx_licenses::{Part, Place};

use super::{Gathered, notices::Found};

macro_rules! text {
    ($name:literal) => {
        include_str!(concat!("../../texts/", $name, ".txt"))
    };
}

const REPOSITORY: &str = "https://github.com/Imperix1155/VRX";
const LGPL: &str = text!("lgpl-2.1");

struct Other {
    name: &'static str,
    version: &'static str,
    license: &'static str,
    place: Place,
    source: &'static str,
    notices: &'static [&'static str],
    texts: &'static [&'static str],
}

/// `packaging/package.json` says the version of the packing tool, and that decides the others here.
/// A test fails when it has another one.
const PACKING_TOOL: &str = "26.18.0";

const OTHERS: &[Other] = &[
    Other {
        name: "Inter",
        version: "4.001",
        license: "OFL-1.1",
        place: Place::Everywhere,
        source: "https://github.com/rsms/inter",
        notices: &["A font."],
        texts: &[include_str!(
            "../../../vrx-ui/assets/fonts/LICENSE-Inter.txt"
        )],
    },
    Other {
        name: "VT323",
        version: "2.000",
        license: "OFL-1.1",
        place: Place::Everywhere,
        source: "https://github.com/phoikoi/VT323",
        notices: &["A font."],
        texts: &[include_str!(
            "../../../vrx-ui/assets/fonts/LICENSE-VT323.txt"
        )],
    },
    Other {
        name: "VRCX",
        version: "",
        license: "MIT",
        place: Place::Everywhere,
        source: "https://github.com/vrcx-team/VRCX",
        notices: &["VRX has the list of letters that VRChat puts in place of others from it."],
        texts: &[text!("vrcx")],
    },
    Other {
        name: "SQLite",
        version: "of libsqlite3-sys",
        license: "public domain",
        place: Place::Everywhere,
        source: "https://www.sqlite.org/copyright.html",
        notices: &["The author disclaims copyright to this source code."],
        texts: &[],
    },
    Other {
        name: "Microsoft Visual C++ runtime",
        version: "of Visual Studio",
        license: "Microsoft Software License Terms",
        place: Place::Windows,
        source: "https://visualstudio.microsoft.com/license-terms/",
        notices: &[
            "Copyright (c) Microsoft Corporation. All rights reserved.",
            "Parts of the C and C++ runtime are linked into vrx.exe, as Microsoft's terms for \
             Visual Studio and its Build Tools allow for programs made with them.",
        ],
        texts: &[],
    },
    Other {
        name: "NSIS",
        version: "3.0.4.1",
        license: "Zlib AND bzip2-1.0.6 AND CPL-1.0",
        place: Place::Installer,
        source: "https://nsis.sourceforge.io",
        notices: &["The installer itself, with its plug-ins System and nsExec."],
        texts: &[text!("nsis")],
    },
    Other {
        name: "NSIS plug-in StdUtils",
        version: "of nsis-resources 3.4.1",
        license: "LGPL-2.1-or-later",
        place: Place::Installer,
        source: "https://github.com/lordmulder/stdutils",
        notices: &[
            "Made by LoRd_MuldeR.",
            "It is in the installer as its maker published it, unchanged.",
        ],
        texts: &[text!("stdutils-clarification"), LGPL],
    },
    Other {
        name: "NSIS plug-in Nsis7z",
        version: "of nsis-resources 3.4.1",
        license: "LGPL-2.1-or-later AND BSD-3-Clause",
        place: Place::Installer,
        source: "https://nsis.sourceforge.io/Nsis7z_plug-in",
        notices: &[
            "It unpacks VRX with parts of 7-Zip, whose source is at https://www.7-zip.org.",
            "It is in the installer as its maker published it, unchanged.",
        ],
        texts: &[text!("7-zip"), LGPL],
    },
    Other {
        name: "NSIS plug-in SpiderBanner",
        version: "of nsis-resources 3.4.1",
        license: "free to use in any installer",
        place: Place::Installer,
        source: "https://nsis.sourceforge.io/SpiderBanner_plug-in",
        notices: &["Its maker says so on its page, and publishes no other license text."],
        texts: &[],
    },
    Other {
        name: "NSIS plug-in WinShell",
        version: "of nsis-resources 3.4.1",
        license: "Freeware",
        place: Place::Installer,
        source: "https://nsis.sourceforge.io/WinShell_plug-in",
        notices: &["Its maker says so on its page, and publishes no other license text."],
        texts: &[],
    },
    Other {
        name: "electron-builder",
        version: PACKING_TOOL,
        license: "MIT",
        place: Place::Installer,
        source: "https://github.com/electron-userland/electron-builder",
        notices: &["The installer is made from its scripts. Nothing of Electron is in VRX."],
        texts: &[text!("electron-builder")],
    },
    Other {
        name: "AppImage runtime",
        version: "of electron-builder's AppImage tools",
        license: "MIT",
        place: Place::AppImage,
        source: "https://github.com/AppImage/type2-runtime",
        notices: &["It is the beginning of the AppImage, and opens the rest."],
        texts: &[text!("appimage-runtime")],
    },
    Other {
        name: "libfuse",
        version: "of the AppImage runtime",
        license: "LGPL-2.1-only",
        place: Place::AppImage,
        source: "https://github.com/libfuse/libfuse",
        notices: &[
            "The AppImage runtime can be built again with another libfuse: its source and how \
             to do that are at https://github.com/AppImage/type2-runtime.",
        ],
        texts: &[LGPL],
    },
    Other {
        name: "squashfuse",
        version: "of the AppImage runtime",
        license: "BSD-2-Clause",
        place: Place::AppImage,
        source: "https://github.com/vasi/squashfuse",
        notices: &[],
        texts: &[text!("squashfuse")],
    },
    Other {
        name: "musl",
        version: "of the AppImage runtime",
        license: "MIT",
        place: Place::AppImage,
        source: "https://musl.libc.org",
        notices: &[],
        texts: &[text!("musl")],
    },
    Other {
        name: "Zstandard",
        version: "of the AppImage runtime",
        license: "BSD-3-Clause",
        place: Place::AppImage,
        source: "https://github.com/facebook/zstd",
        notices: &[],
        texts: &[text!("zstd")],
    },
    Other {
        name: "zlib",
        version: "of the AppImage runtime",
        license: "Zlib",
        place: Place::AppImage,
        source: "https://zlib.net",
        notices: &[],
        texts: &[text!("zlib")],
    },
    Other {
        name: "mimalloc",
        version: "of the AppImage runtime",
        license: "MIT",
        place: Place::AppImage,
        source: "https://github.com/microsoft/mimalloc",
        notices: &[],
        texts: &[text!("mimalloc")],
    },
];

impl Other {
    fn gather(&self) -> Gathered {
        let mut found = Found::default();
        self.texts.iter().for_each(|text| found.license(text));
        let part = Part {
            name: self.name.into(),
            version: self.version.into(),
            license: self.license.into(),
            place: self.place,
            source: self.source.into(),
            notices: self.notices.iter().map(|line| (*line).to_owned()).collect(),
            texts: Vec::new(),
        };
        Gathered { part, found }
    }
}

pub(super) fn others() -> Vec<Gathered> {
    OTHERS.iter().map(Other::gather).collect()
}

/// VRX itself comes first.
pub(super) fn made_here() -> Gathered {
    let vrx = Other {
        name: "VRX",
        version: "",
        license: "MIT",
        place: Place::Everywhere,
        source: REPOSITORY,
        notices: &[],
        texts: &[include_str!("../../../../LICENSE")],
    };
    vrx.gather()
}

/// Texts for packages that come without the one they are under, from where they are made.
pub(super) fn texts_of(package: &str) -> &'static [&'static str] {
    match package {
        "accesskit"
        | "accesskit_atspi_common"
        | "accesskit_consumer"
        | "accesskit_unix"
        | "accesskit_windows" => &[text!("accesskit-chromium")],
        "hexf-parse" => &[text!("cc0-1.0")],
        "seahash" => &[text!("seahash")],
        "taffy" => &[text!("taffy")],
        "wgsl-rs" | "wgsl-rs-ir" | "wgsl-rs-macros" => &[text!("wgsl-rs")],
        "xim-ctext" | "xim-parser" => &[text!("xim-rs")],
        _ => &[],
    }
}

/// Licenses that a package has parts under without saying so.
pub(super) fn license_beside(package: &str) -> &'static str {
    match package {
        "wayland-protocols-plasma" => " AND LGPL-2.1-or-later",
        _ => "",
    }
}

/// What has to be said about a package beside what is in its files.
pub(super) fn notices_of(package: &str) -> &'static [&'static str] {
    match package {
        "option-ext" => &["Its source, under the MPL-2.0 like here, is at the address above."],
        "wayland-protocols-plasma" => &[
            "Descriptions of KDE Plasma's protocols are in it, and VRX is built with the one \
             for blur. They are under the LGPL-2.1-or-later. Their source is in this package, \
             and at https://invent.kde.org/libraries/plasma-wayland-protocols. VRX can be \
             built again with others: its own source is at https://github.com/Imperix1155/VRX.",
        ],
        _ => &[],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_packing_tool_is_the_one_we_looked_at() {
        let packing = include_str!("../../../../packaging/package.json");
        assert!(
            packing.contains(&format!("\"electron-builder\": \"{PACKING_TOOL}\"")),
            "look at what the new one puts into an installer, then change OTHERS"
        );
    }
}
