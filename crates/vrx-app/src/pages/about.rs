//! Settings → About: which VRX this is, how it is doing, and what it is not.

use std::time::Duration;

use gpui::{AppContext, Context, IntoElement, ParentElement, Render, Task, Window};
use vrx_platforms::Asked;
use vrx_ui::{
    Ui,
    kit::*,
    labels::{Language, Words, fill, words},
};

use super::{connection, updates};
use crate::{
    report::{self, Used},
    store::{Popup, SetupStep, Store},
    words::{ABOUT, ABOUT_SETTINGS, ABOUT_THIS, not_by_in, size},
};

const NOT_OFFICIAL: Words = words("Not an official app", "公式アプリではありません");
const INDEPENDENT: Words = words(
    "VRX is an independent app made by fans. No platform’s team makes, publishes, endorses, \
     sponsors, supports or reviews it.",
    "VRXはファンが作った独立したアプリです。どのプラットフォームのチームも、作成、公開、推奨、\
     後援、サポート、審査をしていません。",
);
const HELP: Words = words("Getting help", "サポート");
const HELP_DETAIL: Words = words(
    "Since no platform’s team makes VRX, they can’t help with it, so please don’t contact them \
     about VRX. If something in VRX goes wrong, report it on VRX’s GitHub page instead.",
    "どのプラットフォームのチームもVRXを作っていないため、VRXについては対応できません。VRXに\
     ついて問い合わせないでください。VRXで問題が起きたときは、VRXのGitHubページで報告して\
     ください。",
);
const TERMS: Words = words("Platforms and terms", "プラットフォームと利用規約");
const TERMS_DETAIL: Words = words(
    "Platforms are named only to say which ones VRX works with. VRX uses each platform’s \
     unofficial web services, which can change at any time. Each platform’s own terms of service \
     still apply to your account while you use VRX.",
    "プラットフォームの名前は、VRXが対応するものを示すためにのみ使っています。VRXは各プラット\
     フォームの非公式なWebサービスを使っており、これらは予告なく変わることがあります。VRXを\
     使っている間も、各プラットフォームの利用規約はあなたのアカウントに適用されます。",
);
const PRIVACY: Words = words("Privacy", "プライバシー");
const PRIVACY_DETAIL: Words = words(
    "VRX has no accounts of its own, no ads, and no telemetry or analytics. It talks only to the \
     platforms you turn on, and to GitHub for updates. It never saves your password, and your sign-ins, settings and saved \
     activity stay on this computer.",
    "VRXには独自のアカウント、広告、テレメトリー、分析機能はありません。通信先はオンにした\
     プラットフォームとGitHub（アップデート用）だけです。パスワードは保存せず、サインイン情報、設定、保存したアクティ\
     ビティはこのコンピューターにだけ保存されます。",
);

const LICENSE: Words = words("License", "ライセンス");
const LICENSE_DETAIL: Words = words(
    "VRX is free, open-source software under the MIT License, provided “as is”, without warranty \
     of any kind. It is built with open-source software, each part under its own license, and \
     uses the fonts Inter and VT323 under the SIL Open Font License.",
    "VRXはMITライセンスで公開されている無料のオープンソースソフトウェアです。「現状のまま」提供され、\
     いかなる保証もありません。それぞれのライセンスを持つオープンソースソフトウェアを使っており、\
     フォントのInterとVT323はSIL Open Font Licenseのもとで使用しています。",
);

const SHOW_LICENSES: Words = words("Show licenses", "ライセンスを表示");

const SETUP: Words = words("First-time setup", "初回セットアップ");
const SETUP_DETAIL: Words = words(
    "Goes through the first choices again. Everything stays as it is until you change it.",
    "最初の設定をもう一度確認します。変更するまで、いまの設定はそのままです。",
);
const SET_UP: Words = words("Open setup", "セットアップを開く");

const BUG: Words = words("Found a bug?", "不具合を見つけたら");
const BUG_DETAIL: Words = words(
    "Opens GitHub with your VRX version and system, no account data.",
    "GitHubを開きます。入力されるのはバージョンとシステム情報だけです。",
);
const REPORT_BUG: Words = words("Report a bug", "不具合を報告");

