//! The first start: a few steps that go through what most people want to choose. Every
//! choice is a real setting and counts at once, so leaving early loses nothing. While
//! this shows there is no page, and no platform is asked for one.

use gpui::{AppContext, Context, Entity, IntoElement, ParentElement, Render, SharedString, Window};
use vrx_core::Platform;
use vrx_ui::{
    Mode, Ui,
    kit::*,
    labels::{AccessWords, Words, fill, words},
    tokens::{ControlSize, Glow},
};

use super::{
    accounts::AccountsTab,
    settings::{
        GLOWS, PER_PLATFORM, THEME, alert_switch, background, glow, hide, labels_card, languages,
        switch,
    },
    settings_trouble,
};
use crate::{
    accounts::Standing,
    alerts::AlertKind,
    settings::{DashboardSection, Settings, Theme},
    shell::icon_of,
    store::{PageId, SetupStep, Store},
    words::{BACK, COMMA, listed, not_by, page_name},
};

const SKIP: Words = words("Skip setup", "セットアップをスキップ");
const CONTINUE: Words = words("Continue", "次へ");
const START: Words = words("Get started", "はじめる");
const FINISH: Words = words("Open VRX", "VRXを開く");
const SETUP: Words = words("Setup", "セットアップ");
/// The first `{}` is this step, the second how many there are.
const PROGRESS: Words = words("Step {} of {}", "ステップ {} / {}");
const DONE: Words = words("{}, done", "{}（完了）");

const WELCOME: Words = words("Welcome", "ようこそ");
const WELCOME_LEAD: Words = words(
    "Your social VR companion for {}.",
    "{}のためのSocial VR コンパニオンです。",
);
const FROM_THE_FIRST: Words = words(
    "Coming from VRX 1? Everything starts afresh here, so sign in once more. What VRX 1 saved \
     stays on this computer.",
    "VRX 1をお使いでしたか？新しい状態で始まるため、もう一度サインインしてください。VRX 1で\
     保存した内容は、このコンピューターに残っています。",
);
const FRIENDS: Words = words("One friends list", "ひとつのフレンドリスト");
const FRIENDS_DETAIL: Words = words(
    "Your {} friends together, live, and you can link a friend’s accounts.",
    "{}のフレンドをリアルタイムでまとめて表示。同じ人のアカウントはリンクできます。",
);
const FRIENDS_OF_ONE: Words = words(
    "Your {} friends, live: who is on, and where.",
    "{}のフレンドがいまどこにいるか、リアルタイムで表示します。",
);
const HOT_DETAIL: Words = words(
    "See where several friends are hanging out right now.",
    "何人かのフレンドがいま集まっている場所がわかります。",
);

const SIGN_IN: Words = words("Sign in", "サインイン");
const SIGN_IN_LEAD: Words = words(
    "Connect one platform or more. You can add the others later.",
    "1つだけでも接続できます。ほかはあとから追加できます。",
);
const SOME_CONNECTED: Words = words(
    "{} connected. Continue, or connect another one too.",
    "{}に接続しました。このまま続けるか、ほかも接続できます。",
);
const ALL_CONNECTED: Words = words("{} connected.", "{}に接続しました。");

const PAGES_TITLE: Words = words("Pick your pages", "表示するページを選ぶ");
const PAGES_LEAD: Words = words(
    "Turn off pages you won’t use. Dashboard, Friends and Settings are always there.",
    "使わないページはオフにできます。ダッシュボード、フレンド、設定はいつでも表示されます。",
);

const DASHBOARD_TITLE: Words = words("Your Dashboard", "ダッシュボード");
const DASHBOARD_LEAD: Words = words(
    "This is your home page. Choose what shows under your friend counts.",
    "ホーム画面です。フレンド数の下に表示する内容を選びます。",
);
const ORDER: Words = words("Which comes first?", "どちらを先に表示しますか？");

const ALERTS_TITLE: Words = words("Desktop alerts", "デスクトップ通知");
const ALERTS_LEAD: Words = words(
    "Every alert stays off unless you turn it on.",
    "オンにしない限り、通知はすべてオフのままです。",
);
const ALL_ON: Words = words("Turn all on", "すべてオン");
const ALL_OFF: Words = words("Turn all off", "すべてオフ");

