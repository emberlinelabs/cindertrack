//! What is done with a whole chat, a goal and a message: what is offered, and just what the core is told.

use super::*;

/// The acts of this kind that went to the core.
fn told(app: &App, kind: &str) -> Vec<Json> {
    app.store.out.iter().filter(|one| one["action"]["type"] == kind).map(|one| one["action"].clone()).collect()
}
/// Presses what has this label, in the menu that lies on top.
fn choose(app: &mut App, label: &str) {
    let menu = app.over.pop().expect("a menu is open");
    let labels: Vec<_> = menu.items.iter().map(|item| item.label.clone()).collect();
    let press = menu.items.into_iter().find(|item| item.label == label).and_then(|item| item.press).unwrap_or_else(|| panic!("{label} is not among {labels:?}"));
    press.go(app);
}
fn labels(app: &App) -> Vec<String> {
    app.over.last().map(|menu| menu.items.iter().map(|item| item.label.clone()).collect()).unwrap_or_default()
}

#[test]
fn a_workflow_of_ones_own_stands_among_the_levels_and_goes_along_with_the_new_chat() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let (mut app, _heard) = app_that_hears("en");
    lists(&mut app, some_chats());
    app.new.project = "p".into();
    app.known.agents.insert("p".into(), Agents { agents: vec![Agent { id: "claude".into(), installed: true, state: "ready".into(), ..Agent::default() }], first: Some("claude".into()), ..Agents::default() });
    let flow = json!({ "id": "w1", "name": "By risk", "uses": [], "steps": [{ "kind": "run" }, { "kind": "land" }] });
    app.keep_answer("/api/settings?project=p", Settings { values: json!({ "level": "saver", "workflow": null, "workflows": [flow] }), ..Settings::default() });
    app.open_new();
    app.open_level();
    choose(&mut app, "By risk");
    let screen = drawn(&mut app, 100, 30).join("\n");
    assert!(screen.contains("By risk") && screen.contains(&t!("box.ofThisChat")), "{screen}");
    "Mend it".chars().for_each(|sign| press(&mut app, Code::Char(sign)));
    press(&mut app, Code::Enter);
    let begun = told(&app, "chat-begin");
    assert_eq!((&begun[0]["workflow"], &begun[0]["level"]), (&json!("w1"), &Json::Null));
}

#[test]
fn a_level_holds_for_the_new_chat_alone_until_it_is_given_to_the_project() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let (mut app, heard) = app_that_hears("en");
    lists(&mut app, some_chats());
    app.new.project = "p".into();
    app.known.agents.insert("p".into(), Agents { agents: vec![Agent { id: "claude".into(), installed: true, state: "ready".into(), ..Agent::default() }], first: Some("claude".into()), ..Agents::default() });
    app.keep_answer("/api/settings?project=p", Settings { values: json!({ "level": "saver" }), ..Settings::default() });
    app.open_new();
    app.open_level();
    assert!(!labels(&app).contains(&t!("frame.levelForProject")), "it is the project's already");
    choose(&mut app, &t!("frame.levels.thorough"));
    let screen = drawn(&mut app, 100, 30).join("\n");
    assert!(screen.contains("Thorough") && screen.contains(&t!("box.ofThisChat")), "{screen}");
    // Refused, the words are back, and the level with them.
    let begin = |app: &mut App| { "Mend it".chars().for_each(|sign| press(app, Code::Char(sign))); press(app, Code::Enter); };
    begin(&mut app);
    assert_eq!(told(&app, "chat-begin")[0]["level"], "thorough");
    assert!(app.new.level.is_none(), "the next one begins as the project has it");
    let id = app.store.out.iter().find(|one| one["action"]["type"] == "chat-begin").unwrap()["id"].clone();
    hear(&mut app, json!({ "type": "did", "id": id, "error": { "code": "failed", "text": "No room" } }));
    assert_eq!(app.new.level, Some(("p".into(), "thorough".into())));
    // For all new chats there it is a press of its own.
    app.open_level();
    choose(&mut app, &t!("frame.levelForProject"));
    until(&mut app, &heard, |app| app.said.is_some());
    // Another project has its own.
    app.new.project = "q".into();
    app.keep_answer("/api/settings?project=q", Settings { values: json!({ "level": "balanced" }), ..Settings::default() });
    assert!(drawn(&mut app, 100, 30).join("\n").contains(&t!("frame.levels.balanced")));
}

