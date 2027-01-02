// The list with made-up chats: /list/show.html?look=day|night&layout=inline|beside&shape=affect&palette=affect&chats=5000&state=empty|new|away&busy (one change every 0.7 s)&asks=what a goal asks
// With &core the core that this server passes `/api` and `/live` on to, instead of made-up ones.
import { createRoot } from 'react-dom/client';
import type { Ask } from '../../protocol/events.ts';
import type { GoalLine } from '../../protocol/goals.ts';
import type { ItemOf } from '../../protocol/items.ts';
import type { FoundSchema, Plan } from '../../protocol/services.ts';
import type { Action, ChatLine, ClientFrame, HelperLine, ProjectLine, ServerFrame } from '../../protocol/wire.ts';
import { wear, type Layout, type Look, type Palette } from '../layouts/layout.ts';
import type { Shape } from '../frame/shape.ts';
import { openLive } from '../live/here.ts';
import { takeLinks } from '../frame/place.ts';
import { setLanguage, wantWords } from '../words/words.ts';
import { ChatList } from './chat-list.tsx';
import { Usage } from './usage.tsx';
import { Finder } from './finder.tsx';
import '../layouts/parts.css';
import './show.css';

const wish = new URLSearchParams(location.search);
const [minute, hour] = [60_000, 3_600_000];
const now = Date.now();
const ago = (time: number) => now - time;

const names = ['cindertrack', 'pocket-notes', 'aurora-shop', 'pulse-api'];
const projects: ProjectLine[] = names.map((name) => ({ id: name, name, path: `/Users/sam/code/${name}`, missing: false }));
projects.push({ id: 'old-site', name: 'old-site', path: '/Volumes/Backup/old-site', missing: true });

let count = 0;
const chat = (title: string, projectId: string, adapter: string, more: Partial<ChatLine> = {}): ChatLine => ({
  id: `chat${String(++count).padStart(8, '0')}`, projectId, title, adapter, options: { model: null, effort: null, permission: 'ask', fast: false }, state: 'resting', parentChatId: null, doing: null,
  since: null, background: [], warmUntil: null, context: null, queue: [], queueHeld: false, draft: null, unread: false, pinned: false, sleepsUntil: null, archivedAt: null, folder: `/${projectId}`, branch: 'main',
  cursor: { epoch: 0, seq: 1 }, createdAt: ago(3 * hour), changedAt: ago(2 * minute), ...more,
});
const works = (since: number, kind: 'run' | 'read' | 'change', text: string): Partial<ChatLine> => ({ state: 'working', since: ago(since), doing: { kind, text } });
const warm = (left: number): Partial<ChatLine> => ({ warmUntil: now + left * minute, changedAt: now + left * minute - hour });

