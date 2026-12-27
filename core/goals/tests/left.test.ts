import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import type { Step } from '../../../adapters/testkit/scripted.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import { newId } from '../../../protocol/ids.ts';
import { soon, until } from '../../chats/tests/world.ts';
import { leftOn } from '../left.ts';
import { world } from './help.ts';
import { answer, began, over, person, ready } from './ready.ts';

/** The watcher over a real store, with a clock that goes on only when it is told to; `asked` says of which goals it said that their agent stopped short. */
async function watched(t: TestContext) {
  const its = world(t);
  const asked: string[] = [];
  const due = new Map<object, { at: number; work(): void }>();
  let time = 2_000_000;
  const clock = {
    now: () => time,
    at(at: number, work: () => void) {
      const one = {};
      due.set(one, { at, work });
      return () => void due.delete(one);
    },
  };
  const open = () => leftOn({ store: its.store, clock, isHeld: (chatId) => chatId === 'in a terminal', goals: { stoppedShort: async (goalId, how, { isStill = () => true } = {}) => { if (isStill()) asked.push(`${goalId} ${how}`); return false; } } });
  const left = open();
  t.after(() => left.close());
  const pass = (milliseconds: number) => {
    time += milliseconds;
    for (let some = true; some; ) {
      some = false;
      for (const [one, { at, work }] of [...due]) if (at <= time) (due.delete(one), work(), (some = true));
    }
  };
  let seq = 0;
  const tells = (...events: AgentEvent[]) => its.store.foldEvents('maker', 0, events.map((event) => ({ seq: ++seq, at: time, event })));
  its.store.beginRun('maker', 'run');
  const { id } = await its.open();
  // Its time is that of the watcher.
  its.store.goals.change(id, { createdAt: time });
  const turn = (how: 'done' | 'stopped' | 'failed' = 'done') => {
    const turnId = `t${++seq}`;
    time += 10;
    tells({ type: 'turn-began', turnId }, { type: 'turn-over', turnId, how });
  };
  return { ...its, id, asked, pass, tells, turn, left, again: open };
}

test('nobody works on a goal once its agent has ended its turn and nothing has moved for a moment', async (t) => {
  const { id, asked, pass, turn } = await watched(t);
  pass(60_000);
  assert.deepEqual(asked, [], 'its agent has not begun');
  turn();
  pass(1000);
  turn('failed');
  pass(1000);
  assert.deepEqual(asked, [], 'something has just moved');
  pass(1000);
  assert.deepEqual(asked, [`${id} failed`]);
  turn('stopped');
  pass(2000);
  assert.deepEqual(asked, [`${id} failed`, `${id} stopped`]);
});

test('a chat that was taken back to its beginning was stopped; what cannot be looked at is tried again after a minute', async (t) => {
  const { id, asked, pass, tells, turn, store } = await watched(t);
  tells({ type: 'words', itemId: 'first', who: 'person', full: 'x' });
  turn();
  store.rewind('maker', 'first');
  pass(2000);
  assert.deepEqual(asked, [`${id} stopped`]);

  const errors = t.mock.method(console, 'error', () => {});
  const family = t.mock.method(store.chats, 'family', () => { throw new Error('x'); });
  store.goals.change(id, { title: 'y' });
  pass(30_000);
  assert.equal(errors.mock.callCount(), 1);
  family.mock.restore();
  pass(62_000);
  assert.deepEqual(asked, [`${id} stopped`, `${id} stopped`]);
});

test('what works for it, or will by itself, keeps it at work: background, a question, a waiting message, a limit, a helper and its news, a schedule', async (t) => {
  const { id, asked, pass, tells, turn, store, addChat, goals } = await watched(t);
  addChat('helper', 'free', 'maker');
  const helper = { id: 'helper', parentChatId: 'maker', name: 'fox', role: null, goalId: id, ownFolder: false, task: 'x', asked: 'x', askedIn: 't', run: 1, state: 'running' as const, askedAt: 1 };
  const keeps: Record<string, [begin: () => void, end: () => void]> = {
    background: [() => tells({ type: 'background', items: [{ id: 'b', kind: 'command', label: 'npm run dev' }] } as unknown as AgentEvent), () => tells({ type: 'background', items: [] })],
    'a message': [() => store.outbox.add('maker', { id: 'm', text: 'x', files: [] }, 1), () => void store.outbox.takeBack('maker', 'm')],
    'a limit': [() => store.chats.change('maker', { goesOnAt: 9_000_000 }), () => store.chats.change('maker', { goesOnAt: null })],
    'a helper': [() => store.inOne(() => store.helpers.add(helper)), () => store.helpers.change('helper', { state: 'ended', how: 'done' })],
    'its news': [() => store.helpers.addNews({ id: 'n', helperId: 'helper', kind: 'end', body: '' as never, at: 1 }), () => store.helpers.changeNews('n', { told: 'yes' })],
  };
  for (const [name, [begin, end]] of Object.entries(keeps)) {
    begin();
    turn();
    pass(60_000);
    assert.deepEqual(asked, [], name);
    end();
    // Something of the chat moves with each of these ends; here it is said by hand.
    store.chats.change('maker', { unread: !store.chats.get('maker')!.unread });
    pass(2000);
    assert.deepEqual(asked.splice(0), [`${id} done`], `${name} is over`);
  }
  store.chats.change('maker', { archivedAt: 1 });
  pass(2000);
  assert.deepEqual(asked, [], 'it was put away');
  goals.drop(id);
  pass(2000);
  assert.deepEqual(asked, []);
});

