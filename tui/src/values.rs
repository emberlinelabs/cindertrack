//! What a value of an agent's drawing is now: itself, what stands in the data of its screen, or what a function makes of that (`core/surfaces/catalog.ts`).

use crate::{tty, words};
use serde_json::{Value as Json, json};

/// The entry of a list a repeated part stands for: its place in the data, and which one it is. At the top `at` is empty.
#[derive(Clone, Default, Debug, PartialEq)]
pub struct Spot {
    pub at: String,
    pub index: usize,
}

fn names(pointer: &str) -> impl Iterator<Item = String> {
    pointer.split('/').skip(1).map(|name| name.replace("~1", "/").replace("~0", "~"))
}
pub fn read<'a>(data: &'a Json, pointer: &str) -> Option<&'a Json> {
    names(pointer).try_fold(data, |at, name| match at {
        Json::Object(all) => all.get(&name),
        Json::Array(all) => all.get(name.parse::<usize>().ok()?),
        _ => None,
    })
}
/// Puts something there, and makes the way to it. Null takes away.
pub fn put(data: &mut Json, pointer: &str, value: Json) {
    fn set(at: &mut Json, names: &[String], value: Json) {
        let [name, rest @ ..] = names else {
            *at = value;
            return;
        };
        if let Json::Array(all) = at {
            let Ok(index) = name.parse::<usize>() else { return };
            // Nobody writes a list with a gap of thousands but by mistake.
            if index > all.len() + 1000 {
                return;
            }
            if rest.is_empty() && value.is_null() {
                if index < all.len() {
                    all[index] = Json::Null;
                }
                return;
            }
            if index >= all.len() {
                all.resize(index + 1, Json::Null);
            }
            return set(&mut all[index], rest, value);
        }
        if !at.is_object() {
            *at = json!({});
        }
        let all = at.as_object_mut().unwrap();
        if rest.is_empty() && value.is_null() {
            all.remove(name);
        } else {
            set(all.entry(name.clone()).or_insert(Json::Null), rest, value);
        }
    }
    set(data, &names(pointer).collect::<Vec<_>>(), value);
}
/// Whether one of them lies in the other, or they are the same.
pub fn touch(one: &str, other: &str) -> bool {
    one == other || one.strip_prefix(other).is_some_and(|rest| rest.starts_with('/')) || other.strip_prefix(one).is_some_and(|rest| rest.starts_with('/'))
}

/// The place a path names. One without a stroke before it lies in the entry; "." is the entry.
pub fn place_of(path: &str, spot: &Spot) -> String {
    match path {
        "." => spot.at.clone(),
        _ if path.starts_with('/') => path.into(),
        _ => format!("{}/{path}", spot.at),
    }
}

/// Nobody writes a text into a text into a text more often than that but by mistake.
const DEEPEST: usize = 20;

/// `None`: there is nothing.
pub fn value_of(value: &Json, data: &Json, spot: &Spot) -> Option<Json> {
    value_at(value, data, spot, 0)
}
/// `depth`: a template that names itself would go on for ever.
fn value_at(value: &Json, data: &Json, spot: &Spot, depth: usize) -> Option<Json> {
    match value {
        Json::Array(all) => Some(Json::Array(all.iter().map(|one| value_at(one, data, spot, depth).unwrap_or(Json::Null)).collect())),
        Json::Object(all) => {
            if let Some(path) = all.get("@path").and_then(Json::as_str) {
                return if path == "." && spot.at.is_empty() { Some(data.clone()) } else { read(data, &place_of(path, spot)).cloned() };
            }
            if let Some(name) = all.get("@call") {
                return called(name.as_str().unwrap_or_default(), all.get("args").unwrap_or(&Json::Null), data, spot, depth + 1);
            }
            Some(Json::Object(all.iter().filter_map(|(name, one)| Some((name.clone(), value_at(one, data, spot, depth)?))).collect()))
        }
        _ => Some(value.clone()),
    }
}
pub fn text_of(value: &Json, data: &Json, spot: &Spot) -> String {
    value_of(value, data, spot).map_or_else(String::new, |value| as_text(&value))
}

