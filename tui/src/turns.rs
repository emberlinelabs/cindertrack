//! Makes turns of the rows of a chat, and says what folds behind the line of a finished one; by the rules of `web/chat/turns.ts`.

use crate::{look::made::TOOLS, shapes::*};
use std::{
    collections::{HashMap, HashSet},
    rc::Rc,
};

pub type Row = Rc<Item>;

/// Several acts in a row, with the thoughts and the answered permissions between them.
#[derive(Clone, Debug, Default)]
pub struct Run {
    pub items: Vec<Row>,
    /// What failed or was refused, and did not go well later.
    pub failed: Vec<Row>,
    pub now: Option<Row>,
}

#[derive(Clone, Debug)]
pub enum What {
    Row(Row),
    Run(Box<Run>),
    Helper { item: Row, inside: Vec<Part> },
}

#[derive(Clone, Debug)]
pub struct Part {
    pub id: Id,
    /// It stands behind the line of its finished turn.
    pub folds: bool,
    /// The agent said or thought it on the way to its answer, or to what it says now: it stands there in a quieter ink.
    pub on_way: bool,
    pub what: What,
}

/// The one line a finished turn folds its work behind.
#[derive(Clone, Debug)]
pub struct Fold {
    pub at: usize,
    pub how: HowEnded,
    pub took: i64,
    pub failed: Vec<Row>,
}

/// What became of one file in a turn.
#[derive(Clone, Debug, PartialEq)]
pub struct Changed {
    pub path: String,
    pub how: FileHow,
    /// `None`: one of its changes could not be counted.
    pub lines: Option<(f64, f64)>,
    pub diffs: Vec<String>,
}

#[derive(Debug)]
pub struct Turn {
    pub id: Id,
    pub row: Option<Row>,
    pub is_live: bool,
    pub parts: Vec<Part>,
    pub fold: Option<Fold>,
    pub files: Vec<Changed>,
    /// Running acts that wait for a permission.
    pub waits: HashSet<Id>,
    /// When nobody worked: a person was waited for, or the computer slept. `None`: it goes on.
    pub pauses: Vec<Pause>,
    pub items: Vec<Row>,
}
pub type Pause = (f64, Option<f64>);

impl Turn {
    pub fn body(&self) -> Option<&TurnBody> {
        match &self.row.as_ref()?.body {
            Body::Turn(body) => Some(body),
            _ => None,
        }
    }
}

/// Remembers the last ones: a turn in which nothing changed is the same again.
#[derive(Default)]
pub struct Turns {
    last: HashMap<Id, Rc<Turn>>,
    /// How they were made.
    shows_thoughts: bool,
    /// How many were made anew, for a test of what a word costs.
    pub built: usize,
}

impl Turns {
    pub fn read(&mut self, rows: &[Row], shows_thoughts: bool) -> Vec<Rc<Turn>> {
        if self.shows_thoughts != shows_thoughts {
            self.last.clear();
            self.shows_thoughts = shows_thoughts;
        }
        let mut built = 0;
        let turns: Vec<Rc<Turn>> = share(rows).into_iter().map(|mine| {
            let known = self.last.get(&mine.id).filter(|known| {
                let is_same_row = match (&known.row, &mine.row) {
                    (Some(a), Some(b)) => Rc::ptr_eq(a, b),
                    (None, None) => true,
                    _ => false,
                };
                is_same_row && known.items.len() == mine.items.len() && known.items.iter().zip(&mine.items).all(|(a, b)| Rc::ptr_eq(a, b))
            });
            known.cloned().unwrap_or_else(|| {
                built += 1;
                Rc::new(build(mine, shows_thoughts))
            })
        }).collect();
        self.built += built;
        self.last = turns.iter().map(|turn| (turn.id.clone(), turn.clone())).collect();
        turns
    }
}

struct Share {
    id: Id,
    row: Option<Row>,
    items: Vec<Row>,
}

