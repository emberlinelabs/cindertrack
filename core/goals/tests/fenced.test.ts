import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { fenceHere } from '../../../adapters/fence.ts';
import { openWorld, until } from '../../chats/tests/world.ts';

const git = (folder: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=R', '-c', 'user.email=r@quay.example', ...args], { cwd: folder, encoding: 'utf8' });

test('from the wish to ready without a press; the landing tests it behind the same fence, and the command of the person runs outside', { skip: fenceHere() === null && 'no fence can be made here' }, async (t) => {
  const leak = '"$(git rev-parse --path-format=absolute --git-common-dir)/../../leak"';
  const world = await openWorld(t, {
    work: [
      { type: 'turn-began', turnId: 't{n}' }, { step: 'person' },
      { step: 'tool', name: 'goal_open', input: { title: 'Add', wish: 'Add two numbers' } },
      { step: 'run', command: 'echo "export const add = (a, b) => a + b" > add.mjs && git add . && git -c user.name=R -c user.email=r@quay.example commit -qm add' },
      { step: 'tool', name: 'goal_prove', input: { kind: 'tests', command: `echo x > ${leak}; test -e add.mjs` } },
      { step: 'tool', name: 'goal_ready', input: {} },
      { type: 'turn-over', turnId: 't{n}', how: 'done' },
    ],
  });
  const top = realpathSync(world.root);
  git(world.work, 'init', '-q', '-b', 'main');
  writeFileSync(path.join(world.work, 'a'), '1');
  git(world.work, 'add', '.');
  git(world.work, 'commit', '-qm', 'one');
  world.core.settings.change('all', { landing: { how: 'merge', into: null, after: `echo built > '${path.join(top, 'built')}'` } });

  const id = await world.begin('work', { ownFolder: true, options: { model: null, effort: null, permission: 'fenced', fast: false } });
  await world.turns(id, 1);
  const [goal] = world.store.goals.list();
  assert.equal(goal!.state, 'ready', JSON.stringify(world.of(id, 'act').map(({ body }) => body.output?.text)));
  assert.equal(world.of(id, 'ask').length, 0);
  assert.equal(existsSync(path.join(top, 'leak')), false);

  // The branch it came from has moved, so it is tested again.
  writeFileSync(path.join(world.work, 'b'), '1');
  git(world.work, 'add', '.');
  git(world.work, 'commit', '-qm', 'two');
  await world.act({ type: 'goal-land', goalId: goal!.id, seen: (await world.core.goal(goal!.id))!.lands!.seen });
  await until('the landing', () => ['done', 'needs-you'].includes(world.store.goals.get(goal!.id)!.state));
  assert.equal(world.store.goals.get(goal!.id)!.state, 'done', JSON.stringify(world.store.goals.get(goal!.id)!.question));
  assert.ok(existsSync(path.join(world.work, 'add.mjs')));
  assert.equal(existsSync(path.join(top, 'leak')), false);
  await until('the command of the person', () => existsSync(path.join(top, 'built')));
  assert.equal(readFileSync(path.join(top, 'built'), 'utf8'), 'built\n');
  rmSync(path.join(top, 'built'));
});
