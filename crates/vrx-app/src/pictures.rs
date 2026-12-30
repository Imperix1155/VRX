//! Pictures of people, worlds and groups. They load when something on screen
//! wants them, get as small as they are shown, and stay on this computer for a
//! while.
//!
//! Pages ask [`Pictures::get`] each time they draw. Until a picture is there,
//! they draw what they have without it.

use std::{
    cell::RefCell,
    collections::{BTreeMap, HashMap},
    fmt::Write,
    fs,
    io::{self, Cursor, Write as _},
    mem,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, PoisonError},
    time::{Duration, Instant, SystemTime},
};

use gpui::{App, ImageSource, Pixels, RenderImage, px};
use image::{
    DynamicImage, Frame, ImageFormat, ImageReader, Limits, codecs::jpeg::JpegEncoder,
    imageops::FilterType,
};
use sha2::{Digest, Sha256};
use vrx_core::Platform;
use vrx_platforms::{
    Problem, Urgency,
    limits::{PICTURE_CACHE, PICTURES_AT_ONCE},
};
use vrx_ui::tokens::{KEPT_LARGE, KEPT_SMALL, KEPT_WIDE};

use crate::{files, link::away, store::Store};

/// The most pixels VRX unpacks a picture to, on one side and in memory.
const LARGEST_SIDE: u32 = 8192;
const LARGEST_IN_MEMORY: u64 = 256 * 1024 * 1024;
/// The most memory that unpacked pictures take. The ones not seen for longest go
/// first, but nothing that was just on screen.
const MEMORY_MOST: usize = 64 * 1024 * 1024;
const JUST_SEEN: Duration = Duration::from_secs(5);
/// How much of the disk they take, and in how many files.
const DISK_MOST: u64 = 128 * 1024 * 1024;
const FILES_MOST: usize = 4000;
/// How long a picture that did not load is left out. The second is for one that
/// the platform does not have.
const AGAIN_AFTER: Duration = Duration::from_secs(60);
const GONE_FOR: Duration = Duration::from_secs(60 * 60);
/// The most that wait. Whatever was asked for first is let go: by now it is far
/// from what the user looks at.
const WAITING_MOST: usize = 200;
const JPEG_QUALITY: u8 = 88;

/// How large a picture is shown.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Shown {
    /// Round, or a small square.
    Small,
    /// On a card or over details.
    Large,
    /// On a card that is wide, because the window is.
    Wide,
}

impl Shown {
    /// On a card of this width.
    pub fn on_card(width: Pixels) -> Self {
        if width > px(KEPT_LARGE.0) {
            Self::Wide
        } else {
            Self::Large
        }
    }

    const fn kept_at(self) -> (f32, f32) {
        match self {
            Self::Small => KEPT_SMALL,
            Self::Large => KEPT_LARGE,
            Self::Wide => KEPT_WIDE,
        }
    }

    /// As which one its copy is on the disk. The one for a wide card serves every card, so
    /// nobody is asked again when the window gets wider.
    const fn saved_as(self) -> Self {
        match self {
            Self::Small => Self::Small,
            Self::Large | Self::Wide => Self::Wide,
        }
    }
}

/// One picture in one size.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
struct Wanted {
    platform: Platform,
    /// Who wants it. Somebody else may not be allowed to see it.
    account: Arc<str>,
    address: Arc<str>,
    shown: Shown,
}

impl Wanted {
    /// The same picture for a card of another width. Both are made from one saved copy.
    fn other_copy(&self) -> Option<Self> {
        let shown = match self.shown {
            Shown::Small => return None,
            Shown::Large => Shown::Wide,
            Shown::Wide => Shown::Large,
        };
        Some(Self {
            shown,
            ..self.clone()
        })
    }
}

enum Kept {
    /// The drawing that asked for it last.
    Waiting(u64),
    Loading,
    Here {
        picture: Arc<RenderImage>,
        bytes: usize,
        seen: Instant,
    },
    Missing {
        until: Instant,
    },
}

struct Shelf {
    /// Whose pictures these are.
    whose: BTreeMap<Platform, Arc<str>>,
    kept: HashMap<Wanted, Kept>,
    /// The next one is last.
    waiting: Vec<Wanted>,
    loading: BTreeMap<Platform, usize>,
    bytes: usize,
    /// How many of the screen's dots make one of VRX's.
    scale: f32,
    /// Counts the drawings of the window.
    drawing: u64,
}