fn begin(shares: &mut Vec<Share>, id: &str) -> usize {
    shares.push(Share { id: id.into(), row: None, items: vec![] });
    shares.len() - 1
}
/// Gives every row to its turn. A row of a helper goes where the helper is; one whose helper is not here goes nowhere.
fn share(rows: &[Row]) -> Vec<Share> {
    let mut shares: Vec<Share> = Vec::new();
    let mut by_turn: HashMap<&str, usize> = HashMap::new();
    let mut by_item: HashMap<&str, usize> = HashMap::new();
    let is_between = |share: &Share| share.row.is_none() && share.items.iter().all(|item| item.turn.is_none());
    for row in rows {
        if let Body::Turn(body) = &row.body {
            let at = by_turn.get(row.id.as_str()).copied().unwrap_or_else(|| {
                // The message that began it was written before it, and keeps its place.
                let last = shares.len().wrapping_sub(1);
                let is_answer = !body.woken && shares.last().is_some_and(|before| is_between(before) && before.items.iter().any(|item| is_persons(item)));
                if is_answer { last } else { begin(&mut shares, &row.id) }
            });
            shares[at].row = Some(row.clone());
            by_turn.insert(&row.id, at);
            continue;
        }
        let at = if let Some(parent) = &row.parent {
            by_item.get(parent.as_str()).copied()
        } else if let Some(turn) = &row.turn {
            Some(*by_turn.entry(turn).or_insert_with(|| begin(&mut shares, turn)))
        } else {
            // A question that comes when the turn is over is about that turn.
            match shares.last() {
                Some(before) if is_between(before) || matches!(row.body, Body::Ask(_)) => Some(shares.len() - 1),
                _ => Some(begin(&mut shares, &row.id)),
            }
        };
        let Some(at) = at else { continue };
        shares[at].items.push(row.clone());
        by_item.insert(&row.id, at);
    }
    shares
}

