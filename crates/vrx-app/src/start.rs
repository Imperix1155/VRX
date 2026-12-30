//! How VRX starts, goes on behind its icon when the window is closed, and ends.

use std::{
    io, mem,
    path::Path,
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    thread,
    time::{Duration, Instant},
};

use anyhow::Result;
use async_channel::{Receiver, Sender};
use gpui::{
    App, Bounds, DisplayId, KeyBinding, Menu, MenuItem, Pixels, PlatformDisplay, Point, QuitMode,
    Size, Task, TitlebarOptions, Window, WindowAppearance, WindowBounds, WindowId, WindowOptions,
    actions, point, prelude::*, px, size,
};
use image::RgbaImage;
use vrx_platforms::SystemVault;
use vrx_ui::{
    Mode, Ui,
    kit::load_keys,
    labels::{Words, words},
    load_fonts,
    tokens::{WINDOW_FRAME, WINDOW_FRAME_ON_MAC, WINDOW_HEIGHT, WINDOW_WIDTH},
};
use vrx_updates::GitHub;

#[cfg(feature = "pretend")]
use crate::pretend::{self, Asked, PretendComputer, PretendReleases};
use crate::{
    accounts::Accounts,
    asks::Asks,
    background::Background,
    backups::Backups,
    history::{self, History},
    knock,
    link::Links,
    logbook,
    pictures::Pictures,
    play::{Computer, Play},
    report,
    settings::{Loaded, Quiet, SettingsFile, Theme, WithComputer, settings_folder},
    shell::Shell,
    startup,
    store::{Parts, Store},
    system,
    tray::{Tray, Wish},
    undone,
    updates::Updates,
};

actions!(vrx, [Escape, Quit]);

/// Whether this is VRX itself, which people install and which newer ones take the place of.
/// Only the workflow `packages.yml` builds that, with `VRX_RELEASED=1`: for a release, and
/// to try out what a release would have. Every other build is a preview: it has a name, a
/// folder and sign-ins of its own, so it can be open beside VRX and never touches it.
pub const IS_RELEASED: bool = option_env!("VRX_RELEASED").is_some();
pub const NAME: &str = if IS_RELEASED { "VRX" } else { "VRX Preview" };
/// What the computer keeps VRX's alerts under, and starts it as. VRX 1 was the same
/// app to the computer, so what it left there is taken over.
pub const IDENTITY: &str = if IS_RELEASED {
    "com.imperix.vrx"
} else {
    "VRX.Preview"
};
const SHOW: Words = words("Show VRX", "VRX を表示");
const HIDE: Words = words("Hide VRX", "VRX を隠す");
const QUIT: Words = words("Quit VRX", "VRX を終了");

/// How often VRX writes down how much it asked the platforms.
const HOUR: Duration = Duration::from_secs(60 * 60);
/// "4 minutes ago" has to move on by itself.
const MINUTE: Duration = Duration::from_secs(60);
/// How long the icon may be missing before VRX shows its window instead. When somebody
/// signs in to their computer, VRX can be there before the panel is.
const ICON_COMES_WITHIN: Duration = Duration::from_secs(20);
/// How long a second VRX waits for one that has the folder and does not answer, because it
/// is just opening or ending, and how many times it tries.
const MEETS_WITHIN: Duration = Duration::from_secs(5);
const TRIES: u32 = 50;

/// Whose the folder is that a VRX opens with.
enum Folder {
    /// This one's, and here are its settings.
    Ours(SettingsFile),
    /// Another VRX has it, and shows itself now.
    Theirs,
    /// This VRX goes on without one, and this is why.
    Nobodys(io::Error),
}

/// Takes the folder, unless another VRX that has it answers `within` that time.
fn take(folder: &Path, within: Duration) -> Folder {
    let began = Instant::now();
    loop {
        let why = match SettingsFile::open(folder) {
            Ok(file) => return Folder::Ours(file),
            Err(why) => why,
        };
        // Whatever the reason is: a VRX that is open shows itself.
        if knock::knock(folder) {
            return Folder::Theirs;
        }
        // Only another VRX lets go of it in a moment.
        let is_taken = why.kind() == io::ErrorKind::WouldBlock;
        if !is_taken || began.elapsed() >= within {
            return Folder::Nobodys(why);
        }
        thread::sleep(MEETS_WITHIN / TRIES);
    }
}

/// What a VRX says to a second one that knocks: whether anybody reads its wish.
fn answers(say: Sender<Wish>) -> impl Fn() -> bool {
    move || say.try_send(Wish::Show).is_ok()
}

/// Everything but the window.
fn set_up(cx: &mut App, parts: Parts) -> Result<()> {
    load_fonts(cx)?;
    load_keys(cx);
    cx.bind_keys([KeyBinding::new("escape", Escape, None)]);
    cx.on_action(|_: &Escape, cx| Store::escape(cx));
    cx.set_global(Ui::default());
    cx.set_global(Store::new(parts));
    Store::show_settings(cx);
    // Another platform on screen may need something nobody asked for yet, another
    // language has other words for the icon, and another theme another title bar.
    cx.observe_global::<Ui>(|cx| {
        Asks::look_after(cx);
        label_icon(cx);
        color_title_bar(cx);
    })
    .detach();
    // VRX says itself when it ends.
    cx.set_quit_mode(QuitMode::Explicit);
    cx.on_window_closed(window_closed).detach();
    // The computer can go to sleep before the first minute is over.
    Links::look_at_the_clocks(cx);
    cx.on_system_wake(Links::wake).detach();
    end_quiet_when_over(cx);
    Store::watch_history(cx);
    Play::watch_for_games(cx);
    cx.spawn(async move |cx| {
        loop {
            cx.background_executor().timer(MINUTE).await;
            cx.update(a_minute_passed);
        }
    })
    .detach();
    Ok(())
}

