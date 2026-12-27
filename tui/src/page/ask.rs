//! What an agent asks of the person, in the place of the message box. The guards are those of the app (`web/chat/ask-card.tsx`): no key on its way answers
//! anything, no answer takes the place of another question, and what is dangerous is never what a stray key does.

use super::{App, Focus, Press, field::Field, list::kind_key, on, talk::{self, hung}};
use crate::{
    clean,
    keys::{Code, Key},
    look::{BOLD, Depth, FAINT, INK, MINUS, PLUS, Paint, SOFT, STRONG, Style},
    markdown,
    screen::{Canvas, Rect, width},
    shapes::*,
    t,
    text::{Row, Span, cut, draw, lines, span},
    words,
};
use serde_json::json;
use std::collections::{BTreeMap, HashMap};

/// A key that comes so soon after a question, or after an answer, was meant for something else.
pub const GUARD: i64 = 400;
/// So many lines of the change of a file stand on the card.
const MOST: usize = 400;

/// Half an answer. It outlives leaving the chat, never a secret one.
#[derive(Default)]
pub struct Half {
    pub step: usize,
    options: HashMap<Id, Vec<Id>>,
    fields: HashMap<Id, Field>,
    /// Which button or line has the keys; the first choice of the agent is what is meant by none.
    chosen: usize,
    shows_rules: bool,
    pub shown_at: i64,
    is_sent: bool,
    trouble: Option<String>,
    top: usize,
    /// So many lines of what is asked about stand further down, and so many were shown at once.
    below: usize,
    page: usize,
    /// Down to which line it was shown without a gap, laid out so wide.
    seen: usize,
    columns: usize,
    /// That was its end; or a press of the mouse was told that it was not.
    is_read: bool,
    is_told: bool,
}

/// What is chosen already when a question is drawn. An option nobody knows is left out, and where one is to be chosen only the first counts.
fn suggested(question: &Question) -> Vec<Id> {
    let known = question.options.iter().map(|option| &option.id).filter(|id| question.suggests.iter().flatten().any(|one| one == *id));
    known.take(if question.many { usize::MAX } else { 1 }).cloned().collect()
}

/// The thing an act is about, whole.
pub fn about(act: &Act) -> String {
    match act.kind {
        ActKind::Run => act.command.clone(),
        ActKind::Read => act.path.clone(),
        ActKind::Change => words::facts(act.files.iter().map(|file| &file.path)),
        ActKind::Search => act.query.clone(),
        ActKind::Fetch => act.address.clone(),
        ActKind::Helper => act.title.clone(),
        ActKind::Plan => act.steps.iter().map(|step| step.text.as_str()).collect::<Vec<_>>().join("\n"),
        _ => act.name.clone(),
    }
}

/// What was answered, in a few words.
fn in_words(ask: &Ask, answer: Option<&Answer>) -> String {
    let Some(answer) = answer else { return t!("ask.did.answered", what = "").trim_end_matches([':', ' ']).to_string() };
    let noted = |text: String| answer.note.as_ref().filter(|note| !note.is_empty()).map_or(text.clone(), |note| t!("state.with", what = text, more = clean::line(note)));
    match answer.kind.as_str() {
        "plan" => noted(if answer.agreed == Some(true) { t!("ask.did.agreed") } else { t!("ask.did.sentBack") }),
        "form" => if answer.sent == Some(true) { t!("ask.did.filled") } else { t!("ask.did.closed") },
        "choice" => {
            let choice = ask.choices.iter().find(|choice| Some(&choice.id) == answer.choice_id.as_ref());
            match choice {
                Some(choice) if choice.lasts != Lasts::Once => if choice.allows { t!("ask.did.always") } else { t!("ask.did.never") },
                choice => noted(if choice.is_some_and(|choice| choice.allows) { t!("ask.did.allowed") } else { t!("ask.did.refused") }),
            }
        }
        _ => {
            let mut said = Vec::new();
            for question in &ask.questions {
                let Some(reply) = answer.replies.as_ref().and_then(|replies| replies.get(&question.id)) else { continue };
                if question.secret {
                    said.push("•••".to_string());
                    continue;
                }
                said.extend(question.options.iter().filter(|option| reply.options.contains(&option.id)).map(|option| clean::line(&option.label)));
                said.extend(reply.text.as_ref().filter(|text| !text.is_empty()).map(|text| clean::line(text)));
            }
            if said.is_empty() { t!("ask.did.skipped") } else { t!("ask.did.answered", what = words::facts(said)) }
        }
    }
}

pub fn short(ask: &Ask) -> String {
    let text = match ask.kind {
        AskKind::Permission => about(&ask.act),
        AskKind::Question => ask.questions.first().map_or(String::new(), |one| one.text.clone()),
        _ => ask.text.lines().find(|line| !line.trim().is_empty()).unwrap_or_default().trim_start_matches(['#', ' ']).to_string(),
    };
    if ask.kind == AskKind::Permission { clean::whole_line(&text) } else { clean::line(&text) }
}

/// A question that is over, as it stands in the talk.
pub fn answered(body: &AskBody, room: usize) -> Vec<Row> {
    let said = match body.state {
        AskState::Gone => t!("ask.gone"),
        AskState::Open => t!("list.waits"),
        _ => in_words(&body.ask, body.answer.as_ref()),
    };
    let mut rows: Vec<Row> = lines(&short(&body.ask), SOFT, room.min(markdown::MEASURE)).into_iter().take(3).map(|row| row.indent(2)).collect();
    let mut last = vec![span(cut(&said, room), if body.state == AskState::Answered { INK } else { FAINT })];
    if body.undone {
        last.push(span(format!("  {}", t!("ask.ruleUndone")), FAINT));
    }
    rows.push(Row::new(last).indent(2));
    rows
}

