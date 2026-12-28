//! `ct`: CinderTrack in a terminal. One more client of the core that runs on this computer.

mod clean;
mod code;
mod door;
mod join;
mod keys;
mod look;
mod markdown;
mod page;
mod pictures;
mod reply;
mod screen;
mod shapes;
mod socket;
mod store;
mod text;
mod tty;
mod turns;
mod values;
mod words;

use keys::{Input, Keys};
use look::Look;
use page::{App, Event, Pictures};
use screen::Canvas;
use socket::{Message, Out};
use std::{
    io,
    path::Path,
    sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel},
    thread,
    time::{Duration, Instant},
};

fn main() {
    let words: Vec<String> = std::env::args().skip(1).collect();
    std::process::exit(match run(&words) {
        Ok(code) => code,
        Err(error) => {
            tty::give_back();
            eprintln!("{error}");
            1
        }
    });
}

/// What the command `cindertrack` does by its name, it does here too.
const COMMANDS: [&str; 7] = ["start", "stop", "status", "pair", "goal", "update", "remove"];

fn run(given: &[String]) -> io::Result<i32> {
    let env = |name: &str| std::env::var(name).ok();
    if let Some(tag) = env("LC_ALL").filter(|tag| !tag.is_empty()).or_else(|| env("LC_MESSAGES")).or_else(|| env("LANG")).as_deref().and_then(words::language_of) {
        words::speak(tag);
    }
    match given.first().map(String::as_str) {
        Some("--version" | "-v") => {
            say_line(env!("CARGO_PKG_VERSION"));
            return Ok(0);
        }
        Some("--help" | "-h") => {
            say_line(&help());
            return Ok(0);
        }
        Some(name) if COMMANDS.contains(&name) => return door::command(given).map_err(|why| io::Error::other(why.text)),
        _ => {}
    }
    let (wish, prints) = page::wish::read(given).map_err(io::Error::other)?;
    if prints {
        return print(wish);
    }
    if !tty::is_terminal() {
        return Err(io::Error::other(t!("tui.needsTerminal")));
    }
    tty::mind_mistakes();
    let home = door::home();
    let kept = kept(&home);
    let look = Look { depth: Look::depth_of(env), palette: 0, is_day: false, is_bare: false };
    let (tell, events) = channel();
    let mut app = App::new(door::Door::new(home.clone()), tell.clone(), look, page::now());
    app.pictures = Pictures { iterm: ["iTerm.app", "WezTerm"].iter().any(|name| env("TERM_PROGRAM").as_deref() == Some(name)), ..Pictures::default() };
    page::take_kept(&mut app, &kept);
    if env("CINDERTRACK_NEW_NAME").is_some() {
        app.say(t!("tui.newName"), false);
    }
    if wish != page::wish::Wish::default() {
        app.wish = Some(wish);
    }
    if app.look.depth == look::Depth::Plain || app.look.depth == look::Depth::Sixteen {
        app.look.is_bare = true;
    }

    let of_keys = tell.clone();
    tty::listen(move |outside| {
        of_keys.send(match outside {
            tty::Outside::Bytes(bytes) => Event::Bytes(bytes),
            tty::Outside::Resized => Event::Resized,
            tty::Outside::End => Event::End,
        }).is_ok()
    })?;
    tty::take()?;
    tty::write(tty::ASK.as_bytes())?;
    let window_tell = tell.clone();
    let of_line = app.door.clone();
    thread::Builder::new().name("line".into()).spawn(move || keep_line(&of_line, &tell))?;

    let tell_too = window_tell;
    let mut window = Window { tell: tell_too, app, canvas: { let (w, h) = tty::size().unwrap_or((80, 24)); Canvas::new(w, h) }, keys: Keys::default(), out: None, bytes: Vec::new() };
    let ended = window.live(&events, kept.is_null());
    window.app.tell_drafts(true);
    window.say_out();
    // The core says in a moment that it has them. Where nothing comes back the line is dead, and they are kept here.
    let end = Instant::now() + FAREWELL;
    while window.app.store.has_drafts_on_their_way() && let Ok(event) = events.recv_timeout(end.saturating_duration_since(Instant::now())) {
        if !matches!(event, Event::Bytes(_)) {
            window.app.hear(event);
        }
    }
    let _ = keep(&home, &mut window.app);
    // What is typed from here on is for the shell.
    tty::hold(true);
    tty::give_back();
    // What was said last is still on its way out.
    thread::sleep(Duration::from_millis(30));
    ended.map(|()| 0)
}

