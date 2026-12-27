//! What the core has told so far. It keeps no truth of its own; by the rules of `web/live/store.ts`.

use crate::shapes::*;
use serde_json::{Value as Json, json};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    rc::Rc,
};

const MOST_KEPT: usize = 10;
const KEPT_FOR: i64 = 30 * 60_000;

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum Older {
    #[default]
    Idle,
    Loading,
    Failed,
}

/// The rows of one chat.
#[derive(Default)]
pub struct View {
    pub rows: BTreeMap<u64, Rc<Item>>,
    at: HashMap<Id, u64>,
    pub cursor: Option<Cursor>,
    /// From here on there is no hole. Rows before it are known one by one only.
    from: u64,
    pub is_complete: bool,
    pub older: Older,
    wants: HashSet<Id>,
    /// Another number whenever something in it changed.
    pub rev: u64,
    pub is_watched: bool,
    left_at: i64,
    /// How long the text that grows now is, as the core counts it.
    grown: Option<(Id, usize)>,
}

impl View {
    pub fn get(&self, id: &str) -> Option<&Rc<Item>> {
        self.rows.get(self.at.get(id)?)
    }
    /// What is there without a hole, with the turns and helpers it belongs to.
    pub fn shown(&self) -> Vec<Rc<Item>> {
        // Questions always: one that is open may stand further up than all that was loaded.
        let mut shown: BTreeMap<u64, &Rc<Item>> = self.rows.iter().filter(|(at, item)| **at >= self.from || matches!(item.body, Body::Ask(_))).map(|(at, item)| (*at, item)).collect();
        let mut needed: Vec<&str> = shown.values().flat_map(|item| [&item.turn, &item.parent]).flatten().map(String::as_str).collect();
        while let Some(id) = needed.pop() {
            if let Some(item) = self.get(id).filter(|item| item.first < self.from) && shown.insert(item.first, item).is_none() {
                needed.extend([&item.turn, &item.parent].into_iter().flatten().map(String::as_str));
            }
        }
        shown.into_values().cloned().collect()
    }
    fn put(&mut self, item: Item) {
        self.wants.remove(&item.id);
        self.at.insert(item.id.clone(), item.first);
        self.rows.insert(item.first, Rc::new(item));
    }
    /// A row needs its turn and its helper, which may stand further up than what is here.
    fn lacking(&mut self, items: &[(Option<Id>, Option<Id>)]) -> Vec<Id> {
        let ids: Vec<Id> = items.iter().flat_map(|(turn, parent)| [turn, parent]).flatten().filter(|id| !self.at.contains_key(*id)).cloned().collect();
        ids.into_iter().filter(|id| self.wants.insert(id.clone())).collect()
    }
}

/// A message of this terminal whose row has not come yet.
#[derive(Clone, Debug)]
pub struct Waiting {
    pub message: Outgoing,
    /// The core has it.
    pub is_taken: bool,
    pub error: Option<Trouble>,
}

/// An act the core has not answered.
struct Unanswered {
    id: Id,
    action: Json,
    /// A line has carried it, and perhaps to its end.
    was_sent: bool,
}

/// What becomes of an act when the line goes before the core has answered; by the list of `web/live/act.ts`, which says why for each.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Late {
    /// Sent again over the next line, and also taken while there is none.
    Waits,
    /// The same, but it is not begun without a line.
    Again,
    /// Given up, and the person is told: an hour later it would hit something else.
    Now,
}
pub fn lateness(action: &Json) -> Late {
    match action["type"].as_str() {
        Some("chat-begin" | "send" | "steer" | "name" | "pin" | "sleep" | "archive" | "issue" | "mute") => Late::Waits,
        Some("queue-take-back") => Late::Again,
        _ => Late::Now,
    }
}

/// What became of an act: said to whoever pressed for it.
pub struct Told {
    pub id: Id,
    pub action: Json,
    pub error: Option<Trouble>,
}

#[derive(Default)]
pub struct Store {
    pub projects: Vec<ProjectLine>,
    pub chats: HashMap<Id, Rc<ChatLine>>,
    pub goals: HashMap<Id, Rc<GoalLine>>,
    pub surfaces: HashMap<Id, Rc<SurfaceLine>>,
    /// Rises with every change of a list.
    pub rev: u64,
    pub has_lists: bool,
    stand: Option<Stand>,
    /// Behind this place there are older chats and archived ones; `None`: these are all.
    next: HashMap<String, Option<Spot>>,
    asked_older: HashSet<String>,
    wanted: HashSet<Id>,
    absent: HashSet<Id>,
    pub views: HashMap<Id, View>,
    waiting: HashMap<Id, Vec<Waiting>>,
    unanswered: Vec<Unanswered>,
    /// What has to be said to the core, in this order.
    pub out: Vec<Json>,
    pub is_on: bool,
}

