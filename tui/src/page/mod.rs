//! The window: what it knows, what stands in it, and what a key or a press does.

mod acts;
mod ask;
mod beside;
mod branch;
mod changes;
mod chat_more;
mod draw_new;
mod field;
mod files;
mod form;
mod goals;
mod known;
mod lacks;
mod laid;
pub mod list;
mod menu;
mod panel;
mod schedules;
mod servers;
mod settings;
mod shells;
mod stats;
mod stats_past;
mod surfaces;
mod takeout;
#[cfg(test)]
mod tests;
mod trust;
mod talk;
pub mod wish;
mod write;

use crate::{
    clean,
    door::{self, Door, Refused, Waits},
    keys::{Code, Hand, Input, Key},
    look::{FAINT, FIRE, INK, Look, MINUS, Paint, SOFT, STRONG, Style},
    screen::{Canvas, Rect, width},
    shapes::*,
    store::{Store, Told},
    t, tty,
    text::{Span, cut, draw, span, wide},
    words,
};
use panel::Open;
use serde::de::DeserializeOwned;
use serde_json::{Value as Json, json};
use std::{
    collections::{HashMap, HashSet},
    fmt,
    rc::Rc,
    sync::mpsc::Sender,
    thread,
};

/// What a press does. A thing that can be pressed brings it along, wherever it stands.
#[derive(Clone)]
pub struct Press(Rc<dyn Fn(&mut App)>, bool);
impl fmt::Debug for Press {
    fn fmt(&self, to: &mut fmt::Formatter) -> fmt::Result {
        to.write_str("Press")
    }
}
impl Press {
    pub fn go(&self, app: &mut App) {
        (self.0)(app);
    }
    /// The message box, in which the mouse sets the caret.
    pub fn field() -> Self {
        Self(Rc::new(|app| app.focus = Focus::Box), true)
    }
}
pub fn on(act: impl Fn(&mut App) + 'static) -> Press {
    Press(Rc::new(act), false)
}

