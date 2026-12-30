//! The settings that mean something in a terminal, those of all projects or of the one that is open, the agents and what a new chat of each begins with,
//! the devices that are signed in, and the other computers.

use super::{App, Press, chat_more::Programs, menu::{self, Menu, item}, on, panel::{Page, Sheet}, shells::Shell, stats::of_goal, write::effort_name};
use crate::{
    clean,
    door::{Refused, quoted},
    look::{BOLD, FAINT, INK, MINUS, SOFT, Style, made},
    shapes::*,
    t,
    text::{Row, cut, lines, padded, span},
    words,
};
use serde::Deserialize;
use serde_json::{Value as Json, json};

const LANGUAGES: [(&str, &str); 16] = [
    ("en", "English"), ("vi", "Tiếng Việt"), ("cs", "Čeština"), ("de", "Deutsch"), ("es", "Español"), ("fr", "Français"), ("he", "עברית"), ("id", "Bahasa Indonesia"), ("it", "Italiano"), ("ja", "日本語"), ("ko", "한국어"),
    ("pt-BR", "Português (Brasil)"), ("ru", "Русский"), ("tr", "Türkçe"), ("zh-CN", "简体中文"), ("zh-TW", "繁體中文"),
];
/// Shares of the week one can be asked at, as in the app.
const CAPS: [f64; 9] = [0.005, 0.01, 0.02, 0.03, 0.05, 0.1, 0.2, 0.3, 0.5];

#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default, rename_all = "camelCase")]
struct Device {
    id: Id,
    name: String,
    seen_at: Option<f64>,
    here: bool,
    rings: bool,
    #[serde(rename = "self")]
    is_self: bool,
}
/// Who wants in over the address that is open to the internet.
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
struct Knocks {
    open: Vec<Knock>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
struct Knock {
    id: Id,
    name: String,
    words: String,
    until: f64,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
pub struct Code {
    pub code: String,
    pub link: String,
    pub until: f64,
    pub picture: String,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default, rename_all = "camelCase")]
pub(super) struct Machine {
    pub(super) id: Id,
    pub(super) name: String,
    host: String,
    /// `app`: a CinderTrack is there. `ssh`: nothing of ours is, and agents run here. None: nobody has chosen yet.
    way: Option<String>,
    state: String,
    seen_at: Option<f64>,
    words: String,
    fingerprint: Option<String>,
    there: Option<There>,
    offers: Option<String>,
    brings: Option<Brings>,
    no_node: Option<String>,
    putting: Option<Putting>,
    callback: Option<Callback>,
    distro: Option<Distro>,
}
/// The Linux systems of a Windows, and the one it goes into.
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
struct Distro {
    all: Vec<String>,
    its: Option<String>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default, rename_all = "camelCase")]
struct Callback {
    address: String,
    is_open: bool,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
struct There {
    version: Option<String>,
    node: Option<String>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
struct Brings {
    node: String,
    bytes: f64,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
struct Putting {
    step: String,
    done: f64,
    all: f64,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
pub(super) struct Machines {
    pub(super) machines: Vec<Machine>,
    hosts: Vec<String>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default, rename_all = "camelCase")]
struct VersionOf {
    id: Id,
    newest: Option<String>,
    is_older: bool,
    command: Option<String>,
    /// It is to be updated, once those before it are through or nothing is at work.
    waits: Option<String>,
    update: Option<Updating>,
    /// Why its last update could not begin.
    why: Option<String>,
}
impl VersionOf {
    fn state(&self) -> &str {
        self.update.as_ref().map_or("", |update| &update.state)
    }
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
struct Updating {
    state: String,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
pub struct Versions {
    agents: Vec<VersionOf>,
}
impl Versions {
    /// Those with a newer version a press can bring, each with its command.
    fn due(&self) -> Vec<(Id, String)> {
        self.agents.iter().filter(|one| one.is_older && one.waits.is_none() && one.state() != "running").filter_map(|one| Some((one.id.clone(), one.command.clone()?))).collect()
    }
    /// What the first of those waits for that are to be updated already.
    fn waits(&self) -> Option<&str> {
        self.agents.iter().find_map(|one| one.waits.as_deref())
    }
    /// How it goes with those that were pressed for, and how it went.
    fn told(&self) -> Vec<(String, Style)> {
        let mut all = Vec::new();
        for one in self.agents.iter().filter(|one| one.waits.is_none()) {
            let id = clean::line(&one.id);
            match (one.state(), &one.why) {
                ("running", _) => all.push((t!("settings.versions.runningIn", id = id), SOFT)),
                (_, Some(why)) => all.push((t!("state.with", what = id, more = t!("chat.couldNot", why = words::said(why))), MINUS)),
                ("failed", _) => all.push((t!("settings.versions.failed", id = id), MINUS)),
                ("same", _) => all.push((t!("state.with", what = id, more = t!("settings.versions.same")), SOFT)),
                _ => {}
            }
        }
        all
    }
    /// What is asked of the core for these, with the commands that were shown.
    fn wish(agents: &[(Id, String)], when: &str) -> Json {
        json!({ "agents": agents.iter().map(|(id, command)| json!({ "id": id, "command": command })).collect::<Vec<_>>(), "when": when })
    }
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
struct NewerAgent {
    id: Id,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
struct NewerAgents {
    agents: Vec<NewerAgent>,
}

/// One setting as a line: what it is, what holds, and what it does, which is said at the foot while the line is chosen.
struct One {
    name: String,
    value: String,
    note: String,
    press: Press,
    /// The setting it is, so that it can be given back.
    of: &'static str,
}
fn one(of: &'static str, name: String, value: String, note: String, press: impl Fn(&mut App) + 'static) -> One {
    One { name, value, note, press: on(press), of }
}
fn yes(is_on: bool) -> String {
    t!(if is_on { "tui.on" } else { "tui.off" })
}

impl App {
    pub fn open_settings(&mut self) {
        self.open_page(Page::Settings);
    }
    fn settings_project(&self) -> Option<Id> {
        Some(self.project_id()).filter(|id| self.settings_here && !id.is_empty())
    }
    fn set(&mut self, set: Json) {
        let mut body = json!({ "set": set });
        if let Some(project) = self.settings_project() {
            body["project"] = json!(project);
        }
        self.set_setting(body);
    }
    /// A choice among a few, each with what it does.
    fn choose(&mut self, title: String, now: &Json, all: Vec<(Json, String, String)>, name: &'static str) {
        let items = all.into_iter().map(|(value, label, note)| item(label, { let value = value.clone(); move |app| app.set(json!({ name: value })) }).note(note).on(value == *now)).collect();
        self.open_menu(Menu::new(title, items));
    }

