import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import path from 'node:path';
import { until } from '../../tests/house.ts';
import { type Watch, watchChanges } from '../watch.ts';
import { newRepository, put, sh } from './repositories.ts';

afterEach(() => mock.timers.reset());

async function open(folder: string) {
  const tells = new Map<string, (paths: string[] | null) => void>();
  let open = 0;
  const watch: Watch = (place, tell) => {
    tells.set(place, tell);
    open++;
    return () => open--;
  };
  let told = 0;
  const watched = await watchChanges(folder, () => told++, watch);
  // Only now: a clock of a Git that has just ended, cleared late, takes another one out of Node's made-up ones.
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  return { watched, tells, change: (...paths: string[]) => tells.get(folder)!(paths), told: () => told, open: () => open };
}

test('a burst is told once when it is over, and not more than every two seconds; without a change nothing is told', async () => {
  const { change, told, watched, open: watching } = await open(newRepository());
  mock.timers.tick(3_600_000);
  assert.equal(told(), 0);
  for (let at = 0; at < 10; at++) {
    change('a.txt');
    mock.timers.tick(200);
  }
  assert.equal(told(), 0);
  mock.timers.tick(100);
  await until(() => told() === 1);
  change('a.txt');
  mock.timers.tick(1999);
  assert.equal(told(), 1);
  // An act of an agent counts, and what it does may be a burst of its own.
  watched.poke();
  mock.timers.tick(299);
  assert.equal(told(), 1);
  mock.timers.tick(1);
  await until(() => told() === 2);
  mock.timers.tick(3_600_000);
  assert.equal(told(), 2);
  change('a.txt');
  watched.stop();
  mock.timers.tick(10_000);
  assert.deepEqual([told(), watching()], [2, 0]);
});

test('one that never rests is told of all the same', async () => {
  const { change, told } = await open(newRepository());
  for (let at = 0; at < 101; at++) {
    change('a.txt');
    mock.timers.tick(100);
  }
  await until(() => told() === 1);
});

test('ignored files and what Git keeps for itself are no reason; a commit, a branch, one real file, or not knowing are', async () => {
  const folder = newRepository({ '.gitignore': 'dist/\n' });
  put(folder, 'dist/a.js', 'x');
  const { change, tells, told } = await open(folder);
  const isTold = async (tell: () => void): Promise<boolean> => {
    const before = told();
    tell();
    mock.timers.tick(5000);
    // Something real behind it, so that the test need not wait for nothing.
    await new Promise(setImmediate);
    const after = told();
    change('.git/HEAD');
    mock.timers.tick(5000);
    await until(() => told() > after);
    mock.timers.tick(5000);
    return told() - before > 1;
  };
  assert.equal(await isTold(() => change('.git/objects/ab/cd', '.git/index.lock', '.git/logs/HEAD', '.git/refs/cindertrack/turns/x/y', '.git')), false);
  assert.equal(await isTold(() => change('.git/refs/heads/work')), true);
  assert.equal(await isTold(() => tells.get(folder)!(null)), true);
  // Told once for the two of them: the first held only ignored files.
  const before = told();
  change('dist/a.js', 'dist');
  mock.timers.tick(5000);
  change('dist/b.js', 'src/new.ts');
  mock.timers.tick(5000);
  await until(() => told() > before);
  change('.git/HEAD');
  mock.timers.tick(5000);
  assert.equal(told(), before + 2);
});

test('a worktree hears of its own index and of the branches all share, not of the other checkouts', async () => {
  const folder = newRepository();
  const tree = path.join(folder, '../tree');
  sh(folder, 'worktree', 'add', '-q', '-b', 'work', tree);
  const { tells, told } = await open(tree);
  const shared = tells.get(path.join(folder, '.git'))!;
  shared(['index', 'HEAD', 'worktrees/other/index']);
  mock.timers.tick(5000);
  assert.equal(told(), 0);
  shared(['worktrees/tree/index']);
  mock.timers.tick(5000);
  await until(() => told() === 1);
  shared(['refs/remotes/origin/main']);
  mock.timers.tick(5000);
  await until(() => told() === 2);
});
