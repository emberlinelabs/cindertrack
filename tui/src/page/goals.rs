//! Goals: what was wished for, what proves it, what nobody looked at, and the way home. By the rules of `web/goals/facts.ts`.

use super::{App, list::{doing, is_asleep, is_at_work, mark, name_of, warmth}, menu::{Menu, item}, on, panel::{Page, Sheet}, talk};
use crate::{
    clean, door,
    look::{BOLD, FAINT, FIRE, INK, MINUS, PLUS, Paint, SOFT, STRONG, Style},
    shapes::*,
    t,
    text::{Row, Span, cut, lines, span},
    words,
};
use serde_json::json;
use std::{collections::BTreeMap, rc::Rc};

/// The mark of a goal and its word: a shape, for no state is told by colour alone.
fn state(state: GoalState) -> (Span, String) {
    let fire = Style::new(Paint::OnFire).on(Paint::Fire).with(BOLD);
    match state {
        GoalState::NeedsYou => (span("?", fire), t!("goal.groups.needsYou")),
        GoalState::Ready => (span("✓", INK.with(BOLD)), t!("goal.groups.ready")),
        GoalState::Landing => (span("╼", Style::new(Paint::Tip)), t!("goal.landing")),
        GoalState::Done => (span("✓", FAINT), t!("goal.groups.done")),
        GoalState::Dropped => (span("✗", FAINT), t!("goal.dropped")),
        _ => (span("╼", Style::new(Paint::Tip)), t!("goal.groups.working")),
    }
}
fn rank(state: GoalState) -> u8 {
    match state {
        GoalState::NeedsYou => 0,
        GoalState::Ready | GoalState::Landing => 1,
        GoalState::Done | GoalState::Dropped => 3,
        _ => 2,
    }
}

/// "16.4" as the language writes it; what is no plain number stays as it is.
fn plain_number(text: &str) -> String {
    match text.replace(',', ".").parse::<f64>() {
        // Rounded, a value just past its target would read as if it had met it.
        Ok(value) if (value * 10.0 - (value * 10.0).round()).abs() < 1e-9 => words::number(value),
        _ => clean::line(text),
    }
}

/// What the core has seen of a goal, in one line.
fn known(goal: &GoalLine) -> String {
    let last = |kind: ProofKind| goal.known.iter().rfind(|one| one.kind == kind);
    let mut parts = Vec::new();
    if let Some(measure) = last(ProofKind::Measure) && let Some(value) = &measure.value {
        parts.push(t!(if measure.ok { "goal.known.measure" } else { "goal.known.measureRed" }, value = plain_number(value)));
    }
    match last(ProofKind::Tests) {
        Some(tests) => parts.push(t!(if tests.ok { "goal.known.tests" } else { "goal.known.testsRed" })),
        None if last(ProofKind::Missing).is_some() => parts.push(t!("goal.known.noTests")),
        None => {}
    }
    match last(ProofKind::Tried).or_else(|| last(ProofKind::Read)) {
        Some(looked) => parts.push(t!(&if looked.ok { format!("goal.known.{}", looked.kind.name()) } else { "goal.known.faultsLeft".into() })),
        None if goal.state == GoalState::Ready => parts.push(t!("goal.known.notRead")),
        None => {}
    }
    words::facts(parts)
}

/// Its agent only said that there is nothing to run, or nobody looked at all.
fn is_unchecked(goal: &GoalLine) -> bool {
    goal.known.iter().all(|one| one.kind == ProofKind::Missing)
}

/// What one reads of a goal beside its name.
fn says(goal: &GoalLine) -> (String, Style) {
    match goal.state {
        GoalState::NeedsYou => (goal.question.as_ref().map(|question| clean::line(&question.text)).unwrap_or_default(), FIRE),
        GoalState::Working => (goal.doing.as_ref().map(doing).unwrap_or_default(), SOFT),
        GoalState::Landing => (t!(&format!("goal.steps.{}", goal.step.as_deref().unwrap_or("commit"))), SOFT),
        GoalState::Done | GoalState::Dropped => (String::new(), FAINT),
        _ => (known(goal), SOFT),
    }
}

/// How many tests passed, as the runner's own last lines say it; nothing when they do not say it in one place.
fn tests_in(printed: &str) -> Option<f64> {
    let count = |word: &str| word.replace(',', "").parse::<f64>().ok();
    let own: Vec<f64> = printed.lines().filter_map(|line| count(line.trim().trim_start_matches(['ℹ', '#']).trim().strip_prefix("pass ")?.trim())).collect();
    let words: Vec<&str> = printed.split_whitespace().collect();
    let passed: Vec<f64> = words.windows(2).filter(|pair| pair[1].trim_matches(|sign: char| !sign.is_alphabetic()) == "passed").filter_map(|pair| count(pair[0])).collect();
    [own, passed].into_iter().find(|found| !found.is_empty()).filter(|found| found.len() == 1).map(|found| found[0])
}

/// "< 17 ms" as a sign, a number and its unit.
fn target(text: &str) -> Option<(&str, &str, &str)> {
    let text = text.trim();
    let sign = ["<=", ">=", "<", ">", "="].into_iter().find(|sign| text.starts_with(sign))?;
    let rest = text[sign.len()..].trim_start();
    let end = rest.find(|one: char| !one.is_ascii_digit() && !"-.,".contains(one)).unwrap_or(rest.len());
    (end > 0).then(|| (sign, &rest[..end], rest[end..].trim()))
}
fn measured(proof: &Proof) -> String {
    let Some(value) = &proof.value else { return t!("goal.notMeasured") };
    let Some((sign, than, unit)) = proof.target.as_deref().and_then(target) else { return t!("goal.measuredOnly", value = plain_number(value)) };
    let with_unit = |text: &str| format!("{} {unit}", plain_number(text)).trim_end().to_string();
    t!("goal.measured", value = with_unit(value), target = t!(&format!("goal.target.{sign}"), than = with_unit(than)))
}

/// What a goal asks. A command stands there as it would be run, never read as marks of a text.
pub fn question_rows(adapter: &str, question: &GoalQuestion, room: usize) -> Vec<Row> {
    let command = question.command.as_deref().filter(|command| question.text.ends_with(command));
    let mut rows = crate::markdown::rows(&clean::whole(question.text.strip_suffix(command.unwrap_or_default()).unwrap_or(&question.text)), room);
    if let Some(command) = command {
        rows.extend(crate::code::colour(&clean::whole(command), "sh").iter().flat_map(|line| crate::text::wrap(line, room)).map(Row::new));
    }
    if let Some(choice) = question.recommends.as_deref().map(clean::line) {
        let agent = words::upper_first(adapter);
        let text = match question.goes_on_at {
            Some(at) => t!("goal.goesOn", agent = agent, choice = choice, time = words::moment(at as i64, super::now())),
            None => t!("goal.recommends", agent = agent, choice = choice),
        };
        rows.extend(lines(&text, FAINT, room));
    }
    rows
}

