// A chat of made-up rows, to be looked at and measured: /chat/show.html?s=done|work|called|states|limit|lost|empty|loading|long|grow&look=day|night&layout=inline|beside&shape=affect&palette=affect&goals=3&background=10&helpers=6&nested=1&ran=<seconds of the tests of states>
import { createRoot } from 'react-dom/client';
import type { Outgoing } from '../../protocol/commands.ts';
import type { GoalLine } from '../../protocol/goals.ts';
import type { ServerFrame } from '../../protocol/wire.ts';
import type { Item } from '../../protocol/items.ts';
// First, as in the app: it gathers the pieces, and this folder is one of them.
import '../frame/pieces.tsx';
import { wear, type Layout, type Look, type Palette } from '../layouts/layout.ts';
import { fetchShape, type Shape } from '../frame/shape.ts';
import { here, openLive } from '../live/here.ts';
import { chatLine } from '../live/tests/help.ts';
import { setLanguage, wantWords } from '../words/words.ts';
import { answer, rowsOf } from './show-rows.ts';
import { Transcript } from './transcript.tsx';
import '../layouts/parts.css';
import './show.css';

const query = new URLSearchParams(location.search);
const scene = query.get('s') ?? 'done';
const rows = rowsOf(scene);
wear({ layout: (query.get('layout') ?? 'inline') as Layout, look: (query.get('look') ?? 'night') as Look, shape: (query.get('shape') ?? 'cinder') as Shape, palette: (query.get('palette') ?? 'cinder') as Palette });

/** `goals=3`: the first of them asks. */
const goals = Array.from({ length: Number(query.get('goals') ?? 0) }, (_, at): GoalLine => ({
  id: `g${at}`, projectId: 'p', leadChatId: 'c', title: `Goal ${at}`, state: at === 0 ? 'needs-you' : 'ready', round: 1, known: [], adapter: 'claude', model: null, doing: null, used: null, changedAt: Date.now(), startedAt: 1,
  question: at === 0 ? { id: 'q', text: 'Open half a day on holidays, or closed all day? '.repeat(4), options: ['Half a day', 'Closed all day'] } : null,
}));

const quiet = { readyState: 1, send() {}, close() {} } as unknown as WebSocket;
const isPaged = query.has('paged');
/** Older rows come when the one who measures says so. */
const older: (() => void)[] = [];
openLive({
  open: () => quiet,
  async page(_, before) {
    await new Promise<void>((done) => older.push(done));
    const rest = rows.filter((row) => row.firstSeq < before);
    return { items: rest.slice(-60), epoch: 0, more: rest.length > 60 };
  },
});
const { store } = here();
const hear = (frame: ServerFrame) => store.hear(frame);
const isLive = rows.some((row) => row.kind === 'turn' && row.body.how === 'running');
const background = [
  ...(scene === 'states' ? [{ id: 'b', kind: 'command' as const, title: 'Run the tests this change reaches, after those of other sessions', command: 'npm run test:changed -- origin/main > /tmp/q-tests.log 2>&1; c=$?', since: Date.now() - Number(query.get('ran') ?? 200) * 1000, canStop: true, runsTests: true as const }] : []),
  // As the core tells of them; the second cannot be stopped.
  ...rows.flatMap((row) => (row.kind === 'act' && row.body.act.kind === 'helper' && row.body.state === 'running' ? [{ row, title: row.body.act.title }] : [])).map(({ row, title }, at) => {
    const now = rows.findLast((one) => one.parent === row.itemId && one.kind === 'act' && one.body.state === 'running');
    const does = now?.kind === 'act' ? now.body.act : undefined;
    return { id: `h${at}`, kind: 'helper' as const, title, since: row.at, canStop: at !== 1, itemId: row.itemId, model: 'Sonnet 5.6', effort: 'high', ...(does?.kind === 'run' && { doing: { kind: 'run' as const, text: does.command } }), ...(does?.kind === 'read' && { doing: { kind: 'read' as const, text: does.path } }) };
  }),
  ...Array.from({ length: Number(query.get('background') ?? 0) }, (_, at) => (at % 5 === 4
    ? { id: `c${at}`, kind: 'command' as const, title: `npm run test:changed -- part-${at}`, since: Date.now() - 80_000, canStop: true }
    : { id: `a${at}`, kind: 'helper' as const, title: `Part ${at}: the words of every sample in the talk`, since: Date.now() - 130_000 - at * 1000, canStop: at !== 3, itemId: `a${at}`, doing: { kind: 'change' as const, text: '/p/web/chat/tests/box.test.tsx' } })),
  ...(query.has('background') ? [{ id: 'w', kind: 'other' as const, title: 'cindertrack/helper_wait', since: Date.now() - 60_000, canStop: true }] : []),
  // `nested=1`: three layers under one helper.
  ...(query.has('nested') ? [['n1', 'Check the shop', undefined], ['n2', 'Check the cart', 'n1'], ['n3', 'Read the coupon tests', 'n2'], ['n4', 'Check the stock', 'n1']] as const : []).map(([id, title, within]) => ({
    id, kind: 'helper' as const, title, since: Date.now() - 90_000, canStop: within === undefined, itemId: id, within, doing: { kind: 'read' as const, text: '/p/shop/cart.ts' },
  })),
];
/** `helpers=6`: with chats of their own, of several agents; the last but one asks the person, and the last waits for its turn. */
const helpers = Array.from({ length: Number(query.get('helpers') ?? (scene === 'called' ? 6 : 0)) }, (_, at) => chatLine(`helper${at}`.padEnd(12, 'x'), {
  title: `look-${at}`, parentChatId: 'c', projectId: 'p', adapter: ['codex', 'pi', 'antigravity'][at % 3]!, state: at === 5 ? 'resting' : at === 4 ? 'asking' : 'working', since: Date.now() - 46_000,
  options: { model: ['gpt-5.6', 'deepseek-v4.1-flash', 'gemini-helium'][at % 3]!, effort: 'xhigh', permission: 'ask', fast: false },
  doing: at % 2 ? null : { kind: 'run', text: 'cd ~/app && for s in one two three; do PORT=4793 node tools/shoot.mjs "$TMPDIR/shots" $s night inline smooth states work goal 2>&1 | tail -20; done' },
  helper: { state: at === 5 ? 'waiting' : 'running', place: at === 5 ? 1 : null, beganAt: at === 5 ? null : Date.now() - 46_000, asks: at === 4 ? 'person' : null, endedAt: null, how: null, name: `look-${at}`, goalId: null, role: null },
}));
const line = chatLine('c', { title: 'A smoother app', adapter: 'claude', folder: '/p', state: isLive ? 'working' : 'resting', background });
const list = (queue: Outgoing[]) => hear({ type: 'lists', whole: true, projects: [{ id: 'p', name: 'cindertrack', path: '/p', missing: false }], chats: [{ ...line, queue }, ...helpers], goals, gone: [] });
list([]);

