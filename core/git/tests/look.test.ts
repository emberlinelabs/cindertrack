import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, renameSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { look, spotOf } from '../look.ts';
import { newFolder, sh } from './repositories.ts';

test('a checkout is told with its branch and commit: with none yet, on no branch, beside a branch called HEAD, and with a line end in its name', async () => {
  const top = path.join(realpathSync(newFolder()), 'two\nlines');
  mkdirSync(path.join(top, 'in side'), { recursive: true });
  sh(top, 'init', '-q', '-b', 'feature/one');
  const place = { repository: path.join(top, '.git'), gitFolder: path.join(top, '.git'), busy: null };
  assert.deepEqual(await look(top), { ...place, head: null, branch: 'feature/one' });
  sh(top, 'commit', '-q', '--allow-empty', '-m', 'one');
  const head = sh(top, 'rev-parse', 'HEAD');
  assert.deepEqual(await look(top), { ...place, head, branch: 'feature/one' });
  assert.deepEqual([await spotOf(top), await spotOf(path.join(top, 'in side'))], [{ top, within: '' }, { top, within: 'in side/' }]);

  const plain = path.join(path.dirname(top), 'plain');
  renameSync(top, plain);
  const its = { repository: path.join(plain, '.git'), gitFolder: path.join(plain, '.git'), busy: null };
  assert.deepEqual(await look(plain), { ...its, head, branch: 'feature/one' });
  assert.deepEqual([await spotOf(plain), await spotOf(path.join(plain, 'in side'))], [{ top: plain, within: '' }, { top: plain, within: 'in side/' }]);
  sh(plain, 'update-ref', 'refs/heads/HEAD', 'HEAD');
  assert.deepEqual(await look(plain), { ...its, head, branch: 'feature/one' });
  sh(plain, 'checkout', '-q', '--detach');
  assert.deepEqual(await look(plain), { ...its, head, branch: null });
  assert.deepEqual([await look(path.join(plain, 'in side')), await spotOf(path.dirname(plain))], [null, null]);
});
