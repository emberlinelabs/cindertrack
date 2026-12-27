//! What was used: how much of the week is gone and whether the rest lasts, day by day, and what used it.

use super::{App, on, panel::Sheet};
use crate::{
    clean,
    door::quoted,
    look::{BOLD, FAINT, FIRE, INK, MINUS, Paint, SOFT, Style},
    screen::width,
    shapes::*,
    t, tty,
    text::{Row, cut, lines, padded, span},
    words,
};
use serde::Deserialize;

#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default, rename_all = "camelCase")]
struct ByKey {
    turns: f64,
    tokens: f64,
    price: Option<f64>,
}
/// One sum, whatever it is the sum of: a day, a project, a chat.
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default, rename_all = "camelCase")]
struct Sum {
    turns: f64,
    time: f64,
    input: f64,
    cache_read: f64,
    cache_written: f64,
    output: f64,
    share: Option<f64>,
    price: Option<f64>,
    by_key: Option<ByKey>,
    warm: f64,
    cold: f64,
    lost: Lost,
    day: String,
    name: String,
    title: String,
    model: String,
    adapter: Id,
    chat_id: Id,
    goal_id: Id,
    helpers: f64,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
struct Lost {
    share: Option<f64>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default, rename_all = "camelCase")]
struct Pace {
    adapter: Id,
    ends_at: Option<f64>,
    why: Option<String>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
struct Said {
    adapter: Id,
    said: f64,
    reckoned: f64,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
struct Stats {
    total: Sum,
    own: Sum,
    helpers: Sum,
    days: Vec<Sum>,
    projects: Vec<Sum>,
    agents: Vec<Sum>,
    models: Vec<Sum>,
    chats: Vec<Sum>,
    goals: Vec<Sum>,
    meters: Vec<Said>,
    pace: Vec<Pace>,
}
impl Sum {
    fn tokens(&self) -> f64 {
        self.input + self.cache_read + self.cache_written + self.output
    }
}

/// What the page asks about.
#[derive(Default)]
pub struct Asks {
    by_day: bool,
    back: i64,
    by: usize,
    of_project: bool,
}
const BY: [&str; 4] = ["chats", "goals", "projects", "models"];

pub fn money(price: f64) -> String {
    if price < 0.01 { "< $0.01".into() } else { format!("${price:.2}") }
}
/// A share too small to be written is still not nothing.
fn part(share: f64) -> String {
    if share > 0.0 && share < 0.001 { t!("stats.less", share = words::share(0.001)) } else { words::share(share) }
}
/// What a goal takes of the week. It took something, even where the meter saw nothing.
pub fn of_goal(share: f64) -> String {
    part(share.max(f64::MIN_POSITIVE))
}
pub fn day_text(at: i64) -> String {
    let [year, month, day, ..] = tty::local(at.div_euclid(1000));
    format!("{year:04}-{:02}-{day:02}", month + 1)
}

impl App {
    pub fn stats_sheet(&mut self, columns: usize) -> Sheet {
        let mut sheet = Sheet::new(t!("stats.name"));
        let wide = columns.min(92);
        let noon = super::at_hour(self.now, 0, 12);
        let plan = self.known.plan.clone().unwrap_or_default();
        let weeks: Vec<(PlanOf, Meter)> = plan.agents.iter().filter_map(|agent| Some((agent.clone(), agent.meters.iter().find(|meter| meter.span.as_deref() == Some("week") && meter.only.is_none())?.clone()))).collect();
        // A week here is the one of the plan where there is a plan.
        let (from, to) = if self.stats.by_day { (noon - self.stats.back * words::DAY, noon - self.stats.back * words::DAY) } else {
            let ends = weeks.iter().filter_map(|(_, meter)| meter.resets_at).next().map(|ends| ends as i64).map(|ends| if ends > self.now { ends } else { ends + ((self.now - ends) / (7 * words::DAY) + 1) * 7 * words::DAY });
            let first = ends.map_or(noon - 6 * words::DAY, |ends| ends - 7 * words::DAY) - self.stats.back * 7 * words::DAY;
            (first, if self.stats.back == 0 { self.now.max(first + 6 * words::DAY) } else { first + 6 * words::DAY })
        };
        let project = Some(self.project_id()).filter(|id| self.stats.of_project && !id.is_empty());
        let mut path = format!("/api/stats?from={}&to={}", day_text(from), day_text(to));
        if let Some(project) = &project {
            path += &format!("&project={}", quoted(project));
        }
        let when = match (self.stats.by_day, self.stats.back) {
            (true, 0) => t!("stats.today"),
            (true, 1) => t!("stats.yesterday"),
            (false, 0) => t!("stats.thisWeek"),
            (false, 1) => t!("stats.lastWeek"),
            (true, _) => day_text(from),
            (false, _) => format!("{} – {}", day_text(from), day_text(to)),
        };
        let whose = project.as_ref().and_then(|id| self.store.project(id)).map(|project| clean::line(&project.name));
        sheet.beside = vec![span(words::facts([Some(when.clone()), whose].into_iter().flatten()), SOFT)];
        sheet.letter('u', if self.stats.by_day { t!("stats.week") } else { t!("stats.day") }, |app| (app.stats.by_day, app.stats.back) = (!app.stats.by_day, 0));
        sheet.letter('e', t!("stats.before"), |app| app.stats.back += 1);
        if self.stats.back > 0 {
            sheet.letter('l', t!("stats.after"), |app| app.stats.back -= 1);
        }
        let next = (self.stats.by + 1) % BY.len();
        sheet.letter('b', t!(&format!("stats.{}", BY[next])), move |app| app.stats.by = next);
        if !self.project_id().is_empty() {
            sheet.letter('p', t!(if project.is_some() { "stats.allProjects" } else { "stats.ofProject" }), |app| app.stats.of_project = !app.stats.of_project);
        }
        let stats = match self.read::<Stats>(&path) {
            Ok(Some(stats)) => stats,
            Ok(None) => return Sheet { rows: vec![Row::one(t!("stats.loading"), FAINT).indent(2)], ..sheet },
            Err(why) => return Sheet { rows: lines(&t!("stats.failed", why = why), MINUS, columns), ..sheet },
        };
        // How it went before now stands below it all.
        let mut past = Vec::new();
        if !self.stats.by_day && self.stats.back == 0 {
            if project.is_none() {
                let agents: Vec<(Id, String)> = plan.agents.iter().filter(|agent| !agent.meters.is_empty()).map(|agent| (agent.adapter.clone(), agent.label.clone())).collect();
                past = self.plan_past(&agents, wide);
            }
            past.extend(self.activity_rows(project.as_deref(), wide));
        }
        let mut say = |text: String, style: Style| sheet.rows.extend(lines(&text, style, wide).into_iter().map(|row| row.indent(2)));
        // First the question one comes with: does it last.
        let is_now = !self.stats.by_day && self.stats.back == 0 && project.is_none();
        if is_now {
            for (index, (agent, meter)) in weeks.iter().enumerate() {
                if index > 0 {
                    say(String::new(), INK);
                }
                let label = clean::line(&agent.label);
                let is_over = meter.resets_at.is_some_and(|at| at as i64 <= self.now);
                if is_over {
                    say(t!("stats.neverSaid", agent = label), INK);
                    continue;
                }
                say(t!("stats.used", share = words::share(meter.share), agent = label.clone()), if meter.blocked { MINUS } else { INK.with(BOLD) });
                let resets = meter.resets_at.unwrap_or_default();
                let clock = |at: f64| words::clock_of(at as i64, self.now);
                let gone = meter.resets_at.filter(|_| !meter.blocked).map(|at| t!("stats.gone", gone = words::share(((1.0 - (at - self.now as f64) / (7 * words::DAY) as f64) * 100.0).round() / 100.0)));
                let lasts = stats.pace.iter().find(|pace| pace.adapter == agent.adapter).and_then(|pace| Some(match (pace.ends_at, pace.why.as_deref()) {
                    (Some(ends), _) => t!("stats.ends", ends = words::moment(ends as i64, self.now), before = words::duration((resets - ends) as i64)),
                    (_, Some("lasts")) => t!("stats.lasts", time = clock(resets)),
                    (_, Some("early")) => t!("stats.early", time = clock(resets)),
                    (_, Some("full")) => t!("stats.blocked", time = clock(resets)),
                    (_, Some("old")) => t!("stats.old", agent = label.clone(), time = clock(meter.at)),
                    (_, Some("no-end")) => t!("stats.noEnd", agent = label.clone()),
                    _ => return None,
                }));
                say([gone, lasts].into_iter().flatten().collect::<Vec<_>>().join(". "), SOFT);
                if let Some(about) = stats.meters.iter().find(|about| about.adapter == agent.adapter && about.said > 0.0 && words::share(about.said) != words::share(about.reckoned)) {
                    say(t!("stats.outside", said = words::share(about.said), agent = label), FAINT);
                }
            }
        }
        if stats.total.turns == 0.0 {
            say(t!("stats.none", when = words::upper_first(&when)), SOFT);
            sheet.rows.extend(past);
            return sheet;
        }
        if !is_now || weeks.is_empty() {
            let when = words::upper_first(&when);
            say(stats.total.share.map_or_else(|| t!("stats.usedTokens", when = when.clone(), tokens = words::thousands(stats.total.tokens())), |share| t!("stats.usedThen", when = when.clone(), share = part(share))), INK.with(BOLD));
        }
        if let Some(paid) = &stats.total.by_key {
            say(paid.price.map_or_else(|| t!("stats.paidUnknown", tokens = words::thousands(paid.tokens)), |price| t!("stats.paid", price = money(price), tokens = words::thousands(paid.tokens))), FIRE);
        }
        for sum in stats.agents.iter().filter(|sum| sum.by_key.is_some()) {
            // The bound of the person for what a key pays when the plan is used up; nothing until some of it is spent.
            if let Some(credits) = self.credits(&sum.adapter).filter(|credits| credits.spent > 0.0) {
                say(t!("stats.credits", spent = money(credits.spent), most = money(credits.bound.most)), SOFT);
            }
        }
        for sum in stats.agents.iter().filter(|sum| !is_now || !weeks.iter().any(|(agent, _)| agent.adapter == sum.adapter)).filter(|sum| sum.share.is_none() && sum.by_key.as_ref().is_none_or(|key| key.turns != sum.turns)) {
            say(t!("stats.noPlan", agent = self.known.label(&sum.adapter), tokens = words::thousands(sum.tokens()), time = words::duration(sum.time as i64)), FAINT);
        }
        let value = |sum: &Sum| sum.share.map_or_else(|| words::thousands(sum.tokens()), part);
        let whole = |sum: &Sum| sum.share.map_or_else(|| format!("{} {}", words::thousands(sum.tokens()), t!("stats.token")), part);
        if stats.helpers.turns > 0.0 { say(t!("stats.who", own = whole(&stats.own), helpers = whole(&stats.helpers)), SOFT) } else { say(t!("stats.whoOwn"), SOFT) }
        if stats.total.cold > 0.0 && let Some(share) = stats.total.lost.share {
            say(t!("stats.cold", known = words::number(stats.total.cold + stats.total.warm), count = words::number(stats.total.cold), share = part(share)), SOFT);
        }
        let weight = |sum: &Sum| if stats.total.share.is_some() { sum.share.unwrap_or(0.0) } else { sum.tokens() };
        // Day by day, each day of it that has begun.
        if !self.stats.by_day {
            sheet.rows.push(Row::default());
            sheet.rows.push(Row::one(t!("stats.days"), SOFT.with(BOLD)).indent(2));
            let most = stats.days.iter().map(weight).fold(0.0, f64::max).max(f64::MIN_POSITIVE);
            let room = wide.saturating_sub(34).min(48) as f64;
            for step in 0..7 {
                let at = from + step * words::DAY;
                if day_text(at) > day_text(self.now.min(to)) {
                    break;
                }
                let day = stats.days.iter().find(|sum| sum.day == day_text(at));
                let long = day.map_or(0.0, |day| weight(day) / most * room);
                let bar = "█".repeat(long as usize) + ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"][((long.fract()) * 8.0) as usize];
                sheet.rows.push(Row::new(vec![span(padded(&words::day_name(at), 10), SOFT), span(bar.clone(), Style::new(Paint::Series1)), span(if bar.is_empty() { String::new() } else { "  ".into() } + &day.map_or_else(|| t!("stats.notUsed"), value), if day.is_some() { INK } else { FAINT })]).indent(2));
            }
        }
        // And what used it, the most first.
        sheet.rows.push(Row::default());
        let by = BY[self.stats.by];
        let of = [&stats.chats, &stats.goals, &stats.projects, &stats.models][self.stats.by];
        sheet.rows.push(Row::one(t!("state.with", what = t!("stats.byWhat"), more = t!(&format!("stats.{by}"))), SOFT.with(BOLD)).indent(2));
        if of.is_empty() {
            sheet.rows.push(Row::one(t!("stats.noGoals"), SOFT).indent(2));
        }
        for sum in of.iter().take(40) {
            let name = [&sum.title, &sum.title, &sum.name, &sum.model][self.stats.by];
            let name = if name.is_empty() && by == "models" { t!("stats.noModel") } else { clean::line(name) };
            let facts = words::facts([Some(words::duration(sum.time as i64)), (sum.helpers > 0.0).then(|| t!("stats.withHelpers", count = sum.helpers as usize)), (sum.share.is_some()).then(|| words::thousands(sum.tokens())), sum.price.map(money)].into_iter().flatten());
            let says = value(sum);
            let facts = cut(&facts, wide / 2);
            let mut row = Row::new(vec![span(cut(&name, wide.saturating_sub(width(&facts) + 14)), INK), span(format!("  {facts}"), FAINT)]).end(vec![span(says, INK)]).indent(2);
            let (chat, goal) = (sum.chat_id.clone(), sum.goal_id.clone());
            if !chat.is_empty() {
                row = row.press(on(move |app| app.go_to_chat(&chat, None)));
            } else if !goal.is_empty() {
                row = row.press(on(move |app| app.open_goal(&goal)));
            }
            sheet.rows.push(row);
        }
        sheet.rows.extend(past);
        sheet
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_reads_what_the_core_says() {
        let mut seen = examples::Seen::default();
        for said in examples::all("stats") {
            let read = serde_json::to_value(serde_json::from_str::<Stats>(&said.to_string()).unwrap()).unwrap();
            for name in ["total", "own", "helpers", "days", "projects", "agents", "models", "chats", "goals"] {
                // One shape of ours for every sum of theirs.
                seen.compare(&read[name], &said[name], "sum");
            }
            for name in ["meters", "pace"] {
                seen.compare(&read[name], &said[name], name);
            }
        }
        seen.end();
    }

    #[test]
    fn little_is_not_nothing() {
        let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
        words::speak("en");
        assert_eq!([part(0.0), part(0.0001), part(0.42)], ["0%", "under 0.1%", "42%"]);
        assert_eq!([money(0.001), money(1.5)], ["< $0.01", "$1.50"]);
    }
}
