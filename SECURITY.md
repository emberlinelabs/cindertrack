# Security

This page says what CinderTrack protects, from whom, and where its protection ends. It describes the code on the branch `main`.

CinderTrack starts programs on your computer and lets a browser steer them. Whoever gets in can do what you can do there: read your files, open a terminal and run commands. So the way in is what it guards most.

## Who is kept out

| Who | How |
|---|---|
| Somebody else on your network | The app listens on `127.0.0.1` only. Other devices reach it through your Tailscale network, if you switch that on, through a proxy you set up, or [over Wi-Fi](#the-way-in-over-wi-fi) in the networks you open it for |
| Anybody on the internet | Finds nothing, unless you open it [from anywhere](#the-way-in-from-anywhere). Then they see the page that asks for a code, and get in only when you say yes |
| Somebody in your Tailscale network | Sees the page that asks for a code, and gets no further without one |
| A web page open in your browser | Requests that name a foreign address, or come from a page at one, are refused before anything else happens. Only a plain link may open the app. This also stops a foreign name that points at your computer |
| A program with an API key | Reaches only `/api/v1/`, and there only the places the key names and the goals and chats it began |
| A page an agent made | Runs in a closed frame; what a browser leaves open is described below |

## How signing in works

There is no password. A code signs one device in, works once and ends after five minutes or eight wrong tries. The code that invites another person lasts fifteen minutes. You get one from a signed-in device, from `npx cindertrack pair`, or on the screen when you start the app. When you open an agent's screen from the desktop app in your browser, the app puts such a code behind the `#` of the address, so that your default browser is signed in as a device of its own. The program your system opens web addresses with gets to see it. A browser that is signed in already does not use it up, and then it is good until its five minutes are over. A page of an agent cannot ask for that.

- A browser keeps its sign-in in a cookie that scripts cannot read and that other sites cannot use. The database holds only a hash of it.
- A device that has been away for 90 days is signed out.
- Under **Settings**, **Devices and people**, you can sign out one device or all others. It takes effect at once.
- Every device of yours has full rights. People you invite have devices of their own, and what those reach is described below.

The command line signs in differently: it reads a secret from `door.json` in the data folder. The secret changes with each start.

## The way in from anywhere

It is off until you press **Open it to the internet**, and the page of devices says so for as long as it is open. Take it only if the phone cannot have Tailscale: inside your own Tailscale network nobody else finds the address at all. It is the public address Tailscale gives your computer, called [Funnel](https://tailscale.com/docs/features/tailscale-funnel). What goes over it is encrypted up to your computer, so Tailscale cannot read it. The address is no secret, because the names of such certificates stand in public lists. So CinderTrack expects anybody there:

- **Whoever is not signed in** gets the page that asks for a code, with its files. These are the same for everybody, and tell which version you run. Everything else gets one and the same answer, which names neither the computer nor what is on it.
- **A code alone lets nobody in.** The new device shows two words. Wherever you have the app open and signed in, it asks you whether the one with these words may come in. `ct` asks on its page **Phone and devices**, and `npx cindertrack pair` where you ran it. No notification is sent for it. The question ends after five minutes. There are never more than three at once, and each uses up a good code.
- **Ten wrong codes within an hour** close this way for new devices for an hour. Somebody who wants to annoy you can keep it closed like that. Whoever is signed in notices nothing, and the other ways in stay open.
- **Only your own pages come in.** Programs with a key, calls of schedules, agents and people you invited are turned away, whatever they show.
- **A crowd of strangers does not shut you out.** All of them together get 100 answers and lines at once, and the next one is cut off. Who is signed in is not counted. A new device may have to wait then.
- **Closed, it is closed at once.** Open lines are cut, and CinderTrack lets nobody in from there, even if Tailscale cannot be reached or still leads there. If you opened a Funnel by hand, nobody gets in through it until you press **Keep it open**.

Tailscale marks each request that came through Funnel, and takes away such a mark when a visitor sends it. While this way is open, a request at the address that does not show that it comes from your Tailscale network counts as one from outside. So does all that a proxy of your own brings from outside that network, also from your home network. Until you close this way, that proxy lets in your own signed-in pages alone: a new device waits for your yes, and programs with a key, calls of schedules and guests do not get in through it.

**All this needs Tailscale 1.72 or newer**, and with an older one CinderTrack does not open this way. An older one marks nothing and hands on any name a visitor gives, so a request can look as if it came from this computer itself. If you open a Funnel by hand there, anybody on the internet may come to the door of your own network: a code alone lets a device in, and a key a program. The same holds for Funnel with `--tcp`, whatever the version, and for a CinderTrack from before this way was there, should an update go back to it while the way is open. So do not open a Funnel by hand in these cases. The app warns you when it sees one.

**On an iPhone** the app on the Home Screen signs in with a fresh code that the page in Safari leaves for it in a cookie. From outside, that code is worth what every other is worth: a question. A code cannot prove which phone it lies on, so whoever got hold of it would otherwise be in. You can answer in Safari on the same phone.

**What stays open:** a yes to the wrong device lets a stranger do all you can do, so compare the words. And a fault in this door could be found by anybody, not only by who is in your network. Close it when you do not need it.

## The way in over Wi-Fi

It is off until you press **Open it in this Wi-Fi**, and then open only in that network, which is known by the card of its router. In any other one, and where the router cannot be told, it closes by itself within half a minute, with all its lines. It listens at the one address your computer has there, not at those of a VPN or of virtual machines.

**This way is not encrypted.** Whoever is in the same Wi-Fi and listens can read what goes by: your chats, files, what you type into a terminal. That alone does not let them act:

- The picture you scan holds a secret beside the code, which stays behind the `#` and is never sent. Both sides make the key of the sign-in from it. A code that is typed does not work there.
- Each request is signed by itself and taken once. A cookie or a request that was overheard is worth nothing a second time, but for a picture or a file your phone has fetched: the same address can be fetched again for up to two days, a whole project too if you downloaded one.
- Only your own pages come in. Programs, agents and people you invited are turned away, whatever they show.
- What is a way in or worth money to whoever reads it is not done over Wi-Fi: codes and invitations, API keys, the keys of schedules and webhooks, a provider's key, and variables of the environment. The app says so, and you do it on your computer.

**Somebody who does more than listen can get everything.** Who sends words of their own into the line, or puts themselves between phone and computer, as is possible in many home and office networks, can hand your phone a page of their own and then do all you can do, on this computer too. So open it only where you trust everybody who has the password. In a café or a hotel take Tailscale.

## People you invite

Somebody you invite gets a CinderTrack of their own on your computer. **This keeps the two of you apart. It does not lock them in.** Their agents and terminals run as your user account, so invite only somebody you would hand this computer to, unlocked.

Through the app, a guest can:

- see and change their own projects, chats, goals, schedules, terminals, devices, keys and settings
- work in the projects you share, and see all files, branches and commits there, but not your chats
- see your name, the name of the computer and the paths of the projects you share
- open in the built-in browser whatever this computer reaches, such as programs on its own ports and devices in your home network. Their agents open only what the guest allows

Through the app, a guest cannot see or change your other projects, other guests, your devices, the way in for phones, the start at login, your other computers or the iOS simulator.

**With a command, in a terminal or through an agent, a guest can do everything your account can.** They can read your files and the data folder of CinderTrack with the sign-ins in it, and get into your own CinderTrack with full rights. Inviting them without a terminal, or with agents that always ask, does not change this: the guest is the one who answers, and can add any program as an agent. Both help against slips, not against intent.

- Their agents use sign-ins of their own. From your environment they get little more than the search path, the language and the address of your proxy, with a password if it holds one. Your keys are not passed on.
- You see the names of your guests, how many devices they have and how many of their chats are at work. The app does not show you what they work on, but you can read their folder, as they can read yours.
- When you take a project back, it leaves their list and their agents and terminals in it are ended.
- **Take off** signs out all devices of a guest and ends their agents and terminals at once. If this cannot be written down, as on a full disk, the app says so: until it is, a restart would let them in again. A program they started apart from these goes on, and what they copied stays with them. If in doubt, sign out all your devices and change your keys.

## What an agent may do

An agent runs as you, with your files and your environment. **CinderTrack does not lock it in**, unless you choose [Behind a fence](#what-the-fence-holds). What holds it back is the permission mode of its chat, and the agent's own program carries that out:

- New chats begin with **Ask first** where the agent offers it. Reading needs no permission, and neither does a command that only reads inside the project, such as `ls src`, `grep -rn word .` or `git diff`. The list of these is short, and each is known with its options. Asked about are all others: one that writes, starts something, follows a link out of the project, names a file that usually holds keys (`.env`, `*.pem`) or one that a rule of yours closes, searches a folder in which it would open such a file, or holds a sign that is not fully understood. `git` counts as reading only while the repository's own settings and hooks start nothing you have not agreed to.
- **Edit files** asks only for commands, and lets those through that move or delete files of the project. With Codex a command runs without asking as long as it stays within what Codex's own sandbox allows, and asks to get out. **Auto** leaves the decision to the agent. **Never ask** allows everything.
- Some agents cannot be held back at all. The app says so on their page in the settings.
- A chat that was begun in DSH's own program keeps the permission it was begun with, whatever is chosen here. CinderTrack continues it only with that one and says so otherwise.
- OMP asks before it changes or runs something, except under **Never ask**. It never asks before it reads a file, also one outside the project or in CinderTrack's own folder. What its own settings allow it does without asking, whatever is chosen here.
- **Hermes** asks before edits, but of commands only before those it finds dangerous itself: all others run without asking, also in **Ask first**. Even a command it finds dangerous may run without your yes: by Hermes' own setting `approvals.mode`, which is `smart` unless you change it, one of its models may allow it, and with `off` nobody is asked. CinderTrack does not change that setting; with `manual` they come to you, but for what you have allowed for good in Hermes itself. What Hermes does ask about a command no rule here allows. An edit it asks about goes through without you only where a file rule you wrote allows it. With **Edit files** it also edits in the temporary folder of the system without asking. A chat that was made in Hermes itself never asks before an edit, also outside the project. CinderTrack does not continue such a chat with **Ask first**, and says so. Under **Never ask** CinderTrack says yes, each time for once, to edits and to what Hermes would also take a yes for the whole session to: commands and scripts it finds dangerous, also those that run in the browser, what it does on your screen with mouse and keyboard, changes to the settings of SSH and to what your shell runs when it starts, tools a plugin has a rule for, and calls of an MCP server you marked as untrusted, within its spend limit. What such an act does in the end, a click that buys something too, Hermes does not say. The rest still comes to you: paying with a saved card, a call past the spend limit of a server, a subscription to events, a new connection, a question of an MCP server, a change to files that instruct agents, the few commands Hermes wants a yes to each time, and a warning about what a model costs. So does whatever is asked while no turn from CinderTrack runs, or while one waits behind another turn, for example because you work on the same chat in Hermes itself.
- What you always allow is listed on the agent's page, and you can take it back. Some rules only the agent itself can take back, and the list says which.
- **Sign out…** on an agent's page runs the agent's own command, after a question and in a terminal you see. The sign-in is that of your user account, so the agent is signed out in your own terminals too. Any device of yours can do it, and a program with a key cannot.
- **Several accounts with Antigravity** each have a folder below `accounts/` in your data folder, with the sign-in in a plain file that only your user account can read, as Antigravity writes it where there is no keychain. The keychain of your Mac is left out of that folder, so nothing done there reaches your first sign-in. Agents are kept from it like from the rest of that data, also the agent whose account it is. This holds back their own tools. **Behind a fence** the system also hides the other accounts in that folder. Your first sign-in is hidden from nobody there where Antigravity keeps it in a file, as on Linux. In the other modes a command runs as you and could read them all. No agent is told that there are other accounts, and no tool of ours takes one.
- **Several accounts with Claude** each have a folder there too. On a Mac their sign-ins lie in your keychain, in an entry for each folder, and elsewhere in a file only your user account can read, as Claude writes it. CinderTrack never reads them. What Claude keeps of a chat in that folder, such as its plans and memories, is open to the chats of that account; its sign-in, your first one in `~/.claude` and the other accounts are closed to Claude's own tools, and **Behind a fence** your first one and the other accounts are closed to its commands as well, but its own folder is not. A program that runs as you can ask the keychain. When you remove an account, Claude's own command signs it out.
- **Several accounts with Codex** each have a folder below `accounts/` too. Their sign-in lies there in a file that only your user account can read, or in the keychain if your `config.toml` says so; that at MCP servers always in the file. In every mode but **Never ask** the sandbox of Codex keeps the commands of a chat from the sign-ins of the other accounts, and those of a chat with another account also from your first one in `~/.codex`. Behind a fence a chat can read the folder of its own account, sign-in included, as it can read `~/.codex` without accounts. All accounts share your `config.toml`, rules and hooks, so what one chat is allowed for good holds in all.

An "always" you give over a question allows exactly the words the question showed, or the rule it named in full. A line of several commands is one whole. For one simple command the question also offers its beginning, such as all that begin with `npm test`. That never covers a line with `;`, `&&`, `|`, a redirect or a substitution, and is not offered for programs that run others, such as `sh`, `sudo`, `env` or `npx`. Mind what such a rule means: `npm test` runs what `package.json` says, and an agent that may edit that file decides what it is.

CinderTrack's own data folder, `~/.cindertrack`, holds the way into the whole app (`door.json`), keys and your other chats. It is closed to agents where their program lets us say so, apart from what they are given: the folders of goals and chats, attached files and skills. On the screen it is closed as well, but for the folders of goals and chats and what was attached or saved there: that opens from the chats of the same project, only to read, and as a page in the browser of the app.

- **Codex** cannot read, list or write there with anything, a command included, in every mode but **Never ask**. The sandbox of your system sees to it. A Codex too old to know such rules still can.
- **Claude, OpenCode, Pi and GitHub Copilot** cannot open or change its files with their own tools, in any mode. Where Claude or OpenCode may only read or plan, a command that names a place in it is refused too.
- **DSH** cannot open or change its files with its own tools or those of its servers, in any mode. A command that names a place in it is refused too, in every mode but **Never ask**, for DSH runs commands in its sandbox without asking anybody. Not seen is what a script reads, a search from a folder above finds, or a pattern (`~/.cinder*`) or a variable stands for: only **Behind a fence** keeps those out.
- **Other agents** that ask before they open a file are refused it without a question to you. What they open without asking, CinderTrack does not see.

A command can still get there in other ways: a script that reads the file, a search through a folder above, such as your home folder, or any command where you allow all of them.

Under **Settings**, **Permissions and tools**, you can write rules of your own: allow, ask or refuse, for how a command begins or for files, in one project or in all. Refuse goes before ask, and ask before allow. They are looked at whenever an agent asks, so:

- in **Never ask**, and for whatever an agent does without asking, no rule holds. Reading a file with the agent's own tool is mostly such a thing
- what you allowed in an agent's own program, or as a rule of its own that its page lists, is not asked about any more, so a rule here does not take it back. The page of Claude and of OpenCode shows and changes the rules in their own files, for you and for a project; those hold in their terminal too
- to refuse `git push` finds it also behind `cd x &&` or in `sh -c`, but not in a script the agent writes and then runs. It helps against slips, not against intent

They also hold for commands that CinderTrack runs in an agent's place: in a terminal it opens, one of your quick commands it calls, a proof of a goal, the tests it named when these run again for a landing, and what keeps a surface up to date. That is so in **Auto** too, and whatever you allowed before the rule. A refused command does not run and the agent is told why. One that wants to be asked waits for your yes each time; for a landing the yes to the proof counts, and for a surface one yes counts until its command changes or a newer rule speaks of it. What a surface was refused you can still allow there yourself. In **Never ask** no rule holds here either, because the agent can run the same by itself. Behind a fence they hold only for terminals, which stand outside it.

Rules are for agents. They do not stop what you type into a terminal, a button you press on a surface after you allowed its command, or what you set yourself: the command that tests a project, those you wrote into a workflow, the one after a landing, those for new folders and the one before a schedule. An agent that has the project's own tests run runs your command, so no rule stops that.

Before an agent begins with a goal it may ask on one card for commands it will need. Those you tick run without another question, letter for letter, in the folder of that goal, for the chat that works on it and not for its subagents, until the goal is over. A rule of yours that refuses such a command or wants to be asked goes first. The card allows nothing where the chat only reads or plans, and nothing behind a fence. If nobody answers for ten minutes the agent begins with what it recommends, and none of the commands is allowed by that.

An agent that wants a command run as proof of a goal needs the same permission as for running it itself. In a mode that asks, you allow that exact command for the project.

A project can let goals land without your press, under **Land without me**. It is off at first, for each project by itself. With it on, a text from a stranger that misleads an agent can get code into your local branch, if that code passes the tests its goal was proven by, which may be only those of what was changed (all of the project's tests run only when new work is merged in first), and stays within the rule: the files it must not touch, its size, and that another agent has read it, where you ask for that. Nothing is pushed that a press would not push, a goal begun with an API key never lands by this rule, each waits a minute in which you can say no, and what has landed can be taken back. Name in the rule every file that decides what runs, such as `package.json` and what your tests start. A workflow of your own can let one of its ways do the same with the step **Merge by itself**, in every project that uses it: there its conditions take the place of the rule, so lead changes to such files another way. The tests, the minute and the other guards stay.

An agent can end its own goal after you have written in its chat. If something is not merged or has changed since it was shown, the agent is told so once and then decides. That closes a card and moves no code. Whether your words meant yes is the agent's reading of them; one press reopens the goal.

Where you let the agent commit its goal, it does so with the permission its chat has, and is told to merge and push nothing. CinderTrack then looks: if a file differs from what you saw, is left out, or was committed beside it, nothing is merged, and the goal says so. Hooks of the project run with those commits as with yours.

Subagents that an agent starts get no wider permission than the agent has. With subagents of any provider, as for a new user and at Balanced and Thorough, an agent may call any other that is installed and signed in here, which uses the plan of that one; the settings can keep it to its own kind or to those you choose. With subagents switched off, a card asks you first, but for a chat at Nothing added in **Auto**, **Never ask** or **Behind a fence**: there the agent is told to call one only when you want it, and nothing holds it to that. A chat behind a fence still asks about a subagent that would have none, and a chat that began with subagents on asks in every mode. What a subagent asks permission for is asked of you, not of the agent that started it. Under **Settings**, **Workflow**, you can let that agent answer instead: **Agents may give subagents permission**, off at first. Then an agent in **Auto** or **Never ask** says yes or no, each time for that one act. What a rule of yours refuses stays refused, and you are still asked about what a rule of yours wants to be asked about, what names a file such a rule speaks of or one that is closed to agents, a change that does not say what it changes, what is too long for the agent to be shown whole, what a subagent asks that may only read or plan, and what CinderTrack itself asks. With rules for files, that goes for every search and every command that cannot be read with certainty too. A script that opens such a file, or a command that copies the whole folder above it, is not seen. What the agent leaves without an answer comes to you, and then only you can answer it. An agent that asks you itself never answers for its subagents. A text from a stranger that misleads a subagent may mislead the agent above it too, so leave this off where agents work on such texts. A new user has subagents switched on, as many at once as an agent asks for. Where you switch them off, some agents still bring subagents of their own that CinderTrack cannot switch off. The settings name those.

Agents reach your other chats only if you allow it, under **Settings**, **Permissions and tools**: not at all, to read them, or to write to them too. They stay within their project unless you open that wider, and a project that is closed itself stays closed to all others. A message from an agent is marked as one, for you and for the agent that gets it. It answers no permission and no question. You are asked before one goes to a chat that may do more without asking than the chat it comes from, and after five that an agent has sent without a word of yours.

There you also decide whether agents may open terminals. A command they run there needs the same permission as one of their own: in a mode that asks, you see it first, and a chat that only reads runs nothing. An agent types only into terminals it has opened. It reads yours only if you allow that as well, and what stands in them then goes to its provider. What such a terminal runs goes on after the turn, until you or the agent end it. The same holds for a development server of the project: you have agreed to its command first, the agent needs its permission for it as well, and it ends only one it started itself.

An agent may open a page beside its chat for you to see: the changes, a file, a terminal, the browser, a simulator, Flow, Usage, goals or a screen of its own. Under **Settings**, **Permissions and tools** you choose whether it does so never, when you ask, or whenever it helps. **When you ask** is what the agent is told; only **Off** takes the tool away. There is no name by which it could open the settings, a question for a permission, what lands a goal or the message box, and it presses nothing for you. A look it suggests changes nothing until you take it, and can hold only how the app looks.

The built-in browser keeps agents away from CinderTrack itself, from what the agents' own programs listen on, from your home network and from programs of other projects, until you allow an address. A program is of the project if it was started in its folder, in that of one of its chats that is not archived, or in a Git worktree of it, also one the agent made. A worktree counts only if its own `.git` file names this repository as well. It does not count if it lies in or around the folder of another project or of a chat there, also one that you archived or took off the list; if it is as wide as your home folder; or if it is outside of what you may open. A project that is itself a worktree or a submodule gets none. An agent that may write in the `.git` of the project and in some other folder can still make that folder look like such a worktree. The browser hands a page only files from the folder the chat works in. An agent that may run commands can still reach all of these with a command.

Text from outside, such as an issue or a web page, can mislead an agent. CinderTrack marks what starts a schedule from outside as information and not as an order, but no such mark is certain to hold. Do not let an agent work without asking on text that strangers write.

## What the fence holds

In **Behind a fence** an agent asks nothing, and your operating system keeps it where it belongs: `sandbox-exec` on a Mac, `bubblewrap` on Linux, which you install. Where no fence can be made, the agent is not started. It never falls back to **Never ask**. On Linux it has a `/tmp` of its own and does not see the sockets of Docker, Podman and your session, but a program that listens on a socket elsewhere can still be asked. There a link in the project that leads to what is closed, such as `.claude`, cannot be held in its place, so no agent is started behind a fence in such a project.

| | Held? |
|---|---|
| Files outside: anywhere but the folder of the chat, its further folders, what Git needs for a commit, and what the agent keeps of its own | Yes, they cannot be written |
| Your keys: `~/.ssh`, cloud and GitHub sign-ins, the keychain, browser profiles, CinderTrack's own data | Yes, they cannot be read |
| What would start later: Git's hooks and settings, the programs, settings, hooks and MCP servers of agents | Yes, they cannot be changed |
| Others that would do it in its place: running programs, Docker, services of the system | Yes, it cannot reach them |
| A proof the agent asks for | Yes, it runs behind the same fence |
| **The network** | **No.** What it can read it can also send |
| The project's own secrets, such as `.env`, and what `~/.npmrc` and other settings hold | No, it can read them |
| What the agent keeps of its own, such as its chats and its sign-in | No, it needs them |
| What you run later of what it wrote, and the project's commands after a landing you pressed | No, they run as you |

- **Claude** has a fence of its own around its commands. Its own tools for files are held by CinderTrack, and an MCP server of yours stands outside and asks. So does a command that your settings of Claude take out of its sandbox, or that an `ask` rule there names, such as `Bash(git push:*)`. **Codex** has one too, also around its edits. All others stand behind ours, whole.
- Commands that your own settings of Claude take out of its sandbox (`excludedCommands`) stand outside, so each one asks you.
- **Pi** renews its sign-in in `auth.json`, so it may write that file behind the fence too. A key there that begins with `!` is a command that Pi runs when it starts. When such a key is there that was not before Pi first worked behind a fence, CinderTrack does not start Pi, names the file, and leaves it to you. A Pi you start yourself in a terminal does not look for that. `trust.json`, in which Pi keeps the folders you trust, stays open to it as well: an agent behind the fence can mark a folder as trusted for a Pi that you start in a terminal.
- **DeepSeek Harness** with the plugin of OpenCode Console may make its locks in the plugin's folder, `~/.local/share/opencode-console`. The plugin's program, its sign-in, its log and what it knows of your set-up stay closed there. So a sign-in that has run out is not renewed behind the fence: start `dsh` once in a terminal.
- A command in a terminal tab stands outside, so each one asks you, in this mode too.
- Temporary files go to a folder of the project's own in CinderTrack's data, not to `/tmp`. So do the caches of npm, pip, Go and Cargo: what one project puts there no other one runs.
- A program that brings a fence of its own, such as some browsers and Swift's builds, does not run inside. Choose **Ask first** for such work.
- A folder that holds your home or CinderTrack's data can have no fence.
- A **side question** beside a chat behind a fence is answered behind it too, and there nothing can be written in the project: only in the folder of its own files and the one for temporary files. So it is with a subagent of it that stands behind the fence. Once you open it as a chat or write to it as one, it may write where the fence lets it.

## What a folder brings along

A folder may come from a stranger. Hooks, MCP servers, plugins and settings in it that an agent would load by itself, its quick commands, the development servers of its `.claude/launch.json`, the commands it names for new folders of chats, the commands behind its saved surfaces, hooks and programs named in its `.git`, and those of a repository on this computer that it pushes to start only after you agreed to them, once for each project, and you are asked again when one of them has changed. What CinderTrack cannot read or does not know counts as something that starts. What you are not asked about is text, such as `CLAUDE.md`, words for a chat that a project keeps beside its quick commands (you see them before they are sent, and by their key they only come into the message box), skills whose head only describes them, scripts that an agreed command calls or that lie beside a skill, what changes later behind a link that leads out of the folder to more than 2000 files or 256 MB and that you agreed to, what lies in a further folder that you gave a chat beside its project (Claude loads the skills there), skills that Claude finds in deeper folders while it works there, what your own settings of an agent start (`~/.claude`), and what an agent you added yourself reads from a folder.

An agent that cannot leave these things out is not started in such a folder until you agree. DSH keeps to a folder but not out of its `.git` when it may edit freely; what it writes there is asked about like anything that came with the folder, though your own Git in a terminal runs it.

**The icon of a project** is found without a question. CinderTrack looks for a small picture with a usual name, such as `favicon.svg` or `logo.png`, in the folder, its usual places for such files and, in a repository, the packages in it. It follows no link out of the folder, runs nothing and fetches nothing. The app shows it only as an image, and opened by its own address it can run no script. Whoever may see the project sees it.

## Code that is fetched later

The library of Anthropic that Claude needs comes from npm to your computer and lies in `~/.cindertrack/libraries`. Before it is used it is compared with a checksum that belongs to this version of CinderTrack; a file that differs is thrown away.

## What an API key can do

A key can begin goals in the projects and repositories it names, answer their questions, send them back, land them and drop them. It can also begin chats there, each in a folder and on a branch of its own, write to these, read what their agents answer, and stop them.

It cannot:

- read chats, files or settings, or see other goals
- allow a command, answer a permission, let an agent call others, spend API credits or write to a chat that may do more, raise a budget or let files over 50 MB into a commit: only you can, in the app
- work without permissions, unless you switched on **Agents need not ask for permission** for this key
- push, or open a pull request, where the project does not, unless you switched on **Its goals may push** for this key. Even then it cannot change a branch that the project leaves alone. Both switches are off at first, and off for keys made before they were there

You can change what a key opens and may. It stays the same key and is not shown again, and like making one, this is not done over Wi-Fi. Its budget, its end, how long a question waits and whether it may push hold at once. What the key could not begin any more it does not carry on either: where you took the place out of it, where an agent works without asking and the key may not any more, or where the use of the agent cannot be counted against its new budget, it writes to no chat, and sends back and lands no goal. It can still read them, answer their questions and stop them. Agents at work keep the permissions they began with.

A key is shown once and stored as a hash. It can have an end, and a budget for goals and chats with Claude; in these no agent helps whose use cannot be counted against it. When you take a key back:

- its connections close, and its goals and chats at work stop; their branches stay
- a goal that is ready stays ready for you. One that waits in line to land leaves the line
- a goal that is landing ends before its next step, with nothing pushed or merged into your branch and no merge half done, and asks you. A command that tests it runs to its end first
- a push or a merge into your branch that has begun by then is not broken off. The landing ends as usual, with the project's command after it, and the chat of the goal says that it was too late. You can take the landing back

After ten wrong keys in a minute, further wrong ones are turned away.

Landing changes your repository, and pushes if the project is set to push or the key may. A goal can land by itself as soon as it is ready, at Nothing added it needs no proof at all, and at Frugal it is ready when its agent says that there are no tests. Whoever writes the wish steers an agent on your computer, so give a key only to programs that strangers cannot start. With **Agents need not ask for permission**, whoever holds the key can run any command.

A schedule that is started by a call has a key of its own. The call must be signed with it and be less than five minutes old.

## What a page made by an agent can do

It can show things, run its own script and, after you press something in it, send your input to the agent. The frame shows which agent made it.

A link in it does not open by itself. CinderTrack shows the whole address under the page, and only your press on that opens it, in a new tab. Read the address first: a page can write into it what it shows.

It cannot read the app around it, your sign-in or stored data, and it cannot load anything from the network in the usual ways. A command behind a page runs only after you have allowed that command, word for word. A changed command asks again. It runs with your own rights and outside the fence, also for a page of a chat that works behind one. The page can also show the state of goals, chats and Git, and files within the project, and these need no permission.

**What stays open:** in Safari, and in any browser without the `Connection-Allowlist` rule that Chrome has, a hostile page can still make the browser look up a server name and connect to it, and by its choice of names pass on what it shows.

Do not type passwords into a page or form made by an agent. What you enter goes to the agent and its provider.

## Your other computers

CinderTrack uses your own `ssh` with your configuration and keys. It never asks for or stores a password or an SSH key. You confirm the key a machine shows the first time, unless your `ssh` knows it already. If the key changes, nothing connects.

After your yes, CinderTrack is put on that machine, and where it has no Node that fits, also the official build from nodejs.org, fetched by this computer. Both go through the same connection into `~/.cindertrack` there, as the account you sign in with and never as root. The Node has to match a checksum that belongs to this version of CinderTrack, here and again there, and nothing of it runs before. Only CinderTrack uses that Node: agents and terminals there find the one they always did, or none.

Of a Windows, CinderTrack goes into one Linux of its WSL, by the ssh server of that Windows. It puts nothing into Windows and changes none of its settings. A small script in `~/.cindertrack` of that Linux, started by WSL's own `wsl.exe`, keeps the Linux awake as long as anything of CinderTrack runs in it, so that agents outlive a connection that breaks. None of this was tried on a real Windows yet.

Each agent is signed in on the machine it runs on, by its own command in a terminal there. No sign-in of this computer is copied, lent or passed on. Some agents wait on a port of their own `localhost` until your browser comes back from the sign-in. While one of them signs in, for 15 minutes at most, CinderTrack opens that one port on the `localhost` of this computer too, and passes on to it what your browser asks for. It takes nothing but the opening of a page, leaves out cookies and all else that says who asks, and what comes back can run no script. No other computer reaches it.

The CinderTrack on that machine treats this one as a signed-in device, and the sign-in for it is stored in your data folder. Whoever controls this computer therefore controls the connected ones too. The other way round, a connected machine gets no way in here.

### Over ssh alone

For a computer you can choose that nothing is put on it. The agent then runs here, with its own tools for files and commands switched off, and gets five tools of CinderTrack that act over there.

- **Files** outside the project's folder over there, also behind a link, are not touched without your yes, unless the chat is set to **Never ask**. Rules and **Always allow** hold there too.
- **Commands** run over there with all rights of the account you use with `ssh`. They are not held to the folder, and there is no fence: only the permission of the chat and your rules stand before them.
- **This computer** is what the agent must not reach. An agent is offered only where that was tried against its real program, with a stand-in for its model: Claude, Codex, OpenCode, DSH, Pi, OMP, Antigravity and Gemini CLI. All others are refused there.
- **What the project over there brings along** does not start here: no hooks, MCP servers or plugins. Its `AGENTS.md` or `CLAUDE.md` reaches the agent as words, and a hostile one can try to talk it into something, as in any project.
- **Your own set-up here**: your tool servers and hooks are left out as well. Antigravity still starts them, but its agent may not call the servers' tools. Your own `~/.claude/CLAUDE.md` still reaches Claude.
- **What stays here**: no copy of the project, but the talk with what was read, changed and printed, like that of every chat, and the whole of an output that was too long to show.

## What leaves your computer

CinderTrack has no server and collects no usage data. Your agents send your prompts and code to their own providers, as they do without CinderTrack. Beyond that, the app makes these calls:

- **npm, for Claude**: the first time you choose Claude, your computer fetches Anthropic's Agent SDK (1.7 MB, once for each version). It is under Anthropic's own terms, so CinderTrack does not contain it. Your registry and proxy settings for npm are respected. Without a network Claude says what is missing, and the other agents work.
- **npm, Homebrew and GitHub, for the versions of your agents**: once a day it asks for the newest version of each agent you have installed: Homebrew's public list for one that came from Homebrew, else the npm registry, or the agent's releases on GitHub where npm has none. Only the name of the package is sent. **Say when a new version is out**, under System, switches it off; then they are asked, at most once a day each, only when you open that page, an agent's, or the settings in `ct`. An update runs only when you press for it, with the command you saw.
- **npm, for a new version of this app**: only when you press **Update** or run `cindertrack update`. Your own npm fetches the package `cindertrack` from the registry you have set, into `~/.cindertrack/versions`, and from then on the command `cindertrack` starts what lies there. Whoever can write into that folder can run a program as you; no agent behind a fence can.
- **Anthropic, for credits**: when you enter an API key, one request checks it.
- **Plan limits**: while you look at the list or at **Usage**, it asks how much of your plan is used, at most every five minutes and less often after a refusal. For Claude, Codex, Antigravity and GitHub Copilot the agent's own program asks its provider. For OpenCode Go the app itself asks `opencode.ai`, with the key OpenCode keeps in its data folder. That key is read each time, goes to no other address and stands in no log. Each agent's page has a switch for it.
- **Codex Cloud**: only when you press a button on Codex's page. Codex's own program then asks OpenAI with your sign-in, that of the account you set for the project if there are several, and a task you begin runs there.
- **Git and GitHub**: it runs your own `git` and `gh`, for example to push, or to show the state of a pull request, or of the issue a chat works on, which is read again at most every half hour while you open that chat. A schedule that waits for GitHub asks every 2 to 30 minutes, and so does a chat that follows its pull request, until the checks pass or a day goes by without news. Logs and remarks reach an agent marked as words from outside; while it follows a pull request by itself, only remarks of the project's own people do. For somebody's pull request no hook of Git runs when its folder is made.
- **A report of a bug**: only when you press **Open on GitHub**. The page of GitHub then opens with your words, the versions of the app, the system, your agents and the browser, and the last errors of the log in its address. Folders, names, addresses, keys and what other programs said are taken out before, by rules that can miss something: read it, and delete what nobody should see.
- **Notifications**: if you switch them on, an encrypted message goes through the push service of your browser's maker, such as Apple or Google.
- **Webhooks**: only if you add one. CinderTrack then calls that address when something happens, signed with a key of its own. It tells what happened and the ids of the chat, never its words unless you switch that on, and never a command. A name that leads to this computer or its network is not called, and no answer leads a call elsewhere; such an address works only if you type its number.
- **Your other computers**: over SSH. When CinderTrack is put there, npm on that machine downloads two packages, and Claude's library when you choose Claude there. Where that machine has no Node that fits, this computer fetches it from nodejs.org after your yes, or from the address in `NODEJS_ORG_MIRROR`.
- **The built-in browser and MCP servers**: they connect to the addresses you or an agent open, and to the servers you set up.
- **A newer version**: an installed CinderTrack, the desktop app too, asks GitHub's public list of releases once an hour, and when you press **Check now** under **System**. The question names nobody, and you can switch it off under System. A checkout does not ask this. The desktop app then downloads the file for your system from that release by itself, unless you switch that off, and changes over only when you press, on a Mac also when you quit. It takes only a file whose SHA-256 stands in the `SHA256SUMS.txt` of the same release, and compares it once more before it is taken; a `.deb` is compared where only the system can change it, for it is installed with all rights. On a Mac the system also checks that the same maker has signed it. On Windows and Linux nothing but the release on GitHub vouches for it.
- **A CinderTrack elsewhere**: the desktop app opens the address you type in a window of its own, which gets nothing of the app and nothing of this computer's CinderTrack.

## What is not protected

- **Your data folder.** Its files are readable only by your user account, but most of them are not encrypted. They hold your chats, for the search also the words of chats you began in the agents' own programs, the sign-ins for other computers, an API key you entered for credits and, for each running chat, a copy of your shell's environment with any keys in it. Every program that runs as you can read them, agents included. So can anyone with a backup of the whole folder.
- **Hooks you switch off** leave the agent's file and wait in your data folder, as they stood, until you switch them on. Trying a hook runs its command for real, with your rights and in the project's folder; one that came with a folder nobody agreed to cannot be tried.
- **The token of a chosen GitHub account.** If you choose an account of `gh` for a project, its token goes into the environment of the agents and terminals that start there, and so into the copy of the environment named above. Any program they start can read it. CinderTrack takes it out of what agents tell before anything of that is written down, and out of what Git and its hooks say; checks of goals, hooks and invited people do not get it. The repository's settings hold only the name of the account. A terminal shows what is printed in it.
- **What is sealed, and against what.** In the database, `cindertrack.db`, the values of environment variables you set in the app, the keys of schedules that are called, and what the sign-ins and notifications of your devices need are encrypted (AES-256-GCM). The key is `cindertrack.key` beside it. This helps when the database gets away alone: in a backup, a synced folder, a bug report, or as one of the copies made before an update. It does not help against a program that runs as you, or somebody who has the folder, because the key lies there too. If the key file is lost, CinderTrack starts all the same, names what has to be entered again, and your devices sign in anew.
- **Plain `http` on a network.** On your own computer, `http://127.0.0.1` never leaves the machine. If you name an `http://` address of a proxy in `CINDERTRACK_ADDRESSES`, others on that network can read everything, the sign-in included. Use `https://`.
- **An address open to the internet.** Through a public proxy of your own, anyone can reach the page that asks for a code, and a code alone lets them in. For Tailscale Funnel see [the way in from anywhere](#the-way-in-from-anywhere).
- **What agents send.** Your prompts and code go to the provider of each agent, under its terms.
- **What a phone or browser keeps.** So that it opens at once and without a connection, a signed-in browser keeps the lists and the last 60 rows of the ten chats opened last, unencrypted, in its own storage. Left out are what commands printed, the contents of changed files and what was typed as an answer. Signing the device out empties it, from elsewhere at the first moment it reaches the computer again: a lost phone that never comes back keeps them.
- **Notifications.** They are encrypted on the way, but show names and words on a locked screen. A notification also brings the question along, with its command, for the page to show at once; that is not on the locked screen. **Hide the content** leaves all of it out.
- **A code for the Home Screen.** While you use CinderTrack in Safari on an iPhone, it leaves a sign-in code in a cookie, for the app you may put on the Home Screen. It works once and ends after five minutes. Until then, another program on this computer that you open from Safari under the same name could read it.
- **The first moment of `start --open`.** Other users of the same computer can briefly see the sign-in code in the list of processes.

## Report a problem

Please do not open a public issue for a security hole. Use GitHub's private form instead: in the repository [emberlinelabs/cindertrack](https://github.com/emberlinelabs/cindertrack), open **Security**, then press **Report a vulnerability**. Only the maintainers can read what you write there.

Say what you did, what happened and which version you use: `npx cindertrack --version` prints it. Leave out real keys and private code.
