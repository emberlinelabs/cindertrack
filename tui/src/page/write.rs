//! The message box: what is written, what goes with it, what waits over it, and with which model it goes.

use super::{App, Focus, field::Field, lacks::{machine_in, mends}, menu::{self, Menu, item, plain}, on};
use crate::{
    clean, door,
    keys::{Code, Key},
    look::{FAINT, FIRE, INK, MINUS, Paint, SOFT, Style},
    reply::{Reply, reply_in, reworded, words_of},
    screen::{Canvas, Rect, width},
    shapes::*,
    t,
    text::{Row, Span, cut, draw, lines, span, wide},
    words,
};
use serde_json::json;
use std::path::PathBuf;

/// What goes with one message (`mostAttached`, `protocol/events.ts`).
const MOST_FILES: usize = 12;
const MOST_BYTES: u64 = 12_000_000;
/// So long after the last key the core is told what is written.
const PAUSE: i64 = 400;

/// Where a message goes while the agent works: behind what waits, into the turn at its next step, or it is read at once.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Goes {
    Behind,
    IntoTurn,
    Now,
}

/// What stands in the box of one chat.
#[derive(Default)]
pub struct Draft {
    pub field: Field,
    pub files: Vec<Attachment>,
    /// What the words answer. To the core it goes as a part of them.
    pub answers: Option<Reply>,
    /// Files on their way: their names.
    going: Vec<(u32, String)>,
    /// The core has not been told of this yet; since when.
    ahead: Option<i64>,
    /// What the core still showed when it had taken this one.
    told: Option<f64>,
    /// The time of the core's copy it was written over, and the terminal that wrote it where that was not this one: by these the core knows whether
    /// another device wrote since.
    over: Option<f64>,
    by: Option<Id>,
    /// Which earlier message stands here, counted from the last.
    recalled: Option<usize>,
    pub trouble: Option<String>,
    offers: Offers,
    /// An earlier message that is being changed: its row, and what stood here before.
    pub changing: Option<Changing>,
}
#[derive(Clone)]
pub struct Changing {
    pub item: Id,
    pub at: f64,
    before: (String, Vec<Attachment>),
    pub with_files: bool,
}
impl Draft {
    pub fn is_empty(&self) -> bool {
        self.field.is_empty() && self.files.is_empty()
    }
    /// The words as they are sent, or kept by the core. A command would be none behind another word.
    fn whole(&self) -> String {
        match &self.answers {
            Some(answers) if !self.is_empty() && !self.field.text.starts_with('/') => answers.with(&self.field.text),
            _ => self.field.text.clone(),
        }
    }
    /// Words that come from the core, or back from it.
    fn set_whole(&mut self, text: &str) {
        let (answers, words) = reply_in(text).map_or((None, text), |(answers, words)| (Some(answers), words));
        self.answers = answers;
        if self.field.text != words {
            self.field.set(words.to_string());
        }
    }
}

/// What the list under the hand offers while something is typed.
#[derive(Default)]
struct Offers {
    /// The kind, where its word begins, and the word.
    token: Option<(char, usize, String)>,
    all: Vec<Offer>,
    chosen: usize,
    /// Closed by Esc for as long as the word begins there.
    closed: Option<usize>,
    is_loading: bool,
}
#[derive(Clone)]
struct Offer {
    name: String,
    note: String,
    /// Written in the place of the word.
    words: String,
    does: Option<Does>,
}
#[derive(Clone)]
enum Does {
    Fold,
    Mention(serde_json::Value),
}

/// Our skills, and the words that say what each is for.
const OUR_SKILLS: [(&str, &str); 5] = [("lean", "lean"), ("try-it", "tryIt"), ("read-again", "readAgain"), ("land", "land"), ("explain", "explain")];

/// A file after "@", a command after "/" at the very beginning.
fn token_at(text: &str, caret: usize) -> Option<(char, usize, String)> {
    let before = &text[..caret];
    if let Some(wanted) = before.strip_prefix('/') && !wanted.contains(char::is_whitespace) {
        return Some(('/', 0, wanted.into()));
    }
    let at = before.rfind('@')?;
    // Not in the middle of a word: an address of a mail has the same sign.
    if !before[..at].is_empty() && !before[..at].ends_with(|one: char| one.is_whitespace() || one == '(') {
        return None;
    }
    let wanted = &before[at + 1..];
    match wanted.strip_prefix('"') {
        Some(quoted) if !quoted.contains(['"', '\n']) => Some(('@', at, quoted.into())),
        None if !wanted.contains(char::is_whitespace) => Some(('@', at, wanted.into())),
        _ => None,
    }
}
/// A folder stays open to go on in it; a name with a space stands in quotes.
fn path_as_words(path: &str) -> String {
    let end = if path.ends_with('/') { "" } else { " " };
    match (path.contains(char::is_whitespace), end.is_empty()) {
        (true, true) => format!("@\"{path}"),
        (true, false) => format!("@\"{path}\" "),
        _ => format!("@{path}{end}"),
    }
}

/// Files that were dragged into the window come as their paths, quoted as a shell would want them. Nothing unless all of it is that.
fn dropped(text: &str) -> Option<Vec<PathBuf>> {
    let text = text.trim();
    if !text.starts_with(['/', '\'', '"', '~']) && !text.starts_with("file://") && !(cfg!(windows) && text.get(1..3) == Some(":\\")) {
        return None;
    }
    let mut words: Vec<String> = vec![String::new()];
    let mut quote = None;
    let mut signs = text.chars();
    while let Some(sign) = signs.next() {
        match (quote, sign) {
            (Some(open), sign) if open == sign => quote = None,
            (None, '\'' | '"') => quote = Some(sign),
            (None, '\\') if !cfg!(windows) => words.last_mut().unwrap().push(signs.next()?),
            (None, ' ' | '\n') => words.push(String::new()),
            _ => words.last_mut().unwrap().push(sign),
        }
    }
    let paths: Vec<PathBuf> = words.into_iter().filter(|word| !word.is_empty()).map(|word| match word.strip_prefix("~/") {
        Some(rest) => door::user_home().join(rest),
        None => word.strip_prefix("file://").unwrap_or(&word).into(),
    }).collect();
    (!paths.is_empty() && paths.iter().all(|path| path.is_absolute() && path.is_file())).then_some(paths)
}

fn mime_of(name: &str) -> &'static str {
    match name.rsplit('.').next().unwrap_or_default().to_lowercase().as_str() {
        "png" => "image/png", "jpg" | "jpeg" => "image/jpeg", "gif" => "image/gif", "webp" => "image/webp", "svg" => "image/svg+xml", "pdf" => "application/pdf", "txt" | "md" | "log" => "text/plain", "json" => "application/json", "html" => "text/html",
        _ => "application/octet-stream",
    }
}

/// Why a message cannot go now, and whether it can be sent all the same.
struct Block {
    text: String,
    waits: bool,
    press: Option<(String, super::Press)>,
}

impl App {
    /// The name of the draft that is on the screen.
    pub fn box_name(&self) -> String {
        self.chat.clone().unwrap_or_else(|| format!("new:{}", self.new.project))
    }
    pub fn draft(&mut self) -> &mut Draft {
        let name = self.box_name();
        self.boxes.entry(name).or_default()
    }
    pub(super) fn written(&mut self) {
        let name = self.box_name();
        self.is_ahead(&name);
        self.is_unkept |= self.chat.is_none() || !self.store.is_on;
        self.look_for_offers();
    }
    /// Something is another in this box: the core is told once nobody has typed for a moment.
    fn is_ahead(&mut self, name: &str) {
        let now = self.now;
        let over = self.store.chats.get(name).and_then(|chat| chat.draft.as_ref()).map(|draft| draft.at);
        let draft = self.boxes.entry(name.into()).or_default();
        if draft.ahead.is_none() {
            (draft.over, draft.by) = (over, None);
        }
        draft.ahead = Some(now);
        self.wake_in(PAUSE);
    }

    /// Before what is there: a message that comes back is older than what was typed since.
    pub fn put_ahead(&mut self, name: &str, text: &str, files: Vec<Attachment>) {
        self.take_core_draft(name);
        let draft = self.boxes.entry(name.into()).or_default();
        let (answers, text) = reply_in(text).map_or((None, text), |(answers, words)| (Some(answers), words));
        draft.answers = answers.or(draft.answers.take());
        let all = [text, draft.field.text.as_str()].into_iter().filter(|one| !one.is_empty()).collect::<Vec<_>>().join("\n\n");
        draft.field.set(all);
        draft.files.splice(0..0, files);
        self.is_ahead(name);
    }
    pub fn put_behind(&mut self, name: &str, text: &str) {
        self.take_core_draft(name);
        let draft = self.boxes.entry(name.into()).or_default();
        let all = [draft.field.text.as_str(), text].into_iter().filter(|one| !one.is_empty()).collect::<Vec<_>>().join("\n\n");
        draft.field.set(all);
        self.is_ahead(name);
    }
    /// Takes out again what was put before the rest.
    fn take_out(&mut self, name: &str, text: &str, files: &[Attachment]) {
        let draft = self.boxes.entry(name.into()).or_default();
        if let Some(rest) = draft.field.text.strip_prefix(text).map(|rest| rest.trim_start().to_string()) {
            draft.field.set(rest);
        }
        draft.files.retain(|one| files.iter().all(|file| file.path != one.path));
        self.is_ahead(name);
    }

