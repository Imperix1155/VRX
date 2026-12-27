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

use gpui::{App, ImageSource, RenderImage};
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
use vrx_ui::tokens::{KEPT_LARGE, KEPT_SMALL};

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
}

impl Shown {
    const fn kept_at(self) -> (f32, f32) {
        match self {
            Self::Small => KEPT_SMALL,
            Self::Large => KEPT_LARGE,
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
        self.waiting.retain(|wanted| kept.contains_key(wanted));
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
            Kept::Missing { .. } => false,
            Kept::Waiting(_) | Kept::Loading => true,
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
        let shelf = self.shelf.borrow();
        let wanted = Wanted {
            platform,
            account: shelf.whose.get(&platform)?.clone(),
            address: address?.into(),
            shown,
        };
        match shelf.kept.get(&wanted)? {
            Kept::Here { picture, .. } => Some(ImageSource::Render(picture.clone())),
            Kept::Waiting(_) | Kept::Loading | Kept::Missing { .. } => None,
        }
    }

    /// The picture at this address when it is there. If not, it is on its way,
    /// and the window is drawn again when it comes.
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
        match shelf.kept.get_mut(&wanted) {
            Some(Kept::Here { picture, seen, .. }) => {
                *seen = now;
                return Some(ImageSource::Render(picture.clone()));
            }
            Some(Kept::Waiting(last)) => {
                *last = drawing;
                return None;
            }
            Some(Kept::Loading) => return None,
            Some(Kept::Missing { until }) if now < *until => return None,
            Some(Kept::Missing { .. }) | None => {}
        }
        shelf.kept.insert(wanted.clone(), Kept::Waiting(drawing));
        shelf.waiting.push(wanted);
        if shelf.waiting.len() > WAITING_MOST {
            let first = shelf.waiting.remove(0);
            shelf.kept.remove(&first);
        }
        None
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

    /// Takes away files that are too old or too many.
    pub fn tidy(cx: &App) {
        if let Some(folder) = Store::of(cx).pictures.folder.clone() {
            away(cx, move || tidy(&folder).ok()).detach();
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
    let next = shelf.waiting.iter().rposition(|one| has_room(one.platform));
    let Some(next) = next else {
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
    let scale = shelf.scale;
    let size = dots_of(wanted.shown, scale);
    let folder = store.pictures.folder.as_ref();
    let file = folder.map(|all| file_of(all, &wanted, size));
    let address = wanted.address.clone();
    let (disk, stop) = (store.pictures.disk.clone(), by.stop.clone());
    let picture = away(cx, move || {
        let saved = file.as_deref().and_then(saved);
        let picture = match saved {
            Some(picture) => picture,
            None => {
                let sent = adapter.picture(&by, &address)?;
                let picture = shrink(&sent, size).ok_or(Problem::Unexpected)?;
                if let Some(file) = file {
                    let _alone = disk.lock().unwrap_or_else(PoisonError::into_inner);
                    // After a sign-out nothing new may be there.
                    if by.stop.is_stopped() {
                        return Err(Problem::Stopped);
                    }
                    // Without a copy it only loads again next time.
                    save(&file, &picture).ok();
                }
                picture
            }
        };
        Ok(on_screen(picture))
    });
    cx.spawn(async move |cx| {
        let picture = picture.await;
        cx.update(|cx| {
            let now = Instant::now();
            let mut shelf = Store::of(cx).pictures.shelf.borrow_mut();
            if let Some(loading) = shelf.loading.get_mut(&platform) {
                *loading -= 1;
            }
            let missing = |after| Kept::Missing { until: now + after };
            let picture = picture.and_then(|picture| {
                // The window may be on another screen by now.
                let is_soft = can_be_sharper(&picture.0, wanted.shown, scale, shelf.scale);
                let is_wanted = !stop.is_stopped() && !is_soft;
                is_wanted.then_some(picture).ok_or(Problem::Stopped)
            });
            let kept = match picture {
                Ok((picture, bytes)) => {
                    shelf.bytes += bytes;
                    Kept::Here {
                        picture: Arc::new(picture),
                        bytes,
                        seen: now,
                    }
                }
                Err(Problem::Stopped) => {
                    shelf.kept.remove(&wanted);
                    drop(shelf);
                    cx.refresh_windows();
                    return;
                }
                Err(problem) if problem.passes() || problem == Problem::Ended => {
                    missing(AGAIN_AFTER)
                }
                Err(_) => missing(GONE_FOR),
            };
            shelf.kept.insert(wanted, kept);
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

/// Unpacks a picture as large as it is shown. It still fills all of `size`, so
/// what sticks out is cut off when it is drawn.
fn shrink(sent: &[u8], size: (u32, u32)) -> Option<DynamicImage> {
    let mut reader = ImageReader::new(Cursor::new(sent))
        .with_guessed_format()
        .ok()?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(LARGEST_SIDE);
    limits.max_image_height = Some(LARGEST_SIDE);
    limits.max_alloc = Some(LARGEST_IN_MEMORY);
    reader.limits(limits);
    let picture = reader.decode().ok()?;
    let (width, height) = size;
    let share = |wanted: u32, has: u32| f64::from(wanted) / f64::from(has.max(1));
    let share = share(width, picture.width()).max(share(height, picture.height()));
    if share >= 1.0 {
        return Some(picture);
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
    Some(picture.resize_exact(width, height, FilterType::Triangle))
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

fn tidy(all: &Path) -> io::Result<()> {
    let mut files = Vec::new();
    for folder in fs::read_dir(all)? {
        for file in fs::read_dir(folder?.path())? {
            let file = file?;
            let about = file.metadata()?;
            files.push((about.modified()?, about.len(), file.path()));
        }
    }
    // The newest first.
    files.sort_by_key(|(at, ..)| std::cmp::Reverse(*at));
    let mut bytes = 0;
    for (index, (at, size, file)) in files.iter().enumerate() {
        bytes += size;
        if !is_fresh(*at) || bytes > DISK_MOST || index >= FILES_MOST {
            fs::remove_file(file)?;
        }
    }
    Ok(())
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
        let small = shrink(&packed(&wide), (100, 100)).unwrap();
        assert_eq!((small.width(), small.height()), (300, 100));
        // One that is smaller already stays as it is.
        let tiny = DynamicImage::from(RgbImage::new(20, 20));
        let same = shrink(&packed(&tiny), (100, 100)).unwrap();
        assert_eq!((same.width(), same.height()), (20, 20));
        assert!(shrink(b"not a picture", (100, 100)).is_none());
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
        let put = || {
            let (picture, bytes) = on_screen(DynamicImage::from(RgbImage::new(2, 2)));
            let here = Kept::Here {
                picture: Arc::new(picture),
                bytes,
                seen: Instant::now(),
            };
            let mut shelf = pictures.shelf.borrow_mut();
            shelf.bytes += bytes;
            shelf.kept.insert(wanted(me, address), here);
        };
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
        let put = |shelf: &mut Shelf, address: &str, side| {
            let (picture, bytes) = on_screen(DynamicImage::from(RgbImage::new(side, side)));
            let here = Kept::Here {
                picture: Arc::new(picture),
                bytes,
                seen: Instant::now(),
            };
            shelf.bytes += bytes;
            shelf.kept.insert(wanted("me", address), here);
        };
        put(shelf, "made smaller", side);
        put(shelf, "came small", side - 1);
        put(shelf, "large enough", side * 2);
        assert_eq!(shelf.move_to(1.0).len(), 0);
        assert_eq!(shelf.move_to(2.0).len(), 1);
        assert!(!shelf.kept.contains_key(&wanted("me", "made smaller")));
        assert_eq!(shelf.move_to(1.0).len(), 0);
        assert_eq!(shelf.move_to(2.0).len(), 0, "they are sharp enough");
        let left = shelf.keep(|_, _| false);
        assert_eq!((left.len(), shelf.bytes), (2, 0));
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
        tidy(&all).unwrap();
        assert!(file.exists() && !other.exists());
        fs::remove_dir_all(all).unwrap();
    }
}
