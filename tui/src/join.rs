//! A terminal of the app in the place of the window. What it prints goes to this terminal as it is, but for the clipboard, which is the person's own.

use crate::{
    door::Door,
    page::Event,
    socket::{self, Message, Out},
    tty,
};
use serde_json::{Value as Json, json};
use std::{
    io,
    sync::mpsc::{Receiver, Sender},
    thread,
    time::{Duration, Instant},
};

/// Back to ct: Ctrl+], which no shell and few programs want, or F12, where a keyboard has no such key.
const BACK: [&[u8]; 3] = [b"\x1d", b"\x1b[24~", b"\x1b[93;5u"];
/// What a program may have left behind: keys and mouse told in another way, a part of the screen that scrolls, a caret of its own, the second screen.
const CALM: &[u8] = b"\x1b[?1l\x1b>\x1b[?9l\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1005l\x1b[?1006l\x1b[?1004l\x1b[?2004l\x1b[<9u\x1b[>4;0m\x1b[r\x1b[0m\x1b[0 q\x1b(B\x1b[?7h\x1b[?25h\x1b[?1049l\r\n";

/// Takes out what would write to the clipboard, in every way in which a terminal still understands it: also "052", or with signs in between that it
/// passes over. A piece may end in the middle of it.
const COPY: &[u8] = b"Copy";
#[derive(Default)]
pub struct Sieve {
    held: Vec<u8>,
    is_within: bool,
}
impl Sieve {
    pub fn pass(&mut self, bytes: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(bytes.len());
        for &byte in bytes {
            if self.is_within {
                // It ends with a bell, with ESC and "\", or with the one sign that means both. Another sign after ESC begins something new.
                match (self.held.last(), byte) {
                    (_, 7 | 0x18 | 0x1a) | (Some(0x1b), b'\\') | (Some(0xc2), 0x9c) => (self.is_within, self.held) = (false, vec![]),
                    (Some(0x1b), _) => {
                        self.is_within = false;
                        self.take(byte, &mut out);
                    }
                    _ => self.held = vec![byte],
                }
            } else {
                self.take(byte, &mut out);
            }
        }
        out
    }
    fn take(&mut self, byte: u8, out: &mut Vec<u8>) {
        self.held.push(byte);
        let number = match self.held.as_slice() {
            [0x1b] | [0xc2] => return,
            [0x1b, b']', number @ ..] | [0xc2, 0x9d, number @ ..] => number,
            _ => {
                // The last byte may begin another one.
                let last = self.held.pop().unwrap();
                out.append(&mut self.held);
                if matches!(last, 0x1b | 0xc2) { self.held.push(last) } else { out.push(last) }
                return;
            }
        };
        match number.last() {
            None => return,
            // No number is as long as this.
            Some(b'0'..=b'9' | 0..=6 | 8..=0x17 | 0x19 | 0x1c..=0x1f) if number.len() < 64 => return,
            _ => {}
        }
        let digits: String = String::from_utf8_lossy(number).chars().filter(char::is_ascii_digit).collect();
        // iTerm2 has a number for much, and a word behind it for the clipboard: until that is written out nobody knows which it is.
        let word = number.iter().position(|sign| *sign == b';').map(|at| &number[at + 1..]).filter(|_| digits.trim_start_matches('0') == "1337");
        if word.is_some_and(|word| word.len() < COPY.len() && COPY[..word.len()].eq_ignore_ascii_case(word)) {
            return;
        }
        let is_clipboard = number.len() >= 64 || digits.trim_start_matches('0') == "52" || word.is_some_and(|word| word.eq_ignore_ascii_case(COPY));
        if is_clipboard && byte != 7 {
            (self.is_within, self.held) = (true, vec![byte]);
        } else if byte == 0x1b {
            self.held.pop();
            out.append(&mut self.held);
            self.held.push(byte);
        } else {
            out.append(&mut self.held);
        }
    }
}

/// What the terminal answers to a question that somebody else has answered long ago.
fn is_answer(bytes: &[u8]) -> bool {
    bytes.starts_with(b"\x1b]") || bytes.starts_with(b"\x1bP") || bytes.starts_with(b"\x1b_") || (bytes.starts_with(b"\x1b[") && matches!(bytes.last(), Some(b'c' | b'n' | b'R' | b't' | b'y' | b'u')) && bytes.len() > 4)
}

