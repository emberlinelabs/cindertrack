import type { Item } from '../../protocol/items.ts';

/** What the show world tells beyond the drawn pages: differences, a permission, a chat in the middle of its work. Only for pictures and trial pages. */
const code: Record<string, unknown[]> = {
  'src/home/ring-drawing.ts': [{ old: 31, new: 31, heading: '', lines: [' export function draw(ctx: Ctx, t: number) {', '-  ctx.clearRect(0, 0, size, size)', '-  for (const coal of coals) {', '-    ctx.shadowBlur = 24', '-    ctx.fill(coal.path)', '+  // The cold coals are drawn once, only the sparks are redrawn.', '+  ctx.drawImage(bed, 0, 0)', '+  const head = (t / LAP) % 1', '+  for (const spark of sparks) {', '+    const at = path.at(head - spark.lag)', '+    ctx.drawImage(glow, at.x - 12, at.y - 12)', '   }', ' }'], cut: [] }],
  'src/home/sleep.ts': [{ old: 11, new: 11, heading: '', lines: [' let last = performance.now()', '-const REST_AFTER = 10_000', '+const REST_AFTER = 60_000', '+const FADE = 1_000', ' ', ' export function tick(now: number) {', '-  if (now - last > REST_AFTER) return stop()', '-  draw(ctx, now)', '+  if (now - last > REST_AFTER + FADE) return stop()', '+  draw(ctx, now, fade(now - last))', ' }'], cut: [] }],
  'src/home/ring.tsx': [{ old: 8, new: 8, heading: '', lines: [' export function Ring({ size }: Props) {', '   const canvas = useRef<HTMLCanvasElement>(null)', '-  useEffect(() => startTimer(canvas.current!, 33), [])', '+  useEffect(() => startFrames(canvas.current!, size), [size])', '+  useWake(() => wake(canvas.current!))', '   return <canvas ref={canvas} width={size} height={size} />', ' }'], cut: [] }],
  'src/home/ring.test.tsx': [{ old: 1, new: 1, heading: '', lines: ["+test('draws each frame in under 17 ms', async () => {", '+  const times = await framesOf(<Ring size={600} />, 120)', '+  expect(Math.max(...times)).toBeLessThan(17)', '+})', '+', "+test('rests after a minute', async () => {", '+  await runClock(61_000)', '+  expect(isAsleep()).toBe(true)', '+})'], cut: [] }],
};
const counts: Record<string, [added: number, removed: number]> = { 'src/home/ring.tsx': [41, 19], 'src/home/ring-drawing.ts': [58, 22], 'src/home/sleep.ts': [4, 3], 'src/home/ring.test.tsx': [187, 6] };
const wish = 'The app stutters a little when it opens, and now and then it stalls. Find the cause and fix it all; every frame has to be under 17 ms.';
const answer = `There are two main causes: the page draws only 30 times a second on a 120 Hz screen, and it stops altogether after 10 seconds with no touch.

- \`ring-drawing.ts\` now draws with the beat of the screen, and the cold coals are drawn once.
- \`sleep.ts\` waits 60 seconds before the page rests, and a touch starts it again at once.

| Measured on a 120 Hz screen | Before | After |
|---|---|---|
| Each frame | 33 ms | 16.4 ms |
| Rest with no touch | 10 seconds | 60 seconds |

To measure it yourself on this machine:

\`\`\`bash
node scripts/measure-frames.mjs --hz 120
\`\`\``;

const minute = 60_000;
const now = Date.now();
const home = '/Users/sam/playground/';
const row = (n: number, minutes: number, turn: number | null, rest: { kind: Item['kind']; body: unknown }) => ({ itemId: `i${n}`, firstSeq: n, lastSeq: n, at: now - minutes * minute, turnId: turn === null ? null : `i${turn}`, parent: null, ...rest }) as Item;
const person = (n: number, minutes: number, text: string) => row(n, minutes, null, { kind: 'words', body: { who: 'person', files: [], text } });
const agent = (n: number, minutes: number, turn: number, text: string) => row(n, minutes, turn, { kind: 'words', body: { who: 'agent', files: [], text } });
const act = (n: number, minutes: number, turn: number, its: unknown, state = 'ok', took = 0.1, output?: unknown) => row(n, minutes, turn, { kind: 'act', body: { act: its, state, ...(output ? { output } : {}), endedAt: state === 'running' ? null : now - (minutes - took) * minute } });
const turn = (n: number, minutes: number, ended: number | null) => row(n, minutes, n, { kind: 'turn', body: { woken: false, endedAt: ended === null ? null : now - ended * minute, how: ended === null ? 'running' : 'done', model: 'Opus 5.6', used: { input: 0, cacheRead: 0, cacheWritten: 0, output: 0 } } });
const change = (paths: string[], project = 'cindertrack') => ({ kind: 'change', files: paths.map((path) => ({ path: `${home}${project}/${path}`, how: 'edit', added: counts[path]?.[0] ?? 6, removed: counts[path]?.[1] ?? 2 })) });

