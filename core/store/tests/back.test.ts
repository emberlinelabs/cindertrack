import assert from 'node:assert/strict';
import { copyFileSync, existsSync, readdirSync, renameSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';

import { copyOf, needsBack, putBack } from '../copies.ts';
import { openStore } from '../open.ts';
import { readableFrom, steps } from '../steps.ts';
import { freshFile } from './help.ts';

const known = steps.length;
/** Leaves its last words in the journal beside it, as one that was killed does. */
function write(file: string, project: string, shape?: { version: number; from: number }): void {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode = WAL; INSERT INTO projects (id, name, path) VALUES ('${project}', '${project}', '/${project}')${shape ? `; PRAGMA user_version = ${shape.version}; PRAGMA application_id = ${shape.from}` : ''}`);
  for (const side of ['', '-wal', '-shm']) copyFileSync(`${file}${side}`, `${file}${side}.kept`);
  db.close();
  for (const side of ['', '-wal', '-shm']) renameSync(`${file}${side}.kept`, `${file}${side}`);
}
const projects = (file: string) => {
  const db = new DatabaseSync(file);
  const names = db.prepare('SELECT name FROM projects ORDER BY rowid').all().map(({ name }) => name);
  db.close();
  return names;
};
const at = (file: string, end: string) => file.replace(/\.db$/, `${end}.db`);

/** A version came that only added, and went; then one that this version cannot follow. Each has made its copy. */
function world(t: TestContext): string {
  const file = freshFile(t);
  openStore(file).close();
  write(file, 'weeks-ago');
  const copy = (version: number, when: number) => {
    const db = new DatabaseSync(file);
    db.prepare('VACUUM INTO ?').run(copyOf(file, version));
    db.close();
    utimesSync(copyOf(file, version), when, when);
  };
  copy(known, 1_000);
  write(file, 'since-then', { version: known + 2, from: readableFrom });
  copy(known + 2, 2_000);
  write(file, 'after-the-update', { version: known + 3, from: known + 1 });
  return file;
}

test('the way back leads to the data of right before the update, not to an older copy, and what came since is set aside', (t) => {
  const file = world(t);
  assert.ok(needsBack(file, known));
  writeFileSync(at(file, '-newer'), 'of an earlier time');
  writeFileSync(`${at(file, '-newer')}-wal`, 'of an earlier time');
  assert.equal(putBack(file, known), true);
  assert.deepEqual(projects(file), ['weeks-ago', 'since-then']);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(projects(at(file, '-newer')), ['weeks-ago', 'since-then', 'after-the-update'], 'with what stood only in its journal');
  assert.equal(putBack(file, known), false, 'once');
  openStore(file).close();
});

test('cut off anywhere, it is brought to its end the next time, and nothing that was set aside is lost', (t) => {
  // As a kill leaves it after each of the names was changed.
  for (const moved of [[], ['-wal'], ['-wal', '-shm'], ['-wal', '-shm', '']]) {
    const file = world(t);
    copyFileSync(copyOf(file, known + 2), at(file, '-back'));
    for (const side of moved) renameSync(`${file}${side}`, `${at(file, '-newer')}${side}`);
    assert.ok(needsBack(file, known), moved.join());
    assert.equal(putBack(file, known), true);
    assert.deepEqual([projects(file), projects(at(file, '-newer'))], [['weeks-ago', 'since-then'], ['weeks-ago', 'since-then', 'after-the-update']], moved.join());
    assert.deepEqual(readdirSync(path.dirname(file)).filter((name) => name.includes('-back')), []);
  }
  // Within the copying: what lies there is no whole one yet.
  const file = world(t);
  writeFileSync(`${at(file, '-back')}.new`, 'half');
  assert.equal(putBack(file, known), true);
  assert.deepEqual(projects(file), ['weeks-ago', 'since-then']);
});

test('without a copy that can be read nothing is moved', (t) => {
  const file = freshFile(t);
  openStore(file).close();
  write(file, 'one', { version: known + 3, from: known + 1 });
  assert.equal(needsBack(file, known), false);
  assert.equal(putBack(file, known), false);
  assert.ok(existsSync(file) && !existsSync(at(file, '-newer')));
  assert.throws(() => openStore(file), /newer CinderTrack/);
});
