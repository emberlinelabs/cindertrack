# Writing a language

CinderTrack speaks sixteen languages: `cs de en es fr he id it ja ko pt-BR ru tr vi zh-CN zh-TW`. The list stands in `protocol/languages.ts`, once, for the web and the core.
A language is five files of texts (`web/words`, `core/words`, `protocol/words`, `tui/words`, `desktop/words`). When the five are there and `tests/languages.test.ts` is green, the language is done: no code changes.

| File | What it holds | Who says it |
|---|---|---|
| `web/words/<tag>.json` | labels, buttons, hints, sentences of the screens | the app |
| `core/words/<tag>.json` | rings on a phone, questions of the core, notes in a chat, what a landing does | the app, often while no page is open |
| `protocol/words/<tag>.json` | refusals and troubles that stand in English in the code | the app, about an agent, a file, Git |
| `tui/words/<tag>.json` | what only `ct` says; for all else it takes the texts of the other files | `ct`, the app in a terminal |
| `desktop/words/<tag>.json` | the menus, the mark in the menu bar and the dialogs of the desktop app. In `menu`: the words the system has for these items | the desktop app, also before there is a core |

English is the model. Much of the Vietnamese was written first: where the English leaves two readings open, it says which one is meant.

## Making the files

1. `node tests/missing-words.ts de` prints every text German lacks: its key, the English, the Vietnamese, and where in the code it stands.
2. Write the file with the groups and keys of `en.json`, in the same order.
3. `node tests/missing-words.ts de --faults` prints what is wrong with what is there. Then `node --test tests/languages.test.ts`.
4. Look at it: `npx vite`, then `/frame/show.html?language=de&at=/chat/smooth`, also `&layout=beside`, `&at=/settings/work`, `&scene=first`, and at 390 px. It needs no core.

A second person or agent reads the file back against the English, without having seen the first one's reasons.

## What the build does with it

The page a person opens first may weigh 250 KB, with its texts. So the build cuts each file of `web/words` into three parts: what the first page says, what the talk says besides, and the rest. It finds out by itself which text belongs where (`texts-apart.mjs`):
**a language needs nothing from the build**, and its file stays whole, in the order of the English one. Until a text is written the build puts the English one in its place, so nobody ever sees a key.
`tests/package.test.ts` weighs the first page with the language whose part is the heaviest: about 10 KB now, and 45 KB may be.

## Rules for a text

- **Holes** `{name}` stay as they are, all of them, each where your language wants it. A number and a list come written by the rules of the language; do not add a separator or an "and".
- **Plurals.** Where English has `{ "one": …, "other": … }`, write the forms your language needs, and no others; step 1 names them. German: `one other`. Russian: `one few many other`. Czech: `one few other`. Hebrew: `one two other`.
  Japanese, Korean, Chinese, Vietnamese, Indonesian: only `other`. `other` is always there. The form for one or two may say the number as a word and leave `{count}` out.
- **Length.** A label (up to 24 letters in English, no full stop) may be twice as long, not more: it stands in a row or on a button. Shorten the thought, not the word.
- **Marks.** No "!" anywhere. No full stop after a label, a button or a title; one after a sentence. "…" at the end means that something is asked first: keep it. Your own quotation marks, and the space before ":" and "?" where your language has it.
- **Large letters** as your language writes a sentence. Not Every Word.
- **A small first letter** in English ("asks: {what}", "touched {what} outside the project") means that the text stands within a line. The app makes a first letter large or small itself where it has to.
- **`{what}` in `act.*`, `list.wants`, `list.doing`** is a command, a file or an address, drawn in the face of code. Put it where the sentence needs it: before, after or in the middle.
- **`\n`** is a new line. What stands alone on a line, such as `{command}`, is copied by people: put nothing beside it.
- **Hebrew** runs from right to left. Write it as one reads it, without marks of direction: the app holds names, paths and code apart by itself.
- **Japanese and Chinese**: `state.comma` is "、" or "，", `state.with` has your colon, `core/words` `together` has no space between the two.
- The same thing has the same word in all five files.
- As in English is right for names and for words of the trade your language took over. If the test complains about one that is right, add its key to `same` in `tests/languages.test.ts`, or the word to `alike` in `tests/word-files.ts` when it holds for many languages.

