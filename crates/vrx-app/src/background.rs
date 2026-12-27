//! The user's own picture behind VRX. VRX keeps a copy of its own: upright, no larger
//! than a window needs, and without what a camera writes into one. The user's file
//! stays as it is.

use std::{
    fs::{self, File},
    io::{self, BufReader},
    path::{Path, PathBuf},
    sync::Arc,
};

use gpui::{App, RenderImage, Task};
use image::{
    DynamicImage, ImageDecoder, ImageFormat, ImageReader, Limits, imageops::FilterType,
    metadata::Orientation,
};
use vrx_ui::{Ui, tokens::KEPT_BACKGROUND};

use crate::{
    link::away,
    logbook,
    pictures::{drop_all, on_screen, save},
    store::Store,
};

/// The largest file VRX looks at, and the most dots in it.
const LARGEST_FILE: u64 = 40 * 1024 * 1024;
const MOST_DOTS: u64 = 50_000_000;
const LARGEST_IN_MEMORY: u64 = 256 * 1024 * 1024;

/// Too small to fill a window, and too small to look sharp on a large screen.
const LEAST: (u32, u32) = (640, 360);
const SHARP: (u32, u32) = (1280, 720);
/// How many times as wide as high it can be. Beyond the outer two hardly any of it
/// would show, beyond the inner two only its middle.
const NARROWEST: f32 = 0.6;
const NARROW: f32 = 0.9;
const WIDE: f32 = 3.0;
const WIDEST: f32 = 5.0;

/// Why it is not behind VRX, or still is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Unfit {
    /// Not one of the kinds of pictures VRX opens.
    OtherFile,
    TooLarge,
    TooSmall,
    TooTall,
    TooWide,
    Unreadable,
    /// The one from the last time, which VRX still has.
    Damaged,
    NotSaved,
    NotRemoved,
}

/// What does not look its best about a picture that can go behind VRX.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Flaw {
    Tall,
    Wide,
    Small,
}

/// A picture that is ready for the window. [`Ui::background`] has the one that shows.
struct Ready {
    picture: RenderImage,
    flaw: Option<Flaw>,
}

pub struct Background {
    /// `None` keeps nothing after VRX closes.
    file: Option<PathBuf>,
    pub flaw: Option<Flaw>,
    pub unfit: Option<Unfit>,
    /// The user picks one, or it is on its way.
    busy: Option<Task<()>>,
}

impl Background {
    pub const fn new(file: Option<PathBuf>) -> Self {
        Self {
            file,
            flaw: None,
            unfit: None,
            busy: None,
        }
    }

    /// Gets the picture from the last time, for a window that opens.
    pub fn load(cx: &mut App) {
        let background = &Store::of(cx).background;
        if let Some(file) = background.file.clone() {
            work(cx, async move |cx| {
                let ready = cx.update(|cx| away(cx, move || read(&file)));
                ready.await
            });
        }
    }

    /// Lets go of it in memory, because no window shows it.
    pub fn let_go(cx: &mut App) {
        put(cx, None);
    }

    /// Whether a picture is on its way. Until then it can be neither changed nor
    /// removed, or what is on its way would come after that.
    pub const fn is_busy(&self) -> bool {
        self.busy.is_some()
    }

    /// Lets the user pick a picture.
    pub fn choose(cx: &mut App) {
        let store = Store::of(cx);
        if store.background.is_busy() {
            return;
        }
        let file = store.background.file.clone();
        let picked = store.computer.pick_file(cx);
        work(cx, async move |cx| {
            let picked = picked.await?;
            let ready = cx.update(|cx| away(cx, move || take_in(&picked, file.as_deref())));
            Some(ready.await)
        });
    }

    pub fn remove(cx: &mut App) {
        let background = &Store::of(cx).background;
        if background.is_busy() {
            return;
        }
        let removed = match &background.file {
            Some(file) => fs::remove_file(file).is_ok() || !file.exists(),
            None => true,
        };
        let background = &mut cx.global_mut::<Store>().background;
        background.unfit = (!removed).then_some(Unfit::NotRemoved);
        if removed {
            put(cx, None);
        }
        cx.refresh_windows();
    }
}

/// Does one thing at a time. `None` changes nothing.
fn work(
    cx: &mut App,
    job: impl AsyncFnOnce(&mut gpui::AsyncApp) -> Option<Result<Ready, Unfit>> + 'static,
) {
    if Store::of(cx).background.is_busy() {
        return;
    }
    let busy = cx.spawn(async move |cx| {
        let done = job(cx).await;
        cx.update(|cx| {
            let store = cx.global_mut::<Store>();
            store.background.busy = None;
            let has_window = store.window.is_some();
            match done {
                None => {}
                Some(Ok(ready)) => {
                    store.background.unfit = None;
                    // The next window gets it from the file.
                    if has_window {
                        put(cx, Some(ready));
                    }
                }
                Some(Err(unfit)) => store.background.unfit = Some(unfit),
            }
            cx.refresh_windows();
        });
    });
    cx.global_mut::<Store>().background.busy = Some(busy);
    cx.refresh_windows();
}