#[test]
fn a_question_beside_a_chat_at_work_can_be_followed_by_another_one() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    let knows = |app: &mut App, permissions: Vec<Permission>| {
        let abilities = Abilities { permissions, ..Abilities::default() };
        app.known.agents.insert("p".into(), Agents { agents: vec![Agent { id: "claude".into(), abilities, installed: true, state: "ready".into(), ..Agent::default() }], ..Agents::default() });
    };
    let yes = |app: &mut App, kind: &str| {
        let id = app.store.out.iter().rfind(|one| one["action"]["type"] == kind).unwrap()["id"].clone();
        hear(app, json!({ "type": "did", "id": id }));
    };
    let asks = |app: &mut App, question: &str| { question.chars().for_each(|sign| press(app, Code::Char(sign))); press(app, Code::Enter); };
    lists(&mut app, some_chats());
    open(&mut app, "work", vec![]);
    knows(&mut app, vec![Permission::Free]);
    app.ask_beside();
    assert!(app.over.is_empty() && app.said.is_some(), "nothing would hold it back beside that turn");

    knows(&mut app, vec![Permission::Free, Permission::Read]);
    app.ask_beside();
    asks(&mut app, "Why so?");
    let branch = told(&app, "branch")[0].clone();
    assert_eq!(branch["beside"], true);
    yes(&mut app, "branch");
    assert!(told(&app, "send").is_empty(), "first it may only read");
    yes(&mut app, "change");
    let side = branch["newChatId"].as_str().unwrap().to_string();
    let first = told(&app, "send")[0].clone();
    assert_eq!((&first["chatId"], &first["beside"]), (&json!(side), &json!(true)));

    let mut all = some_chats();
    all.push(chat(&side, "Beside: Why so?", json!({ "archivedAt": now(), "isBeside": true })));
    lists(&mut app, all);
    let person = row(3, "words", json!({ "who": "person", "text": "Why so?", "files": [], "messageId": first["message"]["id"] }));
    let turn = row(2, "turn", json!({ "woken": false, "endedAt": now(), "how": "done", "used": { "input": 1, "cacheRead": 1, "cacheWritten": 1, "output": 1 } }));
    hear(&mut app, json!({ "type": "rows", "chatId": side, "cursor": { "epoch": 0, "seq": 4 }, "reset": true, "items": [turn, person, row(4, "words", json!({ "who": "agent", "text": "Because of the wind.", "files": [] }))] }));
    let screen = drawn(&mut app, 120, 40).join("\n");
    assert!(screen.contains("Because of the wind.") && screen.contains(&t!("chat.aside.more")), "{screen}");
    app.send_beside(&side, &[(first["message"]["id"].as_str().unwrap().into(), "Why so?".into())], "And now?");
    let screen = drawn(&mut app, 120, 40).join("\n");
    assert!(screen.contains("Because of the wind.") && screen.contains("And now?"), "{screen}");
    assert_eq!((told(&app, "send").len(), told(&app, "branch").len()), (2, 1));

    // Behind a Stop it waits, and is not at work.
    let second = told(&app, "send")[1]["message"].clone();
    let stands = |app: &mut App, more: Json| {
        let mut all = some_chats();
        all.push(chat(&side, "Beside: Why so?", more));
        lists(app, all);
        drawn(app, 120, 40).join("\n")
    };
    let screen = stands(&mut app, json!({ "isBeside": true, "queueHeld": true, "queue": [second] }));
    assert!(screen.contains(&t!("box.held")) && screen.contains(&t!("box.goOn")) && screen.contains(&t!("chat.aside.drop")) && !screen.contains("is answering"), "{screen}");
    let screen = stands(&mut app, json!({ "isBeside": true, "queueHeld": true, "goesOnAt": now() + 60 * MINUTE }));
    assert!(screen.contains("goes on by itself at"), "{screen}");
    assert!(told(&app, "archive").is_empty(), "one that waits is not put away");

    // All that was asked and answered goes into the message, as in the web.
    let turn = json!({ "woken": false, "endedAt": now(), "how": "done", "used": { "input": 1, "cacheRead": 1, "cacheWritten": 1, "output": 1 } });
    let items = [row(5, "turn", turn), row(6, "words", json!({ "who": "person", "text": "And now?", "files": [], "messageId": second["id"] })), row(7, "words", json!({ "who": "agent", "text": "It is calm.", "files": [] }))];
    hear(&mut app, json!({ "type": "rows", "chatId": side, "cursor": { "epoch": 0, "seq": 7 }, "reset": false, "items": items }));
    let screen = stands(&mut app, json!({ "isBeside": true, "archivedAt": now() }));
    assert!(screen.contains("It is calm."), "{screen}");
    let words = t!("chat.aside.take");
    let (x, y) = drawn(&mut app, 120, 40).iter().zip(0..).find_map(|(line, y)| Some((crate::screen::width(line.split_once(&words)?.0) as u16, y))).expect("it can be taken");
    [Hand::Press, Hand::Release].into_iter().for_each(|hand| app.input(Input::Mouse { hand, x, y }));
    assert_eq!(app.draft().field.text.trim(), "> Why so?\n>\n> Because of the wind.\n\n> And now?\n>\n> It is calm.");
}

#[test]
fn a_question_beside_a_chat_behind_a_fence_asks_for_no_other_mode() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    let options = json!({ "model": "opus", "effort": "medium", "permission": "fenced", "fast": false });
    lists(&mut app, vec![chat("work", "Captions", json!({ "state": "working", "options": options }))]);
    open(&mut app, "work", vec![]);
    let abilities = Abilities { permissions: vec![Permission::Free, Permission::Read, Permission::Fenced], ..Abilities::default() };
    app.known.agents.insert("p".into(), Agents { agents: vec![Agent { id: "claude".into(), abilities, installed: true, state: "ready".into(), ..Agent::default() }], ..Agents::default() });
    app.ask_beside();
    "Why?".chars().for_each(|sign| press(&mut app, Code::Char(sign)));
    press(&mut app, Code::Enter);
    for kind in ["branch", "send"] {
        let id = app.store.out.iter().rfind(|one| one["action"]["type"] == kind).unwrap()["id"].clone();
        hear(&mut app, json!({ "type": "did", "id": id }));
    }
    assert_eq!((told(&app, "change").len(), told(&app, "send").len()), (0, 1));
}

