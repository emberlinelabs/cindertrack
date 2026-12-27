//! The cells of the window, and the way to the terminal: only what changed, in one write.

use crate::{clean, look::{Look, Paint, Style}};
use std::{collections::HashMap, io::Write};
use unicode_segmentation::UnicodeSegmentation;
use unicode_width::UnicodeWidthStr;

/// The right half of a wide letter.
const HALF: u32 = u32::MAX;
/// From here on a cell names a joined letter in `Canvas::joined`.
const JOINED: u32 = 0x8000_0000;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
struct Cell {
    sign: u32,
    style: Style,
    link: u16,
}
const EMPTY: Cell = Cell { sign: ' ' as u32, style: Style { fg: Paint::None, bg: Paint::None, mods: 0 }, link: 0 };

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub struct Rect {
    pub x: u16,
    pub y: u16,
    pub w: u16,
    pub h: u16,
}
impl Rect {
    pub const fn new(x: u16, y: u16, w: u16, h: u16) -> Self {
        Self { x, y, w, h }
    }
    pub fn has(&self, x: u16, y: u16) -> bool {
        (self.x..self.x + self.w).contains(&x) && (self.y..self.y + self.h).contains(&y)
    }
    pub fn end(&self) -> u16 {
        self.x + self.w
    }
    pub fn foot(&self) -> u16 {
        self.y + self.h
    }
    /// The upper `h` rows, and what is left under them.
    pub fn cut(&self, h: u16) -> (Self, Self) {
        let h = h.min(self.h);
        (Self { h, ..*self }, Self { y: self.y + h, h: self.h - h, ..*self })
    }
}

/// How many columns a text takes.
pub fn width(text: &str) -> usize {
    if text.is_ascii() { text.len() } else { text.graphemes(true).map(sign_width).sum() }
}
/// A letter that joins others takes one or two, however many it is made of.
pub fn sign_width(sign: &str) -> usize {
    sign.width().min(2)
}

pub struct Canvas {
    pub w: u16,
    pub h: u16,
    now: Vec<Cell>,
    /// What the terminal shows; empty: nobody knows.
    shown: Vec<Cell>,
    joined: Vec<Box<str>>,
    joined_at: HashMap<Box<str>, u32>,
    links: Vec<Box<str>>,
    pub cursor: Option<(u16, u16)>,
    look: Option<Look>,
    shown_cursor: Option<(u16, u16)>,
}

impl Canvas {
    pub fn new(w: u16, h: u16) -> Self {
        let mut canvas = Self { w: 0, h: 0, now: vec![], shown: vec![], joined: vec![], joined_at: HashMap::new(), links: vec!["".into()], cursor: None, shown_cursor: None, look: None };
        canvas.resize(w, h);
        canvas
    }

    pub fn resize(&mut self, w: u16, h: u16) {
        (self.w, self.h) = (w, h);
        self.now = vec![EMPTY; usize::from(w) * usize::from(h)];
        self.forget();
    }

    /// Something else has drawn on the terminal: all of it is drawn again.
    pub fn forget(&mut self) {
        self.shown.clear();
        self.shown_cursor = None;
        // Only now, when no cell of before counts any more.
        if self.joined.len() > 4000 || self.links.len() > 4000 {
            self.joined.clear();
            self.joined_at.clear();
            self.links.truncate(1);
            self.now.fill(EMPTY);
        }
    }

    /// Before each picture.
    pub fn begin(&mut self, ground: Paint) {
        if self.joined.len() > 8000 || self.links.len() > 8000 {
            self.forget();
        }
        self.now.fill(Cell { style: Style::default().on(ground), ..EMPTY });
        self.cursor = None;
    }

    pub fn fill(&mut self, area: Rect, style: Style) {
        for y in area.y..area.foot().min(self.h) {
            let row = usize::from(y) * usize::from(self.w);
            let (from, to) = (usize::from(area.x.min(self.w)), usize::from(area.end().min(self.w)));
            self.now[row + from..row + to].fill(Cell { style, ..EMPTY });
        }
    }

    /// Another ground, and nothing else, under what stands there.
    /// A mark that is filled keeps what it is filled with, or its sign would stand there unseen.
    pub fn ground(&mut self, area: Rect, ground: Paint) {
        for y in area.y..area.foot().min(self.h) {
            for x in area.x..area.end().min(self.w) {
                let at = self.at(x, y);
                if self.now[at].style.bg != Paint::Fire {
                    self.now[at].style.bg = ground;
                }
            }
        }
    }

    fn at(&self, x: u16, y: u16) -> usize {
        usize::from(y) * usize::from(self.w) + usize::from(x)
    }

    /// Writes one line from `x` and gives back where it ended. What does not fit before `end` is cut. A style without a ground keeps the one that is there.
    /// Every letter on the screen comes through here, and none that a terminal would obey gets past it.
    pub fn put(&mut self, x: u16, y: u16, end: u16, text: &str, style: Style) -> u16 {
        self.put_link(x, y, end, text, style, 0)
    }

