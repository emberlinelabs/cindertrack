<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/public/icon.svg" width="72" alt="">

# CinderTrack

English · [Deutsch](docs/README.de.md) · [Bahasa Indonesia](docs/README.id.md) · [日本語](docs/README.ja.md) · [한국어](docs/README.ko.md) · [Русский](docs/README.ru.md) · [Türkçe](docs/README.tr.md) · [简体中文](docs/README.zh-CN.md) · [繁體中文](docs/README.zh-TW.md)

**Give your coding agents a goal. Get it back proven.**

CinderTrack runs Claude Code, Codex and other coding agents on your own computer and brings them together in one app: in the browser, on the desktop and on your phone. It is free and open source, uses the agents and plans you already have, and asks for no account.

> [!IMPORTANT]
> ### This app is all vibe coded
> AI agents wrote the code, and a person told them what to build. Expect rough edges. If something breaks, looks odd or is missing, **feel free to [raise an issue](https://github.com/emberlinelabs/cindertrack/issues)**, however small it is.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/hero-night.webp">
  <img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/hero-day.webp" alt="CinderTrack on a computer and a phone. On the computer a goal is ready: 3 tests passed, no faults found, not tried in the running app, and a button that commits and pushes. On the phone an agent asks which of three pictures it shall take.">
</picture>

[**Start in two minutes**](#start) · [Guides](docs/guide/README.md) · [What to know first](#what-to-know-first)

## What is different here

### "Done" needs proof

An agent cannot just say that it is done. It names a command, such as your tests or a measurement, and **CinderTrack runs that command itself**. You see what passed, who reviewed it, and what nobody has checked. When a file changes afterwards, the proof no longer counts and the agent goes back to work.

### An evening of work lands with one press

Let several agents work at once, each in a folder of its own. When they are ready, one press brings them all into `main`, one after the other, each tested on top of the last. One that fails stops only itself. No agent is called unless there is a conflict or a failed test, so it costs no tokens.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/land-night.webp">
  <img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/land-day.webp" alt="All goals of all projects. Three of them are ready, and a button lands all three: one after the other, each tested on top of the last.">
</picture>

### A fence instead of a hundred questions

Tired of pressing "yes"? Put an agent **Behind a fence**. On macOS and Linux, your system itself then lets it write only in its folder and keeps your keys out of its reach, so it never has to ask. The network stays open.

### A ceiling for your plan

Give a goal a share of your week, such as 5%. When it is used up, the agent stops and asks you, and the rest of the week is still yours. So far this works with Claude.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/control-night.webp">
  <img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/control-day.webp" alt="On the left the choice of what an agent may do by itself, set to Behind a fence. On the right a goal that has used its cap of 5% of the week and asks whether it may use more.">
</picture>

### Close the app, the agents go on

Each chat has a process of its own. Close the window, update CinderTrack or let it crash: the agent finishes its turn, and all it did is there when you come back.

### Your phone is enough

Read along, answer a question, choose a picture, allow a command, land a goal. The phone reaches your computer over [Tailscale](https://tailscale.com), a private network of your own, with no server of ours in between. Nothing to install? Then open it for the Wi-Fi you are both in, at home.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/phones-night.webp">
  <img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/phones-day.webp" alt="Three phones: the list of chats with those that need a decision first, a goal with its proof and the button that lands it, and a question with pictures to choose from.">
</picture>

### And it looks the way you like

15 colour themes, 8 styles, 3 layouts, day and night, in 16 languages.

<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/looks.webp" alt="One window in eight stripes, each in another colour theme, dark on the left and light on the right.">

And what you would expect: changes, commits and pull requests beside the chat, agents that hand work to agents of another maker, schedules, your other computers over SSH, a full app for the terminal, and an API. An agent can even build you a table, a chart or a small page inside the app.

## Start

You need [Node](https://nodejs.org) 24 or newer, Git 2.40 or newer, and one coding agent that is installed and signed in.

```sh
npx cindertrack start --open
```

npm asks once whether it may fetch CinderTrack. Then your browser opens, already signed in. Choose the folder of a project, write what you want, and press Enter. For a goal, press the plus in the message box first and choose **Make it a goal**.

The app runs until you press Ctrl+C. To use it from your phone, open **Settings**, **Devices and people**, and press **Open it for the phone**.

New to this? [Get started](docs/guide/start.md) takes you through the first day.

## What to know first

- **Agents work with your rights.** Without the fence, an agent can do on your computer what you can do. New chats therefore ask before they act. [SECURITY.md](SECURITY.md) says what holds and what does not.
- **It is young, and used on macOS so far.** On Linux only its tests have run. Nobody has tried Windows or a real iPhone yet, only browsers of that size.
- **The desktop app is not signed**, and there is no download yet: [build it yourself](CONTRIBUTING.md#build-it).

## Agents it works with

**Claude Code, Codex, Pi, OpenCode, Antigravity and DSH** have been tried. Cursor, Gemini CLI, GitHub Copilot, Goose, Amp, Aider and more were added from their makers' documents, and the app says so before you start one. An agent of your own can be [taken in](adapters/README.md) too, often with a single file.

## Where to read on

| You want to | Read |
|---|---|
| Learn how something is done | [The guides](docs/guide/README.md), one short page for each |
| Know exactly how it works, how fast it is, how to update or remove it | [CinderTrack in detail](docs/details.md) |
| Know what is protected, and what leaves your computer | [SECURITY.md](SECURITY.md) |
| Use it in a terminal, or from a script | [In a terminal](docs/terminal.md), [the API](docs/api.md) |
| Report a bug | [When something is wrong](docs/guide/troubles.md) |
| Change the code | [CONTRIBUTING.md](CONTRIBUTING.md), [CHANGELOG.md](CHANGELOG.md) |

CinderTrack has no server and collects no usage data. [MIT](LICENSE). Copyright (c) 2026 CinderTrack contributors
