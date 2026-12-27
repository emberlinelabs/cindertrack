//! What an agent writes, as lines. Nothing in it loads or runs by itself, and a link says where it leads.

use crate::{
    clean, code,
    look::{BOLD, FAINT, INK, ITALIC, Paint, SOFT, STRIKE, Style, UNDER},
    text::{Row, Span, span, wide, wrap},
};
use pulldown_cmark::{Alignment, CodeBlockKind, Event, Options, Parser, Tag, TagEnd};

/// A line of prose ends here at the latest; code and tables may be wider.
pub const MEASURE: usize = 84;

/// `most`: what there is of columns.
pub fn rows(text: &str, most: usize) -> Vec<Row> {
    let text = clean::text(text);
    let mut writer = Writer { rows: vec![], line: vec![], styles: vec![INK], lists: vec![], quotes: 0, marker: None, most, measure: most.min(MEASURE), link: None, code: None, table: None };
    for event in Parser::new_ext(&text, Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS) {
        writer.take(event);
    }
    writer.flush();
    while writer.rows.last().is_some_and(|row| row.spans.is_empty()) {
        writer.rows.pop();
    }
    writer.rows
}

/// What an answer points to: pages of the web, and files with their line, such as `src/a.ts:12`. Each once, in the order in which they are named.
pub fn points(text: &str) -> (Vec<String>, Vec<(String, usize)>) {
    let text = clean::text(text);
    let (mut pages, mut files) = (Vec::new(), Vec::new());
    let mut name = |written: &str| {
        let written = written.trim().trim_start_matches("./");
        let mut parts = written.splitn(3, ':');
        let path = parts.next().unwrap_or_default();
        let line = parts.next().and_then(|line| line.split('-').next()?.parse::<usize>().ok()).unwrap_or(1);
        let ending = path.rsplit('/').next().and_then(|name| name.rsplit_once('.')).map_or("", |(_, ending)| ending);
        let is_file = !path.contains([' ', '*', '(', '<', '"', '$', '=']) && !path.contains("//") && (1..=10).contains(&ending.len()) && ending.chars().all(|sign| sign.is_ascii_alphanumeric()) && ending.chars().any(|sign| sign.is_ascii_alphabetic());
        if is_file && !files.iter().any(|(one, _): &(String, usize)| one == path) {
            files.push((path.to_string(), line));
        }
    };
    for event in Parser::new_ext(&text, Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH) {
        match event {
            Event::Start(Tag::Link { dest_url, .. }) => match clean::address(&dest_url) {
                Some(address) => if !pages.contains(&address) { pages.push(address) },
                None => name(&dest_url),
            },
            Event::Code(code) => name(&code),
            _ => {}
        }
    }
    (pages, files)
}

struct Table {
    sides: Vec<Alignment>,
    rows: Vec<Vec<Vec<Span>>>,
}

struct Writer {
    rows: Vec<Row>,
    line: Vec<Span>,
    styles: Vec<Style>,
    /// For each list we are in the next number, or none for one with dots.
    lists: Vec<Option<u64>>,
    quotes: usize,
    /// Stands before the next line, once.
    marker: Option<Span>,
    most: usize,
    measure: usize,
    /// Where the link began and where it leads.
    link: Option<(usize, String)>,
    code: Option<(String, String)>,
    table: Option<Table>,
}