/// One button of the card.
struct Button {
    text: String,
    key: &'static str,
    press: Press,
}

/// What the card shows, laid out before anybody knows how high it may be.
struct Card {
    head: Vec<Span>,
    /// Scrolls, when there is more than fits.
    body: Vec<Row>,
    /// Lines one can choose: options, or rules that last.
    choices: Vec<Row>,
    field: Option<(Id, String)>,
    buttons: Vec<Button>,
}

impl App {
    /// The question that waits longest in this chat, of it alone or of a helper that asks the person.
    pub fn asked_here(&self, chat: &str) -> Option<(Id, crate::turns::Row)> {
        let first = |id: &str| self.store.view(id)?.rows.values().find(|item| crate::turns::is_open_ask(item)).cloned().map(|item| (id.to_string(), item));
        let own = first(chat).filter(|_| self.store.chats.get(chat).is_none_or(|line| super::list::asks_person(line) || line.state != ChatState::Asking || self.taken.contains(chat)));
        own.or_else(|| self.store.chats.values().filter(|one| one.parent_chat_id.as_deref() == Some(chat) && one.helper.is_some() && super::list::asks_person(one)).find_map(|one| first(&one.id)))
            .or_else(|| Some((chat.to_string(), self.goals_asking(chat).into_iter().next()?)))
    }
    pub fn open_ask(&self, chat: &str) -> Option<&Ask> {
        self.store.view(chat)?.rows.values().find_map(|item| match &item.body {
            Body::Ask(ask) if ask.state == AskState::Open => Some(&ask.ask),
            _ => None,
        })
    }

    /// Whether a yes counts: not to what stood out of sight. A key brings what is further down until its end was seen, and a press of the mouse is told first how much more there is.
    fn has_read(&mut self, name: &str) -> bool {
        let (now, is_by_key) = (self.now, self.is_by_key);
        let half = self.half(name);
        if half.is_read || (half.is_told && !is_by_key) {
            return true;
        }
        if is_by_key {
            half.top = half.seen;
            return false;
        }
        (half.is_told, half.shown_at) = (true, now);
        let count = half.below;
        self.say(t!("ask.below", count = count), true);
        false
    }

    /// Why the last answer was not taken.
    pub fn ask_trouble(&self, chat: &str, ask: &str) -> Option<String> {
        self.halves.get(&format!("{chat}/{ask}"))?.trouble.clone()
    }
    fn half(&mut self, name: &str) -> &mut Half {
        let now = self.now;
        self.halves.entry(name.into()).or_insert_with(|| Half { shown_at: now, ..Half::default() })
    }

    /// What stands on the card is another now, though the card is the same: a second press of the key that did it was not meant for that.
    fn turns(half: &mut Half, now: i64) {
        (half.chosen, half.shown_at) = (0, now);
    }
    /// The question before it or after it: nothing of that one was seen.
    fn turns_to(half: &mut Half, step: usize, now: i64) {
        (half.step, half.top, half.seen, half.is_read, half.is_told) = (step, 0, 0, false, false);
        Self::turns(half, now);
    }
    /// The same for a key. It comes to a card that has the keys, but may have been pressed before anybody saw it there: as the second Enter in a menu, or in the list.
    fn may_press(&mut self, name: &str) -> bool {
        self.card_seen.as_deref() == Some(name) && self.may_answer(name)
    }

    /// Whether a press may answer now: not while another answer is on its way, not without a line, and not in the first moment.
    fn may_answer(&mut self, name: &str) -> bool {
        let now = self.now;
        let is_soon = now - self.answered_at < GUARD || self.half(name).is_sent || now - self.half(name).shown_at < GUARD;
        !is_soon && self.store.is_on
    }

    pub fn answer(&mut self, chat: &str, ask: &str, answer: Answer) {
        let name = format!("{chat}/{ask}");
        if !self.store.is_on {
            self.half(&name).trouble = Some(t!("ask.away"));
            return;
        }
        if !self.may_answer(&name) {
            return;
        }
        let goal = self.goal_asking(ask);
        let reply = answer.replies.as_ref().and_then(|replies| replies.values().next()).cloned();
        // A goal waits for words, and nothing was written yet: that is no answer that is on its way.
        if goal.is_some() && reply.is_none() {
            return;
        }
        self.answered_at = self.now;
        let half = self.half(&name);
        (half.is_sent, half.trouble) = (true, None);
        let (Some(goal), Some(reply)) = (goal, reply) else {
            self.act(json!({ "type": "answer", "chatId": chat, "askId": ask, "answer": answer }));
            return;
        };
        let text = reply.text.or(reply.options.into_iter().next()).unwrap_or_default();
        self.act(json!({ "type": "goal-answer", "goalId": goal.id, "questionId": goal.question.as_ref().map(|question| &question.id), "text": text }));
    }
    /// The core did not take an answer: the question stands there again, with why.
    pub fn answer_refused(&mut self, chat: &str, ask: &str, error: &Trouble) {
        let agent = self.agent_name(chat);
        let half = self.half(&format!("{chat}/{ask}"));
        half.is_sent = false;
        half.trouble = Some(match error.code.as_str() {
            "ask-gone" => t!("ask.tooLate", agent = agent),
            // Nobody knows whether it arrived, so it is not sent again by itself.
            "away" => t!("ask.away"),
            _ => t!("ask.notTaken", reason = words::said(&error.text)),
        });
    }

