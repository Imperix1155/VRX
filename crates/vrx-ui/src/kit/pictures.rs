//! Pictures of people and things.

use gpui::{
    App, ClickEvent, ElementId, ImageSource, InteractiveElement, IntoElement, ObjectFit,
    ParentElement, Pixels, RenderOnce, SharedString, Styled, StyledImage, Window, div, img, px,
};
use vrx_core::{Platform, Signal};

use crate::{
    Ui, labels,
    style::{Pane, TokenStyle, signal_tone},
    tokens::*,
};

use super::{
    Icon, Pill, Press, figure, icon,
    layout::cut_name,
    pressable,
    reader::{said, spoken},
    title_and_detail, written,
};

/// A person, ringed in their status color with a dot to match. Shows their
/// first letter until a picture is given.
pub fn avatar(name: impl Into<SharedString>, signal: Signal) -> Avatar {
    Avatar {
        signal: Some(signal),
        ..person(name)
    }
}

/// A person whose status is not known: whoever sent a request, or was found in
/// a search.
pub fn person(name: impl Into<SharedString>) -> Avatar {
    Avatar {
        name: name.into(),
        other: None,
        signal: None,
        size: AvatarSize::Medium,
        picture: None,
        last: None,
    }
}

#[derive(IntoElement)]
pub struct Avatar {
    name: SharedString,
    /// A linked person's name on their other platform.
    other: Option<(SharedString, (Platform, Platform))>,
    signal: Option<Signal>,
    size: AvatarSize,
    picture: Option<ImageSource>,
    /// The picture for the right half.
    last: Option<ImageSource>,
}

impl Avatar {
    pub fn sized(mut self, size: AvatarSize) -> Self {
        self.size = size;
        self
    }

    /// `None` leaves an empty place for it.
    pub fn picture(mut self, picture: Option<impl Into<ImageSource>>) -> Self {
        self.picture = picture.map(Into::into);
        self
    }

    /// Both pictures of a linked person, side by side in the disc.
    pub fn halves(mut self, first: ImageSource, last: ImageSource) -> Self {
        (self.picture, self.last) = (Some(first), Some(last));
        self
    }

    /// Splits the disc between a linked person's two platforms.
    pub fn linked(
        mut self,
        other_name: impl Into<SharedString>,
        platforms: (Platform, Platform),
    ) -> Self {
        self.other = Some((other_name.into(), platforms));
        self
    }
}

impl Avatar {
    /// The status in words, for whoever cannot see the ring and the dot.
    pub(super) fn status(&self, ui: &Ui) -> Option<&'static str> {
        self.signal
            .map(|signal| labels::signal(signal, ui.language))
    }
}

fn first_letter(name: &str) -> SharedString {
    let letter: String = name.chars().take(1).flat_map(char::to_uppercase).collect();
    letter.into()
}

