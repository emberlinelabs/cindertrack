//! A chat being read. Every thing on the page is laid out once and kept; only what is in view is laid out at all.

use super::{App, Press, on};
use crate::{
    clean, code,
    look::{FAINT, FIRE, INK, MINUS, PLUS, Paint, SOFT, STRONG, Style},
    markdown,
    page::list::{kind_key, name_of},
    reply::{Reply, reply_in, words_of},
    screen::{Canvas, Rect},
    shapes::*,
    store::Older,
    t,
    text::{Row as Line, Span, cut, cut_middle, lines, span, wide, wrap},
    turns::{Changed, Fold, Part, Row, Run, Turn, Turns, What, act_of, helper_of, is_goal, is_persons, lines_of, subject_of, surface_of},
    words,
};
use std::{
    collections::{HashMap, HashSet},
    rc::Rc,
};

/// One line or block of the page.
#[derive(Clone)]
pub struct Entry {
    pub id: Id,
    pub kind: Kind,
    pub depth: usize,
    pub turn: Option<Rc<Turn>>,
    pub is_open: bool,
    /// Whether a line is left free above it.
    gap: bool,
}

#[derive(Clone)]
pub enum Kind {
    /// What the person asked, which heads its turn.
    Asked(Row),
    /// `grows`: its words are still being written. `on_way`: said on the way to the answer, and quieter than it.
    Words { item: Row, grows: bool, on_way: bool },
    Thought(Row),
    Act { item: Row, in_run: bool, tries: usize, waits: bool },
    Steps(Row),
    Ask(Row),
    Line(Row),
    Fold(Fold),
    Run(Rc<Run>),
    Helper(Row),
    Goal(String),
    Surface(Id),
    Crew(Id),
    Woken,
    Model(String),
    Ended { row: Row, is_last: bool },
    Files,
    /// Sent, and not taken up yet.
    Sent(crate::store::Waiting),
}

/// Laid out for a width, and true for as long as nothing in the stamp is another.
struct Block {
    stamp: (usize, u64, bool, u16, u8),
    /// Holds on to what the stamp points at, or something else might come to lie in that place and pass for it.
    _of: Entry,
    rows: Rc<Vec<Line>>,
}

/// Of a text that grows, what stands before its last blank line does not change any more.
#[derive(Default)]
struct Growing {
    id: Id,
    columns: u16,
    until: usize,
    rows: Vec<Line>,
}

#[derive(Default)]
pub struct Talk {
    turns: Turns,
    /// Opened and closed by the person, by the id of the entry or turn.
    pub opened: HashMap<Id, bool>,
    pub entries: Vec<Entry>,
    of_turns: HashMap<Id, (Rc<Turn>, u64, Vec<Entry>)>,
    blocks: HashMap<Id, Block>,
    growing: Growing,
    seen: (u64, u64, u64, bool),
    goals: Vec<String>,
    opened_rev: u64,
    /// The first entry in view and how many of its lines are above; nothing: the end is in view, and stays so.
    anchor: Option<(Id, usize)>,
    /// The entry the keys are on.
    pub chosen: Option<Id>,
    /// How many entries were laid out, for a test of what a long chat costs.
    pub laid: usize,
    height: usize,
    columns: u16,
    is_fresh: bool,
}

impl Talk {
    pub fn is_at_end(&self) -> bool {
        self.anchor.is_none()
    }
    pub fn to_end(&mut self) {
        self.anchor = None;
        self.chosen = None;
    }
    /// Everything is laid out anew, in other colours or another language.
    pub fn forget(&mut self) {
        self.blocks.clear();
        self.growing = Growing::default();
        self.is_fresh = false;
        self.of_turns.clear();
        self.turns = Turns::default();
    }
    pub fn toggle(&mut self, id: &str, is_open: bool) {
        self.opened.insert(id.into(), !is_open);
        self.opened_rev += 1;
    }

    /// Makes entries of what the store has, where something in it changed.
    fn refresh(&mut self, app: &App, chat: &str) {
        let Some(view) = app.store.view(chat) else { return };
        let waiting = app.store.waiting(chat);
        let going = app.store.chats.get(chat).and_then(|line| going_now(line));
        let sent = waiting.iter().fold(waiting.len() as u64, |sum, one| sum * 4 + 1 + u64::from(one.error.is_some()) + u64::from(one.is_taken)) + going.map_or(0, |one| one.text.len() as u64 + 1) * 1000;
        let stamp = (view.rev, self.opened_rev, sent, app.shows_thoughts());
        let goals = app.goals_under(chat);
        if self.is_fresh && self.seen == stamp && self.goals == goals {
            return;
        }
        (self.seen, self.is_fresh, self.goals) = (stamp, true, goals);
        let rows = view.shown();
        let turns = self.turns.read(&rows, app.shows_thoughts());
        let mut of_turns = HashMap::new();
        let mut model: Option<&str> = None;
        self.entries.clear();
        for (index, turn) in turns.iter().enumerate() {
            let mine = turn.body().and_then(|body| body.model.as_deref());
            let from = mine.filter(|mine| model.is_some_and(|model| model != *mine));
            model = mine.or(model);
            let is_last = index + 1 == turns.len();
            let key = self.opened_rev * 4 + u64::from(is_last) * 2 + u64::from(from.is_some());
            let known = self.of_turns.remove(&turn.id).filter(|(old, old_key, _)| Rc::ptr_eq(old, turn) && *old_key == key);
            let entries = known.map_or_else(|| entries_of(turn, &self.opened, from, is_last), |(_, _, entries)| entries);
            self.entries.extend(entries.iter().cloned());
            of_turns.insert(turn.id.clone(), (turn.clone(), key, entries));
        }
        self.of_turns = of_turns;
        // An agent may open a goal in a way that leaves no line of it in the talk.
        let told: HashSet<&String> = self.entries.iter().filter_map(|entry| if let Kind::Goal(title) = &entry.kind { Some(title) } else { None }).collect();
        let untold: Vec<Entry> = self.goals.iter().filter(|title| !told.contains(title)).enumerate().map(|(at, title)| Entry { id: format!("goal:{title}"), kind: Kind::Goal(title.clone()), depth: 0, turn: None, is_open: false, gap: at == 0 }).collect();
        self.entries.extend(untold);
        let sent = waiting.iter().filter(|one| one.error.is_none()).cloned().chain(going.map(|message| crate::store::Waiting { message: message.clone(), is_taken: true, error: None }));
        for one in sent {
            self.entries.push(Entry { id: format!("sent:{}", one.message.id), kind: Kind::Sent(one), depth: 0, turn: None, is_open: false, gap: true });
        }
        if let Some(first) = self.entries.first_mut() {
            first.gap = false;
        }
        if self.blocks.len() > 4 * self.entries.len() + 400 {
            let there: HashSet<&str> = self.entries.iter().map(|entry| entry.id.as_str()).collect();
            self.blocks.retain(|id, _| there.contains(id.as_str()));
        }
    }

    fn at(&self, id: &str) -> Option<usize> {
        self.entries.iter().position(|entry| entry.id == id)
    }

    fn rows(&mut self, app: &mut App, index: usize) -> Rc<Vec<Line>> {
        let entry = &self.entries[index];
        let (item, last) = match &entry.kind {
            Kind::Asked(item) | Kind::Words { item, .. } | Kind::Thought(item) | Kind::Act { item, .. } | Kind::Steps(item) | Kind::Ask(item) | Kind::Line(item) | Kind::Helper(item) => (Rc::as_ptr(item) as usize, item.last),
            Kind::Run(run) => (Rc::as_ptr(run) as usize, 0),
            Kind::Fold(_) | Kind::Files | Kind::Ended { .. } | Kind::Woken | Kind::Model(_) => (entry.turn.as_ref().map_or(0, |turn| Rc::as_ptr(turn) as usize), 0),
            // They tell of things that change without the chat.
            Kind::Goal(_) | Kind::Surface(_) | Kind::Crew(_) | Kind::Sent(_) => (0, u64::MAX),
        };
        // What stands around a row says these of it, and changes without it.
        let is_on = match &entry.kind {
            Kind::Act { waits, .. } => u8::from(*waits),
            Kind::Words { grows, on_way, .. } => u8::from(*grows) + 2 * u8::from(*on_way),
            _ => 0,
        };
        let stamp = (item, last, entry.is_open, self.columns, is_on);
        if last != u64::MAX && let Some(block) = self.blocks.get(&entry.id).filter(|block| block.stamp == stamp) {
            return block.rows.clone();
        }
        self.laid += 1;
        let entry = entry.clone();
        let columns = usize::from(self.columns).saturating_sub(2 * entry.depth);
        let mut rows = match &entry.kind {
            Kind::Words { item, grows: true, .. } => {
                let Body::Words(body) = &item.body else { unreachable!() };
                self.growing.rows(&item.id, &body.text, self.columns)
            }
            _ => app.lay(&entry, columns),
        };
        if entry.depth > 0 {
            rows = rows.into_iter().map(|row| row.indent(2 * entry.depth)).collect();
        }
        if entry.gap {
            rows.insert(0, Line::default());
        }
        let rows = Rc::new(rows);
        self.blocks.insert(entry.id.clone(), Block { stamp, _of: entry, rows: rows.clone() });
        rows
    }