impl Shelf {
    /// A picture that is in memory, for somebody who draws it now.
    fn here(&mut self, wanted: &Wanted) -> Option<ImageSource> {
        match self.kept.get_mut(wanted)? {
            Kept::Here { picture, seen, .. } => {
                *seen = Instant::now();
                Some(ImageSource::Render(picture.clone()))
            }
            Kept::Waiting(_) | Kept::Loading | Kept::Missing { .. } => None,
        }
    }

    /// The place in `waiting` of the picture that loads next: the one that was asked for last.
    fn next_to_load(&self, has_room: impl Fn(Platform) -> bool) -> Option<usize> {
        // While one copy is on its way, the other one waits for what that one saves.
        let is_coming = |one: &Wanted| {
            let other = one.other_copy();
            other.is_some_and(|other| matches!(self.kept.get(&other), Some(Kept::Loading)))
        };
        let mut waiting = self.waiting.iter();
        waiting.rposition(|one| has_room(one.platform) && !is_coming(one))
    }

    /// Lets go of what does not stay, and gives back the pictures in it.
    fn keep(&mut self, stays: impl Fn(&Wanted, &Kept) -> bool) -> Vec<Arc<RenderImage>> {
        let mut gone = Vec::new();
        self.kept.retain(|wanted, kept| {
            let stays = stays(wanted, kept);
            if let Kept::Here { picture, bytes, .. } = kept
                && !stays
            {
                self.bytes -= *bytes;
                gone.push(picture.clone());
            }
            stays
        });
        let kept = &self.kept;
        self.waiting
            .retain(|wanted| matches!(kept.get(wanted), Some(Kept::Waiting(_))));
        gone
    }

    /// The window was drawn. What it did not ask for again is not on screen anymore, so
    /// nobody has to be asked for it.
    fn end_drawing(&mut self) {
        let now = self.drawing;
        self.drawing += 1;
        if self.waiting.is_empty() {
            return;
        }
        // There is no picture in what waits.
        self.keep(|_, kept| match kept {
            Kept::Waiting(drawing) => *drawing == now,
            Kept::Loading | Kept::Here { .. } | Kept::Missing { .. } => true,
        });
    }

    /// Forgets the pictures that were missing and can be asked for again.
    fn forget_missing(&mut self, now: Instant) {
        self.kept
            .retain(|_, kept| !matches!(kept, Kept::Missing { until } if *until <= now));
    }

    /// Takes in the scale of the screen that the window is on now, and gives back the
    /// pictures that would be sharper there if VRX got them again.
    fn move_to(&mut self, scale: f32) -> Vec<Arc<RenderImage>> {
        #[expect(
            clippy::float_cmp,
            reason = "it is the same number until the window moves"
        )]
        if self.scale == scale {
            return Vec::new();
        }
        let before = mem::replace(&mut self.scale, scale);
        self.keep(|wanted, kept| match kept {
            Kept::Here { picture, .. } => !can_be_sharper(picture, wanted.shown, before, scale),
            // One that is missing is so on every screen.
            Kept::Waiting(_) | Kept::Loading | Kept::Missing { .. } => true,
        })
    }
}

pub struct Pictures {
    shelf: RefCell<Shelf>,
    /// `None` keeps nothing after VRX closes.
    folder: Option<PathBuf>,
    /// Whoever writes or deletes pictures on the disk holds it.
    disk: Arc<Mutex<()>>,
}

impl Pictures {
    pub fn new(folder: Option<PathBuf>) -> Self {
        Self {
            shelf: RefCell::new(Shelf {
                whose: BTreeMap::new(),
                kept: HashMap::new(),
                waiting: Vec::new(),
                loading: BTreeMap::new(),
                bytes: 0,
                scale: 1.0,
                drawing: 0,
            }),
            folder,
            disk: Arc::default(),
        }
    }

    /// The picture at this address when it is in memory. Nobody is asked for it.
    pub fn here(
        &self,
        platform: Platform,
        address: Option<&str>,
        shown: Shown,
    ) -> Option<ImageSource> {
        let mut shelf = self.shelf.borrow_mut();
        let wanted = Wanted {
            platform,
            account: shelf.whose.get(&platform)?.clone(),
            address: address?.into(),
            shown,
        };
        shelf.here(&wanted)
    }