fn help() -> String {
    let line = |command: &str, does: String| format!("  {command:<28}{does}");
    let lines = [
        "ct [--] [\"…\"]".to_string(), String::new(),
        line("ct", t!("tui.help.open")), line("ct \"…\"", t!("tui.help.begin")), line("ct -c [\"…\"]", t!("tui.help.goOn")), line("ct -p \"…\"", t!("tui.help.print")), String::new(),
        line("--agent <id>", t!("tui.help.agent")), line("--model <id>", t!("tui.help.model")), line("--effort <step>", t!("tui.help.effort")), line("--permission <word>", t!("tui.help.permission")), String::new(),
        line("ct start, stop, status, pair, goal, update, remove", String::new()), line("", t!("tui.help.commands")), String::new(), format!("CINDERTRACK_HOME  {}", t!("tui.help.home")),
    ];
    lines.join("\n")
}

/// Whoever reads may have gone, as `head` does. That is no mistake of ours.
fn say_line(text: &str) {
    let _ = io::Write::write_all(&mut io::stdout(), format!("{text}\n").as_bytes());
}

/// What is piped in may be this large.
const MOST_PIPED: u64 = 1_000_000;
/// So long nothing came through an open pipe, and nothing will.
const SILENT: Duration = Duration::from_secs(10);
/// So long without a core, and nobody will answer any more.
const NO_CORE: i64 = 60_000;

/// Asks once and prints the answer: for a script, or a glance. What is piped in goes along.
fn print(mut wish: page::wish::Wish) -> io::Result<i32> {
    use io::IsTerminal;
    if !io::stdin().is_terminal() {
        let Some(piped) = piped(io::stdin(), if wish.text.is_empty() { None } else { Some(SILENT) })? else {
            eprintln!("{}", t!("tui.pipeSilent", time = words::duration(SILENT.as_millis() as i64)));
            return ask_once(wish);
        };
        // Half of it would be answered as if it were all.
        if piped.len() as u64 > MOST_PIPED {
            return Err(io::Error::other(t!("state.with", what = "stdin", more = t!("box.tooLarge", size = words::bytes(MOST_PIPED as f64)))));
        }
        let piped = String::from_utf8_lossy(&piped);
        if !piped.trim().is_empty() {
            wish.text = [wish.text.trim(), piped.trim_end()].into_iter().filter(|part| !part.is_empty()).collect::<Vec<_>>().join("\n\n");
        }
    }
    ask_once(wish)
}
/// What is piped in, to its end. `None`: whoever began us has left the pipe open, and nothing came through it for so long. A single letter, and it is waited for.
fn piped(from: impl io::Read + Send + 'static, silent: Option<Duration>) -> io::Result<Option<Vec<u8>>> {
    use io::Read;
    let (tell, parts) = channel();
    thread::spawn(move || {
        let mut from = from.take(MOST_PIPED + 1);
        loop {
            let mut part = vec![0; 64 * 1024];
            let read = from.read(&mut part).map(|length| { part.truncate(length); part });
            let is_over = read.as_ref().map_or(true, Vec::is_empty);
            if tell.send(read).is_err() || is_over {
                return;
            }
        }
    });
    let mut all = match silent.map_or_else(|| parts.recv().map_err(|_| RecvTimeoutError::Disconnected), |silent| parts.recv_timeout(silent)) {
        Ok(first) => first?,
        Err(_) => return Ok(None),
    };
    for part in parts {
        all.extend(part?);
    }
    Ok(Some(all))
}
fn ask_once(wish: page::wish::Wish) -> io::Result<i32> {
    if wish.text.is_empty() {
        return Err(io::Error::other(t!("tui.nothingAsked")));
    }
    let (tell, events) = channel();
    let look = Look { depth: look::Depth::Plain, palette: 0, is_day: false, is_bare: true };
    let mut app = App::new(door::Door::new(door::home()), tell.clone(), look, page::now());
    app.wish = Some(wish);
    let of_line = app.door.clone();
    thread::Builder::new().name("line".into()).spawn(move || keep_line(&of_line, &tell))?;
    let mut out = None;
    let mut heard_at = page::now();
    loop {
        let event = match events.recv_timeout(Duration::from_secs(5)) {
            Ok(event) => event,
            // Nobody sits before it who could see that nothing comes: it says why and ends.
            Err(_) if matches!(app.line, page::LineIs::Misread) && page::now() - heard_at > NO_CORE => return Err(io::Error::other(t!("tui.misread"))),
            Err(_) if out.is_none() && page::now() - heard_at > 5 * NO_CORE => return Err(io::Error::other(match &app.line {
                page::LineIs::StartsSlowly { what, log } => t!("tui.startsSlowly", what = clean::line(what), log = log.as_str()),
                _ => t!("tui.notKnown"),
            })),
            Err(_) if matches!(app.line, page::LineIs::Away { since } | page::LineIs::Ended { since } if page::now() - since > NO_CORE) => return Err(io::Error::other(t!("tui.notKnown"))),
            Err(RecvTimeoutError::Timeout) => continue,
            Err(RecvTimeoutError::Disconnected) => return Ok(1),
        };
        app.now = page::now();
        heard_at = app.now;
        match event {
            Event::Failed(why) => return Err(io::Error::other(t!("tui.failed", why = words::said(&why.text)))),
            Event::Open(line) => {
                out = Some(line.clone());
                app.hear(Event::Open(line));
            }
            event => app.hear(event),
        }
        app.know_all();
        app.grant();
        for frame in std::mem::take(&mut app.store.out) {
            if let Some(out) = &out {
                out.text(&frame.to_string());
            }
        }
        let over = match &app.granted {
            page::wish::Granted::NotYet => None,
            page::wish::Granted::Refused(why) => Some((Err(why.clone()), 1)),
            page::wish::Granted::Begun(chat, message) => app.outcome(chat, message),
        };
        match over {
            Some((Ok(text), code)) => {
                say_line(&text);
                return Ok(code);
            }
            Some((Err(why), code)) => {
                eprintln!("{}", clean::text(&why));
                return Ok(code);
            }
            None => {}
        }
    }
}