pub fn act_of(item: &Item) -> Option<&ActBody> {
    match &item.body {
        Body::Act(act) => Some(act),
        _ => None,
    }
}
fn ask_of(item: &Item) -> Option<&AskBody> {
    match &item.body {
        Body::Ask(ask) => Some(ask),
        _ => None,
    }
}
pub fn is_persons(item: &Item) -> bool {
    matches!(&item.body, Body::Words(words) if words.who == Who::Person)
}
fn agents_text(item: &Item) -> Option<&str> {
    match &item.body {
        Body::Words(words) if words.who == Who::Agent => Some(&words.text),
        _ => None,
    }
}
fn is_steps(item: &Item) -> bool {
    act_of(item).is_some_and(|act| act.act.kind == ActKind::Plan)
}
fn is_helper(item: &Item) -> bool {
    act_of(item).is_some_and(|act| act.act.kind == ActKind::Helper)
}
/// How long the words in double quotes are that stand first here. None: they are not closed, or a "$" or "`" in them may run something.
fn quoted(text: &str) -> Option<usize> {
    let mut signs = text.char_indices().skip(1);
    while let Some((at, sign)) = signs.next() {
        match sign {
            '"' => return Some(at + 1),
            '$' | '`' => return None,
            '\\' => { signs.next()?; }
            _ => {}
        }
    }
    None
}
/// Nothing else is carried out along with it, as in `web/chat/own-tools.ts`. What stands in quotes is words, and "2>&1" only says where to print.
fn is_alone(command: &str) -> bool {
    let mut rest = command.trim();
    while let Some(sign) = rest.chars().next() {
        let words = match sign {
            '\'' => rest[1..].find('\'').map(|end| end + 2),
            '"' => quoted(rest),
            _ => ["\\\n", "2>&1"].into_iter().find(|one| rest.starts_with(one)).map(str::len),
        };
        if words.is_none() && (";&|<>\n`".contains(sign) || rest.starts_with("$(")) {
            return false;
        }
        rest = &rest[words.unwrap_or(sign.len_utf8())..];
    }
    true
}
/// Which of the app's own tools an act is: agents put our name before that of the tool, each in its way, or call it as a command.
pub fn own_tool_of(kind: ActKind, text: &str) -> Option<&'static str> {
    match kind {
        ActKind::Run => {
            let mut words = text.trim_start().strip_prefix("cindertrack ").filter(|_| is_alone(text))?.split(|sign: char| !sign.is_ascii_lowercase());
            let name = format!("{}_{}", words.next()?, words.next()?);
            TOOLS.into_iter().find(|one| *one == name)
        }
        ActKind::Other => TOOLS.into_iter().find(|one| text.strip_suffix(one).is_some_and(|before| before.is_empty() || before.trim_end_matches(|sign: char| !sign.is_ascii_alphanumeric()).ends_with("cindertrack"))),
        _ => None,
    }
}
fn is_tool(item: &Item, name: &str) -> bool {
    act_of(item).is_some_and(|act| act.act.kind == ActKind::Other && own_tool_of(ActKind::Other, &act.act.name) == Some(name))
}
/// An agent opened a goal here: the line of that goal stands in its place, and does not fold.
pub fn is_goal(item: &Item) -> bool {
    is_tool(item, "goal_open") && act_of(item).is_some_and(|act| act.state == ActState::Ok)
}
fn is_id(text: &str) -> bool {
    text.len() == 12 && text.bytes().all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
}
/// The id behind `"surface": "`, also where the quotes are themselves quoted.
fn surface_in(text: &str) -> Option<Id> {
    text.match_indices("\"surface").find_map(|(at, word)| {
        let rest = text[at + word.len()..].trim_start_matches('\\').strip_prefix('"')?.trim_start().strip_prefix(':')?.trim_start().trim_start_matches('\\').strip_prefix('"')?;
        rest.get(..12).filter(|id| is_id(id)).map(Into::into)
    })
}
/// The screen an agent made or changed with this act: a line of its own, which does not fold.
pub fn surface_of(item: &Item) -> Option<Id> {
    let act = act_of(item).filter(|act| act.state != ActState::Running)?;
    let is_command = act.act.kind == ActKind::Run && ["cindertrack surface put", "cindertrack surface data"].iter().any(|one| act.act.command.contains(one));
    if !is_tool(item, "surface_put") && !is_tool(item, "surface_data") && !is_command {
        return None;
    }
    let answered = act.output.as_ref().and_then(|output| surface_in(output.text.as_deref()?));
    answered.or_else(|| (act.state == ActState::Ok && !is_command).then(|| surface_in(&act.act.input.to_string())).flatten())
}
/// The helper an agent began with this act: a chat of its own, with a line in this place.
pub fn helper_of(item: &Item) -> Option<Id> {
    let act = act_of(item).filter(|act| act.state == ActState::Ok)?;
    let is_start = (is_tool(item, "helper_start") && act.act.input.get("to").is_none_or(|to| to.is_null())) || (act.act.kind == ActKind::Run && act.act.command.contains("cindertrack helper start") && !act.act.command.contains("--to"));
    if !is_start {
        return None;
    }
    // `"Name" (abcdefghijkl)`
    let text = act.output.as_ref()?.text.as_deref()?.strip_prefix('"')?;
    let rest = text.split_once("\" (")?.1;
    rest.get(..12).filter(|id| is_id(id) && rest[12..].starts_with(')')).map(Into::into)
}
/// One the person said something with is no mere record of the work: their words stay in sight, as with a question.
fn is_permission(item: &Item) -> bool {
    ask_of(item).is_some_and(|ask| ask.ask.kind == AskKind::Permission && ask.answer.as_ref().and_then(|answer| answer.note.as_deref()).is_none_or(str::is_empty))
}
/// It stands for itself and is never one of several acts in a line.
fn is_own_line(item: &Item) -> bool {
    is_steps(item) || is_helper(item) || is_goal(item) || surface_of(item).is_some() || helper_of(item).is_some()
}
fn is_work(item: &Item) -> bool {
    act_of(item).is_some() && !is_own_line(item)
}
pub fn is_open_ask(item: &Item) -> bool {
    ask_of(item).is_some_and(|ask| ask.state == AskState::Open)
}

