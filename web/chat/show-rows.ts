import type { Act } from '../../protocol/events.ts';
import type { Item } from '../../protocol/items.ts';
import { writer } from './tests/rows.ts';

const run = (command: string, note?: string): Act => ({ kind: 'run', command, ...(note && { note }) });
const read = (path: string): Act => ({ kind: 'read', path: `/p/${path}` });
const edit = (path: string, diff: string, added: number, removed: number): Act => ({ kind: 'change', files: [{ path: `/p/${path}`, how: 'edit', diff, added, removed }] });
const other = (name: string, input: unknown): Act => ({ kind: 'other', name, input });

const sleepDiff = '@@ -11,2 +11,2 @@\n let last = performance.now()\n-const REST_AFTER = 10_000\n+const REST_AFTER = 60_000';
const drawDiff = `@@ -31,9 +31,8 @@
 export function draw(ctx: Ctx, t: number) {
-  ctx.clearRect(0, 0, size, size)
-  for (const coal of coals) {
-    ctx.shadowBlur = 24
-    ctx.fill(coal.path)
+  // Cold coals are drawn once, only the sparks are drawn again.
+  ctx.drawImage(bed, 0, 0)
+  const head = (t / LAP) % 1
+  for (const spark of sparks) {
+    ctx.drawImage(glow, at.x - 12, at.y - 12)
   }
 }`;
const tests = `${Array.from({ length: 209 }, (_, n) => `✓ part ${n + 1}`).join('\n')}\nring.test.tsx    \x1b[1m38 passed\x1b[0m\nsleep.test.ts    \x1b[1m11 passed\x1b[0m\n\x1b[32m49 tests passed, none failed\x1b[0m`;

export const answer = `There are two main causes: the page only draws 30 times a second on a 120 Hz screen, and it stops dead after 10 seconds without a touch.

| Measured on a 120 Hz screen | Before | After |
|---|---|---|
| Each draw | 33 ms | 16.4 ms |
| Rests when nobody touches | 10 seconds | 60 seconds |

\`ring-drawing.ts\` now draws with the beat of the screen instead of the clock, see \`src/home/sleep.ts:12\`. To measure it yourself on this computer:

\`\`\`bash
node scripts/measure-frames.mjs --hz 120
\`\`\`

Three things are done. One more needs your choice.`;

type Writer = ReturnType<typeof writer>;
const start = Date.now() - 240_000;

function finished(it: Writer, how: 'done' | 'stopped' = 'done') {
  it.turn({ model: 'Opus 5.6', how, used: { input: 12_400, cacheRead: 310_000, cacheWritten: 0, output: 3100 }, endedAt: start + 89 * 60_000 + 1000 });
  it.asks('The app stutters when it opens and sometimes freezes. Find why and fix it all, each draw under 17 ms.');
  it.says('Let me measure first.');
  for (const name of ['ring.tsx', 'sleep.ts', 'ring-drawing.ts']) it.does(read(`src/home/${name}`), 'ok', { text: '     1\tlet last = 0' });
  it.does(edit('src/home/ring-drawing.ts', drawDiff, 58, 22));
  it.does(edit('src/home/sleep.ts', sleepDiff, 4, 3));
  it.does(run('npm test -- ring'), 'ok', { text: tests, exitCode: 0 });
  it.says(answer);
}

function atWork(it: Writer) {
  it.turn({ how: 'running', model: 'Opus 5.6' });
  it.asks('Good. Now try to break the fire ring, see what is still wrong, then build it anew.');
  it.says('I will run the tests again, fix how it rests, then have two other agents try it.');
  for (let n = 0; n < 14; n++) it.does(read(`src/home/part-${n}.ts`), 'ok', { text: '     1\texport {}' });
  it.says('Now the tests.');
  it.does(run('npm test -- ring'), 'ok', { text: tests, exitCode: 0 });
  it.says('Only how it rests is left.');
  it.does(edit('src/home/sleep.ts', sleepDiff, 1, 1));
  it.says('Now the whole flow.');
  it.does(run('npm run e2e'), 'failed', { text: 'home.spec.ts:41  \x1b[1mthe fire ring does not start again after a touch\x1b[0m\nExpected: running   Received: resting', exitCode: 1 });
  it.says('A touch does not wake the fire ring yet. I am fixing it while the two agents keep trying.');
  const one = it.does({ kind: 'helper', title: 'Try to break the fire ring', model: 'Sonnet 5.6', wish: 'Open the app on port 3010 and find a way to make the fire ring stop at the wrong time.' }, 'running');
  it.does(read('src/home/ring.tsx'), 'ok', { text: 'x' }, { parent: one.itemId });
  it.does(run('npm run e2e'), 'running', undefined, { parent: one.itemId });
  const two = it.does({ kind: 'helper', title: 'Try on a 60 Hz screen', model: 'Sonnet 5.6' }, 'running');
  it.does(read('src/home/ring.tsx'), 'running', undefined, { parent: two.itemId });
  it.does(run('npm run build'), 'running');
}