fn kept(home: &Path) -> serde_json::Value {
    std::fs::read(home.join("ct-place.json")).ok().and_then(|text| serde_json::from_slice(&text).ok()).unwrap_or_default()
}
fn keep(home: &Path, app: &mut App) -> io::Result<()> {
    let mine = page::keep(app);
    let mut all = mine.clone();
    page::with_others(&mut all, &kept(home), &app.kept);
    door::make_home(home)?;
    door::write_private(&home.join("ct-place.json"), all.to_string().as_bytes())?;
    (app.kept, app.is_unkept) = (mine, false);
    Ok(())
}

struct Window {
    tell: Sender<Event>,
    app: App,
    canvas: Canvas,
    keys: Keys,
    out: Option<Out>,
    bytes: Vec<u8>,
}

/// Two pictures have at least this between them: more than any screen shows nobody sees.
const FRAME: Duration = Duration::from_millis(8);
/// So long at most it takes to leave.
const FAREWELL: Duration = Duration::from_millis(300);
/// Words that stand nowhere else are written down so often.
const KEEP: Duration = Duration::from_secs(2);
/// So long after an Esc nothing came: it was the key and no beginning of another.
const ESCAPE: Duration = Duration::from_millis(25);

impl Window {
    /// Until the person leaves. It sleeps until something is said, or until something on the screen reads otherwise by itself.
    fn live(&mut self, events: &Receiver<Event>, is_first: bool) -> io::Result<()> {
        if is_first {
            // The terminal says in a moment whether it is day or night there; before the very first picture that is waited for.
            self.wait_for_ground(events);
        }
        let mut last = Instant::now();
        self.paint()?;
        let mut kept_at = Instant::now();
        while !self.app.is_over {
            let mut sleep = self.app.sleeps().map(|length| Duration::from_millis(length as u64));
            if self.app.is_unkept {
                let left = KEEP.saturating_sub(kept_at.elapsed());
                sleep = Some(sleep.map_or(left, |sleep| sleep.min(left)));
            }
            if self.keys.waits() {
                sleep = Some(sleep.map_or(ESCAPE, |sleep| sleep.min(ESCAPE)));
            }
            let first = match sleep {
                Some(sleep) => events.recv_timeout(sleep),
                None => events.recv().map_err(|_| RecvTimeoutError::Disconnected),
            };
            self.app.now = page::now();
            // What a person does is seen at once; what an agent writes waits for the next picture.
            let mut is_pressed = matches!(first, Ok(Event::Bytes(_)));
            match first {
                Ok(event) => {
                    if !self.take(event)? {
                        return Ok(());
                    }
                }
                Err(RecvTimeoutError::Timeout) => {
                    for input in self.keys.over() {
                        self.app.input(input);
                    }
                }
                Err(RecvTimeoutError::Disconnected) => return Ok(()),
            }
            // Everything that is there already belongs to one picture.
            loop {
                while let Ok(event) = events.try_recv() {
                    is_pressed |= matches!(event, Event::Bytes(_));
                    if !self.take(event)? {
                        return Ok(());
                    }
                }
                let left = FRAME.saturating_sub(last.elapsed());
                if left.is_zero() || is_pressed {
                    break;
                }
                if let Ok(event) = events.recv_timeout(left) {
                    is_pressed = matches!(event, Event::Bytes(_));
                    if !self.take(event)? {
                        return Ok(());
                    }
                }
            }
            self.say_out();
            if let Some((id, name)) = self.app.joins.take() {
                if !self.join(&id, &name, events)? {
                    return Ok(());
                }
            }
            self.paint()?;
            last = Instant::now();
            self.say_out();
            // A crash costs a moment of words at most, and a minute of the place one was at.
            if kept_at.elapsed() >= if self.app.is_unkept { KEEP } else { Duration::from_secs(60) } {
                let _ = keep(&self.app.door.home.clone(), &mut self.app);
                kept_at = Instant::now();
            }
        }
        Ok(())
    }

