import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import { world } from './help.ts';

const never = new AbortController().signal;

async function pressed(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const all = world(t);
  const { id } = await all.put({ title: 'Form', drawing: [{ field: 'Your name', at: '/name' }, { slider: 'Corner', at: '/corner', tell: 'moved' }, { button: 'Take it', tell: 'take' }, { button: 'More' }] });
  const tell = (name: string, values: Record<string, unknown> = {}) => all.act({ type: 'surface-tell', surfaceId: id, version: 1, name, values });
  const working = (state: 'working' | 'resting' = 'working') => all.store.chats.change('a', { state });
  /** Lets time pass, and what hangs on it come to its end. */
  const later = async (time = 1000) => {
    t.mock.timers.tick(time);
    for (let turn = 0; turn < 20; turn++) await Promise.resolve();
  };
  return { ...all, all, id, tell, working, later };
}

test('what the person does reaches the agent once, with words a person can read', async (t) => {
  const { id, tell, later, sent, steered, store } = await pressed(t);
  await tell('take', { name: 'Zoë', corner: 12 });
  assert.equal(sent.length, 0, 'what comes fast after it goes along');
  await later();
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0]!.chatId, sent[0]!.message.from, sent[0]!.message.text], [
    'a', 'app', `On the surface "Form" (${id}):\nTake it: Your name: Zoë; Corner: 12\n  take {"name":"Zoë","corner":12}`,
  ]);
  await later(20_000);
  assert.deepEqual([sent.length, steered.length, store.surfaces.deeds(id)], [1, 0, []]);
});

test('also over a restart: what was not told is told then, and nothing twice', async (t) => {
  const { all, id, tell, later, sent } = await pressed(t);
  await tell('take', { name: 'x' });
  await all.restart({ killed: true });
  await later(0);
  assert.equal(sent.length, 1);
  await all.restart({ killed: true });
  await later(20_000);
  assert.equal(sent.length, 1);
});

test('into a running turn as a steered message where the agent can, else as the next one', async (t) => {
  const { tell, later, working, sent, steered, steers, store, id } = await pressed(t);
  working();
  await tell('More');
  await later();
  assert.deepEqual([sent.length, steered.length, store.surfaces.deeds(id).length], [0, 0, 1], 'it waits for the end of the turn');
  working('resting');
  await later();
  assert.deepEqual([sent.length, steered.length], [1, 0]);

  steers.add('a');
  working();
  await tell('More');
  await later();
  assert.deepEqual([sent.length, steered.length, store.surfaces.deeds(id).length], [1, 1, 0]);
});

test('as the answer of surface_wait, at once if something is waiting already', async (t) => {
  const { id, tell, later, working, sent, surfaces, store } = await pressed(t);
  working();
  await tell('More');
  await later();
  const already = await surfaces.wait('a', { surface: id }, never);
  assert.deepEqual([already.ok, already.text], [true, 'More']);

  const waiting = surfaces.wait('a', { surface: id, for: 60 }, never);
  await tell('take', { corner: 3 });
  await later();
  assert.match((await waiting).text, /^Take it: Corner: 3\n {2}take \{"corner":3\}$/);
  working('resting');
  await later(20_000);
  assert.deepEqual([sent, store.surfaces.deeds(id)], [[], []], 'and not as a message too');

  const nothing = surfaces.wait('a', { surface: id, for: 5 }, never);
  await later(5000);
  assert.match((await nothing).text, /Nothing was done within 5 seconds/);
  const gone = new AbortController();
  const cut = surfaces.wait('a', { surface: id }, gone.signal);
  gone.abort();
  await cut;
  await tell('More');
  await later();
  assert.equal(sent.length, 1, 'nobody hears an answer that was cut off, so it comes as a message');
});

test('an end by the person is an answer of its own, never an empty success', async (t) => {
  const { id, act, put, surfaces, sent, later } = await pressed(t);
  await put({ surface: id, actions: { go: 'rm x' } });
  const refused = surfaces.wait('a', { surface: id }, never);
  await act({ type: 'surface-agree', surfaceId: id, bindingId: 'go', command: 'rm x', agreed: false });
  assert.deepEqual([(await refused).ok, /did not agree to this command.*rm x/.test((await refused).text)], [false, true]);
  const closed = surfaces.wait('a', { surface: id }, never);
  await act({ type: 'surface-close', surfaceId: id, closed: true });
  assert.deepEqual([(await closed).ok, /closed this surface/.test((await closed).text)], [false, true]);
  assert.equal((await surfaces.wait('a', { surface: id }, never)).ok, false);
  await act({ type: 'surface-close', surfaceId: id, closed: false });
  await act({ type: 'surface-agree', surfaceId: id, bindingId: 'go', command: 'rm x', agreed: false });
  await later();
  assert.match(sent[0]!.message.text, /The person did not agree to: command: rm x/, 'who does not wait hears it as a message');
});

test('many small moves of a slider are one message, but no press is lost', async (t) => {
  const { tell, later, sent } = await pressed(t);
  for (let corner = 1; corner <= 30; corner++) {
    await tell('moved', { corner });
    await later(100);
  }
  await later();
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.message.text.split('\n').length, 3);
  assert.match(sent[0]!.message.text, /moved \{"corner":30\}$/);
  for (const values of [{ item: 'a' }, { item: 'b' }, { item: 'b' }]) await tell('take', values);
  await later();
  assert.match(sent[1]!.message.text, /item: a\n.*\nTake it: item: b ×2\n/);
  for (let n = 0; n < 20; n++) {
    await tell('moved', { corner: n });
    await later(900);
  }
  assert.ok(sent.length >= 4, 'nothing waits longer than five seconds for more');
});

test('a page of an agent cannot flood its chat or speak as the person', async (t) => {
  const { tell, later, sent, id, surfaces, store } = await pressed(t);
  await assert.rejects(tell('x', { a: 'x'.repeat(30_000) }), { code: 'surface-size' });
  for (let n = 0; n < 200; n++) await tell('x', { n });
  await assert.rejects(tell('x'), { code: 'surface-busy' });
  await later();
  assert.deepEqual(sent.map(({ message }) => message.from), ['app']);
  assert.equal(store.surfaces.get(id)!.closedAt, null);
  assert.ok(!('answer' in surfaces) && !('land' in surfaces));
});
