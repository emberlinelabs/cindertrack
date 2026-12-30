import type { TestContext } from 'node:test';

import type { Way } from '../../../protocol/goals.ts';
import { world } from '../../goals/tests/help.ts';
import { deskOf, type Answer, type Helpers, type Ports } from '../tools.ts';

/** The tools over real goals. Helpers are only written down. */
export function deskWorld(t: TestContext, way: Partial<Way> = {}, more: Parameters<typeof world>[1] = {}) {
  const all = world(t, more);
  // Surfaces have tests of their own; here they would only be three more names in each list.
  all.settings.change('p', { surfaces: false, ...way });
  const asked: { chatId: string; input: unknown; gone?: AbortSignal }[] = [];
  const done: Answer = { ok: true, text: 'Done.' };
  const answers: { wait: Promise<Answer> } = { wait: Promise.resolve({ ok: true, text: 'It ended.' }) };
  const helpers: Helpers = {
    atWork: () => [],
    async start(chatId, input) {
      asked.push({ chatId, input });
      return { ok: true, text: 'It runs.' };
    },
    async look(chatId, input) {
      asked.push({ chatId, input });
      return { ok: true, text: 'It works.' };
    },
    wait(chatId, input, gone) {
      asked.push({ chatId, input, gone });
      return answers.wait;
    },
  };
  const surfaces = { put: async () => done, change: async () => done, wait: async () => done };
  /** Pictures there are, by the path an agent writes; what was kept of them. */
  const kept: string[] = [];
  const pictures: Ports['pictures'] = {
    keep(chatId, path) {
      if (!path.endsWith('.png')) return null;
      kept.push(`${chatId} ${path}`);
      return { name: path, mime: path.includes('.svg') ? 'image/svg+xml' : 'image/png', path: `/files/${chatId}/${path}`, bytes: 1 };
    },
    withShown: (_, given) => given,
  };
  const desk = deskOf({ ...all, helpers, surfaces, pictures });
  const never = new AbortController().signal;
  const call = async (name: string, input: unknown = {}, chatId = 'maker', gone = never) => (await desk.call(chatId, name, input, gone))!;
  const openGoal = () => call('goal_open', { title: 'Faster list', wish: 'Make the list open faster' });
  return { ...all, desk, call, openGoal, asked, answers, kept };
}
