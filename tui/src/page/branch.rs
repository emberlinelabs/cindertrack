//! What belongs to a branch and not to one file: its pull request, a merge that stands half done, what was put aside, and the worktrees of the project.

use super::{App, menu::{Menu, item}, on, panel::{Page, Sheet}};
use crate::{
    clean,
    door::{Refused, quoted},
    look::{BOLD, FAINT, FIRE, INK, MINUS, PLUS, SOFT},
    shapes::*,
    t,
    text::{Row, cut, cut_middle, lines, span},
    words,
};
use serde::Deserialize;
use serde_json::{Value as Json, json};

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct Check {
    state: String,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Request {
    number: Option<u64>,
    state: String,
    address: String,
    title: String,
    draft: bool,
    commit: String,
    review: Option<String>,
    checks: Vec<Check>,
    mergeable: Option<bool>,
    when_ready: bool,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct Hub {
    request: Option<Request>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct Aside {
    id: String,
    at: f64,
    files: Vec<String>,
    branch: Option<String>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct Asides {
    aside: Vec<Aside>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Lodger {
    title: String,
    is_away: bool,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Tree {
    folder: String,
    branch: Option<String>,
    main: bool,
    missing: bool,
    changed: Option<f64>,
    chats: Vec<Lodger>,
    goals: Vec<String>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct Trees {
    worktrees: Vec<Tree>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct Named {
    title: String,
    name: String,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct Loss {
    files: Vec<String>,
    commits: Vec<Named>,
    repositories: Vec<String>,
    running: Vec<Named>,
    busy: Option<String>,
    locked: bool,
    token: String,
}
/// What is written of a pull request, kept until it is made.
#[derive(Clone, Default)]
pub struct Order {
    branch: String,
    commit: String,
    into: String,
    title: String,
    text: String,
    draft: bool,
}

fn some<S: AsRef<str>>(all: &[S]) -> String {
    let text = words::facts(all.iter().take(8).map(|one| clean::line(one.as_ref())));
    if all.len() > 8 { text + "…" } else { text }
}
fn name_of(folder: &str) -> &str {
    folder.trim_end_matches('/').rsplit('/').next().unwrap_or(folder)
}

impl App {
    /// The request of the open branch as one line under its name, or the way to make one.
    pub fn request_rows(&mut self, branch: &str, head: Option<&str>, base: Option<&str>, columns: usize) -> Vec<Row> {
        let way = self.git_way("request", &format!("branch={}", quoted(branch)));
        // Without GitHub there is nothing to say, and everything else still works.
        let Some(hub) = self.read::<Hub>(&way).ok().flatten() else { return vec![] };
        let Some(request) = hub.request.clone().filter(|request| request.number.is_some()) else {
            let is_asked = hub.request.is_none();
            let (Some(head), Some(base)) = (head, base.filter(|base| is_asked && base.rsplit('/').next() != Some(branch))) else { return vec![] };
            let order = Order { branch: branch.into(), commit: head.into(), into: base.trim_start_matches("refs/heads/").trim_start_matches("refs/remotes/").trim_start_matches("origin/").into(), ..Order::default() };
            return vec![Row::one(t!("change.newRequest"), SOFT).indent(2).press(on(move |app| {
                if app.order.branch != order.branch || app.order.commit != order.commit {
                    let (title, text, draft) = (std::mem::take(&mut app.order.title), std::mem::take(&mut app.order.text), app.order.draft);
                    app.order = if app.order.branch == order.branch { Order { title, text, draft, ..order.clone() } } else { order.clone() };
                }
                app.open_page(Page::Request);
            }))];
        };
        let count = |state: &str| request.checks.iter().filter(|check| check.state == state).count();
        let (failing, running, passing) = (count("failing"), count("running"), count("passing"));
        let checks = if failing > 0 { t!("change.request.failing", count = failing) } else if running > 0 { t!("change.request.running", count = running) } else if passing > 0 { t!("change.request.passing", count = passing) } else { String::new() };
        let state = match request.state.as_str() { "merged" | "closed" => t!(&format!("change.request.{}", request.state)), _ if request.draft => t!("change.request.draft"), _ => String::new() };
        let review = request.review.as_ref().map(|review| t!(&format!("change.request.{review}"))).unwrap_or_default();
        let conflicts = if request.state == "open" && request.mergeable == Some(false) { t!("change.request.conflicts") } else { String::new() };
        let ready = if request.when_ready { t!("change.request.whenReady") } else { String::new() };
        let facts = words::facts([state, checks, review, conflicts, ready].into_iter().filter(|text| !text.is_empty()));
        let title = cut(&format!("#{} {}", request.number.unwrap_or(0), clean::line(&request.title)), columns.saturating_sub(crate::screen::width(&facts) + 4).max(12));
        vec![Row::new(vec![span(title, INK), span(format!("  {facts}"), if failing > 0 { MINUS } else { SOFT })]).indent(2).press(on(move |app| app.open_request(&request, running > 0)))]
    }
    fn open_request(&mut self, request: &Request, is_running: bool) {
        let address = request.address.clone();
        let mut items = vec![item(t!("change.request.open"), move |app| app.browse(&address))];
        if request.state == "open" && request.mergeable != Some(false) && !request.when_ready {
            let (number, commit) = (request.number, request.commit.clone());
            items.push(item(t!(if is_running { "change.request.mergeWhenReady" } else { "change.request.merge" }), move |app| {
                let commit = commit.clone();
                app.get(app.git_way("request/ways", ""), move |app, answer: Result<Json, Refused>| {
                    let ways = answer.ok().and_then(|said| said["ways"].as_array().cloned()).unwrap_or_default();
                    let items = ways.iter().filter_map(Json::as_str).filter(|way| matches!(*way, "merge" | "squash" | "rebase")).map(|way| {
                        // Only ever exactly this commit.
                        let body = json!({ "number": number, "commit": commit, "way": way, "whenReady": is_running });
                        item(t!(&format!("change.way.{way}")), move |app| app.git_do("request/merge", body.clone(), |app, said| match said["state"].as_str() {
                            Some("refused" | "failed") => app.open_text(&t!("tui.requestRefused"), said["said"].as_str().unwrap_or_default(), ""),
                            Some("waiting") => app.say(words::upper_first(&t!("change.request.whenReady")), false),
                            Some("merged") => app.say(words::upper_first(&t!("change.request.merged")), false),
                            Some("no-gh") => app.say(words::said("gh is not installed"), true),
                            Some("signed-out") => app.say(words::said("gh is not signed in: gh auth login"), true),
                            // It was sent, and GitHub did not say what came of it.
                            _ => app.say(t!("tui.notKnown"), true),
                        }))
                    }).collect();
                    app.open_menu(Menu::new(t!("change.request.merge"), items));
                });
            }));
        }
        self.open_menu(Menu::new(cut(&clean::line(&request.title), 60), items));
    }
    pub fn request_sheet(&mut self, columns: usize) -> Sheet {
        let mut sheet = Sheet::new(t!("change.newRequest").trim_end_matches('…'));
        let order = self.order.clone();
        let wide = columns.min(92);
        let mut line = |name: String, value: String, press: super::Press| {
            let is_empty = value.is_empty();
            sheet.rows.push(Row::one(name, SOFT).indent(2));
            sheet.rows.push(Row::one(if is_empty { "…".into() } else { cut(&value, wide) }, if is_empty { FAINT } else { INK }).indent(2).press(press));
            sheet.rows.push(Row::default());
        };
        line(t!("change.requestTitle"), clean::line(&order.title), on(|app| {
            let now = app.order.title.clone();
            app.open_menu(Menu::prompt(t!("change.requestTitle"), now, "", |app, text| app.order.title = text.trim().into()));
        }));
        line(t!("change.requestText"), clean::line(&order.text), on(|app| {
            let now = app.order.text.clone();
            app.open_menu(Menu { tall: 10, foot: vec![("⏎".into(), t!("tui.done")), ("^J".into(), t!("keys.does.newLine"))], ..Menu::prompt(t!("change.requestText"), now, "", |app, text| app.order.text = text.trim_end().into()).may_be_empty() });
        }));
        let mark = if order.draft { "[x] " } else { "[ ] " };
        sheet.rows.push(Row::new(vec![span(mark, if order.draft { INK } else { FAINT }), span(t!("change.request.draft"), INK)]).indent(2).press(on(|app| app.order.draft ^= true)));
        sheet.rows.push(Row::default());
        sheet.rows.push(Row::one(t!("change.makeRequest", into = clean::line(&order.into)), if order.title.is_empty() { FAINT } else { INK.with(BOLD) }).indent(2).press(on(App::make_request)));
        sheet
    }
    fn make_request(&mut self) {
        let order = self.order.clone();
        if order.title.is_empty() {
            return self.say(t!("tui.isMissing", name = t!("change.requestTitle")), true);
        }
        self.git_do("request", json!({ "branch": order.branch, "commit": order.commit, "into": order.into, "title": order.title, "text": order.text, "draft": order.draft }), |app, said| match said["state"].as_str() {
            Some("made" | "by-hand") => {
                app.order = Order::default();
                app.close_page();
                match said["address"].as_str() {
                    // `gh` could not make it: this page makes it by hand.
                    Some(address) if said["state"] == "by-hand" => app.browse(address),
                    Some(address) => app.say(clean::line(address), false),
                    None => {}
                }
            }
            _ => app.say_trouble(&said, String::new()),
        });
    }

    /// A merge or the like that stands half done: how to go on, and how to give it up.
    pub fn half_rows(&mut self, busy: &str, conflicts: &[String], columns: usize) -> Vec<Row> {
        let half = t!(&format!("change.half.{busy}"));
        let says = if conflicts.is_empty() { half.clone() } else { t!("change.halfConflict", count = conflicts.len(), half = half.as_str(), files = some(conflicts)) };
        let mut rows: Vec<Row> = lines(&says, FIRE, columns).into_iter().map(|row| row.indent(2)).collect();
        let solved = conflicts.to_vec();
        rows.push(Row::one(t!("change.goOn"), INK).indent(2).press(on(move |app| app.git_do("go-on", json!({ "solved": solved }), |app, said| {
            if said["state"] == "half" { app.say(t!("change.stuck.conflict", files = some(&strings(&said["files"]))), true) } else { app.say_trouble(&said, t!("tui.done")) }
        }))));
        if !conflicts.is_empty() && self.chat.is_some() {
            let words = t!("change.solve", half = half, files = some(conflicts));
            rows.push(Row::one(t!("change.letFix"), INK).indent(2).press(on(move |app| {
                // Into the box, where it is read before it goes.
                let name = app.box_name();
                app.put_ahead(&name, &words, vec![]);
                app.close_page();
            })));
        }
        rows.push(Row::one(t!("change.giveUp"), INK).indent(2).press(on(|app| {
            app.open_menu(Menu::ask(t!("change.giveUpAsk"), lines(&t!("change.giveUpWhy"), SOFT, 64), t!("list.keep"), t!("change.giveUp"), |app| app.git_do("give-up", json!({}), |app, said| app.say_trouble(&said, t!("tui.done")))));
        })));
        rows
    }

    pub fn open_asides(&mut self) {
        self.open_page(Page::Asides);
    }
    pub fn asides_sheet(&mut self, columns: usize) -> Sheet {
        let mut sheet = Sheet::new(t!("change.asideList"));
        let way = self.git_way("aside", "");
        let all = match self.read::<Asides>(&way) {
            Ok(Some(all)) => all,
            Ok(None) => return Sheet { rows: vec![Row::one(t!("goal.loading"), FAINT).indent(2)], ..sheet },
            Err(why) => return Sheet { rows: lines(&why, MINUS, columns), ..sheet },
        };
        for one in &all.aside {
            let from = one.branch.as_ref().map_or_else(|| t!("change.noBranchShort"), |branch| t!("change.asideFrom", branch = clean::line(branch)));
            let (id, files) = (one.id.clone(), one.files.clone());
            sheet.rows.push(Row::new(vec![span(cut(&some(&one.files), columns / 2), INK), span(format!("  {}", cut_middle(&from, columns / 3)), FAINT)]).end(vec![span(words::moment(one.at as i64, self.now), FAINT)]).indent(2).press(on(move |app| {
                let (back, drop, files) = (format!("aside/{id}/back"), format!("aside/{id}/drop"), files.clone());
                app.open_menu(Menu::new(some(&files), vec![
                    item(t!("tui.bringBack"), move |app| app.git_do(&back, json!({}), |app, said| match said["state"].as_str() {
                        Some("conflict") => app.say(t!("change.asideConflict", files = some(&strings(&said["files"]))), true),
                        _ => app.say(t!("change.asideBack"), false),
                    })),
                    item(t!("change.dropNow"), move |app| {
                        let drop = drop.clone();
                        app.open_menu(Menu::ask(t!("change.dropAsk"), lines(&t!("change.dropWhy", files = some(&files)), SOFT, 64), t!("list.keep"), t!("change.dropNow"), move |app| app.git_do(&drop, json!({}), |_, _| {})));
                    }).danger(),
                ]));
            })));
        }
        if all.aside.is_empty() {
            sheet.rows.push(Row::one(t!("change.noAside"), SOFT).indent(2));
            sheet.rows.extend(lines(&t!("change.asideHint"), FAINT, columns.min(72)).into_iter().map(|row| row.indent(2)));
        }
        sheet.rows.push(Row::default());
        sheet.rows.push(Row::one(t!("change.putAllAside"), INK).indent(2).press(on(|app| app.git_do("aside", json!({}), |app, _| app.say(t!("change.asideDone"), false)))));
        sheet
    }

    pub fn trees_sheet(&mut self, columns: usize) -> Sheet {
        let mut sheet = Sheet::new(t!("change.trees"));
        let way = self.git_way("worktrees", "");
        let all = match self.read::<Trees>(&way) {
            Ok(Some(all)) => all,
            Ok(None) => return Sheet { rows: vec![Row::one(t!("goal.loading"), FAINT).indent(2)], ..sheet },
            Err(why) => return Sheet { rows: lines(&why, MINUS, columns), ..sheet },
        };
        for tree in &all.worktrees {
            let state = match tree.changed { _ if tree.missing => (t!("change.treeMissing"), MINUS), Some(count) if count > 0.0 => (t!("change.scope.folder"), SOFT), _ => (t!("change.treeClean"), PLUS) };
            let name = if tree.main { t!("change.treeMain") } else { clean::line(name_of(&tree.folder)) };
            let row = Row::new(vec![span(cut_middle(&name, columns / 2), INK), span(format!("  {}", cut_middle(&tree.branch.as_deref().map(clean::line).unwrap_or_default(), columns / 3)), FAINT)]).end(vec![span(if tree.changed.unwrap_or(0.0) > 0.0 { format!("{} {}", t!("change.files"), words::number(tree.changed.unwrap_or(0.0))) } else { state.0 }, state.1)]).indent(2);
            let own = tree.clone();
            sheet.rows.push(if tree.main { row } else { row.press(on(move |app| app.ask_remove_tree(&own))) });
            let who = tree.goals.iter().cloned().chain(tree.chats.iter().filter(|chat| !chat.is_away).map(|chat| chat.title.clone())).collect::<Vec<_>>();
            if !who.is_empty() {
                sheet.rows.push(Row::one(cut(&some(&who), columns.saturating_sub(4)), SOFT).indent(4));
            }
        }
        sheet
    }
    /// What is only there is told before it goes, and the yes is for exactly that.
    fn ask_remove_tree(&mut self, tree: &Tree) {
        let own = tree.clone();
        let way = |what: &str| format!("/api/projects/{}/git/{what}?folder={}", quoted(&self.project_id()), quoted(&tree.folder));
        let (loss, remove) = (way("worktrees/loss"), way("worktrees/remove"));
        self.get(loss, move |app, answer: Result<Json, Refused>| {
            let said = match answer { Ok(said) => said, Err(why) => return app.failed(&why) };
            let loss: Loss = serde_json::from_value(said.get("loss").cloned().unwrap_or(said)).unwrap_or_default();
            let mut texts = Vec::new();
            if loss.locked {
                texts.push(t!("change.loss.locked"));
            }
            let titles = |all: &[Named]| some(&all.iter().map(|one| if one.title.is_empty() { one.name.clone() } else { one.title.clone() }).collect::<Vec<_>>());
            if !loss.files.is_empty() {
                texts.push(t!("change.loss.files", count = loss.files.len(), files = some(&loss.files)));
            }
            if !loss.commits.is_empty() {
                texts.push(t!("change.loss.commits", count = loss.commits.len(), titles = titles(&loss.commits)));
            }
            if !loss.repositories.is_empty() {
                texts.push(t!("change.loss.repositories", files = some(&loss.repositories)));
            }
            if !loss.running.is_empty() {
                texts.push(t!("change.loss.running", names = titles(&loss.running)));
            }
            if let Some(busy) = &loss.busy {
                texts.push(t!(&format!("change.half.{}", clean::line(busy))));
            }
            if let Some(branch) = own.branch.as_ref().filter(|_| !loss.locked) {
                texts.push(t!("change.loss.branch", branch = clean::line(branch)));
            }
            let text = texts.iter().flat_map(|text| lines(text, SOFT, 68)).collect();
            let title = t!("change.removeAsk", name = clean::line(name_of(&own.folder)));
            if loss.locked {
                return app.open_menu(Menu { text, ..Menu::new(title, vec![item(t!("list.keep"), |_| {})]) });
            }
            let (remove, name) = (remove.clone(), clean::line(name_of(&own.folder)));
            app.open_menu(Menu::ask(title, text, t!("list.keep"), t!("change.removeAnyway"), move |app| {
                let name = name.clone();
                app.post(remove.clone(), json!({ "agreed": loss.token }), move |app, answer: Result<Json, Refused>| {
                    app.is_other("/api/projects/");
                    match answer {
                        Ok(said) if said["gone"] == true => app.say(said["branch"]["name"].as_str().map_or_else(|| t!("change.treeGoneOnly", name = name.as_str()), |branch| t!("change.treeGone", name = name.as_str(), branch = clean::line(branch))), false),
                        // Something came to it meanwhile: it is asked about anew.
                        Ok(_) => app.say(t!("tui.lookAgain"), true),
                        Err(why) => app.failed(&why),
                    }
                });
            }));
        });
    }
}
fn strings(value: &Json) -> Vec<String> {
    value.as_array().into_iter().flatten().filter_map(Json::as_str).map(str::to_string).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_hub_that_cannot_be_asked_is_no_request() {
        let of = |text: &str| serde_json::from_str::<Hub>(text).unwrap().request.and_then(|request| request.number);
        assert_eq!([of(r#"{"request":null}"#), of(r#"{"request":{"state":"no-gh"}}"#), of(r#"{"request":{"state":"open","number":7,"checks":[{"name":"x","state":"failing"}]}}"#)], [None, None, Some(7)]);
        assert_eq!(some(&["a"; 10]), "a, a, a, a, a, a, a, a…");
        assert_eq!(name_of("/w/kite/"), "kite");
    }
}
