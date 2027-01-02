//! The chats, who needs the person first; in the order of `web/list/order.ts`.

use super::{App, Focus, Press, on};
use crate::{
    look::{BOLD, FAINT, FIRE, INK, MINUS, Paint, SOFT, STRONG, Style},
    screen::{Canvas, Rect, width},
    shapes::*,
    t,
    text::{Span, cut, draw, span, wide},
    words,
};
use std::{
    collections::{HashMap, HashSet},
    rc::Rc,
};

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub enum Heat {
    Needs, Working, Unseen, Warm, Older,
}

/// A chat with all that was begun for it, however deep. It stands in the list as one.
pub struct Family {
    pub chat: Rc<ChatLine>,
    pub helpers: Vec<Rc<ChatLine>>,
    pub heat: Heat,
    /// What waits or works does so from here on; for the others: the last thing that happened.
    pub since: f64,
    pub goals_asking: usize,
    pub goals_ready: usize,
    pub goals_working: usize,
    pub helpers_asking: usize,
    pub helpers_working: usize,
}

impl Family {
    fn is_busy(&self) -> bool {
        matches!(self.heat, Heat::Needs | Heat::Working)
    }
    /// What the person folds or opens while it goes on says nothing about when it is through, and the other way round.
    pub fn fold_key(&self) -> String {
        format!("{}:{}", if self.is_busy() { "busy" } else { "rest" }, self.chat.id)
    }
}

#[derive(Default)]
pub struct State {
    pub by_project: bool,
    /// What the person has opened or folded, by the key of the line.
    pub opened: HashMap<String, bool>,
    pub chosen: Option<String>,
    pub shows_away: bool,
    top: usize,
    /// The keys of what stands there now, from top to bottom, with what Enter does.
    lines: Vec<(String, Press)>,
}

pub fn asks_person(chat: &ChatLine) -> bool {
    chat.state == ChatState::Asking && chat.helper.as_ref().is_none_or(|helper| helper.asks.as_deref() != Some("parent"))
}
pub fn is_at_work(chat: &ChatLine) -> bool {
    matches!(chat.state, ChatState::Working | ChatState::Asking) || chat.is_beginning || !chat.background.is_empty() || chat.helper.as_ref().is_some_and(|helper| matches!(helper.state, HelperState::Waiting | HelperState::Running))
}
fn is_queued(chat: &ChatLine) -> bool {
    chat.helper.as_ref().is_some_and(|helper| helper.state == HelperState::Waiting)
}
pub fn is_asleep(chat: &ChatLine, now: i64) -> bool {
    chat.sleeps_until.is_some_and(|until| until > now as f64)
}
/// One that is about to begin has not worked yet, whatever happened in it before.
fn working_since(chat: &ChatLine, now: i64) -> f64 {
    if chat.state == ChatState::Resting && !chat.background.is_empty() {
        return chat.background.iter().map(|one| one.since).fold(f64::MAX, f64::min);
    }
    chat.since.or_else(|| chat.helper.as_ref().filter(|helper| helper.state != HelperState::Ended)?.began_at).unwrap_or(if chat.is_beginning { now as f64 } else { chat.changed_at })
}

/// How much of the prompt cache is left, from 0 to 1. A chat that waits for a person holds still.
pub fn warmth(chat: &ChatLine, now: i64) -> f64 {
    let Some(until) = chat.warm_until else { return 0.0 };
    let at = chat.since.filter(|_| chat.state == ChatState::Asking).unwrap_or(now as f64);
    // The core tells the end only. A cache lives 5 minutes or an hour, and it was last fed about when the chat last changed.
    let life = if until - at.min(chat.changed_at) <= 305_000.0 { 300_000.0 } else { 3_600_000.0 };
    ((until - at) / life).clamp(0.0, 1.0)
}

