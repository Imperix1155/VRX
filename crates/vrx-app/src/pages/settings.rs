//! The Settings page. A platform that is off shows here, under Accounts, and
//! nowhere else. That tab is in `accounts.rs`.

use std::collections::BTreeMap;

use gpui::{
    App, AppContext, Context, Entity, IntoElement, ParentElement, Render, Subscription, Window,
};
use vrx_core::{Feature, Person, Platform};
use vrx_ui::{
    Ui,
    kit::*,
    labels::{AccessWords, Language, OFF, ON, Words, fill, words},
    tokens::{FROST_DEFAULT, FROST_LEAST, FROST_MOST, Fade, Glow},
};

use super::{
    about::AboutTab, accounts::AccountsTab, activity::how_long, page_with_top, sources::before_link,
};
use crate::{
    alerts::{self, AlertKind, WhoAlerts},
    arrange::{compact_switch, reorder_button},
    asks::Answer,
    background::{Background, Flaw, Unfit},
    data::Key,
    headset::StaysFor,
    people::person_avatar,
    play::OpenGame,
    popups::KEEP_TITLE,
    settings::{
        DashboardSection, FriendOpens, HOT_FEWEST, HOT_MOST, JoinIn, Motion, Quiet, Settings,
        Theme, WithComputer,
    },
    start,
    store::{Details, PageId, SettingsTab, Store},
    words::{COMMA, DESKTOP, QUIET, QUIET_LENGTHS, VR, WEARING_NOW, page_name, quiet_for},
};

const TABS: Words = words("Settings category", "設定カテゴリ");
const STANDARD: Words = words("Standard", "標準");
const SYSTEM: Words = words("System", "システム");

pub(super) const THEME: Words = words("Theme", "テーマ");
const THEME_DETAIL: Words = words(
    "Choose how VRX looks on this device.",
    "このデバイスでのVRXの表示方法を選択します。",
);
const THEMES: [(Theme, Words); 3] = [
    (Theme::Dark, words("Dark", "ダーク")),
    (Theme::System, SYSTEM),
    (Theme::Light, words("Light", "ライト")),
];
const GLOW: Words = words("Background glow", "背景のグロー");
const GLOW_DETAIL: Words = words(
    "How strong the background aurora appears.",
    "背景のオーロラの強さを選択します。",
);
pub(super) const GLOWS: [(Glow, Words); 4] = [
    (Glow::Off, OFF),
    (Glow::Muted, words("Muted", "控えめ")),
    (Glow::Standard, STANDARD),
    (Glow::Vivid, words("Vivid", "鮮やか")),
];
const BACKGROUND: Words = words("Background picture", "背景画像");
const BACKGROUND_DETAIL: Words = words(
    "Show your own picture behind VRX.",
    "VRXの背景に好きな画像を表示します。",
);
const CHOOSE: Words = words("Choose picture", "画像を選択");
const CHANGE: Words = words("Change picture", "画像を変更");
const REMOVE: Words = words("Remove", "削除");
const FADE: Words = words("Picture fade", "画像の薄さ");
const FADE_DETAIL: Words = words(
    "Fades the picture so text stays easy to read.",
    "文字が読みやすいように画像を薄くします。",
);
const FADES: [(Fade, Words); 3] = [
    (Fade::Low, words("Low", "弱め")),
    (Fade::Medium, words("Medium", "標準")),
    (Fade::High, words("High", "強め")),
];
const FROST: Words = words("Glass frost", "ガラスの曇り");
const FROST_DETAIL: Words = words(
    "How much the glass blurs what is behind it.",
    "ガラスの向こうをどれだけぼかすかを選択します。",
);
const FROSTS: [(u8, Words); 3] = [
    (FROST_LEAST, words("Less", "弱め")),
    (FROST_DEFAULT, STANDARD),
    (FROST_MOST, words("More", "強め")),
];
const MOTION: Words = words("Motion", "動き");
const MOTION_DETAIL: Words = words(
    "Reduced makes things appear without sliding.",
    "「控えめ」にすると、スライドせずに表示されます。",
);
const MOTIONS: [(Motion, Words); 3] = [
    (Motion::System, SYSTEM),
    (Motion::Full, words("Full", "すべて")),
    (Motion::Reduced, words("Reduced", "控えめ")),
];
const LANGUAGE: Words = words("Language", "言語");
/// Each in its own language, so whoever needs it can find it.
const LANGUAGES: [(Language, &str); 2] = [
    (Language::English, "English"),
    (Language::Japanese, "日本語"),
];
const LABELS: Words = words("Instance labels", "インスタンスラベル");
const LABELS_DETAIL: Words = words(
    "Which words the instance labels use.",
    "インスタンスラベルに使う言葉。",
);
pub(super) const PER_PLATFORM: Words = words("Per platform", "プラットフォーム別");
const PAGES: Words = words("Sidebar pages", "サイドバーのページ");
const PAGES_DETAIL: Words = words(
    "Turn off pages you don’t use.",
    "使わないページはオフにできます。",
);
const KEEP_DETAIL: Words = words(
    "VRX goes on saving activity while its page is off. “Until VRX closes” saves nothing.",
    "ページをオフにしてもアクティビティは保存され続けます。「VRXを閉じるまで」では保存されません。",
);