/// Loads what VRX needs and opens its window. When VRX is open already, that one
/// shows itself and this one ends.
pub fn open_app(cx: &mut App) -> Result<()> {
    let folder = settings_folder();
    let taken = folder.as_ref().map(|folder| take(folder, MEETS_WITHIN));
    let (file, why) = match taken {
        Some(Folder::Ours(file)) => (Some(file), None),
        Some(Folder::Theirs) => {
            cx.quit();
            return Ok(());
        }
        Some(Folder::Nobodys(why)) => (None, Some(why)),
        None => (None, None),
    };
    let cannot_save = file.is_none();
    if let Some(folder) = &folder {
        logbook::open(folder, cannot_save, report::VERSION, &report::system());
    }
    if let Some(why) = why {
        logbook::write_why("The settings cannot be saved", &why);
    }
    // Only one VRX at a time writes there.
    let folder = folder.filter(|_| !cannot_save);
    let (say, wishes) = async_channel::unbounded();
    if let Some(folder) = &folder {
        // Before anything that takes a while: whoever sees nothing yet opens VRX again.
        if let Err(why) = knock::listen(folder, answers(say.clone())) {
            logbook::write_why("A second VRX cannot reach this one", &why);
        }
    }
    let accounts = if cannot_save {
        // Another VRX may be open and signed in already.
        Accounts::nowhere()
    } else {
        Accounts::new(vrx_platforms::adapter, Arc::new(SystemVault::new(NAME)))
    };
    if let Some(folder) = &folder {
        history::forget_leftovers(folder);
    }
    let history = folder.as_ref().map(|folder| folder.join("history.db"));
    let pictures = folder.as_ref().map(|folder| folder.join("pictures"));
    let background = folder.as_ref().map(|folder| folder.join("background"));
    let computer: Arc<dyn Computer> = Arc::new(system::ThisComputer::new(!cannot_save));
    let parts = Parts {
        accounts,
        history: History::open(history.as_deref(), cx),
        pictures: Pictures::new(pictures),
        background: Background::new(background),
        backups: Backups::new(folder.clone()),
        updates: Updates::new(Arc::new(GitHub::default()), computer.pack(), folder.clone()),
        computer,
        loaded: file
            .as_ref()
            .map_or_else(Loaded::for_somebody_new, SettingsFile::load),
        file,
    };
    cx.set_app_identity(IDENTITY, NAME);
    set_up(cx, parts)?;
    Backups::finish_restoring(cx);
    Updates::look_now_and_then(cx);
    cx.global_mut::<Store>().save_failed = cannot_save;
    Store::keep_nothing_from_before(cx);
    Accounts::follow_switches(cx);
    let quit = if cfg!(target_os = "macos") {
        "cmd-q"
    } else {
        "ctrl-q"
    };
    cx.bind_keys([KeyBinding::new(quit, Quit, None)]);
    cx.on_action(|_: &Quit, cx| leave(cx));
    cx.on_app_quit(|cx| {
        stop_answering(cx);
        Store::of(cx).backups.stop_bringing();
        // Windows leaves an icon there when its program is gone without a word.
        cx.global_mut::<Store>().tray = None;
        write_down_requests(cx);
        let install = Updates::at_the_end(cx);
        let finished = Store::finish(cx);
        async move {
            // There is nobody left to tell that it did not work.
            finished.await;
            logbook::write("VRX ends");
            // The installer ends what is left of VRX. So everything is saved before that.
            install();
        }
    })
    .detach();
    cx.spawn(async move |cx| {
        loop {
            cx.background_executor().timer(HOUR).await;
            cx.update(|cx| write_down_requests(cx));
        }
    })
    .detach();
    // Also while the settings do not say it: VRX 1 may have left something there.
    if !cannot_save && let Err(error) = startup::renew(IDENTITY) {
        logbook::write_why("VRX may not start with the computer", &error);
    }
    Store::follow_computer(cx);
    let how = Store::of(cx).settings.with_computer;
    let stays_away = startup::was_by_itself() && how == WithComputer::OpensInTray;
    if !stays_away {
        open_window(cx)?;
        if let Some(window) = Store::of(cx).window {
            // The next drawing comes when the first one is on screen.
            window.update(cx, |_, window, _| {
                window.on_next_frame(|_, _| report::window_is_there());
            })?;
        }
    }
    if folder.is_some() {
        stay(cx, say, wishes);
    }
    // Without an icon nobody would know that it is there.
    if Store::of(cx).tray.is_none() {
        show_window(cx);
    } else if !stays_away {
        cx.activate(true);
    }
    Ok(())
}

/// So that anybody can see how gently VRX asks, and compare that with
/// `docs/REQUESTS.md`.
fn write_down_requests(cx: &App) {
    for platform in &Store::of(cx).settings.platforms {
        if let Some(adapter) = Store::of(cx).accounts.adapter(*platform) {
            let asked = (*platform, adapter.asked());
            logbook::write_why("Requests within the last hour", &asked);
        }
    }
}

/// Puts the icon beside the clock, so that VRX goes on when its window is closed.
/// Without an icon nobody could get the window back, so then closing it ends VRX.
/// The icon can `say` wishes, and so can a second VRX that knocks.
pub fn stay(cx: &mut App, say: Sender<Wish>, wishes: Receiver<Wish>) {
    cx.global_mut::<Store>().wishes = Some(wishes.clone());
    cx.spawn(async move |cx| {
        while let Ok(wish) = wishes.recv().await {
            cx.update(|cx| grant(cx, wish));
        }
    })
    .detach();
    if let Some(tray) = Tray::new(say) {
        cx.global_mut::<Store>().tray = Some(tray);
        follow_icon(cx);
    }
}

/// Whether VRX goes on when its window is closed.
pub fn has_icon(store: &Store) -> bool {
    store.tray.as_ref().is_some_and(Tray::is_there)
}

/// The icon came or went.
fn follow_icon(cx: &mut App) {
    label_icon(cx);
    // The settings only offer the icon where there is one.
    cx.refresh_windows();
    if has_icon(Store::of(cx)) {
        cx.global_mut::<Store>().misses_icon = Task::ready(());
    } else {
        without_icon(cx, show_window);
    }
}

/// Does this when nobody can see VRX's icon for a while, and no window either.
fn without_icon(cx: &mut App, then: fn(&mut App)) {
    let misses = cx.spawn(async move |cx| {
        cx.background_executor().timer(ICON_COMES_WITHIN).await;
        cx.update(|cx| {
            let store = Store::of(cx);
            if store.window.is_none() && store.leaving.is_none() {
                then(cx);
            }
        });
    });
    cx.global_mut::<Store>().misses_icon = misses;
}

/// Says in the icon's menu what it does now.
pub fn label_icon(cx: &mut App) {
    if Store::of(cx).tray.is_none() {
        return;
    }
    let window = if is_seen(cx) { HIDE } else { SHOW };
    let ui = cx.global::<Ui>();
    if let Some(tray) = &Store::of(cx).tray {
        tray.say(NAME, ui.say(window), ui.say(QUIT));
    }
}

fn grant(cx: &mut App, wish: Wish) {
    match wish {
        Wish::Show => show_window(cx),
        Wish::ShowOrHide if is_seen(cx) => close_window(cx),
        Wish::ShowOrHide => show_window(cx),
        Wish::Quit => leave(cx),
        Wish::LookAgain => follow_icon(cx),
    }
}

fn close_window(cx: &mut App) {
    if let Some(window) = Store::of(cx).window {
        let close = window.update(cx, |_, window, _| window.remove_window());
        close.ok();
    }
}

/// From here on, a second VRX waits until it can have the folder, and opens then.
fn stop_answering(cx: &App) {
    if let Some(wishes) = &Store::of(cx).wishes {
        wishes.close();
    }
}

/// Ends VRX now, because the user wants that.
pub fn end(cx: &mut App) {
    stop_answering(cx);
    cx.global_mut::<Store>().updates.user_leaves();
    cx.quit();
}

/// Ends VRX, because the user wants that. First comes what is not done yet: a newer VRX is
/// installed after that, and once VRX ends, GPUI gives both only a moment. A history that
/// is just being copied needs longer, and so can the credential store.
fn leave(cx: &mut App) {
    let ends = |cx: &mut App| {
        // Otherwise the page says why not. Whoever leaves again after that wants to.
        if undone::may_end(cx) {
            end(cx);
        }
    };
    if is_seen(cx) {
        undone::is_seen(cx.global_mut::<Store>());
    }
    if Store::of(cx).leaving.is_some() {
        // Whoever presses again does not want to wait.
        return ends(cx);
    }
    let leaving = cx.spawn(async move |cx| {
        undone::wait(cx).await;
        cx.update(ends);
    });
    cx.global_mut::<Store>().leaving = Some(leaving);
    // It may be busy with what was pressed.
    cx.defer(close_window);
}