fn build(Share { id, row, items }: Share, shows_thoughts: bool) -> Turn {
    let mut children: HashMap<Option<&str>, Vec<Row>> = HashMap::new();
    for item in &items {
        children.entry(item.parent.as_deref()).or_default().push(item.clone());
    }
    let own = seen(children.get(&None).map_or(&[], Vec::as_slice), shows_thoughts);
    let body = row.as_ref().and_then(|row| if let Body::Turn(body) = &row.body { Some(body) } else { None });
    let is_live = body.is_some_and(|body| body.how == HowEnded::Running);
    // What a question is about has to be in sight while it waits.
    let can_fold = body.is_some() && !is_live && !items.iter().any(|item| is_open_ask(item));
    // Only what was done goes behind the line of a finished turn; all that was said stays in sight.
    let goes = |item: &&Row| if is_work(item) { act_of(item).is_some_and(|act| act.state != ActState::Running) } else { is_permission(item) };
    let folding = if can_fold { own.iter().filter(goes).map(|item| item.first).collect() } else { HashSet::new() };
    let leads = if is_live { last_said(&own) } else { answers_in(&own) };
    let parts = parts_of(&own, &folding, &leads, &children, shows_thoughts);
    let files = files_of(items.iter().filter_map(|item| act_of(item)).filter(|act| act.state == ActState::Ok && act.act.kind == ActKind::Change).flat_map(|act| &act.act.files));
    let at = parts.iter().position(|part| part.folds);
    let pauses = pauses_of(body, &items);
    let fold = body.zip(at).map(|(body, at)| Fold { at, how: body.how, took: took(row.as_ref().unwrap(), body, &items, &pauses), failed: still_failed(&own) });
    let waits = waiting_in(&items);
    Turn { id, is_live, parts, fold, files, waits, pauses, row, items }
}

/// What there is to draw: no empty words, no hidden thoughts, and one list of steps in its first place with its last state.
fn seen(items: &[Row], shows_thoughts: bool) -> Vec<Row> {
    let mut screens = HashSet::new();
    let first_plan = items.iter().find(|item| is_steps(item)).map(|item| item.first);
    items.iter().filter_map(|item| {
        if let Some(screen) = surface_of(item).or_else(|| helper_of(item)) {
            return screens.insert(screen).then(|| item.clone());
        }
        let is_seen = match &item.body {
            Body::Thought(thought) => shows_thoughts && !thought.text.trim().is_empty(),
            Body::Words(words) => !words.text.trim().is_empty() || !words.files.is_empty(),
            _ if is_steps(item) => return (Some(item.first) == first_plan).then(|| items.iter().rfind(|item| is_steps(item)).unwrap().clone()),
            _ => true,
        };
        is_seen.then(|| item.clone())
    }).collect()
}

fn is_said(item: &Item) -> bool {
    matches!(item.body, Body::Thought(_)) || agents_text(item).is_some()
}
/// While an agent works only the last it said is news.
fn last_said(items: &[Row]) -> HashSet<u64> {
    items.iter().rfind(|item| is_said(item)).map(|item| item.first).into_iter().collect()
}
/// What of a finished turn is its answer. A person comes for what was said to them, and looks up when the turn comes to them: at a question, at a message
/// of their own, at a helper, a goal or a screen, and at the end. Of what was said up to each of these moments all counts that nothing later equals in length.
fn answers_in(own: &[Row]) -> HashSet<u64> {
    let mut stays: HashSet<u64> = HashSet::new();
    let mut longest = 0;
    let mut passage: Vec<&Row> = Vec::new();
    let mut weigh = |passage: &mut Vec<&Row>, longest: &mut usize| {
        let length = passage.iter().map(|item| lines_in(agents_text(item).unwrap_or_default())).sum();
        if length > *longest {
            stays.extend(passage.iter().map(|item| item.first));
            *longest = length;
        }
        passage.clear();
    };
    for item in own.iter().rev() {
        // Words with nothing done between them are one passage.
        if agents_text(item).is_some() {
            passage.push(item);
        } else if !matches!(item.body, Body::Thought(_)) {
            weigh(&mut passage, &mut longest);
        }
        let is_choice = ask_of(item).is_some() && !is_permission(item);
        if is_choice || is_persons(item) || is_helper(item) || is_goal(item) || surface_of(item).is_some() || helper_of(item).is_some() {
            longest = 0;
        }
    }
    weigh(&mut passage, &mut longest);
    stays
}
/// Lines as one reads them, 68 letters wide: a list or a table counts by its rows, and two short remarks are the same.
fn lines_in(text: &str) -> usize {
    text.split('\n').map(|line| line.trim().chars().count().div_ceil(68)).sum::<usize>().max(1)
}