fn ready_goal(known: Json) -> Json {
    asking_goal("g", json!({ "state": "ready", "question": null, "known": known }))
}
fn goal_open(known: Json, chats: Vec<Json>) -> App {
    let mut app = app("en");
    let line = ready_goal(known);
    let mut whole = line.clone();
    [("wish", json!("Kites")), ("proofs", json!([])), ("files", json!([])), ("apart", json!([])), ("turns", json!([])), ("missing", json!([])), ("lands", json!({ "key": "land.commit", "text": "Commits 2 files.", "seen": "s", "values": { "branch": "main", "into": "main" } }))].into_iter().for_each(|(name, value)| whole[name] = value);
    hear(&mut app, json!({ "type": "lists", "whole": true, "next": null, "projects": [], "chats": chats, "goals": [line], "gone": [] }));
    app.goals.insert("g".into(), Ok(Rc::new(serde_json::from_value(whole).unwrap())));
    app.goals_at.insert("g".into(), 1.0);
    app.open_goal("g");
    app
}
#[test]
fn a_ready_goal_that_nothing_has_checked_says_so_and_offers_a_review_first() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let places = |app: &mut App| {
        let lines = drawn(app, 100, 40);
        let at = |text: String| lines.iter().position(|line| line.contains(&text));
        (at(t!("goal.nothingChecked")), at(t!("goal.askReview")), at(t!("goal.land.commit", branch = "main")))
    };
    let (says, review, land) = places(&mut goal_open(json!([{ "kind": "missing", "ok": false, "value": null }]), some_chats()));
    assert!(says.is_some() && review.is_some() && review < land, "{says:?} {review:?} {land:?}");
    // Somebody reads it already, so that need not be asked for first.
    let mut chats = some_chats();
    chats.push(chat("reader", "Reads", json!({ "parentChatId": "rest", "helper": { "state": "running", "goalId": "g", "role": "reader", "name": "Reads" } })));
    let (says, review, land) = places(&mut goal_open(json!([]), chats));
    assert!(says.is_some() && land < review, "{says:?} {review:?} {land:?}");
    let (says, review, land) = places(&mut goal_open(json!([{ "kind": "tests", "ok": true, "value": null }]), some_chats()));
    assert!(says.is_none() && land < review, "{says:?} {review:?} {land:?}");
}

/// A chat with this line, open, whose agent can do all of it.
fn with_line(more: Json) -> App {
    let mut app = app("en");
    lists(&mut app, vec![chat("rest", "Mend the tests", more), chat("other", "Another", json!({}))]);
    let abilities = Abilities { steer: true, now: true, resume: true, cut_back: true, takes_back: true, copy_in_terminal: Some("claude --resume {session} --fork-session".into()), ..Abilities::default() };
    app.known.agents.insert("p".into(), Agents { agents: vec![Agent { id: "claude".into(), label: "Claude Code".into(), installed: true, state: "ready".into(), abilities, ..Agent::default() }], first: Some("claude".into()), ..Agents::default() });
    app.open_chat("rest");
    app
}
fn screen(app: &mut App) -> String {
    drawn(app, 100, 40).join("\n")
}
fn menu_text(app: &App) -> String {
    app.over.last().unwrap().text.iter().flat_map(|row| &row.spans).map(|span| span.text.as_str()).collect::<Vec<_>>().join(" ")
}

#[test]
fn who_commits_is_said_over_the_button_of_a_goal_and_goes_with_the_press() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let with = |more: Json, landing: Json| {
        let mut app = goal_open(json!([{ "kind": "tests", "ok": true, "value": null }]), some_chats());
        app.known.agents.insert("p".into(), Agents { agents: vec![Agent { id: "claude".into(), label: "Claude".into(), installed: true, state: "ready".into(), ..Agent::default() }], first: Some("claude".into()), ..Agents::default() });
        app.keep_answer("/api/settings?project=p", Settings { values: json!({ "landing": landing }), ..Settings::default() });
        let mut whole = serde_json::to_value(&**app.goals["g"].as_ref().unwrap()).unwrap();
        whole["lands"]["commits"] = json!({ "files": 3, "by": "app", "agent": true, "then": "Merges it into main." });
        app.goals.insert("g".into(), Ok(Rc::new(serde_json::from_value(whole).unwrap())));
        let mut line = ready_goal(json!([{ "kind": "tests", "ok": true, "value": null }]));
        more.as_object().unwrap().iter().for_each(|(name, value)| line[name] = value.clone());
        hear(&mut app, json!({ "type": "lists", "whole": false, "projects": [], "chats": [], "goals": [line], "gone": [] }));
        app
    };
    let click = |app: &mut App, words: &str| {
        let screen = drawn(app, 100, 40);
        let y = screen.iter().position(|line| line.contains(words)).unwrap_or_else(|| panic!("{words} is not on\n{}", screen.join("\n")));
        let x = screen[y].split(words).next().unwrap().chars().count() + 1;
        [Hand::Press, Hand::Release].into_iter().for_each(|hand| app.input(Input::Mouse { hand, x: x as _, y: y as _ }));
    };
    let mut app = with(json!({}), json!({ "how": "merge", "commits": "app" }));
    let screen = drawn(&mut app, 100, 40).join("\n");
    assert!(screen.contains("CinderTrack commits 3 files as one commit. Merges it into main."), "{screen}");
    click(&mut app, "Who commits");
    assert_eq!(labels(&app), ["CinderTrack commits", "Claude commits"]);
    assert!(told(&app, "goal-land").is_empty(), "a choice lands nothing");

    // Where nobody has chosen it is the agent.
    let mut app = with(json!({}), json!({ "how": "merge" }));
    let screen = drawn(&mut app, 100, 40).join("\n");
    assert!(screen.contains("Claude commits 3 files in its own words. Then CinderTrack takes over."), "{screen}");
    click(&mut app, "Commit on");
    assert_eq!(told(&app, "goal-land")[0]["commits"], "agent");

    let mut app = with(json!({ "commitsFirst": true }), json!({ "how": "merge", "commits": "agent" }));
    assert!(drawn(&mut app, 100, 40).join("\n").contains("Claude commits first"));
    click(&mut app, "Not yet");
    assert_eq!(told(&app, "goal-not-yet").len(), 1);
}

