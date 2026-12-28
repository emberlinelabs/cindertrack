//! A chat out of the app and into it: as Markdown to be read anywhere, or as the file CinderTrack reads in again. And chats that were begun in an agent's
//! own program: read as they are, and gone on with here.

use super::{App, base64, menu::{Menu, item}, on, panel::{Page, Sheet}, talk};
use crate::{
    clean,
    door::{Door, Refused, id_beside, new_id, quoted},
    look::{BOLD, FAINT, FIRE, INK, MINUS, SOFT},
    markdown,
    shapes::*,
    t,
    text::{Row, cut, lines, span},
    words,
};
use serde::Deserialize;
use serde_json::{Value as Json, json, value::RawValue};
use std::{collections::BTreeMap, path::{Path, PathBuf}};

#[derive(Clone, PartialEq, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default, rename_all = "camelCase")]
pub struct Line {
    adapter: Id,
    id: Id,
    title: Option<String>,
    folder: String,
    missing: bool,
    changed_at: f64,
    open: Option<String>,
}
#[derive(Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
struct Outside {
    chats: Vec<Line>,
    troubles: Vec<Unread>,
}
/// An agent whose chats could not be listed.
#[derive(Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
struct Unread {
    label: String,
    why: String,
}

/// Every row of a chat as the core writes it, the oldest first. It fails rather than leave some out.
fn all_rows(door: &Door, chat: &str) -> Result<Vec<String>, Refused> {
    #[derive(Deserialize)]
    struct Raw {
        items: Vec<Box<RawValue>>,
        epoch: u64,
        more: bool,
    }
    'anew: loop {
        let (mut rows, mut before, mut epoch) = (Vec::<String>::new(), 9_007_199_254_740_991_u64, None);
        loop {
            let page: Raw = door.ask("GET", &format!("/api/chats/{}/items?before={before}&limit=200", quoted(chat)), None)?;
            // Taken back in the middle of it: these rows are of two chats.
            if epoch.is_some_and(|epoch| epoch != page.epoch) {
                continue 'anew;
            }
            epoch = Some(page.epoch);
            let first = page.items.first().and_then(|row| serde_json::from_str::<Item>(row.get()).ok()).map(|row| row.first);
            rows.splice(0..0, page.items.iter().map(|row| row.get().to_string()));
            match first.filter(|_| page.more) {
                Some(first) => before = first,
                None => return Ok(rows),
            }
        }
    }
}

