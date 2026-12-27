//! What was asked for on the command line: a chat that begins with these words, or the last one of this folder that goes on. It is done once, as soon as
//! the core has said what there is.

use super::App;
use crate::{
    clean,
    door::{Refused, new_id},
    shapes::*,
    t, words,
};
use serde_json::{Value as Json, json};
use std::{path::{Path, PathBuf}, rc::Rc};

/// The words of the command line, sorted.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Wish {
    pub text: String,
    pub goes_on: bool,
    pub agent: Option<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub permission: Option<String>,
}

#[derive(Debug, Default)]
pub enum Granted {
    /// Nothing was wished for, or it waits for what the core knows.
    #[default]
    NotYet,
    /// The chat, and the message that went to it.
    Begun(Id, Id),
    Refused(String),
}

pub fn here() -> PathBuf {
    std::env::current_dir().ok().and_then(|here| here.canonicalize().ok()).unwrap_or_default()
}
/// The project around this folder: the nearest one.
pub fn around<'a>(projects: &'a [ProjectLine], here: &Path) -> Option<&'a ProjectLine> {
    projects.iter().filter(|project| !project.missing && here.starts_with(&project.path)).max_by_key(|project| project.path.len())
}

impl App {
    /// The last chat of the project around this folder, or the one whose own folder this is. Of projects further down it is none: from the home folder that would be any.
    pub fn last_chat_in(&self, here: &Path) -> Option<Id> {
        let project = around(&self.store.projects, here).map(|project| &project.id);
        let is_own = |chat: &ChatLine| here.starts_with(&chat.folder) && self.store.project(&chat.project_id).is_none_or(|project| project.path != chat.folder);
        let all = self.store.chats.values().filter(|chat| chat.archived_at.is_none() && chat.helper.is_none() && (Some(&chat.project_id) == project || is_own(chat)));
        all.max_by(|a, b| a.changed_at.total_cmp(&b.changed_at)).map(|chat| chat.id.clone())
    }
    /// Does what was wished for on the command line, once what it needs is known.
    pub fn grant(&mut self) {
        let Some(wish) = self.wish.clone() else { return };
        if !self.store.is_on || !self.store.has_lists {
            return;
        }
        let here = here();
        if wish.goes_on {
            self.wish = None;
            let Some(chat) = self.last_chat_in(&here) else {
                self.granted = Granted::Refused(t!("tui.noChatHere", folder = clean::line(&here.to_string_lossy())));
                return self.say(t!("tui.noChatHere", folder = self.short_path(&here.to_string_lossy())), true);
            };
            self.open_chat(&chat);
            let message = Outgoing { id: new_id(), text: wish.text, ..Outgoing::default() };
            if !message.text.is_empty() {
                self.act(json!({ "type": "send", "chatId": chat, "message": message }));
            }
            self.granted = Granted::Begun(chat, message.id);
            return;
        }
        let Some(project) = around(&self.store.projects, &here).map(|project| project.id.clone()) else {
            // This folder is a project from now on, as when one is chosen in the app. Asked for once: its line comes with the lists.
            if !self.is_adding {
                self.is_adding = true;
                self.post("/api/projects".into(), json!({ "kind": "folder", "path": here.to_string_lossy() }), |app, answer: Result<Json, Refused>| if let Err(why) = answer {
                    app.refuse_wish(words::said(&why.text));
                });
            }
            return;
        };
        self.new.project = project.clone();
        self.chat = None;
        let Some(known) = self.known.agents.get(&project) else { return };
        // Agents that are still being looked for are waited for.
        let first = known.first.clone();
        let wanted = wish.agent.as_ref().or(first.as_ref());
        let agent = known.agents.iter().find(|agent| wanted.is_some_and(|wanted| agent.id == *wanted || agent.label.eq_ignore_ascii_case(wanted))).cloned();
        let is_looking = known.agents.iter().any(|agent| agent.state == "looking");
        let Some(agent) = agent.filter(|agent| agent.installed) else {
            if !is_looking {
                let there = words::facts(known.agents.iter().filter(|agent| agent.installed).map(|agent| clean::line(&agent.id)));
                self.refuse_wish(match &wish.agent { Some(agent) => t!("tui.noSuchAgent", agent = clean::line(agent), agents = there), None => t!("box.noAgent") });
            }
            return;
        };
        let mut options = agent.start.clone();
        if let Some(model) = &wish.model {
            let Some(found) = agent.models.iter().find(|one| one.id == *model || one.label.eq_ignore_ascii_case(model)) else {
                return self.refuse_wish(t!("tui.noSuchModel", model = clean::line(model), models = words::facts(agent.models.iter().map(|one| clean::line(&one.id)))));
            };
            options.model = Some(found.id.clone());
            options.effort = options.effort.filter(|effort| found.efforts.contains(effort)).or(found.default_effort.clone());
        }
        if let Some(effort) = &wish.effort {
            let model = agent.models.iter().find(|one| Some(&one.id) == options.model.as_ref()).or(agent.models.first().filter(|_| options.model.is_none()));
            let efforts = model.map(|model| model.efforts.as_slice()).unwrap_or_default();
            if !efforts.contains(effort) {
                return self.refuse_wish(t!("tui.noSuchEffort", effort = clean::line(effort), efforts = words::facts(efforts.iter().map(|one| clean::line(one)))));
            }
            options.effort = Some(effort.clone());
        }
        if let Some(permission) = &wish.permission {
            let Some(found) = agent.abilities.permissions.iter().find(|one| one.name() == permission) else {
                return self.refuse_wish(t!("tui.noSuchPermission", permission = clean::line(permission), permissions = words::facts(agent.abilities.permissions.iter().map(|one| one.name()))));
            };
            options.permission = *found;
        }
        self.wish = None;
        (self.new.agent, self.new.options) = (Some(agent.id.clone()), Some(options));
        let message = Outgoing { id: new_id(), text: wish.text, ..Outgoing::default() };
        let id = message.id.clone();
        self.begin_chat(message);
        if let Some(chat) = self.chat.clone() {
            self.granted = Granted::Begun(chat, id);
        }
    }
    /// The words are not lost: they stand in the box.
    fn refuse_wish(&mut self, why: String) {
        if let Some(wish) = self.wish.take() {
            let name = format!("new:{}", self.new.project);
            self.put_ahead(&name, &wish.text, vec![]);
        }
        self.say(why.clone(), true);
        self.granted = Granted::Refused(why);
    }