    fn agent_head(&self, chat: &str, ask_id: &str, ask: &Ask) -> String {
        let agent = self.agent_name(chat);
        match ask.kind {
            AskKind::Permission => t!(&format!("ask.wants.{}", kind_key(ask.act.kind)), agent = agent, tool = clean::line(&ask.act.name)),
            AskKind::Form => if ask.address.is_some() { t!("ask.page", server = clean::line(&ask.server)) } else { t!("ask.form", server = clean::line(&ask.server)) },
            AskKind::Plan => t!("ask.plan", agent = agent),
            // Not the agent asks, but CinderTrack itself.
            AskKind::Question if ask_id.starts_with("app:credits:") => t!("ask.planOver"),
            AskKind::Question if ask.begins_at.is_some() => t!("ask.beginning", agent = agent),
            _ => t!("ask.question", agent = agent),
        }
    }

    fn card(&mut self, chat: &str, ask_id: &str, ask: &Ask, at: f64, columns: usize) -> Card {
        let name = format!("{chat}/{ask_id}");
        let (gone, wake) = words::gone_for(self.now - at as i64);
        self.wake_in(wake);
        let mut head = vec![span("?", Style::new(Paint::OnFire).on(Paint::Fire).with(BOLD)), span(" ", INK), span(self.agent_head(chat, ask_id, ask), STRONG)];
        let of = ask.helper.clone().or_else(|| if self.chat.as_deref() == Some(chat) { None } else { self.store.chats.get(chat).map(|line| line.helper.as_ref().map_or(line.title.clone(), |helper| helper.name.clone())) });
        let goal = self.goal_asking(ask_id);
        if let Some(goal) = &goal {
            head.push(span(format!("  {}", clean::line(&goal.title)), SOFT));
        } else if let Some(helper) = of {
            head.push(span(format!("  {}", t!("ask.helper", name = clean::line(&helper))), SOFT));
        }
        head.push(span(format!("  {}", t!("ask.waited", time = gone)), FAINT));
        let room = columns.saturating_sub(4);
        let mut card = Card { head, body: vec![], choices: vec![], field: None, buttons: vec![] };
        self.half(&name);
        let half = &self.halves[&name];
        let (chat_id, id) = (chat.to_string(), ask_id.to_string());
        let gives = |answer: Answer| {
            let (chat, id) = (chat_id.clone(), id.clone());
            on(move |app| app.answer(&chat, &id, answer.clone()))
        };
        match ask.kind {
            AskKind::Permission => {
                card.body = what_is_asked(ask, &self.known.home, &self.agent_name(chat), room);
                let words = half.fields.get(ask_id).map(|field| field.text.trim().to_string()).filter(|words| !words.is_empty());
                // What was written goes along with the no, and with no yes.
                let choice = |choice: &Choice| {
                    let (does, allows, name) = (gives(Answer { kind: "choice".into(), choice_id: Some(choice.id.clone()), note: words.clone().filter(|_| !choice.allows && choice.lasts == Lasts::Once), ..Answer::default() }), choice.allows, name.clone());
                    on(move |app| if !allows || app.has_read(&name) { does.go(app) })
                };
                // What the agent puts first is what one stray key takes: for something dangerous that is the no.
                let main = ask.choices.iter().find(|choice| choice.lasts == Lasts::Once);
                let once = |allows: bool| ask.choices.iter().find(|choice| choice.allows == allows && choice.lasts == Lasts::Once);
                let lasting: Vec<&Choice> = ask.choices.iter().filter(|choice| choice.lasts != Lasts::Once).collect();
                let yes = once(true).map(|one| (one, t!(if ask.act.kind == ActKind::Run { "ask.allowRun" } else { "ask.allowOnce" }), "⏎"));
                let no = once(false).map(|one| (one, t!("ask.refuse"), "esc"));
                let mut both: Vec<_> = [yes, no].into_iter().flatten().collect();
                both.sort_by_key(|(one, ..)| main.is_none_or(|main| main.id != one.id));
                card.buttons = both.into_iter().map(|(one, text, key)| Button { text, key, press: choice(one) }).collect();
                if !lasting.is_empty() {
                    let name = name.clone();
                    let shown = half.shows_rules;
                    card.buttons.insert(card.buttons.len().min(1), Button { text: t!("ask.always"), key: "", press: on(move |app| { let now = app.now; let half = app.half(&name); half.shows_rules = !shown; Self::turns(half, now); }) });
                }
                if half.shows_rules {
                    for allows in [true, false] {
                        let some: Vec<_> = lasting.iter().filter(|one| one.allows == allows).collect();
                        if some.is_empty() {
                            continue;
                        }
                        card.choices.push(Row::one(t!(if allows { "ask.alwaysHead" } else { "ask.neverHead" }), SOFT));
                        for one in some {
                            let lasts = t!(&format!("ask.lasts.{}", one.lasts.name()));
                            let left = room.saturating_sub(width(&lasts) + 4);
                            let rule = one.rule.as_deref().map(clean::whole).unwrap_or_default();
                            // One that has no room in its line stands whole among what has to be read: its last words may be those that count.
                            if rule.contains('\n') || width(&rule) > left {
                                card.body.push(Row::default());
                                card.body.extend(hung(vec![span(format!("{lasts}  "), FAINT)], &rule, Style::new(Paint::CodeVal), room));
                            }
                            card.choices.push(Row::new(vec![span("  ", INK), span(lasts, INK), span(format!("  {}", cut(&clean::line(&rule), left)), Style::new(Paint::CodeVal))]).press(choice(one)));
                        }
                    }
                }
                if once(false).is_some() {
                    card.field = Some((ask_id.into(), t!("ask.instead", agent = self.agent_name(chat))));
                }
                // The card shows the first lines of a long change; all of it is a page of its own.
                let is_long = |file: &FileChange| file.diff.as_ref().is_some_and(|diff| diff.lines().count() > MOST);
                if ask.act.kind == ActKind::Change && ask.act.files.iter().any(is_long) {
                    let title = self.agent_head(chat, ask_id, ask);
                    let all = ask.act.files.iter().map(|file| format!("{}\n{}", file.path, file.diff.as_deref().unwrap_or_default())).collect::<Vec<_>>().join("\n\n");
                    card.buttons.push(Button { text: t!("chat.more"), key: "", press: on(move |app| app.open_text(&title, &clean::whole(&all), "")) });
                }
            }
            AskKind::Question => {
                let count = ask.questions.len();
                let step = half.step.min(count.saturating_sub(1));
                let Some(question) = ask.questions.get(step) else {
                    card.buttons.push(Button { text: t!("ask.skip"), key: "", press: gives(replies(ask, half)) });
                    return card;
                };
                if count > 1 {
                    let label = question.label.as_ref().map(|label| format!("  {}", clean::line(label))).unwrap_or_default();
                    card.body.push(Row::one(format!("{}{label}", t!("ask.step", step = step + 1, count = count)), FAINT));
                }
                match goal.as_ref().and_then(|goal| Some((&goal.adapter, goal.question.as_ref()?))) {
                    Some((adapter, question)) => card.body.extend(super::goals::question_rows(adapter, question, room)),
                    None => card.body.extend(markdown::rows(&question.text, room)),
                }
                self.pictures_of(ask, question, &mut card.body);
                if let Some(at) = ask.begins_at {
                    let left = at as i64 - self.now;
                    if left > 0 {
                        self.wake = Some(self.wake.map_or(at as i64, |wake| wake.min(at as i64)));
                    }
                    card.body.extend(lines(&if left > 0 { t!("ask.beginsAt", time = words::moment(at as i64, self.now)) } else { t!("ask.hasBegun") }, FAINT, room));
                }
                let chosen = half.options.get(&question.id).cloned().unwrap_or_else(|| suggested(question));
                for (index, option) in question.options.iter().enumerate() {
                    let is_on = chosen.contains(&option.id);
                    let mark = if question.many { if is_on { "✓ " } else { "◌ " } } else { "" };
                    let number = format!("{} ", index + 1);
                    // A command stands letter for letter among what has to be read; below it is only the line that is ticked.
                    let label = if question.commands {
                        card.body.extend(hung(vec![span(number.clone(), FAINT)], &clean::whole(&option.label), Style::new(Paint::CodeVal), room));
                        cut(&clean::whole_line(&option.label), room.saturating_sub(width(&number) + width(mark)))
                    } else {
                        clean::line(&option.label)
                    };
                    let mut row = hung(vec![span(number, FAINT), span(mark, if is_on { PLUS } else { FAINT })], &label, if is_on { STRONG } else { INK }, room);
                    if let Some(note) = &option.note {
                        row.extend(lines(&clean::text(note), SOFT, room.saturating_sub(4)).into_iter().map(|row| row.indent(2 + width(mark))));
                    }
                    let (chat, ask_id, question_id, option_id) = (chat.to_string(), ask_id.to_string(), question.id.clone(), option.id.clone());
                    // A goal may ask for a yes to a command, so that has to be read like any other.
                    let must_read = goal.is_some().then(|| name.clone());
                    let press = on(move |app| if must_read.as_ref().is_none_or(|name| app.has_read(name)) { app.pick(&chat, &ask_id, &question_id, &option_id) });
                    card.choices.extend(row.into_iter().enumerate().map(|(at, row)| if at == 0 { row.press(press.clone()) } else { Row { press: None, ..row } }));
                }
                if question.secret {
                    card.body.push(Row::one(t!("ask.secretNote"), FAINT));
                }
                if question.free || question.options.is_empty() {
                    card.field = Some((question.id.clone(), if question.options.is_empty() { String::new() } else { t!("ask.otherAnswer") }));
                }
                let is_last = step + 1 == count;
                if question.many || count > 1 || question.options.is_empty() || half.fields.get(&question.id).is_some_and(|field| !field.is_empty()) {
                    let (chat, ask_id) = (chat.to_string(), ask_id.to_string());
                    // A yes to commands counts once all of them were seen.
                    let must_read = (question.commands && !chosen.is_empty()).then(|| name.clone());
                    card.buttons.push(Button { text: t!(if is_last { "ask.send" } else { "ask.next" }), key: "", press: on(move |app| if must_read.as_ref().is_none_or(|name| app.has_read(name)) { app.next_step(&chat, &ask_id) }) });
                }
                if step > 0 {
                    let name = name.clone();
                    card.buttons.push(Button { text: t!("ask.before"), key: "", press: on(move |app| { let now = app.now; let half = app.half(&name); Self::turns_to(half, half.step.saturating_sub(1), now); }) });
                }
                if goal.is_none() && ask.from.as_deref() != Some("app") {
                    card.buttons.push(Button { text: t!("ask.skip"), key: "", press: gives(Answer { kind: "replies".into(), replies: Some(BTreeMap::new()), ..Answer::default() }) });
                }
            }
            AskKind::Plan => {
                card.body = markdown::rows(&ask.text, room);
                self.pictures_of(ask, &Question::default(), &mut card.body);
                card.field = Some((ask_id.into(), t!("ask.changeWhat")));
                let note = half.fields.get(ask_id).map(|field| field.text.trim().to_string()).filter(|note| !note.is_empty());
                let plan = |agreed: bool, note: Option<String>| gives(Answer { kind: "plan".into(), agreed: Some(agreed), note, ..Answer::default() });
                let back = match note {
                    Some(note) => plan(false, Some(note)),
                    // Without a word the agent would not know what to change: the field is what comes next.
                    None => {
                        let name = name.clone();
                        on(move |app| app.half(&name).chosen = 2)
                    }
                };
                card.buttons = vec![Button { text: t!("ask.accept"), key: "", press: plan(true, None) }, Button { text: t!("ask.sendBack"), key: "", press: back }];
            }
            _ => {
                card.body = lines(&clean::text(&ask.text), INK, room);
                if let Some(address) = &ask.address {
                    match clean::address(address) {
                        Some(address) => {
                            card.body.extend(talk::link_lines(&address, room.saturating_sub(2)));
                            card.buttons.push(Button { text: t!("ask.pageDone"), key: "", press: gives(Answer { kind: "form".into(), sent: Some(true), ..Answer::default() }) });
                        }
                        None => card.body.push(Row::one(t!("ask.badAddress"), MINUS)),
                    }
                } else {
                    let (chat, ask_id, schema) = (chat.to_string(), ask_id.to_string(), ask.schema.clone());
                    card.buttons.push(Button { text: t!("tui.fillIn"), key: "", press: on(move |app| app.open_form(&chat, &ask_id, &schema)) });
                }
                card.buttons.push(Button { text: t!("ask.skip"), key: "", press: gives(Answer { kind: "form".into(), sent: Some(false), ..Answer::default() }) });
            }
        }
        card
    }

