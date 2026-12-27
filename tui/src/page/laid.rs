//! Keys the person has laid elsewhere in the app. For what `ct` does too they hold here as well, as far as a terminal can send them and nothing else lies on them.
use crate::keys::{Code, Key};
use serde_json::Value as Json;

/// What both do, by the name of its words, and the letter that does it here first with Ctrl.
const EVERYWHERE: [(&str, char); 3] = [("keys.does.find", 'k'), ("chat.new", 'n'), ("keys.does.next", 'g')];
/// The same with a letter alone, on a chat in the list.
const IN_LIST: [(&str, char); 3] = [("keys.does.rename", 'r'), ("keys.does.pin", 'p'), ("keys.does.archive", 'e')];
/// With Ctrl these do something else here, or are other keys of a terminal: Ctrl I is Tab, and Ctrl M is Enter.
const TAKEN: &str = "abcdefhijlmopqrstuvwyz[]";
const TAKEN_IN_LIST: &str = "msghjkqx";

const fn ctrl(letter: char) -> Key {
    Key { code: Code::Char(letter), ctrl: true, alt: false, shift: false }
}
/// As the app writes it: "⌘K", "⌥↑", "F2", "G". Nothing for what no terminal can tell apart.
fn read(written: &str) -> Option<Key> {
    let name = written.trim_start_matches(['⇧', '⌃', '⌥', '⌘']);
    let held = &written[..written.len() - name.len()];
    let mut letters = name.chars();
    let code = match (letters.next()?, letters.as_str()) {
        (letter, "") if letter.is_ascii_alphanumeric() => Code::Char(letter.to_ascii_lowercase()),
        ('F', number) => Code::F(number.parse().ok()?),
        _ => return None,
    };
    (!held.contains('⇧')).then_some(Key { code, ctrl: held.contains(['⌃', '⌘']), alt: held.contains('⌥'), shift: false })
}
fn laid(keys: &Json, does: &str) -> Option<Key> {
    read(keys[does].as_str()?)
}
/// With Ctrl or Alt, or one of F2 to F12: alone a letter is written.
fn everywhere(keys: &Json, does: &str) -> Option<Key> {
    laid(keys, does).filter(|key| match key.code {
        Code::Char(letter) => (key.alt && !key.ctrl) || (key.ctrl && !key.alt && !TAKEN.contains(letter)),
        Code::F(number) => number > 1 && !key.ctrl && !key.alt,
        _ => false,
    })
}
fn in_list(keys: &Json, does: &str) -> Option<Key> {
    laid(keys, does).filter(|key| match key.code {
        Code::Char(letter) => !key.alt && !key.ctrl && !TAKEN_IN_LIST.contains(letter),
        _ => false,
    })
}
/// The key `ct` listens to first in the place of the one that was pressed. Nothing: it has given its work away.
fn meant(pressed: Key, some: &[(&str, char)], first: impl Fn(char) -> Key, now: impl Fn(&str) -> Option<Key>) -> Option<Key> {
    if let Some((_, letter)) = some.iter().find(|(does, _)| now(does) == Some(pressed)) {
        return Some(first(*letter));
    }
    (!some.iter().any(|(does, letter)| pressed == first(*letter) && now(does).is_some())).then_some(pressed)
}
pub fn meant_everywhere(keys: &Json, pressed: Key) -> Option<Key> {
    meant(pressed, &EVERYWHERE, ctrl, |does| everywhere(keys, does))
}
pub fn meant_in_list(keys: &Json, pressed: Key) -> Option<Key> {
    meant(pressed, &IN_LIST, |letter| Key::plain(Code::Char(letter)), |does| in_list(keys, does))
}
/// As the list of keys shows it; `first` where it stands as ever.
pub fn shown(keys: &Json, does: &str, first: &str) -> String {
    match everywhere(keys, does).or_else(|| in_list(keys, does).filter(|_| !first.starts_with('^'))) {
        Some(Key { code: Code::Char(letter), ctrl: true, .. }) => format!("^{}", letter.to_ascii_uppercase()),
        Some(Key { code: Code::Char(letter), alt: true, .. }) => format!("alt {}", letter.to_ascii_uppercase()),
        Some(Key { code: Code::Char(letter), .. }) => letter.to_string(),
        Some(Key { code: Code::F(number), .. }) => format!("F{number}"),
        _ => first.into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn alt(letter: char) -> Key {
        Key { code: Code::Char(letter), ctrl: false, alt: true, shift: false }
    }

    #[test]
    fn a_key_laid_elsewhere_holds_here_and_the_first_one_rests() {
        let keys = json!({ "keys.does.find": "⌥F", "chat.new": "⌘K", "keys.does.next": "F5" });
        assert_eq!(meant_everywhere(&keys, alt('f')), Some(ctrl('k')));
        assert_eq!(meant_everywhere(&keys, ctrl('k')), Some(ctrl('n')), "what has become free does the other thing");
        assert_eq!(meant_everywhere(&keys, ctrl('n')), None);
        assert_eq!(meant_everywhere(&keys, Key::plain(Code::F(5))), Some(ctrl('g')));
        assert_eq!(meant_everywhere(&keys, ctrl('o')), Some(ctrl('o')));
        assert_eq!([shown(&keys, "keys.does.find", "^K"), shown(&keys, "chat.new", "^N"), shown(&keys, "keys.does.next", "^G")], ["alt F", "^K", "F5"]);
    }

    #[test]
    fn what_a_terminal_cannot_send_or_needs_itself_leaves_the_first_key() {
        for written in ["G", "⇧⌘B", "⌘J", "⌘↑", "?", "F1", "⌘", "⌃⌥B", ""] {
            let keys = json!({ "keys.does.find": written });
            assert_eq!(meant_everywhere(&keys, ctrl('k')), Some(ctrl('k')), "{written}");
            assert_eq!(shown(&keys, "keys.does.find", "^K"), "^K", "{written}");
        }
        for keys in [Json::Null, json!({}), json!({ "keys.does.find": 5 })] {
            assert_eq!(meant_everywhere(&keys, ctrl('k')), Some(ctrl('k')));
        }
    }

    #[test]
    fn letters_of_the_list_are_laid_elsewhere_too() {
        let letter = |one: char| Key::plain(Code::Char(one));
        let keys = json!({ "keys.does.pin": "B", "keys.does.archive": "M" });
        assert_eq!([meant_in_list(&keys, letter('b')), meant_in_list(&keys, letter('p')), meant_in_list(&keys, letter('e')), meant_in_list(&keys, letter('m'))], [Some(letter('p')), None, Some(letter('e')), Some(letter('m'))]);
        assert_eq!([shown(&keys, "keys.does.pin", "p"), shown(&keys, "keys.does.archive", "e")], ["b", "e"]);
    }
}
