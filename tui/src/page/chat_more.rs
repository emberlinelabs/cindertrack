//! What one does with a whole chat now and then: clear it, mute it, move it, tie it to an issue, take it up in the agent's own program.

use super::{App, list, menu::{self, Menu, item}};
use crate::{
    clean,
    door::{self, Refused},
    look::SOFT,
    shapes::*,
    t,
    text::lines,
    words,
};
use serde::Deserialize;
use serde_json::{Value as Json, json};

/// The project of all chats that have none, on any computer.
const LOOSE: &str = "looseproject";
/// On which computer something is; empty: on this one.
fn machine_of(id: &str) -> &str {
    id.split_once('~').map_or("", |(_, machine)| machine)
}
fn is_loose(project: &str) -> bool {
    project.split('~').next() == Some(LOOSE)
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Session {
    pub session: Option<String>,
    pub has_more: bool,
    /// The line for a copy, where it is not the one of the agent.
    pub copy: Option<String>,
}
#[derive(Default, Deserialize)]
#[serde(default)]
pub struct Issues {
    pub state: String,
    pub issues: Vec<IssueOfChat>,
    pub issue: Option<IssueOfChat>,
    pub said: String,
}
/// Those of this computer that open files and folders.
#[derive(Default, Deserialize)]
#[serde(default)]
pub struct Program {
    pub id: String,
    pub label: String,
}
#[derive(Default, Deserialize)]
#[serde(default)]
pub struct Programs {
    pub programs: Vec<Program>,
}

impl App {
    fn abilities_of(&self, line: &ChatLine) -> Abilities {
        self.known.agents.values().flat_map(|known| &known.agents).find(|agent| agent.id == line.adapter).map(|agent| agent.abilities.clone()).unwrap_or_default()
    }

    pub fn may_clear(&self, line: &ChatLine) -> bool {
        let can = self.abilities_of(line);
        line.helper.is_none() && can.resume && can.seen.as_deref() != Some("terminal") && !list::is_at_work(line)
    }
    pub fn ask_clear(&mut self, id: &str) {
        let Some(line) = self.store.chats.get(id) else { return };
        let has_goal = self.store.goals.values().any(|goal| goal.lead_chat_id == id && !matches!(goal.state, GoalState::Done | GoalState::Dropped));
        let mut text = lines(&t!("afresh.clearTells"), SOFT, 68);
        if has_goal {
            text.extend(lines(&t!("afresh.clearGoal"), SOFT, 68));
        }
        let action = json!({ "type": "clear", "chatId": id });
        self.open_menu(Menu::ask(t!("afresh.clearAsk", title = clean::line(&line.title)), text, t!("afresh.clearNot"), t!("afresh.clear"), move |app| _ = app.act(action.clone())));
    }
    pub fn mute(&mut self, id: &str) {
        let Some(line) = self.store.chats.get(id).cloned() else { return };
        let muted = !line.muted;
        if self.act(json!({ "type": "mute", "chatId": id, "muted": muted })).is_some() {
            let title = clean::line(&line.title);
            self.say(if muted { t!("list.quiet.muted", title = title) } else { t!("list.quiet.unmuted", title = title) }, false);
        }
    }

    /// A subagent answers to its chat, what is typed in a terminal stands behind no fence, and one of another computer has its terminals there.
    pub fn may_share_terminal(&self, line: &ChatLine) -> bool {
        self.abilities_of(line).shares_terminal && line.helper.is_none() && line.options.permission != Permission::Fenced && machine_of(&line.id).is_empty()
    }
    pub fn open_chat_more(&mut self, id: &str) {
        let Some(line) = self.store.chats.get(id).cloned() else { return };
        let of = |act: fn(&mut App, &str)| { let id = id.to_string(); move |app: &mut App| act(app, &id) };
        let mut items = Vec::new();
        // One with a folder of its own has work there that would stay behind.
        if line.helper.is_none() && line.branch.is_none() {
            items.push(item(t!("move.menu"), of(App::open_move)));
        }
        if let Some(issue) = &line.issue {
            let (address, chat) = (issue.address.clone(), id.to_string());
            let state = issue.open.map(|open| if open { t!("change.issues.open") } else { t!("change.issues.closed") }).unwrap_or_default();
            items.push(item(format!("↗ #{} {}", issue.number, clean::line(&issue.title)), move |app| app.browse(&address)).note(state));
            items.push(item(t!("change.issues.another"), of(App::find_issue)));
            items.push(item(t!("change.issues.untie"), move |app| app.tie(&chat, None)));
        } else if !is_loose(&line.project_id) {
            items.push(item(t!("change.issues.tie"), of(App::find_issue)));
        }
        // Of a chat on another computer the window would open where nobody sits.
        if machine_of(id).is_empty() {
            items.push(item(t!("file.openIn"), of(App::open_folder_in)));
        }
        items.push(item(t!("list.quiet.session"), of(App::copy_session)));
        if !self.may_share_terminal(&line) && self.abilities_of(&line).copy_in_terminal.is_some() {
            items.push(item(t!("list.quiet.terminal"), of(App::ask_copy_in_terminal)));
        }
        self.open_menu(Menu::new(clean::line(&line.title), items));
    }

    /// The folder it works in, in a program one picks.
    fn open_folder_in(&mut self, id: &str) {
        let Some(line) = self.store.chats.get(id) else { return };
        let way = format!("/api/projects/{}/files/open-in?chat={id}", line.project_id);
        self.get("/api/programs".into(), move |app, answer: Result<Programs, Refused>| match answer {
            Ok(found) => {
                let items = found.programs.into_iter().map(|one| { let way = way.clone(); item(clean::line(&one.label), move |app: &mut App| app.post(way.clone(), json!({ "path": "", "program": one.id }), |app, answer: Result<Json, Refused>| if let Err(why) = answer { app.failed(&why) })) }).collect();
                app.open_menu(Menu::new(t!("file.openIn"), items));
            }
            Err(why) => app.failed(&why),
        });
    }

    // Into another folder

    pub fn open_move(&mut self, id: &str) {
        let Some(line) = self.store.chats.get(id).cloned() else { return };
        let go = |project: &str| { let action = json!({ "type": "move", "chatId": id, "projectId": project }); move |app: &mut App| _ = app.act(action.clone()) };
        let others = self.store.projects.iter().filter(|one| !one.missing && !is_loose(&one.id) && one.id != line.project_id && machine_of(&one.id) == machine_of(id));
        let mut items: Vec<menu::Item> = others.map(|one| item(clean::line(&one.name), go(&one.id)).note(self.short_path(&one.path))).collect();
        if items.is_empty() {
            items.push(menu::head(t!("move.none")));
        }
        // shortcut: a new folder only for chats of this computer, until the project of another one can be made from here.
        if machine_of(id).is_empty() {
            let (chat, folder) = (id.to_string(), line.folder.clone());
            items.push(item(t!("frame.otherFolder"), move |app| {
                let chat = chat.clone();
                app.open_menu(Menu { text: lines(&t!("move.tells"), SOFT, 68), ..Menu::prompt(t!("move.head"), folder.clone(), "", move |app, path| {
                    let chat = chat.clone();
                    app.post("/api/projects".into(), json!({ "kind": "folder", "path": path.trim() }), move |app, answer: Result<Json, Refused>| match answer {
                        Ok(made) => _ = app.act(json!({ "type": "move", "chatId": chat, "projectId": made["project"]["id"] })),
                        Err(why) => app.failed(&why),
                    });
                }) });
            }));
        }
        self.open_menu(Menu { text: lines(&t!("move.tells"), SOFT, 68), ..Menu::new(t!("move.head"), items) });
    }

    // An issue at GitHub

    fn tie(&mut self, chat: &str, issue: Option<IssueOfChat>) {
        let before = self.store.chats.get(chat).and_then(|line| line.issue.as_ref()).map(|issue| issue.number);
        if self.act(json!({ "type": "issue", "chatId": chat, "issue": issue })).is_some() {
            self.say(match (issue, before) {
                (Some(issue), _) => t!("change.issues.tied", number = format!("#{}", issue.number)),
                (None, before) => t!("change.issues.untied", number = format!("#{}", before.unwrap_or_default())),
            }, false);
        }
    }
    fn find_issue(&mut self, chat: &str) {
        self.ask_issues(chat, "");
    }
    /// `wanted`: words, or a number; nothing gives those assigned to the person.
    fn ask_issues(&mut self, chat: &str, wanted: &str) {
        let Some(line) = self.store.chats.get(chat) else { return };
        let project = line.project_id.clone();
        let way = if wanted.is_empty() { format!("/api/projects/{project}/git/issues") } else { format!("/api/projects/{project}/git/issue?asked={}", door::quoted(wanted)) };
        let (chat, was_asked) = (chat.to_string(), !wanted.is_empty());
        self.say(t!("change.reading"), false);
        self.get(way, move |app, answer| match answer {
            Ok(found) => app.offer_issues(&chat, was_asked, found),
            Err(why) => app.failed(&why),
        });
    }
    pub fn offer_issues(&mut self, chat: &str, was_asked: bool, found: Issues) {
        let trouble = match found.state.as_str() {
            "list" | "issue" => None,
            "no-gh" => Some(t!("change.issues.noGh")),
            "signed-out" => Some(t!("change.issues.signedOut")),
            "elsewhere" => Some(t!("change.issues.elsewhere")),
            _ => Some(t!("change.issues.failed", why = words::said(&clean::line(&found.said)))),
        };
        if let Some(trouble) = trouble {
            return self.say(trouble, true);
        }
        self.said = None;
        let of = chat.to_string();
        let mut items = vec![item(t!("change.issues.find"), move |app| {
            let of = of.clone();
            app.open_menu(Menu::prompt(t!("change.issues.find"), "", "", move |app, text| app.ask_issues(&of, text.trim())));
        })];
        let all: Vec<IssueOfChat> = found.issues.into_iter().chain(found.issue).collect();
        if all.is_empty() {
            items.push(menu::head(if was_asked { t!("frame.nothingFound") } else { t!("change.issues.none") }));
        } else if !was_asked {
            items.push(menu::head(t!("change.issues.mine")));
        }
        items.extend(all.into_iter().map(|issue| {
            let (chat, note) = (chat.to_string(), if issue.open == Some(false) { t!("change.issues.closed") } else { String::new() });
            item(format!("#{} {}", issue.number, clean::line(&issue.title)), move |app| app.tie(&chat, Some(issue.clone()))).note(note)
        }));
        self.open_menu(Menu::new(t!("change.issues.tie"), items));
    }

    // The session of the agent

    fn copy_session(&mut self, chat: &str) {
        self.get(format!("/api/chats/{chat}/session"), |app, answer: Result<Session, Refused>| match answer {
            Ok(Session { session: Some(session), .. }) => app.copy(&clean::line(&session)),
            Ok(_) => app.say(t!("list.quiet.sessionNone"), false),
            Err(why) => app.failed(&why),
        });
    }
    fn ask_copy_in_terminal(&mut self, chat: &str) {
        let chat = chat.to_string();
        let open = item(t!("list.quiet.terminal").trim_end_matches('…'), move |app| {
            let of = chat.clone();
            app.get(format!("/api/chats/{chat}/session"), move |app, answer: Result<Session, Refused>| match answer {
                Ok(session) => app.copy_in_terminal(&of, &session),
                Err(why) => app.failed(&why),
            });
        });
        self.open_menu(Menu { text: lines(&t!("list.quiet.terminalTells"), SOFT, 68), ..Menu::new(t!("list.quiet.terminalName"), vec![open, item(t!("panel.no"), |_| {})]) });
    }
    /// Never on the conversation itself: a program that has it open does not hear what is written into it from here.
    pub fn copy_in_terminal(&mut self, chat: &str, session: &Session) {
        let Some(line) = self.store.chats.get(chat).cloned() else { return };
        let Some(command) = self.abilities_of(&line).copy_in_terminal else { return };
        // It goes into a line of a shell.
        let is_plain = |id: &&String| !id.is_empty() && id.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'));
        let Some(id) = session.session.as_ref().filter(is_plain) else { return self.say(t!("list.quiet.sessionNone"), false) };
        if session.has_more {
            return self.say(t!("list.quiet.sessionMore"), false);
        }
        self.run_in_shell(&line.project_id, Some(chat), Some((t!("list.quiet.terminalName"), session.copy.as_ref().unwrap_or(&command).replace("{session}", id))));
    }
}
