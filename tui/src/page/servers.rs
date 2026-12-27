//! The development servers that `.claude/launch.json` of a project names: what runs, started, stopped and shown.

use super::{App, on, panel::Sheet, shells::Shell};
use crate::{
    clean,
    look::{FAINT, INK, MINUS, Paint, SOFT, Style},
    t,
    text::{Row, cut, lines, span},
    words,
};
use serde::Deserialize;
use serde_json::{Value as Json, json};

#[derive(Clone, Default, Deserialize)]
#[serde(default)]
pub struct Server {
    name: String,
    line: String,
    port: u32,
    state: String,
    shell: Option<String>,
    id: String,
    agreed: bool,
}
#[derive(Clone, Default, Deserialize)]
#[serde(default)]
pub struct Servers {
    servers: Vec<Server>,
    wrong: Vec<String>,
}

impl App {
    fn servers_way(&self) -> String {
        let chat = self.chat.as_ref().map(|chat| format!("?chat={chat}")).unwrap_or_default();
        format!("/api/projects/{}/servers{chat}", self.project_id())
    }
    pub fn servers_sheet(&mut self, columns: usize) -> Sheet {
        let mut sheet = Sheet::new(t!("browser.servers"));
        let way = self.servers_way();
        // A server says nothing when it begins to listen.
        const EVERY: i64 = 1000;
        if self.now - self.servers_at >= EVERY {
            self.servers_at = self.now;
            self.is_other(&way);
        }
        self.wake_in(EVERY);
        let found = match self.read::<Servers>(&way) {
            Ok(Some(found)) => found,
            Ok(None) => return Sheet { rows: vec![Row::one(t!("goal.loading"), FAINT).indent(2)], ..sheet },
            Err(why) => return Sheet { rows: lines(&why, MINUS, columns), ..sheet },
        };
        for one in &found.servers {
            let address = format!("localhost:{}", one.port);
            let (mark, says) = match one.state.as_str() {
                "up" => (span("╼ ", Style::new(Paint::Tip)), t!("browser.server.up", address = address)),
                "starting" => (span("◌ ", SOFT), t!("browser.server.starting", address = address)),
                "ended" => (span("✗ ", MINUS), t!("browser.server.ended")),
                _ => (span("  ", INK), address),
            };
            let server = one.clone();
            sheet.rows.push(Row::new(vec![mark, span(cut(&clean::line(&one.name), columns / 3), INK), span(format!("  {says}"), SOFT)]).press(on(move |app| app.press_server(&server))));
            sheet.rows.push(Row::one(cut(&clean::whole_line(&one.line), columns.saturating_sub(4)), FAINT).indent(2));
        }
        if found.servers.is_empty() {
            sheet.rows.extend(lines(&t!("tui.noServers"), SOFT, columns.saturating_sub(2)).into_iter().map(|row| row.indent(2)));
        }
        if !found.wrong.is_empty() {
            sheet.rows.push(Row::default());
            sheet.rows.extend(lines(&t!("shell.commandsWrong", names = words::facts(found.wrong.iter().map(|name| clean::line(name)))), MINUS, columns.saturating_sub(2)).into_iter().map(|row| row.indent(2)));
        }
        let chosen = found.servers.get(self.chosen_in_panel()).cloned();
        if let Some(one) = chosen {
            let name = clean::line(&one.name);
            let runs = matches!(one.state.as_str(), "up" | "starting");
            if let Some(shell) = one.shell.clone() {
                sheet.letter('l', t!("browser.server.log", name = &name), move |app| app.join_shell(&Shell::named(&shell)));
            }
            if runs {
                sheet.letter('x', t!("browser.server.stop", name = &name), move |app| app.turn_server(&one.name, "stop"));
            } else {
                sheet.letter('s', t!("browser.server.start", name = &name), move |app| app.start_server(&one));
            }
        }
        sheet
    }
    /// What runs is opened, what does not is started, and one that starts shows its terminal.
    fn press_server(&mut self, one: &Server) {
        match (one.state.as_str(), &one.shell) {
            // shortcut: "localhost" is this computer, so of a project on another one only the terminal is shown, until the app hands its pages on.
            ("up", _) if !self.project_id().contains('~') => self.browse(&format!("http://localhost:{}", one.port)),
            ("up" | "starting", Some(shell)) => self.join_shell(&Shell::named(shell)),
            ("up" | "starting", None) => {}
            _ => self.start_server(one),
        }
    }
    pub fn start_server(&mut self, one: &Server) {
        let name = one.name.clone();
        if one.agreed {
            return self.turn_server(&name, "start");
        }
        self.ask_to_run(&one.name, &one.line, &one.id, move |app| app.turn_server(&name, "start"));
    }
    fn turn_server(&mut self, name: &str, go: &str) {
        let way = self.servers_way();
        self.shell_do("POST", &way.clone(), Some(json!({ "name": name, "go": go })), move |app, _: Json| app.is_other(&way));
    }
}
