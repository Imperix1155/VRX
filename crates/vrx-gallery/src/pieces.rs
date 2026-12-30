//! Every piece in the kit, with sample data.

use std::sync::Arc;

use gpui::{App, Image, ImageFormat, ImageSource, IntoElement, ParentElement};
use vrx_core::{Access, AccessTier, Platform, PolicySpace, Signal, TagFamily, find_tag};
use vrx_ui::{Ui, kit::*, swatches::Swatches, tokens::*};

/// What is typed in the boxes.
pub struct TypedIn {
    search: Typed,
    note: Typed,
    email: Typed,
    password: TypedSecret,
}

impl TypedIn {
    pub fn new(cx: &mut App) -> Self {
        Self {
            search: Typed::new("", cx),
            note: Typed::new("", cx),
            email: Typed::new("", cx),
            password: TypedSecret::new("not a real one", cx),
        }
    }
}

pub fn page(ui: &Ui, typed: &TypedIn) -> Page {
    vrx_ui::kit::page("Gallery")
        .header(platform_filter(|only, _, cx| {
            Ui::change(cx, |ui| ui.only = only);
        }))
        .header(friends_count("12", "in-game").players(players(ui)))
        .child(columns().child(friends(ui)).child(pills(ui)))
        .child(columns().child(controls(ui, typed)).child(pictures(ui)))
        .child(columns().child(cards(ui)).child(words(ui)))
        .child(columns().child(settings(ui)).child(waiting(ui)))
        .child(columns().child(days()).child(small_rows()))
        .child(Swatches)
}

fn players(ui: &Ui) -> Vec<(Platform, gpui::SharedString)> {
    ui.platforms
        .iter()
        .map(|one| (one, "1,234".into()))
        .collect()
}

struct SampleFriend {
    name: &'static str,
    world: &'static str,
    access: AccessTier,
    signal: Signal,
}

const FRIENDS: [SampleFriend; 5] = [
    SampleFriend {
        name: "Sample Friend",
        world: "Rooftop Lounge",
        access: AccessTier::FriendsPlus,
        signal: Signal::JoinMe,
    },
    SampleFriend {
        name: "Another Friend",
        world: "Night Market",
        access: AccessTier::Public,
        signal: Signal::Online,
    },
    SampleFriend {
        name: "A friend with a very long display name",
        world: "Quiet Library",
        access: AccessTier::Group,
        signal: Signal::Online,
    },
    SampleFriend {
        name: "Third Friend",
        world: "Harbor",
        access: AccessTier::Invite,
        signal: Signal::AskMe,
    },
    SampleFriend {
        name: "Fourth Friend",
        world: "Rooftop Lounge",
        access: AccessTier::InvitePlus,
        signal: Signal::Busy,
    },
];

/// Somebody's picture.
fn sample_picture(color: &str) -> ImageSource {
    let head = "<circle cx='20' cy='16' r='8' fill='white'/>";
    let body = "<circle cx='20' cy='42' r='15' fill='white'/>";
    let all = format!("<rect width='40' height='40' fill='{color}'/>{head}{body}");
    let svg = format!("<svg xmlns='http://www.w3.org/2000/svg' width='40' height='40'>{all}</svg>");
    let picture = Image::from_bytes(ImageFormat::Svg, svg.into_bytes());
    Arc::new(picture).into()
}