/// Until the person goes back, or the terminal is over. `other`: whatever comes meanwhile that is not for it. False: the whole program is to end.
pub fn join(door: &Door, id: &str, name: &str, back: &str, tell: &Sender<Event>, events: &Receiver<Event>, mut other: impl FnMut(Event)) -> io::Result<bool> {
    let (mut line, out) = match socket::open(&door.way(), &format!("/shells/{id}")) {
        Ok(both) => both,
        Err(why) => {
            other(Event::Do(Box::new(move |app| app.say(crate::t!("state.with", what = crate::t!("shell.refused"), more = crate::words::said(&why.text)), true))));
            return Ok(true);
        }
    };
    let closer = socket::closer(&line);
    let of_shell = tell.clone();
    thread::spawn(move || {
        while let Ok(message) = line.read() {
            if of_shell.send(Event::Shell(Some(message))).is_err() {
                return;
            }
        }
        let _ = of_shell.send(Event::Shell(None));
    });
    let say = |out: &Out, word: Json| out.text(&word.to_string());
    let size = || tty::size().map(|(cols, rows)| json!({ "type": "size", "cols": cols, "rows": rows }));
    say(&out, json!({ "type": "join", "after": null }));
    size().into_iter().for_each(|size| say(&out, size));
    say(&out, json!({ "type": "use" }));

    // On the first screen, with all its lines above: there the terminal scrolls by itself.
    tty::give_back();
    tty::raw_only()?;
    // The way back stands over what is shown, and in the name of the window, where a program that takes the whole screen leaves it.
    let head = format!("\x1b]2;{name}  {back}\x1b\\\x1b[2m{name}  {back}\x1b[0m\r\n");
    tty::write(head.as_bytes())?;
    let mut sieve = Sieve::default();
    let (mut at, mut now) = (0_u64, 0_u64);
    let mut replayed_at = Instant::now();
    let mut goes_on = true;
    while let Ok(event) = events.recv() {
        match event {
            Event::Bytes(bytes) if BACK.contains(&bytes.as_slice()) => break,
            Event::Bytes(bytes) => {
                let is_old = at < now || replayed_at.elapsed() < Duration::from_millis(400);
                if !(is_old && is_answer(&bytes)) {
                    out.bytes(&bytes);
                }
            }
            Event::Resized => size().into_iter().for_each(|size| say(&out, size)),
            Event::End => {
                goes_on = false;
                break;
            }
            Event::Shell(Some(Message::Bytes(bytes))) => {
                at += bytes.len() as u64;
                tty::write(&sieve.pass(&bytes))?;
                if at < now + bytes.len() as u64 {
                    replayed_at = Instant::now();
                }
                say(&out, json!({ "type": "read", "at": at }));
            }
            Event::Shell(Some(Message::Text(text))) => {
                let word: Json = serde_json::from_str(&text).unwrap_or_default();
                match word["type"].as_str() {
                    Some("joined") => {
                        (at, now) = (word["at"].as_u64().unwrap_or(0), word["now"].as_u64().unwrap_or(0));
                        if word["reset"] == true {
                            tty::write(format!("\x1b[0m\x1b[2J\x1b[H{head}").as_bytes())?;
                            tty::write(word["modes"].as_str().unwrap_or_default().as_bytes())?;
                        }
                    }
                    Some("state") if word["state"] != "running" => break,
                    Some("bye") => break,
                    _ => {}
                }
            }
            Event::Shell(None) => break,
            event => other(event),
        }
    }
    if let Some(closer) = closer {
        let _ = closer.shutdown(std::net::Shutdown::Both);
    }
    tty::write(CALM)?;
    tty::calm_only();
    if goes_on {
        tty::take()?;
    }
    Ok(goes_on)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_program_in_a_terminal_does_not_write_the_clipboard() {
        let text = b"a\x1b]52;c;ZXZpbA==\x07b\x1b]52;c;x\x1b\\c\x1b]0;title\x07\x1b[31md\x1b\x1b]52;;\x07e";
        for step in 1..text.len() {
            let mut sieve = Sieve::default();
            let mut out: Vec<u8> = text.chunks(step).flat_map(|part| sieve.pass(part)).collect();
            out.append(&mut sieve.held);
            assert_eq!(out, b"abc\x1b]0;title\x07\x1b[31md\x1be", "in pieces of {step}");
        }
        // As a terminal reads it, all of these are the same.
        for foul in ["\x1b]052;c;x\x07", "\x1b]5\x002;c;x\x07", "\u{9d}52;c;x\u{9c}", "\x1b]52;c;x\x1b\\", "\x1b\x1b]52;c;x\x07"] {
            let out = Sieve::default().pass(format!("a{foul}\x1b]8;;http://x\x07b\u{e9}").as_bytes());
            let out = String::from_utf8(out).unwrap();
            assert!(!out.contains("52") && out.ends_with("\x1b]8;;http://x\x07b\u{e9}"), "{out:?}");
        }
        // iTerm2's own way, in pieces too; its pictures and marks go through.
        let text = b"a\x1b]1337;Copy=:ZXZpbA==\x07b\x1b]1337;CopyToClipboard=general\x1b\\c\x1b]1337;File=inline=1:AA==\x07d\x1b]1337;SetMark\x07";
        for step in 1..text.len() {
            let mut sieve = Sieve::default();
            let out: Vec<u8> = text.chunks(step).flat_map(|part| sieve.pass(part)).collect();
            assert_eq!(out, b"abc\x1b]1337;File=inline=1:AA==\x07d\x1b]1337;SetMark\x07", "in pieces of {step}");
        }
        // Cut off by something else, it takes nothing of that along.
        assert_eq!(Sieve::default().pass(b"\x1b]52;c;x\x1b[2Jb"), b"\x1b[2Jb");
    }

    #[test]
    fn answers_of_the_terminal_are_told_from_keys() {
        assert!(is_answer(b"\x1b[?62;4c") && is_answer(b"\x1b]11;rgb:0/0/0\x07") && is_answer(b"\x1b[12;40R"));
        assert!(!is_answer(b"\x1b[A") && !is_answer(b"\x1b[1;5C") && !is_answer(b"ls\r"));
    }
}