    /// Moves what is in view by so many lines; at the end it holds on to it.
    fn scroll(&mut self, app: &mut App, by: isize) {
        if self.entries.is_empty() || by == 0 {
            return;
        }
        let (mut index, mut offset) = match self.anchor.as_ref().and_then(|(id, offset)| Some((self.at(id)?, *offset as isize))) {
            Some(place) => place,
            None if by > 0 => return,
            None => self.first_at_end(app),
        };
        offset += by;
        while offset < 0 && index > 0 {
            index -= 1;
            offset += self.rows(app, index).len() as isize;
        }
        offset = offset.max(0);
        while index + 1 < self.entries.len() {
            let tall = self.rows(app, index).len() as isize;
            if offset < tall {
                break;
            }
            offset -= tall;
            index += 1;
        }
        // Whether what is left fills the window.
        let mut left = -offset;
        for at in index..self.entries.len() {
            left += self.rows(app, at).len() as isize;
            if left > self.height as isize {
                self.anchor = Some((self.entries[index].id.clone(), offset as usize));
                return;
            }
        }
        self.anchor = None;
    }

    /// Where the window begins when the end is in view.
    fn first_at_end(&mut self, app: &mut App) -> (usize, isize) {
        let mut left = self.height as isize;
        for index in (0..self.entries.len()).rev() {
            let tall = self.rows(app, index).len() as isize;
            if tall >= left {
                return (index, tall - left);
            }
            left -= tall;
        }
        (0, 0)
    }

    /// Brings an entry into view.
    fn show(&mut self, app: &mut App, index: usize) {
        let (mut first, mut offset) = match self.anchor.as_ref().and_then(|(id, offset)| Some((self.at(id)?, *offset as isize))) {
            Some(place) => place,
            None => self.first_at_end(app),
        };
        if index < first || (index == first && offset > 0) {
            (first, offset) = (index, 0);
        } else {
            let mut below = -offset;
            for at in first..=index {
                below += self.rows(app, at).len() as isize;
            }
            let over = below - self.height as isize;
            if over <= 0 {
                return;
            }
            // Not further than its own first line.
            let own = self.rows(app, index).len() as isize;
            self.scroll(app, over.min(below - own));
            return;
        }
        self.anchor = Some((self.entries[first].id.clone(), offset as usize));
        self.scroll(app, 0);
    }
}

/// What was sent to an agent at rest: it is on its way, and stands in the talk until its row comes. All else in the queue waits over the box.
pub fn going_now(chat: &ChatLine) -> Option<&Outgoing> {
    chat.queue.first().filter(|first| first.later.is_none() && first.changing.is_none() && !chat.queue_held && !matches!(chat.state, ChatState::Working | ChatState::Asking))
}

impl Growing {
    fn rows(&mut self, id: &str, text: &str, columns: u16) -> Vec<Line> {
        if self.id != id || self.columns != columns || self.until > text.len() || !text.is_char_boundary(self.until) {
            *self = Self { id: id.into(), columns, ..Self::default() };
        }
        let most = usize::from(columns);
        // Up to the last blank line that is in no code, and after which nothing belongs to what stands before it.
        let mut is_in_code = false;
        let mut at = self.until;
        let mut stop = None;
        for line in text[self.until..].split_inclusive('\n') {
            let bare = line.trim_start();
            if bare.starts_with("```") || bare.starts_with("~~~") {
                is_in_code = !is_in_code;
            }
            at += line.len();
            let next = text[at..].chars().next();
            if !is_in_code && bare.trim_end().is_empty() && line.ends_with('\n') && next.is_some_and(|next| !next.is_whitespace()) {
                stop = Some(at);
            }
        }
        if let Some(stop) = stop.filter(|stop| *stop > self.until) {
            let done = said(&text[self.until..stop], most);
            join(&mut self.rows, done);
            self.until = stop;
        }
        let mut all = self.rows.clone();
        join(&mut all, said(&tidy(&text[self.until..]), most));
        all
    }
}
fn join(all: &mut Vec<Line>, more: Vec<Line>) {
    if !all.is_empty() && !more.is_empty() {
        all.push(Line::default());
    }
    all.extend(more);
}

/// What is half there already looks as it will: a bold word is bold from its first letter, and the head of a table is no line of bars.
fn tidy(text: &str) -> String {
    if text.matches("```").count() % 2 == 1 {
        return text.into();
    }
    let from = text.rfind("\n\n").map_or(0, |at| at + 2);
    let (before, last) = text.split_at(from);
    let mut last = last.to_string();
    let mut table = last.lines();
    if let (Some(head), rule, None) = (table.next(), table.next(), table.next())
        && head.trim_start().starts_with('|') && head.len() > 2 && rule.unwrap_or_default().chars().all(|sign| "|:- ".contains(sign))
    {
        let cells = head.trim().trim_matches('|').split('|').count();
        return format!("{before}{head}\n|{}", " --- |".repeat(cells));
    }
    if last.matches('`').count() % 2 == 1 {
        last.push('`');
    } else if last.matches("**").count() % 2 == 1 {
        let kept = last.trim_end().trim_end_matches('*').len();
        last.truncate(kept);
        last.push_str(if last.ends_with(char::is_whitespace) || last.is_empty() { "" } else { "**" });
    } else if let Some(at) = last.rfind("](") && !last[at..].contains(')') && let Some(begin) = last[..at].rfind('[') {
        last = format!("{}{}", &last[..begin], &last[begin + 1..at]);
    }
    format!("{before}{last}")
}

fn entries_of(turn: &Rc<Turn>, opened: &HashMap<Id, bool>, model: Option<&str>, is_last: bool) -> Vec<Entry> {
    let mut entries: Vec<Entry> = Vec::new();
    let mut add = |id: String, kind: Kind, depth: usize, is_open: bool| {
        // Acts stand under each other without a line between them; what is read has room around it.
        let is_line = |kind: &Kind| !matches!(kind, Kind::Words { .. } | Kind::Thought(_) | Kind::Asked(_) | Kind::Files | Kind::Goal(_) | Kind::Ended { .. } | Kind::Ask(_));
        let gap = entries.last().is_none_or(|before: &Entry| !(is_line(&before.kind) && is_line(&kind)) && !(matches!(kind, Kind::Goal(_)) && matches!(before.kind, Kind::Goal(_))));
        entries.push(Entry { id, kind, depth, turn: Some(turn.clone()), is_open, gap });
    };
    if let Some(model) = model {
        add(format!("{}:model", turn.id), Kind::Model(model.into()), 0, false);
    }
    let body = turn.body();
    if body.is_some_and(|body| body.woken) {
        add(format!("{}:woken", turn.id), Kind::Woken, 0, false);
    }
    let is_open = opened.get(&turn.id).copied().unwrap_or(false);
    for (index, part) in turn.parts.iter().enumerate() {
        if let Some(fold) = turn.fold.as_ref().filter(|fold| fold.at == index) {
            add(format!("{}:fold", turn.id), Kind::Fold(fold.clone()), 0, is_open);
        }
        if part.folds && !is_open {
            continue;
        }
        part_entries(part, turn, opened, 0, index == 0, &mut add);
    }
    if turn.is_live {
        return entries;
    }
    if let Some(body) = body {
        if body.error.is_some() || (turn.fold.is_none() && body.how != HowEnded::Done) {
            add(format!("{}:ended", turn.id), Kind::Ended { row: turn.row.clone().unwrap(), is_last }, 0, false);
        }
        if !turn.files.is_empty() {
            add(format!("{}:files", turn.id), Kind::Files, 0, opened.get(&format!("{}:files", turn.id)).copied().unwrap_or(false));
        }
    }
    entries
}

fn part_entries(part: &Part, turn: &Turn, opened: &HashMap<Id, bool>, depth: usize, is_first: bool, add: &mut dyn FnMut(String, Kind, usize, bool)) {
    let is_open = |id: &str| opened.get(id).copied().unwrap_or(false);
    match &part.what {
        What::Run(run) => {
            let shown = is_open(&part.id);
            add(part.id.clone(), Kind::Run(Rc::new(Run::clone(run))), depth, shown);
            if shown {
                run.items.iter().for_each(|item| row_entry(item, &item.id, turn, opened, depth + 1, (true, false), add));
            }
        }
        What::Helper { item, inside } => {
            let shown = is_open(&part.id);
            add(part.id.clone(), Kind::Helper(item.clone()), depth, shown);
            if shown {
                inside.iter().for_each(|one| part_entries(one, turn, opened, depth + 1, false, add));
            }
        }
        What::Row(item) => {
            if is_first && is_persons(item) && matches!(&item.body, Body::Words(words) if words.from.is_none()) {
                return add(part.id.clone(), Kind::Asked(item.clone()), depth, is_open(&part.id));
            }
            // The act it is about says that it waits, and the question itself stands over the message box.
            if matches!(&item.body, Body::Ask(ask) if ask.state == AskState::Open && ask.ask.kind == AskKind::Permission) && !turn.waits.is_empty() {
                return;
            }
            row_entry(item, &part.id, turn, opened, depth, (false, part.on_way), add);
        }
    }
}

