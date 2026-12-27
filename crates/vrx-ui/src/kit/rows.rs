//! A friend's row, the piece the Friends page is made of.

use gpui::{
    App, ClickEvent, ElementId, InteractiveElement, IntoElement, ParentElement, RenderOnce,
    SharedString, Styled, Window, div, px, relative, svg,
};
use vrx_core::{Access, InstanceAccess, Platform, Signal};

use crate::{
    Ui, labels,
    style::{Pane, TokenStyle, access_tone, platform_tab, signal_tone},
    tokens::*,
    upright::upright,
};

use super::{
    Avatar, Pill, Press, dot,
    layout::cut_name,
    note, pressable,
    reader::{one_thing, reads_whole, said, spoken},
    title_and_detail, written,
};

/// One friend in a list: the platform tab, their picture, name and place, and a
/// pill at the end. Also for anyone else a list is about.
pub fn friend_row(avatar: Avatar, name: impl Into<SharedString>, platform: Platform) -> FriendRow {
    FriendRow {
        avatar,
        name: name.into(),
        platforms: (platform, platform),
        starred: false,
        sought: SharedString::default(),
        other_name: None,
        says: None,
        detail: SharedString::default(),
        places: Vec::new(),
        when: None,
        pill: None,
        press: None,
        by_avatar: false,
    }
}

#[derive(IntoElement)]
pub struct FriendRow {
    avatar: Avatar,
    name: SharedString,
    platforms: (Platform, Platform),
    starred: bool,
    sought: SharedString,
    other_name: Option<SharedString>,
    says: Option<SharedString>,
    detail: SharedString,
    places: Vec<(InstanceAccess, SharedString)>,
    when: Option<SharedString>,
    pill: Option<Pill>,
    press: Option<(ElementId, Press)>,
    by_avatar: bool,
}

impl FriendRow {
    /// A person linked across platforms: their tab says VRX and runs from the
    /// first platform's color to the last one's.
    pub fn linked(mut self, last: Platform) -> Self {
        self.platforms.1 = last;
        self
    }

    pub fn starred(mut self, starred: bool) -> Self {
        self.starred = starred;
        self
    }

    /// Marks the words that they were found by. When those are only in another of their
    /// names, it shows in the place of [`FriendRow::says`].
    pub fn found_by(
        mut self,
        words: impl Into<SharedString>,
        other_name: Option<impl Into<SharedString>>,
    ) -> Self {
        self.sought = words.into();
        self.other_name = other_name.map(Into::into);
        self
    }

    /// What they wrote as their status, after the name.
    pub fn says(mut self, words: Option<impl Into<SharedString>>) -> Self {
        self.says = words.map(Into::into);
        self
    }

    /// Where they are, under the name.
    pub fn detail(mut self, words: impl Into<SharedString>) -> Self {
        self.detail = words.into();
        self
    }

    /// Where a linked person is on one platform, and who may join. Takes the
    /// place of [`FriendRow::detail`].
    pub fn place(mut self, access: InstanceAccess, world: impl Into<SharedString>) -> Self {
        self.places.push((access, world.into()));
        self
    }

    /// How long ago it was, for a row about something that happened.
    pub fn when(mut self, words: impl Into<SharedString>) -> Self {
        self.when = Some(words.into());
        self
    }

    pub fn pill(mut self, pill: Option<Pill>) -> Self {
        self.pill = pill;
        self
    }

    pub fn on_press(
        mut self,
        id: impl Into<ElementId>,
        press: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    ) -> Self {
        self.press = Some((id.into(), Box::new(press)));
        self
    }

    /// Only the picture can be pressed, not the whole row.
    pub fn by_avatar(mut self, by_avatar: bool) -> Self {
        self.by_avatar = by_avatar;
        self
    }
}

