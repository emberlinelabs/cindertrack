//! What can be done with a chat, a message, an answer: every menu, and the one field in which all of it can be found.

use super::{App, Focus, Press, at_hour, lacks::way_on, list, menu::{self, Menu, item, plain}, on, panel::{Page, Sheet}, talk::Kind};
use crate::{
    clean,
    door::{self, Refused},
    look::{INK, SOFT},
    shapes::*,
    t,
    text::{Row, lines, span},
    words,
};
use serde::Deserialize;
use serde_json::{Value as Json, json};
use std::rc::Rc;

fn names_of(files: &Json) -> String {
    words::facts(files.as_array().into_iter().flatten().filter_map(|file| file.as_str().or_else(|| file["path"].as_str())).map(clean::whole_line))
}

/// Whether any file would go back by this plan, or why none can.
fn has_files(plan: &Json) -> Result<bool, String> {
    match plan["state"].as_str() {
        Some("nothing") => Ok(false),
        Some("refused") => Err(t!("chat.filesBack.refused", files = names_of(&plan["files"]))),
        Some("none") => Err(t!(&format!("chat.filesBack.none.{}", plan["why"].as_str().unwrap_or("not-kept")))),
        _ => Ok(true),
    }
}
fn files_of_plan(plan: Result<Json, Refused>) -> Result<Option<Json>, String> {
    let plan = plan.map_err(|why| t!("chat.filesBack.failed", why = words::said(&why.text)))?;
    Ok(has_files(&plan)?.then_some(plan))
}

impl App {
    pub fn failed(&mut self, why: &Refused) {
        self.say(t!("box.notDone", reason = words::said(&why.text)), true);
    }

    // Between chats

    /// The question that waits longest, wherever it is.
    pub fn open_next(&mut self) {
        if self.show_asked() {
            self.focus = Focus::Box;
            return;
        }
        let mut all = list::families(self);
        all.retain(|family| family.heat == list::Heat::Needs);
        // Whoever asks for the next one has seen the one that is open, and those before it.
        let open = self.chat.as_ref().and_then(|open| all.iter().position(|family| family.chat.id == *open || family.helpers.iter().any(|one| one.id == *open)));
        let next = all.get(open.map_or(0, |at| (at + 1) % all.len()));
        let Some(family) = next else { return self.say(t!("tui.nobodyWaits"), false) };
        let asker = family.helpers.iter().find(|one| list::asks_person(one)).filter(|_| !list::asks_person(&family.chat)).unwrap_or(&family.chat).id.clone();
        self.open_chat(&asker);
        self.attend();
        if self.show_asked() {
            self.focus = Focus::Box;
        }
    }

    pub fn open_chat_menu(&mut self, id: &str) {
        let Some(line) = self.store.chats.get(id).cloned() else { return };
        let title = clean::line(&line.title);
        let does = |action: Json| move |app: &mut App| _ = app.act(action.clone());
        let of = |act: fn(&mut App, &str)| { let id = id.to_string(); move |app: &mut App| act(app, &id) };
        if line.archived_at.is_some() {
            let items = vec![item(t!("list.menu.restore"), does(json!({ "type": "archive", "chatId": id, "archived": false }))), item(t!("list.menu.delete"), of(App::ask_delete)).danger()];
            return self.open_menu(Menu::new(title, items));
        }
        let mut items = Vec::new();
        if list::is_at_work(&line) {
            items.push(item(t!("chat.stop"), does(json!({ "type": "stop", "chatId": id }))));
        } else if line.helper.as_ref().is_some_and(|helper| helper.how == Some(HowEnded::Stopped)) {
            let id = id.to_string();
            items.push(item(t!("crew.goOn"), move |app| app.post(format!("/api/helpers/{id}/go-on"), json!({}), |app, answer: Result<Json, _>| if let Err(why) = answer { app.failed(&why) })));
        }
        if self.may_share_terminal(&line) {
            items.push(item(t!(if line.in_terminal { "list.quiet.shareClose" } else { "list.quiet.shareOpen" }), of(App::share_terminal)));
        }
        items.push(item(t!("list.menu.rename"), of(App::ask_name)).fact("r"));
        if line.helper.is_none() {
            let id = id.to_string();
            items.push(item(t!("crew.rename.menu"), move |app| app.post(format!("/api/chats/{id}/name-anew"), json!({}), |app, answer: Result<Json, _>| match answer {
                Ok(said) => app.say(t!("crew.rename.done", title = clean::line(said["title"].as_str().unwrap_or_default())), false),
                Err(why) => app.failed(&why),
            })));
        }
        items.push(item(t!(if line.pinned { "list.menu.unpin" } else { "list.menu.pin" }), does(json!({ "type": "pin", "chatId": id, "pinned": !line.pinned }))).fact("p"));
        if line.unread {
            items.push(item(t!("list.menu.seen"), does(json!({ "type": "seen", "chatId": id }))));
        }
        items.push(item(t!("list.menu.branch"), { let id = id.to_string(); move |app| app.branch(&id, None) }));
        items.push(item(t!("goal.ofChat"), { let id = id.to_string(); move |app| { app.open_chat(&id); app.open_goals(); } }).fact("g"));
        items.push(item(t!("chat.takeOut.menu"), of(App::open_take_out)));
        items.push(item(t!("tui.openInApp"), { let id = id.to_string(); move |app| app.browse_app(&format!("/chat/{id}")) }));
        if line.sleeps_until.is_some_and(|until| until > self.now as f64) {
            items.push(item(t!("list.menu.wake"), does(json!({ "type": "sleep", "chatId": id, "until": null }))));
        } else {
            items.push(item(t!("list.menu.sleep"), of(App::open_sleep)).fact("s"));
        }
        items.push(item(t!(if line.muted { "list.quiet.unmute" } else { "list.quiet.mute" }), of(App::mute)));
        if self.may_clear(&line) {
            items.push(item(t!("afresh.clear"), of(App::ask_clear)));
        }
        items.push(item(t!("list.menu.more"), of(App::open_chat_more)));
        items.push(item(t!("list.menu.archive"), of(App::put_away)).fact("e"));
        self.open_menu(Menu::new(title, items));
    }
    pub fn ask_name(&mut self, id: &str) {
        let Some(line) = self.store.chats.get(id) else { return };
        let (title, id) = (clean::line(&line.title), id.to_string());
        self.open_menu(Menu::prompt(t!("list.newName"), title, "", move |app, text| _ = app.act(json!({ "type": "name", "chatId": id, "title": text.trim() }))));
    }
    /// Its helpers stop with it, so that is asked first.
    pub fn put_away(&mut self, id: &str) {
        let at_work = self.store.chats.values().filter(|one| one.parent_chat_id.as_deref() == Some(id) && list::is_at_work(one)).count();
        let Some(line) = self.store.chats.get(id).cloned() else { return };
        let action = json!({ "type": "archive", "chatId": id, "archived": true });
        let title = clean::line(&line.title);
        let chat = id.to_string();
        let away = move |app: &mut App| {
            if app.act(action.clone()).is_some() {
                app.say(t!("list.did.archiveOne", title = &title), false);
                if app.chat.as_ref() == Some(&chat) {
                    app.open_new();
                }
            }
        };
        if at_work == 0 {
            return away(self);
        }
        self.open_menu(Menu::ask(t!("crew.away.ask", title = clean::line(&line.title)), lines(&t!("crew.away.tells", count = at_work), SOFT, 68), t!("crew.away.keep"), t!("crew.away.do"), away));
    }
    fn ask_delete(&mut self, id: &str) {
        let Some(line) = self.store.chats.get(id) else { return };
        let action = json!({ "type": "delete", "chatId": id });
        self.open_menu(Menu::ask(t!("list.deleteAsk", title = clean::line(&line.title)), lines(&t!("list.deleteTells"), SOFT, 68), t!("list.keep"), t!("list.deleteDo"), move |app| _ = app.act(action.clone())));
    }

