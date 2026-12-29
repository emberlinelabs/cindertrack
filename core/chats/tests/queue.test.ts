import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import type { AgentEvent } from '../../../protocol/events.ts';
import { replyTo, withReply } from '../../../protocol/reply.ts';
import { addChat, began, freshStore, over, rows, tell } from '../../store/tests/help.ts';
import { changeHeldFor, queueOn } from '../queue.ts';

const minute = 60_000;
const hour = 60 * minute;
const message = (id: string, text = id) => ({ id, text, files: [] });
const person = (id: string): AgentEvent => ({ type: 'words', itemId: id, who: 'person', full: id });

/** A chat `c` with a runner; what its agent tells is folded and heard as the core does it. */
function world(t: TestContext) {
  const store = freshStore(t);
  // Off for a new person.
  store.settings.set('all', 'go-on-after-limit', true);
  const clock = { now: 1_000_000 };
  const queue = queueOn({ store, now: () => clock.now, language: () => 'en' });
  const hear = (...events: AgentEvent[]) =>
    store.inOne(() => {
      tell(store, ...events);
      for (const event of events) queue.heard('c', event, clock.now);
    });
  /** What the runner is told now, by id and kind. */
  const told = () => {
    queue.advance('c');
    return store.outbox.toTell('c').map(({ id, command }) => (command.type === 'send' ? id : command.type === 'steer' ? `+${id}` : command.type));
  };
  const carried = (id: string, code?: string) =>
    queue.carried('c', store.outbox.toTell('c').find((one) => one.id === id || one.command.type === id)!.key, code ? { code, text: `It is ${code}` } : null);
  const line = () => store.chats.lines()[0]!;
  /** Those a person can still change. */
  const waiting = () => line().queue.map(({ id }) => id).filter((id) => !store.outbox.isAway('c', id));
  const chat = () => store.chats.get('c')!;
  const said = () => rows(store).flatMap((row) => (row.kind === 'said' ? row.body.text : []));
  return { store, clock, queue, hear, told, carried, line, waiting, chat, said };
}

test('messages go one after the other, each once its turn has come, and one id only once', (t) => {
  const { queue, told, carried, hear, waiting } = world(t);
  for (const id of ['a', 'b', 'a']) queue.send('c', message(id));
  assert.deepEqual(told(), ['a']);
  carried('a');
  assert.deepEqual([told(), waiting()], [[], ['b']], 'b waits for the turn of a');
  hear(began('t1'), person('a'));
  queue.send('c', message('a'));
  assert.deepEqual(told(), []);
  hear(over('t1'));
  assert.deepEqual([told(), waiting()], [['b'], []]);
});

test('a chat is beginning from when its agent is given a message until its turn begins; a message that only waits begins nothing', (t) => {
  const { queue, clock, told, carried, hear, line, chat } = world(t);
  const is = () => line().isBeginning;
  const { changedAt } = chat();
  queue.send('c', message('a'));
  assert.equal(is(), undefined, 'nobody has given it yet: credits or a landing may keep it');
  told();
  assert.equal(is(), true);
  carried('a');
  assert.equal(is(), true, 'the agent has it and says nothing yet');
  assert.equal(chat().changedAt, changedAt, 'what is told of the last turn hangs on this');
  hear(began('t1'));
  assert.equal(is(), undefined);
  queue.steer('c', message('b'), true);
  told();
  assert.equal(is(), undefined, 'into the turn that runs');
  hear(person('a'), person('b'), over('t1'));
  assert.equal(is(), undefined);
  queue.send('c', { ...message('d'), later: { at: clock.now + hour } });
  told();
  assert.equal(is(), undefined);
  clock.now += hour;
  queue.ripen();
  told();
  assert.equal(is(), true);
  queue.stop('c');
  carried('d', 'stopped');
  carried('stop');
  assert.equal(is(), undefined, 'it is back');
});