/// Ready, and nobody has said yet that it is to land: it was not pressed, and does not land by itself.
fn is_to_review(goal: &GoalLine) -> bool {
    goal.state == GoalState::Ready && goal.waits_to_land.is_none() && goal.lands_at.is_none() && !goal.commits_first
}
pub fn families(app: &App) -> Vec<Family> {
    let now = app.now;
    let there: HashMap<&str, &Rc<ChatLine>> = app.store.chats.iter().filter(|(_, chat)| chat.archived_at.is_none()).map(|(id, chat)| (id.as_str(), chat)).collect();
    let mut helpers: HashMap<&str, Vec<Rc<ChatLine>>> = there.keys().map(|id| (*id, vec![])).collect();
    for chat in there.values() {
        let mut head = *chat;
        let mut seen = HashSet::from([chat.id.as_str()]);
        while let Some(up) = head.parent_chat_id.as_deref().and_then(|id| there.get(id)) {
            if !seen.insert(&up.id) {
                head = chat;
                break;
            }
            head = up;
        }
        if head.id != chat.id {
            helpers.remove(chat.id.as_str());
            helpers.entry(&head.id).or_default().push(Rc::clone(chat));
        }
    }
    let mut goals: HashMap<&str, Vec<&Rc<GoalLine>>> = HashMap::new();
    for goal in app.store.goals.values() {
        goals.entry(&goal.lead_chat_id).or_default().push(goal);
    }
    let empty = Vec::new();
    let mut all: Vec<Family> = helpers.into_iter().map(|(id, below)| {
        let chat = Rc::clone(there[id]);
        let own = goals.get(id).unwrap_or(&empty);
        let count = |states: &[GoalState]| own.iter().filter(|goal| states.contains(&goal.state)).count();
        let asked = below.iter().flat_map(|helper| goals.get(helper.id.as_str()).unwrap_or(&empty)).chain(own).filter(|goal| goal.state == GoalState::NeedsYou || is_to_review(goal));
        let asking: Vec<_> = below.iter().filter(|one| asks_person(one)).collect();
        let working: Vec<_> = below.iter().filter(|one| is_at_work(one) && !asks_person(one)).collect();
        let waits = std::iter::once(&chat).chain(asking.iter().copied()).filter(|one| asks_person(one)).map(|one| one.since.unwrap_or(one.changed_at)).chain(asked.map(|goal| goal.changed_at)).reduce(f64::min);
        let works = std::iter::once(&chat).chain(working.iter().copied()).filter(|one| is_at_work(one)).map(|one| working_since(one, app.now)).reduce(f64::min);
        let (heat, since) = match (waits, works) {
            (Some(since), _) => (Heat::Needs, since),
            (_, Some(since)) => (Heat::Working, if chat.state == ChatState::Working { working_since(&chat, app.now) } else { since }),
            _ if chat.unread && app.chat.as_deref() != Some(id) => (Heat::Unseen, chat.changed_at),
            _ if chat.warm_until.is_some_and(|until| until > now as f64) => (Heat::Warm, chat.changed_at),
            _ => (Heat::Older, chat.changed_at),
        };
        Family {
            goals_asking: count(&[GoalState::NeedsYou]), goals_ready: own.iter().filter(|goal| is_to_review(goal)).count(), goals_working: count(&[GoalState::Working, GoalState::Landing]), helpers_asking: asking.len(), helpers_working: working.len(), heat, since, helpers: below, chat,
        }
    }).collect();
    // Who waits longest leads; everywhere else the newest does.
    all.sort_by(|a, b| a.heat.cmp(&b.heat).then(if a.heat == Heat::Needs { a.since.total_cmp(&b.since) } else { b.since.total_cmp(&a.since) }).then(a.chat.id.cmp(&b.chat.id)));
    all
}

/// Each right under the helper it works for, with how many stand over it; one whose helper is not among them stands for itself.
fn tree_of<'a>(all: &[&'a Background]) -> Vec<(&'a Background, usize)> {
    fn under<'a>(all: &[&'a Background], over: &'a Background, depth: usize, into: &mut Vec<(&'a Background, usize)>) {
        into.push((over, depth));
        for one in all.iter().filter(|one| one.within.is_some() && one.within == over.item_id) {
            under(all, one, depth + 1, into);
        }
    }
    let mut tree = Vec::new();
    for one in all.iter().filter(|one| one.within.is_none() || !all.iter().any(|other| other.item_id == one.within)) {
        under(all, one, 0, &mut tree);
    }
    tree
}