/// Wayland only lets a window come to the front with one of these. The desktop gives VRX
/// one along with a press on its icon or on an alert.
static MAY_COME_FORWARD: Mutex<Option<String>> = Mutex::new(None);

#[cfg(not(any(windows, target_os = "macos")))]
pub fn may_come_forward(token: String) {
    *lock(&MAY_COME_FORWARD) = Some(token);
}

fn lock<T>(what: &Mutex<T>) -> MutexGuard<'_, T> {
    what.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Whether the window is there and not put away.
pub fn is_seen(cx: &App) -> bool {
    Store::of(cx).is_seen()
}

/// Brings VRX's window to the front, or opens it again. A VRX that was about to end stays.
pub fn show_window(cx: &mut App) {
    let token = lock(&MAY_COME_FORWARD).take().unwrap_or_default();
    let store = cx.global_mut::<Store>();
    store.leaving = None;
    let window = store.window;
    let shown = window.map(|it| {
        it.update(cx, |_, window, cx| {
            if !window.activate_with_token(&token) {
                window.activate();
            }
            cx.global_mut::<Store>().is_put_away = !window.is_visible();
        })
    });
    if !matches!(shown, Some(Ok(()))) && open_window(cx).is_err() {
        logbook::write("The window could not open");
    }
    cx.activate(true);
}

/// Where a page has room on a screen, of which `visible` is not covered. On Windows, GPUI
/// puts half of the window's frame above the corner it is given, and half below the page.
/// On macOS that corner is the frame's own, and the page comes below it.
fn room_in(visible: Bounds<Pixels>, is_mac: bool) -> Bounds<Pixels> {
    let (frame, above) = if is_mac {
        (px(WINDOW_FRAME_ON_MAC), Pixels::ZERO)
    } else {
        (px(WINDOW_FRAME), px(WINDOW_FRAME / 2.0))
    };
    let origin = visible.origin + point(Pixels::ZERO, above);
    Bounds::new(origin, visible.size - size(Pixels::ZERO, frame))
}

/// Where a page has room on this screen.
fn room_on(screen: &dyn PlatformDisplay) -> Bounds<Pixels> {
    room_in(screen.visible_bounds(), cfg!(target_os = "macos"))
}

/// The smallest that the window gets. A small or strongly scaled screen may have less room
/// than VRX wants. The window can go to every one of them and GPUI only asks once, so the
/// one with the least room counts.
fn smallest(rooms: impl Iterator<Item = Bounds<Pixels>>) -> Size<Pixels> {
    let wants = size(px(WINDOW_WIDTH), px(WINDOW_HEIGHT));
    rooms.fold(wants, |smallest, room| smallest.min(&room.size))
}

/// Puts a page into the room, all of it: near the corner where it was, or in the middle.
fn put_into(
    room: Bounds<Pixels>,
    corner: Option<Point<Pixels>>,
    wanted: Size<Pixels>,
) -> Bounds<Pixels> {
    let size = wanted.min(&room.size);
    let Some(corner) = corner else {
        return Bounds::centered_at(room.center(), size);
    };
    let last = room.bottom_right() - point(size.width, size.height);
    Bounds::new(corner.clamp(&room.origin, &last), size)
}

/// Where the window opens: where it was, if that screen is still there.
fn opens_at(smallest: Size<Pixels>, cx: &App) -> (WindowBounds, Option<DisplayId>) {
    let settings = &Store::of(cx).settings;
    let (width, height) = settings.window;
    let wanted = size(px(width), px(height)).max(&smallest);
    let was = settings.window_at.as_ref().and_then(|at| {
        let screens = cx.displays().into_iter();
        let is_it = |id: String| id == at.screen;
        let mut screens = screens.filter(|one| one.uuid().is_ok_and(|id| is_it(id.to_string())));
        let screen = screens.next()?;
        let corner = screen.bounds().origin + point(px(at.left), px(at.top));
        Some((screen, corner))
    });
    let fills_screen = settings
        .window_at
        .as_ref()
        .is_some_and(|at| at.fills_screen);
    let (screen, corner) = was.unzip();
    let id = screen.as_ref().map(|screen| screen.id());
    let screen = screen.or_else(|| cx.primary_display());
    let bounds = screen.map_or(Bounds::new(Point::default(), wanted), |screen| {
        put_into(room_on(&*screen), corner, wanted)
    });
    let bounds = if fills_screen {
        WindowBounds::Maximized(bounds)
    } else {
        WindowBounds::Windowed(bounds)
    };
    (bounds, id)
}

/// Everywhere but on Linux the program has it.
#[cfg(any(windows, target_os = "macos"))]
const fn window_icon() -> Option<Arc<RgbaImage>> {
    None
}

/// For whoever started a VRX that is not in the menu, like an AppImage.
#[cfg(not(any(windows, target_os = "macos")))]
fn window_icon() -> Option<Arc<RgbaImage>> {
    let icon = include_bytes!("../assets/linux/128x128.png");
    Some(Arc::new(image::load_from_memory(icon).ok()?.into_rgba8()))
}

/// Opens the one window VRX has.
pub fn open_window(cx: &mut App) -> Result<()> {
    let screens = cx.displays().into_iter();
    let smallest = smallest(screens.map(|screen| room_on(&*screen)));
    let (bounds, screen) = opens_at(smallest, cx);
    Background::load(cx);
    cx.open_window(
        WindowOptions {
            window_bounds: Some(bounds),
            display_id: screen,
            window_min_size: Some(smallest),
            titlebar: Some(TitlebarOptions {
                title: Some(NAME.into()),
                ..Default::default()
            }),
            // Linux finds the name and the picture that VRX has in the menu by this.
            app_id: Some(IDENTITY.to_owned()),
            icon: window_icon(),
            ..Default::default()
        },
        |window, cx| {
            follow_system(window, cx);
            // Only macOS shows it, in the bar at the top of the screen.
            let quit = MenuItem::action(cx.global::<Ui>().say(QUIT), Quit);
            cx.set_menus([Menu::new(NAME).items([quit])]);
            cx.new(|cx| Shell::new(window, cx))
        },
    )?;
    Ok(())
}

/// Takes in whether the computer is light or dark.
pub fn follow_system(window: &Window, cx: &mut App) {
    let system = mode_of(window.appearance());
    Store::change(cx, |store| {
        // GPUI makes the bar at the top of the window the same.
        (store.system_mode, store.title_bar) = (system, system);
    });
    Store::show_settings(cx);
}

