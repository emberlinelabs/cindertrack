# How the code is written

What holds in every folder first, then core, protocol, processes, agents, web and tests, and at the end the places each kind of change has to reach. [AGENTS.md](AGENTS.md) says what may go in and how to work, [CONTRIBUTING.md](CONTRIBUTING.md) which folder imports from which, [DESIGN.md](DESIGN.md) how screens look and speak; none of that is said again here. **[test]** = a test keeps it.

Older code does not keep every line of this. New code does; old code is mended when you are at it anyway, not in a change of its own.

## Everywhere

- **Look first.** Search for the word a person would use and for the shape you need, before you write a helper, a part, a hook or a schema. Most of it is there.
- **Before you change what a file exports, find all who import it**, tests too, and mend them in the same change. Export only what another file uses today.
- A file belongs to the folder of its matter, not of its kind: no `utils`, `helpers`, `types`, `constants` or `hooks` folder. What two matters need lies with the one it is about; what both sides of the line need lies in `protocol/`.
- Import from the file that has it. No `index.ts` that only passes things on, no `@/`.
- File names in small letters with hyphens, after what they hold: `early-fold.ts`, `chat-line.tsx`. Most files have under 200 lines. At 400 look for the second job in it.
- Names are words of the matter, not of the technique: `landings`, `grounds`, `letters`. A yes or no reads as one: `isBusy`, `mayOpen`, `canSplit`. A limit is a constant with a name and a line that says why it is that much: `mostBody`, `longestName`.
- An export has one line `/** … */` when its name does not say all: what null or left out means, who may call it and when, why it is so. Never what the next line does.
- `interface` for the shape of an object, `type` for a union, what is derived and `z.infer`. Derive types (`ReturnType`, `Pick`, `z.infer`) instead of writing them twice.
- No `any`, but for what another program or another computer answered, up to the place that checks it. No `@ts-ignore`, no `as` to silence a real doubt.
- Functions and closures. A class only for an error, for a React boundary, or where a library wants one.
- Do not keep what can be reckoned from what is kept.
- An error is thrown to whoever can do something about it. A `catch` that swallows says in a comment why nothing is lost. `console.error` says in a whole sentence what could not be done, and never holds a secret or what a person wrote. Its lines go into reports of bugs, which are public: hand it the error itself as the last word, so that `core/report.ts` can tell our sentence from what another program said, and give that file a case in its test when a line shows something new of a person.

## Core

### Shapes

| Name | What it is |
|---|---|
| `createX(ports)` | Something that lives: it has state, timers or processes. With `export type X = ReturnType<typeof createX>` |
| `xOn(ports)` | Functions bound to what they need, without a life of their own |
| `xOf(value)`, `xIn(folder)` | Reckoned or read from one thing |
| `xRoutes(parts)` | The HTTP routes of a folder: `Route[]` |

- **Ports.** A part takes what it needs as one object and nothing more: `Pick<Store, 'chats'>`, a single function. The living parts of others are handed to it, it does not reach for them; types and plain functions it imports. The comment at an optional port says what is missing without it.
- **Put together by hand** in one place: `core/core.ts` for all but the network, `core/main.ts` for routes, `core/door.ts` for what the network reaches. No registry, no container.
- **Whoever starts something ends it.** What has a timer, a listener, a watcher or a process gives `close`, and `core/core.ts` calls it. `onX(listener)` gives back the function that takes the listener off.
- **Time is a port** (`now`, or `Clock` of `core/chats/clock.ts`) wherever something waits or compares times. Otherwise its test has to wait too.
- **Other programs** are started with a list of arguments, never through a shell, with a limit of time and of size: `run` and `git` in `core/git/run.ts`. Whatever writes into a repository goes through `inTurn`.
- What a person may open is decided in one place: a path that came from outside goes through `insist(grounds, path)` or `rooms.of(…)` before anything touches it.

### The store

- SQL stands only in `core/store/`. A table is a file there that gives named acts (`chats.change`, `asks.listOpen`), through `tableOf`. It holds no rules of the matter: who may, and what follows, is decided by its caller.
- Every write runs in `inOne`, and says there with `tell` what it changed. Whoever listens hears it after it is on disk. Nothing in `inOne` is async.
- `core/store/steps.ts`: a step that has been out is never changed. A new one goes to the end, and an older file has to come through it with its data.
- A secret is a `sealed` column. Whatever reads a setting or JSON expects that an older version wrote it.

### HTTP