enum Line<'a> {
    Head { text: String, count: Option<String>, fold: Option<(String, bool)>, is_loud: bool },
    Chat { family: Option<&'a Family>, chat: Rc<ChatLine>, says_project: bool },
    Helpers { family: &'a Family, is_open: bool },
    /// `depth`: how many helpers it stands under.
    Own { chat: &'a ChatLine, helper: &'a Background, depth: usize },
    Gap,
    Older(&'static str),
}

fn lines<'a>(app: &App, all: &'a [Family]) -> Vec<Line<'a>> {
    let mut lines = Vec::new();
    let is_open = |key: &str, first: bool| app.list.opened.get(key).copied().unwrap_or(first);
    let more = |of: &str| if app.store.has_older(of) { "+" } else { "" };
    if app.list.shows_away {
        let mut away: Vec<Rc<ChatLine>> = app.store.chats.values().filter(|chat| chat.archived_at.is_some() && chat.parent_chat_id.as_ref().and_then(|id| app.store.chats.get(id)).is_none_or(|parent| parent.archived_at.is_none())).cloned().collect();
        away.sort_by(|a, b| b.archived_at.unwrap().total_cmp(&a.archived_at.unwrap()));
        lines.push(Line::Head { text: t!("list.archive"), count: Some(format!("{}{}", away.len(), more("away"))), fold: None, is_loud: false });
        lines.extend(away.into_iter().map(|chat| Line::Chat { family: None, chat, says_project: true }));
        if app.store.has_older("away") {
            lines.push(Line::Older("away"));
        }
        return lines;
    }
    let of = |family: &'a Family, says_project: bool, lines: &mut Vec<Line<'a>>| {
        lines.push(Line::Chat { family: Some(family), chat: family.chat.clone(), says_project });
        let own: Vec<_> = family.chat.background.iter().filter(|one| one.kind == BackgroundKind::Helper).collect();
        if family.helpers.is_empty() && own.is_empty() {
            return;
        }
        let is_open = is_open(&family.fold_key(), family.is_busy());
        lines.push(Line::Helpers { family, is_open });
        let mut below: Vec<&Rc<ChatLine>> = family.helpers.iter().collect();
        let rank = |one: &ChatLine| if asks_person(one) { 0 } else if is_queued(one) { 2 } else if is_at_work(one) { 1 } else { 3 };
        below.sort_by(|a, b| rank(a).cmp(&rank(b)).then(b.changed_at.total_cmp(&a.changed_at)));
        for chat in below {
            if is_open || asks_person(chat) || app.chat.as_ref() == Some(&chat.id) {
                lines.push(Line::Chat { family: None, chat: chat.clone(), says_project: false });
            }
        }
        if is_open {
            lines.extend(tree_of(&own).into_iter().map(|(helper, depth)| Line::Own { chat: &family.chat, helper, depth }));
        }
    };
    let mut group = |text: String, name: Option<&str>, is_loud: bool, plus: &str, some: Vec<&'a Family>, says_project: bool, first: bool| {
        if some.is_empty() {
            return;
        }
        if !lines.is_empty() {
            lines.push(Line::Gap);
        }
        let fold = name.map(|name| (name.to_string(), is_open(name, first)));
        let shows = fold.as_ref().is_none_or(|(_, is_open)| *is_open);
        lines.push(Line::Head { text, count: Some(format!("{}{plus}", some.len())), fold, is_loud });
        // Who waits for the person is told of also while the project is folded.
        some.into_iter().filter(|family| shows || (!says_project && family.heat == Heat::Needs)).for_each(|family| of(family, says_project, &mut lines));
    };
    let (asleep, awake): (Vec<_>, Vec<_>) = all.iter().partition(|family| is_asleep(&family.chat, app.now));
    if app.list.by_project {
        let mut projects: Vec<&ProjectLine> = app.store.projects.iter().collect();
        let last = |project: &ProjectLine| awake.iter().filter(|family| family.chat.project_id == project.id).map(|family| family.chat.changed_at).fold(0.0, f64::max);
        projects.sort_by(|a, b| last(b).total_cmp(&last(a)).then(a.name.cmp(&b.name)));
        for project in projects {
            let some = awake.iter().copied().filter(|family| family.chat.project_id == project.id).collect();
            group(project.name.clone(), Some(&format!("project:{}", project.id)), false, "", some, false, false);
        }
    } else {
        let is_pinned = |family: &&&Family| family.chat.pinned && family.heat != Heat::Needs;
        let heat = |heat: Heat| awake.iter().filter(|family| family.heat == heat && !is_pinned(family)).copied().collect::<Vec<_>>();
        group(t!("goal.groups.needsYou"), None, true, "", heat(Heat::Needs), true, true);
        group(t!("list.groups.pinned"), None, false, "", awake.iter().filter(is_pinned).copied().collect(), true, true);
        group(t!("list.groups.working"), None, false, "", heat(Heat::Working), true, true);
        group(t!("list.groups.unseen"), None, false, "", heat(Heat::Unseen), true, true);
        group(t!("list.groups.warm"), None, false, "", heat(Heat::Warm), true, true);
        group(t!("list.groups.older"), None, false, more("chats"), heat(Heat::Older), true, true);
    }
    group(t!("list.groups.asleep"), Some("asleep"), false, "", asleep, true, false);
    if app.store.has_lists && app.store.has_older("chats") {
        lines.push(Line::Older("chats"));
    }
    lines
}