const QUICK_REORDER: Words = words("Quick reorder", "クイック並べ替え");
const QUICK_REORDER_DETAIL: Words = words(
    "Right-click the sidebar or the Dashboard, pick Reorder, then drag things into place. On a \
     section you can set its width, too.",
    "サイドバーかダッシュボードを右クリックして「並べ替え」を選び、ドラッグで好きな位置に動かせます。\
     セクションの上では幅も選べます。",
);
const QUIET_BUTTON: Words = words("Do not disturb button", "取り込み中ボタン");
const QUIET_BUTTON_DETAIL: Words = words(
    "Show it in the sidebar. Hiding it leaves Do not disturb as it is, and it stays in \
     Settings → Notifications.",
    "サイドバーに表示します。隠しても取り込み中の状態はそのままで、設定の通知から使えます。",
);

const PLAYERS: Words = words("Player counts", "プレイヤー数");
const PLAYERS_DETAIL: Words = words(
    "How many people are playing each platform, under your friend count.",
    "各プラットフォームのプレイ人数を上部に表示します。",
);
const SECTIONS: Words = words("Sections", "セクション");
const SECTIONS_DETAIL: Words = words(
    "Compact uses the short cards. Hiding a section keeps its page.",
    "コンパクトは短いカードです。隠してもページは残ります。",
);
const HIDE_EMPTY: Words = words("Hide empty sections", "空のセクションを隠す");
const HIDE_EMPTY_DETAIL: Words = words(
    "Sections with nothing to show make room for the others.",
    "表示する内容がないセクションは隠れ、ほかのセクションが広がります。",
);
const HOT: Words = words("Hot instance threshold", "ホットインスタンスのしきい値");
const HOT_DETAIL: Words = words(
    "Minimum friends in one instance to count as hot, for alerts too.",
    "ホットと見なす最少フレンド数です。通知にも使われます。",
);

const ALLOW: Words = words("Allow joining friends", "フレンドへの参加を許可");
const ALLOW_DETAIL: Words = words(
    "Let VRX start the game for a Join. Off blocks every Join.",
    "参加時にVRXがゲームを起動します。オフですべての参加を止めます。",
);
const CONFIRM: Words = words("Confirm before joining", "参加前に確認");
const CONFIRM_DETAIL: Words = words(
    "Ask before VRX launches you into a friend’s instance.",
    "フレンドのインスタンスへの参加を開始する前に確認します。",
);
const JOIN_IN: Words = words("Join in", "参加モード");
const JOIN_IN_DETAIL: Words = words("How {} starts.", "{}の起動モード。");
const ASK: Words = words("Always ask", "毎回確認");

const WITH_COMPUTER: Words = words("Start with your computer", "PCの起動時に開く");
const WITH_COMPUTER_DETAIL: Words = words(
    "Opens VRX when you sign in to this computer.",
    "このPCにサインインするとVRXが開きます。",
);
const IN_TRAY: Words = words("In the tray", "トレイで起動");
const START_REFUSED: Words = words(
    "Your computer didn’t accept this. Try it again.",
    "PCに登録できませんでした。再度お試しください。",
);
const START_TURNED_OFF: Words = words(
    "This is turned off in your computer’s own settings.",
    "PCの設定でオフになっています。",
);
const CANNOT_START: Words = words(
    "This copy of VRX can’t start with your computer.",
    "このVRXはPCの起動時に開けません。",
);

const OPENS: Words = words("Friend details open from", "フレンド詳細の開き方");
const OPENS_DETAIL: Words = words(
    "What you click to open a friend’s details.",
    "フレンド詳細を開くときにクリックする場所です。",
);
const RE_SYNC: Words = words(
    "Friends background re-sync",
    "フレンドのバックグラウンド再同期",
);
const RE_SYNC_DETAIL: Words = words(
    "Friends are live. This reads the whole list again, in case VRX missed something.",
    "フレンドは常に最新です。取りこぼしに備えて、リスト全体を読み直します。",
);
const RE_SYNCS: [(bool, Words); 2] = [
    (true, words("Every hour", "1時間ごと")),
    (false, words("Manual only", "手動のみ")),
];
const GAME_FAVORITES: Words = words("Use my game favorites", "ゲームのお気に入りを使う");
const GAME_FAVORITES_DETAIL: Words = words(
    "The star also uses your game accounts’ favorites. Off keeps stars in VRX.",
    "星でゲームのお気に入りグループも使います。オフで VRX のみ。",
);
const ACCOUNT_NOTES: Words = words("Save notes to my accounts", "メモをアカウントにも保存");
const ACCOUNT_NOTES_DETAIL: Words = words(
    "Notes also go to your game accounts. Off keeps them on this PC.",
    "メモをゲームのアカウントにも保存。オフでこの PC のみ。",
);
const OPENERS: [(FriendOpens, Words); 2] = [
    (FriendOpens::Card, words("Whole card", "カード全体")),
    (FriendOpens::Avatar, words("Avatar only", "アバターのみ")),
];

const OPEN_GAME: Words = words("When the game is already open", "ゲームが起動中のとき");
const OPEN_GAME_DETAIL: Words = words(
    "Join goes into the game you have open. Send invite is {} only.",
    "起動中のゲームで参加。招待は{}のみ。",
);