    /// The picture at this address when it is there. If not, it is on its way,
    /// and the window is drawn again when it comes. Until then, a smaller copy
    /// stands in for a wide one.
    pub fn get(
        &self,
        platform: Platform,
        address: Option<&str>,
        shown: Shown,
    ) -> Option<ImageSource> {
        let now = Instant::now();
        let shelf = &mut *self.shelf.borrow_mut();
        let drawing = shelf.drawing;
        let wanted = Wanted {
            platform,
            account: shelf.whose.get(&platform)?.clone(),
            address: address?.into(),
            shown,
        };
        if let Some(picture) = shelf.here(&wanted) {
            return Some(picture);
        }
        let other = wanted.other_copy();
        let stand_in = other.as_ref().and_then(|other| shelf.here(other));
        // A wider copy looks as good, so nobody has to be asked.
        if shown == Shown::Large && stand_in.is_some() {
            return stand_in;
        }
        let is_missing = |copy: &Wanted| match shelf.kept.get(copy) {
            Some(Kept::Missing { until }) => now < *until,
            Some(Kept::Waiting(_) | Kept::Loading | Kept::Here { .. }) | None => false,
        };
        if is_missing(&wanted) || other.as_ref().is_some_and(is_missing) {
            return stand_in;
        }
        match shelf.kept.get_mut(&wanted) {
            Some(Kept::Waiting(last)) => {
                *last = drawing;
                return stand_in;
            }
            Some(Kept::Loading | Kept::Here { .. }) => return stand_in,
            Some(Kept::Missing { .. }) | None => {}
        }
        shelf.kept.insert(wanted.clone(), Kept::Waiting(drawing));
        shelf.waiting.push(wanted);
        if shelf.waiting.len() > WAITING_MOST {
            let first = shelf.waiting.remove(0);
            shelf.kept.remove(&first);
        }
        stand_in
    }

    /// Whether the picture at this address did not load, so that another one can stand in
    /// for it.
    pub fn is_missing(&self, platform: Platform, address: &str, shown: Shown) -> bool {
        let shelf = self.shelf.borrow();
        let is_it = |wanted: &Wanted| {
            wanted.platform == platform && *wanted.address == *address && wanted.shown == shown
        };
        let mut kept = shelf.kept.iter();
        kept.any(|(wanted, kept)| is_it(wanted) && matches!(kept, Kept::Missing { .. }))
    }

    /// Gets what was asked for while drawing. `scale` is the window's.
    pub fn load(cx: &mut App, scale: f32) {
        let soft = {
            let shelf = &mut *Store::of(cx).pictures.shelf.borrow_mut();
            shelf.end_drawing();
            shelf.move_to(scale)
        };
        if !soft.is_empty() {
            // The next drawing asks for them again.
            cx.refresh_windows();
        }
        drop_all(cx, soft);
        while load_one(cx) {}
        make_room(cx);
    }

    /// Lets go of the pictures of whoever was signed in on a platform, and shows
    /// those of `account` from now on.
    pub fn belong_to(cx: &mut App, platform: Platform, account: Option<&str>) {
        let gone = Store::of(cx).pictures.change_hands(platform, account);
        drop_all(cx, gone);
    }

    /// Lets go of every picture in memory, because no window shows them. The copies
    /// on the disk stay.
    pub fn let_go(cx: &App) {
        let shelf = &mut *Store::of(cx).pictures.shelf.borrow_mut();
        shelf.waiting.clear();
        shelf.bytes = 0;
        // Those that load right now come anyway.
        shelf
            .kept
            .retain(|_, kept| matches!(kept, Kept::Loading | Kept::Missing { .. }));
    }

    fn change_hands(&self, platform: Platform, account: Option<&str>) -> Vec<Arc<RenderImage>> {
        let mut shelf = self.shelf.borrow_mut();
        match account {
            Some(account) => shelf.whose.insert(platform, account.into()),
            None => shelf.whose.remove(&platform),
        };
        shelf.keep(|wanted, kept| wanted.platform != platform || matches!(kept, Kept::Loading))
    }

    /// Deletes the saved copies of a platform's pictures. Its link has to be gone,
    /// or some that load right now stay.
    pub fn delete(cx: &App, platform: Platform) {
        let pictures = &Store::of(cx).pictures;
        let Some(all) = &pictures.folder else {
            return;
        };
        let (folder, disk) = (folder_of(all, platform), pictures.disk.clone());
        let remove = move || {
            let _alone = disk.lock().unwrap_or_else(PoisonError::into_inner);
            fs::remove_dir_all(folder).ok()
        };
        away(cx, remove).detach();
    }

