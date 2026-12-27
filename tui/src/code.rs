//! Code in the four colours of the app: words of the language, values, names that are called, and types. Read letter by letter, one line after the other, which is
//! fast enough to be done while drawing; it does not know the grammar, so a rare construct may have a plain colour.

use crate::{look::{FAINT, INK, MINUS, PLUS, Paint, Style}, text::{Span, span}};

const KEY: Style = Style::new(Paint::CodeKey);
const VAL: Style = Style::new(Paint::CodeVal);
const FN: Style = Style::new(Paint::CodeFn);
const TYPE: Style = Style::new(Paint::CodeType);

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Usual,
    /// Names before ":" or "=" are what it is about.
    Pairs,
    Shell,
    Tags,
    Diff,
    Plain,
}

struct Language {
    names: &'static str,
    kind: Kind,
    comments: &'static [&'static str],
    block: Option<(&'static str, &'static str)>,
    quotes: &'static str,
    words: &'static str,
}

const C_LIKE: &str = "if else for while do switch case default break continue return struct enum union typedef static const extern sizeof void int char float double long short unsigned signed bool auto volatile inline goto";
const LANGUAGES: &[Language] = &[
    Language { names: "ts tsx js jsx mjs cjs mts cts typescript javascript", kind: Kind::Usual, comments: &["//"], block: Some(("/*", "*/")), quotes: "\"'`", words: "abstract as async await break case catch class const continue debugger declare default delete do else enum export extends false finally for from function get if implements import in instanceof interface is keyof let namespace new null of private protected public readonly return satisfies set static super switch this throw true try type typeof undefined var void while yield" },
    Language { names: "rs rust", kind: Kind::Usual, comments: &["//"], block: Some(("/*", "*/")), quotes: "\"", words: "as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while" },
    Language { names: "py python pyi", kind: Kind::Usual, comments: &["#"], block: None, quotes: "\"'", words: "and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return self True try while with yield match case" },
    Language { names: "go golang", kind: Kind::Usual, comments: &["//"], block: Some(("/*", "*/")), quotes: "\"'`", words: "break case chan const continue default defer else fallthrough false for func go goto if import interface map nil package range return select struct switch true type var" },
    Language { names: "c h cc cpp hpp cxx m mm", kind: Kind::Usual, comments: &["//"], block: Some(("/*", "*/")), quotes: "\"'", words: C_LIKE },
    Language { names: "java kt kotlin cs csharp swift scala dart groovy", kind: Kind::Usual, comments: &["//"], block: Some(("/*", "*/")), quotes: "\"'", words: "abstract as async await break case catch class companion const continue data default defer do else enum extends extension false final finally for fun func get guard if implements import in init inline interface internal is let new nil null object open override package private protected protocol public return sealed self set static struct super switch this throw throws true try typealias using val var void when where while" },
    Language { names: "rb ruby", kind: Kind::Usual, comments: &["#"], block: None, quotes: "\"'", words: "alias and begin break case class def do else elsif end ensure false for if in module next nil not or redo rescue return self super then true unless until when while yield" },
    Language { names: "php", kind: Kind::Usual, comments: &["//", "#"], block: Some(("/*", "*/")), quotes: "\"'", words: "abstract as break case catch class const continue default do echo else elseif extends false final fn for foreach function if implements interface match namespace new null private protected public return static switch this throw trait true try use var while" },
    Language { names: "lua", kind: Kind::Usual, comments: &["--"], block: None, quotes: "\"'", words: "and break do else elseif end false for function if in local nil not or repeat return then true until while" },
    Language { names: "sql", kind: Kind::Usual, comments: &["--"], block: Some(("/*", "*/")), quotes: "'\"", words: "select from where and or not null insert into values update set delete create table index view drop alter add primary key foreign references join left right inner outer on as group by order having limit offset distinct union all case when then else end begin commit rollback with if exists default unique SELECT FROM WHERE AND OR NOT NULL INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE INDEX VIEW DROP ALTER ADD PRIMARY KEY FOREIGN REFERENCES JOIN LEFT RIGHT INNER OUTER ON AS GROUP BY ORDER HAVING LIMIT OFFSET DISTINCT UNION ALL CASE WHEN THEN ELSE END BEGIN COMMIT ROLLBACK WITH IF EXISTS DEFAULT UNIQUE" },
    Language { names: "sh bash zsh shell console fish shellscript dockerfile makefile", kind: Kind::Shell, comments: &["#"], block: None, quotes: "\"'`", words: "if then else elif fi for in do done while until case esac function return export local set unset exit cd echo source FROM RUN COPY ENV CMD ENTRYPOINT WORKDIR ARG" },
    Language { names: "json jsonc json5", kind: Kind::Pairs, comments: &["//"], block: Some(("/*", "*/")), quotes: "\"'", words: "true false null" },
    Language { names: "yaml yml toml ini env properties conf", kind: Kind::Pairs, comments: &["#", ";"], block: None, quotes: "\"'", words: "true false null yes no on off" },
    Language { names: "css scss less", kind: Kind::Pairs, comments: &["//"], block: Some(("/*", "*/")), quotes: "\"'", words: "important" },
    Language { names: "html xml svg vue svelte astro", kind: Kind::Tags, comments: &[], block: Some(("<!--", "-->")), quotes: "\"'", words: "" },
    Language { names: "diff patch", kind: Kind::Diff, comments: &[], block: None, quotes: "", words: "" },
];
const PLAIN: Language = Language { names: "", kind: Kind::Plain, comments: &[], block: None, quotes: "", words: "" };

