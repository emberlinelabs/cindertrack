import { expect, test } from 'vitest';
import type { Flow, FlowAct } from '../../../protocol/stats.ts';
import { agentsOf, all, costOf, cuts, laneOf, partsOf, shownFirst, timeOf, timeOfAll } from '../agents.ts';
import { axisOf, ticksOf } from '../axis.ts';
import { entriesOf, isOf } from '../entries.ts';
import { laidOver } from '../use-flow.ts';

const minute = 60_000;
const hour = 60 * minute;
type Turn = Flow['turns'][number];
const chat = (chatId: string, parentChatId: string | null = null, from = 0): Flow['chats'][number] => ({ chatId, parentChatId, title: chatId, adapter: 'claude', model: null, role: null, from, said: null });
const turn = (chatId: string, from: number, to: number | null, more: Partial<Turn> = {}): Turn => ({ id: `${chatId}${from}`, chatId, asked: 'x', from, to, how: to === null ? 'running' : 'done', model: null, tokens: 1, share: 0.01, price: null, byKey: false, ...more });
const act = (id: string, from: number, to: number | null, more: Partial<FlowAct> = {}): FlowAct => ({ id, chatId: 'c', turnId: null, parent: null, kind: 'run', text: id, state: to === null ? 'running' : 'ok', from, to, ...more });
const ask = (from: number, to: number | null, by: 'person' | 'agent' | 'app' | null = 'person'): Flow['asks'][number] => ({ id: `q${from}`, chatId: 'c', kind: 'question', from, to, by });
const flow = (more: Partial<Flow>): Flow => ({ at: 100, chats: [chat('c')], turns: [], acts: [], asks: [], whole: true, next: null, ...more });
const none = new Set<string>();

test('a night in between is drawn short, and every time keeps its place', () => {
  const axis = axisOf({ from: 0, to: 10 * hour }, [{ from: 0, to: hour }, { from: 9 * hour, to: 10 * hour }]);
  expect(axis.breaks).toHaveLength(1);
  expect(axis.place(hour)).toBeCloseTo(0.47);
  expect(axis.place(9 * hour)).toBeCloseTo(0.53);
  expect([axis.place(-5), axis.place(10 * hour)]).toEqual([0, 1]);
  for (const time of [0, 0.3 * hour, 5 * hour, 9.5 * hour, 10 * hour]) expect(axis.timeAt(axis.place(time))).toBeCloseTo(time, 0);
  expect(ticksOf(axis, 0.17).map(({ edge, gone }) => edge ?? gone)).toEqual(['start', 8 * hour, 'end']);
});

test('without a long pause nothing is drawn short, and a moment has an axis too', () => {
  const axis = axisOf({ from: 0, to: hour }, [{ from: 0, to: 20 * minute }, { from: 28 * minute, to: hour }]);
  expect([axis.breaks, axis.place(30 * minute)]).toEqual([[], 0.5]);
  expect(ticksOf(axis, 0.17).map(({ at }) => at)).toEqual([0, 1 / 3, 2 / 3, 1]);
  expect(axisOf({ from: 5, to: 5 }, []).place(5)).toBe(0);
});

test('a turn goes on while nobody asks for anything new: what its helpers told belongs to it', () => {
  const told = 'From CinderTrack, not from the person, and no new request: Your helper "fox" (abcdefghijkl) has ended. It is done.';
  const parts = partsOf(flow({ turns: [turn('c', 1, 2), turn('c', 3, 4, { asked: told, byApp: true }), turn('h', 3, 9), turn('c', 5, 6, { asked: null }), turn('c', 7, 8, { asked: 'The person wants you to go on', byApp: true }), turn('c', 20, null)] }));
  expect(parts.map(({ id, from, to }) => [id, from, to])).toEqual([['c20', 20, Infinity], ['c7', 7, 20], ['c1', -Infinity, 7]]);
});

test('each helper stands under whoever called it, also one without a chat; what still works stands in the newest part', () => {
  const its = flow({
    chats: [chat('c'), chat('old', 'c', 2), chat('late', 'c', 30), chat('deep', 'old', 5)],
    turns: [turn('c', 1, 10), turn('old', 2, null), turn('deep', 5, 6), turn('c', 25, 40), turn('late', 30, 35)],
    acts: [act('own', 26, 28, { kind: 'helper', text: 'Looks' }), act('in', 27, 33, { parent: 'own' }), act('inner', 27, 28, { kind: 'helper', parent: 'own' })],
  });
  const [last, first] = partsOf(its);
  const shown = (part: typeof all) => agentsOf(its, part, 100, none).map(({ key, depth, from, to }) => [key, depth, from, to]);
  expect(shown(last!)).toEqual([['c', 0, 25, 40], ['old', 1, 2, null], ['c/own', 1, 26, 33], ['c/inner', 2, 27, 28], ['late', 1, 30, 35]]);
  expect(shown(first!)).toEqual([['c', 0, 1, 10], ['old', 1, 2, null], ['deep', 2, 5, 6]]);
  expect(agentsOf(its, last!, 100, new Set(['own'])).find(({ key }) => key === 'c/own')!.to, 'it goes on behind its act').toBe(null);
  expect(shown(all)).toHaveLength(6);
});

