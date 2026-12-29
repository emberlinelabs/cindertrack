// A core that is not there: the shared example of the drawn pages (`web/frame/show-world.ts`), told over a real port, as `ct` hears the real one. For the tests and
// the pictures. `node tui/tests/world.ts <data folder>` keeps it open to be tried by hand.
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import { holdHome } from '../../core/hold.ts';
import { writePrivate } from '../../core/private-file.ts';
import type { Item } from '../../protocol/items.ts';
import type { Knocks } from '../../protocol/services.ts';
import { ClientFrameSchema, type Action, type ChatLine, type ServerFrame } from '../../protocol/wire.ts';
import { answers, chats, goals, projects, rows as shownRows } from '../../web/frame/show-world.ts';

const minute = 60_000;
/** The core tells so many rows of a chat at first; what is older is asked for. */
const atOnce = 200;

/** Rows of a chat, numbered as they come. `at` in minutes before now. */
export function rowsOf(...all: [at: number, kind: Item['kind'], body: object, more?: object][]): Item[] {
  const now = Date.now();
  let turnId: string | null = null;
  return all.map(([at, kind, body, more], index) => {
    const itemId = `row${index + 1}`;
    if (kind === 'turn') turnId = itemId;
    const row = { itemId, firstSeq: index + 1, lastSeq: index + 1, at: now - at * minute, turnId: kind === 'turn' || (kind === 'words' && (body as { who?: string }).who === 'person') ? null : turnId, parent: null, kind, body, ...more };
    return row as Item;
  });
}
const used = { input: 1200, cacheRead: 84_000, cacheWritten: 2000, output: 900 };
const person = (text: string) => ({ who: 'person', text, files: [] });
const agent = (text: string) => ({ who: 'agent', text, files: [] });
const ago = (at: number) => Date.now() - at * minute;
const act = (what: object, state = 'ok', end: number | null = null, output?: object) => ({ act: what, state, endedAt: end === null ? null : ago(end), ...(output && { output }) });

const diff = `@@ -12,7 +12,9 @@ export function Ring({ size }: Props) {
   const canvas = useRef<HTMLCanvasElement>(null);
-  const every = 33;
+  // Every picture the screen can show, and none it cannot.
+  const every = 1000 / refreshRate();
   useEffect(() => {
     let last = 0;
     const draw = (now: number) => {
`;

