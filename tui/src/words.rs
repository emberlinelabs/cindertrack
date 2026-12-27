//! Every text a person reads, in their language. Most are those of the app (`web/words`); what only a terminal says stands in `tui/words`.

use crate::{look::made, tty};
use serde_json::Value as Json;
use std::sync::RwLock;

pub struct Words {
    pub tag: &'static str,
    /// The texts of this language, then the English ones, each of the app and of our own.
    files: Vec<Json>,
    said: Vec<Pattern>,
}

/// One sentence of the core as it stands in the code, cut at its holes.
struct Pattern {
    key: String,
    parts: Vec<String>,
    holes: Vec<String>,
}

static NOW: RwLock<Option<&'static Words>> = RwLock::new(None);

fn now() -> &'static Words {
    if let Some(words) = *NOW.read().unwrap() {
        return words;
    }
    speak("en");
    NOW.read().unwrap().unwrap()
}

/// Which of the app's languages serves a tag as a person or a system names it, such as `vi_VN.UTF-8`.
pub fn language_of(tag: &str) -> Option<&'static str> {
    let tag = tag.split(['.', '@']).next()?.replace('_', "-").to_lowercase();
    let first = tag.split('-').next()?;
    match first {
        "zh" if tag.contains("tw") || tag.contains("hk") || tag.contains("hant") || tag.contains("mo") => Some("zh-TW"),
        "zh" => Some("zh-CN"),
        "pt" => Some("pt-BR"),
        "iw" => Some("he"),
        "in" => Some("id"),
        _ => ["cs", "de", "en", "es", "fr", "he", "id", "it", "ja", "ko", "ru", "tr", "vi"].into_iter().find(|one| *one == first),
    }
}

/// From now on in this language. The texts of one that was left stay in memory: nobody changes it often.
pub fn speak(tag: &'static str) {
    if NOW.read().unwrap().is_some_and(|words| words.tag == tag) {
        return;
    }
    let read = |files: &[(&str, &str)], tag: &str| files.iter().find(|(one, _)| *one == tag).and_then(|(_, text)| serde_json::from_str::<Json>(text).ok());
    let files = [tag, "en"].iter().flat_map(|tag| [read(made::OWN, tag), read(made::WEB, tag)]).flatten().collect();
    let mut said = Vec::new();
    if tag != "en" && let Some(theirs) = read(made::SAID, tag) {
        patterns(&read(made::SAID, "en").unwrap(), &theirs, "", &mut said);
        // The one with the most words of its own first: "{why}. Nothing was sent." would take many others.
        said.sort_by_key(|one: &Pattern| std::cmp::Reverse(one.parts.iter().map(String::len).sum::<usize>()));
    }
    *NOW.write().unwrap() = Some(Box::leak(Box::new(Words { tag, files, said })));
}

pub fn language() -> &'static str {
    now().tag
}

fn patterns(english: &Json, theirs: &Json, before: &str, all: &mut Vec<Pattern>) {
    for (name, value) in english.as_object().into_iter().flatten() {
        let text = value.as_str().or_else(|| value.get("other")?.as_str());
        let other = &theirs[name.as_str()];
        match (text, other.as_str().or_else(|| other.get("other")?.as_str())) {
            (Some(text), Some(other)) => {
                let (parts, holes) = cut(text.trim_end_matches('.'));
                all.push(Pattern { key: other.to_string(), parts, holes });
            }
            (None, _) => patterns(value, other, &format!("{before}{name}."), all),
            _ => {}
        }
    }
}

fn cut(text: &str) -> (Vec<String>, Vec<String>) {
    let (mut parts, mut holes, mut rest) = (vec![], vec![], text);
    while let Some((before, name, after)) = hole(rest) {
        parts.push(before.to_string());
        holes.push(name.to_string());
        rest = after;
    }
    parts.push(rest.to_string());
    (parts, holes)
}
/// The first `{name}` of a text, with what stands before and after it.
fn hole(text: &str) -> Option<(&str, &str, &str)> {
    let mut from = 0;
    loop {
        let begin = from + text[from..].find('{')?;
        let end = begin + text[begin..].find('}')?;
        let name = &text[begin + 1..end];
        if !name.is_empty() && name.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_') {
            return Some((&text[..begin], name, &text[end + 1..]));
        }
        from = begin + 1;
    }
}

