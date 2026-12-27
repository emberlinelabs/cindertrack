//! Colours by what they are for. A cell holds a name; only the last step to the terminal knows what it looks like there.

pub mod made {
    include!(concat!(env!("OUT_DIR"), "/made.rs"));
}

/// The names of `web/styles/tokens.css`, in the order of `NAMES` in `build.rs`. `None`: the terminal's own.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
#[repr(u8)]
#[allow(dead_code, reason = "every name of the tokens has its place")]
pub enum Paint {
    Low, Lower, Ground, Raised, Lift, Over, Line, Edge, Ink, Soft, Faint, Fire, FireText, OnFire, Tip, Cord, Plus, PlusRow, PlusWord, Minus, MinusRow, MinusWord, CodeKey, CodeVal, CodeFn, CodeType, Series1, Series2,
    Series3, Series4,
    /// These two are what they say in every palette: a code to be scanned has to be dark on light.
    Black, White,
    #[default]
    None,
}

pub const BOLD: u8 = 1;
pub const ITALIC: u8 = 2;
pub const UNDER: u8 = 4;
pub const STRIKE: u8 = 8;

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub struct Style {
    pub fg: Paint,
    pub bg: Paint,
    pub mods: u8,
}

impl Style {
    pub const fn new(fg: Paint) -> Self {
        Self { fg, bg: Paint::None, mods: 0 }
    }
    pub const fn on(self, bg: Paint) -> Self {
        Self { bg, ..self }
    }
    pub const fn with(self, mods: u8) -> Self {
        Self { mods: self.mods | mods, ..self }
    }
}

pub const INK: Style = Style::new(Paint::Ink);
pub const SOFT: Style = Style::new(Paint::Soft);
pub const FAINT: Style = Style::new(Paint::Faint);
pub const STRONG: Style = Style::new(Paint::Ink).with(BOLD);
pub const FIRE: Style = Style::new(Paint::FireText);
pub const MINUS: Style = Style::new(Paint::Minus);
pub const PLUS: Style = Style::new(Paint::Plus);

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Depth {
    /// NO_COLOR, or a terminal that has none: weight and reversed cells only.
    Plain,
    Sixteen,
    Many,
    True,
}

/// How this terminal shows the names.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Look {
    pub depth: Depth,
    pub palette: usize,
    pub is_day: bool,
    /// The grounds are the terminal's own; only what stands out has one of ours.
    pub is_bare: bool,
}

impl Look {
    pub fn rgb(&self, paint: Paint) -> [u8; 3] {
        match paint {
            Paint::Black => [0; 3],
            Paint::White => [255; 3],
            _ => made::PALETTES[self.palette].1[paint as usize][usize::from(!self.is_day)],
        }
    }

    pub fn depth_of(env: impl Fn(&str) -> Option<String>) -> Depth {
        let has = |name: &str| env(name).filter(|value| !value.is_empty());
        let term = has("TERM").unwrap_or_default();
        if has("NO_COLOR").is_some() || term == "dumb" {
            return Depth::Plain;
        }
        let is_true = has("COLORTERM").is_some_and(|value| value == "truecolor" || value == "24bit")
            || has("TERM_PROGRAM").is_some_and(|name| ["iTerm.app", "WezTerm", "ghostty", "vscode", "rio", "Hyper"].contains(&name.as_str()))
            || has("WT_SESSION").is_some()
            || ["kitty", "ghostty", "alacritty", "foot", "direct"].iter().any(|name| term.contains(name));
        match () {
            () if is_true => Depth::True,
            () if term.contains("256") => Depth::Many,
            () => Depth::Sixteen,
        }
    }

    /// What has to be sent so that the next letter looks so, where the one before looked like `before`.
    pub fn write(&self, before: Option<Style>, style: Style, out: &mut Vec<u8>) {
        let few = matches!(self.depth, Depth::Plain | Depth::Sixteen);
        let seen = |paint: Paint| if self.is_own(paint) { Paint::None } else { paint };
        // What was switched on is switched off by beginning anew.
        let kept = before.filter(|old| !few && old.mods & !style.mods == 0 && (seen(style.bg) != Paint::None || seen(old.bg) == Paint::None) && (style.fg != Paint::None || old.fg == Paint::None));
        out.extend_from_slice(if kept.is_some() { b"\x1b[" } else { b"\x1b[0" });
        let begin = out.len();
        let old = kept.unwrap_or_default();
        // Bold black is grey in many a terminal of 16 colours, and that cannot be read on what is filled.
        let mods = if self.depth == Depth::Sixteen && style.bg == Paint::Fire { style.mods & !BOLD } else { style.mods };
        for (one, code) in [(BOLD, ";1"), (ITALIC, ";3"), (UNDER, ";4"), (STRIKE, ";9")] {
            if mods & one != 0 && old.mods & one == 0 {
                out.extend_from_slice(code.as_bytes());
            }
        }
        if few {
            self.write_few(style, out);
        } else {
            if old.fg != style.fg {
                self.write_colour(style.fg, false, out);
            }
            if seen(old.bg) != seen(style.bg) {
                self.write_colour(style.bg, true, out);
            }
        }
        if kept.is_some() {
            if out.len() == begin {
                out.truncate(begin - 2);
                return;
            }
            out.remove(begin);
        }
        out.push(b'm');
    }

