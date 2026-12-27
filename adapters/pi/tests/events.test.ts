import assert from 'node:assert/strict';
import { test } from 'node:test';

import { AgentEventSchema, type AgentEvent } from '../../../protocol/events.ts';
import { beginTurn, callToAsk, endTurn, explain, newCourse, read } from '../events.ts';
import { refusal } from '../gate.ts';

const message = (id: string, text = id) => ({ id, text, files: [] });

function course() {
  let count = 0;
  const made = newCourse(() => `i${++count}`, { folder: '/p', home: '/h', textOf: () => null });
  made.contextSize = 1000;
  const events: AgentEvent[] = beginTurn(made, message('m1'));
  return {
    made, events,
    hear(...records: Record<string, unknown>[]) {
      const now = records.flatMap((record) => read(made, record));
      for (const event of now) assert.deepEqual(AgentEventSchema.parse(event), event);
      events.push(...now);
      return now;
    },
  };
}
const piece = (type: string, contentIndex: number, more: object) => ({ type: 'message_update', assistantMessageEvent: { type, contentIndex, ...more } });
const user = { type: 'message_start', message: { role: 'user', content: [] } };
const answer = (stopReason: string, content: object[] = [], more: object = {}) => ({ type: 'message_end', message: { role: 'assistant', provider: 'house', model: 'small', stopReason, content, ...more } });
const begins = (toolCallId: string, toolName = 'bash', args: unknown = { command: 'x' }, more: object = {}) => ({ type: 'tool_execution_start', toolCallId, toolName, args, ...more });
const ends = (toolCallId: string, text: string, isError = false) => ({ type: 'tool_execution_end', toolCallId, result: { content: [{ type: 'text', text }] }, isError });
const settled = { type: 'agent_settled', aborted: false };

test('words grow, and a whole block is told only when it differs', () => {
  const { hear } = course();
  assert.deepEqual(hear(user, piece('thinking_delta', 0, { delta: 'hm' }), piece('text_delta', 1, { delta: 'hello ' }), piece('text_delta', 1, { delta: 'there' })), [
    { type: 'thought', itemId: 'i2', add: 'hm' }, { type: 'words', itemId: 'i3', who: 'agent', add: 'hello ' }, { type: 'words', itemId: 'i3', who: 'agent', add: 'there' },
  ]);
  assert.deepEqual(hear(piece('text_end', 1, { content: 'hello there' })), []);
  const usage = { input: 5, output: 6, cacheRead: 7, cacheWrite: 8, totalTokens: 26 };
  assert.deepEqual(hear(answer('stop', [{ type: 'thinking', thinking: 'hm' }, { type: 'text', text: 'Hello there' }, { type: 'text', text: 'late' }], { usage })), [
    { type: 'words', itemId: 'i3', who: 'agent', full: 'Hello there' }, { type: 'words', itemId: 'i4', who: 'agent', full: 'late' },
    { type: 'used', model: 'house/small', input: 5, cacheRead: 7, cacheWritten: 8, output: 6, context: { used: 26, size: 1000 } },
  ]);
  assert.deepEqual(hear(settled), [{ type: 'turn-over', turnId: 'i1', how: 'done' }]);
  assert.deepEqual(hear(piece('text_delta', 1, { delta: 'x' }), settled), [], 'nothing is told after the end');
});

test('how long the cache lives is known only where the provider says what it keeps for an hour', () => {
  const { hear } = course();
  const lifeOf = (usage: object) => hear(answer('stop', [], { usage: { input: 1, output: 1, cacheRead: 7, ...usage } })).map((event) => event.type === 'used' && event.cacheMs);
  assert.deepEqual(lifeOf({ cacheWrite: 8 }), [undefined]);
  assert.deepEqual(lifeOf({ cacheWrite: 8, cacheWrite1h: 0 }), [300_000]);
  assert.deepEqual(lifeOf({ cacheWrite: 8, cacheWrite1h: 8 }), [3_600_000]);
  assert.deepEqual(lifeOf({ cacheWrite: 0, cacheWrite1h: 0 }), [3_600_000], 'it read what was kept before');
  assert.deepEqual(lifeOf({ cacheWrite: 8 }), [undefined], 'another provider');
});

test('a steered message stands where Pi reads it, a note only in its answer', () => {
  const { made, hear } = course();
  made.steered.push({ message: null, body: {} }, { message: message('m2', 'stop that'), body: {} });
  assert.deepEqual(hear(user, user), []);
  assert.deepEqual(hear(user), [{ type: 'words', itemId: 'm2', who: 'person', full: 'stop that' }]);
  assert.deepEqual(hear(user), []);
});

