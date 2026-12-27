import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createInterface } from 'node:readline';
import { test, type TestContext } from 'node:test';
import { setImmediate as breathe } from 'node:timers/promises';

import { copyOf } from '../copies.ts';
import { openStore, type Change, type Store } from '../open.ts';
import { steps } from '../steps.ts';
import { course } from './endless.ts';
import { addChat, freshFile, freshStore, rows, says, tell } from './help.ts';

test('a new file goes through all steps, is private, and opens again with what is in it', (t) => {
  const file = freshFile(t);
  const store = openStore(file);
  addChat(store);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(statSync(`${file}-wal`).mode & 0o777, 0o600);
  store.close();

  const db = new DatabaseSync(file);
  t.after(() => db.close());
  assert.equal(db.prepare('PRAGMA user_version').get()!.user_version, steps.length);
  assert.equal(db.prepare('PRAGMA journal_mode').get()!.journal_mode, 'wal');
  const again = openStore(file);
  t.after(() => again.close());
  assert.equal(again.chats.get('c')!.title, 'c');
});

test('a database of a newer version is refused before anything is written', (t) => {
  const file = freshFile(t);
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE later (x); PRAGMA user_version = ${steps.length + 1}`);
  db.close();
  const before = readFileSync(file);
  assert.throws(() => openStore(file), /newer CinderTrack/);
  assert.deepEqual(readFileSync(file), before);
});

/** As a version that knew only so many steps has left it, with a chat in it. */
function oldFile(t: TestContext, version: number): string {
  const file = freshFile(t);
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode = WAL; ${steps.slice(0, version).join(';\n')}; PRAGMA user_version = ${version};
    INSERT INTO projects (id, name, path) VALUES ('p', 'P', '/w');
    INSERT INTO chats (id, project_id, title, adapter, options, folder, created_at, changed_at) VALUES ('c', 'p', 'Before', 'scripted', '{}', '/w', 1, 1)`);
  db.close();
  return file;
}
const beside = (file: string) => readdirSync(path.dirname(file)).filter((name) => /-v\d+\.db/.test(name)).sort();

test('before an update changes the shape of a file, a private copy of it is made, which the older version can open', (t) => {
  const file = oldFile(t, 3);
  openStore(file).close();
  const copy = copyOf(file, 3);
  assert.equal(statSync(copy).mode & 0o777, 0o600);
  const db = new DatabaseSync(copy);
  t.after(() => db.close());
  assert.equal(db.prepare('PRAGMA user_version').get()!.user_version, 3);
  assert.equal(db.prepare('SELECT title FROM chats').get()!.title, 'Before');
  assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok');

  const before = beside(file);
  openStore(file).close();
  assert.deepEqual(beside(file), before, 'without a new step there is nothing to copy');
  assert.deepEqual(beside(freshFile(t)), [], 'nor for a new file');
});

test('the last two copies are kept, whatever their numbers', (t) => {
  const file = oldFile(t, 3);
  for (const [version, madeAt] of [[9, 1], [2, 2]] as const) {
    writeFileSync(copyOf(file, version), '');
    utimesSync(copyOf(file, version), madeAt, madeAt);
  }
  openStore(file).close();
  assert.deepEqual(beside(file), ['store-v2.db', 'store-v3.db']);
});

test('without a copy nothing is changed, and the reason is said', (t) => {
  const file = oldFile(t, 3);
  const before = readFileSync(file);
  // A folder stands where the copy goes.
  mkdirSync(path.join(copyOf(file, 3), 'x'), { recursive: true });
  assert.throws(() => openStore(file), /copy.*Nothing was changed/s);
  assert.deepEqual(readFileSync(file), before);
  assert.equal(existsSync(`${copyOf(file, 3)}.new`), false, 'nothing half done is left');
});