fn row_entry(item: &Row, id: &str, turn: &Turn, opened: &HashMap<Id, bool>, depth: usize, (in_run, on_way): (bool, bool), add: &mut dyn FnMut(String, Kind, usize, bool)) {
    let is_open = opened.get(id).copied().unwrap_or(false);
    let is_last = turn.items.last().is_some_and(|last| Rc::ptr_eq(last, item));
    let kind = match &item.body {
        Body::Act(act) => {
            if is_goal(item) {
                Kind::Goal(act.act.input["title"].as_str().unwrap_or_default().into())
            } else if let Some(surface) = surface_of(item) {
                Kind::Surface(surface)
            } else if let Some(helper) = helper_of(item) {
                Kind::Crew(helper)
            } else if act.act.kind == ActKind::Plan {
                Kind::Steps(item.clone())
            } else {
                Kind::Act { item: item.clone(), in_run, tries: tries_before(item, &turn.items), waits: turn.waits.contains(&item.id) }
            }
        }
        Body::Words(_) => Kind::Words { item: item.clone(), grows: turn.is_live && is_last, on_way },
        Body::Thought(_) => Kind::Thought(item.clone()),
        Body::Ask(_) => Kind::Ask(item.clone()),
        Body::Folded(_) | Body::Said(_) => Kind::Line(item.clone()),
        Body::Turn(_) | Body::Unknown => return,
    };
    add(id.into(), kind, depth, is_open);
}

/// So often the same was tried in vain before it.
fn tries_before(row: &Row, items: &[Row]) -> usize {
    let subject = subject_of(&act_of(row).unwrap().act);
    items.iter().take_while(|item| !Rc::ptr_eq(item, row)).filter(|item| item.parent == row.parent).filter_map(|item| act_of(item)).filter(|act| subject_of(&act.act) == subject).fold(0, |count, act| if act.state == ActState::Failed { count + 1 } else { 0 })
}

/// Words of an agent, a step in from the edge.
fn said(text: &str, columns: usize) -> Vec<Line> {
    markdown::rows(text, columns.saturating_sub(4)).into_iter().map(|row| row.indent(2)).collect()
}
/// The same words, less loud than an answer.
fn quieter(mut rows: Vec<Line>, ink: Paint) -> Vec<Line> {
    for span in rows.iter_mut().flat_map(|row| &mut row.spans) {
        if matches!(span.style.fg, Paint::Ink | Paint::Soft) {
            span.style.fg = ink;
        }
    }
    rows
}

pub fn counts(lines: Option<(f64, f64)>) -> Vec<Span> {
    match lines {
        Some((added, removed)) if added + removed > 0.0 => {
            let mut spans = Vec::new();
            if added > 0.0 {
                spans.push(span(format!("+{}", words::number(added)), PLUS));
            }
            if removed > 0.0 {
                spans.push(span(format!("{}−{}", if spans.is_empty() { "" } else { " " }, words::number(removed)), MINUS));
            }
            spans
        }
        _ => vec![],
    }
}

/// What the app said to the agent, in the words of the person who reads it, and what of it they wrote themselves; `None`: it is somebody's own words.
pub fn told_as(text: &str) -> Option<(String, Option<String>)> {
    if text.starts_with("From CinderTrack") {
        // The names of the helpers it tells of, by the lines the core writes (`core/crew/report.ts`).
        let mut names: Vec<String> = Vec::new();
        for line in text.lines().filter(|line| line.trim_start_matches("(You know this already.) ").starts_with("From CinderTrack")) {
            let Some((_, rest)) = line.split_once("our helper \"") else { continue };
            let Some((name, after)) = rest.split_once("\" (") else { continue };
            if after.split_once(')').is_some_and(|(id, _)| id.len() == 12) && !names.iter().any(|one| one == name) {
                names.push(clean::line(name));
            }
        }
        if !names.is_empty() {
            return Some((t!("crew.told", names = words::facts(&names)), None));
        }
    }
    let (key, values) = words::order_in(text)?;
    let values: Vec<(&str, words::Value)> = values.iter().map(|(name, value)| (name.as_str(), words::Value::from(clean::line(value)))).collect();
    let theirs = values.iter().find(|(name, _)| *name == "answer").and_then(|(_, value)| if let words::Value::Text(text) = value { Some(text.clone()) } else { None });
    Some((words::read(&format!("chat.orders.{key}"), &values), theirs))
}

/// The sentence of an act, the thing it is about in the look of code.
/// The same without its colours.
pub fn sentence_text(act: &ActBody) -> String {
    sentence(act, false, 400).into_iter().map(|span| span.text).collect::<String>().trim().to_string()
}
fn sentence(act: &ActBody, waits: bool, room: usize) -> Vec<Span> {
    let tense = if waits { "asks" } else { match act.state { ActState::Running => "doing", ActState::Ok => "did", ActState::Failed => "inVain", ActState::Refused => "refusedTo", _ => "cut" } };
    let one = &act.act;
    if let Some(own) = own_tool(one) {
        let says = |state: &str| t!(&format!("act.own.{own}.{state}"));
        let (text, style) = if waits { (t!("state.with", what = t!("act.waits"), more = words::lower_first(&says("doing"))), FIRE) } else { (says(match act.state { ActState::Running | ActState::Lost | ActState::Unknown => "doing", ActState::Ok => "did", _ => "inVain" }), SOFT) };
        return vec![span(cut(&text, room), style)];
    }
    let (what, is_code) = about(one);
    if what.is_empty() && act.state == ActState::Running {
        return vec![span(t!("act.arriving"), SOFT)];
    }
    let how = if one.kind == ActKind::Change && one.files.len() == 1 { one.files[0].how } else { FileHow::Edit };
    let key = if tense == "did" && matches!(how, FileHow::New | FileHow::Delete | FileHow::Move) { format!("act.did.{}", how.name()) } else { format!("act.{tense}.{}", kind_key(one.kind)) };
    let (before, after) = words::around(&key, "what");
    let left = room.saturating_sub(crate::screen::width(&before) + crate::screen::width(&after));
    let style = if waits { FIRE } else { SOFT };
    vec![span(before, style), span(if one.kind == ActKind::Run { cut(&what, left) } else { cut_middle(&what, left) }, if is_code { INK } else { SOFT }), span(after, style)]
}

fn own_tool(act: &Act) -> Option<&'static str> {
    crate::turns::own_tool_of(act.kind, if act.kind == ActKind::Run { &act.command } else { &act.name })
}

fn about(act: &Act) -> (String, bool) {
    let text = match act.kind {
        ActKind::Run => act.command.trim().lines().next().unwrap_or_default().to_string(),
        ActKind::Read => name_of(&act.path).to_string(),
        ActKind::Change => match act.files.as_slice() {
            [] => String::new(),
            [one] => name_of(&one.path).to_string(),
            [first, others @ ..] => t!("act.andMore", what = name_of(&first.path), count = others.len()),
        },
        ActKind::Search => act.query.clone(),
        ActKind::Fetch => return (clean::line(act.address.trim_start_matches("https://").trim_start_matches("http://").trim_end_matches('/')), false),
        ActKind::Helper => return (clean::line(&act.title), false),
        ActKind::Plan => return (t!("act.steps", done = act.steps.iter().filter(|step| step.state == StepState::Done).count(), count = act.steps.len()), false),
        _ => act.name.trim_start_matches("mcp__").replace("__", " "),
    };
    (clean::whole_line(&text), true)
}

/// What an act of a kind we do not know was given, one field a line, nothing left out.
pub fn fields_of(input: &Any) -> Vec<(String, String)> {
    let text = |value: &Any| value.as_str().map_or_else(|| serde_json::to_string_pretty(value).unwrap_or_default(), str::to_string);
    match input {
        Any::Null => vec![],
        Any::Object(fields) => fields.iter().map(|(name, value)| (name.clone(), text(value))).collect(),
        other => vec![(String::new(), text(other))],
    }
}
/// The field that says most, for the closed line.
fn gist(input: &Any) -> String {
    let fields = fields_of(input);
    let told = fields.iter().find(|(name, _)| ["title", "query", "name", "path", "file", "url", "command", "text", "question", "description"].contains(&name.to_lowercase().as_str())).or_else(|| fields.iter().find(|(_, value)| value.len() < 200));
    told.map(|(_, value)| clean::line(value.lines().next().unwrap_or_default())).unwrap_or_default()
}

