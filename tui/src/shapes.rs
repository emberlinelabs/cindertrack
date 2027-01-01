//! What the core says, as far as `ct` shows it. The truth stands in `next/protocol/`; `tests/shapes.test.ts` writes examples from there, and the test below reads each.
//! A field that is missing has its empty value and a word nobody knows is `Unknown`: a newer core is never a reason to fall over.

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::value::RawValue;
use std::{borrow::Cow, collections::BTreeMap};

/// A few words of which one stands there.
macro_rules! word {
    ($name:ident { $($one:ident = $text:literal),+ $(,)? }) => {
        #[derive(Clone, Copy, PartialEq, Eq, Debug, Default, Hash, PartialOrd, Ord)]
        pub enum $name { $($one,)+ #[default] Unknown }
        #[allow(dead_code)]
        impl $name {
            pub const ALL: &[Self] = &[$(Self::$one),+];
            pub fn name(self) -> &'static str { match self { $(Self::$one => $text,)+ Self::Unknown => "unknown" } }
        }
        impl<'de> Deserialize<'de> for $name {
            fn deserialize<D: Deserializer<'de>>(from: D) -> Result<Self, D::Error> {
                let text = Option::<Cow<str>>::deserialize(from)?.unwrap_or_default();
                Ok(match &*text { $($text => Self::$one,)+ _ => Self::Unknown })
            }
        }
        impl Serialize for $name {
            fn serialize<S: serde::Serializer>(&self, to: S) -> Result<S::Ok, S::Error> { to.serialize_str(self.name()) }
        }
    };
}
macro_rules! shape {
    ($($(#[$note:meta])* $name:ident { $($(#[$of:meta])* $field:ident: $kind:ty),* $(,)? })+) => { $(
        $(#[$note])*
        #[derive(Clone, Debug, Default, Deserialize, Serialize)]
        #[serde(default, rename_all = "camelCase")]
        pub struct $name { $($(#[$of])* pub $field: $kind),* }
    )+ };
}

pub type Id = String;
/// Any JSON, read by whoever knows what it is.
pub type Any = serde_json::Value;

/// JSON as it was written: the order of its names says in which order a person is asked.
#[derive(Clone, Debug, Default)]
pub struct Written(pub String);
impl<'de> Deserialize<'de> for Written {
    fn deserialize<D: Deserializer<'de>>(from: D) -> Result<Self, D::Error> {
        Ok(Self(Box::<serde_json::value::RawValue>::deserialize(from)?.get().to_string()))
    }
}
impl Serialize for Written {
    fn serialize<S: serde::Serializer>(&self, to: S) -> Result<S::Ok, S::Error> {
        serde_json::from_str::<Any>(&self.0).unwrap_or_default().serialize(to)
    }
}

word!(ChatState { Resting = "resting", Working = "working", Asking = "asking", Lost = "lost" });
word!(Permission { Ask = "ask", Edits = "edits", Auto = "auto", Free = "free", Read = "read", Plan = "plan", Fenced = "fenced" });
word!(ActKind { Run = "run", Read = "read", Change = "change", Search = "search", Fetch = "fetch", Helper = "helper", Plan = "plan", Other = "other", Fold = "fold" });
word!(HelperState { Waiting = "waiting", Running = "running", Ended = "ended" });
word!(HowEnded { Running = "running", Done = "done", Stopped = "stopped", Failed = "failed", Lost = "lost" });
word!(ActState { Running = "running", Ok = "ok", Failed = "failed", Refused = "refused", Lost = "lost" });
word!(Lasts { Once = "once", Turn = "turn", Chat = "chat", Project = "project", Always = "always" });
word!(AskKind { Permission = "permission", Question = "question", Plan = "plan", Form = "form" });
word!(AskState { Open = "open", Answered = "answered", Gone = "gone" });
word!(FileHow { New = "new", Edit = "edit", Delete = "delete", Move = "move", Copy = "copy" });
word!(StepState { Open = "open", Doing = "doing", Done = "done" });
word!(Who { Agent = "agent", Person = "person" });
word!(GoalState { Working = "working", NeedsYou = "needs-you", Ready = "ready", Landing = "landing", Done = "done", Dropped = "dropped" });
word!(Stands { AtWork = "at-work", Paused = "paused", Stuck = "stuck", Reached = "reached" });
word!(ProofKind { Tests = "tests", Measure = "measure", Read = "read", Tried = "tried", Missing = "missing" });
word!(Role { Maker = "maker", Reader = "reader", Breaker = "breaker" });
word!(BackgroundKind { Command = "command", Helper = "helper", Other = "other" });

shape! {
    Cursor { epoch: u64, seq: u64 }
    Options { model: Option<String>, effort: Option<String>, permission: Permission, fast: bool, #[serde(skip_serializing_if = "Option::is_none")] climbs: Option<Vec<String>>,
        /// One of several accounts with the agent. Only the web app chooses it.
        #[serde(skip_serializing_if = "Option::is_none")] account: Option<String> }
    Attachment { name: String, mime: String, path: String, bytes: f64, #[serde(skip_serializing_if = "Option::is_none")] caption: Option<String> }
    Later { at: f64, #[serde(skip_serializing_if = "Option::is_none")] plan: Option<bool> }
    Outgoing {
        id: Id, text: String, files: Vec<Attachment>,
        #[serde(skip_serializing_if = "Option::is_none")] from: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")] later: Option<Later>,
        #[serde(skip_serializing_if = "Option::is_none")] changing: Option<String>,
    }
    Doing { kind: ActKind, text: String }
    Background { id: Id, kind: BackgroundKind, title: String, since: f64, can_stop: bool, item_id: Option<Id>, within: Option<Id> }
    Room { used: f64, size: f64 }
    Draft { text: String, files: Vec<Attachment>, at: f64 }
    HelperLine { state: HelperState, place: Option<u32>, began_at: Option<f64>, asks: Option<String>, ended_at: Option<f64>, how: Option<HowEnded>, name: String, goal_id: Option<Id>, role: Option<Role> }
    Stuck { is_full: bool, text: String }
    ChatLine {
        id: Id, project_id: Id, title: String, adapter: String, options: Options, state: ChatState, parent_chat_id: Option<Id>, doing: Option<Doing>, writing: bool, since: Option<f64>, background: Vec<Background>, warm_until: Option<f64>,
        context: Option<Room>, queue: Vec<Outgoing>, queue_held: bool, draft: Option<Draft>, unread: bool, pinned: bool, sleeps_until: Option<f64>, archived_at: Option<f64>, folder: String, branch: Option<String>, cursor: Cursor,
        stuck: Option<Stuck>, created_at: f64, changed_at: f64, helper: Option<HelperLine>, given: Vec<Id>, went_back: Option<WentBack>, issue: Option<IssueOfChat>, muted: bool, in_terminal: bool, is_beginning: bool, own_goal: Option<OwnGoal>, is_up: bool, goes_on_at: Option<f64>, is_beside: bool,
    }
    /// A goal its agent keeps by itself (`/goal`): the app proves and lands nothing of it.
    OwnGoal { text: String, stands: Stands, reason: Option<String>, used: Option<f64>, cap: Option<f64> }
    /// The chat went back, and nothing new was said since: that can be undone.
    WentBack { at: f64, turns: u32, files: bool }
    IssueOfChat { number: u64, title: String, address: String, #[serde(skip_serializing_if = "Option::is_none")] open: Option<bool> }
    ProjectLine { id: Id, name: String, path: String, missing: bool, chats: u32, last_at: Option<f64> }
    /// `command`: the one it is about, with which `text` ends.
    GoalQuestion { id: Id, text: String, options: Vec<String>, command: Option<String>, pictures: Vec<Attachment>, recommends: Option<String>, goes_on_at: Option<f64> }
    Known { kind: ProofKind, ok: bool, value: Option<String> }
    GoalLine {
        id: Id, project_id: Id, lead_chat_id: Id, title: String, state: GoalState, round: u32, question: Option<GoalQuestion>, known: Vec<Known>, adapter: String, model: Option<String>, doing: Option<Doing>, used: Option<f64>, step: Option<String>,
        by_key: Option<String>, changed_at: f64, started_at: f64, back: Option<String>, commits_first: bool,
        /// So many land before it. Left out: it waits for none.
        waits_to_land: Option<u32>,
        /// It lands by itself then.
        lands_at: Option<f64>,
    }
    Proof {
        id: Id, round: u32, kind: ProofKind, text: String, ok: bool, old: bool, command: Option<String>, value: Option<String>, target: Option<String>, found: Option<u32>, fixed: Option<u32>, pictures: Vec<Attachment>, chat_id: Option<Id>, at: f64,
    }
    ChangedLine { path: String, added: f64, removed: f64 }
    Apart { path: String, added: f64, removed: f64, mark: String, by: Vec<Id>, before: bool, committed: bool, late: bool }
    GoalTurn { chat_id: Id, round: u32, role: Role, adapter: String, model: Option<String>, took: f64, used: Option<f64> }
    Lands { key: String, text: String, seen: String, values: Any, nothing: Option<String>, commits: Option<LandCommits> }
    /// So many files are not committed yet. `agent`: its agent can be asked to do it; `then`: what comes after.
    LandCommits { files: u32, by: String, agent: bool, then: String }
    Again { path: String, bytes: Option<f64> }
    Ignored { files: Vec<String>, more: u32, again: Vec<Again> }
    GoalStuck { text: String }
    LandRequest { opened: bool, address: Option<String> }
    LandAfter { state: String, said: Option<String> }
    LandedWhat { request: Option<LandRequest>, after: Option<LandAfter> }
    Landed { text: String, what: LandedWhat }
    Goal {
        #[serde(flatten)] line: GoalLine, wish: String, proofs: Vec<Proof>, files: Vec<ChangedLine>, apart: Vec<Apart>, turns: Vec<GoalTurn>, cap: Option<f64>, branch: Option<String>, lands: Option<Lands>, ignored: Option<Ignored>,
        stuck: Option<GoalStuck>, landed: Option<Landed>, missing: Vec<ProofKind>, red: Vec<String>, decided: Vec<Decided>, workflow: Option<WayThrough>,
    }
    /// The way it takes through a workflow of the person's own.
    WayThrough { name: String, built: Option<Built>, steps: Vec<StepShown> }
    /// Whether one of those who write the code has worked on it.
    Built { state: String, agents: Vec<StepAgent> }
    StepShown { id: Id, kind: String, state: String, text: Option<String>, target: Option<String>, does: Option<String>, how: Option<String>, goes_on: bool, pictures: bool, agents: Vec<StepAgent>, shown: Option<u32>, of: Option<u32> }
    /// One the person chose for a step.
    StepAgent { adapter: String, model: Option<String> }
    /// What its agent went on with because nobody answered.
    Decided { id: Id, question: String, answer: String, options: Vec<String> }
    SurfaceLine {
        kind: String, id: Id, title: String, being_made_in: Option<Id>, made_by: String, version: u32, changed_at: f64, closed_at: Option<f64>, pinned: bool, saved_as: Option<String>, project_id: Id, goal_id: Option<Id>, chat_id: Option<Id>,
    }

    FileChange { path: String, how: FileHow, from: Option<String>, diff: Option<String>, added: Option<f64>, removed: Option<f64> }
    PlanStep { text: String, state: StepState }
    /// Of every kind only its own fields are filled. A tool nobody knows is `Other`, with its name and input.
    Act {
        kind: ActKind, command: String, folder: Option<String>, note: Option<String>, path: String, from: Option<f64>, to: Option<f64>, files: Vec<FileChange>, query: String,
        r#where: Option<String>, address: String, title: String, agent: Option<String>, model: Option<String>, wish: Option<String>, steps: Vec<PlanStep>, name: String, input: Any,
    }
    Whole { path: String, bytes: f64, lines: f64 }
    Output { text: Option<String>, cut: Option<f64>, whole: Option<Whole>, exit_code: Option<i64>, pictures: Vec<Attachment> }
    Trouble { code: String, text: String }
    Used { input: f64, cache_read: f64, cache_written: f64, output: f64 }
    Slept { from: f64, to: f64 }
    TurnBody { slept: Vec<Slept>, woken: bool, ended_at: Option<f64>, how: HowEnded, error: Option<Trouble>, model: Option<String>, used: Used, by_key: bool }
    WordsBody { who: Who, text: String, files: Vec<Attachment>, from: Option<String>, message_id: Option<Id> }
    ThoughtBody { text: String }
    ActBody { act: Act, state: ActState, output: Option<Output>, ended_at: Option<f64> }
    Field { name: String, value: String }
    Choice { id: Id, allows: bool, lasts: Lasts, rule: Option<String> }
    OptionLine { id: Id, label: String, note: Option<String>, picture: Option<Attachment> }
    /// `commands`: the options are commands, and a yes to one lets it run. `suggests`: what is chosen until somebody chooses.
    Question { id: Id, text: String, label: Option<String>, options: Vec<OptionLine>, many: bool, free: bool, secret: bool, commands: bool, suggests: Option<Vec<Id>> }
    /// As with `Act`: of every kind only its own fields.
    Ask {
        kind: AskKind, act: Act, fields: Vec<Field>, reason: Option<String>, choices: Vec<Choice>, helper: Option<String>, questions: Vec<Question>, pictures: Vec<Attachment>, text: String, server: String, schema: Written, address: Option<String>, from: Option<String>, begins_at: Option<f64>,
    }
    Reply { options: Vec<Id>, #[serde(skip_serializing_if = "Option::is_none")] text: Option<String> }
    Answer {
        kind: String, #[serde(skip_serializing_if = "Option::is_none")] choice_id: Option<Id>, #[serde(skip_serializing_if = "Option::is_none")] note: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")] replies: Option<BTreeMap<Id, Reply>>, #[serde(skip_serializing_if = "Option::is_none")] agreed: Option<bool>,
        #[serde(skip_serializing_if = "Option::is_none")] sent: Option<bool>, #[serde(skip_serializing_if = "Option::is_none")] values: Option<Any>,
    }
    AskBody { ask_id: Id, act_id: Option<Id>, ask: Ask, answer: Option<Answer>, state: AskState, by: Option<String>, undone: bool, answered_at: Option<f64> }
    /// `summary`: what the agent still knows of what stands above.
    FoldedBody { reason: String, summary: Option<String> }
    SaidBody { level: String, text: String }
}

#[derive(Clone, Debug)]
pub enum Body {
    Turn(TurnBody),
    Words(WordsBody),
    Thought(ThoughtBody),
    Act(Box<ActBody>),
    Ask(Box<AskBody>),
    Folded(FoldedBody),
    Said(SaidBody),
    Unknown,
}

/// One row of a chat, as it is now.
#[derive(Clone, Debug)]
pub struct Item {
    pub id: Id,
    pub first: u64,
    pub last: u64,
    pub at: f64,
    pub turn: Option<Id>,
    pub parent: Option<Id>,
    pub body: Body,
}

impl<'de> Deserialize<'de> for Item {
    fn deserialize<D: Deserializer<'de>>(from: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Raw<'a> {
            item_id: Id,
            first_seq: u64,
            last_seq: u64,
            at: f64,
            #[serde(default)]
            turn_id: Option<Id>,
            #[serde(default)]
            parent: Option<Id>,
            #[serde(borrow)]
            kind: Cow<'a, str>,
            #[serde(borrow)]
            body: &'a RawValue,
        }
        let raw = Raw::deserialize(from)?;
        fn of<'a, T: Deserialize<'a>>(body: &'a RawValue, make: impl Fn(T) -> Body) -> Body {
            serde_json::from_str(body.get()).map_or(Body::Unknown, make)
        }
        let body = match &*raw.kind {
            "turn" => of(raw.body, Body::Turn),
            "words" => of(raw.body, Body::Words),
            "thought" => of(raw.body, Body::Thought),
            "act" => of(raw.body, |act| Body::Act(Box::new(act))),
            "ask" => of(raw.body, |ask| Body::Ask(Box::new(ask))),
            "folded" => of(raw.body, Body::Folded),
            "said" => of(raw.body, Body::Said),
            _ => Body::Unknown,
        };
        Ok(Self { id: raw.item_id, first: raw.first_seq, last: raw.last_seq, at: raw.at, turn: raw.turn_id, parent: raw.parent, body })
    }
}

shape! {
    Spot { at: f64, id: Id }
    Stand { run: String, rev: i64 }
    ListPart { of: String, project_id: Option<Id>, next: Option<Spot> }
    Lists {
        whole: bool, stand: Option<Stand>, #[serde(deserialize_with = "there")] next: Option<Option<Spot>>, older: Option<ListPart>, projects: Vec<ProjectLine>, chats: Vec<ChatLine>, goals: Vec<GoalLine>, surfaces: Vec<SurfaceLine>, gone: Vec<Id>,
    }
}
/// `null` is another thing than nothing at all.
fn there<'de, D: Deserializer<'de>>(from: D) -> Result<Option<Option<Spot>>, D::Error> {
    Option::<Spot>::deserialize(from).map(Some)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rows {
    pub chat_id: Id,
    pub cursor: Cursor,
    pub reset: bool,
    pub items: Vec<Item>,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Grow {
    pub chat_id: Id,
    pub item_id: Id,
    /// As JavaScript counts: in halves of UTF-16.
    pub at: usize,
    pub add: String,
    pub cursor: Cursor,
}
#[derive(Debug, Deserialize)]
pub struct Page {
    pub items: Vec<Item>,
    pub epoch: u64,
    pub more: bool,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SurfaceFrame {
    pub surface_id: Id,
    pub whole: bool,
    pub version: u32,
    #[serde(default)]
    pub body: Option<Any>,
    #[serde(default)]
    pub set: BTreeMap<String, Any>,
    #[serde(default)]
    pub bindings: Option<Vec<Any>>,
}

/// One word of the core on the live line.
#[derive(Debug)]
pub enum Frame {
    Lists(Box<Lists>),
    Rows(Rows),
    Grow(Grow),
    Surface(SurfaceFrame),
    Files { project: Id },
    Changed(Vec<String>),
    Did { id: Id, error: Option<Trouble> },
    Bye(Trouble),
    /// What an agent opens beside the chat. It goes only to who says `opens` in its `hello`, and there is no room for it here.
    Show,
    /// Of a newer core: nothing is done with it.
    Unknown,
    /// One that should be known and cannot be read. What it said is missing from now on, so that is told.
    Broken,
}

pub fn frame(text: &str) -> Frame {
    #[derive(Deserialize)]
    struct Kind<'a> {
        #[serde(borrow)]
        r#type: Cow<'a, str>,
    }
    shape! { More { project_id: Id, topics: Vec<String>, id: Id, error: Option<Trouble> } }
    let of = |kind: &str| -> serde_json::Result<Frame> {
        Ok(match kind {
            "lists" => Frame::Lists(serde_json::from_str(text)?),
            "rows" => Frame::Rows(serde_json::from_str(text)?),
            "grow" => Frame::Grow(serde_json::from_str(text)?),
            "surface" => Frame::Surface(serde_json::from_str(text)?),
            "files-changed" | "changed" | "did" | "bye" => {
                let more: More = serde_json::from_str(text)?;
                match kind {
                    "files-changed" => Frame::Files { project: more.project_id },
                    "changed" => Frame::Changed(more.topics),
                    "did" => Frame::Did { id: more.id, error: more.error },
                    _ => Frame::Bye(more.error.unwrap_or_default()),
                }
            }
            "show" => Frame::Show,
            _ => Frame::Unknown,
        })
    };
    serde_json::from_str::<Kind>(text).and_then(|kind| of(&kind.r#type)).unwrap_or(Frame::Broken)
}

// What is asked for over HTTP (`protocol/services.ts`, `more-settings.ts`, `git.ts`, `files.ts`, `rounds.ts`, `stats.ts`).
shape! {
    ModelLine { id: Id, runs_as: Option<String>, label: String, note: Option<String>, efforts: Vec<String>, default_effort: Option<String>, fast: bool, context: Option<f64>, rank: f64 }
    ToDo { command: Option<String>, address: Option<String> }
    Abilities { shares_terminal: bool, steer: bool, resume: bool, branch: bool, cut_back: bool, images: bool, change_in_chat: bool, fold: bool, permissions: Vec<Permission>, own_helpers: String, now: bool, takes_back: bool, copy_in_terminal: Option<String>, seen: Option<String> }
    Agent {
        id: Id, label: String, state: String, trouble: Option<String>, installed: bool, version: Option<String>, signed_in: Option<bool>, is_met: Option<bool>, account: Option<String>, to_do: Option<ToDo>, install: Option<ToDo>, sign_in: Option<String>, abilities: Abilities,
        can_name: bool, barred: bool, models: Vec<ModelLine>, start: Options,
    }
    /// `slug`: what names it behind "@"; `gone`: nothing begins with it.
    Preset { id: Id, name: String, note: String, slug: Option<String>, gone: Option<String> }
    Agents { agents: Vec<Agent>, first: Option<Id>, presets: Vec<Preset> }
    Meter { id: String, span: Option<String>, only: Option<String>, share: f64, resets_at: Option<f64>, blocked: bool, at: f64 }
    HeldChat { chat_id: Id, until: Option<f64> }
    /// `accounts`: the others of an agent with several, whose first one is called `account_name`.
    PlanOf { adapter: String, label: String, meters: Vec<Meter>, held: Vec<HeldChat>, accounts: Vec<AccountPlan>, account_name: Option<String> }
    AccountPlan { id: Id, name: String, meters: Vec<Meter>, held: Vec<HeldChat> }
    Plan { agents: Vec<PlanOf> }
    Computer { name: String, system: String, home: String }
    House { version: String, first: bool, language: Option<String>, colours: String, layout: String, computer: Computer }
    Bound { most: f64 }
    CreditChat { id: Id, waits: bool }
    Credits { agent: Id, bound: Bound, spent: f64, chats: Vec<CreditChat> }
    Restart { needed: bool, can: bool }
    ProjectState { repository: bool, branch: Option<String> }
    CloneLine { id: Id, address: String, state: String, share: Option<f64>, text: String, project_id: Option<Id> }
    Aside { id: Id, text: String, files: Vec<Attachment>, at: f64 }
    Asides { asides: Vec<Aside> }
    SkillLine { id: String, tokens: f64, replaced_by: Option<String>, #[serde(skip_serializing_if = "Option::is_none")] edited: Option<bool> }
    Settings { values: Any, own: Vec<String>, per_project: Vec<String>, skills: Vec<SkillLine>, costs: BTreeMap<String, f64>, helpers_left_on: Vec<String>, moved: Option<String> }
    CommandLine { name: String, note: Option<String>, hint: Option<String>, sent: Option<String> }
    Commands { commands: Vec<CommandLine> }
    Piece { text: String, marks: Vec<[usize; 2]> }
    FoundChat { chat_id: Id, project_id: Id, adapter: String, title: Piece, archived: bool, changed_at: f64 }
    FoundGoal { goal_id: Id, project_id: Id, chat_id: Id, title: Piece, wish: Option<Piece>, changed_at: f64 }
    FoundWords { chat_id: Id, project_id: Id, title: String, item_id: Id, who: Who, at: f64, archived: bool, piece: Piece }
    Found { chats: Vec<FoundChat>, goals: Vec<FoundGoal>, words: Vec<FoundWords> }
}

/// What the core says, as the shapes of the protocol have it (`tests/examples.ts`): every one of these has to be read whole.
#[cfg(test)]
pub mod examples {
    use super::*;
    use serde::de::DeserializeOwned;
    use std::collections::BTreeSet;

    pub fn all(of: &str) -> Vec<Any> {
        let all: Vec<(String, Any)> = serde_json::from_str(include_str!("../tests/examples.json")).unwrap();
        let some: Vec<Any> = all.into_iter().filter(|(name, _)| name == of).map(|(_, one)| one).collect();
        assert!(!some.is_empty(), "there is no example of {of}");
        some
    }
    /// What we read has to be what was said, and every name we read has to be one of theirs.
    #[derive(Default)]
    pub struct Seen {
        ours: BTreeSet<String>,
        theirs: BTreeSet<String>,
    }
    impl Seen {
        pub fn compare(&mut self, ours: &Any, theirs: &Any, at: &str) {
            match (ours, theirs) {
                (Any::Object(ours), Any::Object(theirs)) => {
                    for (name, value) in ours {
                        let at = format!("{at}.{name}");
                        self.ours.insert(at.clone());
                        if let Some(said) = theirs.get(name) {
                            self.theirs.insert(at.clone());
                            self.compare(value, said, &at);
                        }
                    }
                }
                (Any::Array(ours), Any::Array(theirs)) => {
                    assert_eq!(ours.len(), theirs.len(), "{at}");
                    ours.iter().zip(theirs).for_each(|(ours, theirs)| self.compare(ours, theirs, at));
                }
                (Any::Number(ours), Any::Number(theirs)) => assert_eq!(ours.as_f64(), theirs.as_f64(), "{at}"),
                _ => assert_eq!(ours, theirs, "{at} is read as something else"),
            }
        }
        pub fn end(&self) {
            assert_eq!(self.ours.difference(&self.theirs).collect::<Vec<_>>(), Vec::<&String>::new(), "the protocol has no such names any more");
        }
    }
    pub fn read<T: DeserializeOwned + Serialize>(of: &str) {
        let mut seen = Seen::default();
        for one in all(of) {
            let read: T = serde_json::from_str(&one.to_string()).unwrap_or_else(|why| panic!("{of}: {why}: {one}"));
            seen.compare(&serde_json::to_value(read).unwrap(), &one, of);
        }
        seen.end();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_reads_what_the_core_says() {
        examples::read::<House>("house");
        examples::read::<Plan>("plan");
        examples::read::<Settings>("settings");
        examples::read::<Agents>("agents");
        examples::read::<Commands>("agentCommands");
        examples::read::<Found>("found");
        examples::read::<Goal>("goal");
        examples::read::<Restart>("restart");
        examples::read::<ProjectState>("projectState");
        examples::read::<Asides>("asides");
        examples::read::<Option<Credits>>("credits");
    }
    fn body(item: &Item) -> Any {
        match &item.body {
            Body::Turn(body) => serde_json::to_value(body),
            Body::Words(body) => serde_json::to_value(body),
            Body::Thought(body) => serde_json::to_value(body),
            Body::Act(body) => serde_json::to_value(body),
            Body::Ask(body) => serde_json::to_value(body),
            Body::Folded(body) => serde_json::to_value(body),
            Body::Said(body) => serde_json::to_value(body),
            Body::Unknown => panic!("a row of the protocol is not known"),
        }.unwrap()
    }
    #[test]
    fn it_knows_every_row_and_every_frame() {
        let mut seen = examples::Seen::default();
        for page in examples::all("page") {
            let read: Page = serde_json::from_str(&page.to_string()).unwrap();
            for (item, said) in read.items.iter().zip(page["items"].as_array().unwrap()) {
                assert_eq!((item.id.as_str(), item.first as f64, item.turn.as_deref(), item.parent.as_deref()), (said["itemId"].as_str().unwrap(), said["firstSeq"].as_f64().unwrap(), said["turnId"].as_str(), said["parent"].as_str()));
                seen.compare(&body(item), &said["body"], said["kind"].as_str().unwrap());
            }
        }
        for said in examples::all("projects") {
            let read: Vec<ProjectLine> = serde_json::from_value(said["projects"].clone()).unwrap();
            seen.compare(&serde_json::to_value(read).unwrap(), &said["projects"], "project");
            let read: Vec<CloneLine> = serde_json::from_value(said["clones"].clone()).unwrap();
            seen.compare(&serde_json::to_value(read).unwrap(), &said["clones"], "clone");
        }
        for said in examples::all("frame") {
            match frame(&said.to_string()) {
                Frame::Lists(lists) => {
                    let of = |name: &str| said.get(name).cloned().unwrap_or_else(|| serde_json::json!([]));
                    seen.compare(&serde_json::to_value(&lists.chats).unwrap(), &of("chats"), "chat");
                    seen.compare(&serde_json::to_value(&lists.goals).unwrap(), &of("goals"), "goal");
                    seen.compare(&serde_json::to_value(&lists.projects).unwrap(), &of("projects"), "project");
                    seen.compare(&serde_json::to_value(&lists.surfaces).unwrap(), &of("surfaces"), "surface");
                    assert_eq!((lists.whole, lists.gone.len()), (said["whole"] == true, said["gone"].as_array().map_or(0, Vec::len)));
                }
                Frame::Unknown | Frame::Broken => panic!("a frame of the protocol is not known: {said}"),
                _ => {}
            }
        }
        seen.end();
    }

    #[test]
    fn a_word_or_a_row_of_a_newer_core_is_no_reason_to_fall_over() {
        let row = |kind: &str, body: &str| serde_json::from_str::<Item>(&format!(r#"{{"itemId":"a","firstSeq":1,"lastSeq":2,"at":3,"turnId":null,"parent":null,"kind":"{kind}","body":{body},"new":1}}"#)).unwrap();
        assert!(matches!(row("dance", "{}").body, Body::Unknown));
        assert!(matches!(row("words", "7").body, Body::Unknown));
        let Body::Act(act) = row("act", r#"{"act":{"kind":"dance","steps":[]},"state":"flying","endedAt":null}"#).body else { panic!() };
        assert_eq!((act.act.kind, act.state), (ActKind::Unknown, ActState::Unknown));
        assert!(matches!(frame(r#"{"type":"sing"}"#), Frame::Unknown));
        // What should be known and cannot be read is lost, and that is another thing.
        assert!(["no json", r#"{"type":"rows","chatId":7}"#, r#"{"type":"changed","topics":1}"#].iter().all(|text| matches!(frame(text), Frame::Broken)));
        let Frame::Lists(lists) = frame(r#"{"type":"lists","whole":true,"next":null,"chats":[{"id":"c","state":"flying"}]}"#) else { panic!() };
        assert_eq!((lists.next.is_some(), lists.chats[0].state), (true, ChatState::Unknown));
    }
}