/// Shows this one, or none, in the place of the last one.
fn put(cx: &mut App, ready: Option<Ready>) {
    let (picture, flaw) = ready.map_or((None, None), |ready| {
        (Some(Arc::new(ready.picture)), ready.flaw)
    });
    cx.global_mut::<Store>().background.flaw = flaw;
    let mut gone = None;
    if picture.is_some() || cx.global::<Ui>().background.is_some() {
        Ui::change(cx, |ui| {
            gone = std::mem::replace(&mut ui.background, picture);
        });
    }
    drop_all(cx, gone.into_iter().collect());
}

/// VRX's own copy. Without one there is no picture, and that is fine.
fn read(file: &Path) -> Option<Result<Ready, Unfit>> {
    let picture = fs::read(file).and_then(|packed| {
        let picture = image::load_from_memory(&packed);
        picture.map_err(|_| io::ErrorKind::InvalidData.into())
    });
    match picture {
        Ok(picture) => Some(Ok(ready(picture))),
        Err(why) if why.kind() == io::ErrorKind::NotFound => None,
        Err(why) => {
            logbook::write_why("The background picture could not be read", &why);
            Some(Err(Unfit::Damaged))
        }
    }
}

fn ready(picture: DynamicImage) -> Ready {
    let flaw = flaw(picture.width(), picture.height());
    let (picture, _) = on_screen(picture);
    Ready { picture, flaw }
}

/// Makes VRX's own copy of a picture.
fn take_in(from: &Path, to: Option<&Path>) -> Result<Ready, Unfit> {
    let about = fs::metadata(from).map_err(|_| Unfit::Unreadable)?;
    if !about.is_file() {
        return Err(Unfit::Unreadable);
    }
    if about.len() > LARGEST_FILE {
        return Err(Unfit::TooLarge);
    }
    // What is in a file counts, not how its name ends.
    let packed = File::open(from).map(BufReader::new);
    let reader = packed.and_then(|packed| ImageReader::new(packed).with_guessed_format());
    let mut reader = reader.map_err(|_| Unfit::Unreadable)?;
    let kinds = [ImageFormat::Png, ImageFormat::Jpeg, ImageFormat::WebP];
    if !reader.format().is_some_and(|kind| kinds.contains(&kind)) {
        return Err(Unfit::OtherFile);
    }
    let mut limits = Limits::default();
    limits.max_alloc = Some(LARGEST_IN_MEMORY);
    reader.limits(limits);
    let mut packed = reader.into_decoder().map_err(|_| Unfit::Unreadable)?;
    let turned = packed.orientation().unwrap_or(Orientation::NoTransforms);
    let (width, height) = packed.dimensions();
    if u64::from(width) * u64::from(height) > MOST_DOTS {
        return Err(Unfit::TooLarge);
    }
    let lies_on_its_side = matches!(
        turned,
        Orientation::Rotate90
            | Orientation::Rotate270
            | Orientation::Rotate90FlipH
            | Orientation::Rotate270FlipH
    );
    if lies_on_its_side {
        fits(height, width)?;
    } else {
        fits(width, height)?;
    }
    let mut picture = DynamicImage::from_decoder(packed).map_err(|_| Unfit::Unreadable)?;
    if width.max(height) > KEPT_BACKGROUND {
        picture = picture.resize(KEPT_BACKGROUND, KEPT_BACKGROUND, FilterType::Triangle);
    }
    picture.apply_orientation(turned);
    // Without holes it is kept as a photo, which takes far less room.
    let picture = DynamicImage::from(picture.into_rgba8());
    let has_holes = picture
        .as_rgba8()
        .is_some_and(|picture| picture.pixels().any(|dot| dot.0[3] != u8::MAX));
    let picture = if has_holes {
        picture
    } else {
        DynamicImage::from(picture.into_rgb8())
    };
    if let Some(to) = to {
        save(to, &picture).map_err(|_| Unfit::NotSaved)?;
    }
    Ok(ready(picture))
}

fn shape(width: u32, height: u32) -> f32 {
    width as f32 / height.max(1) as f32
}

/// Whether a picture of this size can fill a window at all.
fn fits(width: u32, height: u32) -> Result<(), Unfit> {
    let shape = shape(width, height);
    if shape < NARROWEST {
        Err(Unfit::TooTall)
    } else if shape > WIDEST {
        Err(Unfit::TooWide)
    } else if width < LEAST.0 || height < LEAST.1 {
        Err(Unfit::TooSmall)
    } else {
        Ok(())
    }
}

