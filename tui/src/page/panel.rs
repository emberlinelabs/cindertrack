//! What opens beside the talk, or in its place where there is no room: one page at a time, the one before it is an Esc away. Every page is a list of
//! lines, of which some can be pressed; so all of them are read, chosen and scrolled the same way.

use super::{App, Focus, Press, on};
use crate::{
    keys::{Code, Key},
    look::{FAINT, Paint, STRONG, Style},
    screen::{Canvas, Rect},
    shapes::Id,
    t,
    text::{Row, Span, cut, draw, wide},
};
use std::rc::Rc;

#[derive(Clone, PartialEq, Debug)]
pub enum Page {
    /// The goals of the open chat.
    Goals,
    Goal(Id),
    /// Helpers of the open chat.
    Helpers,
    /// Something to be read, such as an output that was too long for its row.
    Text { title: String, rows: Rc<Vec<String>>, name: String },
    Keys,
    Changes,
    Diff { path: String, from: Option<String>, commit: Option<String> },
    History,
    Commit(String),
    GoalFile { goal: Id, path: String },
    Files(String),
    File { path: String, line: usize },
    Picture { path: String, name: String },
    Shells,
    /// Development servers of the project.
    Servers,
    Settings,
    Devices,
    /// The code that lets another device in.
    Code,
    Machines,
    Schedules,
    Schedule(Id),
    ScheduleForm,
    Stats,
    /// Side questions and their answers, in one place; `asked` has the message of each.
    Beside { chat: Id, asked: Vec<(Id, String)> },
    /// What was allowed an agent for good.
    Rules(Id),
    /// A pull request before it is made.
    Request,
    /// Changes put aside.
    Asides,
    Trees,
    /// What the folder of the project brings along.
    Trust,
    /// Chats begun in the agents' own programs.
    Outside,
    OutsideChat(Box<super::takeout::Line>),
    /// What a tool server wants filled in.
    Form,
    Surfaces,
    Surface(Id),
}

pub struct Open {
    pub page: Page,
    chosen: usize,
    top: usize,
    /// How many lines of it can be pressed, and how many there are, as it was drawn last.
    presses: Vec<Press>,
    letters: Vec<(char, Press)>,
    keys: Vec<(String, String)>,
    height: usize,
    /// What it says where it asks for a yes, down to which line that was shown without a gap, and where it ends (`Sheet::asks`).
    said_whole: String,
    seen: usize,
    asks_to: usize,
    /// It was shown once: from then on one is where one has read to.
    is_begun: bool,
    /// What the lines that can be pressed said last, so that the keys stay on the same one when others come or go.
    said: Vec<String>,
    /// When the line under the keys became another one: a press in that moment was meant for the one before.
    moved_at: i64,
}

/// A page as it stands now.
#[derive(Default)]
pub struct Sheet {
    pub title: String,
    pub beside: Vec<Span>,
    pub rows: Vec<Row>,
    /// Stays at the foot however far one has read.
    pub foot: Vec<Row>,
    /// What a letter does here, and how it is said on the last line.
    pub letters: Vec<(char, String, Press)>,
    /// The line it is opened at.
    pub starts: Option<usize>,
    /// The how-manieth line that can be pressed the keys are on at first, where that is not the first.
    pub begins_on: Option<usize>,
    /// The lines that ask for a yes to something that stands there: what comes below may change all the time.
    pub asks: std::ops::Range<usize>,
}
impl Sheet {
    pub fn new(title: impl Into<String>) -> Self {
        Self { title: title.into(), ..Self::default() }
    }
    pub fn letter(&mut self, sign: char, does: impl Into<String>, press: impl Fn(&mut App) + 'static) {
        self.letters.push((sign, does.into(), on(press)));
    }
}

impl App {
    pub fn open_page(&mut self, page: Page) {
        // The same page is not opened over itself.
        if self.panel.last().is_none_or(|open| open.page != page) {
            self.panel.push(Open { page, chosen: 0, top: 0, presses: vec![], letters: vec![], keys: vec![], height: 0, said_whole: String::new(), seen: 0, asks_to: 0, is_begun: false, said: vec![], moved_at: 0 });
            // While nobody looked the core told of nothing: what is still known of the folder and of goals is shown, and asked for again.
            self.is_other("/api/projects/");
            self.is_other("/api/goals/");
        }
        self.focus = Focus::Panel;
        self.over.clear();
    }
    pub fn close_page(&mut self) {
        self.panel.pop();
        if self.panel.is_empty() {
            self.focus = Focus::Box;
        }
        self.escaped_at = self.now;
        // Nobody looks at the folder any more.
        self.look_at(vec![]);
    }