impl Store {
    pub fn project(&self, id: &str) -> Option<&ProjectLine> {
        self.projects.iter().find(|one| one.id == id)
    }
    pub fn view(&self, chat: &str) -> Option<&View> {
        self.views.get(chat)
    }
    pub fn waiting(&self, chat: &str) -> &[Waiting] {
        self.waiting.get(chat).map_or(&[], Vec::as_slice)
    }

    /// The first words on a new line.
    pub fn greet(&mut self, shown: Option<&str>) {
        self.is_on = true;
        self.asked_older.clear();
        self.wanted.clear();
        let mut hello = json!({ "type": "hello", "token": "", "visible": true });
        if let Some(stand) = &self.stand {
            hello["known"] = json!(stand);
        }
        let mut first = vec![hello, json!({ "type": "visible", "visible": true, "chatId": shown })];
        for (id, view) in self.views.iter().filter(|(_, view)| view.is_watched) {
            first.push(json!({ "type": "watch", "chatId": id, "after": view.cursor }));
            first.extend(view.wants.iter().map(|item| json!({ "type": "row", "chatId": id, "itemId": item })));
        }
        for one in &mut self.unanswered {
            one.was_sent = true;
            first.push(json!({ "type": "do", "id": one.id, "action": one.action }));
        }
        self.out.splice(0..0, first);
    }

    /// The line is gone. What may not wait is over: nobody knows whether it arrived, and it is not sent again.
    pub fn lost(&mut self) -> Vec<Told> {
        self.is_on = false;
        self.out.clear();
        let (kept, over) = std::mem::take(&mut self.unanswered).into_iter().partition(|one| lateness(&one.action) != Late::Now);
        self.unanswered = kept;
        over.into_iter().map(|one| Told { id: one.id, action: one.action, error: Some(Trouble { code: "away".into(), text: String::new() }) }).collect()
    }

    /// With what the person has before them: the core refuses what was meant for something that is over.
    fn as_seen(&self, mut action: Json) -> Json {
        let chat = action["chatId"].as_str().and_then(|chat| self.chats.get(chat));
        match action["type"].as_str() {
            Some("stop") => _ = chat.and_then(|chat| chat.since).map(|since| action["since"] = json!(since)),
            Some("go-back") => _ = chat.map(|chat| action["seen"] = json!(chat.changed_at)),
            Some("goal-drop") => _ = action["goalId"].as_str().and_then(|goal| self.goals.get(goal)).map(|goal| goal.round).map(|round| action["round"] = json!(round)),
            _ => {}
        }
        action
    }

    /// Sends an act. Without a line it is refused at once, but for what waits. Gives back its id.
    pub fn act(&mut self, action: Json) -> Result<Id, ()> {
        if !self.is_on && lateness(&action) != Late::Waits {
            return Err(());
        }
        let action = self.as_seen(action);
        let id = crate::door::new_id();
        if let (Some(chat), Ok(message)) = (action["chatId"].as_str(), serde_json::from_value::<Outgoing>(action["message"].clone())) {
            let mine = self.waiting.entry(chat.into()).or_default();
            mine.retain(|one| one.message.id != message.id);
            mine.push(Waiting { message, is_taken: false, error: None });
        }
        if self.is_on {
            self.out.push(json!({ "type": "do", "id": id, "action": action }));
        }
        self.unanswered.push(Unanswered { id: id.clone(), action, was_sent: self.is_on });
        Ok(id)
    }

    pub fn did(&mut self, id: &str, error: Option<Trouble>) -> Option<Told> {
        let at = self.unanswered.iter().position(|one| one.id == id)?;
        let one = self.unanswered.remove(at);
        if let (Some(chat), Some(message)) = (one.action["chatId"].as_str(), one.action["message"]["id"].as_str())
            && let Some(mine) = self.waiting.get_mut(chat).and_then(|all| all.iter_mut().find(|one| one.message.id == message))
        {
            mine.is_taken = error.is_none();
            mine.error = error.clone();
        }
        Some(Told { id: one.id, action: one.action, error })
    }