/// What the core or an agent's adapter says in English, in the person's language. What is no sentence of ours stays as it is.
pub fn said(text: &str) -> String {
    match find(&now().said, text) {
        Some((one, found)) => fill(&one.key, &found.into_iter().map(|(name, value)| (name, Value::from(said(value)))).collect::<Vec<_>>()),
        None => text.to_string(),
    }
}
/// The sentence a text was made of, with what stands in its holes.
fn find<'a>(all: &'a [Pattern], text: &'a str) -> Option<(&'a Pattern, Vec<(&'a str, &'a str)>)> {
    let bare = text.trim_end_matches('.');
    'next: for one in all {
        let Some(mut rest) = bare.strip_prefix(one.parts[0].as_str()) else { continue };
        let mut found = Vec::new();
        for (index, part) in one.parts[1..].iter().enumerate() {
            let is_last = index + 2 == one.parts.len();
            let at = if is_last && part.is_empty() { Some(rest.len()) } else if is_last { rest.ends_with(part.as_str()).then(|| rest.len() - part.len()) } else { rest.find(part.as_str()) };
            let Some(at) = at else { continue 'next };
            found.push((one.holes[index].as_str(), &rest[..at]));
            rest = &rest[at + part.len()..];
        }
        if rest.is_empty() {
            return Some((one, found));
        }
    }
    None
}
/// Which of the app's own orders to an agent a message is (`protocol/orders.ts`), with what stands in its holes.
pub fn order_in(text: &str) -> Option<(String, Vec<(String, String)>)> {
    static ALL: std::sync::OnceLock<Vec<Pattern>> = std::sync::OnceLock::new();
    let all = ALL.get_or_init(|| {
        let mut all: Vec<Pattern> = made::ORDERS.iter().map(|(name, text)| { let (parts, holes) = cut(text.trim_end_matches('.')); Pattern { key: name.to_string(), parts, holes } }).collect();
        all.sort_by_key(|one| std::cmp::Reverse(one.parts.iter().map(String::len).sum::<usize>()));
        all
    });
    find(all, text).map(|(one, found)| (one.key.clone(), found.into_iter().map(|(name, value)| (name.to_string(), value.to_string())).collect()))
}

pub enum Value {
    Number(f64),
    Text(String),
}
macro_rules! numbers {
    ($($kind:ty)*) => { $(impl From<$kind> for Value { fn from(value: $kind) -> Self { Self::Number(value as f64) } })* };
}
numbers!(u8 u16 u32 u64 usize i32 i64 f64);
impl From<&str> for Value {
    fn from(value: &str) -> Self {
        Self::Text(value.to_string())
    }
}
impl From<String> for Value {
    fn from(value: String) -> Self {
        Self::Text(value)
    }
}
impl From<&String> for Value {
    fn from(value: &String) -> Self {
        Self::Text(value.clone())
    }
}

/// `t!("list.more", count = 3)`. A number is written as the language writes it, and `count` chooses the plural.
#[macro_export]
macro_rules! t {
    ($key:expr) => { $crate::words::read($key, &[]) };
    ($key:expr, $($name:ident = $value:expr),+) => { $crate::words::read($key, &[$((stringify!($name), $crate::words::Value::from($value))),+]) };
}

pub fn read(key: &str, values: &[(&str, Value)]) -> String {
    let words = now();
    for (index, file) in words.files.iter().enumerate() {
        let Some(found) = key.split('.').try_fold(file, |at, name| at.get(name)) else { continue };
        // The English files are the last two, or the only ones.
        let tag = if index + 2 >= words.files.len() { "en" } else { words.tag };
        let form = || values.iter().find_map(|(name, value)| match value {
            Value::Number(count) if *name == "count" => Some(plural(tag, *count)),
            _ => None,
        });
        let text = found.as_str().or_else(|| found.get(form().unwrap_or("other")).or_else(|| found.get("other"))?.as_str());
        if let Some(text) = text {
            return fill(text, values);
        }
    }
    key.to_string()
}