    /// What one mostly means by later: the next turns of the day, whatever the hour, and the same day a week on.
    pub fn wakings(&self, warm_until: Option<i64>) -> Vec<(String, i64)> {
        let now = self.now;
        let turn = |hour: i64| if at_hour(now, 0, hour) > now { at_hour(now, 0, hour) } else { at_hour(now, 1, hour) };
        let mut all = vec![("morning", turn(8)), ("noon", turn(13)), ("evening", turn(20)), ("week", at_hour(now, 7, 8))];
        // Of a chat whose cache lives also the last minutes in which it is still cheap to go on.
        let warm = warm_until.unwrap_or(0) - 10 * words::MINUTE;
        if warm - now >= 10 * words::MINUTE {
            all.push(("warm", warm));
        }
        all.sort_by_key(|(_, at)| *at);
        all.into_iter().map(|(name, at)| (t!(&format!("list.sleep.{name}")), at)).collect()
    }
    pub fn open_sleep(&mut self, id: &str) {
        let now = self.now;
        let sleep = |id: &str, at: i64| json!({ "type": "sleep", "chatId": id, "until": at });
        let mut items: Vec<menu::Item> = self.wakings(self.store.chats.get(id).and_then(|line| line.warm_until).map(|until| until as i64)).into_iter().map(|(name, at)| {
            let action = sleep(id, at);
            item(name, move |app| _ = app.act(action.clone())).fact(words::clock_of(at, now))
        }).collect();
        let id = id.to_string();
        items.push(item(t!("list.sleep.own"), move |app| {
            let id = id.clone();
            app.ask_moment(t!("list.sleep.set"), move |app, at| _ = app.act(json!({ "type": "sleep", "chatId": id, "until": at })));
        }));
        self.open_menu(Menu::new(t!("list.sleep.until"), items));
    }
    /// Another time: "17:30", or a day before it.
    pub fn ask_moment(&mut self, title: String, then: impl Fn(&mut App, i64) + 'static) {
        self.open_menu(Menu::prompt(title, "", t!("tui.moment"), move |app, text| match moment_of(text, app.now) {
            Some(at) if at > app.now + words::MINUTE && at < app.now + 366 * words::DAY => then(app, at),
            _ => app.say(t!("list.sleep.wrong"), true),
        }));
    }

    pub fn branch(&mut self, chat: &str, item: Option<&str>) {
        let new = door::id_beside(chat, &door::new_id());
        let to = new.clone();
        self.act_then(json!({ "type": "branch", "chatId": chat, "itemId": item, "newChatId": new }), on(move |app| app.open_chat(&to)));
    }

