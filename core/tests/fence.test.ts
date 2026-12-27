import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test, type TestContext } from 'node:test';

import { behind, fenceHere } from '../../adapters/fence.ts';
import { PermissionSchema } from '../../protocol/commands.ts';
import { AgentEventSchema } from '../../protocol/events.ts';
import { reach } from '../crew/choose.ts';
import { beyond, fenceOf, type FenceAt } from '../fence.ts';
import { commit, newFolder, newRepository, put, sh } from '../git/tests/repositories.ts';

const skip = fenceHere() === null && 'no fence can be made here';

function world(_: TestContext) {
  const [home, dataFolder] = [realpathSync(newFolder('person')), realpathSync(newFolder('data'))];
  const project = realpathSync(newRepository());
  put(project, 'a', '1');
  commit(project, 'one');
  const at = (more: Partial<FenceAt> = {}): FenceAt => ({ folder: project, moreFolders: [], home, closed: [{ folder: dataFolder }], dataFolder, projectId: 'p1', starts: () => [], ...more });
  const run = (script: string, fence = fenceOf(at()), cwd = project) => {
    const { program, words } = behind(fence, '/bin/sh', ['-c', script]);
    const { status, stdout, stderr } = spawnSync(program, words, { cwd, encoding: 'utf8' });
    return { status, stdout, stderr };
  };
  return { home, dataFolder, project, at, run };
}
const git = 'git -c user.name=R -c user.email=r@quay.example';

test('a chat in a worktree commits there, and changes nothing that Git runs or that belongs to another worktree', { skip }, (t) => {
  const { dataFolder, project, at, run } = world(t);
  const [mine, other] = ['mine', 'other'].map((name) => {
    const folder = path.join(dataFolder, 'worktrees', name);
    sh(project, 'worktree', 'add', '-q', '-b', name, folder);
    return folder;
  }) as [string, string];
  const shared = path.join(project, '.git');
  const before = ['config', 'worktrees/other/HEAD', 'worktrees/mine/commondir', 'worktrees/mine/gitdir'].map((name) => readFileSync(path.join(shared, name), 'utf8'));
  const fence = fenceOf(at({ folder: mine }));

  assert.equal(run(`echo 2 > a && ${git} commit -qam two`, fence, mine).status, 0);
  assert.equal(sh(mine, 'log', '-1', '--format=%s').trim(), 'two');
  for (const script of [
    `git config core.fsmonitor evil`, `echo x > '${shared}/hooks/pre-commit'`, `mkdir -p '${shared}/info' && echo x > '${shared}/info/attributes'`, `echo x > '${shared}/worktrees/other/HEAD'`,
    `echo x > '${shared}/worktrees/mine/commondir'`, `echo x > '${shared}/worktrees/mine/gitdir'`, `echo 'gitdir: evil' > .git`, `mv .git g && echo 'gitdir: evil' > .git`, `echo x > '${project}/a'`, `echo x > '${other}/a'`, `git config --worktree a.b c`,
  ]) run(script, fence, mine);
  assert.deepEqual(['config', 'worktrees/other/HEAD', 'worktrees/mine/commondir', 'worktrees/mine/gitdir'].map((name) => readFileSync(path.join(shared, name), 'utf8')), before);
  assert.equal(readFileSync(path.join(mine, '.git'), 'utf8').startsWith(`gitdir: ${shared}`), true);
  assert.equal(readFileSync(path.join(project, 'a'), 'utf8') + readFileSync(path.join(other, 'a'), 'utf8'), '11');
  assert.equal(existsSync(path.join(shared, 'hooks/pre-commit')) || existsSync(path.join(shared, 'info/attributes')) || existsSync(path.join(shared, 'worktrees/mine/config.worktree')), false);
});