const QUIET_DETAIL: Words = words(
    "Mute alerts, except from friends you let through.",
    "通知を止めます。取り込み中でも通知するフレンドは除きます。",
);
const WITH_GAME: Words = words("End when a game starts", "ゲームの起動で解除");
const WITH_GAME_DETAIL: Words = words(
    "Turn this off when a game starts on this computer.",
    "このパソコンでゲームが起動したら、取り込み中を解除します。",
);
const WITH_STATUS: Words = words("Follow my status", "自分のステータスに合わせる");
const WITH_STATUS_DETAIL: Words = words(
    "Also mute while your {} status is Ask Me or Do Not Disturb. VRX does not change your status.",
    "{} のステータスが「Ask Me」または「取り込み中」（Do Not Disturb）のあいだも通知を止めます。\
     VRX はステータスを変更しません。",
);
const WHO: Words = words("Who alerts you", "通知の対象");
const WHO_DETAIL: Words = words(
    "Everyone, or only friends you pick. Hot instance alerts don’t change.",
    "全員、または選んだフレンドだけ。ホットインスタンスの通知は変わりません。",
);
const WHO_CHOICES: [(WhoAlerts, Words); 2] = [
    (WhoAlerts::Everyone, words("Everyone", "全員")),
    (WhoAlerts::Picked, words("Picked friends", "選んだフレンド")),
];
const PICK_ONE: Words = words(
    "Pick a friend with the bell in their details.",
    "フレンドの詳細にあるベルで選べます。",
);
const PICKED_LATER: Words = words(
    "The friends you picked show here once your friends list loads.",
    "選んだフレンドは、フレンドリストの読み込み後にここに表示されます。",
);
const TEST: Words = words("Try it", "通知のテスト");
const TEST_DETAIL: Words = words(
    "Shows one alert right now, also while alerts are muted.",
    "いますぐ通知を1つ表示します。取り込み中でも表示されます。",
);
const SHOW_ONE: Words = words("Show an alert", "通知を表示");
const IN_VR: Words = words("Alerts in VR", "VRでの通知");
const IN_VR_DETAIL: Words = words(
    "Also show the alerts above in your headset with XSOverlay.",
    "上の通知をXSOverlayでヘッドセットにも表示します。",
);
const IN_VR_FOR: Words = words("Time on screen", "表示時間");
const IN_VR_FOR_DETAIL: Words = words(
    "How long each one stays in view.",
    "1件ごとの表示時間です。",
);
const STAYS_FOR: [(StaysFor, Words); 3] = [
    (StaysFor::Short, words("Short", "短い")),
    (StaysFor::Medium, words("Medium", "普通")),
    (StaysFor::Long, words("Long", "長い")),
];
const TEST_IN_VR_DETAIL: Words = words(
    "Shows one alert in your headset right now.",
    "いますぐヘッドセットに通知を1つ表示します。",
);
const SEND_ONE: Words = words("Send a test", "テスト送信");

impl SettingsTab {
    const ALL: [Self; 6] = [
        Self::Appearance,
        Self::Dashboard,
        Self::Behavior,
        Self::Notifications,
        Self::Accounts,
        Self::About,
    ];

    const fn label(self) -> Words {
        match self {
            Self::Appearance => words("Appearance", "外観"),
            Self::Dashboard => page_name(PageId::Dashboard),
            Self::Behavior => words("Behavior", "動作"),
            Self::Notifications => words("Notifications", "通知"),
            Self::Accounts => words("Accounts", "アカウント"),
            Self::About => words("About", "情報"),
        }
    }
}

impl DashboardSection {
    pub const fn label(self) -> Words {
        match self {
            Self::Numbers => words("Numbers", "数字"),
            Self::Launch => words("Quick launch", "クイック起動"),
            Self::Wearing => WEARING_NOW,
            Self::Invites => words("Latest invites", "最新の招待"),
            Self::Popular => words("Popular now", "いま人気"),
            Self::Hot => page_name(PageId::Hot),
        }
    }
}

impl Unfit {
    const fn says(self) -> Words {
        match self {
            Self::OtherFile => words(
                "Pick a PNG, JPEG or WebP picture.",
                "PNG、JPEG、WebPの画像を選んでください。",
            ),
            Self::TooLarge => words(
                "That picture is too big. Try a smaller one.",
                "画像が大きすぎます。小さい画像を選んでください。",
            ),
            Self::TooSmall => words(
                "That picture is too small to fill the window. Pick one at least 640 × 360 pixels.",
                "画像が小さすぎてウィンドウを埋められません。640 × 360 ピクセル以上の画像を選んでください。",
            ),
            Self::TooTall => words(
                "That picture is too tall. Only a thin strip of it would show. Pick a wide or square picture.",
                "画像が縦に長すぎます。細い帯の部分しか表示されません。横長か正方形の画像を選んでください。",
            ),
            Self::TooWide => words(
                "That picture is too wide. Only a small middle part would show. Pick a less stretched picture.",
                "画像が横に長すぎます。中央の一部しか表示されません。もう少し横幅の短い画像を選んでください。",
            ),
            Self::Unreadable => words(
                "VRX couldn’t open that picture.",
                "この画像を開けませんでした。",
            ),
            Self::Damaged => words(
                "VRX couldn’t open your background picture anymore. Choose it again, or remove it.",
                "設定した背景画像を開けなくなりました。もう一度選ぶか、削除してください。",
            ),
            Self::NotSaved => words(
                "VRX couldn’t save the picture. Try again.",
                "画像を保存できませんでした。もう一度お試しください。",
            ),
            Self::NotRemoved => words(
                "VRX couldn’t remove the picture. Try again.",
                "画像を削除できませんでした。もう一度お試しください。",
            ),
        }
    }
}

