import type { Flow, FlowAct } from '../../protocol/stats.ts';
import type { Size } from '../stats/show-world.ts';

/** A made-up chat and its helpers along the time for stats/show.html; `big` has the 10,000 acts the core gives at most, and thirty helpers. */
const minute = 60_000;
const now = Date.now();
const kinds: [string, string][] = [['read', '/Users/sam/playground/cindertrack/src/home/ring.tsx'], ['search', 'requestAnimationFrame'], ['change', '/Users/sam/playground/cindertrack/src/home/ring-drawing.ts'], ['run', 'npx vitest run src/home'], ['read', '/Users/sam/playground/cindertrack/src/home/sleep.ts'], ['fetch', 'https://developer.mozilla.org/en-US/docs/Web/API']];
const names = ['Read the drawing code again', 'Try to break the fire ring', 'Measure on a weak machine'];

type Turn = Flow['turns'][number];
type Chat = Flow['chats'][number];
const chatOf = (chatId: string, title: string, ago: number, more: Partial<Chat> = {}): Chat => ({ chatId, title, parentChatId: 'smooth', adapter: 'claude', model: 'Sonnet 5.6', role: null, from: now - ago * minute, said: null, ...more });
const turnOf = (id: string, chatId: string, ago: number, minutes: number | null, more: Partial<Turn> = {}): Turn => ({ id, chatId, asked: null, from: now - ago * minute, to: minutes === null ? null : now - (ago - minutes) * minute, how: minutes === null ? 'running' : 'done', model: 'Opus 5.6', tokens: 40_000, share: 0.004, price: null, byKey: false, ...more });
function actsOf(chatId: string, turnId: string, ago: number, count: number, minutes: number): FlowAct[] {
  const step = (minutes * minute) / count;
  return Array.from({ length: count }, (_, n) => {
    const [kind, text] = kinds[n % 6]!;
    const isLong = n % 17 === 8;
    const from = now - ago * minute + n * step;
    return { id: `${turnId}-${n}`, chatId, turnId, parent: null, kind: isLong ? 'run' : kind, text: isLong ? 'npm test' : text, state: n % 23 === 11 ? 'failed' : 'ok', from, to: from + step * (isLong ? 0.95 : 0.3), ...(kind === 'change' && !isLong && { added: 3 + n, removed: n % 5 }) };
  });
}

export function flowOf(size: Size): Flow {
  const main = chatOf('smooth', 'A smoother app', 1600, { parentChatId: null, model: 'Opus 5.6' });
  const none: Flow = { at: now, chats: [main], turns: [], acts: [], asks: [], whole: true, next: null };
  if (size === 'empty') return none;
  const wish = 'The app stutters a little when it opens, and now and then it stalls. Find the cause and fix it all; every frame has to be under 17 ms.';
  if (size === 'young') return { ...none, turns: [turnOf('t1', 'smooth', 9, 7, { asked: wish, share: 0.0004 })], acts: actsOf('smooth', 't1', 9, 12, 7) };
  const last = size === 'big' ? 480 : 95;
  const count = size === 'big' ? 30 : 3;
  const helpers = Array.from({ length: count }, (_, n) => {
    const [ago, minutes] = [last * (0.75 - (0.5 * n) / count), last * (0.1 + 0.09 * (n % 4))];
    return { chat: chatOf(`h${n}`, `${names[n % 3]}${n > 2 ? ` ${n}` : ''}`, ago, { adapter: n % 3 === 2 ? 'codex' : 'claude', model: n % 3 === 2 ? 'GPT-6' : 'Sonnet 5.6', said: 'No error found', ...(n === 7 && { parentChatId: 'h3' }) }), ago, minutes };
  });
  const each = size === 'big' ? 300 : 9;
  return {
    ...none, chats: [main, ...helpers.map(({ chat }) => chat)],
    turns: [
      turnOf('t1', 'smooth', 1510, 40, { asked: 'Why does the home page stop altogether after 10 seconds?' }), turnOf('t2', 'smooth', 700, 6, { asked: 'Run the tests again', how: 'failed' }), turnOf('t3', 'smooth', last, last - 6, { asked: wish, share: 0.012 }),
      ...helpers.map(({ chat, ago, minutes }, n) => turnOf(`o${n}`, chat.chatId, ago, minutes, { asked: 'Read it', byApp: true, model: chat.model, share: n % 3 === 2 ? null : 0.001 })),
    ].sort((a, b) => a.from - b.from),
    acts: [...actsOf('smooth', 't1', 1510, 48, 40), ...actsOf('smooth', 't3', last, size === 'big' ? 1000 : 64, last - 6), ...helpers.flatMap(({ chat, ago, minutes }, n) => actsOf(chat.chatId, `o${n}`, ago, each, minutes))].sort((a, b) => a.from - b.from),
    asks: [
      { id: 'q1', chatId: 'smooth', kind: 'permission', from: now - (last - 12) * minute, to: now - (last - 18) * minute, by: 'person', allows: true },
      { id: 'q2', chatId: 'smooth', kind: 'question', from: now - 30 * minute, to: now - 28 * minute, by: 'person', said: 'once, with the beat of the screen' },
    ],
  };
}

/** The same for the goal `ring`: one chat made it, two others read it and tried to break it. */
export function flowOfGoal(size: Size): Flow {
  const flow = flowOf(size === 'big' ? 'full' : size);
  const roles = ['maker', 'reader', 'breaker'] as const;
  return { ...flow, chats: flow.chats.map((chat, n) => ({ ...chat, role: roles[n] ?? null })) };
}
