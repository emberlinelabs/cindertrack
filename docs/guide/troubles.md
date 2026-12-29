# When something is wrong

## The app does not start

Run it in a terminal and read what it says:

```sh
npx cindertrack start
```

| It says | Do this |
|---|---|
| It needs Node 24 or newer | Install a newer [Node](https://nodejs.org) |
| The port is taken | Another program has it. `CINDERTRACK_PORT=3011 npx cindertrack start` takes another one |
| Another CinderTrack already works with the data | It runs already: `npx cindertrack start --open` opens it |

If it starts at login, what it says stands in `~/.cindertrack/at-login.log`.

## An agent is missing or does nothing

Open **Settings** and the page of that agent. It says whether the program was found and is signed in, and which command signs it in. After you have run it, press **Look again**.

If a chat hangs, press **Stop** and write again: the agent still knows the chat. **Restart** under **Version and space** starts the app anew, and agents at work go on.

## The phone does not get in

- Is the computer on, and Tailscale connected on both? **Settings**, **Devices and people** says what is missing.
- The page asks for a code: make a new one with **Show a code for another device**. A code works once.
- The phone shows two words and waits: it came from outside. Say yes on a device that is signed in.
- An iPhone does not ring: open the app from the Home Screen, not from Safari.

## Something was deleted or overwritten

Look into [Undo](git.md#undo) first. A chat that is gone from the list is often only in the archive.

## Report a bug

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../pictures/report-night.webp">
  <img src="../pictures/report-day.webp" alt="The page Report a bug: a field for what happened, one with the versions and the log, and the button Open on GitHub.">
</picture>

Open **Settings**, **Version and space**, and press **Report a bug…**. The app prepares an issue with the versions and the last errors, without folders, names and keys. Read it, change it, and open it on GitHub. Until then nothing is sent.

A security hole does not belong into an issue: [SECURITY.md](../../SECURITY.md#report-a-problem) says where to.
