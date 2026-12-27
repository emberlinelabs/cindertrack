//! Screens an agent made of our own parts: read, filled in, pressed. A page of its own HTML has no place in a terminal and opens in the app.

use super::{App, menu::{Menu, item}, on, panel::{Page, Sheet}, talk};
use crate::{
    clean, code,
    look::{BOLD, FAINT, FIRE, INK, MINUS, PLUS, Paint, SOFT, Style, UNDER},
    markdown,
    screen::width,
    shapes::*,
    t,
    text::{Row, Span, cut, lines, padded, span, wide, wrap},
    values::{Spot, as_text, exact, fault_of, moment_in, number_of, place_of, put, read, text_of, touch, value_of},
    words,
};
use serde::Deserialize;
use serde_json::{Value as Json, json};
use std::{collections::{BTreeMap, HashMap, HashSet}, rc::Rc};

/// What stands on a surface now.
#[derive(Default)]
pub struct Held {
    version: u32,
    is_page: bool,
    parts: HashMap<String, Json>,
    /// The data as the core has it, and with what was written here and has not come back yet.
    told: Json,
    data: Json,
    typed: BTreeMap<String, (Json, bool)>,
    bindings: Vec<Binding>,
    /// Which tab is open, and what was unfolded, by the place of the part.
    tabs: HashMap<String, usize>,
    opened: HashSet<String>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
pub struct Binding {
    id: Id,
    path: Option<String>,
    label: String,
    state: String,
    does: Json,
    ran: Option<Ran>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
struct Ran {
    said: Option<String>,
}
impl Binding {
    /// What a person agrees to, word for word.
    fn words(&self) -> Option<String> {
        self.does[if self.does["type"] == "command" { "command" } else { "wish" }].as_str().map(str::to_string)
    }
}
impl Held {
    fn settle(&mut self) {
        self.data = self.told.clone();
        for (path, (value, _)) in &self.typed {
            put(&mut self.data, path, value.clone());
        }
    }
    fn hear(&mut self, frame: SurfaceFrame) {
        if frame.whole {
            self.told = json!({});
        }
        for (path, value) in &frame.set {
            put(&mut self.told, path, value.clone());
        }
        // Sent before this was written, so the core has it, or what came after it from somewhere else.
        self.typed.retain(|path, (_, is_sent)| !(*is_sent && (frame.whole || frame.set.keys().any(|place| touch(place, path)))));
        self.version = frame.version;
        if let Some(body) = &frame.body {
            self.is_page = body["kind"] == "page";
            self.parts = body["parts"]["components"].as_array().into_iter().flatten().filter_map(|one| Some((one["id"].as_str()?.to_string(), one.clone()))).collect();
        }
        if let Some(bindings) = frame.bindings {
            self.bindings = bindings.into_iter().filter_map(|one| serde_json::from_value(one).ok()).collect();
        }
        self.settle();
    }
}

impl App {
    pub fn open_surface(&mut self, id: &str) {
        self.open_page(Page::Surface(id.into()));
    }
    /// The one that is looked at is told of by the core, and no other.
    pub fn watch_surface(&mut self) {
        let wanted = self.panel.iter().rev().find_map(|open| if let Page::Surface(id) = &open.page { Some(id.clone()) } else { None });
        if self.watched == wanted || !self.store.is_on {
            return;
        }
        if let Some(old) = self.watched.take() {
            self.store.out.push(json!({ "type": "watch-surface", "surfaceId": old, "on": false }));
        }
        if let Some(new) = &wanted {
            self.store.out.push(json!({ "type": "watch-surface", "surfaceId": new, "on": true }));
        }
        self.watched = wanted;
    }
    pub fn take_surface(&mut self, frame: SurfaceFrame) {
        let id = frame.surface_id.clone();
        let is_whole = frame.whole;
        let held = self.surfaces.entry(id.clone()).or_default();
        held.hear(frame);
        // What was written while there was no line.
        let left: serde_json::Map<String, Json> = held.typed.iter().filter(|(_, (_, is_sent))| is_whole && !is_sent).map(|(path, (value, _))| (path.clone(), value.clone())).collect();
        if !left.is_empty() {
            self.send_filled(&id, left);
        }
    }
    fn fill_surface(&mut self, id: &str, path: &str, value: Json) {
        let Some(held) = self.surfaces.get_mut(id) else { return };
        if read(&held.data, path) == Some(&value) {
            return;
        }
        held.typed.insert(path.into(), (value.clone(), false));
        held.settle();
        self.send_filled(id, [(path.to_string(), value)].into_iter().collect());
    }
    fn send_filled(&mut self, id: &str, set: serde_json::Map<String, Json>) {
        let own = id.to_string();
        let sent = set.clone();
        self.act_then(json!({ "type": "surface-fill", "surfaceId": id, "set": set }), on(move |app| {
            let Some(held) = app.surfaces.get_mut(&own) else { return };
            for (path, value) in &sent {
                if held.typed.get(path).is_some_and(|(now, _)| now == value) {
                    if read(&held.told, path) == Some(value) { held.typed.remove(path); } else { held.typed.insert(path.clone(), (value.clone(), true)); }
                }
            }
        }));
    }
    /// What a press or a choice carries to the agent, as it is at this moment.
    fn tell_surface(&mut self, id: &str, action: &Json, spot: &Spot) {
        let Some(held) = self.surfaces.get(id) else { return };
        let event = &action["event"];
        if !event.is_object() {
            return;
        }
        let name = as_text(&event["name"]);
        let values = value_of(&event["context"], &held.data, spot).filter(Json::is_object).unwrap_or_else(|| json!({}));
        let who = self.store.surfaces.get(id).map(|line| self.known.label(&line.made_by)).unwrap_or_default();
        self.act_then(json!({ "type": "surface-tell", "surfaceId": id, "version": held.version, "name": name, "values": values }), on(move |app| app.say(t!("surface.told", agent = who.clone()), false)));
    }

    // The page

