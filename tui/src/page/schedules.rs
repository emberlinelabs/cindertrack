//! Work that begins by itself: what there is, what came of it, and the lines in which one is made or changed.

use super::{App, Focus, acts::moment_of, menu::{self, Menu, item}, on, panel::{Page, Sheet}, write::effort_name};
use crate::{
    clean,
    door::{Refused, quoted},
    look::{BOLD, FAINT, FIRE, INK, MINUS, PLUS, SOFT, Style},
    shapes::*,
    t, tty,
    text::{Row, cut, lines, padded, span},
    words,
};
use serde::Deserialize;
use serde_json::{Value as Json, json};
use std::rc::Rc;

#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default, rename_all = "camelCase")]
struct Used {
    share: Option<f64>,
    tokens: f64,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default, rename_all = "camelCase")]
struct Run {
    why: String,
    due_at: f64,
    began_at: Option<f64>,
    ended_at: Option<f64>,
    state: String,
    how: Option<String>,
    note: Option<String>,
    is_asking: bool,
    chat_id: Option<Id>,
    goal_id: Option<Id>,
    goal_round: Option<i64>,
    refused: i64,
    changed: Option<bool>,
    found: Option<String>,
    used: Used,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
pub struct Runs {
    runs: Vec<Run>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
struct Why {
    why: String,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default, rename_all = "camelCase")]
struct Proposal {
    chat_id: Id,
    change: Option<Json>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default, rename_all = "camelCase")]
struct Schedule {
    #[serde(flatten)]
    draft: Draft,
    id: Id,
    is_on: bool,
    paused: Option<Why>,
    is_over: bool,
    next: Vec<f64>,
    running: Option<Run>,
    last: Option<Run>,
    runs: i64,
    used: Used,
    trouble: Option<String>,
    proposal: Option<Proposal>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
pub struct Schedules {
    schedules: Vec<Schedule>,
}
/// What a person writes of it. The parts that come in several kinds stay as the core writes them.
#[derive(Clone, Debug, Default, Deserialize, serde::Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Draft {
    project_id: Id,
    name: String,
    prompt: String,
    adapter: Id,
    options: Json,
    begins: Json,
    zone: String,
    opens: Json,
    own_folder: bool,
    quiet: bool,
    check_first: Option<String>,
    late_minutes: Option<i64>,
    cap: Option<f64>,
    until: Json,
}

impl Schedule {
    fn asks(&self) -> bool {
        self.proposal.is_some()
            || self.running.as_ref().is_some_and(|run| run.is_asking)
            || self.paused.as_ref().is_some_and(|paused| matches!(paused.why.as_str(), "no-change" | "failed"))
            || self.last.as_ref().and_then(|run| run.how.as_deref()).is_some_and(|how| matches!(how, "waits" | "asks"))
    }
}

fn mark(run: &Run) -> (&'static str, Style) {
    match (run.is_asking, run.how.as_deref()) {
        (true, _) | (_, Some("waits" | "capped")) => ("?", FIRE),
        (_, None) => if run.state == "due" { ("◌", FAINT) } else { ("╼", Style::new(crate::look::Paint::Tip)) },
        (_, Some("done" | "quiet")) => ("✓", PLUS),
        (_, Some("failed" | "missed" | "limit" | "no-hub")) => ("✗", MINUS),
        _ => ("·", FAINT),
    }
}
fn says(run: &Run) -> String {
    match (run.is_asking, &run.how) {
        (true, _) => t!("schedule.asking"),
        (_, Some(how)) => t!(&format!("schedule.how.{how}")),
        _ => t!(match run.state.as_str() { "due" => "schedule.due", "checking" => "schedule.checking", _ => "schedule.running" }),
    }
}
fn used(used: &Used) -> String {
    words::facts([used.share.filter(|share| *share > 0.0).map(words::share), (used.tokens > 0.0).then(|| format!("{} {}", words::thousands(used.tokens), t!("stats.token")))].into_iter().flatten())
}

