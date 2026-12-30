//! Draws VRX's pages to PNG files without opening a window.
//!
//! `cargo run --example pictures` writes them all to `shots/`, and
//! `cargo run --example pictures friends` only the ones with "friends" in their
//! name. macOS and Linux only: GPUI cannot draw off-screen on Windows yet.

use std::{
    fs,
    path::PathBuf,
    sync::Arc,
    time::{Duration, SystemTime},
};

use anyhow::Result;
use gpui::{
    AnyWindowHandle, App, AppContext, HeadlessAppContext, Keystroke, MouseButton, MouseDownEvent,
    MouseMoveEvent, MouseUpEvent, Pixels, PlatformInput, Point, point, px, size,
};
use vrx_app::{
    Accounts, AlertKind, Background, Backup, Backups, BeganAnew, Choosing, DashboardSection,
    Details, Failed, KeepFor, Key, Links, Now, PageId, PointedAt, Popup, Quiet, Settings,
    SettingsTab, SetupStep, Shell, Store, Theme, Updates, WhoAlerts, Why,
    pretend::{self, PretendReleases},
    set_up_sample,
};
use vrx_core::{InboxItem, Place, Platform, Presence, Request, Secret, UserStatus};
use vrx_platforms::WorldList;
use vrx_ui::{
    draw_words_as_designed,
    labels::Language,
    tokens::{Glow, Share, WINDOW_HEIGHT, WINDOW_WIDTH},
};

/// How often a page is drawn until everything on it has arrived.
const DRAWINGS: usize = 6;

/// Which look every page is drawn in.
struct Look {
    name: String,
    theme: Theme,
    language: Language,
    /// The only platform that is on. `None` when all are.
    one: Option<Platform>,
}

impl Look {
    fn set(&self, settings: &mut Settings) {
        settings.theme = self.theme;
        settings.language = self.language;
        if let Some(one) = self.one {
            settings.platforms = vec![one];
        }
    }
}

fn looks() -> Vec<Look> {
    let look = |name: &str, theme, language| Look {
        name: name.into(),
        theme,
        language,
        one: None,
    };
    let mut looks = vec![
        look("dark", Theme::Dark, Language::English),
        look("light", Theme::Light, Language::English),
        look("light-japanese", Theme::Light, Language::Japanese),
    ];
    // Each platform has its own colors, words and features.
    looks.extend(Platform::ALL.iter().map(|one| {
        let name = format!("dark-one-{}", one.info().acronym.to_lowercase());
        Look {
            one: Some(*one),
            ..look(&name, Theme::Dark, Language::English)
        }
    }));
    looks
}

/// What a picture shows.
struct Scene {
    name: String,
    /// The password on the first platform that is on, which says how it answers. `None` when
    /// nobody is signed in anywhere.
    password: Option<&'static str>,
    show: Box<dyn Fn(&mut App)>,
    /// The platform it is about, unless that shows from the details it opens. Where that
    /// one is off, there is nothing to show.
    about: Option<Platform>,
    /// What is pressed then, one after the other.
    presses: &'static [&'static str],
    /// How often Tab is pressed after that, to show where the keyboard is.
    tabs: usize,
    /// Where the pointer goes then. With more than one place, it takes what is at the first
    /// one along to the others, and does not let go.
    pointer: Vec<Point<Pixels>>,
    /// How many times as wide and as high as VRX opens.
    scale: (f32, f32),
}

const AS_OPENED: (f32, f32) = (1.0, 1.0);
/// For what one would have to scroll to.
const TALL: (f32, f32) = (1.0, 2.0);
/// As on a large screen.
const LARGE: (f32, f32) = (2.1, 1.55);
/// As on a very wide one.
const WIDE: (f32, f32) = (3.8, 2.1);
/// As on a small one, or one that draws everything larger.
const LOW: (f32, f32) = (1.0, 0.8);

const WORKS: &str = "key";

fn scene(name: impl Into<String>, show: impl Fn(&mut App) + 'static) -> Scene {
    Scene {
        name: name.into(),
        password: Some(WORKS),
        show: Box::new(show),
        about: None,
        presses: &[],
        tabs: 0,
        pointer: Vec::new(),
        scale: AS_OPENED,
    }
}

/// Draws the window until everything on it has arrived.
fn draw(cx: &mut HeadlessAppContext, window: AnyWindowHandle) -> Result<()> {
    // Drawing asks for pictures, and they are there the next time.
    for _ in 0..DRAWINGS {
        cx.run_until_parked();
        cx.update_window(window, |_, window, cx| window.draw(cx).clear(cx))?;
    }
    Ok(())
}

