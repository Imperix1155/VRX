//! Where sign-ins are kept while VRX is closed: the computer's own credential
//! store, never a file.

use std::{
    collections::BTreeMap,
    sync::{Mutex, MutexGuard, PoisonError},
};

use keyring::{Entry, Error};
use serde::{Deserialize, Serialize};
use vrx_core::{Platform, Secret};
use zeroize::Zeroizing;

use crate::account::{Account, Session};

/// The store did not open, or refused.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct VaultClosed;

/// Holds at most one sign-in per platform. The system may ask the user before it
/// answers, so call it away from the window.
pub trait Vault: Send + Sync {
    fn load(&self, platform: Platform) -> Result<Option<Session>, VaultClosed>;
    fn save(&self, platform: Platform, session: &Session) -> Result<(), VaultClosed>;
    /// Forgetting what is not there is fine.
    fn forget(&self, platform: Platform) -> Result<(), VaultClosed>;
}

/// The system's: Keychain on macOS, Credential Manager on Windows, Secret Service
/// on Linux.
pub struct SystemVault {
    service: &'static str,
}

impl SystemVault {
    /// `service` is what the store lists the sign-ins under.
    pub const fn new(service: &'static str) -> Self {
        Self { service }
    }

    fn entry(&self, platform: Platform) -> Result<Entry, VaultClosed> {
        entry(self.service, platform.info().name).map_err(|_| VaultClosed)
    }
}

#[cfg(any(windows, target_os = "macos"))]
fn entry(service: &str, user: &str) -> keyring::Result<Entry> {
    Entry::new(service, user)
}

/// On Linux another program is the store, which may open after VRX or start again. `keyring`
/// looks for it only once, so this looks each time.
#[cfg(not(any(windows, target_os = "macos")))]
fn entry(service: &str, user: &str) -> keyring::Result<Entry> {
    use keyring_core::api::CredentialStoreApi;
    let store = zbus_secret_service_keyring_store::Store::new()?;
    let inner = store.build(service, user, None)?;
    Ok(Entry { inner })
}

#[derive(Serialize)]
struct Written<'a> {
    id: &'a str,
    name: &'a str,
    key: &'a str,
}

#[derive(Deserialize)]
struct Read {
    id: String,
    name: String,
    key: Secret,
}

fn written(session: &Session) -> Result<Zeroizing<Vec<u8>>, VaultClosed> {
    let written = Written {
        id: &session.account.id,
        name: &session.account.name,
        key: session.key.reveal(),
    };
    let written = serde_json::to_vec(&written).map_err(|_| VaultClosed)?;
    Ok(Zeroizing::new(written))
}

/// `None` when it is not something VRX wrote. Signing in again replaces it.
fn read(written: &[u8]) -> Option<Session> {
    let Read { id, name, key } = serde_json::from_slice(written).ok()?;
    let account = Account { id, name };
    Some(Session { account, key })
}

impl Vault for SystemVault {
    fn load(&self, platform: Platform) -> Result<Option<Session>, VaultClosed> {
        match self.entry(platform)?.get_secret() {
            Ok(written) => Ok(read(&Zeroizing::new(written))),
            Err(Error::NoEntry) => Ok(None),
            Err(_) => Err(VaultClosed),
        }
    }

    fn save(&self, platform: Platform, session: &Session) -> Result<(), VaultClosed> {
        let written = written(session)?;
        let entry = self.entry(platform)?;
        entry.set_secret(&written).map_err(|_| VaultClosed)
    }

    fn forget(&self, platform: Platform) -> Result<(), VaultClosed> {
        match self.entry(platform)?.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(_) => Err(VaultClosed),
        }
    }
}

/// Forgets everything when VRX closes, for pictures and tests.
#[derive(Default)]
pub struct MemoryVault(Mutex<BTreeMap<Platform, Session>>);