const DAYS: [&str; 7] = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
/// When it begins, in words. What fits no form people speak of stays in the words of cron.
fn when(begins: &Json, zone: &str) -> String {
    let text = |name: &str| begins[name].as_str().unwrap_or_default();
    let is_clock = matches!(text("kind"), "clock" | "once");
    let says = match text("kind") {
        "call" => t!("schedule.when.call"),
        "github" => t!(&format!("schedule.when.{}", text("what"))),
        "once" => t!("schedule.when.once", time = clean::line(text("at")).replace('T', " ")),
        "clock" => clock_words(text("cron")),
        _ => t!("schedule.when.hand"),
    };
    if is_clock && !is_here(zone) { t!("schedule.inZone", when = says, zone = clean::line(zone).replace('_', " ")) } else { says }
}
fn clock_words(cron: &str) -> String {
    let parts: Vec<&str> = cron.split_whitespace().collect();
    let own = || t!(if parts.len() == 5 && parts[2] != "*" && parts[4] != "*" { "schedule.when.ownEither" } else { "schedule.when.own" }, cron = clean::line(cron));
    let [minute, hour, "*", "*", day] = parts[..] else { return own() };
    let every = if hour == "*" { Some(1) } else { hour.strip_prefix("*/").and_then(|every| every.parse::<u32>().ok()).filter(|every| [2, 3, 4, 6, 8, 12].contains(every)) };
    if let Some(every) = every.filter(|_| minute == "0" && day == "*") {
        return if every == 1 { t!("schedule.when.hourly") } else { t!("schedule.when.hours", count = every) };
    }
    let (Ok(minute), Ok(hour)) = (minute.parse::<u32>(), hour.parse::<u32>()) else { return own() };
    let time = format!("{hour:02}:{minute:02}");
    match day {
        "*" => t!("schedule.when.daily", time = time),
        "1-5" => t!("schedule.when.weekdays", time = time),
        _ => match day.parse::<usize>() {
            Ok(day) if day < 8 => t!(&format!("schedule.when.weekly.{}", DAYS[day % 7]), time = time),
            _ => own(),
        },
    }
}
/// The same zone has several names, "Asia/Saigon" and "Asia/Ho_Chi_Minh": it is one when the clock files say the same.
fn is_here(zone: &str) -> bool {
    static KNOWN: std::sync::Mutex<Vec<(String, bool)>> = std::sync::Mutex::new(Vec::new());
    let mut known = KNOWN.lock().unwrap_or_else(|gone| gone.into_inner());
    if let Some((_, is_here)) = known.iter().find(|(one, _)| one == zone) {
        return *is_here;
    }
    let clock = |zone: &str| std::fs::read(std::path::Path::new("/usr/share/zoneinfo").join(zone)).ok();
    let is_name = zone.split('/').all(|part| !part.is_empty() && part != "..");
    let own = zone_here();
    let is_here = zone.is_empty() || zone == own || (is_name && clock(zone).is_some_and(|theirs| clock(&own) == Some(theirs)));
    known.push((zone.into(), is_here));
    is_here
}
/// "17:30" as the two numbers cron wants.
fn time_of(text: &str) -> Option<(u32, u32)> {
    let (hour, minute) = text.trim().split_once([':', 'h', '.'])?;
    let (hour, minute) = (hour.parse().ok()?, if minute.is_empty() { 0 } else { minute.parse().ok()? });
    (hour < 24 && minute < 60).then_some((hour, minute))
}
/// The name of the zone the clock of this computer is in.
fn zone_here() -> String {
    let named = |path: &str| path.split_once("zoneinfo/").map(|(_, zone)| zone.trim_start_matches("posix/").to_string());
    std::env::var("TZ").ok().filter(|zone| zone.contains('/') && !zone.starts_with([':', '/'])).or_else(|| named(&std::fs::read_link("/etc/localtime").ok()?.to_string_lossy())).or_else(|| Some(std::fs::read_to_string("/etc/timezone").ok()?.trim().to_string())).unwrap_or_default()
}
fn moment(at: f64, now: i64) -> String {
    let at = at as i64;
    let day = |at: i64| { let [year, _, _, _, _, _, _, day] = tty::local(at.div_euclid(1000)); (year, day) };
    let time = words::clock(at);
    match () {
        () if day(at) == day(now) => t!("schedule.today", time = time),
        () if day(at) == day(now + words::DAY) => t!("schedule.tomorrow", time = time),
        () if day(at) == day(now - words::DAY) => t!("schedule.yesterday", time = time),
        () => words::clock_of(at, now),
    }
}

impl App {
    pub fn open_schedules(&mut self) {
        self.open_page(Page::Schedules);
    }
    fn schedules(&mut self) -> Result<Option<Rc<Schedules>>, String> {
        self.read::<Schedules>("/api/rounds")
    }
    fn round_do(&mut self, method: &'static str, path: String, body: Option<Json>) {
        self.shell_do(method, &path, body, |app, _| app.is_other("/api/rounds"));
    }

