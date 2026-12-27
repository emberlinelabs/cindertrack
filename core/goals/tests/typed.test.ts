import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Step } from '../../../adapters/testkit/scripted.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import { newId } from '../../../protocol/ids.ts';
import { handClock, message, openWorld, until } from '../../chats/tests/world.ts';
import type { World } from '../../chats/tests/world.ts';

const began: AgentEvent = { type: 'turn-began', turnId: 't{n}' };
const over: AgentEvent = { type: 'turn-over', turnId: 't{n}', how: 'done' };
const person: Step = { step: 'person' };
const quick: Step[] = [began, person, over];

async function opened(w: World) {
  const chatId = await w.begin('hello');
  await w.turns(chatId, 1);
  const { id } = await w.core.goals.open({ chatId, title: 'the goal', wish: 'Make it' });
  const line = () => w.core.goals.lines([id])[0]!;
  const ask = (text: string) => w.core.goals.ask(id, { text, options: ['A', 'B'] }, chatId);
  return { chatId, id, line, ask };
}

test('what is typed in the chat answers what its agent asked, and is said once', async (t) => {
  const w = await openWorld(t, {});
  const { chatId, line, ask } = await opened(w);
  for (const [at, type] of (['send', 'steer'] as const).entries()) {
    ask('A or B?');
    assert.equal(line().state, 'needs-you');
    await w.act({ type, chatId, message: message(`B by ${type}`) });
    assert.deepEqual([line().state, line().question], ['working', null], type);
    await w.turns(chatId, at + 2);
    assert.equal(w.said(chatId).filter((text) => text === `> B by ${type}`).length, 1);
  }
});

test('a message that comes again, or is for later, does not answer', async (t) => {
  const w = await openWorld(t, {});
  const { chatId, line, ask } = await opened(w);
  ask('A or B?');
  const first = message('B');
  await w.act({ type: 'send', chatId, message: first });
  await w.turns(chatId, 2);
  ask('And now?');
  await w.act({ type: 'send', chatId, message: first });
  assert.equal(line().question?.text, 'And now?');
  await w.act({ type: 'send', chatId, message: { ...message('tomorrow'), later: { at: Date.now() + 86_400_000 } } });
  assert.equal(line().question?.text, 'And now?');
});

test('words for later answer once their time comes or they are let go before it, but not what was asked after they were written', async (t) => {
  const { clock, put, ring } = handClock();
  const w = await openWorld(t, { hello: quick, 'B tonight': quick, C: quick, E: quick, 'old words': quick, listen: [began, person, { step: 'await', command: 'steer' }, person, over], 'listen on': [began, person, { step: 'await', command: 'stop' }, { ...over, how: 'stopped' }] }, { clock });
  const { chatId, line, ask } = await opened(w);
  const later = (text: string) => ({ ...message(text), later: { at: clock.now() + 3_600_000 } });
  ask('A or B?');
  await w.act({ type: 'send', chatId, message: later('B tonight') });
  assert.equal(line().state, 'needs-you');
  put(3_600_000);
  ring();
  const answered = () => until('the answer', () => line().state === 'working');
  await answered();
  await w.turns(chatId, 2);

  ask('And now?');
  const soon = later('C');
  await w.act({ type: 'send', chatId, message: soon });
  put(1);
  await w.act({ type: 'queue-later', chatId, messageId: soon.id, later: null });
  await answered();
  await w.turns(chatId, 3);

  await w.send(chatId, 'listen');
  await until('a turn', () => w.chat(chatId).turnId);
  ask('And into the turn?');
  const inTurn = later('D');
  await w.act({ type: 'send', chatId, message: inTurn });
  put(1);
  assert.equal(line().state, 'needs-you');
  await w.act({ type: 'steer', chatId, message: inTurn });
  await answered();
  await w.turns(chatId, 4);

  // Held by a Stop they have reached nobody, whatever became of their time.
  await w.send(chatId, 'listen on');
  await until('a turn', () => w.chat(chatId).turnId);
  await w.act({ type: 'stop', chatId });
  await w.turns(chatId, 5);
  ask('Though it was stopped?');
  const held = later('E');
  await w.act({ type: 'send', chatId, message: held });
  put(1);
  await w.act({ type: 'queue-later', chatId, messageId: held.id, later: null });
  assert.deepEqual([line().state, w.line(chatId).queue.length], ['needs-you', 1]);
  await w.act({ type: 'queue-go-on', chatId });
  await answered();
  await w.turns(chatId, 6);

  await w.act({ type: 'send', chatId, message: later('old words') });
  put(1);
  ask('Something new?');
  put(3_600_000);
  ring();
  await w.turns(chatId, 7);
  assert.equal(line().question?.text, 'Something new?');
});

test('what a schedule sends into the chat answers nothing that its agent asked', async (t) => {
  const w = await openWorld(t, {});
  const { chatId, line, ask } = await opened(w);
  ask('A or B?');
  const scheduled = { id: newId(), text: 'Look for news', files: [] };
  const { core } = w;
  core.store.inOne(() => void core.store.outbox.add(chatId, scheduled, Date.now()));
  await until('it is heard', () => w.said(chatId).includes('> Look for news'));
  assert.equal(line().question?.text, 'A or B?');
});

test('words that came back from the agent and are written anew answer, and so does an answer joined to what a schedule sent', async (t) => {
  const w = await openWorld(t, {});
  const { chatId, line, ask } = await opened(w);
  const { outbox } = w.store;
  const go = async (work: () => void) => {
    // Nothing goes on its way while it is laid out.
    w.store.inOne(() => { outbox.hold(chatId, 'person'); work(); });
    assert.equal(line().state, 'needs-you');
    await w.act({ type: 'queue-go-on', chatId });
    await until('the answer', () => line().state === 'working');
  };
  const typed = { ...message('as it was'), from: 'person' as const };
  ask('A or B?');
  await go(() => {
    outbox.add(chatId, typed, 1);
    outbox.give(chatId, typed.id);
    outbox.giveBack(chatId);
    outbox.change(chatId, typed.id, 'B', Date.now());
  });
  await w.turns(chatId, 2);
  ask('And now?');
  const [scheduled, answer] = [message('Look for news'), { ...message('B'), from: 'person' as const }];
  w.store.inOne(() => { outbox.hold(chatId, 'person'); outbox.add(chatId, scheduled, 1); outbox.add(chatId, answer, Date.now()); });
  await w.act({ type: 'queue-join', chatId, messageId: answer.id });
  await go(() => {});
  await until('it is heard', () => w.said(chatId).some((text) => text.startsWith('> Look for news')));
});

test('what the core itself asks takes a press on the card, not a word in the chat', async (t) => {
  const w = await openWorld(t, {});
  const { chatId, id, line } = await opened(w);
  await assert.rejects(w.core.goals.prove(id, { kind: 'measure', command: 'echo harmless' }, chatId), { code: 'goal-asks' });
  const asked = line().question;
  await w.act({ type: 'send', chatId, message: message('yes') });
  await until('it is heard', () => w.said(chatId).includes('> yes'));
  assert.deepEqual([line().state, line().question], ['needs-you', asked]);
  assert.deepEqual(w.store.settings.get('p', 'agreedCommands') ?? [], []);
});
