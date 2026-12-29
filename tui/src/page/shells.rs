//! The app's terminals: a list of them here, and joined they have the whole window, as if one had gone there over SSH.

use super::{App, Focus, menu::{Menu, item}, on, panel::Sheet};
use crate::{
    clean, door,
    look::{BOLD, FAINT, INK, MINUS, Paint, SOFT, Style},
    shapes::*,
    t,
    text::{Row, cut, lines, span},
    words,
};
use serde::Deserialize;
use serde_json::{Value as Json, json};
use std::{thread, time::Duration};

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Shell {
    id: Id,
    project_id: Option<Id>,
    /// The chat whose agent runs in it.
    chat_id: Option<Id>,
    name: String,
    folder: String,
    by_agent: bool,
    state: String,
    exit_code: Option<i64>,
    program: Option<String>,
    unseen: bool,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct Saved {
    name: String,
    line: String,
    /// Of one that came with the project: it runs only once the person has agreed to just this one.
    id: Option<Id>,
    agreed: Option<bool>,
}
/// Words for the chat, said again with one press.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct Prompt {
    name: String,
    text: String,
    send: bool,
    /// The person's own; any other came with the project, and may be another one tomorrow.
    own: bool,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct Commands {
    prompts: Vec<Prompt>,
    commands: Vec<Saved>,
    wrong: Vec<String>,
}
/// So much of a text is seen whole in its line of the menu.
const SEEN: usize = 40;
/// So often it is looked whether a terminal is there: ten seconds.
const OPENS: usize = 50;

impl Shell {
    pub fn named(id: &str) -> Self {
        Self { id: id.into(), ..Self::default() }
    }
}

impl App {
    pub fn shells_sheet(&mut self, columns: usize) -> Sheet {
        let mut sheet = Sheet::new(t!("tui.terminals"));
        // Nobody tells of it on this line, so an open list is asked for anew now and then.
        const EVERY: i64 = 3000;
        if self.now - self.shells_at >= EVERY {
            self.shells_at = self.now;
            self.is_other("/api/shells");
        }
        self.wake_in(EVERY);
        let shells = match self.read::<Vec<Shell>>("/api/shells") {
            Ok(Some(shells)) => shells,
            Ok(None) => return Sheet { rows: vec![Row::one(t!("goal.loading"), FAINT).indent(2)], ..sheet },
            Err(why) => return Sheet { rows: lines(&why, MINUS, columns), ..sheet },
        };
        // Those of the project one is in come first.
        let project = self.project_id();
        let mut own: Vec<&Shell> = shells.iter().collect();
        own.sort_by_key(|shell| shell.project_id.as_deref() != Some(project.as_str()));
        for shell in &own {
            let is_running = shell.state == "running";
            let mark = if is_running && shell.program.is_some() { span("╼ ", Style::new(Paint::Tip)) } else { span("  ", INK) };
            let says = match shell.state.as_str() {
                "running" => shell.program.as_deref().map(clean::line).unwrap_or_default(),
                "lost" => t!("shell.isLost"),
                _ => t!("shell.isOver", code = shell.exit_code.unwrap_or(0).to_string()),
            };
            let place = shell.project_id.as_ref().and_then(|id| self.store.project(id)).map_or_else(|| self.short_path(&shell.folder), |project| clean::line(&project.name));
            let mut spans = vec![mark, span(cut(&clean::line(&shell.name), columns / 2), if is_running { INK } else { SOFT }), span(format!("  {says}"), SOFT)];
            if shell.unseen {
                spans.push(span(format!("  {}", t!("shell.isNew")), INK.with(BOLD)));
            }
            if shell.by_agent {
                spans.push(span(format!("  {}", t!("shell.byAgent")), FAINT));
            }
            let (id, name) = (shell.id.clone(), clean::line(&shell.name));
            sheet.rows.push(Row::new(spans).end(vec![span(place, FAINT)]).press(on(move |app| app.join(&id, &name, is_running))));
        }
        if own.is_empty() {
            sheet.rows.push(Row::one(t!("shell.none"), SOFT).indent(2));
        }
        sheet.rows.push(Row::default());
        sheet.rows.push(Row::one(t!("shell.new"), INK).indent(2).press(on(|app| app.new_shell(None))));
        if !own.is_empty() {
            sheet.foot.push(Row::one(t!("tui.joinedBack"), FAINT).indent(2));
        }
        let all: Vec<Shell> = own.into_iter().cloned().collect();
        sheet.letter('n', t!("shell.new"), |app| app.new_shell(None));
        sheet.letter('c', t!("shell.commands"), App::open_commands);
        let of = all.clone();
        sheet.letter('r', t!("shell.rename"), move |app| if let Some(shell) = of.get(app.chosen_in_panel()).filter(|shell| shell.chat_id.is_none()) {
            let id = shell.id.clone();
            app.open_menu(Menu::prompt(t!("shell.rename"), clean::line(&shell.name), "", move |app, name| app.shell_do("POST", &format!("/api/shells/{id}"), Some(json!({ "name": name.trim() })), |_, _| {})));
        });
        sheet.letter('x', t!("shell.close"), move |app| if let Some(shell) = all.get(app.chosen_in_panel()) { app.close_shell(&shell.clone()) });
        sheet
    }
    /// Asks for something to be done, and says so when it could not be.
    pub fn shell_do(&mut self, method: &'static str, path: &str, body: Option<Json>, then: impl FnOnce(&mut App, Json) + Send + 'static) {
        let (door, path) = (self.door.clone(), path.to_string());
        self.later(move || door.ask::<Json>(method, &path, body.as_ref()), move |app, answer| {
            app.is_other("/api/shells");
            match answer {
                Ok(said) => then(app, said),
                Err(why) => app.say(t!("box.notDone", reason = words::said(&why.text)), true),
            }
        });
    }
    /// In the folder the chat works in; with a line it begins with that command.
    pub fn new_shell(&mut self, command: Option<(String, String)>) {
        self.run_in_shell(&self.project_id(), self.chat.clone().as_deref(), command);
    }
    pub fn run_in_shell(&mut self, project: &str, chat: Option<&str>, command: Option<(String, String)>) {
        let mut body = json!({ "projectId": if project.is_empty() { Json::Null } else { json!(project) } });
        if let Some(chat) = chat {
            body["chatId"] = json!(chat);
        }
        if let Some((name, line)) = command {
            (body["name"], body["line"]) = (json!(name), json!(line));
        }
        self.shell_do("POST", "/api/shells", Some(body), |app, shell| {
            let (id, name) = (shell["id"].as_str().unwrap_or_default().to_string(), clean::line(shell["name"].as_str().unwrap_or_default()));
            app.join(&id, &name, true);
        });
    }
    pub fn close_shell(&mut self, shell: &Shell) {
        // Its chat goes on without it, and a turn that runs ends first.
        if let Some(chat) = shell.chat_id.as_ref().filter(|_| shell.state == "running") {
            self.act(json!({ "type": "terminal", "chatId": chat, "on": false }));
            return;
        }
        let id = shell.id.clone();
        let close = move |app: &mut App| app.shell_do("DELETE", &format!("/api/shells/{id}?force=1"), None, |_, _| {});
        match shell.program.as_ref().filter(|_| shell.state == "running") {
            Some(program) => self.open_menu(Menu::ask(t!("shell.closeAsk", name = clean::line(&shell.name)), lines(&t!("shell.closeWhy", program = clean::line(program)), SOFT, 68), t!("list.keep"), t!("shell.closeAnyway"), close)),
            None => close(self),
        }
    }
    /// One that came with the folder is read and agreed to before it runs for the first time.
    fn run_quick(&mut self, name: &str, line: &str, asks: Option<&str>) {
        let own = (name.to_string(), line.to_string());
        let Some(id) = asks else { return self.new_shell(Some(own)) };
        self.ask_to_run(name, line, id, move |app| app.new_shell(Some(own.clone())));
    }
    pub fn ask_to_run(&mut self, name: &str, line: &str, id: &str, then: impl Fn(&mut App) + 'static) {
        let then = on(then);
        let mut text = lines(&t!("shell.runCame"), SOFT, 68);
        text.push(Row::default());
        text.extend(clean::whole(line).lines().flat_map(|line| lines(line, INK, 68)));
        let (way, body) = (self.trust_way(), json!({ "ids": [id], "yes": true }));
        self.open_menu(Menu::ask(t!("shell.runAsk", name = clean::line(name)), text, t!("panel.no"), t!("shell.run"), move |app| {
            // The press never leaves this thread: it waits here under its number for the answer.
            let ticket = format!("run {}", app.ticket());
            app.after.insert(ticket.clone(), (then.clone(), None));
            app.post(way.clone(), body.clone(), move |app, answer: Result<Json, door::Refused>| {
                let Some((then, _)) = app.after.remove(&ticket) else { return };
                match answer {
                    Ok(_) => { app.is_other("/api/projects/"); then.go(app); }
                    Err(why) => app.failed(&why),
                }
            });
        }));
    }
    /// What a project brought goes at once only where all of it was seen; else it is laid into the box, to be read over first.
    fn prompt_item(&self, one: Prompt) -> super::menu::Item {
        let is_seen = one.own || (one.text == clean::line(&one.text) && crate::screen::width(&one.text) <= SEEN);
        let (name, note) = (clean::line(&one.name), cut(&clean::whole_line(&one.text), SEEN));
        if let Some(chat) = self.chat.clone().filter(|_| one.send && is_seen) {
            return item(t!("desk.prompts.doSend", name = name), move |app| {
                let message = Outgoing { id: door::new_id(), text: one.text.clone(), ..Outgoing::default() };
                app.act(json!({ "type": "send", "chatId": chat, "message": message }));
            }).note(note);
        }
        item(t!("desk.prompts.doPut", name = name), move |app| {
            let of = app.box_name();
            app.put_behind(&of, &one.text);
            app.focus = Focus::Box;
        }).note(note)
    }
    /// Quick commands of the project, each with all it will run, and words for the chat.
    pub fn open_commands(&mut self) {
        let project = self.project_id();
        let chat = self.chat.as_ref().map(|chat| format!("?chat={chat}")).unwrap_or_default();
        self.get(format!("/api/projects/{project}/commands{chat}"), |app, answer: Result<Commands, door::Refused>| match answer {
            Ok(found) => app.offer_commands_of(found),
            Err(why) => app.failed(&why),
        });
    }
    pub fn offer_commands_of(&mut self, found: Commands) {
        let mut items: Vec<_> = found.commands.into_iter().map(|one| {
            let (name, line) = (one.name.clone(), one.line.clone());
            let id = one.id.clone().filter(|_| one.agreed == Some(false));
            item(clean::line(&one.name), move |app| app.run_quick(&name, &line, id.as_deref())).note(clean::whole_line(&one.line))
        }).collect();
        items.extend(found.prompts.into_iter().map(|one| self.prompt_item(one)));
        let wrong = if found.wrong.is_empty() { String::new() } else { t!("shell.commandsWrong", names = words::facts(found.wrong.iter().map(|name| clean::line(name)))) };
        if items.is_empty() {
            let is_wrong = !wrong.is_empty();
            return self.say(if is_wrong { wrong } else { t!("list.commands.none") }, is_wrong);
        }
        let text = if wrong.is_empty() { vec![] } else { lines(&wrong, MINUS, 68) };
        self.open_menu(Menu { text, ..Menu::new(t!("list.commands.name"), items) });
    }
    /// The agent's own program, on the conversation of this chat: it has the window as soon as it is there.
    pub fn share_terminal(&mut self, chat: &str) {
        let Some(line) = self.store.chats.get(chat) else { return };
        let (on, waits) = (!line.in_terminal, super::list::is_at_work(line));
        if self.act(json!({ "type": "terminal", "chatId": chat, "on": on })).is_none() || !on {
            return;
        }
        self.say(if waits { t!("shell.opensAfter") } else { t!("shell.opens") }, false);
        if waits {
            return;
        }
        let (door, of) = (self.door.clone(), chat.to_string());
        self.later(move || {
            // Until its program runs; one that has something to ask first runs too.
            for _ in 0..OPENS {
                thread::sleep(Duration::from_millis(200));
                let all = door.ask::<Vec<Shell>>("GET", "/api/shells", None).unwrap_or_default();
                if let Some(its) = all.into_iter().find(|shell| shell.chat_id.as_ref() == Some(&of) && shell.state == "running") {
                    return Some((of, its));
                }
            }
            None
        }, |app, found| if let Some((of, shell)) = found {
            if app.chat.as_ref() == Some(&of) {
                app.said = None;
                app.join_shell(&shell);
            }
        });
    }
    pub fn join_shell(&mut self, shell: &Shell) {
        self.join(&shell.id, &clean::line(&shell.name), true);
    }
    /// One that has ended is opened again first, in the same folder.
    fn join(&mut self, id: &str, name: &str, is_running: bool) {
        if is_running {
            self.joins = Some((id.into(), name.into()));
            return;
        }
        let name = name.to_string();
        self.shell_do("POST", &format!("/api/shells/{id}/again"), Some(json!({})), move |app, shell| {
            app.joins = Some((shell["id"].as_str().unwrap_or_default().into(), name));
        });
    }
}