/// The mark of a chat: a shape, for no state is told by colour alone.
pub fn mark(chat: &ChatLine, heat: Heat) -> Span {
    match heat {
        Heat::Needs => span("?", Style::new(Paint::OnFire).on(Paint::Fire).with(BOLD)),
        Heat::Working if is_queued(chat) => span("◌", FAINT),
        Heat::Working => span("╼", Style::new(Paint::Tip)),
        _ if chat.state == ChatState::Lost || chat.helper.as_ref().is_some_and(|helper| matches!(helper.how, Some(HowEnded::Failed | HowEnded::Lost))) => span("✗", MINUS),
        _ if chat.helper.as_ref().is_some_and(|helper| helper.how == Some(HowEnded::Done)) => span("✓", FAINT),
        Heat::Unseen => span("•", INK.with(BOLD)),
        _ => span(" ", INK),
    }
}

/// "reads list.tsx": what an agent is at, in the words of the reader.
pub fn doing(doing: &Doing) -> String {
    if doing.kind == ActKind::Fold {
        return words::lower_first(&t!("chat.folding"));
    }
    if let Some(own) = crate::turns::own_tool_of(doing.kind, &doing.text) {
        return words::lower_first(&t!(&format!("act.own.{own}.doing")));
    }
    let kind = kind_key(doing.kind);
    let text = match doing.kind {
        ActKind::Read | ActKind::Change => words::facts(doing.text.split(", ").map(name_of)),
        _ => crate::clean::whole_line(&doing.text),
    };
    t!(&format!("list.doing.{kind}"), what = text).trim().to_string()
}
/// At work, and no act runs: it writes its answer, or thinks.
pub fn thinks(chat: &ChatLine) -> String {
    t!(if chat.writing { "list.answers" } else { "list.thinks" })
}
pub fn kind_key(kind: ActKind) -> &'static str {
    if matches!(kind, ActKind::Other | ActKind::Unknown) { "unknown" } else { kind.name() }
}
pub fn name_of(path: &str) -> &str {
    path.rsplit(['/', '\\']).find(|part| !part.is_empty()).unwrap_or(path)
}

/// What a chat asks for, as far as its rows are here; else that it waits.
fn asked(app: &App, chat: &ChatLine) -> String {
    let Some(ask) = app.open_ask(&chat.id) else {
        return match &chat.doing {
            Some(doing) if !doing.text.is_empty() => t!(&format!("list.wants.{}", kind_key(doing.kind)), what = crate::clean::whole_line(&doing.text)),
            _ => t!("list.waits"),
        };
    };
    match ask.kind {
        AskKind::Permission => t!(&format!("list.wants.{}", kind_key(ask.act.kind)), what = crate::clean::whole_line(&super::ask::about(&ask.act))),
        AskKind::Question => t!("list.asks", what = crate::clean::line(ask.questions.first().map_or("", |one| &one.text))),
        AskKind::Plan => t!("list.hasPlan"),
        _ => t!("list.asks", what = crate::clean::line(&ask.text)),
    }
}

