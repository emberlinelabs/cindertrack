//! What lies over the page: choices, a question before something is lost, a name to be written. One kind of thing for all of them.

use super::{App, Press, field::Field, on};
use crate::{
    keys::{Code, Key},
    look::{BOLD, FAINT, INK, MINUS, PLUS, Paint, SOFT, STRONG, Style},
    screen::{Canvas, Rect, width},
    t,
    text::{Row, Span, cut, draw, span, wide, wrap},
};
use std::rc::Rc;

#[derive(Clone, Default)]
pub struct Item {
    pub label: String,
    /// Beside it, quieter.
    pub note: String,
    /// At its end: a key, a price, a time.
    pub fact: String,
    pub is_on: bool,
    pub is_danger: bool,
    /// Nothing: it is the head of a group, or cannot be chosen now.
    pub press: Option<Press>,
    /// The menu stays, for what one switches on and off.
    pub stays: bool,
}
pub fn item(label: impl Into<String>, press: impl Fn(&mut App) + 'static) -> Item {
    Item { label: label.into(), press: Some(on(press)), ..Item::default() }
}
pub fn head(label: impl Into<String>) -> Item {
    Item { label: label.into(), ..Item::default() }
}
impl Item {
    pub fn note(self, note: impl Into<String>) -> Self {
        Self { note: note.into(), ..self }
    }
    pub fn fact(self, fact: impl Into<String>) -> Self {
        Self { fact: fact.into(), ..self }
    }
    pub fn on(self, is_on: bool) -> Self {
        Self { is_on, ..self }
    }
    pub fn danger(self) -> Self {
        Self { is_danger: true, ..self }
    }
    pub fn stays(self) -> Self {
        Self { stays: true, ..self }
    }
}

type Told = Rc<dyn Fn(&mut App, &str)>;

#[derive(Clone, Default)]
pub struct Menu {
    /// What it is, so that an answer that comes later finds it.
    pub name: &'static str,
    pub title: String,
    pub text: Vec<Row>,
    pub field: Option<Field>,
    pub hint: String,
    pub items: Vec<Item>,
    pub chosen: usize,
    pub foot: Vec<(String, String)>,
    /// The items are made anew for what is written; without it the field looks among those that are there.
    pub on_change: Option<Told>,
    /// Enter gives what was written.
    pub on_text: Option<Told>,
    /// Nothing written is an answer too.
    pub is_optional: bool,
    /// What stood there at first: anything else is kept when one leaves without a word.
    pub first: String,
    /// Lines of the field, where more than a name is written.
    pub tall: u16,
    /// When one leaves without an answer.
    pub on_leave: Option<Press>,
    pub(super) top: usize,
    pub(super) rolls: Rolls,
}
/// Of the text of a menu: the first line that is shown, how many are at once, how many there are, and down to which one they were shown without a gap.
#[derive(Clone, Copy, Default)]
pub(super) struct Rolls {
    top: usize,
    page: usize,
    all: usize,
    seen: usize,
}

impl Menu {
    pub fn new(title: impl Into<String>, items: Vec<Item>) -> Self {
        let mut menu = Self { title: title.into(), items, ..Self::default() };
        menu.chosen = menu.items.iter().position(|item| item.is_on && item.press.is_some()).unwrap_or(0);
        menu.settle();
        menu
    }
    /// With a field to find in, for more than one sees at a glance.
    pub fn find(self, hint: impl Into<String>) -> Self {
        Self { field: Some(Field::default()), hint: hint.into(), ..self }
    }
    /// Asks for words, such as a name.
    pub fn prompt(title: impl Into<String>, text: impl Into<String>, hint: impl Into<String>, then: impl Fn(&mut App, &str) + 'static) -> Self {
        let first = text.into();
        Self { title: title.into(), field: Some(Field::new(first.clone())), first, hint: hint.into(), on_text: Some(Rc::new(then)), ..Self::default() }
    }
    /// Only before something is lost for good: what is lost, the way out first, and the act by its name.
    pub fn ask(title: impl Into<String>, text: Vec<Row>, keep: impl Into<String>, act: impl Into<String>, then: impl Fn(&mut App) + 'static) -> Self {
        Self { text, ..Self::new(title, vec![item(keep, |_| {}), item(act, then).danger()]) }
    }
    pub fn may_be_empty(self) -> Self {
        Self { is_optional: true, ..self }
    }
    pub fn named(self, name: &'static str) -> Self {
        Self { name, ..self }
    }

