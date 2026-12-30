//! Where the widget appears.

/// A place on the desktop, in pixels. Screens left of the main one have negative ones.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Place {
    pub x: i32,
    pub y: i32,
}

/// What the taskbar leaves of a screen.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Screen {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    /// 1.5 on a screen that Windows shows at 150 %.
    pub scale: f64,
}

/// Where the user left it, moved fully into sight. In the bottom right corner of `home`
/// when they never moved it, or when the screen it was on is gone.
pub fn place(size: (f64, f64), left_at: Option<Place>, home: Screen, screens: &[Screen]) -> Place {
    let where_it_was = left_at.and_then(|place| {
        let screen = screens.iter().max_by_key(|screen| screen.shown(place, size))?;
        (screen.shown(place, size) > 0).then(|| screen.fit(place, size))
    });
    where_it_was.unwrap_or_else(|| home.corner(size))
}

/// Between the widget and the corner it starts in.
const MARGIN: f64 = 16.0;

impl Screen {
    /// How many pixels of the widget are on this screen.
    fn shown(&self, at: Place, size: (f64, f64)) -> i32 {
        let (width, height) = self.pixels(size);
        let across = (at.x + width).min(self.x + self.width) - at.x.max(self.x);
        let down = (at.y + height).min(self.y + self.height) - at.y.max(self.y);
        across.max(0) * down.max(0)
    }

    fn fit(&self, at: Place, size: (f64, f64)) -> Place {
        let (width, height) = self.pixels(size);
        Place {
            x: at.x.min(self.x + self.width - width).max(self.x),
            y: at.y.min(self.y + self.height - height).max(self.y),
        }
    }

    fn corner(&self, size: (f64, f64)) -> Place {
        let (width, height) = self.pixels((size.0 + MARGIN, size.1 + MARGIN));
        let corner = Place {
            x: self.x + self.width - width,
            y: self.y + self.height - height,
        };
        self.fit(corner, size)
    }

    fn pixels(&self, (width, height): (f64, f64)) -> (i32, i32) {
        (
            (width * self.scale).round() as i32,
            (height * self.scale).round() as i32,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SIZE: (f64, f64) = (260.0, 100.0);
    const LAPTOP: Screen = Screen {
        x: 0,
        y: 0,
        width: 1366,
        height: 720,
        scale: 1.0,
    };
    const ON_ITS_LEFT: Screen = Screen {
        x: -1920,
        y: -200,
        width: 1920,
        height: 1040,
        scale: 1.0,
    };

    fn left_at(x: i32, y: i32) -> Option<Place> {
        Some(Place { x, y })
    }

    #[test]
    fn starts_in_the_corner_of_the_screen_prflow_was_on() {
        let screens = [LAPTOP, ON_ITS_LEFT];
        assert_eq!(place(SIZE, None, LAPTOP, &screens), Place { x: 1090, y: 604 });
        assert_eq!(place(SIZE, None, ON_ITS_LEFT, &screens), Place { x: -276, y: 724 });
    }

    #[test]
    fn takes_more_pixels_on_a_screen_with_a_larger_scale() {
        let sharp = Screen { scale: 1.5, ..LAPTOP };
        assert_eq!(place(SIZE, None, sharp, &[sharp]), Place { x: 952, y: 546 });
        assert_eq!(
            place(SIZE, left_at(1100, 300), sharp, &[sharp]),
            Place { x: 976, y: 300 }
        );
    }

    #[test]
    fn comes_back_exactly_where_it_was_left() {
        for (x, y) in [(0, 0), (400, 300), (1106, 620), (-1920, -200), (-700, 500)] {
            assert_eq!(
                place(SIZE, left_at(x, y), LAPTOP, &[LAPTOP, ON_ITS_LEFT]),
                Place { x, y }
            );
        }
    }

    #[test]
    fn moves_into_sight_when_it_was_left_partly_outside() {
        for (left, expected) in [
            ((1300, 300), (1106, 300)),
            ((400, 700), (400, 620)),
            ((-100, -40), (0, 0)),
        ] {
            assert_eq!(
                place(SIZE, left_at(left.0, left.1), LAPTOP, &[LAPTOP]),
                Place {
                    x: expected.0,
                    y: expected.1
                }
            );
        }
    }

    #[test]
    fn goes_to_the_corner_when_its_screen_is_gone() {
        assert_eq!(
            place(SIZE, left_at(-700, 500), LAPTOP, &[LAPTOP]),
            Place { x: 1090, y: 604 }
        );
    }

    #[test]
    fn shows_its_start_on_a_screen_that_is_too_small() {
        let tiny = Screen {
            width: 200,
            height: 80,
            ..LAPTOP
        };
        assert_eq!(place(SIZE, None, tiny, &[tiny]), Place { x: 0, y: 0 });
    }
}