const smooth = chat('A smoother app', 'cindertrack', 'claude', warm(52));
const push = chat('Fix conflicts while syncing', 'pocket-notes', 'codex', { state: 'asking', since: ago(2 * minute), warmUntil: now + 55.6 * minute, changedAt: ago(2 * minute) });
const german = chat('Translate the app into German', 'pocket-notes', 'gemini', { state: 'working', since: ago(12 * minute) });
const pay = chat('Add Apple Pay to the checkout', 'aurora-shop', 'claude', warm(41));
const merge = chat('Merge the two user tables', 'pulse-api', 'claude', warm(23));
let chats: ChatLine[] = [
  smooth, push,
  chat('Test the whole checkout flow', 'aurora-shop', 'claude', works(3 * minute, 'run', 'npm run e2e')),
  chat('Cache for the metrics page', 'pulse-api', 'codex', works(8 * minute, 'change', '/src/metrics.ts')),
  german,
  chat('Find the memory leak after hours open', 'cindertrack', 'pi', works(41_000, 'read', '/core/ws.ts')),
  pay, merge,
  chat('Search notes by tag', 'pocket-notes', 'claude', warm(6)),
  chat('Move to Node 26 and clear the warnings', 'pulse-api', 'codex', { changedAt: ago(3 * hour) }),
  chat('Prices in pounds and euros', 'aurora-shop', 'claude', { changedAt: ago(5 * hour) }),
  chat('Measure the home page every morning', 'cindertrack', 'pi', { changedAt: ago(9 * hour) }),
  chat('Fix the nightly metrics rollup', 'pulse-api', 'claude', { changedAt: ago(26 * hour) }),
  chat('The screen when there are no notes yet', 'pocket-notes', 'gemini', { changedAt: ago(30 * hour) }),
];
if (wish.has('more')) {
  chats.push(
    chat('Reread the payment code', 'aurora-shop', 'codex', { parentChatId: merge.id, ...works(4 * minute, 'read', 'pay.ts') }), chat('Try to break the merge', 'pulse-api', 'claude', { parentChatId: merge.id, unread: true, changedAt: ago(5 * minute) }),
    chat('Write tests for the new table', 'pulse-api', 'claude', { parentChatId: merge.id, changedAt: ago(20 * minute) }),
    chat('Price list for wholesale buyers', 'aurora-shop', 'codex', { unread: true, changedAt: ago(7 * minute) }), chat('Change how people sign in', 'pulse-api', 'claude', { state: 'lost', unread: true, changedAt: ago(9 * minute) }),
    chat('Plan for next quarter', 'cindertrack', 'claude', { pinned: true, changedAt: ago(50 * hour) }), chat('Trial server', 'aurora-shop', 'claude', { background: [{ id: 'b', kind: 'command', title: 'npm run dev', since: ago(2 * hour), canStop: true }] }),
    chat('Three helpers of Claude', 'cindertrack', 'claude', { state: 'working', since: ago(6 * minute), background: ([['Read the SDK docs'], ['Read the page of hooks', 0], ['Try each example', 1], ['Find calls of the old function']] as [string, number?][]).map(([title, of], n) => ({ id: `h${n}`, kind: 'helper' as const, title, since: ago(5 * minute), canStop: of === undefined, itemId: `h${n}`, ...(of !== undefined && { within: `h${of}` }), doing: { kind: 'read' as const, text: '/p/hooks.md' } })) }),
    chat('Ask again after the holidays', 'pocket-notes', 'claude', { sleepsUntil: now + 18 * hour }), chat('The old landing page', 'old-site', 'claude', { changedAt: ago(900 * hour) }),
    chat('The first prototype', 'cindertrack', 'claude', { archivedAt: ago(48 * hour), changedAt: ago(700 * hour) }), chat('The old style of logo', 'aurora-shop', 'gemini', { archivedAt: ago(90 * hour), changedAt: ago(800 * hour) }),
  );
}
// Three chats with nine helpers, as they stand at one moment.
const helper = (name: string, parent: ChatLine, its: Partial<HelperLine>, more: Partial<ChatLine> = {}): ChatLine => chat(name, parent.projectId, parent.adapter, {
  parentChatId: parent.id, helper: { state: 'running', place: null, beganAt: ago(6 * minute), asks: null, endedAt: null, how: null, name, goalId: null, role: null, ...its }, ...more,
});
if (wish.has('crew')) {
  const [search, tests] = [chats.find(({ title }) => title.startsWith('Find the memory leak'))!, chats.find(({ title }) => title.startsWith('Test the whole'))!];
  Object.assign(smooth, { warmUntil: now + 52 * minute, changedAt: ago(8 * minute) });
  chats.push(
    helper('reread-the-fire-ring', smooth, { role: 'reader', asks: 'person' }, { state: 'asking', since: ago(2 * minute) }), helper('remeasure-120hz', smooth, {}, works(4 * minute, 'run', 'node scripts/measure-frames.mjs')),
    helper('drop-old-pictures', smooth, { state: 'ended', how: 'done', endedAt: ago(9 * minute) }, { changedAt: ago(9 * minute) }),
    helper('payment-flow', tests, {}, { adapter: 'pi', ...works(3 * minute, 'read', 'pay.ts') }), helper('cart-flow', tests, { asks: 'parent' }, { state: 'asking', since: ago(minute) }), helper('returns-flow', tests, { state: 'waiting', place: 1, beganAt: null }, { adapter: 'codex' }),
    helper('sign-in-flow', tests, { state: 'waiting', place: 2, beganAt: null }), helper('make-sample-data', tests, { state: 'ended', how: 'failed', endedAt: ago(5 * minute) }, { unread: true, changedAt: ago(5 * minute) }),
    helper('read-the-logs', search, { state: 'ended', how: 'done', endedAt: ago(12 * minute) }, { changedAt: ago(12 * minute) }),
  );
}
for (let n = chats.length; n < Number(wish.get('chats') ?? 0); n++) chats.push(chat(`Task ${n}`, names[n % 4]!, ['claude', 'codex', 'pi'][n % 3]!, { changedAt: ago((n + 30) * hour) }));

