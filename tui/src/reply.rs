//! A message that answers an earlier one says so in its first line, for the agent: `protocol/reply.ts`, whose examples both of them read.

/// What a message answers: an answer of the agent, or earlier words of the person.
#[derive(Clone, Debug, PartialEq)]
pub struct Reply {
    pub item: String,
    pub is_agents: bool,
    pub begins: String,
    pub ends: Option<String>,
}

const BEGINS: usize = 80;
const ENDS: usize = 60;
const AT_END: &str = "; it stands whole at the end";
const OPENS: &str = "\n\n<earlier_message>\n";

impl Reply {
    /// Named by its first and last words: `text` is all of it.
    pub fn to(item: &str, is_agents: bool, text: &str) -> Reply {
        let line: Vec<char> = text.split_whitespace().collect::<Vec<_>>().join(" ").chars().collect();
        let of = |signs: &[char]| signs.iter().collect::<String>();
        let (item, near) = (item.to_string(), 21);
        if line.len() <= BEGINS + ENDS {
            return Reply { item, is_agents, begins: of(&line), ends: None };
        }
        // Not in the middle of a word, where words have spaces between them.
        let (first, last) = (&line[..BEGINS], &line[line.len() - ENDS..]);
        let upto = first.iter().rposition(|sign| *sign == ' ').filter(|at| BEGINS - at <= near).unwrap_or(BEGINS);
        let from = last.iter().position(|sign| *sign == ' ').filter(|at| *at < near).map_or(0, |at| at + 1);
        Reply { item, is_agents, begins: of(&first[..upto]), ends: Some(of(&last[from..])) }
    }
    /// The message as the agent gets it.
    pub fn with(&self, words: &str) -> String {
        let ends = self.ends.as_ref().map(|ends| format!(" and ends \"{ends}\"")).unwrap_or_default();
        format!("[Replying to {} message that begins \"{}\"{ends} ({})]\n\n{words}", if self.is_agents { "your" } else { "my" }, self.begins, self.item)
    }
    /// How it begins, without the marks of Markdown.
    pub fn line(&self) -> String {
        format!("{}{}", crate::clean::line(&self.begins.replace("**", "").replace('`', "")), if self.ends.is_some() { "…" } else { "" })
    }
}

/// What a message answers, and its own words; none: it is no reply.
pub fn reply_in(text: &str) -> Option<(Reply, &str)> {
    let rest = text.strip_prefix("[Replying to ")?;
    let (is_agents, rest) = rest.strip_prefix("your").map(|rest| (true, rest)).or_else(|| rest.strip_prefix("my").map(|rest| (false, rest)))?;
    let rest = rest.strip_prefix(" message that begins \"")?;
    let (head, words) = rest.split_once('\n').unwrap_or((rest, ""));
    let words = if words.is_empty() { words } else { words.strip_prefix('\n')? };
    let (names, tail) = head.strip_suffix(']')?.rsplit_once("\" (")?;
    let (item, more) = tail.split_once(')')?;
    if !more.is_empty() && !more.starts_with("; ") {
        return None;
    }
    let (begins, ends) = names.split_once("\" and ends \"").map_or((names, None), |(begins, ends)| (begins, Some(ends.to_string())));
    let words = if more == AT_END { words.split_once(OPENS).map_or(words, |(words, _)| words) } else { words };
    Some((Reply { item: item.into(), is_agents, begins: begins.into(), ends }, words))
}
/// Its own words alone.
pub fn words_of(text: &str) -> &str {
    reply_in(text).map_or(text, |(_, words)| words)
}
/// The message with other words, which still answers the same.
pub fn reworded(text: &str, words: &str) -> String {
    reply_in(text).map_or_else(|| words.into(), |(reply, _)| reply.with(words))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_the_page_writes_is_read_here_and_written_the_same() {
        let all: Vec<serde_json::Value> = serde_json::from_str(include_str!("../../protocol/tests/replies.json")).unwrap();
        for one in all {
            let of = |name: &str| one[name].as_str().unwrap();
            let (reply, words) = reply_in(of("message")).unwrap();
            assert_eq!((reply.item.as_str(), words), (of("itemId"), of("words")));
            assert_eq!(reply, Reply::to(of("itemId"), of("who") == "agent", of("text")));
            assert_eq!(reworded(of("message"), "Other"), reply.with("Other"));
            if of("goes") == "alone" {
                assert_eq!(reply.with(words), of("message"));
            }
        }
        for text in ["", "Do it", "[Replying to you] soon", "[Replying to your message that begins \"a"] {
            assert_eq!((reply_in(text), words_of(text)), (None, text));
        }
    }
}
