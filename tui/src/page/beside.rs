//! A side question: a branch of the chat answers it, may only read where its agent can be held to that, and is out of the list again once it has answered.
//! And what was allowed for good, to be taken back.

use super::{App, lacks::machine_in, menu::{Menu, item}, on, panel::{Page, Sheet}, settings::{Machine, Machines}};
use crate::{
    clean,
    door::{id_beside, new_id, quoted},
    look::{BOLD, FAINT, INK, MINUS, SOFT},
    markdown,
    shapes::*,
    t,
    text::{Row, cut, lines, span},
    words,
};
use serde::Deserialize;
use serde_json::json;

#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default, rename_all = "camelCase")]
struct Rule {
    chat_id: Id,
    ask_id: Id,
    project_id: Id,
    allows: bool,
    lasts: String,
    rule: String,
    at: f64,
    can_undo: bool,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
struct Rules {
    rules: Vec<Rule>,
    own: Vec<OwnRule>,
}
/// One the person wrote by hand: it holds for every agent.
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default, rename_all = "camelCase")]
struct OwnRule {
    project_id: Option<Id>,
    text: String,
    how: String,
}

impl App {
    pub fn ask_beside(&mut self) {
        let Some(line) = self.chat.as_ref().and_then(|chat| self.store.chats.get(chat)).cloned() else { return };
        let has = |one: Permission| self.agent().is_some_and(|agent| agent.abilities.permissions.contains(&one));
        // Behind a fence it may only read there, and any other mode would lead out.
        let is_fenced = line.options.permission == Permission::Fenced;
        // Beside a turn that runs nothing may be changed unasked. The core says so too.
        if matches!(line.state, ChatState::Working | ChatState::Asking) && !is_fenced && ![Permission::Read, Permission::Ask, Permission::Plan].into_iter().any(has) {
            return self.say(t!("chat.aside.busy"), false);
        }
        let may_read = has(Permission::Read);
        let note = lines(&t!(if may_read { "chat.aside.note" } else { "chat.aside.noteMay" }), SOFT, 64);
        let from = line.id.clone();
        self.open_menu(Menu { text: note, tall: 4, ..Menu::prompt(t!("chat.aside.name"), "", t!("chat.aside.field"), move |app, question| {
            let (question, chat, from) = (question.trim().to_string(), id_beside(&from, &new_id()), from.clone());
            // One after the other: each needs what the one before has made.
            app.act_then(json!({ "type": "branch", "chatId": from, "itemId": null, "newChatId": chat, "beside": true }), on(move |app| {
                let title = t!("chat.aside.title", question = question.chars().take(80).collect::<String>());
                app.act(json!({ "type": "name", "chatId": chat, "title": title }));
                let send = { let (chat, question) = (chat.clone(), question.clone()); on(move |app: &mut App| app.send_beside(&chat, &[], &question)) };
                if may_read && !is_fenced { app.act_then(json!({ "type": "change", "chatId": chat, "options": { "permission": "read" } }), send) } else { send.go(app) }
            }));
        }) });
    }
    /// `asked`: what was asked there before, each by the id of its message.
    pub(super) fn send_beside(&mut self, chat: &str, asked: &[(Id, String)], question: &str) {
        let message = Outgoing { id: new_id(), text: question.into(), ..Outgoing::default() };
        let asked = [asked, &[(message.id.clone(), question.to_string())]].concat();
        self.act(json!({ "type": "send", "chatId": chat, "message": message, "beside": true }));
        let now = self.now;
        self.store.watch(chat, now);
        self.beside_over.remove(chat);
        if asked.len() > 1 {
            self.close_page();
        }
        self.open_page(Page::Beside { chat: chat.into(), asked });
    }
    pub fn beside_sheet(&mut self, chat: &str, asked: &[(Id, String)], columns: usize) -> Sheet {
        let mut sheet = Sheet::new(t!("chat.aside.name"));
        let wide = columns.min(markdown::MEASURE);
        let agent = self.agent_name(chat);
        let line = self.store.chats.get(chat).cloned();
        let state = line.as_ref().map_or(ChatState::Working, |line| line.state);
        let is_at_rest = !matches!(state, ChatState::Working | ChatState::Asking);
        // Behind a Stop, for the plan, or because its agent could not begin: it is asked still, and goes on as in any chat.
        let held = line.clone().filter(|line| is_at_rest && (line.goes_on_at.is_some() || (line.queue_held && !line.queue.is_empty())));
        let is_beside = line.as_ref().is_some_and(|line| line.is_beside);
        let mut is_over = false;
        let mut all = String::new();
        for (at, (message, question)) in asked.iter().enumerate() {
            sheet.rows.extend(lines(&clean::text(question), INK.with(BOLD), wide).into_iter().map(|row| row.indent(2)));
            sheet.rows.push(Row::default());
            let (is_there, text, why) = self.answer_beside(chat, message, asked.get(at + 1).map(|(next, _)| next));
            is_over = is_there && is_at_rest && held.is_none();
            if !text.is_empty() {
                sheet.rows.extend(markdown::rows(&text, wide).into_iter().map(|row| row.indent(2)));
            } else if is_over {
                sheet.rows.extend(lines(&why.unwrap_or_else(|| t!("chat.aside.nothing")), SOFT, wide).into_iter().map(|row| row.indent(2)));
            }
            sheet.rows.push(Row::default());
            let both = [question.trim(), &text].into_iter().filter(|part| !part.is_empty()).collect::<Vec<_>>().join("\n\n");
            all += &(both.lines().map(|line| format!("> {line}").trim_end().to_string()).collect::<Vec<_>>().join("\n") + "\n\n");
        }
        if let Some(line) = &held {
            let text = line.goes_on_at.map_or_else(|| t!("box.held"), |at| t!("box.limitGoesOn", agent = agent, time = words::moment(at as i64, self.now)));
            sheet.rows.extend(lines(&text, SOFT, wide).into_iter().map(|row| row.indent(2)));
            sheet.rows.push(Row::default());
            if line.goes_on_at.is_none() {
                let own = chat.to_string();
                sheet.rows.push(Row::one(t!("box.goOn"), INK).indent(2).press(on(move |app| _ = app.act(json!({ "type": "queue-go-on", "chatId": own })))));
            }
        } else if !is_over {
            sheet.rows.push(Row::one(if state == ChatState::Asking { t!("chat.aside.waits", agent = agent) } else { t!("chat.aside.works", agent = agent) }, FAINT).indent(2));
            sheet.rows.push(Row::default());
        } else if is_beside && line.is_some_and(|line| line.archived_at.is_none()) && self.beside_over.insert(chat.into()) {
            // It has answered: out of the list, where it was only while it worked.
            self.act(json!({ "type": "seen", "chatId": chat }));
            self.act(json!({ "type": "archive", "chatId": chat, "archived": true }));
        }
        // Somebody who goes on in it as in any chat has made it one.
        if is_over && is_beside {
            let (own, asked) = (chat.to_string(), asked.to_vec());
            sheet.rows.push(Row::one(t!("chat.aside.more"), INK).indent(2).press(on(move |app| {
                let (own, asked) = (own.clone(), asked.clone());
                app.open_menu(Menu { tall: 4, ..Menu::prompt(t!("chat.aside.name"), "", t!("chat.aside.more"), move |app, question| app.send_beside(&own, &asked, question.trim())) });
            })));
        }
        if is_over {
            sheet.rows.push(Row::one(t!("chat.aside.take"), INK).indent(2).press(on(move |app| {
                let name = app.box_name();
                app.put_behind(&name, &all);
                app.close_page();
            })));
        }
        let own = chat.to_string();
        sheet.rows.push(Row::one(t!("chat.aside.keep"), INK).indent(2).press(on(move |app| {
            app.act(json!({ "type": "archive", "chatId": own, "archived": false }));
            app.go_to_chat(&own, None);
        })));
        if is_beside && (is_over || held.is_some()) {
            let own = chat.to_string();
            sheet.rows.push(Row::one(t!("chat.aside.drop"), INK).indent(2).press(on(move |app| {
                let gone = own.clone();
                app.act_then(json!({ "type": "archive", "chatId": own, "archived": true }), on(move |app| _ = app.act(json!({ "type": "delete", "chatId": gone }))));
                app.close_page();
            })));
        }
        sheet
    }
    /// Whether the agent has read this question, all it said until the next one, for after the limit of a plan it goes on in a turn of its own, and what went wrong.
    fn answer_beside(&self, chat: &str, message: &str, next: Option<&Id>) -> (bool, String, Option<String>) {
        let Some(view) = self.store.view(chat) else { return (false, String::new(), None) };
        let is = |row: &crate::shapes::Item, id: &str| matches!(&row.body, Body::Words(body) if body.message_id.as_deref() == Some(id));
        let mut rows = view.rows.values().skip_while(|row| !is(row, message)).peekable();
        let turn = rows.peek().and_then(|row| row.turn.clone());
        let why = view.rows.values().find_map(|row| if let Body::Turn(body) = &row.body { (Some(&row.id) == turn.as_ref()).then(|| body.error.as_ref().map(|error| clean::text(&error.text)))? } else { None });
        let said = rows.take_while(|row| next.is_none_or(|next| !is(row, next))).filter(|row| row.parent.is_none());
        (turn.is_some(), said.filter_map(|row| if let Body::Words(body) = &row.body { (body.who == Who::Agent).then(|| body.text.trim().to_string()) } else { None }).collect::<Vec<_>>().join("\n\n"), why)
    }