    /// Back to before a message. With the files it is asked first what becomes of them.
    pub fn go_back(&mut self, chat: &str, item_id: &str, files: bool, then: Press, back: Option<Press>) {
        let action = json!({ "type": "go-back", "chatId": chat, "itemId": item_id, "files": files });
        if !files {
            if let Some(id) = self.act(action) {
                self.after.insert(id, (then, back));
            } else if let Some(back) = back {
                back.go(self);
            }
            return;
        }
        // The press never leaves this thread: it waits here under its number for the answer.
        let ticket = format!("back {}", self.ticket());
        self.after.insert(ticket.clone(), (then, back));
        self.get(format!("/api/chats/{chat}/undo/{item_id}"), move |app, plan: Result<Json, Refused>| {
            let Some((then, back)) = app.after.remove(&ticket) else { return };
            let give_up = |app: &mut App, text: String| {
                if let Some(back) = &back {
                    back.go(app);
                }
                app.say(text, true);
            };
            let plan = match plan {
                Ok(plan) => plan,
                Err(why) => return give_up(app, t!("chat.filesBack.failed", why = words::said(&why.text))),
            };
            app.ask_back(action, &plan, then, back.clone(), give_up);
        });
    }
    /// `back`: what is done when nothing goes back after all, whoever or whatever is the reason.
    pub fn ask_back(&mut self, action: Json, plan: &Json, then: Press, back: Option<Press>, give_up: impl Fn(&mut App, String)) {
        let of = |name: &str| action[name].as_str().unwrap_or_default();
        let tells = format!("{} {}", self.back_loses(of("chatId"), of("itemId")), t!("chat.backLosesFiles"));
        let not = back.clone();
        let go = move |app: &mut App, agreed: Option<Json>| {
            let mut action = action.clone();
            match agreed {
                Some(agreed) => action["agreed"] = agreed,
                // The core takes files only with a plan somebody has seen.
                None => action["files"] = json!(false),
            }
            if let Some(id) = app.act(action) {
                app.after.insert(id, (then.clone(), back.clone()));
            } else if let Some(back) = &back {
                back.go(app);
            }
        };
        match has_files(plan) {
            Ok(true) => {
                self.open_back(plan, t!("chat.backAsk"), lines(&tells, SOFT, 68), t!("chat.backGo"), move |app, agreed| go(app, Some(agreed)));
                // The changed words are out of the box already: "Not now" and Esc bring them back.
                if let (Some(menu), Some(not)) = (self.over.last_mut(), not) {
                    menu.items[1].press = Some(not.clone());
                    menu.on_leave = Some(not);
                }
            }
            Ok(false) => go(self, None),
            Err(why) => give_up(self, why),
        }
    }
    /// So much of the talk goes with a message and all that stands below it.
    fn back_loses(&self, chat: &str, item_id: &str) -> String {
        let below = self.store.view(chat).and_then(|view| {
            let from = view.get(item_id)?;
            // The turn it began may have been written before it.
            Some(view.rows.values().filter(|item| matches!(item.body, Body::Turn(_)) && (item.first >= from.first || from.turn.as_ref() == Some(&item.id))).count())
        }).unwrap_or(0);
        format!("{} {}", t!("chat.backLoses", count = below), t!("chat.backUndoable"))
    }
    /// The talk stays, and only the files are again what they were at this message.
    fn files_back(&mut self, chat: &str, item_id: &str) {
        let action = json!({ "type": "files-back", "chatId": chat, "itemId": item_id });
        self.get(format!("/api/chats/{chat}/undo/{item_id}"), move |app, plan| app.ask_files_back(action, plan));
    }
    pub fn ask_files_back(&mut self, action: Json, plan: Result<Json, Refused>) {
        match files_of_plan(plan) {
            Ok(Some(plan)) => self.open_back(&plan, t!("chat.backFilesAsk"), lines(&format!("{} {}", t!("chat.backLosesFiles"), t!("chat.backUndoable")), SOFT, 68), t!("chat.backGo"), move |app, agreed| {
                let mut action = action.clone();
                action["agreed"] = agreed;
                app.act(action);
            }),
            Ok(None) => self.say(t!("chat.filesBack.nothing"), false),
            Err(why) => self.say(why, true),
        }
    }
    /// What a going back took is there again. With files that have changed since, it is asked first.
    pub fn undo_back(&mut self, chat: &str) {
        let Some(went) = self.store.chats.get(chat).and_then(|line| line.went_back.clone()) else { return };
        let action = json!({ "type": "back-undo", "chatId": chat, "at": went.at, "files": false });
        if !went.files {
            self.act(action);
            return;
        }
        self.get(format!("/api/chats/{chat}/undone"), move |app, plan| app.ask_undo_back(action, went.turns > 0, plan));
    }
    /// `has_talk`: turns went too, so they can also come back without the files.
    pub fn ask_undo_back(&mut self, action: Json, has_talk: bool, plan: Result<Json, Refused>) {
        match files_of_plan(plan) {
            Ok(Some(plan)) => {
                let with_files = Rc::new(std::cell::Cell::new(true));
                let brings = with_files.clone();
                self.open_back(&plan, t!("chat.wentBack.ask"), vec![], t!("chat.wentBack.go"), move |app, agreed| {
                    let mut action = action.clone();
                    if brings.get() {
                        (action["files"], action["agreed"]) = (json!(true), agreed);
                    }
                    app.act(action);
                });
                if let Some(menu) = self.over.last_mut().filter(|_| has_talk) {
                    menu.items.insert(2, item(format!("✓ {}", t!("chat.wentBack.filesToo")), move |app| {
                        with_files.set(!with_files.get());
                        if let Some(menu) = app.over.last_mut() {
                            let at = menu.chosen;
                            menu.items[at].label = format!("{} {}", if with_files.get() { "✓" } else { "◌" }, t!("chat.wentBack.filesToo"));
                        }
                    }).stays());
                }
            }
            Ok(None) => _ = self.act(action),
            Err(why) if has_talk => self.open_menu(Menu { text: lines(&why, SOFT, 68), ..Menu::new(t!("chat.wentBack.ask"), vec![item(t!("chat.wentBack.go"), move |app| _ = app.act(action.clone())), item(t!("chat.backNot"), |_| {})]) }),
            Err(why) => self.say(why, true),
        }
    }
    /// Every file with what becomes of it; one that was changed since, or is not this chat's alone, goes back only when it is ticked.
    pub fn open_back(&mut self, plan: &Json, title: String, mut text: Vec<Row>, label: String, go: impl Fn(&mut App, Json) + 'static) {
        let token = plan["token"].clone();
        let rows = plan["rows"].as_array().cloned().unwrap_or_default();
        let also: Rc<std::cell::RefCell<Vec<String>>> = Rc::default();
        let mut items = vec![{
            let also = also.clone();
            item(label, move |app| go(app, json!({ "token": token, "also": *also.borrow() })))
        }, item(t!("chat.backNot"), |_| {}), menu::head(t!("frame.changes"))];
        for row in &rows {
            let path = row["path"].as_str().unwrap_or_default().to_string();
            let name = clean::whole_line(&path);
            match row["ask"].as_str() {
                None => items.push(item(name, |_| {}).note(t!(&format!("chat.filesBack.does.{}", row["does"].as_str().unwrap_or("write")))).stays()),
                Some(why) => {
                    let also = also.clone();
                    items.push(item(format!("◌ {name}"), move |app| {
                        let mut all = also.borrow_mut();
                        let is_on = all.iter().position(|one| *one == path).map(|at| _ = all.remove(at)).is_none();
                        if is_on {
                            all.push(path.clone());
                        }
                        if let Some(menu) = app.over.last_mut() {
                            let at = menu.chosen;
                            menu.items[at].label = format!("{} {}", if is_on { "✓" } else { "◌" }, clean::whole_line(&path));
                        }
                    }).note(t!(&format!("chat.filesBack.ask.{why}"))).stays());
                }
            }
        }
        let left = names_of(&plan["left"]);
        if !left.is_empty() {
            text.extend(lines(&t!("chat.filesBack.left", files = left), SOFT, 68));
        }
        self.open_menu(Menu { text, ..Menu::new(title, items) });
    }