fn friends(ui: &Ui) -> impl IntoElement {
    // Friends take turns being from each platform that is on.
    let friends = FRIENDS
        .iter()
        .zip(ui.platforms.iter().collect::<Vec<_>>().into_iter().cycle())
        .map(|(friend, platform)| {
            friend_row(avatar(friend.name, friend.signal), friend.name, platform)
                .starred(friend.signal == Signal::JoinMe)
                .detail(friend.world)
                .pill(Some(instance_pill(friend.access.on(platform))))
        });
    let (first, last) = ui.platforms.ends();
    let linked = (first != last).then(|| {
        let picture = avatar("Linked Friend", Signal::Online).linked("Same Person", (first, last));
        friend_row(picture, "Linked Friend", first)
            .linked(last)
            .place(AccessTier::Public.on(first), "Rooftop Lounge")
            .place(AccessTier::Friends.on(last), "Night Market")
            .pill(Some(places_pill(
                "2 locations",
                (AccessTier::Public.on(first), AccessTier::Friends.on(last)),
            )))
    });
    // Whoever was searched for, by another of their names.
    let found = (first != last).then(|| {
        let picture = avatar("Linked Friend", Signal::Online).linked("Same Person", (first, last));
        friend_row(picture, "Linked Friend", first)
            .linked(last)
            .detail("Rooftop Lounge")
            .found_by("person", Some("Same Person"))
    });
    // The same with both pictures.
    let halves = (first != last).then(|| {
        let [one, other] = ["steelblue", "sandybrown"].map(sample_picture);
        let picture = avatar("Two Pictures", Signal::JoinMe).halves(one, other);
        friend_row(picture, "Two Pictures", first)
            .linked(last)
            .detail("Half of each")
    });
    let wearing = ui.platforms.iter().map(|platform| {
        glass_row()
            .child(title_and_detail("Sample avatar", "By a sample author"))
            .child(platform_name_pill(platform))
    });
    glass_panel()
        .child(
            list()
                .child(folding_header("in-game", "In-game (5)", true, |_, _, _| {}))
                .child(folding_header("away", "Offline (2)", false, |_, _, _| {}).quiet())
                .child(folding_header("close", "Close friends (3)", true, |_, _, _| {}).quiet())
                .children(friends)
                .children(linked)
                .children(found)
                .children(halves),
        )
        .child(section("Wearing now").children(wearing))
}

fn controls(ui: &Ui, typed: &TypedIn) -> impl IntoElement {
    let kinds = [
        ("Bare", ButtonKind::Bare),
        ("Quiet", ButtonKind::Quiet),
        ("Plain", ButtonKind::Plain),
        ("Confirm", ButtonKind::Confirm),
        ("Join", ButtonKind::Join),
        ("Danger", ButtonKind::Danger),
    ];
    let icons = Icon::ALL.map(|name| icon(name).sized(IconSize::Large));
    glass_panel()
        .child(
            section("Buttons")
                .child(pill_row().children(kinds.map(|(name, kind)| button(name, name).kind(kind))))
                .child(
                    pill_row()
                        .child(button("chosen", "Chosen").chosen(true))
                        .child(button("off", "Off").kind(ButtonKind::Plain).off(true))
                        .child(round_button("round", Icon::Bell, "Notifications"))
                        .child(star_button("star", true, "Favorite"))
                        .child(count_chip(3))
                        .child(stepper("stepper", "Count", 4, (1, 9), |_, _, _| {})),
                )
                .child(
                    pill_row()
                        .child(segmented(
                            "sort",
                            [(0, "Name"), (1, "Recent"), (2, "World")],
                            &0,
                            |_, _, _| {},
                        ))
                        .child(on_off("on-off", true, ui, |_, _, _| {})),
                ),
        )
        .child(
            section("Typing")
                .child(field_with_button(
                    text_field("name", &typed.search, "Search friends"),
                    button("search", "Search")
                        .kind(ButtonKind::Plain)
                        .sized(ControlSize::Large),
                ))
                .child(text_area("note", &typed.note, "Add a private note…")),
        )
        .child(
            section("A form")
                .child(text_field("email", &typed.email, "you@example.com").labeled("Email"))
                .child(password_field("password", &typed.password).labeled("Password")),
        )
        .child(section("Icons").child(pill_row().children(icons)))
}

