//! Moving the sidebar's pages and the Dashboard's sections around: how that starts
//! and ends, and what a section looks like.

use std::rc::Rc;

use gpui::{AnyElement, App, Div, IntoElement, ParentElement, Window};
use vrx_ui::{
    Ui,
    kit::*,
    labels::{self, Language, Words, words},
    tokens::Share,
};

use crate::{
    settings::{Block, DashboardSection, Settings},
    store::{PageId, Store},
};

const REORDER: Words = words("Reorder", "並べ替え");
const DONE: Words = words("Done", "完了");
const RESET: Words = words("Reset order", "順番をリセット");
const COMPACT: Words = words("Compact", "コンパクト");
const FILL: Words = words("Expand to fill", "広げて埋める");
const KEEP: Words = words("Keep my width", "この幅のまま");
const WIDTH: Words = words("Width", "幅");
const WITH_ROOM: Words = words("If there is room", "行に空きがあるとき");
const MOVE_UP: Words = words("Move up", "上へ移動");
const MOVE_DOWN: Words = words("Move down", "下へ移動");

/// The sections that are on screen, and the one of them the pointer is on.
#[derive(Clone)]
pub struct PointedAt {
    pub shown: Rc<[DashboardSection]>,
    pub index: usize,
}

/// Goes to the Dashboard and starts.
pub fn reorder_button(ui: &Ui) -> Button {
    button("reorder", ui.say(REORDER)).on_press(|_, _, cx| {
        // In this order the Dashboard asks for nothing until it shows something.
        Store::arrange(cx, true);
        Store::go(cx, PageId::Dashboard);
    })
}

/// What the other mouse button offers on the sidebar and the Dashboard.
pub fn offer(ui: &Ui, store: &Store) -> Menu {
    let starts = !store.arranging;
    let words = ui.say(if starts { REORDER } else { DONE });
    let choose = move |_: &_, _: &mut Window, cx: &mut App| Store::arrange(cx, starts);
    let menu = menu_at(store.asked_at, |_, cx| Store::choose(cx, None));
    let everything = menu_item(words, words, choose);
    let Some((pointed, block)) = store.asked_about.as_ref().and_then(|it| about(it, store)) else {
        return menu.child(everything);
    };
    let section = block.section;
    let compact = section.can_be_compact().then(|| {
        let switch = compact_on_off(section, ui, store);
        menu_setting(ui.say(COMPACT), switch)
    });
    menu.more(everything, for_section(pointed, block, ui))
        .children(compact)
}

/// The section that was asked about, as it is now.
fn about<'a>(pointed: &'a PointedAt, store: &'a Store) -> Option<(&'a PointedAt, &'a Block)> {
    let section = pointed.shown.get(pointed.index)?;
    let mut blocks = store.settings.dashboard.iter();
    Some((pointed, blocks.find(|block| block.section == *section)?))
}

/// How wide a section is, and where it goes, without moving everything around.
fn for_section(pointed: &PointedAt, block: &Block, ui: &Ui) -> Vec<AnyElement> {
    let section = block.section;
    let shares = Share::ALL.map(|share| {
        let words = labels::share(share, ui.language);
        let choice = choice(words, move |settings| {
            change_block(settings, section, |block| block.share = share);
        });
        choice.chosen(block.share == share)
    });
    // One that is as wide as the row has no room beside it.
    let fills = (block.share != Share::Full).then(|| {
        [(FILL, true), (KEEP, false)].map(|(words, fills)| {
            let choice = choice(ui.say(words), move |settings| {
                change_block(settings, section, |block| block.fills = fills);
            });
            choice.chosen(block.fills == fills)
        })
    });
    let with_room = fills.is_some().then(|| menu_title(ui.say(WITH_ROOM)));
    let (from, last) = (pointed.index, pointed.shown.len().saturating_sub(1));
    let goes = [
        (MOVE_UP, from.checked_sub(1)),
        (MOVE_DOWN, Some(from + 1).filter(|to| *to <= last)),
    ];
    let goes = goes.map(|(words, to)| {
        let shown = pointed.shown.clone();
        let go = move |settings: &mut Settings| {
            if let Some(to) = to {
                settings.move_section(&shown, from, to);
            }
        };
        choice(ui.say(words), go).off(to.is_none())
    });
    let mut choices = vec![menu_title(ui.say(WIDTH)).into_any_element()];
    choices.extend(shares.map(IntoElement::into_any_element));
    choices.extend(with_room.map(IntoElement::into_any_element));
    let fills = fills.into_iter().flatten();
    choices.extend(fills.map(IntoElement::into_any_element));
    choices.push(line().into_any_element());
    choices.extend(goes.map(IntoElement::into_any_element));
    choices
}

/// Changes the settings and closes the menu.
fn choice(words: &'static str, change: impl Fn(&mut Settings) + 'static) -> MenuItem {
    menu_item(words, words, move |_, _, cx| {
        Store::choose(cx, None);
        Store::change_settings(cx, &change);
    })
}

pub fn change_block(
    settings: &mut Settings,
    section: DashboardSection,
    change: impl FnOnce(&mut Block),
) {
    let mut blocks = settings.dashboard.iter_mut();
    if let Some(block) = blocks.find(|block| block.section == section) {
        change(block);
    }
}

/// Everything back where it came in, and the way out.
pub fn ending(ui: &Ui, store: &Store) -> impl IntoElement + use<> {
    let is_new = {
        let mut reset = store.settings.clone();
        reset.reset_order();
        reset == store.settings
    };
    let reset = button("reset-order", ui.say(RESET))
        .kind(ButtonKind::Quiet)
        .off(is_new)
        .on_press(|_, _, cx| {
            Store::change_settings(cx, Settings::reset_order);
        });
    let done = button("order-done", ui.say(DONE)).on_press(|_, _, cx| Store::arrange(cx, false));
    toolbar().child(reset).at_end(done)
}

/// Whether a section shows short cards in the place of pictures.
pub fn compact_switch(
    section: DashboardSection,
    ui: &Ui,
    store: &Store,
) -> impl IntoElement + use<> {
    with_name(COMPACT, compact_on_off(section, ui, store), ui)
}

fn compact_on_off(section: DashboardSection, ui: &Ui, store: &Store) -> Segmented {
    let is_compact = store.settings.compact.contains(&section);
    switch(section, COMPACT, is_compact, ui, move |settings, on| {
        if on {
            settings.compact.insert(section);
        } else {
            settings.compact.remove(&section);
        }
    })
}

/// Whether a section takes the room that is left in its row.
pub fn fill_switch(block: &Block, ui: &Ui) -> impl IntoElement + use<> {
    let section = block.section;
    let switch = switch(section, FILL, block.fills, ui, move |settings, on| {
        change_block(settings, section, |block| block.fills = on);
    });
    with_name(FILL, switch, ui)
}

fn with_name(what: Words, switch: Segmented, ui: &Ui) -> Div {
    pill_row().child(page_note(ui.say(what))).child(switch)
}

fn switch(
    section: DashboardSection,
    what: Words,
    is_on: bool,
    ui: &Ui,
    turn: impl Fn(&mut Settings, bool) + 'static,
) -> Segmented {
    let words = ui.say(what);
    let id = format!("{} {section:?}", what.in_language(Language::English));
    let switch = on_off(id, is_on, ui, move |on, _, cx| {
        let on = *on;
        Store::change_settings(cx, |settings| turn(settings, on));
    });
    switch.label(format!("{words}, {}", ui.say(section.label())))
}