test('a new core looks at once at what the last one left', async (t) => {
  const { id, asked, pass, turn, left, again } = await watched(t);
  turn();
  left.close();
  pass(60_000);
  assert.deepEqual(asked, []);
  const next = again();
  t.after(() => next.close());
  next.begin();
  pass(2000);
  assert.deepEqual(asked, [`${id} done`]);
});

const more = [began, person, over];
const asks = (goalId: string, state: (id: string) => { state: string; question: { text: string; options: string[] } | null }, words: RegExp) =>
  until(`it asks ${words}`, () => { const { question } = state(goalId); return question && words.test(question.text) ? question : null; });

test('the person hears who stopped and what is missing, and can let it go on, see it as it is, or drop it', async (t) => {
  const { w, chatId, goal, state, land } = await ready(t, { work: more, more }, {}, true, {}, soon);
  const goalId = await goal();
  await w.send(chatId, 'more');
  const { options } = await asks(goalId, state, /^Scripted ended its turn without saying that this goal is ready\. Not shown yet: tests\.$/);
  assert.deepEqual(options, ['Go on', 'Review it as it is', 'Drop it…']);

  await answer(w, goalId, 'Go on');
  assert.equal(state(goalId).state, 'working');
  await until('the order', () => w.said(chatId).some((text) => /^> The person wants you to go on with the goal "the goal"\. Still wanted: tests\./.test(text)));
  await asks(goalId, state, /ended its turn/);

  // They write in the chat instead: the goal asks nothing while its agent is at it, and the agent may say ready.
  await w.send(chatId, 'more');
  await w.turns(chatId, 4);
  await asks(goalId, state, /ended its turn/);
  await answer(w, goalId, 'Drop it…');
  await asks(goalId, state, /^Drop this goal\?/);
  await answer(w, goalId, 'Keep it');
  await asks(goalId, state, /ended its turn/);
  assert.equal(w.said(chatId).filter((text) => text.startsWith('> ')).length, 4, 'the agent hears nothing of that');

  await answer(w, goalId, 'Review it as it is');
  assert.equal(state(goalId).state, 'ready');
  const page = (await w.core.goal(goalId))!;
  assert.deepEqual([page.missing, page.proofs, page.lands?.key], [['tests'], [], 'land.merge-push']);
  assert.equal(state(goalId).state, 'ready', 'looking at it does not send it back');
  assert.equal((await land(goalId)).state, 'done');
});

test('so it is too after a permission was refused, and after the goal\'s own question was answered', async (t) => {
  const permission: Step = { type: 'ask', askId: 'a{n}', ask: { kind: 'permission', act: { kind: 'run', command: 'npm start' }, fields: [], choices: [{ id: 'yes', allows: true, lasts: 'once' }, { id: 'no', allows: false, lasts: 'once' }] } };
  const { w, chatId, goal, state } = await ready(t, { work: more, more, Red: more, list: [began, person, permission, { step: 'await', command: 'answer' }, over] }, {}, true, {}, soon);
  const goalId = await goal();
  await w.send(chatId, 'list');
  const { askId } = await until('the permission', () => w.store.asks.listOpen()[0]);
  await w.act({ type: 'answer', chatId, askId, answer: { kind: 'choice', choiceId: 'no' } });
  const { options } = await asks(goalId, state, /ended its turn without saying/);
  assert.equal(options.length, 3);

  await w.send(chatId, 'more');
  await until('it is at work', () => state(goalId).state === 'working');
  w.core.goals.ask(goalId, { text: 'Which colour?', options: ['Red', 'Blue'] }, chatId);
  await w.turns(chatId, 3);
  await answer(w, goalId, 'Red');
  await w.turns(chatId, 4);
  await asks(goalId, state, /ended its turn without saying/);
});

test('where agents may set others going the agent is reminded once in a round, also over a restart; then the person is asked', async (t) => {
  const { w, chatId, goal, state } = await ready(t, { work: more, more }, {}, true, {}, soon);
  const goalId = await goal();
  w.store.settings.set(chatId, 'way', { ...w.core.settings.ofChat(chatId, 'r'), ...{ delegation: { how: 'same', providers: [], atOnce: 1 } } });
  await w.send(chatId, 'more');
  await until('it is reminded', () => w.said(chatId).some((text) => /^> You ended your turn, but the goal "the goal" is not ready/.test(text)));
  await w.restart();
  await asks(goalId, state, /although it was reminded once\. Not shown yet: tests\.$/);
  assert.equal(w.said(chatId).filter((text) => text.startsWith('> You ended your turn')).length, 1);
  await answer(w, goalId, 'Go on');
  await w.turns(chatId, 4);
  await asks(goalId, state, /although it was reminded once/);
  assert.equal(w.said(chatId).filter((text) => text.startsWith('> You ended your turn')).length, 1);
});

test('an agent that says it is ready although the person was asked is heard', async (t) => {
  const { goals, open, row, settings } = world(t);
  settings.change('p', { wants: [] });
  const { id } = await open();
  await goals.stoppedShort(id, 'done');
  assert.equal(row(id).state, 'needs-you');
  await goals.heard('maker', { type: 'turn-began', turnId: newId() });
  assert.equal(row(id).state, 'working');
  await goals.stoppedShort(id, 'stopped');
  assert.match(row(id).question!.text, /was stopped.*All that proves it is there/);
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: true });
});