    pub fn schedules_sheet(&mut self, columns: usize) -> Sheet {
        let mut sheet = Sheet::new(t!("schedule.name"));
        let all = match self.schedules() {
            Ok(Some(all)) => all,
            Ok(None) => return Sheet { rows: vec![Row::one(t!("schedule.loading"), FAINT).indent(2)], ..sheet },
            Err(why) => return Sheet { rows: lines(&t!("schedule.failed", why = why), MINUS, columns), ..sheet },
        };
        for (group, name) in ["asks", "on", "off"].iter().enumerate() {
            let some: Vec<&Schedule> = all.schedules.iter().filter(|one| group == if one.asks() { 0 } else if one.is_on || one.running.is_some() { 1 } else { 2 }).collect();
            if some.is_empty() {
                continue;
            }
            if !sheet.rows.is_empty() {
                sheet.rows.push(Row::default());
            }
            sheet.rows.push(Row::one(t!(&format!("schedule.groups.{name}")), if group == 0 { FIRE.with(BOLD) } else { SOFT.with(BOLD) }).indent(2));
            for one in some {
                let run = one.running.as_ref().or(one.last.as_ref());
                let (sign, style) = run.map_or((" ", INK), mark);
                let state = match (&one.running, &one.last) {
                    _ if one.proposal.is_some() => t!("schedule.waitsFor"),
                    (Some(run), _) => says(run),
                    _ if one.is_on => one.next.first().map(|at| t!("schedule.next", time = moment(*at, self.now))).unwrap_or_default(),
                    (_, Some(last)) => t!("schedule.last", how = says(last)),
                    _ => String::new(),
                };
                let id = one.id.clone();
                let name = cut(&clean::line(&one.draft.name), columns.saturating_sub(34).max(16));
                let rest = columns.saturating_sub(crate::screen::width(&name) + crate::screen::width(&state) + 8);
                let when = cut(&when(&one.draft.begins, &one.draft.zone), rest);
                sheet.rows.push(Row::new(vec![span(format!("{sign} "), style), span(name, if one.is_on { INK } else { SOFT }), span(format!("  {when}"), FAINT)]).end(vec![span(state, SOFT)]).press(on(move |app| app.open_page(Page::Schedule(id.clone())))));
            }
        }
        if all.schedules.is_empty() {
            sheet.rows.extend(lines(&t!("schedule.none"), SOFT, columns.min(72)).into_iter().map(|row| row.indent(2)));
        }
        sheet.rows.push(Row::default());
        sheet.rows.push(Row::one(t!("schedule.new"), INK).indent(2).press(on(App::new_schedule)));
        sheet.letter('n', t!("schedule.new"), App::new_schedule);
        sheet
    }