impl Writer {
    fn style(&self) -> Style {
        *self.styles.last().unwrap()
    }
    fn inner(&self) -> usize {
        // Under a marker its text goes on where it began.
        self.lists.iter().map(|one| if one.is_some() { 3 } else { 2 }).sum()
    }
    fn gap(&mut self) {
        if self.rows.last().is_some_and(|row| !row.spans.is_empty()) {
            self.rows.push(Row::default());
        }
    }
    fn push(&mut self, mut row: Row) {
        let own = self.marker.take();
        let mut before = Vec::new();
        if self.quotes > 0 {
            before.push(span("│ ".repeat(self.quotes), FAINT));
        }
        let inner = self.inner();
        match own {
            Some(marker) => {
                before.push(span(" ".repeat(inner.saturating_sub(wide(std::slice::from_ref(&marker)))), INK));
                before.push(marker);
            }
            None if inner > 0 => before.push(span(" ".repeat(inner), INK)),
            None => {}
        }
        let by = wide(&before) as u16;
        row.from += by;
        row.reach = row.reach.map(|reach| reach + by);
        row.spans.splice(0..0, before);
        self.rows.push(row);
    }
    fn room(&self, of: usize) -> usize {
        of.saturating_sub(self.inner() + 2 * self.quotes).max(8)
    }
    fn flush(&mut self) {
        let line = std::mem::take(&mut self.line);
        if line.iter().all(|span| span.text.trim().is_empty()) && self.marker.is_none() {
            return;
        }
        for spans in wrap(&line, self.room(self.measure)) {
            self.push(Row::new(spans));
        }
    }
    fn write(&mut self, text: &str, style: Style) {
        if !text.is_empty() {
            self.line.push(span(text, style));
        }
    }

    fn take(&mut self, event: Event) {
        if let Some((_, code)) = &mut self.code {
            match event {
                Event::Text(text) => return code.push_str(&text),
                Event::End(TagEnd::CodeBlock) => {
                    let (name, code) = self.code.take().unwrap();
                    self.block(&name, &code);
                    return;
                }
                _ => return,
            }
        }
        match event {
            Event::Start(tag) => self.begin(tag),
            Event::End(tag) => self.end(tag),
            Event::Text(text) => self.write(&text, self.style()),
            Event::Code(text) => self.write(&text, Style { fg: Paint::CodeVal, ..self.style() }),
            // As in the app: a line an agent broke is a line.
            // As in the app: a line an agent broke is a line.
            Event::SoftBreak | Event::HardBreak => self.write("\n", self.style()),
            Event::Rule => {
                self.flush();
                self.gap();
                self.push(Row::one("─".repeat(self.room(self.measure).min(24)), Style::new(Paint::Line)));
                self.gap();
            }
            Event::TaskListMarker(is_done) => self.marker = Some(if is_done { span("✓ ", Style::new(Paint::Plus)) } else { span("◌ ", FAINT) }),
            // Shown as it was written: here it can do nothing.
            Event::Html(text) | Event::InlineHtml(text) => {
                let text = text.trim_end();
                if text != "<br>" && text != "<br/>" { self.write(text, SOFT) } else { self.write("\n", INK) }
            }
            _ => {}
        }
    }

    fn begin(&mut self, tag: Tag) {
        let style = self.style();
        match tag {
            Tag::Paragraph if self.marker.is_none() && self.lists.is_empty() => self.gap(),
            Tag::Paragraph => {}
            Tag::Heading { .. } => {
                self.flush();
                self.gap();
                self.styles.push(INK.with(BOLD));
            }
            Tag::BlockQuote(_) => {
                self.flush();
                self.gap();
                self.quotes += 1;
                self.styles.push(SOFT);
            }
            Tag::CodeBlock(kind) => {
                self.flush();
                self.gap();
                let name = if let CodeBlockKind::Fenced(name) = kind { name.to_string() } else { String::new() };
                self.code = Some((name, String::new()));
            }
            Tag::List(first) => {
                self.flush();
                if self.lists.is_empty() {
                    self.gap();
                }
                self.lists.push(first);
            }
            Tag::Item => {
                self.flush();
                self.marker = Some(match self.lists.last_mut() {
                    Some(Some(number)) => {
                        *number += 1;
                        span(format!("{}. ", *number - 1), FAINT)
                    }
                    _ => span("• ", FAINT),
                });
            }
            Tag::Emphasis => self.styles.push(style.with(ITALIC)),
            Tag::Strong => self.styles.push(style.with(BOLD)),
            Tag::Strikethrough => self.styles.push(style.with(STRIKE)),
            Tag::Link { dest_url, .. } | Tag::Image { dest_url, .. } => {
                self.link = Some((self.line.len(), dest_url.to_string()));
                self.styles.push(style.with(UNDER));
            }
            Tag::Table(sides) => {
                self.flush();
                self.gap();
                self.table = Some(Table { sides, rows: vec![] });
            }
            Tag::TableHead | Tag::TableRow => self.table.iter_mut().for_each(|table| table.rows.push(vec![])),
            _ => {}
        }
    }