/// The language by its name behind a fence, or by the end of a file's name.
fn language(name: &str) -> &'static Language {
    let name = name.rsplit(['/', '.']).next().unwrap_or(name).split([' ', '{', ',', ':']).next().unwrap_or_default().to_lowercase();
    LANGUAGES.iter().find(|one| !name.is_empty() && one.names.split(' ').any(|one| one == name)).unwrap_or(&PLAIN)
}

/// Lines of code, each with its colours. `name`: a language or a file.
pub fn colour(text: &str, name: &str) -> Vec<Vec<Span>> {
    let language = language(name);
    let mut is_in_block = false;
    text.lines().map(|line| {
        let line = line.replace('\t', "    ");
        match language.kind {
            Kind::Plain => vec![span(line, INK)],
            Kind::Diff => {
                let style = match line.as_bytes().first() { Some(b'+') => PLUS, Some(b'-') => MINUS, Some(b'@') => FAINT, _ => INK };
                vec![span(line, style)]
            }
            _ => read(&line, language, &mut is_in_block),
        }
    }).collect()
}

fn read(line: &str, language: &Language, is_in_block: &mut bool) -> Vec<Span> {
    let mut spans: Vec<Span> = Vec::new();
    let mut add = |text: &str, style: Style| match spans.last_mut() {
        Some(last) if last.style == style => last.text.push_str(text),
        _ if text.is_empty() => {}
        _ => spans.push(span(text, style)),
    };
    let mut rest = line;
    // Whether what comes is the first word of a command, or the name of a pair.
    let mut is_first = true;
    let mut is_in_tag = false;
    while !rest.is_empty() {
        if let Some((begin, end)) = language.block && (*is_in_block || rest.starts_with(begin)) {
            let skip = if *is_in_block { 0 } else { begin.len() };
            let stop = rest[skip..].find(end).map(|at| skip + at + end.len());
            *is_in_block = stop.is_none();
            let (comment, after) = rest.split_at(stop.unwrap_or(rest.len()));
            add(comment, FAINT);
            rest = after;
            continue;
        }
        let sign = rest.chars().next().unwrap();
        let is_apart = line.len() == rest.len() || line[..line.len() - rest.len()].ends_with([' ', ';', '{', '}', ')', ',']);
        if language.comments.iter().any(|one| rest.starts_with(one) && (one.len() > 1 || is_apart)) {
            add(rest, FAINT);
            break;
        }
        if language.quotes.contains(sign) && !(sign == '\'' && language.kind == Kind::Usual && rest.len() < 2) {
            let mut is_escaped = false;
            let end = rest.char_indices().skip(1).find(|(_, one)| {
                let ends = *one == sign && !is_escaped;
                is_escaped = *one == '\\' && !is_escaped;
                ends
            });
            let (text, after) = rest.split_at(end.map_or(rest.len(), |(at, one)| at + one.len_utf8()));
            let is_name = language.kind == Kind::Pairs && after.trim_start().starts_with(':');
            add(text, if is_name { FN } else { VAL });
            (rest, is_first) = (after, false);
            continue;
        }
        if sign.is_ascii_digit() {
            let end = rest.find(|one: char| !one.is_ascii_alphanumeric() && one != '.' && one != '_').unwrap_or(rest.len());
            add(&rest[..end], VAL);
            (rest, is_first) = (&rest[end..], false);
            continue;
        }
        let is_letter = |one: char| one.is_alphanumeric() || one == '_' || (one == '$' && language.kind != Kind::Shell) || (one == '-' && language.kind != Kind::Usual);
        if is_letter(sign) || (sign == '$' && language.kind == Kind::Shell) {
            let end = rest.char_indices().skip(1).find(|(_, one)| !is_letter(*one)).map_or(rest.len(), |(at, _)| at);
            let (word, after) = rest.split_at(end);
            let next = after.trim_start();
            let is_key = language.words.split(' ').any(|one| one == word);
            let style = match language.kind {
                Kind::Shell if sign == '$' => VAL,
                Kind::Shell if sign == '-' => TYPE,
                Kind::Tags if is_in_tag => if next.starts_with('=') { FN } else { KEY },
                Kind::Tags => INK,
                _ if is_key => KEY,
                Kind::Shell if is_first && !after.starts_with('=') => FN,
                Kind::Pairs if is_first && next.starts_with([':', '=']) => FN,
                Kind::Usual if after.starts_with('(') || after.starts_with("!(") => FN,
                Kind::Usual if sign.is_uppercase() && word.chars().any(char::is_lowercase) => TYPE,
                _ => INK,
            };
            add(word, style);
            rest = after;
            if !(is_key && language.kind == Kind::Shell) {
                is_first = false;
            }
            continue;
        }
        if language.kind == Kind::Tags {
            is_in_tag = sign == '<' || (is_in_tag && sign != '>');
        }
        if "|&;({".contains(sign) {
            is_first = true;
        }
        let (one, after) = rest.split_at(sign.len_utf8());
        add(one, INK);
        rest = after;
    }
    spans
}

