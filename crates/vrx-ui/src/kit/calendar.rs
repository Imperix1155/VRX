//! A month to pick a day from.

use std::rc::Rc;

use gpui::{
    App, ClickEvent, InteractiveElement, IntoElement, ParentElement, RenderOnce, Role,
    SharedString, StatefulInteractiveElement, Styled, Window, div, px,
};

use crate::{Ui, labels, style::TokenStyle, tokens::*};

use super::{ButtonKind, Icon, button, controls::Press, glass_card, round_button, written};

type Pick = Rc<dyn Fn(usize, &mut Window, &mut App)>;

/// How a day of a [`month`] looks.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DayLook {
    Plain,
    /// The user picked it, or it is between two they picked.
    Chosen,
    /// It cannot be picked, such as one that is still to come.
    Off,
}

/// A month with its name and the names of the days of a week. It begins `blank` days
/// into a week. Each day is its name, read aloud, and how it looks. `on_pick` gets the
/// day's number, from 1.
pub fn month(
    title: impl Into<SharedString>,
    week: [&'static str; 7],
    blank: usize,
    days: Vec<(SharedString, DayLook)>,
    on_pick: impl Fn(usize, &mut Window, &mut App) + 'static,
) -> Month {
    Month {
        title: title.into(),
        week,
        blank,
        days,
        pick: Rc::new(on_pick),
        turns: [None, None],
    }
}

#[derive(IntoElement)]
pub struct Month {
    title: SharedString,
    week: [&'static str; 7],
    blank: usize,
    days: Vec<(SharedString, DayLook)>,
    pick: Pick,
    turns: [Option<Press>; 2],
}

impl Month {
    /// Leads to the month before.
    pub fn on_back(mut self, press: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static) -> Self {
        self.turns[0] = Some(Box::new(press));
        self
    }

    /// Leads to the month after. Leave it out when there is none.
    pub fn on_next(mut self, press: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static) -> Self {
        self.turns[1] = Some(Box::new(press));
        self
    }
}

impl RenderOnce for Month {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let turn = |icon, words, press: Option<Press>| {
            let words = ui.say(words);
            let turn = round_button(words, icon, words).sized(RoundSize::Small);
            match press {
                Some(press) => turn.on_press(press),
                None => turn.off(true),
            }
        };
        let [back, next] = self.turns;
        let top = div()
            .flex()
            .items_center()
            .justify_between()
            .child(turn(Icon::ChevronLeft, labels::MONTH_BEFORE, back))
            .child(
                div()
                    .text_role(TextRole::CardTitle)
                    .child(written(self.title.clone())),
            )
            .child(turn(Icon::ChevronRight, labels::MONTH_AFTER, next));
        // Every place is equally wide, also one without a day.
        let place = || div().flex_1().min_w_0().flex().justify_center();
        let names = self.week.into_iter().map(|name| {
            place()
                .text_role(TextRole::Detail)
                .ink(Ink::Muted, ui)
                .child(written(name))
        });
        let blanks = (0..self.blank).map(|_| None);
        let days = self.days.into_iter().enumerate().map(Some);
        let mut places: Vec<_> = blanks.chain(days).collect();
        places.resize_with(places.len().next_multiple_of(self.week.len()), || None);
        let mut weeks = Vec::new();
        let mut places = places.into_iter().peekable();
        while places.peek().is_some() {
            let week = places.by_ref().take(self.week.len()).map(|day| {
                let day = day.map(|(index, (name, look))| {
                    let (pick, number) = (self.pick.clone(), index + 1);
                    button(("day", number), number.to_string())
                        .named(name)
                        .kind(ButtonKind::Bare)
                        .sized(ControlSize::Small)
                        .chosen(look == DayLook::Chosen)
                        .off(look == DayLook::Off)
                        .passed_by()
                        .wide()
                        .on_press(move |_, window, cx| pick(number, window, cx))
                });
                place().children(day)
            });
            weeks.push(div().flex().spaced(LIST_GAP).children(week));
        }
        glass_card().child(
            div()
                .id("month")
                .role(Role::Group)
                .aria_label(self.title)
                .w(px(CALENDAR_WIDTH))
                .max_w_full()
                .flex()
                .flex_col()
                .spaced(ITEM_GAP)
                .child(top)
                .child(div().flex().spaced(LIST_GAP).children(names))
                .child(div().flex().flex_col().spaced(LIST_GAP).children(weeks)),
        )
    }
}