/// What comes from outside of the window.
pub enum Event {
    Bytes(Vec<u8>),
    Resized,
    End,
    /// There is a line now, and this is where to write.
    Open(crate::socket::Out),
    Frame(Frame),
    Lost,
    /// Without a line for a while, and no core works with the folder any more.
    Ended,
    /// From the terminal that has the window; nothing: it is over.
    Shell(Option<crate::socket::Message>),
    Waits(Waits),
    /// There cannot be a line, and why; it is tried again.
    Failed(Refused),
    /// An answer, with what is to be done with it.
    Do(Box<dyn FnOnce(&mut App) + Send>),
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Focus {
    Box, List, Talk, Panel,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub enum LineIs {
    New,
    Starts,
    StartsSlowly { what: String, log: String },
    On,
    /// It stands, and something the core said could not be read: what is shown may be old.
    Misread,
    Away { since: i64 },
    Ended { since: i64 },
    Failed(String),
}

/// What was asked for over HTTP, as it was told last.
#[derive(Default)]
pub struct Known {
    pub agents: HashMap<Id, Agents>,
    pub settings: HashMap<Id, Settings>,
    pub plan: Option<Plan>,
    pub projects: Vec<ProjectLine>,
    pub commands: HashMap<String, Vec<CommandLine>>,
    pub home: String,
    pub house: House,
}

impl Known {
    /// A model by its label, also where a turn calls it by another name than the list does.
    pub fn model(&self, name: &str) -> String {
        self.agents.values().flat_map(|known| &known.agents).flat_map(|agent| &agent.models).find(|one| one.id == name || one.runs_as.as_deref() == Some(name)).map_or_else(|| clean::line(name), |one| clean::line(&one.label))
    }
    pub fn label(&self, agent: &str) -> String {
        self.agents.values().flat_map(|known| &known.agents).find(|one| one.id == agent).map_or_else(|| clean::line(agent), |agent| clean::line(&agent.label))
    }
}

/// A chat that is not there yet.
#[derive(Default)]
pub struct New {
    pub id: Id,
    pub project: Id,
    pub agent: Option<Id>,
    pub options: Option<Options>,
    pub own_folder: bool,
    pub from: Option<String>,
    /// How much checking its goals get, chosen for this chat alone, and in which project.
    pub level: Option<(Id, String)>,
    /// The line the keys are on, once they have left the box.
    pub chosen: usize,
}

struct Said {
    text: String,
    is_trouble: bool,
    until: i64,
}

pub struct App {
    pub store: Store,
    pub door: Door,
    pub tell: Sender<Event>,
    pub line: LineIs,
    pub now: i64,
    /// When something on the screen reads otherwise by itself.
    wake: Option<i64>,
    pub look: Look,
    /// Whether the terminal's ground is a light one, as far as it said so.
    pub is_day: bool,
    pub focus: Focus,
    pub chat: Option<Id>,
    pub new: New,
    pub list: list::State,
    talks: HashMap<Id, talk::Talk>,
    boxes: HashMap<String, write::Draft>,
    halves: HashMap<String, ask::Half>,
    /// The card that had the keys in the last picture; nothing after another program had the window.
    pub card_seen: Option<String>,
    /// The last thing that came was a key and not the mouse.
    is_by_key: bool,
    /// Words that stand nowhere but here.
    pub is_unkept: bool,
    /// What this window kept last, or began with: what is another in the file since, another window of ct wrote.
    pub kept: Json,
    /// Questions that came while something stood in the box: it stays, and they wait over it.
    behind: HashSet<Id>,
    /// Helpers whose questions the person answers in place of the parent agent.
    taken: HashSet<Id>,
    /// Side questions that were answered and put away.
    beside_over: HashSet<Id>,
    met: HashSet<Id>,
    answered_at: i64,
    escaped_at: i64,
    panel: Vec<Open>,
    over: Vec<menu::Menu>,
    pub known: Known,
    /// Goals that were opened, whole, and of which moment; or why one could not be.
    goals: HashMap<Id, Result<Rc<Goal>, String>>,
    goals_at: HashMap<Id, f64>,
    /// Files that go along with a landing though they may not be the goal's: with what stands for their content.
    also: HashMap<Id, std::collections::BTreeMap<String, String>>,
    brings: HashSet<Id>,
    shows_chosen: bool,
    shelf: known::Shelf,
    shows_all_changes: bool,
    before_files: usize,
    /// Files chosen for a commit.
    ticked: std::collections::BTreeSet<String>,
    /// What waits for an answer that comes from beside the window, and what that answer was.
    hands: Vec<Press>,
    handed: String,
    laid_text: Option<(String, Rc<Vec<crate::text::Row>>)>,
    pub shown: files::Shown,
    pub outside: Option<files::Outside>,
    /// The terminal that is to have the window: its id and name.
    pub joins: Option<(Id, String)>,
    shells_at: i64,
    servers_at: i64,
    /// The settings of this project, not those of all.
    settings_here: bool,
    code: settings::Code,
    stats: stats::Asks,
    /// Asked for on the command line, and what came of it.
    pub wish: Option<wish::Wish>,
    pub granted: wish::Granted,
    is_adding: bool,
    /// A repository that is being fetched, to be the project once it is whole.
    fetching: Option<Id>,
    form: form::Form,
    /// The pull request that is being written.
    order: branch::Order,
    /// Written where something was asked, and left without an answer: by what was asked.
    left: HashMap<(String, String), String>,
    surfaces: HashMap<Id, surfaces::Held>,
    /// The one the core tells of.
    watched: Option<Id>,
    /// The schedule that is being written, which one it is to be, and when it would begin.
    plan: (schedules::Draft, Option<Id>, Result<Vec<f64>, String>),
    asked: HashSet<String>,
    said: Option<Said>,
    hits: Vec<(Rect, Press)>,
    areas: Areas,
    scrolls: Vec<isize>,
    steps: Option<isize>,
    shows: Option<Id>,
    marks: Option<Marks>,
    /// The waiting message that is being changed here: its chat, its id, and when the core was last told.
    holds: Option<(Id, Id, i64)>,
    tickets: u32,
    /// Names this terminal to the core, beside other devices that write in the same box.
    own_id: Id,
    /// When the core last heard that somebody is here.
    seen_at: i64,
    /// What is to be done once the core has said yes to an act, and what else when it has not.
    after: HashMap<Id, (Press, Option<Press>)>,
    /// Ctrl+C was pressed once.
    leaves_at: i64,
    /// What it took out of which box, until another key says that this was meant.
    cleared: Option<(String, String)>,
    pub is_over: bool,
    pub is_still: bool,
    pub is_stopped: bool,
    /// To be written to the terminal beside the picture: the clipboard, a title.
    pub aside: Vec<u8>,
    /// All of the window is drawn anew; what is marked is copied.
    pub is_anew: bool,
    pub copies: bool,
    title: String,
    /// Where the picture that is looked at belongs in this frame.
    pub picture_at: Option<(u16, u16)>,
    pub pictures: Pictures,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub struct Pictures {
    pub kitty: bool,
    pub sixel: bool,
    pub iterm: bool,
    pub cell: (u16, u16),
}

#[derive(Clone, Copy, Default)]
struct Areas {
    list: Rect,
    talk: Rect,
    foot: Rect,
    panel: Rect,
}

/// What the mouse marks, from its first place to its last, within one area.
struct Marks {
    from: (u16, u16),
    to: (u16, u16),
    area: Rect,
    is_on: bool,
}

/// Whose plan a chat uses up, as `payerOf` of `protocol/accounts.ts` has it.
pub fn payer(adapter: &str, options: &Options) -> String {
    match options.account.as_deref() { None | Some("own") => adapter.into(), Some(account) => format!("{adapter}@{account}") }
}
/// Each account of an agent has a plan by itself: they stand beside each other like those of two agents, and are never added up.
pub fn by_account(plan: Plan) -> Plan {
    let agents = plan.agents.into_iter().flat_map(|mut own| {
        let (label, adapter, others) = (own.label.clone(), own.adapter.clone(), std::mem::take(&mut own.accounts));
        if !others.is_empty() {
            own.label = format!("{label}, {}", own.account_name.clone().unwrap_or_else(|| t!("settings.agent.accounts.own")));
        }
        let others = others.into_iter().map(move |one| PlanOf { adapter: format!("{adapter}@{}", one.id), label: format!("{label}, {}", one.name), meters: one.meters, held: one.held, ..PlanOf::default() });
        std::iter::once(own).chain(others)
    }).collect();
    Plan { agents }
}

impl App {
    pub fn new(door: Door, tell: Sender<Event>, look: Look, now: i64) -> Self {
        Self {
            store: Store::default(), door, tell, line: LineIs::New, now, wake: None, look, is_day: look.is_day, focus: Focus::Box, chat: None, new: New { id: door::new_id(), ..New::default() }, list: list::State::default(), talks: HashMap::new(),
            boxes: HashMap::new(), halves: HashMap::new(), card_seen: None, is_by_key: false, is_unkept: false, kept: Json::Null, behind: HashSet::new(), taken: HashSet::new(), beside_over: HashSet::new(), met: HashSet::new(), answered_at: 0, escaped_at: 0, panel: vec![], over: vec![], known: Known::default(), goals: HashMap::new(), goals_at: HashMap::new(), also: HashMap::new(), brings: HashSet::new(), shows_chosen: false, shelf: known::Shelf::default(), shows_all_changes: false, before_files: 1, ticked: std::collections::BTreeSet::new(), hands: vec![], handed: String::new(), laid_text: None, shown: files::Shown::default(), outside: None, joins: None, shells_at: 0, servers_at: 0, settings_here: false, code: settings::Code::default(), stats: stats::Asks::default(), wish: None, granted: wish::Granted::NotYet, is_adding: false, fetching: None, form: form::Form::default(), order: branch::Order::default(), left: HashMap::new(), surfaces: HashMap::new(), watched: None, plan: (schedules::Draft::default(), None, Ok(vec![])), asked: HashSet::new(), said: None, hits: vec![],
            areas: Areas::default(), scrolls: vec![], steps: None, shows: None, marks: None, holds: None, tickets: 0, own_id: door::new_id(), seen_at: now, after: HashMap::new(), leaves_at: 0, cleared: None, is_over: false, is_still: false, is_stopped: false, aside: vec![], is_anew: false, copies: false, title: String::new(), picture_at: None, pictures: Pictures::default(),
        }
    }

    /// The picture reads otherwise in so many milliseconds.
    pub fn wake_in(&mut self, length: i64) {
        let at = self.now + length.max(1);
        self.wake = Some(self.wake.map_or(at, |wake| wake.min(at)));
    }
    /// How long nothing has to be drawn; nothing: until somebody says something.
    pub fn sleeps(&self) -> Option<i64> {
        self.wake.map(|at| (at - self.now).max(0))
    }
    pub fn ticket(&mut self) -> u32 {
        self.tickets += 1;
        self.tickets
    }

    // Asking the core

    /// Does something that takes a while beside the window, and comes back with what it gave.
    pub fn later<T: Send + 'static>(&self, work: impl FnOnce() -> T + Send + 'static, then: impl FnOnce(&mut Self, T) + Send + 'static) {
        let tell = self.tell.clone();
        thread::spawn(move || {
            let done = work();
            let _ = tell.send(Event::Do(Box::new(move |app| then(app, done))));
        });
    }
    pub fn get<T: DeserializeOwned + Send + 'static>(&self, path: String, then: impl FnOnce(&mut Self, Result<T, Refused>) + Send + 'static) {
        let door = self.door.clone();
        self.later(move || door.ask("GET", &path, None), then);
    }
    pub fn post<T: DeserializeOwned + Send + 'static>(&self, path: String, body: Json, then: impl FnOnce(&mut Self, Result<T, Refused>) + Send + 'static) {
        let door = self.door.clone();
        self.later(move || door.ask("POST", &path, Some(&body)), then);
    }

    /// An act over the live line. Nothing without one, but for what may wait: then the person is told.
    pub fn act(&mut self, action: Json) -> Option<Id> {
        match self.store.act(action) {
            Ok(id) => {
                self.is_unkept |= !self.store.is_on;
                Some(id)
            }
            Err(()) => {
                self.say(t!("list.refused.away"), true);
                None
            }
        }
    }
    /// The same, with what comes after the yes.
    fn act_then(&mut self, action: Json, then: Press) {
        if let Some(id) = self.act(action) {
            self.after.insert(id, (then, None));
        }
    }
    fn told(&mut self, Told { id, action, error }: Told) {
        let after = self.after.remove(&id);
        let kind = action["type"].as_str().unwrap_or_default();
        let chat = action["chatId"].as_str().unwrap_or_default().to_string();
        let Some(error) = error else {
            if let Some((then, _)) = after {
                then.go(self);
            }
            // Only now, or it would stand in the box and be sent as well.
            if kind == "queue-take-back" {
                let id = action["messageId"].as_str().unwrap_or_default();
                let back = self.store.chats.get(&chat).and_then(|line| line.queue.iter().find(|one| one.id == id)).cloned().or_else(|| self.store.drop_waiting(&chat, id));
                if let Some(back) = back {
                    self.put_ahead(&chat, &back.text, back.files);
                }
            }
            return;
        };
        let why = words::said(&error.text);
        match kind {
            "answer" => self.answer_refused(&chat, action["askId"].as_str().unwrap_or_default(), &error),
            "goal-answer" => {
                let of = |name: &str| action[name].as_str().unwrap_or_default();
                let ask = format!("{}{}:{}", goals::OF_GOAL, of("goalId"), of("questionId"));
                let chat = self.store.goals.get(of("goalId")).map(|goal| goal.lead_chat_id.clone()).unwrap_or_default();
                if self.halves.contains_key(&format!("{chat}/{ask}")) {
                    self.answer_refused(&chat, &ask, &error);
                } else {
                    self.say(t!("box.notDone", reason = why), true);
                }
            }
            "chat-begin" => self.not_begun(&action, why),
            // They stand over the box with what was wrong.
            "send" | "steer" if error.code != "away" => {}
            "draft" if error.code == "older-draft" => self.older_draft(&chat, why),
            // Told anew as it is then: an old draft must not cover a newer one.
            "draft" => self.untold(&chat),
            "queue-hold" => {}
            // What was written is not lost: it can no longer be put there, so it goes into the box.
            "queue-change" if error.code != "away" => {
                self.put_ahead(&chat, action["text"].as_str().unwrap_or_default(), vec![]);
                self.say(t!("box.wordsMoved"), true);
            }
            "seen" => self.asked.retain(|name| !name.starts_with("seen ")),
            _ => {
                if let Some((_, Some(back))) = after {
                    back.go(self);
                }
                self.say(if error.code == "away" { t!("tui.notKnown") } else { t!("box.notDone", reason = why) }, true);
            }
        }
    }

