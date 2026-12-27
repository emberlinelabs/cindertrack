import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

import { openStore } from '../open.ts';
import { readableFrom, steps } from '../steps.ts';
import { addChat, freshFile } from './help.ts';

const shapeOf = (some: readonly string[]) => {
  const db = new DatabaseSync(':memory:');
  db.exec(some.join(';\n'));
  return db;
};
const listed = (db: DatabaseSync) => db.prepare(`SELECT type, name, tbl_name AS of, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'`).all() as { type: string; name: string; of: string; sql: string }[];
const columnsOf = (db: DatabaseSync, table: string) => db.prepare('SELECT * FROM pragma_table_xinfo(?)').all(table) as { name: string; type: string; notnull: number; dflt_value: string | null; pk: number }[];

/** What a CinderTrack that knows only `before` would stumble over in `after`. */
function inTheWay(before: DatabaseSync, after: DatabaseSync): string[] {
  const [old, now] = [listed(before), listed(after)];
  const has = (type: string, name: string) => old.some((one) => one.type === type && one.name === name);
  return [
    ...old.filter(({ type, name }) => type !== 'index' && !now.some((one) => one.type === type && one.name === name)).map(({ type, name }) => `the ${type} ${name} is gone`),
    ...old.filter(({ type, name, sql }) => type === 'trigger' && now.some((one) => one.type === type && one.name === name && one.sql !== sql)).map(({ name }) => `the trigger ${name} does another thing`),
    ...now.filter(({ type, name, of, sql }) => type === 'index' && /^CREATE UNIQUE/i.test(sql ?? '') && has('table', of) && !has('index', name)).map(({ name }) => `the index ${name} forbids what was allowed`),
    ...old.filter(({ type, name }) => type === 'table' && now.some((one) => one.type === 'table' && one.name === name)).flatMap(({ name: table }) => {
      const [had, have] = [columnsOf(before, table), columnsOf(after, table)];
      return [
        ...had.filter((one) => !have.some(({ name, type, notnull, pk }) => name === one.name && type === one.type && notnull <= one.notnull && pk === one.pk)).map(({ name }) => `${table}.${name} is gone or another`),
        ...have.filter((one) => one.notnull && one.dflt_value === null && !had.some(({ name }) => name === one.name)).map(({ name }) => `${table}.${name} has to be given`),
      ];
    }),
  ];
}

test('the version of before can work with a file of now: steps only add since the one that is named', () => {
  assert.ok(readableFrom <= steps.length);
  assert.deepEqual(inTheWay(shapeOf(steps.slice(0, readableFrom)), shapeOf(steps)), [], 'put it into a later release, or raise `readableFrom`');
});

test('that check sees what an older version would stumble over, and lets the rest pass', () => {
  const before = ['CREATE TABLE a (id TEXT PRIMARY KEY, b TEXT, c TEXT NOT NULL)', 'CREATE TRIGGER t AFTER INSERT ON a BEGIN DELETE FROM a WHERE b = 1; END', 'CREATE INDEX i ON a (b)'];
  const after = (...more: string[]) => inTheWay(shapeOf(before), shapeOf([...before, ...more]));
  assert.deepEqual(after('ALTER TABLE a ADD COLUMN d TEXT', `ALTER TABLE a ADD COLUMN e TEXT NOT NULL DEFAULT ''`, 'CREATE TABLE z (id TEXT NOT NULL)', 'CREATE INDEX j ON a (c)', 'CREATE UNIQUE INDEX u ON z (id)', 'DROP INDEX i'), []);
  assert.deepEqual(after('DROP TRIGGER t', 'ALTER TABLE a DROP COLUMN c'), ['the trigger t is gone', 'a.c is gone or another']);
  assert.deepEqual(after('DROP TRIGGER t', 'CREATE TRIGGER t AFTER INSERT ON a BEGIN DELETE FROM a; END'), ['the trigger t does another thing']);
  assert.deepEqual(after('DROP TRIGGER t', 'ALTER TABLE a RENAME TO b'), ['the table a is gone', 'the trigger t is gone']);
  assert.deepEqual(after('CREATE UNIQUE INDEX u ON a (b)'), ['the index u forbids what was allowed']);
  assert.deepEqual(after('DROP TABLE a', 'CREATE TABLE a (id TEXT PRIMARY KEY, b TEXT, c TEXT NOT NULL, d TEXT NOT NULL)', before[1]!), ['a.d has to be given']);
});

test('a file that a newer version has written is opened where that one says so, with all that is in it, and stays as new as it is', (t) => {
  const file = freshFile(t);
  const store = openStore(file);
  addChat(store);
  store.close();
  const read = () => {
    const db = new DatabaseSync(file);
    const said = { ...db.prepare('PRAGMA user_version').get(), ...db.prepare('PRAGMA application_id').get() };
    db.close();
    return said;
  };
  assert.deepEqual(read(), { user_version: steps.length, application_id: readableFrom });
  const asNewer = (from: number) => {
    const db = new DatabaseSync(file);
    db.exec(`PRAGMA user_version = ${steps.length + 2}; PRAGMA application_id = ${from}`);
    db.close();
  };
  asNewer(steps.length);
  const again = openStore(file);
  assert.equal(again.chats.get('c')!.title, 'c');
  again.close();
  assert.deepEqual(read(), { user_version: steps.length + 2, application_id: steps.length }, 'the newer one goes on where it was');
  asNewer(steps.length + 1);
  assert.throws(() => openStore(file), /newer CinderTrack/);
});