/// `leads`: what the agent said that is no mere remark on its way.
fn parts_of(items: &[Row], folding: &HashSet<u64>, leads: &HashSet<u64>, children: &HashMap<Option<&str>, Vec<Row>>, shows_thoughts: bool) -> Vec<Part> {
    let mut parts = Vec::new();
    let mut group: Vec<Row> = Vec::new();
    let flush = |group: &mut Vec<Row>, parts: &mut Vec<Part>| {
        let Some(folds) = group.first().map(|item| folding.contains(&item.first)) else { return };
        match group.iter().find(|item| is_work(item)) {
            Some(first) if group.len() > 1 => parts.push(Part { id: format!("run:{}", first.id), folds, on_way: false, what: What::Run(Box::new(sum_up(std::mem::take(group)))) }),
            _ => parts.extend(group.drain(..).map(|item| Part { id: item.id.clone(), folds, on_way: false, what: What::Row(item) })),
        }
    };
    for item in items {
        if is_helper(item) {
            flush(&mut group, &mut parts);
            let inside = seen(children.get(&Some(item.id.as_str())).map_or(&[], Vec::as_slice), shows_thoughts);
            parts.push(Part { id: item.id.clone(), folds: false, on_way: false, what: What::Helper { item: item.clone(), inside: parts_of(&inside, &HashSet::new(), &last_said(&inside), children, shows_thoughts) } });
            continue;
        }
        let folds = folding.contains(&item.first);
        let is_grouped = is_work(item) || (is_permission(item) && !is_open_ask(item));
        if !is_grouped || group.first().is_some_and(|first| folding.contains(&first.first) != folds) {
            flush(&mut group, &mut parts);
        }
        if is_grouped {
            group.push(item.clone());
        } else {
            let id = if is_steps(item) { format!("steps:{}", item.parent.as_ref().or(item.turn.as_ref()).map_or("", String::as_str)) } else { item.id.clone() };
            parts.push(Part { id, folds, on_way: is_said(item) && !leads.contains(&item.first), what: What::Row(item.clone()) });
        }
    }
    flush(&mut group, &mut parts);
    parts
}

pub fn sum_up(items: Vec<Row>) -> Run {
    let now = items.iter().filter(|item| is_work(item)).rfind(|row| act_of(row).unwrap().state == ActState::Running).cloned();
    Run { failed: still_failed(&items), now, items }
}

/// What an act is about: the same thing again is the same text.
pub fn subject_of(act: &Act) -> String {
    match act.kind {
        ActKind::Run => format!("run {} {}", act.command, act.folder.as_deref().unwrap_or_default()),
        ActKind::Read => format!("read {}", act.path),
        ActKind::Change => {
            let mut paths: Vec<_> = act.files.iter().map(|file| file.path.as_str()).collect();
            paths.sort_unstable();
            format!("change {}", paths.join("\n"))
        }
        _ => format!("{} {} {} {} {} {}", act.kind.name(), act.query, act.address, act.title, act.name, act.input),
    }
}
fn covers(later: &Act, act: &Act) -> bool {
    if later.kind == ActKind::Change && act.kind == ActKind::Change {
        return act.files.iter().all(|file| later.files.iter().any(|other| other.path == file.path));
    }
    subject_of(later) == subject_of(act)
}

fn still_failed(own: &[Row]) -> Vec<Row> {
    let acts: Vec<&Row> = own.iter().filter(|item| is_work(item)).collect();
    let mut failed: Vec<(String, Row)> = Vec::new();
    for (index, row) in acts.iter().enumerate() {
        let act = act_of(row).unwrap();
        if !matches!(act.state, ActState::Failed | ActState::Refused) {
            continue;
        }
        // Finding nothing is an answer.
        let found_nothing = |output: &Output| output.exit_code == Some(1) && output.text.as_deref().unwrap_or_default().trim().is_empty();
        if act.act.kind == ActKind::Search && act.state == ActState::Failed && act.output.as_ref().is_some_and(found_nothing) {
            continue;
        }
        let went_well = |later: &&Row| act_of(later).is_some_and(|later| later.state == ActState::Ok && covers(&later.act, &act.act));
        if !acts[index + 1..].iter().any(went_well) {
            let subject = subject_of(&act.act);
            failed.retain(|(one, _)| *one != subject);
            failed.push((subject, (*row).clone()));
        }
    }
    failed.into_iter().map(|(_, row)| row).collect()
}

