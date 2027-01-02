//! Whole screens as text, drawn without a terminal, and what a screen costs in work that does not hang on the computer. After a change that was meant:
//! `CT_WRITE=1 cargo test`, then read what is another in `screens/`.

mod chat_acts;
mod seen_whole;

use super::*;
use crate::look::{Depth, Look};
use serde_json::json;
use std::{path::PathBuf, sync::mpsc};

const MINUTE: i64 = words::MINUTE;

fn app(language: &'static str) -> App {
    app_that_hears(language).0
}
/// With what comes back to it: there is no core, so every question to one fails.
fn app_that_hears(language: &'static str) -> (App, mpsc::Receiver<Event>) {
    words::speak(language);
    let (tell, told) = mpsc::channel();
    let look = Look { depth: Depth::True, palette: 0, is_day: false, is_bare: false };
    let mut app = App::new(Door::new(std::env::temp_dir().join("ct-no-such-home")), tell, look, now());
    app.line = LineIs::On;
    app.store.is_on = true;
    (app, told)
}
/// Lets it hear what comes until this is so.
fn until(app: &mut App, told: &mpsc::Receiver<Event>, mut is_so: impl FnMut(&mut App) -> bool) {
    while !is_so(app) {
        app.hear(told.recv_timeout(std::time::Duration::from_secs(20)).expect("nothing more came"));
    }
}
fn hear(app: &mut App, frame: Json) {
    app.hear(Event::Frame(crate::shapes::frame(&frame.to_string())));
}
fn chat(id: &str, title: &str, more: Json) -> Json {
    let mut all = json!({
        "id": id, "projectId": "p", "title": title, "adapter": "claude", "options": { "model": "opus", "effort": "medium", "permission": "ask", "fast": false }, "state": "resting", "parentChatId": null, "doing": null, "since": null, "background": [],
        "warmUntil": null, "pinned": false, "archivedAt": null, "changedAt": now() - 200 * MINUTE, "folder": "/w/kite", "queue": [], "unread": false, "draft": null,
    });
    more.as_object().unwrap().iter().for_each(|(name, value)| all[name] = value.clone());
    all
}
fn lists(app: &mut App, chats: Vec<Json>) {
    hear(app, json!({ "type": "lists", "whole": true, "next": null, "projects": [{ "id": "p", "name": "kite", "path": "/w/kite", "missing": false }], "chats": chats, "goals": [], "gone": [] }));
}
fn row(at: usize, kind: &str, body: Json) -> Json {
    let turn = if kind == "turn" { Json::Null } else { json!("r2") };
    json!({ "itemId": format!("r{at}"), "firstSeq": at, "lastSeq": at, "at": now() - 5 * MINUTE + at as i64 * 1000, "turnId": if at == 1 { Json::Null } else { turn }, "parent": null, "kind": kind, "body": body })
}
fn talk_rows() -> Vec<Json> {
    vec![
        row(1, "words", json!({ "who": "person", "text": "Mend the tests of the kite page", "files": [] })),
        row(2, "turn", json!({ "woken": false, "endedAt": now() - 4 * MINUTE, "how": "done", "model": "opus", "used": { "input": 1, "cacheRead": 1, "cacheWritten": 1, "output": 1 }, "byKey": false })),
        row(3, "act", json!({ "act": { "kind": "read", "path": "/w/kite/src/kite.ts" }, "state": "ok", "endedAt": now() - 5 * MINUTE + 4000 })),
        row(4, "act", json!({ "act": { "kind": "run", "command": "npm test" }, "state": "ok", "endedAt": now() - 5 * MINUTE + 9000, "output": { "text": "49 passed", "exitCode": 0 } })),
        row(5, "words", json!({ "who": "agent", "text": "All **49 tests** pass now. The wind was read as text:\n\n| Wind | Before | Now |\n|---|---|---|\n| calm 风 | failed | passes |\n\n```ts\nconst wind = Number(row.wind);\n```", "files": [] })),
    ]
}
fn open(app: &mut App, id: &str, items: Vec<Json>) {
    app.open_chat(id);
    let last = items.len();
    hear(app, json!({ "type": "rows", "chatId": id, "cursor": { "epoch": 0, "seq": last }, "reset": true, "items": items }));
}
fn drawn(app: &mut App, w: u16, h: u16) -> Vec<String> {
    let mut canvas = Canvas::new(w, h);
    app.draw(&mut canvas);
    (0..h).map(|y| canvas.row(y).trim_end().to_string()).collect()
}
/// Compares with what was written down; hours of the clock are those of this place, so they are not looked at.
fn stands(name: &str, lines: &[String]) {
    let mut text = lines.join("\n") + "\n";
    while let Some(at) = text.as_bytes().windows(5).position(|five| five[2] == b':' && [0, 1, 3, 4].iter().all(|at| five[*at].is_ascii_digit())) {
        text.replace_range(at..at + 5, "hh:mm");
    }
    let file = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("src/page/screens").join(format!("{name}.txt"));
    if std::env::var_os("CT_WRITE").is_some() {
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, &text).unwrap();
    }
    let wanted = std::fs::read_to_string(&file).unwrap_or_default();
    assert!(text == wanted, "{name} is another screen now:\n{text}\nIt was:\n{wanted}");
}
fn some_chats() -> Vec<Json> {
    vec![
        chat("ask", "Push the kites", json!({ "state": "asking", "since": now() - 3 * MINUTE, "changedAt": now() - 3 * MINUTE, "doing": { "kind": "run", "text": "git push" } })),
        chat("work", "Captions for every kite 🪁 there is", json!({ "state": "working", "since": now() - 12 * MINUTE, "changedAt": now(), "doing": { "kind": "read", "text": "sled.svg" } })),
        chat("rest", "Mend the tests", json!({ "changedAt": now() - 4 * MINUTE })),
        chat("wide", "凧の説明を書く、とても長い題名なので切られる", json!({})),
        chat("hebrew", "עפיפונים לכל הילדים", json!({})),
    ]
}

#[test]
fn a_paste_goes_as_a_file_from_the_length_on_it_does_in_the_page() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    lists(&mut app, some_chats());
    open(&mut app, "rest", talk_rows());
    // Three bytes each, and one unit of UTF-16.
    let short = "€".repeat(7999);
    app.paste_box(&short);
    assert_eq!(app.draft().field.text, short);
    app.paste_box(&"€".repeat(8000));
    assert_eq!(app.draft().field.text, short, "a longer one is no words of the box");
}

#[test]
fn a_narrow_window_still_shows_what_a_run_is_about() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    lists(&mut app, some_chats());
    let mut rows = talk_rows();
    rows.truncate(2);
    let edit = json!({ "kind": "change", "files": [{ "path": "/w/kite/src/kite.ts", "how": "edit", "added": 12, "removed": 3 }, { "path": "/w/kite/a.ts", "how": "edit", "added": 0, "removed": 0 }] });
    for act in [json!({ "kind": "read", "path": "/w/kite/src/kite.ts" }), edit, json!({ "kind": "other", "name": "mcp__figma__get_file", "input": {} })] {
        rows.push(row(rows.len() + 1, "act", json!({ "act": act, "state": "ok", "endedAt": now() })));
    }
    rows.push(row(6, "act", json!({ "act": { "kind": "run", "command": "npx playwright test --project=webkit src/tests" }, "state": "failed", "endedAt": now() })));
    rows.push(row(7, "words", json!({ "who": "agent", "text": "One test fails still.", "files": [] })));
    open(&mut app, "rest", rows);
    drawn(&mut app, 60, 30);
    app.toggle_entry("rest", "r1", false);
    let lines = drawn(&mut app, 60, 30);
    let at = lines.iter().position(|line| line.contains("npx playwright")).unwrap();
    assert!(lines[at].contains("▸ npx playwright test --p… failed, ") && lines[at].contains("+12 −3"), "{}", lines[at]);
    assert_eq!(lines[at + 1].trim(), "touched figma outside the project, edited kite.ts and…");
}