/// Where an act led out of the project, by the rules of `placeOf` in `web/chat/act-words.ts`.
fn place_of(act: &Act) -> Option<String> {
    let server = match act.kind {
        ActKind::Fetch => {
            let place = act.address.split_once("://").map_or(act.address.as_str(), |(_, rest)| rest).split(['/', '?', '#']).next()?;
            place.rsplit('@').next()?.trim_start_matches("www.")
        }
        ActKind::Other if own_tool(act).is_none() => match act.name.strip_prefix("mcp__") {
            Some(name) => name.split_once("__")?.0,
            None => act.name.split_once('.')?.0,
        },
        _ => return None,
    };
    (server != "cindertrack" && !server.contains(' ')).then(|| clean::line(server))
}
/// The rest of a path that lies in this folder, or is it. `/a/proj-old` does not lie in `/a/proj`.
pub fn below<'a>(path: &'a str, folder: &str) -> Option<&'a str> {
    path.strip_prefix(folder).filter(|rest| !folder.is_empty() && (rest.is_empty() || rest.starts_with(['/', '\\'])))
}
/// False while the folder is not known: nothing is called strange on a guess.
fn is_outside(path: &str, folder: &str) -> bool {
    if !path.starts_with(['/', '\\', '~']) && path.as_bytes().get(1) != Some(&b':') {
        return path.starts_with("../");
    }
    !folder.is_empty() && !path.strip_prefix(folder).is_some_and(|rest| rest.starts_with(['/', '\\']))
}

/// "npm test failed". One of our own tools has a sentence and no name.
fn wrong_line(act: &ActBody, room: usize, style: Style) -> Vec<Span> {
    let how = if act.state == ActState::Refused { t!("act.isRefused") } else { t!("act.failed") };
    if own_tool(&act.act).is_some() {
        return vec![span(words::lower_first(&words::facts([sentence_text(act), how])), MINUS)];
    }
    vec![span("", SOFT), span(cut(&about(&act.act).0, room), style), span(format!(" {how}"), MINUS)]
}

/// Several acts in one line, by the rules of `sumOf` in `web/chat/act-words.ts`: what one would look inside for, the most pressing first.
fn sum_of(run: &Run, folder: &str) -> Vec<Span> {
    let over: Vec<&ActBody> = run.items.iter().filter_map(|item| act_of(item)).filter(|act| act.state != ActState::Running).collect();
    let well = || over.iter().filter(|act| act.state == ActState::Ok);
    let failed = || run.failed.iter().filter_map(|row| act_of(row));
    let wrong = failed().find(|act| act.state == ActState::Failed).or_else(|| failed().next());
    let mut parts: Vec<Vec<Span>> = Vec::new();
    if let Some(act) = wrong {
        // A long command leaves room for what stands behind it.
        parts.push(wrong_line(act, 24, INK));
    }
    let (out, within): (Vec<Changed>, Vec<Changed>) = crate::turns::files_of(well().flat_map(|act| &act.act.files)).into_iter().partition(|file| is_outside(&file.path, folder));
    let mut places: Vec<String> = Vec::new();
    for place in out.iter().map(|file| clean::line(name_of(&file.path))).chain(well().filter_map(|act| place_of(&act.act))) {
        if !places.contains(&place) {
            places.push(place);
        }
    }
    let is_one = over.len() == 1 && wrong.is_none() && over[0].act.kind != ActKind::Change;
    if !places.is_empty() && !is_one {
        parts.push(vec![span(t!("act.outside", what = words::facts(&places)), SOFT)]);
    }
    if !within.is_empty() {
        let files = within.into_iter().map(|file| FileChange { path: file.path, how: file.how, ..Default::default() }).collect();
        parts.push(sentence(&ActBody { act: Act { kind: ActKind::Change, files, ..Default::default() }, state: ActState::Ok, ..Default::default() }, false, 400));
    }
    if parts.is_empty() {
        let last = over.iter().rfind(|act| is_one || !matches!(act.act.kind, ActKind::Read | ActKind::Search | ActKind::Plan));
        parts.push(last.map_or_else(|| vec![span(t!("act.onlyRead"), SOFT)], |act| sentence(act, false, 400)));
    }
    if over.len() > 1 {
        parts.push(vec![span(t!("act.tools", count = over.len()), SOFT)]);
    }
    let mut line = Vec::new();
    for (index, mut part) in parts.into_iter().enumerate() {
        part[0].text = if index == 0 { words::upper_first(&part[0].text) } else { words::lower_first(&part[0].text) };
        if index > 0 {
            line.push(span(t!("state.comma"), SOFT));
        }
        line.extend(part);
    }
    line
}

/// The end of a line that says since when something runs. It is written while drawing, for it changes by itself.
pub const CLOCK: &str = "\u{1}";
fn clock(since: f64) -> Span {
    span(format!("{CLOCK}{since}"), FAINT)
}

const CLOSED: &str = "▸ ";
const OPEN: &str = "▾ ";
fn sign(is_open: bool) -> Span {
    span(if is_open { OPEN } else { CLOSED }, FAINT)
}

/// Text of a program or a file, each line behind a hair that shows how far it goes.
fn inside(rows: Vec<Vec<Span>>, columns: usize, most: usize) -> Vec<Line> {
    let total = rows.len();
    let mut all: Vec<Line> = rows.into_iter().take(most).flat_map(|line| wrap(&line, columns.saturating_sub(6))).map(|mut spans| {
        spans.insert(0, span("│ ", Style::new(Paint::Line)));
        Line::new(spans).indent(2)
    }).collect();
    if total > most {
        all.push(Line::new(vec![span("│ ", Style::new(Paint::Line)), span(t!("chat.moreFiles", count = total - most), FAINT)]).indent(2));
    }
    all
}
/// More than anybody reads here is opened elsewhere.
const MOST_LINES: usize = 400;

/// Output with the colours it was printed in.
pub fn printed(text: &str) -> Vec<Vec<Span>> {
    let mut rows = vec![Vec::new()];
    for (piece, style) in clean::printed(text.trim_end()) {
        for (index, part) in piece.split('\n').enumerate() {
            if index > 0 {
                rows.push(Vec::new());
            }
            if !part.is_empty() {
                let style = if style.fg == Paint::None { Style { fg: Paint::Soft, ..style } } else { style };
                rows.last_mut().unwrap().push(span(part, style));
            }
        }
    }
    rows
}

/// A difference without its head, each line with its number where the difference says it.
pub fn difference(diff: &str, path: &str, columns: usize, most: usize) -> Vec<Line> {
    let mut rows = Vec::new();
    let (mut old, mut new) = (0_usize, 0_usize);
    let total = diff.lines().count();
    for line in diff.lines().take(most) {
        if let Some(rest) = line.strip_prefix("@@") {
            let number = |sign: char| rest.split(sign).nth(1).and_then(|part| part.split([',', ' ']).next()?.parse().ok()).unwrap_or(1);
            (old, new) = (number('-'), number('+'));
            let heading = rest.split_once("@@").map_or("", |(_, heading)| heading.trim());
            if !rows.is_empty() {
                rows.push(Line::new(vec![span("      ⋯ ", FAINT), span(clean::line(heading), FAINT)]).indent(2));
            }
            continue;
        }
        let (sign, text) = line.split_at_checked(1).unwrap_or(("", ""));
        let (number, ground, style) = match sign {
            "+" => { new += 1; (new - 1, Paint::PlusRow, PLUS) }
            "-" => { old += 1; (old - 1, Paint::MinusRow, MINUS) }
            "\\" => continue,
            _ => { old += 1; new += 1; (new - 1, Paint::None, FAINT) }
        };
        let code = code::colour(&clean::whole(text), path).pop().unwrap_or_default();
        for (index, spans) in wrap(&code, columns.saturating_sub(11)).into_iter().enumerate() {
            let mut all = vec![span(if index == 0 { format!("{number:>5} ") } else { " ".repeat(6) }, FAINT), span(if index == 0 { format!("{} ", if sign == "-" { "−" } else if sign == "+" { "+" } else { " " }) } else { "  ".into() }, style)];
            all.extend(spans);
            rows.push(Line { ground, reach: Some(columns.saturating_sub(4) as u16), ..Line::new(all) }.indent(2));
        }
    }
    if total > most {
        rows.push(Line::one(t!("act.skipped", count = total - most), FAINT).indent(4));
    }
    rows
}