    /// Takes away files that are too old or too many, and forgets what nobody needs to
    /// remember anymore.
    pub fn tidy(cx: &App) {
        let pictures = &Store::of(cx).pictures;
        pictures.shelf.borrow_mut().forget_missing(Instant::now());
        if let Some(folder) = pictures.folder.clone() {
            away(cx, move || tidy(&folder)).detach();
        }
    }
}

pub fn drop_all(cx: &mut App, gone: Vec<Arc<RenderImage>>) {
    if gone.is_empty() {
        return;
    }
    // What is on screen right now may still be drawn once more.
    cx.defer(move |cx| {
        for picture in gone {
            cx.drop_image(picture, None);
        }
    });
}

/// Starts on the picture that was asked for last. `false` when there is none, or
/// enough are on their way.
fn load_one(cx: &mut App) -> bool {
    let store = Store::of(cx);
    let shelf = &mut *store.pictures.shelf.borrow_mut();
    let has_room = |platform: Platform| {
        let loading = shelf.loading.get(&platform).copied().unwrap_or_default();
        loading < PICTURES_AT_ONCE && store.links.list(platform).is_some()
    };
    let Some(next) = shelf.next_to_load(has_room) else {
        return false;
    };
    let wanted = shelf.waiting.remove(next);
    let platform = wanted.platform;
    let caller = store.links.caller(platform, Urgency::Later);
    let caller = caller.filter(|(_, by)| *by.session.account.id == *wanted.account);
    let Some((adapter, by)) = caller else {
        shelf.kept.remove(&wanted);
        return true;
    };
    shelf.kept.insert(wanted.clone(), Kept::Loading);
    *shelf.loading.entry(platform).or_default() += 1;
    let (mut shown, scale) = (wanted.shown, shelf.scale);
    let saved_size = dots_of(shown.saved_as(), scale);
    let folder = store.pictures.folder.as_ref();
    let file = folder.map(|all| file_of(all, &wanted, saved_size));
    let address = wanted.address.clone();
    let (disk, stop) = (store.pictures.disk.clone(), by.stop.clone());
    let picture = away(cx, move || {
        let saved = file.as_deref().and_then(saved);
        let picture = match saved {
            Some(picture) => picture,
            None => {
                let sent = adapter.picture(&by, &address)?;
                let picture = unpack(&sent).ok_or(Problem::Unexpected)?;
                let picture = shrink(picture, saved_size);
                let is_saved = file.is_some_and(|file| {
                    let _alone = disk.lock().unwrap_or_else(PoisonError::into_inner);
                    // After a sign-out nothing new may be there.
                    !by.stop.is_stopped() && save(&file, &picture).is_ok()
                });
                if !is_saved {
                    // Then the copy for every card stays in memory, so that a wider one does
                    // not ask again.
                    shown = shown.saved_as();
                }
                picture
            }
        };
        let picture = on_screen(shrink(picture, dots_of(shown, scale)));
        Ok((picture, shown))
    });
    cx.spawn(async move |cx| {
        let picture = picture.await;
        cx.update(|cx| {
            let now = Instant::now();
            let mut shelf = Store::of(cx).pictures.shelf.borrow_mut();
            if let Some(loading) = shelf.loading.get_mut(&platform) {
                *loading -= 1;
            }
            shelf.kept.remove(&wanted);
            let missing = |after| Kept::Missing { until: now + after };
            let picture = picture.and_then(|(picture, shown)| {
                // The window may be on another screen by now.
                let is_soft = can_be_sharper(&picture.0, shown, scale, shelf.scale);
                let is_wanted = !stop.is_stopped() && !is_soft;
                is_wanted
                    .then_some((picture, shown))
                    .ok_or(Problem::Stopped)
            });
            let (shown, kept) = match picture {
                Ok(((picture, bytes), shown)) => {
                    shelf.bytes += bytes;
                    let here = Kept::Here {
                        picture: Arc::new(picture),
                        bytes,
                        seen: now,
                    };
                    (shown, here)
                }
                Err(Problem::Stopped) => {
                    drop(shelf);
                    cx.refresh_windows();
                    return;
                }
                Err(problem) if problem.passes() || problem == Problem::Ended => {
                    (wanted.shown, missing(AGAIN_AFTER))
                }
                Err(_) => (wanted.shown, missing(GONE_FOR)),
            };
            shelf.kept.insert(Wanted { shown, ..wanted }, kept);
            drop(shelf);
            // Drawing asks for the next ones.
            cx.refresh_windows();
        });
    })
    .detach();
    true
}