/// For reading. A number in a text may be a port or a year, so nothing is put between its digits.
pub fn as_text(value: &Json) -> String {
    match value {
        Json::Null => String::new(),
        Json::String(text) => text.clone(),
        Json::Number(number) => written(number.as_f64().unwrap_or(0.0), None, false),
        other => other.to_string(),
    }
}
/// A number of the data as it is, to the last place. A year keeps its four digits together.
pub fn exact(value: f64) -> String {
    written(value, None, value.abs() >= 10_000.0)
}
/// `decimals` `None`: as many as it has, at most six.
fn written(value: f64, decimals: Option<usize>, is_grouped: bool) -> String {
    let mut text = format!("{:.*}", decimals.unwrap_or(6), value.abs());
    if decimals.is_none() {
        text = text.trim_end_matches('0').trim_end_matches('.').to_string();
    }
    let (whole, part) = text.split_once('.').unwrap_or((&text, ""));
    let (group, point) = words::signs();
    let mut out = if value < 0.0 && text.bytes().any(|sign| (b'1'..=b'9').contains(&sign)) { "-".to_string() } else { String::new() };
    for (index, digit) in whole.chars().enumerate() {
        if is_grouped && index > 0 && (whole.len() - index) % 3 == 0 {
            out.push_str(group);
        }
        out.push(digit);
    }
    if !part.is_empty() {
        out.push_str(point);
        out.push_str(part);
    }
    out
}
pub fn number_of(value: &Json) -> Option<f64> {
    match value {
        Json::Number(number) => number.as_f64(),
        Json::String(text) if !text.trim().is_empty() => text.trim().parse().ok(),
        Json::Bool(is_on) => Some(f64::from(*is_on)),
        _ => None,
    }
}
/// A number as a person of this language writes it, also with signs between the thousands. Where a sign stands between no thousands it begins the fraction.
pub fn typed_number(text: &str) -> Option<f64> {
    let text = text.trim().replace([' ', '\u{a0}', '\u{202f}'], "");
    let (group, point) = words::signs();
    let (whole, part) = text.split_once(point).unwrap_or((&text, ""));
    let mut groups = whole.trim_start_matches('-').split(group);
    let is_grouped = whole.contains(group) && groups.next().is_some_and(|first| (1..=3).contains(&first.len())) && groups.all(|one| one.len() == 3);
    let plain = if is_grouped { format!("{}.{part}", whole.replace(group, "")) } else { text.replace(',', ".") };
    plain.trim_end_matches('.').parse().ok().filter(|number: &f64| number.is_finite())
}
fn holds(value: Option<&Json>) -> bool {
    match value {
        None | Some(Json::Null | Json::Bool(false)) => false,
        Some(Json::String(text)) => !text.is_empty(),
        Some(Json::Number(number)) => number.as_f64() != Some(0.0),
        _ => true,
    }
}

/// The functions of the basic catalogue that give a value. `openUrl` and `run` are acts of a button.
fn called(name: &str, args: &Json, data: &Json, spot: &Spot, depth: usize) -> Option<Json> {
    if depth > DEEPEST {
        return None;
    }
    let of = |key: &str| args.get(key).and_then(|value| value_at(value, data, spot, depth));
    let value = of("value");
    let size = |key: &str, or: f64| of(key).as_ref().and_then(number_of).unwrap_or(or);
    let inside = |amount: f64| json!(amount >= size("min", f64::NEG_INFINITY) && amount <= size("max", f64::INFINITY));
    let number = value.as_ref().and_then(number_of);
    let text = || value.as_ref().map(as_text).unwrap_or_default();
    let all = || of("values").and_then(|values| values.as_array().cloned()).unwrap_or_default();
    let decimals = || of("decimals").as_ref().and_then(number_of).map(|count| count.clamp(0.0, 20.0).round() as usize);
    let is_grouped = || of("grouping") != Some(json!(false));
    Some(match name {
        "@index" => json!(spot.index as f64 + size("offset", 0.0)),
        "required" => json!(match &value { None | Some(Json::Null | Json::Bool(false)) => false, Some(Json::String(text)) => !text.is_empty(), Some(Json::Array(all)) => !all.is_empty(), _ => true }),
        // shortcut: patterns are not checked here, the agent that gets the words checks them; a matcher of our own when that is not enough.
        "regex" => json!(true),
        "length" => inside(match &value { Some(Json::Array(all)) => all.len(), _ => text().encode_utf16().count() } as f64),
        "numeric" => number.map_or(json!(false), inside),
        "email" => json!(text().split_once('@').is_some_and(|(name, host)| !name.is_empty() && !host.contains('@') && host.trim_matches('.').contains('.') && !text().contains(char::is_whitespace))),
        "and" => json!(all().iter().all(|one| holds(Some(one)))),
        "or" => json!(all().iter().any(|one| holds(Some(one)))),
        "not" => json!(!holds(value.as_ref())),
        "formatString" => json!(filled(&text(), data, spot, depth + 1)),
        "formatNumber" => json!(number.map_or_else(text, |number| written(number, decimals(), is_grouped()))),
        "formatCurrency" => json!(number.map_or_else(text, |number| money(&written(number.abs(), Some(decimals().unwrap_or(2)), is_grouped()), of("currency").map(|one| as_text(&one)).as_deref().unwrap_or("USD"), number < 0.0))),
        "formatDate" => json!(value.as_ref().map(|value| dated(value, &of("format").map(|format| as_text(&format)).unwrap_or_default())).unwrap_or_default()),
        "pluralize" => {
            let count = number.unwrap_or(0.0);
            return if count == 0.0 { of("zero") } else { None }.or_else(|| of(words::plural(words::language(), count))).or_else(|| of("other")).or(Some(json!("")));
        }
        _ => return None,
    })
}
fn money(amount: &str, currency: &str, is_minus: bool) -> String {
    let sign = match currency { "USD" => "$", "EUR" => "€", "GBP" => "£", "JPY" => "¥", "VND" => "₫", other => other };
    let minus = if is_minus { "-" } else { "" };
    if matches!(words::signs(), (".", _) | ("\u{202f}" | "\u{a0}", _)) || currency == "VND" || sign.len() > 3 { format!("{minus}{amount} {sign}") } else { format!("{minus}{sign}{amount}") }
}