const put = (items: Item[], reset = false) => hear({ type: 'rows', chatId: 'c', cursor: { epoch: 0, seq: items.at(-1)?.lastSeq ?? 0 }, reset, items });

/** For measuring from outside. */
Object.assign(window, {
  tell: (items: Item[], reset = false) => put(items, reset),
  /** What was just sent and waits for its agent; none: it was taken up. */
  send: (...queue: Outgoing[]) => list(queue),
  rows,
  older,
  grow(text = `${answer}\n\n`.repeat(12)) {
    const row = rows.at(-1)!;
    let at = 0;
    return new Promise<number[]>((done) => {
      const frames: number[] = [];
      let last = performance.now();
      const next = (now: number) => {
        frames.push(now - last);
        last = now;
        if (at >= text.length) return done(frames);
        const add = text.slice(at, at + 24);
        hear({ type: 'grow', chatId: 'c', itemId: row.itemId, at, add, cursor: { epoch: 0, seq: row.lastSeq } });
        at += add.length;
        requestAnimationFrame(next);
      };
      requestAnimationFrame(next);
    });
  },
});

// A trial page has every text at once.
void wantWords(2);
await Promise.all([setLanguage(query.get('lang') ?? 'en'), fetchShape(query.get('shape'), query.get('palette'))]);
if (query.has('dir')) document.documentElement.dir = query.get('dir')!;
createRoot(document.getElementById('root')!).render(
  <div className="show">
    <aside />
    <main>
      <header>A smoother app</header>
      <Transcript chatId="c" />
      <footer />
    </main>
    <aside />
  </div>,
);
// Watching has begun by now, as it does in the app.
const fill = () => (put(isPaged ? rows.slice(-200) : rows, true), store.view('c').isLoaded || requestAnimationFrame(fill));
if (query.has('hold')) {
  Object.assign(window, {
    /** Opens the chat and says how long it took until it was painted. */
    begin: () => new Promise<number>((done) => {
      const from = performance.now();
      put(rows, true);
      requestAnimationFrame(() => setTimeout(() => done(performance.now() - from)));
    }),
  });
} else if (scene !== 'loading') fill();