    pub(super) fn settle(&mut self) {
        let shown = self.shown();
        if !shown.contains(&self.chosen) {
            self.chosen = shown.first().copied().unwrap_or(0);
        }
    }
    /// The places of the items that fit what is written, without heads.
    fn shown(&self) -> Vec<usize> {
        let words = self.field.as_ref().filter(|_| self.on_change.is_none() && self.on_text.is_none()).map(|field| plain(&field.text)).unwrap_or_default();
        let fits = |item: &Item| words.split_whitespace().all(|word| plain(&item.label).contains(word) || plain(&item.note).contains(word));
        self.items.iter().enumerate().filter(|(_, item)| item.press.is_some() && fits(item)).map(|(at, _)| at).collect()
    }
    fn step(&mut self, by: isize) {
        let shown = self.shown();
        if shown.is_empty() {
            return;
        }
        let at = shown.iter().position(|at| *at == self.chosen).unwrap_or(0) as isize;
        let count = shown.len() as isize;
        // Round and round by one; a page stops at the end.
        let next = if by.abs() == 1 { (at + by).rem_euclid(count) } else { (at + by).clamp(0, count - 1) };
        self.chosen = shown[next as usize];
    }
}

/// Without marks and capitals, "đ" as "d": so words are found with their marks and without.
pub fn plain(text: &str) -> String {
    const SAME: [(&str, char); 13] = [
        ("àáảãạăằắẳẵặâầấẩẫậäåāą", 'a'), ("èéẻẽẹêềếểễệëēęě", 'e'), ("ìíỉĩịïîīı", 'i'), ("òóỏõọôồốổỗộơờớởỡợöøō", 'o'), ("ùúủũụưừứửữựüûūů", 'u'), ("ỳýỷỹỵÿ", 'y'), ("đďð", 'd'), ("çćč", 'c'), ("ñńň", 'n'), ("śšşș", 's'), ("źżž", 'z'), ("řŕ", 'r'),
        ("ğ", 'g'),
    ];
    text.to_lowercase().chars().filter(|sign| !('\u{300}'..='\u{36f}').contains(sign)).map(|sign| if sign.is_ascii() { sign } else { SAME.iter().find(|(all, _)| all.contains(sign)).map_or(sign, |(_, bare)| *bare) }).collect()
}

/// Two letters, or one of Chinese or Japanese: the core asks for as much.
pub fn is_enough_to_find(text: &str) -> bool {
    let unspaced = |sign| matches!(sign, '\u{3005}'..='\u{30ff}' | '\u{31f0}'..='\u{31ff}' | '\u{3400}'..='\u{9fff}' | '\u{f900}'..='\u{faff}' | '\u{ff66}'..='\u{ff9f}' | '\u{20000}'..='\u{323af}');
    text.chars().count() >= 2 || text.chars().any(unspaced)
}

impl App {
    pub fn open_menu(&mut self, mut menu: Menu) {
        if menu.on_text.is_some() && let Some(text) = self.left.remove(&(menu.title.clone(), menu.first.clone())) {
            menu.field = Some(Field::new(text));
        } else if menu.on_text.is_some() && menu.tall <= 1 && let Some(field) = &mut menu.field {
            field.mark_all();
        }
        self.over.push(menu);
    }
    /// Without an answer. What was written stays for the next time the same is asked.
    fn leave_menu(&mut self) {
        let Some(menu) = self.over.pop() else { return };
        let text = menu.field.filter(|field| !field.is_secret).map(|field| field.text).unwrap_or_default();
        if menu.on_text.is_some() && text != menu.first && !text.trim().is_empty() {
            self.left.insert((menu.title, menu.first), text);
        }
        if let Some(press) = menu.on_leave {
            press.go(self);
        }
    }

