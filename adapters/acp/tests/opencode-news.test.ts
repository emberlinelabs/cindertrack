import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Fields } from '../profile.ts';
import { questionOf } from '../asks.ts';
import { answerOf, requestOf, updatesOf, type Called } from '../profiles/opencode-news.ts';

const fields = [
  { key: 'q0', title: 'Colour', description: 'Which colour?', type: 'string', options: [{ value: 'Red', label: 'Red', description: 'warm' }], custom: true },
  { key: 'q1', title: 'Sizes', type: 'multiselect', options: [{ value: 'S', label: 'Small' }, { value: 'L', label: 'Large' }], custom: true },
  { key: 'q2', title: 'How many', type: 'integer' }, { key: 'q3', title: 'Now', type: 'boolean' }, { key: 'q4', type: 'string', hidden: true, default: 'kept' },
];
const form = (more: Fields[] = []): Fields => ({ id: 'frm_1', title: 'Questions', fields: [...fields, ...more] });

test('a form of OpenCode is a question of the chat, and each answer goes back into its field', () => {
  const { ask, reply } = questionOf(requestOf(form()) as never, 'OpenCode')!;
  assert.ok(ask.kind === 'question');
  assert.deepEqual(ask.questions.map(({ id, text, many, free, options }) => [id, text, many, free, options.map(({ label }) => label)]), [
    ['q0', 'Which colour?', false, true, ['Red']], ['q1', 'Sizes', true, true, ['Small', 'Large']], ['q2', 'How many', false, true, []], ['q3', 'Now', false, false, ['Yes', 'No']],
  ]);
  const said = (replies: Fields) => answerOf(form(), (reply({ kind: 'replies', replies } as never) as unknown as { content: Fields }).content);
  assert.deepEqual(said({ q0: { options: ['Red'] }, q1: { options: ['S'], text: 'XL' }, q2: { options: [], text: '3' }, q3: { options: ['false'] } }), { q0: 'Red', q1: ['S', 'XL'], q2: 3, q3: false, q4: 'kept' });
  assert.deepEqual(said({ q0: { options: [], text: 'green' } }), { q0: 'green', q4: 'kept' });
});

test('what only its own program can show is no question of the chat', () => {
  for (const odd of [{ key: 'x', type: 'external', url: 'https://quay.example' }, { key: 'x', type: 'string', when: [{ key: 'q3', op: 'eq', value: true }] }, { key: 'x', type: 'string', hidden: true, required: true }]) {
    assert.equal(requestOf(form([odd])), null, JSON.stringify(odd));
  }
  assert.equal(requestOf({ id: 'frm_1', title: 'x', fields: [] }), null);
});

test('a call is known by its name from its first letter to its end, and an odd event says nothing', () => {
  const calls = new Map<string, Called>();
  const told = (type: string, data: Fields) => updatesOf({ type, created: 0, data }, calls, (id) => `ses:${id}`, '/work') as Fields[];
  assert.deepEqual(told('session.tool.input.started', { id: 'c1', name: 'edit' }), []);
  assert.deepEqual(told('session.tool.called', { id: 'c1', input: { path: 'a' } }).map(({ toolCallId, kind, status }) => [toolCallId, kind, status]), [['ses:c1', 'edit', 'in_progress']]);
  const patch = '--- a\n+++ a\n@@ -1 +1 @@\n-one\n+two\n';
  const [end, ...others] = told('session.tool.success', { id: 'c1', content: [{ type: 'text', text: 'ok' }], metadata: { files: [{ file: 'a', patch }] } });
  assert.deepEqual([end!.status, end!.content, others], ['completed', [{ type: 'content', content: { type: 'text', text: 'ok' } }, { type: 'diff', path: '/work/a', oldText: 'one\n', newText: 'two\n' }], []]);
  assert.equal(calls.size, 0);
  assert.equal(told('session.tool.failed', { id: 'c2', error: { message: 'no' } })[0]!.status, 'failed');
  assert.deepEqual(told('session.of.tomorrow', { id: 'c3' }), []);
});
