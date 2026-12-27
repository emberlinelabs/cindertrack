import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GoalLine } from '../../../protocol/goals.ts';
import type { Item } from '../../../protocol/items.ts';
import type { ChatLine } from '../../../protocol/wire.ts';
import type { Screen } from '../../ws.ts';
import { badgeOf } from '../words.ts';
import { inUseFor, gather, goalNews, look, newsOf, type Matter, type World } from '../when.ts';

const at = 1_000_000_000;
const second = 1000;
const minute = 60 * second;

const chat = (more: Partial<ChatLine> = {}) =>
  ({ id: 'c', state: 'working', parentChatId: null, background: [], archivedAt: null, sleepsUntil: null, unread: false, changedAt: at - minute, cursor: { epoch: 0, seq: 9 }, ...more }) as ChatLine;
const goal = (more: Partial<GoalLine> = {}) => ({ id: 'g', leadChatId: 'c', state: 'working', round: 1, changedAt: at, ...more }) as GoalLine;
const asks = (askId: string, state = 'open', ask: object = { kind: 'question', questions: [] }) => ({ itemId: `ask:${askId}`, kind: 'ask', body: { askId, ask, state } }) as unknown as Item;
const turn = (how: string, code?: string, endedAt = at) => ({ itemId: 't', kind: 'turn', body: { how, endedAt, ...(code && { error: { code, text: 'secret words' } }) } }) as Item;
const news = (now: Partial<ChatLine>, rows: Item[], more: { was?: Partial<ChatLine> | null; wantsDone?: boolean } = {}) =>
  newsOf({ was: more.was === null ? undefined : chat(more.was), now: chat(now), rows, wantsDone: more.wantsDone ?? false, at }).map(({ kind }) => kind);

test('what is news: a question, a failure, a limit; not the end of a turn, not what the person stopped, not a helper', () => {
  const table: [string, string[], string[]][] = [
    ['a question', news({ state: 'asking' }, [asks('1')]), ['asks']],
    ['two questions', news({ state: 'asking' }, [asks('1'), asks('2')]), ['asks', 'asks']],
    ['a question that is answered', news({ state: 'asking' }, [asks('1', 'answered')]), []],
    ['a turn that is done', news({ state: 'resting' }, [turn('done')]), []],
    ['a turn the person stopped', news({ state: 'resting' }, [turn('stopped')]), []],
    ['a failed turn', news({ state: 'resting' }, [turn('failed', 'busy')]), ['failed']],
    ['a lost turn', news({ state: 'lost' }, [turn('lost')]), ['failed']],
    ['a usage limit', news({ state: 'resting' }, [turn('failed', 'limit')]), ['limit']],
    ['a turn that failed while the core was away', news({ state: 'resting' }, [turn('failed')], { was: { state: 'resting' } }), ['failed']],
    ['an old failure in the rows of a new branch', news({ state: 'resting' }, [turn('failed', 'busy', at - 2 * minute)]), []],
    ['a chat that was not there', news({ state: 'resting' }, [turn('failed')], { was: null }), []],
    ['a question in a chat that was not there', news({ state: 'asking' }, [asks('1')], { was: null }), ['asks']],
    ['a helper that asks', news({ state: 'asking', parentChatId: 'p' }, [asks('1')]), []],
    ['a helper that fails', news({ state: 'resting', parentChatId: 'p' }, [turn('failed')]), []],
  ];
  for (const [what, got, expected] of table) assert.deepEqual(got, expected, what);
});