test('Stop holds the queue and says so; the next message or "go on" frees it, in the order it stood', (t) => {
  const { queue, told, carried, hear, line, waiting } = world(t);
  queue.send('c', message('a'));
  told();
  carried('a');
  hear(began('t1'), person('a'));
  queue.send('c', message('b'));
  queue.stop('c');
  assert.deepEqual([told(), line().queueHeld], [['stop'], true]);
  carried('stop');
  hear({ type: 'turn-over', turnId: 't1', how: 'stopped' });
  assert.deepEqual([told(), waiting()], [[], ['b']]);
  queue.goOn('c');
  assert.deepEqual([told(), line().queueHeld], [['b'], false]);

  queue.stop('c');
  carried('b', 'stopped');
  carried('stop');
  assert.deepEqual([told(), waiting()], [[], ['b']], 'not yet given to the agent: it is back');
  queue.send('c', message('d'));
  assert.deepEqual([told(), waiting()], [['b'], ['d']]);
});

test('Stop without a runner only takes back what was on its way', (t) => {
  const { store, queue, told, waiting } = world(t);
  store.endRun('c');
  queue.send('c', message('a'));
  assert.deepEqual(told(), ['a']);
  queue.stop('c');
  assert.deepEqual([told(), waiting()], [[], ['a']]);
});

test('what was given to a turn and not read when it is stopped goes to the front', (t) => {
  const { queue, told, carried, hear, waiting } = world(t);
  hear(began('t1'));
  queue.send('c', message('later'));
  queue.steer('c', message('s1'), true);
  queue.steer('c', message('s2'), true);
  assert.deepEqual(told(), ['+s1', '+s2']);
  carried('s1');
  queue.stop('c');
  hear({ type: 'turn-over', turnId: 't1', how: 'stopped' });
  assert.deepEqual(waiting(), ['s1', 'later']);
  carried('s2');
  assert.deepEqual(waiting(), ['s2', 's1', 'later'], 'the word about it came only after the end of the turn');
});

test('stopped after the agent has a message and before its turn begins: it comes back, whichever answer comes first', (t) => {
  for (const order of [['a', 'stop'], ['stop', 'a']]) {
    const { queue, told, carried, waiting, line } = world(t);
    queue.send('c', message('a'));
    told();
    queue.stop('c');
    told();
    carried(order[0]!);
    assert.deepEqual(waiting(), [], 'the other word is still to come');
    carried(order[1]!);
    assert.deepEqual([waiting(), line().queueHeld], [['a'], true], String(order));
  }
});

test('a message written after Stop is not held by the end of the turn that Stop brought about', (t) => {
  const { queue, told, carried, hear } = world(t);
  hear(began('t1'));
  queue.stop('c');
  queue.send('c', message('a'));
  hear({ type: 'turn-over', turnId: 't1', how: 'stopped' });
  carried('stop');
  assert.deepEqual(told(), ['a']);
});

test('to steer: into the turn that runs, also from the queue; without a turn or an agent that can, it is the next message', (t) => {
  const { queue, told, carried, hear, waiting } = world(t);
  hear(began('t1'));
  for (const id of ['a', 'b']) queue.send('c', message(id));
  queue.steer('c', message('b'), true);
  queue.steer('c', message('b'), true);
  assert.deepEqual([told(), waiting()], [['+b'], ['a']]);
  carried('b', 'no-turn');
  assert.deepEqual(waiting(), ['b', 'a'], 'the turn was over: it goes as the next one');
  queue.steer('c', message('a'), false);
  assert.deepEqual([told(), waiting()], [[], ['a', 'b']]);
  hear(over('t1'));
  queue.steer('c', message('x'), true);
  assert.deepEqual([told(), waiting()], [['a'], ['b', 'x']]);
});

