//! What a terminal sends: keys, the mouse, pasted text and its answers to what was asked.

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Code {
    Char(char), Enter, Tab, Esc, Backspace, Delete, Up, Down, Left, Right, Home, End, PageUp, PageDown, F(u8),
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Key {
    pub code: Code,
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
}
impl Key {
    pub const fn plain(code: Code) -> Self {
        Self { code, ctrl: false, alt: false, shift: false }
    }
    pub fn is(&self, code: Code) -> bool {
        *self == Self::plain(code)
    }
    pub fn is_ctrl(&self, sign: char) -> bool {
        self.ctrl && !self.alt && self.code == Code::Char(sign)
    }
    /// A letter that is written, and no command.
    pub fn typed(&self) -> Option<char> {
        match self.code {
            Code::Char(sign) if !self.ctrl && !self.alt => Some(sign),
            _ => None,
        }
    }
    /// The letter as a command outside a field. While Vietnamese is typed, "w" comes as "ư" and the second "d" as "đ": it is the key that counts.
    pub fn command(&self) -> Option<char> {
        self.typed().map(|sign| match sign {
            'ư' => 'w',
            'đ' => 'd',
            'â' | 'ă' => 'a',
            'ê' => 'e',
            'ô' | 'ơ' => 'o',
            other => other,
        })
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Hand {
    Press, Drag, Release, Up, Down, Right,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub enum Input {
    Key(Key),
    Paste(String),
    Mouse { hand: Hand, x: u16, y: u16 },
    Focus(bool),
    /// The ground of the terminal is a light one.
    Day(bool),
    /// It can draw pictures by Kitty's way.
    Kitty,
    /// By Sixel.
    Sixel,
    /// How many dots a cell has: wide and high.
    CellSize(u16, u16),
}

#[derive(Default)]
pub struct Keys {
    held: Vec<u8>,
    paste: Option<Vec<u8>>,
}

const PASTE_END: &[u8] = b"\x1b[201~";
/// Nothing a terminal says is longer. What is, was not meant for us.
const LONGEST: usize = 4096;

impl Keys {
    /// Something has begun and may go on: an Esc by itself, or the first half of an arrow.
    pub fn waits(&self) -> bool {
        !self.held.is_empty() && self.paste.is_none()
    }

    /// Nothing came for a moment: what is held was all.
    pub fn over(&mut self) -> Vec<Input> {
        let held = std::mem::take(&mut self.held);
        match held.as_slice() {
            [] => vec![],
            [0x1b, 0x1b, ..] => vec![esc(), esc()],
            [0x1b] => vec![esc()],
            [0x1b, b'[' | b'O'] => vec![Input::Key(Key { alt: true, ..Key::plain(Code::Char(char::from(held[1]))) })],
            // Half of an answer: nobody pressed that.
            _ => vec![],
        }
    }

    pub fn feed(&mut self, bytes: &[u8]) -> Vec<Input> {
        let mut inputs = Vec::new();
        // A terminal that does not mark what is pasted sends it at once, with the ends of its lines; no hand is so fast.
        if self.held.is_empty() && self.paste.is_none() && is_pasted(bytes) {
            return vec![Input::Paste(text_of(bytes))];
        }
        self.held.extend_from_slice(bytes);
        loop {
            if let Some(paste) = &mut self.paste {
                paste.append(&mut self.held);
                let from = paste.len().saturating_sub(bytes.len() + PASTE_END.len());
                let Some(at) = find(&paste[from..], PASTE_END) else { break };
                let mut all = self.paste.take().unwrap();
                self.held = all.split_off(from + at)[PASTE_END.len()..].to_vec();
                inputs.push(Input::Paste(text_of(&all)));
                continue;
            }
            if self.held.is_empty() {
                break;
            }
            match read(&self.held) {
                Read::More if self.held.len() < LONGEST => break,
                Read::More => self.held.clear(),
                Read::Paste(length) => {
                    self.held.drain(..length);
                    self.paste = Some(Vec::new());
                }
                Read::Took(length, input) => {
                    self.held.drain(..length);
                    inputs.extend(input);
                }
            }
        }
        inputs
    }
}

fn is_pasted(bytes: &[u8]) -> bool {
    let ends = bytes.iter().filter(|&&byte| byte == b'\r' || byte == b'\n').count();
    let inner = bytes.len() > 1 && bytes[..bytes.len() - 1].iter().any(|&byte| byte == b'\r' || byte == b'\n');
    bytes.len() > 8 && inner && (ends > 1 || bytes.len() > 24) && !bytes.contains(&0x1b) && !bytes.iter().all(|&byte| byte == b'\r' || byte == b'\n')
}
fn text_of(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).replace("\r\n", "\n").replace('\r', "\n")
}
fn find(all: &[u8], part: &[u8]) -> Option<usize> {
    all.windows(part.len()).position(|one| one == part)
}
const fn esc() -> Input {
    Input::Key(Key::plain(Code::Esc))
}

enum Read {
    More,
    Paste(usize),
    Took(usize, Option<Input>),
}

fn read(held: &[u8]) -> Read {
    let key = |code| Some(Input::Key(Key::plain(code)));
    let ctrl = |sign| Some(Input::Key(Key { ctrl: true, ..Key::plain(Code::Char(sign)) }));
    match held[0] {
        0x1b => read_escape(held),
        b'\r' => Read::Took(1, key(Code::Enter)),
        // Ctrl+J, which every terminal sends as it is.
        b'\n' => Read::Took(1, ctrl('j')),
        b'\t' => Read::Took(1, key(Code::Tab)),
        0x7f | 0x08 => Read::Took(1, key(Code::Backspace)),
        0 => Read::Took(1, ctrl(' ')),
        byte @ 1..=0x1a => Read::Took(1, ctrl(char::from(byte + 0x60))),
        byte @ 0x1c..=0x1f => Read::Took(1, ctrl(char::from(byte + 0x40))),
        first => {
            let length = match first {
                0..=0x7f => 1,
                0xc2..=0xdf => 2,
                0xe0..=0xef => 3,
                0xf0..=0xf4 => 4,
                _ => return Read::Took(1, None),
            };
            if held.len() < length {
                return Read::More;
            }
            let sign = std::str::from_utf8(&held[..length]).ok().and_then(|text| text.chars().next());
            Read::Took(if sign.is_some() { length } else { 1 }, sign.and_then(|sign| key(Code::Char(sign))))
        }
    }
}

fn read_escape(held: &[u8]) -> Read {
    match held.get(1) {
        None => Read::More,
        Some(b'[') => read_csi(held),
        Some(b'O') => match held.get(2) {
            None => Read::More,
            Some(&end) => Read::Took(3, letter(end, 1)),
        },
        Some(b']' | b'P' | b'_') => read_text(held),
        Some(0x1b) => match held.get(2) {
            None => Read::More,
            // Alt and an arrow, as some terminals say it.
            Some(b'[' | b'O') => match read_escape(&held[1..]) {
                Read::Took(length, Some(Input::Key(key))) => Read::Took(length + 1, Some(Input::Key(Key { alt: true, ..key }))),
                Read::Took(length, other) => Read::Took(length + 1, other),
                other => other,
            },
            Some(_) => Read::Took(1, Some(esc())),
        },
        Some(_) => match read(&held[1..]) {
            Read::Took(length, Some(Input::Key(key))) => Read::Took(length + 1, Some(Input::Key(Key { alt: true, ..key }))),
            Read::Took(length, other) => Read::Took(length + 1, other),
            other => other,
        },
    }
}

/// `mods` as terminals count them: one more than shift 1, alt 2, ctrl 4, command 8.
fn with(code: Code, mods: u32) -> Option<Input> {
    let bits = mods.saturating_sub(1);
    Some(Input::Key(Key { code, shift: bits & 1 != 0, alt: bits & 2 != 0, ctrl: bits & (4 | 8) != 0 }))
}
fn letter(end: u8, mods: u32) -> Option<Input> {
    let code = match end {
        b'A' => Code::Up,
        b'B' => Code::Down,
        b'C' => Code::Right,
        b'D' => Code::Left,
        b'H' => Code::Home,
        b'F' => Code::End,
        b'P'..=b'S' => Code::F(end - b'P' + 1),
        b'M' => Code::Enter,
        _ => return None,
    };
    with(code, mods)
}

fn read_csi(held: &[u8]) -> Read {
    let Some(at) = held[2..].iter().position(|byte| (0x40..=0x7e).contains(byte)) else { return Read::More };
    let length = at + 3;
    let (body, end) = (std::str::from_utf8(&held[2..length - 1]).unwrap_or(""), held[length - 1]);
    let part = |index: usize| body.trim_start_matches(['?', '<', '>']).split(';').nth(index).and_then(|one| one.split(':').next()?.parse::<u32>().ok());
    let mods = part(1).unwrap_or(1);
    let input = match (body.as_bytes().first(), end) {
        (Some(b'<'), b'M' | b'm') => return Read::Took(length, mouse(part(0).unwrap_or(0), part(1).unwrap_or(1), part(2).unwrap_or(1), end == b'm')),
        (Some(b'?'), b'n') if part(0) == Some(997) => Some(Input::Day(part(1) == Some(2))),
        (Some(b'?'), b'c') => body.split(';').skip(1).any(|one| one == "4").then_some(Input::Sixel),
        (Some(b'?' | b'>'), _) => None,
        (None, b'I') => Some(Input::Focus(true)),
        (None, b'O') => Some(Input::Focus(false)),
        (None, b'Z') => with(Code::Tab, 2),
        (_, b't') if part(0) == Some(6) => Some(Input::CellSize(part(2).unwrap_or(0) as u16, part(1).unwrap_or(0) as u16)),
        (_, b'u') => match part(0).unwrap_or(0) {
            13 | 57414 => with(Code::Enter, mods),
            9 => with(Code::Tab, mods),
            27 => with(Code::Esc, mods),
            127 | 8 => with(Code::Backspace, mods),
            // The keys beside the digits, while they are no digits.
            57417 => with(Code::Left, mods),
            57418 => with(Code::Right, mods),
            57419 => with(Code::Up, mods),
            57420 => with(Code::Down, mods),
            57421 => with(Code::PageUp, mods),
            57422 => with(Code::PageDown, mods),
            57423 => with(Code::Home, mods),
            57424 => with(Code::End, mods),
            57426 => with(Code::Delete, mods),
            // Every other key without a letter.
            0xe000..=0xf8ff => None,
            sign => {
                // Ctrl+K is the key, whichever letter stands on it: in Cyrillic or Hebrew the third number says where it lies.
                let place = body.split(';').next().and_then(|one| one.split(':').nth(2)?.parse().ok()).filter(|_| sign > 0x7f && mods > 2);
                char::from_u32(place.unwrap_or(sign)).filter(|sign| !sign.is_control()).and_then(|sign| with(Code::Char(sign), mods))
            }
        },
        (_, b'~') => match part(0).unwrap_or(0) {
            200 => return Read::Paste(length),
            27 => match part(2).unwrap_or(0) {
                13 => with(Code::Enter, mods),
                9 => with(Code::Tab, mods),
                sign => char::from_u32(sign).filter(|sign| !sign.is_control()).and_then(|sign| with(Code::Char(sign), mods)),
            },
            1 | 7 => with(Code::Home, mods),
            4 | 8 => with(Code::End, mods),
            3 => with(Code::Delete, mods),
            5 => with(Code::PageUp, mods),
            6 => with(Code::PageDown, mods),
            number @ 11..=15 => with(Code::F(number as u8 - 10), mods),
            number @ 17..=21 => with(Code::F(number as u8 - 11), mods),
            number @ 23..=24 => with(Code::F(number as u8 - 12), mods),
            _ => None,
        },
        _ => letter(end, mods),
    };
    Read::Took(length, input)
}

fn mouse(button: u32, x: u32, y: u32, is_up: bool) -> Option<Input> {
    let hand = match (button & 64 != 0, button & 32 != 0, button & 3) {
        (true, _, 0) => Hand::Up,
        (true, _, 1) => Hand::Down,
        (true, ..) => return None,
        (_, true, 0) => Hand::Drag,
        (_, true, _) => return None,
        (_, _, 0) => if is_up { Hand::Release } else { Hand::Press },
        (_, _, 2) if !is_up => Hand::Right,
        _ => return None,
    };
    let place = |one: u32| one.saturating_sub(1).min(9999) as u16;
    Some(Input::Mouse { hand, x: place(x), y: place(y) })
}

/// An answer of the terminal, up to its end: the ground's colour, or whether it can draw.
fn read_text(held: &[u8]) -> Read {
    let bell = held.iter().position(|&byte| byte == 7).map(|at| (at, at + 1));
    let slash = find(&held[1..], b"\x1b\\").map(|at| (at + 1, at + 3));
    let Some((end, length)) = bell.into_iter().chain(slash).min() else { return Read::More };
    let body = String::from_utf8_lossy(&held[2..end]);
    let input = match held[1] {
        b']' => body.strip_prefix("11;rgb:").and_then(|colour| {
            let part: Vec<f64> = colour.split('/').filter_map(|one| Some(f64::from(u32::from_str_radix(one, 16).ok()?) / f64::from(16_u32.pow(one.len() as u32) - 1))).collect();
            (part.len() == 3).then(|| Input::Day(0.2126 * part[0] + 0.7152 * part[1] + 0.0722 * part[2] > 0.5))
        }),
        b'_' => (body.starts_with("Gi=31") && body.ends_with(";OK")).then_some(Input::Kitty),
        _ => None,
    };
    Read::Took(length, input)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn all(bytes: &[u8]) -> Vec<Input> {
        let mut keys = Keys::default();
        let mut inputs = keys.feed(bytes);
        inputs.extend(keys.over());
        inputs
    }
    fn key(code: Code, mods: &str) -> Input {
        Input::Key(Key { code, ctrl: mods.contains('c'), alt: mods.contains('a'), shift: mods.contains('s') })
    }

    #[test]
    fn keys_come_as_they_were_pressed() {
        let cases: [(&[u8], Input); 18] = [
            (b"a", key(Code::Char('a'), "")), (b"\r", key(Code::Enter, "")), (b"\n", key(Code::Char('j'), "c")), (b"\x0b", key(Code::Char('k'), "c")), (b"\x1b", key(Code::Esc, "")), (b"\x1b\r", key(Code::Enter, "a")),
            (b"\x1b[13;2u", key(Code::Enter, "s")), (b"\x1b[13;5u", key(Code::Enter, "c")), (b"\x1b[27;5;13~", key(Code::Enter, "c")), (b"\x1b[107;9u", key(Code::Char('k'), "c")), (b"\x1b[27u", key(Code::Esc, "")),
            (b"\x1b[A", key(Code::Up, "")), (b"\x1bOA", key(Code::Up, "")), (b"\x1b[1;3A", key(Code::Up, "a")), (b"\x1b\x1b[A", key(Code::Up, "a")), (b"\x1b[Z", key(Code::Tab, "s")), (b"\x1bb", key(Code::Char('b'), "a")),
            ("\u{1ec7}".as_bytes(), key(Code::Char('ệ'), "")),
        ];
        for (bytes, wanted) in cases {
            assert_eq!(all(bytes), [wanted], "{bytes:?}");
        }
    }

    #[test]
    fn a_key_with_another_letter_on_it_is_the_same_key() {
        // Ctrl+K on a Russian and on a Hebrew keyboard, and one whose terminal does not say where it lies.
        assert_eq!([all(b"\x1b[1083::107;5u"), all(b"\x1b[1500::107;5u"), all(b"\x1b[1083;5u")], [[key(Code::Char('k'), "c")], [key(Code::Char('k'), "c")], [key(Code::Char('л'), "c")]]);
        // What is written stays what it is.
        assert_eq!(all(b"\x1b[1083::107;1u"), [key(Code::Char('л'), "")]);
        // The keys beside the digits write nothing.
        assert_eq!(all(b"\x1b[57419u\x1b[57427u\x1b[57424;2u"), [key(Code::Up, ""), key(Code::End, "s")]);
    }

    #[test]
    fn what_arrives_in_pieces_is_put_together() {
        let mut keys = Keys::default();
        for byte in b"\x1b[1;5" {
            assert!(keys.feed(&[*byte]).is_empty() && keys.waits());
        }
        assert_eq!(keys.feed(b"C"), [key(Code::Right, "c")]);
        assert!(keys.feed(&"ế".as_bytes()[..2]).is_empty());
        assert_eq!(keys.feed(&"ế".as_bytes()[2..]), [key(Code::Char('ế'), "")]);
    }

    #[test]
    fn telex_takes_a_letter_back_and_writes_another() {
        assert_eq!(all("a\x7fâ".as_bytes()), [key(Code::Char('a'), ""), key(Code::Backspace, ""), key(Code::Char('â'), "")]);
        assert_eq!(Key::plain(Code::Char('đ')).command(), Some('d'));
    }

    #[test]
    fn pasted_text_is_never_taken_for_keys() {
        assert_eq!(all(b"\x1b[200~rm -rf /\r\x1b[A\x03\x1b[201~x"), [Input::Paste("rm -rf /\n\x1b[A\x03".into()), key(Code::Char('x'), "")]);
        let mut keys = Keys::default();
        for piece in [&b"\x1b[200~one\r"[..], b"two\x1b[20", b"1~"] {
            let came = keys.feed(piece);
            assert!(!keys.waits());
            if !came.is_empty() {
                assert_eq!(came, [Input::Paste("one\ntwo".into())]);
            }
        }
        // Without marks, as an old terminal does it.
        assert_eq!(all(b"first line\rsecond line\r"), [Input::Paste("first line\nsecond line\n".into())]);
        assert_eq!(all(b"ok\r").len(), 3);
    }

    #[test]
    fn a_terminal_answers_and_nobody_typed_that() {
        assert_eq!(all(b"\x1b]11;rgb:ffff/ffff/f0f0\x07"), [Input::Day(true)]);
        assert_eq!(all(b"\x1b]11;rgb:1e/1e/1e\x1b\\"), [Input::Day(false)]);
        assert_eq!(all(b"\x1b_Gi=31;OK\x1b\\\x1b[?62;4;22c\x1b[6;34;16t"), [Input::Kitty, Input::Sixel, Input::CellSize(16, 34)]);
        assert_eq!(all(b"\x1b[?997;2n\x1b[I\x1b[?1u"), [Input::Day(true), Input::Focus(true)]);
        assert_eq!(all(b"\x1b[<64;10;5M\x1b[<0;1;1M\x1b[<0;1;1m"), [
            Input::Mouse { hand: Hand::Up, x: 9, y: 4 }, Input::Mouse { hand: Hand::Press, x: 0, y: 0 }, Input::Mouse { hand: Hand::Release, x: 0, y: 0 },
        ]);
    }
}