    /// "Go on", after a turn that broke off.
    pub fn go_on(&mut self, chat: &str) {
        let message = Outgoing { id: door::new_id(), text: t!("tui.goOnWords"), ..Outgoing::default() };
        self.act(json!({ "type": "send", "chatId": chat, "message": message }));
    }
    /// `machine`: the other computer the agents are on; nothing for this one.
    pub fn look_again(&mut self, machine: Option<&str>, agent: Option<&str>) {
        let body = agent.map_or(json!({}), |agent| json!({ "id": agent }));
        self.post(way_on(machine, "agents/look-again"), body, |app, answer: Result<Json, _>| {
            app.asked.retain(|path| !path.starts_with("/api/agents"));
            if let Err(why) = answer {
                app.failed(&why);
            }
        });
    }

    // Within a chat

    fn chosen_entry(&self, chat: &str) -> Option<super::talk::Entry> {
        let talk = self.talks.get(chat)?;
        let id = talk.chosen.as_ref()?;
        talk.entries.iter().find(|entry| entry.id == *id).cloned()
    }
    pub fn press_entry(&mut self, chat: &str) {
        let Some(entry) = self.chosen_entry(chat) else { return };
        match &entry.kind {
            Kind::Goal(title) => {
                let id = self.store.goals.values().find(|goal| goal.lead_chat_id == chat && goal.title == *title).map(|goal| goal.id.clone());
                id.into_iter().for_each(|id| self.press_goal(chat, &id));
            }
            Kind::Crew(id) => self.open_chat(&id.clone()),
            Kind::Surface(id) => self.open_surface(&id.clone()),
            Kind::Fold(_) => {
                let id = entry.turn.as_ref().map(|turn| turn.id.clone()).unwrap_or_default();
                self.toggle_entry(chat, &id, entry.is_open);
            }
            Kind::Ended { .. } => self.go_on(chat),
            Kind::Sent(one) => self.take_back(chat, &one.message.id.clone()),
            Kind::Words { .. } | Kind::Thought(_) => self.open_entry_menu(chat),
            _ => self.toggle_entry(chat, &entry.id, entry.is_open),
        }
    }
    /// The words of an entry, as they were written.
    fn words_of(&self, entry: &super::talk::Entry) -> Option<String> {
        let act = |item: &Item| crate::turns::act_of(item).map(|act| {
            let output = act.output.as_ref().and_then(|output| output.text.clone()).unwrap_or_default();
            format!("{}\n{}", super::ask::about(&act.act), clean::text(&output)).trim_end().to_string()
        });
        match &entry.kind {
            Kind::Asked(item) | Kind::Words { item, .. } | Kind::Thought(item) | Kind::Line(item) => match &item.body {
                Body::Folded(body) => body.summary.clone(),
                Body::Words(WordsBody { text, .. }) => Some(crate::reply::words_of(text).to_string()),
                Body::Thought(ThoughtBody { text }) | Body::Said(SaidBody { text, .. }) => Some(text.clone()),
                _ => None,
            },
            Kind::Act { item, .. } | Kind::Steps(item) | Kind::Helper(item) => act(item),
            Kind::Run(run) => Some(run.items.iter().filter_map(|item| act(item)).collect::<Vec<_>>().join("\n\n")),
            Kind::Files => entry.turn.as_ref().map(|turn| turn.files.iter().map(|file| file.path.as_str()).collect::<Vec<_>>().join("\n")),
            _ => None,
        }
    }
    pub fn copy_entry(&mut self, chat: &str) {
        if let Some(text) = self.chosen_entry(chat).and_then(|entry| self.words_of(&entry)) {
            self.copy(&text);
        }
    }
    pub fn open_entry_menu(&mut self, chat: &str) {
        let Some(entry) = self.chosen_entry(chat) else { return };
        let Some(line) = self.store.chats.get(chat).cloned() else { return };
        let is_busy = matches!(line.state, ChatState::Working | ChatState::Asking);
        let abilities = self.agent().map(|agent| agent.abilities.clone()).unwrap_or_default();
        let mut items = Vec::new();
        if let Some(text) = self.words_of(&entry) {
            let copied = text.clone();
            items.push(item(t!("tui.keys.copy"), move |app| app.copy(&copied)).fact("c"));
            if let Kind::Asked(row) | Kind::Words { item: row, .. } = &entry.kind && let Body::Words(body) = &row.body && body.from.is_none() && !text.is_empty() {
                let answers = crate::reply::Reply::to(&row.id, body.who == Who::Agent, &text);
                items.push(item(t!("chat.reply"), move |app| app.reply_to(answers.clone())));
            }
            if matches!(entry.kind, Kind::Words { .. }) {
                items.push(item(t!("chat.quote"), move |app| {
                    let quoted: String = clean::text(&text).lines().map(|line| format!("> {line}\n")).collect();
                    let name = app.box_name();
                    app.put_behind(&name, &quoted);
                    app.focus = Focus::Box;
                }));
            }
        }
        // Its links and files, for whoever has no mouse.
        if let Kind::Words { item: row, .. } = &entry.kind && let Body::Words(body) = &row.body {
            let (pages, files) = crate::markdown::points(&body.text);
            items.extend(pages.into_iter().take(8).map(|address| item(format!("↗ {}", crate::text::cut_middle(&address, 60)), move |app| {
                if crate::screen::width(&address) <= 60 {
                    return app.browse(&address);
                }
                // One that has no room in the line is shown whole before it is opened.
                let address_too = address.clone();
                app.open_menu(Menu { text: lines(&clean::whole(&address), INK, 68), ..Menu::new("", vec![item(t!("list.finder.open"), move |app| app.browse(&address_too))]) });
            })));
            items.extend(files.into_iter().take(8).map(|(path, line)| item(format!("▫ {}", crate::text::cut_middle(&path, 60)), move |app| app.open_page(Page::File { path: path.clone(), line }))));
        }
        // What comes after this answer: up to there a new chat takes over, or this one goes back.
        let next = entry.turn.as_ref().and_then(|turn| {
            let last = turn.items.last()?.first;
            self.store.view(chat)?.rows.range(last + 1..).find(|(_, item)| crate::turns::is_persons(item)).map(|(_, item)| item.id.clone())
        });
        if let Kind::Asked(row) = &entry.kind && !is_busy && line.archived_at.is_none() {
            if abilities.cut_back {
                let row = row.clone();
                items.push(item(t!("chat.change.begin"), move |app| app.change_message(&row)));
            }
        } else if !is_busy && abilities.cut_back && let Some(next) = next.clone() {
            let to = |act: fn(&mut App, &str, &str)| { let (chat, next) = (chat.to_string(), next.clone()); move |app: &mut App| act(app, &chat, &next) };
            items.push(item(t!("chat.backToHere"), to(|app, chat, next| {
                let (text, chat, next) = (app.back_loses(chat, next), chat.to_string(), next.to_string());
                app.open_menu(Menu::ask(t!("chat.backAsk"), lines(&text, SOFT, 68), t!("chat.backNot"), t!("chat.backGo"), move |app| app.go_back(&chat, &next, false, on(|_| {}), None)));
            })));
            items.push(item(t!("chat.backWithFiles"), to(|app, chat, next| app.go_back(chat, next, true, on(|_| {}), None))));
            items.push(item(t!("chat.backOnlyFiles"), to(App::files_back)));
        }
        if abilities.branch {
            let chat = chat.to_string();
            items.push(item(t!("chat.branch"), move |app| app.branch(&chat, next.as_deref())));
        }
        if items.is_empty() {
            return self.press_entry(chat);
        }
        self.open_menu(Menu::new(t!("tui.keys.menu"), items));
    }
    /// From one request of the person to the next.
    pub fn step_asked(&mut self, chat: &str, by: isize) {
        let Some(talk) = self.talks.get_mut(chat) else { return };
        let asked: Vec<usize> = talk.entries.iter().enumerate().filter(|(_, entry)| matches!(entry.kind, Kind::Asked(_))).map(|(at, _)| at).collect();
        let now = talk.chosen.as_ref().and_then(|id| talk.entries.iter().position(|entry| entry.id == *id)).unwrap_or(talk.entries.len());
        let next = if by < 0 { asked.iter().rev().find(|at| **at < now) } else { asked.iter().find(|at| **at > now) };
        if let Some(id) = next.map(|at| talk.entries[*at].id.clone()) {
            talk.chosen = Some(id.clone());
            self.shows = Some(id);
        }
    }