test('what went into the turn is told apart from what waits for its end, and is read at once on a word of its own', (t) => {
  const { queue, told, carried, hear, line } = world(t);
  hear(began('t1'));
  queue.send('c', message('after'));
  assert.equal(line().given, undefined);
  queue.steer('c', message('a'), true);
  assert.deepEqual([told(), line().given], [['+a'], ['a']]);
  carried('a');
  queue.steer('c', message('a'), true, true);
  queue.steer('c', message('b'), true, true);
  assert.deepEqual([told(), line().given], [['now', '+b', 'now'], ['a', 'b']], 'each after the message it is about');
  hear(person('a'), person('b'));
  assert.equal(line().given, undefined, 'they were read');
  assert.deepEqual(line().queue.map(({ id }) => id), ['after']);
  hear(over('t1'));
  queue.steer('c', message('c'), true, true);
  assert.equal(told().filter((one) => one === 'now').length, 2, 'without a turn nothing has to make way');
});

test('messages can be moved, changed and taken back until they are on their way', async (t) => {
  const { queue, told, waiting, line } = world(t);
  for (const id of ['a', 'b', 'c']) queue.send('c', message(id));
  assert.deepEqual(told(), ['a']);
  queue.move('c', 'c', 0);
  queue.change('c', 'b', 'B');
  assert.deepEqual(line().queue.map(({ text }) => text), ['a', 'c', 'B'], 'a is on its way, and still to be seen');
  await queue.takeBack('c', 'c');
  await queue.takeBack('c', 'c');
  assert.deepEqual(waiting(), ['b'], 'who asks twice hears yes twice');
  assert.throws(() => queue.move('c', 'a', 0), { code: 'not-waiting' });
  assert.throws(() => queue.change('c', 'a', 'x'), { code: 'not-waiting' });
  await assert.rejects(queue.takeBack('c', 'nobody'), { code: 'not-waiting' });
  queue.send('c', message('c', 'changed'));
  assert.deepEqual(line().queue.map(({ text }) => text), ['a', 'B', 'changed'], 'the same id may be written anew');
});

test('a message the agent was given is taken back if it has not read it', async (t) => {
  const { store, queue, told, carried, hear, waiting } = world(t);
  hear(began('t1'));
  for (const id of ['s1', 's2', 's3']) queue.steer('c', message(id), true);
  told();
  for (const id of ['s1', 's2', 's3']) carried(id);
  const first = queue.takeBack('c', 's1');
  carried('take-back');
  await first;
  const second = queue.takeBack('c', 's2');
  hear(person('s2'));
  carried('take-back', 'too-late');
  await assert.rejects(second, { code: 'not-waiting' });
  const third = queue.takeBack('c', 's3');
  store.runGone('c', 5);
  carried('take-back', 'gone');
  await third;
  store.outbox.giveBack('c');
  assert.deepEqual([told(), waiting()], [[], []]);
});

test('a turn that failed holds the queue, and one that ended well does not', (t) => {
  const { queue, told, hear, line } = world(t);
  hear(began('t1'));
  queue.send('c', message('a'));
  hear({ type: 'turn-over', turnId: 't1', how: 'failed', error: { code: 'x', text: 'X' } });
  assert.deepEqual([told(), line().queueHeld], [[], true]);
  queue.goOn('c');
  assert.deepEqual(told(), ['a']);
});

test('a message an agent refuses is tried once more with a new runner, then it waits with the reason', (t) => {
  const { queue, told, carried, chat, said, waiting, line } = world(t);
  queue.send('c', message('a'));
  told();
  carried('a', 'agent-gone');
  assert.deepEqual([chat().runStale, line().queueHeld, told()], [true, false, ['a']]);
  carried('a', 'agent-gone');
  assert.deepEqual([waiting(), line().queueHeld, said().length], [['a'], true, 1]);
  assert.match(said()[0]!, /It is agent-gone/);
});

test('nobody knows if it was read: it waits, and is not sent by itself', (t) => {
  const { queue, told, carried, waiting, line } = world(t);
  queue.send('c', message('a'));
  told();
  carried('a', 'unknown');
  assert.deepEqual([told(), waiting(), line().queueHeld], [[], ['a'], true]);
});

