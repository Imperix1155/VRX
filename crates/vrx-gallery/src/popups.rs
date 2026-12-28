//! What opens over a page. Its buttons do nothing here.

use gpui::{IntoElement, ParentElement};
use vrx_core::{AccessTier, Signal};
use vrx_ui::{Mode, Ui, kit::*, labels, tokens::ControlSize};

pub fn page() -> Page {
    vrx_ui::kit::page("Popups").child(glass_panel().child(empty_state(
        Icon::Friends,
        "Nobody here",
        "Something open lies over this page.",
    )))
}

pub fn question(ui: &Ui) -> impl IntoElement {
    let (platform, _) = ui.platforms.ends();
    let access = AccessTier::Public.on(platform);
    dialog("Join this instance?", |_, _, _| {})
        .pill(platform_name_pill(platform))
        .pill(instance_pill(access))
        .child(note("Sample Friend is in Rooftop Lounge"))
        .problem(Some(warning("Nobody could join. Try again.")))
        .answer(
            button("cancel", "Cancel")
                .kind(ButtonKind::Plain)
                .sized(ControlSize::Large),
        )
        .answer(
            button("join", "Join")
                .kind(ButtonKind::Join)
                .sized(ControlSize::Large),
        )
        .footnote(button("stop", "Don’t ask again").kind(ButtonKind::Bare))
}

/// Not a popup, but it takes the place of a whole page too.
pub fn step(ui: &Ui) -> impl IntoElement + use<> {
    let names = ["First", "Second", "Third"].map(|name| (name, format!("{name}, done")));
    let looks = [
        (None, Looks::Both, "Both"),
        (Some(Mode::Dark), Looks::Only(Mode::Dark), "Dark"),
        (Some(Mode::Light), Looks::Only(Mode::Light), "Light"),
    ];
    step_card("step", "Steps")
        .head(steps("Step 2 of 3", names, 1, |_, _, _| {}))
        .child(centered().child(wordmark().big()))
        .child(step_title(
            "What this step is about",
            "A line that explains it.",
        ))
        .child(look_choices("Look", looks, &Some(ui.mode), |_, _, _| {}))
        .at_start(Some(button("back", "Back").sized(ControlSize::Large)))
        .at_end(Some(
            button("next", "Continue")
                .kind(ButtonKind::Confirm)
                .sized(ControlSize::Large),
        ))
}

pub fn world(ui: &Ui) -> impl IntoElement {
    let (platform, _) = ui.platforms.ends();
    sheet("world", |_, _, _| {})
        .banner(
            sheet_banner("Rooftop Lounge", "47 people")
                .pill(platform_name_pill(platform))
                .pill(instance_pill(AccessTier::Public.on(platform))),
        )
        .child(columns().child(portrait()).child(
            group("Description").child(note("A tall picture on the left, words on the right.")),
        ))
}

pub fn choices(menu: Menu, ui: &Ui) -> impl IntoElement + use<> {
    let sizes = [("small", "Small", true), ("big", "Big", false)];
    let sizes = sizes.map(|(id, name, chosen)| menu_item(id, name, |_, _, _| {}).chosen(chosen));
    menu.child(menu_title("How long"))
        .child(menu_item("hour", "1 hour", |_, _, _| {}).chosen(true))
        .child(menu_item("day", "1 day", |_, _, _| {}).chosen(false))
        .child(menu_item("else", "Something else", |_, _, _| {}).off(true))
        .child(line())
        .more(menu_item("size", "Size", |_, _, _| {}), sizes)
        .child(menu_setting(
            "Quietly",
            on_off("quietly", true, ui, |_, _, _| {}).label("Quietly"),
        ))
}

pub fn friend(ui: &Ui) -> impl IntoElement {
    let (platform, _) = ui.platforms.ends();
    let header = person_header(avatar("Sample Friend", Signal::JoinMe), "Sample Friend")
        .pill(platform_name_pill(platform))
        .pill(status_pill(Signal::JoinMe));
    let bell = round_button("alerts", Icon::Bell, "Alerts").chosen(true);
    let alerts = settings_menu(bell, true, |_, _| {}).child(
        group("Alerts")
            .child(note("A few settings, over the button for them."))
            .child(setting("Tell me about them", "").child(on_off("tell", true, ui, |_, _, _| {})))
            .child(
                choice_list("groups")
                    .child(menu_title("Groups"))
                    .child(
                        menu_item("close", "Close friends", |_, _, _| {})
                            .chosen(true)
                            .detail("12/150"),
                    )
                    .child(
                        menu_item("full", "Full", |_, _, _| {})
                            .chosen(false)
                            .detail("150/150")
                            .off(true),
                    ),
            ),
    );
    let history = button("history", "History").kind(ButtonKind::Bare);
    drawer("friend", |_, _, _| {})
        .header(header)
        .foot(toolbar().child(history).at_end(alerts))
        .child(status_band(
            Signal::JoinMe,
            labels::signal(Signal::JoinMe, ui.language),
            "Open to joins",
        ))
        .child(
            group("Where")
                .child(
                    picture_banner("Rooftop Lounge", "12 people")
                        .pill(instance_pill(AccessTier::Public.on(platform))),
                )
                .child(
                    button("join", "Join")
                        .kind(ButtonKind::Join)
                        .sized(ControlSize::Tall)
                        .wide(),
                ),
        )
        .child(
            glass_card()
                .child(
                    setting("Tell me when they come online", "Off by default").child(on_off(
                        "tell-me",
                        false,
                        ui,
                        |_, _, _| {},
                    )),
                )
                .child(line())
                .child(note("A quiet sentence that explains something.")),
        )
}