impl RenderOnce for Avatar {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let (ring, dot, gap) = match self.size {
            AvatarSize::Tiny => (STATUS_RING_SMALL, STATUS_DOT_TINY, STATUS_DOT_GAP_TINY),
            AvatarSize::Small => (STATUS_RING_SMALL, STATUS_DOT_SMALL, STATUS_DOT_GAP),
            AvatarSize::Medium | AvatarSize::Large => (STATUS_RING, STATUS_DOT, STATUS_DOT_GAP),
        };
        let letters = match self.size {
            AvatarSize::Tiny => TextRole::Badge,
            AvatarSize::Small | AvatarSize::Medium => TextRole::CardTitle,
            AvatarSize::Large => TextRole::Title,
        };
        // Keeps the two letters of a linked person off the ring.
        let inset = match self.size {
            AvatarSize::Tiny | AvatarSize::Small | AvatarSize::Medium => CHIP_GAP,
            AvatarSize::Large => ITEM_GAP,
        };
        let disc = div()
            .size_full()
            .corner(Radius::Full)
            .text_role(letters)
            .ink(Ink::Muted, ui);
        let disc = match self.signal {
            Some(signal) => disc.status_ring(signal_tone(signal), ring, ui),
            None => disc,
        };
        let whole = |picture: ImageSource| {
            let whole = img(picture).corner(Radius::Full);
            whole.object_fit(ObjectFit::Cover)
        };
        let disc = match (self.picture, self.other) {
            (Some(picture), _) if let Some(last) = self.last => disc
                .relative()
                .child(div().left_half().child(whole(picture).twice_as_wide()))
                .child(
                    div()
                        .right_half()
                        .child(whole(last).twice_as_wide().right_0()),
                ),
            (Some(picture), _) => disc.relative().child(
                img(picture)
                    .absolute()
                    .inset_0()
                    .size_full()
                    .corner(Radius::Full)
                    .object_fit(ObjectFit::Cover),
            ),
            (None, Some((other, platforms))) => disc
                .relative()
                .platform_halves(platforms, ui)
                .pad(inset)
                .flex()
                .flex_col()
                .justify_between()
                .child(
                    div()
                        .flex()
                        .justify_end()
                        .child(written(first_letter(&self.name))),
                )
                .child(div().flex().child(written(first_letter(&other)))),
            (None, None) => disc
                .flex()
                .items_center()
                .justify_center()
                .bg(ui.color(PICTURE_MISSING))
                .child(written(first_letter(&self.name))),
        };
        // Big avatars have their status written beside them, and nobody needs a
        // dot to say a friend is gone.
        let shows_dot = self.size != AvatarSize::Large;
        let signal = self
            .signal
            .filter(|signal| shows_dot && *signal != Signal::Offline);
        let dot = signal.map(|signal| {
            div()
                .absolute()
                .bottom_0()
                .right_0()
                .set_size((dot, dot))
                .corner(Radius::Full)
                .border(px(gap))
                .border_color(ui.color(CANVAS))
                .bg(ui.color(signal_tone(signal).hue))
        });
        div()
            .relative()
            .avatar_size(self.size)
            .child(disc)
            .children(dot)
    }
}

/// A small picture beside words.
pub fn thumb(picture: impl Into<ImageSource>) -> Thumb {
    Thumb {
        picture: picture.into(),
    }
}

#[derive(IntoElement)]
pub struct Thumb {
    picture: ImageSource,
}

impl RenderOnce for Thumb {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        div()
            .relative()
            .set_size(THUMB)
            .corner(Radius::Chip)
            .bg(cx.global::<Ui>().color(PICTURE_MISSING))
            .child(
                img(self.picture)
                    // In the flow, one as tall as it is wide would be taller than this.
                    .absolute()
                    .inset_0()
                    .size_full()
                    .corner(Radius::Chip)
                    .object_fit(ObjectFit::Cover),
            )
    }
}

/// A group's own icon, or its first letter.
pub fn emblem(name: impl Into<SharedString>, picture: Option<ImageSource>) -> Emblem {
    Emblem {
        name: name.into(),
        picture,
        platform: None,
    }
}

#[derive(IntoElement)]
pub struct Emblem {
    name: SharedString,
    picture: Option<ImageSource>,
    /// Colors the letter.
    platform: Option<Platform>,
}

impl RenderOnce for Emblem {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let square = div()
            .set_size((EMBLEM, EMBLEM))
            .corner(Radius::Control)
            .border(px(EMBLEM_RING))
            .border_color(ui.color(EMBLEM_EDGE))
            .lifted(Depth::Chip, Radius::Control);
        let tint = self.platform.filter(|_| !ui.platforms.is_mono());
        match self.picture {
            Some(picture) => square.relative().child(
                img(picture)
                    .absolute()
                    .inset_0()
                    .size_full()
                    .corner_inside(Radius::Control)
                    .object_fit(ObjectFit::Cover),
            ),
            None => square
                .flex()
                .items_center()
                .justify_center()
                .picture_backing(ui)
                .text_role(TextRole::BigTitle)
                .letter_color(tint, ui)
                .child(written(first_letter(&self.name))),
        }
    }
}

/// A card with a picture on top: an item, an avatar or a world. Put these in a
/// [`card_grid`](super::card_grid).
pub fn picture_card(
    title: impl Into<SharedString>,
    detail: impl Into<SharedString>,
) -> PictureCard {
    PictureCard {
        title: title.into(),
        detail: detail.into(),
        action: None,
        platform: None,
        picture: None,
        badges: Vec::new(),
        emblem: None,
        pill: None,
        shape: CardShape::Regular,
        is_low: false,
        press: None,
    }
}

#[derive(Clone, Copy, PartialEq)]
enum CardShape {
    Regular,
    /// A taller picture and a smaller name.
    Small,
    /// The picture beside the name.
    Side,
}