    /// Pictures one has to have seen: a line for each, which opens it. The choices stand under them.
    fn pictures_of(&self, ask: &Ask, question: &Question, body: &mut Vec<Row>) {
        let of_options = question.options.iter().filter_map(|option| Some((option.picture.as_ref()?, Some(clean::line(&option.label)))));
        let all: Vec<_> = ask.pictures.iter().map(|picture| (picture, picture.caption.as_ref().map(|caption| clean::line(caption)))).chain(of_options).collect();
        if all.is_empty() {
            return;
        }
        body.push(Row::default());
        for (picture, caption) in all {
            let is_there = picture.mime.starts_with("image/") && picture.bytes > 0.0;
            let name = clean::line(if picture.name.is_empty() { &picture.path } else { &picture.name });
            if !is_there {
                body.push(Row::one(t!("ask.pictureMissing", path = name), MINUS));
                continue;
            }
            let (path, title) = (picture.path.clone(), name.clone());
            body.push(Row::new(vec![span("▫ ", SOFT), span(caption.unwrap_or(name), INK), span(format!("  {}", t!("list.finder.open")), FAINT)]).press(on(move |app| app.open_attached(&path, &title, true))));
        }
    }

    fn pick(&mut self, chat: &str, ask: &str, question: &str, option: &str) {
        let Some(body) = self.ask_body(chat, ask) else { return };
        let Some(asked) = body.ask.questions.iter().find(|one| one.id == question).cloned() else { return };
        let is_only = body.ask.questions.len() == 1;
        let half = self.half(&format!("{chat}/{ask}"));
        let mine = half.options.entry(question.into()).or_insert_with(|| suggested(&asked));
        if asked.many {
            match mine.iter().position(|one| one == option) {
                Some(at) => _ = mine.remove(at),
                None => mine.push(option.into()),
            }
            return;
        }
        *mine = vec![option.into()];
        // One choice takes the place of own words: both together would say two things.
        if let Some(field) = half.fields.get_mut(question) {
            field.set("");
        }
        if is_only || half.step + 1 < body.ask.questions.len() {
            self.next_step(chat, ask);
        }
    }
    fn next_step(&mut self, chat: &str, ask: &str) {
        let Some(body) = self.ask_body(chat, ask) else { return };
        let now = self.now;
        let half = self.half(&format!("{chat}/{ask}"));
        if half.step + 1 < body.ask.questions.len() {
            return Self::turns_to(half, half.step + 1, now);
        }
        half.chosen = 0;
        let answer = replies(&body.ask, half);
        self.answer(chat, ask, answer);
    }
    pub fn ask_body(&self, chat: &str, ask: &str) -> Option<AskBody> {
        if self.goal_asking(ask).is_some() {
            return self.goals_asking(chat).into_iter().find(|item| item.id == ask).and_then(|item| if let Body::Ask(body) = &item.body { Some(AskBody::clone(body)) } else { None });
        }
        self.store.view(chat)?.rows.values().find_map(|item| match &item.body {
            Body::Ask(body) if body.ask_id == ask => Some(AskBody::clone(body)),
            _ => None,
        })
    }