fn make_room(cx: &mut App) {
    let now = Instant::now();
    let mut shelf = Store::of(cx).pictures.shelf.borrow_mut();
    if shelf.bytes <= MEMORY_MOST {
        return;
    }
    let mut old: Vec<(Instant, Wanted)> = shelf
        .kept
        .iter()
        .filter_map(|(wanted, kept)| match kept {
            Kept::Here { seen, .. } if now.duration_since(*seen) > JUST_SEEN => {
                Some((*seen, wanted.clone()))
            }
            Kept::Here { .. } | Kept::Waiting(_) | Kept::Loading | Kept::Missing { .. } => None,
        })
        .collect();
    old.sort_by_key(|(seen, _)| *seen);
    let mut gone = Vec::new();
    for (_, wanted) in old {
        if shelf.bytes <= MEMORY_MOST {
            break;
        }
        if let Some(Kept::Here { picture, bytes, .. }) = shelf.kept.remove(&wanted) {
            shelf.bytes -= bytes;
            gone.push(picture);
        }
    }
    drop(shelf);
    drop_all(cx, gone);
}

fn dots(size: f32, scale: f32) -> u32 {
    let dots = (size * scale).ceil().clamp(1.0, 2048.0);
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "it is a small whole number above zero"
    )]
    let dots = dots as u32;
    dots
}

/// Which size a picture is made in.
fn dots_of(shown: Shown, scale: f32) -> (u32, u32) {
    let (width, height) = shown.kept_at();
    (dots(width, scale), dots(height, scale))
}

/// Whether a picture that was made for one scale is too small for another one, and only
/// because VRX made it smaller. One that came like that does not get better.
fn can_be_sharper(picture: &RenderImage, shown: Shown, before: f32, now: f32) -> bool {
    let has = RenderImage::size(picture, 0);
    let fills = |scale| {
        let (width, height) = dots_of(shown, scale);
        has.width.0.cast_unsigned() >= width && has.height.0.cast_unsigned() >= height
    };
    fills(before) && !fills(now)
}

fn unpack(sent: &[u8]) -> Option<DynamicImage> {
    let mut reader = ImageReader::new(Cursor::new(sent))
        .with_guessed_format()
        .ok()?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(LARGEST_SIDE);
    limits.max_image_height = Some(LARGEST_SIDE);
    limits.max_alloc = Some(LARGEST_IN_MEMORY);
    reader.limits(limits);
    reader.decode().ok()
}

/// Makes a picture as small as it is shown. It still fills all of `size`, so what
/// sticks out is cut off when it is drawn.
fn shrink(picture: DynamicImage, size: (u32, u32)) -> DynamicImage {
    let (width, height) = size;
    let share = |wanted: u32, has: u32| f64::from(wanted) / f64::from(has.max(1));
    let share = share(width, picture.width()).max(share(height, picture.height()));
    if share >= 1.0 {
        return picture;
    }
    // One long strip would still be larger than anyone needs.
    let most = |wanted: u32| wanted.saturating_mul(4);
    let of = |has: u32, most: u32| {
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "it only gets smaller"
        )]
        let size = (f64::from(has) * share).round() as u32;
        size.clamp(1, most)
    };
    let (width, height) = (
        of(picture.width(), most(width)),
        of(picture.height(), most(height)),
    );
    picture.resize_exact(width, height, FilterType::Triangle)
}

/// As the window draws it, and how many bytes that is.
pub fn on_screen(picture: DynamicImage) -> (RenderImage, usize) {
    let mut picture = picture.into_rgba8();
    for dot in picture.pixels_mut() {
        dot.0.swap(0, 2);
    }
    let bytes = picture.as_raw().len();
    (RenderImage::new(vec![Frame::new(picture)]), bytes)
}

fn folder_of(all: &Path, platform: Platform) -> PathBuf {
    all.join(platform.info().acronym)
}

fn file_of(all: &Path, wanted: &Wanted, (width, height): (u32, u32)) -> PathBuf {
    let hash = Sha256::new().chain_update(wanted.account.as_bytes());
    let hash = hash.chain_update("\n");
    let hash = hash.chain_update(wanted.address.as_bytes()).finalize();
    let mut name = String::new();
    for byte in hash {
        write!(name, "{byte:02x}").ok();
    }
    folder_of(all, wanted.platform).join(format!("{name}-{width}x{height}"))
}