#[test]
fn a_goal_that_is_ready_is_ended_as_it_is() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = goal_open(json!([]), some_chats());
    drawn(&mut app, 100, 30);
    press(&mut app, Code::Char('e'));
    let sent = told(&app, "goal-end");
    assert_eq!((&sent[0]["goalId"], &sent[0]["round"]), (&json!("g"), &json!(app.store.goals["g"].round)), "{sent:?}");
}
#[test]
fn a_goal_that_is_done_is_reopened_with_what_is_still_missing() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let done = |more: Json, others: Vec<Json>| {
        let mut app = goal_open(json!([]), some_chats());
        let mut line = asking_goal("g", json!({ "state": "done", "question": null, "round": 2 }));
        more.as_object().unwrap().iter().for_each(|(name, value)| line[name] = value.clone());
        let goals = [vec![line], others].concat();
        hear(&mut app, json!({ "type": "lists", "whole": false, "projects": [], "chats": [], "goals": goals, "gone": [] }));
        app
    };
    let mut app = done(json!({}), vec![]);
    let screen = drawn(&mut app, 100, 30);
    let y = screen.iter().position(|line| line.contains("Reopen…")).unwrap_or_else(|| panic!("{}", screen.join("\n")));
    let x = screen[y].split("Reopen…").next().unwrap().chars().count() + 1;
    [Hand::Press, Hand::Release].into_iter().for_each(|hand| app.input(Input::Mouse { hand, x: x as _, y: y as _ }));
    "The cart too".chars().for_each(|sign| press(&mut app, Code::Char(sign)));
    press(&mut app, Code::Enter);
    let sent = told(&app, "send");
    assert_eq!((&sent[0]["chatId"], &sent[0]["message"]["text"], &sent[0]["again"]), (&json!("rest"), &json!("The cart too"), &json!({ "goalId": "g", "round": 2 })), "{sent:?}");
    // One that was taken back goes on by itself, and a chat has one open goal at a time.
    for mut app in [done(json!({ "back": "done" }), vec![]), done(json!({}), vec![asking_goal("other", json!({ "state": "working", "question": null }))])] {
        assert!(!drawn(&mut app, 100, 30).join("\n").contains("Reopen…"));
    }
}

#[test]
fn a_chat_is_cleared_only_after_a_question_that_names_its_open_goal() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = with_line(json!({}));
    hear(&mut app, json!({ "type": "lists", "whole": false, "projects": [], "chats": [], "goals": [asking_goal("g", json!({ "leadChatId": "rest" }))], "gone": [] }));
    app.open_chat_menu("rest");
    choose(&mut app, &t!("afresh.clear"));
    assert!(menu_text(&app).contains("stays open") && told(&app, "clear").is_empty(), "{}", menu_text(&app));
    choose(&mut app, &t!("afresh.clear"));
    assert_eq!(told(&app, "clear")[0]["chatId"], "rest");
    // The core refuses it while something is at work there, so it is not offered then.
    let mut app = with_line(json!({ "state": "working", "since": now() }));
    app.open_chat_menu("rest");
    assert!(!labels(&app).contains(&t!("afresh.clear")));
}

#[test]
fn a_turn_written_before_the_message_that_began_it_is_counted_with_it() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = with_line(json!({}));
    let mut rows = talk_rows();
    rows.push(row(6, "turn", json!({ "woken": false, "endedAt": now(), "how": "done", "model": "opus", "used": {}, "byKey": false })));
    let mut asked = row(7, "words", json!({ "who": "person", "text": "And the wind", "files": [] }));
    asked["turnId"] = json!("r6");
    rows.push(asked);
    open(&mut app, "rest", rows);
    drawn(&mut app, 100, 40);
    app.talks.get_mut("rest").unwrap().chosen = Some("r5".into());
    app.open_entry_menu("rest");
    choose(&mut app, &t!("chat.backToHere"));
    assert!(menu_text(&app).contains(&t!("chat.backLoses", count = 1)), "{}", menu_text(&app));
}

#[test]
fn the_files_go_back_alone_and_only_by_a_plan_that_was_seen() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = with_line(json!({}));
    let mut rows = talk_rows();
    let next = |at, kind, body| { let mut one = row(at, kind, body); one["turnId"] = Json::Null; one };
    rows.push(next(6, "words", json!({ "who": "person", "text": "And the wind", "files": [] })));
    rows.push(next(7, "turn", json!({ "woken": false, "endedAt": now(), "how": "done", "model": "opus", "used": {}, "byKey": false })));
    open(&mut app, "rest", rows);
    drawn(&mut app, 100, 40);
    app.talks.get_mut("rest").unwrap().chosen = Some("r5".into());
    app.open_entry_menu("rest");
    assert!(labels(&app).contains(&t!("chat.backOnlyFiles")));
    choose(&mut app, &t!("chat.backToHere"));
    assert!(menu_text(&app).contains(&t!("chat.backLoses", count = 1)), "{}", menu_text(&app));
    choose(&mut app, &t!("chat.backGo"));
    assert_eq!(told(&app, "go-back")[0]["files"], false);
    let action = json!({ "type": "files-back", "chatId": "rest", "itemId": "r6" });
    app.ask_files_back(action.clone(), Ok(json!({ "state": "nothing" })));
    assert!(app.over.is_empty() && told(&app, "files-back").is_empty());
    app.ask_files_back(action, Ok(json!({ "state": "ready", "token": "seen", "rows": [{ "path": "a.ts", "does": "write" }], "left": [] })));
    choose(&mut app, &t!("chat.backGo"));
    assert_eq!(told(&app, "files-back")[0]["agreed"], json!({ "token": "seen", "also": [] }));
    // With the talk, and no file to change: the core takes no files without a plan.
    app.ask_back(json!({ "type": "go-back", "chatId": "rest", "itemId": "r6", "files": true }), &json!({ "state": "nothing" }), on(|_| {}), None, |_, _| {});
    assert_eq!(told(&app, "go-back")[1]["files"], false);
}