/// The end of a lost turn is when somebody noticed, which may be the next morning: it lasted until its last sign of life.
fn took(row: &Item, body: &TurnBody, items: &[Row], pauses: &[Pause]) -> i64 {
    let sign = |item: &Row| act_of(item).filter(|act| act.state != ActState::Lost).and_then(|act| act.ended_at).unwrap_or(item.at);
    let end = match body.ended_at {
        Some(end) if body.how != HowEnded::Lost => end,
        _ => items.iter().filter(|item| !is_persons(item) && !matches!(item.body, Body::Said(_))).map(sign).fold(row.at, f64::max),
    };
    worked_in(row.at, end, pauses)
}
/// An old question does not say when it was answered; then nothing is taken off for it.
fn pauses_of(body: Option<&TurnBody>, items: &[Row]) -> Vec<Pause> {
    let asked = items.iter().filter_map(|item| ask_of(item).map(|ask| (item.at, if ask.state == AskState::Open { None } else { Some(ask.answered_at.unwrap_or(item.at)) })));
    asked.chain(body.into_iter().flat_map(|body| body.slept.iter().map(|one| (one.from, Some(one.to))))).collect()
}
/// How long was worked in this time (`protocol/worked.ts`). Two pauses at once count once.
pub fn worked_in(from: f64, to: f64, pauses: &[Pause]) -> i64 {
    let mut pauses = pauses.to_vec();
    pauses.sort_by(|a, b| a.0.total_cmp(&b.0));
    let (mut sum, mut until) = (0.0, from);
    for (begin, end) in pauses {
        let (begin, end) = (begin.max(until), end.unwrap_or(to).min(to));
        if end > begin {
            sum += end - begin;
            until = end;
        }
    }
    (to - from - sum) as i64
}
/// Since when it would have gone on without its pauses, those that are over: for a clock that shows how long is worked by now.
pub fn moved_on(from: f64, pauses: &[Pause]) -> f64 {
    let over: Vec<Pause> = pauses.iter().copied().filter(|(_, to)| to.is_some()).collect();
    let far = over.iter().filter_map(|(_, to)| *to).fold(from, f64::max);
    far - worked_in(from, far, &over) as f64
}

fn waiting_in(items: &[Row]) -> HashSet<Id> {
    let mut waits = HashSet::new();
    for item in items.iter().filter(|item| is_open_ask(item) && is_permission(item)) {
        let ask = ask_of(item).unwrap();
        if let Some(act) = &ask.act_id {
            waits.insert(act.clone());
            continue;
        }
        let running: Vec<&Row> = items.iter().filter(|one| one.parent == item.parent && act_of(one).is_some_and(|act| act.state == ActState::Running && act.act.kind == ask.ask.act.kind)).collect();
        let mine = running.iter().find(|one| covers(&act_of(one).unwrap().act, &ask.ask.act)).or_else(|| running.first().filter(|_| running.len() == 1));
        waits.extend(mine.map(|one| one.id.clone()));
    }
    waits
}

