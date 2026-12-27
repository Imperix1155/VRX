//! The icon on Linux. Desktops talk about these over D-Bus: VRX tells the watcher that it
//! has one (`StatusNotifierItem`), a panel shows it, and asks VRX what its menu says
//! (`dbusmenu`). Not every desktop has such a panel, and one can come or go while VRX runs.

use std::{
    collections::HashMap,
    pin::pin,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    thread,
};

use async_channel::{Receiver, Sender};
use futures_lite::{StreamExt, stream};
use zbus::{
    Connection, connection,
    fdo::{self, DBusProxy, Error},
    interface,
    object_server::SignalEmitter,
    proxy,
    zvariant::{OwnedObjectPath, OwnedValue, StructureBuilder, Value},
};

use super::Wish;
use crate::start::{IDENTITY, NAME, may_come_forward};

const ITEM: &str = "/StatusNotifierItem";
const MENU: &str = "/MenuBar";
const WATCHER: &str = "org.kde.StatusNotifierWatcher";

/// The panel takes the one that fits best.
const PICTURES: [&[u8]; 2] = [
    include_bytes!("../../assets/linux/24x24.png"),
    include_bytes!("../../assets/linux/48x48.png"),
];

pub struct Icon {
    labels: Sender<Labels>,
    is_there: Arc<AtomicBool>,
}

impl Icon {
    #[expect(clippy::unnecessary_wraps, reason = "other systems can say no")]
    pub fn new(say: Sender<Wish>) -> Option<Self> {
        let (labels, hears) = async_channel::unbounded();
        let is_there = Arc::<AtomicBool>::default();
        let shows = is_there.clone();
        thread::spawn(move || {
            // Without a bus there is no panel either.
            zbus::block_on(live(hears, &say, &shows)).ok();
            if shows.swap(false, Ordering::Relaxed) {
                say.try_send(Wish::LookAgain).ok();
            }
        });
        Some(Self { labels, is_there })
    }

    pub fn is_there(&self) -> bool {
        self.is_there.load(Ordering::Relaxed)
    }

    pub fn say(&self, _name: &str, window: &str, quit: &str) {
        let labels = Labels {
            window: window.to_owned(),
            quit: quit.to_owned(),
        };
        self.labels.try_send(labels).ok();
    }
}

enum News {
    /// There is another watcher, or none.
    Watcher,
    /// A panel came or went.
    Panel,
    /// The words of the menu. `None` when nobody needs the icon anymore.
    Labels(Option<Labels>),
}

async fn live(
    labels: Receiver<Labels>,
    say: &Sender<Wish>,
    is_there: &AtomicBool,
) -> zbus::Result<()> {
    let name = format!("org.kde.StatusNotifierItem-{}-1", std::process::id());
    let menu = Menu {
        labels: Labels::default(),
        revision: 1,
        say: say.clone(),
    };
    let bus = connection::Builder::session()?
        .serve_at(ITEM, Item(say.clone()))?
        .serve_at(MENU, menu)?
        .name(name.as_str())?
        .build()
        .await?;
    let watcher = WatcherProxy::new(&bus).await?;
    let names = DBusProxy::new(&bus).await?;
    let watchers = names.receive_name_owner_changed_with_args(&[(0, WATCHER)]);
    let labels = labels.map(Some).chain(stream::once(None));
    let watchers = watchers.await?.map(|_| News::Watcher);
    let came = watcher.receive_host_registered().await?;
    let went = watcher.receive_host_unregistered().await?;
    let panels = came.map(|_| News::Panel).or(went.map(|_| News::Panel));
    let mut news = pin!(watchers.or(panels).or(labels.map(News::Labels)));

    let mut knows = watcher.register(&name).await.is_ok();
    loop {
        let shows = knows && watcher.has_host().await.unwrap_or(false);
        if is_there.swap(shows, Ordering::Relaxed) != shows {
            say.try_send(Wish::LookAgain).ok();
        }
        match news.next().await {
            Some(News::Watcher) => knows = watcher.register(&name).await.is_ok(),
            Some(News::Panel) => {}
            Some(News::Labels(Some(labels))) => change(&bus, labels).await?,
            Some(News::Labels(None)) | None => return Ok(()),
        }
    }
}

async fn change(bus: &Connection, labels: Labels) -> zbus::Result<()> {
    let menu = bus.object_server().interface::<_, Menu>(MENU).await?;
    let revision = {
        let mut menu = menu.get_mut().await;
        if menu.labels == labels {
            return Ok(());
        }
        menu.labels = labels;
        menu.revision += 1;
        menu.revision
    };
    Menu::layout_updated(menu.signal_emitter(), revision, ALL).await
}