/// Makes the bar at the top of the window light or dark like VRX, and not like the computer.
fn color_title_bar(cx: &mut App) {
    // On macOS, GPUI can do that.
    cx.set_window_appearance(match Store::of(cx).settings.theme {
        Theme::System => None,
        Theme::Dark => Some(WindowAppearance::Dark),
        Theme::Light => Some(WindowAppearance::Light),
    });
    let mode = cx.global::<Ui>().mode;
    if mem::replace(&mut cx.global_mut::<Store>().title_bar, mode) == mode {
        return;
    }
    // On Windows it colors the bar right after it said that the computer changed. So VRX
    // has to come after that.
    cx.spawn(async move |cx| {
        cx.update(|cx| {
            let mode = cx.global::<Ui>().mode;
            let color = |_, window: &mut Window, _: &mut App| {
                system::color_title_bar(window, mode);
            };
            if let Some(window) = Store::of(cx).window {
                window.update(cx, color).ok();
            }
        });
    })
    .detach();
}

/// VRX may go on without its window. Then it needs little memory, and asks for
/// nothing that would only be looked at.
fn window_closed(cx: &mut App, window: WindowId) {
    let store = cx.global_mut::<Store>();
    if store.window.is_none_or(|ours| ours.window_id() != window) {
        return;
    }
    if store.is_seen() {
        undone::is_seen(store);
    }
    store.window = None;
    let ends = !has_icon(store) && store.leaving.is_none();
    let may_come = !store.misses_icon.is_ready();
    Pictures::let_go(cx);
    Background::let_go(cx);
    Asks::look_after(cx);
    label_icon(cx);
    if ends && may_come {
        // The panel can take a moment to show it, as right after VRX opened.
        without_icon(cx, leave);
    } else if ends {
        leave(cx);
    }
}

/// What has to happen now and then, with or without a window.
fn a_minute_passed(cx: &mut App) {
    let is_seen = is_seen(cx);
    undone::minute(cx);
    end_quiet_when_over(cx);
    if Store::of(cx).save_failed {
        // Another program can have had the file for a moment.
        Store::save(cx).detach();
    }
    Accounts::try_all_again(cx, is_seen);
    Links::minute(cx, is_seen);
    Backups::minute(cx);
    if is_seen {
        Asks::look_after(cx);
    }
}

fn end_quiet_when_over(cx: &mut App) {
    if Store::of(cx).settings.quiet.is_some_and(Quiet::is_over) {
        Store::change_settings(cx, |settings| settings.quiet = None);
    }
    cx.refresh_windows();
}

/// Sets up the sample for pictures and tests: no window, nothing that is saved,
/// platforms that do not exist, and a computer without games. Both write down
/// what VRX does with them. If `signed_in`, someone is on every platform. Call
/// once, after GPUI starts.
#[cfg(feature = "pretend")]
pub fn set_up_sample(cx: &mut App, signed_in: bool) -> Result<(Asked, Arc<PretendComputer>)> {
    let pretend::Start {
        sample,
        asked,
        accounts,
    } = pretend::start(signed_in)?;
    let computer = Arc::<PretendComputer>::default();
    let history = History::open(None, cx);
    pretend::remember(&history, &sample);
    let parts = Parts {
        accounts,
        history,
        pictures: Pictures::new(None),
        background: Background::new(None),
        backups: Backups::pretend(Vec::new()),
        updates: Updates::new(Arc::<PretendReleases>::default(), None, None),
        computer: computer.clone(),
        loaded: sample.settings.clone().into(),
        file: None,
    };
    set_up(cx, parts)?;
    Accounts::follow_switches(cx);
    Ok((asked, computer))
}

const fn mode_of(appearance: WindowAppearance) -> Mode {
    match appearance {
        WindowAppearance::Light | WindowAppearance::VibrantLight => Mode::Light,
        WindowAppearance::Dark | WindowAppearance::VibrantDark => Mode::Dark,
    }
}

#[cfg(test)]
pub mod tests {
    use std::{ops::Deref, sync::atomic::Ordering};

    use gpui::TestAppContext;
    use vrx_core::Platform;
    use vrx_updates::{Channel, Pack};

    use super::*;
    use crate::{
        accounts::{Standing, Trouble},
        backups::Ended,
        events::Kind,
        undone::{LOOKS, Undone, WITHIN},
        updates::Now,
    };

    /// VRX in a test, without a window.
    pub struct Vrx(pub TestAppContext);

    impl Drop for Vrx {
        /// What waits for the history has to end before the threads of a test do.
        fn drop(&mut self) {
            self.0.update(|cx| drop(cx.remove_global::<Store>()));
            self.0.run_until_parked();
        }
    }

    impl Deref for Vrx {
        type Target = TestAppContext;

        fn deref(&self) -> &TestAppContext {
            &self.0
        }
    }

    fn sample() -> Vrx {
        let cx = TestAppContext::single();
        cx.update(|cx| set_up_sample(cx, true)).unwrap();
        cx.run_until_parked();
        Vrx(cx)
    }

    /// Somebody who sees nothing yet presses VRX's icon once more, or opens it again right
    /// after they closed it. Neither gives them a second VRX where nobody is signed in.
    #[test]
    fn a_second_vrx_waits_for_the_one_that_has_the_folder() {
        let folder = std::env::temp_dir().join(format!("vrx-t{}", std::process::id()));
        let is_ours = |taken: Folder| match taken {
            Folder::Ours(file) => Some(file),
            Folder::Theirs | Folder::Nobodys(_) => None,
        };
        let soon = 3 * MEETS_WITHIN / TRIES;
        let first = is_ours(take(&folder, Duration::ZERO)).unwrap();
        assert!(matches!(take(&folder, soon), Folder::Nobodys(_)));
        let ends = thread::spawn(move || {
            thread::sleep(soon);
            drop(first);
        });
        let second = is_ours(take(&folder, MEETS_WITHIN));
        assert!(second.is_some());
        ends.join().unwrap();
        let opens = thread::spawn({
            let folder = folder.clone();
            move || {
                thread::sleep(soon);
                knock::listen(&folder, || true).unwrap();
            }
        });
        assert!(matches!(take(&folder, MEETS_WITHIN), Folder::Theirs));
        opens.join().unwrap();
        // It ends, and still has the folder for a moment.
        let (say, wishes) = async_channel::unbounded();
        knock::listen(&folder, answers(say)).unwrap();
        assert!(matches!(take(&folder, soon), Folder::Theirs));
        wishes.close();
        let ends = thread::spawn(move || {
            thread::sleep(soon);
            drop(second);
        });
        assert!(is_ours(take(&folder, MEETS_WITHIN)).is_some());
        ends.join().unwrap();
        std::fs::remove_dir_all(folder).unwrap();
    }

    /// Something else than the other VRX may be in the way of the folder.
    #[test]
    fn an_open_vrx_shows_itself_whatever_is_wrong_with_the_folder() {
        let folder = std::env::temp_dir().join(format!("vrx-w{}", std::process::id()));
        std::fs::create_dir_all(folder.join("in-use")).unwrap();
        let why = SettingsFile::open(&folder).err().unwrap();
        assert_ne!(why.kind(), io::ErrorKind::WouldBlock);
        let began = Instant::now();
        assert!(matches!(take(&folder, MEETS_WITHIN), Folder::Nobodys(_)));
        assert!(began.elapsed() < MEETS_WITHIN, "nobody lets go of it");
        knock::listen(&folder, || true).unwrap();
        assert!(matches!(take(&folder, MEETS_WITHIN), Folder::Theirs));
        std::fs::remove_dir_all(folder).unwrap();
    }