test('time is what was worked, together what was worked at once is one; money and plan are told apart', () => {
  const its = flow({ chats: [chat('c'), chat('h', 'c')], turns: [turn('c', 0, 50, { slept: [{ from: 20, to: 30 }] }), turn('h', 10, 60, { byKey: true, share: null, price: 2 })], asks: [ask(40, 45)] });
  const agents = agentsOf(its, all, 100, none);
  expect(agents.map(timeOf)).toEqual([35, 50]);
  expect(timeOfAll(agents)).toBe(60);
  expect(costOf(its.turns)).toEqual({ tokens: 2, share: 0.01, price: 2, byKey: true });
  expect(costOf([turn('c', 0, 1, { share: null })])).toEqual({ tokens: 1, share: null, price: 0, byKey: false });
});

test('a lane tells work, waiting for the person, a failure however short, and what goes on now', () => {
  const its = flow({ turns: [turn('c', 0, null)], acts: [act('f', 200, 201, { state: 'failed' }), act('w', 700, 900, { kind: 'other', text: 'mcp__cindertrack__helper_wait' }), act('meanwhile', 800, 820)], asks: [ask(400, 600), ask(620, 640, 'app')] });
  const [agent] = agentsOf(its, all, 1000, none);
  const at = (time: number) => Number(((time / 1000) * cuts).toFixed(3));
  const lane = laneOf(agent!, axisOf({ from: 0, to: 1000 }, []), 1000);
  expect(lane.filter(({ kind }) => kind === 'waits' || kind === 'failed')).toEqual([{ kind: 'waits', from: at(400), to: at(600) }, { kind: 'failed', from: Math.floor(at(201)), to: Math.ceil(at(201)) }]);
  expect(lane.filter(({ kind }) => kind === 'work').map(({ from, to }) => [from, to])).toEqual([[0, at(400)], [at(600), at(620)], [at(640), at(700)], [at(800), at(820)]]);
  expect(lane.filter(({ kind }) => kind === 'now')).toEqual([{ kind: 'now', from: at(900), to: cuts }]);
});

test('ten thousand acts of thirty helpers are a few hundred pieces to draw, and ready at once', () => {
  const chats = [chat('c'), ...Array.from({ length: 30 }, (_, n) => chat(`h${n}`, 'c', n))];
  const acts = Array.from({ length: 10_000 }, (_, n) => act(`a${n}`, n * 1000, n * 1000 + 900, { chatId: chats[n % 31]!.chatId, state: n % 7 ? 'ok' : 'failed' }));
  const its = flow({ chats, turns: chats.map(({ chatId }) => turn(chatId, 0, null)), acts });
  const agents = agentsOf(its, all, 1e7, none);
  const axis = axisOf({ from: 0, to: 1e7 }, agents.flatMap(({ worked }) => worked));
  expect(Math.max(...agents.map((one) => laneOf(one, axis, 1e7).length))).toBeLessThan(cuts);
  expect(entriesOf(agents).filter((entry) => isOf('failed', entry))).toHaveLength(Math.ceil(10_000 / 7));
});

test('the log gathers what was only looked at and helpers called one after the other, and says who ended how', () => {
  const its = flow({
    chats: [chat('c'), chat('h', 'c', 3)], turns: [turn('c', 0, 50), turn('h', 3, 60, { how: 'failed', byApp: true })],
    acts: [act('r1', 1, 2, { kind: 'read' }), act('s1', 2, 3, { kind: 'search' }), act('run', 4, 5), act('r2', 6, 7, { kind: 'read' }), act('h1', 8, 9, { kind: 'other', text: 'mcp__cindertrack__helper_start' }), act('h2', 9, 10, { kind: 'other', text: 'mcp__cindertrack__helper_start' })],
    asks: [ask(11, 12), ask(13, 14, 'app')],
  });
  const agents = agentsOf(its, all, 100, none);
  const inWords = (entry: ReturnType<typeof entriesOf>[number]) => [entry.at, entry.agent.key, entry.is, ...('acts' in entry ? [entry.acts.length] : [])];
  expect(entriesOf(agents).map(inWords)).toEqual([[0, 'c', 'asked'], [1, 'c', 'looks', 2], [3, 'h', 'asked'], [4, 'c', 'act'], [6, 'c', 'act'], [8, 'c', 'calls', 2], [12, 'c', 'ask'], [50, 'c', 'over'], [60, 'h', 'over']]);
  expect(entriesOf([agents[1]!]).map(inWords)).toEqual([[3, 'h', 'asked'], [60, 'h', 'over']]);
  expect(entriesOf(agents).filter((entry) => isOf('failed', entry))).toHaveLength(1);
});

test('of a long list whoever works is seen, with whoever called them', () => {
  const its = flow({ chats: [chat('c'), ...Array.from({ length: 20 }, (_, n) => chat(`h${n}`, 'c', n)), chat('deep', 'h15', 30)], turns: [turn('c', 0, 100), ...Array.from({ length: 20 }, (_, n) => turn(`h${n}`, n, 50)), turn('deep', 30, null)] });
  const agents = agentsOf(its, all, 200, none);
  expect(shownFirst(agents, 5, 'h18').map(({ key }) => key)).toEqual(['c', 'h0', 'h15', 'deep', 'h18']);
  expect(shownFirst(agents.slice(0, 6), 5, null)).toHaveLength(6);
});

test('what is new is laid over what was there, unless it is all there is', () => {
  const before = flow({ acts: [act('a', 1, null), act('b', 2, 3)] });
  const after = laidOver(before, flow({ at: 9, whole: false, acts: [act('a', 1, 5), act('c', 4, null)] }));
  expect([after.at, after.acts.map(({ id, to }) => [id, to])]).toEqual([9, [['a', 5], ['b', 3], ['c', null]]]);
  expect(laidOver(before, flow({ acts: [act('z', 1, 2)] })).acts).toHaveLength(1);
});