/** The chat of the example, with what an agent does in one: a long turn that is over, and one that runs. */
const smooth = () => rowsOf(
  [95, 'words', person('The app stutters a bit when it opens, and now and then it stops. Find the cause and fix it all: each frame has to take under 17 ms.')],
  [95, 'turn', { woken: false, endedAt: ago(7), how: 'done', model: 'Opus 5.6', used }],
  [94, 'words', agent('I will measure first.')],
  [94, 'act', act({ kind: 'read', path: '/Users/sam/playground/cindertrack/src/home/ring.tsx' }, 'ok', 94)],
  [93, 'act', act({ kind: 'read', path: '/Users/sam/playground/cindertrack/src/home/sleep.ts' }, 'ok', 93)],
  [92, 'act', act({ kind: 'run', command: 'node scripts/measure-frames.mjs --hz 120' }, 'ok', 91, { text: '33.1 ms', exitCode: 0 })],
  [60, 'act', act({ kind: 'change', files: [{ path: '/Users/sam/playground/cindertrack/src/home/ring.tsx', how: 'edit', added: 41, removed: 19, diff }] }, 'ok', 60)],
  [30, 'act', act({ kind: 'run', command: 'npm test' }, 'failed', 29, { text: 'TypeError: refreshRate is not a function', exitCode: 1 })],
  [20, 'act', act({ kind: 'run', command: 'npm test' }, 'ok', 19, { text: '49 passed', exitCode: 0 })],
  [18, 'act', act({ kind: 'other', name: 'mcp__cindertrack__goal_open', input: { title: 'The fire ring runs without stutter' } }, 'ok', 18)],
  [17, 'act', act({ kind: 'other', name: 'mcp__cindertrack__goal_open', input: { title: 'Home page rests after a minute' } }, 'ok', 17)],
  [8, 'words', { who: 'agent', files: [], text: (shownRows.at(-1)!.body as { text: string }).text }],
);
const working = () => rowsOf(
  [9, 'words', person('Run all the tests of the checkout flow on three browsers, and fix whatever is red.')],
  [9, 'turn', { woken: false, endedAt: null, how: 'running', model: 'Opus 5.6', used }],
  [8.9, 'thought', { text: 'There are three test suites. One at a time, to see which is slow.' }],
  [8, 'act', act({ kind: 'plan', steps: [{ text: 'Run on Chrome', state: 'done' }, { text: 'Run on Safari', state: 'doing' }, { text: 'Run on Firefox', state: 'open' }] }, 'ok', 8)],
  [7.5, 'words', agent('All 41 pass on Chrome. One fails on Safari: the **Pay** button is covered when the keyboard opens, because `position: fixed` goes by the whole screen.')],
  [7, 'act', act({ kind: 'read', path: '/Users/sam/playground/aurora-shop/src/checkout/pay-bar.css' }, 'ok', 7)],
  [6.5, 'act', act({ kind: 'search', query: 'visualViewport', where: 'src' }, 'ok', 6.5)],
  [6, 'act', act({ kind: 'change', files: [{ path: '/Users/sam/playground/aurora-shop/src/checkout/pay-bar.css', how: 'edit', added: 6, removed: 2, diff: '@@ -8,4 +8,8 @@\n .pay-bar {\n-  position: fixed;\n-  bottom: 0;\n+  position: sticky;\n+  inset-block-end: env(safe-area-inset-bottom);\n }' }] }, 'ok', 6)],
  [3, 'act', act({ kind: 'run', command: 'npm run e2e -- --browser webkit' }, 'running')],
);
const asking = () => rowsOf(
  [14, 'words', person('Fix the conflicts when two computers sync: keep both copies of a note, then push.')],
  [14, 'turn', { woken: false, endedAt: null, how: 'running', model: 'Opus 5.6', used }],
  [13, 'words', agent('The conflict is in `merge.ts`: the later copy always wins, so notes from the other computer are lost. Now both are kept, the older one named “(other computer)”.')],
  [12, 'act', act({ kind: 'change', files: [{ path: '/Users/sam/playground/pocket-notes/src/sync/merge.ts', how: 'edit', added: 24, removed: 9 }] }, 'ok', 12)],
  [4, 'act', act({ kind: 'run', command: 'npm test -- sync' }, 'ok', 3, { text: '18 passed', exitCode: 0 })],
  [2, 'act', act({ kind: 'run', command: 'git push origin main' }, 'running')],
  [2, 'ask', {
    askId: 'ask1', state: 'open', answer: null, by: null, actId: 'row6',
    ask: {
      kind: 'permission', act: { kind: 'run', command: 'git push origin main', folder: '/Users/sam/playground/pocket-notes' }, fields: [], reason: 'Push the fix so that the other computer gets it',
      choices: [{ id: 'yes', allows: true, lasts: 'once' }, { id: 'chat', allows: true, lasts: 'chat', rule: 'git push' }, { id: 'always', allows: true, lasts: 'project', rule: 'git push *' }, { id: 'no', allows: false, lasts: 'once' }],
    },
  }],
);

export interface World {
  home: string;
  address: string;
  chats: readonly ChatLine[];
  /** What `ct` said over the line, each checked by the shapes of the protocol. */
  heard: { type: string; action?: Action }[];
  acts(type?: Action['type']): Action[];
  say(frame: ServerFrame): void;
  /** What it answers to an act; nothing: that it was done. */
  refuse: Partial<Record<Action['type'], { code: string; text: string }>>;
  /** Who waits for a yes from outside, and what `ct` said to it. */
  knocks: Knocks['open'];
  said: unknown[];
  /** Breaks every line, and lets nobody in until `back`. */
  away(): void;
  back(): void;
  close(): void;
}