    /// Draws the card at the foot of the area and gives back how many lines it took.
    pub fn draw_ask(&mut self, canvas: &mut Canvas, area: Rect, chat: &str, item: &Item) -> u16 {
        let Body::Ask(body) = &item.body else { return 0 };
        let name = format!("{chat}/{}", body.ask_id);
        let columns = usize::from(area.w);
        let card = self.card(chat, &body.ask_id, &body.ask, item.at, columns);
        let is_focused = self.focus == Focus::Box;
        let now = self.now;
        let seen = (is_focused && self.over.is_empty()).then(|| name.clone());
        let half = self.halves.get_mut(&name).unwrap();
        if seen.is_some() && seen != self.card_seen {
            half.shown_at = now;
        }
        self.card_seen = seen;
        let has_field = card.field.is_some();
        let trouble = half.trouble.clone().or_else(|| (!self.store.is_on).then(|| if matches!(self.line, super::LineIs::Ended { .. }) { self.line_words() } else { t!("ask.away") }));
        let trouble = trouble.map(|text| lines(&text, MINUS, columns.saturating_sub(4))).unwrap_or_default();
        // Each button whole, in as many lines as they need: a no that nobody sees is none.
        let mut places: Vec<(u16, u16)> = Vec::new();
        let (mut x, mut line) = (0, 0);
        for button in &card.buttons {
            let wide = width(&button.text) as u16 + 2;
            if x > 0 && x + wide > area.w.saturating_sub(4) {
                (x, line) = (0, line + 1);
            }
            places.push((x, line));
            x += wide + 4 + if button.key.is_empty() { 0 } else { width(button.key) as u16 };
        }
        let button_lines = usize::from(places.last().map_or(0, |(_, line)| *line));
        // The edge, the head, a line, the choices, the field, the buttons, a line under them.
        let fixed = 3 + if card.choices.is_empty() { 0 } else { card.choices.len() + 1 } + if has_field { 1 } else { 0 } + 2 + button_lines + trouble.len();
        let most = usize::from(area.h).max(8);
        let shown = card.body.len().min(most.saturating_sub(fixed).max(2));
        let height = (fixed + shown).min(usize::from(area.h)) as u16;
        let at = Rect::new(area.x, area.foot() - height, area.w, height);
        canvas.fill(at, Style::default().on(Paint::Ground));
        self.draw_fuse(canvas, Rect::new(at.x, at.y, at.w, 1), chat);
        let end = at.end() - 1;
        let mut y = at.y + 1;
        draw(canvas, at.x + 1, y, end, &card.head);
        y += 2;
        let half = self.halves.get_mut(&name).unwrap();
        half.top = half.top.min(card.body.len() - shown);
        // The last line but for the end says how much more there is.
        let is_cut = half.top + shown < card.body.len();
        (half.below, half.page) = (card.body.len() - half.top - shown + usize::from(is_cut), shown);
        // In another width the lines are others; what was read stays read.
        if half.columns != columns {
            (half.columns, half.seen) = (columns, if half.is_read { card.body.len() } else { 0 });
        }
        if half.top <= half.seen {
            half.seen = half.seen.max(half.top + shown - usize::from(is_cut));
        }
        let was_read = std::mem::replace(&mut half.is_read, half.seen >= card.body.len());
        if half.is_read && !was_read && half.top > 0 {
            half.shown_at = now;
        }
        let top = half.top;
        let field_step = half.chosen;
        for (index, row) in card.body.iter().enumerate().skip(top).take(shown) {
            if index + 1 == top + shown && index + 1 < card.body.len() {
                canvas.put(at.x + 3, y, end, &format!("{}  ^↓", t!("ask.below", count = card.body.len() - index)), FAINT);
            } else {
                row.draw(canvas, at.x + 3, y, end);
                if let Some(press) = &row.press {
                    self.hits.push((Rect::new(at.x, y, at.w, 1), press.clone()));
                }
            }
            y += 1;
        }
        y += 1;
        let mut place = 0;
        if !card.choices.is_empty() {
            for row in &card.choices {
                if y >= at.foot() {
                    break;
                }
                row.draw(canvas, at.x + 3, y, end);
                if let Some(press) = &row.press {
                    if is_focused && field_step == place {
                        canvas.ground(Rect::new(at.x + 2, y, at.w.saturating_sub(3), 1), Paint::Lift);
                    }
                    self.hits.push((Rect::new(at.x, y, at.w, 1), press.clone()));
                    place += 1;
                }
                y += 1;
            }
            y += 1;
        }
        // The first of them is the only filled one.
        let options = place;
        let first = y;
        let has_colour = self.look.depth != Depth::Plain;
        let has_grounds = has_colour && self.look.depth != Depth::Sixteen;
        for (index, button) in card.buttons.iter().enumerate() {
            let is_chosen = is_focused && (field_step == options + index);
            // Without colours what is turned round is what has the keys, and nothing else.
            let is_main = index == 0 && (has_colour || is_chosen || !is_focused);
            let text = if is_main || is_chosen || has_grounds { format!(" {} ", button.text) } else { format!("[{}]", button.text) };
            // One is filled. Another one that has the keys is turned round, for two filled ones would say two things.
            let style = match (is_main, is_chosen) {
                (true, _) => Style::new(Paint::OnFire).on(Paint::Fire).with(BOLD),
                (_, true) => Style::new(Paint::Ground).on(Paint::Ink),
                _ if has_grounds => INK.on(Paint::Lift),
                _ => INK,
            };
            let from = at.x + 3 + places[index].0;
            y = first + places[index].1;
            if y >= at.foot() {
                break;
            }
            let mut x = canvas.put(from, y, end, &text, style);
            // Enter is for the first one, whichever that is, and Esc is always the no.
            let key = if is_chosen { "⏎" } else if button.key == "⏎" { "" } else { button.key };
            if !key.is_empty() && x + 1 + (width(key) as u16) <= end {
                x = canvas.put(x + 1, y, end, key, FAINT);
            }
            self.hits.push((Rect::new(from, y, x - from, 1), button.press.clone()));
        }
        y += 1;
        if let Some((id, hint)) = &card.field && y < at.foot() {
            let is_secret = body.ask.questions.iter().any(|question| question.id == *id && question.secret);
            let has_caret = is_focused && field_step == options + card.buttons.len();
            let half = self.halves.get_mut(&name).unwrap();
            let field = half.fields.entry(id.clone()).or_default();
            field.is_secret = is_secret;
            canvas.put(at.x + 1, y, end, "›", if has_caret { INK } else { FAINT });
            field.draw(canvas, Rect::new(at.x + 3, y, at.w.saturating_sub(4), 1), hint, has_caret);
            let (name, step) = (name.clone(), options + card.buttons.len());
            self.hits.push((Rect::new(at.x, y, at.w, 1), on(move |app| { app.focus = Focus::Box; app.half(&name).chosen = step; })));
            y += 1;
        }
        for row in trouble {
            if y < at.foot() {
                row.draw(canvas, at.x + 3, y, end);
                y += 1;
            }
        }
        height
    }