impl RenderOnce for FriendRow {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let mono = ui.platforms.is_mono();
        let (first, last) = self.platforms;
        let places: Vec<String> = self
            .places
            .iter()
            .map(|(access, world)| {
                let word = labels::access(*access, ui.access_words, ui.language);
                format!("{}: {world}, {word}", access.platform.info().name)
            })
            .collect();
        let pill = self.pill.as_ref().and_then(|pill| pill.spoken(ui));
        // The words that show in the place of what they say.
        let says = self.says.as_deref();
        let says = says.filter(|_| self.other_name.is_none());
        let label = spoken(
            [
                Some(self.name.as_ref()),
                self.other_name.as_deref(),
                self.avatar.status(ui),
                says,
                self.starred.then(|| ui.say(labels::FAVORITE)),
                (!mono).then_some(first.info().name),
                (first != last).then_some(last.info().name),
                Some(&self.detail),
                Some(&places.join(", ")),
                pill.as_deref(),
                self.when.as_deref(),
            ]
            .into_iter()
            .flatten(),
        );
        let id = self.name.clone();
        let words = title_and_detail(self.name.clone(), self.detail).starred(self.starred);
        let words = words.marked(self.sought);
        let words = match (self.other_name, self.says) {
            (Some(name), _) => words.other_name(name),
            (None, Some(says)) => words.says(says),
            (None, None) => words,
        };
        let places = (!self.places.is_empty()).then(|| {
            let place = |(access, world): (InstanceAccess, _)| {
                let word = labels::access(access, ui.access_words, ui.language);
                let color = match access.access {
                    Access::Tier(tier) => access_tone(tier).word,
                    Access::OfflineInstance | Access::Unknown => INK_MUTED,
                };
                div()
                    .flex()
                    .flex_1()
                    .min_w_0()
                    .items_center()
                    .spaced(CHIP_GAP)
                    .child(super::platform_acronym_pill(access.platform).tiny())
                    .child(
                        div()
                            .flex_none()
                            .text_role(TextRole::Label)
                            .text_color(ui.color(color))
                            .child(written(word)),
                    )
                    .child(note(world).cut())
            };
            div()
                .flex()
                .spaced(ITEM_GAP)
                .children(self.places.into_iter().map(place))
        });
        let words = div()
            .flex_1()
            .min_w_0()
            .flex()
            .flex_col()
            .child(div().flex().child(words))
            .children(places);

        // A wide list wastes no room: with one platform on there is no tab, and
        // everything else moves over.
        let tab = (!mono).then_some(PlatformTab {
            platforms: self.platforms,
        });
        let row = div()
            .flex()
            .flex_none()
            .items_center()
            .h(px(FRIEND_ROW_HEIGHT))
            .platform_pane(Some(self.platforms), Radius::Row, ui)
            .spaced(ROW_PADDING_X)
            .pr(ROW_PADDING_X.pixels());
        let row = if mono {
            row.pl(ROW_PADDING_X.pixels())
        } else {
            row.pl(CHIP_GAP.pixels() - px(BORDER))
        };
        let is_pressed = self.press.is_some();
        let (by_avatar, press) = match self.press {
            Some(press) if self.by_avatar => (Some(press), None),
            press => (None, press),
        };
        let avatar = match by_avatar {
            Some((id, press)) => {
                let avatar = div().id(id).corner(Radius::Full).child(self.avatar);
                pressable(avatar, label.clone(), press, ui).into_any_element()
            }
            None => self.avatar.into_any_element(),
        };
        let person = div().flex().flex_1().min_w_0().items_center();
        let row = row
            .child(
                person
                    .spaced(ITEM_GAP)
                    .children(tab)
                    .child(avatar)
                    .child(words),
            )
            .children(self.when.map(note))
            .children(self.pill);
        match press {
            Some((id, press)) => {
                let row = row
                    .id(id)
                    .hover(|style| style.border_color(ui.color(INK_FAINT)));
                pressable(row, label, press, ui).into_any_element()
            }
            // Its picture says all of it.
            None if is_pressed => {
                let id = ElementId::from(id);
                reads_whole(id.clone(), window, cx);
                row.id(id).into_any_element()
            }
            None => one_thing(row, id, label, window, cx).into_any_element(),
        }
    }
}

/// A friend among others in the same place: a small picture and a name. Goes in a
/// [`pill_row`](super::pill_row).
pub fn person_chip(
    id: impl Into<ElementId>,
    avatar: Avatar,
    name: impl Into<SharedString>,
    on_press: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
) -> PersonChip {
    PersonChip {
        id: id.into(),
        avatar,
        name: name.into(),
        press: Box::new(on_press),
    }
}

#[derive(IntoElement)]
pub struct PersonChip {
    id: ElementId,
    avatar: Avatar,
    name: SharedString,
    press: Press,
}