/** Helpers that have ended, a few and many, and many at work: five of the agent's own, and six with a chat (`show.tsx`). */
function calledMany(it: Writer) {
  const wish = 'Read every page of the shop, and tell which of them does not say what a thing costs.';
  const own = (title: string, state: 'ok' | 'failed' | 'running', text?: string) => it.does({ kind: 'helper', title, model: 'Sonnet 5.6', wish }, state, text ? { text } : undefined);
  it.turn({ model: 'Opus 5.6' });
  it.asks('Have two others look at the shop first.');
  it.says('I call two for the shop.');
  own('Read the prices', 'ok', 'All 48 pages say the price, but the page of the vouchers says it only once the voucher is chosen, which is too late.');
  own('Try the till', 'failed', 'No such model');
  it.says('One found something, the other did not begin. Four more for the rest:');
  for (const [at, title] of ['Look at the stock', 'Look at the returns', 'Look at the vouchers', 'Look at the mails'].entries()) own(title, at === 1 ? 'failed' : 'ok', 'Nothing wrong here.');
  it.says('Three found nothing wrong.');
  it.turn({ how: 'running', model: 'Opus 5.6' });
  it.asks('Now all of it, as many as you need.');
  it.says('I give each part to one of its own.');
  for (let at = 0; at < 5; at++) it.does(run(`npm test -- part-${at}`), 'running', undefined, { parent: own(`Part ${at}: the words of every sample in the talk`, 'running').itemId });
  for (let at = 0; at < 6; at++) it.does(other('mcp__cindertrack__helper_start', { task: wish }), 'ok', { text: `"look-${at}" (${`helper${at}`.padEnd(12, 'x')}) works.` });
  it.does(other('mcp__cindertrack__helper_wait', {}), 'running');
}

