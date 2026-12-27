//! What a tool server wants filled in, as lines: each is one thing out of the JSON Schema it sent. What cannot be drawn is asked for as JSON, so nothing it
//! wants is left out.

use super::{App, menu::{Menu, item}, on, panel::{Page, Sheet}};
use crate::{
    clean,
    look::{BOLD, FAINT, INK, MINUS, SOFT, UNDER},
    shapes::*,
    t,
    text::{Row, cut, lines, padded, span},
    values::{exact, moment_in},
};
use serde_json::{Map, Value as Json, json};

#[derive(Clone, Copy, PartialEq, Debug, Default)]
enum Kind {
    #[default]
    Text,
    Number,
    YesNo,
    One,
    Some,
    Raw,
}
#[derive(Clone, Debug, Default)]
struct Entry {
    name: String,
    label: String,
    note: String,
    kind: Kind,
    format: String,
    is_needed: bool,
    options: Vec<(String, String)>,
    is_whole: bool,
    least: Option<f64>,
    most: Option<f64>,
    shortest: usize,
    longest: Option<usize>,
}
#[derive(Default)]
pub struct Form {
    chat: Id,
    ask: Id,
    entries: Vec<Entry>,
    values: Map<String, Json>,
}

fn options(schema: &Json) -> Vec<(String, String)> {
    let titled: Vec<(String, String)> = [&schema["oneOf"], &schema["anyOf"]].into_iter().find_map(Json::as_array).into_iter().flatten().filter_map(|one| { let value = one["const"].as_str()?; Some((value.into(), one["title"].as_str().unwrap_or(value).into())) }).collect();
    if !titled.is_empty() {
        return titled;
    }
    schema["enum"].as_array().into_iter().flatten().enumerate().filter_map(|(at, value)| { let value = value.as_str()?; Some((value.into(), schema["enumNames"][at].as_str().unwrap_or(value).into())) }).collect()
}
/// The names of an object in the order in which they were written.
struct Names(Vec<String>);
impl<'de> serde::Deserialize<'de> for Names {
    fn deserialize<D: serde::Deserializer<'de>>(from: D) -> Result<Self, D::Error> {
        struct Reader;
        impl<'de> serde::de::Visitor<'de> for Reader {
            type Value = Names;
            fn expecting(&self, to: &mut std::fmt::Formatter) -> std::fmt::Result {
                to.write_str("an object")
            }
            fn visit_map<A: serde::de::MapAccess<'de>>(self, mut map: A) -> Result<Names, A::Error> {
                let mut names = Vec::new();
                while let Some((name, _)) = map.next_entry::<String, serde::de::IgnoredAny>()? {
                    names.push(name);
                }
                Ok(Names(names))
            }
        }
        from.deserialize_map(Reader)
    }
}
fn entries(written: &str) -> (Json, Vec<Entry>) {
    #[derive(serde::Deserialize)]
    struct Order {
        properties: Names,
    }
    let schema: Json = serde_json::from_str(written).unwrap_or_default();
    let names = serde_json::from_str::<Order>(written).map(|order| order.properties.0).unwrap_or_default();
    let all = names.iter().map(|name| {
        let one = &schema["properties"][name];
        let own = options(one);
        let several = if one["type"] == "array" { options(&one["items"]) } else { vec![] };
        let kind = match one["type"].as_str() {
            _ if !own.is_empty() => Kind::One,
            _ if !several.is_empty() => Kind::Some,
            Some("boolean") => Kind::YesNo,
            Some("number" | "integer") => Kind::Number,
            Some("string") => Kind::Text,
            _ => Kind::Raw,
        };
        let count = |name: &str| one[name].as_f64();
        Entry {
            name: name.clone(), kind, label: clean::line(one["title"].as_str().unwrap_or(name)), note: clean::line(one["description"].as_str().unwrap_or_default()), format: one["format"].as_str().unwrap_or_default().into(),
            is_needed: schema["required"].as_array().is_some_and(|all| all.iter().any(|one| one == name.as_str())), options: if own.is_empty() { several } else { own }, is_whole: one["type"] == "integer",
            least: count(if kind == Kind::Some { "minItems" } else { "minimum" }), most: count(if kind == Kind::Some { "maxItems" } else { "maximum" }), shortest: count("minLength").unwrap_or(0.0) as usize, longest: count("maxLength").map(|most| most as usize),
        }
    }).collect();
    (schema, all)
}
impl Entry {
    /// What was written, as the server wants it. `None`: it is no such thing.
    fn read(&self, text: &str) -> Option<Json> {
        match self.kind {
            Kind::Number => {
                let value = crate::values::typed_number(text).filter(|value| self.least.is_none_or(|least| *value >= least) && self.most.is_none_or(|most| *value <= most))?;
                if self.is_whole { (value.fract() == 0.0).then(|| json!(value as i64)) } else { Some(json!(value)) }
            }
            Kind::Raw => serde_json::from_str(text).ok(),
            _ => {
                let long = text.chars().count();
                let fits = long >= self.shortest && self.longest.is_none_or(|most| long <= most) && match self.format.as_str() {
                    "email" => text.split_once('@').is_some_and(|(name, host)| !name.is_empty() && !host.is_empty()) && !text.contains(' '),
                    "uri" => text.split_once(':').is_some_and(|(scheme, rest)| !scheme.is_empty() && !rest.is_empty()),
                    "date" => moment_in(&json!(text.trim())).is_some() && text.trim().len() == 10,
                    "date-time" => moment_in(&json!(text.trim())).is_some(),
                    _ => true,
                };
                fits.then(|| json!(if matches!(self.format.as_str(), "date" | "date-time") { text.trim() } else { text }))
            }
        }
    }
    fn is_missing(&self, value: Option<&Json>) -> bool {
        match self.kind {
            Kind::Some => (value.and_then(Json::as_array).map_or(0, Vec::len) as f64) < self.least.unwrap_or(f64::from(u8::from(self.is_needed))),
            Kind::YesNo => false,
            _ => self.is_needed && value.is_none_or(Json::is_null),
        }
    }
}