/// A goal's question as the card names it.
pub const OF_GOAL: &str = "goal:";

impl App {
    /// What the goals of a chat ask, the longest waiting first, in the shape of any other question of it.
    pub fn goals_asking(&self, chat: &str) -> Vec<crate::turns::Row> {
        let asking = self.goals_of(chat).into_iter().filter(|goal| goal.state == GoalState::NeedsYou);
        asking.filter_map(|goal| {
            let question = goal.question.as_ref()?;
            let options = question.options.iter().map(|option| OptionLine { id: option.clone(), label: option.clone(), ..OptionLine::default() }).collect();
            let asked = Question { id: question.id.clone(), text: question.text.clone(), options, free: true, ..Question::default() };
            let ask = Ask { kind: AskKind::Question, questions: vec![asked], pictures: question.pictures.clone(), ..Ask::default() };
            let id = format!("{OF_GOAL}{}:{}", goal.id, question.id);
            let body = AskBody { ask_id: id.clone(), ask, state: AskState::Open, ..AskBody::default() };
            Some(Rc::new(Item { id, first: 0, last: 0, at: goal.changed_at, turn: None, parent: None, body: Body::Ask(Box::new(body)) }))
        }).collect()
    }
    /// The goal a card is of.
    pub fn goal_asking(&self, ask: &str) -> Option<Rc<GoalLine>> {
        self.store.goals.get(ask.strip_prefix(OF_GOAL)?.split(':').next()?).cloned()
    }
    /// The names of the goals that stand under a talk: all that are not over, and else the last one.
    pub fn goals_under(&self, chat: &str) -> Vec<String> {
        let goals = self.goals_of(chat);
        let open = goals.iter().filter(|goal| rank(goal.state) < 3).count();
        goals.iter().take(open.max(1)).map(|goal| goal.title.clone()).collect()
    }
    fn goals_of(&self, chat: &str) -> Vec<Rc<GoalLine>> {
        let mut goals: Vec<Rc<GoalLine>> = self.store.goals.values().filter(|goal| goal.lead_chat_id == chat).cloned().collect();
        goals.sort_by(|a, b| rank(a.state).cmp(&rank(b.state)).then(if rank(a.state) == 3 { b.changed_at.total_cmp(&a.changed_at) } else { a.changed_at.total_cmp(&b.changed_at) }));
        goals
    }
    pub fn open_goals(&mut self) {
        self.open_page(Page::Goals);
    }
    pub fn open_goal(&mut self, id: &str) {
        self.open_page(Page::Goal(id.into()));
        self.know_anew(id);
    }

    /// A goal as one line where an agent opened it in the talk.
    pub fn goal_line(&mut self, chat: &str, title: &str, columns: usize) -> Vec<Row> {
        let found = self.goals_of(chat).into_iter().find(|goal| goal.title == title);
        let Some(goal) = found else { return vec![Row::new(vec![span("◌ ", FAINT), span(format!("{}  {}", t!("goal.one"), clean::line(title)), SOFT)])] };
        let mut rows = vec![self.goal_row(&goal, columns)];
        if let Some(question) = goal.question.as_ref().filter(|_| goal.state == GoalState::NeedsYou) {
            let (chat, id) = (chat.to_string(), goal.id.clone());
            let press = on(move |app| app.press_goal(&chat, &id));
            // It stands whole under the name, so the line does not begin it as well.
            let word = state(goal.state).1;
            rows = vec![Row::new(vec![state(goal.state).0, span(" ", INK), span(cut(&clean::line(&goal.title), columns.saturating_sub(24)), INK)]).end(vec![span(word, FIRE)]).press(press.clone())];
            rows.extend(question_rows(&goal.adapter, question, columns.saturating_sub(4).min(crate::markdown::MEASURE)).into_iter().map(|row| row.indent(2).press(press.clone())));
        }
        rows
    }
    /// What it asks takes the place of the box; else its page opens.
    pub fn press_goal(&mut self, chat: &str, id: &str) {
        let asks = self.goals_asking(chat).into_iter().find(|item| self.goal_asking(&item.id).is_some_and(|goal| goal.id == id));
        let is_next = asks.is_some_and(|asks| self.asked_here(chat).is_some_and(|(_, next)| next.id == asks.id));
        if !is_next {
            return self.open_goal(id);
        }
        self.show_asked();
        self.focus = super::Focus::Box;
    }
    fn goal_row(&mut self, goal: &GoalLine, columns: usize) -> Row {
        let (mark, word) = state(goal.state);
        let (text, style) = says(goal);
        let is_over = rank(goal.state) == 3;
        let name = cut(&clean::line(&goal.title), columns.saturating_sub(24));
        let left = columns.saturating_sub(crate::screen::width(&name) + crate::screen::width(&word) + 10);
        let mut spans = vec![mark, span(" ", INK), span(name, if is_over { SOFT } else { INK })];
        if !text.is_empty() && left > 8 {
            spans.push(span(format!("  {}", cut(&text, left)), style));
        }
        let id = goal.id.clone();
        Row::new(spans).end(vec![span(word, if goal.state == GoalState::Ready { INK } else { FAINT })]).press(on(move |app| app.open_goal(&id)))
    }

    /// A goal the agent of this chat keeps by itself, by the rules of `web/goals/own-goal.tsx`: whose it is, and how it stands by the agent's own word.
    fn own_row(&self, chat: &ChatLine, own: &OwnGoal, columns: usize) -> Row {
        let agent = self.agent_name(&chat.id);
        let works = own.stands == Stands::AtWork && is_at_work(chat);
        let stands = match own.stands {
            Stands::AtWork if !works => Some(t!("goal.own.rests")),
            Stands::Paused => Some(t!("goal.own.paused")),
            Stands::Stuck => Some(t!("goal.own.stuck")),
            Stands::Reached => Some(t!("goal.own.notProven", agent = agent.clone())),
            _ => None,
        };
        let tokens = own.used.zip(own.cap).map(|(used, cap)| t!("goal.own.tokens", used = words::thousands(used), cap = words::thousands(cap)));
        let facts = words::facts([Some(t!("goal.own.by", agent = agent)), stands, tokens, own.reason.as_deref().map(clean::line)].into_iter().flatten());
        let (mark, ink) = if works { (state(GoalState::Working).0, INK) } else if own.stands == Stands::Reached { (state(GoalState::Done).0, SOFT) } else { (span("○", FAINT), INK) };
        let name = cut(&clean::line(&own.text), columns.saturating_sub(24) / 2);
        let left = columns.saturating_sub(crate::screen::width(&name) + 10);
        Row::new(vec![mark, span(" ", INK), span(name, ink), span(format!("  {}", cut(&facts, left)), FAINT)])
    }

