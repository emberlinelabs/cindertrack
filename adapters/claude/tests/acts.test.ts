import assert from 'node:assert/strict';
import { test } from 'node:test';

import { actOf, changedAct, outputOf } from '../acts.ts';

test('tools become acts by what they mean', () => {
  assert.deepEqual(actOf('Bash', { command: 'ls', description: 'Lists', timeout: 5 }), { kind: 'run', command: 'ls', note: 'Lists' });
  assert.deepEqual(actOf('Read', { file_path: '/a', offset: 10, limit: 5 }), { kind: 'read', path: '/a', from: 10, to: 14 });
  assert.deepEqual(actOf('Grep', { pattern: 'x', path: 'src' }), { kind: 'search', query: 'x', where: 'src' });
  assert.deepEqual(actOf('WebSearch', { query: 'x' }), { kind: 'search', query: 'x' });
  assert.deepEqual(actOf('WebFetch', { url: 'https://a.b/c?d', prompt: 'p' }), { kind: 'fetch', address: 'https://a.b/c?d' });
  assert.deepEqual(actOf('Agent', { description: 'Look', prompt: 'at it', subagent_type: 'Explore', model: 'haiku', effort: 'low' }), {
    kind: 'helper', title: 'Look', wish: 'at it', agent: 'Explore', model: 'haiku', effort: 'low',
  });
});

test('a tool nobody knows, or a known one with an input nobody knows, is kept whole', () => {
  assert.deepEqual(actOf('Teleport', { to: 'café' }), { kind: 'other', name: 'Teleport', input: { to: 'café' } });
  assert.deepEqual(actOf('mcp__a__b', {}), { kind: 'other', name: 'mcp__a__b', input: {} });
  assert.deepEqual(actOf('Bash', { script: 'ls' }), { kind: 'other', name: 'Bash', input: { script: 'ls' } });
});

test('a change shows its difference at once, and the true place once it is made', () => {
  const act = actOf('Edit', { file_path: '/a', old_string: 'two', new_string: 'three\nfour' });
  assert.deepEqual(act, { kind: 'change', files: [{ path: '/a', how: 'edit', diff: '@@ -1,1 +1,2 @@\n-two\n+three\n+four', added: 2, removed: 1 }] });
  const patch = [{ oldStart: 7, oldLines: 2, newStart: 7, newLines: 3, lines: [' one', '-two', '+three', '+four'] }];
  assert.deepEqual(changedAct(act, { filePath: '/a', structuredPatch: patch }), {
    kind: 'change', files: [{ path: '/a', how: 'edit', diff: '@@ -7,2 +7,3 @@\n one\n-two\n+three\n+four', added: 2, removed: 1 }],
  });
});

test('writing a file over is an edit once the result says so; a new one stays new', () => {
  const act = actOf('Write', { file_path: '/a', content: 'x\n' });
  assert.deepEqual(act, { kind: 'change', files: [{ path: '/a', how: 'new', diff: '@@ -0,0 +1,1 @@\n+x', added: 1, removed: 0 }] });
  assert.deepEqual(changedAct(act, { type: 'create', structuredPatch: [] }), act);
  const over = changedAct(act, { type: 'update', structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-y', '+x'] }] });
  assert.deepEqual(over, { kind: 'change', files: [{ path: '/a', how: 'edit', diff: '@@ -1,1 +1,1 @@\n-y\n+x', added: 1, removed: 1 }] });
});

test('an output is cut in the middle, says how much is missing, and cuts no letter in two', () => {
  const long = '🌧'.repeat(50_000);
  const { text, cut } = outputOf('Bash', { content: long }, undefined)!;
  assert.ok(text!.length <= 64 * 1024 + 3 && text!.isWellFormed());
  assert.equal(text!.length - 3 + cut!, long.length);
});

test('the exit code of a command, and the words made for Claude left out', () => {
  assert.deepEqual(outputOf('Bash', { content: 'hi' }, { stdout: 'hi', stderr: '' }), { text: 'hi', exitCode: 0 });
  assert.deepEqual(outputOf('Bash', { content: 'Exit code 3\nno', is_error: true }, 'Error: Exit code 3\nno'), { text: 'no', exitCode: 3 });
  assert.deepEqual(outputOf('Bash', { content: '<persisted-output>Output too large' }, { stdout: 'all', stderr: 'of it' }), { text: 'all\nof it', exitCode: 0 });
  assert.deepEqual(outputOf('Bash', { content: '(Bash completed with no output)' }, undefined), { exitCode: 0 });
  assert.deepEqual(outputOf('Bash', { content: 'Output is being written to: /x' }, { stdout: '', backgroundTaskId: 'b' }), { text: 'Output is being written to: /x' });
  assert.deepEqual(outputOf('X', { content: '<tool_use_error>No such tool</tool_use_error>', is_error: true }, ''), { text: 'No such tool' });
  assert.deepEqual(outputOf('X', { content: 'a<system-reminder>secret</system-reminder>b' }, undefined), { text: 'ab' });
  assert.deepEqual(outputOf('Edit', { content: 'The file /a has been updated.' }, {}), undefined);
});

test('a helper gives its report, not the frame around it; a picture gives its path, not its bytes', () => {
  assert.deepEqual(outputOf('Agent', { content: 'frame' }, { status: 'completed', content: [{ type: 'text', text: 'report' }] }), { text: 'report' });
  const picture = { type: 'image', source: { type: 'base64', data: 'AAAA', media_type: 'image/png' } };
  assert.deepEqual(outputOf('Read', { content: [picture] }, { type: 'image', file: { type: 'image/png', originalSize: 3 } }, { file_path: '/p/a.png' }), {
    pictures: [{ name: 'a.png', mime: 'image/png', path: '/p/a.png', bytes: 3 }],
  });
  assert.deepEqual(outputOf('mcp__a__b', { content: [picture, { type: 'text', text: 'seen' }] }, undefined), { text: '[image/png]\nseen' });
});
