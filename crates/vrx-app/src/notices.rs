//! The computer's own notifications.

use gpui::App;

use crate::alerts::{self, About};

pub use system::Notices;

/// The computer keeps this many of VRX's alerts to look back at. Older ones go.
const KEPT: usize = 20;

/// The user pressed one of them.
fn pressed(tag: &str, cx: &mut App) {
    if let Some(about) = About::of_tag(tag) {
        alerts::pressed(cx, &about);
    }
}

#[cfg(target_os = "macos")]
mod system {
    use std::{
        collections::VecDeque,
        sync::{Mutex, PoisonError},
    };

    use gpui::{App, SystemNotification};

    use super::{KEPT, pressed};
    use crate::alerts::Alert;

    /// The names of the ones that the computer keeps, the oldest first.
    #[derive(Default)]
    pub struct Notices(Mutex<VecDeque<String>>);

    impl Notices {
        pub fn show(&self, alert: &Alert, cx: &App) {
            // Only now, because the first word about alerts makes macOS ask the user.
            cx.on_system_notification_response(|response, cx| {
                // GPUI is still busy telling.
                cx.spawn(async move |cx| cx.update(|cx| pressed(&response.tag, cx)))
                    .detach();
            });
            let tag = alert.about.tag();
            let mut kept = self.0.lock().unwrap_or_else(PoisonError::into_inner);
            kept.retain(|one| *one != tag);
            kept.push_back(tag.clone());
            while kept.len() > KEPT {
                if let Some(oldest) = kept.pop_front() {
                    cx.dismiss_system_notification(&oldest);
                }
            }
            cx.show_system_notification(SystemNotification {
                tag: tag.into(),
                title: alert.title.clone().into(),
                body: alert.says.clone().into(),
                actions: Vec::new(),
            });
        }
    }
}

/// GPUI has these on Linux, too, but there a newer one does not take the place of an older
/// one, none ever goes, and a name can contain what a desktop reads as more than letters.
#[cfg(not(any(windows, target_os = "macos")))]
mod system {
    use std::{
        collections::{HashMap, VecDeque},
        pin::pin,
        sync::{Mutex, PoisonError},
        thread,
    };

    use async_channel::{Receiver, Sender};
    use futures_lite::StreamExt;
    use gpui::App;
    use zbus::{Connection, proxy, zvariant::Value};

    use super::{KEPT, pressed};
    use crate::{
        alerts::Alert,
        logbook,
        start::{IDENTITY, NAME, may_come_forward},
    };

    /// What happens when somebody presses the notification itself.
    const PRESSED: &str = "default";
    /// The desktop decides how long one shows.
    const AS_ALWAYS: i32 = -1;

    /// Shows them on a thread of its own, from the first one on.
    #[derive(Default)]
    pub struct Notices(Mutex<Option<Sender<Notice>>>);

    struct Notice {
        tag: String,
        title: String,
        says: String,
    }

    impl Notices {
        pub fn show(&self, alert: &Alert, cx: &App) {
            let notice = Notice {
                tag: alert.about.tag(),
                title: alert.title.clone(),
                says: alert.says.clone(),
            };
            let mut shows = self.0.lock().unwrap_or_else(PoisonError::into_inner);
            let is_open = |shows: &&Sender<Notice>| !shows.is_closed();
            let shows = match shows.as_ref().filter(is_open) {
                Some(shows) => shows,
                None => shows.insert(begin(cx)),
            };
            shows.try_send(notice).ok();
        }
    }

    fn begin(cx: &App) -> Sender<Notice> {
        let (shows, notices) = async_channel::unbounded();
        let (say, heard) = async_channel::unbounded::<String>();
        thread::spawn(move || {
            if zbus::block_on(live(notices, &say)).is_err() {
                logbook::write("The desktop did not show an alert");
            }
        });
        cx.spawn(async move |cx| {
            while let Ok(tag) = heard.recv().await {
                cx.update(|cx| pressed(&tag, cx));
            }
        })
        .detach();
        shows
    }

    enum News {
        Show(Notice),
        /// Comes right before the press it belongs to.
        MayComeForward(u32, String),
        Pressed(u32),
        Gone(u32),
    }