    pub fn surface_sheet(&mut self, id: &str, columns: usize) -> Sheet {
        let Some(line) = self.store.surfaces.get(id).cloned() else {
            self.store.need("surfaces", id);
            return Sheet { rows: vec![Row::one(t!("surface.gone"), SOFT).indent(2)], ..Sheet::new(t!("surface.ones")) };
        };
        let who = self.known.label(&line.made_by);
        let mut sheet = Sheet::new(if line.title.is_empty() { t!("surface.drawing", agent = who.clone()) } else { clean::line(&line.title) });
        let wide = columns.min(110);
        let is_page = line.kind == "page";
        let by = t!(if is_page { "surface.pageBy" } else { "surface.by" }, agent = who, time = words::moment(line.changed_at as i64, self.now));
        sheet.rows.push(Row::one(by, FAINT).indent(2));
        sheet.rows.push(Row::default());
        let place = format!("/surface/{}", crate::door::quoted(id));
        let own: Rc<str> = id.into();
        if line.closed_at.is_some() {
            sheet.rows.extend(lines(&t!("surface.closed"), SOFT, wide).into_iter().map(|row| row.indent(2)));
            let id = own.clone();
            sheet.rows.push(Row::one(t!("surface.bringBack"), INK).indent(2).press(on(move |app| _ = app.act(json!({ "type": "surface-close", "surfaceId": &*id, "closed": false })))));
            return sheet;
        }
        if is_page {
            sheet.rows.extend(lines(&t!("tui.pageInApp"), SOFT, wide).into_iter().map(|row| row.indent(2)));
            sheet.rows.push(Row::one(t!("tui.openInApp"), INK).indent(2).press(on({ let place = place.clone(); move |app| app.browse_app(&place) })));
        } else if let Some(held) = self.surfaces.get(id).filter(|held| held.version > 0 || !held.parts.is_empty()) {
            let folder = line.chat_id.as_ref().and_then(|chat| self.store.chats.get(chat)).map(|chat| chat.folder.clone()).or_else(|| self.store.project(&line.project_id).map(|project| project.path.clone())).unwrap_or_default();
            let from = sheet.rows.len();
            sheet.rows.extend(asks(&own, held, &self.short_path(&folder), wide, from));
            sheet.asks = from..sheet.rows.len();
            let drawn = Ground { id: own.clone(), held }.part("root", &Spot::default(), wide, 0);
            if drawn.is_empty() {
                sheet.rows.push(Row::one(t!("surface.notYet"), SOFT).indent(2));
            }
            sheet.rows.extend(drawn.into_iter().map(|row| row.indent(2)));
        } else {
            sheet.rows.push(Row::one(t!("settings.loading"), FAINT).indent(2));
        }
        let act = |action: Json| move |app: &mut App| _ = app.act(action.clone());
        sheet.letter('i', t!(if line.pinned { "surface.unpin" } else { "surface.pin" }), act(json!({ "type": "surface-pin", "surfaceId": id, "pinned": !line.pinned })));
        sheet.letter('v', t!("tui.versions"), { let id = own.clone(); move |app| app.open_versions(&id) });
        sheet.letter('w', t!("surface.save").trim_end_matches('…'), { let id = own.clone(); let name = line.saved_as.clone().unwrap_or_default(); move |app| {
            let id = id.clone();
            app.open_menu(Menu::prompt(t!("surface.saveAs"), name.clone(), "", move |app, name| {
                let saved = name.trim().to_string();
                app.act_then(json!({ "type": "surface-save", "surfaceId": &*id, "name": saved }), on(move |app| app.say(t!("surface.saved", name = saved.clone()), false)));
            }));
        } });
        sheet.letter('o', t!("tui.openInApp"), move |app| app.browse_app(&place));
        sheet.letter('x', t!("surface.close"), move |app| {
            app.close_page();
            app.act(json!({ "type": "surface-close", "surfaceId": &*own, "closed": true }));
        });
        sheet
    }
    fn open_versions(&mut self, id: &str) {
        #[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
        #[serde(default, rename_all = "camelCase")]
        struct Version {
            version: u32,
            made_by: String,
            at: f64,
        }
        let own = id.to_string();
        self.get(format!("/api/surfaces/{}/versions", crate::door::quoted(id)), move |app, answer: Result<Json, crate::door::Refused>| {
            let all: Vec<Version> = match answer {
                Ok(said) => serde_json::from_value(said.get("versions").cloned().unwrap_or(said)).unwrap_or_default(),
                Err(why) => return app.say(t!("surface.versionsFailed", reason = words::said(&why.text)), true),
            };
            let items = all.into_iter().map(|one| {
                let (own, version) = (own.clone(), one.version);
                item(t!("surface.version", version = version), move |app| _ = app.act(json!({ "type": "surface-back", "surfaceId": own, "version": version }))).note(t!("surface.versionBy", agent = app.known.label(&one.made_by), time = words::moment(one.at as i64, app.now)))
            }).collect();
            app.open_menu(Menu::new(t!("tui.versions"), items));
        });
    }
    /// Those of the open chat, then the pinned ones, then those that were closed.
    pub fn surfaces_sheet(&mut self, columns: usize) -> Sheet {
        let mut sheet = Sheet::new(t!("surface.ones"));
        let project = self.project_id();
        let mut all: Vec<Rc<SurfaceLine>> = self.store.surfaces.values().filter(|line| line.pinned || line.chat_id == self.chat || (self.chat.is_none() && line.project_id == project)).cloned().collect();
        all.sort_by(|a, b| b.changed_at.total_cmp(&a.changed_at));
        for (group, name) in ["surface.all", "surface.pinned", "surface.closedOnes"].iter().enumerate() {
            let some: Vec<_> = all.iter().filter(|line| group == if line.closed_at.is_some() { 2 } else if line.chat_id == self.chat && !line.pinned { 0 } else { 1 }).collect();
            if some.is_empty() {
                continue;
            }
            if !sheet.rows.is_empty() {
                sheet.rows.push(Row::default());
            }
            sheet.rows.push(Row::one(t!(name), SOFT.with(BOLD)).indent(2));
            for line in some {
                let id = line.id.clone();
                sheet.rows.push(Row::one(cut(&clean::line(&line.title), columns.saturating_sub(16)), INK).end(vec![span(words::ago(line.changed_at as i64, self.now).0, FAINT)]).indent(2).press(on(move |app| app.open_surface(&id))));
            }
        }
        // Those that lie in the files of the project are opened as new ones.
        if !project.is_empty() {
            #[derive(Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
            #[serde(default)]
            struct Saved {
                name: String,
                title: String,
            }
            #[derive(Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
            #[serde(default)]
            struct AllSaved {
                surfaces: Vec<Saved>,
            }
            let saved = self.read::<AllSaved>(&format!("/api/projects/{}/surfaces", crate::door::quoted(&project))).ok().flatten();
            for (at, one) in saved.iter().flat_map(|saved| &saved.surfaces).enumerate() {
                if at == 0 {
                    if !sheet.rows.is_empty() {
                        sheet.rows.push(Row::default());
                    }
                    sheet.rows.push(Row::one(t!("tui.savedSurfaces"), SOFT.with(BOLD)).indent(2));
                }
                let (name, project) = (one.name.clone(), project.clone());
                sheet.rows.push(Row::one(cut(&clean::line(&one.title), columns.saturating_sub(24)), INK).end(vec![span(clean::line(&one.name), FAINT)]).indent(2).press(on(move |app| {
                    let id = crate::door::id_beside(&project, &crate::door::new_id());
                    let then = id.clone();
                    app.act_then(json!({ "type": "surface-open", "projectId": project, "name": name, "surfaceId": id }), on(move |app| app.open_surface(&then)));
                })));
            }
        }
        if sheet.rows.is_empty() {
            sheet.rows.push(Row::one(t!("tui.noSurfaces"), SOFT).indent(2));
        }
        sheet
    }
    fn choose_value(&mut self, id: &Rc<str>, path: Option<String>, value: Json, its: &Json, spot: &Spot) {
        if let Some(path) = path {
            self.fill_surface(id, &path, value);
        }
        self.tell_surface(id, &its["action"], spot);
    }
}

/// What the surface wants to run, asked by the app itself and outside of what the agent drew: word for word, with where and when. The way out stands first,
/// and a yes counts once all lines down to it were seen. `from`: the line of the page these begin at.
fn asks(id: &Rc<str>, held: &Held, folder: &str, wide: usize, from: usize) -> Vec<Row> {
    let mut rows = Vec::new();
    let mut seen = HashSet::new();
    for one in &held.bindings {
        let Some(command) = one.words() else { continue };
        let is_command = one.does["type"] == "command";
        let answer = |agreed: bool, line: usize| {
            let mut action = json!({ "type": "surface-agree", "surfaceId": &**id, "bindingId": one.id, "command": command, "agreed": agreed });
            if let Some(every) = one.does.get("every") {
                action["every"] = every.clone();
            }
            on(move |app| if !agreed || !app.brings_until(from + line + 1) { _ = app.act(action.clone()) })
        };
        let label = clean::line(&one.label);
        let mut say = |text: String, style: Style| rows.extend(lines(&text, style, wide).into_iter().map(|row| row.indent(2)));
        match one.state.as_str() {
            "asked" => {
                if !seen.insert((command.clone(), one.path.is_none().then(|| label.clone()))) {
                    continue;
                }
                say(match (&one.path, is_command) { (Some(_), _) => t!("surface.wantsRun"), (_, true) => t!("surface.wantsPress", label = label), _ => t!("surface.wantsGoal", label = label) }, FIRE);
                say(clean::whole(&command), INK);
                if is_command {
                    let when = if one.path.is_none() { t!("surface.onPress") } else { one.does["every"].as_f64().map_or_else(|| t!("surface.onceSeen"), |every| t!("surface.every", time = words::duration((every * 1000.0) as i64))) };
                    say(format!("{when}. {} {folder}", t!("surface.folder")), SOFT);
                }
                rows.push(Row::one(t!("surface.refuse"), INK).indent(2).press(answer(false, rows.len())));
                rows.push(Row::one(t!(if is_command { "surface.allow" } else { "surface.allowGoal" }), INK).indent(2).press(answer(true, rows.len())));
                rows.push(Row::default());
            }
            "refused" => {
                // It is allowed from here too, so it is said here too.
                say(clean::whole(&command), SOFT);
                rows.push(Row::one(t!("surface.refused", label = label), SOFT).end(vec![span(t!("surface.allow"), INK)]).indent(2).press(answer(true, rows.len())));
                rows.push(Row::default());
            }
            "failed" if one.path.is_some() => {
                let again = json!({ "type": "surface-run", "surfaceId": &**id, "bindingId": one.id });
                rows.push(Row::one(t!("surface.sourceFailed", label = label), MINUS).end(vec![span(t!("surface.again"), INK)]).indent(2).press(on(move |app| _ = app.act(again.clone()))));
                rows.extend(clean::text(one.ran.as_ref().and_then(|ran| ran.said.as_deref()).unwrap_or_default()).lines().take(6).map(|line| Row::one(cut(line, wide), FAINT).indent(2)));
                rows.push(Row::default());
            }
            _ => {}
        }
    }
    rows
}

/// Everything below one screen is drawn from here.
struct Ground<'a> {
    id: Rc<str>,
    held: &'a Held,
}
const DEEPEST: usize = 40;
const MOST_REPEATED: usize = 200;

impl Ground<'_> {
    fn text(&self, value: &Json, spot: &Spot) -> String {
        clean::text(&text_of(value, &self.held.data, spot))
    }
    fn line(&self, value: &Json, spot: &Spot) -> String {
        clean::line(&text_of(value, &self.held.data, spot))
    }
    fn value(&self, value: &Json, spot: &Spot) -> Json {
        value_of(value, &self.held.data, spot).unwrap_or(Json::Null)
    }
    /// Where a value one can change is kept.
    fn place(&self, value: &Json, spot: &Spot) -> Option<String> {
        value["@path"].as_str().map(|path| place_of(path, spot))
    }
    fn label(&self, its: &Json, spot: &Spot) -> String {
        self.line(its.get("label").unwrap_or(&its["@accessibility"]["label"]), spot)
    }

