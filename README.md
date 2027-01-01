<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/public/icon.svg" width="72" alt="">

# CinderTrack

English · [Deutsch](docs/README.de.md) · [Bahasa Indonesia](docs/README.id.md) · [日本語](docs/README.ja.md) · [한국어](docs/README.ko.md) · [Русский](docs/README.ru.md) · [Türkçe](docs/README.tr.md) · [简体中文](docs/README.zh-CN.md) · [繁體中文](docs/README.zh-TW.md) · [Tiếng Việt](docs/README.vi.md)

**Keep all your coding agents on track.** Give them a goal. Get it back proven.

CinderTrack runs Claude Code, Codex and other coding agents on your own computer, in one app: in the browser, on the desktop and your phone. It is free and open source, uses the agents and plans you already have, and asks for no account.

<p>
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/claude.svg" width="28" height="28" alt="Claude Code" title="Claude Code">&nbsp;&nbsp;
<picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/codex-night.svg"><img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/codex.svg" width="28" height="28" alt="Codex" title="Codex"></picture>&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/pi.svg" width="28" height="28" alt="Pi" title="Pi">&nbsp;&nbsp;
<picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/opencode-night.svg"><img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/opencode.svg" width="28" height="28" alt="OpenCode" title="OpenCode"></picture>&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/antigravity.svg" width="28" height="28" alt="Antigravity" title="Antigravity">&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/dsh.svg" width="28" height="28" alt="DSH" title="DSH">
</p>