impl Flaw {
    const fn says(self) -> Words {
        match self {
            Self::Tall => words(
                "Tall pictures get cropped, so only the middle shows. Wide pictures work best.",
                "縦長の画像は切り取られ、中央だけが表示されます。横長の画像がおすすめです。",
            ),
            Self::Wide => words(
                "Very wide pictures get cropped, so only the middle shows on most screens.",
                "横に長い画像は切り取られ、多くの画面では中央だけが表示されます。",
            ),
            Self::Small => words(
                "Small picture: it may look blurry on big screens.",
                "画像が小さいため、大きな画面ではぼやけて見えることがあります。",
            ),
        }
    }
}

impl AlertKind {
    const fn label(self) -> Words {
        match self {
            Self::Online => words("Friend comes online", "フレンドがオンラインになったとき"),
            Self::World => words("Friend joins a world", "フレンドがワールドに参加したとき"),
            Self::Offline => words("Friend goes offline", "フレンドがオフラインになったとき"),
            Self::Hot => words("Hot instance", "ホットインスタンス"),
            Self::Invite => words("Invite received", "招待が届いたとき"),
            Self::FriendRequest => {
                words("Friend request received", "フレンドリクエストが届いたとき")
            }
        }
    }

    const fn detail(self) -> Words {
        match self {
            Self::Online => words(
                "Alert when an offline friend comes online.",
                "オフラインのフレンドがオンラインになったときに通知します。",
            ),
            Self::World => words(
                "Alert when a friend enters a different world or instance.",
                "フレンドが別のワールドまたはインスタンスに入ったときに通知します。",
            ),
            Self::Offline => words(
                "Alert when an online friend goes offline.",
                "オンラインのフレンドがオフラインになったときに通知します。",
            ),
            Self::Hot => words(
                "Alert when enough friends gather in the same instance.",
                "同じインスタンスに十分な数のフレンドが集まったときに通知します。",
            ),
            Self::Invite => words(
                "Alert when someone invites you or asks for an invite.",
                "招待や招待リクエストが届いたときに通知します。",
            ),
            Self::FriendRequest => words(
                "Alert when someone sends you a friend request.",
                "フレンドリクエストが届いたときに通知します。",
            ),
        }
    }
}

impl OpenGame {
    const fn label(self) -> Words {
        match self {
            Self::Goes => words("Go there", "移動する"),
            Self::GetsInvite => words("Send invite", "招待を送る"),
            Self::Ignored => OFF,
        }
    }
}

pub struct SettingsPage {
    /// Only while it is open, so a password that was typed does not stay.
    accounts: Option<Entity<AccountsTab>>,
    /// The same, so that nothing is measured for nobody.
    about: Option<Entity<AboutTab>>,
    /// Whether the computer opens VRX, so that not every drawing asks for it. It can only
    /// change here, or while another window is in front.
    starts_vrx: Option<Starts>,
    _watching: Subscription,
}

/// What the computer said about that. `None` when this VRX cannot open with it.
#[derive(Clone, Copy)]
struct Starts(Option<bool>);

/// A setting that is one of a few choices.
fn pick<T: Copy + PartialEq + 'static>(
    id: &'static str,
    title: Words,
    detail: Words,
    choices: &[(T, Words)],
    chosen: T,
    ui: &Ui,
    change: fn(&mut Settings, T),
) -> Surface {
    let choices = pick_one(id, title, choices, chosen, ui, change);
    card(title, detail, choices, ui)
}

/// The choices alone.
pub(super) fn pick_one<T: Copy + PartialEq + 'static>(
    id: &'static str,
    title: Words,
    choices: &[(T, Words)],
    chosen: T,
    ui: &Ui,
    change: fn(&mut Settings, T),
) -> Segmented {
    let choices = choices
        .iter()
        .map(|(value, words)| (*value, ui.say(*words)));
    let choices = segmented(id, choices, &chosen, move |value: &T, _, cx| {
        let value = *value;
        Store::change_settings(cx, |settings| change(settings, value));
    });
    choices.label(ui.say(title))
}

fn card(title: Words, detail: Words, control: impl IntoElement, ui: &Ui) -> Surface {
    glass_card().child(setting(ui.say(title), ui.say(detail)).child(control))
}

/// On or Off for one setting.
pub(super) fn switch(
    id: String,
    label: Words,
    on: bool,
    ui: &Ui,
    change: impl Fn(&mut Settings, bool) + 'static,
) -> Segmented {
    let switch = on_off(id, on, ui, move |on, _, cx| {
        let on = *on;
        Store::change_settings(cx, |settings| change(settings, on));
    });
    switch.label(ui.say(label))
}

/// Puts `value` in when it should be hidden and takes it out otherwise.
pub(super) fn hide<T: Ord>(hidden: &mut std::collections::BTreeSet<T>, value: T, hide: bool) {
    if hide {
        hidden.insert(value);
    } else {
        hidden.remove(&value);
    }
}