    pub fn link(&mut self, address: &str) -> u16 {
        let Some(address) = clean::address(address) else { return 0 };
        let at = self.links.iter().position(|one| **one == *address).unwrap_or_else(|| {
            self.links.push(address.into());
            self.links.len() - 1
        });
        u16::try_from(at).unwrap_or(0)
    }

    pub fn put_link(&mut self, mut x: u16, y: u16, end: u16, text: &str, style: Style, link: u16) -> u16 {
        let end = end.min(self.w);
        if y >= self.h {
            return x;
        }
        let mut set = |canvas: &mut Self, sign: u32, wide: u16| {
            if x + wide > end {
                return false;
            }
            canvas.clear_half(x, y, wide);
            let at = canvas.at(x, y);
            let bg = if style.bg == Paint::None { canvas.now[at].style.bg } else { style.bg };
            canvas.now[at] = Cell { sign, style: Style { bg, ..style }, link };
            if wide == 2 {
                canvas.now[at + 1] = Cell { sign: HALF, style: Style { bg, ..style }, link };
            }
            x += wide;
            true
        };
        if text.is_ascii() {
            for byte in text.bytes().filter(|byte| (0x20..0x7f).contains(byte)) {
                if !set(self, u32::from(byte), 1) {
                    break;
                }
            }
            return x;
        }
        for sign in text.graphemes(true) {
            let mut letters = sign.chars();
            let first = letters.next().unwrap();
            let is_single = letters.next().is_none();
            if is_single && !clean::is_shown(first) {
                continue;
            }
            let sign = if is_single { u32::from(first) } else { self.join(sign) };
            let wide = if is_single { unicode_width::UnicodeWidthChar::width(first).unwrap_or(0) } else { sign_width(&self.joined[(sign - JOINED) as usize]) };
            // A mark without a letter to stand on would move the terminal's place and not ours.
            if wide > 0 && !set(self, sign, wide as u16) {
                break;
            }
        }
        x
    }

    fn join(&mut self, sign: &str) -> u32 {
        if let Some(&at) = self.joined_at.get(sign) {
            return at;
        }
        let shown: Box<str> = sign.chars().filter(|&one| clean::is_shown(one)).collect::<String>().into();
        let at = JOINED + self.joined.len() as u32;
        self.joined.push(shown);
        self.joined_at.insert(sign.into(), at);
        at
    }

    /// Half of a wide letter that is written over does not stay.
    fn clear_half(&mut self, x: u16, y: u16, wide: u16) {
        let at = self.at(x, y);
        if self.now[at].sign == HALF && x > 0 {
            self.now[at - 1].sign = ' ' as u32;
        }
        let after = at + usize::from(wide);
        if x + wide < self.w && self.now[after].sign == HALF {
            self.now[after].sign = ' ' as u32;
        }
    }

    /// What has to be sent so that the terminal shows this picture. Nothing, when it does already.
    pub fn paint(&mut self, look: &Look, out: &mut Vec<u8>) {
        // Another palette is another picture, though every cell says the same.
        let is_whole = self.shown.len() != self.now.len() || self.look != Some(*look);
        self.look = Some(*look);
        if !is_whole && self.now == self.shown && self.cursor == self.shown_cursor {
            return;
        }
        // All of it at once, where the terminal can hold back what is half drawn.
        out.extend_from_slice(b"\x1b[?2026h\x1b[?25l");
        if is_whole {
            out.extend_from_slice(b"\x1b[0m\x1b[2J");
            self.shown = vec![Cell { sign: 0, ..EMPTY }; self.now.len()];
        }
        let wide = usize::from(self.w);
        let (mut at, mut style, mut link) = (None, None, 0);
        for index in 0..self.now.len() {
            let cell = self.now[index];
            if cell == self.shown[index] || cell.sign == HALF {
                continue;
            }
            self.go(&mut at, index, wide, style, link, out);
            if style != Some(cell.style) {
                look.write(style, cell.style, out);
                style = Some(cell.style);
            }
            if link != cell.link {
                let _ = write!(out, "\x1b]8;;{}\x1b\\", self.links[usize::from(cell.link)]);
                link = cell.link;
            }
            let is_wide = index + 1 < self.now.len() && self.now[index + 1].sign == HALF;
            self.write_sign(cell.sign, out);
            // Terminals do not agree how wide a joined letter is, and at the edge some wait and some do not: then the place is said anew.
            let is_sure = cell.sign < JOINED && (cell.sign < 0x80 || !is_wide) && (index + 1) % wide != 0;
            at = is_sure.then_some(index + 1);
        }
        if link != 0 {
            out.extend_from_slice(b"\x1b]8;;\x1b\\");
        }
        self.shown.copy_from_slice(&self.now);
        out.extend_from_slice(b"\x1b[0m");
        if let Some((x, y)) = self.cursor {
            let _ = write!(out, "\x1b[{};{}H\x1b[?25h", y + 1, x + 1);
        }
        self.shown_cursor = self.cursor;
        out.extend_from_slice(b"\x1b[?2026l");
    }