test('to pause: the act that runs ends first, then the chat is stopped and holds its queue', (t) => {
  const { queue, told, hear } = world(t);
  const act = (itemId: string, state: 'running' | 'ok', parent?: string): AgentEvent => ({ type: 'act', itemId, act: { kind: 'run', command: 'x' }, state, parent });
  hear(began('t1'), act('a1', 'running'), act('h1', 'running', 'a1'));
  queue.send('c', message('a'));
  queue.pause('c');
  queue.pause('c');
  assert.deepEqual(told(), []);
  hear(act('a1', 'ok'));
  assert.deepEqual(told(), ['stop']);

  const second = world(t);
  second.hear(began('t1'), act('a1', 'running'));
  second.queue.pause('c');
  second.hear(over('t1'), began('t2'));
  assert.deepEqual(second.told(), [], 'it was about the turn that is over');
});

test('stopped by a limit: it goes on a minute after the reset, three times in a row at most', (t) => {
  const { store, queue, told, carried, hear, clock, chat, said, waiting } = world(t);
  const reach = (n: number, resetsAt: number) => {
    hear(began(`t${n}`));
    hear({ type: 'limits', limits: [{ id: 'five_hour', share: 1, resetsAt, blocked: true }] });
    hear({ type: 'turn-over', turnId: `t${n}`, how: 'failed', error: { code: 'limit', text: 'Limit' } });
  };
  for (const n of [1, 2, 3]) {
    const resetsAt = clock.now + hour;
    reach(n, resetsAt);
    assert.deepEqual([store.chats.nextAlarm(), told()], [resetsAt + minute, []]);
    clock.now = resetsAt + minute;
    queue.wake(chat());
    const [id] = told();
    carried(id!);
    assert.deepEqual([chat().goesOnAt, chat().goesOnTries], [null, n]);
  }
  assert.equal(said().length, 3);
  reach(4, clock.now + hour);
  assert.equal(chat().goesOnAt, null, 'enough');

  queue.send('c', message('a'));
  reach(5, clock.now + hour);
  assert.notEqual(chat().goesOnAt, null, 'the person went on: it counts anew');
  queue.send('c', message('b'));
  assert.equal(chat().goesOnAt, null, 'and they went on again');
  assert.deepEqual(waiting().filter((id) => id === 'a' || id === 'b'), ['a', 'b']);
});

test('after a limit the queue goes on by itself; without one the agent is told to', (t) => {
  const { store, queue, told, hear, clock, chat } = world(t);
  const reach = (n: number) => {
    hear(began(`t${n}`), { type: 'limits', limits: [{ id: 'week', share: 1, resetsAt: clock.now + hour, blocked: true }] });
    hear({ type: 'turn-over', turnId: `t${n}`, how: 'failed', error: { code: 'other', text: 'x' } });
    queue.wake({ ...chat(), goesOnAt: clock.now });
  };
  queue.send('c', message('a'));
  told();
  store.outbox.mark('c', 'a', 'gone');
  queue.send('c', message('b'));
  reach(1);
  assert.deepEqual(told(), ['b']);
  store.outbox.mark('c', 'b', 'gone');
  reach(2);
  assert.match(JSON.stringify(store.outbox.toTell('c').concat(told().length ? store.outbox.toTell('c') : [])), /Go on where you were/);
});

test('a used up share of the credits is no limit of the plan: nothing is said of when it goes on', (t) => {
  const { hear, chat, said } = world(t);
  hear(began('t1'), { type: 'limits', limits: [{ id: 'week', share: 1, resetsAt: 1_000_000 + hour, blocked: true }] });
  hear({ type: 'turn-over', turnId: 't1', how: 'failed', error: { code: 'budget_exhausted', text: 'x' } });
  assert.deepEqual([chat().goesOnAt, said()], [null, []]);
});

