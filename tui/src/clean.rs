//! What an agent, a repository or another machine writes is only ever letters: nothing of it may speak to the terminal.

use crate::look::{BOLD, Paint, Style};

/// Letters that turn the direction, or are not seen at all, with which a text could show something else than it says.
pub fn is_hidden(sign: char) -> bool {
    matches!(sign, '\u{ad}' | '\u{61c}' | '\u{180e}' | '\u{200b}' | '\u{200e}' | '\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}' | '\u{fff9}'..='\u{fffb}' | '\u{e0000}'..='\u{e007f}')
}

/// Whether a letter may stand in a cell.
pub fn is_shown(sign: char) -> bool {
    !sign.is_control() && !is_hidden(sign)
}

/// A text of several lines: without what a program says to a terminal, tabs as four spaces.
pub fn text(raw: &str) -> String {
    if raw.bytes().all(|byte| byte == b'\n' || (0x20..0x7f).contains(&byte)) {
        return raw.to_string();
    }
    printed(raw).into_iter().map(|(piece, _)| piece).collect()
}

/// The same in one line.
pub fn line(raw: &str) -> String {
    let mut line = String::with_capacity(raw.len());
    for word in text(raw).split_whitespace() {
        if !line.is_empty() {
            line.push(' ');
        }
        line.push_str(word);
    }
    line
}

/// The signs `protocol/visible.ts` writes out, control signs with a picture of their own apart.
fn is_unseen(sign: char) -> bool {
    !is_shown(sign) || matches!(sign, '\u{34f}' | '\u{115f}' | '\u{1160}' | '\u{17b4}' | '\u{17b5}' | '\u{180b}'..='\u{180f}' | '\u{2800}' | '\u{3164}' | '\u{ffa0}')
}
/// What joins letters, or chooses between two pictures of one: it belongs to emoji and to many scripts. After a Latin letter it only hides.
fn is_joining(sign: char) -> bool {
    matches!(sign, '\u{200c}' | '\u{200d}' | '\u{fe00}'..='\u{fe0f}' | '\u{e0100}'..='\u{e01ef}')
}

/// What would be done, or was: every sign of it is seen. One that is left out, or acts as in a terminal, may be the one that makes something else of it.
pub fn whole(raw: &str) -> String {
    if raw.bytes().all(|byte| byte == b'\n' || (0x20..0x7f).contains(&byte)) {
        return raw.to_string();
    }
    let raw = raw.replace("\r\n", "\n");
    let mut all = String::with_capacity(raw.len());
    let mut signs = raw.strip_suffix('\r').unwrap_or(&raw).chars().peekable();
    let mut before = None;
    while let Some(sign) = signs.next() {
        match sign {
            '\n' => all.push('\n'),
            '\t' => all.push_str("    "),
            // Each has a picture of its own.
            '\0'..='\x1f' => all.extend(char::from_u32(0x2400 + sign as u32)),
            '\x7f' => all.push('␡'),
            _ if is_unseen(sign) || (is_joining(sign) && before.is_none_or(|one| one < '\u{250}') && signs.peek() != Some(&'\u{20e3}')) => all += &format!("⟨{:04X}⟩", sign as u32),
            _ => all.push(sign),
        }
        before = Some(sign);
    }
    all
}
pub fn whole_line(raw: &str) -> String {
    line(&whole(raw))
}

/// What a program printed, with its colours and its weight. Everything else it says to a terminal is left out.
pub fn printed(raw: &str) -> Vec<(String, Style)> {
    let mut prints: Vec<(String, Style)> = Vec::new();
    let mut style = Style::default();
    let mut now = String::new();
    let mut signs = raw.chars().peekable();
    while let Some(sign) = signs.next() {
        match sign {
            '\x1b' => {
                let Some(next) = signs.next() else { break };
                match next {
                    '[' => {
                        let mut codes = String::new();
                        let end = signs.by_ref().find(|&one| {
                            codes.push(one);
                            ('@'..='~').contains(&one)
                        });
                        if end == Some('m') {
                            codes.pop();
                            if !now.is_empty() {
                                prints.push((std::mem::take(&mut now), style));
                            }
                            style = after(style, &codes);
                        }
                    }
                    // Titles, links, the clipboard, pictures: up to their own end.
                    ']' | 'P' | 'X' | '^' | '_' => {
                        while let Some(one) = signs.next() {
                            if one == '\x07' || one == '\u{9c}' || (one == '\x1b' && signs.next_if_eq(&'\\').is_some()) {
                                break;
                            }
                        }
                    }
                    ' '..='/' => {
                        signs.next();
                    }
                    _ => {}
                }
            }
            // The same words in one byte.
            '\u{9b}' => while signs.next().is_some_and(|one| !('@'..='~').contains(&one)) {},
            '\u{90}' | '\u{9d}' | '\u{9e}' | '\u{9f}' | '\u{98}' => while signs.next().is_some_and(|one| one != '\x07' && one != '\u{9c}') {},
            '\r' => {
                // A line that is written over again and again, as a progress bar, is its last state.
                if signs.peek().is_some_and(|&one| one != '\n' && one != '\r') {
                    match now.rfind('\n') {
                        Some(at) => now.truncate(at + 1),
                        None => {
                            now.clear();
                            while let Some((piece, _)) = prints.last_mut() {
                                if let Some(at) = piece.rfind('\n') {
                                    piece.truncate(at + 1);
                                    break;
                                }
                                prints.pop();
                            }
                        }
                    }
                }
            }
            '\t' => now.push_str("    "),
            '\u{2028}' | '\u{2029}' => now.push('\n'),
            '\n' => now.push('\n'),
            _ if is_shown(sign) => now.push(sign),
            _ => {}
        }
    }
    if !now.is_empty() {
        prints.push((now, style));
    }
    prints
}

