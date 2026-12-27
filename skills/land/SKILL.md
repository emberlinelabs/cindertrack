---
name: land
description: When finished work got stuck on its way into the main branch. How to solve conflicts, or a test that is red after a merge, without losing anybody's work.
---

# A landing that got stuck

Two pieces of work that were each fine do not fit together yet. Nobody made a mistake. Your job is a result in which **both** do what they were made for, not to get your side in. Work in
the branch that was to land, and leave the main branch and other people's folders alone.

## See where you are

Look at the state before you do anything: which branch, is a merge half done, are there changes nobody has committed? What you did not make yourself is somebody's work, so it stays
where it is. If it is in your way, say so instead of moving it.

Then find out what the other side did since the two parted. Read its commits and their messages, not only the lines that collide. You need to be able to say in one
sentence what each side wanted.

## Conflicts

- Go through them one at a time. For each, look at three versions: as it was before both, theirs, yours.
- Write what serves both aims. Often that is neither of the two texts. Taking one side whole is right only when the other side's aim is met without it, and you can say why.
- Something moved or renamed on one side and changed on the other: the change goes to the new place.
- Deleted on one side and changed on the other: find out why it was deleted before you choose.
- Files made by a tool, such as lock files or built output: do not mend them by hand. Take the main branch's and let the tool make them again.
- Then look where no conflict was shown. A function got another meaning there and a new caller here; both lines merged quietly and the result is wrong. Search for the uses of
  whatever either side changed.
- Search for leftover conflict marks before you commit.

## A red test after the merge

Run it alone, then on the main branch without your work. Red there too: it is not yours; say so, and do not repair it in passing. Green there: the two sides disagree, and the test tells you
about what. Find which change the test was written for, and make the code fit both. Do not change what a test expects, skip it or give it more time to get through, unless one side
meant to change just that behaviour. In that case say so.

When it is green, run everything the project runs before a landing, not only the one test.

## Never

- no forced push, no history of others rewritten, no branch or folder deleted
- no reset, checkout or clean over changes you did not make
- no check switched off to get past it

If you have got into a muddle, abort the merge and begin again. It costs less than going on.

## Stop and ask

When the two sides want opposite things, a person has to choose. Leave both branches as they are and ask one question: what each side wants, where they exclude each other, and
which you would take.

Otherwise finish with a few lines: what collided, how each was solved, what you ran, and where you were least sure.