    pub fn rules_sheet(&mut self, agent: &str, columns: usize) -> Sheet {
        let mut sheet = Sheet::new(t!("settings.agent.rules"));
        sheet.beside = vec![span(self.known.label(agent), SOFT)];
        let all = match self.read::<Rules>(&format!("/api/rules?agent={}", quoted(agent))) {
            Ok(Some(all)) => all,
            Ok(None) => return Sheet { rows: vec![Row::one(t!("settings.loading"), FAINT).indent(2)], ..sheet },
            Err(why) => return Sheet { rows: lines(&why, MINUS, columns), ..sheet },
        };
        for one in &all.rules {
            let project = self.store.project(&one.project_id).map(|project| clean::line(&project.name)).unwrap_or_default();
            let facts = words::facts([if one.allows { String::new() } else { t!("settings.agent.ruleRefused") }, if one.lasts == "project" { t!("settings.agent.ruleProject", project = project) } else { t!("ask.lasts.always") }, words::moment(one.at as i64, self.now)].into_iter().filter(|text| !text.is_empty()));
            let row = Row::new(vec![span(cut(&clean::line(&one.rule), columns.saturating_sub(crate::screen::width(&facts) + 4).max(16)), INK)]).end(vec![span(facts, FAINT)]).indent(2);
            let action = json!({ "type": "rule-undo", "chatId": one.chat_id, "askId": one.ask_id });
            sheet.rows.push(if one.can_undo { row.press(on(move |app| app.open_menu(Menu::new("", vec![item(t!("ask.undoRule"), { let action = action.clone(); move |app| app.act_then(action.clone(), on(|app| app.is_other("/api/rules"))) })])))) } else { row });
        }
        if !all.own.is_empty() {
            if !sheet.rows.is_empty() {
                sheet.rows.push(Row::default());
            }
            sheet.rows.push(Row::one(t!("settings.rules.yours"), SOFT.with(BOLD)).indent(2));
            for one in &all.own {
                let place = one.project_id.as_ref().and_then(|id| self.store.project(id)).map(|project| t!("settings.agent.ruleProject", project = clean::line(&project.name)));
                let facts = words::facts([Some(t!(&format!("settings.rules.is.{}", clean::line(&one.how)))), place].into_iter().flatten());
                sheet.rows.push(Row::new(vec![span(cut(&clean::line(&one.text), columns.saturating_sub(crate::screen::width(&facts) + 4).max(16)), INK)]).end(vec![span(facts, FAINT)]).indent(2));
            }
        }
        if all.rules.is_empty() && all.own.is_empty() {
            sheet.rows.push(Row::one(t!("tui.noRules"), SOFT).indent(2));
        } else if !all.rules.is_empty() && all.rules.iter().all(|one| !one.can_undo) {
            sheet.rows.push(Row::default());
            sheet.rows.extend(lines(&t!("settings.agent.rulesTheirs", agent = self.known.label(agent)), SOFT, columns).into_iter().map(|row| row.indent(2)));
        }
        sheet
    }
}
impl App {
    /// The other computer something with this id is on; nothing for this one, and until the list of them is there.
    fn computer_of(&mut self, id: &str) -> Option<Machine> {
        let machine = machine_in(id)?;
        self.read::<Machines>("/api/machines").ok().flatten()?.machines.iter().find(|one| one.id == machine).cloned()
    }
    /// How the person calls the other computer this chat lives on.
    pub fn machine_of(&mut self, id: &str) -> Option<String> {
        self.computer_of(id).map(|one| clean::line(&one.name))
    }
    /// The other computer on which the agents of this project run; nothing for this one, also where the project lies on another that is reached over ssh alone.
    pub fn agents_at(&mut self, id: &str) -> Option<String> {
        let is_over_ssh = self.computer_of(id).is_some_and(|one| one.is_over_ssh());
        machine_in(id).filter(|_| !is_over_ssh).map(str::to_string)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_reads_what_the_core_says() {
        examples::read::<Rules>("rules");
    }
}
