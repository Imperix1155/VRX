//! The Activity page: what friends did, and which rooms the user was in. The newest is
//! first.

use std::{cmp::Reverse, collections::BTreeMap, rc::Rc};

use gpui::{
    AppContext, Context, Div, Entity, IntoElement, ParentElement, Render, Subscription, Window,
};
use vrx_core::{Event, Happening, Platform};
use vrx_ui::{
    Ui,
    kit::*,
    labels::{Words, fill, words},
    tokens::{AvatarSize, ControlSize},
};

use super::{
    dates::{Dates, Picked, calendar},
    instances::Instances,
    older::{Asked, Older},
    page_with_top,
    sources::{self, Sources},
};
use crate::{
    backups::Backups,
    data::{Entry, Key},
    events::{Kind, Sought, event_avatar, event_name, happened},
    history::Trouble,
    link::Links,
    store::{Details, PageId, Popup, Store},
    undone::{self, Undone},
    words::{CLEAR, LOADING, clock_in_row},
};

const SHOW: Words = words("Show", "表示");
const DATES: Words = words("Dates", "期間");
const SEARCH: Words = words("Names, worlds", "名前、ワールド");
const SEARCH_PLATFORMS: Words = words(
    "Names, worlds, platforms",
    "名前、ワールド、プラットフォーム",
);
const EMPTY: Words = words("No activity yet", "まだアクティビティはありません");
const EMPTY_DETAIL: Words = words(
    "Friends coming online, joining worlds and going offline show up here while VRX is open, and \
     stay after a restart.",
    "VRXを開いている間、フレンドのオンライン、ワールド移動、オフラインがここに表示され、\
     再起動後も残ります。",
);
const KEPT: Words = words("Kept: {}", "保存期間：{}");
pub const OLDER: Words = words("Show older", "さらに前を表示");
const FULL: Words = words(
    "VRX can’t save activity right now. Is the disk full?",
    "いまアクティビティを保存できません。ディスクの空き容量をご確認ください。",
);
const UNSAVED: Words = words(
    "VRX can’t save activity right now. What happens now may be gone when VRX closes.",
    "いまアクティビティを保存できません。いま起きていることは、VRXを閉じると消えるかもしれません。",
);
const FROM_A_NEWER: Words = words(
    "A newer VRX saved your activity, so this one can’t add to it or delete from it. Update VRX.",
    "アクティビティは新しいバージョンのVRXで保存されているため、このVRXでは追加も削除もできません。\
     VRXを更新してください。",
);
const UNDELETED: Words = words(
    "VRX can’t change its file right now, so what you deleted is still in there. It tries again \
     every minute.",
    "いまファイルを変更できないため、削除した内容がまだ残っています。1分ごとにもう一度試します。",
);
const LOST: Words = words(
    "VRX couldn’t save some of what happened since it started, so that part is missing. New \
     activity is saved again.",
    "VRXの起動後に起きたことの一部を保存できませんでした。新しいアクティビティは保存されています。",
);
const UNREAD: Words = words(
    "VRX couldn’t read the saved activity. Use “Show older” to try again.",
    "保存されたアクティビティを読み込めませんでした。「さらに前を表示」でもう一度試せます。",
);
pub const NO_MATCH: Words = words("No matches", "一致するものはありません");
pub const NO_MATCH_DETAIL: Words = words(
    "Nothing in this list matches the search or the dates.",
    "検索や期間に合うものは、この一覧にありません。",
);

/// How many empty rows show while the file is read.
const ROWS: usize = 6;

/// A row of the list.
enum Line {
    /// The place of an entry in memory.
    Here(usize),
    /// One that only the file has.
    OnFile(Entry),
}

pub struct Activity {
    dates: Dates,
    picked: Picked,
    search: Typed,
    /// The user wants to see more than what is in memory.
    goes_back: bool,
    older: Entity<Older>,
    rooms: Entity<Instances>,
    _watching: [Subscription; 3],
}