impl App {
    /// Everything but text that grows, which `Growing` lays.
    fn lay(&mut self, entry: &Entry, columns: usize) -> Vec<Line> {
        let id = entry.id.clone();
        let is_open = entry.is_open;
        let chat = self.chat.clone().unwrap_or_default();
        let folds = |id: &str| {
            let (chat, id) = (chat.clone(), id.to_string());
            on(move |app| app.toggle_entry(&chat, &id, is_open))
        };
        let room = columns.saturating_sub(4);
        match &entry.kind {
            Kind::Asked(item) => {
                let Body::Words(words) = &item.body else { return vec![] };
                self.lay_asked(words, item.at, is_open, columns, folds(&id))
            }
            Kind::Sent(one) => {
                let mut rows: Vec<Line> = reply_in(&one.message.text).into_iter().map(|(answers, _)| answers_line(answers, columns)).collect();
                rows.extend(band(&clean::text(words_of(&one.message.text)), columns, 8));
                rows.extend(one.message.files.iter().map(went_with));
                let is_up = self.store.chats.get(&chat).is_some_and(|line| line.is_up);
                let way = match (self.store.is_on, one.is_taken && !is_up) {
                    (false, _) => t!("tui.sentLater"),
                    (_, true) => t!("chat.onItsWay", agent = self.agent_name(&chat)),
                    _ => t!("chat.sending"),
                };
                let (chat_id, message) = (chat.clone(), one.message.id.clone());
                rows.push(Line::new(vec![span(way, FAINT), span(format!("  {}", t!("box.takeBack")), SOFT)]).indent(2).press(on(move |app| app.take_back(&chat_id, &message))));
                rows
            }
            Kind::Words { item, on_way, .. } => {
                let Body::Words(words) = &item.body else { return vec![] };
                if words.who == Who::Agent {
                    let rows = said(&words.text, columns);
                    return if *on_way { quieter(rows, Paint::Soft) } else { rows };
                }
                let mut rows = Vec::new();
                if words.from.as_deref() == Some("app") {
                    // What the app told the agent is one quiet line in the person's own language, which opens to the words the agent got.
                    if let Some((line, theirs)) = told_as(&words.text) {
                        let mut rows: Vec<Line> = lines(&line, SOFT, room).into_iter().enumerate().map(|(at, row)| if at == 0 { let mut row = row; row.spans.insert(0, sign(is_open)); row } else { row.indent(2) }.press(folds(&id))).collect();
                        if let Some(first) = rows.first_mut() {
                            first.end = vec![span(words::moment(item.at as i64, self.now), FAINT)];
                        }
                        rows.extend(theirs.iter().flat_map(|theirs| lines(&clean::text(theirs), INK, room.min(markdown::MEASURE))).map(|row| row.indent(4)));
                        if is_open {
                            rows.extend(lines(&clean::text(&words.text), FAINT, room.min(markdown::MEASURE)).into_iter().map(|row| row.indent(2)));
                        }
                        return rows;
                    }
                    rows.push(Line::one(t!("chat.writtenByApp"), FAINT).indent(2));
                }
                rows.extend(self.lay_asked(words, item.at, is_open, columns, folds(&id)));
                rows
            }
            // Whole, as the answer is. Its sign tells it from that where a terminal has no quieter ink.
            Kind::Thought(item) => {
                let Body::Thought(thought) = &item.body else { return vec![] };
                let mut rows: Vec<Line> = quieter(said(thought.text.trim(), columns.saturating_sub(2)), Paint::Faint).into_iter().map(|row| row.indent(2)).collect();
                if let Some(edge) = rows.first_mut().and_then(|first| first.spans.get_mut(1)) {
                    *edge = span("⋯ ", FAINT);
                }
                rows
            }
            Kind::Act { item, in_run, tries, waits } => self.lay_act(entry, item, *in_run, *tries, *waits, columns, folds(&id)),
            Kind::Run(run) => {
                let mut end = Vec::new();
                // What the person refused is no fault of anybody.
                let broken = run.failed.iter().filter(|row| act_of(row).is_some_and(|act| act.state == ActState::Failed)).count();
                // One is named in the line already.
                if broken > 1 {
                    end.push(span(t!("act.wrong", count = broken), MINUS));
                }
                let changed = crate::turns::files_of(run.items.iter().filter_map(|item| act_of(item)).filter(|act| act.state == ActState::Ok).flat_map(|act| &act.act.files));
                push_facts(&mut end, counts(lines_of(&changed)));
                let pauses = entry.turn.as_ref().map_or(&[][..], |turn| &turn.pauses);
                let waits = run.now.as_ref().is_some_and(|now| entry.turn.as_ref().is_some_and(|turn| turn.waits.contains(&now.id)));
                match &run.now {
                    Some(now) if !waits => push_facts(&mut end, vec![clock(crate::turns::moved_on(now.at, pauses))]),
                    Some(_) => {}
                    None => {
                        let lasted = time_of(run, pauses);
                        if lasted >= 2000 {
                            push_facts(&mut end, vec![span(words::took(lasted), FAINT)]);
                        }
                    }
                }
                let left = room.saturating_sub(wide(&end) + 2);
                let mut head = vec![sign(is_open)];
                let folder = self.store.chats.get(&chat).map_or("", |chat| chat.folder.as_str());
                let has_done = run.items.iter().any(|item| act_of(item).is_some_and(|act| act.state != ActState::Running));
                if let Some(now) = &run.now {
                    head.extend(sentence(act_of(now).unwrap(), waits, left));
                    let done: String = if has_done { sum_of(run, folder).into_iter().map(|span| span.text).collect() } else { String::new() };
                    if has_done && wide(&head) + crate::screen::width(&done) + 4 < left {
                        head.push(span(format!("  {done}"), FAINT));
                    }
                    return vec![Line::new(head).end(end).press(folds(&id))];
                }
                // Nobody has to open it only because the window is narrow: what does not fit goes on in a second line.
                // What stands at the end of the first keeps its place there: so many columns that do not break, and are taken away again.
                let kept = span("\u{a0}".repeat(room.saturating_sub(left)), SOFT);
                let mut rows = wrap(&[vec![kept], sum_of(run, folder)].concat(), room.saturating_sub(2)).into_iter();
                head.extend(rows.next().unwrap_or_default().into_iter().skip(1));
                let mut lines = vec![Line::new(head).end(end).press(folds(&id))];
                if let Some(mut second) = rows.next() {
                    if rows.next().is_some() {
                        second.push(span("…", SOFT));
                    }
                    lines.push(Line::new(second).indent(2).press(folds(&id)));
                }
                lines
            }
            Kind::Steps(item) => {
                let act = act_of(item).unwrap();
                let steps = &act.act.steps;
                let done = steps.iter().filter(|step| step.state == StepState::Done).count();
                let mut head = vec![sign(is_open), span(t!("act.plan"), SOFT)];
                if let Some(now) = steps.iter().find(|step| step.state == StepState::Doing).filter(|_| !is_open) {
                    head.push(span(format!("  {}", cut(&clean::line(&now.text), room.saturating_sub(24))), FAINT));
                }
                let mut rows = vec![Line::new(head).end(vec![span(t!("act.steps", done = done, count = steps.len()), FAINT)]).press(folds(&id))];
                if is_open {
                    for step in steps {
                        let (mark, style) = match step.state { StepState::Done => ("✓ ", FAINT), StepState::Doing => ("╼ ", INK), _ => ("◌ ", SOFT) };
                        let mark = span(mark, if step.state == StepState::Doing { Style::new(Paint::Tip) } else { FAINT });
                        rows.extend(hung(vec![mark], &clean::line(&step.text), style, room.min(markdown::MEASURE)).into_iter().map(|row| row.indent(2)));
                    }
                }
                rows
            }
            Kind::Ask(item) => {
                let Body::Ask(ask) = &item.body else { return vec![] };
                super::ask::answered(ask, room)
            }
            Kind::Line(item) => match &item.body {
                Body::Folded(body) if body.reason == "cleared" => vec![Line::new(vec![span("  ", INK), span(t!("afresh.cleared"), SOFT), span(format!("  {}", t!("afresh.clearedHint")), FAINT)])],
                Body::Folded(body) => {
                    let says = [span(if body.reason == "early" { t!("early.folded") } else { t!("chat.folded") }, SOFT), span(format!("  {}", t!("chat.foldedHint")), FAINT)];
                    let Some(summary) = body.summary.as_deref().filter(|summary| !summary.trim().is_empty()) else { return vec![Line::new([vec![span("  ", INK)], says.to_vec()].concat())] };
                    let mut rows = vec![Line::new([vec![sign(is_open)], says.to_vec()].concat()).press(folds(&id))];
                    if is_open {
                        rows.extend(quieter(said(summary.trim(), columns.saturating_sub(2)), Paint::Soft).into_iter().map(|row| row.indent(2)));
                    }
                    rows
                }
                Body::Said(body) => lines(&words::said(&clean::text(&body.text)), if body.level == "warning" { MINUS } else { SOFT }, room.min(markdown::MEASURE)).into_iter().map(|row| row.indent(2)).collect(),
                _ => vec![],
            },
            Kind::Fold(fold) => {
                let turn = entry.turn.as_ref().unwrap();
                let key = match fold.how { HowEnded::Stopped => "chat.stopped", HowEnded::Failed => "chat.failed", HowEnded::Lost => "chat.lost", _ => "chat.worked" };
                let mut head = vec![sign(is_open), span(t!(key, time = words::took(fold.took)), SOFT)];
                for row in fold.failed.iter().take(2) {
                    let act = act_of(row).unwrap();
                    head.push(span("  ", SOFT));
                    head.extend(wrong_line(act, 32, SOFT));
                }
                let mut end = Vec::new();
                if !turn.files.is_empty() {
                    end.push(span(t!("chat.changedFiles", count = turn.files.len()), FAINT));
                    push_facts(&mut end, counts(lines_of(&turn.files)));
                }
                if let Some(over) = turn.body().and_then(|body| body.ended_at) {
                    push_facts(&mut end, vec![span(words::moment(over as i64, self.now), FAINT)]);
                }
                vec![Line::new(head).end(end).press(folds(&turn.id))]
            }
            Kind::Helper(item) => {
                let act = act_of(item).unwrap();
                let pauses = entry.turn.as_ref().map_or(&[][..], |turn| &turn.pauses);
                let end = if act.state == ActState::Running { vec![clock(crate::turns::moved_on(item.at, pauses))] } else { act.ended_at.map(|end| vec![span(words::took(crate::turns::worked_in(item.at, end, pauses)), FAINT)]).unwrap_or_default() };
                let mut head = vec![sign(is_open)];
                head.extend(sentence(act, false, room.saturating_sub(14)));
                let mut rows = vec![Line::new(head).end(end).press(folds(&id))];
                if is_open && let Some(wish) = &act.act.wish {
                    rows.extend(lines(&clean::text(wish), FAINT, room.min(markdown::MEASURE)).into_iter().map(|row| row.indent(2)));
                }
                rows
            }
            Kind::Goal(title) => self.goal_line(&chat, title, columns),
            Kind::Surface(id) => {
                let Some(line) = self.store.surfaces.get(id).cloned() else {
                    self.store.need("surfaces", id);
                    return vec![];
                };
                let id = id.clone();
                vec![Line::new(vec![span("▫ ", SOFT), span(cut(&clean::line(&line.title), room), INK), span(format!("  {}", t!("tui.surface")), FAINT)]).press(on(move |app| app.open_surface(&id)))]
            }
            Kind::Crew(id) => self.crew_line(id, columns),
            Kind::Woken => vec![Line::one(t!("chat.woken"), FAINT).indent(2)],
            Kind::Model(model) => vec![Line::one(t!("chat.modelFromHere", model = self.known.model(model)), FAINT).indent(2)],
            Kind::Ended { row, is_last } => {
                let body = entry.turn.as_ref().and_then(|turn| turn.body()).unwrap();
                let at = words::moment(body.ended_at.unwrap_or(row.at) as i64, self.now);
                let is_limit = body.error.as_ref().is_some_and(|error| error.code == "limit");
                let (text, style) = match body.how {
                    _ if is_limit => (t!("chat.limitReached"), INK),
                    HowEnded::Stopped => (t!("chat.stoppedAt", time = at), SOFT),
                    HowEnded::Lost => (t!("chat.cutAt", agent = self.agent_name(&chat), time = at), MINUS),
                    _ => (t!("chat.failedAt", time = at), MINUS),
                };
                let mark = if is_limit || body.how == HowEnded::Stopped { span("  ", INK) } else { span("✗ ", MINUS) };
                let mut rows = vec![Line::new(vec![mark, span(text, style)])];
                // Of a limit an agent says the same once more, in its own English.
                if let Some(error) = body.error.as_ref().filter(|_| !is_limit) {
                    rows.extend(lines(&words::said(&clean::text(&error.text)), SOFT, room.min(markdown::MEASURE)).into_iter().map(|row| row.indent(2)));
                }
                if *is_last && self.store.chats.get(&chat).is_some_and(|line| line.archived_at.is_none()) && body.how != HowEnded::Done && !is_limit {
                    let chat = chat.clone();
                    rows.push(Line::one(t!("tui.goOn"), INK).indent(2).press(on(move |app| app.go_on(&chat))));
                }
                rows
            }
            Kind::Files => {
                let turn = entry.turn.as_ref().unwrap();
                self.lay_files(&turn.files, is_open, columns, folds(&id))
            }
        }
    }