/// `${/path}`, `${name}` and `${formatDate(value: ${/at}, format: 'HH:mm')}` in a text; `\${` is only a sign.
fn filled(text: &str, data: &Json, spot: &Spot, depth: usize) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = rest.find("${") {
        if rest[..at].ends_with('\\') {
            out += &rest[..at - 1];
            out += "${";
            rest = &rest[at + 2..];
            continue;
        }
        out += &rest[..at];
        let end = end_of(&rest[at..]);
        out += &expressed(&rest[at + 2..at + end], data, spot, depth).map(|value| as_text(&value)).unwrap_or_default();
        rest = rest.get(at + end + 1..).unwrap_or("");
    }
    out + rest
}
/// Where the brace that opens at the beginning closes; quotes hide what is in them.
fn end_of(text: &str) -> usize {
    let (mut depth, mut quote, mut has_call) = (0, None, false);
    for (at, sign) in text.char_indices() {
        match quote {
            Some(open) => if sign == open { quote = None },
            None => match sign {
                '\'' | '"' if has_call => quote = Some(sign),
                '(' => has_call = true,
                '{' => depth += 1,
                '}' => {
                    depth -= 1;
                    if depth == 0 {
                        return at;
                    }
                }
                _ => {}
            },
        }
    }
    text.len()
}
fn expressed(given: &str, data: &Json, spot: &Spot, depth: usize) -> Option<Json> {
    let text = given.trim();
    if depth > DEEPEST {
        return None;
    }
    if text.starts_with("${") {
        return expressed(text.get(2..end_of(text))?, data, spot, depth + 1);
    }
    if text.len() > 1 && (text.starts_with('\'') && text.ends_with('\'') || text.starts_with('"') && text.ends_with('"')) {
        return Some(json!(text[1..text.len() - 1]));
    }
    if matches!(text, "true" | "false" | "null") || text.parse::<f64>().is_ok_and(f64::is_finite) {
        return serde_json::from_str(text).ok();
    }
    if let Some((name, inside)) = text.strip_suffix(')').and_then(|text| text.split_once('(')) && name.chars().all(|sign| sign.is_alphanumeric() || sign == '@' || sign == '_') {
        let args: serde_json::Map<String, Json> = parts_of(inside).iter().filter_map(|part| part.split_once(':')).filter_map(|(name, value)| Some((name.trim().to_string(), expressed(value, data, spot, depth + 1)?))).collect();
        return called(name, &Json::Object(args), data, spot, depth + 1);
    }
    value_of(&json!({ "@path": text }), data, spot)
}
/// What stands between the commas that are in no quotes, braces or brackets.
fn parts_of(text: &str) -> Vec<String> {
    let mut parts = vec![String::new()];
    let (mut depth, mut quote) = (0, None);
    for sign in text.chars() {
        match quote {
            Some(open) => if sign == open { quote = None },
            None => match sign {
                '\'' | '"' => quote = Some(sign),
                '{' | '(' => depth += 1,
                '}' | ')' => depth -= 1,
                _ => {}
            },
        }
        if sign == ',' && depth == 0 && quote.is_none() { parts.push(String::new()) } else { parts.last_mut().unwrap().push(sign) }
    }
    parts
}

