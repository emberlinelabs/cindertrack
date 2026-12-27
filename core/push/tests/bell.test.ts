import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, test, type TestContext } from 'node:test';
import type { GoalLine } from '../../../protocol/goals.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import { portsOf } from '../../live/from-store.ts';
import type { Ports } from '../../live/ports.ts';
import { openStore } from '../../store/open.ts';
import type { Screen } from '../../ws.ts';
import { createBell } from '../bell.ts';
import type { Ring } from '../words.ts';

const start = new Date('2026-05-04T10:00:00').getTime();
const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((clean) => clean()));

function setUp(t: TestContext, change: (ports: Ports) => Ports = (ports) => ports) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: start });
  const folder = mkdtempSync(path.join(tmpdir(), 'cindertrack-bell-'));
  const store = openStore(path.join(folder, 'store.db'));
  const goals = new Map<string, GoalLine>();
  const ports = change(portsOf(store, { act: async () => {}, goalLines: (ids) => [...goals.values()].filter((goal) => !ids || ids.includes(goal.id)) }));
  store.projects.add({ id: 'p', name: 'P', path: folder, missing: false });
  const rung: (Ring & { urgent: boolean; stands: () => boolean })[] = [];
  const screens: Screen[] = [];
  const open = () => {
    const sender = { send: async (ring: Ring, { urgent, stands = () => true }: { urgent: boolean; stands?: () => boolean }) => (rung.push({ ...ring, urgent, stands }), []) };
    return createBell({ ports, screens: () => screens, sender });
  };
  let bell = open();
  cleanups.push(() => {
    bell.close();
    store.close();
    rmSync(folder, { recursive: true, force: true });
  });
  let seq = 0;
  return {
    store,
    rung,
    screens,
    goals,
    get bell() {
      return bell;
    },
    restart(away = () => {}) {
      bell.close();
      away();
      bell = open();
    },
    add: (id: string, more = {}) =>
      store.chats.add({ id, projectId: 'p', title: `Chat ${id}`, adapter: 'scripted', folder, options: { model: null, effort: null, permission: 'ask', fast: false }, createdAt: 1, ...more }),
    tell(chatId: string, ...events: AgentEvent[]) {
      store.foldEvents(chatId, 0, events.map((event) => ({ seq: ++seq, at: Date.now(), event })));
    },
    /** In small steps: within one tick the mocked clock already shows its end. */
    pass(seconds: number) {
      for (let n = 0; n < seconds * 2; n++) t.mock.timers.tick(500);
    },
    at: (chatId: string | null, touchedAt = Date.now()): Screen => ({ deviceId: 'd', visible: true, chatId, touchedAt }),
    texts: () => rung.map(({ title, body }) => `${title}: ${body}`),
  };
}
const began: AgentEvent = { type: 'turn-began', turnId: 't' };
const over = (how: 'done' | 'stopped' | 'failed', code?: string): AgentEvent => ({ type: 'turn-over', turnId: 't', how, ...(code && { error: { code, text: 'x' } }) });
const ask = (askId: string): AgentEvent => ({ type: 'ask', askId, ask: { kind: 'permission', act: { kind: 'run', command: 'rm secret' }, fields: [], choices: [] } });
const answered = (askId: string): AgentEvent => ({ type: 'ask-over', askId, answer: { kind: 'choice', choiceId: 'yes' } });

test('it rings for a question, a failure and a limit, not for the end of a turn or one the person stopped', (t) => {
  const { add, tell, pass, rung, texts } = setUp(t);
  for (const id of ['asks', 'fails', 'limit', 'done', 'stopped']) add(id);
  tell('asks', began, ask('1'));
  pass(2);
  assert.deepEqual(texts(), ['Chat asks: Wants to run a command']);
  assert.deepEqual([rung[0]!.chatId, rung[0]!.urgent, rung[0]!.badge], ['asks', true, 1]);
  tell('fails', began, over('failed', 'busy'));
  tell('done', began, over('done'));
  tell('stopped', began, over('stopped'));
  tell('limit', began, { type: 'limits', limits: [{ id: 'week', share: 1, resetsAt: start + 5 * 60 * 60_000, blocked: true }] }, over('failed', 'limit'));
  pass(300);
  assert.deepEqual(texts().slice(1).sort(), ['Chat fails: Stopped with an error', 'Chat limit: Stopped at the usage limit, which ends 03:00 PM']);
  assert.equal(rung[1]!.urgent, false);
});

test('not while a visible window looks at that chat, nor when it is answered within 20 seconds; else late', (t) => {
  const { add, tell, pass, rung, screens, at } = setUp(t);
  add('c');
  screens.push(at('c'));
  tell('c', began, ask('1'));
  pass(60);
  assert.equal(rung.length, 0);
  tell('c', answered('1'), ask('2'));
  screens[0] = at(null);
  pass(10);
  tell('c', answered('2'));
  pass(60);
  assert.equal(rung.length, 0);
  tell('c', ask('3'));
  pass(20);
  assert.equal(rung.length, 0);
  pass(2);
  assert.equal(rung.length, 1);
  assert.equal(rung[0]!.stands(), true);
  tell('c', answered('3'));
  assert.equal(rung[0]!.stands(), false);
});