    fn lay_asked(&mut self, words: &WordsBody, at: f64, is_open: bool, columns: usize, press: Press) -> Vec<Line> {
        let text = clean::text(words_of(&words.text).trim_end());
        let mut rows = band(&text, columns, if is_open { usize::MAX } else { 6 });
        if rows.len() == 7 && !is_open {
            rows.last_mut().unwrap().press = Some(press.clone());
        }
        if let Some(first) = rows.first_mut() {
            first.end = vec![span(words::moment(at as i64, self.now), FAINT)];
        }
        if let Some((answers, _)) = reply_in(&words.text) {
            rows.insert(0, answers_line(answers, columns));
        }
        rows.extend(words.files.iter().map(went_with));
        rows
    }

    fn lay_act(&mut self, entry: &Entry, item: &Row, in_run: bool, tries: usize, waits: bool, columns: usize, press: Press) -> Vec<Line> {
        let act = act_of(item).unwrap();
        let one = &act.act;
        let room = columns.saturating_sub(4);
        let mut end = Vec::new();
        if tries > 0 {
            end.push(span(t!("act.again", count = tries + 1), FAINT));
        }
        let code = act.output.as_ref().and_then(|output| output.exit_code).filter(|code| *code != 0);
        match act.state {
            ActState::Failed => push_facts(&mut end, vec![span(words::facts([t!("act.failed"), code.map(|code| t!("act.exit", code = code.to_string())).unwrap_or_default()]), MINUS)]),
            ActState::Refused => push_facts(&mut end, vec![span(t!("act.isRefused"), MINUS)]),
            ActState::Lost => push_facts(&mut end, vec![span(t!("act.isCut"), FAINT)]),
            _ => {}
        }
        if one.kind == ActKind::Change && act.state != ActState::Failed {
            push_facts(&mut end, counts(lines_of(&crate::turns::files_of(one.files.iter()))));
        }
        let pauses = entry.turn.as_ref().map_or(&[][..], |turn| &turn.pauses);
        let lasted = act.ended_at.map_or(0, |ended| crate::turns::worked_in(item.at, ended, pauses));
        if act.state == ActState::Running && !waits {
            push_facts(&mut end, vec![clock(crate::turns::moved_on(item.at, pauses))]);
        } else if one.kind != ActKind::Change && lasted >= 2000 {
            push_facts(&mut end, vec![span(words::took(lasted), FAINT)]);
        }
        let mark = if matches!(act.state, ActState::Failed | ActState::Refused) && !entry.is_open { span("✗ ", MINUS) } else { sign(entry.is_open) };
        let mut head = vec![mark];
        let left = room.saturating_sub(wide(&end) + 2);
        head.extend(sentence(act, waits, left));
        if one.kind == ActKind::Other && own_tool(one).is_none() {
            head.push(span(format!("  {}", cut(&gist(&one.input), left.saturating_sub(wide(&head) + 2))), FAINT));
        }
        let mut rows = vec![Line::new(head).end(end).press(press)];
        let text = act.output.as_ref().and_then(|output| output.text.as_deref()).unwrap_or_default();
        if !entry.is_open {
            if act.state == ActState::Failed && !in_run && let Some(why) = why_failed(text) {
                rows.push(Line::one(cut(&why, room), FAINT).indent(2));
            }
            rows.extend(self.made(act, room));
            return rows;
        }
        match one.kind {
            ActKind::Run => {
                if let Some(note) = &one.note {
                    rows.push(Line::one(clean::line(note), FAINT).indent(2));
                }
                if one.command.lines().count() > 1 || crate::screen::width(&one.command) > left {
                    rows.extend(inside(code::colour(&clean::whole(&one.command), "sh"), columns, MOST_LINES));
                    rows.push(Line::one("", INK));
                }
                rows.extend(inside(printed(text), columns, MOST_LINES));
            }
            ActKind::Read => {
                rows.push(self.file_line(&one.path, one.from));
                rows.extend(inside(code::colour(&clean::text(&without_numbers(text)), &one.path), columns, 60));
            }
            ActKind::Change => {
                for file in &one.files {
                    if one.files.len() > 1 || file.diff.is_none() {
                        rows.push(self.file_line(&file.path, None).end(counts(file.added.zip(file.removed))));
                    }
                    if let Some(diff) = &file.diff {
                        rows.extend(difference(diff, &file.path, columns, MOST_LINES));
                    }
                }
                if act.state == ActState::Failed {
                    rows.extend(inside(printed(text), columns, MOST_LINES));
                }
            }
            _ => {
                if one.kind == ActKind::Fetch && let Some(address) = clean::address(&one.address) {
                    rows.extend(link_lines(&address, room));
                }
                for (name, value) in fields_of(&one.input) {
                    rows.extend(hung(vec![span(format!("{} ", clean::line(&name)), FAINT)], &clean::whole(&value), SOFT, room).into_iter().take(30).map(|row| row.indent(2)));
                }
                rows.extend(inside(printed(text), columns, MOST_LINES));
            }
        }
        if text.trim().is_empty() && one.kind != ActKind::Change && act.state != ActState::Running {
            rows.push(Line::one(t!(if act.state == ActState::Lost { "act.noResult" } else { "act.noOutput" }), FAINT).indent(2));
        }
        if let Some(cut) = act.output.as_ref().and_then(|output| output.cut).filter(|cut| *cut > 0.0) {
            let id = item.id.clone();
            rows.push(Line::new(vec![span(t!("act.leftOut", count = cut), FAINT), span(format!("  {}", t!("chat.more")), SOFT)]).indent(2).press(on(move |app| app.open_whole(&id))));
        }
        rows.extend(self.made(act, room));
        rows
    }