    /// The core's copy counts when nothing newer stands here: so what was written on the phone is here too.
    pub fn take_core_draft(&mut self, chat: &str) {
        let Some(line) = self.store.chats.get(chat).cloned() else { return };
        let draft = self.boxes.entry(chat.into()).or_default();
        let at = line.draft.as_ref().map(|draft| draft.at);
        if draft.ahead.is_some() || draft.told == at || draft.changing.is_some() {
            return;
        }
        draft.told = at;
        let (text, files) = line.draft.as_ref().map(|draft| (draft.text.clone(), draft.files.clone())).unwrap_or_default();
        // Without words the core knows nothing of what they are to answer.
        if line.draft.is_some() || !draft.is_empty() {
            draft.set_whole(&text);
        }
        draft.files = files;
    }
    /// Tells the core what is written, once nobody has typed for a moment. `all`: now, for we are leaving.
    pub fn tell_drafts(&mut self, all: bool) {
        let now = self.now;
        let mut due = Vec::new();
        let mut next = None;
        for (name, draft) in &mut self.boxes {
            let Some(since) = draft.ahead.filter(|_| !name.starts_with("new:") && draft.changing.is_none()) else { continue };
            if !all && now - since < PAUSE {
                next = Some(PAUSE - (now - since));
            } else if self.store.is_on {
                due.push(json!({ "type": "draft", "chatId": name, "text": draft.whole(), "files": draft.files, "by": draft.by.as_ref().unwrap_or(&self.own_id), "over": draft.over, "age": (now - since).max(0) }));
                (draft.ahead, draft.told) = (None, self.store.chats.get(name).and_then(|chat| chat.draft.as_ref()).map(|draft| draft.at));
            }
        }
        if let Some(next) = next {
            self.wake_in(next);
        }
        for action in due {
            self.act(action);
        }
    }
    /// Newer words from another device stand in the core: they come into the box, and what was written here lies among the drafts put aside.
    pub fn older_draft(&mut self, chat: &str, why: String) {
        // Written on since: that is newer again, and is told by itself.
        let Some(draft) = self.boxes.get_mut(chat).filter(|draft| draft.ahead.is_none()) else { return };
        let had_words = !draft.is_empty();
        draft.told = None;
        self.take_core_draft(chat);
        if had_words {
            self.say(why, false);
        }
    }
    /// Nobody knows whether the core has it: it is told once more.
    pub fn untold(&mut self, name: &str) {
        let now = self.now;
        if let Some(draft) = self.boxes.get_mut(name) {
            draft.ahead.get_or_insert(now);
        }
    }
    /// What the core has not been told, to be kept here.
    pub fn unsaid(&self) -> serde_json::Value {
        let all = self.boxes.iter().filter(|(name, draft)| (draft.ahead.is_some() || name.starts_with("new:") || self.store.is_draft_on_its_way(name)) && !draft.is_empty() && draft.changing.is_none());
        all.map(|(name, draft)| (name.clone(), json!({ "text": draft.whole(), "files": draft.files, "by": draft.by.as_ref().unwrap_or(&self.own_id), "over": draft.over, "at": draft.ahead }))).collect::<serde_json::Map<_, _>>().into()
    }
    pub fn take_unsaid(&mut self, kept: &serde_json::Value) {
        for (name, one) in kept.as_object().into_iter().flatten() {
            let draft = self.boxes.entry(name.clone()).or_default();
            draft.set_whole(one["text"].as_str().unwrap_or_default());
            draft.files = serde_json::from_value(one["files"].clone()).unwrap_or_default();
            (draft.over, draft.by) = (one["over"].as_f64(), one["by"].as_str().map(Into::into));
            draft.ahead = Some(one["at"].as_i64().unwrap_or(self.now).min(self.now - PAUSE));
        }
    }

    fn block(&mut self) -> Option<Block> {
        let (at, machine) = { let project = self.project_id(); (self.agents_at(&project), self.machine_of(&project)) };
        // What an agent lacks, it lacks where it runs.
        let machine = machine.filter(|_| at.is_some());
        let says = |text: String| Some(Block { text, waits: false, press: None });
        let line = self.chat.as_ref().and_then(|chat| self.store.chats.get(chat));
        let project = self.store.project(line.map_or(&self.new.project, |line| &line.project_id));
        let Some(project) = project else { return if self.store.has_lists { says(t!("box.noProject")) } else { None } };
        if project.missing {
            return says(t!("box.missingFolder", path = line.map_or(&project.path, |line| &line.folder)));
        }
        let agent = self.agent();
        if let (None, None, Some(known)) = (line, agent, self.known.agents.get(&project.id)) {
            let is_looking = known.agents.iter().any(|agent| agent.state == "looking");
            let again = || (t!("box.lookAgain"), on({ let machine = machine_in(&project.id).map(str::to_string); move |app: &mut App| app.look_again(machine.as_deref(), None) }));
            return Some(Block { text: t!(if is_looking { "frame.lookingForAgents" } else { "frame.noAgents" }), waits: false, press: (!is_looking).then(again) });
        }
        if let Some(agent) = agent.filter(|agent| agent.state != "looking") {
            if !agent.installed || agent.signed_in == Some(false) {
                let (what, there) = if agent.installed { ("box.signedOutAgent", "settings.machineThere.signedOutAgent") } else { ("box.missingAgent", "settings.machineThere.missingAgent") };
                let text = match &machine {
                    Some(machine) => t!(there, agent = &agent.label, machine = machine),
                    None => t!(what, agent = &agent.label),
                };
                let id = agent.id.clone();
                // Mended in a terminal of that computer where the core can, and looked at anew once one comes out of it.
                if let Some((does, command)) = mends(agent) {
                    let label = match (does, &at) {
                        ("sign-in", _) => t!("frame.signInAgent"),
                        (_, Some(_)) => t!("settings.machineThere.install", agent = &agent.label),
                        (_, None) => t!("settings.agent.install", agent = &agent.label),
                    };
                    let (text, command) = (format!("{text} {command}"), command.to_string());
                    return Some(Block { text, waits: false, press: Some((label, on(move |app: &mut App| app.mend_agent(at.as_deref(), &id, does, &command)))) });
                }
                let to_do = agent.to_do.as_ref().and_then(|to_do| to_do.command.clone()).map(|command| format!(" {} {command}", t!("box.runThis"))).unwrap_or_default();
                return Some(Block { text: text + &to_do, waits: false, press: Some((t!("box.lookAgain"), on(move |app: &mut App| app.look_again(at.as_deref(), Some(&id))))) });
            }
        }
        // Without a line nobody knows which agent a new chat would have, so nothing of it waits.
        let agent = agent?;
        if !self.store.is_on {
            return Some(Block { text: t!("box.away"), waits: true, press: None });
        }
        let payer = super::payer(&agent.id, &self.options());
        let over: Vec<&Meter> = self.known.plan.iter().flat_map(|plan| &plan.agents).filter(|one| one.adapter == payer).flat_map(|one| &one.meters).filter(|meter| meter.blocked && meter.only.is_none() && meter.resets_at.is_none_or(|at| at > self.now as f64)).collect();
        let asks = |line: &ChatLine, is_on: bool| {
            let chat = line.id.clone();
            // What takes it back comes in the place of the other one, and the second of two presses in a row is not for it.
            on(move |app: &mut App| if app.now - app.answered_at >= super::ask::GUARD {
                app.answered_at = app.now;
                app.act(json!({ "type": "go-on-after-limit", "chatId": chat, "on": is_on }));
            })
        };
        // It waits a little longer than the limit lasts.
        if let Some((line, at)) = line.and_then(|line| Some((line, line.goes_on_at?))) {
            return Some(Block { text: t!("box.limitGoesOn", agent = &agent.label, time = words::moment(at as i64, self.now)), waits: true, press: Some((t!("frame.leaveIt"), asks(line, false))) });
        }
        if over.is_empty() {
            return None;
        }
        let until = over.iter().map(|meter| meter.resets_at).collect::<Option<Vec<f64>>>().and_then(|all| all.into_iter().reduce(f64::max));
        // Of a helper its parent decides what becomes of the rest.
        let press = line.filter(|line| line.helper.is_none() && self.held(line).flatten().is_some()).map(|line| (t!("box.goOnThen"), asks(line, true)));
        Some(Block { text: until.map_or_else(|| t!("box.limitOpen", agent = &agent.label), |until| t!("box.limit", agent = &agent.label, time = words::moment(until as i64, self.now))), waits: true, press })
    }

    fn is_working(&self) -> bool {
        self.chat.as_ref().and_then(|chat| self.store.chats.get(chat)).is_some_and(|line| matches!(line.state, ChatState::Working | ChatState::Asking))
    }

    /// Whether the agent that works here can be made to read a message at once.
    fn can_now(&self) -> bool {
        self.is_working() && self.agent().is_some_and(|agent| agent.abilities.now)
    }
    /// Sends what is written: at once, behind what waits, or into the turn that runs.
    pub fn send(&mut self, goes: Goes, later: Option<Later>) {
        // Without a project nothing can go: the same key goes on to it, and the words come along.
        if self.chat.is_none() && self.store.has_lists && self.store.project(&self.new.project).is_none() && !self.draft().is_empty() {
            return self.open_projects();
        }
        // The same for an agent one is not signed in to: that can be done here.
        let signed_out = self.agent().filter(|agent| agent.state != "looking" && agent.installed && agent.signed_in == Some(false)).map(|agent| agent.id.clone());
        if let Some(agent) = signed_out.filter(|_| !self.draft().is_empty()) {
            return self.open_agent(&agent);
        }
        if self.draft().is_empty() || !self.draft().going.is_empty() || self.block().is_some_and(|block| !block.waits) {
            return;
        }
        let can = match goes {
            Goes::Behind => false,
            Goes::IntoTurn => self.is_working() && self.agent().is_some_and(|agent| agent.abilities.steer),
            Goes::Now => self.can_now(),
        };
        self.show_asked();
        // Written down as they are, they would stand in the next box as well.
        self.is_unkept |= self.chat.is_none();
        // The core still has these words as a draft: until it knows that nothing is left of them, what it says of the box does not count.
        let name = self.box_name();
        self.is_ahead(&name);
        let draft = self.draft();
        let text = draft.whole().trim_end().to_string();
        draft.field.take();
        draft.answers = None;
        let files = std::mem::take(&mut draft.files);
        (draft.recalled, draft.trouble) = (None, None);
        draft.offers = Offers::default();
        // A command is a turn of its own: in the middle of one the agent would read it as words.
        let steers = can && later.is_none() && !text.starts_with('/');
        let message = Outgoing { id: door::new_id(), text, files, later, ..Outgoing::default() };
        let Some(chat) = self.chat.clone() else { return self.begin_chat(message) };
        if let Some(changing) = self.draft().changing.take() {
            return self.send_again(&chat, changing, message);
        }
        let mut action = json!({ "type": if steers { "steer" } else { "send" }, "chatId": chat, "message": message });
        if steers && goes == Goes::Now {
            action["now"] = json!(true);
        }
        if self.act(action).is_none() {
            // Into this turn is only now: without a line the words come back.
            self.put_ahead(&chat, &message.text, message.files);
            return;
        }
        if let Some(talk) = self.talks.get_mut(&chat) {
            talk.to_end();
        }
    }