    pub fn settings_sheet(&mut self, columns: usize) -> Sheet {
        let project = self.settings_project();
        let mut sheet = Sheet::new(t!("settings.name"));
        let path = project.as_ref().map_or("/api/settings".to_string(), |id| format!("/api/settings?project={}", quoted(id)));
        let settings = match self.read::<Settings>(&path) {
            Ok(Some(settings)) => settings,
            Ok(None) => return Sheet { rows: vec![Row::one(t!("settings.loading"), FAINT).indent(2)], ..sheet },
            Err(why) => return Sheet { rows: lines(&t!("settings.loadFailed", why = why), MINUS, columns), ..sheet },
        };
        let whose = project.as_ref().and_then(|id| self.store.project(id)).map_or_else(|| t!("settings.allProjects"), |project| clean::line(&project.name));
        sheet.beside = vec![span(whose, SOFT)];
        let of = |name: &str| settings.values[name].clone();
        let mut groups: Vec<(String, Vec<One>)> = Vec::new();

        let level = of("level");
        let (flow, flows) = (of("workflow"), of("workflows"));
        let (now, does) = match flow["name"].as_str() {
            Some(name) => (clean::line(name), flow_steps(&flow)),
            None => level.as_str().map_or_else(Default::default, |level| (t!(&format!("settings.levels.{level}")), t!(&format!("settings.work.does.{level}")))),
        };
        let mut work = vec![one("level", t!("settings.work.level"), now, does, {
            let costs = settings.costs.clone();
            move |app| {
                // Beside each what a goal cost with it, as a share of the week.
                let items = ["plain", "saver", "balanced", "thorough"].map(|one| item(t!(&format!("settings.levels.{one}")), move |app| app.set(json!({ "level": one }))).note(t!(&format!("settings.work.does.{one}"))).fact(costs.get(one).map(|cost| of_goal(*cost)).unwrap_or_default()).on(level == one));
                // They are laid on the page of the app; here one is chosen.
                let own = flows.as_array().into_iter().flatten().map(|one| {
                    let set = json!({ "workflow": one });
                    item(clean::line(one["name"].as_str().unwrap_or_default()), move |app| app.set(set.clone())).note(flow_steps(one)).on(flow["id"].is_string() && flow["id"] == one["id"])
                });
                app.open_menu(Menu::new(t!("settings.work.level"), items.into_iter().chain(own).collect()));
            }
        })];
        for id in ["lean", "land", "read-again", "try-it", "explain"] {
            let skills = of("skills");
            let is_on = skills[id].as_bool().unwrap_or(false);
            let about = settings.skills.iter().find(|skill| skill.id == id);
            let note = about.and_then(|skill| skill.replaced_by.clone()).map_or_else(|| t!(&format!("settings.work.skill.{id}.does")), |path| t!("settings.work.replacedBy", path = clean::line(&path)));
            let tokens = about.map(|skill| format!("  {} {}", words::number(skill.tokens), t!("stats.token"))).unwrap_or_default();
            let name = t!(&format!("settings.work.skill.{id}.name"));
            let name = if about.is_some_and(|skill| skill.edited == Some(true) && skill.replaced_by.is_none()) { t!("settings.work.skillEdited", name = name) } else { name };
            work.push(one("skills", name, yes(is_on) + &tokens, note, move |app| {
                let mut skills = skills.clone();
                skills[id] = json!(!is_on);
                app.set(json!({ "skills": skills }));
            }));
        }
        // One of an older core does not say it: it has them.
        let goals = of("goals") != false;
        work.push(one("goals", t!("settings.work.goals"), yes(goals), t!("settings.work.goalsNote"), move |app| app.set(json!({ "goals": !goals }))));
        let surfaces = of("surfaces") == true;
        work.push(one("surfaces", t!("settings.work.surfaces"), yes(surfaces), t!("settings.work.surfacesNote"), move |app| app.set(json!({ "surfaces": !surfaces }))));
        let delegation = of("delegation");
        let how = delegation["how"].as_str().unwrap_or("off").to_string();
        let left_on = words::facts(settings.helpers_left_on.iter().map(|id| self.label_of(id)));
        let note = if how == "off" && !left_on.is_empty() { t!("settings.work.leftOn", agents = left_on) } else { t!("settings.work.needsDelegation") };
        work.push(one("delegation", t!("settings.work.delegation"), t!(&format!("settings.work.how.{how}")), note, {
            let delegation = delegation.clone();
            move |app| app.open_delegation(&delegation)
        }));
        if how == "chosen" {
            let chosen = delegation["providers"].as_array().cloned().unwrap_or_default();
            let says = words::facts(chosen.iter().map(|one| {
                let id = one["adapter"].as_str().unwrap_or_default();
                match one["upTo"].as_str() {
                    Some(model) => t!("state.with", what = self.label_of(id), more = self.model_label(id, model)),
                    None => self.label_of(id),
                }
            }));
            work.push(one("delegation", format!("  {}", t!("settings.work.how.chosen")), says, String::new(), { let delegation = delegation.clone(); move |app| app.open_providers(&delegation) }));
        }
        if how != "off" {
            // None: no limit.
            let said = |count: Option<i64>| count.map_or_else(|| t!("settings.work.noLimit"), |count| count.to_string());
            let at_once = delegation["atOnce"].as_i64();
            work.push(one("delegation", t!("settings.work.atOnce"), said(at_once), String::new(), move |app| {
                let with = |count: Option<i64>| { let mut now = delegation.clone(); now["atOnce"] = json!(count); now };
                app.choose(t!("settings.work.atOnce"), &delegation, (1..=8).map(Some).chain([None]).map(|count| (with(count), said(count), String::new())).collect(), "delegation");
            }));
            let stops = of("helpersOnStop") == "stop";
            work.push(one("helpersOnStop", t!("settings.chat.helpers"), yes(stops), t!("settings.chat.helpersNote"), move |app| app.set(json!({ "helpersOnStop": if stops { "leave" } else { "stop" } }))));
        }
        let caps = of("caps");
        for (kind, name, note) in [("goal", "perGoal", ""), ("chat", "perChat", "settings.work.perChatNote")] {
            let caps = caps.clone();
            let title = t!("state.with", what = t!("settings.work.stop"), more = t!(&format!("settings.work.{name}")));
            let value = caps[kind].as_f64().map_or_else(|| t!("settings.work.never"), words::share);
            work.push(one("caps", title.clone(), value, words::facts([t!("settings.work.stopNote"), if note.is_empty() { String::new() } else { t!(note) }].into_iter().filter(|text| !text.is_empty())), move |app| {
                let with = |cap: Option<f64>| { let mut now = caps.clone(); now[kind] = json!(cap); now };
                // One that was set elsewhere to another share stands among them.
                let mut shares = CAPS.to_vec();
                shares.extend(caps[kind].as_f64().filter(|cap| !CAPS.contains(cap)));
                shares.sort_by(f64::total_cmp);
                let all = std::iter::once((with(None), t!("settings.work.never"), String::new())).chain(shares.into_iter().map(|cap| (with(Some(cap)), words::share(cap), String::new()))).collect();
                app.choose(title.clone(), &caps, all, "caps");
            }));
        }
        groups.push((t!("settings.work.name"), work));

        let landing = of("landing");
        let how = landing["how"].as_str().unwrap_or("commit").to_string();
        let mut land = vec![one("landing", t!("settings.projects.landing"), t!(&format!("settings.projects.how.{how}")), String::new(), {
            let landing = landing.clone();
            move |app| {
                let with = |how: &str| { let mut now = landing.clone(); now["how"] = json!(how); now };
                app.choose(t!("settings.projects.landing"), &landing, ["commit", "merge", "merge-push", "pull-request"].map(|how| (with(how), t!(&format!("settings.projects.how.{how}")), String::new())).into(), "landing");
            }
        })];
        for (kind, name, note) in [("into", "into", "intoNote"), ("after", "after", "")] {
            let landing = landing.clone();
            let title = t!(&format!("settings.projects.{name}"));
            let now = landing[kind].as_str().map(clean::line).unwrap_or_default();
            land.push(one("landing", title.clone(), now.clone(), if note.is_empty() { String::new() } else { t!(&format!("settings.projects.{note}")) }, move |app| {
                let landing = landing.clone();
                app.open_menu(Menu::prompt(title.clone(), now.clone(), "", move |app, text| {
                    let mut landing = landing.clone();
                    landing[kind] = json!(Some(text.trim()).filter(|text| !text.is_empty()));
                    app.set(json!({ "landing": landing }));
                }).may_be_empty());
            }));
        }
        for name in ["tests", "setup", "cleanup"] {
            let title = t!(&format!("settings.projects.{name}"));
            let now = of(name).as_str().map(clean::line).unwrap_or_default();
            land.push(one(name, title.clone(), now.clone(), t!(&format!("settings.projects.{name}Note")), move |app| {
                app.open_menu(Menu::prompt(title.clone(), now.clone(), "", move |app, text| app.set(json!({ name: Some(text.trim()).filter(|text| !text.is_empty()) }))).may_be_empty());
            }));
        }
        let minutes = of("checkMinutes");
        let long = |count: i64| words::duration(count * words::MINUTE);
        land.push(one("checkMinutes", t!("settings.projects.minutes"), long(minutes.as_i64().unwrap_or(0)), String::new(), move |app| {
            app.choose(t!("settings.projects.minutes"), &minutes, [5, 10, 20, 30, 60, 120, 240].map(|count| (json!(count), long(count), String::new())).into(), "checkMinutes");
        }));
        let credits = of("creditLines") == true;
        land.push(one("creditLines", t!("settings.projects.credits"), yes(credits), t!("settings.projects.creditsNote"), move |app| app.set(json!({ "creditLines": !credits }))));
        let projects = (t!("settings.projects.name"), land);

        if project.is_none() {
            let flip = |name: &'static str, label: &str, note: &str| {
                let is_on = of(name) == true;
                one(name, t!(label), yes(is_on), t!(note), move |app| app.set(json!({ name: !is_on })))
            };
            let with_mod = of("sendWith") == "mod-enter";
            let opens = of("openIn").as_str().map(clean::line).unwrap_or_default();
            let html = of("htmlIn");
            let place = |html: &str| t!(if html == "computer" { "settings.chat.htmlComputer" } else { "settings.chat.htmlApp" });
            let mut chat = vec![
                one("sendWith", t!("settings.chat.sendWith"), if with_mod { "^⏎".into() } else { t!("settings.chat.enter") }, String::new(), move |app| app.set(json!({ "sendWith": if with_mod { "enter" } else { "mod-enter" } }))),
                flip("thoughts", "settings.chat.thoughts", "settings.chat.thoughtsNote"),
                flip("goOnAfterLimit", "settings.chat.goOn", "settings.chat.goOnNote"),
                flip("nameChats", "settings.chat.names.on", "settings.chat.names.does"),
                one("openIn", t!("settings.chat.openIn"), if opens.is_empty() { t!("settings.chat.ownPage") } else { opens.clone() }, t!("settings.chat.openInNote"), move |app| app.open_open_in(&opens)),
                one("htmlIn", t!("settings.chat.htmlIn"), place(html.as_str().unwrap_or("app")), t!("settings.chat.openInNote"), move |app| {
                    app.choose(t!("settings.chat.htmlIn"), &html, ["app", "computer"].map(|one| (json!(one), place(one), String::new())).into(), "htmlIn");
                }),
            ];
            // While chats get no names, nobody gives one.
            if of("nameChats") == true {
                let at = chat.iter().position(|one| one.of == "nameChats").map_or(chat.len(), |at| at + 1);
                let now = of("namedBy");
                chat.insert(at, one("namedBy", format!("  {}", t!("settings.chat.names.by")), self.named_by(&now), t!("settings.chat.names.byNote"), move |app| app.open_named_by(&now)));
            }
            let language = of("language");
            let named = language.as_str().and_then(words::language_of).and_then(|tag| LANGUAGES.iter().find(|(one, _)| *one == tag)).map_or_else(|| t!("tui.asTerminal"), |(_, name)| name.to_string());
            let colours = of("colours");
            let word = |colours: &str| if colours == "computer" { t!("tui.asTerminal") } else { t!(&format!("settings.look.{colours}")) };
            let palette = of("palette");
            let (is_bare, is_still) = (self.look.is_bare, self.is_still);
            groups.push((t!("settings.look.name"), vec![
                one("language", t!("settings.look.language"), named, t!("settings.look.languageNote"), move |app| {
                    let all = std::iter::once((Json::Null, t!("tui.asTerminal"), String::new())).chain(LANGUAGES.iter().map(|(tag, name)| (json!(tag), name.to_string(), String::new()))).collect();
                    app.choose(t!("settings.look.language"), &language, all, "language");
                }),
                one("colours", t!("settings.look.colours"), word(colours.as_str().unwrap_or("computer")), String::new(), move |app| {
                    app.choose(t!("settings.look.colours"), &colours, ["computer", "night", "day"].map(|one| (json!(one), word(one), String::new())).into(), "colours");
                }),
                one("palette", t!("settings.look.palette"), palette.as_str().map_or(String::new(), palette_name), t!("tui.coloursNote"), move |app| {
                    let all = made::PALETTES.iter().map(|(name, _)| (json!(name), palette_name(name), String::new())).collect();
                    app.choose(t!("settings.look.palette"), &palette, all, "palette");
                }),
                one("", t!("tui.ownGround"), yes(is_bare), t!("tui.ownGroundNote"), |app| { app.look.is_bare = !app.look.is_bare }),
                one("", t!("tui.still"), yes(is_still), t!("tui.stillNote"), |app| app.is_still = !app.is_still),
            ]));
            groups.push((t!("settings.chat.name"), chat));
            groups.push(projects);
            let awake = of("keepAwake");
            let version = self.known.house.version.clone();
            let computer = clean::line(&self.known.house.computer.name);
            groups.push((t!("settings.groups.machine"), vec![
                one("keepAwake", t!("settings.awake.name"), t!(&format!("settings.awake.{}", awake.as_str().unwrap_or("never"))), t!("settings.awake.note"), move |app| {
                    app.choose(t!("settings.awake.name"), &awake, ["never", "working", "always"].map(|one| (json!(one), t!(&format!("settings.awake.{one}")), String::new())).into(), "keepAwake");
                }),
                one("", t!("settings.devices.name"), String::new(), String::new(), |app| app.open_page(Page::Devices)),
                one("", t!("settings.machines.name"), String::new(), t!("settings.machines.addNote"), |app| app.open_page(Page::Machines)),
                one("", t!("settings.server.name"), t!("settings.server.version", version = version), t!("settings.server.stopNote"), move |app| {
                    let text = lines(&t!("settings.server.stopTells"), SOFT, 64);
                    app.open_menu(Menu::ask(t!("settings.server.stopAsk", computer = computer.clone()), text, t!("settings.server.stopNo"), t!("settings.server.stopYes"), |app| {
                        app.post("/api/stop".into(), json!({}), |app, answer: Result<Json, Refused>| if let Err(why) = answer { app.failed(&why) });
                    }));
                }),
            ]));
        } else {
            groups.push(projects);
        }

