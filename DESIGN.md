# How CinderTrack looks and speaks

A person keeps a few agents going, as one keeps coals going. They look over, see what is hot, lay something on, and turn back to their own work. Most of the day nothing is asked of them; when
something is, it must be found in a second, with the reason beside it. So the app is dark and quiet like a bed of coals (or pale like its ash by day), dense like a tool that one knows, and warm only
where something lives. It is exact and a little stubborn. It is not a dashboard, not a chat with a friend, not a form.

**One signature: heat.** The list of chats lies on the coal and cools from top to bottom: a chat at work lies on glowing ground, a warm one fades with the time its agent still remembers it, an old one is ash.
The fuse says the same as a line. The talk and the panel are sheets that lie on the coal. Whatever else is drawn stays out of the way of this.

**One thing leads on every screen**, and one sees it with half-closed eyes:

| Screen | What leads |
|---|---|
| a chat at rest | the answer: the largest calm mass of text, on the bare sheet |
| a chat at work | its last line, with the ember, right over the message box |
| a question or a permission | its card at the foot, and right over it the words that gave the reason |
| a goal that is ready | its name and what was reached, as large figures |
| a new chat | the name of the project and the box, over the coals |
| changes, a file, a terminal | the code; what is around it is one line |
| settings | the name of the page, then the one decision on it that weighs most |
| Flow | who is at work: their lanes; then the log |
| Usage | the figures, which count as one |

At most **four texts at full strength** in a window, that is weight `strong` or a size from `figure` up: the name of the app, the open chat in the list, the head of the sheet, and what leads. The figures of one goal count as one.
A look at everyday things comes first: a plain answer, an agent at work, a permission, an empty new chat. A screen that is only good when it is full is not done.

**[test]** = `tests/rules.test.ts` or `tests/palettes.test.ts` keeps it. Everything else is kept by whoever looks. Values stand in `web/styles/`, never here.