[These and 16 more](#agents-it-works-with)

> [!IMPORTANT]
> ### This app is all vibe coded
> AI agents wrote the code, and a person told them what to build. Expect rough edges, and **feel free to [raise an issue](https://github.com/emberlinelabs/cindertrack/issues)**, however small.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/five-night.webp">
  <img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/five-day.webp" alt="A chat with Claude in which five subagents work at once, each with its logo and what it does now. Beside it the one from Codex is open: a hundred requests read 12 rows, before it was 1,200.">
</picture>

[**Start in two minutes**](#start) · [Guides](docs/guide/README.md) · [What to know first](#what-to-know-first)

<a href="https://cindertrack.com/#film"><picture><source media="(prefers-reduced-motion: reduce)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/film.webp"><img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/film-moving.webp" alt="Play the film, 28 seconds: a board as in an airport lists 22 coding agents. Ten of them work on a goal each, one asks and gets its answer from a phone, and all ten goals land on main."></picture></a>

## What is different here

### "Done" needs proof

An agent cannot just say that it is done. It names a command, such as your tests, and **CinderTrack runs that command itself**. You see what passed, who reviewed it, and what nobody has checked. When a file changes afterwards, the proof no longer counts and the agent goes back to work.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/hero-night.webp">
  <img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/hero-day.webp" alt="CinderTrack on a computer and a phone. On the computer a goal is ready: 3 tests passed, no faults found, not tried in the running app, and a button that commits and pushes. On the phone an agent asks which of three pictures it shall take.">
</picture>

### An evening of work lands with one press

Let several agents work at once, each in its own folder. Once ready, one press brings them all into `main`, each tested on top of the last. One that fails stops only itself. It costs no tokens unless something conflicts or fails.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/land-night.webp">
  <img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/land-day.webp" alt="All goals of all projects. Three of them are ready, and a button lands all three: one after the other, each tested on top of the last.">
</picture>

### Five agents in one chat

Ask for subagents: in the first picture, Claude gives work to Codex, Antigravity, OpenCode, Pi and another Claude. Open each beside the chat, or stop it alone.

### The chat and the agent's own terminal are one

Open the agent's own terminal beside its chat: it is the same conversation. Type or answer a question on either side, and it stands on both. For Claude Code, Codex, OpenCode and Antigravity, not on Windows.

### One browser for you and your agents

The app has a browser inside, also on your phone. Switch it on for agents, and they open the page they changed, look, press and type, while you watch. Take over whenever you like.

### Agents draw what is hard to say

A chart, a table, a form or a small page stands right in the chat. Press a button in it, and the agent hears of it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/together-night.webp">
  <img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/together-day.webp" alt="A chat in which Claude has drawn a chart of a market day. Beside it, in the browser of the app, the page it has just changed, with a button to take over.">
</picture>

### Your phone is enough

Answer a question, choose a picture, allow a command, land a goal. The phone reaches your computer over [Tailscale](https://tailscale.com), with no server of ours in between. Or open it to the internet, or your Wi-Fi.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/phones-night.webp">
  <img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/phones-day.webp" alt="Three phones: the list of chats with those that need a decision first, a goal with its proof and the button that lands it, and a question with pictures to choose from.">
</picture>

### A fence, and a ceiling

Put an agent **Behind a fence**. On macOS and Linux, your system itself lets it write only in its folder and keeps your keys out of its reach, so it never has to ask. The network stays open.

Give a goal a share of your week, such as 5%. When it is used up, the agent stops and asks you. So far only with Claude.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/control-night.webp">
  <img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/control-day.webp" alt="On the left the choice of what an agent may do by itself, set to Behind a fence. On the right a goal that has used its cap of 5% of the week and asks whether it may use more.">
</picture>

### And what you would expect

- Close the app, and the agents finish their turn
- Changes, commits and pull requests beside the chat
- Schedules, your other computers over SSH, an API
- A command line, and an app for the terminal that you [build yourself](docs/terminal.md)
- 22 colour themes, 8 styles, 3 layouts, day and night, in 16 languages

<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/looks.webp" alt="One window in eight stripes, each in another colour theme, dark on the left and light on the right.">

## Start

You need [Node](https://nodejs.org) 24 or newer, Git 2.40 or newer, and one coding agent, installed and signed in.

```sh
npx cindertrack start --open
```

Once npm may fetch CinderTrack, your browser opens, already signed in. Choose a project folder, write what you want, and press Enter. For a goal, press the plus in the message box first and choose **Make it a goal**.

The app runs until you press Ctrl+C. For your phone, open **Settings**, **Devices and people**, and press **Open it for the phone**.

Or [download the desktop app](https://github.com/emberlinelabs/cindertrack/releases/latest) for macOS, Windows or Linux.

[Get started](docs/guide/start.md) takes you through the first day.

### From source

```sh
git clone https://github.com/emberlinelabs/cindertrack.git
cd cindertrack
npm ci
npm run try
```

The last command builds and opens the app. [Update it](docs/details.md#update) later.

## What to know first

- **Agents work with your rights.** Without the fence, an agent can do on your computer what you can. New chats therefore ask before they act. [SECURITY.md](SECURITY.md) says what holds and what does not.
- **It is young, and used on macOS and an iPhone so far.** On Linux only its tests have run. Nobody has tried Windows yet.
- **The desktop app for Windows is not signed**: [how to open it](docs/details.md#the-desktop-app).

## Agents it works with

**Claude Code, Codex, Pi, OpenCode, Antigravity, DSH and GitHub Copilot** have been tried.

Aider, Amp, Cline, Continue, Crush, Cursor, Droid, Gemini CLI, Goose, Grok, Hermes, Kilo, Kimi Code, OMP and Qwen Code were added from their makers' documents, and the app says so before you start one. Your own agent can be [taken in](adapters/README.md) too.

## Where to read on

- [The guides](docs/guide/README.md): one short page per task
- [In detail](docs/details.md): how it works, updates, removal
- [In a terminal](docs/terminal.md), and [the API](docs/api.md)
- [When something is wrong](docs/guide/troubles.md)
- [CONTRIBUTING.md](CONTRIBUTING.md) and [CHANGELOG.md](CHANGELOG.md)

CinderTrack has no server and collects no usage data. [MIT](LICENSE). Copyright (c) 2026 CinderTrack contributors