    fn sized(width: f32, height: f32) -> Size<Pixels> {
        size(px(width), px(height))
    }

    fn at(left: f32, top: f32) -> Point<Pixels> {
        point(px(left), px(top))
    }

    /// The bar at its top and the edge at its bottom count, too.
    #[test]
    fn all_of_the_window_is_on_its_screen() {
        let screen = |width, height| {
            let visible = Bounds::new(at(0.0, 0.0), sized(width, height));
            room_in(visible, false)
        };
        let wants = sized(WINDOW_WIDTH, WINDOW_HEIGHT);
        let large = screen(2560.0, 1400.0);
        assert_eq!(smallest([large].into_iter()), wants);
        assert_eq!(smallest([].into_iter()), wants);
        // Full HD at 150 %.
        let laptop = screen(1280.0, 672.0);
        let fits = smallest([large, laptop].into_iter());
        assert_eq!(fits, sized(WINDOW_WIDTH, 672.0 - WINDOW_FRAME));
        let opens = put_into(laptop, None, wants);
        assert_eq!((opens.size, opens.center()), (fits, laptop.center()));
        assert_eq!(opens.origin.y, px(WINDOW_FRAME / 2.0));
        // The screen was scaled less when the window was there.
        let small = screen(1706.0, 920.0);
        let bounds = put_into(small, Some(at(100.0, 50.0)), sized(1800.0, 1100.0));
        assert_eq!(bounds, small);
        let bounds = put_into(small, Some(at(1500.0, -900.0)), wants);
        assert_eq!(bounds.top_right(), small.top_right());
        // What fits stays where it was.
        let bounds = put_into(large, Some(at(100.0, 50.0)), wants);
        assert_eq!(bounds, Bounds::new(at(100.0, 50.0), wants));
    }

    /// Below the bar at the top of the screen, and as high as there is room.
    #[test]
    fn a_window_at_the_top_stays_there_on_macos() {
        let visible = Bounds::new(at(0.0, 25.0), sized(1440.0, 830.0));
        let room = room_in(visible, true);
        let corner = at(200.0, 25.0);
        let highest = sized(WINDOW_WIDTH, 830.0 - WINDOW_FRAME_ON_MAC);
        for size in [sized(WINDOW_WIDTH, WINDOW_HEIGHT), highest] {
            let opens = put_into(room, Some(corner), size);
            assert_eq!(opens, Bounds::new(corner, size));
        }
        let opens = put_into(room, None, sized(WINDOW_WIDTH, 2000.0));
        assert_eq!(opens.size, highest);
    }

    /// The installer of a newer one comes after everything is saved, however long that takes.
    #[test]
    fn vrx_ends_when_everything_is_saved() {
        let cx = sample();
        let (say, wishes) = async_channel::unbounded();
        cx.update(|cx| cx.global_mut::<Store>().wishes = Some(wishes));
        let answers = answers(say);
        let is_leaving = || cx.read(|cx| Store::of(cx).leaving.is_some());
        let leaves = || cx.read(|cx| Store::of(cx).updates.leaves());
        cx.update(leave);
        assert!(is_leaving() && !leaves() && answers());
        // Whoever opens it again wants it to stay.
        cx.update(show_window);
        cx.run_until_parked();
        assert!(!leaves() && answers());
        cx.update(leave);
        cx.run_until_parked();
        assert!(leaves() && !answers());
        // And whoever presses twice does not wait.
        let cx = sample();
        cx.update(leave);
        cx.update(leave);
        assert!(cx.read(|cx| Store::of(cx).updates.leaves()));
    }

    /// Whether VRX ended, and whether its window is there, after this long.
    fn after(cx: &Vrx, long: Duration) -> (bool, bool) {
        cx.executor().advance_clock(long);
        cx.run_until_parked();
        let state = |store: &Store| (store.updates.leaves(), store.window.is_some());
        cx.read(|cx| state(Store::of(cx)))
    }

    /// The computer's credential store may still have it, and gets a while to forget it.
    #[test]
    fn vrx_does_not_end_while_a_sign_in_is_half_forgotten() {
        for is_quick in [true, false] {
            let cx = sample();
            let hold = |holds| {
                cx.update(|cx| {
                    cx.global_mut::<Store>()
                        .accounts
                        .hold(Platform::ALL[0], holds)
                });
            };
            hold(true);
            cx.update(leave);
            assert_eq!(after(&cx, WITHIN / 2), (false, false));
            hold(!is_quick);
            assert_eq!(after(&cx, WITHIN / LOOKS), (is_quick, false));
            assert_eq!(after(&cx, WITHIN), (is_quick, !is_quick));
            if !is_quick {
                cx.update(leave);
                assert!(after(&cx, WITHIN).0, "now they know");
            }
        }
    }

    /// Everything that would be lost or come back is told once, whoever pressed for it when.
    #[test]
    fn vrx_says_what_is_not_done_before_it_ends() {
        let folder = std::env::temp_dir().join(format!("vrx-undone-{}", std::process::id()));
        for undone in [
            Undone::SignOut(Platform::ALL[0]),
            Undone::Deletion(0),
            Undone::Activity(0),
            Undone::Settings,
            Undone::Backup,
        ] {
            std::fs::remove_dir_all(&folder).ok();
            std::fs::create_dir_all(&folder).unwrap();
            let cx = sample();
            let opens = |cx: &App| History::open(Some(&folder.join("history.db")), cx);
            let history = cx.read(opens);
            history.waits_for_nobody();
            cx.run_until_parked();
            let other = rusqlite::Connection::open(folder.join("history.db")).unwrap();
            let file = SettingsFile::open(&folder).unwrap();
            cx.update(|cx| {
                cx.global_mut::<Store>().history = history;
                match undone {
                    Undone::SignOut(platform) => {
                        cx.global_mut::<Store>().accounts.lock();
                        Accounts::sign_out(cx, platform);
                    }
                    Undone::Deletion(_) => {
                        other.execute_batch("BEGIN IMMEDIATE").unwrap();
                        Store::clear_activity(cx, Kind::All);
                    }
                    Undone::Activity(_) => {
                        other.execute_batch("BEGIN IMMEDIATE").unwrap();
                        Links::save_friends(cx);
                    }
                    Undone::Backup => {
                        Backups::takes(cx, Duration::ZERO, Some(Ended::NotBackedUp));
                    }
                    Undone::Settings => {
                        std::fs::create_dir(folder.join("settings.new")).unwrap();
                        cx.global_mut::<Store>().saves_to(Some(file));
                        Store::change_settings(cx, |settings| settings.theme = Theme::Light);
                    }
                }
            });
            // VRX knows it already, and nobody was there to see it.
            after(&cx, WITHIN);
            assert!(cx.read(|cx| undone::all(Store::of(cx)).contains(&undone)));
            cx.update(|cx| grant(cx, Wish::Quit));
            assert_eq!(after(&cx, 2 * WITHIN), (false, true), "{undone:?}");
            assert!(cx.read(|cx| Store::of(cx).told.contains(&undone)));
            cx.update(|cx| grant(cx, Wish::Quit));
            assert!(after(&cx, WITHIN / LOOKS).0, "{undone:?}: now they know");
            drop(cx);
        }
        std::fs::remove_dir_all(folder).unwrap();
    }

