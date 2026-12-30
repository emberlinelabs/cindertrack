//! What pages show of the core's answers: asked for once, shown as long as nothing newer is there, and asked again when the core says that it is another.

use super::{App, lacks::machine_in};
use crate::{door::Refused, shapes::{Credits, Id}, words};
use serde::de::DeserializeOwned;
use serde_json::{Value as Json, json};
use std::{any::Any, collections::HashMap, rc::Rc};

#[derive(Default)]
pub struct Shelf {
    slots: HashMap<String, Slot>,
    /// What this terminal looks at in a folder: the core says when it is another.
    looks: Option<(Id, Option<Id>, Vec<String>)>,
}
#[derive(Default)]
struct Slot {
    value: Option<Rc<dyn Any>>,
    error: Option<String>,
    is_asked: bool,
    is_stale: bool,
    /// Counts what was asked: an answer that comes after a newer one is thrown away.
    turn: u32,
}

impl App {
    #[cfg(test)]
    pub fn keep_answer<T: 'static>(&mut self, path: &str, value: T) {
        self.shelf.slots.insert(path.into(), Slot { value: Some(Rc::new(value)), is_asked: true, ..Slot::default() });
    }
    /// The answer of this address, `None` until it is there. An old one stays while a newer one is on its way.
    pub fn read<T: DeserializeOwned + Send + 'static>(&mut self, path: &str) -> Result<Option<Rc<T>>, String> {
        let is_on = self.store.is_on;
        if self.shelf.slots.len() > 60 {
            self.shelf.slots.clear();
        }
        let slot = self.shelf.slots.entry(path.into()).or_default();
        if is_on && (!slot.is_asked || slot.is_stale) {
            (slot.is_asked, slot.is_stale) = (true, false);
            slot.turn += 1;
            let (turn, name) = (slot.turn, path.to_string());
            self.get(path.into(), move |app, answer: Result<T, Refused>| {
                let Some(slot) = app.shelf.slots.get_mut(&name).filter(|slot| slot.turn == turn) else { return };
                match answer {
                    Ok(value) => { slot.value = Some(Rc::new(value)); slot.error = None },
                    // Without a line there is no answer, and it is asked again with the next one.
                    Err(why) if why.code == "away" => slot.is_asked = false,
                    Err(why) => slot.error = Some(words::said(&why.text)),
                }
            });
        }
        let slot = &self.shelf.slots[path];
        match (&slot.value, &slot.error) {
            (_, Some(error)) => Err(error.clone()),
            (Some(value), _) => {
                let its = value.clone().downcast::<T>().ok();
                debug_assert!(its.is_some(), "{path} is read as two shapes: the second would wait for ever");
                Ok(its)
            }
            _ => Ok(None),
        }
    }
    /// What a key pays for an agent when its plan is used up, `None` where there is no such thing.
    pub fn credits(&mut self, agent: &str) -> Option<Credits> {
        self.read::<Option<Credits>>(&format!("/api/credits?agent={}", crate::door::quoted(agent))).ok().flatten()?.as_ref().clone()
    }
    /// Everything that begins so is asked for again as soon as somebody looks at it.
    pub fn is_other(&mut self, prefix: &str) {
        self.shelf.slots.iter_mut().filter(|(path, _)| path.starts_with(prefix)).for_each(|(_, slot)| (slot.is_stale, slot.error) = (true, None));
    }
    pub fn all_other(&mut self) {
        self.is_other("");
        // One may have signed in there.
        if self.agent().is_some_and(|agent| !agent.installed || agent.signed_in == Some(false)) {
            let project = self.project_id();
            self.look_again(machine_in(&project), None);
        }
    }

    /// Says to the core which folder one looks at; `.git` is what Git sees there. Always all of it.
    pub fn look_at(&mut self, paths: Vec<String>) {
        let looks = if paths.is_empty() { None } else { Some((self.project_id(), self.chat.clone(), paths)) };
        if self.shelf.looks == looks || !self.store.is_on {
            return;
        }
        let (project, chat, paths) = looks.clone().or_else(|| self.shelf.looks.take().map(|(project, chat, _)| (project, chat, vec![]))).unwrap();
        let mut frame = json!({ "type": "look", "projectId": project, "paths": paths });
        if let Some(chat) = chat {
            frame["chatId"] = json!(chat);
        }
        self.store.out.push(frame);
        self.shelf.looks = looks;
    }
    /// A new line knows nothing of what was looked at.
    pub fn look_anew(&mut self) {
        self.shelf.looks = None;
        self.watched = None;
        self.all_other();
    }

    /// The way to something of the folder the open chat works in: a worktree of its own is named, the project's own folder is not.
    pub fn git_way(&self, what: &str, query: &str) -> String {
        let project = self.project_id();
        let own = self.store.project(&project).map(|project| project.path.clone()).unwrap_or_default();
        let folder = self.chat.as_ref().and_then(|chat| self.store.chats.get(chat)).map(|line| line.folder.clone()).filter(|folder| *folder != own);
        let mut parts: Vec<String> = folder.map(|folder| format!("folder={}", crate::door::quoted(&folder))).into_iter().collect();
        if !query.is_empty() {
            parts.push(query.into());
        }
        format!("/api/projects/{project}/git/{what}{}{}", if parts.is_empty() { "" } else { "?" }, parts.join("&"))
    }
    pub fn files_way(&self, what: &str, query: &str) -> String {
        let chat = self.chat.as_ref().map(|chat| format!("&chat={chat}")).unwrap_or_default();
        format!("/api/projects/{}/files/{what}?{query}{chat}", self.project_id())
    }
    /// Does something with Git and says what came of it; what is shown is read again.
    pub fn git_do(&mut self, what: &str, body: Json, then: impl FnOnce(&mut App, Json) + Send + 'static) {
        let path = self.git_way(what, "");
        let project = self.project_id();
        self.post(path, body, move |app, answer: Result<Json, Refused>| {
            app.is_other(&format!("/api/projects/{project}/"));
            match answer {
                Ok(said) => then(app, said),
                Err(why) => {
                    // Why Git could not: the app has a sentence for each, and what Git said itself goes with it.
                    let stuck = &why.more["stuck"];
                    let key = format!("change.stuck.{}", stuck["why"].as_str().or(stuck["kind"].as_str()).unwrap_or_default());
                    let names = |name: &str| words::facts(stuck[name].as_array().into_iter().flatten().filter_map(Json::as_str).take(6).map(crate::clean::line));
                    let one = |name: &str| crate::clean::line(stuck[name].as_str().unwrap_or_default());
                    let half = crate::t!(&format!("change.half.{}", names("files")));
                    let text = if words::has(&key) { crate::t!(&key, files = names("files"), name = one("name"), chat = one("chat"), half = half) } else { words::said(&crate::clean::line(&why.text)) };
                    match one("said") {
                        said if said.is_empty() => app.say(crate::t!("box.notDone", reason = text), true),
                        _ => app.open_text(&text, stuck["said"].as_str().unwrap_or_default(), ""),
                    }
                }
            }
        });
    }
}
