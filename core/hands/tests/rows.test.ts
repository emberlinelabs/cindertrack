import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AgentEvent } from '../../../protocol/events.ts';
import { handsRows } from '../rows.ts';

const told = (name: string, input: unknown, state: 'running' | 'ok' | 'failed' = 'ok', text?: string): AgentEvent => ({ type: 'act', itemId: 'a', act: { kind: 'other', name, input }, state, ...(text !== undefined && { output: { text } }) });

test('a call of one of our tools is shown as what it was over there', () => {
  const rows = handsRows(() => '/home/x/app');
  const input = { path: 'a.ts', old_string: 'one', new_string: 'two' };
  const act = { kind: 'change' as const, files: [{ path: 'a.ts', how: 'edit' as const, diff: '-one\n+two', added: 1, removed: 1 }] };
  // Before it is done only its own words are there.
  assert.deepEqual(rows.asItWas('c', told('mcp__cindertrack__remote_edit', input, 'running')), { type: 'act', itemId: 'a', act: { kind: 'change', files: [{ path: '/home/x/app/a.ts', how: 'edit' }] }, state: 'running' });
  rows.did('c', 'remote_edit', input, { act });
  for (const name of ['mcp__cindertrack__remote_edit', 'cindertrack.remote_edit', 'cindertrack_remote_edit', 'remote_edit']) {
    const its = rows.asItWas('c', told(name, { new_string: 'two', old_string: 'one', path: 'a.ts' }, 'ok', 'Changed "a.ts" from line 1 on.'));
    assert.deepEqual([(its as { act: unknown }).act, (its as { output?: unknown }).output], [{ ...act, files: [{ ...act.files[0], path: '/home/x/app/a.ts' }] }, undefined], name);
  }
  assert.deepEqual((rows.asItWas('another', told('remote_edit', input, 'failed', 'no')) as { output: unknown }).output, { text: 'no' });
});

test('a command has its output and its code, also after a restart in which it was forgotten', () => {
  const rows = handsRows(() => '/home/x/app');
  const input = { command: 'npm test', folder: 'web' };
  const act = { kind: 'run' as const, command: 'npm test', folder: '/home/x/app/web' };
  rows.did('c', 'remote_run', input, { act, output: { text: 'red\n', exitCode: 1 } });
  const row = (chatId: string) => { const { act, output } = rows.asItWas(chatId, told('mcp__cindertrack__remote_run', input, 'failed', 'Exit code 1 after 3 s.\nred\n')) as Extract<AgentEvent, { type: 'act' }>; return [act, output]; };
  assert.deepEqual(row('c'), [act, { text: 'red\n', exitCode: 1 }]);
  assert.deepEqual(row('d'), [act, { text: 'red\n', exitCode: 1 }]);
  // One that tells it as a command of its own.
  assert.deepEqual(rows.asItWas('c', { type: 'act', itemId: 'a', act: { kind: 'run', command: 'npm test' }, state: 'ok' }), { type: 'act', itemId: 'a', act, state: 'ok', output: { text: 'red\n', exitCode: 1 } });
});

test('where the agent asks for a call itself, the question is about what would be done over there', () => {
  const asks = (name: string): AgentEvent => ({ type: 'ask', askId: 'q', ask: { kind: 'permission', act: { kind: 'other', name, input: { command: 'npm test' } }, fields: [], choices: [{ id: 'y', allows: true, lasts: 'once' }] } });
  const its = handsRows(() => '/home/x/app').asItWas('c', asks('mcp__cindertrack__remote_run'));
  assert.deepEqual((its as Extract<AgentEvent, { type: 'ask' }>).ask, { ...(asks('') as { ask: object }).ask, act: { kind: 'run', command: 'npm test', folder: '/home/x/app' } });
  assert.deepEqual(handsRows(() => '/home/x/app').asItWas('c', asks('mcp__other__run')), asks('mcp__other__run'));
});

test('everything else stays as the agent told it', () => {
  const rows = handsRows(() => '/home/x/app');
  for (const event of [told('mcp__cindertrack__helper_start', { task: 'x' }), told('mcp__other__remote_control', {}), { type: 'thought', itemId: 't', add: 'x' } as AgentEvent]) assert.deepEqual(rows.asItWas('c', event), event);
  const here = told('remote_run', { command: 'x' });
  assert.deepEqual(handsRows(() => null).asItWas('c', here), here, 'a chat of this computer has no such tool');
});
