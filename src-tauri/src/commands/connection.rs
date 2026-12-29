use secrecy::SecretString;
use serde::Deserialize;
use tauri::State;

use super::{AppState, open_in_browser};
use crate::application::connection::{self, Connection};
use crate::domain::error::Result;

/// GitHub's pages about tokens. The forms open with just what PRFlow needs filled in.
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TokenPage {
    NewFineGrained,
    NewClassic,
    /// The list, where a classic token is authorized for single sign-on.
    ClassicTokens,
}

impl TokenPage {
    fn address(self) -> &'static str {
        match self {
            Self::NewFineGrained => {
                "https://github.com/settings/personal-access-tokens/new\
                    ?name=PRFlow&description=Lets+PRFlow+read+pull+requests&expires_in=90&pull_requests=read"
            }
            Self::NewClassic => "https://github.com/settings/tokens/new?description=PRFlow&scopes=repo",
            Self::ClassicTokens => "https://github.com/settings/tokens",
        }
    }
}

#[tauri::command]
pub async fn get_connection(state: State<'_, AppState>) -> Result<Connection> {
    connection::current(state.ctx()?)
}

/// The only command that receives the token. None returns it.
#[tauri::command]
pub async fn connect_github(state: State<'_, AppState>, token: SecretString) -> Result<Connection> {
    let services = state.services()?;
    let connection = connection::connect(&services.ctx, token).await?;
    services.scheduler.request_sync();
    Ok(connection)
}

#[tauri::command]
pub async fn disconnect_github(state: State<'_, AppState>) -> Result<Connection> {
    let services = state.services()?;
    let connection = connection::disconnect(&services.ctx)?;
    services.scheduler.replan();
    Ok(connection)
}

#[tauri::command]
pub async fn open_token_page(page: TokenPage) -> Result<()> {
    open_in_browser(page.address())
}

#[cfg(test)]
mod tests {
    use super::super::github_page;
    use super::*;

    #[test]
    fn token_pages_ask_for_what_prflow_needs_and_nothing_else() {
        let address = |page: &str| serde_json::from_value::<TokenPage>(page.into()).map(TokenPage::address);
        assert_eq!(
            address("new_fine_grained").unwrap(),
            "https://github.com/settings/personal-access-tokens/new\
                ?name=PRFlow&description=Lets+PRFlow+read+pull+requests&expires_in=90&pull_requests=read"
        );
        assert_eq!(
            address("new_classic").unwrap(),
            "https://github.com/settings/tokens/new?description=PRFlow&scopes=repo"
        );
        assert_eq!(address("classic_tokens").unwrap(), "https://github.com/settings/tokens");
        assert!(address("https://github.com/acme").is_err());
        for page in [
            TokenPage::NewFineGrained,
            TokenPage::NewClassic,
            TokenPage::ClassicTokens,
        ] {
            assert!(github_page(page.address()).is_ok());
        }
    }
}