    pub fn begin_chat(&mut self, message: Outgoing) {
        let Some(agent) = self.agent().map(|agent| agent.id.clone()) else {
            let name = self.box_name();
            return self.put_ahead(&name, &message.text, message.files);
        };
        let chat = door::id_beside(&self.new.project, &self.new.id);
        let mut action = json!({ "type": "chat-begin", "chatId": chat, "projectId": self.new.project, "adapter": agent, "options": self.options(), "message": message, "ownFolder": self.new.own_folder });
        if self.new.own_folder && let Some(from) = &self.new.from {
            action["from"] = json!(from);
        }
        if let Some((_, level)) = self.new.level.take().filter(|(project, _)| *project == self.new.project) {
            match level.strip_prefix(super::draw_new::FLOW) {
                Some(id) => action["workflow"] = json!(id),
                None => action["level"] = json!(level),
            }
        }
        self.act(action);
        self.new.id = door::new_id();
        self.open_chat(&chat);
    }
    /// The chat was not begun: its words are back, and one is where one was.
    pub fn not_begun(&mut self, action: &serde_json::Value, why: String) {
        let chat = action["chatId"].as_str().unwrap_or_default().to_string();
        let project = action["projectId"].as_str().unwrap_or_default().to_string();
        let message: Outgoing = serde_json::from_value(action["message"].clone()).unwrap_or_default();
        self.store.drop_waiting(&chat, &message.id);
        let name = format!("new:{project}");
        self.put_ahead(&name, &message.text, message.files);
        self.boxes.get_mut(&name).unwrap().trouble = Some(t!("box.notDone", reason = why));
        let level = action["workflow"].as_str().map(|id| format!("{}{id}", super::draw_new::FLOW)).or_else(|| action["level"].as_str().map(str::to_string));
        self.new.level = level.map(|level| (project.clone(), level));
        if self.chat.as_ref() == Some(&chat) {
            self.new.project = project;
            self.open_new();
        }
    }

    /// First back to before the message that was changed. Should that be refused, nothing has happened and its words are here again.
    fn send_again(&mut self, chat: &str, changing: Changing, message: Outgoing) {
        let (item, with_files) = (changing.item.clone(), changing.with_files);
        let sends = on({
            let (chat, message, before) = (chat.to_string(), message.clone(), changing.before.clone());
            move |app| {
                app.act(json!({ "type": "send", "chatId": chat, "message": message }));
                app.put_ahead(&chat, &before.0, before.1.clone());
            }
        });
        let not = on({
            let chat = chat.to_string();
            move |app| app.change_on(&chat, &changing, &message)
        });
        self.go_back(chat, &item, with_files, sends, Some(not));
    }
    /// The message is being changed as before, with the words it had by then. Where something else was begun in its box meanwhile, all of it stands there.
    fn change_on(&mut self, chat: &str, changing: &Changing, message: &Outgoing) {
        let draft = self.boxes.entry(chat.into()).or_default();
        if draft.is_empty() && draft.changing.is_none() {
            draft.set_whole(&message.text);
            draft.files = message.files.clone();
            draft.changing = Some(changing.clone());
            return;
        }
        self.put_ahead(chat, &message.text, message.files.clone());
        self.put_behind(chat, &changing.before.0);
        self.boxes.entry(chat.into()).or_default().files.extend(changing.before.1.clone());
    }
    pub fn change_message(&mut self, item: &Item) {
        let Body::Words(words) = &item.body else { return };
        let (text, files) = (words.text.clone(), words.files.clone());
        let draft = self.draft();
        let before = draft.changing.take().map_or_else(|| (draft.whole(), draft.files.clone()), |old| old.before);
        draft.changing = Some(Changing { item: item.id.clone(), at: item.at, before, with_files: false });
        draft.set_whole(&text);
        draft.files = files;
        self.focus = Focus::Box;
    }
    /// The next message of this chat answers this one.
    pub fn reply_to(&mut self, answers: Reply) {
        self.draft().answers = Some(answers);
        self.written();
        self.focus = Focus::Box;
    }

    pub fn stop(&mut self) {
        if let Some(chat) = self.chat.clone() {
            self.act(json!({ "type": "stop", "chatId": chat }));
        }
    }

    /// What was sent before, from the empty box: up is older, down is newer, and below the newest it is empty again. As far back as the talk is loaded, as in the page.
    fn recall(&mut self, by: isize) -> bool {
        let Some(view) = self.chat.as_ref().and_then(|chat| self.store.view(chat)) else { return false };
        let mut sent: Vec<String> = view.rows.values().rev().filter_map(|item| match &item.body {
            Body::Words(words) if words.who == Who::Person && words.from.is_none() && !words_of(&words.text).trim().is_empty() => Some(words_of(&words.text).to_string()),
            _ => None,
        }).collect();
        sent.dedup();
        let draft = self.draft();
        let at = draft.recalled.map_or(-1, |at| at as isize) + by;
        if at < -1 || at >= sent.len() as isize {
            return false;
        }
        draft.recalled = usize::try_from(at).ok();
        draft.field.set(draft.recalled.map_or(String::new(), |at| sent[at].clone()));
        if by > 0 {
            draft.field.caret = 0;
        }
        self.written();
        true
    }

    /// The keys of the box. False: they are for the whole window.
    pub fn press_box(&mut self, key: Key) -> bool {
        if self.press_offers(key) {
            return true;
        }
        let needs_mod = self.setting("sendWith").as_str() == Some("mod-enter");
        let is_working = self.is_working();
        match key.code {
            Code::Enter => {
                let draft = self.draft();
                // A backslash before Enter makes a new line in every terminal.
                if draft.field.text[..draft.field.caret].ends_with('\\') && !key.ctrl {
                    let caret = draft.field.caret;
                    draft.field.replace(caret - 1, caret, "\n");
                    self.written();
                } else if key.shift || (key.alt && !needs_mod) || (needs_mod && !key.ctrl && !key.alt) {
                    draft.field.insert("\n");
                    self.written();
                } else {
                    self.send(if key.ctrl && is_working && !needs_mod { Goes::IntoTurn } else { Goes::Behind }, None);
                }
            }
            Code::Char('j') if key.ctrl => {
                self.draft().field.insert("\n");
                self.written();
            }
            // Into this turn, where Ctrl+Enter cannot be told from Enter.
            Code::Char('t') if key.ctrl && is_working => self.send(Goes::IntoTurn, None),
            Code::Char('t') if key.alt && self.can_now() => self.send(Goes::Now, None),
            Code::Char('v') if key.ctrl => self.paste_picture(),
            Code::Tab if key.shift => self.open_permission(),
            Code::Esc => {
                if self.draft().changing.is_some() {
                    let draft = self.draft();
                    let before = draft.changing.take().unwrap().before;
                    draft.set_whole(&before.0);
                    draft.files = before.1;
                } else if is_working && self.now - self.escaped_at > 500 {
                    self.stop();
                } else {
                    return false;
                }
            }
            Code::Up if !key.shift && !key.alt && !key.ctrl && (self.draft().field.text.is_empty() || self.draft().recalled.is_some()) && self.draft().field.caret == 0 => {
                if let Some(last) = self.queue().last().filter(|_| self.draft().recalled.is_none()) {
                    self.open_queue(&last.id);
                } else {
                    return self.recall(1);
                }
            }
            Code::Down if !key.shift && self.draft().recalled.is_some() && self.draft().field.caret == self.draft().field.text.len() => return self.recall(-1),
            Code::Backspace if self.draft().field.text.is_empty() && !self.draft().files.is_empty() => {
                self.draft().files.pop();
                self.written();
            }
            Code::Backspace if self.draft().field.text.is_empty() && self.draft().answers.is_some() => {
                self.draft().answers = None;
                self.written();
            }
            _ => {
                let before = self.draft().field.text.len();
                if !self.draft().field.press(key) {
                    return false;
                }
                // Moving through what was sent does not change it.
                if self.draft().field.text.len() != before {
                    self.draft().recalled = None;
                    self.written();
                } else {
                    self.look_for_offers();
                }
            }
        }
        true
    }

    pub fn paste_box(&mut self, text: &str) {
        if let Some(paths) = dropped(text) {
            for path in paths {
                self.attach_file(path);
            }
            return;
        }
        // Copied pictures have no words: some terminals say then that nothing was pasted.
        if text.trim().is_empty() {
            return self.paste_picture();
        }
        let text = clean::text(text);
        if text.encode_utf16().count() >= crate::look::made::LONG_FROM {
            return self.attach("Pasted text.txt".into(), "text/plain", text.into_bytes());
        }
        self.draft().field.insert(&text);
        self.written();
    }