/// Presses what a screen reader calls `name`. In Japanese it has another name, and
/// the picture is of what was there before.
fn press(cx: &mut HeadlessAppContext, window: AnyWindowHandle, name: &str) -> Result<()> {
    cx.update_window(window, |_, window, cx| {
        let nodes = window.a11y_tree().map(|tree| tree.nodes.as_slice());
        let mut nodes = nodes.unwrap_or_default().iter().rev();
        let found = nodes.find(|(_, node)| node.label().is_some_and(|it| it.starts_with(name)));
        let Some(bounds) = found.and_then(|(id, _)| window.a11y_node_bounds(*id)) else {
            return;
        };
        let (button, position, click_count) = (MouseButton::Left, bounds.center(), 1);
        let down = MouseDownEvent {
            button,
            position,
            click_count,
            ..Default::default()
        };
        let up = MouseUpEvent {
            button,
            position,
            click_count,
            ..Default::default()
        };
        window.dispatch_event(PlatformInput::MouseDown(down), cx);
        window.dispatch_event(PlatformInput::MouseUp(up), cx);
    })?;
    draw(cx, window)
}

fn move_pointer(
    cx: &mut HeadlessAppContext,
    window: AnyWindowHandle,
    places: &[Point<Pixels>],
) -> Result<()> {
    let button = MouseButton::Left;
    let holds = places.len() > 1;
    for (number, &position) in places.iter().enumerate() {
        let moved = MouseMoveEvent {
            position,
            pressed_button: (number > 0).then_some(button),
            ..Default::default()
        };
        let down = MouseDownEvent {
            button,
            position,
            click_count: 1,
            ..Default::default()
        };
        cx.update_window(window, |_, window, cx| {
            window.dispatch_event(PlatformInput::MouseMove(moved), cx);
            if holds && number == 0 {
                window.dispatch_event(PlatformInput::MouseDown(down), cx);
            }
        })?;
        draw(cx, window)?;
    }
    Ok(())
}