    fn write_sign(&self, sign: u32, out: &mut Vec<u8>) {
        match char::from_u32(sign) {
            Some(one) => out.extend_from_slice(one.encode_utf8(&mut [0; 4]).as_bytes()),
            None => out.extend_from_slice(self.joined[(sign - JOINED) as usize].as_bytes()),
        }
    }

    /// The shortest way from one cell to another: over a few letters that stand there already, along the line, or to a place.
    fn go(&self, at: &mut Option<usize>, to: usize, wide: usize, style: Option<Style>, link: u16, out: &mut Vec<u8>) {
        let Some(from) = *at else {
            let _ = write!(out, "\x1b[{};{}H", to / wide + 1, to % wide + 1);
            return;
        };
        if from == to {
            return;
        }
        if from / wide != to / wide || from > to {
            let _ = write!(out, "\x1b[{};{}H", to / wide + 1, to % wide + 1);
        } else if to - from <= 3 && self.now[from..to].iter().all(|cell| cell.sign < 0x80 && Some(cell.style) == style && cell.link == link) {
            for cell in &self.now[from..to] {
                out.push(cell.sign as u8);
            }
        } else {
            let _ = write!(out, "\x1b[{}C", to - from);
        }
    }

    /// The picture as text.
    #[cfg(test)]
    pub fn row(&self, y: u16) -> String {
        let row = usize::from(y) * usize::from(self.w);
        self.read(row, row + usize::from(self.w))
    }
    fn read(&self, from: usize, to: usize) -> String {
        let mut bytes = Vec::new();
        for cell in &self.now[from..to] {
            if cell.sign != HALF {
                self.write_sign(cell.sign, &mut bytes);
            }
        }
        String::from_utf8_lossy(&bytes).trim_end().to_string()
    }
    pub fn part(&self, y: u16, from: u16, to: u16) -> String {
        self.read(self.at(from.min(self.w), y), self.at(to.min(self.w), y))
    }
    #[cfg(test)]
    pub fn style_at(&self, x: u16, y: u16) -> Style {
        self.now[self.at(x, y)].style
    }
    #[cfg(test)]
    pub fn all(&self) -> String {
        (0..self.h).map(|y| self.row(y) + "\n").collect::<String>().trim_end().to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::look::{BOLD, Depth, INK};

    const LOOK: Look = Look { depth: Depth::True, palette: 0, is_day: false, is_bare: false };
    fn painted(canvas: &mut Canvas) -> String {
        let mut out = Vec::new();
        canvas.paint(&LOOK, &mut out);
        String::from_utf8(out).unwrap()
    }

    #[test]
    fn only_what_changed_is_sent_and_nothing_when_nothing_did() {
        let mut canvas = Canvas::new(80, 24);
        for text in ["one two", "one two", "one too"] {
            canvas.begin(Paint::Ground);
            canvas.put(0, 0, 80, text, INK);
            let sent = painted(&mut canvas);
            match text {
                "one too" => assert!(sent.len() < 90 && sent.contains("\x1b[1;6H"), "{sent:?}"),
                _ if sent.is_empty() => {}
                _ => assert!(sent.contains("\x1b[2J") && sent.contains("one two")),
            }
        }
        assert_eq!(painted(&mut canvas), "");
    }

    #[test]
    fn wide_and_joined_letters_keep_the_columns() {
        let mut canvas = Canvas::new(20, 2);
        canvas.begin(Paint::None);
        assert_eq!(canvas.put(0, 0, 20, "日本👩‍👩‍👧‍👦é|", INK), 8);
        assert_eq!(canvas.put(0, 1, 3, "日本", INK), 2, "half a letter does not stand at the edge");
        assert!(painted(&mut canvas).contains("👩‍👩‍👧‍👦\x1b[1;7H"), "the place after a joined letter is said anew");
        canvas.put(1, 0, 20, "x", INK);
        assert_eq!(canvas.row(0), " x本👩‍👩‍👧‍👦é|");
        assert_eq!([width("日本"), width("שלום"), width("Tiếng Việt"), width("🇻🇳")], [4, 4, 10, 2]);
    }

    #[test]
    fn no_cell_holds_what_a_terminal_obeys() {
        let mut canvas = Canvas::new(40, 1);
        canvas.begin(Paint::None);
        canvas.put(0, 0, 40, "a\x1b[2Jb\u{9b}c\u{202e}d\r\n\x07é\u{301}\u{200f}z", INK);
        let sent = painted(&mut canvas);
        assert_eq!(sent.matches("\x1b[2J").count(), 1, "ours alone: {sent:?}");
        assert!(!sent.contains(['\u{9b}', '\u{202e}', '\u{200f}', '\x07', '\r']));
        let link = canvas.link("https://a.example/\x1b]52;c;x\x07");
        assert_eq!(link, 0);
    }

    #[test]
    fn a_look_that_only_adds_is_short() {
        let mut out = Vec::new();
        LOOK.write(Some(INK), INK.with(BOLD), &mut out);
        assert_eq!(out, b"\x1b[1m");
        out.clear();
        LOOK.write(Some(INK.with(BOLD)), INK, &mut out);
        assert!(out.starts_with(b"\x1b[0;38;2;"));
    }
}
