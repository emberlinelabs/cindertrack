//! A chat that is not there yet, and what a terminal cannot show itself.

use super::{App, Focus, Press, menu::{self, Menu, item}, on, panel::Page, stats::of_goal};
use crate::{
    clean,
    door::quoted,
    keys::{Code, Key},
    look::{FAINT, INK, Paint, SOFT, STRONG, Style},
    screen::{Canvas, Rect, width},
    shapes::*,
    t,
    text::{cut, lines},
    words,
};
use serde_json::{Value as Json, json};
use std::rc::Rc;

impl App {
    /// What is wanted, and under it where and how, which mostly stays as it was.
    pub fn draw_new(&mut self, canvas: &mut Canvas, area: Rect) {
        let columns = area.w.min(96);
        let middle = Rect { x: area.x + (area.w - columns) / 2, w: columns, ..area };
        let says = self.new_lines();
        let below = says.len() as u16 + 2;
        // The box in the middle, for it is what one is here for.
        let height = (area.h / 2).clamp(8.min(area.h), 14);
        let top = area.y + (area.h.saturating_sub(height + below)) / 3;
        let part = Rect { y: top, h: height, ..middle };
        let talk = Rect::new(area.x, area.y, area.w, top - area.y);
        // It is measured first, for it grows with what is written.
        let foot = Rect { y: top + 2, h: height, ..part };
        let tall = self.draw_box(canvas, foot, None);
        canvas.fill(foot, Style::default().on(Paint::Ground));
        self.hits.retain(|(at, _)| !(foot.y..foot.foot()).contains(&at.y) || !foot.has(at.x, at.y));
        let place = Rect { h: tall, ..foot };
        // It keeps two lines for itself, or it would show one line of however many.
        self.draw_box(canvas, Rect { y: foot.y - 2, h: tall + 2, ..foot }, None);
        self.areas.talk = talk;
        self.areas.foot = place;
        canvas.put(middle.x + 3, top, middle.end(), &t!("frame.hello"), STRONG);
        let mut y = place.foot() + 1;
        let names = says.iter().map(|(name, ..)| width(name)).max().unwrap_or(0) as u16 + 2;
        let is_here = self.focus == Focus::Talk && self.over.is_empty();
        self.new.chosen = self.new.chosen.min(says.len() - 1);
        for (index, (name, value, why, press)) in says.into_iter().enumerate() {
            if y >= area.foot() {
                break;
            }
            if is_here && index == self.new.chosen {
                canvas.ground(Rect::new(middle.x + 1, y, middle.w - 2, 1), Paint::Lift);
                canvas.put(middle.x + 1, y, middle.end(), "▎", Style::new(Paint::FireText));
            }
            canvas.put(middle.x + 3, y, middle.end(), &name, FAINT);
            let x = canvas.put(middle.x + 3 + names, y, middle.end(), &cut(&value, 40), INK);
            canvas.put(x + 2, y, middle.end() - 1, &cut(&why, usize::from(middle.end().saturating_sub(x + 3))), FAINT);
            self.hits.push((Rect::new(middle.x, y, middle.w, 1), press));
            y += 1;
        }
        if y + 1 < area.foot() {
            self.draw_trust(canvas, Rect::new(middle.x + 2, y + 1, middle.w - 2, 1));
        }
    }
    /// Where and how, one line each: what it is, what holds, what that means, and what a press does.
    fn new_lines(&mut self) -> Vec<(String, String, String, Press)> {
        let id = self.new.project.clone();
        let mut says = vec![(t!("frame.project"), self.store.project(&id).map_or_else(|| t!("frame.noProject"), |project| clean::line(&project.name)), String::new(), on(App::open_projects))];
        let state = if id.is_empty() { None } else { self.read::<ProjectState>(&format!("/api/projects/{}", quoted(&id))).ok().flatten() };
        // A folder of its own is a worktree: without a repository there is none.
        let has_git = state.as_ref().is_none_or(|state| state.repository);
        let is_own = self.new.own_folder && has_git;
        if has_git {
            says.push((t!("frame.where"), t!(if is_own { "frame.inOwn" } else { "frame.inProject" }), t!(if is_own { "frame.inOwnWhy" } else { "frame.inProjectWhy" }), on(|app| app.new.own_folder = !app.new.own_folder)));
        }
        if is_own {
            let from = self.new.from.as_deref().map(|from| from.trim_start_matches("refs/heads/").trim_start_matches("refs/remotes/").to_string()).or(state.and_then(|state| state.branch.clone()));
            says.push((t!("tui.fromBranch"), from.map(|from| clean::line(&from)).unwrap_or_default(), String::new(), on(App::choose_from)));
        }
        let settings = self.project_settings();
        let its = settings.as_deref().and_then(level_in);
        let own = self.own_level(its.as_deref());
        let is_own_level = own.is_some();
        let level = own.or(its);
        let cost = settings.as_ref().zip(level.as_ref()).and_then(|(settings, level)| settings.costs.get(level).copied());
        let why = cost.map(|cost| if cost < 0.001 { t!("frame.levelCostsLess", share = words::share(0.001)) } else { t!("frame.levelCosts", share = words::share(cost)) });
        says.push((t!("frame.level"), level.map(|level| level_name(&level, settings.as_deref())).unwrap_or_default(), words::facts(is_own_level.then(|| t!("box.ofThisChat")).into_iter().chain(why)), on(App::open_level)));
        says
    }
    fn project_settings(&mut self) -> Option<Rc<Settings>> {
        let way = if self.new.project.is_empty() { "/api/settings".into() } else { format!("/api/settings?project={}", quoted(&self.new.project)) };
        self.read::<Settings>(&way).ok().flatten()
    }
    /// From which branch its folder is cut.
    fn choose_from(&mut self) {
        #[derive(Default, serde::Deserialize)]
        #[serde(default)]
        struct Branch {
            r#ref: String,
            name: String,
            remote: Option<String>,
            at: f64,
        }
        #[derive(Default, serde::Deserialize)]
        #[serde(default)]
        struct Branches {
            branches: Vec<Branch>,
        }
        self.get(format!("/api/projects/{}/git/branches", quoted(&self.new.project)), |app, answer: Result<Branches, _>| {
            let mut all = match answer { Ok(all) => all.branches, Err(why) => return app.failed(&why) };
            // What chats have made for themselves comes after what people have.
            all.sort_by_key(|branch| branch.name.starts_with("goal/"));
            let now = app.now;
            let mut items = vec![item(t!("frame.checkedOut"), |app| app.new.from = None).on(app.new.from.is_none())];
            items.extend(all.into_iter().map(|branch| {
                let name = branch.remote.as_ref().map_or(branch.name.clone(), |remote| format!("{remote}/{}", branch.name));
                let is_on = app.new.from.as_ref() == Some(&branch.r#ref);
                item(clean::line(&name), move |app| app.new.from = Some(branch.r#ref.clone())).fact(words::ago(branch.at as i64, now).0).on(is_on)
            }));
            app.open_menu(Menu::new(t!("tui.fromBranch"), items).find(t!("frame.findBranch")));
        });
    }
    /// The lines of a new chat by keys.
    pub fn key_new(&mut self, key: Key) -> bool {
        let count = self.new_lines().len();
        match key.code {
            Code::Up if self.new.chosen == 0 => self.focus = Focus::Box,
            Code::Up => self.new.chosen -= 1,
            Code::Down => self.new.chosen = (self.new.chosen + 1).min(count - 1),
            Code::Enter | Code::Left | Code::Right => {
                let press = self.new_lines().swap_remove(self.new.chosen.min(count - 1)).3;
                press.go(self);
            }
            Code::Esc => self.focus = Focus::Box,
            _ => return false,
        }
        true
    }
    /// Fetches a repository into a new folder beside the project, and takes it as the project once it is whole.
    fn ask_address(&mut self) {
        let beside = self.store.project(&self.new.project).and_then(|project| std::path::Path::new(&project.path).parent().map(|parent| parent.to_string_lossy().into_owned())).unwrap_or_else(|| self.known.home.clone());
        let note = lines(&t!("frame.fetchInto", folder = self.short_path(&beside)), SOFT, 60);
        self.open_menu(Menu { text: note, ..Menu::prompt(t!("frame.repositoryAddress"), "", "https://github.com/…", move |app, address| {
            app.post("/api/projects".into(), json!({ "kind": "clone", "address": address.trim(), "parent": beside }), |app, answer: Result<Json, _>| match answer {
                Ok(said) => {
                    app.fetching = said["clone"]["id"].as_str().map(str::to_string);
                    app.say(t!("frame.fetching"), false);
                }
                Err(why) => app.failed(&why),
            });
        }) });
    }
    /// Told whenever the projects are others: what is being fetched may be whole.
    pub fn hear_clones(&mut self, clones: &[CloneLine]) {
        let Some(one) = self.fetching.as_ref().and_then(|id| clones.iter().find(|one| one.id == *id)) else { return };
        match one.state.as_str() {
            "done" => {
                let project = one.project_id.clone().unwrap_or_default();
                self.fetching = None;
                if self.chat.is_none() {
                    self.choose_project(&project);
                }
            }
            "failed" => {
                let (address, why) = (clean::line(&one.address), clean::text(&one.text));
                self.fetching = None;
                self.open_text(&t!("frame.fetchFailed", address = address), &why, "");
            }
            "running" => self.say(words::facts([Some(t!("frame.fetching")), one.share.map(words::share)].into_iter().flatten()), false),
            _ => {}
        }
    }
    /// The level that was chosen for this chat alone, where it is another than the project's.
    fn own_level(&self, its: Option<&str>) -> Option<String> {
        self.new.level.as_ref().filter(|(project, level)| *project == self.new.project && Some(level.as_str()) != its).map(|(_, level)| level.clone())
    }
    pub fn open_level(&mut self) {
        let settings = self.project_settings();
        let costs = settings.as_ref().map(|settings| settings.costs.clone()).unwrap_or_default();
        let its = settings.as_deref().and_then(level_in).unwrap_or_default();
        let own = self.own_level(Some(&its));
        let now = own.clone().unwrap_or(its.clone());
        // One made of single choices stands in the settings, and can only be gone back to.
        let mut items: Vec<menu::Item> = ["plain", "saver", "balanced", "thorough", "own"].into_iter().filter(|level| *level != "own" || its == "own").map(|level| {
            let is_its = its == level;
            item(t!(&format!("frame.levels.{level}")), move |app| app.new.level = (!is_its).then(|| (app.new.project.clone(), level.to_string()))).fact(costs.get(level).map(|cost| of_goal(*cost)).unwrap_or_default()).on(now == level)
        }).collect();
        let flows = settings.map(|settings| settings.values["workflows"].clone()).unwrap_or_default();
        items.extend(flows.as_array().into_iter().flatten().map(|flow| {
            let level = format!("{FLOW}{}", flow["id"].as_str().unwrap_or_default());
            let (is_its, is_now) = (its == level, now == level);
            item(clean::line(flow["name"].as_str().unwrap_or_default()), move |app| app.new.level = (!is_its).then(|| (app.new.project.clone(), level.clone()))).note(super::settings::flow_steps(flow)).on(is_now)
        }));
        if let Some(level) = own.filter(|_| !self.new.project.is_empty()) {
            let flow = flows.as_array().into_iter().flatten().find(|flow| level.strip_prefix(FLOW) == flow["id"].as_str()).cloned();
            let set = flow.map_or_else(|| json!({ "level": level }), |flow| json!({ "workflow": flow }));
            let body = json!({ "project": self.new.project, "set": set });
            items.push(menu::head(t!("box.ofThisChat")));
            items.push(item(t!("frame.levelForProject"), move |app| app.set_setting(body.clone())));
        }
        self.open_menu(Menu::new(t!("frame.level"), items));
    }
    pub fn set_setting(&mut self, body: Json) {
        let project = body["project"].as_str().unwrap_or_default().to_string();
        self.post("/api/settings".into(), body, move |app, answer: Result<Settings, _>| match answer {
            Ok(settings) => {
                // Then it is chosen no longer for one chat alone, whatever the project is set to later.
                app.new.level.take_if(|(of, level)| *of == project && level_in(&settings).as_ref() == Some(level));
                let moved = settings.moved.clone();
                app.known.settings.insert(project, settings);
                app.dress();
                app.is_other("/api/settings");
                if let Some(moved) = moved {
                    app.say(t!(&format!("settings.work.moved.{moved}")), false);
                }
            }
            Err(why) => app.say(t!("box.notDone", reason = words::said(&why.text)), true),
        });
    }

    pub fn open_projects(&mut self) {
        let mut projects = self.store.projects.clone();
        let last = |id: &str| self.known.projects.iter().find(|project| project.id == id).and_then(|project| project.last_at).unwrap_or(0.0);
        projects.sort_by(|a, b| last(&b.id).total_cmp(&last(&a.id)).then(a.name.cmp(&b.name)));
        let mut items: Vec<menu::Item> = projects.iter().filter(|project| !project.missing).map(|project| {
            let id = project.id.clone();
            item(clean::line(&project.name), move |app| app.choose_project(&id)).note(self.short_path(&project.path)).on(project.id == self.new.project)
        }).collect();
        items.push(item(t!("frame.otherFolder"), |app| {
            let here = std::env::current_dir().map(|here| here.to_string_lossy().into_owned()).unwrap_or_default();
            app.open_menu(Menu::prompt(t!("frame.otherFolder").trim_end_matches('…'), here, "", |app, text| app.post("/api/projects".into(), json!({ "kind": "folder", "path": text.trim() }), |app, answer: Result<Json, _>| match answer {
                Ok(made) => app.choose_project(made["project"]["id"].as_str().unwrap_or_default()),
                Err(why) => app.say(t!("box.notDone", reason = words::said(&why.text)), true),
            })));
        }));
        items.push(item(t!("frame.fromAddress"), App::ask_address));
        self.open_menu(Menu::new(t!("frame.project"), items).find(t!("list.finder.projects")));
    }
    /// The words that stand there come along.
    fn choose_project(&mut self, id: &str) {
        let before = format!("new:{}", self.new.project);
        self.new.project = id.into();
        self.new.from = None;
        self.new.agent = None;
        self.new.options = None;
        let after = format!("new:{id}");
        if before != after && let Some(draft) = self.boxes.remove(&before) {
            if self.boxes.get(&after).is_none_or(|draft| draft.is_empty()) { self.boxes.insert(after, draft); } else { self.boxes.insert(before, draft); }
        }
        self.focus = Focus::Box;
    }
    pub fn short_path(&self, path: &str) -> String {
        clean::line(&super::talk::below(path, &self.known.home).map_or(path.to_string(), |rest| format!("~{rest}")))
    }

    // What is read at length

    pub fn open_text(&mut self, title: &str, text: &str, name: &str) {
        let rows: Rc<Vec<String>> = Rc::new(clean::text(text.trim_end()).lines().map(str::to_string).collect());
        self.open_page(Page::Text { title: title.into(), rows, name: name.into() });
    }
    /// What a command in the background has printed up to now.
    pub fn open_printed(&mut self, chat: &str, id: &str) {
        #[derive(serde::Deserialize)]
        struct Printed {
            command: String,
            text: String,
            file: Option<String>,
            #[serde(default)]
            untold: bool,
            #[serde(default, rename = "testsOver")]
            tests_over: Option<f64>,
        }
        let agent = self.agent_name(chat);
        self.get(format!("/api/chats/{chat}/background/{id}"), move |app, printed: Result<Printed, crate::door::Refused>| match printed {
            Ok(Printed { command, text, file, untold, tests_over }) => {
                let text = if text.trim().is_empty() { t!("act.nothingYet") } else { text };
                let notes = [tests_over.map(|over| t!("chat.testsOver", share = words::share(over))), file.map(|file| t!("act.from", file = file)), untold.then(|| t!("act.untold", agent = agent))];
                let all: Vec<String> = std::iter::once(command).chain(notes.into_iter().flatten()).chain(["".into(), text]).collect();
                app.open_text(&t!("act.output"), &all.join("\n"), "");
            }
            Err(why) => app.say(t!("box.notDone", reason = words::said(&why.text)), true),
        });
    }
    /// All of an output that was too long for its row.
    pub fn open_whole(&mut self, item: &str) {
        let Some(chat) = self.chat.clone() else { return };
        #[derive(serde::Deserialize)]
        struct Piece {
            text: String,
            next: Option<u64>,
        }
        let door = self.door.clone();
        let item = item.to_string();
        self.later(move || {
            let (mut all, mut from) = (String::new(), 0);
            // More than anybody reads in a terminal is not brought.
            while all.len() < 4_000_000 {
                let piece: Piece = door.ask("GET", &format!("/api/chats/{chat}/whole/{item}?from={from}"), None)?;
                all += &piece.text;
                let Some(next) = piece.next else { break };
                from = next;
            }
            Ok(all)
        }, |app, whole: Result<String, crate::door::Refused>| match whole {
            Ok(text) => app.open_text(&t!("act.output"), &text, ""),
            Err(why) => app.say(t!("box.notDone", reason = words::said(&why.text)), true),
        });
    }
    pub fn open_goal_file(&mut self, goal: &str, path: &str) {
        self.open_page(Page::GoalFile { goal: goal.into(), path: path.into() });
    }
    /// The places that have pages of their own.
    pub fn more_doings(&mut self) -> Vec<menu::Item> {
        let mut all = Vec::new();
        if self.restart().is_some_and(|restart| restart.can) {
            all.push(item(t!("frame.startAgain"), App::start_again));
        }
        let newer = self.newer_agents();
        if newer > 0 {
            all.push(item(t!("settings.versions.out", count = newer), App::open_newer));
        }
        if !self.project_id().is_empty() {
            let trust = self.trust().map(|trust| trust.state.clone()).filter(|state| state != "none");
            if let Some(state) = trust {
                all.push(item(if state == "open" { t!("trust.head") } else { t!("trust.line") }, |app| app.open_page(Page::Trust)));
            }
            all.push(item(t!("change.files"), App::open_changes).fact("^O"));
            all.push(item(t!("change.asideList"), App::open_asides));
            all.push(item(t!("change.trees"), |app| app.open_page(Page::Trees)));
            all.push(item(t!("box.suggestFiles"), App::open_files));
            all.push(item(t!("file.findName"), App::find_file).fact("^F"));
            all.push(item(t!("tui.writeOutside"), App::write_outside));
            all.push(item(t!("shell.new"), |app| app.new_shell(None)));
            all.push(item(t!("list.commands.name"), App::open_commands));
            all.push(item(t!("browser.servers"), |app| app.open_page(Page::Servers)));
            all.push(item(t!("chat.takeOut.in"), App::take_in));
        }
        all.push(item(t!("tui.terminals"), |app| app.open_page(Page::Shells)));
        all.push(item(t!("surface.ones"), |app| app.open_page(Page::Surfaces)));
        all.push(item(t!("outside.name"), |app| app.open_page(Page::Outside)));
        all.push(item(t!("schedule.name"), App::open_schedules));
        all.push(item(t!("schedule.new"), App::new_schedule));
        all.push(item(t!("stats.name"), |app| app.open_page(Page::Stats)));
        all.push(item(t!("settings.name"), App::open_settings));
        all.push(item(t!("settings.devices.showCode"), App::show_code));
        all.push(item(t!("settings.machines.name"), |app| app.open_page(Page::Machines)));
        all
    }
}

/// Before the id of a workflow of the person's own, where one stands in the place of a level.
pub const FLOW: &str = "flow:";
/// The level that holds, or the workflow.
fn level_in(settings: &Settings) -> Option<String> {
    settings.values["workflow"]["id"].as_str().map(|id| format!("{FLOW}{id}")).or_else(|| settings.values["level"].as_str().map(str::to_string))
}
fn level_name(level: &str, settings: Option<&Settings>) -> String {
    let Some(id) = level.strip_prefix(FLOW) else { return t!(&format!("frame.levels.{level}")) };
    let flows = settings.and_then(|settings| settings.values["workflows"].as_array());
    // One that was deleted meanwhile has no name, and the core will refuse it.
    flows.into_iter().flatten().find(|flow| flow["id"] == id).and_then(|flow| flow["name"].as_str()).map_or_else(|| t!("settings.flow.one"), clean::line)
}