fn fenced(text: &str, language: &str) -> String {
    let longest = text.split(|sign| sign != '`').map(str::len).max().unwrap_or(0).max(2);
    let fence = "`".repeat(longest + 1);
    format!("{fence}{language}\n{}\n{fence}", text.trim_end_matches('\n'))
}
/// What was said as it was written, what was done folded away, which most readers of Markdown know.
fn as_markdown(title: &str, agent: &str, rows: &[Item], thoughts: bool, now: i64) -> String {
    let mut out = vec![format!("# {title}")];
    for row in rows {
        match &row.body {
            Body::Words(body) if !body.text.trim().is_empty() || !body.files.is_empty() => {
                if row.parent.is_some() {
                    out.push(body.text.lines().map(|line| format!("> {line}")).collect::<Vec<_>>().join("\n"));
                    continue;
                }
                let head = if body.who == Who::Person { format!("## {}, {}", t!("chat.takeOut.you"), words::moment(row.at as i64, now)) } else { format!("### {agent}") };
                let files = body.files.iter().map(|file| format!("- {}", file.name)).collect::<Vec<_>>().join("\n");
                out.push([head, crate::reply::words_of(&body.text).to_string(), files].into_iter().filter(|text| !text.is_empty()).collect::<Vec<_>>().join("\n\n"));
            }
            Body::Thought(body) if thoughts && !body.text.trim().is_empty() => out.push(format!("<details><summary>{}</summary>\n\n{}\n\n</details>", t!("chat.thought"), body.text)),
            Body::Act(body) => {
                let mut line = talk::sentence_text(body).replace('<', "&lt;");
                if body.state == ActState::Failed {
                    line += &format!(", {}", t!("act.failed"));
                }
                let mut inside: Vec<String> = body.act.files.iter().filter_map(|file| file.diff.as_deref()).map(|diff| fenced(diff, "diff")).collect();
                if body.act.command.contains('\n') {
                    inside.push(fenced(&body.act.command, "bash"));
                }
                inside.extend(body.output.as_ref().and_then(|output| output.text.as_deref()).filter(|text| !text.trim().is_empty()).map(|text| fenced(&clean::text(text), "")));
                out.push(if inside.is_empty() { format!("*{line}*") } else { format!("<details><summary>{line}</summary>\n\n{}\n\n</details>", inside.join("\n\n")) });
            }
            Body::Ask(body) if body.ask.kind == AskKind::Question => out.extend(body.ask.questions.iter().map(|one| {
                let reply = body.answer.as_ref().and_then(|answer| answer.replies.as_ref()).and_then(|replies| replies.get(&one.id));
                let said = reply.filter(|_| !one.secret).map(|reply| words::facts(reply.options.iter().map(|id| one.options.iter().find(|option| option.id == *id).map_or(id.clone(), |option| option.label.clone())).chain(reply.text.clone()))).unwrap_or_default();
                if said.is_empty() { format!("**{}**", one.text) } else { format!("**{}**\n\n{said}", one.text) }
            })),
            Body::Ask(body) if body.ask.kind != AskKind::Permission => out.push(format!("**{}**", body.ask.text)),
            Body::Said(body) => out.push(format!("*{}*", body.text)),
            _ => {}
        }
    }
    out.join("\n\n") + "\n"
}
/// A name nothing lies under yet.
fn free(folder: &Path, name: &str, ending: &str) -> PathBuf {
    let sane: String = name.chars().map(|sign| if "\\/:*?\"<>|".contains(sign) || sign.is_control() { ' ' } else { sign }).collect();
    let name = sane.split_whitespace().collect::<Vec<_>>().join(" ");
    let name: String = name.trim_start_matches(['.', ' ']).chars().take(80).collect();
    let name = if name.is_empty() { "chat" } else { &name };
    (1..).map(|at| folder.join(if at == 1 { format!("{name}.{ending}") } else { format!("{name} {at}.{ending}") })).find(|path| !path.exists()).unwrap()
}

impl App {
    pub fn open_take_out(&mut self, chat: &str) {
        let save = |is_file: bool| { let chat = chat.to_string(); move |app: &mut App| app.ask_take_out(&chat, is_file) };
        self.open_menu(Menu::new(t!("chat.takeOut.menu"), vec![item(t!("chat.takeOut.markdown"), save(false)), item(t!("chat.takeOut.file"), save(true))]));
    }
    fn ask_take_out(&mut self, chat: &str, is_file: bool) {
        let Some(line) = self.store.chats.get(chat).cloned() else { return };
        let place = free(&std::env::current_dir().unwrap_or_default(), &clean::line(&line.title), if is_file { "cindertrack.json" } else { "md" });
        self.open_menu(Menu::prompt(t!("chat.takeOut.menu"), self.short_path(&place.to_string_lossy()), "", move |app, path| {
            let place = app.long_path(path.trim());
            app.say(t!("chat.takeOut.working"), false);
            let (door, line, agent, thoughts, now) = (app.door.clone(), (*line).clone(), app.known.label(&line.adapter), app.shows_thoughts(), app.now);
            app.later(move || {
                let rows = all_rows(&door, &line.id).map_err(|why| words::said(&why.text))?;
                let items: Vec<Item> = rows.iter().filter_map(|row| serde_json::from_str(row).ok()).collect();
                let (text, missing) = if is_file { as_file(&line, &rows, &items, &door.home.join("files")) } else { (as_markdown(&line.title, &agent, &items, thoughts, now), 0) };
                // Never over something that is there already.
                std::fs::OpenOptions::new().write(true).create_new(true).open(&place).and_then(|mut file| std::io::Write::write_all(&mut file, text.as_bytes())).map_err(|why| why.to_string())?;
                Ok((place.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default(), missing))
            }, |app, done: Result<(String, usize), String>| match done {
                Ok((name, 0)) => app.say(t!("chat.takeOut.done", name = clean::line(&name)), false),
                Ok((name, missing)) => app.say(t!("chat.takeOut.missing", name = clean::line(&name), count = missing), false),
                Err(why) => app.say(t!("chat.takeOut.failed", why = why), true),
            });
        }));
    }
    pub fn long_path(&self, path: &str) -> PathBuf {
        match path.strip_prefix("~/") {
            Some(rest) => Path::new(&self.known.home).join(rest),
            None => PathBuf::from(path),
        }
    }
    pub fn take_in(&mut self) {
        let project = self.project_id();
        self.open_menu(Menu::prompt(t!("chat.takeOut.in").trim_end_matches('…'), "", "*.cindertrack.json", move |app, path| {
            let place = app.long_path(path.trim());
            let to = format!("/api/projects/{}/take-in?chat={}", quoted(&project), quoted(&id_beside(&project, &new_id())));
            let door = app.door.clone();
            app.later(move || {
                let text = std::fs::read_to_string(&place).map_err(|why| why.to_string())?;
                let given: Json = serde_json::from_str(&text).ok().filter(|given: &Json| given["format"] == "cindertrack-chat").ok_or_else(|| t!("chat.takeOut.noChat"))?;
                door.ask::<Json>("POST", &to, Some(&given)).map_err(|why| words::said(&why.text))
            }, |app, done: Result<Json, String>| match done {
                Ok(made) => app.go_to_chat(made["chatId"].as_str().unwrap_or_default(), None),
                Err(why) => app.say(t!("chat.takeOut.inFailed", why = why), true),
            });
        }));
    }