const LOG: Words = words("Log", "ログ");
const LOG_DETAIL: Words = words(
    "What went wrong and when, for a bug report. It never says who you or your friends are.",
    "問題の内容と日時の記録です。不具合の報告に使えます。あなたやフレンドの情報は含まれません。",
);
const OPEN_LOG: Words = words("Open log folder", "ログフォルダーを開く");
const NO_LOG: Words = words(
    "Couldn’t open the log folder.",
    "ログフォルダーを開けませんでした。",
);

const PERFORMANCE: Words = words("Performance", "性能");
const PERFORMANCE_DETAIL: Words = words(
    "On this computer. Nothing is sent.",
    "このパソコンの数値です。送信しません。",
);
const SHOW: Words = words("Show performance", "性能を表示");
const HIDE: Words = words("Hide performance", "性能を隠す");
const MEMORY: Words = words("Memory", "メモリ");
const PROCESSOR: Words = words("CPU", "CPU");
const OF_ONE_CORE: Words = words("{} of one core", "1コアの{}");
const OPENED: Words = words("Window ready after", "ウィンドウ準備");
const CONNECTIONS: Words = words("Connections", "接続");
const REQUESTS: Words = words("{} requests", "{}の通信");
const ASKED: Words = words(
    "{} in the last hour, at most {} in a minute",
    "この1時間で{}件、1分で最大{}件",
);
const MEASURING: Words = words("Measuring", "測定中");
const UNKNOWN: Words = words(
    "Your computer doesn’t say how much VRX uses.",
    "PCからVRXの使用量を読み取れませんでした。",
);
const WHEN_MEASURED: Words = words(
    "Measured every 2 seconds, only while this is open. Copy report gives you an English text for \
     a bug report.",
    "開いている間だけ2秒ごとに測ります。報告をコピーすると、不具合の報告に貼れる英語の文になります。",
);
const COPY: Words = words("Copy report", "報告をコピー");

const LOOK_AGAIN_AFTER: Duration = Duration::from_secs(2);

/// How many requests went to each platform that is on.
fn requests(ui: &Ui, store: &Store) -> Vec<(&'static str, Asked)> {
    let adapters = ui.platforms.iter().filter_map(|platform| {
        let adapter = store.accounts.adapter(platform)?;
        Some((platform.info().name, adapter.asked()))
    });
    adapters.collect()
}

/// Lives while the tab is open.
#[derive(Default)]
pub struct AboutTab {
    /// Looks how much VRX uses, only while the user wants to see it.
    looks: Option<Task<()>>,
    /// `None` until it has looked, or when the computer does not say.
    used: Option<Used>,
    says_nothing: bool,
}

impl AboutTab {
    fn turn(&mut self, cx: &mut Context<Self>) {
        (self.used, self.says_nothing) = (None, false);
        if self.looks.take().is_some() {
            return cx.notify();
        }
        let mut meter = Store::of(cx).computer.meter();
        self.looks = Some(cx.spawn(async move |this, cx| {
            loop {
                let look = cx.background_spawn(async move {
                    let used = meter();
                    (meter, used)
                });
                let used;
                (meter, used) = look.await;
                let show = this.update(cx, |this, cx| {
                    (this.used, this.says_nothing) = (used, used.is_none());
                    cx.notify();
                });
                if show.is_err() {
                    return;
                }
                cx.background_executor().timer(LOOK_AGAIN_AFTER).await;
            }
        }));
        cx.notify();
    }

    /// Goes to where the user can paste it into a report.
    fn copy(&self, cx: &mut Context<Self>) {
        let Some(used) = self.used else {
            return;
        };
        let store = Store::of(cx);
        let english = Ui {
            language: Language::English,
            ..cx.global::<Ui>().clone()
        };
        let (_, connections) = connection(&english, store);
        let words = report::written(
            used,
            &store.computer.system(),
            &connections,
            &requests(&english, store),
        );
        Store::copy(cx, words);
    }