fn is_fresh(at: SystemTime) -> bool {
    at.elapsed().is_ok_and(|passed| passed < PICTURE_CACHE)
}

fn saved(file: &Path) -> Option<DynamicImage> {
    let at = fs::metadata(file).ok()?.modified().ok()?;
    if !is_fresh(at) {
        return None;
    }
    image::load_from_memory(&fs::read(file).ok()?).ok()
}

/// Writes it to another file first, so that nobody ever reads half of one.
pub fn save(file: &Path, picture: &DynamicImage) -> io::Result<()> {
    let mut packed = Vec::new();
    let has_holes = picture.color().has_alpha();
    let is_packed = if has_holes {
        picture.write_to(&mut Cursor::new(&mut packed), ImageFormat::Png)
    } else {
        let encoder = JpegEncoder::new_with_quality(&mut packed, JPEG_QUALITY);
        picture.to_rgb8().write_with_encoder(encoder)
    };
    is_packed.map_err(io::Error::other)?;
    if let Some(folder) = file.parent() {
        files::make_folder(folder)?;
    }
    let unfinished = file.with_extension("new");
    files::empty(&unfinished)?.write_all(&packed)?;
    fs::rename(unfinished, file)
}

/// Whatever cannot be read or deleted right now keeps none of the others.
fn tidy(all: &Path) {
    let mut files = Vec::new();
    for &platform in Platform::ALL {
        let inside = fs::read_dir(folder_of(all, platform));
        for file in inside.into_iter().flatten().flatten() {
            let about = file.metadata();
            if let Ok((at, size)) = about.and_then(|it| Ok((it.modified()?, it.len()))) {
                files.push((at, size, file.path()));
            }
        }
    }
    // The newest first.
    files.sort_by_key(|(at, ..)| std::cmp::Reverse(*at));
    let mut bytes = 0;
    for (index, (at, size, file)) in files.iter().enumerate() {
        bytes += size;
        if !is_fresh(*at) || bytes > DISK_MOST || index >= FILES_MOST {
            fs::remove_file(file).ok();
        }
    }
}

#[cfg(test)]
mod tests {
    use image::{Rgb, RgbImage, Rgba, RgbaImage};

    use super::*;

    fn packed(picture: &DynamicImage) -> Vec<u8> {
        let mut packed = Vec::new();
        picture
            .write_to(&mut Cursor::new(&mut packed), ImageFormat::Png)
            .unwrap();
        packed
    }

    #[test]
    fn a_picture_gets_as_small_as_it_is_shown_and_still_fills_its_place() {
        let wide = DynamicImage::from(RgbImage::from_pixel(1200, 400, Rgb([9, 8, 7])));
        let small = shrink(unpack(&packed(&wide)).unwrap(), (100, 100));
        assert_eq!((small.width(), small.height()), (300, 100));
        // One that is smaller already stays as it is.
        let tiny = DynamicImage::from(RgbImage::new(20, 20));
        let same = shrink(tiny, (100, 100));
        assert_eq!((same.width(), same.height()), (20, 20));
        assert!(unpack(b"not a picture").is_none());
    }

    #[test]
    fn colors_are_as_the_window_wants_them() {
        let red = DynamicImage::from(RgbaImage::from_pixel(2, 1, Rgba([200, 10, 20, 255])));
        let (picture, bytes) = on_screen(red);
        assert_eq!(bytes, 8);
        assert_eq!(&picture.as_bytes(0).unwrap()[..4], [20, 10, 200, 255]);
    }

    const PLATFORM: Platform = Platform::ALL[0];

    fn wanted(account: &str, address: &str) -> Wanted {
        Wanted {
            platform: PLATFORM,
            account: account.into(),
            address: address.into(),
            shown: Shown::Small,
        }
    }

    fn put(shelf: &mut Shelf, wanted: Wanted, side: u32) {
        let (picture, bytes) = on_screen(DynamicImage::from(RgbImage::new(side, side)));
        let here = Kept::Here {
            picture: Arc::new(picture),
            bytes,
            seen: Instant::now(),
        };
        shelf.bytes += bytes;
        shelf.kept.insert(wanted, here);
    }

