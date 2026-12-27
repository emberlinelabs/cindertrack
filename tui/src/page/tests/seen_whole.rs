//! A yes counts for what was seen whole, and words that were written are nowhere lost.

use super::*;

fn told(app: &App, kind: &str) -> Vec<Json> {
    app.store.out.iter().filter(|one| one["action"]["type"] == kind).map(|one| one["action"].clone()).collect()
}
fn typed(app: &mut App, text: &str) {
    text.chars().for_each(|sign| app.input(Input::Key(Key::plain(Code::Char(sign)))));
}
fn screen(app: &mut App) -> String {
    drawn(app, 80, 24).join("\n")
}
fn hears(app: &mut App, id: &Json, error: Json) {
    hear(app, json!({ "type": "did", "id": id, "error": error }));
}
fn draft_id(app: &App) -> Json {
    app.store.out.iter().rfind(|one| one["action"]["type"] == "draft").unwrap()["id"].clone()
}

#[test]
fn the_end_of_a_page_is_no_yes_to_its_middle() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    lists(&mut app, some_chats());
    open(&mut app, "rest", talk_rows());
    let brought: Vec<Json> = (0..60).map(|n| json!({ "id": format!("b{n}"), "kind": "command", "agent": null, "name": format!("tool {n}"), "runs": "sh a.sh", "file": "f" })).collect();
    let way = app.trust_way();
    app.keep_answer::<trust::Trust>(&way, serde_json::from_value(json!({ "state": "open", "brought": brought })).unwrap());
    app.open_page(panel::Page::Trust);
    press(&mut app, Code::End);
    app.now += 1000;
    assert!(app.brings_rest(), "the lines between were never shown");
    let lines = screen(&mut app);
    // How many fit depends on how long the question over them is.
    assert!(lines.contains("tool 1") && !lines.contains("tool 59"), "{lines}");
}
#[test]
fn a_rule_that_lasts_is_read_to_its_last_word_before_it_is_agreed_to() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    let rule = format!("{}\nand it may leave the sandbox", (1..30).map(|n| format!("npm run part-{n}")).collect::<Vec<_>>().join("\n"));
    let mut ask = may_run("npm run all");
    ask["choices"][1]["rule"] = json!(rule);
    asking(&mut app, ask);
    app.now += 1000;
    press(&mut app, Code::Right);
    press(&mut app, Code::Enter);
    let mut seen = screen(&mut app);
    assert!(answers(&app).is_empty() && !seen.contains("leave the sandbox"), "{seen}");
    for _ in 0..30 {
        app.now += 1000;
        press(&mut app, Code::Enter);
        if !answers(&app).is_empty() {
            break;
        }
        seen += &screen(&mut app);
    }
    assert_eq!(answers(&app)[0]["choiceId"], "c");
    assert!(seen.contains("leave the sandbox") && (1..30).all(|n| seen.contains(&format!("npm run part-{n}"))), "{seen}");
}
#[test]
fn commands_before_a_goal_stand_letter_for_letter_with_what_is_recommended() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    let options = json!([{ "id": "0", "label": "npm test" }, { "id": "1", "label": "echo ok\nrm -rf ~/work" }]);
    asking(&mut app, json!({ "kind": "question", "from": "app", "beginsAt": now() + 10 * MINUTE, "questions": [{ "id": "commands", "text": "What may it run?", "many": true, "free": false, "secret": false, "commands": true, "suggests": ["0", "gone"], "options": options }] }));
    let lines = screen(&mut app);
    let whole = lines.lines().filter(|line| line.trim_matches(['│', ' ']).starts_with("rm -rf ~/work")).count();
    assert!(whole == 1 && lines.contains("1 ✓ npm test") && lines.contains("2 ◌ echo ok rm -rf ~/work"), "{lines}");
    assert!(lines.contains("If you do not answer"), "{lines}");
    app.now += 1000;
    // From the two commands to the button that sends.
    press(&mut app, Code::Down);
    press(&mut app, Code::Down);
    press(&mut app, Code::Enter);
    assert_eq!(answers(&app)[0]["replies"]["commands"]["options"], json!(["0"]));
}
#[test]
fn a_goal_that_waits_for_words_still_takes_them_after_an_empty_send() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    let mut goal = asking_goal("g", json!({}));
    goal["question"]["options"] = json!([]);
    hear(&mut app, json!({ "type": "lists", "whole": true, "next": null, "projects": [], "chats": some_chats(), "goals": [goal], "gone": [] }));
    open(&mut app, "rest", talk_rows());
    drawn(&mut app, 80, 40);
    app.input(Input::Key(Key { ctrl: true, ..Key::plain(Code::Char('g')) }));
    drawn(&mut app, 80, 40);
    app.now += 1000;
    press(&mut app, Code::Enter);
    assert!(told(&app, "goal-answer").is_empty());
    app.now += 1000;
    typed(&mut app, "only npm");
    press(&mut app, Code::Enter);
    assert_eq!(told(&app, "goal-answer")[0]["text"], "only npm");
}
#[test]
fn what_is_offered_for_a_word_that_is_gone_changes_nothing() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    lists(&mut app, some_chats());
    open(&mut app, "rest", talk_rows());
    typed(&mut app, "a long line that ends in @wide");
    // Shorter words of another device, or of an earlier message, stand there now, and the list is still open.
    app.draft().field.set("short");
    press(&mut app, Code::Tab);
    assert_eq!(app.draft().field.text, "short");
}
#[test]
fn a_press_of_the_mouse_ticks_the_line_it_is_on() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    let plan = json!({ "state": "list", "token": "t", "left": [], "rows": [{ "path": "a.txt", "does": "write", "ask": "since" }] });
    app.bring_back("1", &plan);
    let lines = drawn(&mut app, 100, 24);
    let y = lines.iter().position(|line| line.contains("◌ a.txt")).unwrap();
    let x = width(&lines[y][..lines[y].find('◌').unwrap()]);
    let (_, hit) = app.hits.iter().rfind(|(at, _)| at.y == y as u16 && at.x <= x as u16 && at.end() > x as u16).cloned().unwrap();
    hit.go(&mut app);
    let labels: Vec<_> = app.over.last().unwrap().items.iter().map(|item| item.label.clone()).collect();
    assert!(labels.contains(&"✓ a.txt".to_string()) && labels[0] == t!("tui.bringBack"), "{labels:?}");
}
#[test]
fn a_long_text_of_a_question_rolls_and_its_answers_stay() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    let did = Rc::new(std::cell::Cell::new(false));
    let does = did.clone();
    let text = (1..=60).map(|n| crate::text::Row::one(format!("line {n}."), crate::look::SOFT)).collect();
    app.open_menu(menu::Menu::ask("Run it?", text, "Keep", "Run", move |_| does.set(true)));
    let mut seen = screen(&mut app);
    assert!(seen.contains("Keep") && seen.contains("Run") && !seen.contains("line 60."), "{seen}");
    press(&mut app, Code::Down);
    for _ in 0..20 {
        press(&mut app, Code::Enter);
        if did.get() {
            break;
        }
        seen += &screen(&mut app);
    }
    assert!(did.get() && (1..=60).all(|n| seen.contains(&format!("line {n}."))), "{seen}");
}
#[test]
fn not_now_leaves_a_message_as_it_was_being_changed() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    for leaves in [Code::Esc, Code::Enter] {
        let mut app = app("en");
        lists(&mut app, some_chats());
        open(&mut app, "rest", talk_rows());
        let back = Rc::new(std::cell::Cell::new(0));
        let count = back.clone();
        let plan = json!({ "state": "list", "token": "t", "left": [], "rows": [{ "path": "a.txt", "does": "write", "ask": null }] });
        app.ask_back(json!({ "type": "go-back", "chatId": "rest", "itemId": "r1", "files": true }), &plan, on(|_| {}), Some(on(move |_| count.set(count.get() + 1))), |_, _| {});
        drawn(&mut app, 80, 24);
        if leaves == Code::Enter {
            press(&mut app, Code::Down);
        }
        press(&mut app, leaves);
        assert!(back.get() == 1 && app.over.is_empty() && told(&app, "go-back").is_empty());
    }
}
#[test]
fn a_draft_says_what_it_was_written_over_and_gives_way_to_a_newer_one() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    let line = |text: &str, at: i64| chat("rest", "Mend the tests", json!({ "draft": { "text": text, "files": [], "at": at } }));
    lists(&mut app, vec![line("from the phone", 5)]);
    open(&mut app, "rest", talk_rows());
    lists(&mut app, vec![line("from the phone", 5)]);
    typed(&mut app, "!");
    app.now += 700;
    app.tell_drafts(true);
    let first = told(&app, "draft").pop().unwrap();
    assert_eq!((first["over"].as_f64(), first["age"].as_i64(), first["text"].as_str()), (Some(5.0), Some(700), Some("from the phone!")));
    assert!(first["by"].as_str().is_some_and(|by| !by.is_empty()));
    // Another device has written since, and the core put ours aside: its words are in the box, and the person hears of it.
    lists(&mut app, vec![line("newer", 9)]);
    let id = draft_id(&app);
    hears(&mut app, &id, json!({ "code": "older-draft", "text": "Newer words stand there." }));
    assert_eq!(app.draft().field.text, "newer");
    assert!(app.said.as_ref().is_some_and(|said| said.text.contains("Newer words")));
    // What was written on meanwhile stays, and is told again.
    typed(&mut app, " and more");
    app.tell_drafts(true);
    typed(&mut app, "!");
    let id = draft_id(&app);
    hears(&mut app, &id, json!({ "code": "older-draft", "text": "Newer words stand there." }));
    assert_eq!(app.draft().field.text, "newer and more!");
}
#[test]
fn whoever_works_here_is_told_to_the_core_once_a_minute() {
    let _one = words::tests::ONE.lock().unwrap_or_else(|gone| gone.into_inner());
    let mut app = app("en");
    lists(&mut app, some_chats());
    open(&mut app, "rest", talk_rows());
    app.store.out.clear();
    let said = |app: &App| app.store.out.iter().filter(|one| one["type"] == "visible").map(|one| one["visible"] == true).collect::<Vec<_>>();
    typed(&mut app, "ab");
    assert!(said(&app).is_empty());
    app.now += MINUTE;
    typed(&mut app, "cd");
    assert_eq!(said(&app), [true]);
    app.input(Input::Focus(false));
    app.input(Input::Focus(true));
    assert_eq!(said(&app), [true, false, true]);
}
