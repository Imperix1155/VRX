//! The file that a newer VRX comes in.

use std::{
    fs::File,
    io::{self, Read, Write},
    path::Path,
};

use sha2::{Digest, Sha512};

use crate::Trouble;

/// How long the number is that a file makes.
pub const PRINT_LENGTH: usize = 64;
/// How much of a file is read at once.
const PIECE: usize = 64 * 1024;

/// A file of a release.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Packed {
    pub name: String,
    pub size: u64,
    /// The SHA-512 of it. No other file has the same.
    pub print: [u8; PRINT_LENGTH],
}

/// Copies the file, and says whether it was the right one.
pub fn copy(
    from: &mut dyn Read,
    to: &mut dyn Write,
    file: &Packed,
    goes_on: &mut dyn FnMut(u64) -> bool,
) -> Result<(), Trouble> {
    let mut hasher = Sha512::new();
    let mut piece = vec![0; PIECE];
    let mut done = 0;
    loop {
        let read = from.read(&mut piece).map_err(|_| Trouble::Unreachable)?;
        let Some(piece) = piece.get(..read).filter(|piece| !piece.is_empty()) else {
            break;
        };
        done += piece.len() as u64;
        if done > file.size {
            return Err(Trouble::Broken);
        }
        hasher.update(piece);
        to.write_all(piece)?;
        if !goes_on(done) {
            return Err(Trouble::Stopped);
        }
    }
    let is_it = done == file.size && hasher.finalize()[..] == file.print;
    is_it.then_some(()).ok_or(Trouble::Broken)
}

impl Packed {
    /// Whether this is still the file. Look right before it is used: somebody else can
    /// have changed it since it came.
    pub fn is_in(&self, file: &mut File) -> Result<(), Trouble> {
        copy(file, &mut io::sink(), self, &mut |_| true)
    }
}

/// Puts a file there with what `fill` writes, or leaves everything as it was. Until it is
/// done it has a name that nothing else had, and only this user can open it.
pub fn put(to: &Path, fill: impl FnOnce(&mut File) -> Result<(), Trouble>) -> Result<(), Trouble> {
    let folder = to.parent().ok_or(Trouble::Disk(io::ErrorKind::NotFound))?;
    let mut part = tempfile::Builder::new()
        .prefix("vrx-")
        .suffix(".part")
        .tempfile_in(folder)?;
    fill(part.as_file_mut())?;
    part.as_file().sync_all()?;
    part.persist(to).map_err(|why| why.error)?;
    Ok(())
}
