//! Makes LICENSES.txt small, because it goes into the program.

use std::{env, error::Error, fs, io::Write, path::Path};

use flate2::{Compression, write::DeflateEncoder};

fn main() -> Result<(), Box<dyn Error>> {
    println!("cargo:rerun-if-changed=LICENSES.txt");
    let file = fs::File::create(Path::new(&env::var("OUT_DIR")?).join("licenses.deflate"))?;
    let mut small = DeflateEncoder::new(file, Compression::best());
    // Git on Windows may end lines in its own way.
    let text = fs::read_to_string("LICENSES.txt")?.replace("\r\n", "\n");
    small.write_all(text.as_bytes())?;
    small.finish()?;
    Ok(())
}