        let wide = columns.min(92);
        let names = (wide * 11 / 20).clamp(20, 44);
        let is_narrow = wide < 74;
        let mut notes = Vec::new();
        let mut gives = Vec::new();
        for (head, ones) in groups {
            // Of a project only what it may have of its own.
            let ones: Vec<One> = ones.into_iter().filter(|one| project.is_none() || settings.per_project.iter().any(|name| name == one.of)).collect();
            if ones.is_empty() {
                continue;
            }
            sheet.rows.push(Row::one(head, SOFT.with(BOLD)).indent(2));
            for one in ones {
                let is_own = project.is_some() && settings.own.iter().any(|name| name == one.of);
                if is_narrow {
                    // One under the other the names need the room: what holds stands at the end.
                    let value = cut(&one.value, wide / 2);
                    let row = Row::one(cut(&one.name, wide.saturating_sub(crate::screen::width(&value) + 2)), INK).end(vec![span(value, if is_own { INK.with(BOLD) } else { SOFT })]);
                    sheet.rows.push(row.indent(2).press(one.press));
                    notes.push(one.note);
                    gives.push(one.of);
                    continue;
                }
                let value = cut(&one.value, wide.saturating_sub(names + 4));
                let mut spans = vec![span(padded(&one.name, names), INK), span(format!("  {value}"), if is_own { INK.with(BOLD) } else { SOFT })];
                if is_own && wide > 70 {
                    spans.push(span(format!("  {}", t!("settings.source.set")), FAINT));
                }
                sheet.rows.push(Row::new(spans).indent(2).press(one.press));
                notes.push(one.note);
                gives.push(one.of);
            }
            sheet.rows.push(Row::default());
        }
        self.agent_rows(&mut sheet, &mut notes, names, wide);
        let chosen = self.chosen_in_panel();
        let mut foot = lines(notes.get(chosen).map_or("", String::as_str), FAINT, wide);
        foot.resize(2, Row::default());
        sheet.foot = foot.into_iter().map(|row| row.indent(2)).collect();
        if !self.project_id().is_empty() {
            sheet.letter('p', t!(if project.is_some() { "settings.allProjects" } else { "tui.thisProject" }), |app| app.settings_here = !app.settings_here);
        }
        if let Some(name) = gives.get(chosen).copied().filter(|name| settings.own.iter().any(|one| one == name)) {
            let back = project.clone();
            sheet.letter('d', t!(if project.is_some() { "settings.asAll" } else { "settings.asFirst" }), move |app| {
                let mut body = json!({ "giveBack": [name] });
                if let Some(project) = &back {
                    body["project"] = json!(project);
                }
                app.set_setting(body);
            });
        }
        sheet
    }