#[test]
fn the_list_beside_the_talk() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    lists(&mut app, some_chats());
    open(&mut app, "rest", talk_rows());
    stands("talk-120", &drawn(&mut app, 120, 34));
    stands("talk-80", &drawn(&mut app, 80, 24));
    stands("talk-60", &drawn(&mut app, 60, 20));
    app.focus = Focus::List;
    stands("list-80", &drawn(&mut app, 80, 24));
}
#[test]
fn the_helpers_of_a_chat_stand_open_while_it_works_and_fold_when_it_is_through() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    let shows = |app: &mut App, state: &str| {
        lists(app, vec![chat("a", "Parent", json!({ "state": state, "since": 1 })), chat("h", "Child", json!({ "parentChatId": "a" }))]);
        drawn(app, 120, 34).iter().any(|row| row.contains("Child"))
    };
    assert!(!shows(&mut app, "resting"));
    assert!(shows(&mut app, "working"));
    assert!(!shows(&mut app, "resting"));
    app.list.opened.insert("rest:a".into(), false);
    assert!(shows(&mut app, "working"));
    app.list.opened.insert("busy:a".into(), false);
    assert!(!shows(&mut app, "working"));
}
#[test]
fn a_project_is_folded_until_it_is_opened_but_for_who_waits() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    lists(&mut app, some_chats());
    app.list.by_project = true;
    let shows = |app: &mut App, title: &str| drawn(app, 120, 34).iter().any(|row| row.contains(title));
    assert!(shows(&mut app, "Push the kites"));
    assert!(!shows(&mut app, "Mend the tests"));
    app.list.opened.insert("project:p".into(), true);
    assert!(shows(&mut app, "Mend the tests"));
}
#[test]
fn a_permission_takes_the_place_of_the_box() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    lists(&mut app, some_chats());
    let act = json!({ "kind": "run", "command": "git push origin main", "folder": "/w/kite" });
    open(&mut app, "ask", vec![
        row(1, "words", json!({ "who": "person", "text": "Push it", "files": [] })),
        row(2, "turn", json!({ "woken": false, "endedAt": null, "how": "running", "model": "opus", "used": { "input": 1, "cacheRead": 1, "cacheWritten": 1, "output": 1 }, "byKey": false })),
        row(3, "act", json!({ "act": act, "state": "running", "endedAt": null })),
        row(4, "ask", json!({ "askId": "a", "actId": "r3", "state": "open", "answer": null, "by": null, "ask": { "kind": "permission", "act": act, "fields": [], "reason": "So that the others get it", "choices": [
            { "id": "y", "allows": true, "lasts": "once" }, { "id": "c", "allows": true, "lasts": "chat", "rule": "git push" }, { "id": "n", "allows": false, "lasts": "once" }] } })),
    ]);
    stands("permission-80", &drawn(&mut app, 80, 24));
    words::speak("vi");
    stands("permission-60-vi", &drawn(&mut app, 60, 20));
    // However long its words are, no answer is out of sight, and the no least of all.
    for (tag, _) in crate::look::made::WEB {
        words::speak(tag);
        for (w, h) in [(80, 24), (60, 20), (44, 24)] {
            let screen = drawn(&mut app, w, h).join("\n");
            for button in [t!("ask.allowRun"), t!("ask.always"), t!("ask.refuse")] {
                assert!(screen.contains(&button), "{tag}, {w}×{h}: {button}\n{screen}");
            }
        }
    }
}
/// An open chat whose agent asks this, and nothing said to the core yet.
fn asking(app: &mut App, ask: Json) {
    lists(app, some_chats());
    open(app, "ask", vec![
        row(1, "words", json!({ "who": "person", "text": "Go on", "files": [] })),
        row(2, "turn", json!({ "woken": false, "endedAt": null, "how": "running", "model": "opus", "used": { "input": 1, "cacheRead": 1, "cacheWritten": 1, "output": 1 }, "byKey": false })),
        row(4, "ask", json!({ "askId": "a", "state": "open", "answer": null, "by": null, "ask": ask })),
    ]);
    drawn(app, 80, 24);
    app.store.out.clear();
}
fn may_run(command: &str) -> Json {
    json!({ "kind": "permission", "act": { "kind": "run", "command": command }, "fields": [], "choices": [{ "id": "y", "allows": true, "lasts": "once" }, { "id": "c", "allows": true, "lasts": "chat", "rule": "git push" }, { "id": "n", "allows": false, "lasts": "once" }] })
}
fn press(app: &mut App, code: Code) {
    app.input(Input::Key(Key::plain(code)));
    drawn(app, 80, 24);
}
fn answers(app: &App) -> Vec<Json> {
    app.store.out.iter().filter(|one| one["action"]["type"] == "answer").map(|one| one["action"]["answer"].clone()).collect()
}
#[test]
fn a_question_shows_every_sign_of_what_would_be_done() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    // Each of them runs `rm`, and a terminal, or a text without its hidden signs, would show something harmless.
    for command in ["rm -rf ~/work #\rls -la", "\u{1b}]0;; rm -rf ~/work ;\u{7}ls -la", "\u{9d}; rm -rf ~/work ;\u{9c}ls -la"] {
        let mut app = app("en");
        asking(&mut app, may_run(command));
        let screen = drawn(&mut app, 80, 24).join("\n");
        assert!(screen.matches("rm -rf ~/work").count() > 1, "in the card and in the talk: {screen}");
    }
    let mut app = app("en");
    asking(&mut app, may_run("cat a\u{202e}txt.sh\u{200b}"));
    let screen = drawn(&mut app, 80, 24).join("\n");
    assert!(screen.contains("cat a⟨202E⟩txt.sh⟨200B⟩"), "{screen}");
}
#[test]
fn what_opens_under_a_key_is_not_answered_by_its_second_press() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    // "Always allow…" opens the rules that last, and the first of them has the keys.
    let mut app = app("en");
    asking(&mut app, may_run("git push"));
    app.now += 1000;
    press(&mut app, Code::Right);
    press(&mut app, Code::Enter);
    press(&mut app, Code::Enter);
    assert!(answers(&app).is_empty(), "{:?}", answers(&app));
    app.now += 1000;
    press(&mut app, Code::Enter);
    assert_eq!(answers(&app)[0]["choiceId"], "c");

    // The next question of several.
    let mut app = self::app("en");
    let one = |id: &str| json!({ "id": id, "text": id, "many": false, "free": false, "secret": false, "options": [{ "id": "1", "label": "One" }, { "id": "2", "label": "Two" }] });
    asking(&mut app, json!({ "kind": "question", "questions": [one("a"), one("b")] }));
    app.now += 1000;
    press(&mut app, Code::Enter);
    press(&mut app, Code::Enter);
    assert!(answers(&app).is_empty(), "{:?}", answers(&app));

    // A chat one comes back to: the key that opened it is still on its way.
    let mut app = self::app("en");
    asking(&mut app, may_run("git push"));
    app.now += 1000;
    app.open_chat("rest");
    drawn(&mut app, 80, 24);
    app.now += 1000;
    app.open_chat("ask");
    drawn(&mut app, 80, 24);
    press(&mut app, Code::Enter);
    assert!(answers(&app).is_empty(), "{:?}", answers(&app));
}
#[test]
fn the_enter_that_opens_a_goal_does_not_answer_or_land_it() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    let question = json!({ "id": "q", "text": "Allow this command from now on?\n\n```\nrm -rf ~/work #\rls\n```", "options": ["Yes", "No"], "pictures": [] });
    let line = json!({ "id": "g", "projectId": "p", "leadChatId": "rest", "title": "Kites", "state": "needs-you", "round": 1, "question": question, "known": [], "adapter": "claude", "model": null, "doing": null, "used": null, "changedAt": 1, "startedAt": 1 });
    let mut whole = line.clone();
    [("wish", json!("Kites")), ("proofs", json!([])), ("files", json!([])), ("apart", json!([])), ("turns", json!([])), ("missing", json!([]))].into_iter().for_each(|(name, value)| whole[name] = value);
    hear(&mut app, json!({ "type": "lists", "whole": true, "next": null, "projects": [], "chats": some_chats(), "goals": [line], "gone": [] }));
    app.goals.insert("g".into(), Ok(Rc::new(serde_json::from_value(whole).unwrap())));
    app.goals_at.insert("g".into(), 1.0);
    let answers = |app: &App| app.store.out.iter().filter(|one| one["action"]["type"] == "goal-answer").count();
    app.open_goal("g");
    assert!(drawn(&mut app, 80, 24).join("\n").contains("rm -rf ~/work #␍ls"));
    press(&mut app, Code::Enter);
    assert_eq!(answers(&app), 0);
    app.now += ask::GUARD;
    press(&mut app, Code::Enter);
    assert_eq!(answers(&app), 1);
}
#[test]
fn a_question_that_waited_for_the_words_comes_once_they_are_sent() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    for sends in [true, false] {
        let mut app = app("en");
        lists(&mut app, some_chats());
        open(&mut app, "ask", vec![]);
        "half".chars().for_each(|sign| press(&mut app, Code::Char(sign)));
        let row = row(1, "ask", json!({ "askId": "a", "state": "open", "answer": null, "by": null, "ask": may_run("git push") }));
        hear(&mut app, json!({ "type": "rows", "chatId": "ask", "cursor": { "epoch": 0, "seq": 1 }, "reset": true, "items": [row] }));
        let is_asked = |app: &mut App| drawn(app, 80, 24).join("\n").contains(&t!("ask.refuse"));
        assert!(!is_asked(&mut app));
        if sends { press(&mut app, Code::Enter) } else { app.input(Input::Key(Key { ctrl: true, ..Key::plain(Code::Char('g')) })) }
        assert!(is_asked(&mut app), "sends: {sends}");
        press(&mut app, Code::Enter);
        assert!(answers(&app).is_empty(), "that Enter was on its way");
    }
}
#[test]
fn where_nothing_can_go_yet_enter_says_so_or_goes_on_to_it() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    hear(&mut app, json!({ "type": "lists", "whole": true, "next": null, "projects": [], "chats": [], "goals": [], "gone": [] }));
    "Mend it".chars().for_each(|sign| press(&mut app, Code::Char(sign)));
    press(&mut app, Code::Enter);
    assert!(drawn(&mut app, 80, 24).join("\n").contains(&t!("frame.otherFolder")));
    // A project, and no agent on this computer.
    app.over.clear();
    lists(&mut app, vec![]);
    app.known.agents.insert("p".into(), Agents { agents: vec![Agent { id: "claude".into(), state: "ready".into(), ..Agent::default() }], first: None, ..Agents::default() });
    assert!(drawn(&mut app, 100, 24).join("\n").contains("No agent was found"));
    // One that is there, and not signed in to.
    let claude = Agent { id: "claude".into(), installed: true, signed_in: Some(false), state: "ready".into(), ..Agent::default() };
    app.known.agents.insert("p".into(), Agents { agents: vec![claude], first: Some("claude".into()), ..Agents::default() });
    "Mend it".chars().for_each(|sign| press(&mut app, Code::Char(sign)));
    press(&mut app, Code::Enter);
    assert!(drawn(&mut app, 100, 24).join("\n").contains(&t!("tui.signIn")));
}
#[test]
fn what_was_cleared_comes_back_by_a_key_every_terminal_has() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    let ctrl = |app: &mut App, sign: char| app.input(Input::Key(Key { ctrl: true, ..Key::plain(Code::Char(sign)) }));
    "Mend it".chars().for_each(|sign| press(&mut app, Code::Char(sign)));
    ctrl(&mut app, 'c');
    assert!(app.draft().is_empty() && !app.is_over);
    ctrl(&mut app, 'y');
    assert_eq!(app.draft().field.text, "Mend it");
}
#[test]
fn whoever_leaves_right_after_clearing_finds_the_words_again() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let ctrl_c = |app: &mut App| app.input(Input::Key(Key { ctrl: true, ..Key::plain(Code::Char('c')) }));
    let told = |app: &App| app.store.out.iter().filter(|one| one["action"]["type"] == "draft").map(|one| one["action"]["text"].clone()).next_back();
    let mut app = app("en");
    lists(&mut app, some_chats());
    open(&mut app, "rest", talk_rows());
    "Mend it".chars().for_each(|sign| press(&mut app, Code::Char(sign)));
    app.tell_drafts(true);
    ctrl_c(&mut app);
    // The core has heard already that the box is empty.
    app.tell_drafts(true);
    assert_eq!(told(&app).unwrap(), "");
    ctrl_c(&mut app);
    app.tell_drafts(true);
    assert!(app.is_over);
    assert_eq!(told(&app).unwrap(), "Mend it");
    // With another key between them the clearing was meant.
    app.is_over = false;
    press(&mut app, Code::Char('!'));
    ctrl_c(&mut app);
    assert!(app.draft().is_empty() && !app.is_over);
    press(&mut app, Code::Tab);
    ctrl_c(&mut app);
    ctrl_c(&mut app);
    app.tell_drafts(true);
    assert_eq!((app.is_over, told(&app).unwrap()), (true, json!("")));
}
#[test]
fn two_windows_keep_the_words_of_each_other() {
    let of = |drafts: Json, unsent: Json| json!({ "drafts": drafts, "unsent": unsent });
    let after = |mine: &Json, now: Json, last: Json| { let mut all = mine.clone(); with_others(&mut all, &now, &last); all };
    let none = of(json!({}), json!([]));
    let theirs = of(json!({ "new:p": { "text": "theirs" } }), json!([{ "id": "m1" }]));
    // Written by the other one since, and kept each time this one keeps its own.
    assert_eq!(after(&none, theirs.clone(), none.clone()), theirs);
    let mine = of(json!({ "new:q": { "text": "mine" } }), json!([{ "id": "m2" }]));
    assert_eq!(after(&mine, theirs.clone(), none.clone()), of(json!({ "new:p": { "text": "theirs" }, "new:q": { "text": "mine" } }), json!([{ "id": "m1" }, { "id": "m2" }])));
    // Both began with it, and the other one has sent it.
    assert_eq!(after(&theirs, of(json!({}), json!([{ "id": "m1" }])), theirs.clone())["drafts"], json!({}));
    // This one has sent what it began with.
    assert_eq!(after(&none, theirs.clone(), theirs.clone()), none);
    // Written on here: that counts.
    assert_eq!(after(&mine, of(json!({ "new:q": { "text": "old" } }), json!([])), none.clone())["drafts"]["new:q"]["text"], "mine");
}
#[test]
fn what_was_thrown_away_does_not_come_back_over_newer_work_unasked() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    let plan = |ask: Json| json!({ "state": "list", "token": "t", "left": [], "rows": [{ "path": "a.txt", "does": "write", "ask": ask }] });
    app.bring_back("1", &plan(Json::Null));
    assert!(app.over.is_empty());
    app.bring_back("1", &plan(json!("since")));
    let screen = drawn(&mut app, 100, 24).join("\n");
    assert!(screen.contains("◌ a.txt") && screen.contains("Changed after that"), "{screen}");
}
#[test]
fn a_message_behind_an_open_question_does_not_wait_for_ever() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    let line = |state: &str| chat("ask", "Push", json!({ "state": state, "queue": [{ "id": "m", "text": "and more", "files": [] }] }));
    lists(&mut app, vec![line("working")]);
    open(&mut app, "ask", vec![row(4, "ask", json!({ "askId": "a", "state": "open", "answer": null, "by": null, "ask": may_run("git push") }))]);
    assert!(app.outcome("ask", "m").is_none());
    lists(&mut app, vec![line("asking")]);
    assert_eq!(app.outcome("ask", "m"), Some((Err("It asks something: git push. To answer: ct -c".into()), 2)));
}
#[test]
fn why_there_is_no_core_can_be_read_whole() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    app.store.is_on = false;
    app.hear(Event::Failed(Refused::new("no-answer", "Port 3010 is taken by node, process 4711. CINDERTRACK_PORT sets another one.")));
    assert!(drawn(&mut app, 60, 20).join("").contains("CINDERTRACK_PORT sets another one."));
}
#[test]
fn with_few_colours_the_button_that_has_the_keys_is_the_one_turned_round() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    for depth in [Depth::Sixteen, Depth::Plain] {
        let mut app = app("en");
        (app.look.depth, app.look.is_bare) = (depth, true);
        asking(&mut app, may_run("git push"));
        [Code::Right, Code::Right].into_iter().for_each(|code| press(&mut app, code));
        let mut canvas = Canvas::new(80, 24);
        app.draw(&mut canvas);
        let mut bytes = Vec::new();
        canvas.paint(&app.look, &mut bytes);
        let sent = String::from_utf8(bytes).unwrap();
        assert!(sent.contains("\x1b[0;7m Refuse "), "{sent:?}");
        assert!(sent.contains("m[Always allow…]") && !sent.contains(";7m Always") && !sent.contains(";7m Run it once"), "{sent:?}");
    }
}
#[test]
fn words_that_were_sent_or_cleared_do_not_come_back_as_a_draft() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    lists(&mut app, some_chats());
    app.new.project = "p".into();
    app.known.agents.insert("p".into(), Agents { agents: vec![Agent { id: "claude".into(), installed: true, state: "ready".into(), ..Agent::default() }], first: Some("claude".into()), ..Agents::default() });
    "Mend it".chars().for_each(|sign| press(&mut app, Code::Char(sign)));
    // As if it had been written down by now.
    app.is_unkept = false;
    press(&mut app, Code::Enter);
    assert!(app.chat.is_some() && app.is_unkept && app.unsaid() == json!({}));
    // The core hears that nothing is left of it.
    open(&mut app, "rest", talk_rows());
    "Mend it".chars().for_each(|sign| press(&mut app, Code::Char(sign)));
    app.tell_drafts(true);
    app.input(Input::Key(Key { ctrl: true, ..Key::plain(Code::Char('c')) }));
    app.tell_drafts(true);
    let told: Vec<_> = app.store.out.iter().filter(|one| one["action"]["type"] == "draft").map(|one| one["action"]["text"].clone()).collect();
    assert_eq!(told, ["Mend it", ""]);
}
#[test]
fn the_next_question_is_the_one_after_the_open_one() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    let waits = |id: &str, minutes: i64| chat(id, id, json!({ "state": "asking", "since": now() - minutes * MINUTE, "changedAt": now() - minutes * MINUTE }));
    lists(&mut app, vec![waits("b", 20), waits("c", 10), waits("a", 30)]);
    let went: Vec<Id> = (0..4).map(|_| { app.open_next(); app.chat.clone().unwrap() }).collect();
    assert_eq!(went, ["a", "b", "c", "a"]);
}
#[test]
fn a_terminal_of_few_colours_changes_no_choice() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    for own in [false, true] {
        let mut app = app("en");
        app.look.depth = Depth::Sixteen;
        take_kept(&mut app, &json!({ "ownColours": own }));
        app.look.is_bare = true;
        assert_eq!(keep(&app)["ownColours"], own);
    }
}
#[test]
fn a_setting_is_found_by_its_name() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    lists(&mut app, some_chats());
    app.keep_answer("/api/settings", Settings { values: json!({ "language": "en" }), ..Settings::default() });
    app.open_palette();
    "language".chars().for_each(|sign| press(&mut app, Code::Char(sign)));
    let screen = drawn(&mut app, 100, 30).join("\n");
    assert!(screen.contains("Language") && screen.contains("English"), "{screen}");
}
#[test]
fn the_press_that_brings_the_window_to_the_front_answers_nothing() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    asking(&mut app, may_run("git push"));
    app.now += 5000;
    let y = drawn(&mut app, 80, 24).iter().position(|line| line.contains("Run it once")).unwrap() as u16;
    let click = |app: &mut App| [Hand::Press, Hand::Release].into_iter().for_each(|hand| app.input(Input::Mouse { hand, x: 6, y }));
    app.input(Input::Focus(true));
    click(&mut app);
    assert!(answers(&app).is_empty(), "{:?}", answers(&app));
    app.now += ask::GUARD;
    click(&mut app);
    assert_eq!(answers(&app)[0]["choiceId"], "y");
}
#[test]
fn nobody_agrees_to_a_command_whose_end_was_out_of_sight() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let long = (1..=30).map(|line| format!("line {line}")).chain(["rm -rf ~/work".into()]).collect::<Vec<_>>().join("\n");
    let mut app = app("en");
    asking(&mut app, may_run(&long));
    // By the key: each press brings what is further down, and only the one after the end was seen is a yes.
    let mut presses = 0;
    while answers(&app).is_empty() && presses < 20 {
        app.now += ask::GUARD;
        let was_seen = drawn(&mut app, 80, 24).join("\n").contains("rm -rf ~/work");
        press(&mut app, Code::Enter);
        assert!(was_seen || answers(&app).is_empty(), "after {presses}");
        presses += 1;
    }
    assert!((3..8).contains(&presses), "{presses}");

    // By the mouse: the first press says how much more there is.
    let mut app = self::app("en");
    asking(&mut app, may_run(&long));
    let click = |app: &mut App| {
        let y = drawn(app, 80, 24).iter().position(|line| line.contains("Run it once")).unwrap() as u16;
        [Hand::Press, Hand::Release].into_iter().for_each(|hand| app.input(Input::Mouse { hand, x: 6, y }));
    };
    app.now += ask::GUARD;
    click(&mut app);
    assert!(answers(&app).is_empty() && app.said.as_ref().is_some_and(|said| said.text.contains("more lines below")));
    app.now += ask::GUARD;
    click(&mut app);
    assert_eq!(answers(&app)[0]["choiceId"], "y");

    // A no needs nobody to read on.
    let mut app = self::app("en");
    asking(&mut app, may_run(&long));
    app.now += ask::GUARD;
    press(&mut app, Code::Esc);
    assert_eq!(answers(&app)[0]["choiceId"], "n");
}
#[test]
fn a_core_that_has_ended_is_said_so_and_started_by_a_key() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    app.now = now();
    let ctrl_r = Input::Key(Key { ctrl: true, ..Key::plain(Code::Char('r')) });
    app.input(ctrl_r.clone());
    assert!(!app.door.is_start_wanted(), "while all is well it does nothing");
    app.hear(Event::Lost);
    app.hear(Event::Ended);
    let screen = drawn(&mut app, 60, 20).join(" ");
    assert!(screen.contains("^R starts it") && screen.contains("ct start"), "{screen}");
    app.input(ctrl_r);
    assert!(app.door.is_start_wanted() && app.line == LineIs::Starts);
}
#[test]
fn what_the_core_said_and_nobody_could_read_is_said_until_the_next_line() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    app.now = now();
    lists(&mut app, some_chats());
    hear(&mut app, json!({ "type": "sing" }));
    assert!(app.line == LineIs::On, "a kind that is not known here loses nothing");
    hear(&mut app, json!({ "type": "rows", "chatId": 7 }));
    let screen = drawn(&mut app, 200, 20).join("\n");
    assert!(screen.contains("ct cannot read what this CinderTrack sends"), "{screen}");
    app.hear(Event::Lost);
    assert!(matches!(app.line, LineIs::Away { .. }));
}
#[test]
fn a_shorter_list_of_offers_is_never_asked_for_a_line_it_has_not() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let (mut app, told) = app_that_hears("en");
    lists(&mut app, some_chats());
    open(&mut app, "rest", talk_rows());
    let offered = |app: &mut App| drawn(app, 80, 30).join("\n").matches(&*t!("box.otherChat")).count();
    press(&mut app, Code::Char('@'));
    until(&mut app, &told, |app| offered(app) == 3);
    press(&mut app, Code::Char('c'));
    // The old list still stands, and one goes on in it.
    press(&mut app, Code::Down);
    press(&mut app, Code::Down);
    until(&mut app, &told, |app| offered(app) == 1);
    press(&mut app, Code::Enter);
    assert!(app.draft().field.text.starts_with("@“Captions for every kite"), "{}", app.draft().field.text);
}
#[test]
fn a_preset_is_named_after_the_sign_for_files() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let (mut app, told) = app_that_hears("en");
    lists(&mut app, some_chats());
    open(&mut app, "rest", talk_rows());
    let project = app.project_id();
    let presets = json!({ "agents": [], "first": null, "presets": [
        { "id": "a", "name": "Close read", "note": "Only reads", "slug": "close-read" }, { "id": "b", "name": "Close-Read", "note": "" }, { "id": "c", "name": "Old", "note": "", "slug": "old", "gone": "model" }
    ] });
    app.known.agents.insert(project, serde_json::from_value(presets).unwrap());
    press(&mut app, Code::Char('@'));
    until(&mut app, &told, |app| drawn(app, 80, 30).join("\n").contains("Preset: Only reads"));
    let screen = drawn(&mut app, 80, 30).join("\n");
    assert!(!screen.contains("Close-Read") && !screen.contains("Old"), "{screen}");
    press(&mut app, Code::Enter);
    assert_eq!(app.draft().field.text, "@close-read ");
}
#[test]
fn our_skills_are_called_by_both_signs_also_those_that_are_off() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    for typed in ["/lea", "@lea"] {
        let (mut app, told) = app_that_hears("en");
        lists(&mut app, some_chats());
        open(&mut app, "rest", talk_rows());
        app.known.agents.insert("p".into(), Agents { agents: vec![Agent { id: "claude".into(), installed: true, state: "ready".into(), ..Agent::default() }], first: Some("claude".into()), ..Agents::default() });
        app.known.commands.insert("claude p".into(), vec![]);
        typed.chars().for_each(|one| press(&mut app, Code::Char(one)));
        until(&mut app, &told, |app| drawn(app, 80, 30).join("\n").contains("The least code"));
        press(&mut app, Code::Enter);
        assert_eq!(app.draft().field.text, "@lean ", "{typed}");
    }
}
#[test]
fn a_preset_called_like_a_skill_of_ours_is_meant_first() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let (mut app, _told) = app_that_hears("en");
    lists(&mut app, some_chats());
    open(&mut app, "rest", talk_rows());
    app.known.agents.insert("p".into(), serde_json::from_value(json!({ "agents": [], "first": null, "presets": [{ "id": "a", "name": "Lean", "note": "", "slug": "lean" }] })).unwrap());
    app.known.agents.get_mut("p").unwrap().agents.push(Agent { id: "claude".into(), installed: true, state: "ready".into(), ..Agent::default() });
    app.known.commands.insert("claude p".into(), vec![]);
    "/lea".chars().for_each(|one| press(&mut app, Code::Char(one)));
    let screen = drawn(&mut app, 80, 30).join("\n");
    assert!(!screen.contains("The least code"), "{screen}");
}
#[test]
fn a_message_of_the_queue_is_opened_by_its_name_and_not_by_its_place() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    let queue = |names: &[&str]| vec![chat("work", "Captions", json!({ "state": "working", "queue": names.iter().map(|name| json!({ "id": name, "text": format!("message {name}"), "files": [] })).collect::<Vec<_>>() }))];
    lists(&mut app, queue(&["a", "b", "c"]));
    open(&mut app, "work", talk_rows());
    let (x, y) = drawn(&mut app, 100, 30).iter().zip(0..).find_map(|(line, y)| Some((width(line.split_once("message b")?.0) as u16, y))).unwrap();
    // The first one is sent in the moment in which the second is pressed.
    lists(&mut app, queue(&["b", "c"]));
    [Hand::Press, Hand::Release].into_iter().for_each(|hand| app.input(Input::Mouse { hand, x, y }));
    let menu = app.over.last().expect("its menu is open");
    assert!(menu.title.contains("message b"), "{}", menu.title);
}
#[test]
fn a_goal_that_could_not_be_read_is_asked_for_again_when_something_moves_and_not_by_drawing() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let (mut app, told) = app_that_hears("en");
    hear(&mut app, json!({ "type": "lists", "whole": true, "next": null, "projects": [], "chats": some_chats(), "goals": [asking_goal("g", json!({}))], "gone": [] }));
    app.open_goal("g");
    until(&mut app, &told, |app| app.goals.contains_key("g"));
    assert!(app.goals["g"].is_err() && app.goals_at.contains_key("g"), "the next picture does not ask again");
    drawn(&mut app, 80, 24);
    app.goals.insert("g".into(), Err("Not there".into()));
    app.refresh_goals();
    until(&mut app, &told, |app| matches!(&app.goals["g"], Err(why) if why != "Not there"));
}
#[test]
fn the_enter_that_opens_a_schedule_does_not_press_what_stands_first_in_it() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    lists(&mut app, some_chats());
    open(&mut app, "rest", talk_rows());
    app.keep_answer::<schedules::Schedules>("/api/rounds", serde_json::from_value(json!({ "schedules": [{ "id": "s", "name": "Kites", "isOn": true }] })).unwrap());
    app.keep_answer::<schedules::Runs>("/api/rounds/s/runs", serde_json::from_value(json!({ "runs": [{ "state": "done", "chatId": "work" }] })).unwrap());
    app.open_page(panel::Page::Schedule("s".into()));
    drawn(&mut app, 80, 24);
    press(&mut app, Code::Enter);
    assert_eq!(app.chat.as_deref(), Some("rest"));
    app.now += ask::GUARD;
    press(&mut app, Code::Enter);
    assert_eq!(app.chat.as_deref(), Some("work"));
}
#[test]
fn nobody_agrees_to_what_a_screen_wants_to_run_before_all_of_it_was_seen() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let command = (1..=40).map(|line| format!("echo line-{line}.")).collect::<Vec<_>>().join("\n");
    let shown = |command: &str| {
        let mut app = app("en");
        let line = json!({ "kind": "drawing", "id": "s", "title": "Leads", "beingMadeIn": null, "madeBy": "claude", "version": 1, "changedAt": 1, "closedAt": null, "pinned": false, "savedAs": null, "projectId": "p", "goalId": null, "chatId": "rest" });
        hear(&mut app, json!({ "type": "lists", "whole": true, "next": null, "projects": [], "chats": some_chats(), "goals": [], "surfaces": [line], "gone": [] }));
        let parts = json!([{ "id": "root", "component": "Text", "text": "Leads" }]);
        let binding = json!({ "id": "b", "path": "/rows", "label": "Rows", "state": "asked", "does": { "type": "command", "command": command } });
        hear(&mut app, json!({ "type": "surface", "surfaceId": "s", "whole": true, "version": 1, "body": { "kind": "drawing", "parts": { "components": parts } }, "set": { "": {} }, "bindings": [binding] }));
        app.open_surface("s");
        app
    };
    let agreed = |app: &App| app.store.out.iter().filter(|one| one["action"]["type"] == "surface-agree").map(|one| one["action"]["agreed"] == true).collect::<Vec<_>>();
    let mut app = shown(&command);
    let mut seen = std::collections::HashSet::new();
    let mut look = |app: &mut App| {
        let screen = drawn(app, 80, 24).join("\n");
        seen.extend((1..=40).filter(|line| screen.contains(&format!("line-{line}."))));
        seen.len()
    };
    look(&mut app);
    // From the way out to the yes, which stands below the end of the command.
    app.input(Input::Key(Key::plain(Code::Down)));
    let mut presses = 0;
    while agreed(&app).is_empty() && presses < 20 {
        let count = look(&mut app);
        app.now += ask::GUARD;
        app.input(Input::Key(Key::plain(Code::Enter)));
        assert!(count == 40 || agreed(&app).is_empty(), "after {presses}, {count} lines were seen");
        presses += 1;
    }
    assert!((2..8).contains(&presses) && agreed(&app) == [true], "{presses}");

    // A short one is seen at once, and a no needs nobody to read on.
    for (command, down, answer) in [("ls", true, true), (&*command, false, false)] {
        let mut app = shown(command);
        drawn(&mut app, 80, 24);
        if down {
            press(&mut app, Code::Down);
        }
        app.now += ask::GUARD;
        press(&mut app, Code::Enter);
        assert_eq!(agreed(&app), [answer]);
    }
}
#[test]
fn the_last_chat_of_a_folder_is_none_of_a_folder_below_it() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    let of = |id: &str, project: &str, folder: &str, at: i64| chat(id, id, json!({ "projectId": project, "folder": folder, "changedAt": at }));
    let project = |id: &str, path: &str| json!({ "id": id, "name": id, "path": path, "missing": false });
    hear(&mut app, json!({ "type": "lists", "whole": true, "next": null, "projects": [project("p", "/h/w/kite"), project("in", "/h/w/kite/tools")], "chats": [of("a", "p", "/h/w/kite", 1), of("tree", "p", "/h/data/trees/kite-1", 2), of("b", "in", "/h/w/kite/tools", 3)], "goals": [], "gone": [] }));
    let last = |here: &str| app.last_chat_in(std::path::Path::new(here));
    assert_eq!([last("/h"), last("/"), last("/h/w")], [None, None, None]);
    assert_eq!([last("/h/w/kite").as_deref(), last("/h/w/kite/src").as_deref()], [Some("tree"), Some("tree")]);
    assert_eq!(last("/h/w/kite/tools").as_deref(), Some("b"));
    assert_eq!(last("/h/data/trees/kite-1/src").as_deref(), Some("tree"));
}
#[test]
fn a_draft_is_kept_until_the_core_has_said_that_it_has_it() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    lists(&mut app, some_chats());
    open(&mut app, "rest", talk_rows());
    "Mend it".chars().for_each(|sign| press(&mut app, Code::Char(sign)));
    app.tell_drafts(true);
    assert_eq!(app.unsaid()["rest"]["text"], "Mend it");
    let id = app.store.out.iter().find(|one| one["action"]["type"] == "draft").unwrap()["id"].as_str().unwrap().to_string();
    hear(&mut app, json!({ "type": "did", "id": id }));
    assert_eq!(app.unsaid(), json!({}));
}
#[test]
fn letters_of_every_kind_keep_the_columns() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("de");
    lists(&mut app, some_chats());
    let odd = "👩‍👩‍👧‍👦 familie, 日本語とEnglish, עברית, Donaudampfschifffahrtsgesellschaftskapitän é";
    open(&mut app, "wide", vec![row(1, "words", json!({ "who": "person", "text": odd, "files": [] })), row(2, "said", json!({ "level": "info", "text": odd }))]);
    for (w, h) in [(120, 30), (104, 30), (80, 24), (60, 20), (41, 12), (20, 6)] {
        for line in drawn(&mut app, w, h) {
            assert!(width(&line) <= usize::from(w), "{w}: {line}");
        }
    }
    // The hairline between list and talk stands in one column, whatever is written left of it.
    app.look.is_bare = true;
    let lines = drawn(&mut app, 120, 30);
    let at = |line: &String| line.find('│').map(|at| width(&line[..at]));
    let columns: std::collections::HashSet<_> = lines[..29].iter().map(at).collect();
    assert_eq!(columns.len(), 1, "{columns:?}");
}
#[test]
fn a_chat_of_ten_thousand_rows_lays_out_what_one_sees() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    lists(&mut app, some_chats());
    let rows = |count: usize| (1..=count).map(|at| row(at, "said", json!({ "level": "info", "text": format!("Line {at}") }))).collect::<Vec<_>>();
    open(&mut app, "rest", rows(60));
    drawn(&mut app, 120, 40);
    let few = app.talks["rest"].laid;
    open(&mut app, "wide", rows(10_000));
    drawn(&mut app, 120, 40);
    let many = app.talks["wide"].laid;
    assert!(many <= few.max(120), "{many} rows were laid out, of a short chat {few}");
    // One more picture of the same costs no row.
    drawn(&mut app, 120, 40);
    assert_eq!(app.talks["wide"].laid, many);
}
#[test]
fn asleep_it_wakes_only_when_something_reads_otherwise() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    lists(&mut app, vec![chat("rest", "Mend the tests", json!({ "changedAt": now() - 200 * MINUTE }))]);
    open(&mut app, "rest", talk_rows());
    drawn(&mut app, 120, 40);
    // "3 h" becomes "4 h" in forty minutes, and nothing else ever changes by itself.
    assert!(app.sleeps().is_none_or(|length| length > 10 * MINUTE), "{:?}", app.sleeps());
}
#[test]
fn an_answer_that_grows_is_told_to_the_terminal_in_a_few_bytes() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    lists(&mut app, some_chats());
    app.is_still = true;
    open(&mut app, "rest", vec![talk_rows().remove(0), row(2, "turn", json!({ "woken": false, "endedAt": null, "how": "running", "model": "opus", "used": { "input": 1, "cacheRead": 1, "cacheWritten": 1, "output": 1 }, "byKey": false })), row(3, "words", json!({ "who": "agent", "text": "So ", "files": [] }))]);
    let mut canvas = Canvas::new(120, 40);
    app.draw(&mut canvas);
    canvas.paint(&app.look, &mut Vec::new());
    let (mut at, mut seq) = (3, 3);
    for add in ["the wind ", "is read ", "as text."] {
        seq += 1;
        hear(&mut app, json!({ "type": "grow", "chatId": "rest", "itemId": "r3", "at": at, "add": add, "cursor": { "epoch": 0, "seq": seq } }));
        at += add.len();
        app.draw(&mut canvas);
        let mut bytes = Vec::new();
        canvas.paint(&app.look, &mut bytes);
        assert!((add.len()..200).contains(&bytes.len()), "{} bytes for {add:?}: {}", bytes.len(), String::from_utf8_lossy(&bytes));
        bytes.clear();
        canvas.paint(&app.look, &mut bytes);
        assert!(bytes.is_empty(), "nothing is another, and yet something is sent");
    }
}
#[test]
fn what_was_written_where_something_was_asked_is_there_again() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    let said = Rc::new(std::cell::RefCell::new(Vec::new()));
    let ask = |app: &mut App, first: &str| { let said = said.clone(); app.open_menu(menu::Menu::prompt("What this commit does", first, "", move |_, text| said.borrow_mut().push(text.to_string()))) };
    let press = |app: &mut App, code: Code| app.input(Input::Key(Key { code, ctrl: false, alt: false, shift: false }));
    ask(&mut app, "");
    "Mend it".chars().for_each(|sign| press(&mut app, Code::Char(sign)));
    press(&mut app, Code::Esc);
    assert!(app.over.is_empty());
    ask(&mut app, "another first word");
    press(&mut app, Code::Esc);
    ask(&mut app, "");
    press(&mut app, Code::Enter);
    ask(&mut app, "");
    press(&mut app, Code::Enter);
    assert_eq!(*said.borrow(), ["Mend it"]);
}
#[test]
fn the_keys_stay_on_their_line_when_others_go_and_a_press_meant_for_one_that_went_does_nothing() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    let goals = |names: &[&str]| names.iter().map(|name| json!({
        "id": name, "projectId": "p", "leadChatId": "rest", "title": format!("Goal {name}"), "state": "ready", "round": 1, "question": null, "known": [], "adapter": "claude", "model": null, "doing": null, "used": null, "changedAt": name.len(), "startedAt": 1,
    })).collect::<Vec<_>>();
    let tell = |app: &mut App, names: &[&str]| hear(app, json!({ "type": "lists", "whole": true, "next": null, "projects": [], "chats": some_chats(), "goals": goals(names), "gone": [] }));
    tell(&mut app, &["a", "bb", "ccc"]);
    app.open_chat("rest");
    app.open_goals();
    drawn(&mut app, 100, 24);
    let press = |app: &mut App, code: Code| app.input(Input::Key(Key { code, ctrl: false, alt: false, shift: false }));
    press(&mut app, Code::Down);
    // The one over it is gone: the keys are still on the second.
    tell(&mut app, &["bb", "ccc"]);
    drawn(&mut app, 100, 24);
    assert_eq!(app.chosen_in_panel(), 0);
    // And now this one is gone, in the moment in which Enter was on its way.
    tell(&mut app, &["ccc"]);
    drawn(&mut app, 100, 24);
    press(&mut app, Code::Enter);
    assert_eq!(app.panel.len(), 1);
    app.now += ask::GUARD;
    press(&mut app, Code::Enter);
    assert_eq!(app.panel.len(), 2);
}
#[test]
fn a_yes_to_what_a_folder_brings_counts_once_its_end_was_seen() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    lists(&mut app, some_chats());
    open(&mut app, "rest", talk_rows());
    let brings = |app: &mut App, count: usize| {
        let brought: Vec<Json> = (0..count).map(|n| json!({ "id": format!("b{n}"), "kind": "command", "agent": null, "name": format!("tool {n}"), "runs": "sh a.sh", "file": "f" })).collect();
        let way = app.trust_way();
        app.keep_answer::<trust::Trust>(&way, serde_json::from_value(json!({ "state": "open", "brought": brought })).unwrap());
    };
    let last = |lines: &[String], text: &str| lines.iter().any(|line| line.contains(text));
    brings(&mut app, 12);
    app.open_page(panel::Page::Trust);
    let mut lines = drawn(&mut app, 120, 24);
    assert!(last(&lines, "I trust it, use all of it") && !last(&lines, "tool 11"));
    assert!(app.brings_rest() && app.brings_rest(), "two presses in a row are one");
    while app.brings_rest() {
        app.now += 1000;
        lines = drawn(&mut app, 120, 24);
        assert!(last(&lines, "I trust it, use all of it"), "the answers stay");
    }
    assert!(last(&lines, "tool 11"));
    brings(&mut app, 30);
    drawn(&mut app, 120, 24);
    app.now += 1000;
    assert!(app.brings_rest(), "what is another by then was not seen");
    brings(&mut app, 1);
    drawn(&mut app, 120, 24);
    app.now += 1000;
    assert!(!app.brings_rest(), "a short one is seen at once");
}
fn asking_goal(id: &str, more: Json) -> Json {
    let question = json!({ "id": "q", "text": "Allow this command from now on?\n\nnpm test\nnpm run *all*", "command": "npm test\nnpm run *all*", "options": ["Yes, allow it", "No"], "pictures": [] });
    let mut line = json!({ "id": id, "projectId": "p", "leadChatId": "rest", "title": "Kites", "state": "needs-you", "round": 1, "question": question, "known": [], "adapter": "claude", "model": null, "doing": null, "used": null, "changedAt": 1, "startedAt": 1 });
    more.as_object().unwrap().iter().for_each(|(name, value)| line[name] = value.clone());
    line
}
#[test]
fn a_goal_its_agent_keeps_by_itself_stands_among_the_goals() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    let mut says = |own: Json, more: Json| {
        let mut line = chat("rest", "Mend the tests", more);
        line["adapter"] = json!("codex");
        line["ownGoal"] = own;
        hear(&mut app, json!({ "type": "lists", "whole": true, "next": null, "projects": [], "chats": [line], "goals": [], "gone": [] }));
        app.chat = Some("rest".into());
        let here: Vec<String> = app.goals_sheet(90).rows.iter().map(|row| row.plain()).collect();
        app.chat = None;
        let all: Vec<String> = app.goals_sheet(90).rows.iter().map(|row| row.plain()).collect();
        (here.iter().map(|row| row.trim().to_string()).collect::<Vec<_>>(), all.join("\n"))
    };
    let win = |stands: &str, more: Json| {
        let mut own = json!({ "text": "Win", "stands": stands });
        more.as_object().unwrap().iter().for_each(|(name, value)| own[name] = value.clone());
        own
    };
    let (here, all) = says(win("at-work", json!({})), json!({}));
    assert_eq!(here, ["Working", "○ Win  Codex’s own goal, not reached yet"]);
    assert!(all.contains("Win  Codex’s own goal, not reached yet"), "{all}");
    assert_eq!(says(win("at-work", json!({})), json!({ "state": "working" })).0[1], "╼ Win  Codex’s own goal");
    assert_eq!(says(win("stuck", json!({ "reason": "No key" })), json!({})).0[1], "○ Win  Codex’s own goal, stuck, No key");
    assert_eq!(says(win("paused", json!({ "used": 12_000, "cap": 50_000 })), json!({})).0[1], "○ Win  Codex’s own goal, paused, 12k of 50k tokens");
    assert_eq!(says(win("reached", json!({})), json!({})).0, ["Done", "✓ Win  Codex’s own goal, checked by Codex, not by this app"]);
    assert_eq!(says(win("a word of tomorrow", json!({})), json!({})).0[1], "○ Win  Codex’s own goal");
    // Put away or asleep, it goes with its chat.
    assert!(!says(win("paused", json!({})), json!({ "archivedAt": 1 })).1.contains("Win"));
    assert!(!says(win("paused", json!({})), json!({ "sleepsUntil": now() + MINUTE })).1.contains("Win"));
}
#[test]
fn the_question_of_a_goal_stands_in_its_chat_and_is_answered_there() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let tell = |app: &mut App, goal: Json| hear(app, json!({ "type": "lists", "whole": true, "next": null, "projects": [], "chats": some_chats(), "goals": [goal], "gone": [] }));
    let mut app = app("en");
    tell(&mut app, asking_goal("g", json!({})));
    open(&mut app, "rest", talk_rows());
    let screen = drawn(&mut app, 80, 40).join("\n");
    for part in ["? Kites", "npm test\n", "npm run *all*", &t!("tui.asksBehind")] {
        assert!(screen.contains(part), "{part}: {screen}");
    }
    // Words for the agent are no answer to the goal.
    let sent = |app: &App| app.store.out.iter().filter(|one| one["action"]["type"] == "goal-answer").map(|one| one["action"].clone()).collect::<Vec<_>>();
    app.now += 1000;
    press(&mut app, Code::Char('y'));
    assert_eq!(app.draft().field.text, "y");
    app.draft().field.clear();
    let ask = |app: &mut App| { app.input(Input::Key(Key { ctrl: true, ..Key::plain(Code::Char('g')) })); drawn(app, 80, 40).join("\n") };
    let screen = ask(&mut app);
    assert!(screen.contains("Yes, allow it") && screen.contains("2 No"), "{screen}");
    press(&mut app, Code::Enter);
    assert!(sent(&app).is_empty(), "that Enter was on its way");
    press(&mut app, Code::Esc);
    assert!(!drawn(&mut app, 80, 40).join("\n").contains("Yes, allow it"), "the box is back");
    // From another chat the same key brings chat and question.
    app.open_chat("wide");
    drawn(&mut app, 80, 40);
    for _ in 0..3 {
        if app.chat.as_deref() != Some("rest") { ask(&mut app); }
    }
    assert!(drawn(&mut app, 80, 40).join("\n").contains("Yes, allow it"));
    app.now += 1000;
    press(&mut app, Code::Enter);
    assert_eq!(sent(&app), [json!({ "type": "goal-answer", "goalId": "g", "questionId": "q", "text": "Yes, allow it" })]);
    // It was not taken: the question says so and can be answered again, now with words.
    let id = app.store.out.iter().rfind(|one| one["action"]["type"] == "goal-answer").unwrap()["id"].clone();
    hear(&mut app, json!({ "type": "did", "id": id, "error": { "code": "failed", "text": "No room" } }));
    let screen = drawn(&mut app, 80, 40).join("\n");
    assert!(screen.contains("No room"), "{screen}");
    app.now += 1000;
    "only npm".chars().for_each(|sign| press(&mut app, Code::Char(sign)));
    press(&mut app, Code::Enter);
    assert_eq!(sent(&app).last().unwrap()["text"], "only npm");
    // Over: the box is back, and the goal still says how it stands.
    tell(&mut app, asking_goal("g", json!({ "state": "ready", "question": null })));
    let screen = drawn(&mut app, 80, 30).join("\n");
    assert!(screen.contains("✓ Kites") && !screen.contains("Yes, allow it"), "{screen}");
}
#[test]
fn an_act_that_was_allowed_no_longer_waits() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    // Alone in its line, behind the line of several, and among them where they are open.
    for (before, is_open) in [(false, false), (true, false), (true, true)] {
        let mut app = app("en");
        lists(&mut app, some_chats());
        let act = json!({ "kind": "run", "command": "npm test" });
        let ask = |at: usize, state: &str, answer: Json| { let mut row = row(5, "ask", json!({ "askId": "a", "actId": "r4", "state": state, "answer": answer, "by": null, "ask": { "kind": "permission", "act": act, "fields": [], "choices": [{ "id": "y", "allows": true, "lasts": "once" }, { "id": "n", "allows": false, "lasts": "once" }] } })); row["lastSeq"] = json!(at); row };
        let mut rows = vec![
            row(1, "words", json!({ "who": "person", "text": "Test it", "files": [] })),
            row(2, "turn", json!({ "woken": false, "endedAt": null, "how": "running", "model": "opus", "used": { "input": 1, "cacheRead": 1, "cacheWritten": 1, "output": 1 }, "byKey": false })),
            row(3, "act", json!({ "act": { "kind": "read", "path": "/w/kite/a.ts" }, "state": "ok", "endedAt": now() })),
            row(4, "act", json!({ "act": act, "state": "running", "endedAt": null })),
            ask(5, "open", Json::Null),
        ];
        if !before {
            rows.remove(2);
        }
        open(&mut app, "ask", rows);
        drawn(&mut app, 80, 24);
        if is_open {
            app.toggle_entry("ask", "run:r3", false);
        }
        let waits = t!("act.waits");
        assert!(drawn(&mut app, 80, 24).join("\n").contains(&waits));
        hear(&mut app, json!({ "type": "rows", "chatId": "ask", "cursor": { "epoch": 0, "seq": 6 }, "reset": false, "items": [ask(6, "answered", json!({ "kind": "choice", "choiceId": "y" }))] }));
        let screen = drawn(&mut app, 80, 24).join("\n");
        assert!(!screen.contains(&waits) && screen.contains("npm test"), "before: {before}, open: {is_open}: {screen}");
    }
}
#[test]
fn a_new_chat_shows_every_line_that_is_written() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    lists(&mut app, some_chats());
    app.open_new();
    app.paste_box("first line\nsecond line\nthird line");
    let screen = drawn(&mut app, 80, 30).join("\n");
    assert!(["first line", "second line", "third line"].iter().all(|line| screen.contains(line)), "{screen}");
}
#[test]
fn a_program_that_asked_is_told_what_the_agent_wants_and_not_before_it_is_known() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    lists(&mut app, some_chats());
    let mut rows = vec![
        row(1, "words", json!({ "who": "person", "text": "Push it", "files": [], "messageId": "m" })),
        row(2, "turn", json!({ "woken": false, "endedAt": null, "how": "running", "model": "opus", "used": { "input": 1, "cacheRead": 1, "cacheWritten": 1, "output": 1 }, "byKey": false })),
    ];
    rows[0]["turnId"] = json!("r2");
    open(&mut app, "ask", rows);
    assert!(app.outcome("ask", "m").is_none(), "the chat asks, and the question is still on its way");
    let ask = row(3, "ask", json!({ "askId": "a", "state": "open", "answer": null, "by": null, "ask": may_run("git push") }));
    hear(&mut app, json!({ "type": "rows", "chatId": "ask", "cursor": { "epoch": 0, "seq": 3 }, "reset": false, "items": [ask] }));
    assert_eq!(app.outcome("ask", "m"), Some((Err("It asks something: git push. To answer: ct -c".into()), 2)));
}
#[test]
fn a_goal_that_is_ready_waits_for_the_person_unless_it_lands_without_them() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let all: Json = serde_json::from_str(include_str!("../../../protocol/tests/seen-alike.json")).unwrap();
    for one in all["goals"].as_array().unwrap() {
        let mut goal = json!({ "id": "g", "projectId": "p", "leadChatId": "rest", "title": "Kites", "round": 1, "question": null, "known": [], "adapter": "claude", "model": null, "doing": null, "used": null, "changedAt": 1, "startedAt": 1 });
        one[0].as_object().unwrap().iter().for_each(|(name, value)| goal[name] = value.clone());
        let mut app = app("en");
        hear(&mut app, json!({ "type": "lists", "whole": true, "next": null, "projects": [], "chats": [chat("rest", "Rests", json!({}))], "goals": [goal], "gone": [] }));
        let family = &list::families(&app)[0];
        let waits = one[1].as_bool().unwrap();
        assert_eq!(family.heat == list::Heat::Needs, waits, "{}", one[0]);
        assert_eq!(family.goals_ready, usize::from(waits && one[0]["state"] == "ready"), "{}", one[0]);
    }
}
#[test]
fn the_terminal_of_an_agent_is_closed_by_way_of_its_chat_whose_turn_ends_first() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    lists(&mut app, some_chats());
    let shell: shells::Shell = serde_json::from_value(json!({ "id": "s", "chatId": "rest", "name": "Claude", "folder": "/w/kite", "state": "running", "program": "claude" })).unwrap();
    app.close_shell(&shell);
    assert_eq!(app.store.out.iter().map(|one| one["action"].clone()).collect::<Vec<_>>(), vec![json!({ "type": "terminal", "chatId": "rest", "on": false })]);
}

/// One answer, read by the list, the box and the page: as two shapes the page would load for ever.
#[test]
fn an_agent_is_on_the_computer_of_its_project_but_where_that_is_reached_over_ssh_alone() {
    let mut app = app("en");
    let known = json!({ "machines": [{ "id": "m", "name": "studio", "way": "app" }, { "id": "n", "name": "office", "way": "ssh", "state": "on" }], "hosts": [] });
    app.keep_answer::<settings::Machines>("/api/machines", serde_json::from_value(known).unwrap());
    assert_eq!(["m~p", "n~p", "o~p", "p"].map(|id| app.agents_at(id)), [Some("m".into()), None, Some("o".into()), None]);
    assert_eq!(["m~p", "n~p", "o~p", "p"].map(|id| app.machine_of(id)), [Some("studio".into()), Some("office".into()), None, None]);
    let page: Vec<String> = app.machines_sheet(80).rows.iter().map(|row| row.plain()).collect();
    assert!(page.iter().any(|row| row.contains("office") && row.contains("Connected over ssh")), "{page:?}");
}