test('it does not go on: a reset more than a day away, an unknown one, or the switch off', (t) => {
  const { store, hear, clock, chat } = world(t);
  const reach = (n: number, resetsAt: number | null) => {
    hear(began(`t${n}`), { type: 'limits', limits: [{ id: 'week', share: 1, resetsAt, blocked: true }] });
    hear({ type: 'turn-over', turnId: `t${n}`, how: 'failed', error: { code: 'limit', text: 'x' } });
    return chat().goesOnAt;
  };
  assert.equal(reach(1, clock.now + 24 * hour + 1), null);
  assert.equal(reach(2, null), null);
  store.settings.set('all', 'go-on-after-limit', false);
  assert.equal(reach(3, clock.now + hour), null);
  store.settings.set('all', 'go-on-after-limit', null);
  assert.equal(reach(4, clock.now + hour), null, 'nobody has switched it on');
});

test('with the switch off the person lets this one go on after its limit, this once, however far that is, and can call it off', (t) => {
  const { store, queue, told, carried, hear, line, clock, chat, said } = world(t);
  store.settings.set('all', 'go-on-after-limit', null);
  const reach = (n: number, resetsAt: number) => {
    hear(began(`t${n}`), { type: 'limits', limits: [{ id: 'five_hour', share: 1, resetsAt: resetsAt - hour, blocked: true }, { id: 'week', share: 1, resetsAt, blocked: true }] });
    hear({ type: 'turn-over', turnId: `t${n}`, how: 'failed', error: { code: 'limit', text: 'x' } });
  };
  const resetsAt = clock.now + 30 * hour;
  reach(1, resetsAt);
  assert.equal(line().goesOnAt, undefined);
  // Pressed Stop before: this word is the later one.
  queue.stop('c');
  for (const _ of ['once', 'twice']) queue.goOnAfterLimit('c', true);
  assert.deepEqual([line().goesOnAt, store.chats.nextAlarm(), told(), said()], [resetsAt + minute, resetsAt + minute, [], []]);
  for (const _ of ['once', 'twice']) queue.goOnAfterLimit('c', false);
  assert.deepEqual([line().goesOnAt, store.chats.nextAlarm(), line().queueHeld], [undefined, null, true]);

  queue.goOnAfterLimit('c', true);
  clock.now = resetsAt + minute;
  queue.wake(chat());
  const [id] = told();
  carried(id!);
  reach(2, clock.now + hour);
  assert.equal(chat().goesOnAt, null, 'it was for that limit');
});

test('to go on after a limit is a word for a chat that one holds: late, or where nobody knows until when, it changes nothing', (t) => {
  const { store, queue, hear, clock, chat } = world(t);
  store.settings.set('all', 'go-on-after-limit', null);
  const asked = () => { queue.goOnAfterLimit('c', true); return chat().goesOnAt; };
  const isOver = (turnId: string) => hear({ type: 'turn-over', turnId, how: 'failed', error: { code: 'limit', text: 'x' } });
  assert.equal(asked(), null, 'no limit');
  hear(began('t1'), { type: 'limits', limits: [{ id: 'week', share: 1, resetsAt: null, blocked: true }] });
  isOver('t1');
  assert.equal(asked(), null, 'nobody knows');
  hear(began('t2'), { type: 'limits', limits: [{ id: 'week', share: 1, resetsAt: clock.now + 48 * hour, blocked: true }] });
  assert.equal(asked(), null, 'it works');
  isOver('t2');
  queue.goOn('c');
  assert.equal(asked(), null, 'somebody has let it go on meanwhile');
  hear(began('t3'));
  isOver('t3');
  addChat(store, 'parent');
  store.helpers.add({ id: 'c', parentChatId: 'parent', goalId: null, name: 'h', role: null, ownFolder: false, task: 'x', asked: 'x', askedIn: null, run: 1, state: 'running', askedAt: 1 });
  assert.equal(asked(), null, 'a subagent goes on when its parent says so');
});

test('pressed in the moment the limit ends, it goes on at once', (t) => {
  const { store, queue, told, hear, clock, chat } = world(t);
  store.settings.set('all', 'go-on-after-limit', null);
  hear(began('t1'), { type: 'limits', limits: [{ id: 'week', share: 1, resetsAt: clock.now + hour, blocked: true }] });
  hear({ type: 'turn-over', turnId: 't1', how: 'failed', error: { code: 'limit', text: 'x' } });
  clock.now += hour + 2 * minute;
  queue.goOnAfterLimit('c', true);
  assert.ok(store.chats.nextAlarm()! <= clock.now);
  queue.wake(chat());
  assert.equal(told().length, 1);
});