/// The one thing that presses most; nothing for a chat that only rests.
fn saying(app: &App, chat: &ChatLine, family: Option<&Family>) -> Option<(String, Style)> {
    if let Some(helper) = &chat.helper && family.is_none() {
        return Some(match (chat.state, helper.how) {
            (ChatState::Asking, _) if asks_person(chat) => (asked(app, chat), FIRE),
            (ChatState::Asking, _) => (t!("crew.asksParent"), SOFT),
            (ChatState::Working, _) => (chat.doing.as_ref().map_or_else(|| thinks(chat), doing), SOFT),
            _ if helper.state == HelperState::Waiting => (t!("crew.waits", place = helper.place.unwrap_or(1)), FAINT),
            _ if chat.is_beginning => (t!("crew.begins"), SOFT),
            (_, Some(HowEnded::Failed | HowEnded::Lost)) => (t!(&format!("crew.how.{}", helper.how.unwrap().name())), MINUS),
            _ => return None,
        });
    }
    let family = family?;
    if chat.state == ChatState::Asking {
        return Some((asked(app, chat), FIRE));
    }
    if chat.state != ChatState::Working && let Some(held) = app.held(chat) {
        return Some((held.map_or_else(|| t!("list.plan.full"), |until| t!("list.plan.fullUntil", time = words::clock_of(until as i64, app.now))), SOFT));
    }
    if family.goals_asking > 0 {
        return Some((t!("list.goalsAsk", count = family.goals_asking), FIRE));
    }
    // Some agents fold their context between two turns.
    if chat.state == ChatState::Working || chat.doing.as_ref().is_some_and(|doing| doing.kind == ActKind::Fold) {
        return Some((chat.doing.as_ref().map_or_else(|| thinks(chat), doing), SOFT));
    }
    if chat.is_beginning {
        return Some((t!("crew.begins"), SOFT));
    }
    if family.helpers_asking + family.helpers_working > 0 || chat.background.iter().any(|one| one.kind == BackgroundKind::Helper) {
        return Some((t!("list.waitsForHelpers"), SOFT));
    }
    match chat.background.as_slice() {
        [] => {}
        [one] => return Some((t!("list.backgroundOne", what = crate::clean::line(&one.title)), SOFT)),
        some => return Some((t!("list.background", count = some.len()), SOFT)),
    }
    if chat.state == ChatState::Lost {
        return Some((t!("list.lost"), MINUS));
    }
    if family.goals_ready > 0 {
        return Some((t!("goal.toReview", count = family.goals_ready), INK));
    }
    // Not over, and nobody works on them.
    (family.goals_working > 0 && chat.queue.is_empty()).then(|| (t!("goal.left"), SOFT))
}

/// The time at the end of a line, and when it reads otherwise.
fn time(app: &App, chat: &ChatLine, heat: Heat, since: f64) -> (String, i64) {
    let now = app.now;
    if let Some(until) = chat.sleeps_until.filter(|_| is_asleep(chat, now)) {
        return (t!("list.wakes", time = words::clock_of(until as i64, now)), words::HOUR);
    }
    match heat {
        Heat::Needs | Heat::Working => words::gone_for(now - since as i64),
        Heat::Warm => {
            let left = (chat.warm_until.unwrap_or_default() as i64 - now).max(1);
            let minutes = (left + words::MINUTE - 1) / words::MINUTE;
            (words::duration(minutes * words::MINUTE), left - (minutes - 1) * words::MINUTE)
        }
        _ => words::ago(chat.archived_at.unwrap_or(chat.changed_at) as i64, now),
    }
}

impl App {
    pub fn draw_list(&mut self, canvas: &mut Canvas, area: Rect) {
        let ground = Paint::Low;
        canvas.fill(area, Style::default().on(ground));
        let (head, rest) = area.cut(2);
        self.draw_list_head(canvas, head);
        let foot = self.meters();
        let (body, foot_area) = rest.cut(rest.h.saturating_sub(if foot.is_empty() || area.h < 16 { 0 } else { foot.len() as u16 + 1 }));
        for (index, row) in foot.iter().enumerate().take(usize::from(foot_area.h.saturating_sub(1))) {
            row.draw(canvas, area.x + 1, foot_area.y + 1 + index as u16, area.end() - 1);
        }
        let all = families(self);
        let lines = lines(self, &all);
        if !lines.iter().any(|line| matches!(line, Line::Chat { .. })) {
            self.list.lines.clear();
            self.draw_no_chats(canvas, body);
            return;
        }
        let on_screen = self.chat.clone();
        let is_focused = self.focus == Focus::List;
        let mut drawn: Vec<Drawn> = Vec::new();
        for line in &lines {
            drawn.push(self.draw_line(line, area.w, on_screen.as_deref()));
        }
        let keys: Vec<(String, Press)> = drawn.iter().filter_map(|one| one.press.clone()).collect();
        if is_focused && !self.list.chosen.as_ref().is_some_and(|key| keys.iter().any(|(one, _)| one == key)) {
            let open = on_screen.map(|id| format!("chat:{id}")).filter(|key| keys.iter().any(|(one, _)| one == key));
            self.list.chosen = open.or_else(|| keys.first().map(|(key, _)| key.clone()));
        }
        self.list.lines = keys;
        // Rows of the window for each line, and where the chosen one stands.
        let height = usize::from(body.h);
        let mut at = 0;
        let mut chosen = None;
        for one in &drawn {
            let tall = one.rows.len();
            if one.press.as_ref().is_some_and(|(key, _)| self.list.chosen.as_ref() == Some(key)) {
                chosen = Some((at, at + tall));
            }
            at += tall;
        }
        if is_focused && let Some((from, to)) = chosen {
            self.list.top = self.list.top.clamp(to.saturating_sub(height), from.max(to.saturating_sub(height)));
            if from < 2 {
                self.list.top = 0;
            }
        }
        self.list.top = self.list.top.min(at.saturating_sub(height));
        let top = self.list.top;
        let mut at = 0;
        for (line, one) in lines.iter().zip(drawn) {
            let is_chosen = is_focused && one.press.as_ref().is_some_and(|(key, _)| self.list.chosen.as_ref() == Some(key));
            for (index, (spans, end)) in one.rows.iter().enumerate() {
                if at + index < top || at + index >= top + height {
                    continue;
                }
                let y = body.y + (at + index - top) as u16;
                let row = Rect::new(area.x, y, area.w, 1);
                if is_chosen || one.is_on {
                    canvas.ground(row, if is_chosen { Paint::Lift } else { Paint::Ground });
                }
                let stop = area.end() - 1;
                let taken = wide(end) as u16;
                draw(canvas, area.x + 1, y, stop.saturating_sub(if taken > 0 { taken + 1 } else { 0 }), spans);
                draw(canvas, stop.saturating_sub(taken), y, stop, end);
                if let Some((_, press)) = &one.press {
                    self.hits.push((row, press.clone()));
                }
            }
            if let Line::Older(of) = line && at < top + height + 10 {
                self.store.ask_older(of);
            }
            at += one.rows.len();
        }
    }