export const rowsOf: Record<string, Item[]> = {
  smooth: [person(1, 98, wish), turn(2, 98, 8), act(3, 90, 2, { kind: 'read', path: `${home}cindertrack/src/home/ring.tsx` }), act(4, 40, 2, change(Object.keys(counts))), act(5, 20, 2, { kind: 'run', command: 'npm test' }, 'ok', 1, { text: '49 tests passed', exitCode: 0 }), agent(6, 8, 2, answer)],
  sync: [
    person(1, 9, 'Editing on the tablet loses the note just written on the phone. Find out why and fix it.'), turn(2, 9, null),
    act(3, 8, 2, { kind: 'read', path: `${home}pocket-notes/src/sync/merge.ts` }), act(4, 7, 2, { kind: 'search', query: 'updatedAt' }),
    agent(5, 6, 2, 'Deleted notes came back because the device keeps what was **written later**, not what was **deleted later**. I make a delete beat every older edit.'),
    act(6, 5, 2, change(['src/sync/merge.ts', 'src/sync/merge.test.ts'], 'pocket-notes')), act(7, 4, 2, { kind: 'run', command: 'npm test -- sync' }, 'ok', 0.4, { text: '31 tests passed', exitCode: 0 }),
    agent(8, 2.2, 2, '31 tests passed. Next I push the branch so you can try it on a real device.'),
    row(9, 2, 2, { kind: 'act', body: { act: { kind: 'run', command: 'git push -u origin fix/sync-conflict' }, state: 'running', endedAt: null } }),
    row(10, 2, 2, { kind: 'ask', body: { askId: 'push', actId: 'i9', ask: { kind: 'permission', act: { kind: 'run', command: 'git push -u origin fix/sync-conflict', folder: `${home}pocket-notes` }, fields: [], reason: 'Push the fix branch to GitHub.', choices: [{ id: 'once', allows: true, lasts: 'once' }, { id: 'always', allows: true, lasts: 'project', rule: 'git push' }, { id: 'no', allows: false, lasts: 'once' }] }, answer: null, state: 'open', by: null, answeredAt: null } }),
  ],
  e2e: [
    person(1, 3, 'Test the whole checkout flow, and fix whatever breaks.'), turn(2, 3, null),
    act(3, 2.9, 2, { kind: 'plan', steps: [{ text: 'Set up a test build', state: 'done' }, { text: 'Run the card and PayPal flows', state: 'done' }, { text: 'Run the gift card flow', state: 'doing' }, { text: 'Rewrite the wait for the bank', state: 'open' }] }),
    act(4, 2.8, 2, { kind: 'run', command: 'npm run build:test' }, 'ok', 0.5, { text: 'done', exitCode: 0 }), act(5, 2.2, 2, { kind: 'run', command: 'npm run e2e -- card paypal' }, 'ok', 0.9, { text: '18 tests passed', exitCode: 0 }),
    agent(6, 1.2, 2, 'Card and PayPal all pass. The gift card flow is what broke last week, so I run it on its own.'),
    act(7, 1, 2, change(['e2e/gift-card.spec.ts'], 'aurora-shop')), act(8, 0.8, 2, { kind: 'run', command: 'npm run e2e -- gift-card' }, 'running'),
  ],
};

const files = Object.entries(counts).map(([path, [added, removed]]) => ({ path, from: null, how: 'edit', type: 'file', runs: null, added, removed, binary: false, conflict: false, staged: false, onlySpace: false, hit: false, mark: `m${path}`, open: true }));
const diffOf = (path: string) => ({ path, from: null, how: 'edit', modes: { old: null, new: null }, binary: false, hunks: code[path] ?? [], added: counts[path]?.[0] ?? 0, removed: counts[path]?.[1] ?? 0, left: 0 });

export function moreAnswers(address: string, body: unknown): unknown {
  const [path, asked = ''] = address.split('?');
  if (/\/git\/changes$/.test(path!)) return { state: 'here', head: 'h', branch: 'main', busy: null, base: { from: 'h', branch: 'main', fell: false }, files, total: 4, lines: { added: 290, removed: 50 }, rest: [] };
  if (/\/git\/diff$/.test(path!)) { const wanted = (body as { files?: string[]; paths?: string[] } | undefined)?.files ?? (body as { paths?: string[] } | undefined)?.paths ?? new URLSearchParams(asked).getAll('path'); return { files: (wanted.length ? wanted : Object.keys(code)).map(diffOf), end: null }; }
  if (/\/git\/aside$/.test(path!)) return { aside: [] };
  if (/^\/api\/goals\/\w+\/changes$/.test(path!)) return diffOf(new URLSearchParams(asked).get('path') ?? '');
  if (/\/items$/.test(path!)) return { items: rowsOf[path!.split('/')[3]!] ?? [], epoch: 0, more: false };
  if (path === '/api/outside') return { chats: [] };
  return null;
}