    async fn live(notices: Receiver<Notice>, say: &Sender<String>) -> zbus::Result<()> {
        let bus = Connection::session().await?;
        let desktop = NotificationsProxy::new(&bus).await?;
        let reads_markup = desktop.capabilities().await?;
        let reads_markup = reads_markup.iter().any(|one| one == "body-markup");
        let pressed = desktop.receive_pressed().await?.filter_map(|signal| {
            let about = signal.args().ok()?;
            (about.what == PRESSED).then_some(News::Pressed(about.id))
        });
        let tokens = desktop.receive_token().await?;
        let tokens = tokens.filter_map(|signal| {
            let about = signal.args().ok()?;
            Some(News::MayComeForward(about.id, about.token.to_owned()))
        });
        let gone = desktop.receive_gone().await?;
        let gone = gone.filter_map(|signal| Some(News::Gone(signal.args().ok()?.id)));
        let mut news = pin!(notices.map(News::Show).or(tokens).or(pressed).or(gone));

        // The ones the computer keeps with their names, the oldest first.
        let mut kept = VecDeque::<(u32, String)>::new();
        while let Some(news) = news.next().await {
            match news {
                News::Show(Notice { tag, title, says }) => {
                    let same = kept.iter().position(|(_, one)| *one == tag);
                    let same = same.and_then(|same| kept.remove(same));
                    let says = if reads_markup { plain(&says) } else { says };
                    let id = desktop
                        .show(
                            NAME,
                            same.map_or(0, |(id, _)| id),
                            "",
                            &title,
                            &says,
                            &[PRESSED, NAME],
                            // It gets the name and the picture that VRX has in the menu.
                            HashMap::from([("desktop-entry", Value::from(IDENTITY))]),
                            AS_ALWAYS,
                        )
                        .await?;
                    kept.push_back((id, tag));
                    while kept.len() > KEPT {
                        if let Some((oldest, _)) = kept.pop_front() {
                            desktop.close(oldest).await.ok();
                        }
                    }
                }
                News::MayComeForward(id, token) => {
                    if kept.iter().any(|(one, _)| *one == id) {
                        may_come_forward(token);
                    }
                }
                News::Pressed(id) => {
                    if let Some((_, tag)) = kept.iter().find(|(one, _)| *one == id) {
                        say.try_send(tag.clone()).ok();
                    }
                }
                News::Gone(id) => kept.retain(|(one, _)| *one != id),
            }
        }
        Ok(())
    }

    /// Words that a desktop reads as just that.
    fn plain(words: &str) -> String {
        let words = words.replace('&', "&amp;");
        words.replace('<', "&lt;").replace('>', "&gt;")
    }

    #[proxy(
        interface = "org.freedesktop.Notifications",
        default_service = "org.freedesktop.Notifications",
        default_path = "/org/freedesktop/Notifications",
        gen_blocking = false
    )]
    trait Notifications {
        #[zbus(name = "GetCapabilities")]
        fn capabilities(&self) -> zbus::Result<Vec<String>>;

        #[expect(clippy::too_many_arguments, reason = "every desktop wants them so")]
        #[zbus(name = "Notify")]
        fn show(
            &self,
            app: &str,
            instead_of: u32,
            icon: &str,
            title: &str,
            says: &str,
            actions: &[&str],
            hints: HashMap<&str, Value<'_>>,
            goes_after: i32,
        ) -> zbus::Result<u32>;

        #[zbus(name = "CloseNotification")]
        fn close(&self, id: u32) -> zbus::Result<()>;

        #[zbus(signal, name = "ActionInvoked")]
        fn pressed(&self, id: u32, what: &str) -> zbus::Result<()>;

        #[zbus(signal, name = "ActivationToken")]
        fn token(&self, id: u32, token: &str) -> zbus::Result<()>;

        #[zbus(signal, name = "NotificationClosed")]
        fn gone(&self, id: u32, why: u32) -> zbus::Result<()>;
    }

    #[cfg(test)]
    mod tests {
        #[test]
        fn a_name_is_only_letters_to_the_desktop() {
            assert_eq!(super::plain("<b>A & B</b>"), "&lt;b&gt;A &amp; B&lt;/b&gt;");
        }
    }
}

/// GPUI has these on Windows, too, but only without a sound.
#[cfg(windows)]
mod system {
    use std::{
        collections::VecDeque,
        hash::{DefaultHasher, Hash, Hasher},
        io,
        sync::{Mutex, PoisonError},
    };

