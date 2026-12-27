import assert from 'node:assert/strict';
import { existsSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { copyAcross, ignoredIn, weigh } from '../ignored.ts';
import { newFolder, newRepository, put, read } from './repositories.ts';

const rules = 'results/\n.env*\nnode_modules/\ndist\n*.log\n.DS_Store\nodd *\n';

test('ignored files are named one by one; what tools make again is one line, wherever it lies', async () => {
  const main = newRepository({ '.gitignore': rules });
  const folder = newRepository({ '.gitignore': rules });
  for (const file of ['results/out.csv', 'results/deep/node_modules/x/index.js', '.env', '.env.local', 'node_modules/a/b.js', 'web/node_modules/c.js', 'web/dist/app.js', 'web/run.log', 'odd "é"\n.txt', 'src/.DS_Store'])
    put(folder, file, file);
  put(folder, 'new.txt', 'Git would take this one');
  put(main, '.env', '.env');
  put(main, '.env.local', 'another');
  const { files, again } = await ignoredIn(folder, main);
  assert.deepEqual(files.sort(), ['.env.local', 'odd "é"\n.txt', 'results/out.csv', 'web/run.log'].sort(), 'the same in the main checkout is nothing to lose');
  assert.deepEqual(again, ['node_modules', 'results/deep/node_modules', 'src/.DS_Store', 'web/dist', 'web/node_modules']);
  const [size, gone] = await weigh(folder, ['node_modules', 'not there']);
  assert.ok(size!.bytes! > 0);
  assert.equal(gone!.bytes, null);
});

test('files are copied over nothing that is there, and by no link out of the folder', () => {
  const [from, to, outside] = [newFolder('from'), newFolder('to'), newFolder('outside')];
  for (const file of ['a/new.csv', 'other', 'same', 'way/x']) put(from, file, file);
  put(outside, 'secret', 'x');
  symlinkSync(path.join(outside, 'secret'), path.join(from, 'link'));
  symlinkSync(outside, path.join(to, 'way'));
  put(to, 'other', 'mine');
  put(to, 'same', 'same');
  assert.deepEqual(copyAcross(from, to, ['a/new.csv', 'other', 'same', 'link', 'way/x', 'gone']), ['a/new.csv', 'same']);
  assert.deepEqual([read(to, 'a/new.csv'), read(to, 'other'), existsSync(path.join(to, 'link')), existsSync(path.join(outside, 'x'))], ['a/new.csv', 'mine', false, false]);
});