    /// Also when both know the address of a picture.
    #[test]
    fn nobody_gets_the_pictures_of_another_account() {
        let (me, address) = ("me", "https://example.com/a.png");
        let pictures = Pictures::new(None);
        let get = || {
            pictures
                .get(PLATFORM, Some(address), Shown::Small)
                .is_some()
        };
        assert!(!get() && pictures.shelf.borrow().waiting.is_empty());
        let put = || put(&mut pictures.shelf.borrow_mut(), wanted(me, address), 2);
        pictures.change_hands(PLATFORM, Some(me));
        let here = || pictures.here(PLATFORM, Some(address), Shown::Small);
        assert!(here().is_none() && pictures.shelf.borrow().waiting.is_empty());
        put();
        assert!(here().is_some());
        assert!(get());
        assert_eq!(pictures.change_hands(PLATFORM, Some("Kai")).len(), 1);
        assert_eq!(pictures.shelf.borrow().bytes, 0);
        assert!(!get());
        // One that was on its way arrives late.
        put();
        assert!(!get());
    }

    /// Whoever scrolls past hundreds of friends does not have VRX ask for all of them.
    #[test]
    fn only_what_is_still_on_screen_is_asked_for() {
        let pictures = Pictures::new(None);
        pictures.change_hands(PLATFORM, Some("me"));
        let draws = |addresses: &[&str]| {
            for address in addresses {
                pictures.get(PLATFORM, Some(address), Shown::Small);
            }
            let mut shelf = pictures.shelf.borrow_mut();
            shelf.end_drawing();
            let waiting = shelf.waiting.iter().map(|one| one.address.to_string());
            (waiting.collect::<Vec<_>>(), shelf.kept.len())
        };
        assert_eq!(
            draws(&["a", "b", "c"]),
            (["a", "b", "c"].map(Into::into).into(), 3)
        );
        assert_eq!(draws(&["c", "d"]), (["c", "d"].map(Into::into).into(), 2));
        assert_eq!(draws(&["a"]), (["a".into()].into(), 1));
        assert_eq!(draws(&[]), (Vec::new(), 0));
    }

    #[test]
    fn a_screen_with_a_larger_scale_gets_sharper_pictures() {
        let pictures = Pictures::new(None);
        let shelf = &mut *pictures.shelf.borrow_mut();
        let (side, _) = dots_of(Shown::Small, 1.0);
        put(shelf, wanted("me", "made smaller"), side);
        put(shelf, wanted("me", "came small"), side - 1);
        put(shelf, wanted("me", "large enough"), side * 2);
        assert_eq!(shelf.move_to(1.0).len(), 0);
        assert_eq!(shelf.move_to(2.0).len(), 1);
        assert!(!shelf.kept.contains_key(&wanted("me", "made smaller")));
        assert_eq!(shelf.move_to(1.0).len(), 0);
        assert_eq!(shelf.move_to(2.0).len(), 0, "they are sharp enough");
        let left = shelf.keep(|_, _| false);
        assert_eq!((left.len(), shelf.bytes), (2, 0));
    }

    /// Whoever moves the window between two screens does not have VRX ask each time.
    #[test]
    fn a_missing_picture_is_missing_on_every_screen() {
        let pictures = Pictures::new(None);
        pictures.change_hands(PLATFORM, Some("me"));
        let until = Instant::now() + GONE_FOR;
        let gone = wanted("me", "gone");
        let shelf = || pictures.shelf.borrow_mut();
        shelf().kept.insert(gone.clone(), Kept::Missing { until });
        for scale in [1.5, 2.0, 1.0] {
            assert_eq!(shelf().move_to(scale).len(), 0);
            let picture = pictures.get(PLATFORM, Some("gone"), Shown::Small);
            assert!(picture.is_none() && shelf().waiting.is_empty(), "{scale}");
        }
        shelf().forget_missing(until.checked_sub(Duration::from_secs(1)).unwrap());
        assert!(shelf().kept.contains_key(&gone));
        shelf().forget_missing(until);
        assert!(shelf().kept.is_empty(), "or they add up");
    }