    /// Whether a line has carried this message: then only the core can give it back.
    pub fn was_sent(&self, message: &str) -> bool {
        self.unanswered.iter().find(|one| one.action["message"]["id"] == message).is_none_or(|one| one.was_sent)
    }
    /// Whether the core has been told of this draft, and has not said yet that it has it.
    pub fn is_draft_on_its_way(&self, chat: &str) -> bool {
        self.unanswered.iter().any(|one| one.action["type"] == "draft" && one.action["chatId"] == chat)
    }
    pub fn has_drafts_on_their_way(&self) -> bool {
        self.unanswered.iter().any(|one| one.action["type"] == "draft")
    }
    /// Messages nobody has answered, to be sent by the next one of us. Their ids make each one message however often it goes.
    pub fn unsent(&self) -> Vec<Json> {
        self.unanswered.iter().filter(|one| one.action["message"].is_object()).map(|one| json!({ "id": one.id, "action": one.action })).collect()
    }
    pub fn take_unsent(&mut self, kept: &Json) {
        for one in kept.as_array().into_iter().flatten() {
            let (Some(id), action) = (one["id"].as_str(), one["action"].clone()) else { continue };
            if let (Some(chat), Ok(message)) = (action["chatId"].as_str(), serde_json::from_value::<Outgoing>(action["message"].clone())) {
                self.waiting.entry(chat.into()).or_default().push(Waiting { message, is_taken: false, error: None });
                self.unanswered.push(Unanswered { id: id.into(), action, was_sent: true });
            }
        }
    }

    /// Takes a refused message away, or one that never left.
    pub fn drop_waiting(&mut self, chat: &str, message: &str) -> Option<Outgoing> {
        self.unanswered.retain(|one| one.action["message"]["id"] != message);
        let all = self.waiting.get_mut(chat)?;
        let at = all.iter().position(|one| one.message.id == message)?;
        Some(all.remove(at).message)
    }

    // Lists

    pub fn take_lists(&mut self, lists: Lists) {
        self.rev += 1;
        self.has_lists = true;
        if lists.stand.is_some() {
            self.stand = lists.stand;
        }
        if lists.whole {
            self.next.clear();
            self.absent.clear();
            self.next.insert("chats".into(), lists.next.flatten());
            self.projects.clear();
            self.chats.clear();
            self.goals.clear();
            self.surfaces.clear();
        }
        if let Some(older) = lists.older {
            self.asked_older.remove(&older.of);
            self.next.insert(older.of, older.next);
        }
        for id in lists.gone {
            self.projects.retain(|one| one.id != id);
            self.chats.remove(&id);
            self.goals.remove(&id);
            self.surfaces.remove(&id);
            self.absent.insert(id);
        }
        for project in lists.projects {
            match self.projects.iter_mut().find(|one| one.id == project.id) {
                Some(known) => *known = project,
                None => self.projects.push(project),
            }
        }
        let mut lacking = Vec::new();
        for chat in lists.chats {
            let was = self.chats.get(&chat.id).map(|one| one.state);
            self.settle_waiting(&chat, was);
            lacking.extend(chat.parent_chat_id.clone());
            self.chats.insert(chat.id.clone(), Rc::new(chat));
        }
        for goal in lists.goals {
            lacking.push(goal.lead_chat_id.clone());
            self.goals.insert(goal.id.clone(), Rc::new(goal));
        }
        for surface in lists.surfaces {
            self.surfaces.insert(surface.id.clone(), Rc::new(surface));
        }
        for id in lacking {
            if !self.chats.contains_key(&id) {
                self.need("chats", &id);
            }
        }
    }

    /// A message that is in the queue, or whose turn is over, waits no more.
    fn settle_waiting(&mut self, chat: &ChatLine, was: Option<ChatState>) {
        let Some(mine) = self.waiting.get_mut(&chat.id) else { return };
        let is_over = matches!(chat.state, ChatState::Resting | ChatState::Lost) && matches!(was, Some(ChatState::Working | ChatState::Asking));
        mine.retain(|one| !chat.queue.iter().any(|queued| queued.id == one.message.id) && !(is_over && one.is_taken));
    }

    /// Asks for a line that is older than what was told.
    pub fn need(&mut self, kind: &str, id: &str) {
        if self.absent.contains(id) || !self.is_on || !self.wanted.insert(id.into()) {
            return;
        }
        let mut ask = json!({ "type": "lines", "chats": [], "goals": [], "surfaces": [] });
        ask[kind] = json!([id]);
        self.out.push(ask);
    }
    pub fn is_absent(&self, id: &str) -> bool {
        self.absent.contains(id)
    }