    fn draw_list_head(&mut self, canvas: &mut Canvas, area: Rect) {
        let new = [span(format!("{} ", self.key_now("chat.new", "^N")), SOFT), span(t!("chat.new"), INK)];
        let x = area.end().saturating_sub(1 + wide(&new) as u16);
        let find = Rect::new(area.x, area.y, x.saturating_sub(area.x + 1), 1);
        let look = self.key_now("keys.does.find", "^K");
        draw(canvas, area.x + 1, area.y, find.end(), &[span(format!("{look} "), SOFT), span(cut(&t!("tui.findOrDo"), usize::from(find.w).saturating_sub(2 + usize::from(width(&look)))), FAINT)]);
        self.hits.push((find, on(App::open_palette)));
        if x > area.x + 14 {
            draw(canvas, x, area.y, area.end(), &new);
            self.hits.push((Rect::new(x, area.y, area.end() - x, 1), on(App::open_new)));
        }
    }

    fn draw_no_chats(&mut self, canvas: &mut Canvas, area: Rect) {
        let text = if self.store.has_lists { [t!("list.empty"), t!("list.emptyHint")] } else { [self.line_words(), String::new()] };
        let mut y = area.y;
        for (text, style) in text.iter().zip([SOFT, FAINT]) {
            for row in crate::text::lines(text, style, usize::from(area.w.saturating_sub(4))) {
                if y < area.foot() {
                    row.draw(canvas, area.x + 3, y, area.end());
                    y += 1;
                }
            }
        }
    }