    pub fn say(&mut self, text: String, is_trouble: bool) {
        self.said = Some(Said { text, is_trouble, until: self.now + if is_trouble { 8000 } else { 4000 } });
    }

    // What the core knows

    /// Asked for once, and again when the core says that it is another.
    fn know<T: DeserializeOwned + Send + 'static>(&mut self, path: String, keep: impl FnOnce(&mut Self, T) + Send + 'static) {
        if self.store.is_on && self.asked.insert(path.clone()) {
            let name = path.clone();
            self.get(path, move |app, answer| match answer {
                Ok(value) => keep(app, value),
                Err(_) => _ = app.asked.remove(&name),
            });
        }
    }
    pub fn know_all(&mut self) {
        self.know("/api/house".into(), |app, house: House| {
            app.known.home = house.computer.home.clone();
            app.known.house = house;
        });
        self.know("/api/plan".into(), |app, plan: Plan| app.known.plan = Some(by_account(plan)));
        self.know("/api/settings".into(), |app, settings: Settings| {
            app.known.settings.insert(String::new(), settings);
            app.dress();
        });
        #[derive(serde::Deserialize)]
        struct Projects {
            projects: Vec<ProjectLine>,
            #[serde(default)]
            clones: Vec<CloneLine>,
        }
        self.know("/api/projects".into(), |app, all: Projects| {
            app.known.projects = all.projects;
            app.hear_clones(&all.clones);
        });
        let project = self.project_id();
        if !project.is_empty() {
            self.know(format!("/api/agents?project={}", door::quoted(&project)), move |app, agents: Agents| _ = app.known.agents.insert(project, agents));
        }
    }
    fn changed(&mut self, topics: &[String]) {
        self.asked.retain(|path| !topics.iter().any(|topic| path.starts_with(&format!("/api/{topic}")) || (topic == "settings" && path == "/api/house")));
        if topics.iter().any(|topic| topic == "agents") {
            self.known.commands.clear();
        }
        self.page_changed(topics);
    }

    pub fn restart(&mut self) -> Option<Restart> {
        self.read::<Restart>("/api/restart").ok().flatten().filter(|restart| restart.needed).map(|restart| (*restart).clone())
    }
    /// Agents at work go on.
    pub fn start_again(&mut self) {
        self.post("/api/restart".into(), json!({}), |app, answer: Result<Json, Refused>| if let Err(why) = answer { app.failed(&why) });
    }
    pub fn setting(&self, name: &str) -> Json {
        self.known.settings.get("").map(|settings| settings.values[name].clone()).unwrap_or_default()
    }
    /// The key that does this now, `first` where the person has laid it nowhere else.
    pub fn key_now(&self, does: &str, first: &str) -> String {
        laid::shown(&self.setting("keys"), does, first)
    }
    pub fn shows_thoughts(&self) -> bool {
        self.setting("thoughts").as_bool().unwrap_or(true)
    }
    /// The colours and the language of the app, where the terminal can show them.
    pub fn dress(&mut self) {
        let palette = self.setting("palette");
        if let Some(at) = palette.as_str().and_then(|name| crate::look::made::PALETTES.iter().position(|(one, _)| *one == name)) {
            self.look.palette = at;
        }
        self.look.is_day = match self.setting("colours").as_str() {
            Some("day") => true,
            Some("night") => false,
            _ => self.is_day,
        };
        if let Some(tag) = self.setting("language").as_str().and_then(words::language_of) {
            words::speak(tag);
        }
        self.talks.values_mut().for_each(talk::Talk::forget);
    }

    pub fn project_id(&self) -> Id {
        self.chat.as_ref().and_then(|chat| self.store.chats.get(chat)).map_or_else(|| self.new.project.clone(), |line| line.project_id.clone())
    }
    pub fn agents(&self) -> &[Agent] {
        self.known.agents.get(&self.project_id()).map_or(&[], |known| known.agents.as_slice())
    }
    /// The agent of the open chat, or the one a new chat would have.
    pub fn agent(&self) -> Option<&Agent> {
        let line = self.chat.as_ref().and_then(|chat| self.store.chats.get(chat));
        let id = line.map(|line| line.adapter.clone()).or_else(|| self.new.agent.clone()).or_else(|| self.known.agents.get(&self.project_id())?.first.clone())?;
        self.agents().iter().find(|agent| agent.id == id)
    }
    pub fn agent_name(&self, chat: &str) -> String {
        let Some(line) = self.store.chats.get(chat) else { return String::new() };
        let known = self.known.agents.values().flat_map(|known| &known.agents).find(|agent| agent.id == line.adapter);
        clean::line(&known.map_or_else(|| words::upper_first(&line.adapter), |agent| agent.label.clone()))
    }
    /// Until when a limit of the plan holds this chat; nothing inside: nobody knows.
    pub fn held(&self, chat: &ChatLine) -> Option<Option<f64>> {
        self.known.plan.as_ref()?.agents.iter().flat_map(|agent| &agent.held).find(|held| held.chat_id == chat.id).map(|held| held.until)
    }
    fn load_older(&mut self, chat: &str) {
        if !self.store.is_on {
            return;
        }
        let Some(before) = self.store.begin_older(chat) else { return };
        let id = chat.to_string();
        self.get(format!("/api/chats/{chat}/items?before={before}&limit=60"), move |app, page: Result<Page, _>| app.store.take_page(&id, before, page.ok()));
    }

    /// For a row that is further up than what is here: page after page until it is.
    fn load_older_now(&mut self, chat: &str) {
        self.load_older(chat);
        self.wake_in(200);
    }

    // Where one is

    pub fn open_chat(&mut self, chat: &str) {
        let before = self.chat.replace(chat.into());
        if before.as_deref() != Some(chat) {
            if let Some(before) = before {
                self.store.unwatch(&before, self.now);
            }
            self.store.watch(chat, self.now);
            self.panel.clear();
            self.say_seen();
            self.list.chosen = Some(format!("chat:{chat}"));
        }
        self.focus = Focus::Box;
        self.over.clear();
    }
    pub fn open_new(&mut self) {
        if let Some(before) = self.chat.take() {
            if let Some(line) = self.store.chats.get(&before) {
                self.new.project = line.project_id.clone();
            }
            self.store.unwatch(&before, self.now);
            self.say_seen();
        }
        self.panel.clear();
        self.over.clear();
        self.focus = Focus::Box;
    }
    /// The core rings for what is not before the person.
    fn say_seen(&mut self) {
        self.say_here(true);
    }
    fn say_here(&mut self, is_here: bool) {
        self.seen_at = self.now;
        if self.store.is_on {
            self.store.out.push(json!({ "type": "visible", "visible": is_here, "chatId": self.chat }));
        }
    }
    /// Which project a new chat is in, when nobody has said so: the one of the folder one stands in, else the one used last.
    fn settle_project(&mut self) {
        if !self.new.project.is_empty() && self.store.project(&self.new.project).is_some() {
            return;
        }
        let here = std::env::current_dir().ok().and_then(|here| here.canonicalize().ok());
        let around = here.and_then(|here| self.store.projects.iter().filter(|project| here.starts_with(&project.path)).max_by_key(|project| project.path.len()));
        let last = || {
            let chat = self.store.chats.values().max_by(|a, b| a.changed_at.total_cmp(&b.changed_at))?;
            self.store.project(&chat.project_id)
        };
        if let Some(project) = around.or_else(last).or_else(|| self.store.projects.first()) {
            self.new.project = project.id.clone();
        }
    }

    // What comes

    pub fn hear(&mut self, event: Event) {
        match event {
            Event::Open(_) => {
                self.line = LineIs::On;
                self.store.greet(self.chat.as_deref());
                self.asked.clear();
                self.look_anew();
            }
            Event::Lost => {
                if matches!(self.line, LineIs::On | LineIs::Misread | LineIs::New) {
                    self.line = LineIs::Away { since: self.now };
                }
                for told in self.store.lost() {
                    self.told(told);
                }
            }
            Event::Waits(Waits::Starts) => self.line = LineIs::Starts,
            Event::Waits(Waits::Long { what, log }) => self.line = LineIs::StartsSlowly { what, log },
            Event::Ended => if let LineIs::Away { since } = self.line { self.line = LineIs::Ended { since } },
            Event::Failed(why) => self.line = LineIs::Failed(words::said(&clean::text(&why.text))),
            Event::Frame(frame) => self.take(frame),
            Event::Do(work) => work(self),
            Event::Bytes(_) | Event::Resized | Event::End | Event::Shell(_) => {}
        }
    }

    fn take(&mut self, frame: Frame) {
        match frame {
            Frame::Lists(lists) => {
                self.store.take_lists(*lists);
                self.settle_project();
                self.settle_halves();
                if let Some(chat) = self.chat.clone() {
                    self.take_core_draft(&chat);
                }
                self.page_changed(&["lists".into()]);
            }
            Frame::Rows(rows) => {
                self.store.take_rows(rows);
                self.settle_halves();
            }
            Frame::Grow(grow) => self.store.take_grown(grow),
            Frame::Changed(topics) => self.changed(&topics),
            Frame::Did { id, error } => {
                if let Some(told) = self.store.did(&id, error) {
                    self.told(told);
                }
            }
            Frame::Files { project } => self.page_changed(&[format!("files {project}")]),
            Frame::Bye(error) if error.code == "signed-out" => self.door.forget(),
            Frame::Surface(frame) => self.take_surface(frame),
            // Until the next line: the same core would only say the same again.
            Frame::Broken => self.line = LineIs::Misread,
            Frame::Bye(_) | Frame::Show | Frame::Unknown => {}
        }
    }

    /// Whoever reads a chat has seen it, and what is asked in it takes the place of an empty box. Not what a goal asks: its chat is at rest, and words for the
    /// agent must not become an answer. It stands in the talk, one press away.
    pub fn attend(&mut self) {
        let Some(chat) = self.chat.clone() else { return };
        if self.store.chats.get(&chat).is_some_and(|line| line.unread) && self.store.is_on && self.asked.insert(format!("seen {chat} {}", self.store.rev)) {
            self.act(json!({ "type": "seen", "chatId": chat }));
        }
        if let Some((_, item)) = self.asked_here(&chat) && self.met.insert(item.id.clone()) && (item.id.starts_with(goals::OF_GOAL) || !self.draft().is_empty()) {
            self.behind.insert(item.id.clone());
        }
    }
    /// The words that kept a question waiting are done: it takes the place of the box. False: none was waiting.
    pub fn show_asked(&mut self) -> bool {
        let asked = self.chat.as_ref().and_then(|chat| self.asked_here(chat));
        asked.is_some_and(|(_, item)| self.behind.remove(&item.id))
    }
    /// The question that has the place of the box.
    fn card_here(&mut self) -> Option<(Id, crate::turns::Row)> {
        let asked = self.asked_here(self.chat.as_ref()?)?;
        (!self.behind.contains(&asked.1.id)).then_some(asked)
    }

    // Keys

    pub fn input(&mut self, input: Input) {
        self.is_by_key = matches!(input, Input::Key(_));
        // The core takes a screen for left that has said nothing for five minutes, and rings elsewhere.
        if matches!(input, Input::Key(_) | Input::Paste(_) | Input::Mouse { .. }) && self.now - self.seen_at >= words::MINUTE {
            self.say_here(true);
        }
        match input {
            Input::Key(key) => self.key(key),
            Input::Paste(text) => self.paste(&text),
            Input::Mouse { hand, x, y } => self.mouse(hand, x, y),
            Input::Day(is_day) => {
                self.is_day = is_day;
                self.dress();
            }
            Input::Kitty => self.pictures.kitty = true,
            Input::Sixel => self.pictures.sixel = true,
            Input::CellSize(wide, high) => self.pictures.cell = (wide, high),
            // The press that only brought the window to the front answers nothing.
            Input::Focus(true) => {
                let now = self.now;
                self.halves.values_mut().for_each(|half| half.shown_at = now);
                self.say_here(true);
            }
            Input::Focus(false) => self.say_here(false),
        }
    }

    fn paste(&mut self, text: &str) {
        if !self.over.is_empty() {
            return self.paste_menu(text);
        }
        if self.focus == Focus::Panel && self.paste_panel(text) {
            return;
        }
        self.focus = Focus::Box;
        match self.card_here() {
            Some((chat, item)) => self.paste_ask(&chat, &item, text),
            None => self.paste_box(text),
        }
    }

    fn key(&mut self, key: Key) {
        self.marks = None;
        if key.is_ctrl('c') {
            return self.press_leave();
        }
        (self.leaves_at, self.cleared) = (0, None);
        if key.is_ctrl('z') {
            self.is_stopped = true;
            return;
        }
        if key.is_ctrl('r') && matches!(self.line, LineIs::Ended { .. }) {
            self.line = LineIs::Starts;
            return self.door.want_start();
        }
        if key.is_ctrl('l') {
            self.is_anew = true;
            return;
        }
        if !self.over.is_empty() {
            return self.press_menu(key);
        }
        let Some(key) = laid::meant_everywhere(&self.setting("keys"), key) else { return };
        if key.is_ctrl('k') || key.is_ctrl('p') {
            return self.open_palette();
        }
        if key.is_ctrl('n') {
            return self.open_new();
        }
        if key.is_ctrl('g') {
            return self.open_next();
        }
        if key.is_ctrl('o') && !self.project_id().is_empty() {
            return self.open_changes();
        }
        if key.is_ctrl('f') && !self.project_id().is_empty() {
            return self.find_file();
        }
        if key.code == Code::F(1) {
            return self.open_keys();
        }
        let is_page = matches!(key.code, Code::PageUp | Code::PageDown);
        if is_page && self.focus != Focus::Panel {
            let by = (usize::from(self.areas.talk.h).saturating_sub(2).max(1)) as isize;
            return self.scrolls.push(if key.code == Code::PageUp { -by } else { by });
        }
        let did = match self.focus {
            Focus::Box => match self.card_here() {
                Some((chat, item)) => self.press_ask(&chat, &item, key),
                None => self.press_box(key),
            },
            Focus::List => self.key_list(key),
            Focus::Talk => self.key_talk(key),
            Focus::Panel => self.press_panel(key),
        };
        if did {
            return;
        }
        match key.code {
            Code::Tab => self.next_area(key.shift),
            Code::Esc => self.leave_area(),
            // Under the box of a new chat stands where and how.
            Code::Down if self.focus == Focus::Box && self.chat.is_none() => (self.focus, self.new.chosen) = (Focus::Talk, 0),
            Code::Char('?') if self.focus != Focus::Box => self.open_keys(),
            _ => {}
        }
    }

    fn press_leave(&mut self) {
        if self.focus == Focus::Box && self.over.is_empty() && self.card_here().is_none() && !self.draft().field.text.is_empty() && self.leaves_at == 0 {
            // The words are not gone: they are cut, and what puts back what was cut brings them. So does leaving.
            let name = self.box_name();
            self.cleared = Some((name, self.draft().field.text.clone()));
            self.draft().field.clear();
            self.written();
            self.leaves_at = self.now;
            return self.say(t!("tui.cleared"), false);
        }
        if self.leaves_at > 0 && self.now - self.leaves_at < 3000 {
            if let Some((name, text)) = self.cleared.take() {
                self.put_ahead(&name, &text, vec![]);
            }
            self.is_over = true;
            return;
        }
        self.leaves_at = self.now;
        let working = self.store.chats.values().filter(|chat| list::is_at_work(chat) && chat.archived_at.is_none()).count();
        self.say(if working > 0 { t!("tui.leaveWorking", count = working) } else { t!("tui.leave") }, false);
    }

    fn next_area(&mut self, is_back: bool) {
        let has_panel = !self.panel.is_empty();
        let mut order = vec![Focus::Box, Focus::List, Focus::Talk];
        if has_panel {
            order.push(Focus::Panel);
        }
        let at = order.iter().position(|one| *one == self.focus).unwrap_or(0);
        self.focus = order[(at + if is_back { order.len() - 1 } else { 1 }) % order.len()];
        if self.focus == Focus::Talk && self.chat.is_none() {
            self.new.chosen = 0;
        } else if self.focus == Focus::Talk {
            self.steps = Some(0);
        }
    }
    /// Esc: one step back towards the box, or out of it to the talk. Nothing that was written is lost by it.
    fn leave_area(&mut self) {
        self.escaped_at = self.now;
        self.focus = match self.focus {
            Focus::Box if self.chat.is_some() => {
                self.steps = Some(0);
                Focus::Talk
            }
            Focus::Box => Focus::List,
            _ => Focus::Box,
        };
    }

    fn key_list(&mut self, key: Key) -> bool {
        match key.code {
            Code::Up => self.step_list(-1),
            Code::Down => self.step_list(1),
            Code::Home => self.step_list(-9999),
            Code::End => self.step_list(9999),
            Code::Enter => self.press_list(),
            Code::Right | Code::Left => {
                let Some(chat) = self.chosen_chat() else { return false };
                if let Some(family) = list::families(self).iter().find(|one| one.chat.id == chat.id) {
                    self.list.opened.insert(family.fold_key(), key.code == Code::Right);
                }
            }
            _ => {
                let Some(key) = laid::meant_in_list(&self.setting("keys"), key) else { return true };
                let Some(sign) = key.command() else { return false };
                let chat = self.chosen_chat();
                match (sign, chat) {
                    ('k', _) => self.step_list(-1),
                    ('j', _) => self.step_list(1),
                    ('g', _) => self.list.by_project = !self.list.by_project,
                    ('n', _) => self.open_new(),
                    ('/', _) => self.open_palette(),
                    ('m' | ' ', Some(chat)) => self.open_chat_menu(&chat.id),
                    ('r', Some(chat)) => self.ask_name(&chat.id),
                    ('p', Some(chat)) => _ = self.act(json!({ "type": "pin", "chatId": chat.id, "pinned": !chat.pinned })),
                    ('e', Some(chat)) => self.put_away(&chat.id),
                    ('s', Some(chat)) => self.open_sleep(&chat.id),
                    _ => return false,
                }
            }
        }
        true
    }

    fn key_talk(&mut self, key: Key) -> bool {
        let Some(chat) = self.chat.clone() else { return self.key_new(key) };
        let half = (self.areas.talk.h / 2).max(1) as isize;
        match key.code {
            Code::Up if key.ctrl || key.alt => self.step_asked(&chat, -1),
            Code::Down if key.ctrl || key.alt => self.step_asked(&chat, 1),
            Code::Up => self.steps = Some(-1),
            Code::Down => self.steps = Some(1),
            Code::Home => self.scrolls.push(-99_999),
            Code::End => self.to_end(),
            Code::Enter | Code::Right | Code::Left => self.press_entry(&chat),
            _ => {
                let Some(sign) = key.command() else { return false };
                match sign {
                    'k' => self.steps = Some(-1),
                    'j' => self.steps = Some(1),
                    'u' => self.scrolls.push(-half),
                    'd' => self.scrolls.push(half),
                    'G' => self.to_end(),
                    ' ' | 'm' => self.open_entry_menu(&chat),
                    'c' => self.copy_entry(&chat),
                    'n' => self.open_next(),
                    'g' => self.open_goals(),
                    'h' => self.open_helpers(),
                    '/' => self.open_find_in_chat(),
                    'i' => self.focus = Focus::Box,
                    _ => return false,
                }
            }
        }
        true
    }
    pub fn to_end(&mut self) {
        if let Some(talk) = self.chat.as_ref().and_then(|chat| self.talks.get_mut(chat)) {
            talk.to_end();
        }
    }

    fn mouse(&mut self, hand: Hand, x: u16, y: u16) {
        match hand {
            Hand::Up | Hand::Down => {
                let by = if hand == Hand::Up { -3 } else { 3 };
                if let Some(menu) = self.over.last() {
                    if menu.items.len() > 1 {
                        self.press_menu(Key::plain(if by < 0 { Code::Up } else { Code::Down }));
                    }
                } else if self.areas.list.has(x, y) {
                    self.scroll_list(by);
                } else if self.areas.panel.has(x, y) {
                    self.scroll_panel(by);
                } else {
                    self.scrolls.push(by);
                }
            }
            Hand::Press => {
                let area = [self.areas.list, self.areas.panel, self.areas.talk, self.areas.foot].into_iter().find(|area| area.has(x, y)).unwrap_or_default();
                self.marks = Some(Marks { from: (x, y), to: (x, y), area, is_on: false });
            }
            Hand::Drag => {
                let is_in_field = self.over.is_empty() && self.focus == Focus::Box && self.marks.as_ref().is_some_and(|marks| marks.area == self.areas.foot);
                if is_in_field && self.draft().field.point(x, y, true) {
                    return;
                }
                if let Some(marks) = &mut self.marks {
                    marks.to = (x.clamp(marks.area.x, marks.area.end().saturating_sub(1)), y.clamp(marks.area.y, marks.area.foot().saturating_sub(1)));
                    marks.is_on |= marks.to != marks.from;
                }
            }
            Hand::Release => {
                // What was marked is copied; a press that did not move is a press.
                if self.marks.as_ref().is_some_and(|marks| marks.is_on) {
                    self.copies = true;
                    return;
                }
                self.marks = None;
                self.press_at(x, y);
            }
            Hand::Right => {
                self.press_at_for_menu(x, y);
            }
        }
    }
    fn press_at(&mut self, x: u16, y: u16) {
        if self.over.is_empty() {
            self.focus = if self.areas.list.has(x, y) { Focus::List } else if self.areas.panel.has(x, y) { Focus::Panel } else { self.focus };
        }
        let Some((_, press)) = self.hits.iter().rev().find(|(area, _)| area.has(x, y)).cloned() else { return };
        press.go(self);
        if press.1 {
            self.draft().field.point(x, y, false);
        }
    }
    fn press_at_for_menu(&mut self, x: u16, y: u16) {
        if !self.over.is_empty() {
            return;
        }
        if self.areas.list.has(x, y) {
            let before = self.chat.clone();
            self.press_at(x, y);
            if let Some(chat) = self.chat.clone().filter(|chat| Some(chat) != before.as_ref() || self.chosen_chat().is_some_and(|one| one.id == *chat)) {
                self.open_chat_menu(&chat);
            }
        } else if self.areas.talk.has(x, y) && let Some(chat) = self.chat.clone() {
            self.focus = Focus::Talk;
            self.open_entry_menu(&chat);
        }
    }

    // Drawn

    pub fn draw(&mut self, canvas: &mut Canvas) {
        self.wake = None;
        self.picture_at = None;
        self.know_all();
        self.grant();
        self.attend();
        self.tell_drafts(false);
        self.hold_message();
        self.watch_surface();
        self.hits.clear();
        canvas.begin(Paint::Ground);
        let all = Rect::new(0, 0, canvas.w, canvas.h);
        if all.w < 20 || all.h < 6 {
            canvas.put(0, 0, all.w, &t!("tui.tooSmall"), SOFT);
            return;
        }
        let (mut body, foot) = all.cut(all.h - 1);
        // CinderTrack was updated beneath the core that runs. It cannot be put away: until the core starts again no agent and no terminal does.
        if let Some(restart) = self.restart() {
            let (rest, row) = body.cut(body.h - 1);
            body = rest;
            canvas.fill(row, Style::default().on(Paint::Lift));
            let x = canvas.put(1, row.y, row.end(), &t!("frame.updated"), FIRE.on(Paint::Lift));
            if restart.can {
                canvas.put(x + 2, row.y, row.end(), &t!("frame.startAgain"), INK.on(Paint::Lift).with(crate::look::BOLD));
                self.hits.push((row, on(App::start_again)));
            }
        }
        let is_wide = all.w >= 104;
        let has_panel = !self.panel.is_empty();
        let list = if is_wide { (all.w / 4).clamp(34, 46) } else if self.focus == Focus::List { all.w } else { 0 };
        let rest = Rect::new(list, 0, all.w - list, body.h);
        let list = Rect::new(0, 0, list, body.h);
        let is_beside = has_panel && rest.w >= 116;
        let panel = if is_beside {
            let wide = (rest.w * 9 / 20).clamp(54, 92);
            Rect::new(rest.end() - wide, 0, wide, body.h)
        } else if has_panel && (self.focus == Focus::Panel || !is_wide) && rest.w > 0 { rest } else { Rect::default() };
        let main = if panel == rest { Rect::default() } else { Rect { w: rest.w - panel.w, ..rest } };
        self.areas = Areas { list, panel, ..Areas::default() };
        if list.w > 0 {
            self.draw_list(canvas, list);
        }
        if main.w > 0 {
            self.draw_main(canvas, main);
        } else {
            self.card_seen = None;
        }
        if panel.w > 0 {
            self.draw_panel(canvas, panel);
        }
        self.draw_edges(canvas, list, main, panel);
        self.draw_foot(canvas, foot);
        if !self.over.is_empty() {
            self.draw_menu(canvas, body);
        }
        self.draw_marks(canvas);
        self.settle_title();
    }

    /// A picture lies over its cells, which stay empty. It goes to the terminal once they stand there.
    fn draw_picture(&mut self, canvas: &mut Canvas, area: Rect, path: &str) {
        self.want_picture(path, area.w, area.h);
        if let Some(Some(drawn)) = &self.shown.drawn {
            let _ = canvas;
            self.picture_at = Some((area.x + (area.w.saturating_sub(drawn.columns)) / 2, area.y));
        }
    }

    /// Between areas whose grounds are the same a hairline stands.
    fn draw_edges(&self, canvas: &mut Canvas, list: Rect, main: Rect, panel: Rect) {
        // A page beside the list has the list's ground.
        let is_told = !self.look.is_bare && matches!(self.look.depth, crate::look::Depth::True | crate::look::Depth::Many) && (main.w > 0 || panel.w == 0);
        if is_told {
            return;
        }
        let mut line = |x: u16| (0..list.h.max(main.h)).for_each(|y| _ = canvas.put(x, y, x + 1, "│", Style::new(Paint::Line)));
        if list.w > 0 && main.w + panel.w > 0 {
            line(list.end() - 1);
        }
        if panel.w > 0 && main.w > 0 {
            line(panel.x);
        }
    }

    fn draw_main(&mut self, canvas: &mut Canvas, area: Rect) {
        let (head, rest) = area.cut(1);
        let Some(chat) = self.chat.clone() else {
            self.card_seen = None;
            return self.draw_new(canvas, area);
        };
        self.draw_head(canvas, head, &chat);
        let is_small = area.h < 16;
        let rest = if is_small { rest } else { rest.cut(1).1 };
        let card = self.card_here();
        if card.is_none() {
            self.card_seen = None;
        }
        let foot = match &card {
            Some((of, item)) => {
                let most = Rect { y: rest.y + rest.h.min(3), h: rest.h - rest.h.min(3), ..rest };
                self.draw_ask(canvas, most, of, item)
            }
            None => {
                let says = self.shown_below(&chat);
                self.draw_box(canvas, Rect { y: rest.y + rest.h.min(3), h: rest.h - rest.h.min(3), ..rest }, says)
            }
        };
        let (talk, foot) = rest.cut(rest.h - foot);
        // A line stays free over the box.
        let talk = Rect { h: talk.h.saturating_sub(1), ..talk };
        (self.areas.talk, self.areas.foot) = (talk, foot);
        let waits = self.asked_here(&chat).filter(|(_, item)| self.behind.contains(&item.id));
        if waits.is_some() {
            let row = Rect::new(area.x, talk.foot(), area.w, 1);
            draw(canvas, row.x + 1, row.y, row.end(), &[span("?", Style::new(Paint::OnFire).on(Paint::Fire)), span(format!(" {} ", self.key_now("keys.does.next", "^G")), SOFT), span(t!("tui.asksBehind"), FIRE)]);
            self.hits.push((row, on(|app| _ = app.show_asked())));
        } else if card.is_none() && self.store.chats.get(&chat).is_some_and(|line| line.state == ChatState::Asking && !list::asks_person(line)) {
            // Its parent is to answer; the person sees it, and may be first.
            let row = Rect::new(area.x, talk.foot(), area.w, 1);
            let name = clean::line(&self.store.chats[&chat].title);
            let x = draw(canvas, row.x + 3, row.y, row.end(), &[span(t!("crew.asking", name = name), SOFT)]);
            draw(canvas, x + 2, row.y, row.end(), &[span(t!("crew.take"), INK)]);
            let id = chat.clone();
            self.hits.push((row, on(move |app| _ = app.taken.insert(id.clone()))));
        } else if card.is_none() {
            self.draw_trust(canvas, Rect::new(area.x, talk.foot(), area.w, 1));
        }
        self.draw_talk(canvas, talk, &chat);
    }

    pub fn draw_trust(&mut self, canvas: &mut Canvas, row: Rect) {
        if let Some(line) = self.trust_line() {
            draw(canvas, row.x + 1, row.y, row.end(), &line);
            self.hits.push((row, on(|app| app.open_page(panel::Page::Trust))));
        }
    }

    /// Said on the edge of the box while one reads further up.
    fn shown_below(&self, chat: &str) -> Option<Span> {
        let talk = self.talks.get(chat)?;
        (!talk.is_at_end()).then(|| span(format!(" {} ", t!("tui.toEnd")), SOFT.on(Paint::Ground)))
    }

    fn draw_head(&mut self, canvas: &mut Canvas, area: Rect, chat: &str) {
        let Some(line) = self.store.chats.get(chat).cloned() else { return };
        let mut right: Vec<Span> = Vec::new();
        let project = self.store.project(&line.project_id).map(|project| clean::line(&project.name)).unwrap_or_default();
        right.push(span(project, SOFT));
        if let Some(branch) = &line.branch {
            right.push(span(format!("  {}", cut(&clean::line(branch), 28)), FAINT));
        }
        right.push(span(format!("  {}", self.agent_name(chat)), FAINT));
        let end = area.end() - 1;
        let name = clean::line(&line.title);
        let mut x = area.x + 3;
        if let Some(parent) = line.parent_chat_id.as_ref().and_then(|id| self.store.chats.get(id)).cloned() {
            let from = x;
            x = canvas.put(x, area.y, end, &format!("‹ {}  ", cut(&clean::line(&parent.title), 30)), FAINT);
            let id = parent.id.clone();
            self.hits.push((Rect::new(from, area.y, x - from, 1), on(move |app| app.open_chat(&id))));
        }
        while right.len() > 1 && width(&name).min(24) + wide(&right) + 3 > usize::from(end.saturating_sub(x)) {
            right.pop();
        }
        let from = end.saturating_sub(wide(&right) as u16);
        let stop = from.saturating_sub(2).max(x + 1);
        let after = canvas.put(x, area.y, stop, &cut(&name, usize::from(stop.saturating_sub(x))), STRONG);
        draw(canvas, from.max(after + 1), area.y, end, &right);
        let id = chat.to_string();
        self.hits.push((Rect::new(x, area.y, after - x, 1), on(move |app| app.open_chat_menu(&id))));
    }

    /// The last line: what is wrong or was just done, else the keys of the place one is at.
    fn draw_foot(&mut self, canvas: &mut Canvas, area: Rect) {
        canvas.fill(area, Style::default().on(Paint::Low));
        let area = Rect { x: area.x + 1, w: area.w - 2, ..area };
        if let Some(said) = self.said.take_if(|said| said.until > self.now) {
            self.wake_in(said.until - self.now);
            canvas.put(area.x, area.y, area.end(), &said.text, if said.is_trouble { MINUS } else { INK });
            self.said = Some(said);
            return;
        }
        let trouble = self.line_words();
        let mut end = area.end();
        if !trouble.is_empty() {
            let text = cut(&trouble, usize::from(area.w * 2 / 3));
            end = end.saturating_sub(width(&text) as u16 + 2);
            canvas.put(end + 2, area.y, area.end(), &text, FIRE);
        }
        let keys = self.keys_here();
        self.draw_keys(canvas, Rect { w: end.saturating_sub(area.x), ..area }, &keys);
    }
    /// How the line stands, in words; empty while all is well.
    pub fn line_words(&self) -> String {
        match &self.line {
            LineIs::On => String::new(),
            LineIs::Misread => t!("tui.misread"),
            LineIs::New => t!("tui.connecting"),
            LineIs::Starts => t!("tui.starting"),
            LineIs::Away { .. } => t!("tui.away"),
            LineIs::Ended { .. } => t!("tui.coreEnded", key = "^R", command = "ct start"),
            LineIs::StartsSlowly { what, log } => t!("tui.startsSlowly", what = self.short_path(what), log = self.short_path(log)),
            LineIs::Failed(why) => t!("tui.failed", why = why),
        }
    }

    /// Keys with what they do. What does not fit whole is left out, from the end.
    fn draw_keys(&self, canvas: &mut Canvas, area: Rect, keys: &[(String, String)]) {
        let mut x = area.x;
        for (key, does) in keys {
            if usize::from(x) + width(key) + width(does) + 1 > usize::from(area.end()) {
                break;
            }
            x = canvas.put(x, area.y, area.end(), key, SOFT);
            x = canvas.put(x + 1, area.y, area.end(), does, FAINT) + 3;
        }
    }

    fn keys_here(&mut self) -> Vec<(String, String)> {
        let key = |key: &str, does: String| (key.to_string(), does);
        let is_working = self.chat.as_ref().and_then(|chat| self.store.chats.get(chat)).is_some_and(|line| line.state == ChatState::Working);
        let mut keys = match self.focus {
            Focus::Box => match self.card_here().map(|(_, item)| item) {
                Some(item) => {
                    let is_permission = matches!(&item.body, Body::Ask(ask) if ask.ask.kind == AskKind::Permission);
                    let mut keys = vec![key("⏎", t!("list.finder.choose")), key("↑↓", t!("tui.keys.another"))];
                    if is_permission {
                        keys.push(key("esc", t!("ask.refuse")));
                    } else if item.id.starts_with(goals::OF_GOAL) {
                        keys.push(key("esc", t!("keys.where.box")));
                    }
                    keys
                }
                None if self.draft().changing.is_some() => vec![key("⏎", t!("chat.send")), key("esc", t!("chat.change.not"))],
                None if is_working => vec![key("⏎", t!("chat.queue")), key("^T", t!("box.steerNow")), key("esc", t!("chat.stop"))],
                None => vec![key("⏎", t!("chat.send")), key("^J", t!("keys.does.newLine")), key("/", t!("tui.keys.commands")), key("@", t!("tui.keys.files"))],
            },
            Focus::List => vec![key("⏎", t!("list.finder.open")), key("m", t!("tui.keys.menu")), key("n", t!("chat.new")), key("g", t!(if self.list.by_project { "list.byHeat" } else { "list.byProject" }))],
            Focus::Talk if self.chat.is_none() => vec![key("⏎", t!("list.finder.choose")), key("↑↓", t!("tui.keys.choose")), key("esc", t!("keys.where.box"))],
            Focus::Talk => vec![key("⏎", t!("tui.keys.openClose")), key("m", t!("tui.keys.menu")), key("c", t!("tui.keys.copy")), key("g", t!("goal.ofChat")), key("/", t!("chat.find.menu").trim_end_matches('…').to_string())],
            Focus::Panel => self.panel_keys(),
        };
        keys.push(key("⇥", t!(match self.focus { Focus::Box => "list.name", Focus::List if self.chat.is_some() => "chat.talk", _ => "tui.keys.next" })));
        keys.push(key(&self.key_now("keys.does.find", "^K"), t!("tui.keys.find")));
        keys.push(if self.focus == Focus::Box { key("F1", t!("keys.name")) } else { key("?", t!("keys.name")) });
        keys
    }

    // The mouse marks what is on the screen, and it is copied.

    fn draw_marks(&mut self, canvas: &mut Canvas) {
        let Some(marks) = self.marks.as_ref().filter(|marks| marks.is_on) else { return };
        for (y, from, to) in marks.rows() {
            canvas.ground(Rect::new(from, y, to - from, 1), Paint::Lift);
        }
    }
    /// What is marked, as text: without the empty edge that all lines share.
    pub fn marked(&mut self, canvas: &Canvas) -> Option<String> {
        let marks = self.marks.take().filter(|marks| marks.is_on)?;
        let lines: Vec<String> = marks.rows().into_iter().map(|(y, from, to)| canvas.part(y, from, to)).collect();
        let edge = lines.iter().skip(1).filter(|line| !line.trim().is_empty()).map(|line| line.len() - line.trim_start().len()).min().unwrap_or(0);
        let text = lines.iter().enumerate().map(|(index, line)| if index == 0 { line.trim_start() } else { line.get(edge..).unwrap_or("") }).collect::<Vec<_>>().join("\n");
        (!text.trim().is_empty()).then_some(text)
    }

    /// The name of the window: what is open, and whether anybody waits for the person.
    fn settle_title(&mut self) {
        let waits = self.store.chats.values().filter(|chat| chat.archived_at.is_none() && list::asks_person(chat)).count();
        let name = self.chat.as_ref().and_then(|chat| self.store.chats.get(chat)).map_or("CinderTrack".into(), |line| cut(&clean::line(&line.title), 60));
        let title = if waits > 0 { format!("({waits}) {name}") } else { name };
        if title != self.title {
            self.aside.extend_from_slice(format!("\x1b]2;{title}\x1b\\").as_bytes());
            self.title = title;
        }
    }

    pub fn copy(&mut self, text: &str) {
        let text = text.to_string();
        let copied = text.clone();
        self.later(move || put_into_clipboard(&text), move |app, did| {
            if !did {
                // Over SSH only the terminal itself can: it is asked to, and most do.
                app.aside.extend_from_slice(format!("\x1b]52;c;{}\x1b\\", base64(copied.as_bytes())).as_bytes());
            }
            app.say(t!("chat.copied"), false);
        });
    }
}