    fn sheet(&mut self, page: &Page, columns: usize) -> Sheet {
        match page {
            Page::Goals => self.goals_sheet(columns),
            Page::Goal(id) => self.goal_sheet(id, columns),
            Page::Helpers => self.helpers_sheet(columns),
            Page::Keys => self.keys_sheet(),
            Page::Changes => self.changes_sheet(columns),
            Page::Diff { path, from, commit } => self.diff_sheet(path, from.as_deref(), commit.as_deref(), columns),
            Page::History => self.history_sheet(columns),
            Page::Commit(id) => self.commit_sheet(id, columns),
            Page::Shells => self.shells_sheet(columns),
            Page::Servers => self.servers_sheet(columns),
            Page::Settings => self.settings_sheet(columns),
            Page::Devices => self.devices_sheet(columns),
            Page::Code => self.code_sheet(columns),
            Page::Machines => self.machines_sheet(columns),
            Page::Schedules => self.schedules_sheet(columns),
            Page::Schedule(id) => self.schedule_sheet(id, columns),
            Page::Surfaces => self.surfaces_sheet(columns),
            Page::Surface(id) => self.surface_sheet(id, columns),
            Page::Form => self.form_sheet(columns),
            Page::Outside => self.outside_sheet(columns),
            Page::OutsideChat(line) => self.outside_chat_sheet(line, columns),
            Page::Trust => self.trust_sheet(columns),
            Page::Request => self.request_sheet(columns),
            Page::Asides => self.asides_sheet(columns),
            Page::Trees => self.trees_sheet(columns),
            Page::Beside { chat, asked } => self.beside_sheet(chat, asked, columns),
            Page::Rules(agent) => self.rules_sheet(agent, columns),
            Page::Stats => self.stats_sheet(columns),
            Page::ScheduleForm => self.schedule_form(columns),
            Page::Files(folder) => self.files_sheet(folder, columns),
            Page::File { path, line } => self.file_sheet(path, *line, columns),
            Page::Picture { path, name } => self.picture_sheet(name, path),
            Page::GoalFile { goal, path } => self.goal_file_sheet(goal, path, columns),
            Page::Text { title, rows, .. } => Sheet { rows: rows.iter().flat_map(|line| crate::text::lines(line, crate::look::SOFT, columns)).collect(), ..Sheet::new(title.clone()) },
        }
    }
    pub fn page_changed(&mut self, topics: &[String]) {
        for topic in topics {
            match topic.split_once(' ') {
                Some(("files", project)) => self.is_other(&format!("/api/projects/{project}/")),
                _ if topic == "lists" => self.refresh_goals(),
                _ => self.is_other(&format!("/api/{topic}")),
            }
        }
    }