    /// `chats`, `away` or `goals`: whether there are more than were told.
    pub fn has_older(&self, of: &str) -> bool {
        self.next.get(of).is_none_or(Option::is_some)
    }
    pub fn ask_older(&mut self, of: &str) {
        if !self.is_on || !self.has_older(of) || !self.asked_older.insert(of.into()) {
            return;
        }
        let after = self.next.get(of).cloned().flatten();
        self.out.push(json!({ "type": "older", "of": of, "projectId": null, "after": after }));
    }

    // Rows

    pub fn watch(&mut self, chat: &str, now: i64) {
        let view = self.views.entry(chat.into()).or_default();
        if !view.is_watched {
            view.is_watched = true;
            if self.is_on {
                self.out.push(json!({ "type": "watch", "chatId": chat, "after": view.cursor }));
            }
        }
        let mut left: Vec<(i64, Id)> = self.views.iter().filter(|(_, view)| !view.is_watched).map(|(id, view)| (view.left_at, id.clone())).collect();
        left.sort();
        let too_many = (left.len() + 1).saturating_sub(MOST_KEPT);
        for (index, (at, id)) in left.into_iter().enumerate() {
            if index < too_many || now - at > KEPT_FOR {
                self.views.remove(&id);
            }
        }
    }
    pub fn unwatch(&mut self, chat: &str, now: i64) {
        if let Some(view) = self.views.get_mut(chat).filter(|view| view.is_watched) {
            view.is_watched = false;
            view.left_at = now;
            if self.is_on {
                self.out.push(json!({ "type": "unwatch", "chatId": chat }));
            }
        }
    }

    pub fn take_rows(&mut self, rows: Rows) {
        let Some(view) = self.views.get_mut(&rows.chat_id) else { return };
        view.rev += 1;
        view.grown = None;
        let mut mine = self.waiting.get_mut(&rows.chat_id);
        if rows.reset {
            view.rows.clear();
            view.at.clear();
            view.wants.clear();
            view.from = rows.items.first().map_or(rows.cursor.seq + 1, |item| item.first);
            view.is_complete = rows.items.is_empty() || view.from <= 1;
            view.older = Older::Idle;
            if let Some(mine) = &mut mine {
                mine.retain(|one| !one.is_taken);
            }
        }
        let needs: Vec<_> = rows.items.iter().map(|item| (item.turn.clone(), item.parent.clone())).collect();
        for item in rows.items {
            if let (Body::Words(words), Some(mine)) = (&item.body, &mut mine) {
                mine.retain(|one| words.message_id.as_ref() != Some(&one.message.id));
            }
            view.put(item);
        }
        view.cursor = Some(rows.cursor);
        let lacking = view.lacking(&needs);
        self.want(&rows.chat_id, lacking);
    }

    pub fn take_grown(&mut self, grow: Grow) {
        let Some(view) = self.views.get_mut(&grow.chat_id) else { return };
        view.cursor = Some(grow.cursor);
        let count = |text: &str| if text.is_ascii() { text.len() } else { text.encode_utf16().count() };
        let known = view.grown.take().filter(|(id, _)| *id == grow.item_id).map(|(_, length)| length);
        if let Some(item) = view.at.get(&grow.item_id).and_then(|at| view.rows.get_mut(at)) {
            let mut one = Item::clone(item);
            if let Body::Words(WordsBody { text, .. }) | Body::Thought(ThoughtBody { text }) = &mut one.body {
                let length = known.unwrap_or_else(|| count(text));
                if length == grow.at {
                    text.push_str(&grow.add);
                    view.grown = Some((grow.item_id, length + count(&grow.add)));
                    *item = Rc::new(one);
                    view.rev += 1;
                    return;
                }
            }
        }
        if view.wants.insert(grow.item_id.clone()) {
            self.want(&grow.chat_id, vec![grow.item_id]);
        }
    }

    fn want(&mut self, chat: &str, ids: Vec<Id>) {
        if self.is_on {
            self.out.extend(ids.into_iter().map(|id| json!({ "type": "row", "chatId": chat, "itemId": id })));
        }
    }