    /// Everything goes to what lies on top.
    pub fn press_menu(&mut self, key: Key) {
        let Some(menu) = self.over.last_mut() else { return };
        match key.code {
            Code::Esc => self.leave_menu(),
            Code::Up | Code::Down | Code::PageUp | Code::PageDown if menu.tall > 1 => _ = menu.field.as_mut().map(|field| field.press(key)),
            Code::Down if !key.ctrl => menu.step(1),
            Code::Up if !key.ctrl => menu.step(-1),
            Code::Char('n') if key.ctrl => menu.step(1),
            Code::Char('p') if key.ctrl => menu.step(-1),
            Code::Tab => menu.step(if key.shift { -1 } else { 1 }),
            Code::PageDown | Code::PageUp if menu.rolls.all > menu.rolls.page => {
                let by = menu.rolls.page.saturating_sub(2).max(1);
                menu.rolls.top = if key.code == Code::PageDown { menu.rolls.top + by } else { menu.rolls.top.saturating_sub(by) };
            }
            Code::PageDown => menu.step(8),
            Code::PageUp => menu.step(-8),
            Code::Char('j') if key.ctrl && menu.tall > 1 => _ = menu.field.as_mut().map(|field| field.insert("\n")),
            Code::Enter if menu.tall > 1 && (key.shift || key.alt) => _ = menu.field.as_mut().map(|field| field.insert("\n")),
            Code::Enter => self.enter_menu(),
            _ => {
                if let Some(field) = &mut menu.field {
                    let before = field.text.clone();
                    field.press(key);
                    if field.text != before {
                        self.menu_written();
                    }
                } else if key.is(Code::Home) {
                    menu.step(-9999);
                } else if key.is(Code::End) {
                    menu.step(9999);
                } else if let Some(sign) = key.command().map(|sign| sign.to_lowercase().to_string()) {
                    // The first letter of a label, from the chosen one on.
                    let shown = menu.shown();
                    let from = shown.iter().position(|at| *at == menu.chosen).map_or(0, |at| at + 1);
                    let next = shown[from..].iter().chain(&shown[..from]).find(|at| plain(&menu.items[**at].label).starts_with(&plain(&sign)));
                    menu.chosen = next.copied().unwrap_or(menu.chosen);
                }
            }
        }
    }
    pub fn paste_menu(&mut self, text: &str) {
        let is_tall = self.over.last().is_some_and(|menu| menu.tall > 1);
        if let Some(field) = self.over.last_mut().and_then(|menu| menu.field.as_mut()) {
            let text = if is_tall { crate::clean::text(text) } else { crate::clean::line(text) };
            field.insert(&text);
            self.menu_written();
        }
    }
    fn menu_written(&mut self) {
        let Some(menu) = self.over.last_mut() else { return };
        menu.top = 0;
        menu.settle();
        let text = menu.field.as_ref().map(|field| field.text.clone()).unwrap_or_default();
        if let Some(changed) = menu.on_change.clone() {
            changed(self, &text);
            if let Some(menu) = self.over.last_mut() {
                menu.chosen = 0;
                menu.settle();
            }
        }
    }
    fn enter_menu(&mut self) {
        let Some(menu) = self.over.last() else { return };
        if let Some(then) = menu.on_text.clone() {
            let text = menu.field.as_ref().map(|field| field.text.clone()).unwrap_or_default();
            if menu.is_optional || !text.trim().is_empty() {
                self.over.pop();
                then(self, &text);
            }
            return;
        }
        let at = menu.chosen;
        if menu.shown().contains(&at) {
            self.press_item(at);
        }
    }
    fn press_item(&mut self, at: usize) {
        let Some(menu) = self.over.last_mut() else { return };
        let Some(item) = menu.items.get(at).cloned() else { return };
        // Also when it was the mouse: what an item says of itself afterwards, it says in its own line.
        menu.chosen = at;
        // Nobody agrees to what stood out of sight: first comes what was not seen yet.
        if item.is_danger && menu.rolls.seen < menu.rolls.all {
            menu.rolls.top = menu.rolls.seen.saturating_sub(usize::from(menu.rolls.page > 2));
            return;
        }
        if !item.stays {
            self.over.pop();
        }
        if let Some(press) = item.press {
            press.go(self);
        }
    }