    /// The keys of the card. False: they are for somebody else.
    pub fn press_ask(&mut self, chat: &str, item: &Item, key: Key) -> bool {
        let Body::Ask(body) = &item.body else { return false };
        let name = format!("{chat}/{}", body.ask_id);
        let card = self.card(chat, &body.ask_id, &body.ask, item.at, 100);
        let presses: Vec<Press> = card.choices.iter().filter_map(|row| row.press.clone()).chain(card.buttons.iter().map(|button| button.press.clone())).collect();
        let places = presses.len() + usize::from(card.field.is_some());
        let options = card.choices.iter().filter(|row| row.press.is_some()).count();
        let is_permission = body.ask.kind == AskKind::Permission;
        let half = self.half(&name);
        let in_field = card.field.is_some() && half.chosen >= presses.len();
        // Never further than what is shown at once: a line that was jumped over was not read.
        let page = half.page.saturating_sub(2).clamp(1, 8) as isize;
        match key.code {
            Code::Up | Code::Down if key.ctrl => half.top = half.top.saturating_add_signed(if key.code == Code::Up { -page.min(3) } else { page.min(3) }),
            Code::PageUp | Code::PageDown if card.body.len() > half.page => half.top = half.top.saturating_add_signed(if key.code == Code::PageUp { -page } else { page }),
            Code::Down | Code::Tab if !(key.shift && key.code == Code::Tab) => half.chosen = (half.chosen + 1) % places.max(1),
            Code::Up | Code::Tab => half.chosen = (half.chosen + places.max(1) - 1) % places.max(1),
            Code::Left | Code::Right if !in_field => half.chosen = half.chosen.saturating_add_signed(if key.code == Code::Left { -1 } else { 1 }).min(places - 1),
            Code::Enter if in_field => self.send_field(chat, body, &card),
            Code::Enter => {
                let chosen = half.chosen;
                if self.may_press(&name) && let Some(press) = presses.get(chosen) {
                    press.go(self);
                }
            }
            Code::Esc if in_field => half.chosen = 0,
            Code::Esc if half.shows_rules => half.shows_rules = false,
            Code::Esc if is_permission => {
                // Also when the no is the first of them.
                if self.may_press(&name) && let Some(button) = card.buttons.iter().find(|button| button.key == "esc") {
                    button.press.go(self);
                }
            }
            // The chat of a goal is at rest, and one may want to say something else.
            Code::Esc if self.goal_asking(&body.ask_id).is_some() => _ = self.behind.insert(item.id.clone()),
            Code::Esc => return false,
            _ if in_field => {
                let id = card.field.unwrap().0;
                let many = body.ask.questions.iter().any(|question| question.id == id && question.many);
                let half = self.half(&name);
                let did = half.fields.entry(id.clone()).or_default().press(key);
                if did && !many && half.fields[&id].text.trim() != "" {
                    // Nor what is suggested.
                    half.options.insert(id, vec![]);
                }
                return did;
            }
            Code::Char(_) => {
                let Some(sign) = key.command() else { return false };
                let number = sign.to_digit(10).filter(|_| body.ask.kind == AskKind::Question).and_then(|number| presses.get((number as usize).checked_sub(1)?).filter(|_| number as usize <= options).cloned());
                if let Some(press) = number {
                    if self.may_press(&name) {
                        press.go(self);
                    }
                } else if card.field.is_some() && sign.is_alphanumeric() {
                    // Whoever simply begins to write means the field, and no letter ever is a yes. The first one is not lost.
                    self.half(&name).chosen = presses.len();
                    return self.press_ask(chat, item, key);
                }
            }
            _ => return false,
        }
        true
    }