impl Marks {
    fn rows(&self) -> Vec<(u16, u16, u16)> {
        let (first, last) = if (self.from.1, self.from.0) <= (self.to.1, self.to.0) { (self.from, self.to) } else { (self.to, self.from) };
        (first.1..=last.1).map(|y| (y, if y == first.1 { first.0 } else { self.area.x }, if y == last.1 { last.0 + 1 } else { self.area.end() })).collect()
    }
}

pub fn base64(bytes: &[u8]) -> String {
    const SIGNS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut all = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for part in bytes.chunks(3) {
        let number = u32::from(part[0]) << 16 | u32::from(*part.get(1).unwrap_or(&0)) << 8 | u32::from(*part.get(2).unwrap_or(&0));
        for at in 0..4 {
            all.push(if at > part.len() { '=' } else { char::from(SIGNS[(number >> (18 - 6 * at) & 63) as usize]) });
        }
    }
    all
}

fn is_far() -> bool {
    std::env::var_os("SSH_CONNECTION").is_some() || std::env::var_os("SSH_TTY").is_some()
}
/// By the program of the system, where we are on the person's own computer.
fn put_into_clipboard(text: &str) -> bool {
    use std::io::Write;
    if is_far() {
        return false;
    }
    let programs: &[(&str, &[&str])] = if cfg!(target_os = "macos") { &[("pbcopy", &[])] } else if cfg!(windows) { &[("clip", &[])] } else { &[("wl-copy", &[]), ("xclip", &["-selection", "clipboard"]), ("xsel", &["-ib"])] };
    programs.iter().any(|(program, words)| {
        let child = std::process::Command::new(program).args(*words).stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).spawn();
        child.is_ok_and(|mut child| child.stdin.take().is_some_and(|mut to| to.write_all(text.as_bytes()).is_ok()) && child.wait().is_ok_and(|end| end.success()))
    })
}
/// A picture that was copied, as PNG.
fn copied_picture() -> Option<Vec<u8>> {
    let run = |program: &str, words: &[&str]| std::process::Command::new(program).args(words).stderr(std::process::Stdio::null()).output().ok().filter(|out| out.status.success()).map(|out| out.stdout);
    if is_far() {
        return None;
    }
    if cfg!(target_os = "macos") {
        // It answers as «data PNGf89504E47…».
        let text = String::from_utf8(run("osascript", &["-e", "the clipboard as «class PNGf»"])?).ok()?;
        let hex = text.split_once("PNGf")?.1.trim_end().trim_end_matches('»');
        return (0..hex.len() / 2).map(|at| u8::from_str_radix(hex.get(2 * at..2 * at + 2)?, 16).ok()).collect();
    }
    run("wl-paste", &["-t", "image/png"]).or_else(|| run("xclip", &["-selection", "clipboard", "-t", "image/png", "-o"])).filter(|bytes| bytes.starts_with(b"\x89PNG"))
}

