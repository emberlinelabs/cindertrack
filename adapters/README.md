# Taking in another agent

An agent with a command line is one file. Nothing outside `adapters/` changes: `tests/new-agent.test.ts` holds that.

## Which way

Take the first your program can go.

| | It speaks | What you write | What a person has |
|---|---|---|---|
| 1 | **ACP** over stdin and stdout | a card with `"speaks": "acp"`, or a few lines in `acp/profiles/others.ts` | everything the agent says it can do, questions too |
| 2 | **a line of JSON for each event**, a run for each turn | a card with `"speaks": "lines"` | words, acts, what was used; it cannot ask, and nothing can be said into a running turn |
| 3 | **plain text**, a run for each turn | a card with `"speaks": "text"` | only its answers; what it does is not seen |
| 4 | **only a screen** | a card with `"speaks": "terminal"` | a chat that holds its terminal; whether it runs, and nothing more |

An own folder (`claude/`, `codex/`, `pi/`) is for what a card cannot say: a process that lives over many turns, questions in a language of its own,
steering, going back in a chat, limits of a plan. **The line:** a card is words, tables and ways to values. If you wish for a condition, a sum or a pattern in
it, write an adapter: a folder with an `Adapter` (`contract.ts`) that passes `testkit/suite.ts`, and one line in `index.ts`.

## A card

`lines/card.ts` has every field with its meaning. `lines/cards/` holds those of the app: a file laid there is an agent. `lines/spare/` holds cards for programs that
go the first way here, to begin your own from. The least one:

```json
{
  "name": "lantern", "label": "Lantern", "speaks": "lines", "program": ["lantern"],
  "begin": ["--json", {"put": "permission"}, {"put": "model", "as": ["--model", "{}"]}],
  "goOn": ["--json", "--thread", {"put": "session"}, {"put": "permission"}, {"put": "model", "as": ["--model", "{}"]}],
  "session": "theirs",
  "permissions": {"read": ["--look-only"], "free": ["--yes-to-all"]},
  "rules": [
    {"when": {"type": "start"}, "then": "identity", "session": "thread_id"},
    {"when": {"type": "text"}, "then": "words", "text": "text"},
    {"when": {"type": "tool"}, "then": "act", "id": "id", "name": "name", "input": "args"},
    {"when": {"type": "tool_end"}, "then": "act-over", "id": "id", "output": "out", "failed": {"ok": false}},
    {"when": {"type": "end"}, "then": "over", "failed": {"ok": false}, "error": "message"}
  ],
  "tools": {"shell": "execute", "write": "edit"}
}
```

- **Prove it:** `node adapters/try.ts card.json`. It has one short turn in an empty folder, *on the account the program is signed in with*, and says in words what is wrong.
  In the app: Settings, Add an agent, Card. `POST /api/agents {"card": …}` reads it and tells what would be started; with `"try": true` it has that turn and is kept in `agents/` of the data folder.
- **`mark`** is the agent's own by right, or is left out: then its first letter stands there. Never draw something like a company's mark. The marks of the agents that ship with the app are not on their cards: they stand in `web/parts/logos/`, each with its source in the LICENSE there, and a new agent we ship needs one there.
- **Untried** agents of the app are only looked for. They are started once the person presses "Try" on their page.
- **The message** goes over stdin unless a part puts it. As an argument it needs `--` before it or its option in the same word (`--prompt={}`); otherwise one that begins with "-" is refused.
  No shell reads anything. `message-file` puts it into a file.
- **Permissions:** name only those the program really has. What is missing is not offered. With `free` alone, a person is told that it cannot be held back.
- **Keys:** the program sees none of any model provider but those in `signIn.keys`.
- **A line no rule fits** is shown as an act with its name. Add `{"then": "nothing"}` for what is only noise.
- **No `goOn`:** the program remembers nothing, and is told again with each message what was said (the last 100,000 letters). That costs tokens.
- **`terminal`:** `"goOn"` may do without a session (`["--continue"]`). Put the message with `--` if the program takes one, or the person is asked to write it there.

## What a missing ability costs

| Missing | The person |
|---|---|
| `asks` | cannot allow one act at a time: they choose beforehand how freely it may act |
| `steer` | cannot speak into a running turn: the message waits for its end |
| `now` | cannot have a message read at once: it is read at the agent's next step |
| `takesBack` | cannot take a message back that went into the running turn |
| `resume` | pays for the past again with every new process |
| `branch`, `cutBack` | a branch, or going back, begins a new conversation that is told the old one |
| `images` | pictures go along as a path only |
| `seen: "words"` | does not see what was changed or run, except in Git |
| `seen: "terminal"` | gets no goals, no queue, no helpers, no reckoning of tokens |
| `meters` | sees no limits, and a budget cannot stop it |
| `nativeGoal` | does not see a goal that was set with the agent's own `/goal` |
| `ownHelpers: "always-on"` | cannot switch its helpers off |

## Agents and their ways

From public documents, read on 2026-12-24. "Untried": nobody has run it here; everything it says of itself is asked of it first.