- A route is thin: check, call, answer. `check(Schema, body)` for what was sent, the same for the query; then one call into the folder; then `{ body }`.
- `for` says who may call it: `device`, `computer`, `key` or `anyone`. Choose the narrowest. `anyone` is only for what comes before the sign-in, or brings a proof of its own such as a signature.
- `GET` changes nothing. `POST` changes, `DELETE` takes away; there are no other methods.
- **A refusal is an answer.** `throw new Refusal(status, code, text)` in a route, `refuse(code, text)` in an act. The code is for the program, the text a whole sentence for a person: what does not go, and what to do instead. A route turns the `Refused` of a module into a `Refusal`; left alone it would be a 500.
- `/api/v1/` is promised to other people's programs ([docs/api.md](docs/api.md)): it only gains.

### Acts

What a person does to a chat, a goal or a surface is an `Action` over the live line, not a route. All else is HTTP. An act

- names what the person had before them (`round`, `questionId`, `seen`), so that one that comes late does not hit something newer;
- done twice does nothing more the second time, for it is sent again when the line breaks;
- comes back as soon as it is on disk and never waits for an agent.

## Protocol

- A schema and its type have one name: `XSchema`, `type X = z.infer<typeof XSchema>`. What is sent to ask for a change ends in `Wish`.
- The comment at a schema names its route; the one at a field says what null and left out mean.
- One of several shapes is made with `typed` or `kinded` (`protocol/tagged.ts`) and told apart with a `switch`.
- A page and a core of two versions meet after each update: a new field is optional or has a default, an old one keeps its meaning.

## Runner and shells

- One process for each living chat, and it outlives the core. Keep it small: what can be decided in `core/` is decided there, because a mistake in a runner stays until its chat ends.
- Its log is written before anything is told. A file others read is written beside itself as `.new` and then renamed, with mode `0o600`.

## Agents

- A card first. An own folder only for what a card cannot say.
- `about.ts` tells what an agent is without loading its code; `index.ts` loads only when one is used.
- What an agent cannot do is a method that is not there, or an ability that says so. Never a method that throws, never a guess in `core/` or `web/`.
- What comes from the agent's program is foreign: read it loosely, pass by what you do not know, and never let one odd line end the chat.

## Web

### What comes from the core

| You need | Take |
|---|---|
| Chats, goals, rows, surfaces, the lists | The hooks of `web/live/use-store.ts`: `useChat`, `useGoal`, `useLists`, `useChatRows` |
| A `GET` that several show, or that changes meanwhile | `useAnswer(Schema, address)`: kept, shared, asked again when the core says so |
| A `GET` for one who shows it | `useAsked(Schema, address, stamp)` |
| To change something | `act(action)` for an act, `ask(Schema, address, { method: 'POST', body })` for the rest |
| To show what a `POST` answered | `putAnswer(address, value)`, when `GET` would say the same |

The core is never asked with a bare `fetch`. [test] An answer is not copied into a state. An effect asks only where neither hook fits: what waits until somebody stops typing, or comes piece by piece. Then it takes back what it asked (`AbortSignal`) when it is no longer wanted. `askCore` (`web/panels/ask-core.ts`) is for a refusal that says more than its text.

### Where state stands

Take the first that holds long enough:

1. Nowhere: reckon it while drawing.
2. `useState`, in the lowest component that needs it.
3. `useKept`: outlives leaving the screen and a change of layout, such as a half-written answer.
4. The address (`web/frame/place.ts`: `go`, `usePlace`): what is open. Back and a link have to find it again.
5. `useDevice`: what this device remembers.
6. A setting in the core: what holds on every device.

A store of a module with `useSyncExternalStore` is for what far-off screens share (`web/list/way-back.ts`). A context is for one subtree. An effect is for what lies outside React: a listener, a size, a focus. It cleans up behind itself.

### Components

- Named functions, props as an `interface` or in place. Small ones that only this file needs stay in it. A default export only for what `lazy` loads.
- Look in `web/parts/` before you draw a button, a row, a menu or a field. A new part is for what two screens need, and stands in `web/parts/show.html` in each of its states.
- `onPress` may give back a promise: `Button` then holds itself and tells a failure. Do not build that again. In the settings, `useAttempt` does it.
- Every screen that asks has four states: nothing yet, nothing there, a failure with a way to try again, and the thing.
- `memo` only for the rows of a talk and of long lists. `useClock` for a text that depends on the time, never a timer of your own.
- What the first page does not show comes late: `late(() => import('…'))` in `web/frame/pieces.tsx`, or beside the screen that opens it. [test] Early code imports only types from it. The first page has 250 KB, texts included. [test] A piece that says only what the first page or the talk says too names that part, `late(…, 0)` or `late(…, 1)`, and waits for no other texts. [test]
- Over a slow line each KB before the scripts counts, and while the line to the core opens nothing else is on its way. So what is only drawn, such as letters and words, is fetched by `web/main.tsx` and not in the head of the page.
- Texts are `t('group.key')`, the key written out so that it can be found.

## Tests

Take the first kind that would have gone red:

| Kind | Write it for | Not for |
|---|---|---|
| Unit | Every rule, sum, refusal, state and route, and every fault you mend. Components in `web/` too, without a browser. The store and Git may be real | |
| Integration: it starts a core, a runner or an agent | What only shows between processes: begin, end, kill, restart, what the next core takes up, what an agent and the core tell each other. One test for the way that works, one for the cut in the middle | The branches of a rule: they are unit tests of the function that decides |
| End to end: a real browser | In `web/`, as `*.browser.test.ts`: size, scrolling, focus, a real line. In `tests/`: a path of a person through the whole built app, one test for each path | Texts, states and presses that Testing Library sees |

- No new test for words, documents or colours alone: the checks in `tests/` read them. How a screen looks you see by using it.
- `tests/run.mjs` tells the kinds apart by what a test imports or starts by its path [test]. So a unit test takes nothing from `core/chats/tests/world.ts`, not even a small helper: it would count as integration.
- An integration test that waits until an agent counts as stopped opens its world with `soon`.
- In `tests/` beside the code, named after the file it tests.
- `node:test` with `node:assert/strict` everywhere but in `web/`, which has Vitest and Testing Library.
- The name is a sentence of what holds for a person: `agents may name themselves only where the person said so`.
- As little as possible is faked. Core: a real store (`openStore('')`), real Git in a temporary folder, the scripted agent, a clock you move. Web: `openLive` with the fake socket of `web/live/tests/help.ts`, `coreOf` of `web/settings/tests/help.ts`, and found by role or by the text one sees.
- What several tests of a folder need stands in its `help.ts`, `world.ts` or `house.ts`. Look there first.
- A rule for the whole code gets a check in `tests/`, and a second test that this check sees what it forbids and lets the rest pass.

## One change, all its places

**An act.** The end of `ActionSchema` (`protocol/wire.ts`) · its lateness in `web/live/act.ts` · its case in `core/chats/act.ts`, in `onGoal` of `core/core.ts` or in `core/surfaces/surfaces.ts` · a test that does it twice, and late.

**A route.** Schema in `protocol/` · route in the `xRoutes` of its folder · `for` · its test, with a refusal · if it should also work for another machine, a line in `mayPass` of `core/machines/pass.ts`, which refuses what it does not name.

**An answer that changes while one watches.** A topic in `TopicSchema` (`protocol/wire.ts`) · the address `/api/<topic>` · `news('<topic>')` at each place that changes it · `useAnswer` in the web.

**A setting.** `SettingValuesSchema` (`protocol/services.ts`) · its entry in `core/setting-table.ts` · its page in `web/settings/` · its words · `values` in `web/settings/tests/help.ts`.

**A column or a table.** A new step at the end of `core/store/steps.ts` · its kind in the `tableOf` of its file · a test that opens a file from before the step.

**A wish to the process of the shells, or a word of a window.** `Wish` in `shells/socket.ts`, or `ShellAskSchema` · its case in `shells/main.ts` or `shells/shell.ts` · `generation` beside `Wish` raised by one, so that a process from before an update is not asked for it and one of ours starts beside it · a line for that number in `shells/tests/generation.test.ts` [test].

**What one version leaves for another.** After an update that does not hold, the version before opens the same data again: a step only adds, and what nobody uses goes one release later (`readableFrom` in `core/store/steps.ts` [test]). JSON in a column only gains, as what a runner says does. `versions/note.json`, `versions/state` and the line of `cindertrack try-out` are read by versions older and newer than this one: a name in them stays for good.

**Something that lives.** `createX` with `close` · made and closed in `core/core.ts` · a test that nothing goes on after `close`.

**A sentence the core says to a person.** Whole, in English, in the code · the same sentence in `protocol/words/`, in every language [test] · what the core writes by itself, such as a name or a push message, in `core/words/` in every language.

**A state of a turn, an act or a question.** Its word and mark in all three layouts · how it reads after a reload · its name for a screen reader · a test for the cut-off and the refused case.

**A shape.** Its name at the end of `ShapeSchema` (`protocol/services.ts`) · its sheet in `web/shapes/`, called as it is on the screen · its line in the table of [DESIGN.md](DESIGN.md#shapes) · its line in `web/frame/shape-sheets.ts` · how it is called in `web/settings/shapes.tsx` · its colours as a palette of the same name: `PaletteSchema`, `web/styles/shape-palettes.css`, which comes only when one of them is worn, `web/settings/palettes.tsx` · looked at in all three layouts, by day and by night, in its own colours and in ours.

**A page of the panel.** Its name in `web/frame/place.ts` · its piece in `web/frame/pieces.tsx` · the word `frame.<name>` · what it keeps goes by the chat · it stays while another chat is open: what it looks at or films rests while `useOnScreen` is false, and it turns to another page with `useTurn`.
