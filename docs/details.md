# CinderTrack in detail

What the [README](../README.md) only names. How things are done, step by step, stands in the [guides](guide/README.md).

## Goals end with proof

A goal is a piece of work with an end you can check. Press **Make it a goal** in the message box, in a new chat at its top and in one that has begun behind the plus; or ask from a terminal inside your project:

```sh
npx cindertrack goal "Make the list open in under a second" --wait
```

This one changes the files in your project folder. In the app you can give a chat **A folder of its own** instead, so that your open files stay as they are.

Such a folder begins from the newest code on your server. Files that Git ignores, such as `.env`, come along when a file called `.worktreeinclude` in your project names them, written like a `.gitignore`. A command such as `npm ci` can make each new folder ready: set it under **Settings**, **Projects**, or let the repository bring it as `"setup"` in `.cindertrack/commands.json`, and as `"cleanup"` one that runs before the folder is taken away.

An agent's word is not enough. It names a command, such as your tests or a measurement, and CinderTrack runs that command itself and keeps the result. If the project has no tests, the agent has to say so, and the goal shows it.

When the goal is ready, you look at the changes and either ask for more or press the button that commits, merges and pushes, or opens a pull request, as you set it for the project. This costs no tokens: the agent is called only for a conflict or a failed test. Several ready goals land with one press, one after the other and each tested on top of the last, and what has landed can be taken back. A project can also let small, proven goals land by themselves; that is off at first.

## Levels set how much checking you pay for

| Level | What a goal has to show | Subagents |
|---|---|---|
| Nothing added, the default | Agents open no goals. A chat in which you set one goes up to Frugal; one that a program opens has to show nothing | Any provider |
| Frugal | Tests pass, or a note that there are none | Off until you say yes |
| Balanced | The same, and a review by another chat for changes over 200 lines or 5 files, lock files not counted, and for any change to sign-in, migrations or CI | Any provider |
| Thorough | The same, a review of every change, and another chat that tries to break it | Any provider |

At Nothing added the agent runs as it comes: CinderTrack gives it no goals or skills and says nothing before your first message, but for the commands to an agent that has our tools in its shell. Subagents are the exception: they stay as you set them, and a new installation has them on. Switched off, the agent can still ask for one when you want it, and the mode of the chat says what comes first: in **Auto**, **Never ask** and **Behind a fence** it begins at once, in the others a card asks you. A card comes in every mode if subagents were on when the chat began, or if one would work without the fence its chat has. Your no holds until you write again. Those an agent has of its own, within its chat, need no card. What has a switch of its own stays: the screens that agents build and the pages they open for you, until you switch them off, and tools you switched on yourself, such as the browser.

Change one switch yourself, and the level reads Custom. A goal you set has to pass the tests there too.

**Plan and delegate** has one agent plan a goal and others write its code. Before it can be used you choose a model for whoever plans and for each of those who build, up to five; from then on it is a workflow like those below, and the pencil changes it.

- Whoever plans splits the work, gives each part to the model that fits it, reviews what comes back and returns what is wrong. Not every model has to get a part. The plan stands in the chat, and the work does not wait for your yes to it.
- The goal is ready only once one of those who build has finished a part, and the project's tests have passed. That the agent who planned wrote no code itself, and how well it reviewed, CinderTrack cannot check.
- **Add a review** has one more agent look at the whole change, one that wrote none of it. Without it no independent agent has reviewed the goal.

In place of a level you can lay a **workflow** of your own, on the page Workflow of the settings. It is a row of steps: run a command, measure a number, have another agent review the change or try to break it, ask you, and land. A branch sends a goal one of up to four ways, by what CinderTrack knows itself: how large the change is, which files it touches, whether a check failed before, or what a command of yours says. The first way that fits is taken, and where nobody can tell, it counts as fitting. Branches lie at most two deep. **Try it with** shows which way a change would go before you use it.