    fn end(&mut self, tag: TagEnd) {
        match tag {
            TagEnd::Paragraph => self.flush(),
            TagEnd::Heading(_) => {
                self.flush();
                self.styles.pop();
            }
            TagEnd::BlockQuote(_) => {
                self.flush();
                self.quotes = self.quotes.saturating_sub(1);
                self.styles.pop();
            }
            TagEnd::List(_) => {
                self.flush();
                self.lists.pop();
                if self.lists.is_empty() {
                    self.gap();
                }
            }
            TagEnd::Item => {
                self.flush();
                self.marker = None;
            }
            TagEnd::Emphasis | TagEnd::Strong | TagEnd::Strikethrough => _ = self.styles.pop(),
            TagEnd::Link | TagEnd::Image => {
                self.styles.pop();
                self.leads();
            }
            TagEnd::TableCell => {
                let cell = std::mem::take(&mut self.line);
                if let Some(row) = self.table.as_mut().and_then(|table| table.rows.last_mut()) {
                    row.push(cell);
                }
            }
            TagEnd::Table => {
                if let Some(table) = self.table.take() {
                    self.lay(&table);
                }
            }
            _ => {}
        }
    }

    /// Where a link leads is said wherever its words do not say it themselves.
    fn leads(&mut self) {
        let Some((from, to)) = self.link.take() else { return };
        let text: String = self.line[from..].iter().map(|span| span.text.as_str()).collect();
        let address = clean::address(&to);
        if let Some(address) = &address {
            let address: std::rc::Rc<str> = address.as_str().into();
            self.line[from..].iter_mut().for_each(|span| span.link = Some(address.clone()));
        }
        let bare = |text: &str| text.trim_start_matches("https://").trim_start_matches("http://").trim_end_matches('/').to_string();
        if bare(&text) == bare(&to) || to.is_empty() {
            return;
        }
        let shown = match &address {
            Some(address) => bare(address).split('/').next().unwrap_or_default().to_string(),
            None => clean::line(&to),
        };
        self.write(&format!(" ({shown})"), FAINT);
    }

    fn block(&mut self, name: &str, code: &str) {
        let room = self.room(self.most);
        let lines = code::colour(code.trim_end_matches('\n'), name);
        // As wide as it needs to be, so that it stands as one thing.
        let widest = lines.iter().map(|line| wide(line)).max().unwrap_or(0);
        let reach = (widest + 2).max(self.room(self.measure).min(room)).min(room);
        for line in lines {
            for spans in wrap(&line, room.saturating_sub(2)) {
                let mut spans = spans;
                spans.insert(0, span(" ", INK));
                self.push(Row { spans, ground: Paint::Raised, reach: Some(reach as u16), ..Row::default() });
            }
        }
        self.gap();
    }

