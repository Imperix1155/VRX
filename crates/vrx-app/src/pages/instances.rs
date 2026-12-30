//! The rooms the user was in, newest first. The Activity page shows them. All of it
//! is in the history on this computer, and no platform is asked.

use std::{rc::Rc, time::SystemTime};

use gpui::{Context, IntoElement, ParentElement, Render, Task, Window};
use vrx_core::folded;
use vrx_platforms::Few;
use vrx_ui::{
    Ui,
    kit::*,
    labels::{Words, fill, words},
    tokens::ControlSize,
};

use crate::{
    data::Key,
    events::other_names,
    history::{KeepFor, Met, Names, Owner, Search, Stay},
    store::{Details, Store},
    words::{
        LOADING, TRY_AGAIN, UNKNOWN_WORLD, between, clock, clock_in_row, duration, from_to, people,
    },
};

use super::activity::{NO_MATCH, NO_MATCH_DETAIL, OLDER};

const EMPTY: Words = words("No instances yet", "まだインスタンスはありません");
const EMPTY_DETAIL: Words = words(
    "The instances you join, and who was there, show up here. They come from the game’s own log \
     file on this computer, or from your live connection. If the game’s settings have “Logging”, \
     it has to be on “Full”.",
    "参加したインスタンスと、そこにいた人がここに表示されます。このパソコンにあるゲームの\
     ログファイル、またはライブ接続から記録します。ゲームの設定に「Logging」がある場合は、\
     「Full」（完全）にしてください。",
);
const UNSAVED: Words = words(
    "Nothing is saved while activity is kept only until VRX closes. Change “Kept” to start an \
     instance log.",
    "アクティビティの保存期間が「VRXを閉じるまで」の間は保存されません。「保存期間」を変えると\
     インスタンスの記録が始まります。",
);
const FAILED: Words = words(
    "Couldn’t load your instances.",
    "インスタンスを読み込めませんでした。",
);
const HERE_NOW: Words = words("You’re here now", "いまここにいます");
const NOBODY: Words = words("No one else seen", "ほかの人は確認できませんでした");
const NOBODY_THERE: Words = words(
    "No one else was seen in this instance.",
    "このインスタンスでは、ほかの人は確認できませんでした。",
);
const PEOPLE_FAILED: Words = words(
    "Couldn’t load who was there.",
    "いた人を読み込めませんでした。",
);
const STILL_HERE: Words = words("still here", "まだいます");
const NOT_ALL: Words = words(
    "VRX only shows the first {} people.",
    "VRX に表示されるのは最初の {} 人だけです。",
);
const WHO_WAS_THERE: Words = words("Show who was there", "いた人を表示");

/// How many rooms show at first, and how many more every time the user wants older
/// ones.
const PAGE: usize = 50;
/// How many empty rows show while the file is read.
const ROWS: usize = 6;

/// Which rooms the user wants to see.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct Narrowed {
    /// Each account on the platforms that show, with the words that have to be in a
    /// world's name or in the names of whoever was there.
    of: Vec<(Owner, Vec<String>)>,
    /// What VRX calls people, besides what the file knows.
    names: Names,
    since: Option<SystemTime>,
    until: Option<SystemTime>,
}

impl Narrowed {
    fn whose(&self) -> impl Iterator<Item = &Owner> {
        self.of.iter().map(|(owner, _)| owner)
    }
}

/// What the file says, once it did.
enum Read<T> {
    Reading,
    Failed,
    Here(T),
}

struct Open {
    stay: i64,
    people: Read<Few<Met>>,
    _reading: Task<()>,
}

pub struct Instances {
    narrowed: Narrowed,
    /// How often the rooms had changed when this was read.
    changes: Option<u64>,
    /// How many the user wants to see.
    most: usize,
    /// `None` until the file said something.
    stays: Option<Rc<[Stay]>>,
    /// What the user looked for then, and how often something had been deleted.
    read_for: (Narrowed, u64),
    has_more: bool,
    /// The file did not say what VRX asked for last.
    has_failed: bool,
    open: Option<Open>,
    reading: Option<Task<()>>,
}

impl Instances {
    pub fn new() -> Self {
        Self {
            narrowed: Narrowed::default(),
            changes: None,
            most: PAGE,
            stays: None,
            read_for: (Narrowed::default(), 0),
            has_more: false,
            has_failed: false,
            open: None,
            reading: None,
        }
    }

    /// Whether there is nothing at all, whatever the user looks for.
    pub fn is_empty(&self) -> bool {
        self.stays.as_ref().is_some_and(|stays| stays.is_empty())
    }