    fn draw_line(&mut self, line: &Line, columns: u16, on_screen: Option<&str>) -> Drawn {
        let own = |rows, press| Drawn { rows, press, is_on: false };
        match line {
            Line::Gap => own(vec![(vec![], vec![])], None),
            Line::Older(_) => own(vec![(vec![span(format!("  {}", t!("list.loading")), FAINT)], vec![])], None),
            Line::Head { text, count, fold, is_loud } => {
                let style = if *is_loud { FIRE.with(BOLD) } else { SOFT.with(BOLD) };
                let mut spans = vec![span(match fold { Some((_, true)) => "▾ ", Some(_) => "▸ ", None => "" }, FAINT), span(text.clone(), style)];
                spans.extend(count.as_ref().map(|count| span(format!("  {count}"), FAINT)));
                let press = fold.as_ref().map(|(key, is_open)| (key.clone(), self.folds(key, *is_open)));
                own(vec![(spans, vec![])], press)
            }
            Line::Helpers { family, is_open } => {
                let count = family.helpers.len() + family.chat.background.iter().filter(|one| one.kind == BackgroundKind::Helper).count();
                let own_working = count - family.helpers.len();
                let news = if family.helpers_asking > 0 { span(t!("list.goalsAsk", count = family.helpers_asking), FIRE) } else if family.helpers_working + own_working > 0 { span(t!("state.running", count = family.helpers_working + own_working), SOFT) } else { span(t!("crew.how.done"), FAINT) };
                let key = format!("helpers:{}", family.chat.id);
                let press = self.folds(&family.fold_key(), *is_open);
                own(vec![(vec![span(if *is_open { "  ▾ " } else { "  ▸ " }, FAINT), span(t!("list.helpers", count = count), SOFT), span("  ", INK), news], vec![])], Some((key, press)))
            }
            Line::Own { chat, helper, depth } => {
                let (time, wake) = words::gone_for(self.now - helper.since as i64);
                self.wake_in(wake);
                let id = chat.id.clone();
                own(vec![(vec![span(format!("    {}╼ ", "  ".repeat((*depth).min(4))), Style::new(Paint::Tip)), span(crate::clean::line(&helper.title), SOFT)], vec![span(time, FAINT)])], Some((format!("own:{}:{}", chat.id, helper.id), on(move |app| app.open_chat(&id)))))
            }
            Line::Chat { family, chat, says_project } => {
                let is_helper = family.is_none() && chat.helper.is_some();
                let heat = family.map_or_else(|| if asks_person(chat) { Heat::Needs } else if is_at_work(chat) { Heat::Working } else { Heat::Older }, |family| family.heat);
                let since = family.map_or_else(|| if asks_person(chat) { chat.since.unwrap_or(chat.changed_at) } else { working_since(chat, self.now) }, |family| family.since);
                let (time, wake) = time(self, chat, heat, since);
                self.wake_in(wake);
                let is_on = on_screen == Some(chat.id.as_str());
                let is_soon = heat == Heat::Warm && warmth(chat, self.now) < 0.17;
                let end = vec![span(time, if is_soon { SOFT } else { FAINT })];
                let before = if is_helper { "  " } else { "" };
                let room = usize::from(columns).saturating_sub(before.len() + 4 + wide(&end) + 1 + if chat.muted { 2 } else { 0 });
                let name = crate::clean::line(&chat.title);
                let name_style = if is_on { STRONG } else if heat == Heat::Older { SOFT } else { INK };
                let project = if *says_project { self.store.project(&chat.project_id).map(|project| project.name.clone()).unwrap_or_default() } else { String::new() };
                // One that lives on another computer says so.
                let project = match self.machine_of(&chat.id).filter(|_| *says_project) { Some(machine) => crate::words::facts([project, t!("list.onMachine", machine = machine)]), None => project };
                let mut first = vec![span(before, INK), mark(chat, heat), span(" ", INK), span(cut(&name, room), if is_helper { SOFT } else { name_style })];
                if chat.pinned && !*says_project {
                    first.push(span(" ^", FAINT));
                }
                if chat.muted {
                    first.push(span(" ⊘", FAINT));
                }
                let says = saying(self, chat, *family);
                let mut rows = Vec::new();
                match says {
                    // What only rests takes one line, with its project where there is room.
                    None => {
                        if !project.is_empty() && width(&name) + width(&project) + 2 <= room {
                            first.push(span(format!("  {project}"), FAINT));
                        }
                        rows.push((first, end));
                    }
                    Some((says, style)) => {
                        rows.push((first, end));
                        let mut second = vec![span(format!("{before}  "), INK)];
                        if !project.is_empty() && width(&project) + 12 <= usize::from(columns) {
                            second.push(span(format!("{project}  "), FAINT));
                        }
                        let left = usize::from(columns).saturating_sub(wide(&second) + 2);
                        second.push(span(cut(&says, left), style));
                        rows.push((second, vec![]));
                    }
                }
                let id = chat.id.clone();
                Drawn { rows, press: Some((format!("chat:{}", chat.id), on(move |app| app.open_chat(&id)))), is_on }
            }
        }
    }

    fn folds(&self, key: &str, is_open: bool) -> Press {
        let key = key.to_string();
        on(move |app| _ = app.list.opened.insert(key.clone(), !is_open))
    }

