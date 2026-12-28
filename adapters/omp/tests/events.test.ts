import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { AgentEventSchema, type AgentEvent } from '../../../protocol/events.ts';
import { faultsOf, wordsOf } from '../../testkit/faults.ts';
import { beginTurn, newCourse } from '../../pi/events.ts';
import type { JsonRecord } from '../../pi/wire.ts';
import { actOf } from '../acts.ts';
import { joined } from '../chunks.ts';
import { read, ways } from '../events.ts';

const desk = { folder: '/scratch/cwd', home: '/h', textOf: () => undefined };

function course() {
  let count = 0;
  const made = newCourse(() => `i${++count}`, desk, ways);
  made.contextSize = 1_000_000;
  const events: AgentEvent[] = beginTurn(made, { id: 'm1', text: 'x', files: [] });
  return {
    made, events,
    hear(...records: JsonRecord[]) {
      const now = records.flatMap((record) => read(made, record));
      for (const event of now) assert.deepEqual(AgentEventSchema.parse(event), event);
      events.push(...now);
      return now;
    },
  };
}
const recorded = (name: string): JsonRecord[] => readFileSync(path.join(import.meta.dirname, 'recordings', `${name}.ndjson`), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
const actsOf = (events: AgentEvent[]) => events.filter((event) => event.type === 'act');

test('a real turn: thoughts, the command with its output, the answer, and what was used of the context', () => {
  const { hear, events } = course();
  hear(...recorded('approved'));
  assert.deepEqual(faultsOf(events), []);
  assert.equal(wordsOf(events), 'done');
  assert.deepEqual(actsOf(events).map(({ act, state }) => [act, state]).at(-1), [{ kind: 'run', command: 'echo hi > a.txt' }, 'ok']);
  assert.deepEqual(events.findLast((event) => event.type === 'used'), {
    type: 'used', model: 'opencode-go/deepseek-v4.1-flash', input: 329, cacheRead: 14592, cacheWritten: 0, output: 3, context: { used: 14924, size: 1_000_000 },
  });
});

test('an edit is one row, with its file at the beginning and its old and new text at the end', () => {
  const { hear, events } = course();
  hear(...recorded('edit'));
  const edits = actsOf(events).filter(({ act }) => act.kind === 'change');
  assert.equal(new Set(edits.map(({ itemId }) => itemId)).size, 1);
  assert.deepEqual(edits[0]!.act, { kind: 'change', files: [{ path: '/scratch/cwd/e.txt', how: 'edit' }] });
  assert.deepEqual(edits.at(-1)!.act, { kind: 'change', files: [{ path: '/scratch/cwd/e.txt', how: 'edit', diff: '@@ -1,2 +1,2 @@\n alpha\n-beta\n+gamma\n', added: 1, removed: 1 }] });
});

test('a goal that OMP keeps by itself says how it stands: set, over its tokens, paused, dropped, and reached', () => {
  const goals = (records: JsonRecord[]) => course().hear(...records).flatMap((event) => (event.type === 'native-goal' ? [[event.text, event.state, event.stands, event.used, event.cap]] : []));
  const [none, winning] = [[null, undefined, undefined, undefined, undefined], ['win', 'budget-limited', 'stuck', 110, 100]];
  assert.deepEqual(goals(recorded('goal')), [
    ['win', 'active', 'at-work', 0, null], ['win', 'active', 'at-work', 110, null], winning, ['win', 'paused', 'paused', 110, 100], winning, none,
    ['finish it', 'active', 'at-work', 0, null], ['finish it', 'active', 'at-work', 110, null], ['finish it', 'complete', 'reached', 110, null],
  ]);
  assert.deepEqual(goals([{ type: 'goal_updated', goal: null }, { type: 'goal_updated', goal: { objective: 'x', status: 'dreaming', tokensUsed: 1 } }]), [none, ['x', 'dreaming', 'unknown', 1, null]]);
});

const edited = (details: object, args: object = { input: '@@:open a.ts\n@@:find\nx\n@@:rep\ny' }) => {
  const { hear } = course();
  hear({ type: 'tool_execution_start', toolCallId: 'e', toolName: 'edit', args });
  return actsOf(hear({ type: 'tool_execution_end', toolCallId: 'e', toolName: 'edit', result: { content: [], details }, isError: false }))[0]!.act;
};

test('an edit of several files names each, one that failed among them does not count, and gaps are gaps', () => {
  assert.deepEqual(edited({ diff: 'all', perFileResults: [
    { path: '/p/a.ts', op: 'update', diff: ' 3|same\n-4|old\n+4|new\n+5|more\n\n 20|far\n-21|gone' },
    { path: '/p/new.ts', op: 'create', diff: '+1|first' }, { path: '/p/old.ts', op: 'delete', diff: '-1|last' }, { path: '/p/bad.ts', isError: true, diff: '' },
  ] }), { kind: 'change', files: [
    { path: '/p/a.ts', how: 'edit', diff: '@@ -3,2 +3,3 @@\n same\n-old\n+new\n+more\n@@ -20,2 +21,1 @@\n far\n-gone\n', added: 2, removed: 2 },
    { path: '/p/new.ts', how: 'new', diff: '@@ -0,0 +1,1 @@\n+first\n', added: 1, removed: 0 },
    { path: '/p/old.ts', how: 'delete', diff: '@@ -1,1 +0,0 @@\n-last\n', added: 0, removed: 1 },
  ] });
});

test('an edit without a result that says what changed keeps the file it was about, and one of which no file can be read its patch', () => {
  assert.deepEqual(edited({}), { kind: 'change', files: [{ path: '/scratch/cwd/a.ts', how: 'edit' }] });
  assert.deepEqual(edited({}, { input: 'odd' }), { kind: 'other', name: 'edit', input: { input: 'odd' } });
});

test('a command that OMP put into the background goes on on its row until its end', () => {
  const { hear, events } = course();
  hear(...recorded('steered').slice(0, 1));
  const rows = recorded('steered');
  const parted = rows.findIndex(({ type }) => type === 'tool_execution_end') + 1;
  hear(...rows.slice(0, parted));
  assert.deepEqual(actsOf(events).map(({ state }) => state), ['running']);
  hear(...rows.slice(parted));
  const [itemId] = actsOf(events).map((event) => event.itemId);
  assert.deepEqual(actsOf(events).filter((event) => event.itemId === itemId).at(-1), { type: 'act', itemId, act: { kind: 'run', command: 'sleep 4' }, state: 'ok', output: { text: '(no output, exit code 0)\n\n[took 4.08s]' } });
});

test('a steered message is told where OMP reads it, and what an agent wrote is never the person', () => {
  const { hear, made } = course();
  const user = (more: object) => ({ type: 'message_start', message: { role: 'user', content: [], ...more } });
  made.steered.push({ message: { id: 'm2', text: 'and bananas', files: [] }, body: {} });
  assert.deepEqual(hear(user({ attribution: 'user' }), user({ attribution: 'agent' }), user({ synthetic: true })), []);
  assert.deepEqual(hear(user({ attribution: 'user', steering: true })), [{ type: 'words', itemId: 'm2', who: 'person', full: 'and bananas' }]);
});

test('compacting shows, whoever began it, and a retry says why', () => {
  const { hear } = course();
  assert.deepEqual(hear({ type: 'auto_compaction_start', reason: 'threshold' }, { type: 'auto_compaction_end', result: { summary: 'S' } }), [{ type: 'folding', on: true }, { type: 'folded', itemId: 'i2', reason: 'full', summary: 'S' }]);
  assert.deepEqual(hear({ type: 'manual_compaction_start' }, { type: 'manual_compaction_end', skipped: true, errorMessage: 'Nothing to compact' }), [{ type: 'folding', on: true }, { type: 'folding', on: false }]);
  assert.deepEqual(hear({ type: 'auto_retry_start', attempt: 1, maxAttempts: 3, delayMs: 2000, errorMessage: 'busy' }), [{ type: 'said', itemId: 'i3', level: 'info', text: 'OMP tries again in 2 s (1 of 3): busy' }]);
  assert.deepEqual(hear({ type: 'notice', level: 'warning', message: 'A server is away' }, { type: 'notice', level: 'info', message: 'x' }), [{ type: 'said', itemId: 'i4', level: 'warning', text: 'A server is away' }]);
});

test('a search of the web that failed is a failure, although OMP says it was none', () => {
  const { hear } = course();
  hear({ type: 'tool_execution_start', toolCallId: 'w', toolName: 'web_search', args: { query: 'tea' } });
  const [over] = actsOf(hear({ type: 'tool_execution_end', toolCallId: 'w', toolName: 'web_search', result: { content: [], details: { error: 'no key' } }, isError: false }));
  assert.deepEqual([over!.act, over!.state], [{ kind: 'search', query: 'tea' }, 'failed']);
});

test('the tools of OMP in the words of the protocol', () => {
  const act = (tool: string, input: object) => actOf(tool, input, desk);
  assert.deepEqual(act('bash', { i: 'Look around', command: 'ls' }), { kind: 'run', command: 'ls', note: 'Look around' });
  assert.deepEqual(act('read', { path: 'a.ts', offset: null }), { kind: 'read', path: '/scratch/cwd/a.ts' });
  assert.deepEqual(act('read', { path: 'a.ts:120-140' }), { kind: 'read', path: '/scratch/cwd/a.ts', from: 120, to: 140 });
  assert.deepEqual(act('read', { path: 'https://x.example/a:1' }), { kind: 'fetch', address: 'https://x.example/a:1' });
  assert.deepEqual(act('grep', { pattern: 'x', path: 'src' }), { kind: 'search', query: 'x', where: '/scratch/cwd/src' });
  assert.deepEqual(act('glob', { path: 'src/**/*.ts' }), { kind: 'search', query: 'src/**/*.ts' });
  assert.deepEqual(act('find', { query: 'where the queue is', path: null }), { kind: 'search', query: 'where the queue is' });
  assert.deepEqual(act('edit', { input: '[src/a.ts#1A2B]\n1:x' }), { kind: 'change', files: [{ path: '/scratch/cwd/src/a.ts', how: 'edit' }] });
  assert.deepEqual(actOf('edit', { i: 'w', path: 'a', old_string: 'x', new_string: 'y' }, { ...desk, textOf: () => 'x\n' }), { kind: 'change', files: [{ path: '/scratch/cwd/a', how: 'edit', diff: '@@ -1,1 +1,1 @@\n-x\n+y\n', added: 1, removed: 1 }] });
  // It writes to its helpers and services by addresses of its own: no file is changed.
  assert.deepEqual(act('write', { i: 'Tell', path: 'agent://Worker', content: 'Go on' }), { kind: 'other', name: 'write', input: { path: 'agent://Worker', content: 'Go on' } });
  assert.deepEqual(act('todo', { i: 'Plan', op: 'init', task: null }), { kind: 'other', name: 'todo', input: { op: 'init' } });
  // There it is a field of the tool itself.
  assert.deepEqual(act('mcp__math_power', { i: 2 }), { kind: 'other', name: 'mcp__math_power', input: { i: 2 } });
});

const chunksOf = (record: object, cuts: number[], chunkId = 'c1') => {
  const bytes = Buffer.from(JSON.stringify(record));
  return [0, ...cuts].map((from, index, all) => ({ type: 'rpc_chunk', chunkId, index, count: all.length, byteLength: bytes.length, data: bytes.subarray(from, all[index + 1]).toString('base64') }));
};

test('a record in pieces is one again, also when a letter was cut in two', () => {
  const heard: JsonRecord[] = [];
  const take = joined((record) => heard.push(record));
  const record = { type: 'x', text: 'đã xong' };
  const inside = Buffer.from('{"type":"x","text":"').length + 1;
  for (const chunk of chunksOf(record, [inside])) take(chunk);
  assert.deepEqual(heard, [record]);
});

test('pieces that break off, do not fit together or are too long are left out, and the next line arrives', () => {
  const heard: JsonRecord[] = [];
  const take = joined((record) => heard.push(record));
  const [first, second] = chunksOf({ type: 'x' }, [3]) as JsonRecord[] as [JsonRecord, JsonRecord];
  const next = { type: 'next' };
  for (const wrong of [[first], [second], [first, first], [first, { ...second, chunkId: 'c2' }], [{ ...first, byteLength: 9 }, { ...second, byteLength: 9 }], [{ ...first, byteLength: 65 * 1024 * 1024 }, second]]) for (const record of [...wrong, next]) take(record);
  assert.deepEqual(heard, Array(6).fill(next));
  for (const chunk of chunksOf({ type: 'x' }, [3])) take(chunk);
  assert.deepEqual(heard.at(-1), { type: 'x' });
});