test('whoever went on meanwhile in the terminal of the agent is not told to go on again, and what waited for the limit goes behind that', (t) => {
  const { queue, told, carried, hear, clock, chat, waiting } = world(t);
  /** With a message that was written while the turn still ran. */
  const stopped = (n: number, ...read: AgentEvent[]) => {
    hear(began(`t${n}`), ...read, { type: 'limits', limits: [{ id: 'week', share: 1, resetsAt: clock.now + hour, blocked: true }] });
    queue.send('c', message(`m${n}`));
    hear({ type: 'turn-over', turnId: `t${n}`, how: 'failed', error: { code: 'limit', text: 'x' } });
    assert.notEqual(chat().goesOnAt, null);
    assert.deepEqual(told(), []);
  };
  stopped(1);
  hear(began('typed'), over('typed'));
  assert.deepEqual([chat().goesOnAt, told()], [null, ['m1']], 'it went well');
  carried('m1');
  stopped(2, person('m1'));
  hear(began('typed again'));
  clock.now += 2 * hour;
  queue.wake(chat());
  assert.deepEqual([chat().goesOnAt, told(), waiting()], [null, [], ['m2']], 'it is at work');
  hear(over('typed again'));
  assert.deepEqual([told(), waiting()], [['m2'], []]);
});

test('a sleeping chat wakes at its time as news, and sooner for a question, a failure or a message', (t) => {
  const { store, queue, hear, chat, clock } = world(t);
  const sleep = () => store.chats.change('c', { sleepsUntil: 2_000_000, unread: false });
  sleep();
  clock.now = 2_000_000;
  queue.wake(chat());
  assert.deepEqual([chat().sleepsUntil, chat().unread], [null, true]);
  sleep();
  hear(began('t1'), over('t1'));
  assert.equal(chat().sleepsUntil, 2_000_000, 'work that ends well can wait');
  hear(began('t2'), { type: 'ask', askId: 'q', ask: { kind: 'plan', text: 'So?' } });
  assert.equal(chat().sleepsUntil, null);
  sleep();
  hear({ type: 'turn-over', turnId: 't2', how: 'failed', error: { code: 'x', text: 'x' } });
  assert.equal(chat().sleepsUntil, null);
  sleep();
  store.chats.change('c', { archivedAt: 5 });
  queue.send('c', message('a'));
  assert.deepEqual([chat().sleepsUntil, chat().archivedAt], [null, null]);
});

test('a change the runner does not take holds from the next message on', (t) => {
  const { store, told, carried, chat, said } = world(t);
  store.outbox.command('c', { type: 'change', options: { effort: 'high' } }, 1);
  assert.deepEqual(told(), ['change']);
  carried('change', 'change-refused');
  assert.deepEqual([chat().runStale, told(), said().length], [true, [], 1]);
});

test('one for later lets the others by, goes at its time also while the queue is held, and is told without it', (t) => {
  const { store, clock, queue, told, carried, hear, waiting, line } = world(t);
  const at = clock.now + hour;
  queue.send('c', { ...message('late'), later: { at, plan: true } });
  queue.send('c', message('a'));
  assert.equal(store.outbox.nextLater(), at);
  assert.deepEqual([told(), waiting()], [['a'], ['late']]);
  carried('a');
  hear(began('t1'), person('a'));
  queue.stop('c');
  queue.ripen();
  assert.deepEqual(told(), ['stop'], 'its time has not come');
  carried('stop');
  hear({ type: 'turn-over', turnId: 't1', how: 'stopped' });
  queue.send('c', { ...message('later still'), later: { at: at + hour } });
  assert.equal(line().queueHeld, true, 'one for later frees nothing');
  store.chats.change('c', { sleepsUntil: at + 9 * hour });

  clock.now = at;
  queue.ripen();
  assert.equal(store.chats.get('c')!.sleepsUntil, null);
  assert.equal(store.outbox.nextLater(), at + hour);
  assert.deepEqual(told(), ['late']);
  const [telling] = store.outbox.toTell('c');
  assert.ok(telling!.command.type === 'send');
  assert.deepEqual(telling!.command.message, message('late'));
});