impl MemoryVault {
    fn sessions(&self) -> MutexGuard<'_, BTreeMap<Platform, Session>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl Vault for MemoryVault {
    fn load(&self, platform: Platform) -> Result<Option<Session>, VaultClosed> {
        Ok(self.sessions().get(&platform).cloned())
    }

    fn save(&self, platform: Platform, session: &Session) -> Result<(), VaultClosed> {
        self.sessions().insert(platform, session.clone());
        Ok(())
    }

    fn forget(&self, platform: Platform) -> Result<(), VaultClosed> {
        self.sessions().remove(&platform);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn session() -> Session {
        Session {
            account: Account {
                id: "usr_00000000-0000-4000-8000-000000000001".into(),
                name: "ミカ \"M\"".into(),
            },
            key: Secret::new("auth=a; twoFactorAuth=b"),
        }
    }

    #[test]
    fn a_sign_in_comes_back_as_it_was() {
        let written = written(&session()).expect("it can be written");
        assert_eq!(read(&written), Some(session()));
    }

    #[test]
    fn what_vrx_did_not_write_is_no_sign_in() {
        for written in ["", "null", "{}", r#"{"id":"a","name":"b"}"#, "\u{0}"] {
            assert_eq!(read(written.as_bytes()), None, "{written:?}");
        }
    }

    /// Windows keeps at most 2560 bytes. A real sign-in has under 1000.
    #[test]
    fn a_long_sign_in_fits_on_windows() {
        let mut long = session();
        long.key = Secret::new("a".repeat(2000));
        assert!(written(&long).expect("it can be written").len() < 2560);
    }

    fn keeps_one_each(vault: &dyn Vault) {
        let [first, .., last] = Platform::ALL else {
            panic!("there are at least two");
        };
        let mut older = session();
        older.key = Secret::new("older");
        assert_eq!(vault.save(*first, &older), Ok(()));
        assert_eq!(vault.save(*first, &session()), Ok(()));
        assert_eq!(vault.load(*first), Ok(Some(session())));
        assert_eq!(vault.load(*last), Ok(None));
        assert_eq!(vault.forget(*first), Ok(()));
        assert_eq!(vault.forget(*first), Ok(()));
        assert_eq!(vault.load(*first), Ok(None));
    }

    #[test]
    fn each_platform_has_its_own() {
        keeps_one_each(&MemoryVault::default());
    }

    /// CI runs it on Windows. It keeps away from the sign-ins VRX saves.
    #[test]
    #[ignore = "writes to this computer's credential store"]
    fn the_system_keeps_a_sign_in() {
        keeps_one_each(&SystemVault::new("VRX test, safe to delete"));
    }

    /// Run it alone, below `dbus-run-session`, whose `--config-file` names no folder with
    /// services: otherwise D-Bus opens the store when somebody asks. It also needs a home
    /// where there is no store yet.
    #[cfg(target_os = "linux")]
    #[test]
    #[ignore = "needs a session where no credential store runs, and starts one"]
    fn a_store_that_opens_later_is_found() -> std::io::Result<()> {
        use std::process::{Command, Stdio};
        let vault = SystemVault::new("VRX test, safe to delete");
        assert_eq!(vault.load(Platform::ALL[0]), Err(VaultClosed));
        let mut store = Command::new("gnome-keyring-daemon")
            .args(["--foreground", "--unlock", "--components=secrets"])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .spawn()?;
        // The password, which ends where the input does.
        std::io::Write::write_all(&mut store.stdin.take().expect("it is piped"), b"test")?;
        let opens = || (vault.load(Platform::ALL[0]) == Err(VaultClosed)).then(pause);
        let waited = std::iter::from_fn(opens).take(50).count();
        keeps_one_each(&vault);
        store.kill()?;
        store.wait()?;
        assert!((1..50).contains(&waited));
        Ok(())
    }

    #[cfg(target_os = "linux")]
    fn pause() {
        std::thread::sleep(std::time::Duration::from_secs(1) / 10);
    }
}