impl App {
    pub fn open_form(&mut self, chat: &str, ask: &str, schema: &Written) {
        // What was filled in stays while one looks elsewhere.
        if self.form.ask != ask || self.form.chat != chat {
            let (schema, entries) = entries(&schema.0);
            let values = entries.iter().filter_map(|entry| match (&schema["properties"][&entry.name]["default"], entry.kind) {
                (Json::Null, Kind::YesNo) => Some((entry.name.clone(), json!(false))),
                (Json::Null, Kind::Some) => Some((entry.name.clone(), json!([]))),
                (Json::Null, _) => None,
                (first, _) => Some((entry.name.clone(), first.clone())),
            }).collect();
            self.form = Form { chat: chat.into(), ask: ask.into(), entries, values };
        }
        self.open_page(Page::Form);
    }
    pub fn form_sheet(&mut self, columns: usize) -> Sheet {
        let wide = columns.min(92);
        let names = 32.min(wide / 2);
        let item_id = self.form.ask.clone();
        let asked = self.ask_body(&self.form.chat, &item_id);
        let mut sheet = Sheet::new(t!("ask.form", server = asked.as_ref().map(|body| clean::line(&body.ask.server)).unwrap_or_default()));
        let Some(body) = asked.filter(|body| body.state == AskState::Open) else {
            sheet.rows.push(Row::one(t!("ask.gone"), SOFT).indent(2));
            return sheet;
        };
        sheet.rows.extend(lines(&clean::text(&body.ask.text), INK, wide).into_iter().map(|row| row.indent(2)));
        sheet.rows.push(Row::default());
        for (at, entry) in self.form.entries.iter().enumerate() {
            let value = self.form.values.get(&entry.name);
            let mark = if entry.is_needed { " *" } else { "" };
            let label = padded(&format!("{}{mark}", entry.label), names);
            let named = |value: &str| entry.options.iter().find(|(one, _)| one == value).map_or_else(|| clean::line(value), |(_, label)| clean::line(label));
            let line = |says: String| {
                let is_empty = says.is_empty();
                Row::new(vec![span(label.clone(), SOFT), span("  ", INK), span(if is_empty { "…".to_string() } else { cut(&says, wide.saturating_sub(names + 2)) }, if is_empty { FAINT } else { INK.with(UNDER) })])
            };
            match entry.kind {
                Kind::YesNo => {
                    let is_on = value == Some(&json!(true));
                    sheet.rows.push(Row::new(vec![span(if is_on { "[x] " } else { "[ ] " }, if is_on { INK } else { FAINT }), span(cut(&entry.label, wide.saturating_sub(4)), INK)]).indent(2).press(on(move |app| app.set_form(at, Some(json!(!is_on))))));
                }
                Kind::Some => {
                    sheet.rows.push(Row::one(label.trim_end().to_string(), SOFT).indent(2));
                    let chosen: Vec<&str> = value.and_then(Json::as_array).into_iter().flatten().filter_map(Json::as_str).collect();
                    for (one, name) in &entry.options {
                        let is_on = chosen.contains(&one.as_str());
                        let next: Vec<&str> = entry.options.iter().map(|(value, _)| value.as_str()).filter(|value| if value == one { !is_on } else { chosen.contains(value) }).collect();
                        let next = json!(next);
                        sheet.rows.push(Row::new(vec![span(if is_on { "[x] " } else { "[ ] " }, if is_on { INK } else { FAINT }), span(clean::line(name), INK)]).indent(4).press(on(move |app| app.set_form(at, Some(next.clone())))));
                    }
                }
                Kind::One => sheet.rows.push(line(value.and_then(Json::as_str).map(named).unwrap_or_default()).indent(2).press(on(move |app| {
                    let entry = &app.form.entries[at];
                    let now = app.form.values.get(&entry.name).and_then(Json::as_str).map(str::to_string);
                    let mut items: Vec<_> = entry.options.iter().map(|(value, name)| { let own = value.clone(); item(clean::line(name), move |app| app.set_form(at, Some(json!(own)))).on(now.as_ref() == Some(value)) }).collect();
                    if !entry.is_needed {
                        items.push(item("…", move |app| app.set_form(at, None)));
                    }
                    let menu = Menu::new(entry.label.clone(), items);
                    app.open_menu(menu);
                }))),
                _ => {
                    let says = value.map(|value| match value { Json::String(text) => clean::line(text), Json::Number(number) => exact(number.as_f64().unwrap_or(0.0)), other => clean::line(&other.to_string()) }).unwrap_or_default();
                    sheet.rows.push(line(says).indent(2).press(on(move |app| {
                        let entry = app.form.entries[at].clone();
                        let now = app.form.values.get(&entry.name).map(|value| value.as_str().map_or_else(|| value.to_string(), str::to_string)).unwrap_or_default();
                        let hint = match (entry.format.as_str(), entry.kind) { ("date", _) => "2026-12-30".into(), ("date-time", _) => "2026-12-30T09:00".into(), (_, Kind::Raw) => "JSON".into(), _ => entry.note.clone() };
                        let mut menu = Menu::prompt(entry.label.clone(), now, hint, move |app, text| {
                            if text.is_empty() {
                                return app.set_form(at, None);
                            }
                            match entry.read(text) {
                                Some(value) => app.set_form(at, Some(value)),
                                None => app.say(t!("tui.doesNotFit", name = entry.label.clone()), true),
                            }
                        }).may_be_empty();
                        menu.tall = if app.form.entries[at].kind == Kind::Raw { 6 } else { 1 };
                        app.open_menu(menu);
                    })));
                }
            }
            if !entry.note.is_empty() {
                sheet.rows.extend(lines(&entry.note, FAINT, wide.saturating_sub(4)).into_iter().map(|row| row.indent(4)));
            }
        }
        sheet.rows.push(Row::default());
        sheet.rows.push(Row::one(t!("ask.send"), INK.with(BOLD)).indent(2).press(on(App::send_form)));
        let (chat, ask) = (self.form.chat.clone(), self.form.ask.clone());
        sheet.rows.push(Row::one(t!("ask.skip"), INK).indent(2).press(on(move |app| app.answer(&chat, &ask, Answer { kind: "form".into(), sent: Some(false), ..Answer::default() }))));
        if let Some(trouble) = self.ask_trouble(&self.form.chat, &self.form.ask) {
            sheet.rows.extend(lines(&trouble, MINUS, wide).into_iter().map(|row| row.indent(2)));
        }
        sheet
    }
    fn set_form(&mut self, at: usize, value: Option<Json>) {
        let name = self.form.entries[at].name.clone();
        match value {
            Some(value) => _ = self.form.values.insert(name, value),
            None => _ = self.form.values.remove(&name),
        }
    }
    fn send_form(&mut self) {
        if let Some(missing) = self.form.entries.iter().find(|entry| entry.is_missing(self.form.values.get(&entry.name))) {
            return self.say(t!("tui.isMissing", name = missing.label.clone()), true);
        }
        let values = self.form.values.clone().into_iter().collect();
        let (chat, ask) = (self.form.chat.clone(), self.form.ask.clone());
        self.answer(&chat, &ask, Answer { kind: "form".into(), sent: Some(true), values: Some(values), ..Answer::default() });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_schema_becomes_lines_in_its_own_order_and_only_what_fits_is_taken() {
        let (_, all) = entries(r#"{ "required": ["zone"], "properties": {
            "zone": { "type": "string", "enum": ["a", "b"], "enumNames": ["First"] }, "count": { "type": "integer", "minimum": 1, "maximum": 9 }, "mail": { "type": "string", "format": "email", "title": "Mail" },
            "tags": { "type": "array", "items": { "enum": ["x", "y"] }, "minItems": 1 }, "on": { "type": "boolean" }, "deep": { "type": "object" }
        } }"#);
        assert_eq!(all.iter().map(|one| (one.name.as_str(), one.kind)).collect::<Vec<_>>(), [("zone", Kind::One), ("count", Kind::Number), ("mail", Kind::Text), ("tags", Kind::Some), ("on", Kind::YesNo), ("deep", Kind::Raw)]);
        assert_eq!(all[0].options, [("a".to_string(), "First".to_string()), ("b".into(), "b".into())]);
        assert_eq!([all[1].read("3"), all[1].read("3.5"), all[1].read("12"), all[1].read("x")], [Some(json!(3)), None, None, None]);
        assert_eq!([all[2].read("sam@x.example").is_some(), all[2].read("sam").is_some(), all[5].read("{").is_some(), all[5].read("{\"a\":1}").is_some()], [true, false, false, true]);
        assert!(all[0].is_missing(None) && all[3].is_missing(Some(&json!([]))) && !all[4].is_missing(None));
    }
}