#[derive(IntoElement)]
pub struct PictureCard {
    title: SharedString,
    detail: SharedString,
    action: Option<SharedString>,
    platform: Option<Platform>,
    picture: Option<ImageSource>,
    badges: Vec<Pill>,
    emblem: Option<Emblem>,
    pill: Option<Pill>,
    shape: CardShape,
    is_low: bool,
    press: Option<(ElementId, Press)>,
}

impl PictureCard {
    /// `None` leaves an empty place for it.
    pub fn picture(mut self, picture: Option<impl Into<ImageSource>>) -> Self {
        self.picture = picture.map(Into::into);
        self
    }

    /// Washes the card in its platform's color and puts its short pill on the
    /// picture. With one platform on, neither says anything, so neither shows.
    pub fn platform(mut self, platform: Platform) -> Self {
        self.platform = Some(platform);
        self.badge(super::platform_acronym_pill(platform))
    }

    /// Adds a pill to the picture's corner.
    pub fn badge(mut self, pill: Pill) -> Self {
        self.badges.push(pill);
        self
    }

    /// A group's icon, on the picture's lower left. Without a picture, the icon
    /// takes its place too, large and blurred.
    pub fn emblem(mut self, emblem: Emblem) -> Self {
        self.emblem = Some(emblem);
        self
    }

    /// Goes beside the title.
    pub fn pill(mut self, pill: Pill) -> Self {
        self.pill = Some(pill);
        self
    }

    /// What pressing the card does, in a word or two at its end.
    pub fn action(mut self, words: impl Into<SharedString>) -> Self {
        self.action = Some(words.into());
        self
    }

    /// A taller picture and a smaller name, for a
    /// [`small_card_grid`](super::small_card_grid).
    pub fn small(mut self) -> Self {
        self.shape = CardShape::Small;
        self
    }

    /// Stops the picture from growing with a wide card. What has no room is cut off above and
    /// below.
    pub(super) fn low(mut self) -> Self {
        self.is_low = true;
        self
    }