test('a helper rings for what only the person can answer, and once its work is done like any chat', () => {
  const helper = (asks: 'parent' | 'person' | null, state = 'running', endedAt: number | null = null) => ({ state: 'asking', parentChatId: 'p', helper: { asks, state, endedAt } }) as Partial<ChatLine>;
  const later = (row: Item, by: number) => ({ ...row, at: at + by }) as Item;
  const table: [string, string[], string[]][] = [
    ['a question for its parent', news(helper('parent'), [asks('1')]), []],
    ['a permission', news(helper('person'), [asks('1')]), ['asks']],
    ['a question that went on to the person', news(helper('person'), [], { was: helper('parent') }), ['asks']],
    ['nothing new about it', news(helper('person'), [], { was: helper('person') }), []],
    ['its own end', news(helper(null, 'ended', at), [later(turn('failed'), -5)]), []],
    ['a turn of the person afterwards', news(helper(null, 'ended', at), [later(turn('failed'), 5)]), ['failed']],
  ];
  for (const [what, got, expected] of table) assert.deepEqual(got, expected, what);
  const badge = (asks: 'parent' | 'person' | null) => badgeOf([chat({ ...helper(asks), unread: true })], at);
  assert.deepEqual([badge('parent'), badge('person'), badge(null)], [0, 1, 0]);
});

test('"ring when done" holds for an end that is one', () => {
  const wantsDone = true;
  const background = [{ id: 'b' }] as ChatLine['background'];
  const table: [string, string[], string[]][] = [
    ['done', news({ state: 'resting' }, [turn('done')], { wantsDone }), ['done']],
    ['background work goes on', news({ state: 'resting', background }, [turn('done')], { wantsDone }), []],
    ['background work ends', news({ state: 'resting' }, [], { wantsDone, was: { state: 'resting', background } }), ['done']],
    ['only the name changed', news({ state: 'resting' }, [], { wantsDone, was: { state: 'resting' } }), []],
    ['stopped', news({ state: 'resting' }, [turn('stopped')], { wantsDone }), []],
    ['failed', news({ state: 'resting' }, [turn('failed')], { wantsDone }), ['failed']],
  ];
  for (const [what, got, expected] of table) assert.deepEqual(got, expected, what);
});

test('of a chat on another machine only its line is known, and that is enough for a question, a lost turn and "ring when done"', () => {
  const far = (now: ChatLine['state'], was: ChatLine['state'] | null) =>
    newsOf({ was: was === null ? undefined : chat({ state: was }), now: chat({ state: now }), rows: [], wantsDone: true, at, isFar: true }).map(({ kind }) => kind);
  assert.deepEqual(far('asking', 'working'), ['asks']);
  assert.deepEqual(far('asking', 'asking'), []);
  assert.deepEqual(far('asking', null), [], 'a machine that has just come does not ring for all it has');
  assert.deepEqual(far('lost', 'working'), ['failed']);
  assert.deepEqual(far('resting', 'working'), ['done']);
  assert.deepEqual(far('working', 'asking'), []);
});

test('a goal rings when it begins to need the person and when it is ready', () => {
  const kinds = (was: GoalLine | undefined, now: GoalLine) => goalNews(was, now, at).map(({ kind }) => kind);
  assert.deepEqual(kinds(goal(), goal({ state: 'needs-you' })), ['asks']);
  assert.deepEqual(kinds(goal(), goal({ state: 'ready' })), ['ready']);
  assert.deepEqual(kinds(goal({ state: 'ready' }), goal({ state: 'ready' })), []);
  for (const state of ['working', 'landing', 'done', 'dropped'] as const) assert.deepEqual(kinds(goal({ state: 'ready' }), goal({ state })), [], state);
});

test('one matter has one tag; a permission says what kind of act it is about and never the command', () => {
  const act = (act: object) => asks('1', 'open', { kind: 'permission', act, fields: [], choices: [] });
  const of = (rows: Item[]) => newsOf({ was: chat(), now: chat({ state: 'asking' }), rows, wantsDone: false, at });
  const [run] = of([act({ kind: 'run', command: 'export KEY=hunter2' })]);
  assert.deepEqual([run!.about, run!.tool], ['run', null]);
  assert.ok(!JSON.stringify(run).includes('hunter2'));
  const [other] = of([act({ kind: 'other', name: 'Deploy', input: { key: 'hunter2' } })]);
  assert.deepEqual([other!.about, other!.tool], ['other', 'Deploy']);
  assert.equal(run!.tag, of([asks('2')])[0]!.tag);
  assert.notEqual(run!.key, of([asks('2')])[0]!.key);
  assert.notEqual(run!.tag, newsOf({ was: chat(), now: chat({ state: 'resting' }), rows: [turn('failed')], wantsDone: false, at })[0]!.tag);
});