    fn label_of(&self, id: &str) -> String {
        self.known.label(id)
    }
    fn model_label(&self, agent: &str, model: &str) -> String {
        self.known.agents.values().flat_map(|known| &known.agents).filter(|one| one.id == agent).flat_map(|agent| &agent.models).find(|one| one.id == model).map_or_else(|| clean::line(model), |model| clean::line(&model.label))
    }
    fn named_by(&self, now: &Json) -> String {
        let Some(id) = now["adapter"].as_str() else { return t!("settings.chat.names.own") };
        words::facts([self.label_of(id), now["model"].as_str().map_or_else(|| t!("settings.chat.names.cheapest"), |model| self.model_label(id, model))])
    }
    /// First the agent that gives the names, then its model, the cheapest first.
    pub fn open_named_by(&mut self, now: &Json) {
        let is_of = |id: &str| now["adapter"] == id;
        let able: Vec<Agent> = self.agents().iter().filter(|agent| agent.installed && agent.can_name && (agent.signed_in != Some(false) || is_of(&agent.id))).cloned().collect();
        let mut items = vec![item(t!("settings.chat.names.own"), |app| app.set(json!({ "namedBy": null }))).on(now.is_null())];
        items.extend(able.into_iter().map(|agent| {
            let (label, is_on, now) = (clean::line(&agent.label), is_of(&agent.id), now.clone());
            item(label.clone(), move |app| {
                let take = |model: Json| { let to = json!({ "namedBy": { "adapter": agent.id, "model": model } }); move |app: &mut App| app.set(to.clone()) };
                let mut models: Vec<&ModelLine> = agent.models.iter().collect();
                models.sort_by(|a, b| a.rank.total_cmp(&b.rank));
                let mut items = vec![item(t!("settings.chat.names.cheapest"), take(Json::Null)).on(is_on && now["model"].is_null())];
                items.extend(models.into_iter().map(|model| item(clean::line(&model.label), take(json!(model.id))).note(clean::line(model.note.as_deref().unwrap_or_default())).on(is_on && now["model"] == model.id.as_str())));
                app.open_menu(Menu::new(label.clone(), items));
            }).on(is_on)
        }));
        self.open_menu(Menu::new(t!("settings.chat.names.by"), items));
    }
    /// Whom the agents may call. Chosen ones need at least one, so with none yet they are asked for before anything is kept.
    pub fn open_delegation(&mut self, delegation: &Json) {
        let has_none = delegation["providers"].as_array().is_none_or(|all| all.is_empty());
        let items = ["off", "same", "any", "chosen"].map(|how| {
            let mut with = delegation.clone();
            with["how"] = json!(how);
            let is_on = with == *delegation;
            item(t!(&format!("settings.work.how.{how}")), move |app| if how == "chosen" && has_none { app.open_providers(&with) } else { app.set(json!({ "delegation": with })) }).on(is_on)
        });
        self.open_menu(Menu::new(t!("settings.work.delegation"), items.into()));
    }
    /// Which providers may be called, the dearest model of each, and how many of its helpers at once.
    pub fn open_providers(&mut self, delegation: &Json) {
        let chosen = delegation["providers"].as_array().cloned().unwrap_or_default();
        let mut items = Vec::new();
        for agent in self.agents().iter().filter(|agent| agent.installed && agent.signed_in != Some(false)) {
            let now = chosen.iter().find(|one| one["adapter"] == agent.id.as_str());
            let (delegation, id) = (delegation.clone(), agent.id.clone());
            // As many at once as the person allows this provider; what is not said is as many as there may be in all.
            let limit = delegation["atOnce"].as_i64();
            let most = limit.unwrap_or(8);
            let own = now.and_then(|now| now["atOnce"].as_i64()).filter(|own| limit.is_none() || *own < most);
            let own_up_to = now.map(|now| now["upTo"].clone());
            let with = move |up_to: Option<Json>, at_once: Option<i64>| {
                let mut all = delegation.clone();
                let mut others: Vec<Json> = all["providers"].as_array().into_iter().flatten().filter(|one| one["adapter"] != id.as_str()).cloned().collect();
                others.extend(up_to.map(|up_to| {
                    let mut one = json!({ "adapter": id, "upTo": up_to });
                    if let Some(count) = at_once.filter(|count| limit.is_none() || *count < most) {
                        one["atOnce"] = json!(count);
                    }
                    one
                }));
                if others.is_empty() {
                    all["how"] = json!("off");
                }
                all["providers"] = json!(others);
                json!({ "delegation": all })
            };
            let up_to = now.map(|now| now["upTo"].as_str().map_or_else(|| t!("settings.work.anyModel"), |model| self.model_label(&agent.id, model)));
            let mut models: Vec<(String, String, f64)> = agent.models.iter().map(|model| (model.id.clone(), clean::line(&model.label), model.rank)).collect();
            models.sort_by(|a, b| b.2.total_cmp(&a.2));
            let (label, is_on) = (clean::line(&agent.label), now.is_some());
            items.push(item(label.clone(), move |app| {
                let set = |value: Json| move |app: &mut App| app.set(value.clone());
                let mut items = vec![item(yes(false), set(with(None, None))).on(!is_on), item(t!("settings.work.anyModel"), set(with(Some(Json::Null), own))).on(own_up_to == Some(Json::Null))];
                items.extend(models.iter().map(|(id, label, _)| item(label.clone(), set(with(Some(json!(id)), own))).on(own_up_to == Some(json!(id)))));
                if let Some(up_to) = own_up_to.as_ref().filter(|_| most > 1) {
                    items.push(menu::head(t!("settings.work.atOnce")));
                    if limit.is_none() {
                        items.push(item(t!("settings.work.noLimit"), set(with(Some(up_to.clone()), None))).on(own.is_none()));
                    }
                    items.extend((1..=most).map(|count| item(words::number(count as f64), set(with(Some(up_to.clone()), Some(count)))).on(own.or(limit) == Some(count))));
                }
                app.open_menu(Menu::new(label.clone(), items));
            }).note(up_to.unwrap_or_default()).fact(own.map(|own| words::number(own as f64)).unwrap_or_default()).on(is_on));
        }
        self.open_menu(Menu::new(t!("settings.work.delegation"), items));
    }
    fn open_open_in(&mut self, now: &str) {
        let now = now.to_string();
        self.get("/api/programs".into(), move |app, answer: Result<Programs, Refused>| {
            let programs = answer.unwrap_or_default().programs;
            let is_own = !now.is_empty() && !programs.iter().any(|one| one.id == now);
            let mut items = vec![item(t!("settings.chat.ownPage"), |app| app.set(json!({ "openIn": "" }))).on(now.is_empty())];
            items.extend(programs.iter().map(|one| { let id = one.id.clone(); item(clean::line(&one.label), move |app| app.set(json!({ "openIn": id }))).on(one.id == now) }));
            items.push(item(t!("settings.chat.ownCommand"), { let now = if is_own { now.clone() } else { String::new() }; move |app| {
                app.open_menu(Menu::prompt(t!("settings.chat.command"), now.clone(), t!("settings.chat.commandNote", file = "{file}", line = "{line}"), |app, text| {
                    if !text.contains("{file}") {
                        return app.say(t!("settings.chat.commandWrong", file = "{file}"), true);
                    }
                    app.set(json!({ "openIn": text.trim() }));
                }));
            } }).on(is_own));
            app.open_menu(Menu::new(t!("settings.chat.openIn"), items));
        });
    }

    // The agents

