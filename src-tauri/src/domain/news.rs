//! What PRFlow tells about pull requests that were opened since it last looked.

use super::pull_request::{PullRequest, is_same_login};

/// Enough for a glance. With more pull requests than that, the last one counts the rest.
const DETAILS: usize = 4;
/// So many repositories fit into a link. Windows takes no more than 5 KB for a whole notification.
const LINKED: usize = 20;

/// A pull request that PRFlow has not seen before.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewPullRequest {
    /// Such as "acme/api".
    pub repository: String,
    pub pull_request: PullRequest,
}

/// The words of a notification, and where it leads.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct News {
    pub title: String,
    /// What is most worth knowing besides the title. The notification center shows no more than
    /// these two until the notification is unfolded.
    pub text: String,
    /// One below the other.
    pub details: Vec<String>,
    /// The page on GitHub that a click opens.
    pub link: String,
}

impl News {
    /// `None` when there is nothing to tell. What `me` opened is no news to them.
    pub fn about(new: &[NewPullRequest], me: Option<&str>) -> Option<Self> {
        let is_mine = |new: &NewPullRequest| is_same_login(new.pull_request.author.as_deref(), me);
        let new: Vec<_> = new.iter().filter(|new| !is_mine(new)).collect();
        match new[..] {
            [] => None,
            [one] => Some(Self::about_one(one)),
            _ => Some(Self::about_several(&new)),
        }
    }

    /// What appears when the user switches the notifications on.
    pub fn example() -> Self {
        Self {
            title: "Notifications are on".into(),
            text: "This is how PRFlow tells you about new pull requests.".into(),
            details: vec!["Click one to open it on GitHub.".into()],
            link: "https://github.com/pulls".into(),
        }
    }

    fn about_one(new: &NewPullRequest) -> Self {
        let pr = &new.pull_request;
        let from = pr.author.as_ref().map(|author| format!(" from {author}"));
        let draft = if pr.is_draft { ", a draft" } else { "" };
        Self {
            title: format!("New pull request{}", from.unwrap_or_default()),
            text: pr.title.clone(),
            details: vec![format!("{} #{}{draft}", new.repository, pr.number)],
            link: pr.url.clone(),
        }
    }

    fn about_several(new: &[&NewPullRequest]) -> Self {
        let named = if new.len() > DETAILS { DETAILS - 1 } else { new.len() };
        let line = |new: &&NewPullRequest| match &new.pull_request {
            PullRequest {
                author: Some(author),
                title,
                ..
            } => format!("{author}: {title}"),
            pr => pr.title.clone(),
        };
        let mut details: Vec<_> = new[..named].iter().map(line).collect();
        if named < new.len() {
            details.push(format!("and {} more", new.len() - named));
        }
        let mut repositories: Vec<_> = new.iter().map(|new| new.repository.as_str()).collect();
        repositories.dedup(); // they come repository by repository
        Self {
            title: format!("{} new pull requests", new.len()),
            text: places(&repositories),
            details,
            link: newest_in(&repositories),
        }
    }
}

fn places(repositories: &[&str]) -> String {
    let first = repositories[0];
    match repositories.len() {
        1 => format!("in {first}"),
        2 => format!("in {first} and {}", repositories[1]),
        count => format!("in {first} and {} other repositories", count - 1),
    }
}

/// GitHub's list of what is open there, with the newest first.
fn newest_in(repositories: &[&str]) -> String {
    let places: String = repositories
        .iter()
        .take(LINKED)
        .map(|name| format!("+repo:{name}"))
        .collect();
    format!("https://github.com/pulls?q=is:open+is:pr+sort:created-desc{places}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::pull_request;

    fn new(number: i64, author: Option<&str>, title: &str) -> NewPullRequest {
        NewPullRequest {
            repository: "acme/api".into(),
            pull_request: PullRequest {
                author: author.map(str::to_owned),
                title: title.into(),
                ..pull_request(number)
            },
        }
    }

    #[test]
    fn one_is_told_with_who_what_and_where() {
        let news = News::about(&[new(12, Some("priya"), "Retry failed payments twice")], Some("mona")).unwrap();
        assert_eq!(news.title, "New pull request from priya");
        assert_eq!(news.text, "Retry failed payments twice");
        assert_eq!(news.details, ["acme/api #12"]);
        assert_eq!(news.link, "https://github.com/acme/api/pull/12");
    }

    #[test]
    fn a_draft_is_called_one_and_an_unknown_author_is_left_out() {
        let mut draft = new(12, None, "Renew certificates early");
        draft.pull_request.is_draft = true;
        let news = News::about(&[draft], Some("mona")).unwrap();
        assert_eq!(news.title, "New pull request");
        assert_eq!(news.text, "Renew certificates early");
        assert_eq!(news.details, ["acme/api #12, a draft"]);
    }

    #[test]
    fn several_are_told_in_one_go() {
        let found = [
            new(12, Some("priya"), "Retry failed payments twice"),
            new(13, Some("tomasz"), "Show totals in the cart"),
            new(14, None, "Improve caching"),
        ];
        let news = News::about(&found, Some("mona")).unwrap();
        assert_eq!(news.title, "3 new pull requests");
        assert_eq!(
            news.details,
            [
                "priya: Retry failed payments twice",
                "tomasz: Show totals in the cart",
                "Improve caching"
            ]
        );
    }

    fn several_in(repositories: &[&str]) -> News {
        let found: Vec<_> = repositories
            .iter()
            .map(|repository| NewPullRequest {
                repository: (*repository).into(),
                ..new(12, Some("priya"), "A")
            })
            .collect();
        News::about(&found, None).unwrap()
    }

    #[test]
    fn several_say_where_they_are() {
        assert_eq!(several_in(&["acme/api", "acme/api"]).text, "in acme/api");
        assert_eq!(
            several_in(&["acme/api", "acme/api", "acme/web"]).text,
            "in acme/api and acme/web"
        );
        assert_eq!(
            several_in(&["acme/api", "acme/web", "acme/web", "globex/shop"]).text,
            "in acme/api and 2 other repositories"
        );
    }

    #[test]
    fn several_lead_to_the_newest_of_their_repositories() {
        assert_eq!(
            several_in(&["acme/api", "acme/api", "acme/web"]).link,
            "https://github.com/pulls?q=is:open+is:pr+sort:created-desc+repo:acme/api+repo:acme/web"
        );
        let many = ["acme/api", "acme/web"].repeat(50);
        assert_eq!(
            several_in(&many).link.matches("repo:").count(),
            20,
            "no endless address"
        );
    }

    #[test]
    fn more_than_fit_are_counted() {
        let found = |count| -> Vec<_> { (1..=count).map(|number| new(number, Some("priya"), "A")).collect() };
        let details = |count| News::about(&found(count), None).unwrap().details;
        assert_eq!(details(4), ["priya: A"; 4]);
        assert_eq!(details(5), ["priya: A", "priya: A", "priya: A", "and 2 more"]);
        assert_eq!(News::about(&found(40), None).unwrap().title, "40 new pull requests");
    }

    #[test]
    fn what_the_user_opened_is_no_news_to_them() {
        let mine = new(12, Some("Mona"), "Improve caching");
        assert_eq!(News::about(&[], Some("mona")), None);
        assert_eq!(News::about(std::slice::from_ref(&mine), Some("mona")), None);

        let news = News::about(&[mine, new(13, Some("priya"), "Log slow queries")], Some("mona")).unwrap();
        assert_eq!(news.title, "New pull request from priya");
    }
}