fn scenes() -> Vec<Scene> {
    let first = Platform::ALL[0];
    // One instance is hot, and nothing is beside it.
    let one_hot = |cx: &mut App| {
        Store::go(cx, PageId::Dashboard);
        Store::change_settings(cx, |settings| settings.hot_least = 4);
        Store::change(cx, |store| {
            let friends = store.data.friends_mut();
            if let Some(mica) = friends.get_mut(&Key::new(Platform::ALL[0], "usr-mica")) {
                mica.presence = Presence::Offline;
            }
        });
    };
    let page = |page: PageId| {
        let name = format!("{page:?}").to_lowercase();
        scene(name, move |cx| Store::go(cx, page))
    };
    let tab = |tab: SettingsTab| {
        let name = format!("settings-{tab:?}").to_lowercase();
        scene(name, move |cx| {
            Store::go(cx, PageId::Settings);
            Store::change(cx, |store| store.tab = tab);
        })
    };
    let tabs = [
        SettingsTab::Dashboard,
        SettingsTab::Behavior,
        SettingsTab::Notifications,
        SettingsTab::Accounts,
        SettingsTab::About,
    ];
    let mut scenes: Vec<Scene> = PageId::ALL.into_iter().map(page).collect();
    scenes.extend(tabs.into_iter().map(tab));
    for (size, scale) in [("large", LARGE), ("wide", WIDE)] {
        scenes.push(Scene {
            scale,
            ..scene(format!("dashboard-{size}"), one_hot)
        });
        scenes.push(Scene {
            scale,
            ..scene(format!("explore-{size}"), |cx| {
                Store::go(cx, PageId::Explore)
            })
        });
        scenes.push(Scene {
            scale,
            ..scene(format!("hot-{size}"), |cx| {
                Store::go(cx, PageId::Hot);
                gather(cx, 5);
            })
        });
    }
    for (name, tabs) in [("page", 3), ("button", 16), ("card", 17)] {
        scenes.push(Scene {
            tabs,
            ..scene(format!("keyboard-{name}"), |cx| {
                Store::go(cx, PageId::Dashboard)
            })
        });
    }

    let world = Key::new(first, "wrld-aurora");
    let room = Details::Room {
        world: world.clone(),
        room: "east".into(),
    };
    let iris = Key::new(first, "usr-iris");
    // Whose it is comes with a question of its own, or with the room.
    let hosted = |platform, world: &str, room: &str| Details::Room {
        world: Key::new(platform, world),
        room: room.into(),
    };
    let last = Platform::ALL[Platform::ALL.len() - 1];
    let details = [
        ("friend", Details::Person(iris.clone())),
        (
            "friend-long-name",
            Details::Person(Key::new(first, "usr-sol")),
        ),
        ("linked-friend", Details::Person(Key::new(first, "usr-nyx"))),
        ("world", Details::World(world)),
        ("room", room),
        ("room-hosted", hosted(first, "wrld-aurora", "gallery")),
        ("room-hosted-there", hosted(last, "cvr-hall", "main")),
        ("group", Details::Group(Key::new(first, "grp-lantern"))),
        ("avatar", Details::Avatar(Key::new(first, "avtr-1"))),
    ];
    // Each over the page it belongs to, which has asked for what it shows.
    let under = |details: &Details| match details {
        Details::Person(_) => PageId::Friends,
        Details::Stranger(_) => PageId::Search,
        Details::World(_) => PageId::Explore,
        Details::Room { .. } => PageId::Hot,
        Details::Group(_) => PageId::Groups,
        Details::Avatar(_) => PageId::Avatars,
    };
    scenes.extend(details.map(|(name, details)| {
        scene(name, move |cx| {
            Store::go(cx, under(&details));
            Store::open(cx, details.clone());
        })
    }));
    let nyx = Key::new(first, "usr-nyx");
    scenes.push(Scene {
        presses: &["Show more"],
        ..scene("world-pulled-up", move |cx| {
            Store::go(cx, PageId::Explore);
            Store::open(cx, Details::World(Key::new(first, "wrld-aurora")));
        })
    });
    // Each room of this world says itself who is in it, and VRX asks a few at a time.
    let rooms = Details::World(Key::new(Platform::ALL[1], "cvr-sand"));
    scenes.push(Scene {
        about: Some(Platform::ALL[1]),
        scale: TALL,
        ..scene("world-rooms", move |cx| {
            Store::go(cx, PageId::Explore);
            Store::open(cx, rooms.clone());
        })
    });
    scenes.push(Scene {
        scale: TALL,
        ..scene("appearance", |cx| Store::go(cx, PageId::Settings))
    });
    scenes.push(scene("alerts", move |cx| {
        Store::go_to(cx, SettingsTab::Notifications);
        let account = Store::of(cx).keeper(&nyx);
        Store::change_settings(cx, |settings| {
            settings.alerts = [AlertKind::Online, AlertKind::Hot].into();
            settings.who_alerts = WhoAlerts::Picked;
            settings.quiet = Some(Quiet::lasting(Some(3)));
        });
        if let Some(account) = account {
            Store::change_personal(cx, &account, |mine| {
                mine.alerts.insert(nyx.clone());
            });
        }
    }));
    for (name, who) in [
        ("friend-alerts", WhoAlerts::Everyone),
        ("friend-picked", WhoAlerts::Picked),
    ] {
        let iris = iris.clone();
        scenes.push(scene(name, move |cx| {
            Store::go(cx, PageId::Friends);
            Store::open(cx, Details::Person(iris.clone()));
            Store::change_settings(cx, |settings| {
                settings.alerts = AlertKind::OF_A_FRIEND.into();
                settings.who_alerts = who;
            });
            Store::choose(cx, Some(Choosing::Alerts));
        }));
    }
    // On the account too, only here, another one there, and not taken.
    let notes: [(&str, &str, &str, &[&str]); 4] = [
        ("note", "usr-iris", WORKS, &[]),
        ("note-here", "usr-mica", WORKS, &[]),
        ("note-differs", "usr-rin", WORKS, &[]),
        (
            "note-failed",
            "usr-mica",
            pretend::VAGUE,
            &["Save to VRChat"],
        ),
    ];
    for (name, who, password, presses) in notes {
        let who = Key::new(first, who);
        scenes.push(Scene {
            password: Some(password),
            presses,
            scale: TALL,
            ..scene(name, move |cx| {
                Store::go(cx, PageId::Friends);
                Store::open(cx, Details::Person(who.clone()));
                let store = Store::of(cx);
                let empty = store.account_of(&who);
                let empty = empty.filter(|_| store.kept(&who).note.is_empty());
                if let Some(account) = empty {
                    Store::keep(cx, &account, |kept| {
                        kept.note = "Knows a quiet pier.".into()
                    });
                }
            })
        });
    }
    let starred = [
        ("star", iris.clone(), false),
        ("star-linked", Key::new(first, "usr-nyx"), false),
        (
            "star-other",
            Key::new(Platform::ALL[1], "cvr-marlow"),
            false,
        ),
        ("star-none", iris.clone(), true),
    ];
    for (name, who, is_plain) in starred {
        scenes.push(scene(name, move |cx| {
            Store::go(cx, PageId::Friends);
            Store::change_settings(cx, |settings| settings.game_favorites = !is_plain);
            Store::open(cx, Details::Person(who.clone()));
            Store::choose(cx, Some(Choosing::Favorites));
        }));
    }
    let world = Key::new(first, "wrld-aurora");
    scenes.push(scene("star-world", move |cx| {
        Store::go(cx, PageId::Explore);
        Store::open(cx, Details::World(world.clone()));
        Store::choose(cx, Some(Choosing::Favorites));
    }));
    scenes.push(Scene {
        presses: &["Favorites"],
        ..scene("explore-favorites", |cx| Store::go(cx, PageId::Explore))
    });
    scenes.push(scene("inbox-full", |cx| {
        Store::go(cx, PageId::Inbox);
        Store::change(cx, |store| {
            for number in 0..=100 {
                let one = InboxItem {
                    platform: Platform::ALL[0],
                    id: format!("request-{number}"),
                    from_id: format!("stranger-{number}"),
                    from: format!("Stranger {number}"),
                    what: Request::Friend,
                    at: SystemTime::now() - Duration::from_mins(number),
                };
                store.data.receive(one);
            }
        });
    }));
    scenes.push(scene("inbox-empty", |cx| {
        Store::go(cx, PageId::Inbox);
        Store::change(cx, |store| store.data.inbox.clear());
    }));
    scenes.push(scene("empty", |cx| {
        Store::go(cx, PageId::Dashboard);
        Store::change(cx, |store| store.data.inbox.clear());
        Store::change_settings(cx, |settings| {
            settings.hides_empty = false;
            settings.hot_least = 10;
            settings.hidden_sections =
                [DashboardSection::Wearing, DashboardSection::Popular].into();
        });
    }));
    scenes.push(scene("lost-settings", |cx| {
        Store::go(cx, PageId::Dashboard);
        Store::change(cx, |store| {
            store.lost_settings = Some("settings.unread.json".into());
            store.save_failed = true;
        });
    }));
    // Two sections from below: to the place of one that shares its row, and to the top.
    let from = point(px(WINDOW_WIDTH * 0.45), px(WINDOW_HEIGHT * 0.7));
    let beside = [
        from,
        from + point(px(8.0), px(0.0)),
        from + point(px(300.0), px(24.0)),
    ];
    let above = [
        from,
        from - point(px(0.0), px(8.0)),
        from + point(px(30.0), px(-190.0)),
    ];
    let arranging = [
        ("arranging", true, Vec::new()),
        ("dragging-beside", true, beside.into()),
        ("dragging-above", true, above.into()),
        ("arranged", false, Vec::new()),
    ];
    for (name, arranging, pointer) in arranging {
        let show = move |cx: &mut App| {
            Store::go(cx, PageId::Dashboard);
            Store::change_settings(cx, |settings| {
                settings.pages.rotate_left(3);
                for block in &mut settings.dashboard {
                    block.share = match block.section {
                        DashboardSection::Numbers | DashboardSection::Launch => Share::Full,
                        DashboardSection::Wearing => Share::Third,
                        DashboardSection::Invites => Share::TwoThirds,
                        DashboardSection::Popular | DashboardSection::Hot => Share::Half,
                    };
                }
            });
            Store::arrange(cx, arranging);
        };
        scenes.push(Scene {
            pointer,
            ..scene(name, show)
        });
    }
    let menu = point(px(WINDOW_WIDTH * 0.6), px(WINDOW_HEIGHT * 0.25));
    let section_menu = scene("section-menu", move |cx| {
        Store::go(cx, PageId::Dashboard);
        Store::change_settings(cx, |settings| {
            for block in &mut settings.dashboard {
                if block.section == DashboardSection::Popular {
                    block.share = Share::TwoThirds;
                }
            }
        });
        let shown = DashboardSection::ALL.into();
        let index = 5;
        Store::offer_order(cx, menu, Some(PointedAt { shown, index }));
    });
    scenes.push(Scene {
        // On the first choice, which has more of them beside it.
        pointer: vec![menu + point(px(40.0), px(20.0))],
        ..section_menu
    });
    scenes.push(Scene {
        scale: TALL,
        presses: &["Movie night", "Offline (1)"],
        ..scene("favorites-offline", |cx| Store::go(cx, PageId::Friends))
    });
    for page in [PageId::Dashboard, PageId::Friends, PageId::Settings] {
        let name = format!("background-{page:?}").to_lowercase();
        scenes.push(scene(name, move |cx| Store::go(cx, page)));
    }
    scenes.push(scene("glow-vivid", |cx| {
        Store::change_settings(cx, |settings| settings.glow = Glow::Vivid);
        Store::go(cx, PageId::Dashboard);
    }));
    let joins: [(&str, &[&str]); 2] = [("join", &[]), ("join-info", &["More info"])];
    for (name, presses) in joins {
        scenes.push(Scene {
            presses,
            ..scene(name, |cx| {
                Store::go(cx, PageId::Friends);
                Store::join_first_friend(cx);
            })
        });
    }
    scenes.push(Scene {
        presses: &["About this number"],
        ..scene("hot-help", |cx| Store::go(cx, PageId::Hot))
    });
    scenes.push(Scene {
        presses: &["Show performance"],
        ..scene("about-performance", |cx| {
            Store::go(cx, PageId::Settings);
            Store::change(cx, |store| store.tab = SettingsTab::About);
        })
    });
    let licenses: [(&str, &[&str]); 2] = [("licenses", &[]), ("license", &["accesskit "])];
    for (name, presses) in licenses {
        scenes.push(Scene {
            presses,
            ..scene(name, |cx| {
                Store::go(cx, PageId::Settings);
                Store::change(cx, |store| store.tab = SettingsTab::About);
                Store::ask(cx, Popup::Licenses);
            })
        });
    }
    for (name, now) in [
        ("update-offered", (Now::Nothing, None)),
        ("update-on-its-way", (Now::Fetching(42), None)),
        ("update-ready", (Now::Ready, None)),
        (
            "update-without-password",
            (Now::Ready, Some(Failed::NoPassword)),
        ),
    ] {
        scenes.push(scene(name, move |cx| {
            Store::go(cx, PageId::Settings);
            let release = PretendReleases::release("2.1.0").ok();
            let updates = Updates::new(
                Arc::<PretendReleases>::default(),
                Some(vrx_updates::Pack::Installer),
                Some(PathBuf::new()),
            );
            Store::change(cx, |store| {
                store.tab = SettingsTab::About;
                store.updates = updates;
            });
            Updates::pretend(cx, release, now);
        }));
    }
    scenes.push(scene("found", |cx| {
        Store::go(cx, PageId::Search);
        Store::show(cx, |store| store.searching = Some("au".into()));
    }));
    scenes.push(Scene {
        about: Some(last),
        ..scene("filter-picked", move |cx| {
            Store::change_settings(cx, |settings| settings.only = Some(last));
            Store::go(cx, PageId::Friends);
        })
    });
    // One platform is there, and the other one is not yet, or not whole.
    for page in [PageId::Dashboard, PageId::Friends, PageId::Hot] {
        scenes.push(Scene {
            about: Some(last),
            ..scene(format!("half-{page:?}").to_lowercase(), move |cx| {
                Store::go(cx, page);
                Links::hold_list(cx, first);
            })
        });
    }
    scenes.push(Scene {
        password: Some(pretend::GAPS),
        ..scene("friends-in-part", |cx| Store::go(cx, PageId::Friends))
    });
    // By the name of their other account, too.
    scenes.push(scene("friends-found", |cx| {
        Store::change(cx, |store| store.friend_search = "nyx h".into());
        Store::go(cx, PageId::Friends);
    }));
    scenes.push(Scene {
        password: Some(pretend::GOES_AWAY),
        presses: &["Instances"],
        ..scene("instances-away", |cx| Store::go(cx, PageId::Activity))
    });
    let identities: [(&str, &str, &[&str]); 4] = [
        ("linked", "usr-nyx", &[]),
        ("link", "usr-kai", &[]),
        ("link-choose", "usr-kai", &["Link an account"]),
        ("link-ask", "usr-kai", &["Link an account", "Delta Frame"]),
    ];
    for (name, id, presses) in identities {
        let key = Key::new(first, id);
        let show = move |cx: &mut App| {
            Store::go(cx, PageId::Friends);
            Store::open(cx, Details::Person(key.clone()));
            Store::ask(cx, Popup::Identities(key.clone()));
        };
        scenes.push(Scene {
            presses,
            ..scene(name, show)
        });
    }
    let accounts: [(&str, Details, &[&str]); 6] = [
        (
            "person-rank",
            Details::Person(Key::new(last, "cvr-fern")),
            &[],
        ),
        (
            "person-lists",
            Details::Person(iris.clone()),
            &["Show worlds", "Show groups", "Unfriend or block"],
        ),
        (
            "person-parts",
            Details::Person(Key::new(first, "usr-nyx")),
            &["Unfriend or block"],
        ),
        (
            "person-unfriend",
            Details::Person(iris.clone()),
            &["Unfriend or block", "Unfriend"],
        ),
        (
            "world-liked",
            Details::World(Key::new(first, "wrld-aurora")),
            &["Like"],
        ),
        (
            "world-home",
            Details::World(Key::new(first, "wrld-aurora")),
            &["Set as home world"],
        ),
    ];
    for (name, details, presses) in accounts {
        let is_tall = name.starts_with("person");
        let scale = if is_tall { TALL } else { AS_OPENED };
        scenes.push(Scene {
            presses,
            scale,
            ..scene(name, move |cx| {
                Store::go(cx, under(&details));
                Store::open(cx, details.clone());
            })
        });
    }
    for (name, words, who) in [
        ("stranger", "Comet", "Comet Tailor"),
        ("stranger-asks", "Starlight", "Starlight Courier"),
    ] {
        let presses: &'static [&'static str] = match who {
            "Comet Tailor" => &["Comet Tailor", "Block or unblock"],
            _ => &["Starlight Courier"],
        };
        scenes.push(Scene {
            presses,
            ..scene(name, move |cx| {
                Store::go(cx, PageId::Search);
                Store::show(cx, |store| store.searching = Some(words.into()));
            })
        });
    }
    for (index, platform) in Platform::ALL.iter().enumerate() {
        scenes.push(Scene {
            about: Some(*platform),
            ..scene(format!("my-profile-{index}"), move |cx| {
                Store::go_to(cx, SettingsTab::Accounts);
                Store::ask(cx, Popup::EditProfile(*platform));
            })
        });
    }
    scenes.push(scene("history", move |cx| {
        Store::go(cx, PageId::Friends);
        Store::open(cx, Details::Person(iris.clone()));
        Store::show_history(cx, iris.clone());
    }));
    let activity: [(&str, &[&str]); 2] = [
        ("instances", &["Instances", "Low Tide Observatory"]),
        ("calendar", &["Custom", "Month before"]),
    ];
    for (name, presses) in activity {
        scenes.push(Scene {
            presses,
            ..scene(name, |cx| Store::go(cx, PageId::Activity))
        });
    }
    // The older ones say their year, too.
    scenes.push(scene("activity-last-year", |cx| {
        const DAY: Duration = Duration::from_secs(24 * 60 * 60);
        Store::go(cx, PageId::Activity);
        Store::change(cx, |store| {
            for entry in store.data.events.iter_mut().skip(3) {
                entry.event.at -= 366 * DAY;
            }
        });
    }));
    scenes.push(scene("keep", |cx| {
        let shorter = Some(KeepFor::Month);
        Store::go(cx, PageId::Activity);
        Store::ask(cx, Popup::KeepActivity { shorter });
    }));
    scenes.push(scene("keep-move", |cx| {
        Store::go(cx, PageId::Activity);
        Store::ask(cx, Popup::KeepActivity { shorter: None });
    }));
    // Backups keep what this deletes, and each of them says so.
    let nothing = Some(Popup::KeepActivity {
        shorter: Some(KeepFor::Session),
    });
    for (name, popup, presses) in [
        ("keep-nothing", nothing, &[] as &[_]),
        ("clear", None, &["Clear", "クリア"]),
    ] {
        scenes.push(Scene {
            presses,
            ..scene(name, move |cx| {
                Store::go(cx, PageId::Activity);
                Store::change_settings(cx, |settings| {
                    settings.backup_folder = Some(BACKUP_FOLDER.into());
                });
                Store::change(cx, |store| store.backups = Backups::pretend(some_backups()));
                if let Some(popup) = popup.clone() {
                    Store::ask(cx, popup);
                }
            })
        });
    }
    scenes.push(scene("history-damaged", |cx| {
        Store::go(cx, PageId::Friends);
        history_began_anew(cx);
    }));
    // The newest backup is of the new history, and says so.
    scenes.push(scene("history-damaged-list", |cx| {
        Store::go(cx, PageId::Activity);
        Store::change(cx, |store| store.backups = Backups::pretend(some_backups()));
        history_began_anew(cx);
        Store::ask(cx, Popup::Backups);
    }));
    for (name, popup, keep_for) in [
        ("backups", None, KeepFor::Quarter),
        ("backups-list", Some(Popup::Backups), KeepFor::Quarter),
        (
            "backups-ask",
            Some(Popup::Restore(some_backups().pop())),
            KeepFor::Quarter,
        ),
        // While no history is kept.
        ("backups-notes", None, KeepFor::Session),
        (
            "backups-notes-ask",
            Some(Popup::Restore(None)),
            KeepFor::Session,
        ),
        (
            "backups-notes-move",
            Some(Popup::KeepActivity { shorter: None }),
            KeepFor::Session,
        ),
    ] {
        scenes.push(scene(name, move |cx| {
            Store::go_to(cx, SettingsTab::Accounts);
            Store::change_settings(cx, |settings| {
                (settings.backs_up, settings.keep_for) = (true, keep_for);
            });
            Store::change(cx, |store| store.backups = Backups::pretend(some_backups()));
            if let Some(popup) = popup.clone() {
                Store::ask(cx, popup);
            }
        }));
    }

    let pages = [
        PageId::Dashboard,
        PageId::Friends,
        PageId::Explore,
        PageId::Groups,
    ];
    for one in pages {
        // Nobody signed in, and one platform that answers nothing.
        for (how, password) in [("out", None), ("silent", Some(pretend::SILENT))] {
            let scene = page(one);
            scenes.push(Scene {
                name: format!("{how}-{}", scene.name),
                password,
                ..scene
            });
        }
    }
    // Lists that are not whole.
    let world = Key::new(first, "wrld-aurora");
    for scene in [
        page(PageId::Avatars),
        page(PageId::Groups),
        Scene {
            presses: &["Favorites"],
            ..scene("explore-favorites", |cx| Store::go(cx, PageId::Explore))
        },
        scene("star-world", move |cx| {
            Store::go(cx, PageId::Explore);
            Store::open(cx, Details::World(world.clone()));
            Store::choose(cx, Some(Choosing::Favorites));
        }),
    ] {
        scenes.push(Scene {
            name: format!("gaps-{}", scene.name),
            password: Some(pretend::GAPS),
            ..scene
        });
    }
    // Nobody says who is online on the second platform, and what the first one said gets old.
    for one in [PageId::Friends, PageId::Dashboard, PageId::Inbox] {
        let scene = page(one);
        scenes.push(Scene {
            name: format!("deaf-{}", scene.name),
            password: Some(pretend::DEAF),
            about: Some(Platform::ALL[1]),
            ..scene
        });
    }
    // Every answer a sign-in can get.
    for (name, password) in [
        ("sign-in", None),
        ("sign-in-wrong", Some(pretend::WRONG)),
        ("sign-in-code", Some(pretend::NEEDS_CODE)),
        ("sign-in-away", Some(pretend::GOES_AWAY)),
        ("sign-in-ended", Some(pretend::ENDS)),
    ] {
        scenes.push(Scene {
            password,
            ..scene(name, Store::go_to_accounts)
        });
    }
    let steps = [
        ("setup-welcome", SetupStep::Welcome),
        ("setup-sign-in", SetupStep::SignIn),
        ("setup-pages", SetupStep::Pages),
        ("setup-dashboard", SetupStep::Dashboard),
        ("setup-alerts", SetupStep::Alerts),
        ("setup-look", SetupStep::Look),
        ("setup-done", SetupStep::Done),
    ];
    for (name, step) in steps {
        // Nobody is signed in on the way in, and somebody is at the end.
        let password = (step == SetupStep::Done).then_some(WORKS);
        scenes.push(Scene {
            password,
            ..scene(name, move |cx| Store::set_up(cx, Some(step)))
        });
    }
    scenes.push(scene("setup-lost-settings", |cx| {
        Store::set_up(cx, Some(SetupStep::Welcome));
        Store::change(cx, |store| {
            store.lost_settings = Some("settings.unread.json".into());
            store.save_failed = true;
        });
    }));
    scenes.push(Scene {
        password: None,
        ..scene("setup-none-on", |cx| {
            Store::change_settings(cx, |settings| settings.platforms.clear());
            Store::set_up(cx, Some(SetupStep::SignIn));
        })
    });
    for (name, password, scale) in [
        ("setup-sign-in-large", None, LARGE),
        ("setup-sign-in-wrong", Some(pretend::WRONG), AS_OPENED),
        ("setup-sign-in-wrong-low", Some(pretend::WRONG), LOW),
        ("setup-sign-in-code", Some(pretend::NEEDS_CODE), AS_OPENED),
    ] {
        scenes.push(Scene {
            password,
            scale,
            ..scene(name, |cx| Store::set_up(cx, Some(SetupStep::SignIn)))
        });
    }
    scenes.push(Scene {
        about: Some(first),
        ..scene("sign-out", move |cx| {
            Store::go_to_accounts(cx);
            Store::ask(cx, Popup::SignOut(first));
        })
    });
    scenes
}