fn pictures(ui: &Ui) -> impl IntoElement {
    let (platform, _) = ui.platforms.ends();
    glass_panel()
        .child(
            section("Worlds").child(
                bar_card("Rooftop Lounge", platform)
                    .figure("47", "people")
                    .control(instance_pill(AccessTier::Public.on(platform)))
                    .control(platform_name_pill(platform)),
            ),
        )
        .child(
            section("Groups").child(
                picture_card("Sample Group", "SMPL.0001 · 1,284 members")
                    .platform(platform)
                    .emblem(emblem("Sample Group", None)),
            ),
        )
        .child(
            section("Avatars")
                .child(
                    picture_card("Sample avatar", "")
                        .platform(platform)
                        .beside(),
                )
                .child(
                    platform_card(platform)
                        .child(thumb(sample_picture("steelblue")))
                        .child(title_and_detail(
                            "One more avatar",
                            "A small picture beside it",
                        )),
                ),
        )
        .child(section("Launch").child(launch_button(platform, "Launch", |_, _, _| {})))
}

fn cards(ui: &Ui) -> impl IntoElement {
    let cards = ui.platforms.iter().map(|platform| {
        platform_card(platform)
            .child(person("Sample Friend").sized(AvatarSize::Small))
            .child(title_and_detail("Sample Friend", "Invited you").trail(" · 4 minutes ago"))
    });
    let (platform, _) = ui.platforms.ends();
    let chips = FRIENDS.iter().take(2).enumerate().map(|(index, friend)| {
        let picture = avatar(friend.name, friend.signal);
        person_chip(index, picture, friend.name, |_, _, _| {})
    });
    glass_panel()
        .child(
            section("Numbers")
                .child(
                    columns()
                        .child(number_card("12", "Friends online"))
                        .child(number_card("7", "In game right now")),
                )
                .child(figure("16", "People here")),
        )
        .child(section("Side by side").child(card_row().children(cards)))
        .child(section("People in one place").child(pill_row().children(chips)))
        .child(
            section("One platform").child(
                platform_panel(Some(platform))
                    .child(title_and_detail(platform.info().name, "Signed in").big())
                    .child(
                        pill_row().child(
                            button("sign-out", "Sign out")
                                .named(spoken(["Sign out", platform.info().name])),
                        ),
                    ),
            ),
        )
}

fn words(ui: &Ui) -> impl IntoElement {
    // Today, and in another year.
    let times = ["6:34 AM", "Dec 23, 2025\n6:34 AM"].into_iter().cycle();
    let rows = ui.platforms.iter().zip(times);
    glass_panel()
        .child(
            section("Words")
                .child(
                    toolbar()
                        .child(page_note("What this page is about."))
                        .at_end(button("refresh", "Refresh").sized(ControlSize::Small)),
                )
                .child(warning("Something that needs care."))
                .child(
                    warning("Something that went wrong, and what to press.")
                        .child(button("again", "Try again").sized(ControlSize::Small)),
                ),
        )
        .child(
            section("When and what").child(list().children(rows.map(|(platform, at)| {
                platform_row(platform)
                    .child(avatar("Sample Friend", Signal::Online).sized(AvatarSize::Tiny))
                    .child(title_and_detail("Sample Friend", "Came online").calm())
                    .child(when(at))
            }))),
        )
        .child(
            group("Facts").child(
                glass_card().child(
                    facts()
                        .fact("Creator", Some("Sample Maker"))
                        .fact("Members", Some("1,284"))
                        .fact_to_copy("ID", "sample-1f3a9c", |_, _, _| {}),
                ),
            ),
        )
}

fn settings(ui: &Ui) -> impl IntoElement {
    card_panel()
        .child(glass_card().child(
            setting("One setting", "A line that explains it.").child(on_off(
                "one",
                true,
                ui,
                |_, _, _| {},
            )),
        ))
        .child(
            glass_card()
                .child(
                    setting("Two settings", "That belong together.").child(stepper(
                        "two",
                        "Two settings",
                        4,
                        (1, 9),
                        |_, _, _| {},
                    )),
                )
                .child(line())
                .child(setting("The second one", "").child(on_off(
                    "second",
                    false,
                    ui,
                    |_, _, _| {},
                )))
                .child(line())
                .child(setting("With a picture", "Of what it is about.").icon(Icon::Bell)),
        )
}