    fn agent_rows(&mut self, sheet: &mut Sheet, notes: &mut Vec<String>, names: usize, wide: usize) {
        let path = self.agents_path();
        let Ok(Some(agents)) = self.read::<Agents>(&path) else { return };
        sheet.rows.push(Row::one(t!("settings.groups.agents"), SOFT.with(BOLD)).indent(2));
        if let Some(versions) = self.read::<Versions>("/api/agents/versions").ok().flatten() {
            let (due, told) = (versions.due(), versions.told());
            let says = match versions.waits() {
                Some(what) => Some(t!(&format!("settings.versions.{what}"))),
                None if !due.is_empty() => Some(t!("settings.versions.out", count = due.len())),
                None => told.into_iter().next().map(|(says, _)| says),
            };
            if let Some(says) = says {
                sheet.rows.push(Row::one(cut(&says, wide), INK).indent(2).press(on(App::open_newer)));
                notes.push(String::new());
            }
        }
        let mut others = 0;
        for agent in &agents.agents {
            if !agent.installed && agent.state == "known" {
                others += 1;
                continue;
            }
            let (says, style) = agent_state(agent);
            let start = words::facts([agent.models.iter().find(|model| Some(&model.id) == agent.start.model.as_ref()).map(|model| clean::line(&model.label)), agent.start.effort.as_deref().map(effort_name), Some(t!(&format!("box.permissions.{}", agent.start.permission.name())))].into_iter().flatten());
            let is_well = agent.installed && agent.signed_in != Some(false) && agent.trouble.is_none();
            let id = agent.id.clone();
            let (text, style) = if is_well { (&start, SOFT) } else { (&says, style) };
            let label = clean::line(&agent.label);
            let row = if wide < 74 { Row::one(label.clone(), INK).end(vec![span(cut(text, wide.saturating_sub(crate::screen::width(&label) + 2)), style)]) } else { Row::new(vec![span(padded(&label, names), INK), span(format!("  {}", cut(text, wide.saturating_sub(names + 4))), style)]) };
            sheet.rows.push(row.indent(2).press(on(move |app| app.open_agent(&id))));
            notes.push(if is_well { words::facts([says, agent.version.as_deref().map(clean::line).unwrap_or_default(), t!("state.with", what = t!("settings.agent.start"), more = start.as_str())].into_iter().filter(|text| !text.is_empty())) } else { says });
        }
        if others > 0 {
            sheet.rows.push(Row::one(t!("settings.agent.others", count = others), SOFT).indent(2).press(on(App::open_others)));
            notes.push(String::new());
        }
    }
    /// How many of them are to be told: none where the person does not want to hear of new versions.
    pub fn newer_agents(&mut self) -> usize {
        self.read::<NewerAgents>("/api/agents/newer").ok().flatten().map_or(0, |all| all.agents.len())
    }
    pub fn open_newer(&mut self) {
        if let Ok(Some(versions)) = self.read::<Versions>("/api/agents/versions") {
            return self.show_versions(&versions);
        }
        self.get("/api/agents/versions".into(), |app, answer: Result<Versions, Refused>| match answer {
            Ok(versions) => app.show_versions(&versions),
            Err(why) => app.failed(&why),
        });
    }
    fn show_versions(&mut self, versions: &Versions) {
        let due = versions.due();
        let go = |name: String, wish: Json| {
            item(name, move |app: &mut App| app.post("/api/agents/versions".into(), wish.clone(), |app, answer: Result<Json, Refused>| if let Err(why) = answer { app.failed(&why) }))
        };
        let mut items = Vec::new();
        let mut text: Vec<Row> = versions.told().iter().flat_map(|(says, style)| lines(says, *style, 60)).collect();
        if let Some(what) = versions.waits() {
            text.extend(lines(&t!(&format!("settings.versions.{what}")), SOFT, 60));
            items.push(go(t!("settings.restart.never"), Versions::wish(&[], "never")));
        }
        if !due.is_empty() {
            let is_one = due.len() == 1;
            items.push(go(if is_one { t!("settings.versions.update") } else { t!("settings.versions.updateAll") }, Versions::wish(&due, "now")));
            items.push(go(t!("settings.restart.quiet"), Versions::wish(&due, "quiet")));
            text.extend(due.iter().flat_map(|(_, command)| lines(&clean::line(command), INK, 60)));
            text.extend(lines(&if is_one { t!("settings.versions.runs") } else { t!("settings.versions.runsAll") }, SOFT, 60));
        }
        self.open_menu(Menu { text, ..Menu::new(t!("settings.versions.agents"), items) }.may_be_empty());
    }
    fn agents_path(&self) -> String {
        self.settings_project().map_or("/api/agents".into(), |id| format!("/api/agents?project={}", quoted(&id)))
    }
    fn agent_named(&mut self, id: &str) -> Option<Agent> {
        let path = self.agents_path();
        let known = self.read::<Agents>(&path).ok().flatten();
        known.as_ref().map_or(self.agents(), |known| known.agents.as_slice()).iter().find(|agent| agent.id == id).cloned()
    }
    /// Those that are not on this computer, with what installs them.
    fn open_others(&mut self) {
        let path = self.agents_path();
        let Ok(Some(agents)) = self.read::<Agents>(&path) else { return };
        let items = agents.agents.iter().filter(|agent| !agent.installed && agent.state == "known").map(|agent| {
            let install = agent.install.clone().or_else(|| agent.to_do.clone()).unwrap_or_default();
            let (command, address) = (install.command.clone(), install.address.clone());
            item(clean::line(&agent.label), move |app| match (&command, &address) {
                (Some(command), _) => { app.copy(command); app.say(t!("tui.commandCopied", command = clean::line(command)), false); }
                (None, Some(address)) => app.browse(address),
                _ => {}
            }).note(clean::line(install.command.as_deref().or(install.address.as_deref()).unwrap_or_default()))
        }).collect();
        self.open_menu(Menu::new(t!("settings.agent.found"), items).find(t!("settings.agent.found")));
    }
    fn set_start(&mut self, agent: &str, mut body: Json) {
        if let Some(project) = self.settings_project() {
            body["project"] = json!(project);
        }
        self.post(format!("/api/agents/{}/start", quoted(agent)), body, |app, answer: Result<Json, Refused>| {
            app.is_other("/api/agents");
            if let Err(why) = answer {
                app.failed(&why);
            }
        });
    }
    /// What a new chat of this agent begins with, and what it needs.
    pub fn open_agent(&mut self, id: &str) {
        let Some(agent) = self.agent_named(id) else { return };
        let versions = self.read::<Versions>("/api/agents/versions").ok().flatten();
        let id = agent.id.clone();
        let mut items = Vec::new();
        if agent.installed && agent.signed_in == Some(false) {
            let id = id.clone();
            let command = agent.to_do.as_ref().and_then(|to_do| to_do.command.clone()).unwrap_or_default();
            items.push(item(t!("tui.signIn"), move |app| app.post(format!("/api/agents/{}/sign-in", quoted(&id)), json!({}), |app, answer: Result<Shell, Refused>| match answer {
                Ok(shell) => app.join_shell(&shell),
                Err(why) => app.failed(&why),
            })).note(clean::line(&command)));
        }
        if agent.installed {
            let models: Vec<(Id, String)> = agent.models.iter().map(|model| (model.id.clone(), clean::line(&model.label))).collect();
            let model = agent.start.model.clone();
            let now = models.iter().find(|(id, _)| Some(id) == model.as_ref()).map(|(_, label)| label.clone());
            let choose = |title: String, field: &'static str, all: Vec<(Json, String)>, now: Json| {
                let id = id.clone();
                move |app: &mut App| {
                    let items = all.iter().map(|(value, label)| { let (id, value) = (id.clone(), value.clone()); let is_on = value == now; item(label.clone(), move |app| app.set_start(&id, json!({ field: value }))).on(is_on) }).collect::<Vec<_>>();
                    let menu = Menu::new(title.clone(), items);
                    app.open_menu(if all.len() > 9 { menu.find(title.clone()) } else { menu });
                }
            };
            let own = (Json::Null, t!("box.ownModel"));
            if !models.is_empty() {
                let efforts = agent.models.iter().find(|one| Some(&one.id) == model.as_ref()).map(|model| model.efforts.clone()).unwrap_or_default();
                let all = std::iter::once(own.clone()).chain(models.into_iter().map(|(id, label)| (json!(id), label))).collect();
                items.push(item(t!("settings.agent.model"), choose(t!("settings.agent.model"), "model", all, json!(model))).fact(now.unwrap_or_else(|| own.1.clone())));
                if !efforts.is_empty() {
                    let all = std::iter::once(own.clone()).chain(efforts.into_iter().map(|effort| (json!(effort), effort_name(&effort)))).collect();
                    items.push(item(t!("settings.agent.effort"), choose(t!("settings.agent.effort"), "effort", all, json!(agent.start.effort))).fact(agent.start.effort.as_deref().map(effort_name).unwrap_or_else(|| own.1.clone())));
                }
            }
            let word = |one: &Permission| t!(&format!("box.permissions.{}", one.name()));
            let all = agent.abilities.permissions.iter().map(|one| (json!(one), word(one))).collect();
            items.push(item(t!("settings.agent.permission"), choose(t!("settings.agent.permission"), "permission", all, json!(agent.start.permission))).fact(word(&agent.start.permission)));
        }
        if let Some(newer) = versions.as_ref().and_then(|all| all.agents.iter().find(|one| one.id == id && one.is_older)) && let Some(command) = newer.command.clone() {
            let id = id.clone();
            items.push(item(t!("settings.versions.update"), {
                let command = command.clone();
                move |app| app.post(format!("/api/agents/{}/update", quoted(&id)), json!({ "command": command }), |app, answer: Result<Json, Refused>| match answer {
                    Ok(said) => match said["shellId"].as_str() {
                        Some(shell) => app.join_shell(&Shell::named(shell)),
                        None => app.say(t!("settings.versions.turn"), false),
                    },
                    Err(why) => app.failed(&why),
                })
            }).note(clean::line(&command)).fact(t!("settings.versions.older", newest = newer.newest.as_deref().map(clean::line).unwrap_or_default())));
        }
        items.push(item(t!("settings.agent.rules"), { let id = id.clone(); move |app| app.open_page(Page::Rules(id.clone())) }));
        items.push(item(t!("settings.agent.lookAgain"), move |app| app.look_again(None, Some(&id))));
        let text = lines(&agent_state(&agent).0, SOFT, 60);
        self.open_menu(Menu { text, ..Menu::new(clean::line(&agent.label), items) });
    }