    pub fn draw_panel(&mut self, canvas: &mut Canvas, area: Rect) {
        let Some(open) = self.panel.last() else { return };
        let page = open.page.clone();
        let columns = usize::from(area.w.saturating_sub(4));
        let sheet = self.sheet(&page, columns);
        canvas.fill(area, Style::default().on(Paint::Low));
        let end = area.end() - 1;
        let is_focused = self.focus == Focus::Panel && self.over.is_empty();
        let close = Rect::new(end.saturating_sub(4), area.y, 4, 1);
        canvas.put(close.x, area.y, end, "esc", FAINT);
        let stop = close.x.saturating_sub(wide(&sheet.beside) as u16 + 2);
        canvas.put(area.x + 3, area.y, stop, &cut(&sheet.title, usize::from(stop.saturating_sub(area.x + 3))), STRONG);
        draw(canvas, stop, area.y, close.x, &sheet.beside);
        self.hits.push((close, on(App::close_page)));
        let foot = (sheet.foot.len() as u16).min(area.h.saturating_sub(4));
        let body = Rect::new(area.x, area.y + 2, area.w, area.h.saturating_sub(2 + foot + u16::from(foot > 0)));
        let height = usize::from(body.h);
        let presses: Vec<Press> = sheet.rows.iter().chain(&sheet.foot).filter_map(|row| row.press.clone()).collect();
        let said: Vec<String> = sheet.rows.iter().chain(&sheet.foot).filter(|row| row.press.is_some()).map(|row| row.spans.iter().map(|span| span.text.as_str()).collect()).collect();
        let now = self.now;
        let open = self.panel.last_mut().unwrap();
        // As many as before: one of them only reads otherwise.
        if said.len() != open.said.len() && let Some(before) = open.said.get(open.chosen) {
            let place = |one: &String| said.iter().position(|other| other == one);
            if let Some(at) = place(before) {
                open.chosen = at;
            } else {
                // It went: to the one that followed it, else to the one before, and where none of them is left it is another page.
                let near = open.said[open.chosen..].iter().find_map(place).or_else(|| open.said[..open.chosen].iter().rev().find_map(place));
                (open.chosen, open.moved_at) = (near.unwrap_or(0), now);
            }
        }
        // What is pressed there is done at once, and for good: the Enter that opened the page, pressed twice, was not meant for it.
        if open.said.is_empty() && !said.is_empty() && matches!(page, Page::Goal(_) | Page::Trust | Page::Surface(_) | Page::Schedule(_)) {
            open.moved_at = now;
        }
        open.said = said;
        open.chosen = open.chosen.min(presses.len().saturating_sub(1));
        open.height = height;
        if let Some(on) = sheet.begins_on.filter(|_| !open.is_begun) {
            (open.chosen, open.is_begun) = (on, true);
        }
        if let Some(from) = sheet.starts.filter(|_| !open.is_begun) {
            (open.top, open.is_begun) = (from, true);
        }
        open.keys = sheet.letters.iter().map(|(sign, does, _)| (sign.to_string(), does.clone())).collect();
        open.letters = sheet.letters.into_iter().map(|(sign, _, press)| (sign, press)).collect();
        // The chosen line is in view, unless one has scrolled away from it by hand.
        let mut place = 0;
        let mut at = None;
        for (index, row) in sheet.rows.iter().enumerate() {
            if row.press.is_some() {
                if place == open.chosen {
                    at = Some(index);
                }
                place += 1;
            }
        }
        if let Some(at) = at.filter(|_| self.shows_chosen) {
            open.top = open.top.clamp((at + 1).saturating_sub(height), if at < 3 { 0 } else { at });
        }
        self.shows_chosen = false;
        open.top = open.top.min(sheet.rows.len().saturating_sub(height));
        let (top, chosen) = (open.top, open.chosen);
        open.presses = presses;
        open.asks_to = sheet.asks.end;
        if !sheet.asks.is_empty() {
            let whole: String = sheet.rows[sheet.asks.clone()].iter().flat_map(|row| &row.spans).map(|span| span.text.as_str()).collect();
            if whole != open.said_whole {
                // Another question in the same place: the Enter that answered the one before may still be on its way.
                if !open.said_whole.is_empty() {
                    open.moved_at = now;
                }
                (open.seen, open.said_whole) = (0, whole);
            }
            if top <= open.seen {
                open.seen = open.seen.max((top + height).min(sheet.asks.end));
            }
        }
        let mut place = 0;
        let mut show = |app: &mut Self, canvas: &mut Canvas, row: &Row, y: Option<u16>| {
            let is_chosen = row.press.is_some() && place == chosen;
            let own = place;
            place += usize::from(row.press.is_some());
            let Some(y) = y else { return };
            app.draw_row(canvas, row, Rect::new(area.x, y, area.w, 1), y);
            let line = Rect::new(area.x, y, area.w, 1);
            if is_chosen && is_focused {
                if row.ground == Paint::None {
                    canvas.ground(line, Paint::Lift);
                }
                canvas.put(area.x, y, area.x + 1, "▎", Style::new(Paint::FireText));
            }
            if let Some(press) = &row.press {
                let press = press.clone();
                app.hits.push((line, on(move |app| {
                    if let Some(open) = app.panel.last_mut() {
                        open.chosen = own;
                    }
                    press.go(app);
                })));
            }
        };
        for (index, row) in sheet.rows.iter().enumerate() {
            let y = (index >= top && index < top + height).then(|| body.y + (index - top) as u16);
            show(self, canvas, row, y);
        }
        for (index, row) in sheet.foot.iter().enumerate() {
            show(self, canvas, row, (index < usize::from(foot)).then(|| area.foot() - foot + index as u16));
        }
        if let Page::Picture { path, .. } = &page {
            self.draw_picture(canvas, Rect::new(area.x + 3, body.y, area.w.saturating_sub(4), body.h), path);
        }
        if top + height < sheet.rows.len() && height > 0 {
            canvas.put(end.saturating_sub(1), body.foot() - 1, end, "↓", FAINT);
        }
    }

