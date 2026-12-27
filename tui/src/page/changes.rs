//! What is different in the folder a chat works in, and what is done with it: a commit, a push, thrown away and brought back.

use super::{App, menu::{Menu, item}, on, panel::{Page, Sheet}, talk};
use crate::{
    clean, door,
    look::{BOLD, FAINT, FIRE, INK, MINUS, PLUS, Paint, SOFT},
    shapes::*,
    t,
    text::{Row, cut, cut_middle, lines, span},
    words,
};
use serde::Deserialize;
use serde_json::{Value as Json, json};

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Listed {
    path: String,
    from: Option<String>,
    how: FileHow,
    added: Option<f64>,
    removed: Option<f64>,
    binary: bool,
    conflict: bool,
    mark: String,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Remote {
    state: String,
    remote: String,
    branch: String,
    ahead: f64,
    behind: f64,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Changes {
    state: String,
    head: Option<String>,
    branch: Option<String>,
    busy: Option<String>,
    files: Vec<Listed>,
    total: usize,
    remote: Option<Remote>,
    others: Option<f64>,
    behind_base: Option<f64>,
    default_base: Option<String>,
    at_work: Option<Id>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Hunk {
    old: f64,
    new: f64,
    heading: String,
    lines: Vec<String>,
    /// Which of them were too long and end earlier here.
    cut: Vec<usize>,
}
/// Git's modes: 100755 is a program, 120000 a link.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct Modes {
    old: Option<String>,
    new: Option<String>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct FileDiff {
    path: String,
    from: Option<String>,
    binary: bool,
    hunks: Vec<Hunk>,
    left: f64,
    modes: Modes,
}
impl FileDiff {
    /// As Git writes it. A line that goes on where nobody sees it says so.
    fn text(&self) -> String {
        self.hunks.iter().map(|hunk| {
            let lines: Vec<String> = hunk.lines.iter().enumerate().map(|(index, line)| if hunk.cut.contains(&index) { format!("{line} … ({})", t!("change.lineCut")) } else { line.clone() }).collect();
            format!("@@ -{} +{} @@ {}\n{}\n", hunk.old, hunk.new, hunk.heading, lines.join("\n"))
        }).collect()
    }
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct Diff {
    files: Vec<FileDiff>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct Commit {
    id: String,
    author: String,
    at: f64,
    subject: String,
    own: Option<bool>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct History {
    commits: Vec<Commit>,
    more: bool,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct Branch {
    r#ref: String,
    name: String,
    remote: Option<String>,
    at: f64,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct Branches {
    branches: Vec<Branch>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct Kept {
    id: String,
    at: f64,
    files: Vec<String>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct Steps {
    discarded: Vec<Kept>,
}

/// The mark of what became of a file, in a column of its own.
fn how(file: &Listed) -> crate::text::Span {
    if file.conflict {
        return span("? ", FIRE);
    }
    match file.how {
        FileHow::New => span("+ ", PLUS),
        FileHow::Delete => span("− ", MINUS),
        FileHow::Move | FileHow::Copy => span("→ ", SOFT),
        _ => span("  ", INK),
    }
}

fn names_in(files: &Json) -> String {
    words::facts(files.as_array().into_iter().flatten().filter_map(Json::as_str).take(12).map(clean::line))
}

impl App {
    pub fn open_changes(&mut self) {
        self.open_page(Page::Changes);
    }
    fn changes_way(&self) -> String {
        let own = self.chat.as_ref().filter(|_| !self.shows_all_changes).map(|chat| format!("chat={chat}")).unwrap_or_default();
        self.git_way("changes", &own)
    }

    pub fn changes_sheet(&mut self, columns: usize) -> Sheet {
        let mut sheet = Sheet::new(t!("change.files"));
        self.look_at(vec![".git".into()]);
        let way = self.changes_way();
        let changes = match self.read::<Changes>(&way) {
            Ok(Some(changes)) => changes,
            Ok(None) => return Sheet { rows: vec![Row::one(t!("goal.loading"), FAINT).indent(2)], ..sheet },
            Err(why) => return Sheet { rows: lines(&t!("goal.changesFailed", why = why), MINUS, columns), ..sheet },
        };
        if changes.state == "no-repository" {
            sheet.rows = [lines(&t!("change.noRepository"), INK, columns), lines(&t!("change.noRepositoryHint"), SOFT, columns)].concat().into_iter().map(|row| row.indent(2)).collect();
            sheet.rows.push(Row::default());
            sheet.rows.push(Row::one(t!("change.makeRepository"), INK).indent(2).press(on(|app| app.git_do("make", json!({}), |_, _| {}))));
            return sheet;
        }
        // Where one is, and how it stands to the server.
        let mut head = vec![span("  ", INK), span(changes.branch.clone().map_or_else(|| t!("change.noBranchShort"), |branch| clean::line(&branch)), INK)];
        if let Some(remote) = &changes.remote {
            let says = match remote.state.as_str() {
                "published" => words::facts([if remote.ahead > 0.0 { t!("change.ahead", count = remote.ahead) } else { String::new() }, if remote.behind > 0.0 { t!("change.behind", count = remote.behind) } else { String::new() }]),
                "unpublished" | "gone" => t!("change.unpublished"),
                _ => String::new(),
            };
            head.push(span(format!("  {says}"), FAINT));
        }
        sheet.rows.push(Row::new(head).press(on(App::open_branches)));
        if let Some(busy) = &changes.busy {
            let conflicts: Vec<String> = changes.files.iter().filter(|file| file.conflict).map(|file| file.path.clone()).collect();
            sheet.rows.extend(self.half_rows(busy, &conflicts, columns));
        }
        if let Some(branch) = changes.branch.clone().filter(|_| changes.remote.is_some()) {
            sheet.rows.extend(self.request_rows(&branch, changes.head.as_deref(), changes.default_base.as_deref(), columns));
        }
        if let Some(chat) = changes.at_work.as_ref().and_then(|chat| self.store.chats.get(chat)) {
            sheet.rows.push(Row::one(t!("change.stuck.working", chat = clean::line(&chat.title)), FAINT).indent(2));
        }
        sheet.rows.push(Row::default());
        let is_own = self.chat.is_some() && !self.shows_all_changes;
        if changes.files.is_empty() {
            sheet.rows.push(Row::one(t!(if is_own { "change.nothingByChat" } else { "change.nothing" }), SOFT).indent(2));
        }
        // A name that is not there any more is not ticked any more.
        self.ticked.retain(|path| changes.files.iter().any(|file| file.path == *path));
        // Lines over the files that can be pressed: the branch, its request, a half done merge.
        self.before_files = sheet.rows.iter().filter(|row| row.press.is_some()).count();
        sheet.begins_on = Some(self.before_files).filter(|_| !changes.files.is_empty());
        for file in &changes.files {
            let is_ticked = self.ticked.contains(&file.path);
            let (dir, name) = file.path.rsplit_once('/').unwrap_or(("", &file.path));
            let mut spans = vec![span(if is_ticked { "✓ " } else { "◌ " }, if is_ticked { PLUS } else { FAINT }), how(file), span(clean::whole_line(name), if file.how == FileHow::Delete { SOFT } else { INK })];
            let left = columns.saturating_sub(crate::text::wide(&spans) + 16);
            if !dir.is_empty() && left > 6 {
                spans.push(span(format!("  {}", cut_middle(&clean::whole_line(dir), left)), FAINT));
            }
            let end = talk::counts(file.added.zip(file.removed));
            let (path, from) = (file.path.clone(), file.from.clone());
            sheet.rows.push(Row::new(spans).end(end).press(on(move |app| app.open_page(Page::Diff { path: path.clone(), from: from.clone(), commit: None }))));
        }
        if changes.total > changes.files.len() {
            sheet.rows.push(Row::one(t!("chat.moreFiles", count = changes.total - changes.files.len()), FAINT).indent(2));
        }
        if let Some(others) = changes.others.filter(|others| *others > 0.0 && is_own) {
            sheet.rows.push(Row::default());
            sheet.rows.push(Row::one(t!("change.seeOthers", count = others), SOFT).indent(2).press(on(|app| app.shows_all_changes = true)));
        }
        let files = changes.files.clone();
        sheet.letter('t', t!("tui.keys.tick"), { let files = files.clone(); move |app| app.tick_here(&files) });
        sheet.letter('a', t!("tui.keys.tickAll"), { let files = files.clone(); move |app| {
            if app.ticked.len() == files.len() { app.ticked.clear(); } else { app.ticked = files.iter().filter(|file| !file.conflict).map(|file| file.path.clone()).collect(); }
        } });
        if let Some(branch) = changes.branch.clone() {
            sheet.letter('c', t!("change.commit").trim_end_matches('…'), move |app| app.ask_commit(&branch));
        }
        sheet.letter('d', t!("tui.discard"), move |app| app.ask_discard(&files));
        sheet.letter('p', t!("change.push"), |app| app.push());
        sheet.letter('l', t!("change.pull"), |app| app.pull());
        sheet.letter('h', t!("change.history"), |app| app.open_page(Page::History));
        sheet.letter('b', t!("change.allBranches"), App::open_branches);
        sheet.letter('u', t!("change.discardedLately"), App::open_discarded);
        sheet.letter('w', t!("change.asideList"), App::open_asides);
        if self.chat.is_some() {
            sheet.letter('s', t!(if is_own { "change.scope.folder" } else { "change.scope.chat" }), |app| app.shows_all_changes = !app.shows_all_changes);
        }
        sheet
    }
    /// The file the keys are on.
    fn tick_here(&mut self, files: &[Listed]) {
        let Some(file) = self.chosen_in_panel().checked_sub(self.before_files).and_then(|at| files.get(at)) else { return };
        if !self.ticked.remove(&file.path) {
            self.ticked.insert(file.path.clone());
        }
    }

    fn ask_commit(&mut self, branch: &str) {
        let files: Vec<String> = self.ticked.iter().cloned().collect();
        if files.is_empty() {
            return self.say(t!("change.nothingChosen"), false);
        }
        let branch = branch.to_string();
        let of = files.clone();
        let give = move |app: &mut App, message: &str| {
            let count = of.len();
            app.git_do("commit", json!({ "branch": branch, "message": message, "files": of }), move |app, _| {
                app.ticked.clear();
                app.say(t!("change.committed", count = count), false);
            });
        };
        let title = t!("change.commitSome", count = files.len());
        let mut menu = Menu::prompt(title.clone(), "", t!("change.message"), give.clone());
        // The agent of the chat can write it, which costs a little.
        if let Some(chat) = self.chat.clone() {
            menu.text = vec![Row::one(t!("change.propose"), SOFT).press(on(move |app| {
                app.over.pop();
                app.say(t!("change.proposing"), false);
                let (give, title) = (give.clone(), title.clone());
                app.hands.push(on(move |app| {
                    let message = std::mem::take(&mut app.handed);
                    app.open_menu(Menu::prompt(title.clone(), message, "", give.clone()));
                }));
                app.git_do("sentence", json!({ "chat": chat, "files": files }), |app, said| {
                    app.handed = clean::text(said["message"].as_str().unwrap_or_default());
                    if let Some(then) = app.hands.pop() {
                        then.go(app);
                    }
                });
            }))];
        }
        self.open_menu(menu);
    }

    /// Thrown away files are kept by the core, so that they can be brought back; what is too large for that is asked about.
    fn ask_discard(&mut self, files: &[Listed]) {
        let mut chosen: Vec<&Listed> = files.iter().filter(|file| self.ticked.contains(&file.path)).collect();
        if chosen.is_empty() {
            chosen = self.chosen_in_panel().checked_sub(self.before_files).and_then(|at| files.get(at)).into_iter().collect();
        }
        if chosen.is_empty() {
            return;
        }
        let names: Vec<Row> = chosen.iter().take(8).map(|file| Row::one(clean::whole_line(&file.path), INK)).chain((chosen.len() > 8).then(|| Row::one(t!("chat.moreFiles", count = chosen.len() - 8), FAINT))).collect();
        let body = json!({ "files": chosen.iter().map(|file| json!({ "path": file.path, "mark": file.mark })).collect::<Vec<_>>() });
        let title = t!("change.discardChosen", count = chosen.len());
        self.open_menu(Menu::ask(title, names, t!("list.keep"), t!("change.discardAnyway"), move |app| app.discard(body.clone())));
    }
    fn discard(&mut self, body: Json) {
        let again = body.clone();
        self.git_do("discard", body, move |app, said| match said["state"].as_str() {
            Some("changed") => app.say(t!("change.changedMeanwhile", count = said["files"].as_array().map_or(1, Vec::len)), true),
            Some("too-large") => {
                let mut body = again;
                body["evenLost"] = said["files"].clone();
                let text = lines(&t!("change.lostWhy", files = names_in(&said["files"])), SOFT, 68);
                app.open_menu(Menu::ask(t!("change.lostAsk"), text, t!("list.keep"), t!("change.discardAnyway"), move |app| app.discard(body.clone())));
            }
            _ => {
                app.ticked.clear();
                app.say(format!("{}   u {}", t!("change.discarded", count = again["files"].as_array().map_or(1, Vec::len)), t!("change.discardedLately")), false);
            }
        });
    }
    fn open_discarded(&mut self) {
        let way = self.git_way("steps", "");
        self.get(way, |app, answer: Result<Steps, _>| {
            let steps = answer.unwrap_or_default().discarded;
            if steps.is_empty() {
                return app.say(t!("change.nothingDiscarded"), false);
            }
            let now = app.now;
            let items = steps.into_iter().take(30).map(|step| {
                let id = step.id.clone();
                item(cut(&words::facts(step.files.iter().map(|file| clean::whole_line(file))), 60), move |app| app.ask_bring_back(&id)).fact(words::moment(step.at as i64, now))
            }).collect();
            app.open_menu(Menu::new(t!("change.discardedLately"), items));
        });
    }
    /// What comes back is looked at first; the answer to that is what one agrees to.
    fn ask_bring_back(&mut self, step: &str) {
        let (way, step) = (self.git_way(&format!("steps/{step}"), ""), step.to_string());
        self.get(way, move |app, answer: Result<Json, door::Refused>| match answer {
            Ok(plan) => app.bring_back(&step, &plan),
            Err(why) => app.say(t!("box.notDone", reason = words::said(&why.text)), true),
        });
    }
    /// What was written over it since is not lost without a word: those files go back only when they are ticked.
    pub fn bring_back(&mut self, step: &str, plan: &Json) {
        let way = format!("steps/{step}/back");
        let back = move |app: &mut App, agreed: Json| app.git_do(&way, agreed, |app, said| match said["state"].as_str() {
            Some("changed") => app.say(t!("tui.lookAgain"), true),
            _ => app.say(t!("change.asideBack"), false),
        });
        let rows = plan["rows"].as_array().cloned().unwrap_or_default();
        if rows.iter().all(|row| row["ask"].is_null()) {
            return back(self, json!({ "token": plan["token"] }));
        }
        let is_all_asked = rows.iter().all(|row| !row["ask"].is_null());
        self.open_back(plan, t!("change.discardedLately"), vec![], t!("tui.bringBack"), move |app, agreed| {
            // Nothing is ticked, so nothing goes back.
            if !is_all_asked || agreed["also"] != json!([]) {
                back(app, agreed);
            }
        });
    }

    fn push(&mut self) {
        self.say(t!("tui.pushing"), false);
        self.git_do("push", json!({}), |app, said| app.say_trouble(&said, t!("change.pushed")));
    }
    fn pull(&mut self) {
        self.say(t!("tui.pulling"), false);
        self.git_do("pull", json!({}), |app, said| match said["state"].as_str() {
            // The page of the changes says how to go on.
            Some("half") => app.say(t!("change.half.merge"), true),
            _ => app.say_trouble(&said, t!("tui.pulled")),
        });
    }
    pub fn say_trouble(&mut self, said: &Json, well: String) {
        match said["trouble"]["said"].as_str() {
            Some(why) => {
                let key = format!("change.trouble.{}", said["trouble"]["why"].as_str().unwrap_or("unknown"));
                let title = if words::has(&key) { t!(&key) } else { t!("change.trouble.unknown") };
                self.open_text(&title, why, "");
            }
            None if said["state"] == "done" => self.say(well, false),
            None => self.say(t!("box.notDone", reason = said["state"].as_str().unwrap_or_default()), true),
        }
    }

    pub fn open_branches(&mut self) {
        let way = self.git_way("branches", "");
        self.get(way, |app, answer: Result<Branches, door::Refused>| {
            let Ok(all) = answer else { return app.say(t!("change.noRepository"), true) };
            let now = app.now;
            let mut items = vec![item(t!("change.newBranch"), |app| app.open_menu(Menu::prompt(t!("change.branchName"), "", "", |app, name| {
                app.git_do("branches", json!({ "name": name.trim() }), |app, _| app.say(t!("tui.switched"), false));
            })))];
            items.extend(all.branches.into_iter().map(|branch| {
                let name = branch.remote.as_ref().map_or(branch.name.clone(), |remote| format!("{remote}/{}", branch.name));
                let to = branch.r#ref.clone();
                item(clean::line(&name), move |app| app.switch_to(&to, false)).fact(words::ago(branch.at as i64, now).0)
            }));
            app.open_menu(Menu::new(t!("change.allBranches"), items).find(t!("change.findBranch")));
        });
    }
    fn switch_to(&mut self, to: &str, aside: bool) {
        let name = to.to_string();
        self.git_do("branches/switch", json!({ "ref": to, "aside": aside }), move |app, said| {
            if said["state"] != "in-the-way" {
                return app.say(t!("tui.switched"), false);
            }
            let text = lines(&t!("change.inTheWay", count = said["files"].as_array().map_or(1, Vec::len), files = names_in(&said["files"])), INK, 68);
            app.open_menu(Menu { text, ..Menu::new("", vec![item(t!("list.keep"), |_| {}), item(t!("change.putAside"), move |app| app.switch_to(&name, true))]) });
        });
    }

    // One file

    pub fn diff_sheet(&mut self, path: &str, from: Option<&str>, commit: Option<&str>, columns: usize) -> Sheet {
        let name = path.rsplit('/').next().unwrap_or(path);
        let mut sheet = Sheet::new(clean::line(name));
        let mut query = format!("path={}", door::quoted(path));
        if let Some(from) = from {
            query += &format!("&from={}", door::quoted(from));
        }
        if let Some(commit) = commit {
            query += &format!("&commit={commit}");
        }
        sheet.rows.push(Row::one(clean::whole_line(path), FAINT).indent(2));
        sheet.rows.push(Row::default());
        let way = self.git_way("diff", &query);
        match self.read::<Diff>(&way) {
            Ok(Some(diff)) => {
                for file in &diff.files {
                    if let Some(from) = &file.from {
                        sheet.rows.push(Row::one(format!("{} → {}", clean::line(from), clean::line(&file.path)), SOFT).indent(2));
                    }
                    if file.binary {
                        sheet.rows.push(Row::one(t!("goal.binary"), SOFT).indent(2));
                    }
                    if let (Some(old), Some(new)) = (&file.modes.old, &file.modes.new) && old != new {
                        sheet.rows.push(Row::one(t!(if new == "100755" { "change.runsNow" } else if old == "100755" { "change.runsNoMore" } else { "change.otherKind" }), SOFT).indent(2));
                    }
                    sheet.rows.extend(talk::difference(&file.text(), &file.path, columns, 20_000));
                    if file.left > 0.0 {
                        sheet.rows.push(Row::one(t!("goal.linesLeft", count = file.left), FAINT).indent(2));
                    }
                }
                if diff.files.is_empty() {
                    sheet.rows.push(Row::one(t!("change.nothingLeft"), SOFT).indent(2));
                }
            }
            Ok(None) => sheet.rows.push(Row::one(t!("goal.loading"), FAINT).indent(2)),
            Err(why) => sheet.rows.extend(lines(&t!("goal.changesFailed", why = why), MINUS, columns)),
        }
        let file = path.to_string();
        sheet.letter('o', t!("tui.openEditor"), move |app| app.open_file(&file, 1));
        sheet
    }
    /// What only this goal changed in a file.
    pub fn goal_file_sheet(&mut self, goal: &str, path: &str, columns: usize) -> Sheet {
        let mut sheet = Sheet::new(clean::line(path.rsplit('/').next().unwrap_or(path)));
        sheet.rows.push(Row::one(clean::whole_line(path), FAINT).indent(2));
        sheet.rows.push(Row::default());
        match self.read::<Json>(&format!("/api/goals/{goal}/changes?path={}", door::quoted(path))) {
            Ok(Some(answer)) => {
                let files: Vec<FileDiff> = serde_json::from_value(answer.get("files").cloned().unwrap_or_else(|| json!([Json::clone(&answer)]))).unwrap_or_default();
                for file in files {
                    if file.binary {
                        sheet.rows.push(Row::one(t!("goal.binary"), SOFT).indent(2));
                    }
                    sheet.rows.extend(talk::difference(&file.text(), path, columns, 20_000));
                    if file.left > 0.0 {
                        sheet.rows.push(Row::one(t!("goal.linesLeft", count = file.left), FAINT).indent(2));
                    }
                }
            }
            Ok(None) => sheet.rows.push(Row::one(t!("goal.loading"), FAINT).indent(2)),
            Err(why) => sheet.rows.extend(lines(&t!("goal.changesFailed", why = why), MINUS, columns)),
        }
        sheet
    }

    pub fn history_sheet(&mut self, columns: usize) -> Sheet {
        let mut sheet = Sheet::new(t!("change.history"));
        self.look_at(vec![".git".into()]);
        let chat = self.chat.as_ref().map(|chat| format!("chat={chat}")).unwrap_or_default();
        let way = self.git_way("history", &chat);
        match self.read::<History>(&way) {
            Ok(Some(history)) => {
                for commit in &history.commits {
                    let id = commit.id.clone();
                    let own = commit.own == Some(true);
                    let subject = cut(&clean::line(&commit.subject), columns.saturating_sub(34));
                    sheet.rows.push(Row::new(vec![span(if own { "╼ " } else { "  " }, crate::look::Style::new(Paint::Cord)), span(subject, INK), span(format!("  {}", cut(&clean::line(&commit.author), 16)), FAINT)]).end(vec![span(words::moment(commit.at as i64, self.now), FAINT)]).press(on(move |app| app.open_page(Page::Commit(id.clone())))));
                }
                if history.more {
                    sheet.rows.push(Row::one(t!("change.moreCommits"), FAINT).indent(2));
                }
            }
            Ok(None) => sheet.rows.push(Row::one(t!("goal.loading"), FAINT).indent(2)),
            Err(why) => sheet.rows.extend(lines(&why, MINUS, columns)),
        }
        sheet
    }
    pub fn commit_sheet(&mut self, id: &str, columns: usize) -> Sheet {
        let mut sheet = Sheet::new(id.get(..10).unwrap_or(id));
        let way = self.git_way(&format!("history/{id}"), "");
        match self.read::<Json>(&way) {
            Ok(Some(answer)) => {
                let list = if answer.is_array() { Json::clone(&answer) } else { answer["files"].clone() };
                let files: Vec<Listed> = serde_json::from_value(list).unwrap_or_default();
                for file in files {
                    let (path, from, commit) = (file.path.clone(), file.from.clone(), id.to_string());
                    sheet.rows.push(Row::new(vec![how(&file), span(cut_middle(&clean::whole_line(&file.path), columns.saturating_sub(16)), INK)]).end(talk::counts(file.added.zip(file.removed))).press(on(move |app| app.open_page(Page::Diff { path: path.clone(), from: from.clone(), commit: Some(commit.clone()) }))));
                }
            }
            Ok(None) => sheet.rows.push(Row::one(t!("goal.loading"), FAINT).indent(2)),
            Err(why) => sheet.rows.extend(lines(&why, MINUS, columns)),
        }
        let _ = BOLD;
        sheet
    }
}