const screen = (more: Partial<Screen> = {}): Screen => ({ deviceId: 'd', visible: true, chatId: null, touchedAt: at - second, ...more });
const asksMatter = newsOf({ was: chat(), now: chat({ state: 'asking' }), rows: [asks('1')], wantsDone: false, at })[0]!;
const failedMatter = newsOf({ was: chat(), now: chat({ state: 'resting' }), rows: [turn('failed')], wantsDone: false, at })[0]!;
const readyMatter = goalNews(goal(), goal({ state: 'ready' }), at)[0]!;
const needsMatter = goalNews(goal(), goal({ state: 'needs-you' }), at)[0]!;

const see = (matter: Matter, more: Partial<World> = {}, now = matter.due) => {
  const world: World = { chat: chat({ state: matter.kind === 'asks' ? 'asking' : 'resting' }), goal: null, screens: [], ...more };
  const next = look(matter, world, now);
  return next.do === 'wait' ? next.matter.due - now : next.do;
};
const answered = { chat: chat({ state: 'working' }) };
const waiting = (matter: Matter, more: Partial<Matter> = {}): Matter => ({ ...matter, waits: true, due: matter.at + 2 * minute, ...more });

test('first look: nobody at any screen rings at once; a screen in use makes it wait 20 seconds or 2 minutes', () => {
  assert.ok(asksMatter.due - at <= 2 * second && asksMatter.due > at, 'an end is believed only after a moment');
  const inUse = { screens: [screen()] };
  const table: [string, unknown, unknown][] = [
    ['nobody', see(asksMatter), 'ring'],
    ['in use', see(asksMatter, inUse), 20 * second],
    ['in use, another chat', see(asksMatter, { screens: [screen({ chatId: 'x' })] }), 20 * second],
    ['in use, failed', see(failedMatter, inUse), 2 * minute],
    ['in use, goal ready', see(readyMatter, { goal: goal({ state: 'ready' }), ...inUse }), 2 * minute],
    ['in use, goal asks', see(needsMatter, { goal: goal({ state: 'needs-you' }), ...inUse }), 20 * second],
    ['hidden', see(asksMatter, { screens: [screen({ visible: false })] }), 'ring'],
    ['still reading', see(asksMatter, { screens: [screen({ touchedAt: asksMatter.due - inUseFor + second })] }), 20 * second],
    ['left without closing it', see(asksMatter, { screens: [screen({ touchedAt: asksMatter.due - inUseFor - second })] }), 'ring'],
    ['answered within the moment', see(asksMatter, answered), 'drop'],
    ['the app tried again', see(failedMatter, { chat: chat({ state: 'working' }) }), 'drop'],
    ['archived', see(failedMatter, { chat: chat({ state: 'resting', archivedAt: 1 }) }), 'drop'],
    ['deleted', see(failedMatter, { chat: null }), 'drop'],
    ['asleep since before: news ends that', see({ ...asksMatter, sleepsUntil: at * 2 }, { chat: chat({ state: 'asking', sleepsUntil: at * 2 }) }), 'ring'],
  ];
  for (const [what, got, expected] of table) assert.equal(got, expected, what);
});

