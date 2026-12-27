//! A field one writes in: one line or several, with what a hand is used to from a shell and from an editor.

use crate::{
    clean,
    keys::{Code, Key},
    look::{INK, Paint, Style},
    screen::{Canvas, Rect, sign_width, width},
};
use unicode_segmentation::{GraphemeCursor, UnicodeSegmentation};

#[derive(Clone, Default, Debug)]
pub struct Field {
    pub text: String,
    /// In bytes.
    pub caret: usize,
    /// Where a marked piece began; it ends at the caret.
    mark: Option<usize>,
    before: Vec<(String, usize)>,
    undone: Vec<(String, usize)>,
    /// What was cut last, for Ctrl+Y.
    cut: String,
    /// The column one came from, going up and down.
    wish: Option<usize>,
    pub is_secret: bool,
    /// Where it was drawn, for a press of the mouse.
    drawn: Rect,
    top: usize,
}

impl Field {
    pub fn new(text: impl Into<String>) -> Self {
        let text = text.into();
        Self { caret: text.len(), text, ..Self::default() }
    }
    /// All of it, so that the first letter takes its place; an arrow or End keeps it.
    pub fn mark_all(&mut self) {
        (self.mark, self.caret) = (Some(0), self.text.len());
    }
    pub fn is_empty(&self) -> bool {
        self.text.trim().is_empty()
    }
    pub fn set(&mut self, text: impl Into<String>) {
        self.keep();
        self.text = text.into();
        self.caret = self.text.len();
        self.mark = None;
    }
    pub fn clear(&mut self) {
        self.cut(0, self.text.len());
    }
    pub fn take(&mut self) -> String {
        self.keep();
        (self.caret, self.mark) = (0, None);
        std::mem::take(&mut self.text)
    }

    fn keep(&mut self) {
        if self.before.last().is_none_or(|(text, _)| *text != self.text) {
            self.before.push((self.text.clone(), self.caret));
            if self.before.len() > 200 {
                self.before.remove(0);
            }
        }
        self.undone.clear();
    }
    pub fn marked(&self) -> Option<(usize, usize)> {
        let mark = self.mark.filter(|mark| *mark != self.caret)?;
        Some((mark.min(self.caret), mark.max(self.caret)))
    }
    fn delete(&mut self, from: usize, to: usize) {
        if from < to {
            self.keep();
            self.text.replace_range(from..to, "");
            self.caret = from;
        }
        self.mark = None;
    }
    /// Takes the place of what is marked, or goes in at the caret.
    pub fn insert(&mut self, text: &str) {
        match self.marked() {
            Some((from, to)) => self.delete(from, to),
            // A word is undone as one.
            None if text.chars().count() > 1 || text.trim().is_empty() || self.before.is_empty() => self.keep(),
            None => self.undone.clear(),
        }
        self.mark = None;
        self.text.insert_str(self.caret, text);
        self.caret += text.len();
        self.wish = None;
    }
    pub fn replace(&mut self, from: usize, to: usize, text: &str) {
        self.keep();
        self.text.replace_range(from..to, text);
        self.caret = from + text.len();
        self.mark = None;
    }

    fn left_of(&self, at: usize) -> usize {
        GraphemeCursor::new(at, self.text.len(), true).prev_boundary(&self.text, 0).ok().flatten().unwrap_or(0)
    }
    fn right_of(&self, at: usize) -> usize {
        GraphemeCursor::new(at, self.text.len(), true).next_boundary(&self.text, 0).ok().flatten().unwrap_or(self.text.len())
    }
    fn word_left(&self, at: usize) -> usize {
        let bare = self.text[..at].trim_end_matches(|one: char| !one.is_alphanumeric());
        bare.rfind(|one: char| !one.is_alphanumeric()).map_or(0, |at| at + bare[at..].chars().next().map_or(1, char::len_utf8))
    }
    fn word_right(&self, at: usize) -> usize {
        let rest = &self.text[at..];
        let skipped = rest.find(char::is_alphanumeric).unwrap_or(rest.len());
        at + rest[skipped..].find(|one: char| !one.is_alphanumeric()).map_or(rest.len(), |end| skipped + end)
    }
    fn line_begin(&self, at: usize) -> usize {
        self.text[..at].rfind('\n').map_or(0, |at| at + 1)
    }
    fn line_end(&self, at: usize) -> usize {
        self.text[at..].find('\n').map_or(self.text.len(), |end| at + end)
    }
    fn go(&mut self, to: usize, marks: bool) {
        if marks {
            self.mark = self.mark.or(Some(self.caret));
        } else {
            self.mark = None;
        }
        self.caret = to;
        self.wish = None;
    }