- CinderTrack runs the commands itself. What another agent found is that agent's report, and the page says so.
- A step that fails goes back to the agent as often as you allow, then you are asked. A question of the workflow comes once all before it is shown; your yes holds for the files as they were, and is asked for again once they change.
- Each way can land as the project does, or differently. **Merge by itself** needs tests that passed, so a way without a command asks for those of the project. It waits for your press where a command is still red, even one that may go on anyway. Else it waits a minute in which you can say no, and leaves alone what other chats changed too.
- Who reviews a step or tries to break it is up to you: **Any agent**, agents you **Choose**, up to five with model and effort for each, or a **Preset**. Each of them has to show it before the goal goes on, and the goal says how many have. They get no wider permission than the chat has, and where the settings keep subagents to certain providers, another one is asked about first. A preset you delete holds nothing up: then any agent will do.
- **Agent works** says who works on the goal: the agent of the chat as it is, or one you choose with model and effort. A new goal begins with it. A chat that is there already changes to it, and if that is another model, its first turn reads the whole chat anew. When the agent itself opens the goal in the middle of its work, model and effort change with its next turn, but another agent does not take over. Models you compare side by side, and a goal begun with an API key, keep the agent they were begun with. What the chat may do stays as you set it, or goes to the next narrower permission that agent has.
- A skill or MCP server under **Must use** is named to the agent. It takes no tool away, and whether the agent used it cannot be checked.
- **With pictures**, at an agent that tries to break it, has it show what it saw: one to four pictures on the goal, PNG, JPEG, GIF or WebP. A trial that finds nothing counts only with one; a trial that finds faults needs none, so no tokens go into pictures of what is about to change. Files that change later make them old with their proof. A question of the workflow behind it shows them before you answer. If none can be taken, the agent asks you. It is off until you switch it on, and on in **Screens**, a workflow to begin with for changes to what one sees.
- A chat keeps the workflow it began with. Change one in the settings, and new chats get the change.
- With a goal in the chat, **This goal** is looked at first under **Try it with** there: the way the goal takes, what came of each step and how often it failed, with room also as a line back, and what each turn used. Two steps in which any agent or a preset reviews show the same results, for a result does not say which step it was for.
- One chat can have its own: **Workflow for this chat** stands in the list of levels of a new chat and, for one that has begun, in its menu under **More…**. It opens over the chat, drawn as in the settings, with the workflow or the level of this chat, to change it or take another. Nothing holds before **Use for this chat**. Then its agent is told at once, a question of the workflow before is withdrawn, and a goal that is ready for review goes back to its agent. Tests that an open goal had to show stay wanted. While a goal lands, or its landing waits for you, nothing can be changed. `ct` has nothing like it.

A project has its level, and a new chat can have another one for itself alone. When nothing has checked a change, its card says so and offers a review by another agent first. Ask an agent at Frugal for subagents, and the app shows you what it wants to start; with your yes that chat changes to Balanced and they begin.

More checking uses more of your plan. You can set a share at which a goal, or a chat with all its subagents, stops and asks you. These shares are an estimate, and only Claude's can be estimated.

Your plan pays for Claude. An API key that stands in your shell is left out, unless you switch on **An API key may pay** on Claude's page in the settings, under **Advanced**; then each request is billed to it.

When the plan is used up, the message box says until when. A chat that was stopped by it goes on by itself then only if you say so: press **Go on at that time** for this one, or switch on **Go on when a limit ends** in the settings for all, which waits for a day at most.

A Claude chat can also go on with API credits, if you enter an API key. You set the most it may spend, in dollars, and it asks you first unless you change that. The amounts are reckoned from the price list; the provider's bill has the last word.

## How each agent is connected

CinderTrack brings no model and no account of its own. It starts the agent's program that is installed on your computer, as you would in a terminal, and the program speaks with its provider. So you sign in once, in the agent's own way, and the chats here run on the plan or the key you have there. An agent that is missing you add under **Settings**, **Add an agent**.