#[test]
fn a_going_back_is_undone_from_over_the_box() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = with_line(json!({ "wentBack": { "at": 7, "turns": 2, "files": false } }));
    let says = screen(&mut app);
    assert!(says.contains(&t!("chat.wentBack.talk", count = 2)) && says.contains(&t!("chat.backUndoable")), "{says}");
    let undo = app.box_doings().into_iter().find(|item| item.label == t!("chat.wentBack.ask")).and_then(|item| item.press).unwrap();
    undo.go(&mut app);
    assert_eq!(told(&app, "back-undo")[0], json!({ "type": "back-undo", "chatId": "rest", "at": 7.0, "files": false }));
    // The files can be left as they are.
    let action = json!({ "type": "back-undo", "chatId": "rest", "at": 7, "files": false });
    let plan = json!({ "state": "ready", "token": "seen", "rows": [{ "path": "a.ts", "does": "write" }], "left": [] });
    app.ask_undo_back(action.clone(), true, Ok(plan.clone()));
    choose(&mut app, &t!("chat.wentBack.go"));
    assert_eq!((&told(&app, "back-undo")[1]["files"], &told(&app, "back-undo")[1]["agreed"]["token"]), (&json!(true), &json!("seen")));
    app.ask_undo_back(action, true, Ok(plan));
    app.over.last_mut().unwrap().chosen = 2;
    press(&mut app, Code::Enter);
    choose(&mut app, &t!("chat.wentBack.go"));
    assert_eq!((&told(&app, "back-undo")[2]["files"], told(&app, "back-undo")[2].get("agreed")), (&json!(false), None));
}

#[test]
fn a_message_is_read_at_once_by_a_key_of_its_own_and_no_other_key_changes() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = with_line(json!({ "state": "working", "since": now() }));
    let mut say = |text: &str, key: Key| {
        text.chars().for_each(|sign| press(&mut app, Code::Char(sign)));
        app.input(Input::Key(key));
        app.store.out.last().unwrap()["action"].clone()
    };
    let alt = Key { alt: true, ..Key::plain(Code::Char('t')) };
    let sent = say("Stop there", alt);
    assert_eq!((&sent["type"], &sent["now"]), (&json!("steer"), &json!(true)));
    let sent = say("Then this", Key { ctrl: true, ..Key::plain(Code::Char('t')) });
    assert_eq!((&sent["type"], sent.get("now")), (&json!("steer"), None));
    assert_eq!(say("And that", Key::plain(Code::Enter))["type"], "send");
    // A command is a turn of its own.
    assert_eq!(say("/fold it", alt)["type"], "send");
}

#[test]
fn an_agent_is_said_to_be_starting_only_when_its_process_has_to_start() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let line = |is_up: bool| {
        let mut more = json!({ "queue": [{ "id": "a", "text": "Go on", "files": [] }] });
        if is_up { more["isUp"] = json!(true); }
        more
    };
    let mut app = with_line(line(false));
    let starts = t!("chat.onItsWay", agent = app.agent_name("rest"));
    let says = |app: &mut App| { let screen = screen(app); (screen.contains(&starts), screen.contains(&t!("chat.sending"))) };
    assert_eq!(says(&mut app), (true, false));
    lists(&mut app, vec![chat("rest", "Mend the tests", line(true))]);
    assert_eq!(says(&mut app), (false, true));
}

#[test]
fn what_the_agent_was_given_can_be_hurried_and_taken_back_but_not_moved() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let message = |id: &str, text: &str| json!({ "id": id, "text": text, "files": [] });
    let mut app = with_line(json!({ "state": "working", "since": now(), "given": ["a"], "queue": [message("a", "Given"), message("b", "Waits")] }));
    let says = screen(&mut app);
    assert!(says.lines().any(|line| line.contains("Given") && line.contains(&t!("box.readsNext"))), "{says}");
    let of = |app: &mut App, name: &str| {
        let press = app.box_doings().into_iter().find(|item| item.label == t!("box.waiting")).and_then(|item| item.press).unwrap();
        press.go(app);
        choose(app, name);
        labels(app)
    };
    assert_eq!(of(&mut app, "Given"), [t!("box.now"), t!("box.takeBack")]);
    choose(&mut app, &t!("box.now"));
    assert_eq!((&told(&app, "steer")[0]["now"], &told(&app, "steer")[0]["message"]["id"]), (&json!(true), &json!("a")));
    let all = of(&mut app, "Waits");
    assert!([t!("box.steerNow"), t!("box.now"), t!("box.edit"), t!("box.up")].iter().all(|one| all.contains(one)), "{all:?}");
}

#[test]
fn a_thought_stands_whole_and_the_summary_of_a_fold_opens() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = with_line(json!({}));
    let mut rows = talk_rows();
    rows.push(row(6, "thought", json!({ "text": "First the wind.\n\nThen the string." })));
    rows.push(row(7, "folded", json!({ "reason": "full", "summary": "The kite page **has** 49 tests." })));
    rows.push(row(8, "words", json!({ "who": "agent", "text": "All of it is done now, and here is why it took a while.", "files": [] })));
    open(&mut app, "rest", rows);
    let says = screen(&mut app);
    assert!(says.contains("⋯ First the wind.") && says.contains("    Then the string."), "{says}");
    assert!(says.contains(&format!("▸ {}", t!("chat.folded"))) && !says.contains("49 tests."), "{says}");
    app.talks.get_mut("rest").unwrap().chosen = Some("r7".into());
    app.press_entry("rest");
    assert!(screen(&mut app).contains("The kite page has 49 tests."));
}

