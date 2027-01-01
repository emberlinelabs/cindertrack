# Goals

A goal is a piece of work with an end you can check. The agent cannot just say that it is done: it names a command, such as your tests, and CinderTrack runs that command itself.

## Set one

In a new chat press **Make it a goal** at the top of the message box, and write what shall be true in the end:

> The list of orders opens in under a second. Measure it before and after.

In a chat that rests it stands behind the plus of the box. From a terminal, inside the project:

```sh
npx cindertrack goal "The list of orders opens in under a second" --wait
```

## Look at it

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../pictures/goal-night.webp">
  <img src="../pictures/goal-day.webp" alt="A goal that is ready for review: what was asked, what proves it, what was not checked, who did what, the changed files, and a button that merges and pushes.">
</picture>

When it is ready, the chat stands under **Awaiting decision**, and **All goals**, below or above the list, counts it. The card shows what you asked for, what proves it, and what nobody has checked.

- Not right yet? Press **Request changes…** and say what is missing.
- Right? Press the filled button. It says what it will do: commit, merge, push, or open a pull request. The agent commits its own work first; the arrow lets CinderTrack do it instead.
- End it without landing? Tell the agent, or press **End the goal** under the dots.
- Something is missing after all? Press **Reopen goal** where the chat says that it ended, and write what.
- Changed your mind later? Open the goal again, and **Take back…** undoes what came with it.

Which of these the button does is set for each project under **Settings**, **Projects**, **Landing the code**.

## Decide how much is checked

| Level | What a goal has to show |
|---|---|
| **Nothing added** | How the app begins. A goal you set yourself still has to pass the tests |
| **Frugal** | The tests pass, or a note that there are none |
| **Balanced** | Also a review by another agent, for larger or riskier changes |
| **Thorough** | Also a review of every change, and an agent that tries to break it |

Choose it under **Settings**, **Workflow**, or for one chat over the words of its first message. More checking uses more of your plan.

Or lay your own with **New workflow**: drag steps, choose their agents, part small from delicate changes with a **Branch**. **Screens** shows you pictures.

A goal you give Claude, Codex, OpenCode, OMP or DSH in their own way stands in the same list, by their word alone: the app checks and lands nothing of it.

To keep your open files as they are, let the goal work in [a folder of its own](git.md#work-in-a-folder-of-its-own).