    /// Where the page of older rows ends that is to be asked for; `None`: there is none, or it is on its way.
    pub fn begin_older(&mut self, chat: &str) -> Option<u64> {
        let view = self.views.get_mut(chat)?;
        if view.cursor.is_none() || view.is_complete || view.older == Older::Loading {
            return None;
        }
        view.older = Older::Loading;
        Some(view.from)
    }
    pub fn take_page(&mut self, chat: &str, before: u64, page: Option<Page>) {
        let Some(view) = self.views.get_mut(chat).filter(|view| view.from == before && view.older == Older::Loading) else { return };
        view.rev += 1;
        let Some(page) = page else {
            view.older = Older::Failed;
            return;
        };
        view.older = Older::Idle;
        // Taken back meanwhile, and the line is about to say so.
        if view.cursor.as_ref().is_some_and(|cursor| cursor.epoch != page.epoch) {
            return;
        }
        view.from = page.items.first().map_or(before, |item| item.first);
        view.is_complete = !page.more;
        let needs: Vec<_> = page.items.iter().map(|item| (item.turn.clone(), item.parent.clone())).collect();
        for item in page.items {
            // What is here came over the line and is as new or newer.
            if !view.at.contains_key(&item.id) {
                view.put(item);
            }
        }
        let lacking = view.lacking(&needs);
        self.want(chat, lacking);
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub fn words(first: u64, who: Who, text: &str, turn: Option<&str>) -> Item {
        Item { id: format!("i{first}"), first, last: first, at: first as f64 * 1000.0, turn: turn.map(Into::into), parent: None, body: Body::Words(WordsBody { who, text: text.into(), ..Default::default() }) }
    }
    fn rows(reset: bool, items: Vec<Item>) -> Rows {
        Rows { chat_id: "c".into(), cursor: Cursor { epoch: 0, seq: 9 }, reset, items }
    }
    fn grow(at: usize, add: &str) -> Grow {
        Grow { chat_id: "c".into(), item_id: "i1".into(), at, add: add.into(), cursor: Cursor::default() }
    }
    fn said(store: &mut Store) -> Vec<String> {
        store.out.drain(..).map(|one| one["type"].as_str().unwrap().to_string()).collect()
    }

    #[test]
    fn growing_text_fits_or_is_asked_for_whole() {
        let mut store = Store { is_on: true, ..Default::default() };
        store.watch("c", 0);
        store.take_rows(rows(true, vec![words(1, Who::Agent, "É 👍", None)]));
        store.take_grown(grow(4, " a"));
        store.take_grown(grow(6, "b"));
        let Body::Words(body) = &store.view("c").unwrap().get("i1").unwrap().body else { panic!() };
        assert_eq!(body.text, "É 👍 ab");
        said(&mut store);
        store.take_grown(grow(90, "z"));
        store.take_grown(grow(91, "z"));
        assert_eq!(said(&mut store), ["row"], "asked for once");
    }

    #[test]
    fn a_break_sends_messages_again_and_no_stop() {
        let mut store = Store { is_on: true, ..Default::default() };
        let message = json!({ "id": "m", "text": "Hi", "files": [] });
        let sent = store.act(json!({ "type": "send", "chatId": "c", "message": message })).unwrap();
        store.act(json!({ "type": "stop", "chatId": "c" })).unwrap();
        let over = store.lost();
        assert_eq!(over.iter().map(|one| one.action["type"].as_str().unwrap()).collect::<Vec<_>>(), ["stop"]);
        assert!(store.act(json!({ "type": "stop", "chatId": "c" })).is_err(), "nothing is pressed into the void");
        store.greet(None);
        let again: Vec<_> = store.out.drain(..).filter(|one| one["type"] == "do").collect();
        assert_eq!((again.len(), again[0]["id"].as_str()), (1, Some(sent.as_str())), "with the same id, by which the core knows it");
        assert_eq!(store.waiting("c").len(), 1);
        store.did(&sent, Some(Trouble { code: "x".into(), text: "No".into() }));
        assert_eq!(store.waiting("c")[0].error.as_ref().unwrap().text, "No");
        assert_eq!(store.drop_waiting("c", "m").unwrap().text, "Hi");
    }

    #[test]
    fn older_pages_close_the_hole_and_bring_what_they_need() {
        let mut store = Store { is_on: true, ..Default::default() };
        store.watch("c", 0);
        store.take_rows(rows(true, vec![words(50, Who::Agent, "late", Some("t"))]));
        assert_eq!(said(&mut store), ["watch", "row"], "the turn it belongs to is further up");
        assert_eq!(store.begin_older("c"), Some(50));
        assert_eq!(store.begin_older("c"), None, "one at a time");
        store.take_page("c", 50, Some(Page { items: vec![words(1, Who::Person, "early", None)], epoch: 0, more: false }));
        let view = store.view("c").unwrap();
        assert!(view.is_complete);
        assert_eq!(view.shown().iter().map(|item| item.first).collect::<Vec<_>>(), [1, 50]);
        store.unwatch("c", 5);
        for n in 0..20 {
            store.watch(&format!("x{n}"), 10 + n);
            store.unwatch(&format!("x{n}"), 10 + n);
        }
        assert!(store.views.len() <= MOST_KEPT);
    }
}