/// What this program keeps by itself: words nobody has been told of, where one was, and its last picture of the lists.
pub fn keep(app: &App) -> Json {
    let mut chats: Vec<&ChatLine> = app.store.chats.values().filter(|chat| chat.archived_at.is_none()).map(Rc::as_ref).collect();
    chats.sort_by(|a, b| b.changed_at.total_cmp(&a.changed_at));
    chats.truncate(120);
    // A terminal with few colours has no other ground than its own, and that was nobody's choice.
    let own = if matches!(app.look.depth, crate::look::Depth::True | crate::look::Depth::Many) { json!(app.look.is_bare) } else { app.kept["ownColours"].clone() };
    let goals: Vec<&GoalLine> = app.store.goals.values().filter(|goal| !matches!(goal.state, GoalState::Done | GoalState::Dropped)).map(Rc::as_ref).collect();
    json!({
        "drafts": app.unsaid(), "unsent": app.store.unsent(), "chat": app.chat, "project": app.new.project, "byProject": app.list.by_project, "opened": app.list.opened, "isDay": app.is_day, "language": words::language(), "palette": app.look.palette, "colours": app.setting("colours"),
        "ownColours": own, "still": app.is_still, "projects": app.store.projects, "chats": chats, "goals": goals, "labels": app.known.agents.values().flat_map(|known| &known.agents).map(|agent| (agent.id.clone(), agent.label.clone())).collect::<HashMap<_, _>>(),
    })
}
/// What another window of ct has written since stays, and what it has sent does not come back.
pub fn with_others(mine: &mut Json, now: &Json, last: &Json) {
    let (known, there) = (last["drafts"].clone(), now["drafts"].clone());
    let names: HashSet<&String> = [&known, &there].into_iter().filter_map(Json::as_object).flat_map(|all| all.keys()).collect();
    for name in names {
        if there[name] != known[name] && mine["drafts"][name] == known[name] {
            match there.get(name) {
                Some(theirs) => mine["drafts"][name] = theirs.clone(),
                None => _ = mine["drafts"].as_object_mut().and_then(|all| all.remove(name)),
            }
        }
    }
    let list = |of: &Json| of["unsent"].as_array().cloned().unwrap_or_default();
    let has = |all: &[Json], one: &Json| all.iter().any(|other| other["id"] == one["id"]);
    let (ours, known) = (list(mine), list(last));
    mine["unsent"] = list(now).into_iter().filter(|one| !has(&ours, one) && !has(&known, one)).chain(ours.clone()).collect();
}
pub fn take_kept(app: &mut App, kept: &Json) {
    let of = |name: &str| kept[name].clone();
    app.kept = json!({ "drafts": kept["drafts"], "unsent": kept["unsent"], "ownColours": kept["ownColours"] });
    app.take_unsaid(&kept["drafts"]);
    app.store.take_unsent(&kept["unsent"]);
    app.store.projects = serde_json::from_value(of("projects")).unwrap_or_default();
    app.store.chats = serde_json::from_value::<Vec<ChatLine>>(of("chats")).unwrap_or_default().into_iter().map(|chat| (chat.id.clone(), Rc::new(chat))).collect();
    app.store.goals = serde_json::from_value::<Vec<GoalLine>>(of("goals")).unwrap_or_default().into_iter().map(|goal| (goal.id.clone(), Rc::new(goal))).collect();
    app.new.project = of("project").as_str().unwrap_or_default().into();
    app.list.by_project = of("byProject") == true;
    app.list.opened = serde_json::from_value(of("opened")).unwrap_or_default();
    app.look.is_bare = of("ownColours") == true;
    app.is_still = of("still") == true;
    let labels: HashMap<Id, String> = serde_json::from_value(of("labels")).unwrap_or_default();
    app.known.agents.insert(String::new(), Agents { agents: labels.into_iter().map(|(id, label)| Agent { id, label, state: "looking".into(), ..Agent::default() }).collect(), first: None, ..Agents::default() });
    if let Some(tag) = of("language").as_str().and_then(words::language_of) {
        words::speak(tag);
    }
    app.look.palette = of("palette").as_u64().map_or(0, |at| at as usize).min(crate::look::made::PALETTES.len() - 1);
    app.is_day = of("isDay") == true;
    app.look.is_day = match of("colours").as_str() { Some("day") => true, Some("night") => false, _ => app.is_day };
    // Whoever comes from the folder of another project means that one, not the chat they were in last.
    let around = wish::around(&app.store.projects, &wish::here()).map(|project| project.id.clone());
    if let Some(project) = &around {
        app.new.project = project.clone();
    }
    if let Some(chat) = of("chat").as_str().filter(|chat| app.store.chats.get(*chat).is_some_and(|line| around.as_ref().is_none_or(|project| line.project_id == *project))) {
        app.chat = Some(chat.into());
        app.store.watch(chat, app.now);
    }
}

pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |time| time.as_millis() as i64)
}
/// The moment of a day of this week by the clock on the wall: so many days from now, at this hour.
fn at_hour(now: i64, days: i64, hour: i64) -> i64 {
    let [_, _, _, h, m, s, ..] = tty::local(now.div_euclid(1000));
    now - (i64::from(h) * 3600 + i64::from(m) * 60 + i64::from(s)) * 1000 - now.rem_euclid(1000) + days * words::DAY + hour * words::HOUR
}
