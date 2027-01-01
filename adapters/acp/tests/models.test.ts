import assert from 'node:assert/strict';
import { test } from 'node:test';

import { choicesOf, settingsOf, settle } from '../models.ts';
import { copilot } from '../profiles/copilot.ts';

const model = (options: object[]) => ({ configOptions: [{ id: 'm', name: 'Model', category: 'model', type: 'select', currentValue: 'a', options }] }) as unknown as Parameters<typeof settingsOf>[0];
const makersOf = async (options: object[]) => (await choicesOf(settingsOf(model(options)), async () => settingsOf(model(options)))).map(({ label, maker }) => [label, maker]);

test('who serves a model is told apart from its name, by its group or by what stands before the "/"', async () => {
  assert.deepEqual(await makersOf([{ value: 'a', name: 'OpenCode Go/Hy4.1 flash' }, { value: 'b', name: 'Open Router / meta/Llama 5' }, { value: 'c', name: 'Big Pickle' }]), [
    ['OpenCode Go/Hy4.1 flash', 'OpenCode Go'], ['Open Router / meta/Llama 5', 'Open Router'], ['Big Pickle', undefined],
  ]);
  assert.deepEqual(await makersOf([{ group: 'g', name: 'Google', options: [{ value: 'a', name: 'Gemini 4' }] }]), [['Gemini 4', 'Google']]);
});

test('a leave of its own is set only where the permission needs another one, and is missed only then', async () => {
  const options = (permission: 'ask' | 'auto' | 'free') => ({ model: null, effort: null, permission, fast: false });
  const mode = copilot.modes!.ask!;
  const option = (id: string, category: string, now: string, offers: string[]) => ({ id, name: id, category, type: 'select', currentValue: now, options: offers.map((value) => ({ value, name: value })) });
  const told = (...more: object[]) => settingsOf({ configOptions: [option('mode', 'mode', mode, [mode]), ...more] } as unknown as Parameters<typeof settingsOf>[0]);
  const leave = (now: string, offers: string[]) => told(option('allow_all', 'permissions', now, offers));
  const setBy = async (settings: ReturnType<typeof settingsOf>, permission: 'ask' | 'auto' | 'free') => {
    const set: string[] = [];
    await settle(settings, options(permission), {}, copilot, async (_, value) => { set.push(value); return settings; });
    return set;
  };
  const all = ['off', 'auto', 'on'];
  assert.deepEqual([await setBy(leave('off', all), 'auto'), await setBy(leave('on', all), 'free'), await setBy(leave('off', all), 'ask')], [['auto'], ['off'], []]);
  assert.deepEqual(await setBy(told(), 'ask'), [], 'an organization may have taken it away');
  await assert.rejects(setBy(told(), 'auto'), { code: 'no-permission' });
});