const LOOK_TITLE: Words = words("Pick a look", "見た目を選ぶ");
const LOOK_LEAD: Words = words(
    "It changes as you pick, so you can see it right away.",
    "選ぶとすぐに切り替わるので、その場で確認できます。",
);
const MATCH: Words = words("Match my PC", "PCに合わせる");
const DARK: Words = words("Dark", "ダーク");
const LIGHT: Words = words("Light", "ライト");

const DONE_TITLE: Words = words("You’re all set", "準備完了");
const DONE_LEAD: Words = words(
    "Here’s what you picked. You can change any of it later in Settings.",
    "選んだ内容は次のとおりです。どれもあとから「設定」で変更できます。",
);
const CONNECTED: Words = words("{} connected", "{}：接続済み");
const NOT_CONNECTED: Words = words("{} not connected", "{}：未接続");
const UNREACHABLE: Words = words("{} can’t be reached right now", "{}：現在接続できません");
const NUMBERS_ONLY: Words = words("Friend counts only", "フレンド数のみ");
const ALERTS_OFF: Words = words("All off", "すべてオフ");
/// The first `{}` is how many are on, the second how many there are.
const ALERTS_SOME: Words = words("{} of {} on", "オン：{} / {}");
const WITH_GLOW: Words = words("{} glow", "グロー{}");
const NO_GLOW: Words = words("no glow", "グローなし");
const OWN_PICTURE: Words = words("your own picture", "背景画像あり");
const LABELS: Words = words("Instance labels", "インスタンスラベル");

impl SetupStep {
    /// The ones that ask for something. They are counted.
    const ASKING: [Self; 5] = [
        Self::SignIn,
        Self::Pages,
        Self::Dashboard,
        Self::Alerts,
        Self::Look,
    ];
    const ALL: [Self; 7] = [
        Self::Welcome,
        Self::SignIn,
        Self::Pages,
        Self::Dashboard,
        Self::Alerts,
        Self::Look,
        Self::Done,
    ];

    const fn name(self) -> Words {
        match self {
            Self::Welcome => WELCOME,
            Self::SignIn => SIGN_IN,
            Self::Pages => words("Pages", "ページ"),
            Self::Dashboard => page_name(PageId::Dashboard),
            Self::Alerts => words("Alerts", "通知"),
            Self::Look => words("Look", "見た目"),
            Self::Done => DONE_TITLE,
        }
    }

    /// Tells the steps apart on screen.
    const fn id(self) -> &'static str {
        match self {
            Self::Welcome => "setup welcome",
            Self::SignIn => "setup sign-in",
            Self::Pages => "setup pages",
            Self::Dashboard => "setup dashboard",
            Self::Alerts => "setup alerts",
            Self::Look => "setup look",
            Self::Done => "setup done",
        }
    }

    fn before(self) -> Option<Self> {
        let place = Self::ALL.iter().position(|step| *step == self)?;
        Self::ALL.get(place.checked_sub(1)?).copied()
    }

    fn after(self) -> Option<Self> {
        let place = Self::ALL.iter().position(|step| *step == self)?;
        Self::ALL.get(place + 1).copied()
    }
}

/// What a page is for, in a line.
const fn about_page(page: PageId) -> Words {
    match page {
        PageId::Dashboard => DASHBOARD_LEAD,
        PageId::Friends => FRIENDS,
        PageId::Hot => words(
            "Every instance where several friends are together.",
            "何人かのフレンドが一緒にいるインスタンスをすべて表示します。",
        ),
        PageId::Activity => words(
            "What your friends did, and the instances you were in. VRX saves this even with \
             the page off. You can change that in Settings.",
            "フレンドの動きと、自分がいたインスタンス。ページをオフにしても保存は続きます。\
             「設定」で変更できます。",
        ),
        PageId::Inbox => words("Invites and friend requests.", "招待とフレンドリクエスト。"),
        PageId::Explore => about_section(DashboardSection::Popular),
        PageId::Search => words(
            "Find people and worlds by name.",
            "人とワールドを名前で探します。",
        ),
        PageId::Groups => words("The groups you belong to.", "参加しているグループ。"),
        PageId::Avatars => words(
            "Your avatars, and the one you have on.",
            "自分のアバターと、いま着ているアバター。",
        ),
        PageId::Settings => words("Everything you can choose.", "すべての設定。"),
    }
}