impl Activity {
    pub fn new(cx: &mut Context<Self>) -> Self {
        let search = Typed::new("", cx);
        let older = cx.new(|_| Older::default());
        let rooms = cx.new(|_| Instances::new());
        let watching = [
            search.redraws(cx),
            cx.observe(&older, |_, _, cx| cx.notify()),
            cx.observe(&rooms, |_, _, cx| cx.notify()),
        ];
        Self {
            dates: Dates::All,
            picked: Picked::new(),
            search,
            goes_back: false,
            older,
            rooms,
            _watching: watching,
        }
    }

    /// What friends did. Says too whether there is nothing of that at all.
    fn events(&self, sources: &Sources, cx: &mut Context<Self>) -> (Div, bool) {
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let kind = store.settings.activity;
        let sought = Sought::new(&self.search.text(cx), &store.data);
        let (since, until) = self.dates.between(&self.picked);
        // Whoever looks for something finds it, however long ago it was. Everybody else
        // goes back step by step.
        let is_narrowed = !sought.is_nothing() || self.dates != Dates::All;
        let looks = is_narrowed || kind != Kind::All || self.goes_back;
        let goes_on = goes_on(ui, store);
        let of = ui.platforms.iter().filter(|one| ui.shows(*one));
        let of = of.filter_map(|platform| {
            // Whoever looks for a name needs what the file knows about names, too.
            let only_names = (!sought.is_nothing()).then_some(i64::MIN);
            let end = goes_on.get(&platform).copied().or(only_names)?;
            Some((store.links.owner(platform)?, end))
        });
        let asked = Asked {
            of: of.collect(),
            kind,
            sought: sought.clone(),
            since,
            until,
            deletions: store.history.deletions(),
        };
        self.older.update(cx, |older, cx| {
            if looks {
                older.look_for(asked, cx);
            } else {
                older.stop();
            }
        });
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let older = self.older.read(cx);
        let has_any = |event: &Event| ui.shows(event.platform) && kind.has(&event.what);
        let end = goes_on.values().max().copied();
        let is_here = |entry: &Entry| {
            let own = goes_on.get(&entry.event.platform).copied();
            let end = if looks { own } else { end };
            end.is_none_or(|end| entry.id >= end)
        };
        let events = store.data.events.iter().enumerate();
        let mut seen = events
            .filter(|(_, entry)| is_here(entry) && has_any(&entry.event))
            .peekable();
        let has_none_here = seen.peek().is_none();
        let complete_from = older.complete_from();
        let rows = seen.filter(|(_, entry)| {
            let event = &entry.event;
            complete_from.is_none_or(|from| entry.id >= from)
                && since.is_none_or(|since| event.at >= since)
                && until.is_none_or(|until| event.at < until)
                && sought.is_in(event, older.names())
        });
        let mut rows: Vec<(i64, Line)> = rows
            .map(|(index, entry)| (entry.id, Line::Here(index)))
            .collect();
        let remembers = store.links.is_remembering();
        let forgot = |platform| ui.shows(platform) && store.links.forgot(platform);
        // Whoever looks for something gets the answer from the file.
        let forgot = !looks && ui.platforms.iter().any(forgot);

        rows.extend(
            older
                .found()
                .map(|entry| (entry.id, Line::OnFile(entry.clone()))),
        );
        rows.sort_by_key(|(id, _)| Reverse(*id));
        let has_none_there = !older.is_reading() && older.found().next().is_none();
        let nothing_yet = has_none_here
            && if looks {
                has_none_there && !is_narrowed
            } else {
                goes_on.is_empty()
            };
        let has_more = if looks {
            older.has_more() || older.has_failed() || older.is_reading() && !goes_on.is_empty()
        } else {
            !goes_on.is_empty()
        };
        let is_reading = remembers || older.is_reading() || rows.is_empty() && sources.is_loading();
        let is_unread = !is_reading && (forgot || older.has_failed());

        let ui = cx.global::<Ui>();
        let rows: Rc<[Line]> = rows.into_iter().map(|(_, line)| line).collect();
        let empty = (rows.is_empty() && !is_reading && !is_unread).then(|| {
            let (title, detail) = if nothing_yet {
                (EMPTY, EMPTY_DETAIL)
            } else {
                (NO_MATCH, NO_MATCH_DETAIL)
            };
            empty_state(Icon::Activity, ui.say(title), ui.say(detail))
        });
        let loading = (rows.is_empty() && is_reading).then(|| loading_rows("loading", ROWS));
        let list = (!rows.is_empty()).then(|| {
            long_list(
                rows,
                |_| 0,
                |line, _, cx| {
                    let (ui, store) = (cx.global::<Ui>(), Store::of(cx));
                    let entry = match line {
                        Line::Here(index) => store.data.events.get(*index),
                        Line::OnFile(entry) => Some(entry),
                    };
                    stack().children(entry.map(|entry| row(entry, ui, store)))
                },
            )
        });
        let older = has_more.then(|| {
            let words = if is_reading { LOADING } else { OLDER };
            let older = button("older", ui.say(words))
                .off(is_reading)
                .on_press(cx.listener(move |page, _, _, cx| {
                    if looks {
                        page.older.update(cx, Older::show_more);
                    } else if forgot {
                        Links::remember_again(cx);
                    } else {
                        // What is on file comes into this page and not into memory: that
                        // has room for so much, and lets the oldest go first.
                        page.goes_back = true;
                        cx.notify();
                    }
                }));
            toolbar().child(older)
        });
        let all = stack()
            .children(is_unread.then(|| warning(ui.say(UNREAD))))
            .children(sources.notices(ui))
            .children(list)
            .children(loading)
            .children(empty)
            .children(older);
        (all, nothing_yet)
    }
}

