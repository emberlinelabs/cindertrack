//! Pieces of text with their look, and lines that fit.

use crate::{
    look::{Paint, Style},
    page::Press,
    screen::{Canvas, sign_width, width},
};
use std::rc::Rc;
use unicode_segmentation::UnicodeSegmentation;

#[derive(Clone, Debug, PartialEq, Default)]
pub struct Span {
    pub text: String,
    pub style: Style,
    pub link: Option<Rc<str>>,
}
pub fn span(text: impl Into<String>, style: Style) -> Span {
    Span { text: text.into(), style, link: None }
}

/// One line of the window.
#[derive(Clone, Debug, Default)]
pub struct Row {
    pub spans: Vec<Span>,
    /// What stands at its end, on the right edge.
    pub end: Vec<Span>,
    /// The ground of the whole line, from its beginning to `reach`, or to the edge.
    pub ground: Paint,
    pub from: u16,
    pub reach: Option<u16>,
    pub press: Option<Press>,
}

impl Row {
    pub fn new(spans: Vec<Span>) -> Self {
        Self { spans, ..Self::default() }
    }
    pub fn one(text: impl Into<String>, style: Style) -> Self {
        Self::new(vec![span(text, style)])
    }
    pub fn press(mut self, press: Press) -> Self {
        self.press = Some(press);
        self
    }
    pub fn end(mut self, end: Vec<Span>) -> Self {
        self.end = end;
        self
    }
    /// The same further in.
    pub fn indent(mut self, by: usize) -> Self {
        if by > 0 && !(self.spans.is_empty() && self.ground == Paint::None) {
            self.spans.insert(0, span(" ".repeat(by), Style::default()));
            self.from += by as u16;
            self.reach = self.reach.map(|reach| reach + by as u16);
        }
        self
    }
    pub fn draw(&self, canvas: &mut Canvas, x: u16, y: u16, end: u16) {
        if self.ground != Paint::None {
            let from = x + self.from;
            let to = self.reach.map_or(end, |reach| (x + reach).min(end));
            canvas.ground(crate::screen::Rect::new(from, y, to.saturating_sub(from), 1), self.ground);
        }
        let wide: usize = wide(&self.end);
        let stop = if wide == 0 { end } else { end.saturating_sub(wide as u16 + 2) };
        draw(canvas, x, y, stop, &self.spans);
        if wide > 0 {
            draw(canvas, end.saturating_sub(wide as u16), y, end, &self.end);
        }
    }
    #[cfg(test)]
    pub fn plain(&self) -> String {
        let text = |spans: &[Span]| spans.iter().map(|span| span.text.as_str()).collect::<String>();
        let end = text(&self.end);
        if end.is_empty() { text(&self.spans) } else { format!("{} | {end}", text(&self.spans)) }
    }
}

pub fn wide(spans: &[Span]) -> usize {
    spans.iter().map(|span| width(&span.text)).sum()
}

pub fn draw(canvas: &mut Canvas, mut x: u16, y: u16, end: u16, spans: &[Span]) -> u16 {
    for span in spans {
        let link = span.link.as_deref().map_or(0, |link| canvas.link(link));
        x = canvas.put_link(x, y, end, &span.text, span.style, link);
    }
    x
}

/// The first letters that fit, with "…" where some are missing.
pub fn cut(text: &str, most: usize) -> String {
    if width(text) <= most {
        return text.to_string();
    }
    let mut kept = String::new();
    let mut used = 1;
    for sign in text.graphemes(true) {
        used += sign_width(sign);
        if used > most {
            break;
        }
        kept.push_str(sign);
    }
    if most == 0 { String::new() } else { kept.trim_end().to_string() + "…" }
}
/// The same from its middle: of a path both ends say something.
pub fn cut_middle(text: &str, most: usize) -> String {
    if width(text) <= most || most < 8 {
        return cut(text, most);
    }
    let signs: Vec<&str> = text.graphemes(true).collect();
    let take = |all: &mut dyn Iterator<Item = &&str>, room: usize| {
        let mut used = 0;
        all.take_while(|sign| { used += sign_width(sign); used <= room }).count()
    };
    let before = take(&mut signs.iter(), (most - 1) / 3);
    let after = take(&mut signs.iter().rev(), most - 1 - (most - 1) / 3);
    format!("{}…{}", signs[..before].concat(), signs[signs.len() - after..].concat())
}

/// So many columns, filled up with spaces.
pub fn padded(text: &str, columns: usize) -> String {
    let text = cut(text, columns);
    let left = columns - width(&text);
    text + &" ".repeat(left)
}

struct Sign<'a> {
    text: &'a str,
    wide: u8,
    span: u32,
}

