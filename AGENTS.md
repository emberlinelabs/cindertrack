# Working on CinderTrack

For whoever changes the code, a person or an agent. [CONTRIBUTING.md](CONTRIBUTING.md) has the commands to run, build and test; [CODE.md](CODE.md) says how the code is written: read it before you write any, and its last part before you call a change done; [DESIGN.md](DESIGN.md) holds for every screen: read it whole before you touch `web/`. **[test]** = a test keeps it.

Two more, each at its time: [docs/PRODUCT.md](docs/PRODUCT.md) says what the app is for and what was decided, for whoever plans something new, changes how something begins or takes something away. [SECURITY.md](SECURITY.md) says what is protected and from whom, for whoever touches signing in, permissions, the fence, secrets, guests, or what listens and calls out.

## What may go in

- Write it yourself. Take ideas, behaviour and public protocols from others, never their code.
- One exception to that, decided by the owner: the free items of [affectUI](https://github.com/flohoeller/affectui) (MIT). Copy the file in and make it a part of ours, as DESIGN.md says; its licence lies beside it and is named in `files` of `licences.mjs`. Nothing of the source of its Pro items: what they look like may be drawn anew by us, from pictures that are public, as the owner decided on 2027-01-02, with our own layout where that serves better. A package it imports is a new package. DESIGN.md goes before the rules of its skill.
- A new package only after it was agreed to in an issue. Use what is installed, or a few lines of your own. Its licence has to be on the list in `licences.mjs`. [test]
- Pictures, fonts and sounds: only what you made or what has a licence of that list or the SIL Open Font License. The licence lies beside the file and is named in `files` of `licences.mjs`.
- One exception, decided by the owner: the official marks of the agents, in `web/parts/logos/`, under their makers' terms, to name the agent only. [test]
- Nothing of your own computer in code, tests or pictures: no path of a real home, no name, no address, no metadata. `npm pack` is searched for it. [test]

## Code

- The smallest change that does the whole thing. Small files with one job, plain names, no abstraction for later. A comment says only why.
- Node runs the TypeScript by taking the types out: no `enum`, no `namespace`, no parameter properties. Imports end in `.ts`; types come with `import type`.
- Each folder imports only from those the table in CONTRIBUTING.md names. [test] Nothing outside `adapters/` compares the id of an agent: ask its `abilities`. [test] The web asks the core only through `web/live/`. [test]
- What is planned or built for one agent works with all the others too, or is done for each by itself. Before you begin, look up who has it, in the installed program and its documentation: a `false` in `abilities` may only be old. What they share is one event or one ability and one screen; what differs stays in the adapter; who has nothing says no in its `abilities`. The plan and the report name every agent, also one that nobody looked at.
- A runner and a shell outlive the server that started them, and speak with a newer one: what they exchange only ever gains fields.
- Write to disk before you tell: what was asked or answered must be there after a kill in the middle.
- A shortcut with a known limit says so: `shortcut: <the limit>, <when to do more>`.

## Words

- What a person reads stands in the files of words, in every language, in the same change. [test] [docs/languages.md](docs/languages.md) says how.
- Call a thing what other agent apps call it: subagent, compact, snooze, archive, worktree. No word of our own where the trade has one, however well it fits the coals: a stranger has to know it at first sight. [test] The words that are settled stand in [docs/languages.md](docs/languages.md#words); a name in the code may differ (`helper`, `fold`, `sleep`, `warm`) and stays.
- No "!", no full stop after a label. [test] A button names its act.
- The guides in `docs/guide/` are written after what somebody wants to do, 450 words at most, with a picture; bold is only what stands on the screen. [test] They and the README teach `cindertrack`; `ct` is its short name and no second thing. Where a screen in `docs/pictures/` looks different after your change, take it again: `npm run build:web`, then `node tests/demo/pictures.ts <name>`.
- README.md is for somebody who has never seen the app: what is different here comes first, each point in a few sentences and most with a picture, then how to start and what to know first. 900 words at most. [test] What is longer goes into `docs/details.md`, what somebody wants to do into a guide. It claims only what was tried, and never that no other app has it. Its pictures are laid together from real screens (`sheets` in `tests/demo/pictures.ts`), in our own colours, by day and by night; only the cover of the film, which plays by itself and leads to the film on cindertrack.com, is not.

## Documents

**Whatever you change, look at the documents again before you call it done**: a feature, a fix, a number, the name of a button, something taken away. A document that says what the code no longer does is a fault of your change, and is mended in it.

- Search README.md, SECURITY.md, CONTRIBUTING.md, `adapters/README.md` and all of `docs/` for what you touched, by its name on the screen, its command, its number and its file: `git grep -n "<words>" -- '*.md'`. Hold what you find against the code, not against another document: the guide and the app both said 14 days for what the code keeps for 30.
- A change that a person notices gets a line in CHANGELOG.md. One of README.md goes into its translations, `docs/README.*.md`, too. [test]
- https://cindertrack.com/docs/ shows `docs/guide/`, `docs/details.md`, `docs/terminal.md`, `docs/api.md` and SECURITY.md. Beside them it has pages written by hand in the repository of the site: what CinderTrack is, installing, how it works, questions and answers, the agents, the browser, schedules, projects, skills and MCP, notifications, the command line, appearance, keyboard shortcuts. You cannot mend those here, so name each that your change makes wrong or leaves a gap in. A new guide or a new part of `docs/details.md` needs a place there: say so.
- Your report has a line "Documents": what you searched for, and what you mended or that nothing was wrong.

## Tests

- First the test that fails, then the code. Which kind it has to be, unit, integration or end to end, stands in [CODE.md](CODE.md#tests).
- Run each of these once, when its time has come:

| When | What |
|---|---|
| While you work | Only the file you are at, by name, whatever its kind |
| A step is done | `npm test`: all unit tests, about 80 seconds, no browser |
| The change is done, before it goes to `main` or into a pull request | `npm run test:changed`, on a branch `npm run test:changed -- main`: the tests of every kind that your change reaches over imports. For a file of `core/`, `adapters/` or `protocol/` that is most of them, 5 minutes and more, with browsers |
| You also changed `core/main.ts`, `runner/main.ts`, `shells/`, or how something begins, ends or is taken up again | `npm run test:integration` too, 4 to 5 minutes: `test:changed` does not follow a program that is started by its path |
| You also changed what the whole app does in the browser: signing in, the first load, a line that breaks, files, changes, terminals, the browser panel, the build | `npm run test:e2e` too: those tests open the built app, which `test:changed` does not follow |
| You changed how chats, helpers or landings are kept, or what keeps OpenCode from our own data | `npm run test:deep` too |
| The owner asks, or a release | `npm run test:all` and `npm run test:deep` |

- Only words or documents changed: `npm run test:changed` alone.
- GitHub looks at pull requests only. What goes straight to `main` nobody tests after you, so the types and the row above that fits come before the push.
- Do not leave it to others: a landing runs `npm test`, the unit tests alone, unless the project names another command. Say in your report what you ran and what you did not.
- A test that is red only now and then is mended, not run again until it is green.
- Nothing of this in a loop. Never start `node --test` or `vitest` yourself for a whole folder of tests, nor two runs side by side: the `npm run test…` commands let one run at a time onto the computer, a few files at once, and wait for the runs of others. Leave their numbers as they are.
- A test waits for a condition, never for a number of milliseconds. It uses temporary folders and the scripted agent, never `~/.cindertrack`, a real account or a port that is taken.
- Before you send a change of what the app does, use it as the skill [verify](.agents/skills/verify/SKILL.md) says: on a desk and on a phone, by day and by night, in all three layouts, and killed in the middle where something runs or is kept. The commands for it stand there; write none of your own.
- Stop only processes you started, by their number, never by name: a CinderTrack with somebody's agents may run beside yours.
- Stop every server you started for looking at your work before you say the work is done. One the owner is to look at stays, and you say so with its address.
- When a change is done, ask the owner: only `web/` changed, whether to run `npm run build:web` (no restart); the server changed, whether to restart. On a yes, in a new Terminal window: `git pull`, build while the old server runs, and only then stop it and start `SKIP_BUILD=1 ./run.sh`.

## Commits and branches

`npm ci` sets the hooks in `.githooks/`: they look at each commit and each push, and GitHub looks at each pull request. [test] Do not go around them with `--no-verify`.

- **A commit** begins with its kind, a colon and what is different for a person, not which file changed: `fix: the plus stands beside the field of an answer on a phone, not over it`. The kinds: `feat`, `fix`, `perf`, `refactor`, `test`, `docs`, `build`, `ci`, `chore`, `revert`. A part of the app may stand in brackets, `fix(phone): …`, and `!` before the colon says that something a person relies on is gone. 100 characters at most, no full stop.
- **Its body** says why, after an empty line, in lines of 100 characters at most. No line names an agent as author.
- **A branch** is called after its kind and a few words: `fix/plus-on-a-phone`, in small letters, digits and hyphens. The kinds are those of the commits, and `bugfix/` and `goal/`, which CinderTrack gives by itself, and `release/`.
- **One matter to a branch**, cut from the newest `main` and soon back in it. Its pull request becomes one commit on `main`, whose first line is the title of the pull request; then the branch goes.
- `main` always works. Only the owner writes to it directly, and nobody rewrites it. `release/` branches are the owner's alone too. GitHub holds both; everybody else comes with a pull request, as [CONTRIBUTING.md](CONTRIBUTING.md#branches) says.
