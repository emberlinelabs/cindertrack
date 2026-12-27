import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { newestBeside, watcherOf } from '../../../newest.mjs';

function world(t: TestContext) {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), 'cindertrack-newest-')));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const home = path.join(folder, 'home');
  const lay = (name: string, version: string) => {
    const root = path.join(folder, name);
    mkdirSync(root, { recursive: true });
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version }));
    writeFileSync(path.join(root, 'cindertrack.mjs'), '');
    return { version, root, program: path.join(root, 'core-main.js'), knows: 1 };
  };
  const note = (state: string, more: object) => {
    mkdirSync(path.join(home, 'versions'), { recursive: true });
    writeFileSync(path.join(home, 'versions/state'), `${state}\n`);
    writeFileSync(path.join(home, 'versions/note.json'), JSON.stringify({ before: null, failed: null, at: 1, ...more }));
  };
  return { folder, home, lay, note };
}

test('the command leads to the newest that was brought, and npm to one that is newer still', (t) => {
  const { home, lay, note } = world(t);
  const [old, one, two] = [lay('npm', '1.0.0'), lay('home/versions/1.1.0', '1.1.0'), lay('npm-later', '1.2.0')];
  assert.equal(newestBeside(old.root, home), null, 'nothing was ever brought');
  note('stands', { now: one, before: old });
  assert.deepEqual([old, one, two].map(({ root }) => newestBeside(root, home)), [one.root, null, null]);
  note('stands', { now: { ...one, root: '/gone' }, before: old });
  assert.equal(newestBeside(old.root, home), null, 'it was deleted by hand');
});

test('one that did not hold, or that somebody went back from, is not started again', (t) => {
  const { home, lay, note } = world(t);
  const [old, one, two] = [lay('npm', '1.0.0'), lay('home/versions/1.1.0', '1.1.0'), lay('npm-later', '1.2.0')];
  note('back', { now: two, before: one });
  assert.deepEqual([old, one, two].map(({ root }) => newestBeside(root, home)), [one.root, null, one.root], 'cut off before the older one could note that it goes on');
  note('stands', { now: one, failed: { version: '1.2.0', at: 1, isBare: false } });
  assert.equal(newestBeside(two.root, home), one.root);
  note('stands', { now: one, before: two });
  assert.equal(newestBeside(two.root, home), one.root);
});

test('one that has yet to show that it holds is started under its watcher, also where the data folder lies behind a link', (t) => {
  const { folder, home, lay, note } = world(t);
  const [old, one] = [lay('npm', '1.0.0'), lay('home/versions/1.1.0', '1.1.0')];
  symlinkSync(home, path.join(folder, 'link'));
  const place = path.join(folder, 'link/versions');
  note('trying', { now: { ...one, root: path.join(place, '1.1.0') }, before: old });
  writeFileSync(path.join(place, 'watch.sh'), '');
  writeFileSync(path.join(place, 'start'), `node\n${one.program}\n`);
  assert.deepEqual(watcherOf(one.root, path.join(folder, 'link')), ['/bin/sh', path.join(place, 'watch.sh'), place]);
  assert.equal(watcherOf(old.root, home), null);
  writeFileSync(path.join(place, 'start'), 'node\n/another/core-main.js\n');
  assert.equal(watcherOf(one.root, home), null, 'the notes and the command are of two updates');
  note('stands', { now: one, before: old });
  assert.equal(watcherOf(one.root, home), null);
});

test('it goes with notes of versions that come later, and with broken ones', (t) => {
  const { home, lay, note } = world(t);
  const [old, one] = [lay('npm', '1.0.0'), lay('home/versions/1.1.0', '1.1.0')];
  note('something new', { now: { version: '1.1.0', root: one.root, more: 1 }, more: {} });
  assert.equal(newestBeside(old.root, home), one.root);
  assert.equal(watcherOf(one.root, home), null);
  writeFileSync(path.join(home, 'versions/note.json'), '{"now":');
  assert.deepEqual([newestBeside(old.root, home), watcherOf(old.root, home)], [null, null]);
  note('trying', {});
  assert.deepEqual([newestBeside(old.root, home), watcherOf(old.root, home)], [null, null]);
});
