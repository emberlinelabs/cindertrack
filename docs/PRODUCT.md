# What CinderTrack is for

How the app should work, and what was decided about it. Read it before you plan something new, change how something begins, or take something away. [DESIGN.md](../DESIGN.md) says how it looks and speaks, [SECURITY.md](../SECURITY.md) what is protected and from whom, [details.md](details.md) what it does today.

Somebody keeps several coding agents at work on their own computer, and has work of their own. CinderTrack is where they hand something over, are asked, and take back what is done. It saves the two things that run out: **their attention, and the plan they pay for**. It does not try to have the longest list of features.

It is for a developer who has at least one coding agent, installed and signed in. It is no service, no agent of its own and no place for a team: others can be invited, but only people whom you would hand this computer to.

## What weighs more

Where two of these pull apart, the upper one wins.

1. **No work is lost.** What was written, asked, answered or changed is there after a kill in the middle, an update, a broken connection. An agent finishes its turn without the app. Discarding changes can be undone, and going back in a chat until something new is said there. What cannot be undone says so before.
2. **The person decides, and sees what they decide on.** An agent asks before it acts, until they say otherwise. A yes counts only for what was shown whole. No agent presses for them, unless they have switched just that on.
3. **"Done" is shown, not said.** The app runs the check itself and keeps what came out. What nobody has checked is said as plainly, and a proof ends when its files change.
4. **Never more than is so.** No state, time or promise that may not hold, and no claim of what was not tried. Where something cannot be known, that is what stands there.
5. **An agent runs as its maker made it.** A new installation adds no goals, skills or reminders; only subagents, screens and the proposal of a schedule are there from the beginning. What costs tokens in every chat has a switch and says how many. What would throw away the cache of a running chat waits.
6. **Attention is spent once.** What waits for the person comes first, with its reason, and can be answered where it stands. Nothing rings twice, and the phone stays quiet while they sit at the computer.
7. **Nobody is left out.** What works for one agent works for all others, or is done for each by itself, or is said to be missing. The same holds for the phone, `ct`, every layout, style and language.
8. **It stays on their computer.** No server of ours, no account, no usage data.

## Decided

| What | Why |
|---|---|
| A new chat asks first, works in the project's folder and has nothing added. Cursor alone begins with **Edit files**: it is not known to have a mode that asks for each edit | Nobody is surprised by what an agent did, or pays for what they did not choose |
| A goal that a person sets has to pass the tests, at every level | Without a check it would be a longer message |
| A landing merges, and no more. Pushing or a pull request is set for each project, and who commits is chosen at the button | A push cannot be taken back quietly, and a press does only what stands on it |
| A workflow of one's own may let one of its ways merge without a press, also where it is used for all projects, and may land otherwise than the project does | The person has laid that step by hand and sees which changes take it. Tests, the minute and the other guards of a landing without a press stay |
| Pictures of a goal come from the agent that tried it, only where a workflow of the person asks for them, and not from its maker | A maker would vouch for itself, and pictures cost tokens: so nobody pays for them who has not switched them on. Pictures of how it was before would cost a second start of the old version, and are left out |
| Where several agents check a step of a workflow, each of them has to show it | Whoever calls three wants to hear three. What one of them finds is not outvoted by the others |
| A workflow takes no tool or permission away, and nothing the agent does by itself is a step of it | It says what has to be shown, not how an agent works |
| The one exception: a workflow may name who plans and who writes the code. Each of them has a model the person chose, and "Plan and delegate" cannot be used before | The owner wants to pay a strong model for the plan and others for the code. A default would spend somebody's plan on a model nobody chose. Who wrote a line cannot be known, so the goal only asks that one of them has finished a part |
| Where an agent can have several accounts, the person alone chooses, for all, for a project or for a new chat. A chat keeps its own, none changes when a plan is used up, no other one is offered then, and no agent hears of them | People have one for work and one of their own. To use the limits of several as one is what the makers forbid |
| At first nothing stops an agent at a share of the plan | A bound that nobody set stops work nobody expects to stop |
| A chat that the plan stopped goes on by itself only where the person said so: for this one with a press, for all in the settings | Else it would spend the new hours of the plan before they could choose what for |
| The app asks before it compacts a chat, except where somebody types `/compact` or has switched it on for long chats | What was left out is gone for the agent |
| Thoughts and remarks of an agent stay in sight. Only what it ran, read and changed folds away | They are the reason for what it did |
| Each chat keeps its own panel, untouched while one is at another | People go back and forth between chats all day |
| A subagent opens in the panel of the chat it works for, in one tab for all of them. The middle of the window is one press further | Who looks at a part of the work does not want to lose sight of the whole |
| All layouts, styles, colour themes and pictures of a new chat stay, and a change is drawn for each. A look changes only by the person's hand | It is their room |
| At most eleven pages of settings [test], and nine lines in the menu of a chat at rest [test] | A long list is read by nobody |
| Another computer is worked on in one of two ways, chosen for each: with CinderTrack there, or over ssh alone with nothing put there. In the second an agent runs here without its own tools for files and commands, and one that cannot do without them is not offered | Not everybody may install something where their code lies, and an agent with its own tools would work on the wrong computer |
| The phone has a web page and no app from a store | It rings and stands on the Home Screen all the same, and desk and phone share one page, with no store in between |

**[test]** = a test keeps it. The first value of each setting stands in `core/settings.ts` and `core/setting-table.ts`.

## Not built

- **Voice, and plugins for CinderTrack itself.** The owner has given both up.
- **A way round the makers' terms.** An agent is started as its maker ships it, with the person's own sign-in. No sign-in at a maker in our name, no shared accounts, none that changes by itself when a plan is used up.
- **Something of ours in the middle.** No relay, no cloud, no statistics, not even as an option that is off.

## Before you plan something new

1. Which of the lines above does it serve? That others have it is no answer.
2. Is it there already, under another name? Look with `⌘K` and in `web/words/en.json`.
3. What does it cost: tokens in every chat, one more question, one more line in a menu? Who switches it on?
4. Does it hold for every agent, on the phone, in `ct`, after a kill in the middle, on two devices at once?
5. Does a stranger see what it is, and find it, without a guide?
6. What can go in its place?

What stands on this page changes only on the owner's word, and in the same change as the app. Write down what was decided and why; how it is built belongs into the code and the commit.