/** Each thing once that is easily forgotten. */
function everyState(it: Writer) {
  it.turn({ how: 'stopped', model: 'Opus 5.6', endedAt: start + 50_000 });
  it.asks('Stop for now, let me look.');
  it.does(run('npm run build'), 'lost', { text: 'vite v8.4.6 building…\ntransforming (212) src/home/ring.tsx' });
  it.turn({ how: 'running', woken: true, model: 'Sonnet 5.6' });
  it.put('folded', { reason: 'full', summary: 'The conversation goes on from this summary.\n\n1. **The task**\n   - The fire ring has to run again after a touch, under `17 ms` a frame.\n2. **Files changed**\n   - `src/home/ring.tsx`: draws the cold coals beforehand.\n   - `src/home/sleep.ts`: sleeps after a minute.\n3. **Left**\n   - Run `npm run e2e`.' });
  it.put('folded', { reason: 'early' });
  it.put('said', { level: 'warning', text: 'A message has not reached the agent and waits in the queue: connection lost' });
  it.put('said', { level: 'info', text: 'From here Codex goes on in place of Claude', more: 'With the next message, Codex is told what you and Claude wrote.\nNot carried over: what Claude saw in files and commands.' });
  it.thinks('**Why** the fire ring stops\nIt may be the clock.');
  it.says('I will plan first.');
  it.does({ kind: 'plan', steps: [{ text: 'Measure again', state: 'doing' }, { text: 'Rewrite with WebGL', state: 'open' }, { text: 'Build the new version', state: 'open' }] });
  it.does({ kind: 'plan', steps: [{ text: 'Measure again', state: 'done' }, { text: 'Draw cold coals beforehand', state: 'doing' }, { text: 'Build the new version', state: 'open' }] });
  it.says('Single steps:');
  it.does(run('git push --force'), 'refused');
  it.says('Try again:');
  it.does(run('npm run lint'), 'failed', { text: 'src/a.ts:4 error  Unexpected any', exitCode: 1 });
  it.says('Fixed, run again:');
  it.does(run('npm run lint'), 'ok', { text: '', exitCode: 0 });
  it.says('Find and open:');
  it.does({ kind: 'search', query: 'requestAnimationFrame', where: '/p/src' }, 'ok', { text: 'src/home/ring.tsx:12\nsrc/home/sleep.ts:3' });
  it.says('Read the docs:');
  it.does({ kind: 'fetch', address: 'https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame' }, 'ok', { text: 'The window.requestAnimationFrame() method…' });
  it.says('Ask Figma:');
  it.does(other('mcp__figma__get_file', { file: 'Cinder / Home', depth: 2 }), 'ok');
  it.says('All of it:');
  for (const name of ['ring.tsx', 'sleep.ts']) it.does(read(`src/home/${name}`), 'ok', { text: 'x' });
  it.does(edit('src/home/ring-drawing.ts', drawDiff, 58, 22));
  it.does(edit('src/home/sleep.ts', sleepDiff, 4, 3));
  it.does(run('npx playwright test --project=webkit src/home/tests/ring.browser.test.ts'), 'failed', { text: 'Error: x', exitCode: 1 });
  it.does(other('mcp__figma__get_file', { file: 'Cinder / Home' }), 'ok');
  it.says('Only reading:');
  for (const name of ['ring.tsx', 'sleep.ts']) it.does(read(`src/home/${name}`), 'ok', { text: 'x' });
  it.says('Asking you:');
  it.put('ask', { askId: 'q', by: "Anna's iPhone", state: 'answered', ask: { kind: 'question', questions: [{ id: 'a', text: 'May reordering the chats take more than 1 second?', many: false, free: true, options: [{ id: 'y', label: 'Yes' }, { id: 'n', label: 'Keep it as it is' }] }] }, answer: { kind: 'replies', replies: { a: { options: ['y'], text: 'but not more than 2 seconds' } } } });
  it.put('ask', { askId: 'p', by: null, state: 'answered', ask: { kind: 'plan', text: '## Plan\n\n1. Measure\n2. Fix' }, answer: { kind: 'plan', agreed: false, note: 'Leave out step 2' } });
  it.says('Words of a stranger: [click here](https://github.com@evil.example/x), ![](https://track.example/pixel.png) and ![diagram](docs/missing.png).');
  it.does(run(''), 'running');
}

/** An agent that tells what it finds between its steps, partly aloud and partly in thought, and works through the tools of a server. */
function tellsAsItGoes(it: Writer) {
  const shell = (code: string) => other('mcp__plugin_context-mode_context-mode__ctx_execute', { language: 'shell', code });
  it.turn({ how: 'running', model: 'Opus 5.6' });
  it.asks('fix how % is shown in v2, where is this threshold set? by default it is the context window of the model, make it auto for all providers, only to be changed in settings?');
  it.says('I am reading the docs on the "auto" level, where v2 gets the context numbers of each provider and what Settings already has.');
  for (const code of ['curl -sL https://code.claude.com/docs/en/model-config.md', 'git grep -n foldAt -- web protocol core adapters', 'git grep -n contextWindow -- adapters']) it.does(shell(code), 'ok', { text: 'x' });
  it.says('Settings already has a threshold field (`foldAt`, written to `~/.claude/settings.json`). I am reading the code rules, the flow of numbers and the SDK API.');
  for (const command of ['cat CODE.md', 'sed -n 25,95p adapters/claude/events.ts']) it.does(run(command), 'ok', { text: 'x' });
  it.does(shell('grep -rnE context web core protocol'), 'ok', { text: 'x' });
  for (const name of ['adapters/claude/events.ts', 'adapters/claude/course.ts', 'CODE.md']) it.does(read(name), 'ok', { text: 'x' });
  for (const code of ['sed -n 305,440p adapters/claude/open.ts', 'sed -n 520,570p adapters/claude/open.ts', 'ls adapters/claude/tests', 'grep -n window adapters']) it.does(shell(code), 'ok', { text: 'x' });
  it.thinks("I will ask Claude Code itself which threshold applies, through `getContextUsage({ detail: 'summary' })`, because the hook and `modelUsage` only know the 1M window. Before using it I will measure what this API gives back, how long it takes, and whether it takes the value written in Settings.\n\n");
  for (const code of ['node probe.mjs', 'grep -nE "context|window" adapters/claude/tests/stand-in.ts']) it.does(shell(code), 'ok', { text: 'x' });
  it.thinks('The API gives the right threshold of 200000 and each question takes only a few ms. Next I will check whether "auto" with a real account comes to 400k, and whether a running chat takes a change made in Settings.\n\n');
  for (const code of ['node probe.mjs auto', 'wc -l adapters/claude/tests/*.ts']) it.does(shell(code), 'ok', { text: 'x' });
  it.thinks('This result differs from the last one: an `sdk-ts` session with "auto" says 1M, while `/context` said 400k before. I will find out why before fixing anything, since the threshold may only be settled after the first turn.\n\n');
  it.does(shell('node probe.mjs auto --after-first-turn'), 'running');
}

