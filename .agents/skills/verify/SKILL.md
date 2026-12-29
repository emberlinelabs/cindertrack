---
name: verify
description: Use when a change touches what CinderTrack shows or does, before it is called done, committed or landed, and whenever the running app has to be opened, tried, photographed or broken on purpose. Not for changes of documents or tests alone.
---

# Use the app before you say that it works

Tests show that the code does what its author thought of. Here you do with the app what a person would do, and then what a hurried, unlucky or curious one would.

All it takes stands in the repository. **Write no script of your own to open the app or to take a picture of it.** Each command below makes a world of its own, with made-up projects, chats and agents, a port and a folder that go away at the end. None of them touches the app of whoever owns this computer.

## Build what you look at

`npm run build:web`, again after each change in `web/`: the worlds take the page from `web/dist`, and all else from the TypeScript as it stands. The owner's own app may be served from the same `web/dist`: in the main folder ask first, in a worktree of your own just build. A new worktree needs `npm ci` before, and for pictures of `ct` a `cargo build --release` in `tui/`.

## Look at it

```sh
node tests/demo/sheets.ts looks screens=new,working widths=1440,375 looks=night,day layouts=inline,beside,track to=<new folder>
```

About a second for each picture, and ten to begin. `screens` are the names in [screens.ts](../../../tests/demo/screens.ts); for a page of the settings write `sheets.ts settings screens=settings-look`. Under 600 it is an iPhone in WebKit, over that Chrome. What you drew yourself goes through every style too: `shapes=cinder,affect,assistant,kokonut,shadcn,cult,pierre,aion`.

Open the pictures and look at each. Then read `looks.txt` beside them: what is cut off, covered, too pale or too small for a finger. It names old faults as well. Mend those of your own change, and put the others into your report. Who was asked only to look mends nothing.

## Go through it as a person

```sh
node --test tests/demo/paths.ts                                  # thirteen paths, most in Chrome and on a phone, one minute
node --test --test-name-pattern="killed" tests/demo/paths.ts     # only some
```

The first start, signing in on a phone, a new chat, a permission, Stop, a question, a goal up to its landing, subagents, a schedule, the core killed in the middle of an answer, a plan that is used up, what was read and waits no more. Where you changed something that runs or is kept, add its path to [paths.ts](../../../tests/demo/paths.ts) after the pattern of the last ones: `world.kill('SIGKILL')` ends the core, `world.begin()` starts it again, `world.pass(2)` lets two hours go by.

## Try it by hand

```sh
node tests/demo/world.ts <new folder>                          # in the background: it stays, and prints an address for one browser
CINDERTRACK_HOME=<folder>/data node cindertrack.mjs pair       # an address for the next browser
CINDERTRACK_HOME=<folder>/data node cindertrack.mjs status     # what is at work and what waits
WORLD=<folder>/data node tui/tests/look.ts <new folder> demo-chat    # the same world in `ct`
```

With tools for a browser, such as `page_open`, open that address with them. An agent of the world answers by the words of your message: the sentences it knows are `asked` in [told.ts](../../../tests/demo/told.ts), and all others it says back. To have it do something else, write its steps under a sentence of yours into `<folder>/book.json`; each new chat reads the file anew. The steps there are stand in [scripted.ts](../../../adapters/testkit/scripted.ts). An agent whose plan is used up, and opens again a twentieth of an hour after the chat began:

```json
"Use up my plan": [
  { "type": "turn-began", "turnId": "t{n}" }, { "step": "person" },
  { "type": "limits", "limits": [{ "id": "five_hour", "share": 1, "resetsAt": "{in 0.05}", "blocked": true }] },
  { "type": "turn-over", "turnId": "t{n}", "how": "failed", "error": { "code": "limit", "text": "Limit" } }
]
```

| You changed | Try as well |
|---|---|
| something to press | Two quick presses. The same on two devices at once. The keyboard alone |
| something to read | 200 letters without a space, an emoji, `languages=he,ja,de`, `sizes=large` |
| a list | Nothing in it, one, many hundreds |
| what runs or is kept | Stop in the middle, the page loaded anew, no connection, the core killed |
| what an agent does | Claude, Codex and Pi, a subagent, a plan that is used up, an agent that is signed out |
| who may do what | Somebody without the right, the id or the path of somebody else |

Wait past the moment the app speaks of: when it says "at 14:15", look again after 14:15.

End the world with Ctrl+C or the `kill` it names when it begins, and it takes its folder and its agents along. The number in `status` is another one: ended by that, they stay.

## Say what came of it

Four parts, also when one is empty:

1. **Ran**: the commands, and where the pictures are
2. **Saw**: what happened, not what should have
3. **Wrong**: the steps, what you expected, what came, how bad it is for a person
4. **Not tried**: and why. No real agent, account or phone is in any of this, so they stand here unless you tried them otherwise

If the work belongs to a goal, show it there as `tried`, with how many faults you found and how many are mended.