    /// Shows only rooms with all these words, between two moments. Reads them when that
    /// is something else than before, or when the user went somewhere since.
    pub fn look_for(
        &mut self,
        typed: &str,
        (since, until): (Option<SystemTime>, Option<SystemTime>),
        cx: &mut Context<Self>,
    ) {
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let typed = folded(typed);
        let owners = ui.platforms.iter().filter(|one| ui.shows(*one));
        let owners = owners.filter_map(|platform| store.links.owner(platform));
        let of = owners.map(|owner| {
            let info = owner.platform.info();
            let platform = format!("{} {}", info.name, info.acronym).to_lowercase();
            // The platform's own name is in no room.
            let words = typed
                .split_whitespace()
                .filter(|word| !platform.contains(word));
            (owner, words.map(str::to_owned).collect())
        });
        let names = if typed.trim().is_empty() {
            Names::new()
        } else {
            other_names(&store.data)
        };
        let narrowed = Narrowed {
            of: of.collect(),
            names,
            since,
            until,
        };
        let changes = Some(store.history.rooms());
        if narrowed != self.narrowed {
            if !self.narrowed.whose().eq(narrowed.whose()) {
                // Nobody sees where somebody else was, not even for a moment.
                self.stays = None;
                self.has_more = false;
            }
            self.narrowed = narrowed;
            self.most = PAGE;
            self.open = None;
        } else if self.changes == changes {
            return;
        }
        self.changes = changes;
        self.read(cx);
    }

    fn read(&mut self, cx: &mut Context<Self>) {
        let search = Search {
            of: self.narrowed.of.clone(),
            names: self.narrowed.names.clone(),
            since: self.narrowed.since,
            until: self.narrowed.until,
        };
        let most = self.most;
        let history = &Store::of(cx).history;
        let deletions = history.deletions();
        // One more than that says whether there are more.
        let stays = history.stays(cx, search, most + 1);
        self.reading = Some(cx.spawn(async move |this, cx| {
            let stays = stays.await;
            this.update(cx, |this, cx| {
                if Store::of(cx).history.deletions() != deletions {
                    // Some of these may be deleted by now.
                    return this.read(cx);
                }
                this.reading = None;
                this.has_failed = stays.is_none();
                let read_for = (this.narrowed.clone(), deletions);
                if let Some(mut stays) = stays {
                    this.has_more = stays.len() > most;
                    stays.truncate(most);
                    this.stays = Some(stays.into());
                    this.read_for = read_for;
                } else if this.read_for != read_for {
                    // What shows is something else, or some of it is deleted by now.
                    this.stays = None;
                }
                // Somebody may have come since, or the room may be over.
                if let Some(stay) = this.open.as_ref().map(|open| open.stay) {
                    this.read_people(stay, cx);
                }
                cx.notify();
            })
            .ok();
        }));
    }

    fn stay(&self, id: i64) -> Option<&Stay> {
        self.stays
            .iter()
            .flat_map(|stays| stays.iter())
            .find(|stay| stay.id == id)
    }

    /// Shows who was in a room, or hides it.
    fn turn(&mut self, stay: i64, cx: &mut Context<Self>) {
        if self.open.take().is_none_or(|open| open.stay != stay) {
            self.read_people(stay, cx);
        }
        cx.notify();
    }

    fn read_people(&mut self, id: i64, cx: &mut Context<Self>) {
        let platform = self.stay(id).map(|stay| stay.platform);
        let store = Store::of(cx);
        let Some(owner) = platform.and_then(|platform| store.links.owner(platform)) else {
            self.open = None;
            return;
        };
        let people = store.history.met(cx, &owner, id);
        let reading = cx.spawn(async move |this, cx| {
            let people = people.await;
            this.update(cx, |this: &mut Self, cx| {
                if let Some(open) = this.open.as_mut().filter(|open| open.stay == id) {
                    open.people = people.map_or(Read::Failed, Read::Here);
                }
                cx.notify();
            })
            .ok();
        });
        // What shows stays until there is something newer.
        let before = self.open.take().filter(|open| open.stay == id);
        self.open = Some(Open {
            stay: id,
            people: before.map_or(Read::Reading, |open| open.people),
            _reading: reading,
        });
    }

