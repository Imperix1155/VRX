//! Gives the Windows program its icon, and what Windows shows about it: its name, its
//! version and who made it. Does nothing elsewhere. The manifest that Windows needs comes
//! with GPUI.

use std::{env, error::Error, fs, path::Path};

use embed_resource::{NONE, compile};

fn main() -> Result<(), Box<dyn Error>> {
    println!("cargo:rerun-if-changed=assets/windows");
    println!("cargo:rerun-if-env-changed=VRX_RELEASED");
    if env::var("CARGO_CFG_WINDOWS").is_err() {
        return Ok(());
    }
    let icon = Path::new(&env::var("CARGO_MANIFEST_DIR")?).join("assets/windows/icon.ico");
    let icon = icon.display().to_string().replace('\\', "/");
    let number = |part: &str| env::var(format!("CARGO_PKG_VERSION_{part}"));
    let numbers = format!(
        "{},{},{},0",
        number("MAJOR")?,
        number("MINOR")?,
        number("PATCH")?
    );
    let version = env::var("CARGO_PKG_VERSION")?;
    // As NAME in src/start.rs.
    let name = if env::var("VRX_RELEASED").is_ok() {
        "VRX"
    } else {
        "VRX Preview"
    };
    // GPUI shows icon 1 on the window.
    let says = format!(
        r#"1 ICON "{icon}"
1 VERSIONINFO
FILEVERSION {numbers}
PRODUCTVERSION {numbers}
FILEOS 0x40004
FILETYPE 1
BEGIN
  BLOCK "StringFileInfo"
  BEGIN
    BLOCK "040904B0"
    BEGIN
      VALUE "CompanyName", "Imperix1155"
      VALUE "FileDescription", "{name}"
      VALUE "FileVersion", "{version}"
      VALUE "InternalName", "vrx"
      VALUE "LegalCopyright", "Copyright (c) Imperix1155. MIT License."
      VALUE "OriginalFilename", "vrx.exe"
      VALUE "ProductName", "{name}"
      VALUE "ProductVersion", "{version}"
    END
  END
  BLOCK "VarFileInfo"
  BEGIN
    VALUE "Translation", 0x409, 1200
  END
END
"#
    );
    let file = Path::new(&env::var("OUT_DIR")?).join("vrx.rc");
    fs::write(&file, says)?;
    compile(file, NONE).manifest_required()?;
    Ok(())
}