/// Knows every icon and every panel.
#[proxy(
    interface = "org.kde.StatusNotifierWatcher",
    default_service = "org.kde.StatusNotifierWatcher",
    default_path = "/StatusNotifierWatcher",
    gen_blocking = false
)]
trait Watcher {
    #[zbus(name = "RegisterStatusNotifierItem")]
    fn register(&self, name: &str) -> zbus::Result<()>;

    #[zbus(
        property(emits_changed_signal = "false"),
        name = "IsStatusNotifierHostRegistered"
    )]
    fn has_host(&self) -> zbus::Result<bool>;

    #[zbus(signal, name = "StatusNotifierHostRegistered")]
    fn host_registered(&self) -> zbus::Result<()>;

    #[zbus(signal, name = "StatusNotifierHostUnregistered")]
    fn host_unregistered(&self) -> zbus::Result<()>;
}

/// Its width and height, and then the opaqueness, red, green and blue of every dot.
type Picture = (i32, i32, Vec<u8>);

fn picture(file: &[u8]) -> Option<Picture> {
    let picture = image::load_from_memory(file).ok()?.into_rgba8();
    let (width, height) = picture.dimensions();
    let dots = picture.pixels().flat_map(|dot| {
        let [red, green, blue, opaque] = dot.0;
        [opaque, red, green, blue]
    });
    Some((
        width.try_into().ok()?,
        height.try_into().ok()?,
        dots.collect(),
    ))
}

struct Item(Sender<Wish>);

#[interface(name = "org.kde.StatusNotifierItem")]
impl Item {
    /// The user pressed the icon, at this place on the screen.
    fn activate(&self, _x: i32, _y: i32) {
        self.0.try_send(Wish::ShowOrHide).ok();
    }

    /// Comes right before the press it belongs to.
    fn provide_xdg_activation_token(&self, token: String) {
        may_come_forward(token);
    }

    /// With the middle button.
    fn secondary_activate(&self, _x: i32, _y: i32) {
        self.0.try_send(Wish::ShowOrHide).ok();
    }

    /// The panel shows the menu itself.
    fn context_menu(&self, _x: i32, _y: i32) {}

    fn scroll(&self, _delta: i32, _orientation: &str) {}

    #[zbus(property)]
    fn category(&self) -> &str {
        "Communications"
    }

    #[zbus(property)]
    fn id(&self) -> &str {
        IDENTITY
    }

    #[zbus(property)]
    fn title(&self) -> &str {
        NAME
    }

    #[zbus(property)]
    fn status(&self) -> &str {
        "Active"
    }

    #[zbus(property)]
    fn window_id(&self) -> i32 {
        0
    }

    /// None, so that the panel takes the picture.
    #[zbus(property)]
    fn icon_name(&self) -> &str {
        ""
    }

    #[zbus(property)]
    fn icon_pixmap(&self) -> Vec<Picture> {
        PICTURES.into_iter().filter_map(picture).collect()
    }

    #[zbus(property)]
    fn tool_tip(&self) -> (String, Vec<Picture>, String, String) {
        (String::new(), Vec::new(), NAME.to_owned(), String::new())
    }

    #[zbus(property)]
    fn item_is_menu(&self) -> bool {
        false
    }

    #[zbus(property)]
    fn menu(&self) -> fdo::Result<OwnedObjectPath> {
        OwnedObjectPath::try_from(MENU).map_err(|_| Error::Failed(String::new()))
    }
}

#[derive(Default, PartialEq, Eq)]
struct Labels {
    window: String,
    quit: String,
}

struct Menu {
    labels: Labels,
    /// Goes up whenever the menu changes.
    revision: u32,
    say: Sender<Wish>,
}

/// The numbers of the menu itself and of the lines in it.
const ALL: i32 = 0;
const WINDOW: i32 = 1;
const BETWEEN: i32 = 2;
const QUIT: i32 = 3;
const LINES: [i32; 3] = [WINDOW, BETWEEN, QUIT];

type About = HashMap<String, OwnedValue>;

fn about<const N: usize>(all: [(&str, &str); N]) -> About {
    let all = all.into_iter().filter_map(|(name, value)| {
        let value = OwnedValue::try_from(Value::from(value)).ok()?;
        Some((name.to_owned(), value))
    });
    all.collect()
}

impl Menu {
    /// `None` when there is no such line.
    fn line(&self, number: i32) -> Option<About> {
        // One line below a letter would mean that a key presses it.
        let label = |words: &str| about([("label", &words.replace('_', "__"))]);
        match number {
            ALL => Some(about([("children-display", "submenu")])),
            WINDOW => Some(label(&self.labels.window)),
            BETWEEN => Some(about([("type", "separator")])),
            QUIT => Some(label(&self.labels.quit)),
            _ => None,
        }
    }