    /// One line up or down, from line to line that can be pressed.
    pub fn step_list(&mut self, by: isize) {
        let at = self.list.chosen.as_ref().and_then(|key| self.list.lines.iter().position(|(one, _)| one == key)).unwrap_or(0);
        let next = at.saturating_add_signed(by).min(self.list.lines.len().saturating_sub(1));
        self.list.chosen = self.list.lines.get(next).map(|(key, _)| key.clone());
    }
    pub fn scroll_list(&mut self, by: isize) {
        self.list.top = self.list.top.saturating_add_signed(by);
    }
    pub fn press_list(&mut self) {
        let press = self.list.chosen.as_ref().and_then(|key| self.list.lines.iter().find(|(one, _)| one == key)).map(|(_, press)| press.clone());
        if let Some(press) = press {
            press.go(self);
        }
    }
    /// The chat the list stands on.
    pub fn chosen_chat(&self) -> Option<Rc<ChatLine>> {
        self.store.chats.get(self.list.chosen.as_ref()?.strip_prefix("chat:")?).cloned()
    }

    /// What is used of the plans the person wants at the foot (`usageAtFoot`): of the open chat's agent, or of those they chose, one line for each.
    pub fn meters(&self) -> Vec<crate::text::Row> {
        let Some(plan) = &self.known.plan else { return vec![] };
        let says: Vec<&PlanOf> = plan.agents.iter().filter(|agent| agent.meters.iter().any(|meter| meter.only.is_none() && meter.span.is_some())).collect();
        let of = |id: &str| says.iter().find(|agent| agent.adapter == id).copied();
        let shown: Vec<&PlanOf> = match self.setting("usageAtFoot").as_array() {
            Some(ids) => ids.iter().filter_map(|id| of(id.as_str()?)).collect(),
            None => {
                let full = |agent: &PlanOf| agent.meters.iter().filter(|meter| meter.only.is_none()).map(|meter| if meter.blocked { 2.0 } else { meter.share }).fold(0.0, f64::max);
                let open = self.chat.as_ref().and_then(|chat| self.store.chats.get(chat)).and_then(|line| of(&super::payer(&line.adapter, &line.options)));
                // Where the open chat says nothing of it, the plan nearest to its end; of two alike the first.
                open.or_else(|| says.iter().copied().rev().max_by(|a, b| full(a).total_cmp(&full(b)))).into_iter().collect()
            }
        };
        shown.into_iter().filter_map(|agent| {
            let mut spans = vec![span(format!("{}  ", agent.label), FAINT)];
            for meter in agent.meters.iter().filter(|meter| meter.only.is_none()) {
                let Some(name) = meter.span.as_ref() else { continue };
                let style = if meter.blocked || meter.share >= 0.9 { FIRE } else { SOFT };
                spans.push(span(format!("{} ", t!(&format!("list.plan.short.{name}"))), FAINT));
                spans.push(span(format!("{}  ", words::share(meter.share)), style));
            }
            (spans.len() > 1).then(|| crate::text::Row::new(spans))
        }).collect()
    }
}

struct Drawn {
    rows: Vec<(Vec<Span>, Vec<Span>)>,
    press: Option<(String, Press)>,
    /// It is the chat that is open.
    is_on: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_chat_works_once_its_agent_has_a_message_and_not_only_once_that_has_begun() {
        let chat = |is_beginning: bool| -> ChatLine {
            serde_json::from_value(serde_json::json!({
                "id": "a", "state": "resting", "changedAt": 9, "queue": [{ "id": "m", "text": "Go on", "files": [] }], "isBeginning": is_beginning,
                "helper": { "state": "ended", "beganAt": 1, "name": "h" },
            })).unwrap()
        };
        assert!(is_at_work(&chat(true)));
        assert_eq!(working_since(&chat(true), 20), 20.0, "neither since it was called nor since it last changed");
        assert!(!is_at_work(&chat(false)), "it only waits, such as for credits");
    }

    #[test]
    fn a_helper_of_a_helper_stands_under_the_one_that_called_it() {
        let one = |id: &str, within: Option<&str>| -> Background {
            serde_json::from_value(serde_json::json!({ "id": id, "kind": "helper", "title": id, "since": 1, "canStop": true, "itemId": id, "within": within })).unwrap()
        };
        let all = [one("a", None), one("b", None), one("a1", Some("a")), one("a1x", Some("a1")), one("left", Some("gone"))];
        let tree: Vec<_> = tree_of(&all.iter().collect::<Vec<_>>()).into_iter().map(|(helper, depth)| (helper.title.clone(), depth)).collect();
        assert_eq!(tree, [("a", 0), ("a1", 1), ("a1x", 2), ("b", 0), ("left", 0)].map(|(name, depth)| (name.to_string(), depth)));
    }
}
