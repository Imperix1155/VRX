//! Settings → Accounts: a card for every platform VRX knows, to turn it on or
//! off and to sign in.

use std::collections::BTreeMap;

use gpui::{AnyElement, App, Context, IntoElement, ParentElement, Render, Subscription, Window};
use vrx_core::{Platform, SignInName};
use vrx_platforms::{CodeFrom, Elsewhere, NotFound, Problem, Waiting};
use vrx_ui::{
    Ui,
    kit::*,
    labels::{Words, fill, words},
};

use crate::{
    accounts::{Accounts, Standing, Trouble},
    backups::{Backups, screens},
    store::{Popup, Store},
    words::{APP_IS_OPEN, BACK, SIGN_OUT, not_by},
};

const PLATFORM_OFF: Words = words(
    "Off. It shows nowhere else in VRX.",
    "オフ。VRXのほかの場所には表示されません。",
);
const NOWHERE: Words = words(
    "No sign-in here. Close the other VRX, then open this one again.",
    "ここではサインインできません。もう1つのVRXを閉じて、開き直してください。",
);
const LAST_ONE: Words = words(
    "VRX needs at least one platform.",
    "少なくとも1つのプラットフォームが必要です。",
);
const NONE_ON: Words = words(
    "Turn on the platforms you use. VRX signs in nowhere until then.",
    "使うプラットフォームをオンにしてください。それまでVRXはどこにもサインインしません。",
);
const PASSWORD_STAYS: Words = words(
    "VRX sends your password to its platform only and never saves it. What keeps you signed in \
     stays in this computer’s own credential store.",
    "パスワードは該当するプラットフォームにだけ送信され、保存されません。サインイン状態は、\
     このコンピューターの資格情報ストアに保存されます。",
);

const CHECKING: Words = words("Checking your sign-in…", "サインインを確認中…");
const SIGNED_OUT: Words = words("Not signed in", "未サインイン");
const SIGNED_IN: Words = words("Connected as {}", "{} として接続中");
const SIGNING_OUT: Words = words("Signing out…", "サインアウト中…");
const UNREACHABLE: Words = words(
    "Can’t reach {} right now — your session is safe.",
    "現在{}に接続できません — セッションは安全です。",
);
const EDIT: Words = words("Edit profile", "プロフィールを編集");
const RETRY: Words = words("Retry", "再試行");
const RETRYING: Words = words("Retrying…", "再試行中…");

const NAME: Words = words("Username or email", "ユーザー名またはメールアドレス");
const EMAIL: Words = words("Email address", "メールアドレス");
const NAME_HINT: Words = words("you@example.com", "you@example.com");
const PASSWORD: Words = words("Password", "パスワード");
const CONNECT: Words = words("Connect", "接続");
const CONNECTING: Words = words("Connecting…", "接続中…");
/// `{}` is the other program.
const FROM_ELSEWHERE: Words = words("Use my sign-in from {}", "{}のサインインを使う");
const ONLY_READS: Words = words(
    "No password needed. VRX only reads it.",
    "パスワードは不要です。読み取るだけで、変更はしません。",
);
const CLOSE_FIRST: Words = words(
    "No password needed. Close {} first. VRX only reads it.",
    "パスワードは不要です。先に{}を閉じてください。読み取るだけで、変更はしません。",
);
/// Follows either of these. `{}` is one more program.
const OR_ELSE: Words = words(
    " Without a sign-in there, it uses the one {} keeps.",
    "そこにサインインがない場合は、{}に保存されているものを使います。",
);
const APP_CODE: Words = words(
    "Open your authenticator app and enter the 6-digit code.",
    "認証アプリを開き、6桁のコードを入力してください。",
);
const EMAIL_CODE: Words = words(
    "Enter the code sent to your email address.",
    "メールアドレスに送信されたコードを入力してください。",
);
const CODE: Words = words("Verification code", "確認コード");
const CODE_HINT: Words = words("000000", "000000");
const VERIFY: Words = words("Verify", "確認");