const fn about_section(section: DashboardSection) -> Words {
    match section {
        DashboardSection::Numbers => NUMBERS_ONLY,
        DashboardSection::Launch => words("Start a game from VRX.", "VRXからゲームを起動します。"),
        DashboardSection::Wearing => words("The avatar you have on.", "いま着ているアバター。"),
        DashboardSection::Invites => words("The newest ones.", "新しい順に表示します。"),
        DashboardSection::Popular => {
            words("Worlds that are popular right now.", "いま人気のワールド。")
        }
        DashboardSection::Hot => words(
            "Where your friends are gathering right now.",
            "フレンドがいま集まっている場所。",
        ),
    }
}

/// The platforms somebody is signed in to.
fn connected(ui: &Ui, store: &Store) -> Vec<Platform> {
    let is_in = |platform: &Platform| {
        let standing = store.accounts.standing(*platform);
        matches!(standing, Some(Standing::SignedIn(_)))
    };
    ui.platforms.iter().filter(is_in).collect()
}

fn names(platforms: &[Platform]) -> Vec<&'static str> {
    platforms.iter().map(|one| one.info().name).collect()
}

fn welcome(ui: &Ui, store: &Store) -> impl IntoIterator<Item = gpui::AnyElement> {
    let platforms: Vec<_> = ui.platforms.iter().collect();
    let all = listed(ui, &names(&platforms));
    let friends = if ui.platforms.is_mono() {
        FRIENDS_OF_ONE
    } else {
        FRIENDS_DETAIL
    };
    let features = glass_card()
        .child(setting(ui.say(FRIENDS), fill(ui.say(friends), &all)).icon(Icon::Friends))
        .child(setting(ui.say(page_name(PageId::Hot)), ui.say(HOT_DETAIL)).icon(Icon::Hot))
        .child(
            setting(
                ui.say(page_name(PageId::Explore)),
                ui.say(about_page(PageId::Explore)),
            )
            .icon(Icon::Explore),
        );
    let not_by = platforms.iter().map(|one| note(not_by(*one, ui)));
    let first = [
        centered()
            .child(wordmark().big())
            .child(page_note(fill(ui.say(WELCOME_LEAD), &all)))
            .into_any_element(),
        note(ui.say(FROM_THE_FIRST)).into_any_element(),
        features.into_any_element(),
        centered()
            .child(languages(ui, &store.settings))
            .into_any_element(),
    ];
    let last = stack().children(not_by).into_any_element();
    first.into_iter().chain([last])
}

fn sign_in(ui: &Ui, store: &Store) -> String {
    let connected = connected(ui, store);
    let says = if connected.is_empty() {
        return ui.say(SIGN_IN_LEAD).to_owned();
    } else if connected.len() == ui.platforms.iter().count() {
        ALL_CONNECTED
    } else {
        SOME_CONNECTED
    };
    fill(ui.say(says), listed(ui, &names(&connected)))
}

fn pages(ui: &Ui, settings: &Settings) -> Surface {
    let pages = settings.pages.iter().copied();
    let pages = pages.filter(|page| page.can_be_hidden());
    glass_card().children(pages.map(|page| {
        let name = page_name(page);
        let id = format!("page {page:?}");
        let switch = switch(id, name, settings.shows(page), ui, move |settings, on| {
            hide(&mut settings.hidden_pages, page, !on);
        });
        setting(ui.say(name), ui.say(about_page(page)))
            .icon(icon_of(page))
            .child(switch)
    }))
}

fn dashboard(ui: &Ui, settings: &Settings) -> Vec<Surface> {
    let shows = |section: &DashboardSection| !settings.hidden_sections.contains(section);
    let sections = settings.dashboard.iter().map(|block| block.section);
    let sections: Vec<_> = sections.filter(|it| it.can_be_hidden()).collect();
    let switches = sections.iter().map(|section| {
        let section = *section;
        let id = format!("section {section:?}");
        let switch = switch(
            id,
            section.label(),
            shows(&section),
            ui,
            move |settings, on| {
                hide(&mut settings.hidden_sections, section, !on);
            },
        );
        setting(ui.say(section.label()), ui.say(about_section(section))).child(switch)
    });
    let mut cards = vec![glass_card().children(switches)];
    let big = [DashboardSection::Popular, DashboardSection::Hot];
    if big.iter().all(shows) {
        let first = sections.iter().find(|section| big.contains(section));
        let choices = big.map(|section| (Some(section), ui.say(section.label())));
        let order = segmented(
            "which first",
            choices,
            &first.copied(),
            move |first, _, cx| {
                let Some(first) = *first else { return };
                Store::change_settings(cx, |settings| {
                    for other in big {
                        settings.put_first(first, other);
                    }
                });
            },
        );
        let order = order.label(ui.say(ORDER));
        cards.push(glass_card().child(setting(ui.say(ORDER), "").child(order)));
    }
    cards
}

