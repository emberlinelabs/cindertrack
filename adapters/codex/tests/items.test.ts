import assert from 'node:assert/strict';
import { test } from 'node:test';

import { bareCommand, cut, diffOf, meaningOf } from '../items.ts';

const noPictures = () => null;
const meaning = (item: object) => meaningOf({ id: 'i', ...item }, noPictures);

test('a command is shown without the shell around it, but only when nothing gets lost', () => {
  assert.equal(bareCommand(`/bin/zsh -lc 'echo x > a.txt'`), 'echo x > a.txt');
  assert.equal(bareCommand(`/bin/bash -lc 'echo '\\''hi'\\'''`), `echo 'hi'`);
  assert.equal(bareCommand(`bash -c "echo \\"a\\" \\$HOME"`), 'echo "a" $HOME');
  assert.equal(bareCommand('/bin/zsh -lc ls'), 'ls');
  for (const whole of [`/bin/zsh -lc 'ls' extra`, `/bin/zsh -lc 'open`, `git commit -m 'a'`, `python -c 'x'`, `/bin/zsh -lc 'a'; rm b`, `/bin/zsh -lc a;rm`]) assert.equal(bareCommand(whole), whole);
});

test('the four ways a file changes, with a diff that says so', () => {
  const act = (change: object) => {
    const read = meaning({ type: 'fileChange', status: 'completed', changes: [change] });
    assert.ok(read.kind === 'act' && read.act.kind === 'change');
    return read.act.files[0];
  };
  assert.deepEqual(act({ path: '/p/a', kind: { type: 'add' }, diff: 'one\ntwo\n' }), { path: '/p/a', how: 'new', diff: '@@ -0,0 +1,2 @@\n+one\n+two', added: 2, removed: 0 });
  assert.deepEqual(act({ path: '/p/a', kind: { type: 'delete' }, diff: 'one\n' }), { path: '/p/a', how: 'delete', diff: '@@ -1,1 +0,0 @@\n-one', added: 0, removed: 1 });
  assert.deepEqual(act({ path: '/p/a', kind: { type: 'update', move_path: '/p/b' }, diff: '@@ -1,2 +1,2 @@\n one\n-two\n+TWO\n\n\nMoved to: /p/b' }), { path: '/p/b', from: '/p/a', how: 'move', diff: '@@ -1,2 +1,2 @@\n one\n-two\n+TWO', added: 1, removed: 1 });
  assert.equal(act({ path: '/p/a', kind: { type: 'update', move_path: null }, diff: '@@ -1 +1 @@\n-a\n+b\n' })!.how, 'edit');
  assert.equal(act({ path: '/p/a', kind: { type: 'chmod' }, diff: '' })!.how, 'edit');
  assert.deepEqual(diffOf('add', ''), { diff: '', added: 0, removed: 0 });
});

test('a long text loses its middle, never half a letter, and says how much', () => {
  assert.deepEqual(cut('short'), { text: 'short' });
  const { text, cut: missing } = cut('🪵'.repeat(40_000));
  assert.ok(Buffer.byteLength(text) <= 64 * 1024);
  assert.ok(!Buffer.from(text).toString().includes('\uFFFD'));
  assert.equal(text.replace('\n…\n', '').length + missing!, 80_000);
});

test('the end of a command: what came out, its number, and a refusal is not a failure', () => {
  const command = { type: 'commandExecution', command: '/bin/zsh -lc ls', cwd: '/p', processId: '7' };
  assert.deepEqual(meaning({ ...command, status: 'inProgress', aggregatedOutput: null, exitCode: null }), {
    kind: 'act', act: { kind: 'run', command: 'ls', folder: '/p' }, state: 'running', processId: '7',
  });
  assert.deepEqual(meaning({ ...command, status: 'failed', aggregatedOutput: 'no\n', exitCode: 2 }), {
    kind: 'act', act: { kind: 'run', command: 'ls', folder: '/p' }, state: 'failed', output: { text: 'no\n', exitCode: 2 }, processId: '7',
  });
  const declined = meaning({ ...command, status: 'declined' });
  assert.equal(declined.kind === 'act' && declined.state, 'refused');
});

test('other tools keep their name, what went in and what came out', () => {
  assert.deepEqual(meaning({ type: 'mcpToolCall', server: 's', tool: 't', status: 'completed', arguments: { a: 1 }, result: { content: [{ type: 'text', text: 'x' }, { type: 'text', text: 'y' }] }, error: null }), {
    kind: 'act', act: { kind: 'other', name: 's.t', input: { a: 1 } }, state: 'ok', output: { text: 'x\ny' },
  });
  assert.deepEqual(meaning({ type: 'mcpToolCall', server: 's', tool: 't', status: 'failed', arguments: {}, result: null, error: { message: 'broken' } }), {
    kind: 'act', act: { kind: 'other', name: 's.t', input: {} }, state: 'failed', output: { text: 'broken' },
  });
  assert.deepEqual(meaning({ type: 'webSearch', query: 'q', action: { type: 'openPage', url: 'https://a.b' } }), { kind: 'act', act: { kind: 'fetch', address: 'https://a.b' }, state: null });
  assert.deepEqual(meaning({ type: 'webSearch', query: 'q', action: null }), { kind: 'act', act: { kind: 'search', query: 'q' }, state: null });
  assert.deepEqual(meaning({ type: 'imageView', path: '/p/a.png' }), { kind: 'act', act: { kind: 'read', path: '/p/a.png' }, state: null });
});

test('a picture Codex made comes with the prompt it was drawn from', () => {
  const picture = { name: 'a.png', mime: 'image/png', path: '/x/a.png', bytes: 3 };
  const read = meaningOf({ id: 'i', type: 'imageGeneration', status: 'completed', revisedPrompt: 'a cat', savedPath: '/x/a.png', result: '' }, (from) => (assert.deepEqual(from, { id: 'i', path: '/x/a.png' }), picture));
  assert.deepEqual(read, { kind: 'act', act: { kind: 'other', name: 'imageGeneration', input: { prompt: 'a cat' } }, state: 'ok', output: { pictures: [picture] } });
});

test('a kind nobody knows, or a known one in a new shape, is shown by its name and fields', () => {
  assert.deepEqual(meaning({ type: 'teleport', to: 'café', status: 'failed' }), { kind: 'act', act: { kind: 'other', name: 'teleport', input: { to: 'café', status: 'failed' } }, state: 'failed' });
  assert.deepEqual(meaning({ type: 'commandExecution', command: ['ls'] }), { kind: 'act', act: { kind: 'other', name: 'commandExecution', input: { command: ['ls'] } }, state: null });
});