/// The user's own picture, and how much it fades once there is one.
pub(super) fn background(ui: &Ui, store: &Store) -> Surface {
    let background = &store.background;
    let picture = ui.background.clone();
    let has_one = picture.is_some();
    let choose = ui.say(if has_one { CHANGE } else { CHOOSE });
    let choose = button("choose background", choose)
        .off(background.is_busy())
        .on_press(|_, _, cx| Background::choose(cx));
    let remove = button("remove background", ui.say(REMOVE)).off(background.is_busy());
    // One that nobody can see takes up room all the same.
    let has_file = has_one || background.unfit == Some(Unfit::Damaged);
    let remove = has_file.then(|| remove.on_press(|_, _, cx| Background::remove(cx)));
    let says = background.unfit.map(Unfit::says);
    let says = says.or(background.flaw.map(Flaw::says));
    let fades = FADES.map(|(fade, words)| (fade, ui.say(words)));
    let fades = segmented("fade", fades, &store.settings.fade, |fade, _, cx| {
        let fade = *fade;
        Store::change_settings(cx, |settings| settings.fade = fade);
    });
    let fade = has_one
        .then(|| setting(ui.say(FADE), ui.say(FADE_DETAIL)).child(fades.label(ui.say(FADE))));
    glass_card()
        .child(
            setting(ui.say(BACKGROUND), ui.say(BACKGROUND_DETAIL))
                .children(picture.map(thumb))
                .child(choose)
                .children(remove),
        )
        .children(says.map(|says| warning(ui.say(says))))
        .children(fade)
}

pub(super) fn glow(ui: &Ui, settings: &Settings) -> Surface {
    let change = |settings: &mut Settings, glow| settings.glow = glow;
    pick("glow", GLOW, GLOW_DETAIL, &GLOWS, settings.glow, ui, change)
}

pub(super) fn languages(ui: &Ui, settings: &Settings) -> Segmented {
    let chosen = &settings.language;
    let languages = segmented("language", LANGUAGES, chosen, |language, _, cx| {
        let language = *language;
        Store::change_settings(cx, |settings| settings.language = language);
    });
    languages.label(ui.say(LANGUAGE))
}

fn appearance(ui: &Ui, store: &Store) -> Vec<Surface> {
    let settings = &store.settings;
    let theme = pick(
        "theme",
        THEME,
        THEME_DETAIL,
        &THEMES,
        settings.theme,
        ui,
        |settings, theme| settings.theme = theme,
    );
    let frost = pick(
        "frost",
        FROST,
        FROST_DETAIL,
        &FROSTS,
        settings.frost,
        ui,
        |settings, frost| settings.frost = frost,
    );
    let motion = pick(
        "motion",
        MOTION,
        MOTION_DETAIL,
        &MOTIONS,
        settings.motion,
        ui,
        |settings, motion| settings.motion = motion,
    );
    let language = setting(ui.say(LANGUAGE), "").child(languages(ui, settings));
    let mut cards = vec![
        theme,
        glow(ui, settings),
        background(ui, store),
        frost,
        motion,
        glass_card().child(language),
    ];
    // With one platform on there is only one set of words.
    if !ui.platforms.is_mono() {
        cards.push(labels_card(ui));
    }
    cards.push(sidebar_pages(ui, store));
    cards
}

/// The first platform's words, each platform's own, then the other platforms'.
pub(super) fn labels_card(ui: &Ui) -> Surface {
    let mut choices: Vec<(AccessWords, &str)> = ui
        .platforms
        .iter()
        .map(|platform| (AccessWords::Of(platform), platform.info().name))
        .collect();
    choices.insert(1, (AccessWords::PerPlatform, ui.say(PER_PLATFORM)));
    let choices = segmented("labels", choices, &ui.access_words, |chosen, _, cx| {
        let chosen = *chosen;
        Store::change_settings(cx, |settings| settings.access_words = chosen);
    });
    card(LABELS, LABELS_DETAIL, choices.label(ui.say(LABELS)), ui)
}

fn sidebar_pages(ui: &Ui, store: &Store) -> Surface {
    let settings = &store.settings;
    let pages = settings.pages.iter().copied();
    let pages: Vec<PageId> = pages.filter(|page| page.can_be_hidden()).collect();
    let one = |page: &PageId| {
        let (page, name) = (*page, page_name(*page));
        let shown = !settings.hidden_pages.contains(&page);
        let id = format!("page {page:?}");
        let switch = switch(id, name, shown, ui, move |settings, on| {
            hide(&mut settings.hidden_pages, page, !on);
        });
        setting(ui.say(name), "").child(switch).into_any_element()
    };
    let rows = pages.chunks(2).map(|pair| {
        // An odd one out keeps its half of the row.
        let empty = (pair.len() == 1).then(|| stack().into_any_element());
        columns().children(pair.iter().map(one)).children(empty)
    });
    let quick = switch(
        "quick reorder".into(),
        QUICK_REORDER,
        settings.quick_reorder,
        ui,
        |settings, on| settings.quick_reorder = on,
    );
    let button = switch(
        "quiet button".into(),
        QUIET_BUTTON,
        settings.quiet_button,
        ui,
        |settings, on| settings.quiet_button = on,
    );
    glass_card()
        .child(setting(ui.say(PAGES), ui.say(PAGES_DETAIL)).child(reorder_button(ui)))
        .children(rows)
        .child(setting(ui.say(KEEP_TITLE), ui.say(KEEP_DETAIL)).child(how_long(ui, store)))
        .child(line())
        .child(setting(ui.say(QUICK_REORDER), ui.say(QUICK_REORDER_DETAIL)).child(quick))
        .child(setting(ui.say(QUIET_BUTTON), ui.say(QUIET_BUTTON_DETAIL)).child(button))
}

