//! A side question: a branch of the chat answers it, may only read where its agent can be held to that, and is out of the list again once it has answered.
//! And what was allowed for good, to be taken back.

use super::{App, menu::{Menu, item}, on, panel::{Page, Sheet}};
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
use serde_json::{Value as Json, json};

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
        if matches!(line.state, ChatState::Working | ChatState::Asking) {
            return self.say(t!("chat.aside.busy"), false);
        }
        let may_read = self.agent().is_some_and(|agent| agent.abilities.permissions.contains(&Permission::Read));
        let note = lines(&t!(if may_read { "chat.aside.note" } else { "chat.aside.noteMay" }), SOFT, 64);
        let from = line.id.clone();
        self.open_menu(Menu { text: note, tall: 4, ..Menu::prompt(t!("chat.aside.name"), "", t!("chat.aside.field"), move |app, question| {
            let (question, chat, from) = (question.trim().to_string(), id_beside(&from, &new_id()), from.clone());
            // One after the other: each needs what the one before has made.
            app.act_then(json!({ "type": "branch", "chatId": from, "itemId": null, "newChatId": chat }), on(move |app| {
                let title = t!("chat.aside.title", question = question.chars().take(80).collect::<String>());
                app.act(json!({ "type": "name", "chatId": chat, "title": title }));
                let message = Outgoing { id: new_id(), text: question.clone(), ..Outgoing::default() };
                let send = json!({ "type": "send", "chatId": chat, "message": message });
                let id = message.id.clone();
                let asked = question.clone();
                let begin = { let chat = chat.clone(); on(move |app: &mut App| {
                    app.act(send.clone());
                    let now = app.now;
                    app.store.watch(&chat, now);
                    app.open_page(Page::Beside { chat: chat.clone(), message: id.clone(), question: asked.clone() });
                }) };
                if may_read { app.act_then(json!({ "type": "change", "chatId": chat, "options": { "permission": "read" } }), begin) } else { begin.go(app) }
            }));
        }) });
    }
    pub fn beside_sheet(&mut self, chat: &str, message: &str, question: &str, columns: usize) -> Sheet {
        let mut sheet = Sheet::new(t!("chat.aside.name"));
        let wide = columns.min(markdown::MEASURE);
        sheet.rows.extend(lines(&clean::text(question), INK.with(BOLD), wide).into_iter().map(|row| row.indent(2)));
        sheet.rows.push(Row::default());
        let agent = self.agent_name(chat);
        let turn = self.store.view(chat).and_then(|view| view.rows.values().find_map(|row| if let Body::Words(body) = &row.body { (body.message_id.as_deref() == Some(message)).then(|| row.turn.clone())? } else { None }));
        let text = self.store.view(chat).filter(|_| turn.is_some()).map(|view| {
            view.rows.values().filter(|row| row.turn == turn && row.parent.is_none()).filter_map(|row| if let Body::Words(body) = &row.body { (body.who == Who::Agent).then(|| body.text.trim().to_string()) } else { None }).collect::<Vec<_>>().join("\n\n")
        }).unwrap_or_default();
        let state = self.store.chats.get(chat).map_or(ChatState::Working, |line| line.state);
        let is_over = turn.is_some() && !matches!(state, ChatState::Working | ChatState::Asking);
        if !text.is_empty() {
            sheet.rows.extend(markdown::rows(&text, wide).into_iter().map(|row| row.indent(2)));
        } else if is_over {
            sheet.rows.push(Row::one(t!("chat.aside.nothing"), SOFT).indent(2));
        }
        if !is_over {
            sheet.rows.push(Row::one(if state == ChatState::Asking { t!("chat.aside.waits", agent = agent) } else { t!("chat.aside.works", agent = agent) }, FAINT).indent(2));
        } else if self.store.chats.get(chat).is_some_and(|line| line.archived_at.is_none()) && self.beside_over.insert(chat.into()) {
            // It has answered: out of the list, where it was only while it worked.
            self.act(json!({ "type": "seen", "chatId": chat }));
            self.act(json!({ "type": "archive", "chatId": chat, "archived": true }));
        }
        sheet.rows.push(Row::default());
        if is_over && !text.is_empty() {
            sheet.rows.push(Row::one(t!("chat.aside.take"), INK).indent(2).press(on(move |app| {
                let name = app.box_name();
                app.put_behind(&name, &text);
                app.close_page();
            })));
        }
        let own = chat.to_string();
        sheet.rows.push(Row::one(t!("chat.aside.keep"), INK).indent(2).press(on(move |app| {
            app.act(json!({ "type": "archive", "chatId": own, "archived": false }));
            app.go_to_chat(&own, None);
        })));
        sheet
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
/// Machines by their ids, for the list to name them.
pub fn machine_names(said: &Json) -> std::collections::HashMap<Id, String> {
    said["machines"].as_array().into_iter().flatten().filter_map(|one| Some((one["id"].as_str()?.to_string(), clean::line(one["name"].as_str()?)))).collect()
}
impl App {
    /// The other computer this chat lives on; nothing for this one.
    pub fn machine_of(&mut self, id: &str) -> Option<String> {
        let (machine, _) = id.split_once('~')?;
        let said = self.read::<Json>("/api/machines").ok().flatten()?;
        machine_names(&said).remove(machine)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_reads_what_the_core_says() {
        examples::read::<Rules>("rules");
        assert_eq!(machine_names(&json!({ "machines": [{ "id": "m", "name": "studio" }, { "id": 7 }] })).get("m").map(String::as_str), Some("studio"));
    }
}