test('a second ring for the same matter takes the place of the first; the same question told again does not ring again', (t) => {
  const { add, tell, pass, rung } = setUp(t);
  add('c');
  tell('c', began, ask('1'));
  pass(2);
  tell('c', { type: 'used', input: 1, cacheRead: 0, cacheWritten: 0, output: 1 }, ask('1'));
  pass(60);
  assert.equal(rung.length, 1);
  tell('c', answered('1'), ask('2'));
  pass(2);
  assert.equal(rung.length, 2);
  assert.equal(rung[0]!.tag, rung[1]!.tag);
});

test('a restart: what waited still rings, what rang does not, and what was asked meanwhile does', (t) => {
  const { add, tell, pass, rung, screens, at, restart, texts } = setUp(t);
  for (const id of ['rang', 'waits', 'meanwhile']) add(id);
  tell('rang', began, ask('1'));
  pass(2);
  screens.push(at(null));
  tell('waits', began, ask('2'));
  pass(5);
  screens.pop();
  restart(() => pass(3600));
  tell('rang', { type: 'used', input: 1, cacheRead: 0, cacheWritten: 0, output: 1 }, ask('1'));
  tell('meanwhile', began, ask('3'));
  pass(30);
  assert.deepEqual(texts().sort(), ['Chat meanwhile: Wants to run a command', 'Chat rang: Wants to run a command', 'Chat waits: Wants to run a command']);
  assert.equal(rung.length, 3);
});

test('twenty chats that ask at once are one ring with the number', (t) => {
  const { add, tell, pass, texts, rung } = setUp(t);
  for (let n = 0; n < 20; n++) {
    add(`c${n}`);
    tell(`c${n}`, began, ask(`${n}`));
  }
  pass(3);
  assert.deepEqual(texts(), ['CinderTrack: 20 chats have news']);
  assert.deepEqual([rung[0]!.badge, rung[0]!.chatId], [20, null]);
});

test('the text can be hidden, and is in the language of the person; the name is the one of now', (t) => {
  const { add, tell, pass, texts, rung, store } = setUp(t);
  add('c');
  store.settings.set('all', 'push-manner', { language: 'vi-VN' });
  tell('c', began, ask('1'));
  store.chats.change('c', { title: 'New name\u202e\n' });
  pass(2);
  store.settings.set('all', 'push-manner', { language: 'vi-VN', hidden: true });
  tell('c', answered('1'), ask('2'));
  pass(2);
  assert.deepEqual(texts(), ['New name: Xin chạy một lệnh', 'CinderTrack: Có việc đang chờ']);
  assert.ok(!JSON.stringify(rung[1]).includes('New name'));
});

test('"ring when done" holds for the next end only, also over a restart; a stopped turn ends it', (t) => {
  const world = setUp(t);
  const { add, tell, pass, texts } = world;
  add('c');
  world.bell.ringWhenDone('c', 'once');
  world.restart();
  assert.deepEqual(world.bell.whenDone(), ['c']);
  tell('c', began, over('done'));
  tell('c', { type: 'turn-began', turnId: 't2' });
  pass(3);
  assert.deepEqual(texts(), [], 'a queued message began the next turn at once');
  tell('c', { type: 'turn-over', turnId: 't2', how: 'done' });
  pass(3);
  tell('c', { type: 'turn-began', turnId: 't3' }, { type: 'turn-over', turnId: 't3', how: 'done' });
  pass(3);
  assert.deepEqual(texts(), ['Chat c: Is done']);
  world.bell.ringWhenDone('c', 'once');
  tell('c', { type: 'turn-began', turnId: 't4' }, { type: 'turn-over', turnId: 't4', how: 'stopped' });
  assert.deepEqual(world.bell.whenDone(), []);
});

test('"ring each time" stays on, also over a restart and a stopped turn, and is silent for a chat somebody looks at or that asks', (t) => {
  const world = setUp(t);
  const { add, tell, pass, texts, screens, at } = world;
  add('c');
  world.bell.ringWhenDone('c', 'once');
  world.bell.ringWhenDone('c', 'always');
  const turn = (turnId: string, how: 'done' | 'stopped') => {
    tell('c', { type: 'turn-began', turnId }, { type: 'turn-over', turnId, how });
    pass(3);
  };
  turn('t1', 'done');
  turn('t2', 'stopped');
  world.restart();
  assert.deepEqual([world.bell.whenDone(), world.bell.alwaysDone()], [['c'], ['c']]);
  turn('t3', 'done');
  assert.deepEqual(texts(), ['Chat c: Is done', 'Chat c: Is done']);
  screens.push(at('c'));
  turn('t4', 'done');
  screens[0] = at('c');
  pass(150);
  assert.equal(texts().length, 2, 'somebody sat before it');
  screens.pop();
  tell('c', { type: 'turn-began', turnId: 't5' }, ask('1'));
  pass(3);
  assert.deepEqual(texts().slice(2), ['Chat c: Wants to run a command']);
  world.bell.ringWhenDone('c', null);
  assert.deepEqual(world.bell.whenDone(), []);
});

