import assert from 'node:assert/strict';
import { test } from 'node:test';

import { choicesOf, settingsOf } from '../models.ts';

const model = (options: object[]) => ({ configOptions: [{ id: 'm', name: 'Model', category: 'model', type: 'select', currentValue: 'a', options }] }) as unknown as Parameters<typeof settingsOf>[0];
const makersOf = async (options: object[]) => (await choicesOf(settingsOf(model(options)), async () => settingsOf(model(options)))).map(({ label, maker }) => [label, maker]);

test('who serves a model is told apart from its name, by its group or by what stands before the "/"', async () => {
  assert.deepEqual(await makersOf([{ value: 'a', name: 'OpenCode Go/Hy4.1 flash' }, { value: 'b', name: 'Open Router / meta/Llama 5' }, { value: 'c', name: 'Big Pickle' }]), [
    ['OpenCode Go/Hy4.1 flash', 'OpenCode Go'], ['Open Router / meta/Llama 5', 'Open Router'], ['Big Pickle', undefined],
  ]);
  assert.deepEqual(await makersOf([{ group: 'g', name: 'Google', options: [{ value: 'a', name: 'Gemini 4' }] }]), [['Gemini 4', 'Google']]);
});