fn key_of(details: &Details) -> &Key {
    match details {
        Details::Person(key)
        | Details::Stranger(key)
        | Details::World(key)
        | Details::Room { world: key, .. }
        | Details::Group(key)
        | Details::Avatar(key) => key,
    }
}

/// Brings all friends together in this many instances, on one platform after the other.
fn gather(cx: &mut App, instances: usize) {
    Store::change(cx, |store| {
        for (index, platform) in Platform::ALL.iter().enumerate() {
            let friends = store.data.friends_mut().values_mut();
            let mut friends: Vec<_> = friends.filter(|one| one.platform == *platform).collect();
            let places = friends
                .iter_mut()
                .filter_map(|one| one.place_mut().cloned());
            let mut worlds: Vec<_> = places.filter(|it| it.world_name().is_some()).collect();
            worlds.sort_by(|one, other| one.world_id.cmp(&other.world_id));
            worlds.dedup_by(|one, other| one.world_id == other.world_id);
            let here = (index..instances).step_by(Platform::ALL.len());
            let places = worlds.iter().cycle().zip(here);
            let places = places.map(|(world, number)| Place {
                instance_id: number.to_string(),
                ..world.clone()
            });
            let places: Vec<_> = places.collect();
            for (number, friend) in friends.into_iter().enumerate() {
                friend.presence = Presence::InGame;
                friend.status = friend.status.map(|_| UserStatus::Online);
                friend.move_to(places.get(number % places.len().max(1)).cloned());
            }
        }
    });
}