test('the time of a waiting message is set, changed and taken away; one in the past is none', (t) => {
  const { store, clock, queue, told, line } = world(t);
  store.outbox.hold('c', true);
  store.outbox.add('c', message('a'), 1);
  queue.later('c', 'a', { at: clock.now + hour });
  assert.deepEqual(line().queue[0]!.later, { at: clock.now + hour });
  store.outbox.hold('c', false);
  assert.deepEqual(told(), []);
  queue.later('c', 'a', { at: clock.now - 1 });
  assert.deepEqual([line().queue[0]!.later, store.outbox.nextLater()], [undefined, null]);
  assert.deepEqual(told(), ['a']);
  assert.throws(() => queue.later('c', 'a', null), { code: 'not-waiting' });
});

test('waiting messages are joined into the one before and split again; commands are not joined', (t) => {
  const { store, queue, line } = world(t);
  store.outbox.hold('c', true);
  const file = { name: 'a.png', mime: 'image/png', path: '/a.png', bytes: 1 };
  const texts = () => line().queue.map(({ text, files }) => [text, files.length]);
  for (const one of [message('a'), { ...message('b'), files: [file] }, message('c'), message('d', '/review')]) store.outbox.add('c', one, 1);
  queue.join('c', 'b');
  queue.join('c', 'b');
  assert.deepEqual(texts(), [['a\n\nb', 1], ['c', 0], ['/review', 0]]);
  assert.throws(() => queue.join('c', 'a'), { code: 'not-waiting' }, 'nothing stands before it');
  assert.throws(() => queue.join('c', 'd'), { code: 'cannot' });
  queue.split('c', 'a', ['a\n', '\nb'], 'new');
  queue.split('c', 'a', ['a\n', '\nb'], 'new');
  assert.deepEqual(texts(), [['a', 1], ['b', 0], ['c', 0], ['/review', 0]]);
  assert.throws(() => queue.split('c', 'a', ['a', ' '], 'newer'), { code: 'empty' });
  const later = { at: 9_000_000 };
  queue.later('c', 'c', later);
  queue.split('c', 'c', ['c1', 'c2'], 'newest');
  assert.deepEqual(line().queue.slice(2, 4).map((one) => one.later), [later, later], 'a half does not go before its time');
  store.outbox.add('c', { ...message('e'), from: 'app' }, 1);
  store.outbox.move('c', 'e', 1);
  assert.throws(() => queue.join('c', 'e'), { code: 'cannot' }, 'words of the app are not the person\'s');
  store.outbox.add('c', message('f', withReply(replyTo('w1', 'agent', 'What it said'), 'Yes')), 1);
  store.outbox.move('c', 'f', 1);
  assert.throws(() => queue.join('c', 'f'), { code: 'cannot' }, 'what a reply answers would be no longer known');
  store.outbox.hold('c', false);
  assert.equal(store.outbox.next('c')!.id, 'a');
});