/// `{}` is the platform, or the program that the sign-in was to come from.
const fn words_for(trouble: Trouble) -> Words {
    match trouble {
        Trouble::With(problem) => match problem {
            Problem::WrongDetails => words(
                "Those sign-in details didn’t work. Check them and try again.",
                "サインイン情報が正しくありません。確認してから、もう一度お試しください。",
            ),
            Problem::WrongCode => words(
                "That code didn’t work. Check it, or use a newer one, then try again.",
                "コードが正しくありません。コードを確認するか、新しいコードでもう一度お試しください。",
            ),
            Problem::Ended => words(
                "{} signed you out. Sign in again.",
                "{}からサインアウトされました。もう一度サインインしてください。",
            ),
            Problem::TooManyRequests => words(
                "Too many tries right now. Wait a minute, then try again.",
                "試行回数が多すぎます。1分ほど待ってから、もう一度お試しください。",
            ),
            Problem::Offline => words(
                "Couldn’t connect. Check your internet connection, then try again.",
                "接続できませんでした。インターネット接続を確認してから、もう一度お試しください。",
            ),
            Problem::ServiceDown => words(
                "{} isn’t answering right now. Try again in a few minutes.",
                "{}が応答していません。数分後にもう一度お試しください。",
            ),
            Problem::Unexpected | Problem::Refused | Problem::Stopped | Problem::Unsure => words(
                "{} answered in a way VRX does not know. Try again later.",
                "{}からVRXが理解できない応答がありました。しばらくしてからお試しください。",
            ),
        },
        Trouble::CannotRead => words(
            "VRX could not open this computer’s credential store. An older sign-in may still be \
             in it.",
            "このコンピューターの資格情報ストアを開けませんでした。以前のサインインが残っている\
             可能性があります。",
        ),
        Trouble::CannotSave => words(
            "VRX could not save this sign-in on this computer. It lasts until VRX closes.",
            "このコンピューターにサインインを保存できませんでした。VRXを閉じるまでは有効です。",
        ),
        Trouble::CannotForget => words(
            "Could not sign out of this account. Please try again.",
            "このアカウントからサインアウトできませんでした。もう一度お試しください。",
        ),
        Trouble::NotElsewhere(NotFound::Nothing) => words(
            "No sign-in from {} was found on this computer. Use your password.",
            "このコンピューターに{}のサインインは見つかりませんでした。パスワードを使ってください。",
        ),
        Trouble::NotElsewhere(NotFound::IsOpen) => APP_IS_OPEN,
        Trouble::NotElsewhere(NotFound::Several) => words(
            "{} keeps more than one account here, and VRX can’t tell which is yours. Use your \
             password.",
            "{}に複数のアカウントがあり、どれを使うか判断できません。パスワードを使ってください。",
        ),
        Trouble::EndedElsewhere => words(
            "The sign-in from {} doesn’t work anymore. Use your password.",
            "{}のサインインは無効になっています。パスワードを使ってください。",
        ),
    }
}

/// What is typed for one platform.
#[derive(Clone)]
struct Form {
    name: Typed,
    password: TypedSecret,
    code: Typed,
}

impl Form {
    fn new(cx: &mut App) -> Self {
        Self {
            name: Typed::new("", cx),
            password: TypedSecret::new("", cx),
            code: Typed::new("", cx),
        }
    }

    fn has_the_keyboard(&self, window: &Window, cx: &App) -> bool {
        self.name.is_focused(window, cx)
            || self.password.is_focused(window, cx)
            || self.code.is_focused(window, cx)
    }

    /// Sends the name and password, or goes to the one that is missing. The
    /// password leaves the box however it turns out.
    fn sign_in(&self, platform: Platform, window: &mut Window, cx: &mut App) {
        let name = self.name.text(cx).trim().to_owned();
        if name.is_empty() {
            self.name.focus(window, cx);
        } else if self.password.is_empty(cx) {
            self.password.focus(window, cx);
        } else {
            let password = self.password.secret();
            self.password.clear(cx);
            Accounts::sign_in(cx, platform, name, password);
        }
    }

    fn enter_code(&self, platform: Platform, window: &mut Window, cx: &mut App) {
        let code = self.code.text(cx);
        if code.trim().is_empty() {
            self.code.focus(window, cx);
        } else {
            self.code.set("", cx);
            Accounts::enter_code(cx, platform, code);
        }
    }
}

/// Lives while the tab is open, so what is typed goes when it closes.
pub struct AccountsTab {
    forms: BTreeMap<Platform, Form>,
    /// The platforms that have not answered yet.
    asked: Vec<Platform>,
    /// Shows only the platforms, and nothing about backups.
    is_short: bool,
    _watching: Vec<Subscription>,
}