## How to speak to the person

The app is a calm colleague: short, plain, never jolly, never sorry. It says what is, what was kept, and the way on.

| Language | Address |
|---|---|
| cs | formal `vy`, small; buttons in the infinitive ("Uložit") |
| de | informal `du`, small; buttons in the infinitive ("Speichern") |
| es | informal `tú`, neutral between Spain and America; buttons in the infinitive |
| fr | formal `vous`; buttons in the infinitive |
| he | without gender where it can be done: infinitive or noun for buttons ("שמירה"), plural for the rest |
| id | `Anda`, left out where it can be; buttons in the plain verb ("Simpan") |
| it | informal `tu`; buttons as Italian apps have them ("Salva", "Annulla") |
| ja | です・ます in sentences, nouns or the plain form on buttons ("保存"), no あなた |
| ko | 해요 in sentences, nouns or -기 on buttons ("저장"), no 당신 |
| pt-BR | `você`; buttons in the infinitive |
| ru | formal `вы`, small; buttons in the infinitive ("Сохранить") |
| tr | formal `siz`, mostly in the ending; buttons in the imperative ("Kaydet") |
| vi | `bạn`; the agent is `agent`, never `nó` where a name fits |
| zh-CN, zh-TW | `你`; Taiwan has its own words (檔案, 資料夾, 專案, 程式), not only other characters |

## Words

**Never translated:** CinderTrack, Claude, Codex, Pi and every other agent's or model's name, Git, GitHub, MCP, API, JSON, iPhone, Tailscale, Xcode, names of keys (Esc, Enter, ⌘K), everything in backticks, commands, paths, and `CINDERTRACK_…`.
**Words of the trade** (branch, commit, push, merge, pull request, worktree, checkout, stage, token, prompt, cache): what developers of your language say while they work. If they say the English word, so do we; inflect it as they do.

**The usual word first.** Before you name something new, look at what Claude Code, Codex and the other agent apps call it, and take that word. `tests/languages.test.ts` knows the words of our own that were given up and names a text that brings one back: helper, fold the context, by heat, still warm, put to sleep, put away, tool server, ring, stats, as at first.

| English | Vietnamese | What it is |
|---|---|---|
| Goal | Việc | A piece of work with an end that can be checked: a wish, proofs, and a landing. Not a target one strives for: rather "task" where your word for goal sounds like sport or self-help. One word everywhere |
| chat | chat | One conversation with one agent. Not a chat among people |
| agent | agent | The program that works (Claude Code, Codex …). Not a person, not a representative |
| subagent | agent phụ | An agent that another agent has called for a part of its work. The code calls it `helper` |
| delegation | giao việc | Agents may give work to subagents |
| to land, landing | đưa code về | To bring the finished changes to where they belong: commit, merge, push or a pull request, as the project is set. Not an aeroplane: "bring in", "take over" |
| plan (of a provider) | gói | What the person pays for by the month; it has limits by the week. "Share of the week" is a part of that |
| plan (of an agent) | kế hoạch | The steps an agent wants to take, to be agreed to |
| limit | hạn mức | The provider's own, which stops the work until a time |
| cap, budget | mức dùng | The person's own, for a goal or a chat |
| level | mức | How much checking there is: Nothing added, Frugal, Balanced, Thorough, and beside them Plan and delegate |
| proof | kiểm chứng | What shows that a goal is reached: tests that passed, a measurement, another agent that read or tried it |
| round | lượt | A goal that was sent back, or that a schedule does again, is in its next round |
| turn | lượt | From what a person says to the end of the agent's answer |
| surface | màn hình | A small screen an agent builds: a table, a form, a board. Not a face of something |
| skill | skill | A text of instructions an agent loads |
| effort | effort | How long a model thinks: low, high … A setting of the model |
| to compact | nén | The long memory of a chat is made short, so that there is room again. The code calls it `fold` |
| to fold | gập | In a list or a file: closed up |
| still cached | còn cache | The provider still has the chat in its cache: the next message is cheap. The code calls it `warm` |
| cold, resting | nguội, nghỉ | The cache is gone; nothing to do now |
| to snooze | tạm ẩn | Put aside by the person until a time, as mail programs do. The code calls it `sleep` |
| queue, waits | hàng đợi, đang chờ | Messages that go to the agent when its turn is over |
| to steer | gửi vào lượt đang chạy | To give a running agent a message at once |
| notification | thông báo | What a phone or a computer shows when a chat needs the person. Not a sound, not a bell. The code calls it `ring` |
| schedule, run | lịch, lần chạy | What begins at a time or by a call; each time it does |
| permission | quyền | What an agent may do without asking |
| to archive | lưu trữ | A chat or a project leaves the lists; it can be brought back. The code calls it `putAway` or `away` |
| MCP server | máy chủ MCP | A program that gives agents more tools |
| usage | thống kê | What the work has used, by day, agent and project: the page, its tab and its key have this one name |
| reset to default | đặt lại mặc định | The way back to how a setting is for a new person |
| shell, terminal | terminal | Both are "terminal" to a person |
| key | key | Of the API, for a program. A key of the keyboard is said to be one |
| device | thiết bị | A browser or phone that was let in by a code |
| project | dự án | A folder, mostly a Git repository |

