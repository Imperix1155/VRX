//! Writes LICENSES.txt.
//!
//! ```bash
//! cargo run -p vrx-licenses             # after the parts of VRX changed
//! cargo run -p vrx-licenses -- --check  # is it right? CI asks this, as a test
//! ```

mod gather;

use std::{env, fs, path::Path};

use anyhow::{Result, bail};

const FILE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/LICENSES.txt");

fn main() -> Result<()> {
    let options: Vec<_> = env::args().skip(1).collect();
    match options.as_slice() {
        [] => write(Path::new(FILE)),
        [option] if option == "--check" => check(&fs::read_to_string(FILE)?, &right()?),
        _ => bail!("either nothing, or --check"),
    }
}

fn write(file: &Path) -> Result<()> {
    let licenses = gather::everything()?;
    fs::write(file, licenses.to_string())?;
    let (parts, texts) = (licenses.parts.len(), licenses.texts.len());
    println!("{}: {parts} parts, {texts} texts", file.display());
    Ok(())
}

fn right() -> Result<String> {
    Ok(gather::everything()?.to_string())
}

/// Says which line is the first that is not right.
fn check(written: &str, right: &str) -> Result<()> {
    // Git on Windows may end lines in its own way.
    let written = written.replace("\r\n", "\n");
    if written == right {
        return Ok(());
    }
    let same = written.lines().zip(right.lines());
    let line = same.take_while(|(written, right)| written == right).count();
    bail!(
        "LICENSES.txt is not right anymore. `cargo run -p vrx-licenses` writes it again.\n\
         Line {}:\n  it says   {:?}\n  should be {:?}",
        line + 1,
        written.lines().nth(line).unwrap_or_default(),
        right.lines().nth(line).unwrap_or_default(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn licenses_txt_has_what_is_in_vrx() -> Result<()> {
        let (written, right) = (fs::read_to_string(FILE)?, right()?);
        check(&written, &right)?;
        let changed = written.replacen("License: MIT", "License: Mit", 1);
        assert!(check(&changed, &right).is_err());
        Ok(())
    }
}