    pub fn attach_file(&mut self, path: PathBuf) {
        let name = path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
        // A picture is made smaller first; anything else goes as it is.
        if std::fs::metadata(&path).is_ok_and(|about| about.len() > if mime_of(&name).starts_with("image/") { 10 * MOST_BYTES } else { MOST_BYTES }) {
            self.draft().trouble = Some(t!("state.with", what = name, more = t!("box.tooLarge", size = words::bytes(MOST_BYTES as f64))));
            return;
        }
        match std::fs::read(&path) {
            Ok(bytes) => self.attach(name.clone(), mime_of(&name), bytes),
            Err(error) => self.draft().trouble = Some(format!("{name}: {error}")),
        }
    }
    fn attach(&mut self, name: String, mime: &str, bytes: Vec<u8>) {
        if self.draft().files.len() + self.draft().going.len() >= MOST_FILES {
            self.draft().trouble = Some(t!("box.tooMany", count = MOST_FILES));
            return;
        }
        if mime.starts_with("image/") && self.agent().is_some_and(|agent| !agent.abilities.images) {
            let agent = self.agent().map(|agent| agent.label.clone()).unwrap_or_default();
            self.draft().trouble = Some(t!("box.noPictures", agent = agent));
            return;
        }
        let ticket = self.ticket();
        let of = self.box_name();
        let chat = self.chat.clone().unwrap_or_else(|| door::id_beside(&self.new.project, &self.new.id));
        self.draft().going.push((ticket, name.clone()));
        let (door, mime, called) = (self.door.clone(), mime.to_string(), name.clone());
        self.later(move || {
            let (called, mime, bytes) = crate::pictures::smaller(called, mime, bytes);
            if bytes.len() as u64 > MOST_BYTES {
                return Err(door::Refused::new("too-large", t!("box.tooLarge", size = words::bytes(MOST_BYTES as f64))));
            }
            door.send(&format!("/api/chats/{chat}/files?name={}&mime={}", door::quoted(&called), door::quoted(&mime)), &bytes)
        }, move |app, answer| {
            let now = app.now;
            let Some(draft) = app.boxes.get_mut(&of) else { return };
            // Taken away while it was on its way.
            let Some(at) = draft.going.iter().position(|(one, _)| *one == ticket) else { return };
            draft.going.remove(at);
            match answer.and_then(|file| serde_json::from_value::<Attachment>(file).map_err(|_| door::Refused::default())) {
                Ok(file) => {
                    draft.files.push(file);
                    draft.ahead = Some(now);
                    app.wake_in(PAUSE);
                }
                Err(why) => draft.trouble = Some(t!("state.with", what = name, more = if why.code == "too-large" { words::said(&why.text) } else { t!("box.notUploaded") })),
            }
        });
    }
    /// The picture that was copied, which no terminal hands over: the system is asked for it.
    fn paste_picture(&mut self) {
        let of = self.box_name();
        self.later(super::copied_picture, move |app, bytes| {
            if app.box_name() != of {
                return;
            }
            match bytes {
                Some(bytes) => app.attach(format!("{}.png", t!("tui.picture")), "image/png", bytes),
                None => app.say(t!("tui.nothingCopied"), false),
            }
        });
    }

    // What is offered while one types

    fn look_for_offers(&mut self) {
        let project = self.project_id();
        let chat = self.chat.clone();
        let draft = self.draft();
        let token = token_at(&draft.field.text, draft.field.caret);
        if draft.offers.closed.is_some() && draft.offers.closed != token.as_ref().map(|(_, at, _)| *at) {
            draft.offers.closed = None;
        }
        if draft.offers.token == token || draft.offers.closed.is_some() {
            return;
        }
        draft.offers.token = token.clone();
        draft.offers.chosen = 0;
        let Some((kind, _, wanted)) = token else {
            draft.offers.all.clear();
            return;
        };
        draft.offers.is_loading = true;
        if kind == '/' {
            return self.offer_commands(&wanted);
        }
        let of = self.box_name();
        let query = chat.as_ref().map(|chat| format!("&chat={chat}")).unwrap_or_default();
        let (mut presets, others) = (self.presets_like(&wanted), self.others_like(&wanted));
        presets.extend(self.skills_like(&wanted));
        let asked = wanted.clone();
        self.get(format!("/api/projects/{project}/files/names?find={}{query}", door::quoted(&wanted)), move |app, answer: Result<Names, _>| {
            let Some(draft) = app.boxes.get_mut(&of) else { return };
            // Something else is wanted by now.
            if draft.offers.token.as_ref().is_none_or(|(kind, _, wanted)| *kind != '@' || *wanted != asked) {
                return;
            }
            let files = answer.unwrap_or_default().hits.into_iter().take(20).map(|hit| {
                let whole = if hit.kind == "folder" && !hit.path.ends_with('/') { format!("{}/", hit.path) } else { hit.path };
                let at = whole.trim_end_matches('/').rfind('/').map_or(0, |at| at + 1);
                Offer { name: whole[at..].into(), note: whole[..at].into(), words: path_as_words(&whole), does: None }
            });
            draft.offers.all = presets.into_iter().chain(files).chain(others).collect();
            // The keys may have moved on in the list before, which was longer.
            draft.offers.chosen = 0;
            draft.offers.is_loading = false;
        });
    }
    /// Over the files, of which there are many. A helper begins none itself. Where the slug is only an id, the name is written.
    fn presets_like(&self, wanted: &str) -> Vec<Offer> {
        if self.chat.as_ref().and_then(|chat| self.store.chats.get(chat)).is_some_and(|chat| chat.parent_chat_id.is_some()) {
            return vec![];
        }
        let wanted = plain(wanted);
        let all = self.known.agents.get(&self.project_id()).map_or(&[][..], |known| &known.presets);
        all.iter().filter(|one| one.gone.is_none()).filter_map(|one| {
            let slug = one.slug.as_ref().filter(|slug| (**slug != one.id && slug.contains(&wanted)) || plain(&one.name).contains(&wanted))?;
            let note = if one.note.is_empty() { t!("box.presets.one") } else { t!("state.with", what = t!("box.presets.one"), more = clean::line(&one.note)) };
            let words = if *slug == one.id { format!("@\"{}\" ", clean::line(&one.name)) } else { format!("@{} ", clean::line(slug)) };
            Some(Offer { name: clean::line(&one.name), note, words, does: None })
        }).collect()
    }
    /// A preset of the person is called so, and is meant first; a helper's chat has none.
    fn is_preset(&self, slug: &str) -> bool {
        let is_helper = self.chat.as_ref().and_then(|chat| self.store.chats.get(chat)).is_some_and(|chat| chat.parent_chat_id.is_some());
        !is_helper && self.known.agents.get(&self.project_id()).is_some_and(|known| known.presets.iter().any(|one| one.slug.as_deref() == Some(slug)))
    }
    /// Our skills by how their names begin, also those that are off; a preset of that name is meant first.
    fn skills_like(&self, wanted: &str) -> Vec<Offer> {
        let wanted = plain(wanted);
        OUR_SKILLS.into_iter().filter(|(id, _)| !wanted.is_empty() && id.starts_with(&wanted) && !self.is_preset(id)).map(|(id, key)| {
            Offer { name: id.into(), note: format!("{}. {}", t!("tui.ourSkill"), t!(&format!("box.skills.{key}"))), words: format!("@{id} "), does: None }
        }).collect()
    }
    /// Other chats and goals by their titles, after the files.
    fn others_like(&self, wanted: &str) -> Vec<Offer> {
        if wanted.contains('/') || self.chat.is_none() {
            return vec![];
        }
        let wanted = plain(wanted);
        let mut chats: Vec<_> = self.store.chats.values().filter(|chat| chat.archived_at.is_none() && Some(&chat.id) != self.chat.as_ref() && plain(&chat.title).contains(&wanted)).collect();
        chats.sort_by(|a, b| b.changed_at.total_cmp(&a.changed_at));
        let mut goals: Vec<_> = self.store.goals.values().filter(|goal| plain(&goal.title).contains(&wanted)).collect();
        goals.sort_by(|a, b| b.changed_at.total_cmp(&a.changed_at));
        let offer = |title: &str, note: String, what| Offer { name: clean::line(title), note, words: format!("@“{}” ", clean::line(title)), does: Some(Does::Mention(what)) };
        chats.iter().take(3).map(|chat| offer(&chat.title, t!("box.otherChat"), json!({ "chatId": chat.id }))).chain(goals.iter().take(3).map(|goal| offer(&goal.title, t!("goal.one"), json!({ "goalId": goal.id })))).collect()
    }
    fn offer_commands(&mut self, wanted: &str) {
        let Some(agent) = self.agent().map(|agent| agent.id.clone()) else { return };
        let project = self.project_id();
        let key = format!("{agent} {project}");
        let Some(known) = self.known.commands.get(&key).cloned() else {
            // Asking for commands starts the agent's program, so it is done once, and only when somebody wants one.
            self.get(format!("/api/agents/{}/commands?project={}", door::quoted(&agent), door::quoted(&project)), move |app, answer: Result<Commands, _>| {
                app.known.commands.insert(key, answer.unwrap_or_default().commands);
                app.draft().offers.token = None;
                app.look_for_offers();
            });
            return;
        };
        let folds = self.chat.is_some() && self.agent().is_some_and(|agent| agent.abilities.fold) && !known.iter().any(|one| one.name == "compact");
        let own = folds.then(|| Offer { name: "/compact".into(), note: t!("box.compact"), words: String::new(), does: Some(Does::Fold) });
        let theirs = known.iter().map(|one| {
            let sent = one.sent.clone().unwrap_or_else(|| format!("/{}", one.name));
            Offer { note: [one.hint.clone().unwrap_or_default(), one.note.clone().unwrap_or_default()].join(" ").trim().to_string(), words: format!("{sent} "), name: sent, does: None }
        });
        let ours = OUR_SKILLS.into_iter().filter(|(id, _)| !self.is_preset(id)).map(|(id, key)| {
            Offer { name: format!("/{id}"), note: format!("{}. {}", t!("tui.ourSkill"), t!(&format!("box.skills.{key}"))), words: format!("@{id} "), does: None }
        });
        // The name begins with it, then holds it, then its letters stand in the note.
        let letters = plain(wanted);
        let rate = |offer: &Offer| {
            let name = plain(offer.name.trim_start_matches('/'));
            if name.starts_with(&letters) { 0 } else if name.contains(&letters) { 1 } else if letters.len() > 2 && plain(&offer.note).contains(&letters) { 2 } else { 3 }
        };
        let mut all: Vec<Offer> = own.into_iter().chain(theirs).chain(ours).filter(|offer| rate(offer) < 3).collect();
        all.sort_by_key(rate);
        let offers = &mut self.draft().offers;
        (offers.all, offers.is_loading) = (all, false);
    }