    /// A card that gets wider shows what is there until the sharper copy comes. One that gets
    /// narrower has nobody asked again.
    #[test]
    fn a_wide_card_has_its_own_copy() {
        let widest = px(KEPT_LARGE.0);
        assert_eq!(Shown::on_card(widest), Shown::Large);
        assert_eq!(Shown::on_card(widest * 1.1), Shown::Wide);
        let copy = |address, shown| Wanted {
            shown,
            ..wanted("me", address)
        };
        let pictures = Pictures::new(None);
        pictures.change_hands(PLATFORM, Some("me"));
        for (address, shown) in [("a", Shown::Large), ("b", Shown::Wide)] {
            put(&mut pictures.shelf.borrow_mut(), copy(address, shown), 2);
        }
        let is_there = |address, shown| pictures.get(PLATFORM, Some(address), shown).is_some();
        assert!(is_there("a", Shown::Large) && is_there("b", Shown::Wide));
        assert!(is_there("b", Shown::Large));
        assert!(pictures.shelf.borrow().waiting.is_empty());
        for _ in 0..2 {
            assert!(is_there("a", Shown::Wide));
            assert_eq!(pictures.shelf.borrow().waiting, [copy("a", Shown::Wide)]);
        }
        assert!(pictures.shelf.borrow().next_to_load(|_| true).is_some());
    }

    /// Also when it is on its way for a card of another width, or was not there for that one.
    #[test]
    fn a_picture_is_asked_for_once() {
        let copy = |shown| Wanted {
            shown,
            ..wanted("me", "a")
        };
        for (before, now) in [(Shown::Large, Shown::Wide), (Shown::Wide, Shown::Large)] {
            let pictures = Pictures::new(None);
            pictures.change_hands(PLATFORM, Some("me"));
            let is = |kept| pictures.shelf.borrow_mut().kept.insert(copy(before), kept);
            let next = || {
                assert!(pictures.get(PLATFORM, Some("a"), now).is_none());
                pictures.shelf.borrow().next_to_load(|_| true)
            };
            let until = Instant::now() + GONE_FOR;
            is(Kept::Missing { until });
            assert_eq!(next(), None, "{now:?}");
            is(Kept::Loading);
            assert_eq!(next(), None, "{now:?}");
            pictures.shelf.borrow_mut().kept.remove(&copy(before));
            assert_eq!(next(), Some(0), "{now:?}");
        }
    }

    /// Otherwise VRX would ask for a picture again each time a card gets wider.
    #[test]
    fn a_saved_copy_is_large_enough_for_every_card() {
        for shown in [Shown::Small, Shown::Large, Shown::Wide] {
            for scale in [1.0, 1.25, 1.5, 2.0] {
                let ((width, height), saved) =
                    (dots_of(shown, scale), dots_of(shown.saved_as(), scale));
                assert!(saved.0 >= width && saved.1 >= height, "{shown:?}, {scale}");
            }
        }
    }

    #[test]
    fn a_saved_picture_comes_back_and_does_not_stay_forever() {
        let all = std::env::temp_dir().join(format!("vrx-pictures-{}", std::process::id()));
        let file = |account, address| file_of(&all, &wanted(account, address), (64, 64));
        let (a, b) = ("https://example.com/a.png", "https://example.com/b.png");
        let (file, other) = (file("me", a), [file("me", b), file("somebody else", a)]);
        assert!(!other.contains(&file));
        let [other, _] = other;
        assert!(saved(&file).is_none());
        for picture in [
            DynamicImage::from(RgbImage::new(4, 3)),
            DynamicImage::from(RgbaImage::new(4, 3)),
        ] {
            save(&file, &picture).unwrap();
            let back = saved(&file).unwrap();
            assert_eq!((back.width(), back.height()), (4, 3));
            assert_eq!(back.color().has_alpha(), picture.color().has_alpha());
        }
        save(&other, &DynamicImage::from(RgbImage::new(4, 3))).unwrap();
        let long_ago = SystemTime::now() - PICTURE_CACHE - Duration::from_secs(1);
        let opened = fs::File::options().write(true).open(&other).unwrap();
        opened.set_modified(long_ago).unwrap();
        drop(opened);
        assert!(saved(&other).is_none());
        // Something else lies there, and something that cannot be deleted has its turn first.
        let stray = all.join("stray");
        fs::write(&stray, "").unwrap();
        if cfg!(unix) {
            let folder = file.with_file_name("folder");
            fs::create_dir(&folder).unwrap();
            let folder = fs::File::open(folder).unwrap();
            let a_little_later = long_ago + Duration::from_millis(500);
            folder.set_modified(a_little_later).unwrap();
        }
        tidy(&all);
        assert!(file.exists() && !other.exists() && stray.exists());
        fs::remove_dir_all(all).unwrap();
    }
}
