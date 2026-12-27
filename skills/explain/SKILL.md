---
name: explain
description: After a large change, or when somebody asks how a part works. How to explain it on one short page with one drawing, for a person who was not there.
---

# Explain it on one page

Somebody has to decide about this, or work on it next month, and did not see how it came to be. Give them one page that takes three minutes and leaves them with the right picture in
their head. They can read the code themselves for the rest, once they know where to look.

## Before you write

Decide who reads it and what they will do afterwards: agree to it, use it, change it, find a fault in it. Everything on the page serves that.

Then check what you believe. Open the files again and follow one real case from beginning to end. An explanation that is wrong in one place is worse than none, because nobody
checks it.

## The page

1. **What is different now**, in two or three sentences without a single name from the code. What could a person not do before? What went wrong before?
2. **The drawing.** See below.
3. **One case, step by step.** Take a real example with real values and follow it through the drawing. Five to eight steps, each with the file where it happens.
4. **What was decided.** The two or three choices somebody might ask about: what was chosen, what else was possible, why not that. Include what is worse now than before.
5. **Where to look.** The few files to begin with, in reading order, and how to see it work.
6. **What is open.** Known limits, what was not checked, what comes next.

Leave out a part that would be empty. Do not go through the change file by file: the difference shows that already, and better.

## The drawing

Draw one thing: the parts and what passes between them, or the order in which things happen, or the states and what leads from one to the next. Choose the one that answers the reader's
question. Two half answers in one drawing are none.

- Three to nine boxes. If there are more, you are drawing the code and not the idea.
- Name boxes as the text does, and write on each arrow what goes along it.
- Show what is new, by a thicker line or a mark, not by colour alone.
- Use a form that shows where the page will be read: a diagram language if that place draws it, plain characters if not. Look at the result once.

## The words

Short sentences, in the reader's language. Say what a thing does before you say what it is called. Explain a word of your trade the first time or do without it. Use one name for one thing
all the way through. Numbers beat adjectives: "from 3.5 s to 1.5 s", not "much faster", and say how it was measured.

When it is done, read it as somebody who knows nothing of it. Wherever you would have to ask "why?", answer there or cut the sentence. If it is longer than a page, take the
least important part out instead of making everything a little shorter.

Put it where the person asked for it. If they named no place, put it into your answer, and add no file to the project.
