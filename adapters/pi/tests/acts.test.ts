import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ActSchema } from '../../../protocol/events.ts';
import { actDone, actOf, diffOf, outputOf } from '../acts.ts';

const files: Record<string, string | undefined> = { '/p/a.txt': 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\n', '/p/big': undefined };
const desk = { folder: '/p', home: '/h', textOf: (place: string) => (place in files ? files[place] : null) };
const act = (tool: string, input: unknown) => ActSchema.parse(actOf(tool, input, desk));

test('each of Pi’s tools is what it means to a person', () => {
  assert.deepEqual(act('bash', { command: 'ls', timeout: 5 }), { kind: 'run', command: 'ls' });
  assert.deepEqual(act('read', { path: '@~/x', offset: 10, limit: 5 }), { kind: 'read', path: '/h/x', from: 10, to: 14 });
  assert.deepEqual(act('ls', {}), { kind: 'read', path: '/p' });
  assert.deepEqual(act('grep', { pattern: 'a.b', path: 'src' }), { kind: 'search', query: 'a.b', where: '/p/src' });
  assert.deepEqual(act('mcp__docs__search', { q: 1 }), { kind: 'other', name: 'mcp__docs__search', input: { q: 1 } });
  assert.deepEqual(act('read', 'nonsense'), { kind: 'other', name: 'read', input: 'nonsense' });
});

test('a new file is shown whole, one written over with what changes, one that cannot be read without a diff', () => {
  assert.deepEqual(act('write', { path: 'new', content: 'a\nb' }), {
    kind: 'change', files: [{ path: '/p/new', how: 'new', diff: '@@ -0,0 +1,2 @@\n+a\n+b\n\\ No newline at end of file\n', added: 2, removed: 0 }],
  });
  assert.deepEqual(act('write', { path: 'a.txt', content: files['/p/a.txt']!.replace('five', 'FIVE') }), {
    kind: 'change', files: [{ path: '/p/a.txt', how: 'edit', diff: '@@ -2,7 +2,7 @@\n two\n three\n four\n-five\n+FIVE\n six\n seven\n eight\n', added: 1, removed: 1 }],
  });
  assert.deepEqual(act('write', { path: 'big', content: 'x' }), { kind: 'change', files: [{ path: '/p/big', how: 'edit' }] });
  assert.deepEqual(diffOf('a\n', 'a\n'), { diff: '', added: 0, removed: 0 });
});

test('all edits of one call are shown, and Pi’s own patch takes their place', () => {
  const change = act('edit', { path: 'a.txt', edits: [{ oldText: 'seven', newText: '7' }, { oldText: 'one', newText: '1' }] });
  assert.ok(change.kind === 'change');
  assert.match(change.files[0]!.diff!, /\n-seven\n[^]*\+1\n[^]*\+7\n/);
  const patch = '--- a.txt\n+++ a.txt\n@@ -1,1 +1,1 @@\n-one\n+1\n@@ -7,1 +7,1 @@\n-seven\n+7\n';
  assert.deepEqual(actDone(change, { details: { patch } }), {
    kind: 'change', files: [{ path: '/p/a.txt', how: 'edit', diff: patch.slice(patch.indexOf('@@')), added: 2, removed: 2 }],
  });
  assert.deepEqual(act('edit', { path: 'a.txt', edits: [{ oldText: 'nine', newText: '9' }] }), { kind: 'change', files: [{ path: '/p/a.txt', how: 'edit' }] });
});

test('output: exit code, the middle cut out, a picture that was read', () => {
  const run = act('bash', { command: 'x' });
  const text = (value: string) => ({ content: [{ type: 'text', text: value }] });
  assert.deepEqual(outputOf(run, { ...text('hi\n\n\nCommand exited with code 3'), structuredContent: { output: 'hi\n', exit_code: 3 } }, false), { text: 'hi\n', exitCode: 3 });
  assert.deepEqual(outputOf(run, text('hi\n\nCommand exited with code 4'), false), { text: 'hi\n\nCommand exited with code 4', exitCode: 4 });
  assert.equal(outputOf(run, { content: [] }, true), undefined);
  const long = outputOf(run, text('🌱'.repeat(100_000)), false)!;
  assert.equal(long.text!.length - 3 + long.cut!, 200_000);
  assert.ok(long.text!.isWellFormed());
  const tail = outputOf(run, text(`${'x'.repeat(20_000)}end`), true)!;
  assert.ok(tail.text!.endsWith('end') && tail.text!.length === 8192 && tail.cut === 20_003 - 8192);
  const picture = { content: [{ type: 'text', text: 'Read image' }, { type: 'image', mimeType: 'image/png', data: 'AAAA' }] };
  assert.deepEqual(outputOf(act('read', { path: 'a.png' }), picture, false)?.pictures, [{ name: 'a.png', mime: 'image/png', path: '/p/a.png', bytes: 3 }]);
});
