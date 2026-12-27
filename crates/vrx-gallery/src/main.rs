//! `cargo run -p vrx-gallery` opens the gallery.

fn main() {
    vrx_ui::launch(gpui_platform::application(), vrx_gallery::open_gallery);
}