    /// A short card with the picture on its left half.
    pub fn beside(mut self) -> Self {
        self.shape = CardShape::Side;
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
}

/// The most that a picture's height takes in a row that its card may have for itself.
fn low_picture(window: &Window) -> Pixels {
    let share = window.viewport_size().height * LOW_PICTURE_SHARE;
    share.min(px(LOW_PICTURE_HEIGHT))
}

trait CardCorners: Styled {
    /// The picture's corners follow the card's, where the two meet.
    fn card_corners(self, shape: CardShape) -> Self {
        match shape {
            CardShape::Regular | CardShape::Small => self.corner_top(Radius::Panel),
            CardShape::Side => self.corner_left(Radius::Panel),
        }
    }
}

impl<T: Styled> CardCorners for T {}

impl RenderOnce for PictureCard {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let pills = self.badges.iter().chain(&self.pill);
        let pills: Vec<_> = pills.filter_map(|pill| pill.spoken(ui)).collect();
        let label = spoken(
            [
                Some(self.title.as_ref()),
                Some(&pills.join(", ")),
                Some(&self.detail),
                self.action.as_deref(),
            ]
            .into_iter()
            .flatten(),
        );
        let picture = match (self.picture, &self.emblem) {
            (Some(picture), _) => Some(
                img(picture)
                    .absolute()
                    .inset_0()
                    .size_full()
                    .card_corners(self.shape)
                    .object_fit(ObjectFit::Cover)
                    .into_any_element(),
            ),
            (None, Some(emblem)) => Some(
                BannerStandIn {
                    platform: self.platform,
                    picture: emblem.picture.clone(),
                }
                .into_any_element(),
            ),
            (None, None) => None,
        };
        // A group's card has its icon on the picture, so its pills go below.
        let (on_picture, inline) = match self.emblem {
            Some(_) => (Vec::new(), self.badges),
            None => (self.badges, Vec::new()),
        };
        let platform = self.platform;
        let padding = match self.emblem {
            Some(_) => ITEM_GAP,
            None => ROW_PADDING_X,
        };
        let top = div().relative();
        let top = match self.shape {
            // Its shape would make it narrower, too, so something in it has the shape.
            CardShape::Regular if self.is_low => top
                .max_h(low_picture(window))
                .child(div().picture_shape(PICTURE_RATIO)),
            CardShape::Regular => top.picture_shape(PICTURE_RATIO),
            CardShape::Small => top.picture_shape(SMALL_PICTURE_RATIO),
            CardShape::Side => top.flex_1().min_w_0().h_full(),
        };
        let top = top
            .card_corners(self.shape)
            .bg(ui.color(PICTURE_MISSING))
            .children(picture)
            .child(
                div()
                    .absolute()
                    .top_0()
                    .left_0()
                    .pad(ITEM_GAP)
                    .flex()
                    .spaced(CHIP_GAP)
                    .children(on_picture.into_iter().map(Pill::on_picture)),
            )
            .children(
                self.emblem
                    .map(|emblem| Emblem { platform, ..emblem })
                    .map(|emblem| {
                        div()
                            .absolute()
                            .bottom_0()
                            .left_0()
                            .pad_x(ROW_PADDING_X)
                            .pad_y(ITEM_GAP)
                            .child(emblem)
                    }),
            );
        let quiet = self.pill.is_none() && self.action.is_none();
        let name = match self.shape {
            CardShape::Regular if !quiet => TextRole::Title,
            CardShape::Side => TextRole::Title,
            CardShape::Regular | CardShape::Small => TextRole::CardTitle,
        };
        let title = div()
            .flex()
            .items_center()
            .spaced(ITEM_GAP)
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .text_role(name)
                    .child(cut_name(self.title.clone())),
            )
            .children(self.pill);
        let is_beside = self.shape == CardShape::Side;
        // Cards in a grid keep the line, so that they stay equally tall.
        let has_detail = !is_beside || !self.detail.is_empty();
        let detail = has_detail.then(|| {
            div()
                .flex()
                .items_center()
                .spaced(ITEM_GAP)
                .min_h(px(TEXT_BODY.line_height))
                .children(inline)
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .truncate()
                        .ink(Ink::Muted, ui)
                        .child(said(self.detail)),
                )
                .children(
                    self.action
                        .map(|action| div().text_role(TextRole::CardTitle).child(written(action))),
                )
        });
        let card = div().flex().min_w_0().platform_pane(
            self.platform.map(|one| (one, one)),
            Radius::Panel,
            ui,
        );
        let card = if is_beside {
            card.items_center().h(px(SIDE_CARD_HEIGHT))
        } else {
            card.flex_col()
        };
        let words = if is_beside {
            div().flex_1().min_w_0()
        } else {
            div()
        };
        let card = card.child(top).child(
            words
                .flex()
                .flex_col()
                .spaced(CHIP_GAP)
                .pad_x(ROW_PADDING_X)
                .pad_y(padding)
                .child(title)
                .children(detail),
        );
        match self.press {
            Some((id, press)) => {
                let card = card
                    .id(id)
                    .hover(|style| style.border_color(ui.color(INK_FAINT)));
                pressable(card, label, press, ui).into_any_element()
            }
            None => card.into_any_element(),
        }
    }
}

/// What a group's card has where its banner would be.
#[derive(IntoElement)]
struct BannerStandIn {
    platform: Option<Platform>,
    picture: Option<ImageSource>,
}

impl RenderOnce for BannerStandIn {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let space = div().absolute().inset_0().corner_top(Radius::Panel);
        match (self.picture, self.platform) {
            (Some(picture), _) => space
                .child(
                    img(picture)
                        .absolute()
                        .inset_0()
                        .size_full()
                        .corner_top(Radius::Panel)
                        .banner_stand_in_strength()
                        .object_fit(ObjectFit::Cover),
                )
                .child(
                    div()
                        .absolute()
                        .inset_0()
                        .corner_top(Radius::Panel)
                        .banner_stand_in_blur(),
                ),
            (None, Some(platform)) if !ui.platforms.is_mono() => {
                space.banner_stand_in_color(platform, ui)
            }
            (None, _) => space,
        }
    }
}

/// One wide line of the Dashboard: a big name over its picture.
pub fn bar_card(title: impl Into<SharedString>, platform: Platform) -> BarCard {
    BarCard {
        title: title.into(),
        platform,
        picture: None,
        figure: None,
        controls: Vec::new(),
        press: None,
    }
}

#[derive(IntoElement)]
pub struct BarCard {
    title: SharedString,
    platform: Platform,
    picture: Option<ImageSource>,
    figure: Option<(SharedString, SharedString)>,
    controls: Vec<Pill>,
    press: Option<(ElementId, Press)>,
}