/// Each file once, with what all changes together came to. One that was made and deleted again is not there.
pub fn files_of<'a>(changes: impl Iterator<Item = &'a FileChange>) -> Vec<Changed> {
    let mut files: Vec<Changed> = Vec::new();
    for change in changes {
        let source = change.from.as_ref().filter(|_| change.how == FileHow::Move).unwrap_or(&change.path);
        let known = files.iter().position(|file| file.path == *source).map(|at| files.remove(at));
        if change.how == FileHow::Delete && known.as_ref().is_some_and(|known| known.how == FileHow::New) {
            continue;
        }
        let how = match known.as_ref().map(|known| known.how) {
            None => change.how,
            Some(FileHow::New) => FileHow::New,
            Some(_) if change.how == FileHow::Delete => FileHow::Delete,
            Some(FileHow::Delete) => FileHow::Edit,
            Some(_) if change.how == FileHow::Move => FileHow::Move,
            Some(before) => before,
        };
        let before = known.as_ref().map_or(Some((0.0, 0.0)), |known| known.lines);
        let lines = before.zip(change.added.zip(change.removed)).map(|((a, b), (c, d))| (a + c, b + d));
        let mut diffs = known.map(|known| known.diffs).unwrap_or_default();
        diffs.extend(change.diff.clone());
        files.push(Changed { path: change.path.clone(), how, lines, diffs });
    }
    files
}
/// `None` when a file could not be counted: then no total is said.
pub fn lines_of(files: &[Changed]) -> Option<(f64, f64)> {
    files.iter().try_fold((0.0, 0.0), |(added, removed), file| file.lines.map(|(a, b)| (added + a, removed + b)))
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use crate::store::tests::words;

    #[test]
    fn what_was_waited_for_is_not_worked() {
        let pauses = [(20.0, Some(40.0)), (30.0, Some(50.0)), (90.0, None)];
        assert_eq!(worked_in(0.0, 100.0, &pauses), 60);
        assert_eq!(moved_on(0.0, &pauses), 30.0);
        assert_eq!(worked_in(45.0, 60.0, &pauses), 10);
    }
    #[test]
    fn our_own_tools_are_known_however_they_are_called() {
        let of = |text| own_tool_of(ActKind::Other, text);
        assert_eq!([of("mcp__cindertrack__goal_open"), of("cindertrack.schedule"), of("helper_wait"), of("their_goal_open"), of("mcp__other__schedule")], [Some("goal_open"), Some("schedule"), Some("helper_wait"), None, None]);
        assert_eq!([own_tool_of(ActKind::Run, "cindertrack page open x"), own_tool_of(ActKind::Run, "cindertrack status")], [Some("page_open"), None]);
    }
    #[test]
    fn a_command_is_ours_only_when_nothing_else_runs_along_with_it() {
        let all: serde_json::Value = serde_json::from_str(include_str!("../../protocol/tests/seen-alike.json")).unwrap();
        for one in all["commands"].as_array().unwrap() {
            assert_eq!(own_tool_of(ActKind::Run, one[0].as_str().unwrap()), one[1].as_str(), "{}", one[0]);
        }
    }

    fn turn(first: u64, how: HowEnded) -> Item {
        Item { id: "t".into(), first, last: first, at: first as f64 * 1000.0, turn: None, parent: None, body: Body::Turn(TurnBody { how, ended_at: (how != HowEnded::Running).then_some(90_000.0), ..Default::default() }) }
    }
    pub fn act(first: u64, act: Act, state: ActState) -> Item {
        Item { id: format!("i{first}"), first, last: first, at: first as f64 * 1000.0, turn: Some("t".into()), parent: None, body: Body::Act(Box::new(ActBody { act, state, output: None, ended_at: Some(first as f64 * 1000.0 + 500.0) })) }
    }
    pub fn run(command: &str) -> Act {
        Act { kind: ActKind::Run, command: command.into(), ..Default::default() }
    }
    fn read(items: Vec<Item>) -> Vec<Rc<Turn>> {
        Turns::default().read(&items.into_iter().map(Rc::new).collect::<Vec<_>>(), true)
    }
    fn ids(turn: &Turn) -> Vec<(&str, bool)> {
        turn.parts.iter().map(|part| (part.id.as_str(), part.folds)).collect()
    }

    #[test]
    fn a_finished_turn_folds_its_work_and_shows_what_was_said_at_its_end() {
        let turns = read(vec![
            words(1, Who::Person, "Do it", None), turn(2, HowEnded::Done), words(3, Who::Agent, "I look first", Some("t")), act(4, run("npm test"), ActState::Failed), act(5, run("npm test"), ActState::Ok), act(6, run("lint"), ActState::Failed),
            words(7, Who::Agent, "Done", Some("t")),
        ]);
        assert_eq!(turns.len(), 1, "the message belongs to its turn");
        assert_eq!(ids(&turns[0]), [("i1", false), ("i3", false), ("run:i4", true), ("i7", false)]);
        assert_eq!(on_way(&turns[0]), ["i3"], "a remark on the way to the answer");
        let fold = turns[0].fold.as_ref().unwrap();
        assert_eq!((fold.at, fold.took, fold.failed.len()), (2, 88_000, 1), "what went well later is no failure");
    }
    fn on_way(turn: &Turn) -> Vec<&str> {
        turn.parts.iter().filter(|part| part.on_way).map(|part| part.id.as_str()).collect()
    }
    #[test]
    fn a_thought_stands_between_the_acts_and_folds_with_none_of_them() {
        let thought = |first| Item { body: Body::Thought(ThoughtBody { text: "Hm".into() }), ..act(first, run(""), ActState::Ok) };
        let rows = |how| vec![turn(2, how), thought(3), act(4, run("ls"), ActState::Ok), act(5, run("pwd"), ActState::Ok), thought(6)];
        let done = read(rows(HowEnded::Done));
        assert_eq!(ids(&done[0]), [("i3", false), ("run:i4", true), ("i6", false)]);
        assert_eq!(on_way(&done[0]), ["i3", "i6"]);
        assert_eq!(on_way(&read(rows(HowEnded::Running))[0]), ["i3"], "the last is what goes on now");
    }

    #[test]
    fn nothing_folds_while_it_works_or_asks() {
        let ask = Item { body: Body::Ask(Box::new(AskBody { state: AskState::Open, ask: Ask { kind: AskKind::Permission, act: run("rm"), ..Default::default() }, ..Default::default() })), ..act(5, run(""), ActState::Ok) };
        let turns = read(vec![turn(2, HowEnded::Running), act(3, run("ls"), ActState::Ok), act(4, run("rm"), ActState::Running), ask]);
        assert!(turns[0].is_live && turns[0].fold.is_none());
        assert!(turns[0].waits.contains("i4"));
        assert_eq!(ids(&turns[0]), [("run:i3", false), ("i5", false)]);
    }

    #[test]
    fn only_the_turn_that_changed_is_made_anew() {
        let mut turns = Turns::default();
        let mut rows: Vec<Row> = (0..200).flat_map(|n| {
            let id = format!("t{n}");
            [Item { id: id.clone(), first: n * 3 + 1, ..turn(1, HowEnded::Done) }, words(n * 3 + 2, Who::Agent, "a", Some(&id)), words(n * 3 + 3, Who::Agent, "b", Some(&id))]
        }).map(Rc::new).collect();
        turns.read(&rows, true);
        assert_eq!(turns.built, 200);
        *rows.last_mut().unwrap() = Rc::new(words(600, Who::Agent, "bc", Some("t199")));
        turns.read(&rows, true);
        assert_eq!(turns.built, 201);
        // Whether thoughts are shown is no change of any row, and changes them all.
        turns.read(&rows, false);
        assert_eq!(turns.built, 401);
    }

    #[test]
    fn files_are_counted_once() {
        let change = |path: &str, how, added: f64| FileChange { path: path.into(), how, added: Some(added), removed: Some(1.0), ..Default::default() };
        let all = [change("a", FileHow::Edit, 2.0), change("b", FileHow::New, 5.0), change("a", FileHow::Edit, 3.0), change("b", FileHow::Delete, 0.0)];
        let files = files_of(all.iter());
        assert_eq!((files.len(), files[0].lines), (1, Some((5.0, 2.0))));
    }

    #[test]
    fn goals_helpers_and_screens_have_lines_of_their_own() {
        let tool = |name: &str, output: &str| {
            let mut item = act(3, Act { kind: ActKind::Other, name: format!("mcp__cindertrack__{name}"), input: serde_json::json!({ "title": "x" }), ..Default::default() }, ActState::Ok);
            let Body::Act(body) = &mut item.body else { panic!() };
            body.output = Some(Output { text: Some(output.into()), ..Default::default() });
            item
        };
        assert!(is_goal(&tool("goal_open", "")));
        assert_eq!(surface_of(&tool("surface_put", r#"{"surface": "abc123abc123"}"#)).as_deref(), Some("abc123abc123"));
        assert_eq!(helper_of(&tool("helper_start", "\"Reader\" (abcdefghijkl) works")).as_deref(), Some("abcdefghijkl"));
        assert_eq!(helper_of(&tool("helper_start", "No")), None);
    }
}