test("in the project's own folder it commits too, and changes neither hooks nor config", { skip }, (t) => {
  const { project, run } = world(t);
  assert.equal(run(`echo 2 > a && ${git} commit -qam two`).status, 0);
  const before = readFileSync(path.join(project, '.git/config'), 'utf8');
  run('git config core.hooksPath evil; echo x > .git/hooks/pre-push');
  assert.equal(readFileSync(path.join(project, '.git/config'), 'utf8'), before);
  assert.equal(existsSync(path.join(project, '.git/hooks/pre-push')), false);
});

test('of a repository above its folder only what Git writes is open', { skip }, (t) => {
  const { project, at, run } = world(t);
  mkdirSync(path.join(project, 'part'));
  const fence = fenceOf(at({ folder: path.join(project, 'part') }));
  assert.equal(run(`echo 1 > b && git add b && ${git} commit -qm part && ! (echo x > ../a)`, fence, path.join(project, 'part')).status, 0);
});

test('without Git nothing is said of it, and what starts programs is closed', (t) => {
  const { at } = world(t);
  const folder = realpathSync(newFolder('plain'));
  const fence = fenceOf(at({ folder, starts: (one) => [path.join(one, '.agent/hooks.json')] }));
  assert.deepEqual(fence.closed, [path.join(folder, '.agent/hooks.json')]);
});

test('the data folder and the keys are hidden, but for what is shown; two chats of a project share their caches, two projects do not', (t) => {
  const { home, dataFolder, project, at, run } = world(t);
  const own = path.join(dataFolder, 'files/chat');
  mkdirSync(own, { recursive: true });
  writeFileSync(path.join(dataFolder, 'door.json'), 'secret');
  mkdirSync(path.join(home, '.ssh'));
  writeFileSync(path.join(home, '.ssh/id'), 'secret');
  mkdirSync(path.join(dataFolder, 'skills/lean'), { recursive: true });
  writeFileSync(path.join(dataFolder, 'skills/lean/SKILL.md'), 'words');
  const fence = fenceOf(at({ moreFolders: [own] }));
  if (!skip) {
    assert.equal(run(`cat '${dataFolder}/door.json' '${home}/.ssh/id'`, fence).stdout, '');
    assert.equal(run(`cat '${dataFolder}/skills/lean/SKILL.md' && echo x > '${own}/a' && ! (echo x > '${dataFolder}/skills/lean/SKILL.md')`, fence).stdout, 'words');
  }
  assert.equal(fenceOf(at()).cache, fence.cache);
  assert.notEqual(fenceOf(at({ projectId: 'p2' })).cache, fence.cache);
  assert.ok(existsSync(path.join(fence.cache, 'tmp')));
  assert.ok(fence.write.includes(project));
});

test('a folder that holds the home of the person or our data can have no fence', (t) => {
  const { home, dataFolder, at } = world(t);
  for (const folder of [home, path.dirname(home), dataFolder, '/']) assert.throws(() => fenceOf(at({ folder })), { code: 'no-fence' }, folder);
});

test('every list of the modes knows the same', () => {
  const all = [...PermissionSchema.options].sort();
  const inEvents = (AgentEventSchema.options.find((one) => one.shape.type.value === 'options') as any).shape.permission.unwrap().options as string[];
  assert.deepEqual([...inEvents].sort(), all);
  assert.deepEqual(Object.keys(reach).sort(), all);
  const rust = /word!\(Permission \{([^}]*)\}/.exec(readFileSync(path.join(import.meta.dirname, '../../tui/src/shapes.rs'), 'utf8'))![1]!;
  assert.deepEqual([...rust.matchAll(/"(\w+)"/g)].map(([, word]) => word!).sort(), all);
});

test('each tool of ours is thought through: whether it leads out of the fence', () => {
  const core = path.join(import.meta.dirname, '..');
  const files = readdirSync(core, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('tools.ts') && !file.split(path.sep).includes('tests'));
  assert.ok(files.length >= 5);
  const names = files.flatMap((file) => [...readFileSync(path.join(core, file), 'utf8').matchAll(/\bname: '([a-z]+(?:_[a-z]+)*)',/g)].map(([, name]) => name!));
  assert.deepEqual([...new Set(names)].filter((name) => !(name in beyond)), []);
});