pub fn has(key: &str) -> bool {
    now().files.iter().any(|file| key.split('.').try_fold(file, |at, name| at.get(name)).is_some())
}

fn fill(text: &str, values: &[(&str, Value)]) -> String {
    let (mut all, mut rest) = (String::with_capacity(text.len() + 16), text);
    while let Some((before, name, after)) = hole(rest) {
        all.push_str(before);
        match values.iter().find(|(one, _)| *one == name) {
            Some((_, Value::Text(value))) => all.push_str(value),
            Some((_, Value::Number(value))) => all.push_str(&number(*value)),
            None => all.push_str(&format!("{{{name}}}")),
        }
        rest = after;
    }
    all + rest
}

/// What a text says before and after its hole: the thing itself is drawn in its own way.
pub fn around(key: &str, name: &str) -> (String, String) {
    let text = read(key, &[]);
    let hole = format!("{{{name}}}");
    text.split_once(&hole).map_or((text.clone(), String::new()), |(before, after)| (before.to_string(), after.to_string()))
}

/// "a, b, c", for facts beside each other; what is empty is left out.
pub fn facts<S: AsRef<str>>(parts: impl IntoIterator<Item = S>) -> String {
    let comma = read("state.comma", &[]);
    let mut all = String::new();
    for part in parts {
        if part.as_ref().is_empty() {
            continue;
        }
        if !all.is_empty() {
            all.push_str(&comma);
        }
        all.push_str(part.as_ref());
    }
    all
}

pub fn lower_first(text: &str) -> String {
    let mut signs = text.chars();
    signs.next().map_or(String::new(), |first| first.to_lowercase().chain(signs).collect())
}
pub fn upper_first(text: &str) -> String {
    let mut signs = text.chars();
    signs.next().map_or(String::new(), |first| first.to_uppercase().chain(signs).collect())
}

/// The plural form of the languages we have, by the rules of Unicode.
pub fn plural(tag: &str, count: f64) -> &'static str {
    let whole = count.fract() == 0.0;
    let number = count.abs() as u64;
    match tag {
        "vi" | "id" | "ja" | "ko" | "zh-CN" | "zh-TW" => "other",
        "fr" | "pt-BR" if number < 2 => "one",
        "cs" | "ru" if !whole => if tag == "cs" { "many" } else { "other" },
        "cs" if (2..=4).contains(&number) => "few",
        "he" if whole && number == 2 => "two",
        "ru" => match (number % 10, number % 100) {
            (1, rest) if rest != 11 => "one",
            (2..=4, rest) if !(12..=14).contains(&rest) => "few",
            _ => "many",
        },
        _ if whole && number == 1 => "one",
        _ => "other",
    }
}

/// What stands between three digits, and before the parts of one.
pub fn signs() -> (&'static str, &'static str) {
    match now().tag {
        "vi" | "de" | "es" | "it" | "id" | "pt-BR" | "tr" => (".", ","),
        "fr" => ("\u{202f}", ","),
        "cs" | "ru" => ("\u{a0}", ","),
        _ => (",", "."),
    }
}
/// With at most one digit behind the point.
pub fn number(value: f64) -> String {
    let (group, point) = signs();
    let tenths = (value.abs() * 10.0).round() as u64;
    let digits = (tenths / 10).to_string();
    let mut text = if value < 0.0 && tenths > 0 { "-".to_string() } else { String::new() };
    for (index, digit) in digits.chars().enumerate() {
        if index > 0 && (digits.len() - index) % 3 == 0 && !(now().tag == "es" && digits.len() < 5) {
            text.push_str(group);
        }
        text.push(digit);
    }
    if !tenths.is_multiple_of(10) {
        text.push_str(point);
        text.push_str(&(tenths % 10).to_string());
    }
    text
}

/// From 0 to 1.
pub fn share(value: f64) -> String {
    let text = number(value * 100.0);
    match now().tag {
        "de" | "fr" | "es" | "cs" | "ru" => format!("{text}\u{a0}%"),
        "tr" => format!("%{text}"),
        _ => format!("{text}%"),
    }
}

pub fn bytes(count: f64) -> String {
    let (value, unit) = if count >= 1e9 { (count / 1e9, "GB") } else if count >= 1e6 { (count / 1e6, "MB") } else { (count / 1e3, "KB") };
    format!("{} {unit}", number(if value >= 10.0 { value.round() } else { value }))
}