    fn press_offers(&mut self, key: Key) -> bool {
        let draft = self.draft();
        let count = draft.offers.all.len();
        if draft.offers.token.is_none() || draft.offers.closed.is_some() {
            return false;
        }
        // The words were put there by something else, or a click went elsewhere in them: what is offered belongs to a word that is gone.
        if draft.offers.token != token_at(&draft.field.text, draft.field.caret) {
            draft.offers = Offers::default();
            return false;
        }
        match key.code {
            Code::Esc if count > 0 || draft.offers.is_loading => {
                draft.offers.closed = draft.offers.token.as_ref().map(|(_, at, _)| *at);
                draft.offers.all.clear();
                self.escaped_at = self.now;
            }
            Code::Down if count > 0 && !key.shift => draft.offers.chosen = (draft.offers.chosen + 1) % count,
            Code::Up if count > 0 && !key.shift => draft.offers.chosen = (draft.offers.chosen + count - 1) % count,
            Code::Enter | Code::Tab if count > 0 && !key.shift && !key.ctrl && !key.alt => {
                // A command that is written out is sent, and not written once more.
                let offer = &draft.offers.all[draft.offers.chosen];
                if key.code == Code::Enter && offer.does.is_none() && draft.field.text.trim_end() == offer.words.trim_end() {
                    return false;
                }
                self.take_offer(self.boxes[&self.box_name()].offers.chosen);
            }
            _ => return false,
        }
        true
    }
    fn take_offer(&mut self, at: usize) {
        let draft = self.draft();
        let (Some(offer), Some((_, from, _))) = (draft.offers.all.get(at).cloned(), draft.offers.token.clone()) else { return };
        let caret = draft.field.caret;
        if draft.offers.token != token_at(&draft.field.text, caret) {
            draft.offers = Offers::default();
            return;
        }
        let words = if draft.field.text[caret..].starts_with(' ') { offer.words.trim_end_matches(' ') } else { &offer.words };
        draft.field.replace(from, caret, words);
        draft.offers = Offers::default();
        self.written();
        match offer.does {
            Some(Does::Fold) => {
                let chat = self.chat.clone();
                self.act(json!({ "type": "fold", "chatId": chat }));
            }
            Some(Does::Mention(what)) => {
                let Some(chat) = self.chat.clone() else { return };
                self.post(format!("/api/chats/{chat}/mention"), what, move |app, answer: Result<Attachment, _>| match answer {
                    Ok(file) => app.boxes.entry(chat.clone()).or_default().files.push(file),
                    Err(error) => app.say(t!("box.notDone", reason = words::said(&error.text)), true),
                });
            }
            None => {}
        }
    }

    // What waits over the box

    pub fn queue(&self) -> Vec<Outgoing> {
        let Some(line) = self.chat.as_ref().and_then(|chat| self.store.chats.get(chat)) else { return vec![] };
        let going = super::talk::going_now(line).map(|message| message.id.clone());
        line.queue.iter().filter(|message| Some(&message.id) != going.as_ref()).cloned().collect()
    }
    /// Only once the core has let go of it: else it would stand in the box and be sent as well.
    pub fn take_back(&mut self, chat: &str, message: &str) {
        // What no line has carried is only here. Of all else the core may have it already, and only it can give it back.
        if self.store.waiting(chat).iter().any(|one| one.message.id == message) && !self.store.was_sent(message) {
            if let Some(back) = self.store.drop_waiting(chat, message) {
                self.put_ahead(chat, &back.text, back.files);
            }
            return;
        }
        self.act(json!({ "type": "queue-take-back", "chatId": chat, "messageId": message }));
    }
    fn is_given(&self, message: &str) -> bool {
        self.chat.as_ref().and_then(|chat| self.store.chats.get(chat)).is_some_and(|line| line.given.iter().any(|id| id == message))
    }
    /// By its name: the queue may have moved on since the line that was pressed was drawn.
    fn open_queue(&mut self, id: &str) {
        let queue = self.queue();
        let (Some(at), Some(chat)) = (queue.iter().position(|one| one.id == id), self.chat.clone()) else { return };
        let (message, id) = (queue[at].clone(), id.to_string());
        let does = |action: serde_json::Value| move |app: &mut App| _ = app.act(action.clone());
        let mut items = Vec::new();
        let is_given = self.is_given(&id);
        // A command is a turn of its own, and what was given a time waits for it.
        let goes_into = !message.text.starts_with('/') && message.later.is_none();
        if goes_into && !is_given && self.is_working() && self.agent().is_some_and(|agent| agent.abilities.steer) {
            items.push(item(t!("box.steerNow"), does(json!({ "type": "steer", "chatId": chat, "message": message }))));
        }
        if goes_into && self.can_now() {
            items.push(item(t!("box.now"), does(json!({ "type": "steer", "chatId": chat, "message": message, "now": true }))));
        }
        // The agent has it already, and reads it at its next step.
        if is_given {
            if self.agent().is_some_and(|agent| agent.abilities.takes_back) {
                items.push(item(t!("box.takeBack"), move |app| app.take_back(&chat, &id)));
            }
            if items.is_empty() {
                return self.say(t!("box.readsNext"), false);
            }
            return self.open_menu(Menu::new(cut(&clean::line(words_of(&message.text)), 60), items));
        }
        let (of, text) = (id.clone(), message.text.clone());
        let chat_id = chat.clone();
        items.push(item(t!("box.edit"), move |app| {
            let (chat, id) = (chat_id.clone(), of.clone());
            app.holds = Some((chat.clone(), id.clone(), 0));
            let was = text.clone();
            app.open_menu(Menu::prompt(t!("box.edit"), words_of(&text), "", move |app, text| {
                // Changing it lets go of it as well.
                app.holds = None;
                app.act(json!({ "type": "queue-change", "chatId": chat, "messageId": id, "text": reworded(&was, text) }));
            }).named("rewrite"));
        }));
        let (chat_id, of) = (chat.clone(), id.clone());
        items.push(item(t!("box.takeBack"), move |app| app.take_back(&chat_id, &of)));
        // A command or a reply goes as a message of its own.
        let is_alone = |message: &Outgoing| message.text.starts_with('/') || reply_in(&message.text).is_some();
        if at > 0 && !is_alone(&message) && !is_alone(&queue[at - 1]) {
            items.push(item(t!("box.join"), does(json!({ "type": "queue-join", "chatId": chat, "messageId": id }))));
        }
        // By its place in the whole queue, in which the one that is just going counts too.
        let place = self.store.chats.get(&chat).and_then(|line| line.queue.iter().position(|one| one.id == id)).unwrap_or(at);
        if at > 0 {
            items.push(item(t!("box.up"), does(json!({ "type": "queue-move", "chatId": chat, "messageId": id, "to": place - 1 }))));
        }
        if at + 1 < queue.len() {
            items.push(item(t!("box.down"), does(json!({ "type": "queue-move", "chatId": chat, "messageId": id, "to": place + 1 }))));
        }
        items.push(item(t!("box.later"), move |app| app.open_later(Some((chat.clone(), id.clone())))));
        self.open_menu(Menu::new(cut(&clean::line(words_of(&message.text)), 60), items));
    }
    /// While a waiting message is being changed here it does not go: the core is told so again and again, and once when it is over.
    pub fn hold_message(&mut self) {
        // As a page does (`sayEvery`, `web/chat/rewrite.ts`).
        const EVERY: i64 = 40_000;
        let Some((chat, message, said)) = self.holds.clone() else { return };
        let is_open = self.over.iter().any(|menu| menu.name == "rewrite");
        if is_open && self.now - said < EVERY {
            return self.wake_in(EVERY - (self.now - said));
        }
        self.holds = is_open.then(|| (chat.clone(), message.clone(), self.now));
        if self.store.is_on {
            self.act(json!({ "type": "queue-hold", "chatId": chat, "messageId": message, "by": own_name(), "held": is_open }));
        }
        self.wake_in(EVERY);
    }
    /// At another time: a message in the queue, or the one in the box.
    pub fn open_later(&mut self, of: Option<(Id, Id)>) {
        let mut moments: Vec<(String, Later)> = self.wakings(self.chat.as_ref().and_then(|chat| self.store.chats.get(chat)).and_then(|line| line.warm_until).map(|until| until as i64)).into_iter().map(|(name, at)| (name, Later { at: at as f64, plan: None })).collect();
        let payer = self.agent().map(|agent| super::payer(&agent.id, &self.options())).unwrap_or_default();
        for meter in self.known.plan.iter().flat_map(|plan| &plan.agents).filter(|one| one.adapter == payer).flat_map(|one| &one.meters).filter(|meter| meter.only.is_none()) {
            let key = match meter.span.as_deref() { Some("5h") => "box.whenPlan.five", Some("week") => "box.whenPlan.week", _ => continue };
            if let Some(at) = meter.resets_at.filter(|at| *at > self.now as f64) {
                moments.push((t!(key), Later { at: at + 60_000.0, plan: Some(true) }));
            }
        }
        let now = self.now;
        let give = move |app: &mut App, later: Option<Later>| match &of {
            Some((chat, id)) => _ = app.act(json!({ "type": "queue-later", "chatId": chat, "messageId": id, "later": later })),
            None => app.send(Goes::Behind, later),
        };
        let mut items: Vec<menu::Item> = moments.into_iter().map(|(name, later)| {
            let (give, at) = (give.clone(), later.at as i64);
            item(name, move |app| give(app, Some(later.clone()))).fact(words::clock_of(at, now))
        }).collect();
        let own = give.clone();
        items.push(item(t!("list.sleep.own"), move |app| app.ask_moment(t!("box.setTime"), { let own = own.clone(); move |app, at| own(app, Some(Later { at: at as f64, plan: None })) })));
        items.push(item(t!("box.notLater"), move |app| give(app, None)));
        self.open_menu(Menu::new(t!("box.later"), items));
    }

    // With which model, how long it thinks, what it may do

