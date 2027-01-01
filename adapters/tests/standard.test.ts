import assert from 'node:assert/strict';
import { test } from 'node:test';

import { modelsOf } from '../codex/models.ts';
import type { Rpc } from '../codex/rpc.ts';
import { choicesOf } from '../pi/models.ts';

const told = (models: { id: string; defaultEffort: string | null; isStandard?: true }[]) => models.map(({ id, defaultEffort, isStandard }) => [id, defaultEffort, isStandard]);

test('Codex: the model it takes by itself has the effort of the person’s own file, where it knows that one', async () => {
  const one = (model: string, isDefault: boolean) => ({ model, displayName: model, isDefault, defaultReasoningEffort: 'medium', supportedReasoningEfforts: ['low', 'medium', 'high'].map((reasoningEffort) => ({ reasoningEffort })) });
  const codexWith = (config: object) => ({ request: async (method: string) => (method === 'config/read' ? { config } : { data: [one('a', true), one('b', false)] }) }) as unknown as Rpc;
  assert.deepEqual(told(await modelsOf(codexWith({ model_reasoning_effort: 'high' }))), [['a', 'high', true], ['b', 'medium', undefined]]);
  assert.deepEqual(told(await modelsOf(codexWith({ model: 'b', model_reasoning_effort: 'unheard' }))), [['a', 'medium', undefined], ['b', 'medium', true]]);
});

test('Pi and OMP: only of the model they take by themselves is it known which effort that is', () => {
  const models = ['a', 'b'].map((id) => ({ id, provider: 'house', name: id })) as unknown as Parameters<typeof choicesOf>[0];
  assert.deepEqual(told(choicesOf(models, { model: 'house/b', effort: 'high' }, () => ['low', 'high'])), [['house/a', null, undefined], ['house/b', 'high', true]]);
});