/// A few backups that nobody made.
const BACKUP_FOLDER: &str = "/Volumes/Archive/Mika/VRX backups";
const OWN_FOLDER: &str = "/Users/mika/Library/Application Support/vrx-rs/backups";
/// Tells the backup that was made last from the others.
const NEWEST_MARK: u32 = 2;

/// The history was damaged before the newest of [`some_backups`] was made.
fn history_began_anew(cx: &mut App) {
    Store::change_settings(cx, |settings| {
        settings.backup_mark = NEWEST_MARK;
        settings.history_began_anew = Some(BeganAnew {
            file: "history.damaged.db".into(),
            is_seen: false,
        });
    });
}

fn some_backups() -> Vec<Backup> {
    let hours = [
        (Why::Due, 5, 5_400, BACKUP_FOLDER, NEWEST_MARK),
        (Why::DueWithoutHistory, 29, 120, BACKUP_FOLDER, 1),
        (Why::Due, 53, 5_310, BACKUP_FOLDER, 1),
        (Why::Safety, 60, 5_290, OWN_FOLDER, 1),
    ];
    let made = hours.map(|(why, hours, kilobytes, folder, mark)| Backup {
        file: PathBuf::from(folder).join("copy.db"),
        why,
        mark,
        at: SystemTime::now() - Duration::from_secs(hours * 60 * 60),
        bytes: kilobytes * 1024,
    });
    made.into()
}