    pub fn options(&self) -> Options {
        match self.chat.as_ref().and_then(|chat| self.store.chats.get(chat)) {
            Some(line) => line.options.clone(),
            None => self.new.options.clone().or_else(|| self.agent().map(|agent| agent.start.clone())).unwrap_or(Options { permission: Permission::Ask, ..Options::default() }),
        }
    }
    fn change(&mut self, options: serde_json::Value) {
        match self.chat.clone() {
            Some(chat) => _ = self.act(json!({ "type": "change", "chatId": chat, "options": options })),
            None => {
                let mut all = json!(self.options());
                // One effort that was chosen does not climb.
                if options.get("effort").is_some() && options.get("climbs").is_none() {
                    all.as_object_mut().map(|all| all.remove("climbs"));
                }
                options.as_object().into_iter().flatten().for_each(|(name, value)| all[name] = value.clone());
                self.new.options = serde_json::from_value(all).ok();
            }
        }
    }
    pub fn model_name(&self, model: Option<&str>) -> String {
        let known = |id: &str| self.agent().and_then(|agent| agent.models.iter().find(|one| one.id == id)).map(|one| one.label.clone());
        clean::line(&model.map_or_else(|| t!("box.ownModel"), |id| known(id).unwrap_or_else(|| id.into())))
    }

    pub fn open_model(&mut self) {
        let options = self.options();
        let of = self.agent().map(|agent| agent.id.clone());
        let is_begun = self.chat.is_some();
        let mut items = Vec::new();
        let agents: Vec<Agent> = self.agents().iter().filter(|agent| if is_begun { Some(&agent.id) == of.as_ref() } else { agent.installed && agent.is_met != Some(false) }).cloned().collect();
        for agent in agents {
            let is_ready = agent.installed && agent.signed_in != Some(false) && !agent.barred;
            let mut top = menu::head(agent.label.clone());
            if agent.barred {
                top.label = t!("hands.agent", agent = &agent.label);
            } else if !is_ready {
                top.label = format!("{}  {}", agent.label, t!(if agent.installed { "box.notSignedIn" } else { "box.notHere" }));
            }
            items.push(top);
            if !is_ready {
                continue;
            }
            let is_mine = Some(&agent.id) == of.as_ref();
            let id = agent.id.clone();
            items.push(item(t!("box.ownModel"), move |app| app.pick_model(&id, None)).on(is_mine && options.model.is_none()));
            let mut ranks: Vec<f64> = agent.models.iter().map(|model| model.rank).collect();
            ranks.sort_by(f64::total_cmp);
            ranks.dedup();
            for model in &agent.models {
                // The last third, where there is something to tell apart, as `isDear` of the web app has it.
                let at = ranks.iter().position(|rank| *rank == model.rank).unwrap_or(0);
                let price = if ranks.len() > 1 && (at + 1 == ranks.len() || at * 3 >= ranks.len() * 2) { t!("box.dear") } else { String::new() };
                let (id, model_id) = (agent.id.clone(), model.id.clone());
                items.push(item(clean::line(&model.label), move |app| app.pick_model(&id, Some(&model_id))).note(model.note.clone().unwrap_or_default()).fact(price).on(is_mine && options.model.as_ref() == Some(&model.id)));
            }
        }
        if is_begun {
            items.push(menu::head(t!("box.otherAgents")));
        }
        let menu = Menu::new(t!("tui.model"), items);
        self.open_menu(if menu.items.len() > 10 { menu.find(t!("box.findModel")) } else { menu });
    }
    fn pick_model(&mut self, agent: &str, model: Option<&str>) {
        let model = model.map(str::to_string);
        if self.chat.is_none() && self.agent().map(|one| one.id.as_str()) != Some(agent) {
            self.new.agent = Some(agent.into());
            self.new.options = None;
        }
        let options = self.options();
        if options.model == model && self.chat.is_some() {
            return;
        }
        let line = self.chat.as_ref().and_then(|chat| self.store.chats.get(chat)).cloned();
        if let Some(line) = line.filter(|line| line.warm_until.is_some_and(|until| until > self.now as f64)) {
            // The cache belongs to one model: that costs something, and is said before.
            let agent = self.agent_name(&line.id);
            let text = match &line.context {
                Some(context) => t!("box.loses", model = self.model_name(model.as_deref()), agent = agent, tokens = context.used),
                None => t!("box.losesSome", model = self.model_name(model.as_deref()), agent = agent),
            };
            let now = self.model_name(options.model.as_deref());
            self.open_menu(Menu { text: lines(&text, SOFT, 68), ..Menu::new(t!("tui.model"), vec![item(t!("box.keepModel", model = now), |_| {}), item(t!("box.change"), move |app| app.set_model(model.clone()))]) });
            return;
        }
        self.set_model(model);
    }
    fn set_model(&mut self, model: Option<String>) {
        let options = self.options();
        let known = self.agent().and_then(|agent| agent.models.iter().find(|one| Some(&one.id) == model.as_ref())).cloned();
        let mut change = json!({ "model": model });
        if let Some(known) = known {
            let climbs = options.climbs.as_ref().map(|steps| steps_of(&known, steps.last())).unwrap_or_default();
            if let Some(first) = climbs.first() {
                change["effort"] = json!(options.effort.as_ref().filter(|effort| climbs.contains(effort)).unwrap_or(first));
                change["climbs"] = json!(climbs);
            } else if options.effort.as_ref().is_some_and(|effort| !known.efforts.contains(effort)) {
                change["effort"] = json!(null);
            }
            if options.fast && !known.fast {
                change["fast"] = json!(false);
            }
        }
        self.change(change);
    }
    pub fn open_effort(&mut self) {
        let options = self.options();
        let Some(agent) = self.agent().cloned() else { return };
        let model = agent.models.iter().find(|one| Some(&one.id) == options.model.as_ref()).or_else(|| agent.models.first().filter(|_| options.model.is_none())).cloned().unwrap_or_default();
        let now = options.effort.clone().or(model.default_effort.clone());
        let climbs = options.climbs.clone().unwrap_or_else(|| steps_of(&model, agent.start.climbs.as_ref().and_then(|steps| steps.last()).or(agent.start.effort.as_ref())));
        let mut items: Vec<menu::Item> = climbs.last().map(|top| {
            // A chat goes on from where it stands.
            let at = now.clone().filter(|now| self.chat.is_some() && climbs.contains(now)).unwrap_or_else(|| climbs[0].clone());
            let (steps, note) = (climbs.clone(), t!("box.climbsTo", effort = effort_name(top)));
            item(t!("box.asMuch"), move |app| app.change(json!({ "effort": at, "climbs": steps }))).note(note).on(options.climbs.is_some())
        }).into_iter().collect();
        let is_one = options.climbs.is_none();
        items.extend(model.efforts.iter().map(|effort| {
            let one = effort.clone();
            item(effort_name(effort), move |app| app.change(json!({ "effort": one }))).on(is_one && now.as_ref() == Some(effort))
        }));
        if model.fast {
            items.push(item(t!("box.fast"), move |app| app.change(json!({ "fast": !options.fast }))).note(t!("box.fastHint")).on(options.fast));
        }
        if items.is_empty() {
            return self.say(t!("tui.noEffort"), false);
        }
        self.open_menu(Menu::new(t!("tui.effort"), items));
    }
    pub fn open_permission(&mut self) {
        let now = self.options().permission;
        let can = self.agent().map(|agent| agent.abilities.permissions.clone()).unwrap_or_default();
        let mut items: Vec<menu::Item> = [Permission::Ask, Permission::Auto, Permission::Edits, Permission::Plan, Permission::Read, Permission::Fenced, Permission::Free].into_iter().filter(|one| can.contains(one)).map(|one| {
            let made = item(t!(&format!("box.permissions.{}", one.name())), move |app| app.change(json!({ "permission": one }))).note(t!(&format!("box.permissionHints.{}", one.name()))).on(one == now);
            if one == Permission::Free { made.danger() } else { made }
        }).collect();
        // What never asks stands apart.
        if items.len() > 1 && items.last().is_some_and(|last| last.is_danger) {
            items.insert(items.len() - 1, menu::head(""));
        }
        self.open_menu(Menu::new(t!("tui.permission"), items));
    }

    // Drawn

