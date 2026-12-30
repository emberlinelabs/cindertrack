//! What an agent lacks before one can use it, and its mending in a terminal of the computer it is on: this one, or another.

use super::{App, menu::{self, Menu, item}, settings::agent_state, shells::Shell};
use crate::{
    clean,
    door::{Refused, quoted},
    shapes::*,
    t,
};
use serde_json::json;

/// The same address of another computer, and with none of this one.
pub fn way_on(machine: Option<&str>, path: &str) -> String {
    machine.map_or_else(|| format!("/api/{path}"), |machine| format!("/api/machines/{}/{path}", quoted(machine)))
}
/// The computer on which something with this id lives; nothing for this one.
pub fn machine_in(id: &str) -> Option<&str> {
    id.split_once('~').map(|(machine, _)| machine)
}

/// What the core can run for it: the end of the address, and the command. As `signInCommand` and `installsHere` in the protocol.
pub fn mends(agent: &Agent) -> Option<(&'static str, &str)> {
    let to_do = agent.to_do.as_ref().and_then(|to_do| to_do.command.as_deref());
    let (what, command) = match (agent.installed, agent.signed_in) {
        (false, _) if agent.state == "known" => ("install", to_do),
        (true, Some(false)) => ("sign-in", to_do),
        (true, None) => ("sign-in", agent.sign_in.as_deref()),
        _ => return None,
    };
    // One with a `<gap>` or an "…" is for the person to finish.
    let is_whole = |command: &&str| !command.contains('…') && !command.split('<').skip(1).any(|rest| rest.starts_with(|sign: char| sign.is_ascii_alphanumeric() || sign == '_'));
    command.filter(is_whole).map(|command| (what, command))
}

impl App {
    /// Runs it on the computer the agent is on, and goes into the terminal there.
    pub fn mend_agent(&mut self, machine: Option<&str>, agent: &str, what: &str, command: &str) {
        let body = if what == "install" { json!({ "command": command }) } else { json!({}) };
        self.post(way_on(machine, &format!("agents/{}/{what}", quoted(agent))), body, |app, answer: Result<Shell, Refused>| match answer {
            Ok(shell) => app.join_shell(&shell),
            Err(why) => app.failed(&why),
        });
    }

    /// The agents of another computer, those that are there first, each with what it lacks.
    pub fn agents_there(&mut self, machine: &str) {
        let (door, path, machine) = (self.door.clone(), way_on(Some(machine), "agents"), machine.to_string());
        self.later(move || door.ask::<Agents>("GET", &path, None), move |app, answer| {
            let mut agents = match answer {
                Ok(known) => known.agents,
                Err(why) => return app.failed(&why),
            };
            agents.sort_by_key(|agent| !agent.installed);
            let items = agents.iter().map(|agent| app.agent_there(&machine, agent)).collect();
            app.open_menu(Menu::new(t!("settings.groups.agents"), items).find(t!("settings.groups.agents")));
        });
    }
    fn agent_there(&self, machine: &str, agent: &Agent) -> menu::Item {
        let (label, state) = (clean::line(&agent.label), if agent.installed { agent_state(agent).0 } else { t!("settings.machineThere.notThere") });
        let to_do = agent.to_do.clone().unwrap_or_default();
        let (machine, id) = (machine.to_string(), agent.id.clone());
        if let Some((what, command)) = mends(agent) {
            let command = command.to_string();
            return item(label, { let command = command.clone(); move |app| app.mend_agent(Some(&machine), &id, what, &command) }).note(clean::line(&command)).fact(state);
        }
        let note = clean::line(to_do.command.as_deref().or(to_do.address.as_deref()).unwrap_or_default());
        item(label, move |app| match (&to_do.command, &to_do.address) {
            // It is finished by hand, in a terminal there.
            (Some(command), _) => { app.copy(command); app.terminal_there(&machine) }
            (None, Some(address)) => app.browse(address),
            _ => {}
        }).note(note).fact(state)
    }
    pub fn terminal_there(&mut self, machine: &str) {
        self.post(way_on(Some(machine), "shells"), json!({ "projectId": null }), |app, answer: Result<Shell, Refused>| match answer {
            Ok(shell) => app.join_shell(&shell),
            Err(why) => app.failed(&why),
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_core_runs_only_a_whole_command_and_only_what_is_lacking() {
        let of = |more: serde_json::Value| {
            let mut one = json!({ "id": "a", "state": "known", "installed": true });
            more.as_object().unwrap().iter().for_each(|(name, value)| one[name] = value.clone());
            let agent: Agent = serde_json::from_value(one).unwrap();
            mends(&agent).map(|(what, command)| format!("{what}: {command}"))
        };
        let to_do = |command: &str| json!({ "command": command });
        assert_eq!(of(json!({ "installed": false, "toDo": to_do("get it | sh") })).as_deref(), Some("install: get it | sh"));
        assert_eq!(of(json!({ "installed": false, "toDo": { "address": "https://a.example" } })), None);
        assert_eq!(of(json!({ "signedIn": false, "toDo": to_do("codex login") })).as_deref(), Some("sign-in: codex login"));
        assert_eq!(of(json!({ "signedIn": false, "toDo": to_do("pi auth login <provider>") })), None);
        assert_eq!(of(json!({ "signedIn": false, "toDo": to_do("export KEY=…") })), None);
        assert_eq!(of(json!({ "signedIn": null, "signIn": "copilot login" })).as_deref(), Some("sign-in: copilot login"));
        assert_eq!(of(json!({ "signedIn": true, "signIn": "copilot login" })), None);
    }

    #[test]
    fn another_computer_is_asked_at_its_own_address() {
        assert_eq!(way_on(None, "agents/look-again"), "/api/agents/look-again");
        assert_eq!(way_on(machine_in("studiostudio~project"), "agents/look-again"), "/api/machines/studiostudio/agents/look-again");
        assert_eq!(machine_in("project"), None);
    }
}