    /// What came of the turn this message began: its last words, or why there are none, and how the program ends. `None`: it goes on.
    pub fn outcome(&self, chat: &str, message: &str) -> Option<(Result<String, String>, i32)> {
        // It was not begun, and says so in the box.
        if self.chat.as_deref() != Some(chat) {
            return Some((Err(self.boxes.get(&format!("new:{}", self.new.project)).and_then(|draft| draft.trouble.clone()).unwrap_or_default()), 1));
        }
        if let Some(refused) = self.store.waiting(chat).iter().find(|one| one.message.id == message).and_then(|one| one.error.clone()) {
            return Some((Err(words::said(&refused.text)), 1));
        }
        let line = self.store.chats.get(chat)?;
        let asks = |rows: &[&Rc<Item>]| {
            // The line of a chat may say that it asks a moment before the question is here.
            let asked = rows.iter().rev().find_map(|row| if let Body::Ask(body) = &row.body { (body.state == AskState::Open).then(|| super::ask::short(&body.ask)) } else { None })?;
            Some((Err(t!("tui.asksOne", what = clean::line(&asked))), 2))
        };
        let rows: Vec<&Rc<Item>> = self.store.view(chat)?.rows.values().collect();
        // It waits behind a turn that asks something, and would wait for ever.
        if line.state == ChatState::Asking && line.queue.iter().any(|one| one.id == message) {
            return asks(&rows);
        }
        let turn = rows.iter().find_map(|row| if let Body::Words(body) = &row.body { (body.message_id.as_deref() == Some(message)).then(|| row.turn.clone())? } else { None })?;
        let end = rows.iter().find_map(|row| if let Body::Turn(body) = &row.body { (row.turn.as_ref() == Some(&turn) || row.id == turn).then_some(body) } else { None })?;
        if line.state == ChatState::Asking && end.ended_at.is_none() {
            return asks(&rows);
        }
        end.ended_at?;
        let said: Vec<&str> = rows.iter().filter(|row| row.turn.as_ref() == Some(&turn) && row.parent.is_none()).filter_map(|row| if let Body::Words(body) = &row.body { (body.who == Who::Agent).then_some(body.text.as_str()) } else { None }).collect();
        // It may go into a file or to another program: a tab is a tab there.
        let last = said.last().map(|text| text.split('\t').map(clean::text).collect::<Vec<_>>().join("\t")).unwrap_or_default();
        Some(match (end.how, &end.error) {
            (HowEnded::Done, _) => (Ok(last), 0),
            (_, Some(error)) => (Err(words::said(&error.text)), 1),
            (how, None) => (Err(t!(&format!("tui.ended.{}", how.name()))), 1),
        })
    }
}