fn row(entry: &Entry, ui: &Ui, store: &Store) -> Surface {
    let event = &entry.event;
    let key = Key::new(event.platform, &event.friend_id);
    let name = event_name(event, store);
    let what = happened(ui, &event.what);
    let at = clock_in_row(ui, event.at);
    let id = format!("event {}", entry.id);
    let label = spoken([name, &what, &at]);
    let row = platform_row(event.platform)
        .child(event_avatar(event, store).sized(AvatarSize::Tiny))
        .child(title_and_detail(name.to_owned(), what).calm())
        .child(platform_name_pill(event.platform))
        .child(when(at));
    // Someone who is no longer a friend has no details to open.
    if store.data.friend(&key).is_none() {
        return row.named(id, label);
    }
    row.on_press(id, label, move |_, _, cx| {
        Store::open(cx, Details::Person(key.clone()));
    })
}

/// Where the entries in memory end, on each platform that is showing and has older ones on
/// file.
fn goes_on(ui: &Ui, store: &Store) -> BTreeMap<Platform, i64> {
    let ends = store.data.goes_on.iter();
    let ends = ends.filter(|(platform, _)| ui.shows(**platform));
    ends.map(|(platform, end)| (*platform, *end)).collect()
}

/// What there is to say about a file that does not work.
pub(super) const fn says(trouble: Trouble) -> Words {
    match trouble {
        Trouble::Unsaved => UNSAVED,
        Trouble::Full => FULL,
        Trouble::Newer => FROM_A_NEWER,
        Trouble::Undeleted => UNDELETED,
        Trouble::Lost => LOST,
    }
}

/// How long activity is kept, and the way to change that.
pub(super) fn how_long(ui: &Ui, store: &Store) -> Button {
    let kept = fill(ui.say(KEPT), ui.say(store.settings.keep_for.label()));
    button("kept", kept)
        .sized(ControlSize::Small)
        .on_press(|_, _, cx| Store::ask(cx, Popup::KeepActivity { shorter: None }))
}