/** Lines of work right under each other, and pictures under one alone and under one for several. */
function closeTogether(it: Writer) {
  const pictures = (count: number) => Array.from({ length: count }, (_, at) => ({ name: `${at}.png`, mime: 'image/png', path: `/p/${it.rows.length}-${at}.png`, bytes: 100 }));
  it.turn({ how: 'running', model: 'Opus 5.6' });
  it.asks('Look at the three others and tell me what we could do better.');
  it.thinks('Three read, one each, and I look at the pictures meanwhile.');
  for (const title of ['Read the first', 'Read the second', 'Read the third']) it.does({ kind: 'helper', title, model: 'Sonnet 5.6', wish: 'Read it as a user.' }, 'ok', { text: 'Done.' });
  it.does(run('node look.mjs'), 'ok', { text: 'x', pictures: pictures(1) });
  it.thinks('Now each screen by itself.');
  for (let at = 0; at < 4; at++) it.does(run(`node look.mjs ${at}`), 'ok', { text: 'x', pictures: pictures(3) });
  it.says('Now the last.');
  it.does(run('node look.mjs phone night'), 'running');
}

export function rowsOf(scene: string): Item[] {
  const it = writer(start);
  if (scene === 'long') {
    const turns = Number(new URLSearchParams(location.search).get('turns') ?? 1200);
    for (let n = 0; n < turns; n++) {
      it.turn({ model: 'Opus 5.6' });
      it.asks(`Request ${n + 1}: ${'look over this part for me '.repeat(1 + (n % 4))}`);
      it.says('Let me look.');
      for (let act = 0; act < 5; act++) it.does(read(`src/a${act}.ts`), 'ok', { text: 'x' });
      it.does(edit('src/home/sleep.ts', sleepDiff, 1, 1));
      it.says(n % 3 === 0 ? answer : `Part ${n + 1} is done. ${'I checked it again and found no fault. '.repeat(1 + (n % 5))}`);
    }
  }
  if (scene === 'done') finished(it);
  if (scene === 'work') {
    finished(it);
    atWork(it);
  }
  if (scene === 'called') calledMany(it);
  if (scene === 'tells') tellsAsItGoes(it);
  if (scene === 'close') closeTogether(it);
  if (scene === 'states') {
    finished(it, 'stopped');
    everyState(it);
  }
  if (scene === 'limit' || scene === 'lost' || scene === 'failed') {
    it.turn({ how: scene === 'lost' ? 'lost' : 'failed', error: scene === 'limit' ? { code: 'limit', text: "You've hit your limit · resets 10pm" } : { code: 'agent-gone', text: 'claude exited with code 137 (out of memory)' } });
    it.asks('Add a line at the top of the home page that says how many agents are running.');
    it.does(edit('src/home/start-line.tsx', sleepDiff, 24, 2));
    it.does(run('npm test -- home'), 'lost');
    if (scene === 'limit') it.put('said', { level: 'info', text: 'This chat goes on by itself at 10:00 PM.' }, { turnId: null });
  }
  if (scene === 'grow' || new URLSearchParams(location.search).has('grows')) {
    finished(it);
    it.turn({ how: 'running' });
    it.asks('Write it out at length for me.');
    it.says('');
  }
  return it.rows;
}