## Where a text stands

The first name of the key is the place; step 1 gives the line in the code.

| Group | Place |
|---|---|
| `frame` | the shell: heads, tabs, signing in, the first start, a new chat |
| `list` | the list of chats at the side: a line has little room and is cut with "…"; also the finder (⌘K) and all goals |
| `chat`, `act` | the talk; `act.doing` "runs {what}", `act.did` "ran", `act.inVain` it did not work, clear without the red, `act.refusedTo` the person said no, `act.cut` stopped in the middle; several acts are one line made of these: "npm test failed, touched .zshrc outside the project (`act.outside`), edited a.ts and 2 more files, read b.ts, ran 7 commands (`act.ran`), used figma"; the terminal still says "Only read (`act.onlyRead`), 6 steps" |
| `box`, `ask` | the message box and its menus; what an agent asks, with the buttons |
| `trust` | the one question about what a project's folder brings along; `trust.count` is joined to one line |
| `goal` | goals in the talk and in the panel; `goal.groups` are heads of a list, `goal.known` is joined to one line |
| `settings`, `desk` | a name at the start (up to 40 letters), a note under it (one short sentence), a switch or a button at the end; `settings.also` are other words people look for |
| `shell`, `panel` | the panel beside the talk: terminals, and finding in a file |
| `surface` | the frame around what an agent has built |
| `state` | one word beside a mark, also read aloud |
| core `ring` | the second line of a notification, under the name of the chat, up to about 60 letters |
| core `goal`, `landing` | a question or a note in a chat; `landing.commit` … `landing.others` stand over the button and say what it will do |
| core `chat`, `round`, `key`, `surface` | a quiet line in a chat, a schedule or a surface |
| protocol | behind "This could not be done:" or alone in a red notice |

## When a text is added

The code names a key whole (`t('goal.ready')`) or begins with it (`` t(`act.did.${kind}`) ``), never with a hole at the front (`` t(`${group}.name`) ``): the build looks for keys in the code to know with which part of the app a text has to come.
What is loaded only when it is wanted goes through `late()` (`web/frame/late.ts`), which waits for its texts; `tests/rules.test.ts` names an `import()` that does not.

Whoever adds one writes English and Vietnamese in the same change; the test fails for a language that is there and lacks it. An agent, a program with a key and our own log read English: such a text stands in the code. If the core, an adapter or the runner says something
in English that a person may see, `tests/languages.test.ts` names the line: put it into `protocol/words/en.json` and `vi.json`, word for word as in the code with a name for each hole, or among the texts that are not for persons.
Never put a sentence together from pieces, and never fill a hole with a word of ours (`"In the middle of a {what}"` with "merge"): write a whole sentence for each case, for elsewhere the word needs a case, a gender or an article.
The same test names a hole that is filled with a word in the code. A clause that stands by itself behind a colon may be an entry of its own in `protocol/words`; the web puts what the core says through `said()`. For a list use `list()` or hand the names over as a list, for facts beside each other `facts()`, for "what: more" `withMore()`, for a word drawn in another face `around()`, for dates `dated()`, `moment()` or `ago()`.
