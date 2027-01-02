//! What the folder of a project brings along that starts by itself, or gives an agent more leave: nothing of it is used before a person has agreed to
//! exactly it. The no stands first, and a yes counts once all that would run was seen.

use super::{App, on, panel::Sheet};
use crate::{
    clean,
    door::{Refused, quoted},
    look::{BOLD, FAINT, FIRE, INK, SOFT},
    shapes::*,
    t,
    text::{Row, lines, span, wrap},
    words,
};
use serde::Deserialize;
use serde_json::{Value as Json, json};
use std::rc::Rc;

#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
struct Brought {
    id: Id,
    kind: String,
    agent: Option<String>,
    name: String,
    runs: String,
    file: String,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
pub struct Trust {
    pub state: String,
    brought: Vec<Brought>,
}
/// One thing that several agents would start is one thing to a person, and so are hooks of Git with the same words in one folder, as husky writes them.
struct Shown {
    one: Brought,
    /// Of such hooks `one.file` is their folder.
    is_hook: bool,
    names: Vec<String>,
    agents: Vec<String>,
}
fn shown(trust: &Trust) -> Vec<Shown> {
    let mut all: Vec<Shown> = Vec::new();
    for one in &trust.brought {
        let folder = one.file.strip_suffix(&one.name).and_then(|file| file.strip_suffix('/')).filter(|_| one.kind == "git");
        let (is_hook, file) = (folder.is_some(), folder.unwrap_or(&one.file));
        let same = |known: &&mut Shown| (&known.one.kind, &known.one.runs, known.one.file.as_str(), known.is_hook) == (&one.kind, &one.runs, file, is_hook) && (is_hook || known.one.name == one.name);
        let (name, agent) = (clean::line(&one.name), one.agent.as_deref().map(clean::line));
        match all.iter_mut().find(same) {
            Some(known) => {
                known.agents.extend(agent.filter(|agent| !known.agents.contains(agent)));
                if !known.names.contains(&name) {
                    known.names.push(name);
                }
            }
            None => all.push(Shown { one: Brought { file: file.into(), ..one.clone() }, is_hook, names: vec![name], agents: agent.into_iter().collect() }),
        }
    }
    all
}
/// "2 hooks of Claude Code, 1 tool server".
fn summary(shown: &[Shown]) -> String {
    let mut groups: Vec<(String, String, usize)> = Vec::new();
    for one in shown {
        let agents = words::facts(&one.agents);
        match groups.iter_mut().find(|(kind, known, _)| *kind == one.one.kind && *known == agents) {
            Some((.., count)) => *count += one.names.len(),
            None => groups.push((one.one.kind.clone(), agents, one.names.len())),
        }
    }
    words::facts(groups.iter().map(|(kind, agent, count)| t!(&format!("trust.count.{}", clean::line(kind)), count = *count, agent = agent.as_str())))
}

impl App {
    pub fn trust_way(&self) -> String {
        let chat = self.chat.as_ref().map(|chat| format!("?chat={}", quoted(chat))).unwrap_or_default();
        format!("/api/projects/{}/trust{chat}", quoted(&self.project_id()))
    }
    pub fn trust(&mut self) -> Option<Rc<Trust>> {
        if self.project_id().is_empty() {
            return None;
        }
        let way = self.trust_way();
        self.read::<Trust>(&way).ok().flatten()
    }
    /// The one line that asks, over the box, which goes on working. Nothing while there is an answer.
    pub fn trust_line(&mut self) -> Option<Vec<crate::text::Span>> {
        let trust = self.trust().filter(|trust| trust.state == "open")?;
        Some(vec![span("?", FIRE), span(format!(" {}", t!("trust.head")), FIRE), span(format!("  {}", summary(&shown(&trust))), FAINT)])
    }
    pub fn trust_sheet(&mut self, columns: usize) -> Sheet {
        let mut sheet = Sheet::new(t!("trust.line"));
        let wide = columns.min(92);
        let Some(trust) = self.trust() else { return Sheet { rows: vec![Row::one(t!("settings.loading"), FAINT).indent(2)], ..sheet } };
        if matches!(trust.state.as_str(), "yes" | "files") {
            sheet.beside = vec![span(t!(&format!("trust.state.{}", trust.state)), SOFT)];
        }
        let shown = shown(&trust);
        if shown.is_empty() {
            sheet.rows.push(Row::one(t!("tui.bringsNothing"), SOFT).indent(2));
            return sheet;
        }
        let mut say = |text: String, style| sheet.rows.extend(lines(&text, style, wide).into_iter().map(|row| row.indent(2)));
        say(t!("trust.head"), INK.with(BOLD));
        say(summary(&shown), INK);
        say(t!("trust.why"), SOFT);
        // Just these, as they stand here: what is another by then is asked about anew.
        let ids: Vec<Id> = trust.brought.iter().map(|one| one.id.clone()).collect();
        for (label, yes) in [("trust.no", false), ("trust.yes", true)] {
            let body = json!({ "ids": ids, "yes": yes });
            sheet.foot.push(Row::one(t!(label), INK).indent(2).press(on(move |app| {
                // Nobody agrees to what stood out of sight.
                if yes && app.brings_rest() {
                    return;
                }
                let way = app.trust_way();
                app.post(way, body.clone(), |app, answer: Result<Json, Refused>| {
                    app.is_other("/api/projects/");
                    match answer {
                        Ok(_) => app.close_page(),
                        Err(why) => app.failed(&why),
                    }
                });
            })));
        }
        for one in &shown {
            sheet.rows.push(Row::default());
            let place = words::facts([clean::line(&one.one.file)].into_iter().chain(one.agents.clone()));
            let head = [span(words::facts(&one.names), INK), span(format!("  {place}"), FAINT)];
            sheet.rows.extend(wrap(&head, wide).into_iter().map(|row| Row::new(row).indent(2)));
            for line in clean::whole(&one.one.runs).lines() {
                sheet.rows.extend(lines(line, SOFT, wide.saturating_sub(4)).into_iter().map(|row| row.indent(4)));
            }
        }
        sheet.asks = 0..sheet.rows.len();
        sheet
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_reads_what_the_core_says() {
        examples::read::<Trust>("trust");
    }

    #[test]
    fn what_several_agents_start_is_one_thing() {
        let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
        words::speak("en");
        let one = |id: &str, kind: &str, agent: Option<&str>, name: &str| Brought { id: id.into(), kind: kind.into(), agent: agent.map(Into::into), name: name.into(), runs: "x".into(), file: "f".into() };
        let trust = Trust { state: "open".into(), brought: vec![one("a", "server", Some("Claude"), "db"), one("b", "server", Some("Codex"), "db"), one("c", "command", None, "dev"), one("d", "command", None, "test")] };
        let all = shown(&trust);
        assert_eq!((all.len(), all[0].agents.len()), (3, 2));
        assert_eq!(summary(&all), "1 MCP server, 2 quick commands");
        let hook = |name: &str, runs: &str| Brought { runs: runs.into(), file: format!(".git/hooks/{name}"), ..one(name, "git", None, name) };
        let all = shown(&Trust { state: "open".into(), brought: vec![hook("pre-commit", "x"), hook("pre-push", "x"), hook("commit-msg", "y")] });
        assert_eq!((all.len(), all[0].names.len(), all[0].one.file.as_str()), (2, 2, ".git/hooks"));
        assert_eq!(summary(&all), "3 commands of Git");
    }
}