fn alerts(ui: &Ui, settings: &Settings) -> Vec<gpui::AnyElement> {
    let kinds = || AlertKind::OF_A_FRIEND.into_iter().chain(AlertKind::OTHERS);
    let are_on = kinds().all(|kind| settings.alerts.contains(&kind));
    let all = button("all alerts", ui.say(if are_on { ALL_OFF } else { ALL_ON }));
    let all = all.on_press(move |_, _, cx| {
        Store::change_settings(cx, |settings| {
            settings.alerts.clear();
            settings.alerts.extend(kinds().filter(|_| !are_on));
        });
    });
    let switches = kinds().map(|kind| alert_switch(kind, ui, settings));
    vec![
        glass_card().children(switches).into_any_element(),
        pill_row().child(all).into_any_element(),
    ]
}

fn look(ui: &Ui, store: &Store) -> Vec<gpui::AnyElement> {
    let looks = [
        (Theme::System, Looks::Both, ui.say(MATCH)),
        (Theme::Dark, Looks::Only(Mode::Dark), ui.say(DARK)),
        (Theme::Light, Looks::Only(Mode::Light), ui.say(LIGHT)),
    ];
    let chosen = &store.settings.theme;
    let looks = look_choices(ui.say(THEME), looks, chosen, |theme, _, cx| {
        let theme = *theme;
        Store::change_settings(cx, |settings| settings.theme = theme);
    });
    let labels = (!ui.platforms.is_mono()).then(|| labels_card(ui));
    let cards = [glow(ui, &store.settings), background(ui, store)];
    let cards = cards.into_iter().chain(labels);
    std::iter::once(looks.into_any_element())
        .chain(cards.map(IntoElement::into_any_element))
        .collect()
}

/// Everything that was chosen, a line for each step.
fn chosen(ui: &Ui, store: &Store) -> Facts {
    let settings = &store.settings;
    let list = |all: Vec<String>| {
        let all: Vec<&str> = all.iter().map(String::as_str).collect();
        all.join(ui.say(COMMA))
    };
    let accounts = ui.platforms.iter().map(|platform| {
        let says = match store.accounts.standing(platform) {
            Some(Standing::SignedIn(_)) => CONNECTED,
            Some(Standing::Unreachable { .. }) => UNREACHABLE,
            Some(
                Standing::Checking
                | Standing::SignedOut
                | Standing::SigningIn
                | Standing::NeedsCode { .. }
                | Standing::SigningOut,
            )
            | None => NOT_CONNECTED,
        };
        fill(ui.say(says), platform.info().name)
    });
    let say = |words: Words| ui.say(words).to_owned();
    let pages = settings.shown_pages().into_iter();
    let pages = pages.map(|page| say(page_name(page)));
    let sections = settings.dashboard.iter().map(|block| block.section);
    let sections = sections
        .filter(|it| it.can_be_hidden() && !settings.hidden_sections.contains(it))
        .map(|section| say(section.label()));
    let mut sections: Vec<String> = sections.collect();
    if sections.is_empty() {
        sections.push(say(NUMBERS_ONLY));
    }
    let count = AlertKind::OF_A_FRIEND.len() + AlertKind::OTHERS.len();
    let alerts = match settings.alerts.len() {
        0 => say(ALERTS_OFF),
        some => fill(
            &fill(ui.say(ALERTS_SOME), some.to_string()),
            count.to_string(),
        ),
    };
    let theme = match settings.theme {
        Theme::System => MATCH,
        Theme::Dark => DARK,
        Theme::Light => LIGHT,
    };
    let glow = GLOWS.iter().find(|(glow, _)| *glow == settings.glow);
    let glow = glow.filter(|(glow, _)| *glow != Glow::Off);
    let glow = glow.map_or(say(NO_GLOW), |(_, name)| {
        fill(ui.say(WITH_GLOW), ui.say(*name).to_lowercase())
    });
    let picture = ui.background.as_ref().map(|_| say(OWN_PICTURE));
    let look = [say(theme), glow].into_iter().chain(picture);
    let labels = match ui.access_words {
        AccessWords::Of(platform) => platform.info().name.to_owned(),
        AccessWords::PerPlatform => say(PER_PLATFORM),
    };
    let labels = (!ui.platforms.is_mono()).then_some(labels);
    facts()
        .wide_names()
        .fact(
            ui.say(words("Accounts", "アカウント")),
            Some(list(accounts.collect())),
        )
        .fact(ui.say(SetupStep::Pages.name()), Some(list(pages.collect())))
        .fact(ui.say(SetupStep::Dashboard.name()), Some(list(sections)))
        .fact(ui.say(SetupStep::Alerts.name()), Some(alerts))
        .fact(ui.say(SetupStep::Look.name()), Some(list(look.collect())))
        .fact(ui.say(LABELS), labels)
}