    // Devices

    pub fn devices_sheet(&mut self, columns: usize) -> Sheet {
        let mut sheet = Sheet::new(t!("settings.devices.name"));
        let devices = match self.read::<Vec<Device>>("/api/devices") {
            Ok(Some(devices)) => devices,
            Ok(None) => return Sheet { rows: vec![Row::one(t!("settings.loading"), FAINT).indent(2)], ..sheet },
            Err(why) => return Sheet { rows: lines(&t!("settings.devices.loadFailed", why = why), MINUS, columns), ..sheet },
        };
        sheet.rows.extend(self.knock_rows());
        sheet.rows.push(Row::one(t!("settings.devices.showCode"), INK).indent(2).press(on(App::show_code)));
        sheet.rows.push(Row::default());
        for device in devices.iter() {
            let state = if device.is_self { t!("settings.devices.self") } else if device.here { t!("settings.devices.here") } else { device.seen_at.map(|at| t!("settings.devices.lastSeen", time = words::moment(at as i64, self.now))).unwrap_or_default() };
            let says = words::facts([state, if device.rings { t!("settings.devices.rings") } else { String::new() }].into_iter().filter(|text| !text.is_empty()));
            let own = device.clone();
            sheet.rows.push(Row::new(vec![span(cut(&clean::line(&device.name), columns / 2), INK)]).end(vec![span(says, SOFT)]).indent(2).press(on(move |app| app.open_device(&own))));
        }
        sheet
    }
    /// A line for each device that waits for a yes, where somebody looks who has made a code. An older core, and that of a guest, knows none.
    fn knock_rows(&mut self) -> Vec<Row> {
        let Ok(Some(knocks)) = self.read::<Knocks>("/api/knocks") else { return Vec::new() };
        knocks.open.iter().filter(|knock| knock.until > self.now as f64).flat_map(|knock| {
            let own = knock.clone();
            [Row::new(vec![span(t!("frame.knock.who", device = clean::line(&knock.name)), INK)]).end(vec![span(clean::line(&knock.words), INK)]).indent(2).press(on(move |app| app.open_knock(&own))), Row::default()]
        }).collect()
    }
    fn open_knock(&mut self, knock: &Knock) {
        let path = format!("/api/knocks/{}", quoted(&knock.id));
        let answer = |words: String, is_let_in: bool| {
            let path = path.clone();
            item(words, move |app| app.shell_do("POST", &path, Some(json!({ "isLetIn": is_let_in })), |app, _| app.is_other("/api/knocks")))
        };
        // The no first: whoever presses Enter without having read lets nobody in.
        let items = vec![answer(t!("frame.knock.no"), false), answer(t!("frame.knock.yes"), true)];
        let text = [lines(&clean::line(&knock.words), INK, 64), lines(&t!("frame.knock.onlyIf"), SOFT, 64)].concat();
        self.open_menu(Menu { text, ..Menu::new(t!("frame.knock.who", device = clean::line(&knock.name)), items) });
    }
    fn open_device(&mut self, device: &Device) {
        let (id, name) = (quoted(&device.id), clean::line(&device.name));
        let path = format!("/api/devices/{id}");
        let named = path.clone();
        let mut items = vec![item(t!("settings.devices.rename"), { let name = name.clone(); move |app| {
            let path = named.clone();
            app.open_menu(Menu::prompt(t!("settings.devices.newName"), name.clone(), "", move |app, text| app.shell_do("POST", &path, Some(json!({ "name": text.trim() })), |app, _| app.is_other("/api/devices"))));
        } })];
        if !device.is_self {
            items.push(item(t!("settings.devices.remove"), { let name = name.clone(); move |app| {
                let path = path.clone();
                app.open_menu(Menu::ask(t!("settings.devices.removeAsk", device = name.clone()), lines(&t!("settings.devices.removeWhat"), SOFT, 64), t!("settings.devices.removeNo"), t!("settings.devices.removeYes"), move |app| {
                    app.shell_do("DELETE", &path, None, |app, _| app.is_other("/api/devices"));
                }));
            } }).danger());
        }
        self.open_menu(Menu::new(name, items));
    }
    pub fn show_code(&mut self) {
        self.post("/api/codes".into(), json!({}), |app, answer: Result<Code, Refused>| match answer {
            Ok(code) => {
                app.code = code;
                app.open_page(Page::Code);
            }
            Err(why) => app.failed(&why),
        });
    }
    /// A code to be scanned, always dark on light: many phones read no other.
    pub fn code_sheet(&mut self, columns: usize) -> Sheet {
        let mut sheet = Sheet::new(t!("settings.devices.showCode"));
        sheet.rows.extend(self.knock_rows());
        let is_near = ["http://127.", "http://localhost"].iter().any(|start| self.code.link.starts_with(start));
        let squares = squares_of(&self.code.picture);
        // A phone that follows a link of this computer only finds itself.
        if !is_near && squares.first().is_some_and(|row| row.len() + 4 <= columns) {
            sheet.rows.extend(squares.chunks(2).map(|pair| {
                let text: String = (0..pair[0].len()).map(|x| match (pair[0][x], pair.get(1).is_some_and(|row| row[x])) { (true, true) => '█', (true, false) => '▀', (false, true) => '▄', _ => ' ' }).collect();
                Row::one(text, Style::new(crate::look::Paint::Black).on(crate::look::Paint::White)).indent(2)
            }));
            sheet.rows.push(Row::default());
        }
        sheet.rows.push(Row::one(self.code.link.clone(), SOFT).indent(2));
        sheet.rows.push(Row::one(clean::line(&self.code.code), INK.with(BOLD)).indent(2));
        sheet.rows.push(Row::default());
        let until = words::clock(self.code.until as i64);
        let notes = if is_near { vec![t!("settings.devices.codeNoteHere", time = until), t!("settings.devices.codeHere")] } else { vec![t!("settings.devices.codeNote", time = until)] };
        for text in notes {
            sheet.rows.extend(lines(&text, SOFT, columns.min(72)).into_iter().map(|row| row.indent(2)));
        }
        sheet
    }

    // Other computers

