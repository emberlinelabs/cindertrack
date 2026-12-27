import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, realpathSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { commit, newFolder, newRepository, put, read, sh } from '../../git/tests/repositories.ts';
import { copyOf } from '../copy.ts';

const never = new AbortController().signal;

for (const kind of ['a worktree', "the project's own folder"] as const) {
  test(`a copy of ${kind} has all its files, and Git in it changes nothing in the real one`, async () => {
    const project = realpathSync(newRepository({ 'a.txt': 'one\n', '.gitignore': 'node_modules\n' }));
    let folder = project;
    if (kind === 'a worktree') sh(project, 'worktree', 'add', '-q', '-b', 'goal', (folder = path.join(realpathSync(newFolder('trees')), 'goal')));
    put(folder, 'a.txt', 'two\n');
    mkdirSync(path.join(folder, 'node_modules/x'), { recursive: true });
    put(folder, 'node_modules/x/index.js', 'x');
    symlinkSync('a.txt', path.join(folder, 'link'));
    const stand = () => [sh(folder, 'status', '--porcelain'), sh(folder, 'rev-parse', 'HEAD'), sh(project, 'for-each-ref')];
    const before = stand();

    const copy = (await copyOf(folder, path.join(newFolder('data'), 'holds/g'), never))!;
    assert.equal(read(copy, 'a.txt') + read(copy, 'node_modules/x/index.js'), 'two\nx');
    assert.ok(lstatSync(path.join(copy, 'link')).isSymbolicLink());
    assert.equal(sh(copy, 'status', '--porcelain').trim(), '');
    put(copy, 'a.txt', 'three\n');
    commit(copy, 'in the copy');
    assert.deepEqual(stand(), before);
    assert.equal(read(folder, 'a.txt'), 'two\n');
  });
}

test('stopped in the middle it leaves nothing', async () => {
  const stop = new AbortController();
  const place = path.join(newFolder('data'), 'holds/g');
  const going = copyOf(realpathSync(newRepository()), place, stop.signal);
  stop.abort();
  assert.equal(await going, null);
  assert.equal(existsSync(place), false);
});