    fn send_field(&mut self, chat: &str, body: &AskBody, card: &Card) {
        let name = format!("{chat}/{}", body.ask_id);
        let Some((id, _)) = &card.field else { return };
        let text = self.half(&name).fields.get(id).map(|field| field.text.trim().to_string()).unwrap_or_default();
        if text.is_empty() || !self.may_press(&name) {
            return;
        }
        match body.ask.kind {
            AskKind::Permission => {
                let Some(no) = body.ask.choices.iter().find(|choice| !choice.allows && choice.lasts == Lasts::Once) else { return };
                self.answer(chat, &body.ask_id, Answer { kind: "choice".into(), choice_id: Some(no.id.clone()), note: Some(text), ..Answer::default() });
            }
            AskKind::Plan => self.answer(chat, &body.ask_id, Answer { kind: "plan".into(), agreed: Some(false), note: Some(text), ..Answer::default() }),
            _ => self.next_step(chat, &body.ask_id),
        }
    }

    /// Pasted words go into the field of the card, whichever button has the keys, and answer nothing.
    pub fn paste_ask(&mut self, chat: &str, item: &Item, text: &str) {
        let Body::Ask(body) = &item.body else { return };
        let card = self.card(chat, &body.ask_id, &body.ask, item.at, 100);
        let Some((id, _)) = card.field else { return };
        let half = self.half(&format!("{chat}/{}", body.ask_id));
        half.chosen = card.choices.iter().filter(|row| row.press.is_some()).count() + card.buttons.len();
        half.fields.entry(id).or_default().insert(&clean::line(text));
    }