| Agent | How CinderTrack speaks with it | Sign in with | Limits of your plan | Chats you began outside the app |
|---|---|---|---|---|
| Claude | Anthropic's Agent SDK, which starts your `claude` | `claude auth login` | yes | yes |
| Codex | `codex app-server` | `codex login` | yes | yes |
| OpenCode | ACP | `opencode auth login` | for its plan Go | yes |
| Antigravity | ACP | `agy login` | yes | yes |
| GitHub Copilot | ACP | `copilot login` | yes, or [the credits you enter](#copilot-credits-from-your-company) | yes |
| Pi | `pi --mode rpc` | `pi auth login <provider>` | no | yes |
| DSH | ACP | `dsh web` | no | yes |
| OMP, not tried yet | `omp --mode rpc` | `omp login` | no | yes |
| Hermes, not tried yet | ACP | `hermes model` | no | yes |
| Cursor, not tried yet | ACP | `cursor-agent login` | no | if its program can list them |
| Cline, Crush, Droid, Gemini CLI, Goose, Grok, Kilo, Kimi Code, Qwen Code, not tried yet | ACP | the command on the agent's page in the settings | no | no |
| Amp, not tried yet | a run of `amp` for each message, which tells each step | `amp login` | no | no |
| Aider, Continue, not tried yet | a run for each message, of which only the answer is seen | a key for Aider, `cn login` for Continue | no | no |

- **ACP**, the Agent Client Protocol, is an open way for apps to speak with agents. What an agent can do over it, such as asking before it acts, depends on the agent, and the app offers only what is there.
- **Not tried yet** means: written from its maker's documents or source. The app says so before you start one.
- **An API key** works where the agent's own program takes one. Claude is the exception: a key in your shell is left out unless you switch on **An API key may pay** ([more](#levels-set-how-much-checking-you-pay-for)).
- **Your sign-in stays with the agent's program.** The one exception is OpenCode Go: to show its limits, the app reads OpenCode's key and asks `opencode.ai` itself. [SECURITY.md](../SECURITY.md#what-leaves-your-computer) lists all that leaves your computer.
- **Another agent** that speaks ACP, prints its answer or has only a screen can be added with a command line or a card. [For those who write one](../adapters/README.md): what each way gives, and how each connection is built.

## Several accounts with Antigravity

On Antigravity's page in the settings, **Add…** beside **Account** makes another account and signs it in with Antigravity's own command, in a terminal you see. As long as there is one, nothing else changes. From two on you choose: for all new chats on that page, for one project on the page of the project, and for one chat beside the models in the message box.

- A chat keeps its account to the end, for its conversation lies there. For another account begin another chat. A schedule begins its chats with the account that is set for its project at that time, and one that goes on in the same chat keeps that of the chat.
- Each is signed in by itself. Where one is not, **Sign in** stands at its line on Antigravity's page and in the message box of its chats; chats of the others go on.
- Each account has its own plan under **Usage**. They are never added up. When one is used up, the message box says until when; no chat changes to another account by itself, and nothing offers it. Google asks people not to use the limits of several accounts together, and may suspend Antigravity for sharing or pooling them.
- Agents do not hear of your accounts and cannot choose one. A subagent with Antigravity has the account of the chat it works for if that is one with Antigravity, and else that of the project.
- Each account has a home folder of its own in your data folder. In it lie its sign-in and its conversations; all else leads to your own files, so rules, skills and MCP servers are the same. `GEMINI.md` and `AGENTS.md` of `~/.gemini` are copied there at each start, so change them in `~/.gemini`. Commands an agent runs get your real home folder, in zsh and bash. In another shell they see that of the account, where a new file directly in `~` stays.
- **Remove…** deletes the sign-in and the conversations of the account from this computer. What was said stands in the chats, but they cannot go on.
- Antigravity's own program, and all you start outside CinderTrack, stay with your first account.

Not on Windows. [Claude](#several-accounts-with-claude) and [Codex](#several-accounts-with-codex) can have several too, and no other agent yet.

## Several accounts with Claude

They are added, chosen and removed as [with Antigravity](#several-accounts-with-antigravity), on Claude's page in the settings. A chat keeps its account to the end, each has its own plan under **Usage**, none changes by itself, and agents do not hear of them. What differs:

- Each account is a configuration folder of its own in your data folder, as [Anthropic describes it](https://code.claude.com/docs/en/authentication#log-in-with-multiple-accounts). Your home folder stays the same for everything an agent runs.
- **The same for all accounts:** settings with their hooks and permissions, `CLAUDE.md`, rules, skills, subagents, commands, output styles, themes, keys and plugins. What you change with one of them, **Always allow** too, holds for all.
- **MCP servers** and the folders you trust are taken over from your own account when a chat starts. One you add in the terminal of another account stays with that account, so add it on Claude's page or in your own `claude`. You sign in to a server once for each account.
- **Apart** are the sign-in, the conversations, the history and what Claude remembers by itself.
- A token, a cloud provider or a helper for keys in your shell or your settings of Claude pays for no chat of another account. Only an API key does, for all accounts, if you switch on **An API key may pay**. An address in `ANTHROPIC_BASE_URL` holds for all.
- Two sign-ins to the Claude Console without an API key are kept apart here. With `CLAUDE_CONFIG_DIR` alone they are not.
- **Remove…** also signs the account out, with Claude's own command. Conversations you begin in a terminal with another account are not listed in the app.

Not on Windows.

## Several accounts with Codex

It works as [with Antigravity](#several-accounts-with-antigravity): **Add…** beside **Account** on Codex's page, the choice from two accounts on, a chat that keeps its account to the end, a plan for each that is never added up, and agents that do not hear of it. OpenAI lets a person have more than one ChatGPT account, and forbids getting round its limits. So nothing here changes the account when a plan is used up.

- Each account has a Codex folder of its own (`CODEX_HOME`) in your data folder, with its sign-in, its conversations, the memories Codex keeps by itself and its sign-ins at MCP servers. Sign in to such a server once for each account, in a terminal: `CODEX_HOME=<its folder> codex -c 'mcp_oauth_credentials_store="file"' mcp login <server>`. The folder is named in the line that signs the account in.
- `config.toml` with the MCP servers, profiles, `AGENTS.md`, rules, hooks, skills, agents, prompts and plugins are those in `~/.codex`, for every account. What you allow for good or change with one holds for all. Plugins that come with a ChatGPT sign-in belong to the account.
- A hook you trusted in Codex runs with every account, as long as it has not changed.
- An account is always a sign-in at OpenAI. A `model_provider` in `config.toml`, `CODEX_ACCESS_TOKEN` and `CODEX_API_KEY` count for your first account alone. A profile with a provider of its own still uses that one, and `forced_login_method` and `forced_chatgpt_workspace_id` hold for all: Codex signs an account out that does not fit them.
- A task for Codex Cloud runs with the account that is set for the project you choose there, or for all.
- **Remove…** signs the account out with Codex's own command and deletes its folder. Your files in `~/.codex` stay.
- `codex` in your own terminal stays with your first account. A chat begun there is found as before.

Not on Windows.

## Copilot credits from your company

When a company gives you Copilot without a budget for each person, GitHub only says that there is no limit, so **Usage** has no share to show. Open **GitHub Copilot** in the settings and enter how many credits you have at **Credits a month**. The field is there once GitHub has said so, for which **Ask how much is used** above it has to be on.

- From then on the month stands at the foot of the list and under **Usage**, like any other limit. It begins anew on the first of each month, at midnight UTC. The days before you entered it count too.
- What counts is what your chats in CinderTrack used, by Copilot's own count. What you use in an editor, on github.com or in `copilot` itself is missing, and so is what a chat used that you deleted for good.
- At 100% nothing stops. That is for your company and GitHub to decide.
- Where GitHub names a limit of the month itself, that one counts, and the field is not there.
- Empty the field, and the month is gone again.

## Side questions and long chats

**Ask a side question…** in the menu of a chat asks about it without entering it, also while the agent works. A small chat of its own answers, and the turn goes on untouched. Ask on as often as you like, and add pictures.

- It only answers and changes nothing. An agent that cannot be held to that asks you before it acts. Beside one at work that can be held to neither, the question waits for the end of the turn.
- **Put into the message** takes the answer over, **Open as a chat** makes a chat of it, and **Drop** throws it away.

A chat that has filled its context is compacted: its agent writes a summary and goes on from there. Claude can write it before, in the background. Switch on **Write the summary before the context is full** under **Settings**, **Chat**, and it goes on after a few seconds; what was said since the summary stays word for word. That reads the chat once more and uses a little more of your plan, so it is off at first. It holds from the agent's next start on.

## Agents go on without the app

Each chat has a process of its own. Close the window, stop CinderTrack or update it, and the agent finishes its turn; the next start picks up everything it wrote in the meantime. When your browser or phone loses its connection, what you send waits there and goes out once the connection is back.

The computer has to stay on. CinderTrack keeps it awake while agents work, but a laptop with a closed lid still sleeps.

## The agent's own terminal beside its chat

Claude Code, Codex, OpenCode and Antigravity can run in a terminal beside their chat, on the same conversation. In the menu with the three dots of the open chat, choose **Open the agent's terminal**. What you type there stands in the chat, and what you send in the chat stands there. A question can be answered on either side, and closes on the other. Close the terminal whenever you like: the chat goes on.

- It opens once the turn that runs is over. Closed in the middle of a turn, it goes from the screen at once, and its program ends with the turn. It stays when you close the browser, and when CinderTrack starts anew.
- Model, effort and permission hold on both sides. For Claude and Antigravity, another model, effort or permission chosen in the chat begins the program anew, with what stands in its box.
- What Claude's program shows only itself, such as `/config` or a sign-in, you answer there; the chat says so.
- What a subagent of Claude or Antigravity asks stands in the chat alone. Work that Claude does behind its turn is stopped in the terminal, with `/tasks`.
- If you go back to an earlier message in Claude's terminal, the chat still shows what stood after it.
- Model, effort or mode chosen in OpenCode's terminal reach the chat with the next message you write there.
- While Antigravity's terminal is open, an answer comes into the chat when it is whole, not letter by letter.
- With `/resume` or `/new` the terminal goes to another conversation. The chat says so and does not follow. After `/clear` in Claude it does.
- Not for a subagent, a chat behind a fence, a chat paid for by key, and not on Windows. Pi and OMP open a copy of the chat instead, other agents nothing.

## What a project brings along

A folder can hold things that start by themselves: hooks, MCP servers, plugins, quick commands. CinderTrack asks you once for each project whether you trust them, and again when one of them changes. Until you agree, none of them runs. An agent that cannot leave them out is not started there.

## Your other computers

Under **Settings**, **Devices and people**, name a machine as you would after `ssh`. After your yes, a CinderTrack of its own is put there over that connection, with a Node for it where the machine has none that fits. It lands in `~/.cindertrack`, needs no root, and changes nothing else there. Its chats and goals then stand in the same list as your own, and its agents go on when the connection breaks.

The Node that goes along runs on macOS 13.5 and Linux with glibc 2.28, or newer. On Alpine and on other processors than x64 and ARM, install Node 24 there first.

That machine may be a Windows with WSL. CinderTrack then goes into a Linux of it, asks which when there are several, and does everything in there. The Windows needs its own OpenSSH server, the Linux none. This was tried with a simulated Windows only, and not on a real one yet.

The agents of that machine stand under its name. You install one and sign it in from here: its own command runs in a terminal over there. The sign-ins of this computer stay where they are. Some agents wait on their own computer until your browser comes back from the sign-in. A browser on this computer finds its way there by itself. From a phone, copy the address at which it stops into the field under the terminal.

Where nothing may be put on that machine, choose **Over ssh alone** for it. Agents then run on this computer, with the sign-in you have here, and read, edit and run commands over there through the connection. Nothing of CinderTrack is put there, and Node is not needed. They wait while this computer sleeps. Goals, worktrees, schedules and commits from the app do not work there yet, and only agents that can do without their own tools are offered. You can change the way later in the menu of that computer.

## Other people

Under **Settings**, **Devices and people**, you can invite somebody to a CinderTrack of their own on your computer, with their own projects, chats and sign-ins of agents, and share single projects with them. This does not work on Windows.

**It keeps you apart, but it locks nobody in.** A guest's agents run as your account on this computer and can read your files. Invite only people you would hand this computer to, unlocked.

## Schedules

A schedule starts an agent at a set time, when a check of a pull request fails, when somebody asks you for a review, or when a program calls it. If a command you put before it fails, no agent starts and nothing is spent. Schedules run only while CinderTrack runs and the computer is awake.

You can also ask an agent for one, such as "remind me tomorrow at 9". It proposes the schedule, and nothing runs until you agree. Agents can do so in every chat where goals or delegation are on, not as subagents and not on a computer that is worked on over ssh alone.

## Screens that agents build

An agent can show you a table, a chart, a form or a small page inside the app instead of describing it. With Claude you see it grow while it is still being written. It can refresh itself from a command after the agent has finished; you allow each command once, word for word.

In the chat it is a card: press **Open**. With a mouse, the arrow beside it opens the screen in your computer's browser, over the whole window. The same stands in the menu of the screen.

## What only the style Linen shows

Under **Settings**, **Appearance** you choose a **Style**. Most styles change how things look. **Linen** also shows more, drawn from what the app knows anyway; another style hides it again and loses nothing:

- Press the share of the context in the message box to see what fills it, how it grew with each turn and when it was compacted. Claude and Copilot say what the parts are; with the other agents you see the whole.
- The pill at the top of a chat counts what runs and what waits for you. Press it to answer from there.
- After an hour without you, the page of a new chat says what came to an end meanwhile.
- **Flow** also shows where the time went, what decided the end, and under **Steps** and **Usage** each step and the cost of each turn.
- **Usage** also shows who used it, how much came from the cache, which tools were used each day, and any days you choose.
- **Changes** has **Turns**: what you asked for, what each turn changed, and the ways back to before it. Above the worktrees stand the files that several of them change, with the conflicts first.
- An opened "Worked for" says on what the time of the turn went. With four subagents or more, each is a square over the message box. A goal that went back shows who did what in each round, and a schedule how long its last runs took.
- **Find a chat** shows the key beside what has one.

## What stays on your computer

CinderTrack has no server and collects no usage data. Everything it keeps is in `~/.cindertrack`: your chats and settings, attached files, and the folders in which goals work. `CINDERTRACK_HOME` names another place, `CINDERTRACK_PORT` another port. In your repositories it adds branches named `feat/…`, `bugfix/…`, `goal/…` and hidden Git references under `refs/cindertrack`, which let you undo a turn. The names of the branches are a setting of the project.

Your agents send your prompts and code to their own providers, as they do without CinderTrack. [SECURITY.md](../SECURITY.md#what-leaves-your-computer) lists every call the app itself makes, such as the one to npm that fetches Anthropic's library for Claude.

## How fast and how heavy

With the chats of a year: 1,200 of them, one of 500 MB, and 20 agents at work.

<!-- measured -->
|  |  |
|---|---|
| List on a phone with a slow line, second opening | 943 ms |
| Chat of 10,000 rows on that phone | 295 ms |
| From an agent's word to the screen, 95 of 100 | 134 ms |
| Memory of the server | 224 MB |
| Memory of each agent's keeper | 66 MB |
| At rest with 20 chats open, of one processor | 0.6 % |
| Measured | 2026-12-25, Apple M5 |

`npm run measure` in a copy of [the source](https://github.com/emberlinelabs/cindertrack) repeats it on your computer.

## Update

When a new version is out, a card in the top corner says so. Press **Update** there or under **Settings**, **System**, or run `npx cindertrack update`. npm fetches it, it is tried with a copy of your data, and then it takes the place of the one that runs. Agents at work go on. If it breaks in its first minute, the version before it comes back by itself; later, **Go back** does the same.

On Windows, and for a version that is not from npm, do it by hand:

```sh
npx cindertrack stop
npx cindertrack@latest start --open
```

If you installed it with `-g`, run `npm install -g cindertrack@latest` after stopping it, then `cindertrack start --open`.

From source, stop it, then run `git pull`, `npm ci` and `npm run try`.

An older version opens data to which a newer one has only added, and refuses data that were changed beyond that. So before an update changes the shape of the database, CinderTrack makes a copy of it in `~/.cindertrack`, such as `cindertrack-v17.db`, and keeps the last two. To go back, stop CinderTrack, wait until no agent works, and put the copy in the place of the database:

```sh
cd ~/.cindertrack
mkdir newer
mv cindertrack.db* newer/
cp cindertrack-v17.db cindertrack.db
rm -rf versions
```

Then start the older version. The newer data stay in `newer` until you delete that folder. What was said since the update is missing in the copy, and chats you have deleted since are still in it.

## Remove

1. Run `npx cindertrack remove`. It ends everything, agents and terminals too, takes back the start at login and the address for the phone, and says what stays. It deletes nothing.
2. Delete `~/.cindertrack`, also on other computers you connected, after the same command there. This deletes your chats, and any work in a goal's own folder that was not committed.
3. In each project, clear what Git still remembers. Branches named `feat/…`, `bugfix/…`, `goal/…`, or as you set it for the project, stay until you delete them:

```sh
git worktree prune
git for-each-ref --format='delete %(refname)' refs/cindertrack | git update-ref --stdin
```

Those refs hold the files before and after each turn, what you discarded or put aside, and what a goal landed, so that all of it can be shown and brought back. They belong to no branch and are never pushed, but `git log --all` and programs that draw all refs show their commits.

If you installed it with `-g`, also run `npm uninstall -g cindertrack`. Quit the desktop app and delete it like any other; on macOS it leaves `~/Library/Application Support/CinderTrack` and `~/Library/Preferences/app.cindertrack.desktop.plist` behind.

## The desktop app

It is the same app in a window of its own, with a Node of its own inside. [Download it](https://github.com/emberlinelabs/cindertrack/releases/latest): `.dmg` for macOS, `arm64` for Apple silicon and `x64` for Intel, `.exe` for Windows, `.AppImage` or `.deb` for Linux. Or [build it yourself](../CONTRIBUTING.md#build-it).

On macOS it is signed and was checked by Apple: the first time, macOS only asks whether you want to open what came from the internet. On Windows it is not signed: press **More info**, then **Run anyway**. Up to 0.2.0 the Mac app was not signed either; there, open **System Settings**, **Privacy & Security**, and press **Open Anyway**. Nobody works with the builds for Windows and Linux yet: they were only started and updated on computers of GitHub. On Windows no terminal opens in it so far.

It brings its own newer version. Within an hour, or when you press **Check now** under **System**, it hears whether one is out, downloads the file for your system, and offers **Restart to update** in a card in the top corner and under **System**. **Download new versions automatically** switches the download off; then a button is there instead. What happens to agents at work depends on the system:

| System | How it changes over | Agents and terminals |
|---|---|---|
| macOS | The app is replaced where it lies, also when you only quit | Go on |
| Windows | The installer runs without a window | End. The app asks first when agents are at work |
| Linux, `.AppImage` | The file is replaced where it lies | Go on |
| Linux, `.deb` | The package is installed, and the system asks for your password | Go on |

A download that is not the published file is thrown away. If something fails, the app says why and stays as it is. Version 0.2.1 and older cannot do this: install a newer one by hand once.