    pub fn goals_sheet(&mut self, columns: usize) -> Sheet {
        let mut sheet = Sheet::new(t!("goal.ofChat"));
        // Without a chat, those of all of them.
        let goals = match self.chat.clone() {
            Some(chat) => self.goals_of(&chat),
            None => {
                sheet.title = t!("list.finder.allGoals");
                let mut all: Vec<_> = self.store.goals.values().cloned().collect();
                all.sort_by(|a, b| rank(a.state).cmp(&rank(b.state)).then(b.changed_at.total_cmp(&a.changed_at)));
                all
            }
        };
        // It has no page: among those of all chats it leads to its chat.
        let mut owns: Vec<(u8, Row)> = self.store.chats.values().filter_map(|chat| {
            let own = chat.own_goal.as_ref()?;
            let is_here = match &self.chat {
                Some(id) => *id == chat.id,
                None => chat.archived_at.is_none() && !is_asleep(chat, self.now),
            };
            let id = chat.id.clone();
            let row = self.own_row(chat, own, columns);
            is_here.then(|| (if own.stands == Stands::Reached { 3 } else { 2 }, if self.chat.is_some() { row } else { row.press(on(move |app| app.open_chat(&id))) }))
        }).collect();
        owns.sort_by_key(|(group, _)| *group);
        let mut owns = owns.into_iter().peekable();
        if goals.is_empty() && owns.peek().is_none() {
            sheet.rows = lines(&t!("goal.none"), SOFT, columns).into_iter().map(|row| row.indent(2)).collect();
        }
        let mut rows = Vec::new();
        for goal in goals {
            let group = rank(goal.state);
            // They stand first in their group.
            rows.extend(std::iter::from_fn(|| owns.next_if(|(own, _)| *own <= group)));
            let mut row = self.goal_row(&goal, columns);
            // The head says it.
            row.end = vec![];
            rows.push((group, row));
        }
        rows.extend(owns);
        let mut last = u8::MAX;
        for (group, row) in rows {
            if group != last {
                if last != u8::MAX {
                    sheet.rows.push(Row::default());
                }
                let name = ["needsYou", "ready", "working", "done"][usize::from(group)];
                sheet.rows.push(Row::one(t!(&format!("goal.groups.{name}")), if group == 0 { FIRE.with(BOLD) } else { SOFT.with(BOLD) }).indent(2));
                last = group;
            }
            sheet.rows.push(row);
        }
        sheet
    }

    /// Asked for again when its line has changed.
    pub fn refresh_goals(&mut self) {
        let open: Vec<Id> = self.panel.iter().filter_map(|open| if let Page::Goal(id) = &open.page { Some(id.clone()) } else { None }).collect();
        for id in open {
            self.know_anew(&id);
        }
    }
    /// One that could not be read is tried again when something moved, and not with every picture of the page: each answer draws one.
    fn know_anew(&mut self, id: &str) {
        if matches!(self.goals.get(id), Some(Err(_))) {
            self.goals_at.remove(id);
        }
        self.know_goal(id);
    }
    fn know_goal(&mut self, id: &str) {
        let changed = self.store.goals.get(id).map_or(0.0, |goal| goal.changed_at);
        if !self.store.is_on || self.goals_at.get(id) == Some(&changed) {
            return;
        }
        self.goals_at.insert(id.into(), changed);
        let key = id.to_string();
        self.get(format!("/api/goals/{id}"), move |app, answer: Result<Goal, _>| match answer {
            Ok(goal) => {
                app.goals.insert(key, Ok(Rc::new(goal)));
            }
            Err(why) => {
                app.goals.insert(key, Err(t!("goal.loadFailed", why = words::said(&why.text))));
            }
        });
    }