test('after the wait: settled or read does not ring; seen and left does', () => {
  const before = { screens: [screen({ chatId: 'c', touchedAt: at + 2 * minute - second })] };
  const beforeUntouched = { screens: [screen({ chatId: 'c', touchedAt: at - second })] };
  const [ask, failed, ready, needs] = [asksMatter, failedMatter, readyMatter, needsMatter].map((matter) => waiting(matter)) as [Matter, Matter, Matter, Matter];
  const table: [string, unknown, unknown][] = [
    ['answered', see(ask, answered), 'drop'],
    ['before the person', see(ask, before), 20 * second],
    ['seen and left', see(ask, { screens: [screen({ chatId: 'x', touchedAt: at + minute })] }), 'ring'],
    ['put to sleep meanwhile', see(ask, { chat: chat({ state: 'asking', sleepsUntil: at + 60 * minute }) }), 'drop'],
    ['asleep as it was before the news', see({ ...ask, sleepsUntil: at + 60 * minute }, { chat: chat({ state: 'asking', sleepsUntil: at + 60 * minute }) }), 'ring'],
    ['failed and read', see({ ...failed, wasUnread: true }), 'drop'],
    ['failed and not read', see({ ...failed, wasUnread: true }, { chat: chat({ state: 'resting', unread: true }) }), 'ring'],
    ['failed before the eyes of a person', see(failed, before), 'drop'],
    ['failed before an empty chair', see(failed, beforeUntouched), 20 * second],
    ['failed, and the next turn began', see({ ...failed, wasUnread: true }, { chat: chat({ state: 'working', unread: true }) }), 'ring'],
    ['ready', see(ready, { goal: goal({ state: 'ready' }) }), 'ring'],
    ['ready, then working again', see(ready, { goal: goal({ state: 'working' }) }), 'drop'],
    ['ready, before the person', see(ready, { goal: goal({ state: 'ready' }), ...before }), 'drop'],
    ['goal answered', see(needs, { goal: goal({ state: 'working' }) }), 'drop'],
    ['goal gone', see(needs, { goal: null }), 'drop'],
  ];
  for (const [what, got, expected] of table) assert.equal(got, expected, what);
});

test('a look that comes much too late, after sleep or a restart, waits once more for the screens to report', () => {
  const late = asksMatter.due + 60 * minute;
  assert.equal(see(asksMatter, {}, late), 20 * second);
  assert.equal(see({ ...asksMatter, again: true }, {}, late), 'ring');
  assert.equal(see(asksMatter, answered, late), 'drop');
});

test('many matters within a minute become one ring that names the number', () => {
  const matters = (count: number) => Array.from({ length: count }, (_, n) => ({ ...asksMatter, chatId: `c${n}`, key: `${n}` }));
  const sizes = (count: number, rang: number[]) => {
    const { rings, later } = gather(matters(count), rang, at);
    return [rings.map((ring) => ring.length), later];
  };
  assert.deepEqual(sizes(3, []), [[1, 1, 1], null]);
  assert.deepEqual(sizes(20, []), [[20], null]);
  assert.deepEqual(sizes(2, [at - 10 * second, at - 20 * second]), [[2], null]);
  assert.deepEqual(sizes(1, [at - 50 * second, at - 20 * second, at - second]), [[], at + 10 * second]);
  assert.deepEqual(sizes(1, [at - 70 * second, at - 20 * second, at - second]), [[1], null]);
});

test('a ready goal that lands by itself, or waits its turn, does not ring that it is ready; once it is not to land any more it does', () => {
  const world = (more: Partial<GoalLine>): World => ({ chat: chat({ state: 'resting' }), goal: goal({ state: 'ready', ...more }), screens: [] });
  const next = look(readyMatter, world({ landsAt: at + minute }), readyMatter.due);
  assert.ok(next.do === 'wait' && next.matter.due > at + minute);
  assert.equal(look(readyMatter, world({ waitsToLand: 1 }), readyMatter.due).do, 'wait');
  assert.equal(look(next.matter, world({ state: 'done' }), next.matter.due).do, 'drop');
  assert.equal(look(next.matter, world({}), next.matter.due).do, 'ring');
});
