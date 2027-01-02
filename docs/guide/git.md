# Changes and Git

## See what changed

Under each answer stand the files that turn has changed. The panel on the right shows them line by line: **Changes** for the whole chat, one turn, or everything that is not committed. The two arrows over them lead from one change to the next.

Press the number of a line to write a remark on it. Your remarks go to the agent with your next message.

## Commit and push

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../pictures/commit-night.webp">
  <img src="../pictures/commit-day.webp" alt="The panel with the changes: the box for the commit message, the files that go along, and the lines that were added and removed.">
</picture>

Press **Commit…**, say what it does, take out files that shall not go along (**Choose all** takes all of them or none), and commit. Then **Push**, or **Create PR…**. Pull requests need GitHub's program `gh`, signed in.

A [goal](goals.md) does all of it with one button when it is ready.

## Work in a folder of its own

By default an agent works in the folder of the project, where your editor is open too. When you begin a chat, choose **A folder of its own**: it gets a branch and a worktree, and your files stay as they are.

- Files that Git ignores, such as `.env`, come along if a file `.worktreeinclude` in the project names them.
- A command such as `npm ci` can make each new folder ready: **Settings**, **Projects**.
- When the work is good, merge the branch from the panel: **Worktrees**, **Merge the branch**.

## Undo

This needs a project with Git. It brings back files, not what a command did elsewhere, such as in a database.

| What | How |
|---|---|
| Everything since a message | In the menu of that message: **Go back to here, files too** |
| Only the talk | **Go back to here, keep the files** |
| One file or some lines | Discard them in the panel. They stay under **Lately discarded** for 30 days |
| A goal that is already merged | Open it and press **Take back…** |

Going back can itself be undone, until something new is said in that chat.
