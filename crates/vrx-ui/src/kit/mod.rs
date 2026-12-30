//! The pieces every VRX screen is built from.
//!
//! Each piece owns its padding, gaps, corners, frost and colors. A screen picks
//! pieces and puts them in order. It never sets a size, a gap or a color, and
//! `tests/tokens_only.rs` fails if it tries.
//!
//! ```ignore
//! page("Favorites").child(
//!     glass_panel().child(
//!         section("Items").child(card_grid().children(items.map(|item| {
//!             picture_card(item.name, item.kind).badge(platform_acronym_pill(item.platform))
//!         }))),
//!     ),
//! )
//! ```
//!
//! | To place                             | Use |
//! | ------------------------------------ | --- |
//! | The window, the sidebar, its entries | [`app_window`], [`sidebar`], [`nav_item`] |
//! | A page, its title and controls       | [`page`], [`platform_filter`], [`friends_count`] |
//! | Panels, or short cards, side by side | [`columns`], [`wide_columns`], [`card_row`] |
//! | Things of different widths           | [`tiles`], [`picture_row`] |
//! | What the user puts in another order  | [`order`] with [`NavItem::movable`], or [`arranged_card`] in [`arranged_tiles`] |
//! | A panel                              | [`glass_panel`], [`card_panel`] for settings |
//! | A titled group                       | [`section`] on the Dashboard, [`group`] elsewhere, [`folding_header`], quiet for a part of it |
//! | Things under each other              | [`list`] for rows, [`long_list`] when there may be hundreds, [`stack`] |
//! | Things in a line                     | [`toolbar`], [`pill_row`] |
//! | A card                               | [`glass_card`], [`platform_card`], [`platform_panel`] |
//! | A row in a list                      | [`platform_row`], [`glass_row`], [`friend_row`], [`small_row`] inside a card |
//! | A picture card, and its grid         | [`picture_card`], [`bar_card`], [`card_grid`], [`CardGrid::growing`] for worlds, [`small_card_grid`], [`long_card_grid`], [`LongCardGrid::sharing`] for a few that fill the page |
//! | A setting                            | [`setting`], with a [`line()`] between two in one card |
//! | A name with a line under it          | [`title_and_detail`], [`person_header`] |
//! | Words                                | [`page_note`], [`note`], [`warning`], [`empty_state`], [`status_band`] |
//! | Numbers and facts                    | [`number_card`], [`figure`], [`facts`], [`when`], [`count_chip`] |
//! | A person                             | [`avatar`], [`person`], [`person_chip`] |
//! | A picture                            | [`picture_banner`], [`sheet_banner`], [`portrait`], [`thumb`], [`emblem`] |
//! | A platform, short or in full         | [`platform_acronym_pill`] (VRC), [`platform_name_pill`] (VRChat) |
//! | Another pill                         | [`instance_pill`], [`places_pill`], [`status_pill`], [`policy_space_pill`], [`tag_pill`], [`named_tag_pill`], [`plain_pill`] |
//! | A button                             | [`button`], [`round_button`], [`star_button`], [`launch_button`] |
//! | A choice                             | [`segmented`], [`on_off`], [`stepper`], [`menu_under`] a button with [`menu_item`], [`menu_title`] when it has several kinds, [`Menu::more`] for those that belong to one of them, [`menu_setting`] for a switch, [`menu_at`] the pointer, [`settings_menu`] with [`choice_list`] |
//! | A day                                | [`month`] |
//! | A place to type                      | [`text_field`], [`password_field`], [`text_area`], [`field_with_button`] |
//! | What opens over a page               | [`drawer`], [`sheet`], [`dialog`] with [`popup_list`] and, for what went wrong, [`Dialog::problem`], or [`popup_page`] for a [`long_list`] or a long text |
//! | Steps one after another              | [`step_card`] with [`steps`] and [`step_title`], [`look_choices`] |
//! | Something that is on its way         | [`loading_rows`], [`loading_cards`], [`loading_small_cards`], [`unseen_until`] VRX knows |
//! | How something went                   | [`toast`] |
//! | An icon                              | [`icon`] |
//! | A name for screen readers            | [`spoken`], for [`Button::named`], [`Surface::named`] or [`Surface::on_press`] |
//!
//! When a screen needs something that is not here, add the piece here first.

mod arrange;
mod calendar;
mod controls;
mod fields;
mod grab;
mod icons;
mod keyboard;
mod layout;
mod long;
mod pictures;
mod pills;
mod places;
mod popups;
mod reader;
mod rows;
mod scroll;
mod steps;
mod surfaces;
mod undo;
mod waiting;
mod written;

pub use arrange::*;
pub use calendar::*;
pub use controls::*;
pub use fields::*;
pub use icons::*;
pub use keyboard::load_keys;
pub use layout::*;
pub use long::*;
pub use pictures::*;
pub use pills::*;
pub use popups::*;
pub use reader::spoken;
pub use rows::*;
pub use steps::*;
pub use surfaces::*;
pub use waiting::*;

pub(crate) use scroll::{scroll_area, scrolling_part};
pub(crate) use written::written;
