# Contributing

This page explains how to run, test and change CinderTrack. You need Node 24 or newer and Git. All commands run in the folder that holds `package.json`.

## Run it

```sh
npm ci
export CINDERTRACK_HOME=$(mktemp -d) CINDERTRACK_PORT=3999
node dev.ts
```

The two variables keep your trial away from your own chats. `node dev.ts` starts the app from its TypeScript, with the web app on `http://localhost:5173`. Changes in `web/` show at once; for any other change, end it with Ctrl+C and start it again. To sign in, run `node cindertrack.mjs pair` in a second terminal with the same two variables, and type the code.

To try things without using your plan, also set `CINDERTRACK_TEST_ADAPTERS=1`. That adds an agent named **Scripted**, which repeats what you write. `CINDERTRACK_TEST_SCRIPT` names a file that tells it to do more; `adapters/testkit/scripted.ts` has the steps.

## Build it

- `npm run build:web` builds the web app into `web/dist`, and `npm run build` builds the rest into `dist`.
- `npm run try` does both, starts the app and opens your browser.
- `npm pack` makes one file that needs nothing but Node: `npx ./cindertrack-<version>.tgz start --open`. It puts the README for the page of npm into it (`npm-readme.mjs`). It also checks the licence of every package that ships, looks into the packed files for code that may not be handed on, and stops at either.
- Anthropic's Agent SDK is a development dependency only and never goes into a build. When you change its version, change `adapters/claude/sdk.json` too; a test compares it with the lock file. Another then stays red until you have looked at the calls that the SDK may drop without a word, and says how.
- The desktop app is in `desktop/` and has its own `package.json`. There, run `npm ci`, then `npm run build -- mac` to make an installer in `out/`. `win` and `linux` can be named too. `npm start` opens the window without an installer.
- `ct` is in `tui/` and needs [Rust](https://rustup.rs). There, `cargo build --release` makes `target/release/ct`.

## Test it

Run what your change touches: [AGENTS.md](AGENTS.md#tests) says when to run which, [CODE.md](CODE.md#tests) which kind to write. CI checks the types and runs the unit tests of a pull request, about four minutes, and nothing of what goes straight to `main`; everything else runs there only when somebody starts it by hand:

```sh
node --test core/tests/main.test.ts   # one file
npx vitest run web/words              # one folder of the web app
npm run typecheck
npm test                              # the unit tests, about 80 seconds
npm run test:changed                  # what your uncommitted changes can reach, of every kind
npm run test:changed -- main          # what your branch has changed since main
npm run test:integration              # those that start a core, a runner or an agent: goals, landings, schedules, restarts
npm run test:e2e                      # those that drive a real browser
npm run test:deep                     # kills the core at each step: before a release, and when you change how chats, helpers or landings are kept, or what keeps OpenCode from our own data
npm run test:all                      # everything, most of an hour
```

- Node runs the TypeScript directly and does not check types. `npm run typecheck` does.
- The `npm run test…` commands run one at a time on a computer, a few files at once: a second one waits for the first.
- Some tests drive real browsers. They need Chrome, and two more from `npx playwright-core install chromium webkit`; without those some tests are skipped.
- A test waits for a condition, never for a number of milliseconds.
- A test uses temporary folders and the scripted agent, never your own data or a real account.

### How fast and how heavy

`npm run measure` makes the chats of a year (1.1 GB, taken away at the end), lets 20 scripted agents work, and measures what a person waits for in a real browser. It takes about four minutes. The limits stand in `tests/measure/limits.json`; change one by hand, in a commit that says why.

```sh
npm run measure                       # this version; writes the numbers into docs/details.md
npm run measure -- --against main     # this one and that one by turns, five times each
```

When you change `core/`, `runner/`, `web/` or `protocol/` in a way that can make the app slower or heavier, compare it so with the branch it goes to, and say in the pull request what came out: CI does not measure. It fails when a number is worse by more than 15 % and by more than the runs differ among themselves.

## Where things are

| Folder | What it holds | May import from |
|---|---|---|
| `protocol/` | The types that all parts share | `zod` only |
| `adapters/` | One adapter for each agent | `protocol` |
| `runner/` | The process that holds one chat | `protocol`, `adapters` |
| `shells/` | The process that keeps terminals | `protocol` |
| `core/` | The server: chats, goals, Git, sign-in, database | `protocol`, `runner`, `shells`, `adapters`, `skills`, and the file `newest.mjs` |
| `web/` | The app in the browser and on the phone | `protocol` |
| `desktop/` | The desktop window | any |
| `tui/` | `ct`, the program for a terminal, in Rust | nothing; its build takes texts and colours from `web` |
| `skills/` | Instructions for agents that ship with the app | |

`tests/borders.test.ts` fails when an import crosses these borders. It also fails when code outside `adapters/` compares the id of an agent. Ask what the agent can do instead: `abilities` in `adapters/contract.ts` says so.

`runner/` and `shells/` live on when the server restarts, so an old one may talk to a new server. Add fields to what they exchange, and never change or remove one.

[CODE.md](CODE.md) says how the code in these folders is written, and which places each kind of change has to reach.

Before you add a package, ask in an issue. Its licence has to be on the list in `licences.mjs`.

## Words and languages

Text that a person reads never stands in the code of a screen. It goes into `web/words/`, with one file for each language, and into the `words.ts` beside the code for what the server says.

- Add a text to every language in the same change. `npx vitest run web/words` fails if one is missing or has other placeholders.
- A change of README.md goes into its nine translations, `docs/README.*.md`, too. `tests/documents.test.ts` compares their headings, commands, links and pictures.
- [DESIGN.md](DESIGN.md) has the rules for wording and looks. `tests/rules.test.ts` checks some of them, for example that a label has no full stop and that a colour comes from a name.
- Look at a changed screen by day and by night, in all three layouts, and at 375 pixels width.

## Add an agent

Often no code is needed: a card, which is one JSON file, is enough. [Taking in another agent](adapters/README.md) shows which way fits, and this command checks a card:

```sh
node adapters/try.ts card.json
```

It has one short turn with the real agent, on the account that agent is signed in with.

An agent that needs more gets a folder in `adapters/`. It has to pass `adapters/testkit/suite.ts` and needs one line in `adapters/index.ts`. Nothing outside `adapters/` changes.

## A release

For the owner. The number of the version stands in `package.json`, `desktop/package.json`, both lock files, `tui/Cargo.toml` and `tui/Cargo.lock`, and with its day in [CHANGELOG.md](CHANGELOG.md).

1. `npm run test:all`, then `npm run test:deep`.
2. `npm pack`, and try the file in an empty home: `npx ./cindertrack-<version>.tgz start --open`.
3. `npm publish ./cindertrack-<version>.tgz`. It takes npm ten minutes and more until the file can be fetched.
4. Then a release on GitHub with the tag `v<version>`, as a draft until all its files are there: the installers, the two `.zip` of the Mac, and `SHA256SUMS.txt` with the sum of each. Installed apps look for a newer version there, and the desktop app downloads these files by their names, so none may be missing or called something else.
5. Whether the desktop app really changes over is tried on GitHub: Actions, `update`, Run workflow. It installs a build, offers it a newer one, and looks whether that comes up.

The Mac app is signed and checked by Apple when the build knows a certificate and a sign-in: `CSC_NAME="<name> (<team>)" APPLE_KEYCHAIN_PROFILE=<profile> npm run build mac` in `desktop/`, with a certificate of the kind Developer ID Application and a profile of `xcrun notarytool store-credentials`. Without them it is built all the same, signed by nobody. `spctl -a -vv` has to say `source=Notarized Developer ID`.

## Branches

Only the owner writes to `main` and to `release/…`; GitHub refuses everybody else. Your change gets in through a pull request, and the owner merges it.

1. Fork the repository, and cut a branch from the newest `main`. One matter to a branch.
2. Call it `<kind>/<a-few-words>`, in small letters, digits and single hyphens: `fix/plus-on-a-phone`.
3. Open the pull request against `main`. When `main` has moved on and the two conflict, bring your branch up to date.

| Kind | For |
|---|---|
| `feat/` | Something new that a person can do |
| `fix/` | Something that was wrong |
| `perf/` | Faster or lighter |
| `refactor/` | Other code, the same behaviour |
| `test/` | Only tests |
| `docs/` | Only documents |
| `build/`, `ci/` | The build and the packages; what GitHub runs |
| `chore/` | Upkeep that fits none of these |
| `revert/` | Takes an earlier change back |

`bugfix/` and `goal/` are names that CinderTrack gives by itself, and are fine too. Not `Fix/Plus`, `fix_plus`, `my-branch` or `feature/plus`.

## Commits and pull requests

- Begin a commit with its kind, then say what is different for a person, not which file changed. Example: `fix: the plus stands beside the field of an answer on a phone, not over it`
- Give the pull request such a title too: it becomes one commit on `main` with that first line.
- For something new, read [docs/PRODUCT.md](docs/PRODUCT.md) first: what the app is for, what weighs more, and what was decided against.
- Keep one matter to a pull request, and bring the test that fails without your change.
- [AGENTS.md](AGENTS.md#commits-and-branches) has all kinds and the rest of the rules. `npm ci` sets hooks that check them; `node .githooks/names.mjs message <file>` asks them by hand.
- For a security hole, follow [SECURITY.md](SECURITY.md) and do not open an issue.

Your contribution is published under the [MIT licence](LICENSE).