#[cfg(test)]
mod tests {
    use super::*;

    fn of(text: &str, name: &str, style: Style) -> Vec<String> {
        colour(text, name).into_iter().flatten().filter(|span| span.style == style).map(|span| span.text.trim().to_string()).collect()
    }

    #[test]
    fn words_values_calls_and_types_are_told_apart() {
        let code = "const list: Array = await load('a \\' b', 12); // done\n/* over\n two */ return x;";
        assert_eq!(of(code, "web/list.tsx", KEY), ["const", "await", "return"]);
        assert_eq!(of(code, "ts", VAL), ["'a \\' b'", "12"]);
        assert_eq!(of(code, "ts", FN), ["load"]);
        assert_eq!(of(code, "ts", TYPE), ["Array"]);
        assert_eq!(of(code, "ts", FAINT), ["// done", "/* over", "two */"]);
        assert_eq!(of("npm run build -- --hz 120 && cd $HOME # x", "bash", FN), ["npm"]);
        assert_eq!(of("{\"a\": \"b\", \"c\": true}", "json", FN), ["\"a\"", "\"c\""]);
        assert_eq!(of("<a href=\"x\">text</a>", "html", KEY), ["a", "a"]);
    }

    #[test]
    fn every_letter_stays_whatever_the_code() {
        for text in ["'", "\"open", "a'b", "/*", "日本 = 'é'", "$", "<<<", "\\"] {
            for name in ["ts", "rs", "py", "sh", "json", "html", "css", "sql", "", "diff"] {
                assert_eq!(colour(text, name).concat().iter().map(|span| span.text.as_str()).collect::<String>(), text, "{name}");
            }
        }
    }
}