    /// Pictures an act gave.
    fn made(&mut self, act: &ActBody, room: usize) -> Vec<Line> {
        let pictures = act.output.iter().flat_map(|output| &output.pictures);
        pictures.map(|picture| {
            let (path, name) = (picture.path.clone(), picture.name.clone());
            Line::new(vec![span("▫ ", SOFT), span(cut(&clean::line(&picture.name), room), SOFT)]).indent(2).press(on(move |app| app.open_attached(&path, &name, true)))
        }).collect()
    }

    /// A path one can press.
    pub fn file_line(&self, path: &str, line: Option<f64>) -> Line {
        let folder = self.chat.as_ref().and_then(|chat| self.store.chats.get(chat)).map(|chat| chat.folder.clone()).unwrap_or_default();
        let shown = below(path, &folder).map_or(path, |rest| rest.trim_start_matches('/'));
        let (dir, name) = shown.rsplit_once('/').map_or(("", shown), |(dir, name)| (dir, name));
        let mut spans = vec![span(clean::line(name), INK)];
        if !dir.is_empty() {
            spans.push(span(format!("  {}", clean::line(dir)), FAINT));
        }
        if let Some(line) = line {
            spans.push(span(format!("  {}", t!("act.fromLine", from = line.to_string())), FAINT));
        }
        let (path, line) = (path.to_string(), line.map_or(1, |line| line as usize));
        Line::new(spans).indent(2).press(on(move |app| app.open_file(&path, line)))
    }

    fn lay_files(&mut self, files: &[Changed], is_open: bool, columns: usize, press: Press) -> Vec<Line> {
        let room = columns.saturating_sub(4);
        if is_open {
            let mut rows = vec![Line::new(vec![sign(true), span(t!("frame.changes"), SOFT)]).press(press)];
            for file in files {
                rows.push(self.file_line(&file.path, None).end(counts(file.lines)));
                for diff in &file.diffs {
                    rows.extend(difference(diff, &file.path, columns, MOST_LINES));
                }
            }
            return rows;
        }
        let mut head = vec![sign(false), span(format!("{} ", t!("frame.changes")), FAINT)];
        let mut left = files.len();
        for file in files {
            let name = clean::line(name_of(&file.path));
            if wide(&head) + crate::screen::width(&name) + 12 > room {
                break;
            }
            head.push(span(name, if file.how == FileHow::Delete { FAINT.with(crate::look::STRIKE) } else { SOFT }));
            head.push(span("  ", INK));
            left -= 1;
        }
        if left > 0 {
            head.push(span(t!("chat.moreFiles", count = left), FAINT));
        }
        vec![Line::new(head).end(counts(lines_of(files))).press(press)]
    }

    pub fn toggle_entry(&mut self, chat: &str, id: &str, is_open: bool) {
        if let Some(talk) = self.talks.get_mut(chat) {
            // What is opened stays where it is on the screen, and is not pushed out of it.
            talk.toggle(id, is_open);
        }
    }

    /// Draws the talk of the open chat, and gives back whether there is something newer under it.
    pub fn draw_talk(&mut self, canvas: &mut Canvas, area: Rect, chat: &str) -> bool {
        let mut talk = self.talks.remove(chat).unwrap_or_default();
        if talk.columns != area.w {
            talk.blocks.clear();
        }
        (talk.columns, talk.height) = (area.w, usize::from(area.h));
        talk.refresh(self, chat);
        for by in std::mem::take(&mut self.scrolls) {
            talk.scroll(self, by);
        }
        if let Some(by) = self.steps.take() {
            self.step(&mut talk, by);
        }
        if let Some(id) = self.shows.take() {
            match talk.at(&id) {
                Some(index) => {
                    talk.anchor = Some((talk.entries[index].id.clone(), 0));
                    talk.scroll(self, 0);
                }
                None => self.shows = Some(id),
            }
        }
        if talk.anchor.as_ref().is_some_and(|(id, _)| talk.at(id).is_none()) {
            talk.anchor = None;
        }
        let (first, offset) = match &talk.anchor {
            Some((id, offset)) => (talk.at(id).unwrap(), *offset),
            None => {
                let (first, offset) = talk.first_at_end(self);
                (first, offset as usize)
            }
        };
        let is_reading = self.focus == super::Focus::Talk;
        let mut y = area.y;
        let mut skip = offset;
        for index in first..talk.entries.len() {
            if y >= area.foot() {
                break;
            }
            let rows = talk.rows(self, index);
            let entry = &talk.entries[index];
            let is_chosen = is_reading && talk.chosen.as_ref() == Some(&entry.id);
            for (at, row) in rows.iter().enumerate().skip(skip) {
                if y >= area.foot() {
                    break;
                }
                let line = Rect::new(area.x, y, area.w, 1);
                self.draw_row(canvas, row, area, y);
                if is_chosen && !(at == 0 && entry.gap) {
                    // The keys are here: a bar at the edge, and the line itself where it is one that opens.
                    if row.press.is_some() {
                        canvas.ground(line, Paint::Lift);
                    }
                    canvas.put(area.x, y, area.x + 1, "▎", Style::new(Paint::FireText));
                }
                if let Some(press) = &row.press {
                    self.hits.push((line, press.clone()));
                }
                y += 1;
            }
            skip = 0;
        }
        // Older ones are there before one gets to them.
        let is_near = first < 20;
        let is_below = talk.anchor.is_some();
        self.draw_empty(canvas, area, chat, talk.entries.is_empty());
        self.talks.insert(chat.into(), talk);
        if is_near {
            self.load_older(chat);
        }
        is_below
    }

    /// A row with what changes by itself.
    pub fn draw_row(&mut self, canvas: &mut Canvas, row: &Line, area: Rect, y: u16) {
        let end = area.end() - 1;
        if row.end.iter().any(|one| one.text.starts_with(CLOCK)) {
            let mut row = row.clone();
            for one in &mut row.end {
                if let Some(since) = one.text.strip_prefix(CLOCK).and_then(|since| since.parse::<f64>().ok()) {
                    let (text, wake) = words::gone_for(self.now - since as i64);
                    self.wake_in(wake);
                    one.text = text;
                }
            }
            return row.draw(canvas, area.x + 1, y, end);
        }
        if row.ground == Paint::Raised && row.reach.is_none() {
            canvas.ground(Rect::new(area.x, y, area.w, 1), Paint::Raised);
        }
        row.draw(canvas, area.x + 1, y, end);
    }

    fn draw_empty(&mut self, canvas: &mut Canvas, area: Rect, chat: &str, is_empty: bool) {
        let view = self.store.view(chat);
        let is_loaded = view.is_some_and(|view| view.cursor.is_some());
        if !is_empty || area.h < 3 {
            if view.is_some_and(|view| view.older == Older::Failed) {
                canvas.fill(Rect::new(area.x, area.y, area.w, 1), Style::default().on(Paint::Ground));
                canvas.put(area.x + 3, area.y, area.end(), &t!("chat.olderFailed"), MINUS);
            }
            return;
        }
        let line = self.store.chats.get(chat);
        let project = line.and_then(|line| self.store.project(&line.project_id)).map(|project| project.name.clone()).unwrap_or_default();
        let texts = if is_loaded { [t!("chat.nothingYet"), t!("chat.nothingYetHint", agent = self.agent_name(chat), project = project)] } else if self.store.is_on { [t!("chat.loading"), String::new()] } else { [self.line_words(), String::new()] };
        let mut y = area.y + 1;
        for (text, style) in texts.iter().zip([SOFT, FAINT]) {
            for row in lines(text, style, usize::from(area.w.saturating_sub(6)).min(markdown::MEASURE)) {
                if y < area.foot() {
                    row.draw(canvas, area.x + 3, y, area.end());
                    y += 1;
                }
            }
        }
    }