test('two calls with one id are two rows, and each gets its own end', () => {
  const { made, hear } = course();
  hear(begins('same'));
  const first = callToAsk(made, 'same')!;
  first.asked = true;
  hear(begins('same'));
  const second = callToAsk(made, 'same')!;
  assert.notEqual(second.itemId, first.itemId);
  Object.assign(second, { asked: true, refused: true });
  assert.deepEqual(hear(ends('same', refusal, true)), [{ type: 'act', itemId: second.itemId, act: second.act, state: 'refused' }]);
  assert.deepEqual(hear(ends('same', 'out')), [{ type: 'act', itemId: first.itemId, act: first.act, state: 'ok', output: { text: 'out' } }]);
  assert.equal(callToAsk(made, 'same'), undefined);
});

test('a call of a script lies under the script, an unknown tool keeps its name', () => {
  const { hear } = course();
  const [script] = hear(begins('c1', 'codemode', 'text(1)'));
  assert.deepEqual(script, { type: 'act', itemId: 'i2', act: { kind: 'other', name: 'codemode', input: 'text(1)' }, state: 'running' });
  assert.equal((hear(begins('c2', 'read', { path: 'a' }, { parentToolCallId: 'c1' }))[0] as { parent?: string }).parent, 'i2');
});

test('what is open when a turn ends is ended with it', () => {
  const { made, hear } = course();
  hear(begins('c1'));
  made.asks.add('q1');
  assert.deepEqual(endTurn(made, 'stopped').map((event) => event.type), ['ask-over', 'act', 'turn-over']);
  assert.deepEqual(endTurn(made, 'stopped'), []);
});

test('failed is a turn whose last answer failed; a mended error is none', () => {
  const mended = course();
  mended.hear(answer('error', [], { errorMessage: '529 overloaded' }));
  assert.match(JSON.stringify(mended.hear({ type: 'auto_retry_start', attempt: 1, maxAttempts: 3, delayMs: 2000, errorMessage: '529 overloaded' })), /again in 2 s \(1 of 3\): 529 overloaded/);
  assert.deepEqual(mended.hear(answer('stop'), settled), [{ type: 'turn-over', turnId: 'i1', how: 'done' }]);
  assert.deepEqual(course().hear(answer('error', [], { errorMessage: 'odd' }), settled), [{ type: 'turn-over', turnId: 'i1', how: 'failed', error: { code: 'provider', text: 'odd' } }]);
  assert.equal((course().hear(answer('aborted'), settled)[0] as { how: string }).how, 'stopped');
  assert.deepEqual(course().hear(answer('length'), settled).map((event) => event.type), ['said', 'turn-over']);
});

test('folding, and a turn nobody began', () => {
  const { made, hear } = course();
  assert.deepEqual(course().hear({ type: 'compaction_end', reason: 'manual', result: { summary: '## Goal' } }), [{ type: 'folded', itemId: 'i2', reason: 'person', summary: '## Goal' }]);
  assert.deepEqual(hear({ type: 'compaction_end', reason: 'overflow', result: { summary: '' } }), [{ type: 'folded', itemId: 'i2', reason: 'full' }]);
  assert.deepEqual(hear({ type: 'compaction_start', reason: 'manual' }), [{ type: 'folding', on: true }]);
  assert.deepEqual(hear({ type: 'compaction_end', reason: 'manual', aborted: true }), [{ type: 'folding', on: false }]);
  const failed = { type: 'compaction_end', errorMessage: 'Compaction failed: Nothing to compact' };
  assert.deepEqual(hear({ ...failed, reason: 'manual' }), [{ type: 'folding', on: false }], 'the request that asked for it fails with the same words');
  assert.deepEqual(hear({ ...failed, reason: 'threshold' }).map((event) => event.type), ['folding', 'said']);
  hear(settled);
  assert.deepEqual(hear({ type: 'agent_start' }), [{ type: 'turn-began', turnId: made.turnId, woken: true }]);
});

test('records nobody knows change nothing', () => {
  assert.deepEqual(course().hear({ type: 'news' }, {}, { type: 'message_update' }, { type: 'message_end' }, { type: 'message_start' }, ends('never-begun', '')), []);
});

test('errors are named by what a person can do', () => {
  const codes: [string, string][] = [
    ['410 "MiniMax M2" has been deprecated. Use M3 instead.', 'model-gone'], ['403 Model access is disabled for x', 'model-off'], ['401 Invalid API key', 'signed-out'],
    ['invalid_grant', 'signed-out'], ['429 usage limit reached (weekly, resets in 15h 3m)', 'limit'], ['429 temporarily rate-limited', 'busy'], ['503 upstream', 'busy'],
    ['maximum context length is 1000 tokens', 'context-full'], ['something else', 'provider'], ['', 'provider'],
  ];
  for (const [text, code] of codes) {
    assert.equal(explain(text).code, code, text);
    assert.ok(explain(text).text.startsWith(text || 'Pi gave no reason'));
  }
  assert.deepEqual(explain('429: {"message":"usage limit reached (weekly, resets in 15h 3m)"}'), { code: 'limit', text: 'usage limit reached (weekly, resets in 15h 3m) (429)' });
  assert.equal(explain('500: {broken}').text, '500: {broken}');
  assert.deepEqual(explain('401 This API key has expired.'), { code: 'provider', text: '401 This API key has expired.' }, 'signing in brings no new key');
});