test('what the app writes goes on after a turn, but never before or with what the person\'s Stop holds', (t) => {
  const { store, queue, told, carried, hear, line } = world(t);
  queue.stop('c');
  assert.equal(queue.isHeldByPerson('c'), false, 'nothing waits');
  queue.follow('c', message('x'));
  assert.deepEqual([told(), line().queueHeld], [['x'], false]);
  store.outbox.mark('c', 'x', 'gone');

  hear(began('t1'));
  queue.send('c', message('mine'));
  queue.stop('c');
  // It ends in trouble before the Stop reaches it: that does not make it the app's to let go.
  hear({ type: 'limits', limits: [{ id: 'week', share: 1, resetsAt: 1_000_000 + hour, blocked: true }] }, { type: 'turn-over', turnId: 't1', how: 'failed', error: { code: 'limit', text: 'x' } });
  carried('stop');
  assert.equal(store.chats.get('c')!.goesOnAt, null, 'no limit that is over goes on in its place');
  queue.follow('c', message('app'), true);
  assert.deepEqual([queue.isHeldByPerson('c'), told(), line().queueHeld, line().queue.map(({ id }) => id)], [true, [], true, ['mine', 'app']]);
  queue.carryOn('c', 'go on');
  assert.deepEqual([told(), line().queueHeld, line().queue.length], [[], true, 2], 'nor does the app carry on in its place');
  queue.goOn('c');
  assert.deepEqual(told(), ['mine']);
});

test('what trouble or a pause holds, the app may let go with its next words', (t) => {
  const { queue, told, carried, hear, line } = world(t);
  hear(began('t1'));
  queue.send('c', message('mine'));
  queue.pause('c');
  told();
  carried('stop');
  hear({ type: 'turn-over', turnId: 't1', how: 'stopped' });
  assert.deepEqual([line().queueHeld, queue.isHeldByPerson('c')], [true, false]);
  queue.follow('c', message('app'));
  assert.deepEqual(told(), ['mine']);
});

test('one that somebody is changing is not sent, nor what stands behind it, until they save or cancel', (t) => {
  const { store, queue, told, carried, hear, line } = world(t);
  hear(began('t1'));
  for (const id of ['a', 'b']) queue.send('c', message(id));
  queue.hold('c', 'a', 'page', true);
  assert.equal(line().queue[0]!.changing, 'page');
  hear(over('t1'));
  assert.deepEqual(told(), [], 'the turn is over, and somebody is still writing');
  assert.throws(() => queue.hold('c', 'a', 'other', true), { code: 'being-changed' });
  assert.throws(() => queue.steer('c', message('a'), true), { code: 'being-changed' });
  assert.throws(() => queue.join('c', 'b'), { code: 'being-changed' });
  queue.hold('c', 'a', 'other', false);
  assert.deepEqual(told(), [], 'only who holds it lets it go');
  queue.change('c', 'a', 'new words');
  assert.deepEqual(told(), ['a']);
  const [telling] = store.outbox.toTell('c');
  assert.deepEqual(telling!.command.type === 'send' && telling!.command.message, message('a', 'new words'), 'the agent hears nothing of it');
  assert.throws(() => queue.hold('c', 'a', 'page', true), { code: 'not-waiting' });

  carried('a');
  hear(began('t2'), person('a'));
  queue.hold('c', 'b', 'page', true);
  hear(over('t2'));
  assert.deepEqual(told(), []);
  queue.hold('c', 'b', 'page', false);
  assert.deepEqual(told(), ['b'], 'cancelled: it goes as it was');
});

test('a page that is gone holds a message only until it has been silent too long, over a restart too', (t) => {
  const { store, clock, queue, told } = world(t);
  store.outbox.add('c', message('a'), 1);
  queue.hold('c', 'a', 'page', true);
  assert.equal(queue.nextLetGo(), clock.now + changeHeldFor);
  clock.now += changeHeldFor - 1;
  queue.hold('c', 'a', 'page', true);
  clock.now += changeHeldFor - 1;
  queue.ripen();
  assert.deepEqual(told(), [], 'it has said again that it is there');

  // The core was away for long, and the page finds its way back only now.
  clock.now += 9 * hour;
  const next = queueOn({ store, now: () => clock.now, language: () => 'en' });
  next.ripen();
  next.advance('c');
  assert.deepEqual([store.outbox.toTell('c'), next.nextLetGo()], [[], clock.now + changeHeldFor]);
  clock.now += changeHeldFor;
  next.ripen();
  next.advance('c');
  assert.deepEqual([store.outbox.toTell('c').map(({ id }) => id), next.nextLetGo()], [['a'], null]);
});