    /// The box at the foot of the area, with all that stands over it. Gives back how high it is.
    /// The open chat goes on by a key, for its plan is used up.
    fn credits_here(&mut self) -> Option<Credits> {
        let chat = self.chat.clone().filter(|chat| !chat.contains('~'))?;
        let agent = self.store.chats.get(&chat)?.adapter.clone();
        self.credits(&agent).filter(|credits| credits.chats.iter().any(|one| one.id == chat))
    }
    pub fn draw_box(&mut self, canvas: &mut Canvas, area: Rect, says: Option<Span>) -> u16 {
        let chat = self.chat.clone();
        let columns = usize::from(area.w.saturating_sub(4));
        let is_working = self.is_working();
        let block = self.block();
        let mut above: Vec<Row> = Vec::new();
        self.queue_rows(&mut above, columns);
        if let Some(chat) = &chat {
            for one in self.store.waiting(chat).iter().filter(|one| one.error.is_some()).cloned().collect::<Vec<_>>() {
                let (chat_id, id) = (chat.clone(), one.message.id.clone());
                above.push(Row::new(vec![span(cut(&clean::line(words_of(&one.message.text)), columns / 2), INK), span(format!("  {}: {}", t!("chat.notSent"), words::said(&one.error.unwrap().text)), MINUS), span(format!("  {}", t!("box.takeBack")), SOFT)]).press(on(move |app| {
                    if let Some(back) = app.store.drop_waiting(&chat_id, &id) {
                        app.put_ahead(&chat_id, &back.text, back.files);
                    }
                })));
            }
        }
        let draft = self.draft();
        if let Some(changing) = &draft.changing {
            let (at, with_files) = (changing.at, changing.with_files);
            above.extend(lines(&t!("chat.change.loses", time = words::moment(at as i64, self.now)), FIRE, columns));
            above.push(Row::new(vec![span(if with_files { "✓ " } else { "◌ " }, FAINT), span(t!("chat.change.files"), SOFT)]).press(on(move |app| if let Some(changing) = &mut app.draft().changing { changing.with_files = !with_files })));
        }
        if let Some(answers) = self.draft().answers.clone() {
            let is_command = self.draft().field.text.starts_with('/');
            let words = t!("box.replyTo", words = answers.line());
            above.push(Row::new(vec![span(format!("↰ {}", cut(&words, columns.saturating_sub(6))), SOFT), span("  ✕", FAINT)]).press(on(|app| {
                app.draft().answers = None;
                app.written();
            })));
            if is_command {
                above.extend(lines(&t!("box.replyNoCommand"), SOFT, columns));
            }
        }
        if let Some(trouble) = self.draft().trouble.clone() {
            above.extend(lines(&trouble, MINUS, columns));
        }
        // The last line has no room for all of it.
        if matches!(self.line, super::LineIs::Failed(_) | super::LineIs::Ended { .. } | super::LineIs::StartsSlowly { .. }) {
            above.extend(lines(&self.line_words(), MINUS, columns));
        }
        // It cannot be written down, and is tried again.
        if let Some(stuck) = chat.as_ref().and_then(|chat| self.store.chats.get(chat)).and_then(|line| line.stuck.clone()) {
            above.extend(lines(&if stuck.is_full { t!("frame.diskFull") } else { t!("frame.notWritten", error = words::said(&clean::line(&stuck.text))) }, MINUS, columns));
        }
        if let Some((text, label, press)) = self.went_back() {
            above.extend(lines(&text, SOFT, columns));
            above.push(Row::one(label, INK).press(press));
        }
        if self.credits_here().is_some_and(|credits| credits.chats.iter().any(|one| one.waits && Some(&one.id) == chat.as_ref())) {
            above.extend(lines(&t!("box.creditsWait"), SOFT, columns));
        }
        if let Some(block) = &block {
            let mut rows = lines(&block.text, if block.waits { SOFT } else { MINUS }, columns);
            if let Some((label, press)) = &block.press {
                rows.push(Row::one(label.clone(), INK).press(press.clone()));
            }
            above.extend(rows);
        }
        let agent = match &chat { Some(chat) => self.agent_name(chat), None => self.agent().map(|agent| agent.label.clone()).unwrap_or_default() };
        let draft = self.draft();
        let offers: Vec<Offer> = if draft.offers.closed.is_none() && draft.offers.token.is_some() { draft.offers.all.clone() } else { vec![] };
        let nothing = (offers.is_empty() && !draft.offers.is_loading && draft.offers.closed.is_none()).then(|| draft.offers.token.as_ref().map(|(kind, ..)| *kind)).flatten();
        let chosen = draft.offers.chosen;
        let mut files: Vec<Span> = Vec::new();
        for file in &draft.files {
            files.push(span(format!("+ {}", clean::line(&file.name)), INK));
            files.push(span("  ", INK));
        }
        for (_, name) in &draft.going {
            files.push(span(format!("+ {}  {}  ", clean::line(name), t!("box.uploading")), FAINT));
        }
        let most = usize::from(area.h).saturating_sub(4 + above.len()).clamp(1, 10);
        let height = draft.field.height(columns).min(most);
        let offered = if offers.is_empty() { usize::from(nothing.is_some()) } else { offers.len().min(8) };
        let tall = (1 + above.len() + offered + usize::from(!files.is_empty()) + height + 1).min(usize::from(area.h)) as u16;
        let at = Rect::new(area.x, area.foot() - tall, area.w, tall);
        canvas.fill(at, Style::default().on(Paint::Ground));
        let end = at.end() - 1;
        let mut y = at.y;
        self.draw_fuse(canvas, Rect::new(at.x, y, at.w, 1), chat.as_deref().unwrap_or_default());
        if let Some(says) = says {
            let x = end.saturating_sub(wide(std::slice::from_ref(&says)) as u16 + 1);
            draw(canvas, x, y, end, &[says]);
            self.hits.push((Rect::new(x, y, end - x, 1), on(|app| app.to_end())));
        }
        y += 1;
        for row in &above {
            row.draw(canvas, at.x + 3, y, end);
            if let Some(press) = &row.press {
                self.hits.push((Rect::new(at.x, y, at.w, 1), press.clone()));
            }
            y += 1;
        }
        if let Some(kind) = nothing {
            canvas.put(at.x + 3, y, end, &if kind == '/' { t!("box.noCommand", agent = &agent) } else { t!("box.noFile") }, FAINT);
            y += 1;
        }
        let from = (chosen + 1).saturating_sub(offered.max(1));
        let names = offers.iter().map(|offer| width(&offer.name)).max().unwrap_or(0).min(columns / 2);
        for (index, offer) in offers.iter().enumerate().skip(from).take(offered) {
            let row = Rect::new(at.x, y, at.w, 1);
            if index == chosen {
                canvas.ground(row, Paint::Lift);
            }
            canvas.put(at.x + 3, y, end, &cut(&offer.name, names), INK);
            canvas.put(at.x + 5 + names as u16, y, end, &cut(&clean::line(&offer.note), columns.saturating_sub(names + 2)), FAINT);
            self.hits.push((row, on(move |app| app.take_offer(index))));
            y += 1;
        }
        if !files.is_empty() {
            draw(canvas, at.x + 3, y, end, &files);
            self.hits.push((Rect::new(at.x, y, at.w, 1), on(App::open_files_of_box)));
            y += 1;
        }
        let has_caret = self.focus == Focus::Box && self.over.is_empty();
        canvas.put(at.x + 1, y, end, "›", if has_caret { INK } else { FAINT });
        let hint = if chat.is_some() { t!("chat.message", agent = &agent) } else { t!("chat.empty") };
        let field = Rect::new(at.x + 3, y, columns as u16 + 1, height as u16);
        self.draft().field.draw(canvas, field, &hint, has_caret);
        self.hits.push((Rect::new(at.x, y, at.w, height as u16), super::Press::field()));
        y += height as u16;
        self.draw_choices(canvas, Rect::new(at.x, y, at.w, 1), is_working);
        tall
    }

    /// Model, effort and permission, and at the other end how long the cache is warm and how full the context is.
    fn draw_choices(&mut self, canvas: &mut Canvas, area: Rect, _is_working: bool) {
        let options = self.options();
        let line = self.chat.as_ref().and_then(|chat| self.store.chats.get(chat)).cloned();
        let end = area.end() - 1;
        let mut right: Vec<Span> = Vec::new();
        // Who pays now, where it is not the plan.
        if let Some(credits) = self.credits_here() {
            right.push(span(t!("box.credits", spent = super::stats::money(credits.spent), most = super::stats::money(credits.bound.most)), FIRE));
        }
        if let Some(line) = &line {
            if let Some(until) = line.warm_until.filter(|until| *until > self.now as f64) {
                let left = until as i64 - self.now;
                if !right.is_empty() {
                    right.push(span("  ", INK));
                }
                let minutes = (left + words::MINUTE - 1) / words::MINUTE;
                self.wake_in(left - (minutes - 1) * words::MINUTE);
                right.push(span(t!("box.warm", time = words::duration(minutes * words::MINUTE)), FAINT));
            }
            if let Some(context) = line.context.as_ref().filter(|context| context.size > 0.0) {
                let share = context.used / context.size;
                if !right.is_empty() {
                    right.push(span("  ", INK));
                }
                right.push(span(t!("tui.context", used = words::thousands(context.used), size = words::thousands(context.size)), if share > 0.85 { FIRE } else { FAINT }));
            }
        }
        let from = end.saturating_sub(wide(&right) as u16);
        let agent = if line.is_none() { self.agent().map(|agent| format!("{}  ", agent.label)).unwrap_or_default() } else { String::new() };
        let effort = options.effort.clone().or_else(|| self.agent().and_then(|agent| agent.models.iter().find(|one| Some(&one.id) == options.model.as_ref()).or(agent.models.first())).and_then(|model| model.default_effort.clone()));
        let parts: [(String, fn(&mut App)); 3] = [
            (format!("{agent}{}", self.model_name(options.model.as_deref())), App::open_model),
            (effort.map(|effort| effort_name(&effort)).unwrap_or_default(), App::open_effort),
            (t!(&format!("box.permissions.{}", options.permission.name())), App::open_permission),
        ];
        let mut x = area.x + 3;
        for (index, (text, press)) in parts.into_iter().enumerate() {
            if text.is_empty() || x + width(&text) as u16 >= end {
                continue;
            }
            let style = if index == 2 && options.permission == Permission::Free { MINUS } else { SOFT };
            let after = canvas.put(x, area.y, end, &text, style);
            self.hits.push((Rect::new(x, area.y, after - x, 1), on(press)));
            x = after + 2;
        }
        if from > x + 2 {
            draw(canvas, from, area.y, end, &right);
        } else if let Some(last) = right.last().filter(|last| end.saturating_sub(width(&last.text) as u16) > x + 1) {
            draw(canvas, end - width(&last.text) as u16, area.y, end, std::slice::from_ref(last));
        }
    }

    fn queue_rows(&mut self, above: &mut Vec<Row>, columns: usize) {
        let queue = self.queue();
        let Some(line) = self.chat.as_ref().and_then(|chat| self.store.chats.get(chat)).cloned() else { return };
        if queue.is_empty() {
            return;
        }
        // Where it goes on by itself, the line over the box says when, and what waits goes then.
        if line.queue_held && line.goes_on_at.is_none() && queue.iter().any(|message| message.later.is_none()) {
            let chat = line.id.clone();
            above.push(Row::new(vec![span(t!("box.held"), SOFT), span(format!("  {}", t!("box.goOn")), INK)]).press(on(move |app| _ = app.act(json!({ "type": "queue-go-on", "chatId": chat })))));
        }
        let skip = queue.len().saturating_sub(4);
        if skip > 0 {
            above.push(Row::one(t!("chat.moreFiles", count = skip), FAINT));
        }
        for (index, message) in queue.iter().enumerate().skip(skip) {
            let told = message.from.as_deref().filter(|from| *from == "app").and_then(|_| super::talk::told_as(&message.text));
            let is_told = told.is_some();
            let text = if let Some((line, _)) = told { line } else if words_of(&message.text).is_empty() { words::facts(message.files.iter().map(|file| &file.name)) } else { clean::line(words_of(&message.text)) };
            let when = if line.given.contains(&message.id) { Some(t!("box.readsNext")) } else if message.changing.as_ref().is_some_and(|by| *by != own_name()) { Some(t!("box.beingChanged")) } else { None }.or_else(|| message.later.as_ref().map(|later| if later.at <= self.now as f64 { t!("box.ripe") } else { words::clock_of(later.at as i64, self.now) }));
            let mut end = Vec::new();
            end.extend(when.map(|when| span(when, SOFT)));
            if message.from.as_deref() == Some("app") && !is_told {
                end.push(span(format!("  {}", t!("chat.writtenByApp")), FAINT));
            }
            let id = message.id.clone();
            above.push(Row::new(vec![span(format!("{} ", index + 1), FAINT), span(cut(&text, columns.saturating_sub(wide(&end) + 6)), SOFT)]).end(end).press(on(move |app| app.open_queue(&id))));
        }
    }