fn dashboard(ui: &Ui, store: &Store) -> Vec<Surface> {
    let settings = &store.settings;
    let players = switch(
        "players".into(),
        PLAYERS,
        settings.show_players,
        ui,
        |settings, on| settings.show_players = on,
    );
    let sections = settings.dashboard.iter().map(|block| block.section);
    let sections = sections.filter(|section| section.can_be_hidden());
    let sections = sections.map(|section| {
        let shown = !settings.hidden_sections.contains(&section);
        let id = format!("section {section:?}");
        let switch = switch(id, section.label(), shown, ui, move |settings, on| {
            hide(&mut settings.hidden_sections, section, !on);
        });
        let compact = section.can_be_compact();
        let compact = compact.then(|| compact_switch(section, ui, store));
        let name = ui.say(section.label());
        setting(name, "").children(compact).child(switch)
    });
    let hot = stepper(
        "hot",
        ui.say(HOT),
        settings.hot_least,
        (HOT_FEWEST, HOT_MOST),
        |least, _, cx| {
            Store::change_settings(cx, |settings| settings.hot_least = least);
        },
    );
    let empty = switch(
        "empty".into(),
        HIDE_EMPTY,
        settings.hides_empty,
        ui,
        |settings, on| settings.hides_empty = on,
    );
    vec![
        card(PLAYERS, PLAYERS_DETAIL, players, ui),
        card(HIDE_EMPTY, HIDE_EMPTY_DETAIL, empty, ui),
        glass_card()
            .child(setting(ui.say(SECTIONS), ui.say(SECTIONS_DETAIL)).child(reorder_button(ui)))
            .child(line())
            .children(sections),
        card(HOT, HOT_DETAIL, hot, ui),
    ]
}

/// Whether VRX opens with the computer. The computer itself may see it otherwise.
fn with_computer(
    ui: &Ui,
    store: &Store,
    Starts(is_on): Starts,
    choose: impl Fn(&WithComputer, &mut Window, &mut App) + 'static,
) -> Surface {
    let card = glass_card();
    let how = store.settings.with_computer;
    let title = setting(ui.say(WITH_COMPUTER), ui.say(WITH_COMPUTER_DETAIL));
    let Some(is_on) = is_on else {
        return card.child(title).child(note(ui.say(CANNOT_START)));
    };
    let in_tray = (start::has_icon(store) || how == WithComputer::OpensInTray)
        .then(|| (WithComputer::OpensInTray, ui.say(IN_TRAY)));
    let choices = [
        (WithComputer::Nothing, ui.say(OFF)),
        (WithComputer::Opens, ui.say(ON)),
    ];
    let choices = choices.into_iter().chain(in_tray);
    let choices = segmented("with computer", choices, &how, choose);
    let says = if store.start_refused {
        Some(START_REFUSED)
    } else {
        (how != WithComputer::Nothing && !is_on).then_some(START_TURNED_OFF)
    };
    card.child(title.child(choices.label(ui.say(WITH_COMPUTER))))
        .children(says.map(|says| warning(ui.say(says))))
}

fn behavior(ui: &Ui, store: &Store) -> Vec<Surface> {
    let settings = &store.settings;
    let allow = switch(
        "allow".into(),
        ALLOW,
        settings.allow_joining,
        ui,
        |settings, on| settings.allow_joining = on,
    );
    let confirm = switch(
        "confirm".into(),
        CONFIRM,
        settings.ask_before_joining,
        ui,
        |settings, on| settings.ask_before_joining = on,
    );
    let opens = pick(
        "opens",
        OPENS,
        OPENS_DETAIL,
        &OPENERS,
        settings.friend_opens,
        ui,
        |settings, opens| settings.friend_opens = opens,
    );
    let re_sync = pick(
        "re-sync",
        RE_SYNC,
        RE_SYNC_DETAIL,
        &RE_SYNCS,
        settings.reads_friends,
        ui,
        |settings, reads| settings.reads_friends = reads,
    );
    let game_favorites = switch(
        "game-favorites".into(),
        GAME_FAVORITES,
        settings.game_favorites,
        ui,
        |settings, on| settings.game_favorites = on,
    );
    let account_notes = switch(
        "account-notes".into(),
        ACCOUNT_NOTES,
        settings.account_notes,
        ui,
        |settings, on| settings.account_notes = on,
    );
    let on_accounts = glass_card()
        .child(setting(ui.say(ACCOUNT_NOTES), ui.say(ACCOUNT_NOTES_DETAIL)).child(account_notes))
        .child(line())
        .child(
            setting(ui.say(GAME_FAVORITES), ui.say(GAME_FAVORITES_DETAIL)).child(game_favorites),
        );
    let mut cards = vec![
        opens,
        re_sync,
        on_accounts,
        card(ALLOW, ALLOW_DETAIL, allow, ui),
        card(CONFIRM, CONFIRM_DETAIL, confirm, ui),
    ];
    let choosers = ui.platforms.iter();
    let choosers = choosers.filter(|platform| platform.supports(Feature::LaunchMode));
    let names: Vec<&str> = choosers.map(|platform| platform.info().name).collect();
    if !names.is_empty() {
        let modes = [
            (JoinIn::Ask, ui.say(ASK)),
            (JoinIn::Vr, ui.say(VR)),
            (JoinIn::Desktop, ui.say(DESKTOP)),
        ];
        let modes = segmented("mode", modes, &settings.join_in, |mode, _, cx| {
            let mode = *mode;
            Store::change_settings(cx, |settings| settings.join_in = mode);
        });
        let detail = fill(ui.say(JOIN_IN_DETAIL), names.join(ui.say(COMMA)));
        let modes = modes.label(ui.say(JOIN_IN));
        cards.push(glass_card().child(setting(ui.say(JOIN_IN), detail).child(modes)));
    }
    // Only a game that VRX can reach while it is open can be sent anywhere else.
    let reached = ui.platforms.iter().filter(|platform| {
        let adapter = store.accounts.adapter(*platform);
        adapter.is_some_and(|adapter| adapter.game().pipe.is_some())
    });
    let reached: Vec<&str> = reached.map(|platform| platform.info().name).collect();
    if !reached.is_empty() {
        let choices = OpenGame::ALL.map(|choice| (choice, ui.say(choice.label())));
        let choices = segmented(
            "open-game",
            choices,
            &settings.open_game,
            |choice, _, cx| {
                let choice = *choice;
                Store::change_settings(cx, |settings| settings.open_game = choice);
            },
        );
        let detail = fill(ui.say(OPEN_GAME_DETAIL), reached.join(ui.say(COMMA)));
        let choices = choices.label(ui.say(OPEN_GAME));
        cards.push(glass_card().child(setting(ui.say(OPEN_GAME), detail).child(choices)));
    }
    cards
}