    /// What was written into a question that was closed from elsewhere goes into the message box.
    pub fn settle_halves(&mut self) {
        let over: Vec<String> = self.halves.keys().filter(|name| name.split_once('/').is_some_and(|(chat, ask)| self.ask_body(chat, ask).map_or(ask.starts_with(super::goals::OF_GOAL), |body| body.state != AskState::Open))).cloned().collect();
        for name in over {
            let half = self.halves.remove(&name).unwrap();
            let chat = name.split('/').next().unwrap_or_default().to_string();
            let words: Vec<String> = half.fields.into_values().filter(|field| !field.is_secret && !field.is_empty()).map(|field| field.text).collect();
            if !half.is_sent && !words.is_empty() {
                self.put_behind(&chat, &words.join("\n"));
            }
        }
    }
}

fn replies(ask: &Ask, half: &Half) -> Answer {
    let mut all = BTreeMap::new();
    for question in &ask.questions {
        let options = half.options.get(&question.id).cloned().unwrap_or_else(|| suggested(question));
        let text = half.fields.get(&question.id).map(|field| field.text.trim().to_string()).filter(|text| !text.is_empty());
        if !options.is_empty() || text.is_some() {
            all.insert(question.id.clone(), Reply { options, text });
        }
    }
    Answer { kind: "replies".into(), replies: Some(all), ..Answer::default() }
}

/// Everything the agent sent, whole: what is shown above is not said twice, and nothing else is left out.
fn what_is_asked(ask: &Ask, home: &str, agent: &str, room: usize) -> Vec<Row> {
    let act = &ask.act;
    let mut rows = Vec::new();
    let what = about(act);
    match act.kind {
        ActKind::Change => {
            for file in &act.files {
                let name = file.from.as_ref().map_or(file.path.clone(), |from| format!("{from} → {}", file.path));
                // Whole, in as many lines as it takes: of a file that goes away it is all there is.
                let mut name = lines(&clean::whole_line(&name), INK, room.saturating_sub(24).max(16));
                if let Some(last) = name.last_mut() {
                    last.spans.push(span(format!("  {}", t!(&format!("ask.changes.{}", file.how.name()))), FAINT));
                    last.end = talk::counts(file.added.zip(file.removed));
                }
                rows.extend(name);
                if let Some(diff) = &file.diff {
                    rows.extend(talk::difference(diff, &file.path, room, MOST));
                }
            }
        }
        ActKind::Run => {
            for line in crate::code::colour(&clean::whole(&what), "sh") {
                rows.extend(crate::text::wrap(&line, room).into_iter().map(Row::new));
            }
        }
        _ => rows.extend(lines(&clean::whole(&what), INK, room)),
    }
    let folder = if act.kind == ActKind::Run { act.folder.as_ref() } else if act.kind == ActKind::Search { act.r#where.as_ref() } else { None };
    if let Some(folder) = folder {
        let short = folder.strip_prefix(home).filter(|rest| !home.is_empty() && (rest.is_empty() || rest.starts_with('/'))).map_or(folder.clone(), |rest| format!("~{rest}"));
        rows.extend(hung(vec![span(format!("{}  ", t!("ask.folder")), FAINT)], &clean::whole_line(&short), SOFT, room));
    }
    if let Some(reason) = &ask.reason {
        rows.extend(hung(vec![span(format!("{}  ", t!("ask.says", agent = agent)), FAINT)], &format!("“{}”", clean::line(reason)), SOFT, room));
    }
    let input = act.input.to_string();
    let is_said = |value: &str| value.is_empty() || value == what || Some(value) == folder.map(String::as_str) || Some(value) == ask.reason.as_deref() || value == input || act.files.iter().any(|file| file.path == value);
    for field in ask.fields.iter().filter(|field| !is_said(&field.value)) {
        rows.extend(hung(vec![span(format!("{}  ", match field.name.as_str() { "decisionReason" => t!("ask.why"), "blockedPath" => t!("ask.blocked"), name => clean::line(name) }), FAINT)], &clean::whole(&field.value), SOFT, room));
    }
    rows
}
