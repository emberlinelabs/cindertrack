import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import type { OutsideEvent } from '../../contract.ts';
import { all, seen } from '../../tests/outside-help.ts';
import { opencode } from '../profiles/opencode.ts';
import { newFolder, standIn } from './help.ts';

const session = 'ses_1';
let clock = 1_000;
const message = (type: string, more: object) => ({ id: `msg_${(clock += 1000)}`, time: { created: clock }, type, ...more });
const person = (text: string, files: object[] = []) => message('user', { text, files });
const says = (...content: object[]) => message('assistant', { model: { id: 'small', providerID: 'house' }, content });
const text = (one: string) => ({ type: 'text', text: one });
const tool = (id: string, name: string, state: object) => ({ type: 'tool', id, name, state });
const idle = (outcome = 'succeeded') => message('idle', { outcome });
const picture = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/** What the app reads of this session, whose folder is gone. */
async function read(messages: object[] | null): Promise<OutsideEvent[]> {
  const { adapter, home } = standIn(opencode, 'opencode');
  if (messages) writeFileSync(path.join(home, `export-${session}.json`), JSON.stringify({ info: { id: session, location: { directory: '/work/gone' } }, messages }));
  process.env.STAND_IN_HOME = home;
  try {
    return await all(adapter.readOutside!({ agentSession: session, folder: path.join(newFolder(), 'gone'), title: null, named: false, file: '', size: 0, createdAt: 1, changedAt: 9 }));
  } finally {
    delete process.env.STAND_IN_HOME;
  }
}

test('a chat of OpenCode whose folder is gone is read from its export, with the times of each message', async () => {
  const messages = [
    message('agent-switched', { agent: 'build' }),
    person('Do it', [{ data: picture, mime: 'image/png', name: 'image' }, { mime: 'application/pdf', name: 'plan.pdf' }]),
    says({ type: 'reasoning', text: 'Hm' }, tool('c1', 'edit', {
      status: 'completed', input: { path: 'a.txt', oldString: 'two', newString: 'three' }, content: [text('Edited a.txt')],
      metadata: { files: [{ file: 'a.txt', patch: 'Index: a.txt\n====\n--- a.txt\n+++ a.txt\n@@ -1,2 +1,2 @@\n one\n-two\n+three\n' }] },
    })),
    says(tool('c2', 'shell', { status: 'completed', input: { command: 'false' }, content: [text('Exit code: 1')], metadata: { exit: 1 } }), tool('c3', 'read', { status: 'error', input: { path: 'b' }, error: { message: 'File not found: b' } })),
    says(text('Did it.')),
    idle(),
    message('synthetic', { text: '<background-result>' }),
    says(text('A helper is done.')),
    idle(),
    person('Again'),
    says(tool('c4', 'shell', { status: 'running', input: { command: 'sleep 9' } })),
    idle('interrupted'),
    person('Once more'),
    { ...says(), error: { type: 'provider.limit', message: 'No more' } },
    idle('failed'),
    message('compaction', { status: 'completed', summary: '## Objective' }),
    message('novelty', { note: 'x' }),
  ];
  const events = await read(messages);
  assert.deepEqual(seen(events), [
    'person: Do it\n[plan.pdf]\n[image/png]', 'thought', 'change ok', 'run ok', 'read failed', 'agent: Did it.', 'done', 'agent: A helper is done.', 'done',
    'person: Again', 'run failed', 'stopped', 'person: Once more', 'failed', 'folded', 'other ok', 'stopped',
  ]);
  const told = events.map(({ event }) => event);
  assert.equal(told.find((event) => event.type === 'folded')!.summary, '## Objective');
  const [first] = told.filter((event) => event.type === 'words');
  assert.deepEqual(first!.files, [{ name: 'image.png', mime: 'image/png', path: `data:image/png;base64,${picture}`, bytes: 70 }]);
  const change = told.find((event) => event.type === 'act' && event.act.kind === 'change' && event.state === 'ok');
  assert.deepEqual(change?.type === 'act' && change.act, { kind: 'change', files: [{ path: '/work/gone/a.txt', how: 'edit', diff: '@@ -1,2 +1,2 @@\n one\n-two\n+three', added: 1, removed: 1 }] });
  assert.equal(events.find(({ event }) => event.type === 'words')!.at, 3_000);
  assert.deepEqual(told.flatMap((event) => (event.type === 'turn-over' && event.error ? [event.error] : [])), [{ code: 'provider.limit', text: 'No more' }]);
  // Read again, each row is the same row.
  const ids = (some: OutsideEvent[]) => some.flatMap(({ event }) => ('itemId' in event ? [event.itemId] : []));
  assert.deepEqual(ids(await read(messages)), ids(events));
});

test('without an export and without its folder a chat of OpenCode is gone', async () => {
  await assert.rejects(read(null), { code: 'gone' });
});

test('what each turn has used comes with its past: the cache beside the input, the thoughts in the output', async () => {
  // As OpenCode 2.6 prints it.
  const answer = (input: number, output: number, reasoning: number, read: number) => ({ ...says(text('x')), tokens: { input, output, reasoning, cache: { read, write: 0 } } });
  const events = await read([person('One'), answer(20, 5, 3, 100), answer(10, 2, 0, 120), idle(), person('Two'), answer(7, 1, 0, 0)]);
  assert.deepEqual(events.flatMap(({ event }) => (event.type === 'used' ? [event] : [])), [
    { type: 'used', model: 'house/small', input: 30, output: 10, cacheRead: 220, cacheWritten: 0 },
    { type: 'used', model: 'house/small', input: 7, output: 1, cacheRead: 0, cacheWritten: 0 },
  ]);
  assert.deepEqual(seen(events), ['person: One', 'agent: x', 'agent: x', 'done', 'person: Two', 'agent: x', 'stopped']);
});