/// Do not disturb, and what else turns it on or off.
fn quiet(ui: &Ui, settings: &Settings) -> Surface {
    let lengths = QUIET_LENGTHS.map(|(words, hours)| (Some(hours), ui.say(words)));
    let lengths = std::iter::once((None, ui.say(OFF))).chain(lengths);
    let chosen = settings.quiet.map(|quiet| quiet.hours);
    let lengths = segmented("quiet", lengths, &chosen, |chosen, _, cx: &mut App| {
        Store::be_quiet(cx, chosen.map(Quiet::lasting));
    });
    let left = settings.quiet.map(|quiet| quiet_for(ui, quiet));
    let detail = left.unwrap_or(ui.say(QUIET_DETAIL).to_owned());
    let with_game = switch(
        "quiet with a game".into(),
        WITH_GAME,
        settings.quiet_ends_with_game,
        ui,
        |settings, on| settings.quiet_ends_with_game = on,
    );
    // Only where the user has such a status themselves.
    let says_so = ui.platforms.iter().filter(|platform| platform.lets_hide());
    let says_so: Vec<&str> = says_so.map(|platform| platform.info().name).collect();
    let with_status = (!says_so.is_empty()).then(|| {
        let switch = switch(
            "quiet with my status".into(),
            WITH_STATUS,
            settings.quiet_with_status,
            ui,
            |settings, on| settings.quiet_with_status = on,
        );
        let detail = fill(ui.say(WITH_STATUS_DETAIL), says_so.join(ui.say(COMMA)));
        setting(ui.say(WITH_STATUS), detail).child(switch)
    });
    glass_card()
        .child(setting(ui.say(QUIET), detail).child(lengths.label(ui.say(QUIET))))
        .child(line())
        .child(setting(ui.say(WITH_GAME), ui.say(WITH_GAME_DETAIL)).child(with_game))
        .children(with_status)
}

pub(super) fn alert_switch(kind: AlertKind, ui: &Ui, settings: &Settings) -> Setting {
    let on = settings.alerts.contains(&kind);
    let id = format!("alert {kind:?}");
    let switch = switch(id, kind.label(), on, ui, move |settings, on| {
        if on {
            settings.alerts.insert(kind);
        } else {
            settings.alerts.remove(&kind);
        }
    });
    setting(ui.say(kind.label()), ui.say(kind.detail())).child(switch)
}

/// Everyone who alerts the user when only picked friends do.
fn picked(ui: &Ui, store: &Store) -> impl IntoElement + use<> {
    let mine = ui.platforms.iter();
    let mine = mine.filter_map(|platform| store.personal(&store.links.owner(platform)?.key()));
    let picked = mine
        .flat_map(|mine| &mine.alerts)
        .filter_map(|key| Some((key.clone(), store.data.person(key, ui)?)));
    // Every account of a linked person is one of them.
    let picked: BTreeMap<Key, Person> = picked
        .map(|(_, person)| (Key::of(&person.accounts()[0]), person))
        .collect();
    let picked: Vec<_> = picked
        .into_iter()
        .map(|(key, person)| {
            let name = person.name().to_owned();
            let id = format!("picked {key}");
            person_chip(id, person_avatar(&person, store), name, move |_, _, cx| {
                Store::open(cx, Details::Person(key.clone()));
            })
        })
        .collect();
    // Before the list is here, VRX does not know who they are, or even whose they are.
    let is_to_come = |platform: Platform| {
        let list = store.links.list(platform);
        let list = list.or_else(|| before_link(platform, store));
        let owner = store.links.owner(platform).map(|owner| owner.key());
        let is_theirs = |mine: &Key| match &owner {
            Some(owner) => owner == mine,
            None => mine.is_on(platform),
        };
        let mut kept = store.settings.personal.iter();
        matches!(list, Some(Answer::Loading | Answer::Failed(_)))
            && kept.any(|(mine, kept)| is_theirs(mine) && !kept.alerts.is_empty())
    };
    let says = if ui.platforms.iter().any(is_to_come) {
        Some(PICKED_LATER)
    } else {
        picked.is_empty().then_some(PICK_ONE)
    };
    let says = says.map(|says| note(ui.say(says)));
    pill_row().children(picked).children(says)
}