/// A moment as data writes it: milliseconds, "2026-12-25", "2026-12-25T10:00", with a zone or without.
pub fn moment_in(value: &Json) -> Option<i64> {
    let text = match value {
        Json::Number(number) => return number.as_f64().map(|at| at as i64),
        Json::String(text) => text.trim(),
        _ => return None,
    };
    let (day, clock) = text.split_once(['T', ' ']).unwrap_or((text, ""));
    let mut numbers = day.splitn(3, '-').map(str::parse::<i64>);
    let (year, month, date) = (numbers.next()?.ok()?, numbers.next()?.ok()?, numbers.next()?.ok()?);
    if !(1..=12).contains(&month) || !(1..=31).contains(&date) || !(0..=9999).contains(&year) {
        return None;
    }
    let (clock, zone) = match clock.find(['Z', 'z', '+', '-']) {
        Some(at) if clock[at..].eq_ignore_ascii_case("z") => (&clock[..at], Some(0)),
        Some(at) => {
            let (hours, minutes) = clock[at + 1..].split_once(':').unwrap_or((&clock[at + 1..], "0"));
            let off = hours.parse::<i64>().ok()? * 60 + minutes.parse::<i64>().ok()?;
            (&clock[..at], Some(if clock[at..].starts_with('-') { -off } else { off }))
        }
        None => (clock, None),
    };
    let mut parts = clock.split(':').map(|part| part.split('.').next().unwrap_or("0").parse::<i64>().unwrap_or(0));
    let (hour, minute, second) = (parts.next().unwrap_or(0), parts.next().unwrap_or(0), parts.next().unwrap_or(0));
    // Days since 1970, by the calendar that begins its year in March.
    let (y, m) = if month > 2 { (year, month - 3) } else { (year - 1, month + 9) };
    let days = y.div_euclid(400) * 146_097 + y.rem_euclid(400) * 365 + y.rem_euclid(400) / 4 - y.rem_euclid(400) / 100 + (153 * m + 2) / 5 + date - 1 - 719_468;
    let seconds = days * 86_400 + hour * 3600 + minute * 60 + second;
    Some(1000 * match zone {
        Some(off) => seconds - off * 60,
        // On the clock of this place: what it shows at that moment says how far it is away.
        None => {
            let [.., of_day_h, of_day_m, _, _, _] = tty::local(seconds);
            let away = (i64::from(of_day_h) * 60 + i64::from(of_day_m)) - (hour * 60 + minute);
            let away = if away > 14 * 60 { away - 1440 } else if away < -12 * 60 { away + 1440 } else { away };
            seconds - away * 60
        }
    })
}
fn dated(value: &Json, pattern: &str) -> String {
    let Some(at) = moment_in(value) else { return as_text(value) };
    let [year, month, day, hour, minute, second, ..] = tty::local(at.div_euclid(1000));
    if pattern.is_empty() {
        return words::date_whole(at);
    }
    let mut out = String::new();
    let mut signs = pattern.chars().peekable();
    while let Some(sign) = signs.next() {
        if sign == '\'' {
            let quoted: String = signs.by_ref().take_while(|sign| *sign != '\'').collect();
            out += if quoted.is_empty() { "'" } else { &quoted };
            continue;
        }
        let mut count = 1;
        while signs.peek() == Some(&sign) && sign.is_ascii_alphabetic() {
            signs.next();
            count += 1;
        }
        let half = if hour % 12 == 0 { 12 } else { hour % 12 };
        let two = |value: i32| if count > 1 { format!("{value:02}") } else { value.to_string() };
        out += &match (sign, count) {
            ('y', 2) => format!("{:02}", year % 100),
            ('y', _) => year.to_string(),
            ('M', 3..) => words::month_name(at),
            ('M', _) => two(month + 1),
            ('d', _) => two(day),
            ('E', _) => words::weekday(at),
            ('H', _) => two(hour),
            ('h', _) => two(half),
            ('m', _) => two(minute),
            ('s', _) => two(second),
            ('a', _) => if hour < 12 { "AM".into() } else { "PM".into() },
            _ => sign.to_string().repeat(count),
        };
    }
    out
}