    /// Every row in which the words stand, also those that were not loaded.
    pub fn open_find_in_chat(&mut self) {
        let Some(chat) = self.chat.clone() else { return };
        self.open_menu(Menu::prompt(t!("chat.find.name"), "", t!("chat.find.name"), move |app, text| {
            #[derive(Default, Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct At {
                item_id: Id,
                first_seq: u64,
            }
            #[derive(Default, Deserialize)]
            struct Hits {
                hits: Vec<At>,
            }
            let of = chat.clone();
            app.get(format!("/api/chats/{chat}/find?words={}", door::quoted(text.trim())), move |app, answer: Result<Hits, _>| match answer {
                Ok(found) if found.hits.is_empty() => app.say(t!("chat.find.none"), false),
                Ok(found) => {
                    let hits: Vec<(Id, u64)> = found.hits.into_iter().rev().map(|hit| (hit.item_id, hit.first_seq)).collect();
                    let items = hits.iter().map(|(id, _)| {
                        let label = app.store.view(&of).and_then(|view| view.get(id)).map_or_else(|| t!("tui.further"), |item| clean::line(&row_words(item)));
                        let id = id.clone();
                        item(crate::text::cut(&label, 80), move |app| app.show_row(&id))
                    }).collect();
                    app.open_menu(Menu::new(t!("list.finder.found", count = hits.len()), items));
                }
                Err(why) => app.failed(&why),
            });
        }));
    }
    /// Opens all that a row stands behind, and goes there.
    pub fn show_row(&mut self, id: &str) {
        let Some(chat) = self.chat.clone() else { return };
        let Some(item) = self.store.view(&chat).and_then(|view| view.get(id)).cloned() else {
            // Further up than what is here: the rows are brought first.
            self.shows = Some(id.into());
            return self.load_older_now(&chat);
        };
        if let Some(talk) = self.talks.get_mut(&chat) {
            for id in item.turn.iter().chain(&item.parent) {
                talk.toggle(id, false);
            }
            let run = talk.entries.iter().find_map(|entry| if let Kind::Run(run) = &entry.kind && run.items.iter().any(|one| one.id == id) { Some(entry.id.clone()) } else { None });
            run.into_iter().for_each(|run| talk.toggle(&run, false));
            talk.chosen = Some(id.into());
        }
        self.shows = Some(id.into());
        self.focus = Focus::Talk;
    }

    // Everything, in one field

    pub fn open_palette(&mut self) {
        let menu = Menu { on_change: Some(Rc::new(App::fill_palette)), ..Menu::new("", vec![]).find(t!("list.finder.name")) }.named("palette");
        self.open_menu(menu);
        // Asked for now, they are there once the first letter is.
        self.settings_sheet(60);
        self.fill_palette("");
    }
    fn fill_palette(&mut self, text: &str) {
        let words = plain(text);
        let fits = |label: &str| words.split_whitespace().all(|word| plain(label).contains(word));
        let mut items: Vec<menu::Item> = Vec::new();
        let push = |head: String, some: Vec<menu::Item>, items: &mut Vec<menu::Item>| {
            if !some.is_empty() {
                items.push(menu::head(head));
                items.extend(some);
            }
        };
        let doings: Vec<menu::Item> = self.doings().into_iter().filter(|one| fits(&one.label)).take(if words.is_empty() { 7 } else { 12 }).collect();
        let mut chats: Vec<&Rc<ChatLine>> = self.store.chats.values().filter(|chat| chat.archived_at.is_none() && fits(&chat.title)).collect();
        chats.sort_by(|a, b| b.changed_at.total_cmp(&a.changed_at));
        let chats: Vec<menu::Item> = chats.into_iter().take(8).map(|chat| {
            let id = chat.id.clone();
            item(clean::line(&chat.title), move |app| app.open_chat(&id)).note(self.store.project(&chat.project_id).map(|project| clean::line(&project.name)).unwrap_or_default()).fact(words::ago(chat.changed_at as i64, self.now).0)
        }).collect();
        let goals: Vec<menu::Item> = self.store.goals.values().filter(|goal| !words.is_empty() && fits(&goal.title)).take(6).map(|goal| {
            let (id, chat) = (goal.id.clone(), goal.lead_chat_id.clone());
            item(clean::line(&goal.title), move |app| { app.open_chat(&chat); app.open_goal(&id); })
        }).collect();
        // Whoever has written nothing yet mostly goes somewhere; whoever has, may mean either.
        let first_chats = !words.is_empty();
        if first_chats {
            push(t!("list.finder.chats"), chats.clone(), &mut items);
            push(t!("list.finder.goals"), goals, &mut items);
        }
        push(t!("list.finder.doings"), doings, &mut items);
        if !first_chats {
            push(t!("list.finder.chats"), chats, &mut items);
        }
        let projects: Vec<menu::Item> = self.store.projects.iter().filter(|project| !words.is_empty() && fits(&project.name)).take(5).map(|project| {
            let id = project.id.clone();
            item(clean::line(&project.name), move |app| { app.new.project = id.clone(); app.chat = None; app.open_new(); }).note(t!("list.finder.newIn"))
        }).collect();
        push(t!("list.finder.projects"), projects, &mut items);
        // Each by its name, with what holds now.
        let settings: Vec<menu::Item> = if words.is_empty() { vec![] } else { self.settings_sheet(60).rows }.into_iter().filter_map(|row| {
            let press = row.press.clone()?;
            let mut said = row.spans.iter().chain(&row.end).map(|span| span.text.trim()).filter(|text| !text.is_empty());
            let (name, holds) = (said.next()?.to_string(), said.next().unwrap_or_default().to_string());
            fits(&name).then(|| item(name, move |app| press.go(app)).fact(holds))
        }).take(8).collect();
        push(t!("settings.name"), settings, &mut items);
        if let Some(menu) = self.over.last_mut().filter(|menu| menu.name == "palette") {
            menu.items = items;
            menu.settle();
        }
        if !menu::is_enough_to_find(text.trim()) {
            return;
        }
        // What was said in chats, only the core knows.
        let asked = text.to_string();
        self.get(format!("/api/find?words={}", door::quoted(text.trim())), move |app, answer: Result<Found, _>| {
            let Ok(found) = answer else { return };
            let known: Vec<Id> = app.store.chats.keys().cloned().collect();
            let mut more: Vec<menu::Item> = Vec::new();
            for chat in found.chats.iter().filter(|chat| !known.contains(&chat.chat_id)).take(20) {
                let id = chat.chat_id.clone();
                more.push(item(clean::line(&chat.title.text), move |app| { app.store.need("chats", &id); app.open_chat(&id); }).note(if chat.archived { t!("list.finder.away") } else { String::new() }).fact(words::ago(chat.changed_at as i64, app.now).0));
            }
            for one in &found.words {
                let (chat, row) = (one.chat_id.clone(), one.item_id.clone());
                more.push(item(clean::line(&one.piece.text), move |app| { app.store.need("chats", &chat); app.open_chat(&chat); app.show_row(&row); }).note(clean::line(&one.title)).fact(words::ago(one.at as i64, app.now).0));
            }
            let Some(menu) = app.over.last_mut().filter(|menu| menu.name == "palette" && menu.field.as_ref().is_some_and(|field| field.text == asked)) else { return };
            if !more.is_empty() {
                menu.items.push(menu::head(t!("tui.said")));
                menu.items.extend(more);
            }
        });
    }

    /// Every act there is here, by its name, with its key.
    fn doings(&mut self) -> Vec<menu::Item> {
        let mut all = vec![item(t!("chat.new"), App::open_new).fact(self.key_now("chat.new", "^N")), item(t!("keys.does.next"), App::open_next).fact(self.key_now("keys.does.next", "^G"))];
        if let Some(chat) = self.chat.clone() {
            let is_working = self.store.chats.get(&chat).is_some_and(|line| list::is_at_work(line));
            if is_working {
                all.push(item(t!("keys.does.stop"), App::stop).fact("esc"));
            }
            all.push(item(t!("goal.ofChat"), App::open_goals));
            all.push(item(t!("tui.helpers"), App::open_helpers));
        } else {
            all.push(item(t!("list.finder.allGoals"), App::open_goals));
        }
        all.extend(self.panel_doings());
        all.extend(self.box_doings());
        all.extend(self.more_doings());
        all.push(item(t!("tui.changeModel"), App::open_model));
        all.push(item(t!("tui.changeEffort"), App::open_effort));
        all.push(item(t!("tui.changePermission"), App::open_permission).fact("⇧⇥"));
        all.push(item(t!("box.later"), |app| app.open_later(None)));
        if !self.draft().is_empty() {
            all.push(item(t!("box.putAside"), App::put_draft_aside));
        }
        if !self.project_id().is_empty() {
            all.push(item(t!("tui.draftsAside"), App::open_drafts_aside));
        }
        if let Some(chat) = self.chat.clone() {
            all.push(item(t!("tui.chatMenu"), move |app| app.open_chat_menu(&chat)));
            all.push(item(t!("chat.find.menu"), App::open_find_in_chat));
            all.push(item(t!("chat.aside.menu"), App::ask_beside));
            if self.store.chats.get(self.chat.as_ref().unwrap()).is_some_and(|line| line.state == ChatState::Asking && !list::asks_person(line)) {
                all.push(item(t!("crew.take"), |app| if let Some(chat) = app.chat.clone() { app.taken.insert(chat); }));
            }
        }
        all.push(item(t!("list.archive"), |app| { app.list.shows_away = !app.list.shows_away; app.focus = Focus::List; }));
        all.push(item(t!(if self.list.by_project { "list.byHeat" } else { "list.byProject" }), |app| app.list.by_project = !app.list.by_project));
        all.push(item(t!("tui.openApp"), |app| app.browse_app("/")));
        all.push(item(t!("keys.name"), App::open_keys).fact("F1"));
        all.push(item(t!("tui.leaveNow"), |app| app.is_over = true).fact("^C ^C"));
        all
    }

    pub fn open_keys(&mut self) {
        self.open_page(Page::Keys);
    }
    pub fn keys_sheet(&mut self) -> Sheet {
        let mut sheet = Sheet::new(t!("keys.name"));
        let now = |does: &str, first: &str| self.key_now(does, first);
        let mut group = |head: String, some: &[(&str, String)]| {
            if !sheet.rows.is_empty() {
                sheet.rows.push(Row::default());
            }
            sheet.rows.push(Row::one(head, SOFT.with(crate::look::BOLD)).indent(2));
            sheet.rows.extend(some.iter().map(|(key, does)| Row::new(vec![span(crate::text::padded(key, 14), INK), span(does.clone(), SOFT)]).indent(2)));
        };
        group(t!("tui.keys.everywhere"), &[
            (&now("keys.does.find", "^K"), t!("tui.findOrDo")), (&now("chat.new", "^N"), t!("chat.new")), (&now("keys.does.next", "^G"), t!("keys.does.next")), ("^O", t!("change.files")), ("^F", t!("file.findName")), ("⇥  ⇧⇥", t!("tui.keys.next")), ("PgUp PgDn", t!("tui.keys.scroll")), ("^L", t!("tui.keys.redraw")), ("^Z", t!("tui.keys.stopHere")), ("^C ^C", t!("tui.leaveNow")),
        ]);
        group(t!("keys.where.box"), &[
            ("⏎", t!("keys.does.send")), ("^J  \\⏎", t!("keys.does.newLine")), ("⏎", t!("keys.does.queue")), ("^T  ^⏎", t!("keys.does.steer")), ("alt T", t!("keys.does.now")),("esc", t!("keys.does.stop")), ("↑", t!("tui.keys.history")), ("/  @", t!("tui.keys.offers")), ("^V", t!("tui.keys.picture")),
            ("⇧⇥", t!("tui.changePermission")), ("^W ^U ^Y", t!("tui.keys.cut")), ("^_  alt Z", t!("tui.keys.undo")),
        ]);
        group(t!("keys.where.card"), &[("⏎", t!("tui.keys.first")), ("esc", t!("keys.does.refuse")), ("↑ ↓ ⇥", t!("tui.keys.another")), ("^↑ ^↓", t!("tui.keys.scrollCard"))]);
        group(t!("keys.where.line"), &[("⏎", t!("list.finder.open")), ("m", t!("tui.keys.menu")), (&now("keys.does.rename", "r"), t!("keys.does.rename")), (&now("keys.does.pin", "p"), t!("keys.does.pin")), (&now("keys.does.archive", "e"), t!("keys.does.archive")), ("s", t!("list.menu.sleep")), ("g", t!("list.orderBy")), ("→ ←", t!("tui.helpers"))]);
        group(t!("chat.talk"), &[("↑ ↓", t!("tui.keys.choose")), ("⏎", t!("tui.keys.openClose")), ("^↑ ^↓", t!("tui.keys.requests")), ("m", t!("tui.keys.menu")), ("c", t!("tui.keys.copy")), ("g  h", t!("tui.keys.goalsHelpers")), ("/", t!("chat.find.name")), ("End", t!("chat.toEnd"))]);
        sheet
    }

    // To where a terminal cannot go

    pub fn browse(&mut self, address: &str) {
        let Some(address) = clean::address(address) else { return };
        let address_too = address.clone();
        self.later(move || open_outside(&address), move |app, did| app.say(if did { t!("tui.openedInBrowser") } else { address_too }, false));
    }
    /// The app itself at some place, signed in: the code goes along, for this browser and once.
    pub fn browse_app(&mut self, place: &str) {
        let place = place.to_string();
        let host = self.door.way().host;
        self.later(move || open_outside(&format!("http://{host}{place}")), move |app, did| {
            let host = app.door.way().host;
            app.say(if did { t!("tui.openedInBrowser") } else { format!("http://{host}") }, false);
        });
    }
}

