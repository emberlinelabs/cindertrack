import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'node:test';

import type { FromRunner } from '../../protocol/commands.ts';
import { callsOver, inTime } from '../calls.ts';

/** A core that comes and goes, and what it is told. */
function world(holdMs?: number) {
  const told: Extract<FromRunner, { type: 'call' | 'hung-up' }>[] = [];
  let isThere = false;
  const calls = callsOver({ say: (frame) => void told.push(frame as (typeof told)[number]), isCoreThere: () => isThere, holdMs });
  return {
    told, calls,
    comes: () => { isThere = true; calls.here(); },
    goes: () => { isThere = false; calls.away(); },
  };
}
const never = new AbortController().signal;
const yes = { ok: true, text: 'Done.' };

test('a call without a core waits for the next one, and is told as a new one', async () => {
  const { told, calls, comes } = world();
  const answer = calls.call('goal_open', { title: 'x' }, never);
  assert.deepEqual(told, []);
  comes();
  const { id } = told[0]!;
  assert.deepEqual(told, [{ type: 'call', id, name: 'goal_open', input: { title: 'x' }, again: false }]);
  calls.answered(id, yes);
  assert.deepEqual(await answer, yes);
  comes();
  assert.equal(told.length, 1, 'it is over');
});

test('the terminal beside a chat waits for the next core, however long that takes', async () => {
  const { told, calls, comes, goes } = world(1);
  comes();
  let isOver = false;
  const answer = calls.call('terminal/show', {}, never, true).finally(() => (isOver = true));
  goes();
  // One that is not so patient has given up by then.
  await calls.call('goal_prove', {}, never);
  assert.equal(isOver, false);
  comes();
  calls.answered(told[0]!.id, yes);
  assert.deepEqual(await answer, yes);
});

test('a core that goes in the middle: the next one hears that another was told, and its "I do not know" is said in words', async () => {
  const { told, calls, comes, goes } = world();
  comes();
  const answer = calls.call('goal_prove', {}, never);
  goes();
  comes();
  assert.deepEqual(told.map((frame) => frame.type === 'call' && frame.again), [false, true]);
  assert.equal(told[0]!.id, told[1]!.id);
  calls.answered(told[0]!.id, null);
  const { ok, text } = await answer;
  assert.deepEqual([ok, /nobody knows whether it was done/.test(text)], [false, true]);
});

test('without a core for too long it says so, and what may have been done is not called undone', async () => {
  const { calls, comes, goes } = world(1);
  assert.match((await calls.call('goal_ready', {}, never)).text, /starting anew.*Nothing was done.*try again/);
  comes();
  const told = calls.call('goal_ready', {}, never);
  goes();
  assert.match((await told).text, /nobody knows/);
});

test('an agent that gives up on a long call is answered before that, and what it began goes on', async () => {
  const { told, calls, comes } = world();
  const soon = inTime(calls.call, 1);
  assert.match((await soon('helper_wait', {}, never)).text, /Nothing was done/, 'no core was told of it');
  comes();
  const { ok, text } = await soon('helper_wait', {}, never);
  assert.deepEqual([ok, /goes on/.test(text)], [false, true]);
  assert.deepEqual(told.map(({ type }) => type), ['call', 'hung-up'], 'so its end comes as a message');
  const quick = inTime(calls.call, 60_000)('goal_ready', {}, never);
  calls.answered(told.at(-1)!.id, yes);
  assert.deepEqual(await quick, yes);
  assert.equal(inTime(calls.call, undefined), calls.call, 'one that waits as long as it takes');
});

test('when the agent hangs up the core hears it, unless it never knew of the call', async () => {
  const { told, calls, comes } = world();
  const [early, late] = [new AbortController(), new AbortController()];
  void calls.call('helper_wait', {}, early.signal);
  early.abort();
  comes();
  assert.deepEqual(told, []);
  void calls.call('helper_wait', {}, late.signal);
  late.abort();
  assert.deepEqual(told.map(({ type }) => type), ['call', 'hung-up']);
  comes();
  assert.equal(told.length, 2);
});

test('a call that is answered leaves nothing behind at what outlives it, such as the terminal beside a chat', async () => {
  const { told, calls, comes } = world();
  const always = new AbortController().signal;
  comes();
  const answer = calls.call('terminal/press', {}, always, true);
  calls.answered(told[0]!.id, yes);
  await answer;
  assert.equal(getEventListeners(always, 'abort').length, 0);
});