/// "84k" of tokens.
pub fn thousands(count: f64) -> String {
    if count >= 1e6 { format!("{}M", number(count / 1e6)) } else if count >= 1e3 { format!("{}k", number((count / 1e3).round())) } else { number(count) }
}

pub const MINUTE: i64 = 60_000;
pub const HOUR: i64 = 60 * MINUTE;
pub const DAY: i64 = 24 * HOUR;
const UNITS: [(&str, i64); 4] = [("day", DAY), ("hour", HOUR), ("minute", MINUTE), ("second", 1000)];

fn unit(count: i64, name: &str) -> String {
    read(&format!("tui.unit.{name}"), &[("count", Value::from(count))])
}

/// One step only, "3 h": a list is read at a glance. With when it will read otherwise.
pub fn gone_for(gone: i64) -> (String, i64) {
    let gone = gone.max(0);
    let (name, size) = UNITS.into_iter().find(|(_, size)| gone >= *size).unwrap_or(UNITS[3]);
    let count = (gone / size).max(1);
    (unit(count, name), (gone / size + 1) * size - gone)
}

/// For something that goes on or is about to end: hours with minutes, days with hours.
pub fn duration(length: i64) -> String {
    let index = UNITS.iter().position(|(_, size)| length >= *size).unwrap_or(3);
    let (name, size) = UNITS[index];
    let rest = UNITS.get(index + 1).map_or(0, |(_, step)| length % size / step);
    if rest > 0 && index < 2 { format!("{} {}", unit(length / size, name), unit(rest, UNITS[index + 1].0)) } else { unit(length / size, name) }
}

/// For something that is over: minutes with seconds.
pub fn took(length: i64) -> String {
    let seconds = (length + 500) / 1000;
    if length < 1000 {
        return format!("{length} ms");
    }
    if !(60..6000).contains(&seconds) { duration(seconds * 1000) } else if seconds % 60 == 0 { unit(seconds / 60, "minute") } else { format!("{} {}", unit(seconds / 60, "minute"), unit(seconds % 60, "second")) }
}

fn named(key: &str, index: i32) -> String {
    read(key, &[]).split('|').nth(index as usize).unwrap_or_default().to_string()
}
fn day_number(at: i64) -> i64 {
    let [year, .., of_year] = tty::local(at.div_euclid(1000));
    // Days since some year: enough to tell yesterday from today, over the end of a year too.
    let before = i64::from(year) - 1;
    before * 365 + before / 4 - before / 100 + before / 400 + i64::from(of_year)
}
pub fn clock(at: i64) -> String {
    let [_, _, _, hour, minute, ..] = tty::local(at.div_euclid(1000));
    format!("{hour:02}:{minute:02}")
}
fn date(at: i64, now: i64) -> String {
    let [year, month, day, ..] = tty::local(at.div_euclid(1000));
    let (day, month) = (day.to_string(), named("tui.when.months", month));
    // The order is the language's own, with the year as without it.
    if year == tty::local(now.div_euclid(1000))[0] { t!("tui.when.date", day = day, month = month) } else { t!("tui.when.dateYear", day = day, month = month, year = year.to_string()) }
}
/// "Mon 24".
pub fn day_name(at: i64) -> String {
    t!("tui.when.weekday", weekday = weekday(at), day = tty::local(at.div_euclid(1000))[2].to_string())
}
pub fn month_name(at: i64) -> String {
    named("tui.when.months", tty::local(at.div_euclid(1000))[1])
}
/// A day with its year.
pub fn date_whole(at: i64) -> String {
    let [year, month, day, ..] = tty::local(at.div_euclid(1000));
    t!("tui.when.dateYear", day = day.to_string(), month = named("tui.when.months", month), year = year.to_string())
}
pub fn weekday(at: i64) -> String {
    named("tui.when.days", tty::local(at.div_euclid(1000))[6])
}