    // Begun in a terminal

    pub fn outside_sheet(&mut self, columns: usize) -> Sheet {
        let mut sheet = Sheet::new(t!("outside.name"));
        let all = match self.read::<Outside>("/api/outside") {
            Ok(Some(all)) => all,
            Ok(None) => return Sheet { rows: vec![Row::one(t!("outside.loading"), FAINT).indent(2)], ..sheet },
            Err(why) => return Sheet { rows: lines(&t!("outside.failed", why = why), MINUS, columns), ..sheet },
        };
        // Those of the folders one works in come first, each folder by itself.
        let mut folders: Vec<(&str, Vec<&Line>)> = Vec::new();
        for line in &all.chats {
            match folders.iter_mut().find(|(folder, _)| *folder == line.folder) {
                Some((_, some)) => some.push(line),
                None => folders.push((&line.folder, vec![line])),
            }
        }
        let own = self.store.project(&self.project_id()).map(|project| project.path.clone()).unwrap_or_default();
        folders.sort_by_key(|(folder, _)| *folder != own);
        for (folder, some) in folders.iter().take(40) {
            if !sheet.rows.is_empty() {
                sheet.rows.push(Row::default());
            }
            sheet.rows.push(Row::one(clean::line(&self.short_path(folder)), SOFT.with(BOLD)).indent(2));
            for line in some.iter().take(30) {
                let state = match line.open.as_deref() { _ if line.missing => t!("outside.missing"), Some("open") => t!("outside.open"), Some(_) => t!("outside.maybe"), None => String::new() };
                let own = (*line).clone();
                let title = line.title.as_deref().map_or_else(|| t!("outside.noName"), clean::line);
                sheet.rows.push(Row::new(vec![span(cut(&title, columns.saturating_sub(30)), if line.missing { SOFT } else { INK }), span(format!("  {state}"), if line.open.is_some() { FIRE } else { FAINT })])
                    .end(vec![span(format!("{}  {}", self.known.label(&line.adapter), words::ago(line.changed_at as i64, self.now).0), FAINT)]).indent(2).press(on(move |app| app.open_page(Page::OutsideChat(Box::new(own.clone()))))));
            }
            if some.len() > 30 {
                sheet.rows.push(Row::one(t!("outside.more", count = some.len() - 30), FAINT).indent(2));
            }
        }
        if all.chats.is_empty() && all.troubles.is_empty() {
            sheet.rows.push(Row::one(t!("tui.nothingOutside"), SOFT).indent(2));
        }
        // An agent that did not answer may have some.
        for one in &all.troubles {
            sheet.rows.push(Row::default());
            sheet.rows.extend(lines(&t!("outside.agentFailed", agent = clean::line(&one.label), why = words::said(&clean::line(&one.why))), MINUS, columns.saturating_sub(2)).into_iter().map(|row| row.indent(2)));
        }
        sheet
    }
    pub fn outside_chat_sheet(&mut self, line: &Line, columns: usize) -> Sheet {
        let mut sheet = Sheet::new(line.title.as_deref().map_or_else(|| t!("outside.noName"), clean::line));
        sheet.beside = vec![span(self.known.label(&line.adapter), SOFT)];
        let wide = columns.min(markdown::MEASURE);
        match self.read::<crate::shapes::Page>(&format!("/api/outside/{}/{}/items", quoted(&line.adapter), quoted(&line.id))) {
            Ok(Some(page)) => {
                if page.more {
                    sheet.rows.push(Row::one("…", FAINT).indent(2));
                }
                for row in &page.items {
                    let some = match &row.body {
                        Body::Words(body) if row.parent.is_none() => {
                            let is_person = body.who == Who::Person;
                            let rows = if is_person { lines(&clean::text(&body.text), INK.with(BOLD), wide) } else { markdown::rows(&body.text, wide) };
                            std::iter::once(Row::default()).chain(rows).collect()
                        }
                        Body::Act(body) if row.parent.is_none() => vec![Row::one(cut(&talk::sentence_text(body), wide), FAINT)],
                        _ => vec![],
                    };
                    sheet.rows.extend(some.into_iter().map(|row| row.indent(2)));
                }
                // One goes on where it ended.
                sheet.starts = Some(sheet.rows.len());
            }
            Ok(None) => sheet.rows.push(Row::one(t!("goal.loading"), FAINT).indent(2)),
            Err(why) => sheet.rows.extend(lines(&why, MINUS, columns)),
        }
        let is_maybe = line.open.as_deref() == Some("maybe");
        let says = if line.missing { t!("outside.isMissing", folder = clean::line(&line.folder)) } else if line.open.as_deref() == Some("open") { t!("outside.isOpen") } else if is_maybe { t!("outside.isMaybe") } else { t!("outside.goOnWhy") };
        sheet.foot.extend(lines(&says, SOFT, wide).into_iter().map(|row| row.indent(2)));
        if !line.missing {
            let own = line.clone();
            sheet.foot.push(Row::one(t!(if is_maybe { "outside.anyway" } else { "outside.goOn" }), INK.with(BOLD)).indent(2).press(on(move |app| app.take_over(&own))));
        }
        sheet
    }
    fn take_over(&mut self, line: &Line) {
        // The agents look for a chat in the folder it was begun in, so that is the project if there is none yet.
        let known = self.store.projects.iter().filter(|project| line.folder == project.path || line.folder.strip_prefix(&project.path).is_some_and(|rest| rest.starts_with('/'))).max_by_key(|project| project.path.len()).map(|project| project.id.clone());
        let (door, line) = (self.door.clone(), line.clone());
        self.say(t!("outside.takingOver"), false);
        self.later(move || {
            let project = match known {
                Some(project) => project,
                None => door.ask::<Json>("POST", "/api/projects", Some(&json!({ "kind": "folder", "path": line.folder })))?["project"]["id"].as_str().unwrap_or_default().to_string(),
            };
            let agents: Agents = door.ask("GET", &format!("/api/agents?project={}", quoted(&project)), None)?;
            let start = agents.agents.into_iter().find(|agent| agent.id == line.adapter).map(|agent| agent.start).unwrap_or_default();
            Ok((project, start, line))
        }, |app, ready: Result<_, Refused>| match ready {
            Ok((project, start, line)) => {
                let chat = new_id();
                let mut action = json!({ "type": "take-over", "adapter": line.adapter, "id": line.id, "chatId": chat, "projectId": project, "options": start });
                if line.open.as_deref() == Some("maybe") {
                    action["anyway"] = json!(true);
                }
                app.act_then(action, on(move |app| {
                    app.panel.clear();
                    app.go_to_chat(&chat, None);
                }));
                app.is_other("/api/outside");
            }
            Err(why) => app.say(t!("outside.failedOver", why = words::said(&why.text)), true),
        });
    }
}