export async function openWorld(home: string, { look = 'night', language = 'en', rows = {} as Record<string, () => Item[]>, more = [] as ChatLine[], paired = true, only = (_: ChatLine): ChatLine | null => _ } = {}): Promise<World> {
  mkdirSync(home, { recursive: true });
  const all: Record<string, () => Item[]> = { smooth, e2e: working, sync: asking, ...rows };
  const lines = new Set<WebSocket>();
  const heard: World['heard'] = [];
  const answer = answers({ layout: 'inline', look, name: 'world', language });
  let isAway = false;
  const world: World = {
    home, address: '', chats, heard, refuse: {}, knocks: [], said: [],
    acts: (type) => heard.flatMap(({ action }) => (action && (!type || action.type === type) ? [action] : [])),
    say: (frame) => { for (const line of lines) line.send(JSON.stringify(frame)); },
    away() { isAway = true; for (const line of lines) line.terminate(); },
    back() { isAway = false; },
    close() { for (const line of lines) line.terminate(); http.close(); http.closeAllConnections(); letGo(); },
  };

  const http = createServer(async (request, response) => {
    let text = '';
    for await (const piece of request) text += piece;
    const { pathname, searchParams } = new URL(request.url!, 'http://x');
    const say = (status: number, body: unknown) => void response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (isAway) return void request.destroy();
    if (pathname === '/api/codes') return say(200, { code: 'ABCD-EFGH' });
    if (pathname === '/api/pair') return say(200, { device: { id: 'd', name: 'ct' }, token: 'ours' });
    if (request.headers.authorization !== 'Bearer ours') return say(401, { error: { code: 'signed-out', text: 'This device is not signed in.' } });
    if (pathname.startsWith('/api/knocks')) {
      if (text) { world.said.push([pathname, JSON.parse(text)]); world.knocks = []; }
      return say(200, { open: world.knocks, closedUntil: null } satisfies Knocks);
    }
    if (pathname === '/api/devices') return say(200, []);
    const items = /^\/api\/chats\/(\w+)\/items$/.exec(pathname)?.[1];
    if (items) {
      const older = (all[items]?.() ?? []).slice(0, Number(searchParams.get('before')) - 1);
      const limit = Number(searchParams.get('limit') ?? atOnce);
      return say(200, { items: older.slice(-limit), epoch: 0, more: older.length > limit });
    }
    const body = answer(request.url!, text ? JSON.parse(text) : undefined);
    return body ? say(200, body) : say(404, { error: { code: 'not-found', text: 'There is nothing at this address.' } });
  });
  const door = new WebSocketServer({ noServer: true });
  http.on('upgrade', (request, socket, head) => {
    if (isAway || request.headers.authorization !== 'Bearer ours') return void socket.end('HTTP/1.1 401 No\r\n\r\n');
    door.handleUpgrade(request, socket, head, (line) => {
      lines.add(line);
      line.on('close', () => lines.delete(line));
      line.on('message', (data) => hear(line, JSON.parse(String(data))));
    });
  });
  const tell = (line: WebSocket, frame: ServerFrame) => line.send(JSON.stringify(frame));
  function hear(line: WebSocket, said: unknown): void {
    // Whatever `ct` says has to be a word of the protocol.
    const frame = ClientFrameSchema.parse(said);
    heard.push(frame);
    if (frame.type === 'hello') tell(line, { type: 'lists', whole: true, stand: { run: 'world', rev: 1 }, next: null, projects, chats: [...chats, ...more].flatMap((line) => only(line) ?? []), goals, gone: [] });
    if (frame.type === 'watch') {
      const items = all[frame.chatId]?.() ?? [];
      tell(line, { type: 'rows', chatId: frame.chatId, cursor: { epoch: 0, seq: items.length }, reset: true, items: items.slice(-atOnce) });
    }
    if (frame.type === 'older') tell(line, { type: 'lists', whole: false, older: { of: frame.of, projectId: frame.projectId, next: null }, projects: [], chats: [], goals: [], gone: [] });
    if (frame.type === 'lines') tell(line, { type: 'lists', whole: false, projects: [], chats: [], goals: [], gone: [...frame.chats, ...frame.goals] });
    if (frame.type === 'do') tell(line, { type: 'did', id: frame.id, error: world.refuse[frame.action.type] });
  }

  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  world.address = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  const letGo = holdHome(home, world.address, 0);
  writePrivate(path.join(home, 'door.json'), { address: world.address, secret: 'secret' });
  if (paired) writePrivate(path.join(home, 'ct.json'), { token: 'ours' });
  return world;
}

if (import.meta.main) {
  const [home, look, language] = process.argv.slice(2);
  if (!home) throw new Error('node tui/tests/world.ts <data folder> [night|day] [language]');
  const world = await openWorld(path.resolve(home), { look, language });
  console.log(`CINDERTRACK_HOME=${world.home}`);
}
