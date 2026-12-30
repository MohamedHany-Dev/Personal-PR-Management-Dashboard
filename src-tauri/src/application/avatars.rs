//! Brings in the pictures people have on GitHub.

use chrono::{TimeDelta, Utc};

use super::context::AppContext;
use super::sync::in_parallel;
use crate::domain::error::{ErrorKind, Result};
use crate::infrastructure::github::Avatar;
use crate::infrastructure::persistence::avatars::{self, Due};

/// How long a picture is taken as current. GitHub does not tell when someone chooses another one.
const CURRENT_FOR: TimeDelta = TimeDelta::days(1);

/// Asks GitHub for the pictures of everyone the window shows, as far as it is time to.
/// Fails only when that is pointless for all of them.
pub async fn refresh(ctx: &AppContext) -> Result<()> {
    let due = ctx.db.with(|c| avatars::due(c, Utc::now() - CURRENT_FOR))?;
    in_parallel(due.into_iter().map(|avatar| ask(ctx, avatar))).await
}

async fn ask(ctx: &AppContext, Due { login, url, etag }: Due) -> Result<()> {
    match ctx.github.avatar(&url, etag.as_deref()).await {
        Ok(Avatar::NotModified) => ctx.db.with(|c| avatars::mark_checked(c, &login, Utc::now())),
        Ok(Avatar::Found { image, etag }) => ctx
            .db
            .with(|c| avatars::save(c, &login, image.as_deref(), etag.as_deref(), Utc::now())),
        Err(error) if error.kind == ErrorKind::Offline => Err(error),
        Err(_) => Ok(()), // the others may still work, and the next sync asks for this one again
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::avatar::{AvatarUrls, data_url};
    use crate::infrastructure::github::GitHubClient;
    use crate::infrastructure::persistence::pull_requests;
    use crate::test_support::{World, png, pull_request, server_that_hangs_up};
    use wiremock::matchers::{header, header_exists, path};
    use wiremock::{Mock, ResponseTemplate};

    /// An open pull request for each of these people, with a picture at `/their login`.
    async fn world_with(people: &[&str]) -> World {
        let world = World::connected().await;
        let urls: AvatarUrls = people
            .iter()
            .map(|login| (login.to_string(), format!("{}/{login}?v=4", world.server.uri())))
            .collect();
        world
            .ctx
            .db
            .write(|c| {
                for (number, login) in (1..).zip(people) {
                    let mut pr = pull_request(number);
                    pr.author = Some(login.to_string());
                    pull_requests::save(c, 1, &pr, Some(&[]), Utc::now())?;
                }
                avatars::note(c, &urls)
            })
            .unwrap();
        world
    }

    async fn answer(world: &World, login: &str, response: ResponseTemplate) {
        Mock::given(path(format!("/{login}")))
            .respond_with(response)
            .mount(&world.server)
            .await;
    }

    fn picture(size: u32) -> ResponseTemplate {
        ResponseTemplate::new(200)
            .set_body_raw(png(size), "image/png")
            .insert_header("etag", "\"p1\"")
    }

    async fn requested(world: &World) -> Vec<String> {
        let requests = world.server.received_requests().await.unwrap();
        let mut paths: Vec<String> = requests.iter().map(|r| r.url.path()[1..].to_owned()).collect();
        paths.sort();
        paths
    }

    fn shown(world: &World) -> Vec<String> {
        let items = world.ctx.db.with(|c| avatars::list(c)).unwrap();
        items.into_iter().map(|item| item.login).collect()
    }

    fn let_a_day_pass(world: &World) {
        let earlier = "UPDATE avatars SET checked_at = strftime('%Y-%m-%dT%H:%M:%SZ', checked_at, '-25 hours')";
        world.ctx.db.with(|c| Ok(c.execute(earlier, [])?)).unwrap();
    }

    #[tokio::test]
    async fn downloads_each_picture_once() {
        let world = world_with(&["ana", "ben"]).await;
        answer(&world, "ana", picture(80)).await;
        answer(&world, "ben", picture(420)).await; // made up by GitHub

        refresh(&world.ctx).await.unwrap();
        refresh(&world.ctx).await.unwrap();
        assert_eq!(requested(&world).await, ["ana", "ben"]);
        assert_eq!(shown(&world), ["ana"]);
    }

    #[tokio::test]
    async fn asks_a_day_later_whether_a_picture_is_still_the_same() {
        let world = world_with(&["ana", "ben"]).await;
        answer(&world, "ana", picture(80)).await;
        answer(&world, "ben", picture(80)).await;
        refresh(&world.ctx).await.unwrap();

        world.server.reset().await;
        let_a_day_pass(&world);
        Mock::given(path("/ana"))
            .and(header("if-none-match", "\"p1\""))
            .respond_with(ResponseTemplate::new(304))
            .mount(&world.server)
            .await;
        let another = b"GIF89a another one".to_vec();
        Mock::given(path("/ben"))
            .and(header_exists("if-none-match"))
            .respond_with(ResponseTemplate::new(200).set_body_raw(another.clone(), "image/gif"))
            .mount(&world.server)
            .await;
        refresh(&world.ctx).await.unwrap();
        refresh(&world.ctx).await.unwrap();

        assert_eq!(requested(&world).await, ["ana", "ben"], "once more, not twice");
        let items = world.ctx.db.with(|c| avatars::list(c)).unwrap();
        let images: Vec<Option<String>> = items.into_iter().map(|item| Some(item.image)).collect();
        assert_eq!(images, [data_url(&png(80)), data_url(&another)]);
    }

    #[tokio::test]
    async fn one_that_fails_keeps_what_it_has_and_does_not_stop_the_others() {
        let world = world_with(&["ana", "ben", "carl"]).await;
        answer(&world, "ana", picture(80)).await;
        refresh(&world.ctx).await.unwrap(); // the others are answered with 404
        assert_eq!(shown(&world), ["ana"]);

        world.server.reset().await;
        let_a_day_pass(&world);
        answer(&world, "ana", ResponseTemplate::new(500)).await;
        answer(&world, "ben", ResponseTemplate::new(403)).await;
        answer(&world, "carl", picture(80)).await;
        refresh(&world.ctx).await.unwrap();
        assert_eq!(requested(&world).await, ["ana", "ben", "carl"], "tried again");
        assert_eq!(shown(&world), ["ana", "carl"]);
    }

    #[tokio::test]
    async fn gives_up_without_a_connection_and_tries_again_later() {
        let mut world = world_with(&["ana", "ben"]).await;
        let nobody = server_that_hangs_up().await;
        world.ctx.github = GitHubClient::new(nobody.parse().unwrap()).unwrap();
        let move_all = "UPDATE avatars SET url = ?1 || '/' || login";
        world.ctx.db.with(|c| Ok(c.execute(move_all, [nobody])?)).unwrap();

        let error = refresh(&world.ctx).await.unwrap_err();
        assert_eq!(error.kind, ErrorKind::Offline);
        assert_eq!(world.count("SELECT count(*) FROM avatars WHERE checked_at IS NULL"), 2);
    }

    #[tokio::test]
    async fn asks_about_people_who_have_nothing_open_while_the_recent_activity_shows_them() {
        let world = world_with(&["ana", "ben"]).await;
        answer(&world, "ana", picture(80)).await;
        answer(&world, "ben", picture(80)).await;
        refresh(&world.ctx).await.unwrap();
        let_a_day_pass(&world);
        world
            .ctx
            .db
            .with(|c| pull_requests::mark_closed(c, 1002, Utc::now()))
            .unwrap();

        refresh(&world.ctx).await.unwrap();
        assert_eq!(requested(&world).await, ["ana", "ana", "ben", "ben"]);
        assert_eq!(shown(&world), ["ana", "ben"]);
    }
}
