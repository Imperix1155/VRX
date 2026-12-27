//! What VRX says about a newer one of itself: in Settings → About, and at the foot of the
//! sidebar once there is one.

use gpui::{ParentElement, SharedString};
use vrx_ui::{
    Ui,
    kit::*,
    labels::{Words, fill, words},
};
use vrx_updates::Channel;

use super::settings::{pick_one, switch};
use crate::{
    report,
    store::Store,
    updates::{Failed, Now, Updates},
};

const AUTOMATIC: Words = words("Automatic updates", "自動更新");
const AUTOMATIC_DETAIL: Words = words(
    "Download new versions in the background and install them when you quit VRX. When this is \
     off, VRX still checks for them, and only tells you.",
    "新しいバージョンをバックグラウンドでダウンロードし、VRXを終了したときに適用します。オフの\
     ときも確認は行い、お知らせだけします。",
);
const AUTOMATIC_ASKS: Words = words(
    "Download new versions in the background. To install one, press Restart to update and enter \
     your password. When this is off, VRX still checks for them, and only tells you.",
    "新しいバージョンをバックグラウンドでダウンロードします。適用するには「更新するため再起動」を\
     押して、パスワードを入力してください。オフのときも確認は行い、お知らせだけします。",
);
const CHANNEL: Words = words("Update channel", "更新チャンネル");
const CHANNEL_DETAIL: Words = words(
    "Beta and Dev get new things sooner, and more that doesn’t work yet.",
    "ベータと開発版は新機能が早く届きますが、不具合も多くなります。",
);
const fn channel_name(channel: Channel) -> Words {
    match channel {
        Channel::Stable => words("Stable", "安定版"),
        Channel::Beta => words("Beta", "ベータ"),
        Channel::Dev => words("Dev", "開発版"),
    }
}

const THIS_ONE: Words = words("VRX v{}", "VRX v{}");
const IS_NEWEST: Words = words("This is the newest version.", "最新のバージョンです。");
const CANNOT: Words = words(
    "This copy of VRX can’t update itself. The releases page has newer ones.",
    "このVRXは自動更新に対応していません。新しいバージョンはリリースページにあります。",
);
const LOOK: Words = words("Check for updates", "更新を確認");
const LOOKING: Words = words("Checking…", "確認中…");
const UPDATE_TO: Words = words("Update to v{}", "v{} に更新");
const FETCHING: Words = words("Downloading… {}%", "ダウンロード中… {}%");
const RESTART_TO: Words = words("Restart to update", "更新するため再起動");
const RELEASES: Words = words("Open releases page", "リリースページを開く");

const NOT_LOOKED: Words = words(
    "Couldn’t check for updates. Check your connection and try again.",
    "更新を確認できませんでした。接続を確認してから、もう一度お試しください。",
);
const NOT_FETCHED: Words = words(
    "Couldn’t download the update. Check your connection and available storage, then try again. \
     If it keeps failing, install the latest release yourself.",
    "更新をダウンロードできませんでした。接続と空き容量を確認してから、もう一度お試しください。\
     解決しない場合は、最新リリースを手動でインストールしてください。",
);
const NOT_INSTALLED: Words = words(
    "Couldn’t install the update. Try again. If it keeps failing, install the latest release \
     yourself.",
    "更新をインストールできませんでした。もう一度お試しください。解決しない場合は、最新リリースを\
     手動でインストールしてください。",
);
const NO_PASSWORD: Words = words(
    "Nothing was installed, because the password was not given. Press Restart to update to try \
     again.",
    "パスワードが入力されなかったため、更新はインストールされていません。もう一度行うには\
     「更新するため再起動」を押してください。",
);

const UPDATE: Words = words("Update", "更新");
const RESTART: Words = words("Restart", "再起動");

const fn says(failed: Failed) -> Words {
    match failed {
        Failed::Look => NOT_LOOKED,
        Failed::Fetch => NOT_FETCHED,
        Failed::Install => NOT_INSTALLED,
        Failed::NoPassword => NO_PASSWORD,
    }
}

fn go_on(words: impl Into<SharedString>, is_busy: bool) -> Button {
    let button = button("update", words).off(is_busy);
    button.on_press(|_, _, cx| Updates::go_on(cx))
}

/// The card with this version, and everything about newer ones.
pub fn card(ui: &Ui, store: &Store) -> Surface {
    let updates = &store.updates;
    let this = fill(ui.say(THIS_ONE), report::VERSION);
    if !updates.can() {
        let button = go_on(ui.say(RELEASES), false).icon(Icon::External);
        return glass_card().child(setting(this, ui.say(CANNOT)).child(button));
    }
    let newest = updates
        .newest()
        .map(|version| fill(ui.say(UPDATE_TO), version));
    let button = match updates.now() {
        Now::Nothing => match newest {
            Some(words) => go_on(words, false).icon(Icon::Download),
            None => go_on(ui.say(LOOK), false),
        },
        Now::Looking => go_on(ui.say(LOOKING), true),
        Now::Fetching(share) => go_on(fill(ui.say(FETCHING), share), true),
        Now::Ready => go_on(ui.say(RESTART_TO), false).icon(Icon::Refresh),
        Now::Installing => go_on(ui.say(RESTART_TO), true),
    };
    let newest = updates.is_newest();
    let newest = newest.then(|| note(ui.say(IS_NEWEST)).spoken());
    let settings = &store.settings;
    let channels = Channel::ALL.map(|channel| (channel, channel_name(channel)));
    let channels = pick_one(
        "channel",
        CHANNEL,
        &channels,
        settings.channel,
        ui,
        |settings, it| {
            settings.channel = it;
        },
    );
    let automatic = switch(
        "automatic updates".into(),
        AUTOMATIC,
        settings.updates_itself,
        ui,
        |settings, on| settings.updates_itself = on,
    );
    let automatic_detail = if updates.asks_for_password() {
        AUTOMATIC_ASKS
    } else {
        AUTOMATIC_DETAIL
    };
    glass_card()
        .child(setting(this, "").child(button))
        .children(newest)
        .children(updates.failed().map(|failed| warning(ui.say(says(failed)))))
        .child(line())
        .child(setting(ui.say(AUTOMATIC), ui.say(automatic_detail)).child(automatic))
        .child(setting(ui.say(CHANNEL), ui.say(CHANNEL_DETAIL)).child(channels))
}

/// The button in the sidebar, once there is a newer one.
pub fn offer(ui: &Ui, store: &Store) -> Option<Button> {
    let updates = &store.updates;
    updates.newest()?;
    let button = match updates.now() {
        Now::Nothing => go_on(ui.say(UPDATE), false),
        Now::Looking => go_on(ui.say(UPDATE), true),
        // There is no place for more words.
        Now::Fetching(share) => {
            go_on(format!("{share}%"), true).named(fill(ui.say(FETCHING), share))
        }
        Now::Ready => go_on(ui.say(RESTART), false),
        Now::Installing => go_on(ui.say(RESTART), true),
    };
    Some(button.kind(ButtonKind::Confirm))
}