    fn lay(&mut self, table: &Table) {
        let columns = table.rows.iter().map(Vec::len).max().unwrap_or(0);
        if columns == 0 {
            return;
        }
        let room = self.room(self.most).saturating_sub(2 * (columns - 1));
        let mut widths: Vec<usize> = (0..columns).map(|at| table.rows.iter().filter_map(|row| row.get(at)).map(|cell| wide(cell)).max().unwrap_or(0).max(1)).collect();
        // The widest gives first, so that short columns stay whole.
        while widths.iter().sum::<usize>() > room.max(columns * 4) {
            let widest = (0..columns).max_by_key(|&at| widths[at]).unwrap();
            widths[widest] -= 1;
        }
        for (index, cells) in table.rows.iter().enumerate() {
            let parts: Vec<Vec<Vec<Span>>> = (0..columns).map(|at| {
                let mut cell = cells.get(at).cloned().unwrap_or_default();
                if index == 0 {
                    cell.iter_mut().for_each(|span| span.style = Style { fg: Paint::Soft, ..span.style }.with(BOLD));
                }
                wrap(&cell, widths[at])
            }).collect();
            for line in 0..parts.iter().map(Vec::len).max().unwrap_or(1) {
                let mut spans = Vec::new();
                for (at, part) in parts.iter().enumerate() {
                    let cell = part.get(line).cloned().unwrap_or_default();
                    let left = widths[at] - wide(&cell);
                    let before = match table.sides.get(at) {
                        Some(Alignment::Right) => left,
                        Some(Alignment::Center) => left / 2,
                        _ => 0,
                    };
                    let gap = if at + 1 < columns { 2 } else { 0 };
                    spans.push(span(" ".repeat(before), INK));
                    spans.extend(cell);
                    spans.push(span(" ".repeat(left - before + gap), INK));
                }
                self.push(Row::new(spans));
            }
            if index == 0 {
                self.push(Row::one("─".repeat(widths.iter().sum::<usize>() + 2 * (columns - 1)), Style::new(Paint::Line)));
            }
        }
        self.gap();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plain(text: &str, most: usize) -> Vec<String> {
        rows(text, most).iter().map(|row| row.plain().trim_end().to_string()).collect()
    }

    #[test]
    fn paragraphs_lists_and_heads_stand_apart() {
        let text = "# Head\nText with **bold** and `code`.\n\n- one\n- two that is long\n  - in it\n\n1. first\n2. second\n\n> said";
        assert_eq!(plain(text, 16), ["Head", "", "Text with bold", "and code.", "", "• one", "• two that is", "  long", "  • in it", "", "1. first", "2. second", "", "│ said"]);
        assert_eq!(plain("- [x] done\n- [ ] open", 40), ["✓ done", "◌ open"]);
    }

    #[test]
    fn a_line_an_agent_broke_is_a_line() {
        assert_eq!(plain("line 1\nline 2\n\n- one\n  more of it", 40), ["line 1", "line 2", "", "• one", "  more of it"]);
    }

    #[test]
    fn tables_fit_and_keep_their_columns() {
        let text = "| Name | Took |\n|---|---:|\n| Each frame | 16 ms |\n| 日本語 | 4 ms |";
        assert_eq!(plain(text, 60), ["Name         Took", "─────────────────", "Each frame  16 ms", "日本語       4 ms"]);
        for line in plain("| a | b |\n|---|---|\n| a long cell with many words | another one with words |", 30) {
            assert!(crate::screen::width(&line) <= 30, "{line}");
        }
    }

    #[test]
    fn a_link_says_where_it_leads_and_opens_nothing_else() {
        assert_eq!(plain("[docs](https://evil.example/x) <https://a.example/>", 80), ["docs (evil.example) https://a.example/"]);
        assert_eq!(plain("[good.example](https://evil.example)", 80), ["good.example (evil.example)"]);
        let row = &rows("[x](javascript:alert(1)) [y](https://ok.example)", 80)[0];
        assert_eq!(row.spans.iter().filter_map(|span| span.link.as_deref()).collect::<Vec<_>>(), ["https://ok.example"]);
        assert_eq!(plain("![alt](shot.png)", 80), ["alt (shot.png)"]);
    }

    #[test]
    fn what_an_answer_points_to_is_found() {
        let (pages, files) = points("See [docs](https://a.example/x), `src/kite.ts:12`, `npm test`, `./README.md`, [it](src/kite.ts) and `a.b(c)`, `1.5`");
        assert_eq!(pages, ["https://a.example/x"]);
        assert_eq!(files, [("src/kite.ts".to_string(), 12), ("README.md".into(), 1)]);
    }
    #[test]
    fn code_has_a_ground_of_its_own_and_loses_nothing() {
        let all = rows("```js\nconst a = 1;\n```\nafter", 40);
        assert_eq!((all[0].ground, all[0].plain().as_str()), (Paint::Raised, " const a = 1;"));
        assert_eq!(all.last().unwrap().plain(), "after");
        assert_eq!(plain("```\nnever ends", 40), [" never ends"]);
        assert_eq!(plain("a <b>x</b>\u{1b}[2J", 40), ["a <b>x</b>"]);
    }
}