    use async_channel::Sender;
    use gpui::App;
    use windows::{
        Data::Xml::Dom::XmlDocument,
        Foundation::TypedEventHandler,
        UI::Notifications::{ToastNotification, ToastNotificationManager, ToastNotifier},
        core::{IInspectable, Result, h},
    };
    use windows_registry::CURRENT_USER;

    use super::{KEPT, pressed};
    use crate::{
        alerts::Alert,
        logbook,
        start::{IDENTITY, NAME},
    };

    #[derive(Default)]
    pub struct Notices(Mutex<Shown>);

    #[derive(Default)]
    struct Shown {
        by: Option<By>,
        /// The ones that the computer keeps with their names, the oldest first. While
        /// one is here, VRX hears when it is pressed.
        kept: VecDeque<(String, ToastNotification)>,
    }

    #[derive(Clone)]
    struct By {
        notifier: ToastNotifier,
        /// Takes the name of one that was pressed.
        pressed: Sender<String>,
    }

    impl Notices {
        pub fn show(&self, alert: &Alert, cx: &App) {
            if let Err(error) = self.try_show(alert, cx) {
                logbook::write_why("Windows did not show an alert", &io::Error::from(error));
            }
        }

        fn try_show(&self, alert: &Alert, cx: &App) -> Result<()> {
            let mut shown = self.0.lock().unwrap_or_else(PoisonError::into_inner);
            let by = match &shown.by {
                Some(by) => by.clone(),
                None => shown.by.insert(By::new(cx)?).clone(),
            };
            let tag = alert.about.tag();
            let toast = ToastNotification::CreateToastNotification(&written(alert)?)?;
            // Another one with this name takes its place.
            toast.SetTag(&short(&tag).into())?;
            let (name, press) = (tag.clone(), by.pressed);
            let hears = move |_: windows::core::Ref<'_, ToastNotification>,
                              _: windows::core::Ref<'_, IInspectable>| {
                press.try_send(name.clone()).ok();
                Ok(())
            };
            toast.Activated(&TypedEventHandler::new(hears))?;
            by.notifier.Show(&toast)?;
            shown.kept.retain(|(one, _)| *one != tag);
            shown.kept.push_back((tag, toast));
            while shown.kept.len() > KEPT {
                if let Some((_, oldest)) = shown.kept.pop_front() {
                    by.notifier.Hide(&oldest).ok();
                }
            }
            Ok(())
        }
    }

    impl By {
        fn new(cx: &App) -> Result<Self> {
            // Without a name there, Windows shows nothing.
            let place = format!(r"Software\Classes\AppUserModelId\{IDENTITY}");
            CURRENT_USER
                .create(place)?
                .set_string("DisplayName", NAME)?;
            let notifier = ToastNotificationManager::CreateToastNotifierWithId(&IDENTITY.into())?;
            let (say, heard) = async_channel::unbounded::<String>();
            // Windows tells it on a thread of its own.
            cx.spawn(async move |cx| {
                while let Ok(tag) = heard.recv().await {
                    cx.update(|cx| pressed(&tag, cx));
                }
            })
            .detach();
            Ok(Self {
                notifier,
                pressed: say,
            })
        }
    }

    /// Windows takes no names longer than 64 letters.
    fn short(tag: &str) -> String {
        let mut hasher = DefaultHasher::new();
        tag.hash(&mut hasher);
        format!("{:016x}", hasher.finish())
    }

    /// What Windows shows. As long as this says nothing about a sound, it plays the
    /// one that the user chose for notifications.
    fn written(alert: &Alert) -> Result<XmlDocument> {
        let document = XmlDocument::new()?;
        let toast = document.CreateElement(h!("toast"))?;
        document.AppendChild(&toast)?;
        let visual = document.CreateElement(h!("visual"))?;
        toast.AppendChild(&visual)?;
        let binding = document.CreateElement(h!("binding"))?;
        binding.SetAttribute(h!("template"), h!("ToastGeneric"))?;
        visual.AppendChild(&binding)?;
        for words in [&alert.title, &alert.says] {
            let line = document.CreateElement(h!("text"))?;
            line.SetInnerText(&words.into())?;
            binding.AppendChild(&line)?;
        }
        Ok(document)
    }
}