    pub fn panel_keys(&self) -> Vec<(String, String)> {
        let mut keys = vec![("⏎".to_string(), t!("list.finder.open")), ("esc".into(), t!("keys.does.back"))];
        keys.extend(self.panel.last().map(|open| open.keys.clone()).unwrap_or_default());
        keys
    }
    /// What its letters do, for the palette: on the last line there is rarely room for all.
    pub fn panel_doings(&self) -> Vec<super::menu::Item> {
        let Some(open) = self.panel.last() else { return vec![] };
        open.letters.iter().zip(&open.keys).map(|((_, press), (sign, does))| {
            let press = press.clone();
            super::menu::item(does.clone(), move |app| press.go(app)).fact(sign.clone())
        }).collect()
    }
    /// The how-manieth of its lines that can be pressed the keys are on.
    pub fn chosen_in_panel(&self) -> usize {
        self.panel.last().map_or(0, |open| open.chosen)
    }
    /// Brings what was not seen yet of all that a yes would be for. False: all of it was.
    pub fn brings_rest(&mut self) -> bool {
        let Some(open) = self.panel.last() else { return false };
        // Two presses in a row are one.
        self.now - open.moved_at < super::ask::GUARD || self.brings_until(open.asks_to)
    }
    /// Brings the first of the lines before this one that was not seen yet. False: all were.
    pub fn brings_until(&mut self, line: usize) -> bool {
        let now = self.now;
        let Some(open) = self.panel.last_mut() else { return false };
        if open.seen >= line {
            return false;
        }
        if now - open.moved_at >= super::ask::GUARD {
            open.top = open.seen.saturating_sub(usize::from(open.height > 1));
            open.moved_at = now;
        }
        true
    }
    pub fn scroll_panel(&mut self, by: isize) {
        if let Some(open) = self.panel.last_mut() {
            open.top = open.top.saturating_add_signed(by);
        }
    }
    pub fn paste_panel(&mut self, _text: &str) -> bool {
        false
    }

    pub fn press_panel(&mut self, key: Key) -> bool {
        let now = self.now;
        let Some(open) = self.panel.last_mut() else { return false };
        let count = open.presses.len();
        let height = open.height.max(2) as isize;
        // Where nothing can be chosen the arrows scroll.
        let mut step = |by: isize| {
            if count < 2 {
                open.top = open.top.saturating_add_signed(by);
            } else {
                open.chosen = open.chosen.saturating_add_signed(by).min(count - 1);
            }
        };
        match key.code {
            Code::Up => step(-1),
            Code::Down => step(1),
            Code::PageUp => open.top = open.top.saturating_add_signed(2 - height),
            Code::PageDown => open.top = open.top.saturating_add_signed(height - 2),
            Code::Home => (open.top, open.chosen) = (0, 0),
            Code::End => (open.top, open.chosen) = (usize::MAX / 2, count.saturating_sub(1)),
            Code::Enter => {
                if now - open.moved_at < super::ask::GUARD {
                    return true;
                }
                if let Some(press) = open.presses.get(open.chosen).cloned() {
                    press.go(self);
                }
            }
            Code::Esc | Code::Backspace => self.close_page(),
            _ => {
                let Some(sign) = key.command() else { return false };
                if let Some((_, press)) = open.letters.iter().find(|(one, _)| *one == sign).cloned() {
                    press.go(self);
                } else if sign == 'j' || sign == 'k' {
                    step(if sign == 'j' { 1 } else { -1 });
                } else {
                    return false;
                }
            }
        }
        self.shows_chosen = match key.code {
            Code::PageUp | Code::PageDown => false,
            // It may have brought what has to be read first.
            Code::Enter => self.panel.last().is_none_or(|open| open.moved_at != now),
            _ => true,
        };
        true
    }
}