#[test]
fn words_a_project_brought_are_sent_at_once_only_where_all_of_them_were_seen() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = with_line(json!({}));
    let long = "Look at every file\nand then push";
    app.offer_commands_of(serde_json::from_value(json!({ "commands": [], "wrong": ["Odd"], "prompts": [
        { "name": "Short", "text": "Go on", "send": true }, { "name": "Long", "text": long, "send": true }, { "name": "Mine", "text": long, "send": true, "own": true }, { "name": "Laid", "text": "Hm" },
    ] })).unwrap());
    let put = |name| t!("desk.prompts.doPut", name = name);
    let send = |name| t!("desk.prompts.doSend", name = name);
    assert_eq!(labels(&app), [send("Short"), put("Long"), send("Mine"), put("Laid")]);
    assert!(menu_text(&app).contains("Odd"));
    choose(&mut app, &put("Long"));
    assert_eq!(app.draft().field.text, long);
    assert!(told(&app, "send").is_empty());
}

#[test]
fn a_chat_is_muted_moved_and_tied_to_an_issue() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = with_line(json!({ "muted": true }));
    let says = drawn(&mut app, 160, 40).join("\n");
    assert!(says.lines().any(|line| line.contains("Mend the t") && line.contains(" ⊘")), "{says}");
    app.open_chat_menu("rest");
    choose(&mut app, &t!("list.quiet.unmute"));
    assert_eq!(told(&app, "mute")[0]["muted"], false);
    app.store.projects.push(ProjectLine { id: "q".into(), name: "Sleds".into(), path: "/w/sleds".into(), ..ProjectLine::default() });
    app.store.projects.push(ProjectLine { id: "far~box".into(), name: "Far".into(), ..ProjectLine::default() });
    app.open_chat_menu("rest");
    choose(&mut app, &t!("list.menu.more"));
    choose(&mut app, &t!("move.menu"));
    assert!(menu_text(&app).starts_with("The agent begins anew there"));
    assert_eq!(labels(&app), ["Sleds".to_string(), t!("frame.otherFolder")], "only what lies on the same computer");
    choose(&mut app, "Sleds");
    assert_eq!(told(&app, "move")[0]["projectId"], "q");
    let issue = json!({ "number": 12, "title": "Wind", "address": "https://github.com/a/b/issues/12", "open": true });
    app.offer_issues("rest", false, serde_json::from_value(json!({ "state": "list", "issues": [issue] })).unwrap());
    choose(&mut app, "#12 Wind");
    assert_eq!(told(&app, "issue")[0]["issue"], issue);
    app.offer_issues("rest", false, serde_json::from_value(json!({ "state": "no-gh" })).unwrap());
    assert!(app.over.is_empty() && app.said.as_ref().is_some_and(|said| said.is_trouble));
}

#[test]
fn the_agents_own_terminal_is_opened_and_closed_from_the_menu_and_a_copy_only_where_it_cannot_be() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = with_line(json!({}));
    app.open_chat_more("rest");
    assert!(labels(&app).contains(&t!("list.quiet.terminal")));
    app.known.agents.get_mut("p").unwrap().agents[0].abilities.shares_terminal = true;
    app.open_chat_more("rest");
    assert!(!labels(&app).contains(&t!("list.quiet.terminal")) && !labels(&app).contains(&t!("list.quiet.shareOpen")));
    app.open_chat_menu("rest");
    choose(&mut app, &t!("list.quiet.shareOpen"));
    assert_eq!(told(&app, "terminal")[0]["on"], true);
    lists(&mut app, vec![chat("rest", "Mend the tests", json!({ "inTerminal": true }))]);
    app.open_chat_menu("rest");
    choose(&mut app, &t!("list.quiet.shareClose"));
    assert_eq!(told(&app, "terminal")[1]["on"], false);
}

#[test]
fn a_copy_in_the_terminal_begins_only_with_a_whole_session_of_plain_letters() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = with_line(json!({}));
    let mut says = |session: Json| {
        app.said = None;
        app.copy_in_terminal("rest", &serde_json::from_value(session).unwrap());
        app.said.take().map(|said| said.text)
    };
    assert_eq!(says(json!({ "session": "x; rm -rf ~", "hasMore": false })), Some(t!("list.quiet.sessionNone")));
    assert_eq!(says(json!({ "session": null, "hasMore": false })), Some(t!("list.quiet.sessionNone")));
    assert_eq!(says(json!({ "session": "ab-12", "hasMore": true })), Some(t!("list.quiet.sessionMore")));
    assert_eq!(says(json!({ "session": "ab-12", "hasMore": false })), None);
}

#[test]
fn a_development_server_is_agreed_to_before_it_runs() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = with_line(json!({}));
    let server = |name: &str, state: &str, agreed: bool| json!({ "name": name, "line": format!("npm run {name}"), "port": 5173, "state": state, "id": name, "agreed": agreed });
    app.keep_answer("/api/projects/p/servers?chat=rest", serde_json::from_value::<super::super::servers::Servers>(json!({ "servers": [server("web", "off", false), server("api", "up", true)], "wrong": [] })).unwrap());
    app.servers_at = app.now;
    app.open_page(super::super::panel::Page::Servers);
    let says = screen(&mut app);
    assert!(says.contains(&t!("browser.server.up", address = "localhost:5173")) && says.contains("npm run web"), "{says}");
    press(&mut app, Code::Enter);
    assert_eq!(app.over.last().unwrap().title, t!("shell.runAsk", name = "web"));
    assert!(menu_text(&app).contains("npm run web"), "{}", menu_text(&app));
}

