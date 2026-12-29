---
name: try-it
description: After something people use was built or changed. How to use it as a person would, try to break it, and say honestly what that proved.
---

# Use what was built, and try to break it

Tests show that the code does what its author thought of. This is about the rest: start the real thing, do with it what a person would do, and then what a hurried,
unlucky or curious person would do. Reading the code is not trying it, and neither is running the tests again.

## Prepare

- Write down what was promised, in the words of whoever asked for it. That is what you try, not what the code seems to do.
- Run it the way it is really run: built, not taken apart, with data that looks like real data. Use a place of its own, with its own port, folder and database. Never the
  one somebody is working with, and no real accounts, money or messages.
- See the old behaviour first if you can. You need to know that what you look at is able to go wrong.

## The plain way through

Do the whole thing once from the beginning to its end, as the person who asked for it would. Look at everything on the way, not only at the last step: what is on the screen,
what was saved, what was written to the log. Then close it, open it again, and see whether it is still true.

## Then be difficult

Choose what fits, and spend most time where a fault would hurt most:

- nothing at all, one, very many; a very long text, another script, an emoji, a quote, a space at the end
- twice in a row, twice at once, in the wrong order, halfway and back
- the connection goes, the program is ended in the middle, the disk or the other side says no
- somebody without the right to do it; an address or an id of somebody else
- a small screen, only the keyboard, large letters, dark colours
- data that the version before has written
- the neighbours: what else uses the part that was changed?

When something looks odd, stay with it. Find the shortest way to make it happen again before you go on.

## What counts as proof

Something you did and what came of it: the command and its output, the steps and a picture, the row as it was saved. "Should work" and "looks right" are guesses. If you could not see a
result, you have not tried it.

Each fault gets four things: the steps, what you expected, what happened, and how bad it is for a person. Whoever made the change mends it. Afterwards go through the steps again, and
through whatever the repair may have touched.

## Say what was not tried

Finish with three short lists: what you did and saw, what is wrong, and **what you did not try and why**. The last one is worth as much as the others, because the person decides by it
what to look at themselves. If this work belongs to a goal, show it there as `tried`, with the number of faults found and how many are mended.

Stop only the programs you started, and leave the place as you found it.

## Leave the way behind

If it took more than a few steps to find out how this project is opened, end with an offer to write that down as `.agents/skills/verify/SKILL.md`, which then replaces this skill.
Half a page: the rules of this one in short, commands that worked, made-up data, what to try for each part. Write it only after their yes.