    /// The next thing up or down that can be pressed or taken.
    fn step(&mut self, talk: &mut Talk, by: isize) {
        if talk.entries.is_empty() {
            return;
        }
        let last = talk.entries.len() - 1;
        let at = match talk.chosen.as_ref().and_then(|id| talk.at(id)) {
            Some(at) => at.saturating_add_signed(by).min(last),
            None if talk.is_at_end() => last,
            None => talk.anchor.as_ref().and_then(|(id, _)| talk.at(id)).unwrap_or(last),
        };
        talk.chosen = Some(talk.entries[at].id.clone());
        talk.show(self, at);
        if at == last {
            talk.anchor = None;
        }
    }
}

/// A file that went with a message.
fn went_with(file: &Attachment) -> Line {
    let (path, name) = (file.path.clone(), file.name.clone());
    let is_picture = file.mime.starts_with("image/");
    Line { ground: Paint::Raised, ..Line::new(vec![span("  + ", FAINT), span(clean::line(&file.name), SOFT)]) }.press(on(move |app| app.open_attached(&path, &name, is_picture)))
}

/// Over a message: what it answers, and the way there.
fn answers_line(answers: Reply, columns: usize) -> Line {
    let text = cut(&answers.line(), columns.saturating_sub(16).min(markdown::MEASURE));
    Line { ground: Paint::Raised, ..Line::new(vec![span("  ↰ ", FAINT), span(text, SOFT)]) }.press(on(move |app| app.show_row(&answers.item)))
}

/// What the person said: a band across the talk.
fn band(text: &str, columns: usize, most: usize) -> Vec<Line> {
    let all = lines(text, STRONG, columns.saturating_sub(16).min(markdown::MEASURE));
    let count = all.len();
    let mut rows: Vec<Line> = all.into_iter().take(if count > most.saturating_add(1) { most } else { count }).map(|row| Line { ground: Paint::Raised, ..row.indent(2) }).collect();
    rows.iter_mut().for_each(|row| (row.from, row.reach) = (0, None));
    if count > rows.len() {
        rows.push(Line { ground: Paint::Raised, ..Line::one(format!("  {}", t!("chat.more")), SOFT) });
    }
    rows
}

/// A mark with a text beside it that goes on under itself.
pub fn hung(mark: Vec<Span>, text: &str, style: Style, columns: usize) -> Vec<Line> {
    let by = wide(&mark);
    let mut mark = Some(mark);
    wrap(&[span(text, style)], columns.saturating_sub(by)).into_iter().map(|mut spans| {
        let before = mark.take().unwrap_or_else(|| vec![span(" ".repeat(by), INK)]);
        spans.splice(0..0, before);
        Line::new(spans)
    }).collect()
}

/// All of an address, in as many lines as it takes: the middle of it may be the only place where one sees whose it is.
pub fn link_lines(address: &str, room: usize) -> Vec<Line> {
    let mut text = span(address, SOFT.with(crate::look::UNDER));
    text.link = Some(address.into());
    let address = address.to_string();
    let press = on(move |app| app.browse(&address));
    wrap(&[text], room).into_iter().enumerate().map(|(index, spans)| {
        let line = Line::new(spans).indent(2);
        if index == 0 { line.press(press.clone()) } else { line }
    }).collect()
}

fn push_facts(all: &mut Vec<Span>, more: Vec<Span>) {
    if !more.is_empty() {
        if !all.is_empty() {
            all.push(span("  ", INK));
        }
        all.extend(more);
    }
}

/// Acts that ran side by side count once, and the time between them not at all. Where somebody was asked in between, nobody knows.
fn time_of(run: &Run, pauses: &[crate::turns::Pause]) -> i64 {
    let (mut sum, mut until) = (0, 0.0);
    for item in &run.items {
        if let Some(end) = act_of(item).and_then(|act| act.ended_at).filter(|end| *end > until) {
            sum += crate::turns::worked_in(item.at.max(until), end, pauses);
            until = end;
        }
    }
    sum
}

/// The line of an output that says why: the first that speaks of an error, else the last.
fn why_failed(text: &str) -> Option<String> {
    let text = clean::text(text);
    let lines: Vec<&str> = text.lines().map(str::trim).filter(|line| !line.is_empty()).collect();
    lines.iter().find(|line| line.to_lowercase().contains("error")).or(lines.last()).map(|line| clean::line(line))
}

/// Some agents number the lines they read; the number is not the file's.
fn without_numbers(text: &str) -> String {
    let bare = |line: &str| -> Option<String> {
        let rest = line.trim_start();
        let digits = rest.find(|one: char| !one.is_ascii_digit())?;
        let after = &rest[digits..];
        (digits > 0).then(|| after.strip_prefix('\t').or_else(|| after.strip_prefix('→')))?.map(str::to_string)
    };
    let all: Option<Vec<String>> = text.lines().filter(|line| !line.is_empty()).map(bare).collect();
    all.filter(|all| !all.is_empty()).map_or_else(|| text.to_string(), |all| all.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_growing_text_is_the_same_as_the_whole_one_at_its_end() {
        let text = "# Head\n\nOne **bold** word and `code`.\n\n```js\nlet a = 1;\n\nlet b = 2;\n```\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nEnd.";
        let mut growing = Growing::default();
        let mut last = Vec::new();
        for end in (1..=text.len()).filter(|end| text.is_char_boundary(*end)) {
            last = growing.rows("x", &text[..end], 60);
        }
        let plain = |rows: &[Line]| rows.iter().map(Line::plain).collect::<Vec<_>>();
        assert_eq!(plain(&last), plain(&said(text, 60)));
        assert!(growing.until > text.len() / 2, "what stands is not laid out again");
    }

    #[test]
    fn half_written_marks_look_as_they_will() {
        assert_eq!(tidy("a **bo"), "a **bo**");
        assert_eq!(tidy("a **bo*"), "a **bo**");
        assert_eq!(tidy("a `co"), "a `co`");
        assert_eq!(tidy("see [the docs](https://exa"), "see the docs");
        assert_eq!(tidy("a link is `](` with"), "a link is `](` with", "it has no beginning");
        assert_eq!(tidy("| a | b |"), "| a | b |\n| --- | --- |");
        assert_eq!(tidy("```\n**"), "```\n**");
    }

    /// The cases of `web/chat/tests/act-words.test.ts`.
    #[test]
    fn of_several_acts_the_line_says_what_one_would_look_inside_for() {
        let row = |act: Act, state| Rc::new(crate::turns::tests::act(1, act, state));
        let kind = |kind| Act { kind, ..Default::default() };
        let read = || row(Act { path: "/p/src/a.ts".into(), ..kind(ActKind::Read) }, ActState::Ok);
        let edit = |paths: &[&str]| row(Act { files: paths.iter().map(|path| FileChange { path: (*path).into(), ..Default::default() }).collect(), ..kind(ActKind::Change) }, ActState::Ok);
        let tool = |name: &str| row(Act { name: name.into(), ..kind(ActKind::Other) }, ActState::Ok);
        let test = |state| row(crate::turns::tests::run("npm test"), state);
        let says = |items: Vec<Row>| sum_of(&crate::turns::sum_up(items), "/p").into_iter().map(|span| span.text).collect::<String>();
        let page = row(Act { address: "https://www.a.dev/x".into(), ..kind(ActKind::Fetch) }, ActState::Ok);
        assert_eq!(says(vec![read(), edit(&["/p/a.ts", "/p/b.ts"]), edit(&["/p/a.ts"]), tool("mcp__figma__get_file"), page, test(ActState::Failed)]), "npm test failed, touched figma, a.dev outside the project, edited b.ts and 1 more file, 6 steps");
        assert_eq!(says(vec![test(ActState::Failed), test(ActState::Ok)]), "Ran npm test, 2 steps");
        assert_eq!(says(vec![read(), read()]), "Only read, 2 steps");
        assert_eq!(says(vec![read()]), "Read a.ts");
        assert_eq!(says(vec![read(), tool("github.create_issue")]), "Touched github outside the project, 2 steps");
        assert_eq!(says(vec![tool("Skill"), read()]), "Used Skill, 2 steps");
        assert_eq!(says(vec![read(), tool("mcp__cindertrack__goal_prove")]), "Showed a proof, 2 steps");
        assert_eq!(says(vec![edit(&["/home/me/.zshrc", "/p2/x", "../y"]), read()]), "Touched .zshrc, x, y outside the project, 2 steps");
        assert_eq!(says(vec![read(), test(ActState::Lost)]), "Was running npm test, 2 steps");
    }

    #[test]
    fn why_it_failed_and_numbers_that_are_not_the_files() {
        assert_eq!(why_failed("running\nTypeError: x is not a function\n at y").as_deref(), Some("TypeError: x is not a function"));
        assert_eq!(without_numbers("  1→a\n  2→b"), "a\nb");
        assert_eq!(without_numbers("1 a\nb"), "1 a\nb");
    }
}