    /// Turning a platform off does not settle a sign-out that did not work, whether VRX knew
    /// that already or not. Turned on again, the page about accounts still says so.
    #[test]
    fn a_failed_sign_out_is_told_when_its_platform_is_off() {
        let platform = Platform::ALL[0];
        for knows in [true, false] {
            let cx = sample();
            cx.update(|cx| {
                cx.global_mut::<Store>().accounts.lock();
                Accounts::sign_out(cx, platform);
            });
            if knows {
                after(&cx, WITHIN);
            }
            let is_on = |is_on: bool| {
                cx.update(|cx| {
                    Store::change_settings(cx, |settings| {
                        settings.platforms = Platform::ALL[usize::from(!is_on)..].to_vec();
                    });
                });
            };
            is_on(false);
            cx.update(|cx| grant(cx, Wish::Quit));
            assert_eq!(after(&cx, 2 * WITHIN), (false, true));
            is_on(true);
            let trouble = cx.read(|cx| Store::of(cx).accounts.trouble(platform));
            assert_eq!(trouble, Some(Trouble::CannotForget));
            cx.update(|cx| grant(cx, Wish::Quit));
            assert!(after(&cx, WITHIN).0, "now they know");
        }
    }

    /// A platform can say about a sign-in whatever it wants: it is still on this computer.
    #[test]
    fn a_sign_out_that_did_not_work_stays_that_way() {
        let platform = Platform::ALL[0];
        let cx = sample();
        cx.update(|cx| {
            cx.global_mut::<Store>().accounts.lock();
            Accounts::sign_out(cx, platform);
        });
        after(&cx, WITHIN);
        let trouble = || cx.read(|cx| Store::of(cx).accounts.trouble(platform));
        assert_eq!(trouble(), Some(Trouble::CannotForget));
        cx.update(|cx| Accounts::doubt(cx, platform));
        after(&cx, WITHIN);
        assert!(cx.read(|cx| {
            let standing = Store::of(cx).accounts.standing(platform);
            matches!(standing, Some(Standing::SignedIn(_)))
        }));
        assert_eq!(trouble(), Some(Trouble::CannotForget));
        // Also when the platform goes off while VRX asks once more.
        cx.update(|cx| {
            Accounts::doubt(cx, platform);
            Store::change_settings(cx, |settings| {
                settings.platforms.retain(|one| *one != platform);
            });
        });
        after(&cx, WITHIN);
        assert_eq!(trouble(), Some(Trouble::CannotForget));
        cx.update(|cx| grant(cx, Wish::Quit));
        assert_eq!(after(&cx, 2 * WITHIN), (false, true));
    }

    /// What was over in between has to be told again, also when that was a moment ago.
    #[test]
    fn nobody_knows_what_is_wrong_since_it_worked_again() {
        let folder = std::env::temp_dir().join(format!("vrx-again-{}", std::process::id()));
        for undone in [Undone::Settings, Undone::Activity(1)] {
            std::fs::create_dir_all(&folder).unwrap();
            let cx = sample();
            let history = cx.read(|cx| History::open(Some(&folder.join("history.db")), cx));
            history.waits_for_nobody();
            cx.run_until_parked();
            let other = rusqlite::Connection::open(folder.join("history.db")).unwrap();
            let file = SettingsFile::open(&folder).unwrap();
            cx.update(|cx| {
                let store = cx.global_mut::<Store>();
                store.history = history;
                store.saves_to(Some(file));
            });
            let in_the_way = folder.join("settings.new");
            let fails = |fails: bool, theme: Theme| {
                match (undone == Undone::Settings, fails) {
                    (true, true) => std::fs::create_dir(&in_the_way).unwrap(),
                    (true, false) => std::fs::remove_dir(&in_the_way).unwrap(),
                    (false, true) => other.execute_batch("BEGIN IMMEDIATE").unwrap(),
                    (false, false) => other.execute_batch("COMMIT").unwrap(),
                }
                cx.update(|cx| {
                    Store::change_settings(cx, |settings| settings.theme = theme);
                    Links::save_friends(cx);
                    Store::finish(cx).detach();
                });
                cx.run_until_parked();
            };
            fails(true, Theme::Light);
            cx.update(leave);
            assert_eq!(after(&cx, WITHIN), (false, true), "{undone:?}");
            fails(false, Theme::Light);
            // Nobody looks at the window now.
            cx.update(|cx| cx.global_mut::<Store>().is_put_away = true);
            fails(true, Theme::Dark);
            assert!(cx.read(|cx| undone::all(Store::of(cx)).contains(&undone)));
            cx.update(leave);
            assert!(!after(&cx, WITHIN).0, "{undone:?}");
            cx.update(leave);
            assert!(after(&cx, WITHIN).0, "{undone:?}: now they know");
            drop((cx, other));
            std::fs::remove_dir_all(&folder).unwrap();
        }
    }

    /// What was over in between has to be told again.
    #[test]
    fn nobody_knows_what_goes_wrong_once_more() {
        let cx = sample();
        let fails = |fails| {
            cx.update(|cx| cx.global_mut::<Store>().save_failed = fails);
        };
        fails(true);
        cx.update(leave);
        assert_eq!(after(&cx, WITHIN), (false, true));
        fails(false);
        after(&cx, MINUTE);
        cx.update(|cx| cx.global_mut::<Store>().is_put_away = true);
        fails(true);
        cx.update(leave);
        assert!(!after(&cx, WITHIN).0, "nobody looks at the window");
        cx.update(leave);
        assert!(after(&cx, WITHIN).0, "now they know");
    }

    /// Whoever closes a window that says it knows, also when closing it ends VRX.
    #[test]
    fn whoever_saw_it_is_not_told_once_more() {
        for is_seen in [true, false] {
            let mut cx = sample();
            cx.update(|cx| cx.global_mut::<Store>().save_failed = is_seen);
            let window = cx.0.add_window(Shell::new);
            cx.update(|cx| cx.global_mut::<Store>().window = Some(window.into()));
            cx.update(close_window);
            cx.update(|cx| cx.global_mut::<Store>().save_failed = true);
            assert_eq!(after(&cx, WITHIN), (is_seen, !is_seen));
        }
    }

    /// A file that the user pressed for takes as long as it takes. Whoever does not want to
    /// wait presses again.
    #[test]
    fn vrx_ends_when_a_backup_is_written() {
        for presses_again in [false, true] {
            let cx = sample();
            cx.update(|cx| {
                Backups::takes(cx, 10 * WITHIN, Some(Ended::BackedUp));
                leave(cx);
            });
            assert_eq!(after(&cx, 9 * WITHIN), (false, false));
            if presses_again {
                cx.update(leave);
            }
            assert_eq!(after(&cx, WITHIN / 2), (presses_again, false));
            assert!(after(&cx, WITHIN).0);
        }
    }