/// Lines no wider than this. Broken where there is a space, between Chinese and Japanese letters, and where nothing else is left in the middle of a word.
pub fn wrap(spans: &[Span], most: usize) -> Vec<Vec<Span>> {
    let most = most.max(2);
    let mut signs: Vec<Sign> = Vec::new();
    for (index, span) in spans.iter().enumerate() {
        let span_index = index as u32;
        if span.text.is_ascii() {
            signs.extend((0..span.text.len()).map(|at| Sign { text: &span.text[at..=at], wide: 1, span: span_index }));
        } else {
            signs.extend(span.text.graphemes(true).map(|text| Sign { text, wide: sign_width(text) as u8, span: span_index }));
        }
    }
    let mut lines = Vec::new();
    let (mut begin, mut used, mut may_break) = (0, 0, 0);
    let mut at = 0;
    while at < signs.len() {
        let sign = &signs[at];
        if sign.text == "\n" {
            lines.push(joined(spans, &signs[begin..at]));
            at += 1;
            (begin, used, may_break) = (at, 0, at);
            continue;
        }
        let wide = usize::from(sign.wide);
        let is_space = sign.text == " ";
        // Such a letter may stand at the beginning of a line, but no mark that closes something.
        if wide == 2 && at > begin && !"、。，．！？；：）」』】〕》".contains(sign.text) && !signs[at - 1].text.starts_with(['（', '「', '『', '【', '《']) {
            may_break = at;
        }
        if used + wide > most && !is_space {
            let stop = if may_break > begin { may_break } else { at };
            lines.push(joined(spans, &signs[begin..stop]));
            begin = stop;
            while signs.get(begin).is_some_and(|sign| sign.text == " ") {
                begin += 1;
            }
            at = begin;
            (used, may_break) = (0, begin);
            continue;
        }
        used += wide;
        at += 1;
        if is_space || (wide == 2 && signs.get(at).is_some_and(|next| next.wide < 2 && next.text != " ")) {
            may_break = at;
        }
    }
    lines.push(joined(spans, &signs[begin..]));
    lines
}

fn joined(spans: &[Span], signs: &[Sign]) -> Vec<Span> {
    let end = signs.iter().rposition(|sign| sign.text != " ").map_or(0, |at| at + 1);
    let mut line: Vec<Span> = Vec::new();
    let mut last = u32::MAX;
    for sign in &signs[..end] {
        if sign.span != last {
            let from = &spans[sign.span as usize];
            line.push(Span { text: String::new(), style: from.style, link: from.link.clone() });
            last = sign.span;
        }
        line.last_mut().unwrap().text.push_str(sign.text);
    }
    line
}

/// Plain text in lines, all in one look.
pub fn lines(text: &str, style: Style, most: usize) -> Vec<Row> {
    wrap(&[span(text, style)], most).into_iter().map(Row::new).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::look::{BOLD, INK};

    fn plain(text: &str, most: usize) -> Vec<String> {
        lines(text, INK, most).iter().map(Row::plain).collect()
    }

    #[test]
    fn lines_break_where_a_reader_would() {
        assert_eq!(plain("one two three", 8), ["one two", "three"]);
        assert_eq!(plain("one  two\n\nx", 80), ["one  two", "", "x"]);
        assert_eq!(plain("Donaudampfschifffahrt ok", 10), ["Donaudampf", "schifffahr", "t ok"]);
        assert_eq!(plain("日本語の文章です。はい", 8), ["日本語の", "文章で", "す。はい"]);
        assert_eq!(plain("ab 日本語", 7), ["ab 日本", "語"]);
        assert_eq!(plain("", 5), [""]);
        for most in 2..30 {
            for line in plain("Tiếng Việt có dấu, 日本語 and 👩‍👩‍👧‍👦 joined Straßenbahnhaltestelle", most) {
                assert!(width(&line) <= most, "{line:?} in {most}");
            }
        }
    }

    #[test]
    fn a_look_goes_over_the_end_of_a_line() {
        let spans = [span("plain ", INK), span("bold words", INK.with(BOLD))];
        let lines = wrap(&spans, 10);
        assert_eq!(lines.len(), 2);
        assert_eq!((lines[1][0].text.as_str(), lines[1][0].style.mods), ("words", BOLD));
    }

    #[test]
    fn cut_texts_say_so() {
        assert_eq!([cut("abcdef", 4), cut("日本語", 4), cut("ab", 4)], ["abc…", "日…", "ab"]);
        assert_eq!(cut_middle("/Users/sam/playground/web/list.tsx", 20), "/Users…/web/list.tsx");
        assert_eq!(padded("ab", 4), "ab  ");
    }
}