    /// Whether the key was for a field. Enter, Tab and Esc never are.
    pub fn press(&mut self, key: Key) -> bool {
        let Key { code, ctrl, alt, shift } = key;
        let is_word = ctrl || alt;
        match code {
            Code::Char(sign) if !ctrl && !alt => {
                if !clean::is_shown(sign) {
                    return false;
                }
                self.insert(sign.encode_utf8(&mut [0; 4]));
            }
            Code::Left if !shift && !is_word && let Some((from, _)) = self.marked() => self.go(from, false),
            Code::Right if !shift && !is_word && let Some((_, to)) = self.marked() => self.go(to, false),
            Code::Left => self.go(if is_word { self.word_left(self.caret) } else { self.left_of(self.caret) }, shift),
            Code::Right => self.go(if is_word { self.word_right(self.caret) } else { self.right_of(self.caret) }, shift),
            Code::Char('b') if alt => self.go(self.word_left(self.caret), false),
            Code::Char('f') if alt => self.go(self.word_right(self.caret), false),
            Code::Home if ctrl => self.go(0, shift),
            Code::End if ctrl => self.go(self.text.len(), shift),
            Code::Home => self.go(self.line_begin(self.caret), shift),
            Code::End => self.go(self.line_end(self.caret), shift),
            Code::Char('a') if ctrl => self.go(self.line_begin(self.caret), false),
            Code::Char('e') if ctrl => self.go(self.line_end(self.caret), false),
            Code::Up => return self.go_line(-1, shift),
            Code::Down => return self.go_line(1, shift),
            Code::Backspace | Code::Delete | Code::Char('h' | 'w' | 'd' | 'u') if self.marked().is_some() && (ctrl || !matches!(code, Code::Char(_))) => {
                let (from, to) = self.marked().unwrap();
                self.delete(from, to);
            }
            Code::Backspace if is_word => self.cut(self.word_left(self.caret), self.caret),
            Code::Char('w') if ctrl => self.cut(self.word_left(self.caret), self.caret),
            Code::Backspace => self.delete(self.left_of(self.caret), self.caret),
            Code::Char('h') if ctrl => self.delete(self.left_of(self.caret), self.caret),
            Code::Delete if is_word => self.cut(self.caret, self.word_right(self.caret)),
            Code::Char('d') if alt => self.cut(self.caret, self.word_right(self.caret)),
            Code::Delete => self.delete(self.caret, self.right_of(self.caret)),
            Code::Char('d') if ctrl && !self.text.is_empty() => self.delete(self.caret, self.right_of(self.caret)),
            Code::Char('u') if ctrl => self.cut(self.line_begin(self.caret), self.caret),
            Code::Char('y') if ctrl => self.insert(&self.cut.clone()),
            Code::Char('z') if alt => self.back(),
            Code::Char('_' | '-' | '/') if ctrl => self.back(),
            _ => return false,
        }
        true
    }
    fn cut(&mut self, from: usize, to: usize) {
        self.cut = self.text[from..to].to_string();
        self.delete(from, to);
    }
    fn back(&mut self) {
        while let Some((text, caret)) = self.before.pop() {
            if text != self.text {
                self.undone.push((std::mem::replace(&mut self.text, text), self.caret));
                (self.caret, self.mark) = (caret.min(self.text.len()), None);
                return;
            }
        }
    }

    /// Lines as they stand in so many columns: from and to of each, in bytes.
    fn lines(&self, columns: usize) -> Vec<(usize, usize)> {
        let columns = columns.max(4);
        let mut lines = Vec::new();
        let mut begin = 0;
        for part in self.text.split('\n') {
            let (mut from, mut used, mut may_break) = (begin, 0, begin);
            for (at, sign) in part.grapheme_indices(true) {
                let at = begin + at;
                let wide = sign_width(sign);
                // One column stays for the caret behind the last letter.
                if used + wide >= columns && sign != " " {
                    let stop = if may_break > from { may_break } else { at };
                    if stop > from {
                        lines.push((from, stop));
                        used = width(&self.text[stop..at]);
                        (from, may_break) = (stop, stop);
                    }
                }
                used += wide;
                if sign == " " || wide == 2 {
                    may_break = at + sign.len();
                }
            }
            lines.push((from, begin + part.len()));
            begin += part.len() + 1;
        }
        lines
    }
    pub fn height(&self, columns: usize) -> usize {
        self.lines(columns).len()
    }
    fn place(&self, lines: &[(usize, usize)]) -> (usize, usize) {
        let row = lines.iter().rposition(|(from, _)| *from <= self.caret).unwrap_or(0);
        (row, width(&self.text[lines[row].0..self.caret]))
    }
    /// The letter nearest to this column of a line.
    fn near(&self, (from, to): (usize, usize), column: usize) -> usize {
        let mut used = 0;
        for (at, sign) in self.text[from..to].grapheme_indices(true) {
            if used + sign_width(sign) > column {
                return from + at;
            }
            used += sign_width(sign);
        }
        to
    }
    /// False where there is no line to go to: then the key is for somebody else.
    fn go_line(&mut self, by: isize, marks: bool) -> bool {
        let lines = self.lines(usize::from(self.drawn.w));
        let (row, column) = self.place(&lines);
        let Some(next) = row.checked_add_signed(by).filter(|next| *next < lines.len()) else { return false };
        let wish = self.wish.unwrap_or(column);
        let (from, to) = lines[next];
        // The end of a line that goes on is the beginning of the next one.
        let to = if lines.get(next + 1).is_some_and(|(next, _)| *next == to) { self.left_of(to).max(from) } else { to };
        self.go(self.near((from, to), wish), marks);
        self.wish = Some(wish);
        true
    }