/// Turns the first platform that is on off and on, which makes VRX ask whether its saved
/// sign-in still works.
fn ask_again(cx: &mut App) {
    let platforms = Store::of(cx).settings.platforms.clone();
    let others = Platform::ALL.iter().copied();
    let others = others
        .filter(|one| Some(one) != platforms.first())
        .collect();
    Store::change_settings(cx, |settings| settings.platforms = others);
    Store::change_settings(cx, |settings| settings.platforms = platforms);
}

fn main() -> Result<()> {
    draw_words_as_designed();
    let wanted = std::env::args().nth(1).unwrap_or_default();
    fs::create_dir_all("shots")?;
    let mut cx = HeadlessAppContext::with_platform(
        gpui_platform::current_platform(true).text_system(),
        Arc::new(()),
        gpui_platform::current_headless_renderer,
    );
    let (_, computer) = cx.update(|cx| {
        // Whatever slides in is drawn where it ends up.
        cx.set_reduce_motion(true);
        set_up_sample(cx, true)
    })?;
    let view = std::env::temp_dir().join(format!("vrx-view-{}.png", std::process::id()));
    fs::write(&view, pretend::view()?)?;
    if let Ok(mut picks) = computer.picks.lock() {
        *picks = Some(view.clone());
    }
    cx.run_until_parked();
    let first_settings = cx.update(|cx| Store::of(cx).settings.clone());
    for look in looks() {
        let mut settings = first_settings.clone();
        look.set(&mut settings);
        let asked_first = settings.platforms.first();
        for scene in scenes() {
            let is_off = |one: Platform| !settings.platforms.contains(&one);
            if scene.about.is_some_and(is_off) {
                continue;
            }
            let name = format!("{}-{}", look.name, scene.name);
            if !name.contains(&wanted) {
                continue;
            }
            cx.update(|cx| {
                // Whatever the last picture was of is undone.
                let mut settings = first_settings.clone();
                settings.motion = vrx_app::Motion::Reduced;
                Store::change(cx, |store| {
                    store.popup = None;
                    store.friend_search.clear();
                    store.list = Some(WorldList::Popular);
                    store.setup = None;
                    store.lost_settings = None;
                    store.save_failed = false;
                    let releases = Arc::<PretendReleases>::default();
                    store.updates = Updates::new(releases, None, None);
                });
                Store::arrange(cx, false);
                Background::remove(cx);
                Store::change_settings(cx, |now| *now = settings);
                for platform in Platform::ALL {
                    Accounts::sign_out(cx, *platform);
                }
            });
            cx.run_until_parked();
            cx.update(|cx| {
                for platform in Platform::ALL {
                    // Without a connection, only the second platform says nothing.
                    let is_for_it =
                        asked_first == Some(platform) || scene.password == Some(pretend::DEAF);
                    let password = scene.password.map(|it| if is_for_it { it } else { WORKS });
                    if let Some(password) = password {
                        Accounts::sign_in(cx, *platform, "Mica".into(), Secret::new(password));
                    }
                }
            });
            cx.run_until_parked();
            cx.update(|cx| {
                Store::change(cx, |store| store.tab = SettingsTab::Appearance);
                Store::change_settings(cx, |settings| look.set(settings));
                (scene.show)(cx);
            });
            let opened = cx.update(|cx| Store::of(cx).details.clone());
            let is_of = |details| {
                settings
                    .platforms
                    .iter()
                    .any(|on| key_of(details).is_on(*on))
            };
            if opened.as_ref().is_some_and(|details| !is_of(details)) {
                continue;
            }
            cx.run_until_parked();
            if name.ends_with("away") || name.ends_with("ended") {
                cx.update(ask_again);
            }
            let (across, down) = scene.scale;
            let size = size(px(WINDOW_WIDTH * across), px(WINDOW_HEIGHT * down));
            let window = cx.open_window(size, |window, cx| cx.new(|cx| Shell::new(window, cx)))?;
            if name.contains("background") {
                cx.update(Background::choose);
            }
            if !scene.presses.is_empty() {
                let named = |_, window: &mut gpui::Window, _: &mut App| {
                    window.set_a11y_forced(true);
                };
                cx.update_window(window.into(), named)?;
            }
            draw(&mut cx, window.into())?;
            // Some things are only asked for once they were on screen for a moment, and VRX
            // does not talk about a short break.
            let is_deaf = scene.password == Some(pretend::DEAF);
            cx.advance_clock(Duration::from_secs(if is_deaf { 3 * 60 } else { 2 }));
            draw(&mut cx, window.into())?;
            for name in scene.presses {
                press(&mut cx, window.into(), name)?;
                cx.advance_clock(Duration::from_secs(2));
                draw(&mut cx, window.into())?;
            }
            for _ in 0..scene.tabs {
                let tab = Keystroke::parse("tab")?;
                cx.update_window(window.into(), |_, window, cx| {
                    window.dispatch_keystroke(tab, cx);
                })?;
                draw(&mut cx, window.into())?;
            }
            move_pointer(&mut cx, window.into(), &scene.pointer)?;
            let path = format!("shots/{name}.png");
            cx.capture_screenshot(window.into())?.save(&path)?;
            println!("{path}");
        }
    }
    fs::remove_file(view)?;
    Ok(())
}