const goal = (id: string, leadChatId: string, state: GoalLine['state'], title: string, at = 6 * minute): GoalLine => ({ id, projectId: 'cindertrack', leadChatId, title, state, round: 1, question: null, known: [], adapter: 'claude', model: null, doing: null, used: null, changedAt: ago(at), startedAt: ago(hour) });
const goals = [
  { ...goal('g1', smooth.id, 'needs-you', 'The chat list redraws less'), question: wish.has('asks') ? { id: 'q', text: wish.get('asks')!, options: [] } : null }, goal('g2', smooth.id, 'ready', 'The fire ring runs evenly, without jank'), goal('g3', smooth.id, 'ready', 'The home page rests after a minute'),
  goal('g4', german.id, 'working', 'Translate the menus'), goal('g5', german.id, 'working', 'Translate the settings'), goal('g6', pay.id, 'ready', 'The Apple Pay button'),
].filter(({ id }) => id !== 'g1' || !wish.has('crew'));
const state = wish.get('state');
if (state === 'empty' || state === 'new') chats = [];

const permission: Ask = {
  kind: 'permission', act: { kind: 'run', command: 'git push -u origin fix-sync-conflicts' }, fields: [],
  choices: [{ id: 'yes', allows: true, lasts: 'once' }, { id: 'no', allows: false, lasts: 'once' }],
};
const open: ItemOf<'ask'> = { itemId: 'a', firstSeq: 1, lastSeq: 1, at: now, turnId: null, parent: null, kind: 'ask', body: { askId: 'a', ask: permission, answer: null, state: 'open', by: null } };
const question: Ask = { kind: 'question', questions: [{ id: 'q', text: 'Should the fire ring keep its old drawing for 60 Hz screens?', options: [{ id: 'k', label: 'Keep it' }, { id: 'b', label: 'Drop the old one' }], many: false, free: true }] };
const openOf = (chatId: string): ItemOf<'ask'>[] => (chatId === push.id ? [open] : chats.some(({ id, helper: its }) => id === chatId && its?.asks) ? [{ ...open, body: { ...open.body, ask: question } }] : []);
const plan: Plan = {
  agents: [
    { adapter: 'claude', label: 'Claude', held: wish.has('more') ? [{ chatId: merge.id, until: now + hour }] : [], meters: [{ id: 'five_hour', span: '5h', only: null, share: 0.2, resetsAt: now + 2 * hour, blocked: false, at: ago(4 * minute) }, { id: 'seven_day', span: 'week', only: null, share: 0.3, resetsAt: now + 70 * hour, blocked: false, at: ago(4 * minute) }, { id: 'seven_day_opus', span: 'week', only: 'opus', share: 0.41, resetsAt: now + 70 * hour, blocked: false, at: ago(4 * minute) }] },
    ...(wish.has('more') ? [{ adapter: 'codex', label: 'Codex', held: [], meters: [{ id: '5h', span: '5h' as const, only: null, share: 1, resetsAt: now + hour, blocked: true, at: ago(minute) }] }] : []),
    ...(wish.has('plans') ? ['Codex', 'OpenCode', 'Antigravity', 'GitHub Copilot'].map((label) => ({ adapter: label.toLowerCase(), label, held: [], meters: (['5h', 'week', 'month'] as const).map((span, at) => ({ id: span, span, only: null, share: 0.2 * at, resetsAt: now + (at + 1) * 20 * hour, blocked: false, at: ago(minute) })) })) : []),
  ],
};
const made: typeof fetch = async (where, init) => {
  const address = String(where);
  if (address === '/api/projects/order' && init?.method === 'POST') {
    const { ids } = JSON.parse(String(init.body ?? '{}')) as { ids: string[] };
    core?.order(ids);
    return Response.json({ projects, clones: [] });
  }
  if (address.startsWith('/api/plan')) return Response.json(plan);
  if (address === '/api/outside') return Response.json({ chats: [] });
  if (!address.startsWith('/api/find')) return Response.json({ items: openOf(address.split('/')[3]!), epoch: 0, more: false });
  const words = new URLSearchParams(address.split('?')[1]).get('words')!;
  const text = `…each frame takes 33 ms, so while scrolling ${words} shows clearly…`;
  const from = text.indexOf(words);
  const found: ReturnType<typeof FoundSchema.parse> = { chats: [], goals: [], more: true, outside: [], moreOutside: false, words: [{ chatId: smooth.id, projectId: 'cindertrack', title: smooth.title, itemId: 'i', who: 'agent', at: ago(hour), archived: false, piece: { text, marks: [[from, from + words.length]] }, places: 1 }, ...chats.slice(1, 4).map((one, n) => ({ chatId: one.id, projectId: one.projectId, title: one.title, itemId: 'i', who: 'agent' as const, at: ago((n + 2) * hour), archived: false, piece: { text, marks: [[from, from + words.length] as [number, number]] }, places: n * 4 + 1 }))] };
  return Response.json(found);
};