/// What is most worth saying about one that can.
fn flaw(width: u32, height: u32) -> Option<Flaw> {
    let shape = shape(width, height);
    if shape < NARROW {
        Some(Flaw::Tall)
    } else if shape > WIDE {
        Some(Flaw::Wide)
    } else if width < SHARP.0 || height < SHARP.1 {
        Some(Flaw::Small)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use image::{Rgb, RgbImage, Rgba, RgbaImage};

    use super::*;

    struct Folder(PathBuf);

    impl Folder {
        fn new(name: &str) -> Self {
            let name = format!("vrx-background-{name}-{}", std::process::id());
            let folder = std::env::temp_dir().join(name);
            fs::create_dir_all(&folder).unwrap();
            Self(folder)
        }

        fn with(&self, name: &str, picture: &DynamicImage) -> PathBuf {
            let file = self.0.join(name);
            picture.save(&file).unwrap();
            file
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.0).ok();
        }
    }

    fn plain(width: u32, height: u32) -> DynamicImage {
        RgbImage::from_pixel(width, height, Rgb([200, 90, 10])).into()
    }

    #[test]
    fn some_shapes_fill_a_window_better_than_others() {
        let expected = [
            ((1920, 1080), Ok(None)),
            ((2560, 2560), Ok(None)),
            ((800, 600), Ok(Some(Flaw::Small))),
            ((1400, 2000), Ok(Some(Flaw::Tall))),
            ((4000, 1000), Ok(Some(Flaw::Wide))),
            ((1080, 1920), Err(Unfit::TooTall)),
            ((6000, 1000), Err(Unfit::TooWide)),
            ((400, 300), Err(Unfit::TooSmall)),
            ((0, 0), Err(Unfit::TooTall)),
        ];
        for ((width, height), expected) in expected {
            let is = fits(width, height).map(|()| flaw(width, height));
            assert_eq!(is, expected, "{width} × {height}");
        }
    }

    #[test]
    fn vrx_keeps_a_smaller_copy_and_leaves_the_file_alone() {
        let folder = Folder::new("copy");
        let from = folder.with("mine.png", &plain(4000, 2000));
        let before = fs::read(&from).unwrap();
        let kept = folder.0.join("kept");
        let ready = take_in(&from, Some(&kept)).ok().unwrap();
        assert_eq!(ready.flaw, None);
        let dots = |ready: &Ready| ready.picture.as_bytes(0).unwrap().len() / 4;
        assert_eq!(dots(&ready), 2560 * 1280);
        assert_eq!(fs::read(&from).unwrap(), before);
        let is_photo = image::guess_format(&fs::read(&kept).unwrap());
        assert_eq!(is_photo.unwrap(), ImageFormat::Jpeg);
        let again = read(&kept).unwrap().ok().unwrap();
        assert_eq!(dots(&again), 2560 * 1280);
        assert!(read(&folder.0.join("nothing")).is_none());
    }

    #[test]
    fn a_see_through_picture_stays_that_way() {
        let folder = Folder::new("holes");
        let glass = RgbaImage::from_pixel(1300, 800, Rgba([1, 2, 3, 90]));
        let from = folder.with("glass.png", &glass.into());
        let kept = folder.0.join("kept");
        take_in(&from, Some(&kept)).ok().unwrap();
        let kept = image::load_from_memory(&fs::read(&kept).unwrap()).unwrap();
        assert!(kept.color().has_alpha());
    }

    #[test]
    fn only_a_damaged_copy_is_worth_a_word() {
        let folder = Folder::new("damaged");
        let kept = folder.0.join("kept");
        assert!(read(&kept).is_none());
        save(&kept, &plain(1300, 800)).unwrap();
        assert!(read(&kept).unwrap().is_ok());
        fs::write(&kept, "damaged").unwrap();
        assert_eq!(read(&kept).unwrap().err(), Some(Unfit::Damaged));
    }

    #[test]
    fn what_is_no_picture_is_turned_away() {
        let folder = Folder::new("other");
        let note = folder.0.join("note.png");
        fs::write(&note, "not a picture").unwrap();
        let broken = folder.with("broken.png", &plain(1300, 800));
        let half = fs::read(&broken).unwrap();
        fs::write(&broken, &half[..half.len() / 2]).unwrap();
        let expected = [
            (note, Unfit::OtherFile),
            (broken, Unfit::Unreadable),
            (folder.0.clone(), Unfit::Unreadable),
            (folder.0.join("nothing.png"), Unfit::Unreadable),
            (folder.with("tall.png", &plain(700, 1400)), Unfit::TooTall),
        ];
        for (file, expected) in expected {
            assert_eq!(take_in(&file, None).err(), Some(expected), "{file:?}");
        }
        let somewhere = folder.with("fine.png", &plain(1300, 800));
        let not_a_folder = somewhere.join("kept");
        assert_eq!(
            take_in(&somewhere, Some(&not_a_folder)).err(),
            Some(Unfit::NotSaved)
        );
    }
}