    /// One piece by its id. One that is named and not there yet is left out: it may still be on its way.
    fn part(&self, id: &str, spot: &Spot, wide: usize, depth: usize) -> Vec<Row> {
        let Some(its) = self.held.parts.get(id).filter(|_| depth < DEEPEST) else { return vec![] };
        let kind = its["component"].as_str().unwrap_or_default();
        let say = |text: String, style: Style| lines(&text, style, wide);
        let whole = |rows: Vec<Vec<Span>>| -> Vec<Row> { rows.into_iter().flat_map(|spans| wrap(&spans, wide)).map(Row::new).collect() };
        match kind {
            "Text" => {
                let text = self.text(&its["text"], spot);
                let (mark, style) = match its["tone"].as_str() { Some("good") => ("✓ ", PLUS), Some("bad") => ("✗ ", MINUS), Some("warn") => ("! ", FIRE), Some("quiet") => ("", SOFT), _ => ("", INK) };
                let mut rows = if its["variant"] == "caption" { say(text, FAINT) } else { markdown::rows(&text, wide.saturating_sub(width(mark))) };
                if !mark.is_empty() && let Some(first) = rows.first_mut() {
                    first.spans.insert(0, span(mark, style));
                }
                if style == SOFT {
                    rows.iter_mut().flat_map(|row| &mut row.spans).for_each(|span| span.style.fg = Paint::Soft);
                }
                rows
            }
            "Icon" => vec![],
            "Image" | "Video" | "AudioPlayer" => {
                let name = match self.line(&its["description"], spot) { name if name.is_empty() => self.label(its, spot), name => name };
                let name = if name.is_empty() { clean::line(text_of(&its["url"], &self.held.data, spot).rsplit('/').next().unwrap_or_default()) } else { name };
                // Always in the app, which shows only what lies there: an address of the agent's own could take the data of the screen along.
                let place = format!("/surface/{}", crate::door::quoted(&self.id));
                vec![Row::new(vec![span("▫ ", SOFT), span(cut(&name, wide.saturating_sub(4)), INK), span(format!("  {}", t!("tui.openInApp")), FAINT)]).press(on(move |app| app.browse_app(&place)))]
            }
            "Row" => self.beside(self.children(its, spot, wide, depth), wide, false),
            "List" if its["direction"] == "horizontal" => self.beside(self.children(its, spot, wide, depth), wide, false),
            "Grid" => {
                let count = its["columns"].as_u64().map_or(wide / 24, |count| count as usize).clamp(1, 6);
                let each = (wide.saturating_sub(3 * (count - 1)) / count).max(12);
                self.children(its, spot, each, depth).chunks(count).flat_map(|some| self.beside(some.to_vec(), wide, true)).collect()
            }
            "Column" | "List" => {
                let mut rows: Vec<Row> = Vec::new();
                let mut before = 1;
                for child in self.children(its, spot, wide, depth).into_iter().filter(|child| !child.is_empty()) {
                    // What is one line stands close; what is more has air around it.
                    if !rows.is_empty() && child.len().max(before) > 1 {
                        rows.push(Row::default());
                    }
                    before = child.len();
                    rows.extend(child);
                }
                rows
            }
            "Card" => self.part(its["child"].as_str().unwrap_or_default(), spot, wide, depth + 1),
            "Divider" if its["axis"] != "vertical" => vec![Row::one("─".repeat(wide), Style::new(Paint::Line))],
            "Divider" => vec![],
            "Tabs" => self.tabs(its, id, spot, wide, depth),
            "Modal" => {
                let key = format!("{id} {}", spot.at);
                let is_open = self.held.opened.contains(&key);
                let trigger = its["trigger"].as_str().unwrap_or_default();
                let mut words = self.words(self.held.parts.get(trigger).filter(|part| part["component"] == "Button").and_then(|part| part["child"].as_str()).unwrap_or(trigger), spot, 0);
                if words.is_empty() {
                    words = t!("surface.more");
                }
                let own = self.id.clone();
                let mut rows = vec![Row::new(vec![span(if is_open { "▾ " } else { "▸ " }, FAINT), span(words, INK)]).press(on(move |app| if let Some(held) = app.surfaces.get_mut(&*own) && !held.opened.remove(&key) { held.opened.insert(key.clone()); }))];
                if is_open {
                    rows.extend(self.part(its["content"].as_str().unwrap_or_default(), spot, wide.saturating_sub(2), depth + 1).into_iter().map(|row| row.indent(2)));
                }
                rows
            }
            "Button" => self.button(its, spot, wide),
            "TextField" | "DateTimeInput" => self.field(its, spot, wide),
            "CheckBox" => {
                let is_on = self.value(&its["value"], spot) == true;
                let (own, place, its, spot) = (self.id.clone(), self.place(&its["value"], spot), its.clone(), spot.clone());
                vec![tick(is_on, self.line(&its["label"], &spot), wide).press(on(move |app| app.choose_value(&own, place.clone(), json!(!is_on), &its, &spot)))]
            }
            "ChoicePicker" => self.choice(its, spot, wide),
            "Slider" => self.slider(its, spot, wide),
            "Table" => self.table(its, spot, wide),
            "Chart" => self.chart(its, spot, wide),
            "Code" => {
                let text = self.text(&its["text"], spot);
                code::colour(&text, its["language"].as_str().unwrap_or_default()).into_iter().map(|spans| Row { ground: Paint::Lower, ..Row::new(cut_spans(spans, wide)) }).collect()
            }
            "Difference" => self.text(&its["text"], spot).split_inclusive('\n').fold(Vec::<String>::new(), |mut files, line| {
                if line.starts_with("diff --git ") || files.is_empty() {
                    files.push(String::new());
                }
                files.last_mut().unwrap().push_str(line);
                files
            }).iter().flat_map(|file| {
                let path = file.lines().find_map(|line| line.strip_prefix("+++ ")).map(|path| path.trim_start_matches("b/").to_string()).unwrap_or_default();
                let from = file.lines().scan(0, |at, line| { let begin = *at; *at += line.len() + 1; Some((begin, line)) }).find(|(_, line)| line.starts_with("@@ ")).map_or(0, |(at, _)| at);
                let mut rows = if path.is_empty() || path == "/dev/null" { vec![] } else { vec![Row::one(path.clone(), SOFT)] };
                rows.extend(talk::difference(&file[from.min(file.len())..], &path, wide, 2000));
                rows
            }).collect(),
            "Log" => {
                let text = self.text(&its["text"], spot);
                let all: Vec<&str> = text.trim_end().lines().collect();
                let label = self.label(its, spot);
                let mut rows = if label.is_empty() { vec![] } else { say(label, SOFT) };
                if all.len() > 200 {
                    rows.push(Row::one(t!("surface.allLines", count = all.len() as i64), SOFT).press(on({ let whole = text.clone(); move |app| app.open_text(&t!("surface.log"), &whole, "") })));
                }
                rows.extend(all[all.len().saturating_sub(200)..].iter().map(|line| Row { ground: Paint::Lower, ..Row::one(cut(line, wide), SOFT) }));
                rows
            }
            "Progress" => {
                let (value, of) = (number_of(&self.value(&its["value"], spot)).unwrap_or(0.0), its.get("of").and_then(|of| number_of(&self.value(of, spot))).unwrap_or(1.0));
                let share = if of > 0.0 { (value / of).clamp(0.0, 1.0) } else { 0.0 };
                let said = if of == 1.0 && value <= 1.0 { words::share(share) } else { format!("{} / {}", exact(value), exact(of)) };
                let mut spans = vec![span(self.label(its, spot), INK), span("  ", INK)];
                spans.extend(bar(share, wide.saturating_sub(wide_of(&spans) + width(&said) + 2).min(32)));
                spans.push(span(format!("  {said}"), SOFT));
                vec![Row::new(spans)]
            }
            "State" => vec![Row::new(state(&self.line(&its["state"], spot), &self.line(&its["label"], spot), false))],
            "Steps" => self.value(&its["steps"], spot).as_array().into_iter().flatten().map(|step| {
                let (label, now) = if step.is_object() { (as_text(&step["label"]), step.get("state").map_or("queued".into(), as_text)) } else { (as_text(step), "queued".into()) };
                Row::new(state(&clean::line(&now), &clean::line(&label), true))
            }).collect(),
            "Compare" => {
                let place = format!("/surface/{}", crate::door::quoted(&self.id));
                let names = words::facts(self.value(&its["items"], spot).as_array().into_iter().flatten().map(|one| clean::line(&as_text(&one["label"]))));
                whole(vec![vec![span("▫ ", SOFT), span(names, INK), span(format!("  {}", t!("tui.openInApp")), FAINT)]]).into_iter().map(|row| { let place = place.clone(); row.press(on(move |app| app.browse_app(&place))) }).collect()
            }
            "Missing" => say(t!("surface.missing", what = self.line(&its["text"], spot).split("; there ").next().unwrap_or_default()), FAINT),
            _ => say(t!("surface.missing", what = t!("surface.unknownPart", name = clean::line(kind))), FAINT),
        }
    }