/** A core that does the little the list asks of it. */
class Line {
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor() {
    setTimeout(() => {
      if (state === 'new') return;
      this.readyState = 1;
      this.onopen?.();
      this.says({ type: 'lists', whole: true, projects: state === 'empty' ? [] : projects, chats, goals: state === 'empty' ? [] : goals, gone: [] });
      if (state === 'away') setTimeout(() => this.onclose?.(), 200);
      if (wish.has('busy')) setInterval(() => this.change(chats[Math.floor(Math.random() * Math.min(40, chats.length))]!.id, { changedAt: Date.now(), unread: Math.random() > 0.5 }), 700);
    });
  }
  says(frame: ServerFrame) { this.onmessage?.({ data: JSON.stringify(frame) }); }
  order(ids: string[]) {
    const at = new Map(ids.map((id, place) => [id, place]));
    for (const one of projects) {
      const place = at.get(one.id);
      if (place === undefined) delete one.place;
      else one.place = place;
    }
    this.says({ type: 'lists', whole: true, projects: [...projects], chats, goals: state === 'empty' ? [] : goals, gone: [] });
  }
  change(chatId: string, part: Partial<ChatLine>) {
    chats = chats.map((one) => (one.id === chatId ? { ...one, ...part } : one));
    this.says({ type: 'lists', whole: false, projects: [], chats: chats.filter(({ id }) => id === chatId), goals: [], gone: [] });
  }
  send(text: string) {
    setTimeout(() => this.hears(JSON.parse(text)), 30);
  }
  hears(frame: ClientFrame) {
    if (frame.type !== 'do') return;
    const action: Action | { type: 'delete'; chatId: string } = frame.action;
    if (action.type === 'pin') this.change(action.chatId, { pinned: action.pinned });
    if (action.type === 'name') this.change(action.chatId, { title: action.title });
    if (action.type === 'sleep') this.change(action.chatId, { sleepsUntil: action.until });
    if (action.type === 'seen') this.change(action.chatId, { unread: false });
    if (action.type === 'answer') this.change(action.chatId, works(0, 'run', 'git push -u origin fix-sync-conflicts'));
    const busy = action.type === 'archive' && action.archived && chats.find(({ id }) => id === action.chatId)?.state === 'working';
    if (action.type === 'archive' && !busy) this.change(action.chatId, { archivedAt: action.archived ? Date.now() : null });
    this.says({ type: 'did', id: frame.id, ...(busy && { error: { code: 'busy', text: 'The agent is at work. Stop it first.' } }) });
  }
  close() {}
}

wear({ layout: (wish.get('layout') as Layout) ?? 'inline', look: (wish.get('look') as Look) ?? 'computer', shape: (wish.get('shape') as Shape) ?? 'cinder', palette: (wish.get('palette') as Palette) ?? 'cinder' });
// A trial page has every text at once.
void wantWords(2);
await setLanguage(wish.get('language') ?? 'en');
let core: Line | null = null;
let lines = 0;
if (wish.has('core')) openLive();
else {
  window.fetch = made;
  core = new Line();
  openLive({ open: () => (lines++ === 0 ? core : { close() {} }) as unknown as WebSocket });
  /** For the tests in a browser. */
  Object.assign(window, { changeChat: (title: string, part: Partial<ChatLine>) => core!.change(chats.find((one) => one.title === title)!.id, part) });
}
takeLinks();
history.replaceState(null, '', wish.get('open') === 'none' ? '/' : `/chat/${smooth.id}`);
createRoot(document.getElementById('root')!).render(<div className="show-list"><aside><ChatList /><footer><Usage chatId={wish.get('open') === 'none' ? null : smooth.id} /></footer></aside><main /><Finder /></div>);
