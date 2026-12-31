import { createRoot } from 'react-dom/client';

import type { ClientFrame, ServerFrame } from '../../../protocol/wire.ts';
import type { ItemOf } from '../../../protocol/items.ts';
import { wear, type Layout, type Look, type Palette } from '../../layouts/layout.ts';
import '../../layouts/parts.css';
import { fetchShape, type Shape } from '../../frame/shape.ts';
import { openLive } from '../../live/here.ts';
import { setLanguage, wantWords } from '../../words/words.ts';
import { answers as answersOf } from '../../frame/show-world.ts';
import { Info } from 'lucide-react';
import { Reopen } from '../../goals/reopen.tsx';
import { goalLine } from '../../goals/tests/help.ts';
import { Asks } from '../ask-card.tsx';
import { ChatPlaceContext } from '../chat-place.tsx';
import { Box, NewBox } from '../composer.tsx';
import { putBehind } from '../draft.ts';
import { MarkLine } from '../turn-fold.tsx';
import { agents, askRow, chat, chatId, plan, scenes } from './scenes.ts';

const asked = new URLSearchParams(location.search);
const scene = scenes[asked.get('scene') ?? 'rest']!;
const answers: Record<string, unknown> = {
  '/api/agents': { agents: scene.agents ?? agents, first: 'claude', presets: scene.presets ?? [] },
  '/api/plan': plan(scene.used),
  '/api/settings': answersOf({ layout: 'inline', look: 'night', name: '' })('/api/settings', { set: scene.settings }),
  '/api/house': { version: '2', first: false, language: 'en', layout: 'inline', colours: 'night', computer: { name: 'mac', system: 'mac', home: '/Users/sam' }, device: { id: 'd', name: 'This computer' } },
  '/api/agent-files/habits': { habits: { file: '/Users/sam/.claude/settings.json', style: { now: 'Concise', names: ['default', 'Concise', 'Explanatory', 'Learning'] }, sandbox: false, foldAt: null, reserve: null } },
  '/api/stats/efforts': { efforts: [{ effort: 'low', turns: 12, tokens: 9000, share: 0.0004, price: 0.02 }, { effort: 'high', turns: 40, tokens: 90_000, share: 0.004, price: 0.3 }] },
  goals: { level: 'thorough', used: null, cap: null },
  commands: { commands: [{ name: 'review', note: 'Review the changes', hint: '[branch]' }, { name: 'init', note: 'Write CLAUDE.md', hint: null }] },
  names: { hits: ['src/home/ring.tsx', 'src/home/ring-drawing.ts', 'src/home/', 'src/home/sleep.ts'].map((path) => ({ path, kind: path.endsWith('/') ? 'folder' : 'file', marks: [] })) },
};
const drawing = (name: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1440 900"><rect width="1440" height="900" fill="#${name === 'a.svg' ? '1d1a17' : 'efe9df'}"/><g fill="#${name === 'a.svg' ? 'e8792b' : '3b3a38'}"><rect x="80" y="80" width="300" height="740" rx="12"/><rect x="420" y="80" width="620" height="60"/><rect x="420" y="180" width="560" height="24"/><rect x="420" y="230" width="600" height="24"/><rect x="1080" y="80" width="280" height="740" rx="12"/></g><text x="420" y="500" font-size="120" fill="#888">${name[0]!.toUpperCase()}</text></svg>`;
const realFetch = window.fetch;
window.fetch = async (where, init) => {
  const { pathname } = new URL(String(where), location.origin);
  if (!pathname.startsWith('/api/')) return realFetch(where, init);
  if (init?.method === 'POST' && pathname.endsWith('/files')) {
    const file = init.body as File;
    return Response.json({ name: file.name, mime: file.type, path: `/data/files/${chatId}/b.svg`, bytes: file.size });
  }
  const answer = answers[pathname] ?? answers[pathname.split('/').at(-1)!];
  return answer ? Response.json(answer) : new Response('{}', { status: 404 });
};
// Pictures go past `fetch`.
new MutationObserver(() => {
  for (const picture of document.querySelectorAll<HTMLImageElement>('img[src^="/api/"]')) {
    const name = picture.src.split('/').at(-1)!;
    if (name.endsWith('.svg')) picture.src = `data:image/svg+xml,${encodeURIComponent(drawing(name))}`;
  }
}).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });

const did: ClientFrame[] = [];
let line = chat(scene.chat);
let rows = (scene.asks ?? []).map((name, at) => askRow(name, 40_000 - at * 1000, 5 + at));
/** As much of a core as a box needs: it takes answers and options, and says so. */
class Core {
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor() {
    if (scene.isAway && did.length > 0) return;
    did.push({ type: 'unwatch', chatId: '' });
    setTimeout(() => {
      this.readyState = 1;
      this.onopen?.();
      this.say({ type: 'lists', whole: true, projects: [{ id: 'p', name: 'cindertrack', path: line.folder, missing: scene.missing ?? false }], chats: [line], goals: (scene.ended ?? []).map((title, at) => goalLine(`g${at}`, { title, leadChatId: chatId, state: 'done' })), gone: [] });
      if (scene.isAway) setTimeout(() => this.close(), 50);
    });
  }
  say(frame: ServerFrame): void {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
  close(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.();
  }
  send(text: string): void {
    const frame = JSON.parse(text) as ClientFrame;
    did.push(frame);
    const seq = did.length + 100;
    if (frame.type === 'watch') this.say({ type: 'rows', chatId, cursor: { epoch: 0, seq }, reset: true, items: rows });
    if (frame.type !== 'do') return;
    const { action } = frame;
    if (action.type === 'answer') {
      rows = rows.map((one): ItemOf<'ask'> => (one.body.askId === action.askId ? { ...one, lastSeq: seq, body: { ...one.body, answer: action.answer, state: 'answered', by: 'This computer' } } : one));
      this.say({ type: 'rows', chatId, cursor: { epoch: 0, seq }, reset: false, items: rows });
    }
    const queue = [...line.queue];
    if (action.type === 'change') line = { ...line, options: { ...line.options, ...action.options } };
    if (action.type === 'send' && line.state === 'working') line = { ...line, queue: [...queue, action.message] };
    if (action.type === 'queue-change') line = { ...line, queue: queue.map((one) => (one.id === action.messageId ? { ...one, text: action.text } : one)) };
    if (action.type === 'queue-take-back') line = { ...line, queue: queue.filter(({ id }) => id !== action.messageId) };
    if (action.type === 'queue-move' && asked.has('slow') && !('late' in frame)) return void setTimeout(() => this.send(JSON.stringify({ ...frame, late: true })), 300);
    if (action.type === 'queue-move') {
      const [one] = queue.splice(queue.findIndex(({ id }) => id === action.messageId), 1);
      queue.splice(action.to, 0, one!);
      line = { ...line, queue };
    }
    if (action.type === 'stop') line = { ...line, state: 'resting', queueHeld: line.queue.length > 0 };
    this.say({ type: 'lists', whole: false, projects: [], chats: [line], goals: [], gone: [] });
    this.say({ type: 'did', id: frame.id });
  }
}
let core: Core;
/** For the tests: the chat is another one now. */
Object.assign(window, { did, becomes: (part: Partial<typeof line>) => { line = { ...line, ...part }; core.say({ type: 'lists', whole: false, projects: [], chats: [line], goals: [], gone: [] }); } });

wear({ layout: (asked.get('layout') ?? 'inline') as Layout, look: (asked.get('look') ?? 'night') as Look, shape: (asked.get('shape') ?? 'cinder') as Shape, palette: (asked.get('palette') ?? 'cinder') as Palette });
await fetchShape(asked.get('shape'), asked.get('palette'));
// A trial page has every text at once.
void wantWords(2);
await setLanguage(asked.get('language') ?? 'en');
if (asked.has('dir')) document.documentElement.dir = asked.get('dir')!;
if (!asked.has('keep')) {
  localStorage.clear();
  sessionStorage.clear();
}
/** The lines of the talk that say so, as `Row` draws them. */
const Ends = ({ names }: { names: string[] }) => (
  <ChatPlaceContext value={{ chatId, projectId: 'p', folder: line.folder, named: new Map(), agent: 'Claude', adapter: 'claude', fileAt: () => undefined, changesAt: () => undefined, openPicture() {} }}>
    <div className="px-4 pb-6">{names.map((name, at) => <MarkLine key={name} icon={Info} end={<Reopen itemId={`goal:g${at}:1`} />}>{`The goal "${name}" landed in main.`}</MarkLine>)}</div>
  </ChatPlaceContext>
);
openLive({ open: () => (core = new Core()) as unknown as WebSocket });
if (scene.draft) putBehind(chatId, scene.draft);
createRoot(document.getElementById('root')!).render(
  <main className="grid h-dvh content-end wide:ps-68 wide:pe-110">
    <div className="min-w-0">
      {scene.isNew ? <NewBox projectId="p" ownFolder={false} /> : <>{scene.ended && <Ends names={scene.ended} />}<Asks chatId={chatId} /><Box chatId={chatId} /></>}
    </div>
  </main>,
);
