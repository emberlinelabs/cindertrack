import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EventSchemas } from '@ag-ui/core/schemas';

import { until } from '../../chats/tests/world.ts';
import { began, openOutside, person, read, works, type Outside } from './help.ts';

/** What a client of the protocol does, and what it holds against us: only events it knows, in an order it takes. */
function client({ call, key }: Pick<Outside, 'call' | 'key'>, threadId = 'thread-1') {
  let count = 0;
  const messages = [{ id: 'm1', role: 'user', content: 'do it' }];
  const post = (more: object = {}, its = key) =>
    call('POST', '/api/v1/ag-ui', { key: its, body: { threadId, runId: `run-${++count}`, protocolVersion: '1.0', messages, tools: [], forwardedProps: { cindertrack: { provider: 'scripted' } }, unknown: 1, ...more } });
  async function run(more: object = {}) {
    const sent = post(more);
    const mine = `run-${count}`;
    const response = await sent;
    assert.equal(response.status, 200, response.status === 200 ? '' : await response.text());
    assert.match(response.headers.get('content-type')!, /^text\/event-stream/);
    const events = (await read(response)).map(({ body }) => body);
    for (const event of events) assert.deepEqual(JSON.parse(JSON.stringify(EventSchemas.parse(event))), event);
    const { type, protocolVersion, runId } = events[0];
    assert.deepEqual([type, protocolVersion, runId, events.at(-1).runId], ['RUN_STARTED', '1.0', mine, mine]);
    let open: string | null = null;
    for (const event of events) {
      if (event.type === 'TEXT_MESSAGE_START') assert.equal(open, null), (open = event.messageId);
      if (event.type === 'TEXT_MESSAGE_CONTENT') assert.equal(open, event.messageId);
      if (event.type === 'TEXT_MESSAGE_END') assert.equal(open, event.messageId), (open = null);
    }
    assert.equal(open, null, 'a run leaves nothing open');
    const said = events.flatMap(({ type: its, delta }) => (its === 'TEXT_MESSAGE_CONTENT' ? [delta] : [])).join('');
    return { events, said, end: events.at(-1), state: events.findLast((event) => event.type === 'STATE_SNAPSHOT').snapshot };
  }
  return { run, post, messages };
}

test('over AG-UI: a question ends the run as an interrupt, and the answer is the next one', async (t) => {
  const house = await openOutside(t, { 'do it': [began, person, { type: 'words', itemId: 'w1', who: 'agent', add: 'I look at ' }, { type: 'words', itemId: 'w1', who: 'agent', add: 'the list.' }, { type: 'words', itemId: 'w2', who: 'agent', full: 'Hm.' }, { step: 'await', command: 'fold' }], 'Once more': works });
  const { w, asks, working, readies, core } = house;
  const { run, messages } = client(house);
  const first = run();
  const { id: goalId } = await until('the goal', () => w.store.goals.list()[0]);
  await working(goalId);
  await until('its words', () => w.of(house.chatOf(goalId), 'words').length === 3);
  asks(goalId);
  const asked = await first;
  assert.equal(asked.said, 'I look at the list.Hm.');
  assert.deepEqual([asked.end.outcome.type, asked.end.outcome.interrupts.length, asked.end.outcome.interrupts[0].message], ['interrupt', 1, 'Red or blue?']);
  const [{ id: interruptId, metadata }] = asked.end.outcome.interrupts;
  assert.deepEqual(metadata, { options: ['Red', 'Blue'] });

  const again = await run();
  assert.deepEqual([again.end.outcome.interrupts[0].id, again.said, core.goals.get(goalId).state], [interruptId, '', 'needs-you'], 'without an answer it is asked again');

  const second = run({ resume: [{ interruptId, status: 'resolved', payload: { text: 'Blue' } }] });
  await until('the answer', () => core.goals.get(goalId).state === 'working');
  await readies(goalId);
  const ready = await second;
  assert.deepEqual([ready.end.outcome, ready.end.result.state, ready.state.state], [{ type: 'success' }, 'ready', 'ready']);

  messages.push({ id: 'm2', role: 'user', content: 'Once more' });
  const third = run();
  await until('the round', () => core.goals.get(goalId).round === 2);
  await until('the words', () => w.said(house.chatOf(goalId)).includes('> Once more'));
  await house.ask('POST', `/api/v1/goals/${goalId}/drop`, { key: house.key });
  assert.deepEqual((await third).end.outcome, { type: 'cancelled' }, 'given up is not told as success');
  assert.equal(w.store.goals.list().length, 1);
});

test('over AG-UI: an interrupt given up drops the goal; one that lands by itself is told once it is done; what cannot begin is no run', async (t) => {
  const house = await openOutside(t, { 'do it': works });
  const { w, asks, working, readies, core, makeKey } = house;
  const { run, post, messages } = client(house);
  const first = run();
  const { id: goalId } = await until('the goal', () => w.store.goals.list()[0]);
  await working(goalId);
  messages.push({ id: 'm2', role: 'user', content: 'And blue' });
  assert.equal((await post()).status, 409, 'a goal at work takes no words');
  messages.pop();
  asks(goalId);
  const [{ id: interruptId }] = (await first).end.outcome.interrupts;
  assert.deepEqual((await run({ resume: [{ interruptId, status: 'cancelled' }] })).end.outcome, { type: 'cancelled' });
  assert.equal(core.goals.get(goalId).state, 'dropped');

  const landing = client(house, 'thread-2').run({ forwardedProps: { cindertrack: { provider: 'scripted', land: 'commit' } } });
  const { id: next } = await until('the second goal', () => w.store.goals.list().find(({ id }) => id !== goalId));
  await working(next);
  await readies(next);
  const landed = await landing;
  assert.deepEqual([landed.end.outcome.type, landed.end.result.state], ['success', 'done']);

  const two = await makeKey({ projects: ['r', 'p'] });
  for (const [status, more, its] of [
    [401, {}, 'ct_no'], [400, { threadId: '' }], [400, { messages: [] , threadId: 'x' }], [400, { threadId: 'y' }, two.key], [404, { threadId: 'z', forwardedProps: { cindertrack: { project: 'p' } } }],
  ] as [number, object, string?][]) assert.equal((await post(more, its)).status, status, JSON.stringify(more));
});