    fn wait_for_ground(&mut self, events: &Receiver<Event>) {
        let end = Instant::now() + Duration::from_millis(20);
        while let Ok(event) = events.recv_timeout(end.saturating_duration_since(Instant::now())) {
            if let Event::Bytes(bytes) = &event {
                let inputs = self.keys.feed(bytes);
                let is_told = inputs.iter().any(|input| matches!(input, Input::Day(_)));
                inputs.into_iter().for_each(|input| self.app.input(input));
                if is_told {
                    return;
                }
            } else {
                let _ = self.take(event);
            }
        }
    }

    /// False: it is over.
    fn take(&mut self, event: Event) -> io::Result<bool> {
        match event {
            Event::End => return Ok(false),
            Event::Bytes(bytes) => {
                for input in self.keys.feed(&bytes) {
                    self.app.input(input);
                }
            }
            Event::Resized => {
                if let Some((w, h)) = tty::size().filter(|size| *size != (self.canvas.w, self.canvas.h)) {
                    self.canvas.resize(w, h);
                }
            }
            Event::Open(out) => {
                self.out = Some(out.clone());
                self.app.hear(Event::Open(out));
            }
            Event::Lost => {
                self.out = None;
                self.app.hear(Event::Lost);
            }
            event => self.app.hear(event),
        }
        if std::mem::take(&mut self.app.is_stopped) {
            tty::stop_here()?;
            self.again();
        }
        Ok(true)
    }

    fn say_out(&mut self) {
        let frames = std::mem::take(&mut self.app.store.out);
        if let Some(out) = &self.out {
            for frame in frames {
                out.text(&frame.to_string());
            }
        }
    }

    /// A terminal of the app has the window until the person comes back. What the core says meanwhile is heard all the same.
    fn join(&mut self, id: &str, name: &str, events: &Receiver<Event>) -> io::Result<bool> {
        let door = self.app.door.clone();
        let tell = self.tell.clone();
        let goes_on = join::join(&door, id, name, &t!("tui.joinedBack"), &tell, events, |event| {
            self.app.now = page::now();
            let _ = self.take(event);
            self.say_out();
        })?;
        self.again();
        if let Some((w, h)) = tty::size() {
            self.canvas.resize(w, h);
        }
        self.app.now = page::now();
        self.app.all_other();
        Ok(goes_on)
    }

    /// Somebody else had the window: it is drawn anew, and no key meant for them answers anything.
    fn again(&mut self) {
        self.canvas.forget();
        self.app.card_seen = None;
    }

    /// Another program has the terminal until it is over, such as the person's editor.
    fn run_outside(&mut self) -> io::Result<()> {
        let Some(outside) = self.app.outside.take() else { return Ok(()) };
        tty::give_back();
        tty::hold(true);
        let ended = std::process::Command::new(&outside.program).args(&outside.words).status();
        tty::hold(false);
        tty::take()?;
        self.again();
        self.app.now = page::now();
        match ended {
            Ok(_) => outside.then.go(&mut self.app),
            Err(why) => self.app.say(format!("{}: {why}", outside.program), true),
        }
        Ok(())
    }