/// How far the user is, above the steps that ask for something.
fn progress(step: SetupStep, ui: &Ui) -> Option<Steps> {
    let all = SetupStep::ASKING;
    let current = all.iter().position(|one| *one == step)?;
    let says = fill(ui.say(PROGRESS), (current + 1).to_string());
    let says = fill(&says, all.len().to_string());
    let names = all.map(|one| {
        let name = ui.say(one.name());
        (SharedString::from(name), fill(ui.say(DONE), name))
    });
    Some(steps(says, names, current, move |index, _, cx| {
        Store::set_up(cx, all.get(index).copied());
    }))
}

/// The steps. It lives until the last one.
#[derive(Default)]
pub struct Setup {
    /// Only during its step, so a password that was typed does not stay.
    accounts: Option<Entity<AccountsTab>>,
}

impl Render for Setup {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let step = Store::of(cx).setup.unwrap_or(SetupStep::Done);
        if step != SetupStep::SignIn {
            self.accounts = None;
        } else if self.accounts.is_none() {
            self.accounts = Some(cx.new(|cx| AccountsTab::only_platforms(window, cx)));
        }
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let settings = &store.settings;
        let goes = |id: &'static str, words: Words, to: Option<SetupStep>| {
            button(id, ui.say(words))
                .sized(ControlSize::Large)
                .on_press(move |_, _, cx| Store::set_up(cx, to))
        };
        let next = match step {
            SetupStep::Welcome => START,
            SetupStep::Done => FINISH,
            SetupStep::SignIn
            | SetupStep::Pages
            | SetupStep::Dashboard
            | SetupStep::Alerts
            | SetupStep::Look => CONTINUE,
        };
        let skip = (step != SetupStep::Done)
            .then(|| goes("skip setup", SKIP, None).kind(ButtonKind::Bare));
        let back = step.before();
        let back = back.map(|it| goes("setup back", BACK, Some(it)).kind(ButtonKind::Plain));
        let next = goes("setup next", next, step.after()).kind(ButtonKind::Confirm);
        let title = |title: Words, lead: String| step_title(ui.say(title), lead);
        let says = |lead: Words| ui.say(lead).to_owned();
        let card = step_card(step.id(), ui.say(SETUP))
            .at_start(skip)
            .at_end(back)
            .at_end(Some(next));
        let card = match progress(step, ui) {
            Some(progress) => card.head(progress),
            None => card.in_the_middle(),
        };
        let card = card.children(settings_trouble(ui, store));
        match step {
            SetupStep::Welcome => card.children(welcome(ui, store)),
            SetupStep::SignIn => card
                .child(title(SIGN_IN, sign_in(ui, store)))
                .children(self.accounts.clone()),
            SetupStep::Pages => card
                .child(title(PAGES_TITLE, says(PAGES_LEAD)))
                .child(pages(ui, settings)),
            SetupStep::Dashboard => card
                .child(title(DASHBOARD_TITLE, says(DASHBOARD_LEAD)))
                .children(dashboard(ui, settings)),
            SetupStep::Alerts => card
                .child(title(ALERTS_TITLE, says(ALERTS_LEAD)))
                .children(alerts(ui, settings)),
            SetupStep::Look => card
                .child(title(LOOK_TITLE, says(LOOK_LEAD)))
                .children(look(ui, store)),
            SetupStep::Done => card
                .child(title(DONE_TITLE, says(DONE_LEAD)).in_the_middle())
                .child(glass_card().child(chosen(ui, store))),
        }
    }
}