    /// Whoever leaves while VRX writes a backup hears that it did not work, once.
    #[test]
    fn a_backup_that_nobody_saw_fail_is_told() {
        let cx = sample();
        let unseen = || cx.read(|cx| Store::of(cx).backups.unseen());
        cx.update(|cx| {
            Backups::takes(cx, WITHIN, Some(Ended::NotBackedUp));
            leave(cx);
        });
        assert_eq!(after(&cx, WITHIN / 2), (false, false));
        assert_eq!(after(&cx, WITHIN), (false, true));
        assert_eq!(unseen(), Some(Ended::NotBackedUp));
        // Every page says it until they close that, or press for something else.
        cx.update(Backups::saw);
        assert_eq!(unseen(), None);
        for ended in [Ended::NotBackedUp, Ended::BackedUp] {
            cx.update(|cx| {
                cx.global_mut::<Store>().is_put_away = true;
                Backups::takes(cx, WITHIN, Some(ended));
            });
            assert_eq!(unseen(), None);
            after(&cx, WITHIN);
            assert_eq!(unseen(), (!ended.worked()).then_some(ended));
        }
        cx.update(leave);
        assert!(after(&cx, WITHIN).0, "it worked in the end");
    }

    /// Nobody has to wait for the copy that VRX makes by itself before their choice counts.
    #[test]
    fn a_backup_that_waits_for_another_one_is_written_before_vrx_ends() {
        let home = std::env::temp_dir().join(format!("vrx-chosen-{}", std::process::id()));
        std::fs::create_dir_all(home.join("app")).unwrap();
        let to = home.join("chosen.db");
        let cx = TestAppContext::single();
        let (_, computer) = cx.update(|cx| set_up_sample(cx, true)).unwrap();
        cx.run_until_parked();
        let cx = Vrx(cx);
        *computer.picks.lock().unwrap() = Some(to.clone());
        cx.update(|cx| {
            cx.global_mut::<Store>().backups = Backups::new(Some(home.join("app")));
            Backups::takes(cx, 2 * WITHIN, None);
            Backups::save_as(cx);
        });
        cx.run_until_parked();
        cx.update(leave);
        assert_eq!(after(&cx, WITHIN), (false, false));
        assert!(!to.exists());
        after(&cx, 2 * WITHIN);
        assert!(after(&cx, WITHIN).0 && to.is_file());
        drop(cx);
        std::fs::remove_dir_all(home).unwrap();
    }