    pub fn goal_sheet(&mut self, id: &str, columns: usize) -> Sheet {
        self.know_goal(id);
        let line = self.store.goals.get(id).cloned();
        let goal = match self.goals.get(id) {
            Some(Ok(goal)) => goal.clone(),
            Some(Err(why)) => return Sheet { rows: lines(why, MINUS, columns), ..Sheet::new(t!("goal.one")) },
            None => return Sheet { rows: vec![Row::one(t!("goal.loading"), FAINT).indent(2)], ..Sheet::new(line.map(|line| clean::line(&line.title)).unwrap_or_default()) },
        };
        let now = line.unwrap_or_else(|| Rc::new(goal.line.clone()));
        let mut sheet = Sheet::new(clean::line(&now.title));
        let measure = columns.min(crate::markdown::MEASURE);
        let (mark, word) = state(now.state);
        let mut first = vec![mark, span(" ", INK), span(if now.round > 1 { words::facts([word, t!("goal.round", round = now.round)]) } else { word }, INK)];
        if let Some(used) = now.used {
            first.push(span(format!("  {}", t!("goal.share", share = words::share(used))), FAINT));
        }
        sheet.rows.push(Row::new(first));
        if let Some(question) = now.question.as_ref().filter(|_| now.state == GoalState::NeedsYou) {
            sheet.rows.push(Row::default());
            sheet.rows.extend(question_rows(&now.adapter, question, measure).into_iter().map(|row| row.indent(2)));
            for picture in &question.pictures {
                let (path, name) = (picture.path.clone(), picture.name.clone());
                sheet.rows.push(Row::new(vec![span("▫ ", SOFT), span(clean::line(picture.caption.as_ref().unwrap_or(&picture.name)), INK)]).indent(2).press(on(move |app| app.open_attached(&path, &name, true))));
            }
            // It may ask for a yes to a command, so all of it is seen before one of these counts, as on its card.
            let mut line = sheet.rows.len();
            for option in &question.options {
                let action = json!({ "type": "goal-answer", "goalId": id, "questionId": question.id, "text": option });
                let mut rows = lines(&clean::whole_line(option), INK, measure);
                line += rows.len();
                rows[0].press = Some(on(move |app| if !app.brings_until(line) { _ = app.act(action.clone()) }));
                sheet.rows.extend(rows.into_iter().map(|row| row.indent(2)));
            }
            sheet.asks = 0..line;
            if question.goes_on_at.is_some() {
                let action = json!({ "type": "goal-wait", "goalId": id, "questionId": question.id });
                sheet.rows.push(Row::one(t!("goal.waitForMe"), SOFT).indent(2).press(on(move |app| _ = app.act(action.clone()))));
            }
            let (goal_id, question_id) = (id.to_string(), question.id.clone());
            sheet.rows.push(Row::one(t!("ask.otherAnswer"), SOFT).indent(2).press(on(move |app| {
                let (goal, question) = (goal_id.clone(), question_id.clone());
                app.open_menu(Menu::prompt(t!("ask.otherAnswer").trim_end_matches('…'), "", "", move |app, text| _ = app.act(json!({ "type": "goal-answer", "goalId": goal, "questionId": question, "text": text }))));
            })));
        }
        let head = |sheet: &mut Sheet, text: String| {
            sheet.rows.push(Row::default());
            sheet.rows.push(Row::one(text, SOFT.with(BOLD)).indent(2));
        };
        head(&mut sheet, match &now.by_key { Some(key) => t!("goal.wishByKey", key = clean::line(key)), None => t!("goal.wish") });
        sheet.rows.extend(lines(&clean::text(goal.wish.trim()), INK, measure).into_iter().map(|row| row.indent(2)));
        self.proof_rows(&goal, &mut sheet, measure, &head);
        if !goal.decided.is_empty() {
            head(&mut sheet, t!("goal.decided"));
            for one in &goal.decided {
                sheet.rows.extend(lines(&clean::text(&one.question), SOFT, measure).into_iter().map(|row| row.indent(2)));
                sheet.rows.push(Row::one(clean::line(&one.answer), INK).indent(4));
                if matches!(now.state, GoalState::Landing | GoalState::Dropped) {
                    continue;
                }
                let action = json!({ "type": "goal-decide-anew", "goalId": id, "decidedId": one.id });
                sheet.rows.push(Row::one(t!("goal.change"), SOFT).indent(4).press(on(move |app| {
                    let action = action.clone();
                    app.open_menu(Menu::prompt(t!("goal.change").trim_end_matches('…'), "", "", move |app, text| {
                        let mut action = action.clone();
                        action["text"] = json!(text);
                        _ = app.act(action);
                    }));
                })));
            }
        }
        if !goal.turns.is_empty() {
            head(&mut sheet, t!("goal.work"));
            let is_alone = goal.turns.len() == 1;
            for turn in &goal.turns {
                let who = if is_alone { t!("goal.doneHere") } else { t!(&format!("goal.did.{}", turn.role.name()), agent = self.model_of(turn)) };
                let mut end = vec![span(words::duration((turn.took as i64).max(words::MINUTE)), FAINT)];
                end.extend(turn.used.map(|used| span(format!("  {:>5}", words::share(used)), FAINT)));
                let row = Row::one(who, SOFT).indent(2).end(end);
                let chat = turn.chat_id.clone();
                sheet.rows.push(if turn.chat_id == goal.line.lead_chat_id { row } else { row.press(on(move |app| app.open_chat(&chat))) });
            }
        }
        if !goal.files.is_empty() {
            head(&mut sheet, t!("goal.filesCount", count = goal.files.len()));
            for file in &goal.files {
                let (dir, name) = file.path.rsplit_once('/').unwrap_or(("", &file.path));
                let (goal_id, path) = (id.to_string(), file.path.clone());
                sheet.rows.push(Row::new(vec![span(clean::line(name), INK), span(format!("  {}", clean::line(dir)), FAINT)]).indent(2).end(talk::counts(Some((file.added, file.removed)))).press(on(move |app| app.open_goal_file(&goal_id, &path))));
            }
        }
        if !goal.apart.is_empty() {
            head(&mut sheet, t!("goal.apart.head", count = goal.apart.len()));
            for file in &goal.apart {
                let is_taken = self.also.get(id).is_some_and(|also| also.contains_key(&file.path));
                let can = !file.committed && !file.late;
                let why = if file.committed { t!("goal.apart.committed") } else if file.late { t!("goal.apart.late") } else if !file.by.is_empty() { t!("goal.apart.by", chats = words::facts(file.by.iter().map(|chat| self.store.chats.get(chat).map_or(chat.clone(), |line| clean::line(&line.title))))) } else if file.before { t!("goal.apart.before") } else { t!("goal.apart.unseen") };
                let row = Row::new(vec![span(if is_taken { "✓ " } else { "◌ " }, if is_taken { PLUS } else { FAINT }), span(clean::whole_line(name_of(&file.path)), if can { INK } else { SOFT }), span(format!("  {}", clean::whole_line(file.path.rsplit_once('/').map_or("", |(dir, _)| dir))), FAINT)]).end(talk::counts(Some((file.added, file.removed))));
                let (goal_id, path, mark) = (id.to_string(), file.path.clone(), file.mark.clone());
                // Why it stands apart, and the way to what is different in it.
                let opens = { let (goal_id, path) = (goal_id.clone(), path.clone()); on(move |app: &mut App| app.open_goal_file(&goal_id, &path)) };
                let below = Row::one(cut(&why, measure.saturating_sub(16)), FAINT).end(vec![span(t!("list.finder.open"), SOFT)]).indent(4).press(opens);
                sheet.rows.push(if can { row.press(on(move |app| {
                    let also = app.also.entry(goal_id.clone()).or_default();
                    if also.remove(&path).is_none() {
                        also.insert(path.clone(), mark.clone());
                    }
                })) } else { row });
                sheet.rows.push(below);
            }
        }
        if let Some(ignored) = goal.ignored.as_ref().filter(|ignored| !ignored.files.is_empty() || !ignored.again.is_empty()) {
            head(&mut sheet, t!("goal.ignored.head"));
            if !ignored.again.is_empty() {
                let again = words::facts(ignored.again.iter().map(|one| one.bytes.map_or(clean::line(&one.path), |bytes| format!("{} ({})", clean::line(&one.path), words::bytes(bytes)))));
                sheet.rows.extend(lines(&format!("{} {again}", t!("goal.ignored.again")), SOFT, measure).into_iter().map(|row| row.indent(2)));
            }
        }
        if let Some(ignored) = goal.ignored.as_ref().filter(|ignored| !ignored.files.is_empty()) {
            const MOST: usize = 12;
            sheet.rows.extend(ignored.files.iter().take(MOST).map(|file| Row::one(clean::line(file), SOFT).indent(2)));
            let more = ignored.more as usize + ignored.files.len().saturating_sub(MOST);
            if more > 0 {
                sheet.rows.push(Row::one(t!("goal.ignored.more", count = more), FAINT).indent(2));
            }
            let is_on = self.brings.contains(id);
            let goal_id = id.to_string();
            sheet.rows.push(Row::new(vec![span(if is_on { "✓ " } else { "◌ " }, if is_on { PLUS } else { FAINT }), span(t!("goal.ignored.bring"), INK)]).press(on(move |app| {
                if !app.brings.remove(&goal_id) {
                    app.brings.insert(goal_id.clone());
                }
            })));
            sheet.rows.extend(lines(&t!(if is_on { "goal.ignored.brings" } else { "goal.ignored.stays" }), FAINT, measure).into_iter().map(|row| row.indent(2)));
        }
        self.land_rows(id, &now, &goal, &mut sheet, measure);
        sheet
    }