/// A month with a few days picked, and the last ones still to come.
fn days() -> impl IntoElement {
    let week = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    let days = (1..=30).map(|day| {
        let look = match day {
            8..=12 => DayLook::Chosen,
            25.. => DayLook::Off,
            _ => DayLook::Plain,
        };
        (format!("June {day}").into(), look)
    });
    glass_panel().child(
        section("Days")
            .child(month("June", week, 2, days.collect(), |_, _, _| {}).on_back(|_, _, _| {})),
    )
}

fn small_rows() -> impl IntoElement {
    let people = FRIENDS.iter().zip(["2 h 5 min", "48 min", "12 min"]);
    let rows = people.map(|(friend, long)| {
        small_row(friend.name, long).on_press(("small", friend.name.len()), |_, _, _| {})
    });
    glass_panel().child(section("Many short lines").child(glass_card().children(rows)))
}

/// What shows until an answer is here.
fn waiting(ui: &Ui) -> impl IntoElement {
    glass_panel()
        .child(section("Rows on their way").child(loading_rows("rows", 2)))
        .child(unseen_until(false, note("Nobody sees this yet.")))
        .child(
            section("How VRX is connected").child(
                pill_row()
                    .child(friends_count("12", "live").connection(Connection::Live, "Live"))
                    .child(
                        friends_count("…", "connecting")
                            .connection(Connection::Connecting, "Connecting"),
                    )
                    .child(friends_count("0", "down").connection(Connection::Down, "Down")),
            ),
        )
        .child(
            section("Cards on their way").child(
                stack()
                    .child(loading_cards("cards", 2))
                    .child(loading_cards("shared", 1).sharing())
                    .child(loading_small_cards("small-cards", 3)),
            ),
        )
        .child(
            section("A list in a popup").child(popup_list("list").children(
                ui.platforms.iter().map(|platform| {
                    let picture = avatar("Sample Friend", Signal::Online);
                    friend_row(picture, "Sample Friend", platform).detail("Rooftop Lounge")
                }),
            )),
        )
        .child(
            section("A long text in a popup").child(popup_page("text").text(
                "A long text",
                (1..=20).map(|number| {
                    format!("{number}. The arrow keys scroll what has nothing to press in it.")
                        .into()
                }),
            )),
        )
}

fn pills(ui: &Ui) -> impl IntoElement {
    let (platform, _) = ui.platforms.ends();
    let access = AccessTier::ALL
        .map(Access::Tier)
        .into_iter()
        .chain([Access::OfflineInstance, Access::Unknown])
        .map(|access| instance_pill(access.on(platform)));
    let policy = [
        PolicySpace::Public,
        PolicySpace::Private,
        PolicySpace::Unknown,
    ];
    let tags = ["en", "ja", "pt-BR"].into_iter().filter_map(find_tag);
    // With one platform on, both platform pills disappear.
    let platform_pills = (!ui.platforms.is_mono()).then(|| {
        let names = ui.platforms.iter().map(platform_name_pill);
        let acronyms = ui.platforms.iter().map(platform_acronym_pill);
        section("Platform")
            .child(pill_row().children(names))
            .child(pill_row().children(acronyms))
    });
    glass_panel()
        .children(platform_pills)
        .child(section("Who may join").child(pill_row().children(access)))
        .child(
            section("Status").child(pill_row().children(ui.platforms.signals().map(status_pill))),
        )
        .child(section("Policy space").child(pill_row().children(policy.map(policy_space_pill))))
        .child(
            section("Tags").child(
                pill_row()
                    .children(tags.map(tag_pill))
                    .child(plain_pill("A badge").picture(Some(sample_picture("#c8862a"))))
                    .child(named_tag_pill(TagFamily::Vibe, "Chill"))
                    .child(named_tag_pill(TagFamily::Ai, "AI assisted")),
            ),
        )
}
