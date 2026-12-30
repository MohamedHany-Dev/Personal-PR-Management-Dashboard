//! The pictures people have on GitHub.

use std::collections::BTreeMap;

use base64::prelude::{BASE64_STANDARD, Engine};

/// Where GitHub keeps people's pictures, by login.
pub type AvatarUrls = BTreeMap<String, String>;

/// GitHub scales what people uploaded to the size PRFlow asks for. Whoever uploaded nothing has a
/// pattern instead, and that always comes in this size.
const SIZE_OF_PATTERNS: u32 = 420;

/// What kind of picture it is, going by its first bytes. `None` for anything else, such as the
/// sign-in page of a company's network.
pub fn media_type(image: &[u8]) -> Option<&'static str> {
    match image {
        [0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n', ..] => Some("image/png"),
        [0xff, 0xd8, 0xff, ..] => Some("image/jpeg"),
        [b'G', b'I', b'F', b'8', ..] => Some("image/gif"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("image/webp"),
        _ => None,
    }
}

/// Whether GitHub made the picture up, because its owner never uploaded one.
pub fn is_generated(image: &[u8]) -> bool {
    let side = SIZE_OF_PATTERNS.to_be_bytes();
    // Every PNG names its width and height at this place.
    media_type(image) == Some("image/png") && image.get(16..24) == Some(&[side, side].concat()[..])
}

/// The picture as an address that contains it, for the window to show.
pub fn data_url(image: &[u8]) -> Option<String> {
    let media_type = media_type(image)?;
    Some(format!("data:{media_type};base64,{}", BASE64_STANDARD.encode(image)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::png;

    #[test]
    fn knows_a_picture_by_its_first_bytes() {
        for (start, expected) in [
            (&b"\x89PNG\r\n\x1a\n...."[..], Some("image/png")),
            (b"\xff\xd8\xff\xe0....", Some("image/jpeg")),
            (b"GIF89a....", Some("image/gif")),
            (b"RIFF\x10\x00\x00\x00WEBPVP8 ", Some("image/webp")),
            (b"RIFF\x10\x00\x00\x00WAVEfmt ", None),
            (b"<html>Sign in to Wi-Fi</html>", None),
            (b"<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>", None),
            (b"", None),
        ] {
            assert_eq!(media_type(start), expected, "{:?}", String::from_utf8_lossy(start));
        }
    }

    #[test]
    fn a_pattern_from_github_has_its_own_size() {
        assert!(is_generated(&png(420)));
        assert!(!is_generated(&png(80)));
        assert!(!is_generated(&png(420)[..20]), "cut off");
        assert!(!is_generated(b"\xff\xd8\xff\xe0 a photo"));
        assert!(!is_generated(b""));
    }

    #[test]
    fn turns_a_picture_into_an_address_that_contains_it() {
        assert_eq!(data_url(b"GIF89a").as_deref(), Some("data:image/gif;base64,R0lGODlh"));
        assert_eq!(data_url(b"no picture"), None);
    }
}
