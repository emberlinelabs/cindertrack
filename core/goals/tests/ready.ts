// A goal of a real core with real runners, up to the press on the button.
import assert from 'node:assert/strict';
import path from 'node:path';
import type { TestContext } from 'node:test';

import type { Script, Step } from '../../../adapters/testkit/scripted.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import type { Landing } from '../../../protocol/goals.ts';
import { openWorld, until, type World } from '../../chats/tests/world.ts';
import type { CoreOptions } from '../../core.ts';
import { newFolder, newProject } from '../../git/tests/repositories.ts';

export const began: AgentEvent = { type: 'turn-began', turnId: 't{n}' };
export const over: AgentEvent = { type: 'turn-over', turnId: 't{n}', how: 'done' };
export const person: Step = { step: 'person' };
const changes = (files: string[]): AgentEvent => ({ type: 'act', itemId: 'change {n}', act: { kind: 'change', files: files.map((file) => ({ path: file, how: 'edit' })) }, state: 'ok' });
/** An agent whose turn is one shell command in the folder of its chat; it says that it changed `files`. */
export function works(command: string, ...files: string[]): Step[] {
  const done = path.join(newFolder('done'), 'done-{n}');
  return [began, person, { step: 'process', command: ['sh', '-c', `${command}; : > '${done}'`] }, { step: 'go', file: done }, ...(files.length > 0 ? [changes(files)] : []), over];
}
export const mergePush: Landing = { how: 'merge-push', into: null, after: null, commits: 'app' };

export async function ready(t: TestContext, script: Script, landing: Partial<Landing> = {}, ownFolder = true, files: Record<string, string> = {}, more: Partial<CoreOptions> = {}) {
  const { folder, server } = newProject({ 'a.txt': 'one\n', 'b.txt': 'one\n', ...files });
  const w = await openWorld(t, script, more);
  w.store.projects.add({ id: 'r', name: 'R', path: folder, missing: false });
  w.core.settings.change('r', { landing: { ...mergePush, ...landing } });
  const chatId = await w.begin('work', { projectId: 'r', ownFolder });
  await w.turns(chatId, 1);
  const goal = async () => {
    const { id } = await w.core.goals.open({ chatId, title: 'the goal', wish: 'Make it' });
    return id;
  };
  const prove = async (goalId: string) => {
    await w.core.goals.prove(goalId, { kind: 'missing', text: 'It has no tests' }, chatId);
    assert.deepEqual(await w.core.goals.ready(goalId, chatId), { ok: true });
  };
  const state = (goalId: string) => w.core.goals.lines([goalId])[0]!;
  const settled = (goalId: string) => until('the landing', () => (state(goalId).state === 'landing' ? null : state(goalId)));
  /** As a page does: for what stands there now. */
  const press = async (goalId: string, { also = [], bring }: { also?: string[]; bring?: boolean } = {}) => {
    const page = (await w.core.goal(goalId))!;
    await w.act({ type: 'goal-land', goalId, seen: page.lands?.seen ?? '', also: page.apart.filter(({ path }) => also.includes(path)).map(({ path, mark }) => ({ path, mark })), bring });
  };
  const land = async (goalId: string, ...also: string[]) => {
    await press(goalId, { also });
    return settled(goalId);
  };
  const said = () => w.of(chatId, 'said').map(({ body }) => body.text);
  return { w, folder, server, chatId, goal, prove, press, land, settled, said, worktree: w.line(chatId).folder, state };
}
export const answer = (w: World, goalId: string, text: string) => w.act({ type: 'goal-answer', goalId, questionId: w.core.goals.lines([goalId])[0]!.question!.id, text });