    pub fn machines_sheet(&mut self, columns: usize) -> Sheet {
        let mut sheet = Sheet::new(t!("settings.machines.name"));
        let known = match self.read::<Machines>("/api/machines") {
            Ok(Some(known)) => known,
            Ok(None) => return Sheet { rows: vec![Row::one(t!("settings.loading"), FAINT).indent(2)], ..sheet },
            Err(why) => return Sheet { rows: lines(&t!("settings.machines.loadFailed", why = why), MINUS, columns), ..sheet },
        };
        for machine in &known.machines {
            let (says, style) = machine_state(machine, self.now);
            let own = machine.clone();
            let name = cut(&clean::line(&machine.name), columns / 2);
            let its = machine.distro.as_ref().and_then(|distro| distro.its.as_deref());
            let host = [Some(machine.host.as_str()).filter(|host| *host != machine.name), its].into_iter().flatten().map(|word| format!("  {}", clean::line(word))).collect::<String>();
            sheet.rows.push(Row::new(vec![span(name, INK), span(host, FAINT)]).end(vec![span(cut(&says, columns / 2), style)]).indent(2).press(on(move |app| app.open_machine(&own))));
        }
        if known.machines.is_empty() {
            sheet.rows.extend(lines(&t!("settings.machines.none"), SOFT, columns.min(72)).into_iter().map(|row| row.indent(2)));
        }
        sheet.rows.push(Row::default());
        let hosts = known.hosts.clone();
        sheet.rows.push(Row::one(t!("settings.machines.add"), INK).indent(2).press(on(move |app| app.add_machine(&hosts))));
        sheet.rows.push(Row::default());
        sheet.rows.extend(lines(&t!("settings.machines.addNote"), FAINT, columns.min(72)).into_iter().map(|row| row.indent(2)));
        sheet
    }
    fn add_machine(&mut self, hosts: &[String]) {
        let add = |app: &mut App, host: &str| app.shell_do("POST", "/api/machines", Some(json!({ "host": host.trim() })), |app, _| app.is_other("/api/machines"));
        let ask = move |app: &mut App| app.open_menu(Menu::prompt(t!("settings.machines.host"), "", t!("settings.machines.hostHint"), add));
        if hosts.is_empty() {
            return ask(self);
        }
        let mut items: Vec<menu::Item> = hosts.iter().map(|host| { let own = host.clone(); item(clean::line(host), move |app| add(app, &own)) }).collect();
        items.push(item(t!("settings.machines.host"), ask));
        self.open_menu(Menu::new(t!("settings.machines.fromConfig"), items));
    }
    fn open_machine(&mut self, machine: &Machine) {
        let path = format!("/api/machines/{}", quoted(&machine.id));
        let does = |body: Json| { let path = path.clone(); move |app: &mut App| app.shell_do("POST", &path, Some(body.clone()), |app, _| app.is_other("/api/machines")) };
        let name = clean::line(&machine.name);
        let mut text = Vec::new();
        let mut items = Vec::new();
        let mut say = |words: String| if !words.is_empty() { text.extend(lines(&words, SOFT, 68)) };
        // Each way with what follows from it, whole: behind its name in the list it would be cut.
        let both = [("app", "settings.machineWay.app", "settings.machineWay.appWhy"), ("ssh", "settings.machineWay.ssh", "settings.machineWay.sshWhy")];
        let about = both.map(|(_, name, why)| format!("{}: {}", t!(name), t!(why))).join("\n\n");
        let ways = || both.map(|(way, name, _)| item(t!(name), does(json!({ "do": "way", "way": way }))).on(machine.way.as_deref() == Some(way)));
        match machine.state.as_str() {
            _ if machine.is_undecided() => {
                say(format!("{about}\n\n{}", t!("settings.machineWay.later")));
                items.extend(ways());
            }
            "unknown-key" => {
                let print = machine.fingerprint.clone().unwrap_or_default();
                say(t!("settings.machines.keyWhat"));
                say(clean::line(&print));
                items.push(item(t!("settings.machines.keyYes"), does(json!({ "do": "trust", "fingerprint": print }))));
            }
            "changed-key" => say(t!("settings.machines.changedWhy")),
            "pick-distro" => match machine.distro.as_ref().filter(|distro| !distro.all.is_empty()) {
                Some(distro) => {
                    say(t!("settings.machineThere.inLinux"));
                    items.extend(distro.all.iter().map(|one| item(clean::line(one), does(json!({ "do": "distro", "distro": one })))));
                }
                None => {
                    if !machine.words.is_empty() {
                        say(t!("settings.machineThere.noLinuxWhy", why = words::said(&clean::line(&machine.words))));
                    }
                    say(t!("settings.machineThere.noLinuxHow"));
                    say("wsl --install\nwsl --update".into());
                }
            },
            "not-let-in" => { say(t!("settings.machines.letInWhy")); say(format!("ssh {}", clean::line(&machine.host))); }
            "no-node" => say(t!(&format!("settings.machineThere.noNode.{}", machine.no_node.as_deref().unwrap_or("unknown")), system = clean::line(&machine.words))),
            "putting" => say(t!("settings.machineThere.goesOn")),
            "no-app" => match (&machine.offers, &machine.brings) {
                (None, _) => say(t!("settings.machines.noPack")),
                (Some(version), brings) => {
                    say(t!("settings.machines.putWhat", folder = format!("~/.cindertrack/app/{}", clean::line(version))));
                    say(match brings {
                        Some(brings) => t!("settings.machineThere.nodeComes", version = clean::line(&brings.node), size = words::bytes(brings.bytes)),
                        None => t!("settings.machineThere.nodeFits", version = clean::line(machine.there.as_ref().and_then(|there| there.node.as_deref()).unwrap_or_default())),
                    });
                }
            },
            _ => {}
        }
        match machine.state.as_str() {
            _ if machine.is_undecided() => {}
            "no-node" | "pick-distro" => {}
            "no-app" | "on" if !machine.words.is_empty() => say(t!("settings.machineThere.notPut", why = words::said(&clean::line(&machine.words)))),
            _ => say(machine.words.lines().map(clean::line).collect::<Vec<_>>().join("\n")),
        }
        if machine.state == "on" && !machine.is_over_ssh() {
            let there = |act: fn(&mut App, &str)| { let id = machine.id.clone(); move |app: &mut App| act(app, &id) };
            // An agent waits there until the browser comes back to it, which on another device it cannot by itself.
            if let Some(callback) = &machine.callback {
                let (path, why) = (path.clone(), t!("settings.machineThere.cameBackWhy", address = clean::line(&callback.address)));
                items.push(item(t!("settings.machineThere.cameBack"), move |app| {
                    let path = path.clone();
                    app.open_menu(Menu::prompt(t!("settings.machineThere.cameBack"), "", why.clone(), move |app, text| app.shell_do("POST", &path, Some(json!({ "do": "came-back", "address": text })), |_, _| {})));
                }));
            }
            items.push(item(t!("settings.groups.agents"), there(App::agents_there)));
            items.push(item(t!("settings.machineThere.terminal"), there(App::terminal_there)));
        }
        if let Some(version) = machine.offers.as_ref().filter(|_| !machine.is_undecided()) {
            items.push(item(if machine.state == "no-app" { t!("settings.machines.putYes") } else { t!("settings.machines.updateTo", version = clean::line(version)) }, does(json!({ "do": "put" }))));
        }
        items.push(item(t!(if machine.state == "signed-out" { "settings.machines.pairAgain" } else { "settings.machines.again" }), does(json!({ "do": "again" }))));
        if machine.way.is_some() {
            let (title, ways) = (t!("settings.machineWay.ask", machine = name.clone()), ways());
            items.push(item(t!("settings.machineWay.change"), move |app| app.open_menu(Menu { text: lines(&about, SOFT, 68), ..Menu::new(title.clone(), ways.to_vec()) })));
        }
        items.push(item(t!("settings.machines.rename"), { let (path, name) = (path.clone(), name.clone()); move |app| {
            let path = path.clone();
            app.open_menu(Menu::prompt(t!("settings.machines.newName"), name.clone(), "", move |app, text| app.shell_do("POST", &path, Some(json!({ "do": "name", "name": text.trim() })), |app, _| app.is_other("/api/machines"))));
        } }));
        items.push(item(t!("settings.machines.remove"), { let name = name.clone(); move |app| {
            let path = path.clone();
            app.open_menu(Menu::ask(t!("settings.machines.removeAsk", machine = name.clone()), lines(&t!("settings.machines.removeWhat"), SOFT, 68), t!("settings.machines.removeNo"), t!("settings.machines.removeYes"), move |app| {
                app.shell_do("DELETE", &path, None, |app, _| app.is_other("/api/machines"));
            }));
        } }).danger());
        self.open_menu(Menu { text, ..Menu::new(name, items) });
    }
}

pub fn agent_state(agent: &Agent) -> (String, Style) {
    let trouble = agent.trouble.as_deref().map(|why| words::said(&clean::line(why))).unwrap_or_default();
    match agent.state.as_str() {
        "looking" => (t!("settings.agent.looking"), FAINT),
        "slow" => (t!("settings.agent.slow"), SOFT),
        "broken" => (t!("settings.agent.broken", why = trouble), MINUS),
        _ if !agent.installed => (t!("settings.agent.notInstalledLong"), SOFT),
        _ => match (agent.signed_in, &agent.account) {
            (Some(false), _) => (t!("settings.agent.notSignedInLong"), SOFT),
            (Some(true), Some(account)) => (t!("settings.agent.signedInAs", account = clean::line(account)), SOFT),
            (Some(true), None) => (t!("settings.agent.signedIn"), SOFT),
            (None, _) => (t!("settings.agent.unknown"), SOFT),
        },
    }
}
/// What is under way there, and how much of it is through.
fn putting_state(putting: &Putting) -> String {
    let step = t!(&format!("settings.machineThere.putting.{}", putting.step));
    if putting.all <= 0.0 {
        return step;
    }
    format!("{step}, {}", t!("settings.machineThere.through", done = format!("{:.0}", (putting.done / 1e6).floor()), all = words::bytes(putting.all)))
}
impl Machine {
    /// As `isUndecided` of the web app.
    fn is_undecided(&self) -> bool {
        self.way.is_none() && matches!(self.state.as_str(), "no-node" | "no-app")
    }
    pub(super) fn is_over_ssh(&self) -> bool {
        self.way.as_deref() == Some("ssh")
    }
}
fn machine_state(machine: &Machine, now: i64) -> (String, Style) {
    if machine.is_undecided() {
        return (t!("settings.machineWay.choose"), SOFT);
    }
    if machine.state == "on" && machine.is_over_ssh() {
        return (t!("settings.machineWay.on"), SOFT);
    }
    if let Some(putting) = &machine.putting {
        return (putting_state(putting), SOFT);
    }
    if machine.state == "pick-distro" {
        let is_there = machine.distro.as_ref().is_some_and(|distro| !distro.all.is_empty());
        return (t!(if is_there { "settings.machineThere.isWindows" } else { "settings.machineThere.noLinux" }), SOFT);
    }
    let version = machine.there.as_ref().and_then(|there| there.version.as_deref()).map(clean::line).unwrap_or_default();
    let key = format!("settings.machines.state.{}", machine.state);
    let says = match (machine.state.as_str(), machine.seen_at) {
        ("on", _) => t!(&key, version = version),
        ("away", None) => t!("settings.machines.state.neverReached"),
        ("away", Some(at)) => t!(&key, time = words::moment(at as i64, now)),
        ("twice", _) => t!(&key, machine = clean::line(&machine.words)),
        _ if words::has(&key) => t!(&key),
        _ => clean::line(&machine.state),
    };
    (says, if matches!(machine.state.as_str(), "changed-key" | "failed" | "other-protocol") { MINUS } else { SOFT })
}

/// The dark squares of a code, out of the drawing the core makes for a page.
fn squares_of(picture: &str) -> Vec<Vec<bool>> {
    let side = picture.split_once("viewBox=\"0 0 ").and_then(|(_, rest)| rest.split(' ').next()?.parse::<usize>().ok()).unwrap_or(0);
    let Some(path) = picture.rsplit_once(" d=\"").and_then(|(_, rest)| rest.split('"').next()) else { return vec![] };
    let mut found = Vec::new();
    let mut size = 1;
    for piece in path.split('M').skip(1) {
        let mut numbers = piece.split(|sign: char| !sign.is_ascii_digit()).filter(|part| !part.is_empty()).filter_map(|part| part.parse::<usize>().ok());
        let (Some(x), Some(y), Some(wide)) = (numbers.next(), numbers.next(), numbers.next()) else { return vec![] };
        size = wide.max(1);
        found.push((x / size, y / size));
    }
    let count = side / size;
    if found.is_empty() || count > 200 {
        return vec![];
    }
    let mut rows = vec![vec![false; count]; count];
    for (x, y) in found {
        if let Some(square) = rows.get_mut(y).and_then(|row| row.get_mut(x)) {
            *square = true;
        }
    }
    rows
}

/// What a workflow is made of, in the order of its steps.
pub fn flow_steps(flow: &Json) -> String {
    words::facts(flow["steps"].as_array().into_iter().flatten().filter_map(|step| step["kind"].as_str()).map(|kind| t!(&format!("settings.flow.kind.{kind}"))))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_reads_what_the_core_says() {
        examples::read::<Machines>("machines");
        examples::read::<Versions>("versions");
        examples::read::<Knocks>("knocks");
        examples::read::<NewerAgents>("newerAgents");
    }

    #[test]
    fn how_far_a_computer_is_stands_beside_what_is_under_way() {
        let state = |putting: Json| machine_state(&serde_json::from_value(json!({ "state": "putting", "putting": putting })).unwrap(), 0).0;
        assert_eq!(state(json!({ "step": "send-node", "done": 31_900_000, "all": 58_151_492 })), "Sending Node there, 31 of 58 MB");
        assert_eq!(state(json!({ "step": "start", "done": 0, "all": 0 })), "Unpacking and starting it there");
    }

    #[test]
    fn a_computer_that_waits_for_its_way_says_so_and_one_over_ssh_names_no_version() {
        let state = |way: Json, state: &str| machine_state(&serde_json::from_value(json!({ "way": way, "state": state })).unwrap(), 0).0;
        assert_eq!(state(Json::Null, "no-app"), "Choose how you work there");
        assert_eq!(state(json!("app"), "no-app"), "That computer has no CinderTrack");
        assert_eq!(state(json!("ssh"), "on"), "Connected over ssh");
    }

    #[test]
    fn of_a_windows_it_is_asked_for_the_linux_as_long_as_it_has_one() {
        let state = |all: Json| machine_state(&serde_json::from_value(json!({ "state": "pick-distro", "distro": { "all": all, "its": null } })).unwrap(), 0).0;
        assert_eq!(state(json!(["Ubuntu"])), "Windows. In which Linux do you work?");
        assert_eq!(state(json!([])), "Windows, without a Linux to work in");
    }

    #[test]
    fn only_what_a_press_can_bring_is_due_and_goes_with_the_command_that_was_shown() {
        let of = |id: &str, more: Json| {
            let mut one = json!({ "id": id, "isOlder": true, "command": format!("{id} update") });
            more.as_object().unwrap().iter().for_each(|(name, value)| one[name] = value.clone());
            one
        };
        let versions: Versions = serde_json::from_value(json!({ "agents": [
            of("codex", json!({})), of("pi", json!({ "isOlder": false })), of("hermes", json!({ "command": null })), of("amp", json!({ "waits": "quiet" })),
            of("claude", json!({ "update": { "state": "running" } })), of("gemini", json!({ "update": { "state": "failed" } })),
        ] })).unwrap();
        assert_eq!(versions.waits(), Some("quiet"));
        let wish = Versions::wish(&versions.due(), "quiet");
        assert_eq!(wish, json!({ "agents": [{ "id": "codex", "command": "codex update" }, { "id": "gemini", "command": "gemini update" }], "when": "quiet" }));
    }

    #[test]
    fn a_code_is_read_out_of_its_drawing() {
        let rows = squares_of(r#"<svg viewBox="0 0 40 40"><rect fill="white" width="40" height="40"/><path fill="black" d="M10,10h10v10h-10z M20,20h10v10h-10z"/></svg>"#);
        assert_eq!(rows, [[false; 4], [false, true, false, false], [false, false, true, false], [false; 4]]);
        assert!(squares_of("nothing").is_empty());
    }
}

/// Their names are names, in every language the same: the id with a capital letter, but for the one of the app and those of the styles (as in `web/settings/palettes.tsx`).
fn palette_name(id: &str) -> String {
    let id = match id {
        "cinder" => return "CinderTrack".into(),
        "affect" => "linen", "assistant" => "paper", "kokonut" => "shell", "shadcn" => "pebble", "cult" => "prism", "pierre" => "ink", "aion" => "mist",
        _ => id,
    };
    let mut signs = id.chars();
    signs.next().map_or(String::new(), |first| first.to_uppercase().chain(signs).collect())
}