    pub fn schedule_sheet(&mut self, id: &str, columns: usize) -> Sheet {
        let mut sheet = Sheet::new(t!("schedule.name"));
        let all = match self.schedules() {
            Ok(Some(all)) => all,
            Ok(None) => return Sheet { rows: vec![Row::one(t!("schedule.loading"), FAINT).indent(2)], ..sheet },
            Err(why) => return Sheet { rows: lines(&t!("schedule.failed", why = why), MINUS, columns), ..sheet },
        };
        let Some(one) = all.schedules.iter().find(|one| one.id == id) else { return Sheet { rows: vec![Row::one(t!("schedule.gone"), SOFT).indent(2)], ..sheet } };
        let own = quoted(id);
        let way = |rest: &str| format!("/api/rounds/{own}{rest}");
        let wide = columns.min(92);
        sheet.title = clean::line(&one.draft.name);
        sheet.beside = vec![span(t!(if one.is_on { "schedule.on" } else { "schedule.groups.off" }), SOFT)];
        let mut say = |text: String, style: Style| sheet.rows.extend(lines(&text, style, wide).into_iter().map(|row| row.indent(2)));
        let comes = one.next.first().filter(|_| one.is_on).map(|at| t!("schedule.next", time = moment(*at, self.now))).unwrap_or_default();
        say([when(&one.draft.begins, &one.draft.zone), comes].into_iter().filter(|text| !text.is_empty()).collect::<Vec<_>>().join(". "), INK);
        if one.runs > 0 {
            let used = Some(used(&one.used)).filter(|used| !used.is_empty()).unwrap_or_else(|| words::share(0.0));
            say(t!("schedule.used", count = one.runs, used = used), SOFT);
        }
        if one.is_over && !one.is_on {
            say(t!("schedule.over"), SOFT);
        }
        if let Some(why) = &one.trouble {
            say(t!("schedule.trouble", why = words::said(&clean::line(why))), MINUS);
        }
        // What waits for a yes comes before all that was.
        if let Some(proposal) = &one.proposal {
            say(t!(if proposal.change.is_some() { "schedule.proposalChange" } else { "schedule.proposal" }), FIRE);
            for (name, value) in proposal.change.as_ref().and_then(Json::as_object).into_iter().flatten() {
                let value = match name.as_str() {
                    "begins" => when(value, proposal.change.as_ref().and_then(|change| change["zone"].as_str()).unwrap_or(&one.draft.zone)),
                    _ => value.as_str().map_or_else(|| value.to_string(), str::to_string),
                };
                // The core keeps it as the agent wrote it, so every sign of it is seen here too.
                say(format!("{}  {}", clean::line(name), clean::whole(&value)), SOFT);
            }
            for (label, agreed) in [("schedule.agree", true), ("schedule.refuse", false)] {
                let path = way("/proposal");
                sheet.rows.push(Row::one(t!(label), INK).indent(2).press(on(move |app| {
                    // Nobody agrees to words that stood out of sight.
                    if !agreed || !app.brings_rest() {
                        app.round_do("POST", path.clone(), Some(json!({ "agreed": agreed })));
                    }
                })));
            }
            sheet.asks = 0..sheet.rows.len();
            let chat = proposal.chat_id.clone();
            sheet.rows.push(Row::one(t!("schedule.seeChat"), SOFT).indent(2).press(on(move |app| app.go_to_chat(&chat, None))));
        } else if let Some(paused) = one.paused.as_ref().filter(|paused| paused.why != "person") {
            say(t!(&format!("schedule.paused.{}", paused.why)), if matches!(paused.why.as_str(), "failed" | "no-change") { FIRE } else { SOFT });
            if paused.why == "no-change" {
                let path = way("/switch");
                sheet.rows.push(Row::one(t!("schedule.goOn"), INK).indent(2).press(on(move |app| app.round_do("POST", path.clone(), Some(json!({ "isOn": true }))))));
            }
        }
        // What came of it.
        sheet.rows.push(Row::default());
        sheet.rows.push(Row::one(t!("schedule.runs"), SOFT.with(BOLD)).indent(2));
        let runs = self.read::<Runs>(&way("/runs")).ok().flatten();
        let mut folded = 0;
        let fold = |sheet: &mut Sheet, folded: &mut i64| {
            if *folded > 0 {
                sheet.rows.push(Row::one(t!("schedule.quietRuns", count = *folded), FAINT).indent(4));
            }
            *folded = 0;
        };
        for run in runs.iter().flat_map(|runs| &runs.runs) {
            if matches!(run.how.as_deref(), Some("quiet" | "no-need")) {
                folded += 1;
                continue;
            }
            fold(&mut sheet, &mut folded);
            let (sign, style) = mark(run);
            let took = run.began_at.zip(run.ended_at).map(|(from, to)| words::took((to - from) as i64));
            let round = run.goal_round.map(|round| t!("schedule.round", round = round));
            let changed = run.changed.map(|changed| t!(if changed { "schedule.changedYes" } else { "schedule.changedNo" }));
            let why = Some(run.why.as_str()).filter(|why| matches!(*why, "hand" | "call" | "github")).map(|why| t!(&format!("schedule.why.{why}")));
            let facts = words::facts([Some(says(run)), round, changed, why, took, Some(used(&run.used)).filter(|text| !text.is_empty())].into_iter().flatten());
            let mut row = Row::new(vec![span(format!("{sign} "), style), span(padded(&moment(run.due_at, self.now), 16), INK), span(format!("  {}", cut(&facts, wide.saturating_sub(22))), SOFT)]).indent(2);
            if let Some(chat) = run.chat_id.clone() {
                let goal = run.goal_id.clone();
                row = row.press(on(move |app| app.go_to_chat(&chat, goal.as_deref())));
            }
            sheet.rows.push(row);
            let found = run.found.as_deref().or(run.note.as_deref()).map(|text| words::said(&clean::line(text))).unwrap_or_default();
            let refused = if run.refused > 0 { t!("schedule.refused", count = run.refused) } else { String::new() };
            for text in [found, refused].into_iter().filter(|text| !text.is_empty()) {
                sheet.rows.push(Row::one(cut(&text, wide.saturating_sub(6)), FAINT).indent(4));
            }
        }
        fold(&mut sheet, &mut folded);
        if runs.is_some_and(|runs| runs.runs.is_empty()) {
            sheet.rows.push(Row::one(t!("schedule.noRuns"), SOFT).indent(2));
        }
        // What it does.
        sheet.rows.push(Row::default());
        sheet.rows.push(Row::one(t!("schedule.does"), SOFT.with(BOLD)).indent(2));
        for text in if one.proposal.is_some() { clean::whole(&one.draft.prompt) } else { clean::text(&one.draft.prompt) }.lines() {
            sheet.rows.extend(lines(text, INK, wide.saturating_sub(4)).into_iter().map(|row| row.indent(2)));
        }
        sheet.rows.push(Row::default());
        let facts: Vec<(String, String)> = self.facts_of(&one.draft).into_iter().filter(|(_, value)| !value.is_empty()).collect();
        let names = facts.iter().map(|(name, _)| crate::screen::width(name)).max().unwrap_or(0).min(wide / 2) + 2;
        for (name, value) in facts {
            sheet.rows.push(Row::new(vec![span(padded(&name, names), FAINT), span(cut(&value, wide.saturating_sub(names)), SOFT)]).indent(2));
        }
        if one.draft.begins["kind"] == "call" {
            let path = way("/key");
            sheet.rows.push(Row::one(t!("schedule.copyExample"), INK).indent(2).press(on(move |app| app.shell_do("GET", &path, None, |app, key| {
                app.copy(key["example"].as_str().unwrap_or_default());
                app.say(t!("schedule.copied"), false);
            }))));
        }
        let is_new = one.proposal.as_ref().is_some_and(|proposal| proposal.change.is_none());
        if is_new {
            // All of it is what one agrees to, down to its last word.
            sheet.asks = 0..sheet.rows.len();
        } else {
            let (run, switch, is_on) = (way("/run"), way("/switch"), one.is_on);
            sheet.letter('r', t!("schedule.run"), move |app| app.round_do("POST", run.clone(), Some(json!({}))));
            sheet.letter('s', t!(if is_on { "tui.off" } else { "tui.on" }), move |app| app.round_do("POST", switch.clone(), Some(json!({ "isOn": !is_on }))));
            let (draft, own) = (one.draft.clone(), id.to_string());
            sheet.letter('c', t!("schedule.change"), move |app| app.write_schedule(draft.clone(), Some(own.clone())));
            let draft = one.draft.clone();
            sheet.letter('y', t!("schedule.copy"), move |app| app.write_schedule(Draft { zone: zone_here(), ..draft.clone() }, None));
        }
        let (path, name) = (way(""), clean::line(&one.draft.name));
        sheet.letter('x', t!("schedule.remove").trim_end_matches('…'), move |app| {
            let path = path.clone();
            app.open_menu(Menu::ask(t!("schedule.removeName", name = name.clone()), lines(&t!("schedule.removeWhy"), SOFT, 64), t!("schedule.cancel"), t!("schedule.removeYes"), move |app| {
                app.close_page();
                app.round_do("DELETE", path.clone(), None);
            }));
        });
        sheet
    }
    /// A chat that may lie far back in the list, and the goal in it.
    pub fn go_to_chat(&mut self, chat: &str, goal: Option<&str>) {
        self.store.need("chats", chat);
        self.open_chat(chat);
        match goal {
            Some(goal) => self.open_goal(goal),
            None => self.focus = Focus::Box,
        }
    }