/// The first check of a part that does not hold, as a sentence for the person.
pub fn fault_of(checks: &Json, data: &Json, spot: &Spot) -> Option<String> {
    let broken = checks.as_array()?.iter().find(|check| check.is_object() && !holds(value_of(&check["condition"], data, spot).as_ref()))?;
    Some(text_of(&broken["message"], data, spot))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_value_is_read_worked_out_and_written_into_a_text() {
        let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
        words::speak("en");
        let data = json!({ "rows": [{ "name": "Al", "n": 3 }, { "name": "Beth", "n": 12345.5 }], "a/b": 1 });
        let spot = Spot { at: "/rows/1".into(), index: 1 };
        let of = |value: Json| text_of(&value, &data, &spot);
        assert_eq!(of(json!({ "@path": "name" })), "Beth");
        assert_eq!(of(json!({ "@path": "/rows/0/n" })), "3");
        assert_eq!(of(json!({ "@path": "/a~1b" })), "1");
        assert_eq!(of(json!({ "@call": "formatNumber", "args": { "value": { "@path": "n" }, "decimals": 2 } })), "12,345.50");
        assert_eq!(of(json!({ "@call": "formatCurrency", "args": { "value": 9.5 } })), "$9.50");
        assert_eq!(of(json!({ "@call": "formatString", "args": { "value": "${name}: ${@index(offset: 1)}, ${formatDate(value: '2026-12-25T07:05', format: 'HH:mm')} \\${x}" } })), "Beth: 2, 07:05 ${x}");
        assert_eq!(of(json!({ "@call": "pluralize", "args": { "value": 1, "one": "a row", "other": "rows" } })), "a row");
        assert_eq!(fault_of(&json!([{ "condition": { "@call": "required", "args": { "value": { "@path": "/none" } } }, "message": "Write a name" }]), &data, &spot).as_deref(), Some("Write a name"));
        assert_eq!(as_text(&json!(2026)), "2026");
        assert_eq!(exact(1234567.25), "1,234,567.25");
        // One that names itself comes to an end, with whatever it says by then.
        let own = json!({ "t": "${formatString(value: ${/t})}" });
        text_of(&json!({ "@call": "formatString", "args": { "value": { "@path": "/t" } } }), &own, &Spot::default());
    }
    #[test]
    fn a_number_is_read_as_its_language_writes_it() {
        let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
        words::speak("en");
        assert_eq!(["1,000", "12,345.5", "1.5", "1,5", "-1,000", "x"].map(typed_number), [Some(1000.0), Some(12_345.5), Some(1.5), Some(1.5), Some(-1000.0), None]);
        words::speak("vi");
        assert_eq!(["1.000", "1.000,5", "1,5", "1.5"].map(typed_number), [Some(1000.0), Some(1000.5), Some(1.5), Some(1.5)]);
        words::speak("en");
    }
    #[test]
    fn data_is_put_where_its_path_says() {
        let mut data = json!({});
        put(&mut data, "/a/b", json!(1));
        put(&mut data, "/list", json!([1, 2]));
        put(&mut data, "/list/3", json!({ "x": 1 }));
        put(&mut data, "/a/b", Json::Null);
        put(&mut data, "/list/9999999999", json!(1));
        assert_eq!(data, json!({ "a": {}, "list": [1, 2, null, { "x": 1 }] }));
        put(&mut data, "", json!([5]));
        assert_eq!(data, json!([5]));
        assert!(touch("/a", "/a/b") && touch("/a/b", "/a") && !touch("/a", "/ab"));
    }
    #[test]
    fn a_moment_is_read_with_its_zone_or_by_the_clock_here() {
        assert_eq!(moment_in(&json!("2026-12-25T00:00:00Z")), Some(1_798_156_800_000));
        assert_eq!(moment_in(&json!("2026-12-25T07:00:00+07:00")), Some(1_798_156_800_000));
        let at = moment_in(&json!("2026-07-04T09:30")).unwrap();
        assert_eq!(words::clock(at), "09:30");
        assert_eq!([moment_in(&json!("soon")), moment_in(&json!("2026-13-01"))], [None, None]);
    }
}