    fn model_of(&self, turn: &GoalTurn) -> String {
        self.name_of(&turn.adapter, turn.model.as_ref())
    }

    /// What a person calls an agent: its model, or itself where none is named.
    fn name_of(&self, adapter: &str, model: Option<&String>) -> String {
        let agents = self.known.agents.values().flat_map(|known| &known.agents).find(|agent| agent.id == adapter);
        let model = model.map(|model| agents.and_then(|agent| agent.models.iter().find(|one| one.id == *model || one.runs_as.as_ref() == Some(model))).map_or(model.clone(), |one| one.label.clone()));
        clean::line(&model.or_else(|| agents.map(|agent| agent.label.clone())).unwrap_or_else(|| words::upper_first(adapter)))
    }

    /// The proofs of this round, of each the last one, and beside them, as large, what nobody has looked at.
    fn proof_rows(&mut self, goal: &Goal, sheet: &mut Sheet, measure: usize, head: &impl Fn(&mut Sheet, String)) {
        if let Some(way) = &goal.workflow {
            head(sheet, clean::line(&way.name));
            if let Some(built) = &way.built {
                let mark = if built.state == "done" { span("✓ ", PLUS) } else { span("○ ", FAINT) };
                let name = words::facts(std::iter::once(t!("settings.flow.build")).chain(built.agents.iter().map(|one| self.name_of(&one.adapter, one.model.as_ref()))));
                sheet.rows.extend(talk::hung(vec![mark], &name, INK, measure));
            }
            for step in &way.steps {
                let mark = match (step.kind.as_str(), step.state.as_str()) { (_, "done") => span("✓ ", PLUS), (_, "failed") => span("✗ ", MINUS), ("land", _) => span("○ ", FAINT), _ => span("◌ ", FAINT) };
                let agents: Vec<String> = step.agents.iter().map(|one| self.name_of(&one.adapter, one.model.as_ref())).collect();
                let name = step_name(step, &agents);
                let name = if step.goes_on { words::facts([name, t!("settings.flow.fails.saidOn")]) } else { name };
                sheet.rows.extend(talk::hung(vec![mark], &name, INK, measure));
            }
        }
        let mine: Vec<&Proof> = goal.proofs.iter().filter(|proof| proof.round == goal.line.round).collect();
        let mut last: BTreeMap<(u8, String), &Proof> = BTreeMap::new();
        for proof in mine.iter().filter(|proof| proof.kind != ProofKind::Missing) {
            let key = match proof.kind {
                ProofKind::Measure => (0, proof.command.clone().unwrap_or_default()),
                // Each command of a workflow is a check of its own.
                ProofKind::Tests => (1, proof.command.clone().filter(|_| goal.workflow.is_some()).unwrap_or_default()),
                ProofKind::Read => (2, proof.chat_id.clone().unwrap_or_default()),
                _ => (3, proof.chat_id.clone().unwrap_or_default()),
            };
            last.insert(key, proof);
        }
        if !last.is_empty() {
            head(sheet, t!("goal.proof"));
        }
        for proof in last.values() {
            let name = match proof.kind {
                ProofKind::Measure => measured(proof),
                ProofKind::Tests if !proof.ok => t!("goal.testsFailed"),
                ProofKind::Tests => tests_in(&proof.text).map_or_else(|| t!("goal.testsGreen"), |count| t!("goal.testsPassed", count = count)),
                kind => {
                    let agent = goal.turns.iter().find(|turn| Some(&turn.chat_id) == proof.chat_id.as_ref()).map_or_else(|| t!("goal.anAgent"), |turn| self.model_of(turn));
                    let (found, fixed) = (proof.found.unwrap_or(0), proof.fixed.unwrap_or(0));
                    let faults = if found == 0 { t!("goal.noFaults") } else if fixed >= found { t!("goal.faultsAll", count = found) } else { t!("goal.faults", count = found, fixed = fixed) };
                    t!("state.with", what = t!(if kind == ProofKind::Read { "goal.readBy" } else { "goal.triedBy" }, agent = agent), more = faults)
                }
            };
            let mark = if proof.old { span("◌ ", FAINT) } else if proof.ok { span("✓ ", PLUS) } else { span("✗ ", MINUS) };
            let first = goal.proofs.iter().find(|one| one.kind == ProofKind::Measure && one.command == proof.command && proof.kind == ProofKind::Measure).filter(|first| first.id != proof.id).and_then(|first| first.value.clone());
            let mut spans = vec![mark, span(name, INK)];
            // "Tests pass" says which.
            if let Some(command) = &proof.command {
                spans.push(span(format!("  {}", clean::line(command)), FAINT));
            }
            if let Some(first) = first {
                spans.push(span(format!("  {}", t!("goal.before", value = plain_number(&first))), FAINT));
            }
            let row = Row::new(spans);
            // What was printed is there for whoever doubts it.
            let text = [proof.command.as_ref().map(|command| format!("$ {command}")).unwrap_or_default(), proof.text.clone()].join("\n");
            sheet.rows.push(if text.trim().is_empty() { row } else {
                let title = t!("goal.proof");
                row.press(on(move |app| app.open_text(&title, &text, "")))
            });
            for picture in &proof.pictures {
                let (path, name) = (picture.path.clone(), picture.name.clone());
                sheet.rows.push(Row::new(vec![span("▫ ", SOFT), span(clean::line(picture.caption.as_ref().unwrap_or(&picture.name)), INK)]).indent(2).press(on(move |app| app.open_attached(&path, &name, true))));
            }
            if proof.old {
                sheet.rows.extend(lines(&t!("goal.proofOld"), FAINT, measure).into_iter().map(|row| row.indent(2)));
            }
        }
        let has = |kind: ProofKind| mine.iter().any(|proof| proof.kind == kind);
        let is_at_work = matches!(goal.line.state, GoalState::Working | GoalState::NeedsYou);
        let looks = |kind: ProofKind| if is_at_work { goal.missing.contains(&kind) && !has(kind) } else { !has(kind) };
        let mut unchecked = Vec::new();
        if looks(ProofKind::Tests) {
            unchecked.push(t!(if is_at_work { "goal.testsNotRun" } else { "goal.noTests" }));
        }
        for proof in mine.iter().filter(|proof| proof.kind == ProofKind::Missing) {
            let text = clean::line(&proof.text);
            if !unchecked.contains(&text) {
                unchecked.push(text);
            }
        }
        if looks(ProofKind::Tried) {
            unchecked.push(t!("goal.notTried"));
        }
        if looks(ProofKind::Read) && !has(ProofKind::Tried) {
            unchecked.push(t!("goal.notRead"));
        }
        if !unchecked.is_empty() || !goal.red.is_empty() {
            head(sheet, t!("goal.notChecked"));
            for command in &goal.red {
                sheet.rows.extend(talk::hung(vec![span("✗ ", MINUS)], &t!("goal.redRun", command = clean::line(command)), INK, measure));
            }
            for text in unchecked {
                sheet.rows.extend(talk::hung(vec![span("◌ ", FAINT)], &text, INK, measure));
            }
        }
    }