    /// All but its name, its words and when it begins, as lines.
    fn facts_of(&self, draft: &Draft) -> Vec<(String, String)> {
        let yes = |is_on: bool| if is_on { t!("tui.on") } else { String::new() };
        let agent = self.known.agents.values().flat_map(|known| &known.agents).find(|agent| agent.id == draft.adapter);
        let label = agent.map_or_else(|| clean::line(&draft.adapter), |agent| clean::line(&agent.label));
        let who = if draft.options.is_null() { format!("{label}, {}", t!("schedule.asAgent")) } else {
            let model = draft.options["model"].as_str().map(|id| agent.and_then(|agent| agent.models.iter().find(|model| model.id == id)).map_or_else(|| clean::line(id), |model| clean::line(&model.label)));
            words::facts([Some(label), model, draft.options["effort"].as_str().map(effort_name), draft.options["permission"].as_str().map(|one| t!(&format!("box.permissions.{one}")))].into_iter().flatten())
        };
        let opens = draft.opens["kind"].as_str().unwrap_or("new");
        let goal = draft.opens["goalId"].as_str().and_then(|id| self.store.goals.get(id)).map(|goal| clean::line(&goal.title));
        let until = match draft.until["kind"].as_str() { Some("rounds") => t!("schedule.everyRounds", count = draft.until["count"].as_i64().unwrap_or(1)), Some("measure") => t!("schedule.untils.measure"), _ => String::new() };
        vec![
            (t!("schedule.project"), self.store.project(&draft.project_id).map_or_else(|| t!("schedule.wrong.no-project"), |project| clean::line(&project.name))),
            (t!("schedule.agent"), who),
            (t!("schedule.opens"), words::facts([Some(t!(&format!("schedule.open.{opens}"))), goal].into_iter().flatten())),
            (t!("schedule.check"), draft.check_first.as_deref().map(clean::line).unwrap_or_default()),
            (t!("schedule.folder"), yes(draft.own_folder)),
            (t!("schedule.quiet"), yes(draft.quiet)),
            (t!("schedule.cap"), draft.cap.map(words::share).unwrap_or_default()),
            (t!("schedule.until"), until),
        ]
    }

    // Making and changing one

    pub fn new_schedule(&mut self) {
        let project = self.project_id();
        // The words that stand in the box are most often what is to be done again.
        let prompt = self.draft().field.text.trim().to_string();
        let adapter = self.agent().map(|agent| agent.id.clone()).unwrap_or_default();
        self.write_schedule(Draft { project_id: project, prompt, adapter, begins: json!({ "kind": "clock", "cron": "0 9 * * 1-5" }), zone: zone_here(), opens: json!({ "kind": "new" }), until: json!({ "kind": "off" }), ..Draft::default() }, None);
    }
    fn write_schedule(&mut self, draft: Draft, id: Option<Id>) {
        self.plan = (draft, id, Ok(vec![]));
        self.ask_times();
        self.open_page(Page::ScheduleForm);
    }
    /// Whether this can be, and when it would begin, before it is saved.
    fn ask_times(&mut self) {
        let body = json!({ "begins": self.plan.0.begins, "zone": self.plan.0.zone });
        self.post("/api/rounds/times".into(), body, |app, answer: Result<Json, Refused>| {
            app.plan.2 = answer.map(|said| said["next"].as_array().into_iter().flatten().filter_map(Json::as_f64).collect()).map_err(|why| schedule_why(&why));
        });
    }
    fn set_begins(&mut self, begins: Json) {
        self.plan.0.begins = begins;
        self.ask_times();
    }
    fn set_cron(&mut self, cron: String) {
        self.set_begins(json!({ "kind": "clock", "cron": cron }));
    }