| Agent | Way | Its other ways | Tried | What a person misses |
|---|---|---|---|---|
| Claude, Codex, Pi | own folder | | yes | see their `abilities` |
| OpenCode, Antigravity, DSH | 1, `acp/profiles/` | | yes | see their `abilities` |
| Cursor | 1, `cursor-agent acp` | | no | `ask` is not promised: it changes files unasked |
| Grok | 1, `grok agent stdio` | 2 (`-p --output-format streaming-json`, lines not documented) | no | unknown until it answers |
| Gemini CLI | 1, `gemini --acp` | 2, `spare/gemini-lines.json` | no | unknown until it answers |
| Qwen Code | 1, `qwen --acp` | 2, `spare/qwen-lines.json` | no | unknown until it answers |
| GitHub Copilot | 1, `copilot --acp --stdio` (preview) | 2 (`-p --output-format=json`, lines not documented) | no | effort: it is fixed when the program starts |
| Goose | 1, `goose acp` | 2 (`run --output-format stream-json`, lines not documented) | no | on macOS it may wait for the keychain where nobody sees it (`GOOSE_DISABLE_KEYRING=1`) |
| Crush | 1, `crush acp` | 3 (`crush run`) | no | unknown until it answers |
| Kilo | 1, `kilo acp` | 2 (`run --format json`, lines not documented) | no | unknown until it answers |
| Kimi CLI | 1, `kimi acp` | 2, `spare/kimi-lines.json`: does everything unasked | no | unknown until it answers |
| Droid | 1, `droid exec -o acp` | 2, `spare/droid-lines.json`: the names of some fields are not in its documents today | no | unknown until it answers |
| Cline | 1, `cline --acp` | 2 (`--json`, partly documented) | no | unknown until it answers |
| Amp | 2, `cards/amp.json` | | no | it cannot be held back; model and effort stay as the chat began; threads lie on Amp's servers |
| Aider | 3, `cards/aider.json` | | no | sees only answers; it remembers nothing; pictures |
| Continue | 3, `cards/continue.json` | 2 (`--format json`: one answer, no events) | no | sees only answers; it remembers nothing; pictures; long messages (a command line holds 120 KB) |

### Goals of their own

An agent that tells of its own `/goal` says how it stands in one word of `StandsSchema`; its adapter has the map from the agent's words. "Tells us" is what was seen to come, not what its screen shows.

| Agent | Has a goal of its own | Tells us | Looked up |
|---|---|---|---|
| Claude | `/goal` | yes; opened again it says nothing until the goal ends | run, 2.1.358, 2026-12-28 |
| Codex | `/goal`, `pause`, `resume`, `clear` | yes, also when a chat is opened again | run, 0.180.0, 2026-12-28 |
| OpenCode | `/goal`, `pause`, `resume`, `clear` | yes; opened again it says nothing until the goal changes | run, 2.6.7, 2026-12-28 |
| DSH | tools of its model; `/goal` is only words to it over ACP | yes, by the answers of those tools; that its rounds are used up only with the next of them | run, 0.4.0-rc.1, 2026-12-28 |
| Antigravity | `/goal` | no: over ACP it carries the goal out in one turn and says nothing of it | run, 1.6.4, 2026-12-28 |
| Pi | none found | | installed files, 1.11.0, 2026-12-28 |
| OMP (not taken in yet) | `/goal`, `pause`, `resume`, `drop` | its `goal_updated` would | installed program, 19.8.11, 2026-12-28 |
| Hermes (not taken in yet) | `/goal`, `pause`, `resume`, `clear` | nothing found on its ACP side but words | source, 1.1.2, 2026-12-28 |
| Cursor | `/goal`, "rolling out" | not known | documents, 2026-12-28 |
| Grok | `/goal`, `pause`, `resume` | not known | documents, 2026-12-28 |
| GitHub Copilot | `/goal`, the same as `/autopilot` | not known | documents, 2026-12-28 |
| Qwen Code | yes | its ACP side has updates for it, which nobody has run here | source, 0.33.1, 2026-12-28 |
| Kilo | `/goal` | nothing found on its ACP side | documents and source, 7.11.3, 2026-12-28 |
| Cline | `/goal` in its source | not known | source, 4.1.30, 2026-12-28 |
| Droid | missions; no `/goal` found | not known | documents, 2026-12-28 |
| Gemini CLI, Goose, Crush, Kimi CLI, Aider, Continue | none found | | source, 2026-12-28 |
| Amp | not looked up | | |

Many more speak ACP by the [list of the protocol](https://agentclientprotocol.com/get-started/agents), such as Auggie (`auggie --acp`), Junie (`junie --acp true`), Mistral Vibe (`vibe-acp`), OpenHands (`openhands acp`) and
Qoder (`qoder --acp`). Each needs a card of a few lines:

```json
{"name": "vibe", "label": "Vibe", "speaks": "acp", "program": ["vibe-acp"], "begin": [], "permissions": {"ask": [], "free": []}}
```
