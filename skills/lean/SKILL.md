---
name: lean
description: For every change to code. How to find the smallest change that does the whole of what was asked, and what may never be saved on.
---

# The smallest change that fully does it

Code is paid for after it is written: everybody who comes later reads it, tests it and works around it. So aim for the change that leaves the least behind and
still does all of what was asked. Both halves count. A short change that forgets a case is not small, it is unfinished.

## Know before you write

Put into one sentence what will be different, and for whom, when you are done. Work that does not serve this sentence belongs to another day.

Then read the code you want to touch and those who call it, until you can say why it is as it is. Most needless code is written by people who did not know what was
already there. When something is broken, follow it back to where it goes wrong first. A repair at that place is usually a few lines; repairs where it shows are many, and one is
always forgotten.

## Look for less

- Could something go, instead of something being added? Two cases that become one, a special path nobody takes.
- Has the project solved this before, somewhere else? Do it the same way, even if you know a nicer one. Two ways to do one thing cost more than a plain one.
- Does the language, the platform or a package that is already installed do it? Trust it, and read what it does at the edges.
- Would a new setting, layer, package or file have a use today? "We may need it" is no use. It can be added on the day it is needed, by somebody who then knows more.
- Is a general solution really shorter than the two cases you have? Write the two cases.

Clever and small are different things. If a reader has to stop and work a line out, use two.

## Never save on these

- Checking what comes from outside: people, files, the network.
- Errors after which somebody's data would be lost or wrong.
- Who may see and do what.
- People who use a keyboard, a screen reader, a small screen or another language, where the project serves them.
- Everything the change reaches: callers, tests, documents, data written by the version before.
- One test for new logic, which fails without your change. See it fail.

## Keep it readable as one change

Follow the habits of the file you are in. Leave what you merely noticed as it is, and mention it at the end: mixed in, it hides what you did and cannot be taken back on its own.
If you knowingly stop short of something, write its limit in the code, at that spot.

## At the end

Read the whole difference once as if a stranger had sent it. Ask of each piece what would go wrong without it. Where you have no answer, take it out and run the tests again.

Then tell the person what is different now, what you left out on purpose, and what you saw but did not touch.