impl AccountsTab {
    pub fn new(window: &Window, cx: &mut Context<Self>) -> Self {
        // Not now: the window is being drawn.
        cx.defer(Backups::look);
        Self {
            is_short: false,
            ..Self::only_platforms(window, cx)
        }
    }

    /// For the first-time setup.
    pub fn only_platforms(window: &Window, cx: &mut Context<Self>) -> Self {
        let all = Platform::ALL.iter();
        let forms: BTreeMap<_, _> = all.map(|platform| (*platform, Form::new(cx))).collect();
        let mut watching = vec![cx.observe_global_in::<Store>(window, Self::follow_answers)];
        for form in forms.values() {
            watching.push(form.name.redraws(cx));
            watching.push(form.password.redraws(cx));
            watching.push(form.code.redraws(cx));
        }
        Self {
            forms,
            asked: Vec::new(),
            is_short: true,
            _watching: watching,
        }
    }

    /// Puts the keyboard where the answer of a platform asks for something,
    /// unless the user went on to another platform.
    fn follow_answers(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        for (platform, form) in &self.forms {
            let accounts = &Store::of(cx).accounts;
            let (waits, next) = match accounts.standing(*platform) {
                Some(Standing::SigningIn | Standing::NeedsCode { busy: true, .. }) => (true, None),
                Some(Standing::NeedsCode { busy: false, .. }) => (false, Some(Next::Code)),
                Some(Standing::SignedOut) => (false, Some(Next::Password)),
                Some(
                    Standing::Checking
                    | Standing::SignedIn(_)
                    | Standing::Unreachable { .. }
                    | Standing::SigningOut,
                )
                | None => (false, None),
            };
            let was_asked = self.asked.contains(platform);
            self.asked.retain(|asked| asked != platform);
            if waits {
                self.asked.push(*platform);
                continue;
            }
            let others = self.forms.iter().filter(|(other, _)| *other != platform);
            let is_elsewhere = others
                .into_iter()
                .any(|(_, form)| form.has_the_keyboard(window, cx));
            if !was_asked || is_elsewhere {
                continue;
            }
            match next {
                Some(Next::Code) => form.code.focus(window, cx),
                Some(Next::Password) => form.password.focus(window, cx),
                None => {}
            }
        }
    }

    fn card(&self, platform: Platform, ui: &Ui, store: &Store) -> Surface {
        let info = platform.info();
        let accounts = &store.accounts;
        // The rest of VRX shows them all when none is on.
        let on = &store.settings.platforms;
        let is_on = on.contains(&platform);
        let is_last = is_on && on.iter().all(|one| *one == platform);
        let standing = accounts.standing(platform).filter(|_| is_on);
        let id = format!("platform {}", info.acronym);
        let switch = (!is_last).then(|| {
            on_off(id, is_on, ui, move |on, _, cx| {
                let on = *on;
                Store::change_settings(cx, |settings| {
                    turn(&mut settings.platforms, platform, on);
                });
            })
            .label(info.name)
        });
        let trouble = accounts.trouble(platform).filter(|trouble| {
            // The card says already that the platform cannot be reached. That it did not
            // say whether a sign-in still works changes nothing for the user.
            let is_said = matches!(
                standing,
                Some(Standing::Unreachable { .. } | Standing::SignedIn(_))
            );
            is_on && !(is_said && matches!(trouble, Trouble::With(_)))
        });
        let is_to_forget =
            is_on && standing != Some(&Standing::SigningOut) && accounts.is_to_forget(platform);
        let trouble = trouble.or(is_to_forget.then_some(Trouble::CannotForget));
        let elsewhere = accounts.adapter(platform).and_then(|it| it.elsewhere());
        let trouble = trouble.map(|it| {
            let about = match (it, elsewhere) {
                (Trouble::NotElsewhere(_) | Trouble::EndedElsewhere, Some(other)) => other.name,
                _ => info.name,
            };
            warning(fill(ui.say(words_for(it)), about))
        });
        let detail = match standing {
            Some(standing) => detail(platform, standing, ui),
            None if is_on => ui.say(NOWHERE).into(),
            None => ui.say(PLATFORM_OFF).into(),
        };
        let has_a_form = matches!(
            standing,
            Some(Standing::SignedOut | Standing::SigningIn | Standing::NeedsCode { .. })
        );
        // Right below what was typed. The end of the card can be out of sight.
        let (in_the_form, below) = if has_a_form {
            (trouble, None)
        } else {
            (None, trouble)
        };
        let head = setting(info.name, detail).children(switch);
        platform_panel(is_on.then_some(platform))
            .child(head)
            .children(standing.and_then(|it| self.body(platform, it, elsewhere, in_the_form, ui)))
            .children(below)
            .children(is_last.then(|| note(ui.say(LAST_ONE))))
    }

