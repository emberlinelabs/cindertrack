# Several agents

Each chat has an agent of its own, and they all work at the same time. The list on the left sorts them by who needs you.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../pictures/list-night.webp">
  <img src="../pictures/list-day.webp" alt="The list of chats: two that await a decision, two that run, one of them with its subagents opened, and older ones below.">
</picture>

**Awaiting decision** comes first, then **Running**, then what has ended and you have not seen. `N` takes you to the question that has waited longest.

## Choose who does it

Press the name of the agent in the message box. There you choose the agent, its model and how much effort it takes. In a chat that has begun, another agent can go on from where the first one stopped.

One is missing: **Settings**, **Add an agent**. [How each connects](../details.md#how-each-agent-is-connected).

## Keep them out of each other's way

Two agents in one folder write into the same files. Give each chat **A folder of its own** when you begin it. [Changes and Git](git.md) says how their work comes together again.

## Let an agent call others

Ask for it: "Have two subagents look for mistakes in this, one of them Codex." The subagents stand under their chat, in the list and at the end of the talk, where you can stop each, let it **Go on** or open it beside the chat. In the list they open while the chat works or waits, then fold. The drawing beside them opens **Flow**. Call a preset by "@" and its name: "@review-safe check this." Who may call whom is set under **Settings**, **Workflow**, **Give work to other agents**. Presets you name always work.

## Change what a skill tells them

Under **Workflow**, **Built-in skills**, the pencil beside a skill changes its text. What you save holds for all projects, and updates leave it alone. **Restore original** brings ours back. Off, one still comes with "@lean".

## Keep an eye on the plan

At the foot of the list stands how much of your plan is used. Open it for all agents, or **Usage** in the settings for the days before. Under **Workflow** you can set a share of the week at which a goal or a chat stops and asks you.

When the plan is used up, the message box says until when. Press **Go on at that time**, and the chat goes on by itself then. **Go on when a limit ends**, in the settings under **Chat**, does so for every chat, if the limit is over within a day.

## Two at a glance

**Open a second chat beside this one** stands at the top of a chat. **All goals**, at the foot of the list and on a phone at its top or behind **Goal** in the bar below, shows those of every project, by who needs you.
