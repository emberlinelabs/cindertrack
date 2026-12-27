//! What was used before now: the weeks and months of a plan, the windows of a few hours, and on which days agents worked.

use super::{App, stats::day_text};
use crate::{
    clean,
    door::quoted,
    look::{BOLD, FAINT, INK, Paint, SOFT, Style},
    shapes::*,
    t,
    text::{Row, padded, span},
    words,
};
use serde::Deserialize;

#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default, rename_all = "camelCase")]
struct SetBack {
    at: f64,
    from: f64,
    to: f64,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default, rename_all = "camelCase")]
struct Period {
    from: f64,
    to: f64,
    share: f64,
    set_back: Vec<SetBack>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
struct Past {
    span: String,
    only: Option<String>,
    periods: Vec<Period>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
struct Window {
    share: f64,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
struct Windows {
    only: Option<String>,
    last: Vec<Window>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
pub struct PlanPast {
    meters: Vec<Past>,
    windows: Vec<Windows>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
struct Worked {
    day: String,
    time: f64,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(default)]
pub struct Activity {
    days: Vec<Worked>,
}

/// So many periods are shown, and so many windows where there is room.
const PERIODS: usize = 8;
const WEEKS: usize = 12;

/// Days in a row on which an agent worked: up to now, and the most there were. A day that has only begun breaks nothing.
fn streak_of(levels: &[usize]) -> (usize, usize) {
    let (mut run, mut longest) = (0, 0);
    for level in levels {
        run = if *level > 0 { run + 1 } else { 0 };
        longest = longest.max(run);
    }
    let so_far = levels.strip_suffix(&[0]).unwrap_or(levels);
    (so_far.iter().rev().take_while(|level| **level > 0).count(), longest)
}
fn head(text: String) -> Row {
    Row::one(text, SOFT.with(BOLD)).indent(2)
}

impl App {
    /// The past periods of the plans of these agents. What is not here yet is left out: the page stands without it.
    pub fn plan_past(&mut self, agents: &[(Id, String)], wide: usize) -> Vec<Row> {
        let mut rows = Vec::new();
        for (adapter, label) in agents {
            let Ok(Some(past)) = self.read::<PlanPast>(&format!("/api/stats/plan?adapter={}", quoted(adapter))) else { continue };
            for meter in past.meters.iter().filter(|meter| meter.periods.len() > 1) {
                rows.push(Row::default());
                let name = if meter.span == "month" { t!("stats.plan.monthName") } else { t!("stats.plan.weekName") };
                rows.push(head(t!("state.with", what = clean::line(label), more = words::facts([Some(name), meter.only.as_deref().map(clean::line)].into_iter().flatten()))));
                let room = wide.saturating_sub(48).clamp(8, 40);
                for one in meter.periods.iter().take(PERIODS) {
                    let mut spans = vec![span(format!("{} – {}  ", day_text(one.from as i64), day_text(one.to as i64)), SOFT)];
                    spans.extend(super::surfaces::bar(one.share, room));
                    spans.push(span(format!("  {}", words::share(one.share)), INK));
                    if one.to > self.now as f64 {
                        spans.push(span(format!("  {}", t!("stats.plan.running")), FAINT));
                    }
                    rows.push(Row::new(spans).indent(2));
                    for back in &one.set_back {
                        let says = t!("stats.plan.setBack", time = words::moment(back.at as i64, self.now), from = words::share(back.from), to = words::share(back.to));
                        rows.extend(crate::text::lines(&says, FAINT, wide.saturating_sub(4)).into_iter().map(|row| row.indent(4)));
                    }
                }
            }
            for windows in past.windows.iter().filter(|windows| windows.last.len() > 1) {
                let last = &windows.last[windows.last.len().saturating_sub(wide.saturating_sub(4).min(60))..];
                let most = last.iter().map(|one| one.share).fold(0.0, f64::max);
                rows.push(Row::default());
                rows.push(head(t!("state.with", what = clean::line(label), more = words::facts([Some(t!("stats.plan.windows")), windows.only.as_deref().map(clean::line)].into_iter().flatten()))));
                let bars: String = last.iter().map(|one| ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'][(one.share.clamp(0.0, 1.0) * 7.0).round() as usize]).collect();
                rows.push(Row::one(bars, Style::new(Paint::Series1)).indent(2));
                rows.extend(crate::text::lines(&t!("stats.plan.windowsAbout", number = last.len(), share = words::share(most)), FAINT, wide).into_iter().map(|row| row.indent(2)));
            }
        }
        rows
    }

    /// The last twelve weeks, a sign for each day that is fuller the longer agents worked on it. Every line is one day of the week, the last one that of today.
    pub fn activity_rows(&mut self, project: Option<&str>, wide: usize) -> Vec<Row> {
        let path = format!("/api/stats/activity{}", project.map(|id| format!("?project={}", quoted(id))).unwrap_or_default());
        let Ok(Some(found)) = self.read::<Activity>(&path) else { return vec![] };
        let Some(busiest) = found.days.iter().max_by(|a, b| a.time.total_cmp(&b.time)) else { return vec![] };
        let count = WEEKS * 7;
        let noon = super::at_hour(self.now, 0, 12);
        let at = |index: usize| noon - (count - 1 - index) as i64 * words::DAY;
        let levels: Vec<usize> = (0..count).map(|index| {
            let day = day_text(at(index));
            let time = found.days.iter().find(|one| one.day == day).map_or(0.0, |one| one.time);
            if time > 0.0 { ((time / busiest.time * 4.0).ceil() as usize).clamp(1, 4) } else { 0 }
        }).collect();
        const SIGNS: [&str; 5] = ["· ", "░░", "▒▒", "▓▓", "██"];
        let style = |level: usize| Style::new(if level == 0 { Paint::Line } else { Paint::Series1 });
        let mut rows = vec![Row::default(), Row::new(vec![span(t!("stats.activity.name"), SOFT.with(BOLD)), span(format!("  {}", t!("stats.activity.why", count = count)), FAINT)]).indent(2)];
        for day in 0..7 {
            let mut spans = vec![span(padded(&words::weekday(at(day)), 10), SOFT)];
            spans.extend((0..WEEKS).flat_map(|week| { let level = levels[week * 7 + day]; [span(SIGNS[level], style(level)), span(" ", INK)] }));
            rows.push(Row::new(spans).indent(2));
        }
        let mut key = vec![span(padded("", 10), INK), span(format!("{} ", t!("stats.activity.less")), FAINT)];
        key.extend((0..5).flat_map(|level| [span(SIGNS[level], style(level)), span(" ", INK)]));
        key.push(span(t!("stats.activity.more"), FAINT));
        rows.push(Row::new(key).indent(2));
        let active = levels.iter().filter(|level| **level > 0).count();
        let (streak, longest) = streak_of(&levels);
        let days = |count: usize| words::duration(count as i64 * words::DAY);
        let on = (0..count).find(|index| day_text(at(*index)) == busiest.day).map_or_else(|| busiest.day.clone(), |index| words::day_name(at(index)));
        for (name, says, more) in [
            (t!("stats.activity.days"), active.to_string(), t!("stats.activity.ofDays", share = words::share((active as f64 / count as f64 * 100.0).round() / 100.0), count = count)),
            (t!("stats.activity.streak"), days(streak), t!("stats.activity.longest", time = days(longest))),
            (t!("stats.activity.busiest"), on, words::duration(busiest.time as i64)),
        ] {
            rows.extend(super::talk::hung(vec![span(format!("{name}  "), SOFT)], &words::facts([says, more]), INK, wide).into_iter().map(|row| row.indent(2)));
        }
        rows
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_reads_what_the_core_says_of_the_past() {
        examples::read::<PlanPast>("planHistory");
        examples::read::<Activity>("activity");
    }
    #[test]
    fn a_day_that_has_only_begun_breaks_no_streak() {
        assert_eq!(streak_of(&[1, 1, 1, 0, 2, 4, 0]), (2, 3));
        assert_eq!(streak_of(&[1, 0, 0]), (0, 1));
        assert_eq!(streak_of(&[0, 3]), (1, 1));
    }
}