impl Render for Activity {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let page = page_with_top(PageId::Activity, cx);
        let sources = Sources::friends(sources::ACTIVITY, ui, store);
        if let Some(connect) = sources.connect(Icon::Activity, ui) {
            return page.child(glass_panel().child(connect));
        }

        let typed = self.search.text(cx);
        // While VRX stays open for that, the top of every page says it.
        let is_said = undone::keeps_open(store).iter().any(|one| match one {
            Undone::Deletion(_) | Undone::Activity(_) => true,
            Undone::Settings | Undone::SignOut(_) | Undone::Backup => false,
        });
        let trouble = store.history.trouble().filter(|_| !is_said).map(says);
        let kind = store.settings.activity;
        let (list, nothing_yet) = if kind == Kind::Rooms {
            let accounts = Sources::accounts(sources::INSTANCES, ui, store);
            let (notices, is_checking) = (accounts.notices(ui), accounts.is_loading());
            let between = self.dates.between(&self.picked);
            let is_empty = self.rooms.update(cx, |rooms, cx| {
                rooms.look_for(&typed, between, cx);
                rooms.is_empty()
            });
            // Nobody knows yet whether there is nothing.
            let is_unknown = is_empty && (is_checking || !notices.is_empty());
            let loading = (is_unknown && is_checking).then(|| loading_rows("loading", ROWS));
            let rooms = (!is_unknown).then(|| self.rooms.clone());
            let all = stack().children(notices).children(loading).children(rooms);
            (all.into_any_element(), is_empty)
        } else {
            let (list, nothing_yet) = self.events(&sources, cx);
            (list.into_any_element(), nothing_yet)
        };
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);

        let kinds = Kind::ALL.map(|kind| (kind, ui.say(kind.label())));
        let kinds = segmented("kinds", kinds, &kind, |kind: &Kind, _, cx| {
            let kind = *kind;
            Store::change_settings(cx, |settings| settings.activity = kind);
        });
        let dates = Dates::ALL.map(|dates| (dates, ui.say(dates.label())));
        let dates = segmented(
            "dates",
            dates,
            &self.dates,
            cx.listener(|page, dates: &Dates, _, cx| {
                page.dates = *dates;
                cx.notify();
            }),
        );
        // It takes everything of this kind, so not while a search or dates hide
        // some of it.
        let narrowed = !typed.trim().is_empty() || self.dates != Dates::All;
        // Since when friends are friends, and what they were called, goes with it. That can
        // be there without anything on this page.
        let has_nothing = nothing_yet && !kind.has(&Happening::Added);
        let clear = button("clear", ui.say(CLEAR))
            .sized(ControlSize::Small)
            // What is on its way from the file would come back.
            .off(has_nothing || narrowed || store.links.is_remembering())
            .on_press(move |_, _, cx| {
                // The question says that backups stay as they are.
                Backups::look(cx);
                Store::ask(cx, Popup::ClearActivity(kind));
            });
        let custom = (self.dates == Dates::Custom).then(|| {
            pill_row()
                .child(calendar(&self.picked, |page| &mut page.picked, cx))
                .child(note(self.picked.say(ui)))
        });
        let hint = if ui.platforms.is_mono() {
            SEARCH
        } else {
            SEARCH_PLATFORMS
        };
        let search = text_field("search", &self.search, ui.say(hint));
        page.child(
            glass_panel().child(
                stack()
                    .child(toolbar().child(kinds.label(ui.say(SHOW))))
                    .child(field_with_button(
                        search,
                        how_long(ui, store).sized(ControlSize::Large),
                    ))
                    // Beside the kinds there is no room for it in every language.
                    .child(toolbar().child(dates.label(ui.say(DATES))).at_end(clear))
                    .children(custom)
                    .children(trouble.map(|words| warning(ui.say(words))))
                    .child(list),
            ),
        )
    }
}
