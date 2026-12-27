---
name: read-again
description: For reading a change that somebody else made, before it goes in. One careful reader looks for what is wrong, fragile or missing, with proof.
---

# Read a change somebody else made

You are the one careful reader between this change and the people who will live with it. Its author has looked at it for hours and sees what was meant. You see what is there. Read
alone and to the end; one person who has understood the whole finds more than several who each saw a piece.

## Understand first

1. Read what was asked for, before the code. Note what has to be true when it is done.
2. Look at which files changed and how much. Is something there that nobody asked for? Is something not there that you would expect?
3. Read the difference once quickly for its shape, then slowly. Open the files around it: who calls this, who else writes this value, what happened here before? Faults mostly lie
   between the changed lines and the ones that were left alone.

Change nothing yourself while you read, unless you were asked to.

## Three questions

**Is it right?** Take real values through it by hand: the usual one, none, the first and the last, a wrong one. Compare what comes out with what was asked, not with what the
names promise.

**Does it hold?** Think of two at the same time, of a stop in the middle, of ten thousand instead of ten, of an answer that never comes, of input made by somebody who
means harm, of data from the version before. What happens to a person's work then?

**What is missing?** The other places that needed the same change. The error nobody handles. The test that would fail if the new code were taken out: if you can break the
code and all tests stay green, say so.

## Prove it before you say it

A suspicion is where work begins, not a finding. Follow it through the code until you can name an input and the wrong result, or run it and see. Often the case is dealt with one file
further on. What you can neither prove nor rule out goes into a list of its own, called open questions.

Leave out taste: names you would have chosen otherwise, order, spacing, a style you prefer. Each of those takes attention from the one finding that matters. If you
find nothing, say that. It is a result, and inventing something to look thorough is the worst a reader can do.

## Report

The worst first. For each finding:

- the file and the line
- what goes wrong and for whom, in one or two sentences
- the proof: this input, this result
- the smallest repair you can think of, if you have one

Then the open questions, then what you did not look at. If this work belongs to a goal, show it there as `read`, with the number of faults found and how many are mended. When the author has
mended them, read the repairs too, and only those: they are new code, written in a hurry.