    fn asides_way(&self) -> String {
        format!("/api/asides?project={}", door::quoted(&self.project_id()))
    }
    /// The words and files of the box go where every device finds them, and the box is empty.
    pub fn put_draft_aside(&mut self) {
        if self.draft().is_empty() || !self.draft().going.is_empty() {
            return;
        }
        let name = self.box_name();
        let draft = self.draft();
        let (text, files) = (draft.field.take(), std::mem::take(&mut draft.files));
        self.written();
        let body = json!({ "projectId": self.project_id(), "text": text, "files": files });
        self.post("/api/asides".into(), body, move |app, answer: Result<serde_json::Value, door::Refused>| match answer {
            Ok(_) => app.say(t!("tui.isAside"), false),
            // They stand in the box again.
            Err(why) => { app.put_ahead(&name, &text, files); app.failed(&why); }
        });
    }
    pub fn open_drafts_aside(&mut self) {
        self.get(self.asides_way(), |app, answer: Result<Asides, door::Refused>| {
            let all = match answer { Ok(all) => all.asides, Err(why) => return app.failed(&why) };
            if all.is_empty() {
                return app.say(t!("change.noAside"), false);
            }
            let now = app.now;
            let items = all.into_iter().map(|one| {
                let text = if one.text.trim().is_empty() { words::facts(one.files.iter().map(|file| clean::line(&file.name))) } else { clean::line(&one.text) };
                item(cut(&text, 70), move |app| {
                    // First into the box, then out of the core's list: where the line goes in between it stands twice, and never nowhere.
                    let (name, text, files) = (app.box_name(), one.text.clone(), one.files.clone());
                    app.put_ahead(&name, &text, files.clone());
                    app.post(format!("/api/asides/{}/take", door::quoted(&one.id)), json!({}), move |app, answer: Result<Aside, door::Refused>| if let Err(why) = answer {
                        // Only a "no" says for sure that somebody else has it.
                        if why.code == "not-found" {
                            app.take_out(&name, &text, &files);
                        }
                        app.failed(&why);
                    });
                }).fact(words::moment(one.at as i64, now))
            }).collect();
            app.open_menu(Menu::new(t!("tui.draftsAside"), items));
        });
    }

    /// Until something new is said, what a going back took can be had again: what went, and the press that brings it.
    fn went_back(&self) -> Option<(String, String, super::Press)> {
        let line = self.chat.as_ref().and_then(|chat| self.store.chats.get(chat))?;
        let went = line.went_back.as_ref()?;
        let says = match (went.turns, went.files) {
            (0, _) => t!("chat.wentBack.files"),
            (count, true) => t!("chat.wentBack.both", count = count),
            (count, false) => t!("chat.wentBack.talk", count = count),
        };
        let id = line.id.clone();
        Some((format!("{says} {}", t!("chat.backUndoable")), if went.files { t!("chat.wentBack.undo") } else { t!("chat.wentBack.go") }, on(move |app| app.undo_back(&id))))
    }
    /// What is over the box and can be pressed, for the palette: everything there is by keys too.
    pub fn box_doings(&mut self) -> Vec<menu::Item> {
        let mut all: Vec<_> = self.block().and_then(|block| block.press).map(|(label, press)| item(label, move |app| press.go(app))).into_iter().collect();
        all.extend(self.went_back().map(|(_, _, press)| item(t!("chat.wentBack.ask"), move |app| press.go(app))));
        if self.can_now() && !self.draft().is_empty() {
            all.push(item(t!("box.now"), |app| app.send(Goes::Now, None)).fact("alt T"));
        }
        let queue = self.queue();
        if let Some(line) = self.chat.as_ref().and_then(|chat| self.store.chats.get(chat)).filter(|_| !queue.is_empty()) {
            if line.queue_held && line.goes_on_at.is_none() {
                let chat = line.id.clone();
                all.push(item(t!("box.goOn"), move |app| _ = app.act(json!({ "type": "queue-go-on", "chatId": chat }))));
            }
            all.push(item(t!("box.waiting"), |app| {
                let items = app.queue().into_iter().map(|message| item(cut(&clean::line(words_of(&message.text)), 60), move |app| app.open_queue(&message.id))).collect();
                app.open_menu(Menu::new(t!("box.waiting"), items));
            }));
        }
        if let Some(changing) = &self.draft().changing {
            all.push(item(t!("chat.change.files"), |app| if let Some(changing) = &mut app.draft().changing { changing.with_files ^= true }).on(changing.with_files));
        }
        for (index, name) in self.draft().files.iter().map(|file| clean::line(&file.name)).enumerate() {
            all.push(item(t!("box.remove", name = name), move |app| {
                if index < app.draft().files.len() {
                    app.draft().files.remove(index);
                    app.written();
                }
            }));
        }
        all
    }
    pub fn open_files_of_box(&mut self) {
        let files = self.draft().files.clone();
        let items = files.iter().enumerate().map(|(index, file)| item(t!("box.remove", name = clean::line(&file.name)), move |app| {
            let draft = app.draft();
            if index < draft.files.len() {
                draft.files.remove(index);
            }
            app.written();
        })).collect();
        self.open_menu(Menu::new(t!("box.files"), items));
    }

    /// The cord: its length is the cache time left, its tip glows, and what has burned is a hairline. While an agent works all of it glows low and a light runs along it.
    pub fn draw_fuse(&mut self, canvas: &mut Canvas, area: Rect, chat: &str) {
        let line = self.store.chats.get(chat).cloned();
        let is_working = line.as_ref().is_some_and(|line| line.state == ChatState::Working || (line.state == ChatState::Resting && !line.background.is_empty()));
        let left = line.as_ref().map_or(0.0, |line| super::list::warmth(line, self.now));
        let wide = usize::from(area.w);
        if is_working && !self.is_still {
            const STEP: i64 = 90;
            let at = (self.now / STEP) as usize % (wide + 12);
            self.wake_in(STEP - self.now % STEP);
            canvas.put(area.x, area.y, area.end(), &"━".repeat(wide), Style::new(Paint::Cord));
            for (behind, paint) in [(0, Paint::Tip), (1, Paint::Tip), (2, Paint::FireText), (3, Paint::FireText)] {
                if let Some(x) = at.checked_sub(behind).filter(|x| *x < wide) {
                    canvas.put(area.x + x as u16, area.y, area.end(), "━", Style::new(paint));
                }
            }
            return;
        }
        let length = if is_working { wide } else { (left * wide as f64).round() as usize };
        canvas.put(area.x, area.y, area.end(), &"━".repeat(length), Style::new(Paint::Cord));
        canvas.put(area.x + length as u16, area.y, area.end(), &"─".repeat(wide - length), Style::new(Paint::Line));
        if length > 0 {
            canvas.put(area.x + length as u16 - 1, area.y, area.end(), "━", Style::new(Paint::Tip));
        }
    }
}

/// By which the core tells the pages apart that hold a message.
fn own_name() -> String {
    format!("ct{}", std::process::id())
}
/// The steps of "as much as it takes", as `protocol/efforts.ts` has them: up to `most`, else to what the model takes by itself. Fewer than two are none.
fn steps_of(model: &ModelLine, most: Option<&String>) -> Vec<String> {
    let useful: Vec<String> = model.efforts.iter().filter(|one| !["off", "none", "minimal"].contains(&one.as_str())).cloned().collect();
    let top = most.filter(|most| useful.contains(most)).or(model.default_effort.as_ref());
    let steps = top.and_then(|top| useful.iter().position(|one| one == top)).map_or(vec![], |at| useful[..=at].to_vec());
    if steps.len() < 2 { vec![] } else { steps }
}
pub fn effort_name(effort: &str) -> String {
    let key = format!("box.efforts.{effort}");
    if words::has(&key) { t!(&key) } else { words::upper_first(&clean::line(effort)) }
}

/// Names of files as the core finds them.
#[derive(Default, serde::Deserialize)]
struct Hit {
    path: String,
    kind: String,
}
#[derive(Default, serde::Deserialize)]
struct Names {
    hits: Vec<Hit>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_word_that_wants_help_is_known() {
        let of = |text: &str| token_at(text, text.len());
        assert_eq!(of("/com"), Some(('/', 0, "com".into())));
        assert_eq!(of("/compact now"), None);
        assert_eq!(of("see @src/ma"), Some(('@', 4, "src/ma".into())));
        assert_eq!(of("see @\"my fi"), Some(('@', 4, "my fi".into())));
        assert_eq!(of("me@example"), None);
        assert_eq!([path_as_words("a/b.ts"), path_as_words("a/"), path_as_words("a b.ts")], ["@a/b.ts ", "@a/", "@\"a b.ts\" "]);
    }

    #[test]
    fn dragged_files_are_paths_and_everything_else_is_text() {
        let folder = std::env::temp_dir().join(format!("ct drop {}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let file = folder.join("a b.png");
        std::fs::write(&file, "x").unwrap();
        let path = file.to_str().unwrap();
        for text in [path.replace(' ', "\\ ") + " ", format!("'{path}'"), format!("\"{path}\"")] {
            assert_eq!(dropped(&text), Some(vec![file.clone()]), "{text}");
        }
        assert_eq!(dropped(&format!("{} is broken", path.replace(' ', "\\ "))), None);
        assert_eq!(dropped("/compact"), None);
        assert_eq!(dropped("/no/such/file"), None);
        std::fs::remove_dir_all(folder).unwrap();
    }
}
