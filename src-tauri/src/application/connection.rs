//! Connecting and disconnecting the GitHub account.

use chrono::Utc;
use secrecy::{ExposeSecret, SecretString};
use serde::Serialize;

use super::context::AppContext;
use crate::domain::error::{AppError, Result};
use crate::infrastructure::persistence::account;

/// Far longer than any GitHub token, and still something Credential Manager can hold.
const LONGEST_TOKEN: usize = 512;

/// How much a token can see depends on its kind.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TokenKind {
    /// Covers one owner. Of everyone else it sees only what is public.
    FineGrained,
    /// Covers all that the account can see, unless an organization refuses it.
    Classic,
}

impl TokenKind {
    fn of(token: &SecretString) -> Self {
        if token.expose_secret().starts_with("github_pat_") {
            Self::FineGrained
        } else {
            Self::Classic
        }
    }
}

/// What the window may know about the connection. The token is not part of it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Connection {
    pub is_connected: bool,
    pub login: Option<String>,
    pub name: Option<String>,
    pub token_kind: Option<TokenKind>,
    /// GitHub refused the stored token, for example because it expired.
    pub is_token_rejected: bool,
}

pub fn current(ctx: &AppContext) -> Result<Connection> {
    let Some(account) = ctx.db.with(|c| account::load(c))? else {
        return Ok(Connection::default());
    };
    let Some(token) = ctx.tokens.load()? else {
        return Ok(Connection::default()); // removed in Windows' own Credential Manager
    };
    Ok(Connection {
        is_connected: true,
        login: Some(account.login),
        name: account.name,
        token_kind: Some(TokenKind::of(&token)),
        is_token_rejected: account.is_token_rejected,
    })
}

/// Checks the token with GitHub, then stores it. A refused token changes nothing.
pub async fn connect(ctx: &AppContext, token: SecretString) -> Result<Connection> {
    let token = well_formed(&token)?;
    let user = ctx.github.authenticated_user(&token).await?;
    ctx.tokens.save(&token)?;
    ctx.db.with(|c| account::save(c, &user, Utc::now()))?;
    current(ctx)
}

fn well_formed(token: &SecretString) -> Result<SecretString> {
    let token = token.expose_secret().trim();
    if token.is_empty() {
        return Err(AppError::validation("Paste a GitHub token first."));
    }
    if token.len() > LONGEST_TOKEN || !token.bytes().all(|b| b.is_ascii_graphic()) {
        return Err(AppError::validation(
            "That does not look like a GitHub token. Copy it again, without any text around it.",
        ));
    }
    Ok(token.into())
}

/// Forgets the token and the account. Pull requests, notes and labels stay.
pub fn disconnect(ctx: &AppContext) -> Result<Connection> {
    ctx.tokens.clear()?;
    ctx.db.with(|c| account::clear(c))?;
    Ok(Connection::default())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::error::ErrorKind;
    use crate::test_support::{TOKEN, World};
    use serde_json::json;
    use wiremock::matchers::{header, path};
    use wiremock::{Mock, ResponseTemplate};

    async fn accept(world: &World, token: &str, login: &str) {
        Mock::given(path("/user"))
            .and(header("authorization", format!("Bearer {token}")))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "id": 7, "login": login, "name": null })))
            .mount(&world.server)
            .await;
    }

    async fn reject_everything_else(world: &World) {
        Mock::given(path("/user"))
            .respond_with(ResponseTemplate::new(401).set_body_json(json!({ "message": "Bad credentials" })))
            .with_priority(200)
            .mount(&world.server)
            .await;
    }

    fn stored(world: &World) -> Option<String> {
        world.ctx.tokens.load().unwrap().map(|t| t.expose_secret().to_owned())
    }

    #[tokio::test]
    async fn valid_token_is_stored_and_account_shown() {
        let world = World::disconnected().await;
        accept(&world, "good-token", "mona").await;
        assert_eq!(current(&world.ctx).unwrap(), Connection::default());

        let connection = connect(&world.ctx, "good-token".into()).await.unwrap();
        assert!(connection.is_connected);
        assert_eq!(connection.login.as_deref(), Some("mona"));
        assert_eq!(current(&world.ctx).unwrap(), connection);
        assert_eq!(stored(&world).as_deref(), Some("good-token"));
    }

    #[tokio::test]
    async fn tells_the_kinds_of_token_apart() {
        for (token, kind) in [
            ("github_pat_TESTONLY", TokenKind::FineGrained),
            ("ghp_TESTONLY", TokenKind::Classic),
            ("0123456789abcdef0123456789abcdef01234567", TokenKind::Classic), // the form they had until 2021
        ] {
            let world = World::disconnected().await;
            accept(&world, token, "mona").await;
            assert_eq!(current(&world.ctx).unwrap().token_kind, None);
            connect(&world.ctx, token.into()).await.unwrap();
            assert_eq!(current(&world.ctx).unwrap().token_kind, Some(kind), "{token}");
        }
    }

    #[tokio::test]
    async fn surrounding_whitespace_is_trimmed() {
        let world = World::disconnected().await;
        accept(&world, "good-token", "mona").await;
        connect(&world.ctx, "  good-token\r\n".into()).await.unwrap();
        assert_eq!(stored(&world).as_deref(), Some("good-token"));
    }

    #[tokio::test]
    async fn rejected_token_is_not_stored_and_the_old_account_stays() {
        let world = World::disconnected().await;
        accept(&world, "good-token", "mona").await;
        reject_everything_else(&world).await;
        let before = connect(&world.ctx, "good-token".into()).await.unwrap();

        let error = connect(&world.ctx, "bad-token".into()).await.unwrap_err();
        assert_eq!(error.kind, ErrorKind::Unauthorized);
        assert_eq!(current(&world.ctx).unwrap(), before);
        assert_eq!(stored(&world).as_deref(), Some("good-token"));
    }

    #[tokio::test]
    async fn empty_or_malformed_token_is_refused_without_a_request() {
        let world = World::disconnected().await;
        for token in ["", "   ", "two words", "line\nbreak", "naïve", &"x".repeat(600)] {
            let error = connect(&world.ctx, token.into()).await.unwrap_err();
            assert_eq!(error.kind, ErrorKind::Validation, "{token:?}");
        }
        assert!(world.server.received_requests().await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_new_token_clears_the_rejected_flag() {
        let world = World::connected().await;
        world
            .ctx
            .db
            .with(|c| crate::infrastructure::persistence::account::set_token_rejected(c, true))
            .unwrap();
        assert!(current(&world.ctx).unwrap().is_token_rejected);

        accept(&world, "good-token", "mona").await;
        assert!(
            !connect(&world.ctx, "good-token".into())
                .await
                .unwrap()
                .is_token_rejected
        );
    }

    #[tokio::test]
    async fn disconnect_removes_the_token_but_keeps_local_data() {
        let world = World::connected().await;
        assert_eq!(disconnect(&world.ctx).unwrap(), Connection::default());
        assert_eq!(current(&world.ctx).unwrap(), Connection::default());
        assert_eq!(stored(&world), None);
        assert_eq!(world.count("SELECT count(*) FROM monitored_repositories"), 1);
    }

    #[tokio::test]
    async fn connection_json_never_contains_the_token() {
        let world = World::connected().await;
        let json = serde_json::to_string(&current(&world.ctx).unwrap()).unwrap();
        assert!(json.contains("mona"));
        assert!(!json.contains(TOKEN));
    }
}
