import { expect, test } from 'vitest';
import type { Flow, FlowAct } from '../../../protocol/stats.ts';
import { agentsOf, all } from '../agents.ts';
import { pathOf } from '../path.ts';
import { splitOf } from '../split.ts';

const minute = 60_000;
const at = (minutes: number) => minutes * minute;
const chat = (chatId: string, parentChatId: string | null = null, from = 0): Flow['chats'][number] => ({ chatId, parentChatId, title: chatId, adapter: 'claude', model: null, role: null, from: at(from), said: null });
const turn = (chatId: string, from: number, to: number | null): Flow['turns'][number] => ({ id: `${chatId}${from}`, chatId, asked: 'x', from: at(from), to: to === null ? null : at(to), how: to === null ? 'running' : 'done', model: null, tokens: 1, share: null, price: null, byKey: false });
const act = (id: string, from: number, to: number, more: Partial<FlowAct> = {}): FlowAct => ({ id, chatId: 'c', turnId: null, parent: null, kind: 'run', text: id, state: 'ok', from: at(from), to: at(to), ...more });
const wait = (from: number, to: number) => act(`w${from}`, from, to, { kind: 'other', text: 'mcp__cindertrack__helper_wait' });
const ask = (from: number, to: number, by: 'person' | 'agent' = 'person'): Flow['asks'][number] => ({ id: `q${from}`, chatId: 'c', kind: 'question', from: at(from), to: at(to), by });
const agents = (more: Partial<Flow>, now = 100) => agentsOf({ chats: [chat('c')], turns: [], acts: [], asks: [], ...more }, all, at(now), new Set());
const told = (steps: ReturnType<typeof pathOf>) => steps.map(({ agent, is, from, to }) => [is === 'work' ? agent.key : is, from / minute, to / minute]);

test('the time of an agent is parted once: what it ran, what its subagents did, what it waited for the person, and the rest it thought and wrote', () => {
  const one = agents({ chats: [chat('c'), chat('h', 'c', 10)], turns: [turn('c', 0, 40), turn('h', 10, 30)], acts: [act('test', 0, 5), act('lint', 3, 6), wait(8, 30), act('inside', 12, 14, { chatId: 'h' })], asks: [ask(32, 36)] });
  const parts = (split: ReturnType<typeof splitOf>) => Object.fromEntries(Object.entries(split).map(([name, time]) => [name, time / minute]));
  expect(parts(splitOf([one[0]!], at(100)))).toEqual({ tools: 6, model: 2 + 2 + 4, crew: 22, you: 4, idle: 0 });
  expect(parts(splitOf(one, at(100)))).toEqual({ tools: 8, model: 26, crew: 2, you: 4, idle: 0 });
});

test('between two turns nobody works, and that is told apart', () => {
  const split = splitOf(agents({ turns: [turn('c', 0, 10), turn('c', 50, 60)] }), at(100));
  expect([split.model, split.idle].map((time) => time / minute)).toEqual([20, 40]);
  expect(splitOf([], at(100))).toEqual({ tools: 0, model: 0, crew: 0, you: 0, idle: 0 });
});

test('the way to the end goes over whoever was waited for the longest, not over those who were through before', () => {
  const some = agents({
    chats: [chat('c'), chat('slow', 'c', 5), chat('quick', 'c', 5)], turns: [turn('c', 0, 50), turn('slow', 5, 40), turn('quick', 5, 20)], acts: [wait(6, 40)],
  });
  expect(told(pathOf(some, at(100)))).toEqual([['c', 0, 5], ['slow', 5, 40], ['c', 40, 50]]);
  expect(pathOf(some, at(100))[1]!.gain! / minute).toBe(20);
});

test('an agent that only wakes when its subagent is done has that one on the way, and a wait for the person stands on it too', () => {
  const some = agents({ chats: [chat('c'), chat('h', 'c', 4)], turns: [turn('c', 0, 5), turn('h', 4, 30), turn('c', 31, 50)], asks: [ask(35, 45)] });
  expect(told(pathOf(some, at(100)))).toEqual([['c', 0, 4], ['h', 4, 30], ['idle', 30, 31], ['c', 31, 35], ['you', 35, 45], ['c', 45, 50]]);
});

test('a subagent that has not begun yet is on nobody’s way', () => {
  const some = agents({ chats: [chat('c'), chat('queued', 'c', 2), chat('h', 'c', 4)], turns: [turn('c', 1, 50), turn('h', 4, 30)], acts: [wait(5, 30)] });
  expect(told(pathOf(some, at(100)))).toEqual([['c', 1, 4], ['h', 4, 30], ['c', 30, 50]]);
  expect(told(pathOf(agents({ chats: [chat('c'), chat('queued', 'c', 2)], turns: [turn('c', 1, 50)] }), at(100)))).toEqual([['c', 1, 50]]);
});

test('one without a chat, a chain of subagents, and one that still works', () => {
  const own = agents({ turns: [turn('c', 0, 30)], acts: [act('looks', 5, 25, { kind: 'helper' })] });
  expect(told(pathOf(own, at(100)))).toEqual([['c', 0, 5], ['c/looks', 5, 25], ['c', 25, 30]]);
  const chain = agents({ chats: [chat('c'), chat('a', 'c', 2), chat('b', 'a', 4)], turns: [turn('c', 0, null), turn('a', 2, 30), turn('b', 4, 28)], acts: [wait(3, 30), { ...wait(5, 28), chatId: 'a', id: 'wa' }] }, 40);
  expect(told(pathOf(chain, at(40)))).toEqual([['c', 0, 2], ['a', 2, 4], ['b', 4, 28], ['a', 28, 30], ['c', 30, 40]]);
});
