//! Where the GitHub access token lives: Windows Credential Manager, which
//! encrypts it for the signed-in Windows user.

use keyring::{Entry, Error};
use secrecy::{ExposeSecret, SecretString};

use crate::domain::error::{AppError, Result};

/// Windows shows the credential as "github-token.PRFlow". The uninstaller knows that name too.
const USER: &str = "github-token";

pub trait TokenStore: Send + Sync {
    fn load(&self) -> Result<Option<SecretString>>;
    fn save(&self, token: &SecretString) -> Result<()>;
    fn clear(&self) -> Result<()>;
}

pub struct WindowsTokenStore {
    service: String,
}

impl WindowsTokenStore {
    pub fn new(service: impl Into<String>) -> Self {
        Self {
            service: service.into(),
        }
    }

    fn entry(&self) -> Result<Entry> {
        Entry::new(&self.service, USER).map_err(unavailable)
    }
}

/// Keyring's messages name the problem and never the secret.
fn unavailable(error: Error) -> AppError {
    AppError::storage(format!("Windows Credential Manager did not respond ({error})."))
}

impl TokenStore for WindowsTokenStore {
    fn load(&self) -> Result<Option<SecretString>> {
        match self.entry()?.get_password() {
            Ok(token) => Ok(Some(token.into())),
            Err(Error::NoEntry) => Ok(None),
            Err(error) => Err(unavailable(error)),
        }
    }

    fn save(&self, token: &SecretString) -> Result<()> {
        self.entry()?.set_password(token.expose_secret()).map_err(unavailable)
    }

    fn clear(&self) -> Result<()> {
        match self.entry()?.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(error) => Err(unavailable(error)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Uses the real Credential Manager under a name of its own, and cleans up.
    #[test]
    fn windows_credential_manager_round_trip() {
        let store = WindowsTokenStore::new("PRFlow (automated test)");
        store.clear().unwrap();
        assert!(store.load().unwrap().is_none());

        store.save(&"first".into()).unwrap();
        store.save(&"second".into()).unwrap();
        assert_eq!(store.load().unwrap().unwrap().expose_secret(), "second");

        store.clear().unwrap();
        store.clear().expect("clearing twice is fine");
        assert!(store.load().unwrap().is_none());
    }

    #[test]
    fn the_uninstaller_deletes_the_credential_by_the_same_name() {
        let hooks = include_str!("../../installer-hooks.nsh");
        assert!(hooks.contains(&format!("CredDeleteW(w \"{USER}.PRFlow\", i 1, i 0)")));
    }
}
