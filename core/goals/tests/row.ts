// Several goals of one project, each ready in a folder of its own, up to the press.
import assert from 'node:assert/strict';
import path from 'node:path';
import type { TestContext } from 'node:test';

import type { Landing, Way } from '../../../protocol/goals.ts';
import { openWorld, until } from '../../chats/tests/world.ts';
import type { CoreOptions } from '../../core.ts';
import { newProject } from '../../git/tests/repositories.ts';
import { works } from './ready.ts';

/** `made`: what each goal does, by its name. `tests`: the command that tests the project. */
export async function row(t: TestContext, made: Record<string, string>, { tests, proves = tests ? [tests] : [], agreed = [], landing = {}, way = {}, files = {}, more = {} }: { tests?: string; /** The commands each goal shows, where the project has set none. */ proves?: string[]; /** Those of them the person has said yes to. */ agreed?: string[]; landing?: Partial<Landing>; way?: Partial<Way>; files?: Record<string, string>; more?: Partial<CoreOptions> } = {}) {
  const { folder, server } = newProject({ 'a.txt': 'one\n', 'b.txt': 'one\n', ...files });
  const w = await openWorld(t, Object.fromEntries(Object.entries(made).map(([name, command]) => [name, works(command)])), more);
  w.store.projects.add({ id: 'r', name: 'R', path: folder, missing: false });
  // The tests of a goal are also tried out on a copy in the background: whoever counts the runs would count those too.
  w.core.settings.change('r', { holds: false, landing: { how: 'merge', into: null, after: null, commits: 'app', ...landing }, ...(tests && { tests }), ...way });
  w.store.settings.set('r', 'agreedCommands', agreed);
  const goals: Record<string, string> = {};
  const chats: Record<string, string> = {};
  for (const name of Object.keys(made)) chats[name] = await w.begin(name, { projectId: 'r', ownFolder: true });
  const prove = async (name: string) => {
    const [goalId, chatId] = [goals[name]!, chats[name]!];
    for (const command of proves) await w.core.goals.prove(goalId, { kind: 'tests', command }, chatId);
    if (proves.length === 0) await w.core.goals.prove(goalId, { kind: 'missing', text: 'It has no tests' }, chatId);
    assert.deepEqual(await w.core.goals.ready(goalId, chatId), { ok: true });
  };
  for (const [name, chatId] of Object.entries(chats)) {
    await w.turns(chatId, 1);
    goals[name] = (await w.core.goals.open({ chatId, title: name, wish: `Make ${name}` })).id;
    await prove(name);
  }
  const line = (name: string) => w.core.goals.lines([goals[name]!])[0]!;
  const seen = async (name: string) => (await w.core.goal(goals[name]!))!.lands?.seen ?? '';
  const press = async (name: string, its?: string) => w.act({ type: 'goal-land', goalId: goals[name]!, seen: its ?? (await seen(name)) });
  const settled = (name: string) => until(`the landing of ${name}`, () => (line(name).state === 'landing' || line(name).waitsToLand !== undefined ? null : line(name)));
  const worktree = (name: string) => path.join(w.line(chats[name]!).folder);
  const said = (name: string) => w.of(chats[name]!, 'said').map(({ body }) => body.text);
  return { w, folder, server, goals, chats, line, seen, press, settled, prove, worktree, said };
}