    pub fn draw_menu(&mut self, canvas: &mut Canvas, all: Rect) {
        let Some(mut menu) = self.over.last().cloned() else { return };
        // Only what lies on top can be pressed, and beside it is the way out.
        self.hits.clear();
        self.hits.push((all, on(App::leave_menu)));
        let shown = menu.shown();
        let mut lines: Vec<(Option<usize>, &Item)> = Vec::new();
        for (at, item) in menu.items.iter().enumerate() {
            let is_head = item.press.is_none();
            // A head stands only over something.
            let has_some = || menu.items[at + 1..].iter().enumerate().take_while(|(_, next)| next.press.is_some()).any(|(next, _)| shown.contains(&(at + 1 + next)));
            if (is_head && has_some()) || (is_head && item.label.is_empty() && at + 1 < menu.items.len()) || shown.contains(&at) {
                lines.push((shown.contains(&at).then_some(at), item));
            }
        }
        let widest = lines.iter().map(|(_, item)| width(&item.label) + width(&item.note) + width(&item.fact) + 8).chain(menu.text.iter().map(|row| wide(&row.spans) + 4)).max().unwrap_or(0).max(width(&menu.title) + 6);
        let columns = if menu.field.is_some() || !menu.text.is_empty() { widest.max(64) } else { widest.max(36) }.min(96).min(usize::from(all.w.saturating_sub(2)));
        // Laid out for a wider window it goes on in the next line here, and what is too long for the window rolls: the answers stay in sight.
        let room = columns.saturating_sub(4);
        let text: Vec<Row> = menu.text.iter().flat_map(|row| if wide(&row.spans) <= room { vec![row.clone()] } else { wrap(&row.spans, room).into_iter().map(|spans| Row { press: row.press.clone(), ..Row::new(spans) }).collect() }).collect();
        let below = if menu.foot.is_empty() { 1 } else { 2 };
        let around = 1 + if menu.title.is_empty() { 0 } else { 2 } + usize::from(!text.is_empty()) + if menu.field.is_some() { 1 + usize::from(menu.tall.max(1)) } else { 0 };
        let page = text.len().min(usize::from(all.h).saturating_sub(around + below + 1 + lines.len().min(4)).max(2));
        let rolls = &mut menu.rolls;
        (rolls.all, rolls.page, rolls.top) = (text.len(), page, rolls.top.min(text.len() - page));
        // The last line of it says how much more there is.
        let is_cut = rolls.top + page < text.len();
        if rolls.top <= rolls.seen {
            rolls.seen = rolls.seen.max(rolls.top + page - usize::from(is_cut));
        }
        let from_line = rolls.top;
        let above = around + page;
        let most = usize::from(all.h).saturating_sub(above + below + 1).max(1);
        // One that is looked through keeps its height, so that nothing jumps under the hand.
        let height = if menu.on_change.is_some() { most.min(16) } else { lines.len().min(most) };
        let area = Rect::new(all.x + (all.w - columns as u16) / 2, all.y + (all.h.saturating_sub((above + height + below) as u16)) / 3, columns as u16, ((above + height + below) as u16).min(all.h));
        canvas.fill(area, INK.on(Paint::Over));
        self.frame(canvas, area);
        let (x, end) = (area.x + 2, area.end() - 2);
        let mut y = area.y;
        self.hits.push((area, on(|_| {})));
        y += 1;
        if !menu.title.is_empty() {
            canvas.put(x, y, end, &cut(&menu.title, usize::from(end.saturating_sub(x))), STRONG);
            y += 2;
        }
        for (index, row) in text.iter().enumerate().skip(from_line).take(page) {
            if is_cut && index + 1 == from_line + page {
                canvas.put(x, y, end, &format!("{}  PgDn", t!("ask.below", count = text.len() - index)), FAINT);
                y += 1;
                break;
            }
            row.draw(canvas, x, y, end);
            if let Some(press) = &row.press {
                self.hits.push((Rect::new(area.x, y, area.w, 1), press.clone()));
            }
            y += 1;
        }
        y += u16::from(!text.is_empty());
        if let Some(field) = &mut menu.field {
            let tall = menu.tall.max(1).min(area.foot().saturating_sub(y));
            field.draw(canvas, Rect::new(x, y, end - x, tall), &menu.hint, true);
            y += tall + 1;
        }
        let at = lines.iter().position(|(at, _)| *at == Some(menu.chosen)).unwrap_or(0);
        let from = if at > 0 && lines[at - 1].0.is_none() { at - 1 } else { at };
        menu.top = menu.top.clamp((at + 1).saturating_sub(height), from.max((at + 1).saturating_sub(height))).min(lines.len().saturating_sub(height));
        if lines.is_empty() && menu.on_text.is_none() && (menu.on_change.is_none() || menu.field.as_ref().is_some_and(|field| !field.is_empty())) {
            canvas.put(x, y, end, &t!("list.finder.none", text = menu.field.as_ref().map_or("", |field| &field.text)), FAINT);
        }
        for (place, item) in lines.iter().skip(menu.top).take(height) {
            let Some(place) = place else {
                canvas.put(x, y, end, &item.label, SOFT.with(BOLD));
                y += 1;
                continue;
            };
            let row = Rect::new(area.x, y, area.w, 1);
            if *place == menu.chosen {
                canvas.ground(row, Paint::Lift);
            }
            let stop = end.saturating_sub(if item.fact.is_empty() { 0 } else { width(&item.fact) as u16 + 2 });
            let style = if item.is_danger { MINUS } else { INK };
            let room = usize::from(stop.saturating_sub(x));
            let mut spans: Vec<Span> = vec![span(cut(&item.label, room.saturating_sub(2)), style)];
            if item.is_on {
                spans.push(span(" ✓", PLUS));
            }
            let left = room.saturating_sub(wide(&spans) + 2);
            if !item.note.is_empty() && left > 6 {
                spans.push(span(format!("  {}", cut(&item.note, left)), FAINT));
            }
            draw(canvas, x, y, stop, &spans);
            canvas.put(end.saturating_sub(width(&item.fact) as u16), y, end, &item.fact, FAINT);
            let place = *place;
            self.hits.push((row, on(move |app| app.press_item(place))));
            y += 1;
        }
        if !menu.foot.is_empty() {
            self.draw_keys(canvas, Rect::new(x, area.foot() - 1, end - x, 1), &menu.foot);
        }
        if let Some(last) = self.over.last_mut() {
            (last.top, last.chosen, last.rolls) = (menu.top, menu.chosen, menu.rolls);
            if let (Some(mine), Some(drawn)) = (&mut last.field, menu.field) {
                *mine = drawn;
            }
        }
    }