    /// What can be done with it as a whole. The words over the button come from the core, which will do just that.
    fn land_rows(&mut self, id: &str, now: &GoalLine, goal: &Goal, sheet: &mut Sheet, measure: usize) {
        let does = |action: serde_json::Value| on(move |app: &mut App| _ = app.act(action.clone()));
        let is_being_read = self.store.chats.values().filter_map(|chat| chat.helper.as_ref()).any(|helper| helper.goal_id.as_deref() == Some(id) && helper.role.is_some() && helper.state != HelperState::Ended);
        let agent = self.model_of(&GoalTurn { adapter: now.adapter.clone(), ..GoalTurn::default() });
        let can_choose = now.state == GoalState::Ready && goal.lands.as_ref().and_then(|lands| lands.commits.as_ref()).is_some_and(|its| its.agent);
        let settings = if can_choose { self.read::<Settings>(&format!("/api/settings?project={}", door::quoted(&now.project_id))).ok().flatten() } else { None };
        // The setting left out is the app.
        let committer = settings.as_ref().map(|its| its.values["landing"]["commits"].as_str().unwrap_or("agent").to_string());
        let foot = &mut sheet.foot;
        match now.state {
            GoalState::Landing => foot.push(Row::new(vec![span("╼ ", Style::new(Paint::Tip)), span(says(now).0, INK)])),
            GoalState::Ready => {
                let main = |label: String| Row::new(vec![span(format!(" {label} "), Style::new(Paint::OnFire).on(Paint::Fire).with(BOLD))]).indent(2);
                // Then a landing is not what is due: somebody has to look at it first.
                let is_bare = is_unchecked(now) && goal.lands.as_ref().is_some_and(|lands| lands.nothing.is_none() || self.also.get(id).is_some_and(|also| !also.is_empty()));
                let asks_first = is_bare && !is_being_read;
                let review = does(json!({ "type": "goal-check", "goalId": id, "round": now.round, "kind": "read" }));
                if let Some(stuck) = &goal.stuck {
                    foot.extend(lines(&clean::text(&stuck.text), MINUS, measure).into_iter().map(|row| row.indent(2)));
                }
                if is_bare {
                    foot.push(Row::new(vec![span("◌ ", FAINT), span(t!("goal.nothingChecked"), INK)]).indent(2));
                }
                if now.commits_first {
                    // Pressed already: what is left to say is no.
                    foot.push(Row::one(t!("goal.waits.commit", agent = agent), INK).indent(2));
                    foot.push(Row::one(t!("goal.notYet"), INK).indent(2).press(does(json!({ "type": "goal-not-yet", "goalId": id }))));
                } else if let Some(lands) = &goal.lands {
                    let also = self.also.get(id).cloned().unwrap_or_default();
                    let staying = goal.apart.iter().filter(|file| !file.committed && !also.contains_key(&file.path)).count();
                    // Then there is nothing to commit, and a press only ends the goal.
                    let nothing = lands.nothing.as_ref().filter(|_| also.is_empty());
                    let commits = lands.commits.as_ref().filter(|_| nothing.is_none());
                    let by = commits.map(|its| committer.clone().filter(|_| its.agent).unwrap_or(its.by.clone()));
                    let does_so = match (commits, by.as_deref()) {
                        (Some(its), Some(by)) => {
                            let files = its.files as usize + goal.apart.iter().filter(|file| !file.committed && also.contains_key(&file.path)).count();
                            let then = clean::whole(&its.then);
                            let is_agent = by == "agent";
                            let does = if is_agent { t!("goal.agentWill", agent = agent.clone(), count = files) } else { t!("goal.appWill", count = files) };
                            if then.is_empty() { does } else if is_agent { format!("{does} {}", t!("goal.thenApp", then = then)) } else { format!("{does} {then}") }
                        }
                        _ => clean::whole(nothing.unwrap_or(&lands.text)),
                    };
                    let text = if staying > 0 { format!("{does_so} {}", t!("goal.apart.stay", count = staying)) } else { does_so };
                    foot.extend(lines(&text, SOFT, measure).into_iter().map(|row| row.indent(2)));
                    foot.push(Row::default());
                    let value = |name: &str| clean::whole_line(lands.values[name].as_str().unwrap_or_default());
                    let (branch, into) = (value("branch"), value("into"));
                    // Where the work is on that branch itself, nothing is merged.
                    let is_there = branch == into;
                    let name = match lands.key.split('.').nth(1) { Some("commit") => "commit", Some("merge") => if is_there { "commit" } else { "merge" }, Some("merge-push") => if is_there { "commitPush" } else { "mergePush" }, Some("pull-request") => "pullRequest", _ => "any" };
                    let also: Vec<_> = also.iter().map(|(path, mark)| json!({ "path": path, "mark": mark })).collect();
                    let mut action = json!({ "type": "goal-land", "goalId": id, "seen": lands.seen, "also": also, "bring": self.brings.contains(id) });
                    if let Some(by) = &by {
                        action["commits"] = json!(by);
                    }
                    if asks_first {
                        foot.push(main(t!("goal.askReview")).press(review.clone()));
                    }
                    let label = if nothing.is_some() { t!("goal.end") } else { t!(&format!("goal.land.{name}"), branch = branch, into = into) };
                    foot.push(if nothing.is_some() || is_bare { Row::one(label, INK).indent(2) } else { main(label) }.press(does(action)));
                    if commits.is_some_and(|its| its.agent) {
                        let is_agent = by.as_deref() == Some("agent");
                        let its_agent = t!("goal.agentCommits", agent = agent);
                        let says = if is_agent { its_agent.clone() } else { t!("goal.appCommits") };
                        let (project, landing) = (now.project_id.clone(), settings.as_ref().map(|its| its.values["landing"].clone()).unwrap_or_default());
                        foot.push(Row::new(vec![span(format!("{}  ", t!("goal.committer")), SOFT), span(says, INK)]).indent(2).press(on(move |app| {
                            let one = |who: &'static str, label: String, about: String| {
                                let (project, mut landing) = (project.clone(), landing.clone());
                                let is_known = landing.is_object();
                                landing["commits"] = json!(who);
                                let body = json!({ "project": project, "set": { "landing": landing } });
                                // Before the project's settings are there nobody can say what else would change with it.
                                item(label, move |app| if is_known { app.set_setting(body.clone()) }).note(about).on((who == "agent") == is_agent)
                            };
                            let items = vec![one("app", t!("goal.appCommits"), t!("goal.appCommitsAbout")), one("agent", its_agent.clone(), t!("goal.agentCommitsAbout"))];
                            app.open_menu(Menu::new(t!("goal.committer"), items));
                        })));
                    }
                }
                let (goal_id, round) = (id.to_string(), now.round);
                foot.push(Row::one(t!("goal.requestChanges"), INK).indent(2).press(on(move |app| {
                    let goal = goal_id.clone();
                    app.open_menu(Menu::prompt(t!("goal.requestChanges").trim_end_matches('…'), "", "", move |app, text| _ = app.act(json!({ "type": "goal-send-back", "goalId": goal, "round": round, "text": text }))));
                })));
                if !asks_first && !now.known.iter().any(|one| matches!(one.kind, ProofKind::Read | ProofKind::Tried)) {
                    foot.push(Row::one(t!("goal.askReview"), INK).indent(2).press(review));
                }
            }
            GoalState::Done => {
                if let Some(landed) = &goal.landed {
                    foot.extend(lines(&clean::text(&landed.text), SOFT, measure).into_iter().map(|row| row.indent(2)));
                    if let Some(address) = landed.what.request.as_ref().and_then(|request| request.address.as_deref()).and_then(clean::address) {
                        foot.extend(talk::link_lines(&address, measure));
                    }
                    if let Some(after) = landed.what.after.as_ref().filter(|after| after.state != "ok") {
                        let said = after.said.clone().unwrap_or_default();
                        let title = t!("goal.landing");
                        foot.push(Row::one(t!(&format!("goal.after.{}", after.state)), MINUS).indent(2).press(on(move |app| app.open_text(&title, &said, ""))));
                    }
                }
                // Its next message begins another round, unless it was taken back or the chat has a goal that is open.
                if now.back.is_none() && !self.goals_of(&now.lead_chat_id).iter().any(|one| rank(one.state) < 3) {
                    let (chat, goal_id, round) = (now.lead_chat_id.clone(), id.to_string(), now.round);
                    sheet.foot.push(Row::one(t!("goal.back.again"), INK).indent(2).press(on(move |app| {
                        let (chat, goal) = (chat.clone(), goal_id.clone());
                        app.open_menu(Menu::prompt(t!("goal.missing"), "", "", move |app, text| {
                            let message = Outgoing { id: door::new_id(), text: text.to_string(), ..Outgoing::default() };
                            app.act(json!({ "type": "send", "chatId": chat, "message": message, "again": { "goalId": goal, "round": round } }));
                        }));
                    })));
                }
            }
            _ => {}
        }
        if rank(now.state) < 3 && now.state != GoalState::Landing {
            let action = json!({ "type": "goal-end", "goalId": id, "round": now.round });
            sheet.letter('e', t!("goal.end"), move |app| _ = app.act(action.clone()));
        }
        if rank(now.state) < 3 {
            let (goal_id, title) = (id.to_string(), clean::line(&now.title));
            sheet.letter('x', t!("goal.dropMore").trim_end_matches('…'), move |app| {
                let action = json!({ "type": "goal-drop", "goalId": goal_id });
                app.open_menu(Menu::ask(t!("goal.dropAsk"), [Row::one(title.clone(), INK)].into_iter().chain(lines(&t!("goal.dropWhat"), SOFT, 68)).collect(), t!("goal.dropNo"), t!("goal.drop"), move |app| _ = app.act(action.clone())));
            });
        }
    }

    // Helpers

    pub fn open_helpers(&mut self) {
        self.open_page(Page::Helpers);
    }
    /// A helper as one line where an agent began it in the talk.
    pub fn crew_line(&mut self, id: &str, columns: usize) -> Vec<Row> {
        let Some(line) = self.store.chats.get(id).cloned() else {
            self.store.need("chats", id);
            return if self.store.is_absent(id) { vec![Row::one(t!("crew.gone"), FAINT).indent(2)] } else { vec![] };
        };
        vec![self.helper_row(&line, columns)]
    }
    fn helper_row(&mut self, line: &ChatLine, columns: usize) -> Row {
        use super::list::{Heat, asks_person, is_at_work};
        let heat = if asks_person(line) { Heat::Needs } else if is_at_work(line) { Heat::Working } else { Heat::Older };
        let name = line.helper.as_ref().map_or(line.title.clone(), |helper| helper.name.clone());
        let name = cut(&clean::line(&name), columns.saturating_sub(20));
        let says = match (&line.helper, line.state) {
            _ if asks_person(line) => t!("crew.asksYou"),
            (_, ChatState::Asking) => t!("crew.asksParent"),
            (_, ChatState::Working) => line.doing.as_ref().map_or_else(|| super::list::thinks(line), doing),
            (Some(helper), _) if helper.state == HelperState::Waiting => t!("crew.waits", place = helper.place.unwrap_or(1)),
            (Some(_), _) if line.is_beginning => t!("crew.begins"),
            (Some(helper), _) => helper.how.map_or(String::new(), |how| t!(&format!("crew.how.{}", how.name()))),
            _ => String::new(),
        };
        let left = columns.saturating_sub(crate::screen::width(&name) + 14);
        let mut end = vec![];
        // Written to once more after its end: its time of then says nothing about what comes.
        if let Some(began) = line.helper.as_ref().filter(|helper| !line.is_beginning || helper.ended_at.is_none()).and_then(|helper| helper.began_at) {
            match line.helper.as_ref().and_then(|helper| helper.ended_at) {
                Some(ended) => end.push(span(words::took((ended - began) as i64), FAINT)),
                None => end.push(span(format!("{}{began}", talk::CLOCK), FAINT)),
            }
        }
        let _ = warmth;
        let id = line.id.clone();
        Row::new(vec![mark(line, heat), span(" ", INK), span(name, INK), span(format!("  {}", cut(&says, left)), if heat == Heat::Needs { FIRE } else { SOFT })]).end(end).press(on(move |app| app.open_chat(&id)))
    }
    pub fn helpers_sheet(&mut self, columns: usize) -> Sheet {
        let chat = self.chat.clone().unwrap_or_default();
        let mut below: Vec<Rc<ChatLine>> = self.store.chats.values().filter(|one| one.parent_chat_id.as_deref() == Some(&chat) && one.archived_at.is_none()).cloned().collect();
        below.sort_by(|a, b| b.changed_at.total_cmp(&a.changed_at));
        let mut sheet = Sheet::new(t!("list.helpers", count = below.len()));
        for one in &below {
            let row = self.helper_row(one, columns);
            sheet.rows.push(row);
        }
        let own: Vec<Background> = self.store.chats.get(&chat).map(|line| line.background.clone()).unwrap_or_default();
        if !own.is_empty() {
            sheet.rows.push(Row::default());
            sheet.rows.push(Row::one(t!("chat.inBackground", count = own.len()), SOFT.with(BOLD)).indent(2));
            for one in own {
                let row = Row::new(vec![span("╼ ", Style::new(Paint::Tip)), span(cut(&clean::line(&one.title), columns.saturating_sub(16)), INK)]).end(vec![span(format!("{}{}", talk::CLOCK, one.since), FAINT)]);
                let action = json!({ "type": "stop-background", "chatId": chat, "backgroundId": one.id });
                let title = clean::line(&one.title);
                let is_command = one.kind == BackgroundKind::Command;
                let (of, id, can_stop) = (chat.clone(), one.id.clone(), one.can_stop);
                sheet.rows.push(if can_stop || is_command { row.press(on(move |app| {
                    let (action, of, id) = (action.clone(), of.clone(), id.clone());
                    let mut items = vec![];
                    if is_command {
                        items.push(super::menu::item(t!("act.output"), move |app| app.open_printed(&of, &id)));
                    }
                    if can_stop {
                        items.push(super::menu::item(t!("chat.stop"), move |app| _ = app.act(action.clone())));
                    }
                    app.open_menu(Menu::new(cut(&title, 60), items));
                })) } else { row });
            }
        }
        if below.iter().any(|one| super::list::is_at_work(one)) {
            let of = chat.clone();
            sheet.letter('x', t!("chat.stopAll"), move |app| {
                app.post(format!("/api/chats/{of}/helpers/stop"), json!({}), |app, answer: Result<serde_json::Value, _>| match answer {
                    Ok(_) => app.say(t!("crew.did.stopAll"), false),
                    Err(why) => app.say(t!("box.notDone", reason = words::said(&why.text)), true),
                });
            });
        }
        if sheet.rows.is_empty() {
            sheet.rows.push(Row::one(t!("tui.noHelpers"), SOFT).indent(2));
        }
        let _ = STRONG;
        sheet
    }
}