/// When something last happened: "3 h", "yesterday", "Mon", "Aug 12". With when it will read otherwise.
pub fn ago(at: i64, now: i64) -> (String, i64) {
    if now - at < MINUTE {
        return (read("list.justNow", &[]), MINUTE - (now - at).max(0));
    }
    let days = day_number(now) - day_number(at);
    match days {
        ..=0 => gone_for(now - at),
        1 => (read("tui.when.yesterday", &[]), HOUR),
        2..=6 => (weekday(at), HOUR),
        _ => (date(at, now), DAY),
    }
}

/// A moment before or after now: "19:00", "Mon 09:00", "Aug 12 09:00".
pub fn clock_of(at: i64, now: i64) -> String {
    match (day_number(now) - day_number(at)).abs() {
        0 => clock(at),
        1..=6 => format!("{} {}", weekday(at), clock(at)),
        _ => format!("{} {}", date(at, now), clock(at)),
    }
}
/// A moment, with its day only when that is not today.
pub fn moment(at: i64, now: i64) -> String {
    if day_number(now) == day_number(at) { clock(at) } else { format!("{} {}", date(at, now), clock(at)) }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// The language belongs to the whole program: a test that changes it does so alone.
    pub static ONE: std::sync::Mutex<()> = std::sync::Mutex::new(());

    #[test]
    fn a_text_is_found_filled_and_falls_back_to_english() {
        let _one = ONE.lock().unwrap_or_else(|gone| gone.into_inner());
        speak("vi");
        assert_eq!(t!("list.groups.working"), "Đang chạy");
        assert_eq!(number(1234.56), "1.234,6");
        assert_eq!(said("There is no such chat."), "Không có chat này.");
        assert_eq!(order_in("You were stopped at the budget of this goal. The person agreed to more, so go on where you were."), Some(("moreForGoal".into(), vec![])));
        let (name, holes) = order_in("The person did not agree to this command:\n\nrm -r x\n\nTheir answer: no, keep it").unwrap();
        assert_eq!((name.as_str(), holes), ("refusedWith", vec![("command".to_string(), "rm -r x".to_string()), ("answer".into(), "no, keep it".into())]));
        assert_eq!(order_in("Mend the tests"), None);
        speak("de");
        assert_eq!(t!("list.helpers", count = 1), "1 Subagent");
        speak("xx");
        assert_eq!(t!("list.helpers", count = 1), "1 subagent", "a language nobody has written yet");
        speak("en");
        assert_eq!(t!("list.helpers", count = 2), "2 subagents");
        assert_eq!(t!("list.wants.run", what = "npm test"), "run npm test?");
        assert_eq!(t!("no.such"), "no.such");
        assert_eq!([number(12_345.0), number(0.04), share(0.3), thousands(84_000.0)], ["12,345", "0", "30%", "84k"]);
    }

    #[test]
    fn plurals_follow_the_language() {
        let of = |tag, counts: [i32; 5]| counts.map(|count| plural(tag, f64::from(count)));
        assert_eq!(of("ru", [1, 2, 5, 11, 21]), ["one", "few", "many", "many", "one"]);
        assert_eq!(of("cs", [1, 3, 5, 0, 22]), ["one", "few", "other", "other", "other"]);
        assert_eq!(of("he", [1, 2, 3, 0, 10]), ["one", "two", "other", "other", "other"]);
        assert_eq!(of("fr", [0, 1, 2, 3, 4]), ["one", "one", "other", "other", "other"]);
        assert_eq!(language_of("vi_VN.UTF-8"), Some("vi"));
        assert_eq!(language_of("zh_HK"), Some("zh-TW"));
        assert_eq!(language_of("C"), None);
    }

    #[test]
    fn times_are_short_and_say_when_they_change() {
        let _one = ONE.lock().unwrap_or_else(|gone| gone.into_inner());
        speak("en");
        assert_eq!(gone_for(3 * HOUR + 5 * MINUTE), ("3 h".into(), 55 * MINUTE));
        assert_eq!(duration(3 * HOUR + 5 * MINUTE), "3 h 5 min");
        assert_eq!(took(252_000), "4 min 12 s");
        let noon = 1_798_110_000_000;
        assert_eq!(ago(noon - 26 * HOUR, noon).0, "yesterday");
        assert_eq!(ago(noon - 30_000, noon).0, "just now");
    }
}