/// The file CinderTrack reads in again, with the pictures and files of its rows as far as they lie in `own`, where CinderTrack keeps them. A row may name any
/// other file of this computer: a chat that was taken in says what a stranger wrote.
fn as_file(line: &ChatLine, rows: &[String], items: &[Item], own: &Path) -> (String, usize) {
    let mut paths: BTreeMap<String, (String, String)> = BTreeMap::new();
    for item in items {
        let files: &[Attachment] = match &item.body { Body::Words(body) => &body.files, Body::Act(body) => body.output.as_ref().map_or(&[], |output| &output.pictures), Body::Ask(body) => &body.ask.pictures, _ => &[] };
        paths.extend(files.iter().map(|file| (file.path.clone(), (file.name.clone(), file.mime.clone()))));
    }
    let mut missing = 0;
    let files: Vec<Json> = paths.into_iter().filter(|(path, _)| Path::new(path).is_absolute()).filter_map(|(path, (name, mime))| {
        // As it really lies there: a link in the folder may lead out of it.
        let is_own = || Some(Path::new(&path).canonicalize().ok()?.starts_with(own.canonicalize().ok()?));
        let Some(bytes) = is_own().filter(|is| *is).and_then(|_| std::fs::read(&path).ok()) else {
            missing += 1;
            return None;
        };
        Some(json!({ "path": path, "name": name, "mime": mime, "data": base64(&bytes) }))
    }).collect();
    let head = json!({ "format": "cindertrack-chat", "version": 1, "title": line.title, "adapter": line.adapter, "options": line.options, "at": super::now(), "files": files }).to_string();
    // The rows go in as the core wrote them, so that nothing of them is lost that this program does not know.
    (format!("{},\"items\":[{}]}}", head.trim_end_matches('}'), rows.join(",")), missing)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_reads_what_the_core_says() {
        examples::read::<Outside>("outside");
    }

    fn row(kind: &str, body: Json) -> Item {
        serde_json::from_str(&json!({ "itemId": "a", "firstSeq": 1, "lastSeq": 1, "at": 0, "turnId": null, "parent": null, "kind": kind, "body": body }).to_string()).unwrap()
    }

    #[test]
    fn a_chat_becomes_markdown() {
        let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
        words::speak("en");
        let rows = [
            row("words", json!({ "who": "person", "text": "Mend it", "files": [] })),
            row("act", json!({ "act": { "kind": "run", "command": "npm test" }, "state": "failed", "output": { "text": "```\nno" }, "endedAt": 1 })),
            row("words", json!({ "who": "agent", "text": "It is **mended**.", "files": [] })),
        ];
        let text = as_markdown("Tests", "Claude", &rows, true, 0);
        assert!(text.starts_with("# Tests\n\n## You, "), "{text}");
        assert!(text.contains("````\n```\nno\n````") && text.contains("failed") && text.ends_with("### Claude\n\nIt is **mended**.\n"), "{text}");
    }
    #[test]
    fn a_name_is_free_and_stays_in_its_folder() {
        let folder = std::env::temp_dir().join(format!("ct-free-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        assert_eq!(free(&folder, "../a: b", "md"), folder.join("a b.md"));
        std::fs::write(folder.join("a b.md"), "").unwrap();
        assert_eq!(free(&folder, "../a: b", "md"), folder.join("a b 2.md"));
        std::fs::remove_dir_all(&folder).unwrap();
    }
    #[test]
    fn the_file_holds_the_rows_as_they_were() {
        let raw = r#"{"itemId":"a","firstSeq":1,"lastSeq":1,"at":0,"turnId":null,"parent":null,"kind":"said","body":{"level":"info","text":"x"},"new":1}"#;
        let (text, missing) = as_file(&ChatLine { title: "T".into(), ..ChatLine::default() }, &[raw.into()], &[serde_json::from_str(raw).unwrap()], Path::new("/"));
        let read: Json = serde_json::from_str(&text).unwrap();
        assert_eq!((read["items"][0]["new"].as_i64(), read["title"].as_str(), missing), (Some(1), Some("T"), 0));
    }
    #[test]
    fn only_what_cindertrack_keeps_goes_into_the_file() {
        let home = std::env::temp_dir().join(format!("ct-take-{}", std::process::id()));
        std::fs::create_dir_all(home.join("files")).unwrap();
        std::fs::write(home.join("files/a.png"), "ours").unwrap();
        std::fs::write(home.join("key"), "SECRET").unwrap();
        let file = |name: &str| json!({ "path": home.join(name), "name": "x", "mime": "image/png", "bytes": 1 });
        let item = row("words", json!({ "who": "person", "text": "", "files": [file("files/a.png"), file("key"), file("files/../key")] }));
        let (text, missing) = as_file(&ChatLine::default(), &[], &[item], &home.join("files"));
        std::fs::remove_dir_all(&home).unwrap();
        let read: Json = serde_json::from_str(&text).unwrap();
        assert_eq!((read["files"].as_array().unwrap().len(), missing), (1, 2));
        assert!(!text.contains(&base64(b"SECRET")));
    }
}
