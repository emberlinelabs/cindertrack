//! The files of the folder a chat works in: looked at here, changed in the person's own editor.

use super::{App, Focus, menu::{Menu, item}, on, panel::{Page, Sheet}};
use crate::{
    clean, code, door, pictures,
    look::{BOLD, FAINT, INK, MINUS, SOFT},
    t,
    text::{Row, cut, cut_middle, lines, span, wrap},
    words,
};
use serde::Deserialize;
use serde_json::{Value as Json, json};
use std::{path::PathBuf, rc::Rc};

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct Entry {
    name: String,
    path: String,
    kind: String,
    ignored: bool,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct Folder {
    count: usize,
    entries: Vec<Entry>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Part {
    line: usize,
    next: Option<PartNext>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct PartNext {
    line: usize,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Opened {
    kind: String,
    text: String,
    size: f64,
    part: Option<Part>,
}

/// A picture that is looked at, once it was drawn for the place it has.
#[derive(Default)]
pub struct Shown {
    of: Option<(String, u16, u16)>,
    /// `None` inside: it cannot be shown.
    pub drawn: Option<Option<pictures::Drawn>>,
    pub is_on_screen: bool,
}

/// The program that is to have the terminal for a while, and what is done when it is over.
pub struct Outside {
    pub program: String,
    pub words: Vec<String>,
    pub then: super::Press,
}

/// Whether the system would run this rather than show it.
fn runs(place: &std::path::Path) -> bool {
    let ending = place.extension().map(|ending| ending.to_string_lossy().to_lowercase()).unwrap_or_default();
    let Ok(about) = std::fs::metadata(place) else { return true };
    // A folder with an ending is a program of macOS.
    if about.is_dir() {
        return !ending.is_empty();
    }
    #[cfg(unix)]
    if std::os::unix::fs::PermissionsExt::mode(&about.permissions()) & 0o111 != 0 {
        return true;
    }
    let endings: &[&str] = if cfg!(windows) {
        &["exe", "bat", "cmd", "com", "msi", "ps1", "vbs", "vbe", "js", "jse", "wsf", "wsh", "lnk", "url", "reg", "hta", "scr", "pif", "cpl", "jar"]
    } else {
        &["app", "command", "terminal", "tool", "workflow", "action", "pkg", "mpkg", "dmg", "scpt", "scptd", "applescript", "desktop", "webloc", "fileloc", "inetloc", "url", "jar"]
    };
    endings.contains(&ending.as_str())
}

impl App {
    pub fn open_files(&mut self) {
        self.open_page(Page::Files(String::new()));
    }
    pub fn files_sheet(&mut self, folder: &str, columns: usize) -> Sheet {
        let project = self.project_id();
        let root = self.chat.as_ref().and_then(|chat| self.store.chats.get(chat)).map(|line| line.folder.clone()).or_else(|| self.store.project(&project).map(|project| project.path.clone())).unwrap_or_default();
        let mut sheet = Sheet::new(if folder.is_empty() { self.short_path(&root) } else { clean::line(folder) });
        self.look_at(vec![folder.into()]);
        let way = self.files_way("folder", &format!("path={}", door::quoted(folder)));
        match self.read::<Folder>(&way) {
            Ok(Some(all)) => {
                for entry in &all.entries {
                    let is_folder = entry.kind == "folder";
                    let path = entry.path.clone();
                    let style = if entry.ignored { FAINT } else { INK };
                    let row = Row::new(vec![span(if is_folder { "▸ " } else { "  " }, FAINT), span(cut(&clean::line(&entry.name), columns.saturating_sub(4)), style)]);
                    sheet.rows.push(row.press(on(move |app| if is_folder { app.open_page(Page::Files(path.clone())) } else { app.open_page(Page::File { path: path.clone(), line: 1 }) })));
                }
                if all.entries.is_empty() {
                    sheet.rows.push(Row::one(t!("file.empty"), SOFT).indent(2));
                }
                if all.count > all.entries.len() {
                    sheet.rows.push(Row::one(t!("file.more", count = all.count - all.entries.len()), FAINT).indent(2));
                }
                let entries = all.clone();
                sheet.letter('o', t!("tui.openEditor"), move |app| if let Some(entry) = entries.entries.get(app.chosen_in_panel()) { app.open_file(&entry.path.clone(), 1) });
                let entries = all.clone();
                sheet.letter('r', t!("file.move").trim_end_matches('…'), move |app| if let Some(entry) = entries.entries.get(app.chosen_in_panel()) { app.ask_move(&entry.path.clone()) });
                sheet.letter('d', t!("file.delete"), move |app| if let Some(entry) = all.entries.get(app.chosen_in_panel()) { app.delete_file(&entry.path.clone(), entry.kind == "folder") });
            }
            Ok(None) => sheet.rows.push(Row::one(t!("file.reading"), FAINT).indent(2)),
            Err(why) => sheet.rows.extend(lines(&why, MINUS, columns)),
        }
        sheet.letter('/', t!("file.findName"), |app| app.find_file());
        sheet.letter('f', t!("file.findText"), |app| app.find_text());
        let (here, there) = (folder.to_string(), folder.to_string());
        sheet.letter('n', t!("file.newFile").trim_end_matches('…'), move |app| app.ask_new(&here, false));
        sheet.letter('m', t!("file.newFolder").trim_end_matches('…'), move |app| app.ask_new(&there, true));
        sheet
    }

    pub fn file_sheet(&mut self, path: &str, line: usize, columns: usize) -> Sheet {
        let name = path.rsplit('/').next().unwrap_or(path);
        let mut sheet = Sheet::new(clean::line(name));
        sheet.rows.push(Row::one(clean::line(path), FAINT).indent(2));
        sheet.rows.push(Row::default());
        // A large file comes in pieces, from the line one wants to see.
        let way = self.files_way("open", &format!("path={}&line={line}", door::quoted(path)));
        match self.read::<Opened>(&way) {
            Ok(Some(file)) if file.kind == "text" => {
                let first = file.part.as_ref().map_or(1, |part| part.line.max(1));
                if file.part.is_some() {
                    sheet.rows.push(Row::one(t!("file.part", size = words::bytes(file.size), line = first), FAINT).indent(2));
                }
                let digits = (first + file.text.lines().count()).to_string().len().max(3);
                let laid = self.laid_file(&way, &file.text, name, first, digits, columns);
                sheet.starts = Some((line.saturating_sub(first)).saturating_sub(3));
                sheet.rows.extend(laid.iter().cloned());
                if let Some(next) = file.part.as_ref().and_then(|part| part.next.as_ref()).map(|next| next.line) {
                    let path = path.to_string();
                    sheet.rows.push(Row::one(t!("file.partNext"), INK).indent(2).press(on(move |app| app.open_page(Page::File { path: path.clone(), line: next }))));
                }
            }
            Ok(Some(file)) if file.kind == "picture" => {
                let (path, name) = (path.to_string(), name.to_string());
                sheet.rows.push(Row::one(t!("list.finder.open"), INK).indent(2).press(on(move |app| app.open_attached(&path, &name, true))));
            }
            Ok(Some(file)) => {
                sheet.rows.push(Row::new(vec![span(t!("file.cannotShow"), SOFT), span(format!("  {}", words::bytes(file.size)), FAINT)]).indent(2));
                let path = path.to_string();
                sheet.rows.push(Row::one(t!("tui.openOutside"), INK).indent(2).press(on(move |app| app.open_outside(&path))));
            }
            Ok(None) => sheet.rows.push(Row::one(t!("file.reading"), FAINT).indent(2)),
            Err(why) => sheet.rows.extend(lines(&why, MINUS, columns)),
        }
        let (one, two, three) = (path.to_string(), path.to_string(), path.to_string());
        sheet.letter('o', t!("tui.openEditor"), move |app| app.open_file(&one, line));
        sheet.letter('y', t!("file.copyPath"), move |app| app.copy(&two.clone()));
        sheet.letter('@', t!("file.mention"), move |app| {
            let name = app.box_name();
            app.put_behind(&name, &format!("@{three} "));
            app.focus = Focus::Box;
        });
        sheet
    }
    /// Colours and line breaks of a whole file are reckoned once.
    fn laid_file(&mut self, way: &str, text: &str, name: &str, first: usize, digits: usize, columns: usize) -> Rc<Vec<Row>> {
        // By what it says and not by its length: 8080 may have become 9090.
        let mut sum = std::hash::DefaultHasher::new();
        std::hash::Hash::hash(text, &mut sum);
        let key = format!("{way} {columns} {}", std::hash::Hasher::finish(&sum));
        if let Some((_, rows)) = self.laid_text.as_ref().filter(|(known, _)| *known == key) {
            return rows.clone();
        }
        let text = clean::text(text);
        let mut rows = Vec::new();
        for (index, line) in code::colour(&text, name).into_iter().enumerate() {
            for (part, mut spans) in wrap(&line, columns.saturating_sub(digits + 4)).into_iter().enumerate() {
                let number = if part == 0 { format!("{:>digits$}  ", first + index) } else { " ".repeat(digits + 2) };
                spans.insert(0, span(number, FAINT));
                rows.push(Row::new(spans));
            }
        }
        let rows = Rc::new(rows);
        self.laid_text = Some((key, rows.clone()));
        rows
    }

    fn file_do(&mut self, what: &str, body: Json, then: impl FnOnce(&mut App, Json) + Send + 'static) {
        let way = self.files_way(what, "").replace("?&", "?");
        let project = self.project_id();
        self.post(way, body, move |app, answer: Result<Json, door::Refused>| {
            app.is_other(&format!("/api/projects/{project}/"));
            match answer {
                Ok(said) => then(app, said),
                Err(why) => app.say(t!("box.notDone", reason = words::said(&why.text)), true),
            }
        });
    }
    fn ask_new(&mut self, folder: &str, is_folder: bool) {
        let folder = folder.to_string();
        let shown = if folder.is_empty() { t!("file.project") } else { clean::line(&folder) };
        let title = if is_folder { t!("file.newFolderIn", folder = shown) } else { t!("file.newFileIn", folder = shown) };
        self.open_menu(Menu::prompt(title, "", "", move |app, name| {
            let path = if folder.is_empty() { name.trim().to_string() } else { format!("{folder}/{}", name.trim()) };
            if is_folder {
                return app.file_do("new-folder", json!({ "path": path }), |_, _| {});
            }
            let made = path.clone();
            app.file_do("save", json!({ "path": path, "text": "", "encoding": "utf-8", "version": null }), move |app, _| app.open_file(&made, 1));
        }));
    }
    fn ask_move(&mut self, path: &str) {
        let from = path.to_string();
        self.open_menu(Menu::prompt(t!("file.newPlace"), path, "", move |app, to| app.file_do("move", json!({ "from": from, "to": to.trim() }), |_, _| {})));
    }
    /// It goes into our bin, from which the app brings it back for 30 days; a whole folder is asked about.
    fn delete_file(&mut self, path: &str, is_folder: bool) {
        let (path, name) = (path.to_string(), clean::line(path.rsplit('/').next().unwrap_or(path)));
        let title = t!("file.deleteAsk", name = &name);
        let away = move |app: &mut App| {
            let name = name.clone();
            app.file_do("delete", json!({ "path": path }), move |app, _| app.say(t!("file.deleted", name = name), false));
        };
        if !is_folder {
            return away(self);
        }
        self.open_menu(Menu::ask(title, vec![], t!("list.keep"), t!("file.delete"), away));
    }

    pub fn find_file(&mut self) {
        let fill = |app: &mut App, text: &str| {
            let way = app.files_way("names", &format!("find={}", door::quoted(text)));
            let asked = text.to_string();
            app.get(way, move |app, answer: Result<Json, _>| {
                let Some(menu) = app.over.last_mut().filter(|menu| menu.name == "files" && menu.field.as_ref().is_some_and(|field| field.text == asked)) else { return };
                let hits = answer.unwrap_or_default();
                menu.items = hits["hits"].as_array().into_iter().flatten().filter(|hit| hit["kind"] == "file").filter_map(|hit| hit["path"].as_str()).take(60).map(|path| {
                    let (dir, name) = path.rsplit_once('/').unwrap_or(("", path));
                    let to = path.to_string();
                    item(clean::line(name), move |app| app.open_page(Page::File { path: to.clone(), line: 1 })).note(clean::line(dir))
                }).collect();
                menu.chosen = 0;
            });
        };
        self.open_menu(Menu { on_change: Some(Rc::new(fill)), ..Menu::new("", vec![]).find(t!("file.findName")) }.named("files"));
        fill(self, "");
    }
    fn find_text(&mut self) {
        self.open_menu(Menu::prompt(t!("file.findText"), "", "", |app, text| {
            let way = app.files_way("texts", &format!("find={}", door::quoted(text.trim())));
            let door = app.door.clone();
            app.later(move || door.fetch(&way), |app, answer| {
                #[derive(Default, Deserialize)]
                #[serde(default)]
                struct Hit {
                    path: String,
                    line: usize,
                    text: String,
                }
                // One JSON a line; the last one says how it ended.
                let text = String::from_utf8_lossy(&answer.unwrap_or_default()).into_owned();
                let items: Vec<_> = text.lines().filter_map(|line| serde_json::from_str::<Hit>(line).ok()).filter(|hit| !hit.path.is_empty()).take(200).map(|hit| {
                    let (path, line) = (hit.path.clone(), hit.line);
                    item(cut(&clean::line(&hit.text), 70), move |app| app.open_page(Page::File { path: path.clone(), line })).fact(format!("{}:{}", cut_middle(&clean::line(&hit.path), 40), hit.line))
                }).collect();
                if items.is_empty() {
                    return app.say(t!("panel.noHit"), false);
                }
                app.open_menu(Menu::new(t!("list.finder.found", count = items.len()), items));
            });
        }));
    }

    // Outside of this window

    /// Where a file lies on this computer. A thing of another machine has no place here.
    fn place_of(&self, path: &str) -> Option<PathBuf> {
        let line = self.chat.as_ref().and_then(|chat| self.store.chats.get(chat));
        if line.is_some_and(|line| line.id.contains('~')) {
            return None;
        }
        let folder = line.map(|line| line.folder.clone()).or_else(|| self.store.project(&self.project_id()).map(|project| project.path.clone()))?;
        Some(PathBuf::from(folder).join(path)).filter(|path| path.is_file())
    }
    /// In the person's own editor: `$VISUAL` or `$EDITOR`, which gets this terminal, else the program the settings name.
    pub fn open_file(&mut self, path: &str, line: usize) {
        let Some(place) = self.place_of(path) else {
            return self.open_page(Page::File { path: path.into(), line });
        };
        let own = ["VISUAL", "EDITOR"].iter().find_map(|name| std::env::var(name).ok()).filter(|own| !own.trim().is_empty());
        let Some(own) = own else {
            let (path, way) = (path.to_string(), self.files_way("open-in", "").replace("?&", "?"));
            return self.post(way, json!({ "path": path, "line": line }), move |app, answer: Result<Json, _>| {
                if answer.is_err() {
                    app.open_page(Page::File { path, line });
                }
            });
        };
        self.edit(&own, &place, line, on(|app| app.all_other()));
    }
    fn edit(&mut self, editor: &str, place: &std::path::Path, line: usize, then: super::Press) {
        let mut words: Vec<String> = editor.split_whitespace().map(str::to_string).collect();
        let program = words.remove(0);
        let place = place.to_string_lossy().into_owned();
        // Most take the line so; the others would take it for a second file.
        let name = program.rsplit('/').next().unwrap_or(&program).trim_end_matches(".exe").to_string();
        match name.as_str() {
            "vi" | "vim" | "nvim" | "nano" | "emacs" | "emacsclient" | "kak" | "micro" | "joe" | "ne" if line > 1 => words.extend([format!("+{line}"), place]),
            "code" | "cursor" | "codium" | "windsurf" => words.extend(["-g".into(), format!("{place}:{line}")]),
            "hx" | "helix" | "zed" | "subl" => words.push(format!("{place}:{line}")),
            _ => words.push(place),
        }
        self.outside = Some(Outside { program, words, then });
    }
    /// What stands in the message box, written on in the person's editor.
    pub fn write_outside(&mut self) {
        let own = ["VISUAL", "EDITOR"].iter().find_map(|name| std::env::var(name).ok()).filter(|own| !own.trim().is_empty()).unwrap_or_else(|| if cfg!(windows) { "notepad".into() } else { "vi".into() });
        let place = self.door.home.join(format!("ct-message-{}.md", std::process::id()));
        let text = self.draft().field.text.clone();
        if let Err(why) = door::write_private(&place, text.as_bytes()) {
            return self.say(t!("box.notDone", reason = why.to_string()), true);
        }
        let then = place.clone();
        self.edit(&own, &place, 1, on(move |app| {
            if let Ok(text) = std::fs::read_to_string(&then) {
                app.draft().field.set(text.trim_end().to_string());
                app.written();
            }
            let _ = std::fs::remove_file(&then);
        }));
    }
    /// With the program the system has for it.
    pub fn open_outside(&mut self, path: &str) {
        let Some(place) = self.place_of(path) else { return self.say(t!("file.cannotOpen", name = clean::line(path)), true) };
        // The system follows a link, so what it leads to is what is judged and opened.
        let place = place.canonicalize().unwrap_or(place);
        // To open such a one would be to run it, and that is no way to look at a file.
        if runs(&place) {
            return self.say(t!("file.cannotOpen", name = clean::line(path)), true);
        }
        let program = if cfg!(target_os = "macos") { "open" } else if cfg!(windows) { "explorer" } else { "xdg-open" };
        self.later(move || std::process::Command::new(program).arg(place).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status().is_ok(), |_, _| {});
    }

    // Pictures

    pub fn open_attached(&mut self, path: &str, name: &str, is_picture: bool) {
        if !is_picture {
            return self.open_page(Page::File { path: path.into(), line: 1 });
        }
        if !self.pictures.can() {
            // This terminal cannot draw: the system's own program can. A drawing in SVG may hold a script, which a browser would run; the app shows it without.
            return match &self.chat {
                Some(chat) if path.to_lowercase().ends_with(".svg") => self.browse_app(&format!("/chat/{}", chat.clone())),
                _ => self.open_outside(path),
            };
        }
        self.open_page(Page::Picture { path: path.into(), name: name.into() });
    }
    pub fn picture_sheet(&mut self, name: &str, path: &str) -> Sheet {
        let mut sheet = Sheet::new(clean::line(name));
        match &self.shown.drawn {
            Some(None) => sheet.rows.push(Row::one(t!("chat.pictureFailed"), MINUS).indent(2)),
            None => sheet.rows.push(Row::one(t!("ask.loadingPicture"), FAINT).indent(2)),
            Some(Some(_)) => {}
        }
        let path = path.to_string();
        sheet.letter('o', t!("tui.openOutside"), move |app| app.open_outside(&path));
        let _ = BOLD;
        sheet
    }
    /// Fetches the picture and has it drawn for this place, unless that was done.
    pub fn want_picture(&mut self, path: &str, columns: u16, rows: u16) {
        let of = (path.to_string(), columns, rows);
        if self.shown.of.as_ref() == Some(&of) {
            return;
        }
        self.shown = Shown { of: Some(of.clone()), drawn: None, is_on_screen: self.shown.is_on_screen };
        let place = self.place_of(path);
        let beside = self.chat.clone().unwrap_or_else(|| self.project_id());
        let kept = kept_in(path).map(|(chat, name)| format!("/api/chats/{}/files/{}", door::id_beside(&beside, chat), door::quoted(name)));
        let way = kept.unwrap_or_else(|| self.files_way("bytes", &format!("path={}", door::quoted(path))));
        let (door, can) = (self.door.clone(), self.pictures);
        self.later(move || {
            let bytes = place.and_then(|place| std::fs::read(place).ok()).or_else(|| door.fetch(&way).ok())?;
            pictures::draw(&bytes, can, columns, rows)
        }, move |app, drawn| {
            if app.shown.of.as_ref() == Some(&of) {
                app.shown.drawn = Some(drawn);
            }
        });
    }
}

/// The chat and the name of a file the core has kept, and hands out by them: what a subagent saw for a goal lies with that one, not with the chat on the screen. What an agent saved beside it is a file like any other.
fn kept_in(path: &str) -> Option<(&str, &str)> {
    let (chat, name) = path.rsplit_once("/files/")?.1.split_once('/')?;
    let (stem, ending) = name.split_once('.').unwrap_or((name, "x"));
    let is_ours = |text: &str| text.bytes().all(|one| matches!(one, b'a'..=b'z' | b'0'..=b'9'));
    (chat.len() == 12 && is_ours(chat) && stem.len() == 12 && (1..=8).contains(&ending.len()) && is_ours(stem) && is_ours(ending)).then_some((chat, name))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_what_the_core_has_named_is_asked_for_by_its_name() {
        assert_eq!(kept_in("/home/me/.cindertrack/files/llv4qtluxnue/abc123def456.png"), Some(("llv4qtluxnue", "abc123def456.png")));
        assert_eq!(kept_in("/data/files/anotherchat1/abc123def456"), Some(("anotherchat1", "abc123def456")));
        for path in ["/data/files/llv4qtluxnue/x-cover.png", "/data/files/llv4qtluxnue/whole/abc123def456.png", "/data/files/another/abc123def456.png", "/data/files/llv4qtluxnue/abc123def456.", "/p/abc123def456.png"] {
            assert_eq!(kept_in(path), None, "{path}");
        }
    }

    #[test]
    fn what_would_run_is_not_opened() {
        let folder = std::env::temp_dir().join(format!("ct-runs-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let file = |name: &str| { let place = folder.join(name); std::fs::write(&place, "x").unwrap(); place };
        assert_eq!([runs(&file("a.png")), runs(&file("a.command")), runs(&file("Notes.TXT")), runs(&file("a.webloc")), runs(&folder.join("gone"))], [false, true, false, true, true]);
        #[cfg(unix)]
        {
            let place = file("b.png");
            std::fs::set_permissions(&place, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
            assert!(runs(&place));
        }
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