    /// What the user can do now.
    fn body(
        &self,
        platform: Platform,
        standing: &Standing,
        elsewhere: Option<Elsewhere>,
        trouble: Option<Warning>,
        ui: &Ui,
    ) -> Option<AnyElement> {
        let form = &self.forms[&platform];
        let name = platform.info().name;
        let id = |what: &str| format!("{what} {name}");
        let named = |id: String, words: Words| {
            let words = ui.say(words);
            button(id, words).named(spoken([words, name]))
        };
        let sign_out = named(id("sign-out"), SIGN_OUT)
            .on_press(move |_, _, cx| Store::ask(cx, Popup::SignOut(platform)));
        Some(match standing {
            Standing::Checking | Standing::SigningOut => return None,
            Standing::SignedOut => sign_in_form(platform, form, elsewhere, trouble, false, ui),
            Standing::SigningIn => sign_in_form(platform, form, elsewhere, trouble, true, ui),
            Standing::NeedsCode {
                waiting,
                held,
                busy,
            } => {
                let leave = if held.is_some() {
                    sign_out
                } else {
                    named(id("back"), BACK)
                        .on_press(move |_, _, cx| Accounts::sign_out(cx, platform))
                };
                code_form(
                    platform,
                    form,
                    waiting,
                    trouble,
                    *busy,
                    leave.off(*busy),
                    ui,
                )
            }
            Standing::SignedIn(_) => {
                // Nothing opens over the first-time setup.
                let edit = (!self.is_short).then(|| {
                    named(id("edit"), EDIT).on_press(move |_, _, cx| {
                        Store::ask(cx, Popup::EditProfile(platform));
                    })
                });
                pill_row().children(edit).child(sign_out).into_any_element()
            }
            Standing::Unreachable { busy, .. } => {
                let words = if *busy { RETRYING } else { RETRY };
                let retry = named(id("retry"), words)
                    .kind(ButtonKind::Confirm)
                    .off(*busy)
                    .on_press(move |_, _, cx| Accounts::retry(cx, platform));
                let buttons = pill_row().child(retry).child(sign_out.off(*busy));
                buttons.into_any_element()
            }
        })
    }
}

/// Where the user goes on after an answer.
enum Next {
    Password,
    Code,
}

/// The line under a platform's name.
fn detail(platform: Platform, standing: &Standing, ui: &Ui) -> String {
    let (line, name) = match standing {
        Standing::Checking => (CHECKING, ""),
        Standing::SignedOut | Standing::SigningIn | Standing::NeedsCode { .. } => (SIGNED_OUT, ""),
        Standing::SignedIn(held) => (SIGNED_IN, held.session.account.name.as_str()),
        Standing::Unreachable { .. } => (UNREACHABLE, platform.info().name),
        Standing::SigningOut => (SIGNING_OUT, ""),
    };
    fill(ui.say(line), name)
}