    /// The picture one looks at goes over its cells once they stand, and goes when it is looked at no more.
    fn paint_picture(&mut self, was_painted: bool) {
        let place = self.app.picture_at;
        let shown = &mut self.app.shown;
        match (place, &shown.drawn) {
            (Some((x, y)), Some(Some(drawn))) if !shown.is_on_screen || was_painted => {
                self.bytes.extend_from_slice(format!("\x1b7\x1b[{};{}H", y + 1, x + 1).as_bytes());
                self.bytes.extend_from_slice(&drawn.bytes);
                self.bytes.extend_from_slice(b"\x1b8");
                shown.is_on_screen = true;
            }
            (None, _) if shown.is_on_screen => {
                shown.is_on_screen = false;
                if self.app.pictures.kitty {
                    self.bytes.extend_from_slice(pictures::KITTY_GONE);
                }
                // Where it lay the terminal shows what it likes.
                self.canvas.forget();
                self.app.draw(&mut self.canvas);
                self.canvas.paint(&self.app.look, &mut self.bytes);
            }
            _ => {}
        }
    }

    fn paint(&mut self) -> io::Result<()> {
        self.run_outside()?;
        if std::mem::take(&mut self.app.is_anew) {
            self.canvas.forget();
        }
        if std::mem::take(&mut self.app.copies) && let Some(text) = self.app.marked(&self.canvas) {
            self.app.copy(&text);
        }
        self.app.draw(&mut self.canvas);
        self.bytes.append(&mut self.app.aside);
        let before = self.bytes.len();
        self.canvas.paint(&self.app.look, &mut self.bytes);
        let is_whole = self.bytes[before..].windows(4).any(|part| part == b"\x1b[2J");
        self.paint_picture(is_whole);
        if !self.bytes.is_empty() {
            tty::write(&self.bytes)?;
            self.bytes.clear();
        }
        Ok(())
    }
}

/// Keeps a line to the core for as long as the program lives. It heals itself.
fn keep_line(door: &door::Door, tell: &Sender<Event>) {
    let mut tries = 0;
    let mut has_begun = false;
    loop {
        // Once we start one. If somebody ends it afterwards, that was meant.
        let reached = door.reach(&|waits| _ = tell.send(Event::Waits(waits)), !has_begun).and_then(|way| socket::open(&way, "/live"));
        match reached {
            Ok((mut line, out)) => {
                has_begun = true;
                if tell.send(Event::Open(out)).is_err() {
                    return;
                }
                while let Ok(message) = line.read() {
                    if let Message::Text(text) = message {
                        tries = 0;
                        if tell.send(Event::Frame(shapes::frame(&text))).is_err() {
                            return;
                        }
                    }
                }
                if tell.send(Event::Lost).is_err() {
                    return;
                }
            }
            Err(why) if why.code == "signed-out" => {
                door.forget();
                tries += 1;
            }
            Err(why) if why.code == "away" => tries += 1,
            Err(why) if why.code == "ended" => {
                tries += 1;
                // One that starts anew is back sooner than this.
                if tries == 4 && tell.send(Event::Ended).is_err() {
                    return;
                }
            }
            Err(why) => {
                tries = tries.max(4);
                if tell.send(Event::Failed(why)).is_err() {
                    return;
                }
            }
        }
        let end = Instant::now() + Duration::from_millis([50, 250, 500, 1000, 2000, 4000][tries.min(5)]);
        while Instant::now() < end && !door.is_start_wanted() {
            thread::sleep(Duration::from_millis(50));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Gives what it is sent, and waits for more as long as somebody holds the other end.
    struct Pipe(Receiver<&'static str>);
    impl io::Read for Pipe {
        fn read(&mut self, into: &mut [u8]) -> io::Result<usize> {
            let text = self.0.recv().unwrap_or_default();
            into[..text.len()].copy_from_slice(text.as_bytes());
            Ok(text.len())
        }
    }

    #[test]
    fn an_open_pipe_is_waited_for_once_something_came_through_it() {
        let soon = Some(Duration::from_millis(20));
        let (_open, nothing) = channel();
        assert_eq!(piped(Pipe(nothing), soon).unwrap(), None);
        let (send, slow) = channel();
        send.send("one, ").unwrap();
        thread::spawn(move || { thread::sleep(Duration::from_millis(60)); send.send("two").unwrap(); });
        assert_eq!(piped(Pipe(slow), soon).unwrap().unwrap(), b"one, two");
        // One that ends at once is empty, and no reason to say anything.
        let (_, gone) = channel();
        assert_eq!(piped(Pipe(gone), soon).unwrap().unwrap(), b"");
    }
}