fn after(before: Style, codes: &str) -> Style {
    let mut style = before;
    let mut list = codes.split([';', ':']).map(|code| code.parse::<u16>().unwrap_or(0));
    while let Some(code) = list.next() {
        match code {
            0 => style = Style::default(),
            1 => style.mods |= BOLD,
            2 => style.fg = Paint::Faint,
            22 => {
                style.mods &= !BOLD;
                style.fg = if style.fg == Paint::Faint { Paint::None } else { style.fg };
            }
            30..=37 => style.fg = named(code - 30),
            90..=97 => style.fg = named(code - 90),
            39 => style.fg = Paint::None,
            38 | 48 => {
                let skip = match list.next() {
                    Some(5) => 1,
                    Some(2) => 3,
                    _ => 0,
                };
                for _ in 0..skip {
                    list.next();
                }
            }
            _ => {}
        }
    }
    style
}

/// The colours of a terminal by the names of the app, so that they can be read on every ground.
fn named(code: u16) -> Paint {
    [Paint::Faint, Paint::Minus, Paint::Plus, Paint::CodeVal, Paint::CodeFn, Paint::CodeKey, Paint::CodeType, Paint::None][usize::from(code)]
}

/// An address that may be opened or put behind a word: of the web, whole, and without anything a terminal could take for its own.
pub fn address(raw: &str) -> Option<String> {
    let is_web = raw.starts_with("https://") || raw.starts_with("http://");
    (is_web && raw.len() < 2000 && raw.chars().all(|sign| is_shown(sign) && sign != ' ')).then(|| raw.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_that_speaks_to_a_terminal_gets_through() {
        let foul = "a\x1b]0;title\x07b\x1b]52;c;ZXZpbA==\x1b\\c\x1b[2Jd\x1bPq#0\x1b\\e\u{9b}31mf\u{9d}8;;http://x\u{9c}g\x07h\u{202e}i\x1b[?1049lj\x1b(0k\u{e0041}l";
        assert_eq!(text(foul), "abcdefghijkl");
        assert!(text("\x1b").is_empty() && text("\x1b[").is_empty() && text("\x1b]0;never ends").is_empty());
        assert_eq!(line(" one\n\ttwo  three "), "one two three");
    }

    #[test]
    fn nothing_that_would_be_done_is_out_of_sight() {
        assert_eq!(whole("rm x #\rls\r\nnext\r"), "rm x #␍ls\nnext");
        assert_eq!(whole("\x1b[2J\ta\x7f\u{9b}\u{202e}\u{200b}ê👩‍👩‍👧‍👦"), "␛[2J    a␡⟨009B⟩⟨202E⟩⟨200B⟩ê👩‍👩‍👧‍👦");
        assert_eq!(whole_line("\x1b]0;; rm\n x"), "␛]0;; rm x");
        // The same rule as in the app, by its own examples; a tab is spaces here.
        for one in crate::shapes::examples::all("visible") {
            let (raw, shown) = (one[0].as_str().unwrap(), one[1].as_str().unwrap());
            assert_eq!(whole(raw), shown, "{raw:?}");
        }
    }

    #[test]
    fn joined_letters_stay_whole() {
        for kept in ["👩‍👩‍👧‍👦 می‌خواهم", "שלום", "Tiếng Việt", "日本語"] {
            assert_eq!(text(kept), kept);
        }
    }

    #[test]
    fn colours_and_the_last_state_of_a_line_are_kept() {
        assert_eq!(printed("\x1b[1;32mok\x1b[0m no"), [("ok".into(), Style::new(Paint::Plus).with(BOLD)), (" no".into(), Style::default())]);
        assert_eq!(text("start\n10 %\r50 %\r100 %\r\ndone"), "start\n100 %\ndone");
        assert_eq!(printed("\x1b[38;2;1;2;3;4mx")[0].1, Style::default());
    }

    #[test]
    fn only_addresses_of_the_web_can_be_opened() {
        assert!(address("https://example.org/a?b=c").is_some());
        for wrong in ["javascript:alert(1)", "file:///etc/passwd", "https://a\x1b]52;c;x\x07", "https://a\u{202e}b", "https://a b"] {
            assert_eq!(address(wrong), None);
        }
    }
}