/// A step of a workflow, in the words of the page on which it was laid. `agents`: the names of those the person chose for it.
fn step_name(step: &StepShown, agents: &[String]) -> String {
    let text = clean::line(step.text.as_deref().unwrap_or_default());
    match step.kind.as_str() {
        "run" if text.is_empty() => t!("settings.flow.does.run"),
        "measure" => t!("settings.flow.does.measure", command = text, target = clean::line(step.target.as_deref().unwrap_or_default())),
        "check" => words::facts([if !agents.is_empty() { words::facts(agents.to_vec()) } else if text.is_empty() { t!("settings.flow.anyAgent") } else { format!("@{text}") }, words::lower_first(&t!(if step.does.as_deref() == Some("try") { "settings.flow.does.try" } else { "settings.flow.does.read" })), if step.pictures { words::lower_first(&t!("settings.flow.pictures")) } else { String::new() }, match (step.shown, step.of) { (Some(shown), Some(of)) => t!("settings.flow.shown", shown = shown, of = of), _ => String::new() }]),
        "decide" => t!("settings.flow.decides", command = text),
        "land" => match step.how.as_deref() {
            None => t!("settings.flow.does.project"),
            Some("alone") => t!("settings.flow.does.alone"),
            Some(how) => t!(&format!("settings.projects.how.{how}")),
        },
        _ => text,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_measure_says_what_was_wanted() {
        let proof = Proof { kind: ProofKind::Measure, value: Some("16,4".into()), target: Some("< 17 ms".into()), ok: true, ..Proof::default() };
        assert_eq!(measured(&proof), "16.4 ms, needs under 17 ms");
        assert_eq!(measured(&Proof { value: Some("16.96".into()), ..Proof::default() }), "Measured 16.96", "not rounded past its target");
    }

    #[test]
    fn a_step_says_that_it_wants_pictures() {
        let step = StepShown { kind: "check".into(), does: Some("try".into()), pictures: true, ..StepShown::default() };
        assert_eq!(step_name(&step, &[]), "Any agent, tries to break it, with pictures");
        assert_eq!(step_name(&StepShown { pictures: false, ..step }, &[]), "Any agent, tries to break it");
    }

    #[test]
    fn a_step_names_its_agents_and_how_many_have_shown_it() {
        let step = StepShown { kind: "check".into(), shown: Some(1), of: Some(2), ..StepShown::default() };
        assert_eq!(step_name(&step, &["Opus 5.6".into(), "GPT".into()]), "Opus 5.6, GPT, reviews the change, 1 of 2 agents");
    }

    #[test]
    fn tests_are_counted_only_where_one_line_says_it() {
        assert_eq!(tests_in("ℹ tests 5\nℹ pass 5\nℹ fail 0"), Some(5.0));
        assert_eq!(tests_in("Tests: 1,204 passed, 1,204 total"), Some(1204.0));
        assert_eq!(tests_in("3 passed\n4 passed"), None);
        assert_eq!(tests_in("all good"), None);
    }
}