    /// A ground that is left to the terminal.
    fn is_own(&self, paint: Paint) -> bool {
        paint == Paint::None || (self.is_bare && matches!(paint, Paint::Ground | Paint::Low | Paint::Lower))
    }

    fn write_colour(&self, paint: Paint, is_ground: bool, out: &mut Vec<u8>) {
        if paint == Paint::None || (is_ground && self.is_own(paint)) {
            return;
        }
        use std::io::Write;
        let [r, g, b] = self.rgb(paint);
        let way = if is_ground { 48 } else { 38 };
        let _ = if self.depth == Depth::True { write!(out, ";{way};2;{r};{g};{b}") } else { write!(out, ";{way};5;{}", nearest(r, g, b)) };
    }

    /// The terminal's own sixteen, of which nobody knows what they look like: so what is quiet is only faint, and what is chosen is turned round.
    fn write_few(&self, style: Style, out: &mut Vec<u8>) {
        let has_colour = self.depth == Depth::Sixteen;
        let code = match style.fg {
            Paint::Faint | Paint::Line | Paint::Edge => ";2",
            _ if !has_colour => "",
            Paint::FireText | Paint::Tip | Paint::Cord | Paint::CodeVal => ";33",
            Paint::Plus => ";32",
            Paint::Minus => ";31",
            Paint::CodeKey => ";35",
            Paint::CodeFn => ";34",
            Paint::CodeType => ";36",
            Paint::Series1 => ";34",
            Paint::Series2 => ";33",
            Paint::Series3 => ";35",
            Paint::Series4 => ";36",
            _ => "",
        };
        out.extend_from_slice(match style.bg {
            Paint::Fire if has_colour => b";30;43",
            Paint::Fire => b";1;7",
            Paint::White if has_colour => b";30;107",
            Paint::White => b";7",
            Paint::Lift | Paint::Ink => b";7",
            _ => code.as_bytes(),
        });
    }
}

/// Of the 256: the cube of 6 × 6 × 6, or one of the 24 greys where that is nearer.
fn nearest(r: u8, g: u8, b: u8) -> u8 {
    const STEPS: [i32; 6] = [0, 95, 135, 175, 215, 255];
    let near = |value: u8| (0..6).min_by_key(|&step| (STEPS[step] - i32::from(value)).abs()).unwrap();
    let far = |one: [i32; 3]| one.iter().zip([r, g, b]).map(|(a, b)| (a - i32::from(b)).pow(2)).sum::<i32>();
    let [x, y, z] = [near(r), near(g), near(b)];
    let grey = ((i32::from(r) + i32::from(g) + i32::from(b)) / 3 - 3).clamp(0, 235) / 10;
    let level = 8 + 10 * grey.min(23);
    if far([level; 3]) < far([STEPS[x], STEPS[y], STEPS[z]]) { 232 + grey.min(23) as u8 } else { (16 + 36 * x + 6 * y + z) as u8 }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn light(rgb: [u8; 3]) -> f64 {
        let part = rgb.map(|one| {
            let one = f64::from(one) / 255.0;
            if one <= 0.04045 { one / 12.92 } else { ((one + 0.055) / 1.055).powf(2.4) }
        });
        0.2126 * part[0] + 0.7152 * part[1] + 0.0722 * part[2]
    }

    #[test]
    fn every_palette_can_be_read_by_day_and_by_night() {
        assert_eq!(made::PALETTES.len(), 22);
        for palette in 0..made::PALETTES.len() {
            for is_day in [false, true] {
                let look = Look { depth: Depth::True, palette, is_day, is_bare: false };
                for text in [Paint::Ink, Paint::Soft, Paint::Faint, Paint::FireText, Paint::Plus, Paint::Minus] {
                    for ground in [Paint::Ground, Paint::Low, Paint::Raised, Paint::Over] {
                        let (a, b) = (light(look.rgb(text)), light(look.rgb(ground)));
                        let contrast = (a.max(b) + 0.05) / (a.min(b) + 0.05);
                        // 4.5 in the CSS; here a step is lost to whole numbers.
                        assert!(contrast > 4.4, "{} {text:?} on {ground:?}, day {is_day}: {contrast}", made::PALETTES[palette].0);
                    }
                }
            }
        }
    }

    #[test]
    fn the_terminal_says_how_many_colours_it_has() {
        let of = |pairs: &'static [(&str, &str)]| Look::depth_of(|name| pairs.iter().find(|(one, _)| *one == name).map(|(_, value)| value.to_string()));
        assert_eq!(of(&[("TERM", "xterm-256color")]), Depth::Many);
        assert_eq!(of(&[("TERM", "xterm-256color"), ("COLORTERM", "truecolor")]), Depth::True);
        assert_eq!(of(&[("TERM", "xterm-kitty"), ("NO_COLOR", "1")]), Depth::Plain);
        assert_eq!(of(&[("TERM", "xterm")]), Depth::Sixteen);
        assert_eq!(nearest(255, 255, 255), 231);
        assert_eq!(nearest(128, 128, 128), 244);
    }
}