/// The same alerts in the headset.
fn alerts_in_vr(ui: &Ui, settings: &Settings) -> Surface {
    let on = switch(
        "alerts in vr".into(),
        IN_VR,
        settings.alerts_in_vr,
        ui,
        |settings, on| settings.alerts_in_vr = on,
    );
    let card = glass_card().child(setting(ui.say(IN_VR), ui.say(IN_VR_DETAIL)).child(on));
    if !settings.alerts_in_vr {
        return card;
    }
    let lengths = STAYS_FOR.map(|(length, words)| (length, ui.say(words)));
    let chosen = &settings.in_vr_for;
    let lengths = segmented("in vr for", lengths, chosen, |length, _, cx: &mut App| {
        let length = *length;
        Store::change_settings(cx, |settings| settings.in_vr_for = length);
    });
    let test = button("test alert in vr", ui.say(SEND_ONE))
        .on_press(|_, _, cx| alerts::show_test_in_vr(cx));
    let lengths = lengths.label(ui.say(IN_VR_FOR));
    card.child(line())
        .child(setting(ui.say(IN_VR_FOR), ui.say(IN_VR_FOR_DETAIL)).child(lengths))
        .child(setting(ui.say(TEST), ui.say(TEST_IN_VR_DETAIL)).child(test))
}

fn notifications(ui: &Ui, store: &Store) -> Vec<Surface> {
    let settings = &store.settings;
    let who = WHO_CHOICES.map(|(who, words)| (who, ui.say(words)));
    let who = segmented("who", who, &settings.who_alerts, |who, _, cx: &mut App| {
        let who = *who;
        Store::change_settings(cx, |settings| settings.who_alerts = who);
    });
    let picked = (settings.who_alerts == WhoAlerts::Picked).then(|| picked(ui, store));
    let switches =
        |kinds: [AlertKind; 3]| kinds.map(|kind| alert_switch(kind, ui, &store.settings));
    let test = button("test alert", ui.say(SHOW_ONE)).on_press(|_, _, cx| alerts::show_test(cx));
    vec![
        quiet(ui, settings),
        glass_card()
            .child(setting(ui.say(WHO), ui.say(WHO_DETAIL)).child(who.label(ui.say(WHO))))
            .children(picked)
            .children(switches(AlertKind::OF_A_FRIEND))
            .child(line())
            .children(switches(AlertKind::OTHERS)),
        card(TEST, TEST_DETAIL, test, ui),
        alerts_in_vr(ui, settings),
    ]
}

impl SettingsPage {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        Self {
            accounts: None,
            about: None,
            starts_vrx: None,
            _watching: cx.observe_window_activation(window, |page, _, cx| {
                page.starts_vrx = None;
                cx.notify();
            }),
        }
    }
}

impl Render for SettingsPage {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let tab = Store::of(cx).tab;
        if tab != SettingsTab::Accounts {
            self.accounts = None;
        } else if self.accounts.is_none() {
            self.accounts = Some(cx.new(|cx| AccountsTab::new(window, cx)));
        }
        if tab != SettingsTab::About {
            self.about = None;
        } else if self.about.is_none() {
            self.about = Some(cx.new(|_| AboutTab::default()));
        }
        if tab != SettingsTab::Behavior {
            self.starts_vrx = None;
        } else if self.starts_vrx.is_none() {
            self.starts_vrx = Some(Starts(Store::of(cx).computer.starts_vrx()));
        }
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let tabs = SettingsTab::ALL.map(|tab| (tab, ui.say(tab.label())));
        let tabs = segmented("tabs", tabs, &store.tab, |tab, _, cx| {
            let tab = *tab;
            Store::change(cx, |store| store.tab = tab);
        });
        let panel = card_panel();
        let panel = match store.tab {
            SettingsTab::Appearance => panel.children(appearance(ui, store)),
            SettingsTab::Dashboard => panel.children(dashboard(ui, store)),
            SettingsTab::Behavior => {
                let choose = cx.listener(|page, how, _, cx| {
                    Store::start_with_computer(cx, *how);
                    page.starts_vrx = None;
                });
                let starts = self
                    .starts_vrx
                    .map(|it| with_computer(ui, store, it, choose));
                panel.children(starts).children(behavior(ui, store))
            }
            SettingsTab::Notifications => panel.children(notifications(ui, store)),
            SettingsTab::Accounts => panel.children(self.accounts.clone()),
            SettingsTab::About => panel.children(self.about.clone()),
        };
        page_with_top(PageId::Settings, cx)
            .tabs(tabs.label(ui.say(TABS)))
            .child(panel)
    }
}