impl BarCard {
    /// `None` leaves an empty place for it.
    pub fn picture(mut self, picture: Option<impl Into<ImageSource>>) -> Self {
        self.picture = picture.map(Into::into);
        self
    }

    /// A number and what it counts, under the name.
    pub fn figure(
        mut self,
        number: impl Into<SharedString>,
        words: impl Into<SharedString>,
    ) -> Self {
        self.figure = Some((number.into(), words.into()));
        self
    }

    /// A pill at the right end. Two go one above the other.
    pub fn control(mut self, pill: Pill) -> Self {
        self.controls.push(pill);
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
}

impl RenderOnce for BarCard {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let pills = self.controls.iter().filter_map(|pill| pill.spoken(ui));
        let pills: Vec<_> = pills.collect();
        let (number, words) = self.figure.clone().unwrap_or_default();
        let label = spoken(
            [
                Some(self.title.as_ref()),
                Some(format!("{words} {number}").trim()),
                Some(&pills.join(", ")),
            ]
            .into_iter()
            .flatten(),
        );
        let picture = self.picture.map(|picture| {
            img(picture)
                .absolute()
                .inset_0()
                .size_full()
                .corner_inside(Radius::Panel)
                .object_fit(ObjectFit::Cover)
        });
        let veil = div()
            .absolute()
            .inset_0()
            .corner_inside(Radius::Panel)
            .picture_veil(self.platform, ui);
        let words = div()
            .flex_1()
            .min_w_0()
            .flex()
            .flex_col()
            .justify_between()
            .child(
                div()
                    .text_role(TextRole::BigTitle)
                    .child(cut_name(self.title.clone())),
            )
            .children(self.figure.map(|(number, words)| figure(number, words)));
        let card = div()
            .relative()
            .flex_none()
            .h(px(BAR_CARD_HEIGHT))
            .platform_pane(Some((self.platform, self.platform)), Radius::Panel, ui)
            .children(picture)
            .child(veil)
            .child(
                div()
                    .relative()
                    .size_full()
                    .flex()
                    .spaced(ROW_PADDING_X)
                    .pad(CARD_PADDING)
                    .child(words)
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .items_end()
                            .justify_between()
                            .children(self.controls),
                    ),
            );
        match self.press {
            Some((id, press)) => {
                let card = card
                    .id(id)
                    .hover(|style| style.border_color(ui.color(INK_FAINT)));
                pressable(card, label, press, ui).into_any_element()
            }
            None => card.into_any_element(),
        }
    }
}

/// Starts a platform's game: a wide button in its color.
pub fn launch_button(
    platform: Platform,
    label: impl Into<SharedString>,
    on_press: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
) -> LaunchButton {
    LaunchButton {
        platform,
        label: label.into(),
        press: Box::new(on_press),
    }
}

#[derive(IntoElement)]
pub struct LaunchButton {
    platform: Platform,
    label: SharedString,
    press: Press,
}

impl RenderOnce for LaunchButton {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let button = div()
            .id(("launch", self.platform as usize))
            .flex()
            .items_center()
            .justify_center()
            .spaced(ITEM_GAP)
            .platform_pane(Some((self.platform, self.platform)), Radius::Control, ui)
            .pad(ROW_PADDING_X)
            .text_role(TextRole::CardTitle)
            .hover(|style| style.border_color(ui.color(INK_FAINT)))
            .child(icon(Icon::Play))
            .child(written(self.label.clone()));
        pressable(button, self.label, self.press, ui)
    }
}

/// A big picture with words on its lower edge and pills above them, in a drawer.
pub fn picture_banner(title: impl Into<SharedString>, detail: impl Into<SharedString>) -> Banner {
    Banner {
        shape: BannerShape::Regular,
        title: title.into(),
        detail: detail.into(),
        picture: None,
        pills: Vec::new(),
    }
}

/// The same in a strip across the top of a sheet.
pub fn sheet_banner(title: impl Into<SharedString>, detail: impl Into<SharedString>) -> Banner {
    Banner {
        shape: BannerShape::Strip,
        ..picture_banner(title, detail)
    }
}

/// A tall picture without words, for an avatar.
pub fn portrait() -> Banner {
    Banner {
        shape: BannerShape::Tall,
        ..picture_banner("", "")
    }
}

#[derive(Clone, Copy)]
enum BannerShape {
    Regular,
    Strip,
    Tall,
}

