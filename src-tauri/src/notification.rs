//! Tells about new pull requests outside PRFlow's own windows.

use tauri::AppHandle;
use windows::Data::Xml::Dom::XmlDocument;
use windows::Foundation::TypedEventHandler;
use windows::UI::Notifications::{ToastNotification, ToastNotificationManager};
use windows::core::{HSTRING, Result, h};

use crate::commands::github_page;
use crate::domain::news::News;
use crate::window;

/// With a notification from Windows, and with PRFlow's button in the taskbar.
pub fn tell(app: &AppHandle, news: &News) {
    window::flash(app);
    let _ = show(app, news); // without it, there is still the button
}

fn show(app: &AppHandle, news: &News) -> Result<()> {
    let notification = ToastNotification::CreateToastNotification(&content(news)?)?;
    let clicked = app.clone();
    notification.Activated(&TypedEventHandler::new(move |_, _| {
        window::stop_flashing(&clicked); // the news has been noticed
        Ok(())
    }))?;
    ToastNotificationManager::CreateToastNotifierWithId(&name(app))?.Show(&notification)
}

/// The name Windows knows PRFlow by. The installer puts it on the shortcut in the start menu, from
/// where Windows takes what it shows above the text. Development builds have a name of their own.
fn name(app: &AppHandle) -> HSTRING {
    let name = &app.config().identifier;
    if cfg!(debug_assertions) {
        format!("{name}.dev").into()
    } else {
        name.into()
    }
}

/// The words are put in piece by piece, because titles come from GitHub, where anyone may have
/// written them. Windows leaves out what comes after the first few rows, but never what is in a group.
///
/// Windows opens the link by itself. It tells PRFlow about a click only while the notification is on
/// the screen, and not about one in the notification center.
fn content(news: &News) -> Result<XmlDocument> {
    let content = XmlDocument::new()?;
    content.LoadXml(h!(
        "<toast activationType='protocol'><visual><binding template='ToastGeneric'>\
         <text/><text/><group><subgroup/></group></binding></visual></toast>"
    ))?;
    if let Ok(link) = github_page(&news.link) {
        content.DocumentElement()?.SetAttribute(h!("launch"), &link.into())?;
    }
    let words = |words: &String| content.CreateTextNode(&words.into());

    let texts = content.GetElementsByTagName(h!("text"))?;
    texts.Item(0)?.AppendChild(&words(&news.title)?)?;
    texts.Item(1)?.AppendChild(&words(&news.text)?)?;
    let group = content.GetElementsByTagName(h!("subgroup"))?.Item(0)?;
    for detail in &news.details {
        let text = content.CreateElement(h!("text"))?;
        text.SetAttribute(h!("hint-wrap"), h!("true"))?;
        text.SetAttribute(h!("hint-maxLines"), h!("2"))?;
        text.AppendChild(&words(detail)?)?;
        group.AppendChild(&text)?;
    }
    Ok(content)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn texts(content: &XmlDocument, tag: &str) -> Vec<String> {
        let found = content.GetElementsByTagName(&HSTRING::from(tag)).unwrap();
        let count = found.Length().unwrap();
        (0..count)
            .map(|index| found.Item(index).unwrap().InnerText().unwrap().to_string())
            .collect()
    }

    #[test]
    fn a_notification_says_it_line_by_line() {
        let news = News {
            title: "New pull request from priya".into(),
            text: "Retry failed payments twice".into(),
            details: vec!["acme/api #12".into()],
            link: "https://github.com/acme/api/pull/12".into(),
        };
        assert_eq!(
            texts(&content(&news).unwrap(), "text"),
            [
                "New pull request from priya",
                "Retry failed payments twice",
                "acme/api #12"
            ]
        );
    }

    /// Windows shows all of a group, but not before a notification in the notification center is unfolded.
    #[test]
    fn only_the_details_are_in_the_group() {
        let news = News {
            title: "3 new pull requests".into(),
            text: "in acme/api".into(),
            details: vec!["priya: A;".into(), "tomasz: B;".into(), "priya: C;".into()],
            ..News::example()
        };
        assert_eq!(
            texts(&content(&news).unwrap(), "group"),
            ["priya: A;tomasz: B;priya: C;"]
        );
    }

    #[test]
    fn a_title_brings_in_words_and_never_a_button_or_a_link() {
        let title = r#"</text></binding></visual><actions><action content="Pay & go" activationType="protocol" arguments="https://example.com"/></actions>"#;
        let news = News {
            title: title.into(),
            text: title.into(),
            details: vec![title.into()],
            ..News::example()
        };
        let content = content(&news).unwrap();
        assert_eq!(texts(&content, "text"), [title; 3]);
        assert_eq!(texts(&content, "action"), [""; 0]);
    }

    #[test]
    fn a_click_leads_to_github_and_nowhere_else() {
        let link = |link: &str| {
            let news = News {
                link: link.into(),
                ..News::example()
            };
            let toast = content(&news).unwrap().DocumentElement().unwrap();
            assert_eq!(toast.GetAttribute(h!("activationType")).unwrap(), "protocol");
            toast.GetAttribute(h!("launch")).unwrap().to_string()
        };
        let page = r#"https://github.com/pulls?q=repo:acme/api&more="'><actions/>"#;
        assert_eq!(link(page), page);
        assert_eq!(link("file:///C:/Windows/System32/calc.exe"), "");
    }
}
