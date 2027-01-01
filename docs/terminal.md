# CinderTrack in a terminal

Without a command, `cindertrack` opens the whole app in a terminal: the same chats, goals and settings as in the browser, at the same moment. It is a view of the app and holds nothing of its own but your unsent words, the place where you were and how it looks.

`ct` is its short name. Both take the same words and commands.

## Start

| Command | What it does |
|---|---|
| `cindertrack` | Opens where you were. In the folder of another project it begins there. |
| `cindertrack "mend the tests"` | Begins a chat with these words, in the project around this folder, and opens it |
| `cindertrack -c` | Goes on with the last chat of this folder. Words after it go to that chat. |
| `cindertrack -p "what does this do?"` | Prints the answer and ends. What is piped in goes along: `git diff \| cindertrack -p "review this"` |
| `cindertrack --agent codex --model … --effort … --permission … "…"` | The same with another agent, model, effort or permission than your usual one |

A pipe through which nothing comes for ten seconds is not waited for any longer, and that is said.

`cindertrack -p` ends with 0 when the agent is done, with 1 when it failed, and with 2 when it asks you something. It then says what is asked, and `cindertrack -c` in the same folder opens the chat so that you can answer. A folder that is no project yet becomes one with the first chat.

If the app does not run, this starts it, as `cindertrack start` would, and it runs on when you leave. Should it end meanwhile, `Ctrl R` starts it again.

The npm package does not bring this program yet. With [Rust](https://rustup.rs) installed, build it from the source: `cargo build --release` in the folder `tui`. From then on `node cindertrack.mjs` without a command opens it.

Where a package does bring the program for your system, the first `cindertrack` in a terminal lays the name `ct` beside itself and says so. If another program has that name, it stays. npm does not know of that link, so take it away yourself, before or after `npm uninstall -g cindertrack`: `rm "$(npm prefix -g)/bin/ct"`.

## Keys

The last line always shows what the keys do where you are. `F1` shows all of them, outside the message box `?` does too. Everything can also be pressed with the mouse.

| Key | What it does |
|---|---|
| `Ctrl K` | Find a chat, a goal, words that were said, or anything that can be done |
| `Ctrl N` | New chat |
| `Ctrl G` | To the question that waits longest, and again to the next |
| `Ctrl O` | What changed in the folder, to commit, push, throw away or bring back |
| `Ctrl F` | Find a file |
| `Tab` | From the message box to the list, the chat and the page beside it |
| `Page Up`, `Page Down` | Scroll the chat |
| `Enter` | Send. While the agent works: after this turn |
| `Ctrl T` | Send into the turn that runs |
| `Alt T` | Have the agent read it at once, where the agent can |
| `Ctrl J`, or `\` before `Enter` | New line |
| `Up` | What you sent before |
| `Down` in a new chat | Project, folder of its own or not, branch, and level or workflow |
| `/`, `@` | Commands; your presets and files of the project |
| `Ctrl V` | Paste a picture that was copied. The path of a file, or a file dropped into the window, goes along too |
| `Shift Tab` | Change what the agent may do without asking |
| `Esc` | Stop the agent, close what is open, or leave the box. It never loses what you wrote |
| `Ctrl L` | Draw the window anew |
| `Ctrl Z` | Back to the shell, until `fg` |
| `Ctrl C` twice | Leave. Agents work on |

A key you have laid elsewhere in the app, in the settings under Keyboard shortcuts, holds here too for what both do: to find, a new chat, the next question, and to rename, pin or archive in the list. `⌘` is `Ctrl` here. Where a terminal cannot send the new key, or this program needs it for something else, the one in the table stays.

Outside the message box single letters do things too, and the last line names them. In the list and in the chat, `m` shows everything that can be done with the line you are on: rename, pin, mute, put to sleep or archive a chat, clear what its agent knows, save it to a file, copy, quote or reply to an answer, open its links and files, go back to before a message with the files, without them or with the files alone, or go on from there in a new chat. Under **More** there you move the chat to another project, tie it to an issue at GitHub, copy the agent's session id, or open a copy in the agent's own program. In the list `^` marks a pinned chat and `⊘` a muted one.

What a going back took stands over the message box until something new is said, and can be had again from there.

`Ctrl K` also finds the commands of the project and its development servers, the ones in `.claude/launch.json`, which you start, stop and open there. Words a project brought for the chat are sent at once only where you saw all of them; longer ones go into the box first.

A question or permission takes the place of the message box. `Enter` takes the button that is chosen, the arrows choose another one, `Esc` refuses. A key in the first moment does nothing, so that one meant for the box does not answer; nor does the click that brings the window to the front. What does not fit has to be read before `Enter` allows it: each press brings the next part. No letter ever says yes.

What a goal asks stands in the talk under its name, and the message box stays, so that words for the agent do not become an answer. `Ctrl G`, or `Enter` on the goal, brings its answers; `Esc` puts them away again.

A terminal of the app, or one an agent opened, has the whole window. `Ctrl ]` or `F12` goes back to the app, and the terminal runs on.

## Looks

Colours, language and light or dark are those you chose in the app. Under **Settings** you can keep the background of your terminal and switch off everything that moves. It works in 256 or 16 colours, with `NO_COLOR`, and in a window of 60 columns and 20 lines.

`Shift` with the mouse marks text as your terminal does it. Marked without it, text is copied through the terminal (OSC 52), also over SSH; in tmux this needs `set -g set-clipboard on`. Pictures are drawn in Kitty, Ghostty, WezTerm, iTerm2 and terminals with Sixel, not inside tmux. Elsewhere a line opens them.

Your editor is the one of `$VISUAL` or `$EDITOR`.

## What it does not do

These open in the app, in your browser, with one press:

- the browser of the app, the simulator, and pages an agent wrote in HTML
- a page that an agent opens for you beside the chat, and a look it suggests
- charts and pictures of a screen an agent made, beyond bars and lines
- the small pictures under an answer that names them
- the flow of a chat or goal
- the files, MCP servers, plugins and hooks of the agents, their environment, their accounts and signing out of them, API keys, people, notifications on a phone, the space on the disk and the data folder
- remarks on single lines of a change

A device that wants in from outside is asked about only on the page **Phone and devices**, and where a code is shown.

A subagent with a chat of its own opens here in the place of the chat it works for, not beside it.

A side question can be asked and followed by others here, but takes no pictures along.

It works with the app on this computer. To use it from another one, open an SSH connection and start it there.