    pub fn schedule_form(&mut self, columns: usize) -> Sheet {
        let (draft, id, times) = self.plan.clone();
        let mut sheet = Sheet::new(t!(if id.is_some() { "schedule.edit" } else { "schedule.new" }));
        let wide = columns.min(92);
        let names = 36.min(wide / 2);
        let mut line = |name: String, value: String, empty: String, press: super::Press| {
            let is_empty = value.is_empty();
            sheet.rows.push(Row::new(vec![span(padded(&name, names), SOFT), span(cut(if is_empty { &empty } else { &value }, wide.saturating_sub(names + 4)), if is_empty { FAINT } else { INK })]).indent(2).press(press));
        };
        line(t!("schedule.label"), clean::line(&draft.name), t!("schedule.noName"), on(|app| {
            let now = app.plan.0.name.clone();
            app.open_menu(Menu::prompt(t!("schedule.label"), now, "", |app, text| app.plan.0.name = text.trim().chars().take(80).collect()));
        }));
        line(t!("schedule.prompt"), clean::line(&draft.prompt), t!(if draft.opens["kind"] == "goal" { "schedule.goalWish" } else { "schedule.noPrompt" }), on(|app| {
            let now = app.plan.0.prompt.clone();
            app.open_menu(Menu { tall: 8, foot: vec![("⏎".into(), t!("tui.done")), ("^J".into(), t!("keys.does.newLine"))], ..Menu::prompt(t!("schedule.prompt"), now, "", |app, text| app.plan.0.prompt = text.trim_end().to_string()).may_be_empty() });
        }));
        line(t!("schedule.begins"), when(&draft.begins, &draft.zone), String::new(), on(App::choose_begins));
        let mut facts = self.facts_of(&draft).into_iter();
        let mut next = || facts.next().unwrap_or_default();
        let presses: [fn(&mut App); 8] = [App::choose_schedule_project, App::choose_schedule_agent, App::choose_opens, App::ask_check, |app| app.plan.0.own_folder ^= true, |app| app.plan.0.quiet ^= true, App::ask_cap, App::choose_until];
        for (at, press) in presses.into_iter().enumerate() {
            let (name, value) = next();
            // Until when is asked of rounds of a goal only.
            if at < 7 || draft.opens["kind"] == "goal" {
                line(name, value, t!("tui.off"), on(press));
            }
        }
        sheet.rows.push(Row::default());
        match &times {
            Ok(times) if !times.is_empty() => {
                let times = words::facts(times.iter().map(|at| moment(*at, self.now)));
                sheet.rows.push(Row::one(t!("schedule.nextThree", times = times), SOFT).indent(2));
            }
            Err(why) => sheet.rows.push(Row::one(why.clone(), MINUS).indent(2)),
            _ => {}
        }
        sheet.rows.push(Row::default());
        if id.is_some() {
            sheet.rows.push(Row::one(t!("schedule.save"), INK.with(BOLD)).indent(2).press(on(|app| app.save_schedule(None))));
        } else {
            sheet.rows.push(Row::one(t!("schedule.saveOn"), INK.with(BOLD)).indent(2).press(on(|app| app.save_schedule(Some(true)))));
            sheet.rows.push(Row::one(t!("schedule.saveOff"), INK).indent(2).press(on(|app| app.save_schedule(Some(false)))));
            let examples = |app: &mut App| {
                let items = ["closer", "slowest", "alarm", "promised"].map(|name| item(t!(&format!("schedule.examples.{name}.name")), move |app| {
                    (app.plan.0.name, app.plan.0.prompt) = (t!(&format!("schedule.examples.{name}.name")), t!(&format!("schedule.examples.{name}.prompt")));
                })).into();
                app.open_menu(Menu::new(t!("schedule.fromExample"), items));
            };
            sheet.letter('e', t!("schedule.fromExample"), examples);
        }
        sheet
    }
    fn choose_begins(&mut self) {
        let at = |app: &mut App, days: &'static str| app.open_menu(Menu::prompt(t!("schedule.at"), "09:00", "", move |app, text| match time_of(text) {
            Some((hour, minute)) => app.set_cron(format!("{minute} {hour} * * {days}")),
            None => app.say(t!("schedule.wrong.no-date"), true),
        }));
        let kind = |what: &'static str| move |app: &mut App| app.set_begins(json!({ "kind": what }));
        let hub = |what: &'static str| move |app: &mut App| app.set_begins(json!({ "kind": "github", "what": what }));
        let items = vec![
            item(t!("schedule.agains.hours"), |app| {
                let items = [1, 2, 3, 4, 6, 8, 12].map(|every| item(if every == 1 { t!("schedule.when.hourly") } else { t!("schedule.when.hours", count = every) }, move |app| app.set_cron(if every == 1 { "0 * * * *".into() } else { format!("0 */{every} * * *") }))).into();
                app.open_menu(Menu::new(t!("schedule.every"), items));
            }),
            item(t!("schedule.agains.daily"), move |app| at(app, "*")),
            item(t!("schedule.agains.weekdays"), move |app| at(app, "1-5")),
            item(t!("schedule.agains.weekly"), move |app| {
                let items = [1, 2, 3, 4, 5, 6, 0].map(|day| item(t!(&format!("schedule.when.weekly.{}", DAYS[day]), time = "").trim_end().to_string(), move |app| at(app, ["0", "1", "2", "3", "4", "5", "6"][day]))).into();
                app.open_menu(Menu::new(t!("schedule.day"), items));
            }),
            item(t!("schedule.agains.own"), |app| {
                let now = app.plan.0.begins["cron"].as_str().unwrap_or("0 9 * * 1-5").to_string();
                app.open_menu(Menu::prompt(t!("schedule.cron"), now, "", |app, text| app.set_cron(text.trim().into())));
            }),
            item(t!("schedule.kinds.once"), |app| app.open_menu(Menu::prompt(t!("schedule.date"), "", t!("tui.moment"), |app, text| match moment_of(text, app.now) {
                Some(at) => {
                    let [year, month, day, hour, minute, ..] = tty::local(at.div_euclid(1000));
                    app.plan.0.zone = zone_here();
                    app.set_begins(json!({ "kind": "once", "at": format!("{year:04}-{:02}-{day:02}T{hour:02}:{minute:02}", month + 1) }));
                }
                None => app.say(t!("schedule.wrong.no-date"), true),
            }))),
            item(t!("schedule.when.checks"), hub("checks")),
            item(t!("schedule.when.review"), hub("review")),
            item(t!("schedule.kinds.call"), kind("call")),
            item(t!("schedule.kinds.hand"), kind("hand")),
        ];
        self.open_menu(Menu::new(t!("schedule.begins"), items));
    }
    fn choose_schedule_project(&mut self) {
        let now = self.plan.0.project_id.clone();
        let items = self.store.projects.iter().map(|project| { let id = project.id.clone(); item(clean::line(&project.name), move |app| app.plan.0.project_id = id.clone()).on(project.id == now) }).collect();
        self.open_menu(Menu::new(t!("schedule.project"), items).find(t!("list.finder.projects")));
    }
    fn choose_schedule_agent(&mut self) {
        let now = self.plan.0.adapter.clone();
        let items = self.agents().iter().filter(|agent| agent.installed).map(|agent| {
            let (id, label, start, models) = (agent.id.clone(), clean::line(&agent.label), json!(agent.start), agent.models.clone());
            let permissions = agent.abilities.permissions.clone();
            item(label.clone(), move |app| {
                (app.plan.0.adapter, app.plan.0.options) = (id.clone(), Json::Null);
                // As the agent begins by itself, or with a model and a permission of its own.
                let mut items = vec![item(t!("schedule.asAgent"), |_| {})];
                items.extend(models.iter().map(|model| {
                    let (mut options, permissions, efforts) = (start.clone(), permissions.clone(), model.efforts.clone());
                    options["model"] = json!(model.id);
                    if !efforts.iter().any(|one| options["effort"] == one.as_str()) {
                        options["effort"] = json!(model.default_effort);
                    }
                    item(clean::line(&model.label), move |app| {
                        app.plan.0.options = options.clone();
                        let pick = |name: &'static str, value: Json| move |app: &mut App| app.plan.0.options[name] = value.clone();
                        let items = permissions.iter().map(|one| item(t!(&format!("box.permissions.{}", one.name())), pick("permission", json!(one))).on(options["permission"] == json!(one))).collect();
                        app.open_menu(Menu::new(t!("tui.permission"), items));
                        if !efforts.is_empty() {
                            let items = efforts.iter().map(|one| item(effort_name(one), pick("effort", json!(one))).on(options["effort"] == one.as_str())).collect();
                            app.open_menu(Menu::new(t!("tui.effort"), items));
                        }
                    })
                }));
                app.open_menu(Menu::new(label.clone(), items));
            }).on(agent.id == now)
        }).collect::<Vec<menu::Item>>();
        self.open_menu(Menu::new(t!("schedule.agent"), items));
    }
    fn choose_opens(&mut self) {
        let mut items = vec![item(t!("schedule.open.new"), |app| app.plan.0.opens = json!({ "kind": "new" })), item(t!("schedule.open.same"), |app| app.plan.0.opens = json!({ "kind": "same" })), menu::head(t!("schedule.open.goal"))];
        let mut goals: Vec<_> = self.store.goals.values().filter(|goal| goal.project_id == self.plan.0.project_id && !matches!(goal.state, GoalState::Done | GoalState::Dropped)).collect();
        goals.sort_by(|a, b| b.changed_at.total_cmp(&a.changed_at));
        items.extend(goals.into_iter().map(|goal| { let id = goal.id.clone(); item(clean::line(&goal.title), move |app| app.plan.0.opens = json!({ "kind": "goal", "goalId": id, "sameChat": false })) }));
        self.open_menu(Menu::new(t!("schedule.opens"), items));
    }
    fn ask_check(&mut self) {
        let now = self.plan.0.check_first.clone().unwrap_or_default();
        self.open_menu(Menu { text: lines(&t!("schedule.checkWhy"), SOFT, 60), ..Menu::prompt(t!("schedule.check"), now, "", |app, text| app.plan.0.check_first = Some(text.trim().to_string()).filter(|text| !text.is_empty())).may_be_empty() });
    }
    fn ask_cap(&mut self) {
        let now = self.plan.0.cap.map(|cap| words::number(cap * 100.0)).unwrap_or_default();
        self.open_menu(Menu::prompt(format!("{} ({})", t!("schedule.cap"), t!("schedule.capUnit")), now, t!(if self.plan.0.opens["kind"] == "goal" { "schedule.capGoal" } else { "schedule.capNote" }), |app, text| match text.trim().replace(',', ".").parse::<f64>() {
            Ok(share) if (0.1..=100.0).contains(&share) => app.plan.0.cap = Some(share / 100.0),
            _ if text.trim().is_empty() => app.plan.0.cap = None,
            _ => app.say(t!("schedule.wrongCap"), true),
        }).may_be_empty());
    }
    fn choose_until(&mut self) {
        let items = vec![
            item(t!("schedule.untils.off"), |app| app.plan.0.until = json!({ "kind": "off" })),
            item(t!("schedule.untils.rounds"), |app| app.open_menu(Menu::prompt(t!("schedule.count"), "5", "", |app, text| if let Some(count) = text.trim().parse::<u32>().ok().filter(|count| (1..=100).contains(count)) { app.plan.0.until = json!({ "kind": "rounds", "count": count }) }))),
            item(t!("schedule.untils.measure"), |app| app.plan.0.until = json!({ "kind": "measure" })),
        ];
        self.open_menu(Menu::new(t!("schedule.until"), items));
    }
    fn save_schedule(&mut self, is_on: Option<bool>) {
        let (draft, id, _) = &self.plan;
        let missing = if draft.name.trim().is_empty() { "schedule.noName" } else if draft.prompt.trim().is_empty() && draft.opens["kind"] != "goal" { "schedule.noPrompt" } else if draft.project_id.is_empty() { "schedule.noProject" } else { "" };
        if !missing.is_empty() {
            return self.say(t!(missing), true);
        }
        let mut body = json!(draft);
        if let Some(is_on) = is_on {
            body["isOn"] = json!(is_on);
        }
        let path = id.as_ref().map_or("/api/rounds".into(), |id| format!("/api/rounds/{}", quoted(id)));
        self.post(path, body, |app, answer: Result<Json, Refused>| match answer {
            Ok(_) => {
                app.is_other("/api/rounds");
                // It stays as it was written until the core has it.
                if app.panel.last().is_some_and(|open| open.page == Page::ScheduleForm) {
                    app.close_page();
                }
            }
            Err(why) => app.say(t!("schedule.notDone", why = schedule_why(&why)), true),
        });
    }
}
fn schedule_why(why: &Refused) -> String {
    let key = format!("schedule.wrong.{}", why.code);
    if words::has(&key) { t!(&key) } else { words::said(&why.text) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_reads_what_the_core_says() {
        examples::read::<Schedules>("schedules");
        examples::read::<Runs>("runs");
    }

    #[test]
    fn a_time_is_said_as_people_say_it() {
        let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
        words::speak("en");
        let says = ["0 9 * * 1-5", "5 7 * * *", "0 */6 * * *", "0 * * * *", "30 18 * * 0", "0 9 1 * *", "0 9 1 * 1", "*/5 9 * * *"].map(clock_words);
        assert_eq!(says, ["Monday to Friday 09:00", "Every day 07:05", "Every 6 hours", "Every hour", "Every Sunday 18:30", "By cron 0 9 1 * *", "By cron 0 9 1 * 1, on the day of the month or the weekday, either is enough", "By cron */5 9 * * *"]);
        assert_eq!([time_of("7:05"), time_of("17h"), time_of("25:00"), time_of("x")], [Some((7, 5)), Some((17, 0)), None, None]);
    }
}