    /// The three seconds are over then, too, however long another program keeps the file.
    #[test]
    fn vrx_does_not_wait_longer_for_a_history_that_somebody_keeps() {
        let folder = std::env::temp_dir().join(format!("vrx-kept-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let file = folder.join("history.db");
        let cx = sample();
        let history = cx.read(|cx| History::open(Some(&file), cx));
        cx.run_until_parked();
        let other = rusqlite::Connection::open(&file).unwrap();
        other.execute_batch("BEGIN IMMEDIATE").unwrap();
        cx.update(|cx| {
            cx.global_mut::<Store>().history = history;
            Store::clear_activity(cx, Kind::All);
            leave(cx);
        });
        // Here the clock stands still while VRX looks, so it looks as often as it can. If it
        // waited for the file each time, that would take half a minute.
        let began = Instant::now();
        assert_eq!(after(&cx, WITHIN + WITHIN / LOOKS), (false, true));
        assert!(began.elapsed() < 4 * WITHIN, "{:?}", began.elapsed());
        drop((cx, other));
        std::fs::remove_dir_all(folder).unwrap();
    }

    /// This newer one waits for the user to restart VRX, and this is the folder it is in.
    fn waits(cx: &mut App, home: &Path, version: &str) {
        let release = PretendReleases::release(version).unwrap();
        std::fs::create_dir_all(home.join("newer")).unwrap();
        let newer = home.join("newer").join(&release.file.name);
        std::fs::write(newer, PretendReleases::file(version)).unwrap();
        let releases = Arc::<PretendReleases>::default();
        let updates = Updates::new(releases, Some(Pack::Installer), Some(home.to_owned()));
        cx.global_mut::<Store>().updates = updates;
        Updates::pretend(cx, Some(release), (Now::Ready, None));
    }

    /// The user looks at VRX, but it would end in the same moment.
    #[test]
    fn a_backup_that_fails_keeps_vrx_from_restarting() {
        let home = std::env::temp_dir().join(format!("vrx-fails-{}", std::process::id()));
        let mut cx = sample();
        let window = cx.0.add_window(Shell::new);
        cx.update(|cx| {
            waits(cx, &home, "99.0.0");
            let store = cx.global_mut::<Store>();
            let wants = (store.settings.channel, store.settings.updates_itself);
            store.updates.begin_with(wants.0, wants.1);
            store.window = Some(window.into());
            assert!(is_seen(cx));
            Backups::takes(cx, WITHIN, Some(Ended::NotBackedUp));
            Updates::go_on(cx);
        });
        assert_eq!(after(&cx, 2 * WITHIN), (false, true));
        let unseen = cx.read(|cx| Store::of(cx).backups.unseen());
        assert_eq!(unseen, Some(Ended::NotBackedUp));
        cx.update(Updates::go_on);
        assert!(after(&cx, 2 * WITHIN).0, "now they know");
        std::fs::remove_dir_all(home).unwrap();
    }

    /// Nobody could read in a minimized window why VRX is still open.
    #[test]
    fn a_window_that_is_put_away_comes_back_when_restarting_waits() {
        let home = std::env::temp_dir().join(format!("vrx-comes-back-{}", std::process::id()));
        let mut cx = sample();
        let window = cx.0.add_window(Shell::new);
        cx.update(|cx| {
            waits(cx, &home, "99.0.0");
            Updates::go_on(cx);
            let store = cx.global_mut::<Store>();
            store.window = Some(window.into());
            (store.is_put_away, store.save_failed) = (true, true);
        });
        assert!(!after(&cx, 2 * WITHIN).0);
        assert!(cx.read(is_seen));
        cx.update(leave);
        assert!(after(&cx, WITHIN).0, "now they know");
        std::fs::remove_dir_all(home).unwrap();
    }

    /// Somebody can change their mind while VRX still finishes something.
    #[test]
    fn a_newer_one_that_nobody_wants_anymore_is_not_put_in_place() {
        let home = std::env::temp_dir().join(format!("vrx-unwanted-{}", std::process::id()));
        for changes_channel in [true, false] {
            let cx = TestAppContext::single();
            let (_, computer) = cx.update(|cx| set_up_sample(cx, true)).unwrap();
            cx.run_until_parked();
            let cx = Vrx(cx);
            cx.update(|cx| {
                waits(cx, &home, "99.0.0");
                Backups::takes(cx, WITHIN, Some(Ended::BackedUp));
                Updates::go_on(cx);
            });
            after(&cx, WITHIN / 2);
            let channel = if changes_channel {
                Channel::Beta
            } else {
                Channel::Stable
            };
            cx.update(|cx| Store::change_settings(cx, |settings| settings.channel = channel));
            after(&cx, 3 * WITHIN);
            let prepared = computer.prepared.load(Ordering::Relaxed);
            assert_eq!(prepared == 0, changes_channel);
            drop(cx);
            std::fs::remove_dir_all(&home).unwrap();
        }
    }

    /// That is so at every single moment until VRX ends, also while the computer is at it.
    #[test]
    fn another_channel_counts_until_the_last_moment() {
        let home = std::env::temp_dir().join(format!("vrx-moments-{}", std::process::id()));
        let mut has_prepared = false;
        for moments in 0.. {
            let cx = TestAppContext::single();
            let (_, computer) = cx.update(|cx| set_up_sample(cx, true)).unwrap();
            cx.run_until_parked();
            let cx = Vrx(cx);
            cx.update(|cx| {
                waits(cx, &home, "99.0.0");
                Updates::go_on(cx);
            });
            for _ in 0..moments {
                cx.executor().tick();
            }
            let prepared = || computer.prepared.load(Ordering::Relaxed);
            let before = (prepared(), cx.read(|cx| Store::of(cx).updates.leaves()));
            cx.update(|cx| {
                Store::change_settings(cx, |settings| settings.channel = Channel::Beta);
            });
            let has_ended = after(&cx, WITHIN).0;
            assert_eq!((prepared(), has_ended), before, "{moments}");
            drop(cx);
            std::fs::remove_dir_all(&home).unwrap();
            if has_ended {
                break;
            }
            has_prepared |= before.0 > 0;
        }
        assert!(has_prepared, "it can be there, and VRX still open");
    }

    /// The same goes for the button that restarts VRX for a newer one.
    #[test]
    fn restarting_waits_like_quitting() {
        let home = std::env::temp_dir().join(format!("vrx-restarts-{}", std::process::id()));
        for (fails, signs_out) in [(false, true), (true, false), (false, false)] {
            let cx = sample();
            let is_ready = |cx: &Vrx| cx.read(|cx| Store::of(cx).updates.now()) == Now::Ready;
            cx.update(|cx| {
                let store = cx.global_mut::<Store>();
                store.save_failed = fails;
                store.accounts.hold(Platform::ALL[0], signs_out);
                waits(cx, &home, "99.0.0");
                Updates::go_on(cx);
            });
            let is_done = !fails && !signs_out;
            assert_eq!(after(&cx, 2 * WITHIN).0, is_done);
            assert_eq!(is_ready(&cx), !is_done);
            if !is_done {
                cx.update(Updates::go_on);
                assert!(after(&cx, 2 * WITHIN).0, "now they know");
            }
            drop(cx);
            std::fs::remove_dir_all(&home).unwrap();
        }
    }

    /// Whoever wrote a note right before they leave hears that it is not saved. Something
    /// that is over in a moment does not keep them.
    #[test]
    fn vrx_says_that_something_is_not_saved_before_it_ends() {
        let folder = std::env::temp_dir().join(format!("vrx-leaves-{}", std::process::id()));
        for is_over in [true, false] {
            std::fs::create_dir_all(&folder).unwrap();
            let in_the_way = folder.join("settings.new");
            std::fs::create_dir(&in_the_way).unwrap();
            let cx = sample();
            let file = SettingsFile::open(&folder).unwrap();
            cx.update(|cx| {
                cx.global_mut::<Store>().saves_to(Some(file));
                Store::change_settings(cx, |settings| settings.theme = Theme::Light);
                leave(cx);
            });
            assert_eq!(after(&cx, WITHIN / 2), (false, false));
            if is_over {
                std::fs::remove_dir(&in_the_way).unwrap();
            }
            assert_eq!(after(&cx, WITHIN), (is_over, !is_over));
            assert_eq!(cx.read(|cx| Store::of(cx).save_failed), !is_over);
            if !is_over {
                cx.update(leave);
                assert!(after(&cx, WITHIN / LOOKS).0, "now they know");
            }
            drop(cx);
            std::fs::remove_dir_all(&folder).unwrap();
        }
    }

    #[test]
    fn settings_that_could_not_be_saved_are_soon() {
        let folder = std::env::temp_dir().join(format!("vrx-saves-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let cx = sample();
        let file = SettingsFile::open(&folder).unwrap();
        // Something has the name that VRX writes to first.
        let in_the_way = folder.join("settings.new");
        std::fs::create_dir(&in_the_way).unwrap();
        cx.update(|cx| {
            cx.global_mut::<Store>().saves_to(Some(file));
            Store::change_settings(cx, |settings| settings.theme = Theme::Light);
        });
        let minutes = || {
            cx.executor().advance_clock(MINUTE);
            cx.run_until_parked();
            cx.read(|cx| Store::of(cx).save_failed)
        };
        assert!(minutes() && minutes());
        std::fs::remove_dir(in_the_way).unwrap();
        assert!(!minutes());
        let saved = std::fs::read_to_string(folder.join("settings.json")).unwrap();
        assert!(saved.contains(r#""theme": "Light""#), "{saved}");
        drop(cx);
        std::fs::remove_dir_all(folder).unwrap();
    }

    /// Somebody can close the window before the panel shows VRX's icon.
    #[test]
    fn vrx_waits_a_moment_for_its_icon_before_it_ends() {
        let mut cx = sample();
        let is_leaving = |cx: &Vrx| cx.read(|cx| Store::of(cx).leaving.is_some());
        let opens = |cx: &mut Vrx| {
            let window = cx.0.add_window(Shell::new);
            cx.update(|cx| cx.global_mut::<Store>().window = Some(window.into()));
        };
        let waits = |cx: &Vrx, long: Duration| {
            cx.executor().advance_clock(long);
            cx.run_until_parked();
        };
        let little = Duration::from_secs(1);
        // One that never comes.
        opens(&mut cx);
        cx.update(follow_icon);
        cx.update(close_window);
        waits(&cx, ICON_COMES_WITHIN - little);
        assert!(!is_leaving(&cx));
        waits(&cx, little);
        assert!(is_leaving(&cx));
        // Whoever opened VRX again in between wants it to stay. From then on it is clear that
        // there is no icon.
        let mut cx = sample();
        opens(&mut cx);
        cx.update(follow_icon);
        cx.update(close_window);
        waits(&cx, little);
        opens(&mut cx);
        waits(&cx, ICON_COMES_WITHIN);
        assert!(!is_leaving(&cx));
        cx.update(close_window);
        cx.run_until_parked();
        assert!(is_leaving(&cx));
    }

    #[test]
    fn the_title_bar_is_like_vrx_and_not_like_the_computer() {
        let mut cx = sample();
        let window = cx.0.add_window(Shell::new);
        let picks = |theme| {
            cx.update(|cx| Store::change_settings(cx, |settings| settings.theme = theme));
            cx.run_until_parked();
            cx.read(|cx| Store::of(cx).title_bar)
        };
        assert_eq!(picks(Theme::Dark), Mode::Dark);
        assert_eq!(picks(Theme::Light), Mode::Light);
        // The computer changes, and GPUI has the bar follow it.
        cx.update(|cx| window.update(cx, |_, window, cx| follow_system(window, cx)))
            .unwrap();
        cx.run_until_parked();
        assert_eq!(cx.read(|cx| Store::of(cx).title_bar), Mode::Light);
        let system = cx.read(|cx| Store::of(cx).system_mode);
        assert_eq!(picks(Theme::System), system);
    }
}