    pub fn draw(&mut self, canvas: &mut Canvas, area: Rect, hint: &str, has_caret: bool) {
        self.drawn = area;
        if self.text.is_empty() {
            canvas.put(area.x, area.y, area.end(), hint, Style::new(Paint::Faint));
            if has_caret {
                canvas.cursor = Some((area.x, area.y));
            }
            return;
        }
        let lines = self.lines(usize::from(area.w));
        let (row, column) = self.place(&lines);
        let height = usize::from(area.h).max(1);
        self.top = self.top.clamp(row.saturating_sub(height - 1), row).min(lines.len().saturating_sub(height));
        let marked = self.marked();
        for (index, (from, to)) in lines.iter().enumerate().skip(self.top).take(height) {
            let y = area.y + (index - self.top) as u16;
            let mut x = area.x;
            for (at, sign) in self.text[*from..*to].grapheme_indices(true) {
                let is_marked = marked.is_some_and(|(begin, end)| (begin..end).contains(&(from + at)));
                let style = if is_marked { INK.on(Paint::Lift) } else { INK };
                x = canvas.put(x, y, area.end(), if self.is_secret { "•" } else if sign == "\t" { " " } else { sign }, style);
            }
        }
        if has_caret {
            canvas.cursor = Some((area.x + (column as u16).min(area.w.saturating_sub(1)), area.y + (row - self.top) as u16));
        }
    }

    /// The caret goes to where the mouse was pressed, or marks up to there.
    pub fn point(&mut self, x: u16, y: u16, marks: bool) -> bool {
        if !self.drawn.has(x, y) {
            return false;
        }
        let lines = self.lines(usize::from(self.drawn.w));
        let line = lines[(usize::from(y - self.drawn.y) + self.top).min(lines.len() - 1)];
        self.go(self.near(line, usize::from(x - self.drawn.x)), marks);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn typed(field: &mut Field, bytes: &str) {
        for input in crate::keys::Keys::default().feed(bytes.as_bytes()) {
            let crate::keys::Input::Key(key) = input else { panic!() };
            field.press(key);
        }
    }
    fn field(text: &str, columns: u16) -> Field {
        Field { drawn: Rect::new(0, 0, columns, 9), ..Field::new(text) }
    }

    #[test]
    fn telex_writes_vietnamese_however_it_takes_letters_back() {
        let mut one = field("", 40);
        // By Backspace, as most do.
        typed(&mut one, "tie\x7fêng\x7f\x7f\x7fếng vie\x7fêt\x7f\x7fệt");
        assert_eq!(one.text, "tiếng việt");
        // By marking the letter and writing over it.
        typed(&mut one, " d\x1b[1;2Dđa\x1b[1;2Dá");
        assert_eq!(one.text, "tiếng việt đá");
    }

    #[test]
    fn words_and_lines_are_cut_and_come_back() {
        let mut one = field("first line\nsecond line", 40);
        typed(&mut one, "\x17");
        assert_eq!(one.text, "first line\nsecond ");
        typed(&mut one, "\x15");
        assert_eq!(one.text, "first line\n");
        typed(&mut one, "\x19\x19");
        assert_eq!(one.text, "first line\nsecond second ");
        typed(&mut one, "\x1f\x1f\x1f\x1f");
        assert_eq!(one.text, "first line\nsecond line");
        typed(&mut one, "\x1bz");
        assert_eq!(one.text, "first line\nsecond line", "there is nothing older");
    }

    #[test]
    fn the_caret_goes_through_the_lines_one_sees() {
        let mut one = field("one two three four", 9);
        assert_eq!(one.lines(9), [(0, 8), (8, 14), (14, 18)]);
        typed(&mut one, "\x1b[A\x1b[A");
        assert_eq!(one.caret, 4);
        assert!(!one.press(Key::plain(Code::Up)), "from the first line it is for the history");
        typed(&mut one, "\x1b[H日本👩‍👩‍👧‍👦\x1b[D\x7f");
        assert_eq!(one.text, "日👩‍👩‍👧‍👦one two three four");
        assert!(one.point(2, 0, false));
        assert_eq!(one.caret, 3);
    }
}
