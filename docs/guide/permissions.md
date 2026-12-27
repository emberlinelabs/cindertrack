# Permissions

An agent works with your rights: what you can do on this computer, it can do too. The permission of a chat says what it does without asking.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../pictures/permission-night.webp">
  <img src="../pictures/permission-day.webp" alt="A chat that waits: Claude wants to run a command. The card shows the command, the agent&#39;s reason, a field for another answer, and the buttons Refuse and Run it once.">
</picture>

## Choose how much it asks

| Permission | What it does by itself |
|---|---|
| **Read only** | Reads. It changes nothing |
| **Plan only** | Reads, and gives you a plan to accept |
| **Ask first** | Reads. Every change and most commands ask you. New chats begin so |
| **Edit files** | Also changes files of the project. Commands still ask |
| **Auto** | The agent decides when to ask |
| **Behind a fence** | Everything within its folder, without asking. Your system keeps it there and away from your keys; the network stays open |
| **Never ask** | Everything, everywhere |

It stands in the message box, and you can change it in the middle of a chat. Not every agent has all of them. For work that you want to leave alone, **Behind a fence** is the better choice than **Never ask**. On Linux it needs the package `bubblewrap`; on Windows there is none.

## Answer a card

Read the command, then press **Run it once** or **Refuse**. You can also write what the agent shall do instead. If the same thing asks again and again, the card offers to allow it for the chat, the project or always, and names the exact words this holds for.

## Write rules of your own

Under **Settings**, **Permissions and tools**, press **New rule**. A rule allows, asks or refuses by how a command begins, such as `git push`, or by a file, such as `.env`. Refuse goes before ask, and ask before allow.

Where nothing asks, no rule stops anything: in **Never ask** and **Behind a fence** they do not hold.

## A folder with things that start by themselves

If a project brings hooks, tool servers or commands, the app asks once whether you trust them. Choose **Files only, start nothing** for a folder you do not know.

[SECURITY.md](../../SECURITY.md) says exactly what each of these holds back, and what it does not.