/// The words after the name of the program. `Err`: what is wrong with them.
pub fn read(given: &[String]) -> Result<(Wish, bool), String> {
    let mut wish = Wish::default();
    let mut prints = false;
    let mut words = Vec::new();
    let mut given = given.iter();
    let mut is_all = false;
    while let Some(word) = given.next() {
        let (name, own) = word.split_once('=').filter(|_| word.starts_with("--")).map_or((word.as_str(), None), |(name, value)| (name, Some(value.to_string())));
        let mut value = || own.clone().or_else(|| given.next().cloned()).filter(|value| !value.is_empty()).ok_or_else(|| t!("tui.needsValue", flag = name.to_string()));
        match name {
            _ if is_all || !word.starts_with('-') || word == "-" => words.push(word.clone()),
            "--" => is_all = true,
            "-c" | "--continue" => wish.goes_on = true,
            "-p" | "--print" => prints = true,
            "--agent" => wish.agent = Some(value()?),
            "--model" => wish.model = Some(value()?),
            "--effort" => wish.effort = Some(value()?),
            "--permission" => wish.permission = Some(value()?),
            _ => return Err(t!("tui.unknownFlag", flag = clean::line(word))),
        }
    }
    // A slip in the name of a command must not cost a turn.
    if let [one] = words.as_slice() && !is_all && !prints && !wish.goes_on && one.bytes().all(|sign| sign.is_ascii_lowercase() || sign == b'-') {
        return Err(t!("tui.noCommand", word = one.clone()));
    }
    wish.text = words.join(" ").trim().to_string();
    Ok((wish, prints))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_command_line_is_read() {
        let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
        words::speak("en");
        let of = |text: &str| read(&text.split('|').map(str::to_string).collect::<Vec<_>>());
        assert_eq!(of("mend the tests").unwrap(), (Wish { text: "mend the tests".into(), ..Wish::default() }, false));
        assert_eq!(of("-p|--model=opus|-c|mend|it").unwrap(), (Wish { text: "mend it".into(), goes_on: true, model: Some("opus".into()), ..Wish::default() }, true));
        assert_eq!(of("--|-x|stauts").unwrap().0.text, "-x stauts");
        assert_eq!(of("--|stauts").unwrap().0.text, "stauts");
        assert_eq!(of("修复测试").unwrap().0.text, "修复测试");
        assert_eq!([of("-c|continue").unwrap().0.text, of("-p|hello").unwrap().0.text], ["continue", "hello"]);
        assert!(of("stauts").is_err() && of("--modle|x").is_err() && of("--model").is_err());
    }
    #[test]
    fn the_nearest_project_is_the_one() {
        let project = |id: &str, path: &str, missing: bool| ProjectLine { id: id.into(), path: path.into(), missing, ..ProjectLine::default() };
        let all = [project("a", "/w", false), project("b", "/w/b", false), project("c", "/w/b/c", true)];
        assert_eq!(around(&all, Path::new("/w/b/c/d")).map(|one| one.id.as_str()), Some("b"));
        assert!(around(&all, Path::new("/wide")).is_none());
    }
}
