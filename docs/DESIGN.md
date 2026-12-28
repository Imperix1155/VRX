# Design

How VRX looks, why, and what it is made of. Every number is in one file,
[tokens.rs](../crates/vrx-ui/src/tokens.rs). Every button, row and panel is a piece of
[the kit](../crates/vrx-ui/src/kit/mod.rs). Pages put pieces in order and style nothing.

## Change a value by hand

1. Open `crates/vrx-ui/src/tokens.rs` and change a number. No Rust is needed.
2. Sizes are pixels. `0x0D0F16` is the color `#0D0F16`; `glass(0x0D0F16, 50)` is that color at 50%.
   A number with a point keeps it (`10.0`), and one without gets none (`50`).
3. Where there are two values, the first is for dark and the second for light.
4. Save, and run `cargo run -p vrx-gallery` to see the pieces, or `cargo run --example sample` to
   see VRX with invented people. If `cargo` prints an error instead, the line with `-->` says where
   the mistake is.
5. Run `cargo test -p vrx-ui`. "Too hard to read" names the word, where it is, and its contrast.
   Make that word lighter in dark, or darker in light, until it has what it needs.

Leave everything below "Nothing to change below here" as it is. Then change the number in
[Every value](#every-value), too. Only the owner decides about a value that exists.

## How the look works

![The Dashboard in dark, with a blue glow at the top left and an orange one at the bottom
right](pictures/dark-dashboard.jpg)

**Light comes from behind.** The canvas is nearly black, or a cool pale gray in light. Each platform
puts its color on it as a glow: the first one at the top left, the last one at the bottom right. A
platform that is off has no glow, and with one platform both corners are in its color. A picture of
the user's own can take the canvas's place. The canvas color lies over it as a fade, so that words
stay readable.

**Everything stands on one frosted glass.** It has one blur and one tint. A row on a panel is a
second pane of the same glass, so what is stacked gets denser by itself. Pieces differ in their
edge, their light and their shadow, never in the glass. That is why one change to `GLASS_TINT`
reaches all of VRX and nothing looks foreign.

- Only the glass directly on the background blurs. Glass on glass looks the same without it, and
  every blur costs the graphics card another pass over the window. Pieces find out by themselves
  where they are ([frost.rs](../crates/vrx-ui/src/frost.rs)).
- What opens over a page is several panes at once, so nobody reads what is behind it. It always
  blurs, and **Glass frost** does not change it.

**Light and shadow say what is in front.** Glass has a brighter line along its top. The sidebar, lit
cards and popups also have light from above and a pool of it in one corner. Shadows grow with
height: chip, card, panel, popup.

**Color means something, or it is not there.** Glass, words and lines are neutral. Color is for a
platform, a status, who may join an instance, a tag, a favorite, or how something went. Each color
has two versions: `hue` for fills, edges and dots, and `word` for text, which is as strong as
reading it needs. A chip is a little of its `hue` with its `word` on top. An unknown access or
policy is a neutral pill, never a color that claims to know.

**Two typefaces.** VT323, a pixel font, is for the name VRX, big numbers and section headers.
Everything else is Inter. Japanese comes from the fonts of the system. The heights of lines are
multiples of 4, so text fits the grid.

**Space comes in steps** on a grid of 4. A gap belongs to the piece that makes it, so the same
things are equally far apart on every page.

**Little moves.** Drawers and sheets slide in from their edge, and the bubble of a choice slides to
the next one. A card that is dragged lies over the others. They slide out of its way, and a dashed
outline shows where it will be. Things start fast and settle. What is still loading pulses slowly.

| | |
| --- | --- |
| ![Friends in light](pictures/light-friends.jpg) | ![A friend's details in dark](pictures/dark-friend.jpg) |
| Light: rows are washed in their platform's color. The tab at the left names it. | A drawer over the list: two panes of glass, and the page behind it dimmed a little. |

GPUI has no round gradients, so the glow, the light in glass and the shadows are drawn once per
look as pictures and stretched ([canvas.rs](../crates/vrx-ui/src/canvas.rs)). What else GPUI cannot
do is in [Architecture](ARCHITECTURE.md).

## Rules

- A page uses pieces of the kit. It never sets a size, a gap, a corner, a color, a font or a
  shadow. Values stand in `tokens.rs` only. `style.rs` hands them to GPUI and `canvas.rs` draws with
  them, so these two may call GPUI's raw functions, with a value from `tokens.rs`.
- Platforms are equal: same order, same layout, same weight. A page never names one.
- With one platform on, whatever tells platforms apart disappears: the filter, the platform pills,
  the tabs and the washes on rows.
- A color never says something alone. A word, a shape or a glyph says the same beside it. Only the
  ring and dot of an avatar stand alone, and there the row tells screen readers the status.
- The name VRX keeps its three colors, whichever platforms are on. It stands for no platform.
- Few words at first. More is in a tip, in a sheet that is pulled up, or behind the round button
  with a question mark.
- It has to look right at 900 by 670, in dark and light, in both languages, with one platform and
  with all. [Development](DEVELOPMENT.md#look-at-it-without-a-window) says how to draw these looks.

| Test | What it holds |
| --- | --- |
| [tokens_only.rs](../crates/vrx-ui/tests/tokens_only.rs) | No raw values and no platform names outside of the files for them, and no styling on pages |
| [readable.rs](../crates/vrx-ui/tests/readable.rs) | Words are easy to read, see [Contrast](#contrast), and lines fit the grid |
| [words.rs](../crates/vrx-ui/tests/words.rs) | Instance pills say what VRX 1 says, in both languages |
| [gallery.rs](../crates/vrx-ui/tests/gallery.rs) | The gallery shows every piece of the table in `kit/mod.rs` |

## Every value

The parts are those of `tokens.rs`. "Dark / light" gives both themes. A percentage is how strong a
color is. Before one, "edge" is `EDGE_IN_LIGHT`, "control" is `CONTROL_IN_LIGHT`, "glass" is
`GLASS_IN_DARK`, and "words' color" is `INK_IN_DARK` or `INK_IN_LIGHT`.

### Spacing

A `Space` is one of `S4`, `S8`, `S12`, `S16`, `S20`, `S24` and `S32`. The number is its size.
To change a gap, give its name another step. Pages and pieces use the names, never a step.

| Name | Value | Used for |
| --- | --- | --- |
| `WINDOW_PADDING` | 16 | From the edge of the window to what is in it, and around popups |
| `PANEL_GAP` | 16 | Between panels |
| `SECTION_GAP` | 32 | Between the sections of a panel |
| `PART_GAP` | 12 | Between a title and its content, and the parts of a stack or popup |
| `HEAD_GAP` | 24 | Under the title of a page without tabs. With tabs it is `ITEM_GAP`. |
| `PANEL_PADDING` | 16 | In a panel, the sidebar, a drawer |
| `DIALOG_PADDING` | 24 | In a dialog and the card of the first steps |
| `CARD_PADDING` | 16 | In cards |
| `ROW_PADDING_X` | 12 | In a row, at the sides |
| `ROW_PADDING_Y` | 8 | In a row, above and below |
| `ITEM_GAP` | 8 | Between things in a line, and cards in a grid without pictures |
| `LIST_GAP` | 4 | Between rows |
| `PICTURE_GAP` | 16 | Between picture cards |
| `TRACK_PADDING` | 4 | Around the choices in a segmented control or stepper |
| `PAGE_PADDING` | 8 | Around what scrolls, so that shadows are not cut |
| `CHIP_GAP` | 4 | Between pills, and between a picture and the word in one |
| `CONTROL_PADDING_X` | 12 | In a button or field, at the sides |
| `CHIP_PADDING_X` | 12 | In a pill, at the sides |
| `SMALL_CHIP_PADDING_X` | 8 | In a small pill, at the sides |

### Corners

A `Radius` names one of these. `Radius::Full` makes a capsule or a circle: status pills, avatars,
round buttons, segmented controls, counts. What fills a piece up to its border is one pixel tighter.

| Name | Value | Used for |
| --- | --- | --- |
| `MARK_RADIUS` | 4 | The small picture in a pill |
| `CHIP_RADIUS` | 10 | Pills, the platform tab, small pictures, menu items, tips |
| `ROW_RADIUS` | 12 | Rows, cards, menus, banners |
| `CONTROL_RADIUS` | 12, as `ROW_RADIUS` | Buttons, fields, pages in the sidebar, page titles, toasts |
| `PANEL_RADIUS` | 20 | Panels, the sidebar, popups, picture cards, number cards |

### Glass

Colors that several values share:

| Name | Value | Is |
| --- | --- | --- |
| `GLASS_IN_DARK` | `0D0F16` | The glass in dark |
| `GLASS_IN_LIGHT` | `FAFBFD` | The glass in light |
| `EDGE_IN_LIGHT` | `242C40` | Edges in light. In dark they are white. |
| `INK_IN_DARK` | `F3F1FB` | Words in dark |
| `INK_IN_LIGHT` | `12111A` | Words in light |
| `CONTROL_IN_LIGHT` | `14131C` | The fill of controls in light. In dark it is white. |
| `SHADOW_IN_LIGHT` | `1F2638` | Shadows in light. In dark they are black. |
| `CANVAS_IN_DARK` | `08080B` | The canvas in dark |

The glass, and what **Settings** → **Appearance** → **Glass frost** does with it:

| Name | Value | Used for |
| --- | --- | --- |
| `GLASS_BLUR` | 32 | How far glass blurs what is behind it |
| `GLASS_TINT` | 50% / 58% | How dense one pane is |
| `FROST_LEAST` | 85% | **Less**: blur and tint times this. Below it, words over a bright glow get hard to read. |
| `FROST_DEFAULT` | 100% | **Standard** |
| `FROST_MOST` | 150% | **More** |
| `FROST_TINT_MOST` | 96% | The densest that a pane may get |

The kinds of glass. "Edge" is the border around it, and "lit edge" the bright line along its top.
Both are white, except that the border is `EDGE_IN_LIGHT` in light, and the color of words on a
chip. Two panes are 75% / 82%, four are 94% / 97%.

| Name | Tint | Edge | Lit edge | Shadow | Used for |
| --- | --- | --- | --- | --- | --- |
| `GLASS_PANEL` | One pane | 6% / 8% | 4% / 60% | None | Panels. The lightest, as everything stands on them. |
| `GLASS_FRAME` | One pane | 10% / 13% | 14% / 90% | Panel | The sidebar, the card of the first steps |
| `GLASS_CARD` | One pane | 10% / 13% | 9% / 90% | Card | Rows, fields, page titles. With light in it, as `Glass::LitCard`: cards, and the track of a choice or stepper. |
| `GLASS_STRIP` | One pane | 4% / 6% | 9% / 90% | Card | Folding headers, which are long and flat |
| `GLASS_CHIP` | Words' color, 7% / 7% | 16% / 16% | 22% / 55% | Chip | Neutral pills, round buttons, faces to press |
| `GLASS_SHEET` | Two panes | 13% / 13% | 14% / 90% | Modal | Drawers and sheets |
| `GLASS_MODAL` | Four panes | 13% / 13% | 12% / 90% | Modal | Dialogs, menus, tips, toasts |

Light and color on glass:

| Name | Dark / light | Used for |
| --- | --- | --- |
| `LIGHT_FROM` | White 6% / 60% | Light in the glass, at the top |
| `LIGHT_TO` | White 1% / 30% | The same, at the bottom |
| `LIGHT_POOL` | White 9% / 60% | The pool of light in the corner. Panes in a platform's color have only this. |
| `LIGHT_POOL_REACH` | 0.575 × 0.368 | How far the pool reaches, as a share of the pane |
| `CHIP_FILL` | 16% / 17% | How much of its color fills a chip |
| `CHIP_EDGE` | 42% / 55% | And its edge |
| `CHIP_GLOSS` | White 14% / 32% | The shine on the upper part of a chip |
| `CHIP_GLOSS_END` | 50% | Where the shine ends. A test keeps it off the word. |
| `ROW_WASH_LEFT` | 24% / 28% | A platform's color on its rows and cards, at the left |
| `ROW_WASH_RIGHT` | 12% / 12% | The same, at the right |
| `ROW_EDGE` | 34% / 72% | And at the edge |
| `TAB_FILL` | 34% / 100% | The platform tab on a friend's row, and the letter in place of an emblem |
| `TAB_EDGE_IN_DARK` | 70% | The edge of the tab. In light it is as the fill. |
| `CHOSEN_FROM` | White 16% / 98% | What is picked, at the top: the bubble of a choice, the page in the sidebar |
| `CHOSEN_TO` | White 5% / 80% | The same, at the bottom |
| `CHOSEN_EDGE` | White 16% / edge 14% | And its edge |

In light, a platform's own pill, tab and letter are filled with its `light_badge`. `CHIP_FILL` and
`CHIP_EDGE` change nothing on them, and `TAB_FILL` only fills the tab of a linked person.

On and over pictures:

| Name | Dark / light | Used for |
| --- | --- | --- |
| `PICTURE_CHIP_BLUR` | 12 | The blur under a pill on a picture |
| `PICTURE_CHIP_BACKING` | Glass 74% / white 74% | What makes that pill readable on any picture |
| `BAR_VEIL_LEFT` | Glass 88% / white 88% | Over the picture of a wide card, where its words are |
| `BAR_VEIL_RIGHT` | Glass 40% / white 40% | The same, at the other end |
| `PICTURE_SHADE` | Black 60% / 60% | Under white words at the bottom of a picture |
| `PICTURE_MISSING` | Words' color, 10% / 10% | In place of a picture that is not there |
| `EMBLEM_EDGE` | White 22% / 90% | Around a group's emblem |
| `DIM_DRAWER` | Black 14% / 8% | Over the page behind a drawer or sheet |
| `DIM_POPUP` | Black 44% / 30% | Over everything behind a dialog |

Controls and lines:

| Name | Dark / light | Used for |
| --- | --- | --- |
| `CONTROL_FILL` | White 5% / control 5% | Buttons |
| `CONTROL_HOVER` | White 10% / control 10% | The same under the pointer |
| `CONTROL_OFF_STRENGTH` | 50% | How strong something is that cannot be pressed now |
| `LINE` | White 8% / edge 12% | Lines between things, and steps still to come |
| `SCROLL_THUMB` | White 14% / control 20% | The scrollbar and the bars to drag |
| `LOOK_PANE` | White 9% / 85% | The panes in the small pictures to pick a look from |
| `TEXT_SELECTION` | `2B7CE8` 45% / `1769E8` 25% | Selected text |
| `FOUND_LETTERS` | Words' color, 16% / 16% | Behind the letters that a search found |

### Text

A `TextRole` names one of these. Size and height of the line are in pixels. Inter has the weights
400 (regular), 500, 600, 700 and 800, and VT323 only 400. Other weights have no font file.

The height of a line is a multiple of 4 and at least the size, or the test `text_stays_on_the_grid`
fails. A pill has to be at least as tall as the line in it and two borders.

| Name | Font | Size / line | Weight | Used for |
| --- | --- | --- | --- | --- |
| `TEXT_BIG_DISPLAY` | VT323 | 64 / 64 | 400 | The name VRX in the first steps |
| `TEXT_DISPLAY` | VT323 | 40 / 40 | 400 | The name VRX in the sidebar, big numbers |
| `TEXT_PAGE_TITLE` | Inter | 25 / 36 | 800 | The title of a page or step |
| `TEXT_BIG_TITLE` | Inter | 25 / 32 | 700 | The title on a wide card, the letter of an emblem |
| `TEXT_TITLE` | Inter | 18 / 24 | 700 | Titles of dialogs, banners and people |
| `TEXT_SECTION_HEADER` | VT323, capitals | 18 / 24 | 400 | The header of a section |
| `TEXT_CAPS` | Inter, capitals | 12 / 16 | 600 | The title of a group, folding header or menu |
| `TEXT_CARD_TITLE` | Inter | 14 / 20 | 600 | Names, pages in the sidebar, the tallest buttons |
| `TEXT_ROW_TITLE` | Inter | 14 / 20 | 500 | The name of a setting |
| `TEXT_SENTENCE` | Inter | 14 / 20 | 400 | A page's own sentence, and what is typed in a field |
| `TEXT_BODY` | Inter | 13 / 20 | 400 | Everything that says nothing else |
| `TEXT_DETAIL` | Inter | 12.5 / 16 | 400 | The quieter line, notes, times, tips, small buttons |
| `TEXT_BIG_LABEL` | Inter | 13 / 20 | 600 | Large buttons |
| `TEXT_FILTER_LABEL` | Inter | 13 / 16 | 700 | The platform filter |
| `TEXT_LABEL` | Inter | 12 / 16 | 600 | Ordinary buttons, pills and tabs |
| `TEXT_BADGE` | Inter | 10 / 12 | 700 | Small pills |
| `TEXT_TAGLINE` | Inter | 11 / 16 | 400 | The line under the name VRX |

Letters stand further apart in `TEXT_BIG_DISPLAY` and `TEXT_SECTION_HEADER` (2), `TEXT_DISPLAY`
(1.5), `TEXT_CAPS` (1.2), `TEXT_FILTER_LABEL` and `TEXT_TAGLINE` (0.5).

`TEXT_TAB` is no `TextRole`, but the size of the word on the platform tab (10.5) and how far its
letters stand apart (0.9). The word is a drawing, always from Inter SemiBold.

`JAPANESE_FONTS` lists where Japanese letters come from, the first that a computer has: Hiragino
Sans, Yu Gothic UI, Noto Sans CJK JP, Noto Sans JP. Without the list, a system may take a font that
lacks the weight.

### Colors

The canvas and the words:

| Name | Dark / light | Used for |
| --- | --- | --- |
| `CANVAS_TOP` | `08080B` / `F3F6FA` | The canvas at the top |
| `CANVAS` | `08080B` / `E7ECF3` | In the middle, and the gap around a status dot |
| `CANVAS_BOTTOM` | `08080B` / `DFE5EE` | At the bottom |
| `INK_PRIMARY` | `F3F1FB` / `12111A` | Titles, names, buttons |
| `INK_MUTED` | `E7E1FA` 72% / `1A1826` 76% | Everything quieter, and the ring around what has the keyboard |
| `INK_FAINT` | `D8D0F2` 62% / `2C293E` 68% | Hints in fields, edges under the pointer |
| `INK_FAINT_ON_FRAME` | `D8D0F2` 68% / as `INK_FAINT` | The line under VRX, the names of steps still to come |
| `INK_ON_PICTURE` | White / white | Words on a picture |
| `FAVORITE` | `FCD34D` / `A16207` | The star on its button |
| `FAVORITE_BESIDE_NAME` | as `FAVORITE` / `965B07` | The star beside a name |
| `WORDMARK` | V `2B7CE8` / `1769E8`, R `E8E8F0` / `30323B`, X `F3711E` / `EC6210` | The name VRX |

Colors with a meaning, as `hue` and `word`:

| Name | Dark hue, word | Light hue, word | Means |
| --- | --- | --- | --- |
| `STATUS_JOIN_ME` | `3AA0FF` `62B3FF` | `1772E0` `114A8A` | Join Me |
| `STATUS_ONLINE` | `43C95A` `43C95A` | `13A04B` `0C582A` | Online. Also the dot of a live connection. |
| `STATUS_ASK_ME` | `FF9A3D` `FF9D43` | `E46A0E` `773B0B` | Ask Me |
| `STATUS_BUSY` | `E5484B` `EF8F91` | `D9363B` `862226` | Do Not Disturb |
| `STATUS_ACTIVE` | `2DD4BF` `2DD4BF` | `0A9A8F` `05554F` | Active |
| `STATUS_OFFLINE` | `6B6480` `A8A4B5` | `868A97` `4A4D54` | Offline |
| `ACCESS_PUBLIC` | `3EE36A` `3EE36A` | `16AD48` `0F5928` | Everybody may join. Also every **Join** button. |
| `ACCESS_FRIENDS_PLUS` | `B7DE4F` `B7DE4F` | `7BA51A` `40550F` | Friends of anybody in there |
| `ACCESS_FRIENDS` | `E6C353` `E6C353` | `C29410` `604B0E` | Friends |
| `ACCESS_INVITE_PLUS` | `FFC172` `FFC172` | `E58A1F` `72440E` | People who are invited. Anybody inside can invite. |
| `ACCESS_INVITE` | `FFA14E` `FFA14E` | `DD6A14` `753C0F` | People who are invited |
| `ACCESS_GROUP_PUBLIC` | `BFA0FF` `C1A3FF` | `7D5CE0` `523A92` | A group's instance for everybody |
| `ACCESS_GROUP_PLUS` | `9D80F6` `B6A0F8` | `6C48D6` `4A3399` | A group and friends of who is there |
| `ACCESS_GROUP` | `8D61F0` `B897FF` | `5C37CF` `412B8F` | A group only |
| `POLICY_PUBLIC` | `ED7AB6` `F093C4` | `C84F91` `7C2C5A` | The rules for public spaces apply |
| `POLICY_PRIVATE` | `62D3E8` `62D3E8` | `228EAA` `135363` | The rules for private spaces apply |
| `TAG_LANGUAGE` | as `POLICY_PRIVATE` | | A language |
| `TAG_VIBE` | as `POLICY_PUBLIC` | | A mood or an activity |
| `TAG_AI` | as `ACCESS_GROUP_PUBLIC` | | The use of AI, as the platform tells it |
| `FEEDBACK_ERROR` | `FCA5A5` `FCA5A5` | `B4232C` `831A20` | Something failed or is lost, or a button cannot be undone |
| `FEEDBACK_WARNING` | `F59E0B` `F59E0B` | `A15C00` `774400` | A warning, or a connection that is on its way |

A platform's `Brand` has a `hue` and `word`, too. `light_badge` is the solid fill of its pills in
light, where the word on it is `LIGHT_BADGE_WORD`, white. `glow` is its share of the background
glow: a brighter color needs less to look as strong. `brand()` finds the one of a platform.

| Name | Dark hue, word | Light hue, word | `light_badge` | `glow` |
| --- | --- | --- | --- | --- |
| `VRCHAT` | `2B7CE8` `80B0F1` | `1769E8` `1155C8` | `1769E8` | 100% / 100% |
| `CHILLOUTVR` | `F3711E` `F7A16A` | `EC6210` `B03C08` | `C84C08` | 77% / 89% |

Where that word is too hard to read, a `Brand` has another one:

| Name | `VRCHAT`, `CHILLOUTVR` | Used for |
| --- | --- | --- |
| `dark_picked_word` | `B7D2F7`, `FAC4A1` | Picked in the platform filter, in dark |
| `dark_tab_word` | `98BFF4`, `FAC29E` | On the tab of a friend's row, in dark |
| `light_players_word` | `1050BC`, `9B3507` | Beside the number of players, in light |

### Sizes

Sizes that come as a set:

| Name | Values | Used for |
| --- | --- | --- |
| `ControlSize` | Small 24, Medium 28, Large 36, Tall 40 | How tall buttons and fields are |
| `RoundSize` | Small 24, Medium 32, Large 36 | Round buttons |
| `AvatarSize` | Tiny 28, Small 36, Medium 48, Large 72 | Avatars |
| `IconSize` | Tiny 12, Small 16, Large 18 | Icons |
| `Share` | Third 2, Half 3, TwoThirds 4, Full 6 | How many of the `ROW_COLUMNS` a tile takes |

Lines, dots, pills and small things:

| Name | Value | Used for |
| --- | --- | --- |
| `BORDER` | 1 | Every border |
| `TAB_OPTION_HEIGHT` | 30 | One choice in a segmented control |
| `FOCUS_RING` | 2 | The ring around what has the keyboard |
| `STATUS_RING`, `STATUS_RING_SMALL` | 2.5, 1.5 | The status around an avatar, and around a small or tiny one |
| `STATUS_DOT`, `STATUS_DOT_SMALL`, `STATUS_DOT_TINY` | 16, 12, 10 | The dot on a medium, small and tiny avatar. The large one has the status in words beside it. |
| `STATUS_DOT_GAP`, `STATUS_DOT_GAP_TINY` | 2, 1.5 | Between that dot and the avatar |
| `DOT`, `DOT_GLOW` | 8, 6 | A dot before a word, and how far it glows |
| `ICON_LINE`, `ICON_LINE_BOLD` | 1.8, 3 | The lines of icons, on a sheet of 24. Bold in small round buttons. |
| `PILL_HEIGHT`, `SMALL_PILL_HEIGHT`, `TINY_PILL_HEIGHT` | 28, 20, 16 | Pills |
| `PILL_PICTURE` | 16 × 16 | The picture in a pill |
| `PLATFORM_ACRONYM_WIDTH`, `PLATFORM_NAME_WIDTH` | 40, 88 | Platform pills are equally wide. They fit 4 and 12 letters. |
| `EMBLEM`, `EMBLEM_RING` | 56, 2 | A group's emblem, and the ring around it |

Rows, the sidebar and popups:

| Name | Value | Used for |
| --- | --- | --- |
| `NAME_LEAST` | 120 | The least room for a name with a pill. With less, both go under the picture beside them. |
| `FRIEND_ROW_HEIGHT` | 60 | A friend's row |
| `PLATFORM_TAB` | 21 × 52 | The platform tab in it |
| `ROW_DETAIL_SHARE` | 0.6 | How much of a small row its detail may take |
| `SPINE` | 3 × 20 | The mark beside the picked page |
| `SIDEBAR_WIDTH` | 248 | The sidebar |
| `TOP_BAR_HEIGHT` | 52 | The line with a page's title and controls |
| `DRAWER_WIDTH` | 372 | A drawer |
| `DIALOG_WIDTH`, `WIDE_DIALOG_WIDTH` | 400, 600 | A dialog |
| `STEP_CARD`, `STEP_BAR_HEIGHT` | 640 × 660, 3 | The card of the first steps, and the bars that count them |
| `LOOK_PICTURE_HEIGHT`, `LOOK_SIDEBAR` | 64, 0.22 | The small pictures to pick a look from, and the share of their sidebar |
| `MENU_WIDTH`, `SETTINGS_MENU_WIDTH`, `CALENDAR_WIDTH` | 220, 340, 320 | Menus and the calendar |
| `SHEET_HEIGHT`, `SHEET_GAP` | 554, 64 | A sheet, and the page seen above it when it is pulled up |
| `GRAB_BAR`, `EDGE_BAR` | 44 × 4, 4 × 44 | The bar to drag a sheet, and the one to change a card's width |
| `OUTLINE_DASH` | 6, 4 | The dashes, and the gaps between them, around the place that a dragged card will get |
| `GRAB_SLACK`, `GRAB_CHANGES_AFTER`, `GRAB_CLOSES_AFTER` | 4, 56, 72 | How far to drag until it counts, opens in full, or closes |
| `SCROLLBAR_WIDTH`, `SCROLL_THUMB_LEAST` | 8, 32 | The scrollbar, and its shortest thumb |
| `KEY_SCROLL` | 48 | How far an arrow key scrolls |
| `POPUP_LIST_HEIGHT`, `CHOICE_LIST_HEIGHT`, `POPUP_PAGE_HEIGHT` | 320, 164, 360 | How tall a list and choices in a popup get before they scroll. A `popup_page` is always as tall as the last. |
| `TOAST_WIDTH` | 440 | The widest toast |

Cards and pictures:

| Name | Value | Used for |
| --- | --- | --- |
| `COLUMN_LEAST`, `WIDE_COLUMN_LEAST` | 120, 200 | The narrowest columns before one moves to the next line |
| `ROW_COLUMNS` | 6 | Columns that tiles share |
| `TILES_LEAST` | 520 | In less room, every tile gets a line of its own |
| `PICTURE_CARD_LEAST`, `SMALL_CARD_LEAST` | 256, 164 | The narrowest picture cards |
| `GROWING_CARDS`, `GROWING_CARD_MOST` | 5, 730 | Cards of worlds in a grid: when this many share a row, they get wider before there are more, but no wider than this |
| `SHARING_CARDS` | 3 | The most hot instances beside each other, and the most on the Dashboard. Fewer take the whole row: one alone, or two halves. |
| `PICTURE_RATIO` | 16:7 | The picture on a world's card |
| `LOW_PICTURE_HEIGHT`, `LOW_PICTURE_SHARE` | 268, 18% | The tallest that picture gets in a `picture_row` and in a grid that is `.sharing`, where one card can be as wide as the page, and the most it takes of the window's height. The smaller one counts. |
| `SMALL_PICTURE_RATIO` | 4:3 | On a small card, and an avatar's picture |
| `DRAWER_PICTURE_RATIO` | 16:9 | The world in a friend's details |
| `KEPT_SMALL`, `KEPT_LARGE`, `KEPT_WIDE` | 72 × 72, 420 × 315, 730 × 319 | How large VRX keeps pictures: small and round ones, those on cards and over details, and those on cards wider than that |
| `THUMB` | 60 × 45 | The avatar under **Wearing now**, and the user's background picture in **Settings** |
| `BANNER_STAND_IN_BLUR`, `BANNER_STAND_IN_STRENGTH` | 40, 60% | A group without a banner gets its emblem, blurred |
| `BANNER_STAND_IN` | 17% / 50% | How strong the platform's color is for a group with neither. It fades out from the top left. |
| `BAR_CARD_HEIGHT`, `BANNER_HEIGHT`, `SIDE_CARD_HEIGHT` | 112, 132, 96 | Wide cards, the banner of a sheet, cards with the picture beside the words |

Words, numbers and the window:

| Name | Value | Used for |
| --- | --- | --- |
| `FACT_NAME_WIDTH`, `WIDE_FACT_NAME_WIDTH` | 96, 136 | The names in a list of facts |
| `WHEN_WIDTH` | 108 | The time in a row. It fits the longest one. |
| `TEXT_AREA_HEIGHT` | 96 | A field for several lines |
| `LOADING_WORDS_HEIGHT` | 68 | The part for words of a card that is loading |
| `STEPPER_VALUE_WIDTH`, `STEPPER_WORDS_WIDTH` | 32, 72 | The number, or the words, in a stepper |
| `WINDOW_WIDTH`, `WINDOW_HEIGHT` | 900, 670 | How large VRX opens, and its smallest size |
| `WINDOW_FRAME`, `WINDOW_FRAME_ON_MAC` | 40, 32 | What the title bar adds to the window's height, for screens with little room |

Shadows, black in dark and `SHADOW_IN_LIGHT` in light. A `Depth` names one of these, or none:

| Name | Down | Blur | Dark / light |
| --- | --- | --- | --- |
| `DEPTH_CHIP` | 3 | 8 | 38% / 22% |
| `DEPTH_CARD` | 5 | 16 | 30% / 12% |
| `DEPTH_PANEL` | 12 | 40 | 50% / 13% |
| `DEPTH_MODAL` | 12 | 44 | 50% / 24% |

### Motion

| Name | Value | Used for |
| --- | --- | --- |
| `Motion::Smooth` | 220 ms | Everything that slides or fades in |
| `Motion::Pulse` | 1800 ms | One breath of something that is loading |
| `PULSE_LEAST` | 45% | How strong that is at its faintest |
| `PULSE_FRAMES` | 30 | How often it is drawn in a second |

What is under the pointer changes at once.

### Background glow

**Settings** → **Appearance** → **Background glow**. Reach is a share of the window's width and
height, and fade is where on the way out the glow has ended. A wisp is a small second glow between
the big one and the middle.

| Name | Reach | Fade | Strength, dark / light | Wisps |
| --- | --- | --- | --- | --- |
| `GLOW_OFF` | None | | | |
| `GLOW_MUTED` | 58% × 50% | 60% | 26% / 30% | None |
| `GLOW_STANDARD` | 95% × 78% | 74% | 30% / 42% | None |
| `GLOW_VIVID` | 120% × 95% | 82% | 39% / 54% | 15% / 15% |

| Name | Value | Used for |
| --- | --- | --- |
| `GLOW_FIRST_AT`, `GLOW_LAST_AT` | 0.12, 0.06 and 0.92, 0.96 | Where the first and the last platform's glow is |
| `WISP_FIRST_AT`, `WISP_LAST_AT` | 0.30, 0.22 and 0.74, 0.78 | Where their wisps are |
| `WISP_REACH`, `WISP_FADE` | 32% × 25%, 68% | How large a wisp is, and where it ends |
| `PICTURE_FADE_LOW` | 35% / 18% | **Picture fade** at **Low**: canvas color over the user's own picture |
| `PICTURE_FADE_MEDIUM` | 55% / 34% | At **Medium**, as it is at first |
| `PICTURE_FADE_HIGH` | 75% / 55% | At **High** |
| `KEPT_BACKGROUND` | 2560 | The longer side of the user's picture as VRX keeps it |

## Every piece

The kit is in `crates/vrx-ui/src/kit/`. Each piece brings its own gaps, colors, keyboard and words
for screen readers. `cargo run -p vrx-gallery` shows them.

**The window and a page** ([layout.rs](../crates/vrx-ui/src/kit/layout.rs))

| Piece | Is |
| --- | --- |
| `app_window` | The canvas, the sidebar and a page. `.over` puts a popup on top. |
| `sidebar`, `wordmark` | The sidebar, and the name VRX in it |
| `page` | A title, controls at the right with `.header`, `.tabs` under it, and what scrolls |
| `columns`, `wide_columns`, `card_row`, `picture_row` | Things side by side that move to the next line when there is no room |
| `section`, `group` | A title with content under it: the first in pixel letters, mostly for the Dashboard, the second in small capitals |
| `folding_header` | A title that folds what is under it. `.quiet` for a part of another. |
| `list`, `stack`, `centered` | Rows close together, parts further apart, one thing in the middle |
| `card_grid`, `small_card_grid` | Picture cards, as many beside each other as fit. `.growing` for worlds, whose cards get wider on a large screen. `.in_a_step` for a grid in a `step_card`. |
| `toolbar`, `pill_row`, `line` | Things in a line with `.at_end` at the right, pills, a thin line |
| `title_and_detail` | A name, a quieter line under it, and its pills |
| `setting` | A name, what it does, and its control at the right |
| `note`, `page_note`, `warning`, `empty_state` | A quiet sentence, a page's own, one that matters, and what to say when there is nothing |
| `facts`, `figure`, `number_card`, `when` | Names with values, a small number, a big one on a card, a time |
| `friends_count`, `favorite_star` | How many friends are online with the connection's dot, and the star after a name |

**Glass** ([surfaces.rs](../crates/vrx-ui/src/kit/surfaces.rs))

| Piece | Is |
| --- | --- |
| `glass_panel`, `card_panel` | A panel, and one for settings, made of cards |
| `glass_card`, `glass_row` | A card and a row without a platform |
| `platform_card`, `platform_row`, `platform_panel` | The same in a platform's color |

**Controls** ([controls.rs](../crates/vrx-ui/src/kit/controls.rs))

| Piece | Is |
| --- | --- |
| `button` | `Quiet` beside what matters, `Bare` for even less, `Plain`, `Confirm` for the likely answer, `Join` in green, `Danger` in red |
| `round_button`, `close_button`, `star_button` | An icon with a tip that names it |
| `segmented`, `on_off`, `platform_filter` | One choice of a few. The bubble slides to it. |
| `stepper` | A number with minus and plus. `.by` when it goes in larger steps. |
| `nav_item`, `count_chip` | A page in the sidebar, and the number on it |

**Typing** ([fields.rs](../crates/vrx-ui/src/kit/fields.rs))

| Piece | Is |
| --- | --- |
| `text_field`, `text_area` | A field for one line or several. `Typed` keeps the words. |
| `password_field` | Shows only marks, and copies nothing. `TypedSecret` keeps it. |
| `field_with_button` | A field and what to do with it |

**Pills** ([pills.rs](../crates/vrx-ui/src/kit/pills.rs))

| Piece | Is |
| --- | --- |
| `platform_acronym_pill`, `platform_name_pill` | A platform: short where room is little, in full in details, popups and wherever it fits |
| `instance_pill`, `places_pill` | Who may join, and in how many places a linked person is |
| `status_pill`, `policy_space_pill` | A status, and which rules apply |
| `tag_pill`, `named_tag_pill`, `plain_pill` | A tag that VRX knows, one with a name of its own, any word |

**Pictures and people** ([pictures.rs](../crates/vrx-ui/src/kit/pictures.rs),
[rows.rs](../crates/vrx-ui/src/kit/rows.rs))

| Piece | Is |
| --- | --- |
| `avatar`, `person` | Somebody with their status, or without one. For a linked person without a picture, `.linked` splits the disc between two platforms' colors. |
| `friend_row`, `person_chip`, `person_header` | A friend in a list, a face to press, and the top of their details |
| `small_row`, `status_band` | A quiet row inside a card, and a status across a drawer |
| `picture_card`, `bar_card` | A world, avatar or group, and a wide card with the picture behind the words |
| `picture_banner`, `sheet_banner`, `portrait` | A large picture: with its name in a drawer, with its name across a sheet, and a tall one of an avatar without words |
| `thumb`, `emblem`, `launch_button` | A small picture, a group's emblem, a button that starts a game |

**What opens over a page** ([popups.rs](../crates/vrx-ui/src/kit/popups.rs))

| Piece | Is |
| --- | --- |
| `drawer` | Details at the right, with the page beside it |
| `sheet` | Details from below. Its bar pulls it up and closes it. |
| `dialog` | A question. `.answer` adds the buttons, `.footnote` a quiet one under them, `.problem` a `warning` above them that never scrolls away. |
| `popup_list`, `choice_list`, `popup_page` | A list in a dialog, choices in a menu, a long list or text |
| `menu_under`, `menu_at`, `menu_item`, `menu_title`, `menu_setting` | A menu under a button or at the pointer. `ButtonPlace` keeps where the button is. `.more` adds an item with a second menu beside it, which opens when the pointer is on the item. `menu_setting` is a name with a switch, and using it leaves the menu open. |
| `settings_menu` | A menu that holds settings |

![The question before joining, over the dimmed Friends page](pictures/dark-join.jpg)

**The rest**

| Piece | Is | In |
| --- | --- | --- |
| `long_list`, `long_card_grid` | Hundreds of rows or cards. Only those in sight are made. For a page. `long_card_grid` has `.small` and `.growing`, as the grids do, and `.sharing` for a few cards that leave no room in any row. `long_list` also works in a `popup_page`, with rows that never need a second line. | [long.rs](../crates/vrx-ui/src/kit/long.rs) |
| `order`, `tiles`, `arranged_tiles`, `arranged_card` | What the user puts in another order or makes wider. `arranged_tiles` shows where a dragged card will be. | [arrange.rs](../crates/vrx-ui/src/kit/arrange.rs) |
| `step_card`, `steps`, `step_title`, `look_choices` | The first steps, and small pictures to pick a look from | [steps.rs](../crates/vrx-ui/src/kit/steps.rs) |
| `month` | A calendar | [calendar.rs](../crates/vrx-ui/src/kit/calendar.rs) |
| `loading_rows`, `loading_cards`, `loading_small_cards`, `unseen_until` | Something on its way, in the shape it will have | [waiting.rs](../crates/vrx-ui/src/kit/waiting.rs) |
| `toast` | How something went | [waiting.rs](../crates/vrx-ui/src/kit/waiting.rs) |
| `icon` | One of the icons in `Icon`, in the color of the words around it | [icons.rs](../crates/vrx-ui/src/kit/icons.rs) |
| `load_keys` | Which key does what | [keyboard.rs](../crates/vrx-ui/src/kit/keyboard.rs) |
| `spoken` | A name for screen readers, put together from several words | [reader.rs](../crates/vrx-ui/src/kit/reader.rs) |

[scroll.rs](../crates/vrx-ui/src/kit/scroll.rs), [grab.rs](../crates/vrx-ui/src/kit/grab.rs) and
[places.rs](../crates/vrx-ui/src/kit/places.rs) hold what pieces share: the scrollbar, dragging, and
where the keyboard goes when something is gone. The table at the top of
[kit/mod.rs](../crates/vrx-ui/src/kit/mod.rs) goes the other way: from what you want to place to the
piece for it.

### Write a piece

Inside the kit, `TokenStyle` in [style.rs](../crates/vrx-ui/src/style.rs) turns values into styling:
`.pad(CARD_PADDING)`, `.spaced(ITEM_GAP)`, `.corner(Radius::Row)`, `.text_role(TextRole::Body)`,
`.ink(Ink::Muted, ui)`, `.chip_tone(ACCESS_PUBLIC, ui)`. Pages cannot use it.

- `.pane` makes a piece glass. It goes before the first child, because the light and the shadow lie
  under what is in the piece.
- `holds_glass` goes around a pane that holds other pieces. Without it, they blur once more, which
  looks the same and costs more.
- `pressable` makes something a button: its name and role for screen readers, the ring, and a stop
  for Tab. `turned_off` is for one that does nothing now. `says_state` tells whether it is on, and
  goes before `pressable`.
- `said` makes words that a screen reader finds. Use it for all words in a piece, `heading` for a
  title, and `live` for what it says by itself. A piece with a name has all of its words in there,
  so they are not heard twice.
- `written` puts words into a box, for a piece that has them in its name. `said` does the same.
  GPUI alone can draw them on one line where they need two.
- `one_thing` gives several words one name, for a piece that nobody can press.
- Words that a piece says by itself are in [labels.rs](../crates/vrx-ui/src/labels.rs). All others
  come from the page.

## Build a page

This is the function `page` in [favorites.rs](../crates/vrx-gallery/src/favorites.rs), the example
to copy. VRX has no such page. `WORLDS`, above it in that file, holds five names and groups. It works
for any platform that supports it, and names none:

```rust
pub fn page(ui: &Ui) -> Page {
    let page = vrx_ui::kit::page("Favorites");
    let with_favorites = |platform: &Platform| platform.supports(Feature::Favorites);
    let Some(platform) = ui.platforms.iter().find(with_favorites) else {
        return page.child(glass_panel().child(note("No platform you use has favorites.")));
    };
    let worlds = WORLDS.map(|(name, group)| picture_card(name, group).platform(platform));
    page.child(
        glass_panel()
            .child(group("Worlds").child(card_grid().children(worlds)))
            .child(
                group("New").child(
                    platform_row(platform)
                        .child(title_and_detail(
                            "Harbor at Night",
                            "You were there with Sample Friend",
                        ))
                        .child(button("keep", "Keep"))
                        .child(button("let-go", "Let go").kind(ButtonKind::Danger)),
                ),
            ),
    )
}
```

From the outside in: a page, a panel, sections, then a grid or list, then cards or rows, then words,
pills and buttons. There is no size, gap or color in it, so it follows every change to `tokens.rs`.

- A real page begins with `page_with_top` in
  [pages/mod.rs](../crates/vrx-app/src/pages/mod.rs). It brings the title, the platform filter and
  the number of friends.
- Say what is there while something loads, when there is nothing, and when it failed.
- When a piece is missing, add it to the kit, the gallery and the table in `kit/mod.rs`.
- When a value is missing, look for one that means the same. Then add it to `tokens.rs`, with a
  comment that anybody understands, and to this document.

The steps, with every file that a page needs, are in
[Development](DEVELOPMENT.md#add-a-page).

## Accessibility

### Contrast

Words need at least 4.5 to 1 against what is behind them, as WCAG AA asks. `readable.rs` works that
out for both themes: titles, quieter words, hints in fields, warnings, and every colored word on its
chip. A platform's name counts wherever it is in its color: in the filter, on the tab of a row,
beside the number of players. It tries them on panels, cards, rows, the sidebar and popups, without
a glow and under each platform's **Vivid** one, with every **Glass frost**. The star beside a name
needs 3 to 1, as a sign.

It leaves these out. Look at them yourself when you change the glass, the glow or a color:

- The word on the tab of a linked person. In light it has about 3.5.
- The shine on a platform's tab. It ends in the middle, and the word reaches into it.
- Words on pictures, and what cannot be pressed now
- Everything over a picture of the user's own. **Picture fade** is there for that.

### Keyboard

Everything that can be pressed can be reached with Tab, and what has the keyboard gets a ring. The
ring stays away while somebody uses the mouse.

| Keys | Do |
| --- | --- |
| Tab, Shift+Tab | Go to the next thing or the one before, and scroll it into sight |
| Enter, Space | Press it |
| Up, Down | Go through a long list or a menu, or scroll |
| Right, Left | Go into the menu beside an item, and back |
| Any arrow | Goes through one choice of a few |
| Page Up, Page Down, Home, End | Scroll. So does Space while the keyboard is on no button. |
| / | Goes to the search on **Friends** |
| Escape | Puts back what is being dragged, closes what is open, or ends moving things around. A profile with unsaved changes stays open. |

Whatever can be dragged can be done with keys. Up and Down move a page or card, Left and Right
change a card's width, and Up, Down, Enter and Space work the bar of a sheet. A dialog keeps Tab
inside. When a dialog, drawer or sheet closes, the keyboard goes back to where it was. A button that
turns itself off keeps it, so nobody has to start again.

What the keyboard is on can go away: an invite that is hidden, a friend who goes offline, a form
after signing in. The keyboard then goes to what is nearest in the same place, such as the next
invite. On another page it goes to the first thing there. In the setup it goes to the title of the
step, which has no ring, because nothing there can be pressed.

- It never goes to a button that tells somebody something, or the same key twice would answer two
  people. After **Accept** it goes to **Hide**. A page says so with `only_by_choice` on a `button`.
- After a press with the pointer it goes to the page, details or question as a whole, because no
  ring shows where it is. Space scrolls then, and Tab goes to the first thing in there.

### Screen readers

- Every piece says what it is, its name, and whether it is on. All other words can be heard, too,
  and titles are headings.
- Rows and cards are one thing to hear, with everything that is on them. A friend's row has the
  name, status, their own words, favorite, platform, place, and who may join.
- Buttons that are there more than once say what they are for, after the word on them: **Accept**
  with the sender, **Sign out** with the platform. A page does that with `named` and `spoken`.
- A question says its words when it opens, but not what is in a `popup_list` or `popup_page`: a
  license would be read from beginning to end. Those are found one by one.
- Until a question is answered, nothing behind it is there. Details lie under every question, also
  those that an alert opens while it waits.
- What happens is said by itself: messages, warnings, an error when signing in, a search without a
  result, a number that was changed. What was there when a page opened is not. A page asks for it
  with `spoken` on a `note`; `toast`, `warning` and `empty_state` do it already.
- A screen reader can press everything, also what is out of sight.
- A round button and a cut name have a tip with all of the words. In a person's details, a name has
  two lines before it is cut.
- The tests in [pressing.rs](../crates/vrx-app/tests/pressing.rs) find things by the names that a
  screen reader says. A button without one cannot be tested.

### Reduced motion

**Settings** → **Appearance** → **Motion** is **System**, **Full** or **Reduced**. With **Reduced**,
things appear without sliding, and what is loading does not pulse. **System** asks the computer when
the window opens or comes to the front: macOS, Windows, and GNOME's setting on Linux. Without an answer, VRX moves.

## Words

Every word on screen is there in English and Japanese, side by side, and leaving one out does not
compile:

```rust
const REFRESH: Words = words("Refresh", "更新");
```

`ui.say(REFRESH)` picks the language. `fill` puts a number or a name where the words have `{}`. In
which file words belong is in [Development](DEVELOPMENT.md#add-or-change-words).

- Say what something does, in few plain words.
- One thing and several are two texts: "friend" and "friends".
- English has curly apostrophes (’) and one sign for "and so on" (…).
- Name platforms, never the companies behind them.
- What a platform calls its own stays as it is in Japanese: Join Me, Ask Me, trust ranks. What
  everybody understands is translated: Do Not Disturb is 取り込み中.
- A language is written in itself: English, 日本語.
- **Instance labels** decides whose words instance pills use: one platform's for all, or
  **Per platform**. The color never follows it.
- Times and days follow the language: "Dec 23, 5:14 AM", "3月8日 21:05". Numbers have commas in
  both: "1,876".
- A name that somebody gave stays as it is. When there is no room it ends in "…", and the tip has
  all of it.