fn sign_in_form(
    platform: Platform,
    form: &Form,
    elsewhere: Option<Elsewhere>,
    trouble: Option<Warning>,
    busy: bool,
    ui: &Ui,
) -> AnyElement {
    let info = platform.info();
    let id = |what: &str| format!("{what} {}", info.name);
    let name = match info.signs_in_with {
        SignInName::NameOrEmail => NAME,
        SignInName::Email => EMAIL,
    };
    let send = |form: &Form| {
        let form = form.clone();
        move |window: &mut Window, cx: &mut App| {
            if !busy {
                form.sign_in(platform, window, cx);
            }
        }
    };
    let (enter_name, enter_password, press) = (send(form), send(form), send(form));
    let connect = ui.say(if busy { CONNECTING } else { CONNECT });
    stack()
        .child(
            text_field(id("name"), &form.name, ui.say(NAME_HINT))
                .labeled(ui.say(name))
                .of(info.name)
                .on_enter(enter_name),
        )
        .child(
            password_field(id("password"), &form.password)
                .labeled(ui.say(PASSWORD))
                .of(info.name)
                .on_enter(enter_password),
        )
        .children(trouble)
        .child(
            pill_row().child(
                button(id("connect"), connect)
                    .named(spoken([connect, info.name]))
                    .kind(ButtonKind::Confirm)
                    .off(busy)
                    .on_press(move |_, window, cx| press(window, cx)),
            ),
        )
        .children(elsewhere.map(|other| {
            let hint = if other.has_to_be_closed {
                CLOSE_FIRST
            } else {
                ONLY_READS
            };
            let label = fill(ui.say(FROM_ELSEWHERE), other.name);
            let or_else = other.or_else.map(|name| fill(ui.say(OR_ELSE), name));
            let hint = fill(ui.say(hint), other.name) + &or_else.unwrap_or_default();
            stack()
                .child(
                    pill_row().child(button(id("elsewhere"), label).off(busy).on_press(
                        move |_, _, cx| {
                            Accounts::sign_in_from_elsewhere(cx, platform);
                        },
                    )),
                )
                .child(note(hint))
        }))
        .into_any_element()
}

fn code_form(
    platform: Platform,
    form: &Form,
    waiting: &Waiting,
    trouble: Option<Warning>,
    busy: bool,
    leave: Button,
    ui: &Ui,
) -> AnyElement {
    let id = |what: &str| format!("{what} {}", platform.info().name);
    let ask = match waiting.code_from {
        CodeFrom::App => APP_CODE,
        CodeFrom::Email => EMAIL_CODE,
    };
    let send = |form: &Form| {
        let form = form.clone();
        move |window: &mut Window, cx: &mut App| {
            if !busy {
                form.enter_code(platform, window, cx);
            }
        }
    };
    let (enter, press) = (send(form), send(form));
    let words = ui.say(if busy { CONNECTING } else { VERIFY });
    let verify = button(id("verify"), words)
        .named(spoken([words, platform.info().name]))
        .kind(ButtonKind::Confirm)
        .off(busy)
        .on_press(move |_, window, cx| press(window, cx));
    stack()
        .child(note(ui.say(ask)))
        .child(
            text_field(id("code"), &form.code, ui.say(CODE_HINT))
                .labeled(ui.say(CODE))
                .of(platform.info().name)
                .on_enter(enter),
        )
        .children(trouble)
        .child(pill_row().child(verify).child(leave))
        .into_any_element()
}

/// Turns a platform on or off, and keeps them in VRX's own order. The last one
/// stays on.
fn turn(platforms: &mut Vec<Platform>, platform: Platform, on: bool) {
    let stays = |one: &Platform| {
        if *one == platform {
            on
        } else {
            platforms.contains(one)
        }
    };
    let after: Vec<Platform> = Platform::ALL.iter().copied().filter(stays).collect();
    if !after.is_empty() {
        *platforms = after;
    }
}

impl Render for AccountsTab {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let store = Store::of(cx);
        let cards = Platform::ALL.iter();
        let cards = cards.map(|platform| self.card(*platform, ui, store));
        let cards = card_grid().children(cards);
        let cards = if self.is_short {
            cards.in_a_step()
        } else {
            cards
        };
        let is_none_on = store.settings.platforms.is_empty();
        let platforms = stack()
            .children(is_none_on.then(|| warning(ui.say(NONE_ON))))
            .child(cards)
            .child(note(ui.say(PASSWORD_STAYS)));
        if self.is_short {
            return platforms;
        }
        platforms
            .children(screens::cards(ui, store))
            .children(Platform::ALL.iter().map(|one| note(not_by(*one, ui))))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn platforms_keep_their_order_and_the_last_one_stays_on() {
        let (first, last) = (Platform::ALL[0], Platform::ALL[Platform::ALL.len() - 1]);
        let mut platforms = vec![last];
        turn(&mut platforms, last, false);
        assert_eq!(platforms, [last]);
        turn(&mut platforms, first, true);
        assert_eq!(platforms, [first, last]);
        turn(&mut platforms, last, false);
        assert_eq!(platforms, [first]);
    }
}