#[derive(IntoElement)]
pub struct Banner {
    shape: BannerShape,
    title: SharedString,
    detail: SharedString,
    picture: Option<ImageSource>,
    pills: Vec<Pill>,
}

impl Banner {
    /// `None` leaves an empty place for it.
    pub fn picture(mut self, picture: Option<impl Into<ImageSource>>) -> Self {
        self.picture = picture.map(Into::into);
        self
    }

    /// Goes in the upper right corner, or under the name in a sheet.
    pub fn pill(mut self, pill: Pill) -> Self {
        self.pills.push(pill.on_picture());
        self
    }
}

impl RenderOnce for Banner {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let picture = self.picture.map(|picture| {
            img(picture)
                .absolute()
                .inset_0()
                .size_full()
                .corner_inside(Radius::Row)
                .object_fit(ObjectFit::Cover)
        });
        let banner = div().relative().flex_none();
        let banner = match self.shape {
            BannerShape::Regular => banner.picture_shape(DRAWER_PICTURE_RATIO),
            BannerShape::Strip => banner.w_full().h(px(BANNER_HEIGHT)),
            BannerShape::Tall => banner.picture_shape(SMALL_PICTURE_RATIO),
        };
        // A sheet's close button is in the corner where pills would go.
        let (corner, below) = match self.shape {
            BannerShape::Strip => (Vec::new(), self.pills),
            BannerShape::Regular | BannerShape::Tall => (self.pills, Vec::new()),
        };
        let words = (!self.title.is_empty()).then(|| {
            div()
                .absolute()
                .left_0()
                .right_0()
                .bottom_0()
                .flex()
                .pad(ROW_PADDING_X)
                .picture_shade(ui)
                .corner_inside(Radius::Row)
                .text_color(ui.color(INK_ON_PICTURE))
                .child(PictureWords {
                    title: self.title,
                    detail: self.detail,
                    pills: below,
                })
        });
        banner
            .corner(Radius::Row)
            .hairline(ui.color(GLASS_CARD.border))
            .bg(ui.color(PICTURE_MISSING))
            .children(picture)
            .child(
                div()
                    .absolute()
                    .top_0()
                    .right_0()
                    .pad(ROW_PADDING_X)
                    .flex()
                    .spaced(CHIP_GAP)
                    .children(corner),
            )
            .children(words)
    }
}

/// Words on a picture are white in both themes.
#[derive(IntoElement)]
struct PictureWords {
    title: SharedString,
    detail: SharedString,
    pills: Vec<Pill>,
}

impl RenderOnce for PictureWords {
    fn render(self, _window: &mut Window, _cx: &mut App) -> impl IntoElement {
        let detail = (!self.detail.is_empty()).then(|| {
            div()
                .truncate()
                .text_role(TextRole::Detail)
                .child(said(self.detail))
        });
        let title = div()
            .truncate()
            .text_role(TextRole::Title)
            .child(said(self.title));
        let words = div().min_w_0().flex().flex_col().child(title);
        if self.pills.is_empty() {
            return words.children(detail);
        }
        let below = div().flex().items_center().spaced(ITEM_GAP);
        words
            .spaced(CHIP_GAP)
            .child(below.children(self.pills).children(detail))
    }
}

/// A person's name and pills beside a big avatar, at the top of a drawer.
pub fn person_header(avatar: Avatar, name: impl Into<SharedString>) -> PersonHeader {
    PersonHeader {
        avatar,
        name: name.into(),
        pills: Vec::new(),
    }
}

#[derive(IntoElement)]
pub struct PersonHeader {
    avatar: Avatar,
    name: SharedString,
    pills: Vec<Pill>,
}

impl PersonHeader {
    pub fn pill(mut self, pill: Pill) -> Self {
        self.pills.push(pill);
        self
    }
}

impl RenderOnce for PersonHeader {
    fn render(self, _window: &mut Window, _cx: &mut App) -> impl IntoElement {
        div()
            .flex_1()
            .min_w_0()
            .flex()
            .items_center()
            .spaced(ROW_PADDING_X)
            .child(self.avatar.sized(AvatarSize::Large))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .flex()
                    .flex_col()
                    .spaced(ITEM_GAP)
                    .child(title_and_detail(self.name, "").big().two_lines())
                    .child(super::pill_row().children(self.pills)),
            )
    }
}