    /// Where the terminal has no grounds of ours, a hairline says where something lies over the page.
    fn frame(&self, canvas: &mut Canvas, area: Rect) {
        if self.look.depth != crate::look::Depth::Plain && self.look.depth != crate::look::Depth::Sixteen {
            return;
        }
        let style = Style::new(Paint::Line);
        for y in area.y..area.foot() {
            canvas.put(area.x, y, area.end(), "│", style);
            canvas.put(area.end() - 1, y, area.end(), "│", style);
        }
        for y in [area.y.checked_sub(1), Some(area.foot())].into_iter().flatten() {
            canvas.put(area.x, y, area.end(), &"─".repeat(usize::from(area.w)), style);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn words_are_found_without_their_marks() {
        assert_eq!(plain("Đường ĐẾN Việt Nam"), "duong den viet nam");
        assert_eq!(plain("Straße Čeština e\u{301}"), "straße cestina e");
        let menu = Menu { field: Some(Field::new("viet")), ..Menu::new("", vec![head("H"), item("Tiếng Việt", |_| {}), item("Deutsch", |_| {})]) };
        assert_eq!(menu.shown(), [1]);
        assert_eq!(["", "a", "ab", "表", "が", "한"].map(is_enough_to_find), [false, false, true, true, true, false]);
    }
}