    fn performance(&self, cx: &Context<Self>) -> Surface {
        let ui = cx.global::<Ui>();
        let is_open = self.looks.is_some();
        let turn = button("performance", ui.say(if is_open { HIDE } else { SHOW }))
            .on_press(cx.listener(|this, _, _, cx| this.turn(cx)));
        let card = glass_card()
            .child(setting(ui.say(PERFORMANCE), ui.say(PERFORMANCE_DETAIL)).child(turn));
        if !is_open {
            return card;
        }
        if self.says_nothing {
            return card.child(note(ui.say(UNKNOWN)));
        }
        let measuring = || ui.say(MEASURING).to_owned();
        let memory = self.used.map(|used| size(used.memory));
        let processor = self.used.and_then(|used| used.processor);
        let processor = processor.map(|share| fill(ui.say(OF_ONE_CORE), report::percent(share)));
        let (_, connections) = connection(ui, Store::of(cx));
        let requests = requests(ui, Store::of(cx));
        let facts = facts()
            .wide_names()
            .fact(ui.say(MEMORY), Some(memory.unwrap_or_else(measuring)))
            .fact(ui.say(PROCESSOR), Some(processor.unwrap_or_else(measuring)))
            .fact(ui.say(OPENED), report::opened_after().map(report::seconds))
            .fact(ui.say(CONNECTIONS), Some(connections));
        let facts = requests.into_iter().fold(facts, |facts, (name, asked)| {
            let value = fill(&fill(ui.say(ASKED), asked.in_all), asked.in_a_minute);
            facts.fact(fill(ui.say(REQUESTS), name), Some(value))
        });
        let copy = button("copy report", ui.say(COPY))
            .off(self.used.is_none())
            .on_press(cx.listener(|this, _, _, cx| this.copy(cx)));
        card.child(line())
            .child(facts)
            .child(setting("", ui.say(WHEN_MEASURED)).child(copy))
    }
}

fn legal(title: Words, words: Words, ui: &Ui) -> Surface {
    glass_card()
        .child(setting(ui.say(title), ""))
        .child(note(ui.say(words)))
}

impl Render for AboutTab {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let report =
            button("report", ui.say(REPORT_BUG)).on_press(|_, _, cx| report::report_bug(cx));
        let log = button("log", ui.say(OPEN_LOG)).on_press(|_, _, cx| {
            if !Store::of(cx).computer.show_log(cx) {
                let words = cx.global::<Ui>().say(NO_LOG);
                Store::say(cx, words);
            }
        });
        let set_up = button("set up", ui.say(SET_UP))
            .on_press(|_, _, cx| Store::set_up(cx, Some(SetupStep::Welcome)));
        let licenses = button("licenses", ui.say(SHOW_LICENSES))
            .on_press(|_, _, cx| Store::ask(cx, Popup::Licenses));
        let mut languages = vec![ui.language, Language::English];
        languages.dedup();
        stack()
            .child(updates::card(ui, Store::of(cx)))
            .child(glass_card().child(setting(ui.say(SETUP), ui.say(SETUP_DETAIL)).child(set_up)))
            .child(glass_card().child(setting(ui.say(BUG), ui.say(BUG_DETAIL)).child(report)))
            .child(glass_card().child(setting(ui.say(LOG), ui.say(LOG_DETAIL)).child(log)))
            .child(self.performance(cx))
            .child(
                glass_card()
                    .child(setting(ui.say(ABOUT), ""))
                    .child(note(ui.say(ABOUT_THIS)))
                    .child(note(ui.say(ABOUT_SETTINGS))),
            )
            .child(
                glass_card()
                    .child(setting(ui.say(NOT_OFFICIAL), ""))
                    .child(note(ui.say(INDEPENDENT)))
                    .children(languages.into_iter().flat_map(|language| {
                        ui.platforms
                            .iter()
                            .map(move |one| note(not_by_in(language, one)))
                    })),
            )
            .child(legal(HELP, HELP_DETAIL, ui))
            .child(legal(TERMS, TERMS_DETAIL, ui))
            .child(legal(PRIVACY, PRIVACY_DETAIL, ui))
            .child(
                glass_card()
                    .child(setting(ui.say(LICENSE), "").child(licenses))
                    .child(note(ui.say(LICENSE_DETAIL))),
            )
    }
}
