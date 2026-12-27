//! VRX's design system.
//!
//! - [`tokens`] holds every design value, and is the only file with raw numbers.
//! - [`style`] turns those values into GPUI styling. Its helpers take the token
//!   enums, never pixels.
//! - [`kit`] is the set of pieces screens are built from. Start there.
//! - [`labels`] holds the words for platform values, in every language.
//!
//! `tests/tokens_only.rs` fails when any other file uses a raw size or color.

pub mod canvas;
mod frost;
pub mod kit;
pub mod labels;
mod launch;
pub mod style;
pub mod swatches;
pub mod tokens;
mod ui;
mod upright;

pub use launch::launch;
pub use ui::{Mode, Ui, draw_words_as_designed, load_fonts};