    fn row(&self, stay: &Stay, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let ui = cx.global::<Ui>();
        let world = stay.world.as_deref().filter(|world| !world.is_empty());
        let world = world.unwrap_or(ui.say(UNKNOWN_WORLD)).to_owned();
        let long = match stay.gone {
            Some(gone) => {
                let long = gone.duration_since(stay.came).unwrap_or_default();
                duration(ui, long)
            }
            None => ui.say(HERE_NOW).to_owned(),
        };
        let others = match stay.people {
            0 => ui.say(NOBODY).to_owned(),
            count => people(ui, count),
        };
        let detail = format!("{long} · {others}");
        let came = clock_in_row(ui, stay.came);
        let label = spoken([world.as_str(), &detail, &came, ui.say(WHO_WAS_THERE)]);
        let open = self.open.as_ref().filter(|open| open.stay == stay.id);
        let who = open.map(|open| who(open, stay, ui, Store::of(cx)));
        let id = stay.id;
        let row = platform_row(stay.platform)
            .child(title_and_detail(world, detail).calm())
            .child(platform_name_pill(stay.platform))
            .child(when(came))
            .on_press(
                format!("stay {id}"),
                label,
                cx.listener(move |this, _, _, cx| this.turn(id, cx)),
            );
        list().child(row).children(who)
    }
}

/// Who was there, and from when to when.
fn who(open: &Open, stay: &Stay, ui: &Ui, store: &Store) -> Surface {
    let Few {
        first: people,
        is_all,
    } = match &open.people {
        Read::Reading => return glass_card().child(note(ui.say(LOADING))),
        Read::Failed => return glass_card().child(warning(ui.say(PEOPLE_FAILED))),
        Read::Here(people) => people,
    };
    if people.is_empty() {
        return glass_card().child(note(ui.say(NOBODY_THERE)));
    }
    let rows = people.iter().map(|met| {
        let key = Key::new(stay.platform, &met.id);
        let times = match met.gone {
            Some(gone) => from_to(ui, met.came, gone),
            None if stay.gone.is_none() => between(ui, &clock(ui, met.came), ui.say(STILL_HERE)),
            None => clock(ui, met.came),
        };
        let row = small_row(store.data.name_of(&key, &met.name).to_owned(), times);
        // Only a friend has details without asking a platform for them.
        if store.data.friend(&key).is_none() {
            return row;
        }
        row.on_press(format!("met {key}"), move |_, _, cx| {
            Store::open(cx, Details::Person(key.clone()));
        })
    });
    let not_all = (!is_all).then(|| note(fill(ui.say(NOT_ALL), people.len())).spoken());
    glass_card().children(not_all).child(list().children(rows))
}

impl Render for Instances {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let is_reading = self.reading.is_some();
        let page = stack();
        let page = match &self.stays {
            None if self.has_failed => page,
            None => return page.child(loading_rows("loading", ROWS)),
            Some(stays) if stays.is_empty() => {
                let is_all = self.narrowed.since.is_none()
                    && self.narrowed.until.is_none()
                    && self.narrowed.of.iter().all(|(_, words)| words.is_empty());
                let is_unsaved = Store::of(cx).settings.keep_for == KeepFor::Session;
                let (title, detail) = match (is_all, is_unsaved) {
                    (true, true) => (EMPTY, UNSAVED),
                    (true, false) => (EMPTY, EMPTY_DETAIL),
                    (false, _) => (NO_MATCH, NO_MATCH_DETAIL),
                };
                let ui = cx.global::<Ui>();
                page.child(empty_state(Icon::Activity, ui.say(title), ui.say(detail)))
            }
            Some(stays) => {
                let open = self.open.as_ref().map(|open| open.stay);
                // The open one is as tall as it needs to be.
                let rows = stays.iter().enumerate();
                let rows = rows.map(|(index, stay)| (index, usize::from(open == Some(stay.id))));
                let this = cx.entity();
                page.child(long_list(
                    rows.collect(),
                    |(_, kind)| *kind,
                    move |(index, _), _, cx| {
                        let index = *index;
                        this.update(cx, |this, cx| {
                            let stay = this.stays.as_ref();
                            let stay = stay.and_then(|stays| stays.get(index).cloned());
                            stack().children(stay.map(|stay| this.row(&stay, cx)))
                        })
                    },
                ))
            }
        };
        let ui = cx.global::<Ui>();
        // The rows that are there stay.
        let failed = self.has_failed.then(|| {
            let again = button("again", ui.say(TRY_AGAIN)).sized(ControlSize::Small);
            warning(ui.say(FAILED)).child(again.off(is_reading).on_press(cx.listener(
                |this, _, _, cx| {
                    this.read(cx);
                    cx.notify();
                },
            )))
        });
        let older = (self.has_more && !self.has_failed).then(|| {
            let words = if is_reading { LOADING } else { OLDER };
            let older = button("older", ui.say(words)).off(is_reading);
            toolbar().child(older.on_press(cx.listener(|this, _, _, cx| {
                this.most += PAGE;
                this.read(cx);
                cx.notify();
            })))
        });
        page.children(failed).children(older)
    }
}