#[test]
fn who_names_the_chats_and_how_many_helpers_a_provider_has_is_chosen_in_two_steps() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = with_line(json!({}));
    let model = |id: &str, rank: f64| ModelLine { id: id.into(), label: id.into(), rank, ..ModelLine::default() };
    let agent = |id: &str, can_name| Agent { id: id.into(), label: id.into(), installed: true, state: "ready".into(), can_name, models: vec![model("dear", 9.0), model("cheap", 1.0)], ..Agent::default() };
    app.known.agents.insert("p".into(), Agents { agents: vec![agent("claude", true), agent("pi", false)], first: Some("claude".into()), ..Agents::default() });
    app.open_named_by(&json!({ "adapter": "claude", "model": "cheap" }));
    assert_eq!(labels(&app), [t!("settings.chat.names.own"), "claude".into()], "one that cannot name is not offered");
    choose(&mut app, "claude");
    let on: Vec<_> = app.over.last().unwrap().items.iter().map(|item| (item.label.clone(), item.is_on)).collect();
    assert_eq!(on, [(t!("settings.chat.names.cheapest"), false), ("cheap".into(), true), ("dear".into(), false)]);
    app.over.clear();
    app.open_providers(&json!({ "how": "chosen", "atOnce": 3, "providers": [{ "adapter": "claude", "upTo": "dear", "atOnce": 2 }] }));
    let menu = app.over.last().unwrap();
    assert_eq!((menu.items[0].fact.as_str(), menu.items[1].fact.as_str()), ("2", ""));
    choose(&mut app, "claude");
    let on: Vec<_> = app.over.last().unwrap().items.iter().filter(|item| item.is_on).map(|item| item.label.clone()).collect();
    assert_eq!(on, ["dear", "2"]);
    app.over.clear();
    // One that may not be called has no number.
    app.open_providers(&json!({ "how": "chosen", "atOnce": 3, "providers": [] }));
    choose(&mut app, "pi");
    assert!(!labels(&app).contains(&t!("settings.work.atOnce")));
    // The core takes no choice without a provider: which ones is asked first.
    app.over.clear();
    app.open_delegation(&json!({ "how": "off", "atOnce": 3, "providers": [] }));
    choose(&mut app, &t!("settings.work.how.chosen"));
    assert_eq!(labels(&app), ["claude", "pi"]);
}

#[test]
fn the_foot_of_the_list_shows_the_plans_one_wants_there() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = with_line(json!({}));
    let plan = |id: &str, share: f64| PlanOf { adapter: id.into(), label: id.into(), meters: vec![Meter { id: "w".into(), span: Some("week".into()), share, ..Meter::default() }], ..PlanOf::default() };
    app.known.plan = Some(Plan { agents: vec![plan("claude", 0.2), plan("codex", 0.7), plan("pi", 0.1)] });
    let shown = |app: &App| app.meters().iter().map(|row| row.spans[0].text.trim().to_string()).collect::<Vec<_>>();
    assert_eq!(shown(&app), ["claude"], "of the open chat");
    app.chat = None;
    assert_eq!(shown(&app), ["codex"], "nearest to its end");
    let set = |app: &mut App, value: Json| _ = app.known.settings.insert(String::new(), Settings { values: json!({ "usageAtFoot": value }), ..Settings::default() });
    set(&mut app, json!(["pi", "claude"]));
    assert_eq!(shown(&app), ["pi", "claude"]);
    set(&mut app, json!([]));
    assert!(shown(&app).is_empty());
}

#[test]
fn a_chat_of_another_account_shows_the_plan_of_that_one() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let meter = |share: f64| vec![Meter { id: "w".into(), span: Some("week".into()), share, ..Meter::default() }];
    let its = PlanOf { adapter: "claude".into(), label: "Claude".into(), meters: meter(0.6), accounts: vec![AccountPlan { id: "w".into(), name: "Work".into(), meters: meter(0.1), held: vec![HeldChat { chat_id: "rest".into(), until: None }] }], ..PlanOf::default() };
    let shown = |options: Json| {
        let mut app = with_line(json!({ "options": options }));
        app.known.plan = Some(super::super::by_account(Plan { agents: vec![its.clone()] }));
        let line = app.store.chats["rest"].clone();
        (app.meters()[0].spans[0].text.trim().to_string(), app.held(&line))
    };
    let options = |more: Json| { let mut all = json!({ "model": "opus", "effort": null, "permission": "ask", "fast": false }); all.as_object_mut().unwrap().extend(more.as_object().unwrap().clone()); all };
    assert_eq!(shown(options(json!({}))), ("Claude, Main".into(), Some(None)));
    assert_eq!(shown(options(json!({ "account": "w" }))).0, "Claude, Work");
}