test('a version that is too old for a file names the copy of before, if there is one', (t) => {
  const file = freshFile(t);
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE later (x); PRAGMA user_version = ${steps.length + 1}`);
  db.close();
  writeFileSync(copyOf(file, steps.length), '');
  assert.throws(() => openStore(file), new RegExp(path.basename(copyOf(file, steps.length))));
});

test('foreign keys hold, and a change of nothing is no change', (t) => {
  const store = freshStore(t);
  assert.throws(() => addChat(store, 'x', { projectId: 'nowhere' }), /FOREIGN KEY/);
  assert.equal(store.chats.change('c', {}), false);
  assert.equal(store.chats.change('nobody', { title: 'x' }), false);
});

test('inOne: all or nothing, also within itself, and listeners hear once, after the commit', (t) => {
  const store = freshStore(t);
  const heard: Change[] = [];
  store.onChange((change) => heard.push(change));
  assert.throws(() => store.inOne(() => {
    store.chats.change('c', { title: 'lost' });
    throw new Error('no');
  }), /no/);
  assert.equal(store.chats.get('c')!.title, 'c');
  assert.deepEqual(heard, []);

  store.inOne(() => {
    store.chats.change('c', { title: 'kept' });
    assert.throws(() => store.inOne(() => {
      addChat(store, 'd');
      throw new Error('inner');
    }), /inner/);
    store.chats.change('c', { pinned: true });
    assert.deepEqual(heard, [], 'not before the commit');
  });
  assert.deepEqual(store.chats.lines().map(({ id, title, pinned }) => [id, title, pinned]), [['c', 'kept', true]]);
  assert.deepEqual(heard, [{ projects: [], chats: ['c'], goals: [], surfaces: [], rows: [] }]);
});

test('a listener that fails spoils neither the write nor the others; one taken off hears nothing', (t) => {
  const store = freshStore(t);
  const said = t.mock.method(console, 'error', () => {});
  let heard = 0;
  store.onChange(() => {
    throw new Error('broken');
  });
  const off = store.onChange(() => heard++);
  store.chats.change('c', { title: 'x' });
  off();
  store.chats.change('c', { title: 'y' });
  assert.equal(store.chats.get('c')!.title, 'y');
  assert.deepEqual([heard, said.mock.callCount()], [1, 2]);
});

test('killed in the middle of folding, the file is whole and folding goes on where it stood', { timeout: 30_000 }, async (t) => {
  const file = freshFile(t);
  const child = spawn(process.execPath, [path.join(import.meta.dirname, 'endless.ts'), file], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => child.kill('SIGKILL'));
  let folded = 0;
  for await (const line of createInterface(child.stdout)) {
    folded = Number(line);
    if (folded >= 300) break;
  }
  child.kill('SIGKILL');
  if (child.signalCode === null) await once(child, 'exit');
  assert.equal(child.signalCode, 'SIGKILL');

  const db = new DatabaseSync(file);
  assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok');
  db.close();

  const store = openStore(file);
  t.after(() => store.close());
  const reached = store.chats.get('c')!.runnerSeq;
  assert.ok(reached >= folded, 'what was committed is there');

  const quiet = freshStore(t);
  quiet.foldEvents('c', 0, course(reached));
  assert.deepEqual(rows(store), rows(quiet), 'the rows and the place in the file fit each other');
  store.foldEvents('c', 0, course(reached + 50));
  quiet.foldEvents('c', 0, course(reached + 50));
  assert.deepEqual(rows(store), rows(quiet));
});

test('a key from before the switch was there may not push', (t) => {
  const file = freshFile(t);
  const at = steps.findIndex((step) => step.includes('ADD COLUMN push'));
  const db = new DatabaseSync(file);
  db.exec(`${steps.slice(0, at).join(';')}; PRAGMA user_version = ${at};
    INSERT INTO api_keys (id, name, key_hash, projects, repositories, wait_minutes, free, created_at) VALUES ('k', 'CI', 'x', '["p"]', '[]', 60, 1, 1)`);
  db.close();
  const store = openStore(file);
  t.after(() => store.close());
  assert.deepEqual(store.api.keys.list().map(({ name, free, push }) => [name, free, push]), [['CI', true, false]]);
});

test('a file whose search knew a sentence of Japanese as one word is brought up bit by bit, also after a stop in the middle', (t) => {
  const file = freshFile(t);
  const old = openStore(file);
  addChat(old);
  old.beginRun('c', 'run-1');
  tell(old, ...['ボートの時刻表を並べ替えました', 'plain words', '时刻表', '取り消した時刻表', '시간표 정리'].map((text, n) => says(`w${n}`, text)));
  old.close();
  const db = new DatabaseSync(file);
  db.exec(`DELETE FROM texts; INSERT INTO texts (rowid, text) SELECT id, body ->> '$.text' FROM items; DROP TABLE texts_again; ${steps.find((step) => step.includes('texts_again'))}`);
  const left = () => db.prepare('SELECT count(*) AS n FROM texts_again').get()!.n;

  const first = openStore(file);
  const found = (store: Store, words: string) => store.findWords(words, 9).map(({ itemId }) => itemId);
  assert.deepEqual([left(), found(first, '刻表'), found(first, 'plain'), found(first, '시간')], [3, [], ['w1'], ['w4']], 'the others are as they were');
  assert.equal(first.finding.putAgain(1), true);
  assert.deepEqual([left(), found(first, '刻表')], [2, ['w3']], 'the newest first');
  first.close();

  const store = openStore(file);
  t.after(() => store.close());
  store.rewind('c', 'w3');
  while (store.finding.putAgain(1));
  db.close();
  assert.deepEqual([found(store, '刻'), found(store, '时刻'), found(store, '取')], [['w2', 'w0'], ['w2'], []], 'what was taken back stays away');
});

test('after a failed fold nothing of it stands and the next one works', (t) => {
  const store = freshStore(t);
  tell(store, says('w1', 'a'));
  const before = { rows: rows(store), chat: store.chats.get('c') };
  assert.throws(() => tell(store, says('w1', 'b'), { type: 'ask', askId: null as unknown as string, ask: { kind: 'plan', text: '' } }));
  assert.deepEqual({ rows: rows(store), chat: store.chats.get('c') }, before);
  tell(store, says('w1', 'b'));
  assert.equal((rows(store)[0]!.body as { text: string }).text, 'ab');
});

/** How much of the file nobody uses, and whether SQLite can give it back in steps. */
function holesOf(file: string): { free: number; mode: number } {
  const db = new DatabaseSync(file);
  try {
    return { free: Number(db.prepare('PRAGMA freelist_count').get()!.freelist_count), mode: Number(db.prepare('PRAGMA auto_vacuum').get()!.auto_vacuum) };
  } finally {
    db.close();
  }
}

test('the file becomes smaller in steps, between which others get their answers', async (t) => {
  const file = freshFile(t);
  const store = openStore(file);
  t.after(() => store.close());
  addChat(store);
  addChat(store, 'd');
  store.beginRun('c', 'run-1');
  for (let at = 0; at < 200; at++) tell(store, says(`w${at}`, 'harbour '.repeat(12_000)));
  store.deleted.delete(['c'], 1);
  assert.equal(holesOf(file).mode, 2);
  assert.ok(holesOf(file).free > 4000);

  let answered = 0;
  let isOver = false;
  const others = (async () => { for (; !isOver; await breathe()) if (store.chats.get('d')) answered++; })();
  await store.space.shrink();
  isOver = true;
  await others;
  assert.equal(holesOf(file).free, 0);
  assert.ok(answered > 2, `${answered} answers meanwhile`);
});

test('a file of before learns it when it is written anew, and a new one is not written anew at its second start', async (t) => {
  const file = freshFile(t);
  openStore(file).close();
  const sealed = () => { const db = new DatabaseSync(file); try { return db.prepare(`SELECT 1 FROM settings WHERE name = 'sealed'`).get() !== undefined; } finally { db.close(); } };
  assert.equal(sealed(), true, 'nothing plain was ever in it');
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode = DELETE; PRAGMA auto_vacuum = NONE; VACUUM; DELETE FROM settings WHERE name = 'sealed'`);
  db.close();
  assert.equal(holesOf(file).mode, 0);
  openStore(file).close();
  assert.equal(holesOf(file).mode, 2);

  const again = new DatabaseSync(file);
  again.exec('PRAGMA journal_mode = DELETE; PRAGMA auto_vacuum = NONE; VACUUM');
  again.close();
  const store = openStore(file);
  await store.space.shrink();
  store.close();
  assert.equal(holesOf(file).mode, 2);
});