    /// The parts in it, or one part for each entry of a list. In a row each takes only what it needs.
    fn children(&self, its: &Json, spot: &Spot, wide: usize, depth: usize) -> Vec<Vec<Row>> {
        let of = &its["children"];
        if let Some(ids) = of.as_array() {
            return ids.iter().filter_map(Json::as_str).map(|id| self.part(id, spot, wide, depth + 1)).collect();
        }
        let (Some(path), Some(id)) = (of["path"].as_str(), of["componentId"].as_str()) else { return vec![] };
        let place = place_of(path, spot);
        let count = read(&self.held.data, &place).and_then(Json::as_array).map_or(0, Vec::len);
        let mut all: Vec<Vec<Row>> = (0..count.min(MOST_REPEATED)).map(|index| self.part(id, &Spot { at: format!("{place}/{index}"), index }, wide, depth + 1)).collect();
        if count > MOST_REPEATED {
            all.push(vec![Row::one(t!("schedule.moreRuns", count = count - MOST_REPEATED), FAINT)]);
        }
        all
    }
    /// Side by side where they fit and at most one of them in a line can be pressed, else one below the other.
    fn beside(&self, all: Vec<Vec<Row>>, most: usize, is_even: bool) -> Vec<Row> {
        let all: Vec<Vec<Row>> = all.into_iter().filter(|rows| !rows.is_empty()).collect();
        let count = all.len();
        if count == 0 {
            return vec![];
        }
        let row_wide = |row: &Row| wide(&row.spans) + if row.end.is_empty() { 0 } else { wide(&row.end) + 2 };
        let mut each: Vec<usize> = all.iter().map(|rows| rows.iter().map(row_wide).max().unwrap_or(0)).collect();
        if is_even {
            let even = (most.saturating_sub(3 * (count - 1)) / count).max(each.iter().copied().max().unwrap_or(0));
            each = vec![even; count];
        }
        let fits = each.iter().sum::<usize>() + 3 * (count - 1) <= most;
        let height = all.iter().map(Vec::len).max().unwrap_or(0);
        let is_clear = (0..height).all(|at| all.iter().filter(|rows| rows.get(at).is_some_and(|row| row.press.is_some())).count() < 2);
        if !fits || !is_clear || count == 1 {
            return all.into_iter().flatten().collect();
        }
        (0..height).map(|at| {
            let mut made = Row::default();
            for (rows, columns) in all.iter().zip(&each) {
                let Some(row) = rows.get(at) else {
                    made.spans.push(span(" ".repeat(columns + 3), INK));
                    continue;
                };
                let mut spans = row.spans.clone();
                if !row.end.is_empty() {
                    spans.push(span("  ", INK));
                    spans.extend(row.end.clone());
                }
                let left = columns.saturating_sub(wide(&spans)) + 3;
                made.spans.extend(spans);
                made.spans.push(span(" ".repeat(left), INK));
                made.press = made.press.or(row.press.clone());
            }
            made
        }).collect()
    }
    fn tabs(&self, its: &Json, id: &str, spot: &Spot, wide: usize, depth: usize) -> Vec<Row> {
        let tabs: Vec<&Json> = its["tabs"].as_array().into_iter().flatten().filter(|tab| tab.is_object()).collect();
        if tabs.is_empty() {
            return vec![];
        }
        let key = format!("{id} {}", spot.at);
        let at = self.held.tabs.get(&key).copied().unwrap_or(0).min(tabs.len() - 1);
        let titles: Vec<String> = tabs.iter().map(|tab| self.line(&tab["title"], spot)).collect();
        let spans = titles.iter().enumerate().flat_map(|(index, title)| [span(title.clone(), if index == at { INK.with(BOLD | UNDER) } else { SOFT }), span("   ", INK)]).collect();
        let own = self.id.clone();
        let mut rows = vec![Row::new(cut_spans(spans, wide)).press(on(move |app| {
            let items = titles.iter().enumerate().map(|(index, title)| { let (own, key) = (own.clone(), key.clone()); item(title.clone(), move |app| if let Some(held) = app.surfaces.get_mut(&*own) { held.tabs.insert(key.clone(), index); }).on(index == at) }).collect();
            app.open_menu(Menu::new("", items));
        })), Row::default()];
        rows.extend(self.part(tabs[at]["child"].as_str().unwrap_or_default(), spot, wide, depth + 1));
        rows
    }
    /// The words of a part that names a button.
    fn words(&self, id: &str, spot: &Spot, depth: usize) -> String {
        let Some(its) = self.held.parts.get(id).filter(|_| depth < 6) else { return String::new() };
        match its["component"].as_str() {
            Some("Text") => self.line(&its["text"], spot).replace(['*', '_', '`', '#'], ""),
            Some("Icon") => String::new(),
            _ => its["child"].as_str().into_iter().chain(its["children"].as_array().into_iter().flatten().filter_map(Json::as_str)).map(|child| self.words(child, spot, depth + 1)).find(|words| !words.is_empty()).unwrap_or_default(),
        }
    }
    fn button(&self, its: &Json, spot: &Spot, wide: usize) -> Vec<Row> {
        let child = its["child"].as_str().unwrap_or_default();
        let mut label = self.words(child, spot, 0);
        let call = &its["action"]["functionCall"];
        let is_run = call["@call"] == "run";
        if label.is_empty() {
            label = self.held.parts.get(child).and_then(|part| part["name"].as_str()).or(its["action"]["event"]["name"].as_str()).map(clean::line).unwrap_or_default();
        }
        if call["@call"] == "openUrl" {
            // Where it leads stands under it, whatever its words say, and all of it: at its end may be what it takes along.
            let address = text_of(&call["args"]["url"], &self.held.data, spot);
            let Some(shown) = clean::address(&address) else { return lines(&t!("surface.missing", what = label), FAINT, wide) };
            let mut rows = vec![Row::one(format!("{} ↗", cut(&label, wide.saturating_sub(2))), INK).press(on(move |app| app.browse(&address)))];
            rows.extend(lines(&shown, FAINT, wide));
            return rows;
        }
        let binding = is_run.then(|| self.held.bindings.iter().find(|one| Some(one.id.as_str()) == call["args"]["id"].as_str())).flatten();
        let fault = fault_of(&its["@checks"], &self.held.data, spot).map(|text| clean::line(&text));
        let is_running = binding.is_some_and(|one| one.state == "running");
        let is_off = fault.is_some() || is_running || (is_run && binding.is_none());
        let ground = if its["variant"] == "borderless" { Paint::None } else { Paint::Lift };
        let style = if is_off { FAINT } else if its["variant"] == "primary" { INK.with(BOLD) } else { INK };
        let mut spans = vec![span(format!(" {} ", cut(&label, wide.saturating_sub(4))), style.on(ground))];
        // The person has agreed to it under its label. Where other words stand on the button, it says what it does.
        let does = binding.filter(|one| one.label != label).and_then(Binding::words).map(|words| clean::line(&words));
        let failed = binding.filter(|one| one.state == "failed").map(|one| one.ran.as_ref().and_then(|ran| ran.said.clone()).map_or_else(|| t!("surface.actionFailed", label = clean::line(&one.label)), |said| clean::line(&said)));
        let note = if is_running { t!("surface.running") } else { fault.clone().or(does).unwrap_or_default() };
        if !note.is_empty() {
            spans.push(span(format!("  {}", cut(&note, wide.saturating_sub(wide_of(&spans) + 2))), FAINT));
        }
        let mut row = Row::new(spans);
        if !is_off {
            let (own, action, spot, run) = (self.id.clone(), its["action"].clone(), spot.clone(), binding.map(|one| one.id.clone()));
            row = row.press(on(move |app| match &run {
                Some(binding) => _ = app.act(json!({ "type": "surface-run", "surfaceId": &*own, "bindingId": binding })),
                None => app.tell_surface(&own, &action, &spot),
            }));
        }
        let mut rows = vec![row];
        if let Some(said) = failed {
            rows.extend(lines(&said, MINUS, wide));
        }
        rows
    }
    fn field(&self, its: &Json, spot: &Spot, wide: usize) -> Vec<Row> {
        let is_time = its["component"] == "DateTimeInput";
        let is_secret = its["variant"] == "obscured";
        let label = match self.label(its, spot) { label if label.is_empty() => t!("surface.values"), label => label };
        let raw = self.value(&its["value"], spot);
        let now = if raw.is_null() { String::new() } else { as_text(&raw) };
        let shown = if is_secret { "•".repeat(now.chars().count().min(12)) } else { clean::line(&now) };
        let hint = if is_time { if its["enableTime"] == true { if its["enableDate"] == false { "09:00" } else { "2026-12-30T09:00" } } else { "2026-12-30" }.to_string() } else { self.line(&its["placeholder"], spot) };
        let names = (wide / 2).min(28);
        let value = if shown.is_empty() { span(if hint.is_empty() { "…".into() } else { cut(&hint, wide.saturating_sub(names + 2)) }, FAINT.with(UNDER)) } else { span(cut(&shown, wide.saturating_sub(names + 2)), INK.with(UNDER)) };
        let is_number = its["variant"] == "number";
        let is_long = its["variant"] == "longText";
        let fault = if is_number && !now.is_empty() && number_of(&raw).is_none() { Some(t!("surface.notNumber")) } else { fault_of(&its["@checks"], &self.held.data, spot).filter(|_| !now.is_empty()).map(|text| clean::line(&text)) };
        let (own, place, its, spot) = (self.id.clone(), self.place(&its["value"], spot), its.clone(), spot.clone());
        let mut rows = vec![Row::new(vec![span(padded(&label, names), SOFT), span("  ", INK), value]).press(on(move |app| {
            let (own, place, its, spot, before) = (own.clone(), place.clone(), its.clone(), spot.clone(), now.clone());
            let mut menu = Menu::prompt(label.clone(), now.clone(), hint.clone(), move |app, text| {
                if text == before {
                    return;
                }
                if is_time && its["enableDate"] != false && !text.trim().is_empty() && moment_in(&json!(text.trim())).is_none() {
                    return app.say(t!("schedule.wrong.no-date"), true);
                }
                let number = text.trim().replace(',', ".").parse::<f64>().ok().filter(|_| is_number).and_then(serde_json::Number::from_f64);
                app.choose_value(&own, place.clone(), number.map_or_else(|| json!(text), Json::Number), &its, &spot);
            }).may_be_empty();
            menu.tall = if is_long { 6 } else { 1 };
            if let Some(field) = &mut menu.field {
                field.is_secret = is_secret;
            }
            app.open_menu(menu);
        }))];
        if let Some(fault) = fault {
            rows.extend(lines(&fault, MINUS, wide));
        }
        rows
    }
    fn choice(&self, its: &Json, spot: &Spot, wide: usize) -> Vec<Row> {
        let label = self.label(its, spot);
        let options: Vec<(String, String)> = self.value(&its["options"], spot).as_array().into_iter().flatten().map(|one| if one.is_object() { (clean::line(&as_text(&one["label"])), as_text(one.get("value").unwrap_or(&one["label"]))) } else { (clean::line(&as_text(one)), as_text(one)) }).collect();
        let value = self.value(&its["value"], spot);
        let chosen: Vec<String> = match &value { Json::Array(all) => all.iter().map(as_text).collect(), Json::Null => vec![], one => vec![as_text(one)] };
        let place = self.place(&its["value"], spot);
        let fault = fault_of(&its["@checks"], &self.held.data, spot);
        let mut rows = Vec::new();
        if its["variant"] == "multipleSelection" {
            if !label.is_empty() {
                rows.extend(lines(&label, SOFT, wide));
            }
            for (name, own_value) in &options {
                let is_on = chosen.contains(own_value);
                let next: Vec<&String> = options.iter().map(|(_, value)| value).filter(|value| if *value == own_value { !is_on } else { chosen.contains(value) }).collect();
                let (own, place, its, spot, next) = (self.id.clone(), place.clone(), its.clone(), spot.clone(), json!(next));
                rows.push(tick(is_on, name.clone(), wide).press(on(move |app| app.choose_value(&own, place.clone(), next.clone(), &its, &spot))));
            }
        } else {
            let now = options.iter().find(|(_, value)| Some(value) == chosen.first()).map_or("…", |(name, _)| name.as_str());
            let names = (wide / 2).min(28);
            let is_list = value.is_array();
            let (own, its, spot, first, now) = (self.id.clone(), its.clone(), spot.clone(), chosen.first().cloned(), now.to_string());
            let mut spans = if label.is_empty() { vec![] } else { vec![span(padded(&label, names), SOFT), span("  ", INK)] };
            spans.push(span(cut(&now, wide.saturating_sub(names + 4)), INK.with(UNDER)));
            spans.push(span(" ▾", FAINT));
            rows.push(Row::new(spans).press(on(move |app| {
                let items = options.iter().map(|(name, value)| {
                    let (own, place, its, spot) = (own.clone(), place.clone(), its.clone(), spot.clone());
                    let next = if is_list { json!([value]) } else { json!(value) };
                    item(name.clone(), move |app| app.choose_value(&own, place.clone(), next.clone(), &its, &spot)).on(Some(value) == first.as_ref())
                }).collect::<Vec<_>>();
                let is_many = items.len() > 10;
                let menu = Menu::new(label.clone(), items);
                app.open_menu(if is_many { menu.find(t!("surface.filter")) } else { menu });
            })));
        }
        rows.extend(fault.into_iter().flat_map(|text| lines(&clean::line(&text), MINUS, wide)));
        rows
    }
    fn slider(&self, its: &Json, spot: &Spot, wide: usize) -> Vec<Row> {
        let number = |name: &str, or: f64| its.get(name).and_then(number_of).unwrap_or(or);
        let (min, max) = (number("min", 0.0), number("max", 100.0));
        let steps = number("steps", 0.0);
        let now = number_of(&self.value(&its["value"], spot)).unwrap_or(min);
        let label = self.label(its, spot);
        let names = (wide / 2).min(28);
        let mut spans = vec![span(padded(&label, names), SOFT), span("  ", INK)];
        spans.extend(bar(((now - min) / (max - min).max(f64::MIN_POSITIVE)).clamp(0.0, 1.0), 20));
        spans.push(span(format!("  {}", exact(now)), INK));
        let (own, place, its, spot) = (self.id.clone(), self.place(&its["value"], spot), its.clone(), spot.clone());
        vec![Row::new(spans).press(on(move |app| {
            let (own, place, its, spot) = (own.clone(), place.clone(), its.clone(), spot.clone());
            app.open_menu(Menu::prompt(format!("{label} ({} – {})", exact(min), exact(max)), exact(now), "", move |app, text| match crate::values::typed_number(text) {
                Some(value) => {
                    // Not `clamp`, which ends the program where an agent has written an end before the beginning.
                    let value = value.max(min).min(max);
                    let value = if steps > 0.0 { let step = (max - min) / steps; min + ((value - min) / step).round() * step } else { value };
                    app.choose_value(&own, place.clone(), json!((value * 1e6).round() / 1e6), &its, &spot);
                }
                None => app.say(t!("surface.notNumber"), true),
            }));
        }))]
    }
    fn table(&self, its: &Json, spot: &Spot, most: usize) -> Vec<Row> {
        let given = self.value(&its["rows"], spot);
        let rows: Vec<Json> = match given { Json::Array(rows) => rows, Json::Object(all) => all.into_iter().map(|(name, value)| json!([name, value])).collect(), _ => vec![] };
        let label = self.label(its, spot);
        let mut out = if label.is_empty() { vec![] } else { lines(&label, INK.with(BOLD), most) };
        if rows.is_empty() {
            out.push(Row::one(t!("surface.noRows"), SOFT));
            return out;
        }
        let columns: Vec<(String, String)> = match its["columns"].as_array() {
            Some(all) => all.iter().map(|one| if one.is_object() { let key = as_text(&one["key"]); (key.clone(), one.get("label").map_or(key, as_text)) } else { (as_text(one), as_text(one)) }).collect(),
            None => match &rows[0] {
                Json::Array(first) => (0..first.len()).map(|at| (at.to_string(), (at + 1).to_string())).collect(),
                Json::Object(_) => {
                    let mut keys: Vec<String> = Vec::new();
                    rows.iter().take(100).filter_map(Json::as_object).flat_map(|row| row.keys()).for_each(|key| if !keys.contains(key) { keys.push(key.clone()) });
                    keys.into_iter().map(|key| (key.clone(), key)).collect()
                }
                _ => vec![(String::new(), t!("surface.row"))],
            },
        };
        let cell = |row: &Json, key: &str, at: usize| match row { Json::Array(all) => all.get(at).cloned(), Json::Object(all) => all.get(key).cloned(), one => (at == 0).then(|| one.clone()) }.unwrap_or(Json::Null);
        let say = |value: &Json| clean::line(&value.as_f64().map_or_else(|| as_text(value), exact));
        const MOST: usize = 500;
        let cells: Vec<Vec<Json>> = rows.iter().take(MOST).map(|row| columns.iter().enumerate().map(|(at, (key, _))| cell(row, key, at)).collect()).collect();
        let mut sizes: Vec<usize> = columns.iter().enumerate().map(|(at, (_, name))| cells.iter().map(|row| width(&say(&row[at]))).chain([width(name)]).max().unwrap_or(1).clamp(1, 40)).collect();
        // The widest gives way until all of them fit.
        while sizes.iter().sum::<usize>() + 2 * sizes.len() > most + 2 {
            let widest = sizes.iter_mut().max().unwrap();
            if *widest <= 4 {
                break;
            }
            *widest -= 1;
        }
        let is_number: Vec<bool> = (0..columns.len()).map(|at| cells.iter().any(|row| row[at].is_number()) && cells.iter().all(|row| row[at].is_number() || row[at].is_null())).collect();
        let put_in = |text: &str, at: usize| { let text = cut(text, sizes[at]); if is_number[at] { format!("{}{text}  ", " ".repeat(sizes[at] - width(&text))) } else { padded(&text, sizes[at]) + "  " } };
        out.push(Row::new(cut_spans(columns.iter().enumerate().map(|(at, (_, name))| span(put_in(&clean::line(name), at), SOFT.with(BOLD))).collect(), most)));
        out.extend(cells.iter().map(|row| Row::new(cut_spans(row.iter().enumerate().map(|(at, value)| span(put_in(&say(value), at), INK)).collect(), most))));
        if rows.len() > MOST {
            out.push(Row::one(t!("surface.someRows", shown = MOST, count = rows.len()), FAINT));
        }
        out
    }
    /// Bars where there are few points, and where there are many a hill as high as eight lines.
    fn chart(&self, its: &Json, spot: &Spot, wide: usize) -> Vec<Row> {
        let points = self.value(&its["points"], spot).as_array().cloned().unwrap_or_default();
        let label = self.label(its, spot);
        let mut out = if label.is_empty() { vec![] } else { lines(&label, INK.with(BOLD), wide) };
        if points.is_empty() {
            out.push(Row::one(t!("surface.noPoints"), SOFT));
            return out;
        }
        let x = its["x"].as_str().map(str::to_string);
        let series: Vec<String> = match &its["y"] {
            Json::String(one) => vec![one.clone()],
            Json::Array(all) => all.iter().map(as_text).collect(),
            _ => points[0].as_object().map(|first| first.iter().filter(|(name, value)| value.is_number() && Some(*name) != x.as_ref()).map(|(name, _)| name.clone()).collect()).unwrap_or_else(|| vec![String::new()]),
        };
        let y_of = |point: &Json, name: &str| match point { Json::Object(all) => all.get(name).and_then(number_of), Json::Array(all) => all.last().and_then(number_of), one => number_of(one) };
        let x_of = |point: &Json, at: usize| match point { Json::Object(all) => x.as_ref().and_then(|x| all.get(x)).map_or_else(|| (at + 1).to_string(), as_text), Json::Array(all) if all.len() > 1 => as_text(&all[0]), _ => (at + 1).to_string() };
        let paints = [Paint::Series1, Paint::Series2, Paint::Series3, Paint::Series4];
        for (index, name) in series.iter().enumerate() {
            let paint = Style::new(paints[index % 4]);
            let values: Vec<(String, f64)> = points.iter().enumerate().filter_map(|(at, point)| Some((clean::line(&x_of(point, at)), y_of(point, name)?))).collect();
            if values.is_empty() {
                continue;
            }
            if series.len() > 1 {
                out.push(Row::new(vec![span("■ ", paint), span(clean::line(name), SOFT)]));
            }
            let (low, high) = values.iter().fold((0.0_f64, f64::NEG_INFINITY), |(low, high), (_, value)| (low.min(*value), high.max(*value)));
            let reach = (high - low).max(f64::MIN_POSITIVE);
            if values.len() <= 24 {
                let names = values.iter().map(|(name, _)| width(name)).max().unwrap_or(0).min(wide / 3);
                let numbers = values.iter().map(|(_, value)| width(&exact(*value))).max().unwrap_or(0);
                let room = wide.saturating_sub(names + numbers + 4).clamp(4, 60);
                for (name, value) in &values {
                    let mut spans = vec![span(padded(name, names) + "  ", SOFT)];
                    spans.push(span(eighths((value - low.min(0.0)) / reach * room as f64), paint));
                    spans.push(span(format!("  {}", exact(*value)), INK));
                    out.push(Row::new(spans));
                }
                continue;
            }
            let columns = values.len().min(wide.saturating_sub(12));
            let heights: Vec<f64> = (0..columns).map(|at| {
                let some = &values[at * values.len() / columns..((at + 1) * values.len() / columns).max(at * values.len() / columns + 1)];
                (some.iter().map(|(_, value)| value).sum::<f64>() / some.len() as f64 - low) / reach * 8.0
            }).collect();
            for line in (0..8).rev() {
                let signs: String = heights.iter().map(|height| [' ', '▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'][(((height - f64::from(line)) * 8.0).round() as i64).clamp(0, 8) as usize]).collect();
                let edge = match line { 7 => format!("  {}", exact(high)), 0 => format!("  {}", exact(low)), _ => String::new() };
                out.push(Row::new(vec![span(signs, paint), span(edge, FAINT)]));
            }
            let (first, last) = (&values[0].0, &values[values.len() - 1].0);
            out.push(Row::one(format!("{first}{}{last}", " ".repeat(columns.saturating_sub(width(first) + width(last)).max(1))), FAINT));
        }
        out
    }
}
fn tick(is_on: bool, label: String, wide: usize) -> Row {
    Row::new(vec![span(if is_on { "[x] " } else { "[ ] " }, if is_on { INK } else { FAINT }), span(cut(&label, wide.saturating_sub(4)), INK)])
}
fn wide_of(spans: &[Span]) -> usize {
    wide(spans)
}
fn cut_spans(spans: Vec<Span>, most: usize) -> Vec<Span> {
    let mut left = most;
    spans.into_iter().map_while(|one| {
        let text = cut(&one.text, left);
        left -= width(&text);
        (!text.is_empty()).then_some(Span { text, ..one })
    }).collect()
}
fn eighths(long: f64) -> String {
    let long = long.clamp(0.0, 500.0);
    "█".repeat(long as usize) + ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"][(long.fract() * 8.0) as usize]
}
pub fn bar(share: f64, room: usize) -> Vec<Span> {
    let full = eighths(share * room as f64);
    let left = room.saturating_sub(width(&full));
    vec![span(full, Style::new(Paint::Series1)), span("·".repeat(left), Style::new(Paint::Line))]
}
/// A state by its mark, and in words where nothing else says it.
fn state(state: &str, label: &str, has_word: bool) -> Vec<Span> {
    let known = match state {
        "resting" | "done" => "done", "asking" | "needs-you" | "asks" => "asks", "lost" | "failed" => "failed", "landing" | "working" => "working", "dropped" | "unchecked" => "unchecked",
        "queued" => "queued", "ready" => "ready", "passed" => "passed", _ => "",
    };
    let (mark, style) = match known { "done" | "passed" => ("✓", PLUS), "failed" => ("✗", MINUS), "asks" => ("?", FIRE), "working" => ("╼", Style::new(Paint::Tip)), "ready" => ("•", INK), "queued" => ("◌", FAINT), _ => ("·", FAINT) };
    let says = if known.is_empty() { state.to_string() } else { t!(&format!("surface.states.{known}")) };
    let mut spans = vec![span(format!("{mark} "), style)];
    if !label.is_empty() {
        spans.push(span(label, INK));
    }
    if has_word || label.is_empty() {
        spans.push(span(if label.is_empty() { says } else { format!("  {says}") }, if label.is_empty() { INK } else { FAINT }));
    }
    spans
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_reads_what_the_core_says() {
        examples::read::<Binding>("binding");
    }

    fn held(parts: Json, data: Json) -> Held {
        let mut held = Held::default();
        held.hear(SurfaceFrame { surface_id: "s".into(), whole: true, version: 1, body: Some(json!({ "kind": "drawing", "parts": { "components": parts } })), set: [(String::new(), data)].into_iter().collect(), bindings: None });
        held
    }
    fn drawn(held: &Held, wide: usize) -> Vec<String> {
        Ground { id: "s".into(), held }.part("root", &Spot::default(), wide, 0).iter().map(|row| row.plain().trim_end().to_string()).collect()
    }

    #[test]
    fn a_drawing_stands_as_lines() {
        let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
        words::speak("en");
        let held = held(json!([
            { "id": "root", "component": "Column", "children": ["head", "both", "all", "table", "go", "new"] },
            { "id": "head", "component": "Text", "text": { "@call": "formatString", "args": { "value": "${/rows/0/name} leads" } } },
            { "id": "both", "component": "Row", "children": ["one", "two"] },
            { "id": "one", "component": "State", "state": "passed", "label": "Tests" },
            { "id": "two", "component": "Progress", "value": 0.5, "label": "Half" },
            { "id": "all", "component": "List", "children": { "path": "/rows", "componentId": "each" } },
            { "id": "each", "component": "CheckBox", "label": { "@path": "name" }, "value": { "@path": "on" } },
            { "id": "table", "component": "Table", "rows": { "@path": "/rows" }, "columns": ["name", { "key": "n", "label": "Count" }] },
            { "id": "go", "component": "Button", "child": "goes", "action": { "event": { "name": "go", "context": {} } } },
            { "id": "goes", "component": "Text", "text": "Go **on**" },
            { "id": "new", "component": "Hologram" },
        ]), json!({ "rows": [{ "name": "Al", "on": true, "n": 3 }, { "name": "Beth", "n": 12000 }] }));
        assert_eq!(drawn(&held, 70), [
            "Al leads", "✓ Tests   Half  ████████████████················  50%", "", "[x] Al", "[ ] Beth", "", "name   Count", "Al         3", "Beth  12,000", "", " Go on", "One piece could not be drawn: the part “Hologram” is not known here",
        ]);
        // Too narrow for both: one below the other, and nothing is wider than there is room.
        assert!(drawn(&held, 24).iter().all(|line| width(line) <= 24));
    }
    #[test]
    fn what_was_written_here_stands_until_the_core_has_it() {
        let mut held = held(json!([]), json!({ "a": "one" }));
        held.typed.insert("/a".into(), (json!("two"), false));
        held.hear(SurfaceFrame { surface_id: "s".into(), whole: false, version: 1, body: None, set: [("/a".to_string(), json!("theirs"))].into_iter().collect(), bindings: None });
        assert_eq!(held.data["a"], "two");
        held.typed.insert("/a".into(), (json!("two"), true));
        held.hear(SurfaceFrame { surface_id: "s".into(), whole: false, version: 1, body: None, set: [("/a".to_string(), json!("two"))].into_iter().collect(), bindings: None });
        assert!(held.typed.is_empty() && held.data["a"] == "two");
    }
}