    fn press(&self, number: i32, what: &str) {
        let wish = match number {
            WINDOW => Wish::ShowOrHide,
            QUIT => Wish::Quit,
            _ => return,
        };
        if what == "clicked" {
            self.say.try_send(wish).ok();
        }
    }
}

/// A line's number, what there is to know about it, and the lines in it.
type Line = (i32, About, Vec<OwnedValue>);

#[interface(name = "com.canonical.dbusmenu")]
impl Menu {
    fn get_layout(&self, parent: i32, depth: i32, _names: Vec<String>) -> fdo::Result<(u32, Line)> {
        let no_line = || Error::InvalidArgs("there is no such line".to_owned());
        let itself = self.line(parent).ok_or_else(no_line)?;
        let mut lines = Vec::new();
        if parent == ALL && depth != 0 {
            for number in LINES {
                let line = StructureBuilder::new()
                    .add_field(number)
                    .add_field(self.line(number).ok_or_else(no_line)?)
                    .add_field(Vec::<OwnedValue>::new())
                    .build()
                    .map_err(|_| no_line())?;
                lines.push(OwnedValue::try_from(line).map_err(|_| no_line())?);
            }
        }
        Ok((self.revision, (parent, itself, lines)))
    }

    fn get_group_properties(&self, numbers: Vec<i32>, _names: Vec<String>) -> Vec<(i32, About)> {
        let numbers = if numbers.is_empty() {
            LINES.to_vec()
        } else {
            numbers
        };
        let lines = numbers.into_iter();
        lines
            .filter_map(|number| Some((number, self.line(number)?)))
            .collect()
    }

    fn get_property(&self, number: i32, name: &str) -> fdo::Result<OwnedValue> {
        let value = self.line(number).and_then(|mut line| line.remove(name));
        value.ok_or_else(|| Error::InvalidArgs("there is no such thing".to_owned()))
    }

    fn event(&self, number: i32, what: &str, _data: Value<'_>, _when: u32) {
        self.press(number, what);
    }

    fn event_group(&self, events: Vec<(i32, String, OwnedValue, u32)>) -> Vec<i32> {
        for (number, what, ..) in events {
            self.press(number, &what);
        }
        Vec::new()
    }

    /// Whether it changed since the panel asked. VRX has said so already then.
    fn about_to_show(&self, _number: i32) -> bool {
        false
    }

    fn about_to_show_group(&self, _numbers: Vec<i32>) -> (Vec<i32>, Vec<i32>) {
        Default::default()
    }

    #[zbus(signal)]
    async fn layout_updated(
        menu: &SignalEmitter<'_>,
        revision: u32,
        parent: i32,
    ) -> zbus::Result<()>;

    #[zbus(property)]
    fn version(&self) -> u32 {
        3
    }

    #[zbus(property)]
    fn text_direction(&self) -> &str {
        "ltr"
    }

    #[zbus(property)]
    fn status(&self) -> &str {
        "normal"
    }

    #[zbus(property)]
    fn icon_theme_path(&self) -> Vec<String> {
        Vec::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn its_pictures_are_what_a_panel_reads() {
        let sides = PICTURES.map(|file| picture(file).unwrap());
        assert_eq!(
            sides.each_ref().map(|it| (it.0, it.1)),
            [(24, 24), (48, 48)]
        );
        assert!(
            sides.iter().all(|(wide, high, dots)| {
                dots.len() == usize::try_from(wide * high * 4).unwrap()
            })
        );
        assert_eq!(picture(b"no picture"), None);
    }

    #[test]
    fn its_menu_says_what_the_user_wants() {
        let (say, hears) = async_channel::unbounded();
        let labels = Labels {
            window: "Hide_it".into(),
            quit: "Quit".into(),
        };
        let menu = Menu {
            labels,
            revision: 4,
            say,
        };
        let (revision, (number, _, lines)) = menu.get_layout(ALL, -1, Vec::new()).unwrap();
        assert_eq!((revision, number, lines.len()), (4, ALL, 3));
        assert!(menu.get_layout(9, -1, Vec::new()).is_err());
        let label = menu.get_property(WINDOW, "label").unwrap();
        assert_eq!(<&str>::try_from(&label).unwrap(), "Hide__it");
        assert_eq!(
            menu.get_group_properties(vec![QUIT, 9], Vec::new()).len(),
            1
        );
        for (number, what) in [(WINDOW, "hovered"), (BETWEEN, "clicked"), (9, "clicked")] {
            menu.press(number, what);
        }
        menu.press(WINDOW, "clicked");
        menu.press(QUIT, "clicked");
        assert_eq!(hears.try_recv(), Ok(Wish::ShowOrHide));
        assert_eq!(hears.try_recv(), Ok(Wish::Quit));
        assert!(hears.is_empty());
    }
}