impl RenderOnce for PersonChip {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let label = spoken(
            [Some(self.name.as_ref()), self.avatar.status(ui)]
                .into_iter()
                .flatten(),
        );
        let chip = div()
            .id(self.id)
            .flex()
            .items_center()
            .spaced(CHIP_GAP)
            .max_w_full()
            .control_height(ControlSize::Large)
            .pane(Glass::Chip, Radius::Full, ui)
            .pl(CHIP_GAP.pixels())
            .pr(CHIP_PADDING_X.pixels())
            .hover(|style| style.border_color(ui.color(INK_FAINT)))
            .child(self.avatar.sized(AvatarSize::Tiny))
            .child(div().min_w_0().truncate().child(written(self.name)));
        pressable(chip, label, self.press, ui)
    }
}

/// The platform's short name written upwards at the left end of a row.
#[derive(IntoElement)]
struct PlatformTab {
    platforms: (Platform, Platform),
}

impl RenderOnce for PlatformTab {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let (first, last) = self.platforms;
        let (fill, edge, word) = platform_tab(first, ui.mode);
        let tab = div()
            .set_size(PLATFORM_TAB)
            .chip(fill, edge, word, ui)
            .corner(Radius::Chip)
            .lifted(Depth::Chip, Radius::Chip);
        let (tab, name) = if first == last {
            (tab, first.info().acronym)
        } else {
            let tab = tab
                .platform_blend(self.platforms, ui.mode.pick(TAB_FILL), ui)
                .ink(Ink::Primary, ui);
            (tab, "VRX")
        };
        tab.child(Upright { word: name })
    }
}

#[derive(IntoElement)]
struct Upright {
    word: &'static str,
}

impl RenderOnce for Upright {
    fn render(self, window: &mut Window, _cx: &mut App) -> impl IntoElement {
        svg()
            .data(&upright(self.word))
            .absolute()
            .top(px(-BORDER))
            .left(px(-BORDER))
            .set_size(PLATFORM_TAB)
            .text_color(window.text_style().color)
    }
}

/// One of many short lines inside a card: a name, and something about it at the end.
pub fn small_row(name: impl Into<SharedString>, detail: impl Into<SharedString>) -> SmallRow {
    SmallRow {
        name: name.into(),
        detail: detail.into(),
        press: None,
    }
}

#[derive(IntoElement)]
pub struct SmallRow {
    name: SharedString,
    detail: SharedString,
    press: Option<(ElementId, Press)>,
}

impl SmallRow {
    pub fn on_press(
        mut self,
        id: impl Into<ElementId>,
        press: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    ) -> Self {
        self.press = Some((id.into(), Box::new(press)));
        self
    }
}

impl RenderOnce for SmallRow {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let label = spoken(
            [Some(self.name.as_ref()), Some(&self.detail)]
                .into_iter()
                .flatten(),
        );
        let id = self.name.clone();
        let row = div()
            .flex()
            .items_center()
            .spaced(ROW_PADDING_X)
            .child(div().flex_1().min_w_0().child(cut_name(self.name)))
            .child(
                div()
                    .flex_none()
                    // The name is there, too, however much there is to say.
                    .max_w(relative(ROW_DETAIL_SHARE))
                    .truncate()
                    .text_role(TextRole::Detail)
                    .ink(Ink::Muted, ui)
                    .child(written(self.detail)),
            );
        match self.press {
            Some((id, press)) => {
                let row = row
                    .id(id)
                    .corner(Radius::Chip)
                    .hover(|style| style.bg(ui.color(CONTROL_HOVER)));
                pressable(row, label, press, ui).into_any_element()
            }
            None => one_thing(row, id, label, window, cx).into_any_element(),
        }
    }
}

/// A friend's status in their details: the color, the word, and what it means.
pub fn status_band(
    signal: Signal,
    word: impl Into<SharedString>,
    meaning: impl Into<SharedString>,
) -> StatusBand {
    StatusBand {
        signal,
        word: word.into(),
        meaning: meaning.into(),
    }
}

#[derive(IntoElement)]
pub struct StatusBand {
    signal: Signal,
    word: SharedString,
    meaning: SharedString,
}

impl RenderOnce for StatusBand {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let tone = signal_tone(self.signal);
        div()
            .flex()
            .flex_none()
            .items_center()
            .spaced(ITEM_GAP)
            .control_height(ControlSize::Tall)
            .chip_tone(tone, ui)
            .corner(Radius::Control)
            .lifted(Depth::Chip, Radius::Control)
            .pad_x(CONTROL_PADDING_X)
            .child(dot(tone))
            .child(
                div()
                    .flex_none()
                    .text_role(TextRole::CardTitle)
                    .child(said(self.word)),
            )
            .child(div().flex_1())
            .child(note(self.meaning))
    }
}