/// What a row says, for a line in a list of places.
fn row_words(item: &Item) -> String {
    match &item.body {
        Body::Words(WordsBody { text, .. }) | Body::Thought(ThoughtBody { text }) | Body::Said(SaidBody { text, .. }) => text.lines().find(|line| !line.trim().is_empty()).unwrap_or_default().to_string(),
        Body::Act(act) => super::ask::about(&act.act),
        Body::Ask(ask) => ask.ask.questions.first().map_or(ask.ask.text.clone(), |one| one.text.clone()),
        _ => String::new(),
    }
}

fn open_outside(address: &str) -> bool {
    let (program, words): (&str, &[&str]) = if cfg!(target_os = "macos") { ("open", &[]) } else if cfg!(windows) { ("explorer", &[]) } else { ("xdg-open", &[]) };
    let child = std::process::Command::new(program).args(words).arg(address).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status();
    child.is_ok_and(|end| end.success())
}

/// "17:30", "tomorrow" by its date: "2026-12-30 09:00" or "30.12. 9:00". A time that is over today is that of tomorrow.
pub fn moment_of(text: &str, now: i64) -> Option<i64> {
    let mut parts = text.split_whitespace();
    let (first, second) = (parts.next()?, parts.next());
    let clock = |text: &str| -> Option<i64> {
        let (hour, minute) = text.split_once([':', 'h', '.'])?;
        let (hour, minute) = (hour.parse::<i64>().ok()?, if minute.is_empty() { 0 } else { minute.parse::<i64>().ok()? });
        ((0..24).contains(&hour) && (0..60).contains(&minute)).then_some(hour * words::HOUR + minute * words::MINUTE)
    };
    let Some(second) = second else {
        let at = at_hour(now, 0, 0) + clock(first)?;
        return Some(if at <= now { at_hour(now, 1, 0) + clock(first)? } else { at });
    };
    let numbers: Vec<i64> = first.split(['-', '.', '/']).filter(|part| !part.is_empty()).map(str::parse).collect::<Result<_, _>>().ok()?;
    let [year, ..] = crate::tty::local(now.div_euclid(1000));
    let (year, month, day) = match numbers.as_slice() {
        [year, month, day] if *year > 1000 => (*year, *month, *day),
        [day, month, year] => (*year, *month, *day),
        [day, month] => (i64::from(year), *month, *day),
        _ => return None,
    };
    // By trying the days: there are at most 366 of them, and the clock of this place knows its own summer time.
    let is_that = |at: i64| { let [y, m, d, ..] = crate::tty::local(at.div_euclid(1000)); (i64::from(y), i64::from(m) + 1, i64::from(d)) == (year, month, day) };
    let at = (0..366).map(|days| at_hour(now, days, 12)).find(|at| is_that(*at))?;
    Some(at_hour(at, 0, 0) + clock(second)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_moment_is_read_as_people_write_it() {
        let now = 1_798_110_000_000;
        let at = |text: &str| moment_of(text, now).map(|at| crate::words::clock_of(at, now));
        let [_, _, _, hour, ..] = crate::tty::local(now / 1000);
        let soon = format!("{}:30", (hour + 1) % 24);
        assert!(moment_of(&soon, now).is_some_and(|at| at > now && at < now + 2 * words::HOUR));
        assert!(at("0:00").is_some());
        assert_eq!([at("25:00"), at("never"), at("99.99. 9:00")], [None, None, None]);
        let [year, month, day, ..] = crate::tty::local((now + 3 * words::DAY) / 1000);
        assert!(moment_of(&format!("{year}-{:02}-{day:02} 09:00", month + 1), now).is_some());
    }
}