## Where a look stands
- A component's look is the `.css` beside it, all of it nested under one class named after the file: `.goal-line { … }`. Tailwind only to arrange things in place.
- Every such file stands in a layer: `@layer parts` in `parts/`, `@layer layouts` in `layouts/`, `@layer screens` elsewhere. Later layers win, however exact the selector, so nothing needs `!important`. [test]
- What one layout does differently is written in `web/layouts/<your folder>.css` under `[data-layout="inline"]`, `[data-layout="beside"]` or `[data-layout="track"]`. No other file asks which one it is. [test]
- What one shape does differently is written in `web/shapes/<its name on the screen>.css`, and no other file asks which one it is. [test] [Shapes](#shapes) says how. A shape is how the parts and the things are cut: edge, corner, shadow, height, what is filled and what has a hairline. It goes with every palette and every layout, so it only uses the names of the colours: it sets none and writes none. [test] What it says stands within `@scope ([data-shape="…"]) to ([data-shape])`, in two layers: `worn` for the parts, which every screen may still set right, and `shapes` for things such as a card, after all others. [test] It never changes what is there, only how it looks: no word, no act, no order. The page fetches it when it is worn. The colours a shape was drawn for are a palette of the same name, which the settings offer beside it.
- A page to try something on links `styles/base.css` in its head; `vite.config.ts` puts the order of the layers into every page. `web/parts/show.html` has every part in every state (`?look=day&layout=beside`),
  `web/frame/show.html` the whole app without a core (`?at=/chat/smooth/changes&palette=jade&shape=affect`).
- Never set a part anew in a screen (`.goal .button { height … }`); give the part a prop. No value in brackets in a class, no name of a token that is not there. [test]
- `style={{…}}` only for a number that is measured, reckoned or dragged; its file stands with the reason in the list of the test. [test]

## Shapes
A person reads "Style"; in the code it is a shape, as `style` is taken by HTML. The file has the name one reads [test]; the id is what is kept of a choice, so it stays when a name changes.

| Name and file | Id | Its manner |
|---|---|---|
| CinderTrack | `cinder` | ours: what all the other files say. It has no sheet, and a mend of a shape leaves it as it is |
| Linen | `affect` | small and even, a hairline and a breath of shadow instead of a border |
| Paper | `assistant` | paper on paper, one faint line and no shadow; what one presses or writes in is filled and has no line |
| Shell | `kokonut` | a panel in a shell; what one presses is a pill |
| Pebble | `shadcn` | pills in a hairline, fields that are a soft fill, wide round cards |
| Prism | `cult` | a lit inner edge and a dark one round it; what is chosen or waits has a halo |
| Ink | `pierre` | a line of ink round what one presses or writes in, a hairline round what one reads, no corner anywhere |
| Mist | `aion` | pills, and what belongs together on one grey panel without lines |

- **A shape covers the whole app.** Whoever draws a new thing looks at it in every shape before it is done. A part (`<Button>`, `<Field>`, `<Over>`, `<Dialog>`) is cut already; what a screen draws itself is not, so take the part where there is one.
- What is drawn by hand all the same joins the list of its kind in each of the seven sheets: the fields (the `:where(…)` with `.commit-box`; the same in all of them [test]), what is pressed as a plain button, the cards, the tabs, what is chosen, what lies over the page. A new thing takes the manner its kind has there; it does not get one of its own.
- `screens` and `layouts` win over `worn`. What a screen or a layout says of a button, a field or a `kbd` is therefore said again in the layer `shapes`, or the shape is lost on that one page.
- What an agent did is a line without a ground in ours alone ([Grounds and things](#grounds-and-things)); its sign stands outside of whatever frame a shape gives it, on [the way to the answer](#heat-fuse---glow). A shape has its own manner for it, and all of it is one manner: the line told by itself, the line of several, the acts that open from it (`data-in-run`, the last of them `"ends"`), what failed, and what runs. It stays as low as ours: a turn may have a hundred.
- What is at work has a sign of its own in each shape, in the place and size of our ember, and it is the only thing a sheet may move without end [test]: once, for `.mark[data-state="working"]`, still where less motion is asked for, and with our ember back under `forced-colors`. The logo itself stays, and so does the ember on the way of `track`, where it is a stop that parts the line.
- **A shape may have features of its own**, taken from the original it was drawn after: so the owner decided on 2027-01-02, as an exception to all that is said here. Until now only Linen has some. `web/frame/features.ts` alone says which shape has which [test]; a screen asks it over `<Own is="…">` (`web/frame/own.tsx`), which fetches the piece when it is first drawn and shows in every other shape what always stood there. So nothing of it weighs on the others, another shape worn meanwhile shows or hides it at once, and giving one to a shape more is one line. What the pieces show comes from the core for every shape and knows of none. Such a piece shows only numbers the core has: one that an agent does not tell is left out, never guessed.
- No card in a card: what is a card on a page (figures, files, a notice) is flat or a pit within an open goal.
- Every state stays to be seen: pointed at, focus, chosen, off, wrong, a file dragged over it. A ground, a border or a shadow set for the state at rest wipes them out silently; look at each after a change. Focus and the edge of a control have 3:1, words 4.5:1.
- Where people bring their own colours (`forced-colors`), grounds and shadows are painted away. A thing whose edge is only a shadow gets a border there: in its sheet, or for all shapes in `web/styles/shape-lines.css`.
- A lower height or a wider face is tried at 375 px: 44 px to touch, no word cut off, no row that breaks in two.
- The first page may weigh 250 KB [test]: what only a shape or a palette needs is in its sheet, `shape-lines.css`, `shape-palettes.css` or `palettes.css`, which come when it is worn.

## Grounds and things
| Name | What lies there |
|---|---|
| `low` | the coal: the list, the gaps between the sheets; and a pit in a sheet: code, what a program printed, a field |
| `lower` | a pit in what is `low` itself: the panel of `beside` sets `low` to it |
| `ground` | a sheet: the talk, the panel, a page |
| `raised` | what lies on a sheet: a request, the head of a tray, the message box, an open goal; and the open line of the list |
| `lift` | what is pointed at or pressed, and what is chosen of a few |
| `over` | what lies over the page: a menu, a dialog |
| `glow` | the ground of what is at work, made of `low` and `cord`. How strong it is, is one number: `--heat` |

- **Things have a ground and a corner; words have none.** These are things: a request, a tray (the files a turn changed, what goes on beside it, code, a picture, a table one can work with), a question, an open goal, the message box, the rows of a group of settings.
  These are not: an answer, a line of work, a fold, a heading, a plain list on a page. They lie on the sheet and are parted by space, rows of a list by nothing but their own height.
- A tray has a hairline round it, and where it has a head, the head is `raised`. No tray in a tray: what lies inside one is a pit (`low`), or a row.
- Corners grow with the thing [test: only by name]: `small` 5 (a box to tick), `control` 7 (a button, a field, a tab, a chip of code), `tray` 10 (a tray, a line of the list), `sheet` 14, `box` 16 (the message box, a question, a request). Round is only what sends or stops, and a switch.
  In a thing with `box` corners a pit has `tray`; in a tray `small`.
- Shadows only under what one writes in and under what lies over the page.
- An empty sheet is no sheet: the panel closes by itself when it has nothing to show, or says in one line what will stand there to whoever opened it. The page of goals does not open by itself in a chat without one.
- The panel belongs to its chat: open or shut, its page, how far it was scrolled. It stands there again untouched when one comes back, and nothing opened beside one chat changes what stands beside another. Its width holds for all, and so does what belongs to a folder: the words of a commit, what is ticked for it, what was marked as seen.
- A subagent stands in the panel beside the chat it works for, whichever line leads there (`crew/agent-page.tsx`): one tab for all of them, which turns from one to the next, and the name at its head is the menu of the others, those at work first. "Open in the middle" gives it the place of the talk; on a phone it has that at once. Of the two on the screen the one the hand is at hears the keys [test], a dropped file goes to the one below it [test], and a question stands once: under the talk of whoever asks, and that of a subagent without a chat under the talk it works for, or in the panel where that covers the talk [test].
- What an agent opens for the person comes up in the panel, only where that has room beside the talk and nobody is at what stands there; elsewhere a note offers it. It takes neither the focus nor a second place: a note says who opened it, with the way back, and what the person closed comes up again only after they wrote. In the talk it leaves one low line that leads there and does not fold. Only a screen the agent made itself is a thing there, a card on `raised` with "Open" in words (`surfaces/mention.tsx`): it was made to be pressed, and a line was taken for a report. An agent has no address for what the person holds it with. [test]

## Colour
| Name | For |
|---|---|
| `line` `line-strong` `edge` | between rows and round a tray; round what is open, and a button named by its words; the border of a field, a tick, a switch |
| `ink` `soft` `faint` | what is read; what goes with it; what one looks up (minutes, paths, counts). A step down is a name, never opacity |
| `fire` | the one main act of a view, filled. `fire-text`: its words, "Awaiting decision" and what a chat asks, the ring of focus |
| `cord` `tip` `glow` | heat, and nothing else |
| `plus` `minus`, `-row`, `-word` | lines added and gone, a proof that passed, a thing that failed, a plan of which 80 % or more is used |
| `code-key` `code-val` `code-fn` `code-type` | code, the signs of the kinds of files, the sign of a step in [the flow of a workflow](#which-part-for-what), and links in what is read (`code-num`). In a terminal: violet, yellow, blue, cyan; red and green are `minus` and `plus` |

- Every colour comes from a name. [test] Text 4.5:1 on every ground, on `glow` too, `edge` and the ring of focus 3:1 (`fire` as a ground needs neither, its words do; a small mark takes `fire-text`), day and night, in every palette. [test]
- **Orange may be**: the filled act that is due (one in a view [test: one a file]), the head and the count of what waits for the person, the words of a question, the rim of a question, the ring of focus, heat, the picture of a new chat.
  **Never**: an icon, a link, any other heading, what is chosen or open, a badge, a second button, a time, "1 to review" in a line of the list (`ink`: its head is orange already). When a permission is asked, the goal's button steps back.
- The way to all goals has a number beside it as long as goals wait for the person, in `fire-text`: at the foot of the list, on a phone in its head, and in `beside` there among the four places at the foot. Where nothing waits it is a tool like those beside it.
- Heat is always said by order and words as well: no state is told by colour alone.
- Fifteen palettes set the same names, so no screen may need a name to be of a certain hue. A palette that is not made of coal has its heat in its own hue.
- A field with the focus has an edge or a ring of 3:1 (`edge`, `fire-text`), also the message box and a field that has no edge at rest.
- Without a connection nothing fades: a line over the chats and one over the message box say it, and what cannot be pressed then looks so. While a try is under way that the person waits for, both say that instead, with the sign of what is at work; the tries after it go by themselves without a word.

## Type
| Name | Size | For |
|---|---|---|
| `small` | 12 | the second line, times, counts, heads of groups, code in differences |
| `app` | 14 | everything the app says: names, buttons, menus, tables |
| `read` | 15.5 | what a person or an agent wrote, the message box, the head of a sheet |
| `figure` | 20 | the name of an open goal and its results, a dialog |
| `title` | 32 | the name of a page that is all of the view: a new chat, the first start, a page of the settings |

- Sizes only by name [test]; a layout may set `app` one step denser, a phone everything one step larger. No size between `read` and `figure`: what leads is plainly larger, or it does not lead.
- Weights: `plain` for everything; `name` for what waits for the person or is new, buttons, the head of a tray and of a group; `strong` for the four texts named above, a filled button, and what an agent wrote in bold.
  A list where every name is `name` has none. No capitals for show, no letter spacing.
- Geist speaks, Geist Mono only for code, commands and file names inside an act, never for the words behind them. The owner chose both; no check overrules that. Digits are tabular; numbers in columns end on one edge;
  a smaller figure beside a name stands on its line, not on its middle.
- A person may choose other faces for the app, the talk and code. So a face is named only by `--face-app`, `--face-talk`, `--face-code`, what a person or an agent wrote (also while it is written) carries the class
  `wrote`, and nothing counts on the width of a letter; every face of code is drawn as wide as ours. `frame/look.ts` has `faces`, `isThere(name)` and `wear(…)`.
- A line of prose ends at 68 letters; in the talk it is as long as the column, which a person sets. Names in a list, and the question of an agent there, are cut with "…" and whole in a tip; in a goal and in a dialog they wrap.

## Space and touch
- Steps by name (`--space-2` to `--space-36`). A row's insides are 6 or 8 apart, groups 16 above and 6 below their head, sides 16 beside the talk. One left edge in an area: names stand on it.
- On a phone that edge is `--side` for all pages: the name of the app, a head, a mark, a field and a tab begin on it. [test] What is pressed over its whole width reaches 8 px further. The beat is the shape's own, in its `:scope`: `--row` for a line of the list, `--row-rest` for one that rests. `--to-work` is the room between words and the work they announced, on a desk too, and `--from-work` that before the next words: a line of work without a frame stands nearer to the words over it, a framed one has the same room over and under it, and 8 px to the next frame or to what came of it. It begins on their edge, and keeps its place and height when it ends well. [test] Tabs stand right under the name of a page, and what one can do under them, so that they stay in place whichever is open. [test]
- **What belongs together stands together.** The talk grows from the message box up: the last words are right over it, and a question right under its reason; the empty room is above, where nothing is missed.
  Where and how a new chat works is one line under its box.
- `--bar`, `--tall`, `--tool`, `--row` are the heights. What holds text has its height in the measure of the text (`rem`), so that it grows with it; only a least height, a drawing and the 44 px of a finger are in px. [test] Under a finger all one presses is 44 px; a small mark gets its room from an unseen `::after`.
- Every icon, of any size, is drawn with one line (`--stroke`); 16 px, before a line of the talk 14, a chevron 12 (`className="small"`). Claude's mark stands on the tile its maker gave it; in the list of chats the marks have a column of their own before both lines.
- `start` and `end`, never left and right. [test] Words half as long again must fit. A person's or an agent's words stand in `<bdi>` (`Row` and `Fold` do it for their names); only icons that point somewhere are mirrored.
- A phone is under 760 px, one sheet at a time and the coal behind it unseen. Under 1180 px the panel is a drawer. Feet and heads keep the safe areas.

## State: a shape and a word (`<Mark>`)
Solid with "?": **asks**, yours. Ring with a tick: **ready**, to review. Ember on its track: **working**. Bare tick: **done**; in `plus`: a proof that **passed**. Dashed ring: **unchecked**, also a piece of a change that no test would miss. Ring with a cross: **failed**. Thin ring: **queued**.
In `inline` the list of goals says the state in words and leaves the mark out; everywhere else the mark has its word or its name for a screen reader.
Groups in this order: Awaiting decision, Ready for review, Working, Done (closed). Longest waiting first.

## Heat (`<Fuse>`, `--glow`)
- **The ground of a line**: at work it is `glow`; warm it has as much of it as cache time is left; then none. For every agent, also one that tells no time: at work is hot, at rest is cold.
- **The fuse**: the bottom edge of such a line and of a goal at work, and the rim of the message box, round its corners. Its length is the cache time left, its tip is bright, what has burned is gone. At work the whole cord glows low and a light runs along it; in the list the light runs alone, for the ground of the line glows already; for less motion the cord stays, as a light that stands still says nothing alone.
- **The way to an answer**: what an agent does and says until it answers hangs on one line, a stop for each: a sign in a ring for what it did, a dot for what it said, an open dot for what it thought, the cord's own colour round what runs now. The line begins and ends with a stop, and the answer stands off it, on the edge of the talk. While a turn runs nobody knows which words are its answer, so they stand on the line until it is over. In `track` there is no second line: the stops stand on the way.
- **The way**, in `track` alone: a line from the ember of the logo to where the person acts. It has no length to read, only what stands on it: a mark is a stop, a ring what was asked, a thick stretch the time an agent worked, a gap what nobody checked. Bright is the way to what is open, the rest is `line-strong`. While the agent of this chat works, it is the cord itself, and one light runs down it, into the message box and on along its rim.
- Nothing else is a line that means something. How far a thing has come is said as "2/4"; no bar, ring or sparkline stands in for a number. In the panel of the plans each meter has a bar with its number beside it, so has a command in the background how much of its tests is over (**ShareBar**, in `soft`: it is neither heat nor a proof), and in the message box the context of the chat has a small ring with its share beside it. A length of time may be drawn as a length, as in the lanes of Flow: `faint` worked, `ink` at work now, hollow waits for the person, a mark in `minus` failed, a gap in the line a time in which nobody worked. What a lane shows is also said in words.
- **Charts stand only where numbers are the subject**: in Usage, as a tab beside a chat and as a page of the settings. Linen has small ones of its own where the thing itself is a length: what fills the context, the time of a turn and of a flow, the lines of each turn, the runs of a schedule; the same words and numbers always stand beside or under them. A curve stands beside its number and never in its place; one measure at a time over the days, with what stood where one points; a bar under a name, as long as the number the table is sorted by; and the grid of the last days, each as warm (`cord`) as agents worked long on it. A measure has one colour everywhere: chats and turns `--series-1`, cost `--series-2`, tokens `--series-3`, time `--series-4`. What is drawn can be stepped through by keys. A press on a day opens it, a finger reads it first and opens it by a button; the way back stands where the time is chosen.
- The page of usage is one row of tabs, each with one question, and says each number once. **All**: what does my work use? One choice of project and time, the figures, their days, what used it. **A provider**: how long does my plan last? Its card, its history, and what used the period that is chosen in the history, the only choice of time there. One fold at the end says how it is measured.
- On the tab of a provider one thing is loud: the period that is looked at, in `ink`; what it is compared with is a hairline in `edge`, an even pace is dashed. Models have the colours of a chart (`--series-1` to `-4`), given by the day each was first used, never by rank, with a legend that has their sums; the fifth and all after it are `faint` together. What of a limit is 80 % or more is `minus`. A finger, a pointer or the arrow keys read a day in the line above the drawing, never over it; on the curve itself a finger or a pointer reads that point of the loud one, which gets a dot there. What is drawn also stands in a table or a sentence.

## Home pages

- The page of a new chat is one of eight (`StartSceneSchema`, `web/start/homes`): Ember Forge, Horizon, Rift, Cinder Track, Ember Bend, Summer Lagoon, Split Workbench, and one without a picture. The pictures are the owner's own; what they draw is not to be made anew.
- The largest words on the page say something: they are the project one's words go to, and pressed they lead to another. No greeting, no logo over it (it stands in the list already), no card round what needs none, no light that means nothing.
- From top to bottom: the project, the box with branch, agent, level and the button for a goal over the words, and on three of them the tools of the project, bare on a ground of their own, for a long message pushes them over the picture [test]; the last says how many files are not committed. All of it begins on one edge, where the letters in the box begin. On a phone the box is at the foot. A level that adds nothing is its drawing alone, for "Nothing added" is no news; the goal keeps its words on a phone too.
- The workbench has no picture: beside the box lie the files nobody has committed yet, each a press from its changes. The box stays in view however many they are [test], and nothing moves when they come. In the lagoon the mark is a buoy on the water.
- Their fire is the ember of the logo (`--ember-hot`, `--ember-glow`) in every palette; only the lagoon has colours of its own. The name is set as large and as heavy as each page wants it (`--size-hello`, `--weight-hello`) and can be read over every picture, three to one. [test]
- A picture comes over the line only when it is chosen, has a left and a right in every language, tells how agents stand (`data-heat`), and rests after a minute without a hand, under a dialog and on an empty battery. [test]
- Whoever the list calls at work burns there too, also one with only a command left in the background: an ember stays where it is from turn to turn. [test] A box that has the focus by itself does not make it glow, only a hand or words do.
- The logo leads there from everywhere. [test] On a phone the one who works or waits longest stands under the name.

## Subagents at work

- Beside the lines of the subagents, in Flow and small in the tray of a chat, stands who works for whom, drawn in one of four ways (`AgentsDrawnSchema`, `web/drawn`): coals, one line, a flap board, an orchestra; or not at all. Each figure stands at the height of its line. Beside more than twelve lines nothing is drawn.
- It says nothing that its line does not say in words, so a screen reader hears none of it. The small one is a button to Flow.
- **It moves only when something happened**: a subagent is called, does something else, asks, is answered, ends. A line that is folded away or out again is not that. [test] In between nothing runs, not even a timer. What comes faster than one can see is left out, and the last of it is always shown. [test] It stands still for less motion, out of sight and on an empty battery.
- What moves is moved by the browser alone (`transform`, `opacity`), and what belongs together ends together: each end is a new picture of the whole page. Eight at work may cost 2 % of the page's thread.
- Only the coals and the orchestra take their colours from the palette. The board is as dark as one in an airport, by day too, and each animal of the one line has its own. [test: nowhere else]
- A fifth is one more file with the same parts as the others (`Drawing` in `stage.ts`), its name in every language, and a word of at most eight letters for each thing an agent does, where it writes words. [test]

## Motion
- Only the light along the fuse and the ember move without end, and the picture of a new chat, which sleeps after a minute without a hand on it. [test] The drawing of [subagents](#subagents-at-work) moves at each thing they do and then rests. No spinner, no pulse, but for the one sign of what is at work in a [shape](#shapes). For less motion all of it stands still.
- Colour answers at once when pointed at, `--quick` when it leaves. A pressed button gives by 3 %. Heat comes and goes in `--slide`. Menus and tips open from where they were called, `--open`, by opacity and a little scale, and close faster.
  Drawers and, on a phone, menus slide, `--slide`. What the keyboard calls appears at once.
- A sheet with a handle follows the finger that pulls it down (`parts/pull-down.ts`), from the handle or from what is in it where that is at its top, and closes when it is let go far down or with a flick. No handle on what no finger opens, such as a card that comes under the mouse.
- What gets another place because of what happened or was dragged glides there, `--slide` (`parts/glide.ts`): a chat in the list, a waiting message, a step of a workflow. What the keyboard moved is there at once, and nothing glides away under a hand: a mouse that comes finds all in its place, a finger stops it until it has pressed.
- Pointing only under `@media (hover: hover)`. Never `transition: all`. [test] Nothing moves what is being read.
- A line keeps its height when its state changes: its words change in place.

## Which part for what
**Button**: plain, `bare` (tools, a way out), `main`. **Row**: one line of any list. **Fold**: work already done. **Choice**: up to five, all seen. **Menu**: more, or acts; with a field to find in over ten, or in groups. What one of its lines opens has that line's name on top, which leads back. **PageTabs**: what belongs to one page and has addresses of its own; each says itself in a word or two. **Switch**: acts at once.
**Field**: a name or a number; in the settings a row like the others (`look="row"`). **FileSign**: the kind of a file before its name, one drawing in a colour of code; a test is green.
**ShareBar**: how much of a thing is done, always with the number beside it. **ProjectMark**: before the name of a project wherever it is named, but in a line that the mark of an agent leads, and not as a first letter over a new chat. **ProjectPicker**: wherever a project is chosen. **Notice**: the app's own trouble, in place, one line. **Tip**: the name and key of a mark without words. **AskMore**: opens under a button that ends in "…".
A plain button has a `line-strong` round it and no ground; so has each of a **Choice**, and the one that holds is filled with `lift` and has no line. A [shape](#shapes) may cut both in its own way: Linen gives a button a ground and a breath of shadow, and most lay a choice into one track.
**Checkbox**: a yes that counts only with the act under it, or one of many; **Tick** is its box alone, for a line with words of its own; over a list one of them stands for all, with a stroke while only some are chosen. **ToggleGroup**: a few, of which any number hold. **PickOne**: one of many behind a button, with the mark of what is chosen before its name; **FormSelect** the same in a form the browser checks. **FilterMenu**: what narrows a list, in groups.
**Field** with a `step` has − and +. **TagInput**: several short values. **TextArea**: words of several lines. **OtpInput**: a code, a cell for each letter. **MomentField**: a day, a time or both; under a finger the field of the system, where there is a mouse our calendar beside it. **FormField** is the frame of those with a name: name, note, fault.
**EmptyState**: what will stand here, and the first act. **Loading**: bars where words will stand, and they lie still. **Breadcrumb**: a path, each step a press. **Kbd**: a key, as this keyboard has it. **HoverCard**: a look at what a name stands for, which one can go into. **useContextMenu**: the other button on what has three dots; it stands round nothing, for how a list is laid out may hang on its place. **Card**, **Badge**, **Avatar** (a person, never an agent), **Separator**, **ScrollArea**, **CommentThread**, **Trend**, **StepList**, **Behind** (more wait under this one), **Spinner** and **ThinkingLoader** (our ember with its words, and nothing that turns).
**Pane**: a card whose head and foot are lines of their own, for a list, a table or a drawing with something at the end of its head; for a few words there is **Card**.
`web/parts/show.html` also has parts no screen uses yet: ProgressTracker, ChangeSummary, NotificationStack, TipsPanel, Pagination, FilterMenu, ColorPicker, Rating, ReactionBar, ProfileMenu, EmailDraft. Take one of these before you draw another.
**Options** (with **AskedText** over it and **OwnWords** as its last line): the answers to a question, wherever it is asked: in a goal, in a chat, in the list, over its pictures. One frame, a line for each answer, so that all begin on one edge and what is pressed ends on the other [test]; an answer is never cut, for one agrees to it. An arrow sends at once, a tick only chooses and a button sends: so it is with several questions or answers at once, with commands, and where an answer has a picture of its own. What is due has its arrow on `fire`, what the agent recommends says so under its words. The question itself stands out from what leads to it. Short acts with a verb of their own (a permission, a plan) stay buttons.
**Dialog**: only before something is lost for good. What is worked on over the chat without leaving it, a picture (`chat/markup.tsx`, `chat/pictures.tsx`) or the workflow of this chat (`settings/chat-workflow.tsx`), is a large sheet of its own on `ground`, and the whole screen on a phone. **HoldButton**: its act, where a chat is lost: held until it is full, and one press with the keyboard.
**Swipe** (`list/swipe.tsx`): under a finger a line of the list uncovers what is done most with it. All of that stands in its menu too, and what is done at once has a way back.
**Who wants in** from outside (`start/knocks.tsx`): the one question that belongs to no chat, so it stands at the head over whatever is open. Its two words lead, its two buttons are alike, and a press in the first moment does nothing: nobody is to be drawn or hurried into a yes.
**A newer version of the app** (`start/update-card.tsx`): a card in the top corner, under the heads, over every page but the one of the settings that says the same. What brings it, how far it is and what starts it stand in it, one act at a time and never filled, for it can wait. Put away it comes back once when the version is there to start, and once when that failed.
The settings are eleven pages and the agents, no more [test]: `homes` in `settings/pages.tsx` says which. What is new becomes a row of a page there is, or a tab of the one it is nearest to (`PageTabs`), never a twelfth line. A tab keeps its own address, is found by its own name, and one thing of its list has a page without tabs and a way back.
**A page of the settings** is made of groups (`Part` in `settings/pieces.tsx`): the name of a group, and a line about it where it needs one, stand on the sheet, its rows on one card (`box`, a hairline, `tray` corners). There is one kind of row, 56 high and 60 on a phone: the name with a short line under it at the start, the one control at the end, a hairline to the next. Only what is pressed over its whole width, a table and a choice with a line for each reach from edge to edge of the card. On a phone the words in a card stand on the edge of the page, and the card reaches past it.
  A list is added to in one way: **+ Add…** at the end of its head opens a `Form` in place, and while the list is empty its card says what will stand there and has that button. [test] What is changed most comes first; what few people change is folded at the end (`Advanced`) and opens for whoever looked for one of its rows. [test] A text keeps itself when one leaves it and says so. [test] An explanation is one short sentence and never says the name again.
  Why something was refused stands last in its group, its form or its page, never over what was pressed, stays in view at the foot until one closes it, and is not said as saved. [test] What is taken away or put back to the default says so with a way back (`tell`); only where there is none a `Dialog` asks first, and its button ends in "…". What a row or a page gets later, such as its way back, has its room from the start. [test] With a project chosen the page says what a change holds for (`scope` of `Leaf`). [test]
**The flow of a workflow** (`settings/workflow-card.tsx`, `workflow.css`) is drawn the same in the settings, for one chat and at the setup of "Plan and delegate". A card has two parts: on the upper one a sign on a tile, the name and who does it, on the lower one the thing itself: the command, the number, the model, which is also where it is chosen. The sign has the colour of the kind of work, and so has a breath of the ground beside it: planning and working `code-key`, building `code-num`, looking at it `code-type`, what the app runs `code-val`, a person and a branch `soft`, the landing `plus`; a step that this change does not reach has none.
  A line goes from the port of one card to the arrow at the next, `faint` on the way a change takes and `line-strong` elsewhere, in `ink` beside the card that is pointed at; it turns round a corner, and is dashed where it leads to a card that still wants a model. Such a card has a dot at its sign and its words in `fire-text`, for it waits for the person. What can be added stands on the line, before it parts.
  With room a workflow runs from the top down, the ways of a branch beside each other, and the settings of a step stand at its side; without, all hangs under each other. What is given back is a line outside of the steps: dashed while it only may be, and in `fire-text` with its count where it was, for the owner chose that on 2027-01-02. The setup of "Plan and delegate" lies from the start to the end instead, with a lane for each who builds. A style sets the grounds, lines and corners by the names at the head of the sheet, never the order of the two parts.
Where none of our parts fits, look for a free item of affectUI before you draw a new one ([AGENTS.md](AGENTS.md) says what may be taken). What is taken becomes a part like any other and keeps every rule here: its look in a `.css` beside it, our colours, sizes and icons, `start` and `end`, its words in the files of words, no motion without end.
What Git holds of a project stands in the page of the changes as one row of pills (`changes/more.tsx`): changes, commits, branches, worktrees, pull requests; in Linen also turns (`changes/turns-page.tsx`), after the changes. What is opened from a list belongs to its pill and has a way back; the line of the branch stays under all of them but an open pull request.
In the message box: agent, model and effort are one button and one sheet (`chat/model-sheet.tsx`), the agents at its side, their models one line each, the effort under both as a slider with a stop for each step; a press on a model chooses it and the sheet stays. Where the person has several accounts with the agent, the one of the chat stands at the head of its models: in a new chat a menu, then only its name. With one account nothing says so anywhere.
  How much an agent thinks is set there by that one slider for every model and in every shape, never by a button for each step: dots on a rail, the word of the step beside it, the way back to the default at the end. [test] A shape cuts only its knob and its rail, by the names at the head of `chat/effort-slider.css`. "Default" as a model has the steps of the model it stands for; a stop of its own, a hollow one before the others, is there only where nobody knows which step an agent takes by itself. [test]
What an agent may do is a **Pick** (`chat/pick.tsx`): an icon, a short name and one short line for each, what is dangerous apart and in `minus`, what is rare behind "More" as long as it is not chosen.
In the talk, what the agent said and thought never folds: it may tell what stands nowhere else. All of it is `ink`: what is said on the way stands on [the line of the turn](#heat-fuse---glow), the answer off it. A thought is `app` and has an open dot there, so that it is told from what the agent says; within what a subagent did it has its sign (the brain). What it did in between is the second line of the words over it, `app` and `faint` in one face,
  with the sign of its kind, a hammer where there are several; it opens to the single acts, which hang on a hairline under that sign, a command there by itself in the face of code. What runs has the ember, what went wrong the cross and says how it ended ("npm run lint failed, code 1"),
  and while something runs its line also counts what failed before. What one looks up (a time from 10 seconds on, the lines a change added) stands right behind the words, never at the far edge. Once the turn is over the acts go behind "Worked for 43 sec".
An act that ends badly keeps its line and says how: one that was not allowed has the cross and "not allowed", one the turn left without a result says "stopped" or "cut off". One run again is a new line; the failed one stays.
What went with a message lies right under its words, with the time under both (in `beside` it stays in the box), from the moment it is sent: what waits for its agent is drawn as what was taken up, so that nothing moves then. One picture is shown whole, several are tiles of one size, and their place is as high before they are there. So it is with the pictures an answer names, under its words once they are written: six tiles at most, the last says how many more there are, and what cannot be shown is a link alone. Files sent without a word have no words over them but in `beside`, where those stay at the top.
What whoever tried a goal saw stands under the proofs (`goals/proof-list.tsx`): tiles of one size, also one alone, each with the top of its screen and one line that says what it shows; a press opens them large, with all of its words below.
A question or a permission stays in the talk once it is over, with what was answered, or that nothing was.
What goes on beside the turn stands in one tray at the end of the talk (`chat/background.tsx`), and nowhere else: the agent's own helpers and those with a chat, then commands. Only there stands what a helper is at, for how long, and what stops it. Up to three have two lines each and what they run on; more have one line each, behind a head with their numbers, how many wait for the person, the longest time and one sign for each agent, its mark, and for commands. Opened, many take 40 % of the window and scroll in themselves. A command says in words what it is for, with its line under that; one that runs tests has at the end of that line how much of them is over, as soon as its log tells it, and where that is too narrow for both, in place of the line, so that the row keeps its height. The words beside the number go before the number does, and in a tray of many it stands alone. It opens to a pit (`chat/printed-here.tsx`) with the whole line and what it prints, which follows its end; where that was read in a file, the file is named. A helper that a helper called stands right under that one, a step further in, there, in the list of chats and in the talk (`crew/tree.ts`). "Stop all…" asks in that head.
Where a helper was called, the talk has a line of work as for an act (`chat/helper-row.tsx`; an `.act-line`, so that a shape draws both alike): at work it only says that it was called, ended it says in the same height what came of it. More than three called one after the other are one line, with how many failed, and open to theirs. The page of a helper has no tray, so there the line says all.
A link is `code-num` and underlined and has no ground, code that leads nowhere has a ground and no line. Before the name of a file stands its sign. A turn that changed one file has one line for it, without a head.
What the agent has not read yet stands over the words one writes, one line each, with when it goes in `small` and its one act beside it, always to be seen: first what is in the turn already ("Read it now"), then what waits for its end ("Into this turn"). Enter goes into the turn where the agent can take it, `⌘⏎` is read at once; the rarer ways stand behind the plus and the three dots.
What helps with a word that is typed (`chat/suggestions.tsx`) has its names on one edge and what they do on another. Commands stand by who brought them, the nearest first; only the chosen line says all it does and what may follow. A command at the head of a message is a tag (`.command-tag`), in the box, in what waits and in the talk. So is what a message names behind "@"; in the box it has only the ground of the tag, for no letter may move there, and a preset has it only where its agent is told of it [test].
The menu of a chat (`list/chat-menu.tsx`) has nine lines at most while the chat rests [test], "More…" and "Delete for good…" among them, and in the open chat one more where its agent shares its terminal; to stop what is at work stands over them, and on a phone the three pages that have no other way there. All else is one step further, under "More…", in groups with a line between them, what is near to the talk first. All that rings or is quiet is one line, "Notifications…". Whoever adds a line takes another one further in.
Behind the plus stands what goes with a message or is done with the chat (`chat/plus-menu.tsx`). A line of a menu that cannot be pressed now stays, `faint`, says why under its name in place of its fact (`off`), and does not light up under the mouse; one that never can is not there.
What a message becomes when it is sent is chosen there too, without a form, and in a new chat also over the words, where a second press takes it back: a goal (`chat/as-goal.tsx`) is a mark over the words, which can be taken off, and beside it one line that says what changes for this chat. It goes and comes back with the words. [test] What a message answers (`chat/reply.tsx`) is such a mark too, and once it is sent a quiet line over its words that leads there. What else a message may become gets the same mark, never a page of its own.

## Words
- **Say a thing once, where it is needed.** The files a turn changed stand in its tray, and in the panel when it is open: then the tray does not point there. What waits for a yes stands in the card, not in a line above it as well.
- **Show it, do not label it.** "16.4 ms" and under it "needs under 17" needs no "What proves it" before it. A field gets a label, a result does not. A sentence that explains what the label says goes; one that says what it costs or what is lost stays, in one line, or in a tip.
- No "!", and no full stop after a label. [test] A change says what it is compared with. Whole minutes: "90 min", never "90 min 0 sec".
- Buttons name the act: "Merge and push", "Commit…", "Request changes…"; never "OK". "…" means that something is asked first. A sentence beside a landing button says all it will do.
- An error names what failed in the system's own words, what was kept, and the way on. An empty place says in one line what will stand there, and gives the first act if there is one.
- What says that something is going on names what the agent or the core told. Where nothing was told, it guesses no step.
- Under 0.1 s: only the result. To 1 s: the button is held and keeps its width. To 10 s: its word becomes what is happening. Longer: a line of its own with the time, and one may leave.

## Three layouts, one app
All are sheets on coal. `inline` is a desk: two sheets lie side by side, what is worked on lies in the talk. `beside` is a hearth: **one** lit sheet, the talk, from edge to edge, and coal on both sides of it, on the left the chats, on the right the work, both by heat.
In every layout what is asked, the words, tables, cards and the message box stand in one column, on the same two edges, however wide the sheet is. [test]

| | `inline` (first for a new person) | `beside` |
|---|---|---|
| Sheets | talk and panel, with corners, a gap of coal between them | the talk alone, no corners, no gaps; list and panel are `low` |
| A line of the list | with corners, 48 high | from edge to edge, the time beside the name, denser |
| What was asked | a thing on the right that goes with the text | a box as wide as the talk that stays while one reads its answer; on a phone a band across the sheet |
| Goals | in the talk, opened where they stand | a line in the talk; in the panel, whose first tab is "Goal", they lie on the coal and glow as chats do |
| Tabs of the panel | the open one is filled | the open one is cut out of the head and stands on the ground it opens |
| Phone | finding and new chat at the foot | a bar of four at the foot |

`track` is `inline` with the goals taken out of the words and hung on a line over the sheets. What the table does not say of it is as in `inline`.

| | `track` |
|---|---|
| The line | out of the logo, along under the head of the chat, down beside the talk, into the message box or the button that lands a goal; the words begin 56 from the edge, at the line and not in the middle |
| Goals | at their stop, in the order they travel: Working, Awaiting decision, Ready for review, Done; two of each, of Done none, the rest a press away. An open one takes the place of the talk, and the line turns down to it from its stop |
| What was asked | a band as wide as the words, its ring on the line |
| When it is low | with a goal open, or a window under 720 high, the stops are names and numbers, and a waiting question has its button |
| Folded | by the button at the end of the line or `H`, kept on the device: names and numbers lie on the line itself and the talk has the room; what waits keeps its colour and, from 900 on, the title of its goal, and its press leads to the answer. Under 640, where four names have no room, only what waits is written out |
| Phone | the four names and numbers over the talk; a press opens the list of goals |
| No line | with two chats side by side, a new chat, a page or a setting |

Words, marks, keys, order, folds, drafts and what a press does are the same in all; changing the layout keeps the open chat and the place in it.
Keys, outside a field: `N` the longest waiting question, `J` `K` next and previous goal, `W` Flow, `S` Usage, `⌘K` find, `Esc` back. All others stand on the page of keys, where each can be laid elsewhere or switched off.
