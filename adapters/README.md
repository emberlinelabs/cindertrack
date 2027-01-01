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

An own folder (`claude/`, `codex/`, `pi/`, `omp/`) is for what a card cannot say: a process that lives over many turns, questions in a language of its own,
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
| `signOut` | is told to sign out in the agent's own program |
| `handsOff` | cannot use it in a project on another computer that is reached over ssh alone: its own tools would work on this one |

## Agents and their ways

From public documents, read on 2026-12-24. "Untried": nobody has run it here; everything it says of itself is asked of it first.

| Agent | Way | Its other ways | Tried | What a person misses |
|---|---|---|---|---|
| Claude, Codex, Pi | own folder, [how](#how-each-one-is-connected) | | yes | see their `abilities` |
| OMP | own folder, beside `pi/`: its protocol is Pi's with differences | 1, `omp acp`: it cannot steer | no | see its `abilities`: no way back to an earlier row, no fence, and it reads files unasked |
| OpenCode, Antigravity, DSH | 1, `acp/profiles/` | | yes | see their `abilities` |
| GitHub Copilot | 1, `copilot --acp --stdio` | the server its maker's SDK speaks with (`--headless`), which is asked for the plan, the account and the models; 2 (`-p --output-format=json`) | with Copilot Free | no branch and no way back to an earlier row; more [below](#github-copilot) |
| Hermes | 1, `hermes acp` | 2 (`hermes chat --query-file - --format stream-json`) | no | no mode that only reads or plans; more [below](#hermes) |
| Cursor | 1, `cursor-agent acp` | | no | `ask` is not promised: it changes files unasked |
| Grok | 1, `grok agent stdio` | 2 (`-p --output-format streaming-json`, lines not documented) | no | unknown until it answers |
| Gemini CLI | 1, `gemini --acp` | 2, `spare/gemini-lines.json` | no | unknown until it answers |
| Qwen Code | 1, `qwen --acp` | 2, `spare/qwen-lines.json` | no | unknown until it answers |
| Goose | 1, `goose acp` | 2 (`run --output-format stream-json`, lines not documented) | no | on macOS it may wait for the keychain where nobody sees it (`GOOSE_DISABLE_KEYRING=1`) |
| Crush | 1, `crush acp` | 3 (`crush run`) | no | unknown until it answers |
| Kilo | 1, `kilo acp` | 2 (`run --format json`, lines not documented) | no | unknown until it answers |
| Kimi Code | 1, `kimi acp` | 2, `spare/kimi-lines.json`: does everything unasked, and is still for the Kimi CLI before it | no | unknown until it answers |
| Droid | 1, `droid exec -o acp` | 2, `spare/droid-lines.json`: the names of some fields are not in its documents today | no | unknown until it answers |
| Cline | 1, `cline --acp` | 2 (`--json`, partly documented) | no | unknown until it answers |
| Amp | 2, `cards/amp.json` | | no | it cannot be held back; model and effort stay as the chat began; threads lie on Amp's servers |
| Aider | 3, `cards/aider.json` | | no | sees only answers; it remembers nothing; pictures |
| Continue | 3, `cards/continue.json` | 2 (`--format json`: one answer, no events) | no | sees only answers; it remembers nothing; pictures; long messages (a command line holds 120 KB) |

**Several accounts** of one person (`accounts.ts`, `Abilities.accounts`): Antigravity, Claude and Codex. **Antigravity**, run with 1.6.7 on 2026-12-31, has no word for them, but keeps its sign-in below `HOME` and, with `AGY_CLI_FORCE_FILE_TOKEN_STORAGE`, out of the keychain. **Claude**, run with 2.1.358 on 2027-01-02, has one: a folder for each in `CLAUDE_CONFIG_DIR`, to which its entry in the keychain is tied. It writes through links, so what is shared is linked. `.claude.json` holds the account and the MCP servers together, so what the person changed in theirs is carried over under Claude's own lock (`claude/account.ts`). Plugins are noted with their whole path, so their folder is named (`CLAUDE_CODE_PLUGIN_CACHE_DIR`) and not linked. Sign-ins to the Console lie elsewhere (`ANTHROPIC_CONFIG_DIR`). The shared settings can name a token, a helper or another folder and beat the environment, so each start says otherwise in `--settings`. **Codex**, run with 0.180 on 2027-01-02, has `CODEX_HOME`: the settings in it are links too, and `codex/account.ts` says what else has to be kept apart. Of all others nobody has looked yet, neither at how they keep a sign-in nor at whether their makers allow several; so they say no.

**Signing out**, from the `--help` of each program that was here (Claude, Codex, Pi, OMP, OpenCode, Antigravity, DSH), the source of Hermes and Crush, and the documents of the others, read on 2026-12-29. A command: Claude, Codex, OpenCode, Antigravity, Cursor, Grok, Hermes, Crush, Kilo, Amp, Continue; Pi too, but it has to be told of which provider.
Only within its own program: OMP, Gemini CLI, GitHub Copilot, Kimi Code and Droid by `/logout`, Qwen Code by `/auth`, Goose by `goose configure`, DSH on the page of `dsh web`. Cline tells of nothing, and Aider knows only keys.

### How each one is connected

Read from the code on 2027-01-01. For all of them: the program the person has installed is started on their computer, with the sign-in it keeps itself. CinderTrack speaks to the program, not to the
model; what it asks of a provider directly stands under the second table.

**The chat.** "Beside it in the terminal" is the agent's own program on the same conversation (`sharesTerminal`, not on Windows).

| Agent | What is started | What they speak | Beside it in the terminal |
|---|---|---|---|
| Claude | the person's `claude`, by Anthropic's Agent SDK, which is fetched from npm the first time (`claude/sdk.ts`) | the calls of the SDK (`query`); leave is asked through `canUseTool` | `claude --resume` takes the place of the SDK: words go into its box, and its file and its hooks tell the rest (`claude/terminal.ts`) |
| Codex | `codex app-server` | requests with an id, a line of JSON each, over stdin and stdout: `thread/…`, `turn/…` | the same server listens on a socket that is a file, and `codex resume --remote` joins it (`codex/shared.ts`) |
| Pi | `pi --mode rpc` | a line of JSON for each command and event. Pi asks for no leave: an extension of ours does (`-e`, `pi/gate.ts`) | no |
| OMP | `omp --mode rpc` | as Pi, with a greeting and a version agreed on first; it asks for leave itself (`--approval-mode`) | no |
| OpenCode | `opencode acp` | ACP | `opencode serve` in its place, over HTTP on this computer with a password for each chat; its own program is the second client (`opencode-server.ts`, `opencode-shared.ts`) |
| Antigravity | `agy acp` | ACP | `agy` takes the place of `agy acp`: words go into its box, its hooks and its log tell the rest (`acp/antigravity/`) |
| DSH | `dsh --profile acp`, with a patch of ours for its sandbox, its leave and its model | ACP | no |
| GitHub Copilot | `copilot --acp --stdio` | ACP, and its own events beside it | no |
| Hermes, Cursor, Grok, Gemini CLI, Qwen Code, Goose, Crush, Kilo, Kimi Code, Droid, Cline | the command in the table above | ACP | no |
| Amp | `amp --execute --stream-json`, anew for each turn | a line of JSON for each event | no |
| Aider, Continue | `aider`, `cn`, anew for each turn | plain text | no |

**All else.** "Over ACP" for models: a session is begun in an empty folder, asked and ended, without a word to a model.

| Agent | Sign in | Models from | Limits of the plan from | Chats begun elsewhere from |
|---|---|---|---|---|
| Claude | `claude auth login` | the SDK (`supportedModels`) | the SDK's call behind `/usage`, which its maker calls an experiment, and the events of a turn | its files in `~/.claude/projects` |
| Codex | `codex login` | `model/list` | `account/rateLimits/read`, and the events of a turn | its files in `~/.codex/sessions` |
| Pi | `pi auth login <provider>` | `get_available_models` | none | its files below `~/.pi/agent` |
| OMP | `omp login` | `get_available_models` | none | its files in `~/.omp/agent/sessions` |
| OpenCode | `opencode auth login` | over ACP | for its plan Go alone: `opencode.ai`, with the key OpenCode keeps | `session/list`, and `opencode session export` for what was said |
| Antigravity | `agy login` | `agy models` | `agy usage --json` | `session/list`, and the files of its app |
| DSH | `dsh web` | over ACP | none | its logs in `~/.dsh/sessions` |
| GitHub Copilot | `copilot login` | `copilot --headless` (`models.list`) | `copilot --headless` (`account.getQuota`), and its events; or the credits the person enters | `session/list` |
| Hermes | `hermes model` | its own files | none | its `state.db`, only read |
| Cursor | `cursor-agent login` | over ACP | none | `session/list`, if it says that it can |
| Grok, and those of `others.ts` | the program's own command (`signIn` in the profile) | over ACP | none | none |
| Amp, Aider, Continue | `signIn` on the card; Aider knows only keys | no list: their cards name none | none | none |

- **Claude's summary can be written ahead** (`claude/early-note.ts`, the setting `notesAhead`, off at first). Claude does so by itself only in its own terminal and desktop app, not for a program of the SDK. So a mod of ours has a fork of the conversation write a note 40,000 tokens before the context is full, of a small context a quarter before, and hands that over when Claude compacts. Anything in doubt ends in Claude's own compaction.
  - **Documented:** [mods](https://code.claude.com/docs/en/plugins/mods/overview) and the plugins of the SDK; [`turn.step` and the `classic.` events](https://code.claude.com/docs/en/plugins/mods/events); [`$.model.fork`](https://code.claude.com/docs/en/plugins/mods/api); the limits of a hook and the newest 4,096 messages ([reference](https://code.claude.com/docs/en/plugins/mods/reference#limits)). `session.compact` is only named on the [page for organizations](https://code.claude.com/docs/en/plugins/mods/admin); what it takes and gives back, and `autoCompactThreshold`, stand in the [types](https://github.com/anthropics/claude-code/blob/main/mods/types/claude-code.d.ts), which the reference sends one to.
  - **Only seen, with 2.1.358:** a fork can be one request behind, so the cut is made one request earlier, and what the fork says it read has to be at least that much. Lines that were kept are written once more, with `copyOf`. After a compaction that a mod answers, Claude sends its environment and its lists of tools, agents and skills again only with the second request; the interface has nothing to change that.
  - `claude/tests/early-note.test.ts` runs it in the `claude` of this computer, or in that of the SDK where there is none: run it with each new version. What a new one changes shows there as a compaction without the note.
  - Of the others, OpenCode, GitHub Copilot and OMP are said to compact in the background by themselves (documents and articles, 2027-01-01, not run here); of the rest nothing is known.
- **Two requests go to a provider with the person's key from CinderTrack itself,** not from the agent's program: the usage of OpenCode Go (`acp/limits.ts`), and the check of an API key for Claude credits when the person enters one (`claude/credits.ts`).
- **Our own tools** (goals, helpers, the browser) reach an agent as an MCP server of the session. Pi and OMP call them as `cindertrack …` in their shell (`tools: "command"`). An agent with a card of `lines` or `text` is started as its card says.
- **Folders can lie elsewhere:** `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `PI_CODING_AGENT_DIR`, `DSH_HOME` and `XDG_DATA_HOME` are heeded.

### Hermes

From the source of version 1.0.8, read on 2026-12-28. `hermes acp` is only a window: a service of Hermes' own (`hermes gateway`) does the work. What one can trip over:

- **The service outlives the chat.** The first chat starts it, and with it the bots that are set up in Hermes. It ends after ten minutes without work. So it is never started to be asked what it can do: its models come from its own files: the list it saves when somebody opens it in Hermes, the providers in its `config.yaml` (only their names and models are taken, for keys may stand there), and what its chats have used.
- **`ask` holds for edits.** Of commands Hermes asks only about those it finds dangerous, and not even about all of these: its own setting `approvals.mode` is `smart` as it comes, and then a model of Hermes may allow one, and nobody is asked. We leave that setting alone. What it does ask the adapter answers with yes only in `free`, each time for once, and there is no "always". In the core only a rule for files that the person wrote allows an edit it asks about. In `edits` its own rule lets edits through in the project and in the temporary folder of the system, but asks about files such as `.env`.
- **`free` gives leave, and nothing else** (`isLeave`). A consent, such as to pay with a saved card or to subscribe to events, comes in the form of a command, under the same name (`perm-check-3`). What tells them apart are the answers Hermes offers: for leave also `allow_session`, for a consent only `allow_once`. The few commands and files it guards most have that form too, and are for the person. So is every kind of request that is not known here.
- **A request goes to every window of a session**, the first answer counts, and none says whose turn it is about. So `free` says yes only in a turn that was sent from here while no other ran. Any other request gets a card, which goes when it is answered elsewhere.
- **A chat made in `hermes` itself never asks before an edit.** It goes on only in `edits` and `free`, and without our tools. What `/yolo` was typed into over there does not ask here either.
- **A turn goes on when our process dies.** The next message is refused until it is done, and its answer then comes into the chat. One that was lost with the service is given up with the `/discard …` that Hermes names.
- **Time:** Hermes says no by itself to a request nobody answers in five minutes, and gives up on a question after 90 seconds. It ends a call of our tools after 30, so these answer after 25 and go on.
- **Variables of a project** do not reach it, for the service would keep them for every chat and bot. What a project sets anew has its general value there.
- **An order such as `/compress`** is one only at the beginning of a message. So what we tell the agent ahead waits for the next message that is none.
- **A chat belongs to the profile** of Hermes it was made in (`active_profile`).
- **Efforts** are offered for every model, because Hermes tells only in a session which ones a model has. Where one is missing the chat says so.
- **The output of a command** is cut by Hermes after 500 letters while it is live, and whole in a chat that is read from its store.
- **Its tool servers** stand in YAML and are not on our page: `hermes mcp`.

### GitHub Copilot

Run with 1.0.129 on 2027-01-01, with Copilot Free and with a model on the same computer. What one can trip over:

- **What was used** comes by its own events, which it tells over ACP to whoever names them at `initialize` (`copilot help acp`): each request with the model that "auto" took, its tokens and its price. The count in the answer to a prompt is the sum of the whole process.
- **The plan, the account and the models** are asked of the same program as a server (`--headless --stdio`, heads with a length as language servers have them). Its maker calls these methods experimental. Over ACP the models take a session, and each session leaves a folder in `~/.copilot/session-state`, also one in which nothing was said.
- **Made from documents and the types of the SDK alone**, because Copilot Free has none of it: the limits of a session and a week, the credits of a paid month, a list of models with efforts and prices, and how it says that a limit is reached (`session.error`).
- **An enterprise without a budget for each person** gets only "unlimited" (`entitlementRequests: -1`), with no word on what was used. So the person enters the credits of a month, and the prices of the turns here are held against them: `limits.credit` in the profile says what one costs, and `noMonth` in the answer of `limits.read` that the provider itself said there is no limit: an answer that says nothing of a month is not that (`core/plan.ts`). No other agent has it: their providers name their limits, or have none. Seen in the program's own samples, never with such an account.
- **`auto` is its "Assisted"**: a model of Copilot agrees to what it finds safe. Its own mode "Autopilot" allows everything and is not used; the orders that lead there are not passed on.
- **It reads without a question** in the project, and files in the system's temporary folder. So our own data is closed to it by rules at its start (`--deny-tool 'read(…)'`, and `write(…)`), which count more than any leave. A bracket or a comma in them breaks them, so each stands there as `?`. A search through a folder above our data is not refused, and a command is not held to them: where our data lies in the folder of the chat or a temporary one (`/tmp` too), `auto` asks about each command as `ask` does.
- **A command that names several places** outside the project is asked about in one question, with all of them in one string (`/a, /b`). Each is looked at by itself, or the second would pass for a file below the first.
- **What a project brings** it starts only in a folder that was trusted in `copilot` itself, whatever was agreed to here. Skills and agents of the project it always reads.
- **A turn that came to nothing** ends as if all were well, with the error among the words of the model. The event `session.error` says what it was.
- **Time:** it gives up on a call of our tools after 180 seconds, so these answer after 170 and go on.
- **A turn ends late** when a command or a subagent works behind it: the answer to the prompt waits for these.
- **Another provider** (`COPILOT_PROVIDER_BASE_URL`, `COPILOT_MODEL`) needs no account. Then nobody can say whether one is signed in, and there is no plan.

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
| OMP | `/goal`, `pause`, `resume`, `drop`, `budget` | yes, also when a chat is opened again, but one that is reached it has forgotten then. It works on by itself only where its setting `goal.continuationModes` names `rpc` | run with a model on the same computer, 19.8.11, 2026-12-28 |
| Hermes | `/goal`, `pause`, `resume`, `clear` | nothing found on its ACP side but words | source, 1.1.2, 2026-12-28 |
| Cursor | `/goal`, "rolling out" | not known | documents, 2026-12-28 |
| Grok | `/goal`, `pause`, `resume` | not known | documents, 2026-12-28 |
| GitHub Copilot | `/goal`, the same as `/autopilot` | not known | documents, 2026-12-28 |
| Qwen Code | yes | its ACP side has updates for it, which nobody has run here | source, 0.33.1, 2026-12-28 |
| Kilo | `/goal` | nothing found on its ACP side | documents and source, 7.11.3, 2026-12-28 |
| Cline | `/goal` in its source | not known | source, 4.1.30, 2026-12-28 |
| Droid | missions; no `/goal` found | not known | documents, 2026-12-28 |
| Gemini CLI, Goose, Crush, Kimi Code, Aider, Continue | none found | | source, 2026-12-28 |
| Amp | not looked up | | |

Many more speak ACP by the [list of the protocol](https://agentclientprotocol.com/get-started/agents), such as Auggie (`auggie --acp`), Junie (`junie --acp true`), Mistral Vibe (`vibe-acp`), OpenHands (`openhands acp`) and
Qoder (`qoder --acp`). Each needs a card of a few lines:

```json
{"name": "vibe", "label": "Vibe", "speaks": "acp", "program": ["vibe-acp"], "begin": [], "permissions": {"ask": [], "free": []}}
```
