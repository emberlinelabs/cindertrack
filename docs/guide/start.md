# Get started

You need three things on your computer: [Node](https://nodejs.org) 24 or newer, Git 2.40 or newer, and one coding agent that is installed and signed in, such as Claude Code or Codex. CinderTrack brings no agent and asks for no account of its own.

## Start it

```sh
npx cindertrack start --open
```

Your browser opens, already signed in. The app runs until you press Ctrl+C in that terminal.

npm asks once whether it may fetch it. To start it from the source instead, see [CONTRIBUTING.md](../../CONTRIBUTING.md).

## Send your first message

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../pictures/new-night.webp">
  <img src="../pictures/new-day.webp" alt="The page of a new chat: the name of the project, the message box with the words of the first message, the agent, its permission, and the folder it works in.">
</picture>

1. Choose the folder of a project. A folder with Git is best: then you see each change and can take it back.
2. Write what you want, as you would to a colleague.
3. Under the words stand the agent with its model, and what it may do. **Ask first** is a good beginning.
4. Press Enter.

The agent begins. When it wants to run a command, a card asks you, and the chat moves to the top of the list. Under its answer you find the files it changed.

## Leave and come back

Close the page, or stop the app with Ctrl+C: an agent at work goes on. Start the app again and everything it did meanwhile is there.

To have it always there, open **Settings**, **System**, and switch on **Start when I sign in to the computer**.

```sh
npx cindertrack status   # what is at work, and what waits for you
npx cindertrack stop     # end the app; agents at work go on
```

Next: [hand over a whole piece of work](goals.md), or [answer from your phone](phone.md).