#[test]
fn a_chat_that_the_plan_stopped_goes_on_then_only_once_somebody_says_so() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let stopped = |more: Json, until: Option<f64>, held: bool| {
        let mut app = with_line(more);
        let meter = Meter { id: "w".into(), share: 1.0, blocked: true, resets_at: until, ..Meter::default() };
        let held = if held { vec![HeldChat { chat_id: "rest".into(), until }] } else { vec![] };
        app.known.plan = Some(Plan { agents: vec![PlanOf { adapter: "claude".into(), meters: vec![meter], held, ..PlanOf::default() }] });
        app
    };
    /// Presses the line with these words, where there is one.
    fn press_line(app: &mut App, words: &str) -> bool {
        let Some((x, y)) = drawn(app, 100, 40).iter().zip(0..).find_map(|(line, y)| Some((width(line.split_once(words)?.0) as u16, y))) else { return false };
        [Hand::Press, Hand::Release].into_iter().for_each(|hand| app.input(Input::Mouse { hand, x, y }));
        true
    }
    let soon = Some((now() + 120 * MINUTE) as f64);
    let (go_on, never_mind) = (t!("box.goOnThen"), t!("frame.leaveIt"));
    let asked = |on: bool| json!({ "type": "go-on-after-limit", "chatId": "rest", "on": on });

    let queue = json!([{ "id": "m", "text": "And the footer", "files": [] }]);
    let mut app = stopped(json!({ "queueHeld": true, "queue": queue }), soon, true);
    assert!(screen(&mut app).contains("It can be used again at"), "{}", screen(&mut app));
    let sends = |app: &mut App| app.box_doings().iter().any(|item| item.label == t!("box.goOn"));
    assert!(screen(&mut app).contains(&t!("box.goOn")) && sends(&mut app), "{}", screen(&mut app));
    assert!(press_line(&mut app, &go_on));
    assert_eq!(told(&app, "go-on-after-limit"), [asked(true)]);

    lists(&mut app, vec![chat("rest", "Mend the tests", json!({ "queueHeld": true, "queue": queue, "goesOnAt": now() + 121 * MINUTE }))]);
    assert!(screen(&mut app).contains("This chat goes on by itself at") && !screen(&mut app).contains(&go_on), "{}", screen(&mut app));
    // What waits goes then by itself.
    assert!(screen(&mut app).contains("And the footer") && !screen(&mut app).contains(&t!("box.goOn")) && !sends(&mut app), "{}", screen(&mut app));
    assert!(press_line(&mut app, &never_mind));
    assert_eq!(told(&app, "go-on-after-limit").len(), 1, "the second press of two in a row lands there");
    app.now += ask::GUARD;
    assert!(press_line(&mut app, &never_mind));
    assert_eq!(told(&app, "go-on-after-limit"), [asked(true), asked(false)]);

    // Nothing would go on then: it was not stopped, nobody knows when, or its parent decides.
    let helper = json!({ "queueHeld": true, "parentChatId": "other", "helper": { "state": "ended", "name": "Reads" } });
    for (more, until, held) in [(json!({}), soon, false), (json!({ "queueHeld": true }), None, true), (helper, soon, true)] {
        let mut app = stopped(more, until, held);
        assert!(screen(&mut app).contains("has reached its limit") && !press_line(&mut app, &go_on), "{}", screen(&mut app));
    }
    // In the minute between the end of the limit and going on it is still said.
    let mut app = with_line(json!({ "queueHeld": true, "goesOnAt": now() + MINUTE / 2 }));
    assert!(screen(&mut app).contains("This chat goes on by itself at"), "{}", screen(&mut app));
}

#[test]
fn a_reply_names_the_answer_in_one_line_and_every_place_shows_its_own_words_alone() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = with_line(json!({}));
    let answer = format!("All **49 tests** pass now. {}Shall I push it?", "Every kite is drawn once. ".repeat(40));
    let mut rows = talk_rows();
    rows.pop();
    rows.push(row(5, "words", json!({ "who": "agent", "text": answer, "files": [] })));
    open(&mut app, "rest", rows.clone());
    screen(&mut app);
    let reply = |app: &mut App| {
        app.talks.get_mut("rest").unwrap().chosen = Some("r5".into());
        app.open_entry_menu("rest");
        choose(app, &t!("chat.reply"));
    };
    reply(&mut app);
    let says = screen(&mut app);
    assert!(says.contains("↰ Replying to “All 49 tests pass now.") && says.contains("✕"), "{says}");
    // An empty box lets go of it by the key that empties it.
    press(&mut app, Code::Backspace);
    assert!(app.draft().answers.is_none());
    reply(&mut app);
    "Yes".chars().for_each(|sign| press(&mut app, Code::Char(sign)));
    app.tell_drafts(true);
    let its = crate::reply::Reply::to("r5", true, &answer);
    assert_eq!(told(&app, "draft").last().unwrap()["text"], json!(its.with("Yes")));
    press(&mut app, Code::Enter);
    let sent = told(&app, "send").last().unwrap()["message"].clone();
    assert_eq!(sent["text"], json!(its.with("Yes")));
    assert!(sent["text"].as_str().unwrap().len() < 250 && app.draft().answers.is_none());
    // Sent, waiting and back in the box.
    let is_bare = |says: &str| says.contains("Yes") && !says.contains("Replying to your");
    let says = screen(&mut app);
    assert!(is_bare(&says) && says.contains("↰ All 49 tests pass now."), "{says}");
    lists(&mut app, vec![chat("rest", "Mend the tests", json!({ "state": "working", "since": now(), "queue": [{ "id": "q", "text": its.with("Yes, now"), "files": [] }] }))]);
    let says = screen(&mut app);
    assert!(is_bare(&says), "{says}");
    app.put_ahead("rest", &its.with("Yes, now"), vec![]);
    assert_eq!((app.draft().field.text.clone(), app.draft().answers.clone()), ("Yes, now".to_string(), Some(its)));
}

#[test]
fn what_another_device_wrote_comes_with_what_it_answers() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let its = crate::reply::Reply::to("r5", true, "All pass.");
    let mut app = with_line(json!({}));
    lists(&mut app, vec![chat("rest", "Mend the tests", json!({ "draft": { "text": its.with("Half a"), "files": [], "at": 5 } }))]);
    assert_eq!((app.draft().field.text.clone(), app.draft().answers.clone()), ("Half a".to_string(), Some(its)));
}

#[test]
fn the_updates_of_agents_say_what_runs_what_failed_and_what_a_press_would_run() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    let of = |id: &str, more: Json| json!({ "id": id, "isOlder": true, "command": format!("{id} update"), "waits": more["waits"], "update": more["update"], "why": more["why"] });
    app.keep_answer::<settings::Versions>("/api/agents/versions", serde_json::from_value(json!({ "agents": [
        of("claude", json!({ "update": { "state": "running" } })), of("codex", json!({ "update": { "state": "failed" } })), of("pi", json!({ "why": "Close one first." })), of("amp", json!({ "waits": "turn" })),
    ] })).unwrap());
    app.open_newer();
    assert_eq!(labels(&app), ["Not any more", "Update all", "When nothing is at work"]);
    let says = menu_text(&app).split_whitespace().collect::<Vec<_>>().join(" ");
    for part in ["terminal “Update claude”", "The shell “Update codex” says why", "Close one first.", "Waits its turn", "codex update", "pi update"] {
        assert!(says.contains(part), "{part}: {says}");
    }
    assert!(!says.contains("claude update") && !says.contains("amp update"), "{says}");
}