test('a chat whose goal is ready in the same moment rings once', (t) => {
  const { add, tell, goals, store, pass, texts, bell } = setUp(t);
  add('c');
  bell.ringWhenDone('c', 'always');
  const goal = { id: 'g', leadChatId: 'c', title: 'A faster list', state: 'ready', changedAt: start } as GoalLine;
  goals.set('g', goal);
  tell('c', began, over('done'));
  store.goals.add({ ...goal, projectId: 'p', round: 1, question: null, wish: '', land: {}, folder: '', createdAt: 1 } as never);
  pass(3);
  assert.deepEqual(texts(), ['A faster list: Ready for you to look at']);
});

test('a goal rings with its own name when it is ready', (t) => {
  const { add, goals, store, pass, rung, texts } = setUp(t);
  add('c');
  const goal = { id: 'g', leadChatId: 'c', title: 'A faster list', state: 'ready', changedAt: start } as GoalLine;
  goals.set('g', goal);
  store.goals.add({ ...goal, projectId: 'p', round: 1, question: null, wish: '', land: {}, folder: '', createdAt: 1 } as never);
  pass(2);
  assert.deepEqual(texts(), ['A faster list: Ready for you to look at']);
  assert.deepEqual([rung[0]!.goalId, rung[0]!.chatId], ['g', 'c']);
});

test('when it cannot look any more, it rings rather than not', (t) => {
  let broken = false;
  const { add, tell, pass, texts } = setUp(t, (ports) => ({
    ...ports,
    lists: (which) => {
      if (broken) throw new Error('database is locked');
      return ports.lists(which);
    },
  }));
  const said = t.mock.method(console, 'error', () => {});
  add('c');
  tell('c', began, ask('1'));
  broken = true;
  pass(2);
  assert.deepEqual(texts(), ['CinderTrack: Something waits for you']);
  assert.ok(said.mock.callCount() > 0);
});

test('what rings is chosen for all chats, and a wish for one of them stands above it', (t) => {
  const w = setUp(t);
  w.add('a');
  w.add('b');
  w.store.settings.set('all', 'rings-for', { asks: true, ready: true, failed: false, done: true });
  w.tell('a', began, over('failed'));
  w.pass(5);
  assert.deepEqual(w.texts(), []);
  w.tell('a', { type: 'turn-began', turnId: 't2' }, { type: 'turn-over', turnId: 't2', how: 'done' });
  w.pass(5);
  assert.equal(w.rung.length, 1);
  w.store.settings.set('all', 'rings-for', { asks: false, ready: true, failed: false, done: false });
  w.bell.ringWhenDone('b', 'once');
  w.tell('b', began, ask('x'));
  w.pass(5);
  assert.equal(w.rung.length, 1);
  w.tell('b', answered('x'), over('done'));
  w.pass(5);
  assert.equal(w.rung.length, 2);
});

test('a muted chat rings for nothing, nor does its helper, and it is not counted on the app; its line stays unread', (t) => {
  const { add, tell, pass, rung, store, bell } = setUp(t);
  add('c');
  add('d');
  add('helper', { parentChatId: 'c' });
  store.settings.set('c', 'muted', true);
  tell('c', began, ask('1'));
  tell('d', { type: 'turn-began', turnId: 'u' }, ask('2'));
  pass(2);
  assert.deepEqual(rung.map(({ chatId }) => chatId), ['d']);
  assert.equal(bell.badge(), 1);
  assert.equal(store.chats.lines(['c'])[0]!.state, 'asking');
  assert.equal(store.chats.lines(['c'])[0]!.muted, true);
});

test('a ring brings the question along, also one that waits longest; never where rings hide their words, and nothing with other news', (t) => {
  const { add, tell, pass, rung, store } = setUp(t);
  add('c');
  add('d');
  tell('c', began, ask('1'));
  pass(2);
  assert.equal(rung[0]!.about?.kind === 'ask' && rung[0]!.about.body.askId, '1');
  store.settings.set('all', 'push-manner', { hidden: true });
  tell('d', { type: 'turn-began', turnId: 'u' }, ask('2'));
  pass(2);
  assert.equal(rung.at(-1)!.chatId, 'd');
  assert.equal('about' in rung.at(-1)!, false);
  assert.doesNotMatch(JSON.stringify(rung.at(-1)), /rm secret/);
});
