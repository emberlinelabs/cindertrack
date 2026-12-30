import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Alone, Proof } from '../../../protocol/goals.ts';
import { touches } from '../../../protocol/way-through.ts';
import { mayLandAlone, wouldHave, type Judged } from '../alone.ts';

const rule: Alone = { read: false, lines: 200, files: 5, never: ['package.json', 'migrations/**', '.github/**', '**/auth/**'] };
const proof = (kind: Proof['kind'], more: Partial<Proof> = {}): Proof => ({ id: kind, round: 1, kind, text: '', ok: true, old: false, chatId: 'c', at: 1, ...more });
const file = (path: string, added = 1, removed = 0) => ({ path, added, removed });
const goal = (more: Partial<Judged> = {}): Judged => ({ missing: [], proofs: [proof('tests')], red: [], files: [file('a.ts')], turned: [], apart: [], decided: 0, ignored: null, isBlind: false, byKey: false, ...more });
const why = (more: Partial<Judged>, its: Partial<Alone> = {}) => mayLandAlone({ ...rule, ...its }, goal(more));

test('it lands alone only when each line of the rule holds, and says the first that does not', () => {
  assert.equal(why({}), true);
  assert.equal(why({ missing: ['tried'] }), 'missing');
  assert.equal(why({ decided: 1 }), 'decided');
  assert.equal(why({ byKey: true }), 'key');
  assert.equal(why({ isBlind: true }), 'blind');
  assert.equal(why({ files: [] }), 'nothing');
  assert.equal(why({ apart: [{ ...file('b.ts'), mark: 'm', by: [], before: false, committed: true, late: false }] }), 'apart');
  assert.equal(why({ ignored: { files: ['.env'], more: 0, again: [] } }), 'ignored');
  assert.equal(why({ ignored: { files: [], more: 0, again: [{ path: 'node_modules', bytes: 1 }] } }), true);
});

test('tests must have passed: that there are none, an old run, a red one and a red one beside it are a no', () => {
  assert.equal(why({ proofs: [] }), 'tests');
  assert.equal(why({ proofs: [proof('missing', { ok: false })] }), 'tests');
  assert.equal(why({ proofs: [proof('tests', { old: true })] }), 'tests');
  assert.equal(why({ proofs: [proof('tests'), proof('tests', { ok: false })] }), 'tests');
  assert.equal(why({ proofs: [proof('tests'), proof('missing', { ok: false })] }), 'unchecked', 'something was said not to be checked');
  assert.equal(why({ red: ['npm run lint'] }), 'red');
});

test('another agent has to have read it where the rule says so, and to have left no fault', () => {
  assert.equal(why({}, { read: true }), 'read');
  assert.equal(why({ proofs: [proof('tests'), proof('read', { found: 2, fixed: 2 })] }, { read: true }), true);
  assert.equal(why({ proofs: [proof('tests'), proof('read', { found: 2, fixed: 1, ok: false })] }, { read: true }), 'read');
  assert.equal(why({ proofs: [proof('tests'), proof('read', { old: true })] }, { read: true }), 'read');
  assert.equal(why({ proofs: [proof('tests'), proof('read', { found: 1, fixed: 0, ok: false })] }), 'read', 'a fault that is left is a no also where nobody has to read');
});

test('200 lines and 5 files are in, one more is not; what is moved counts under both names', () => {
  assert.equal(why({ files: [file('a.ts', 150, 50)] }), true);
  assert.equal(why({ files: [file('a.ts', 150, 51)] }), 'lines');
  assert.equal(why({ files: ['1', '2', '3', '4', '5'].map((name) => file(name)) }), true);
  assert.equal(why({ files: ['1', '2', '3', '4', '5', '6'].map((name) => file(name)) }), 'files');
  // As the core tells one that was moved.
  assert.equal(why({ files: [file('old.ts', 0, 101), file('new.ts', 101, 0)] }), 'lines');
  assert.equal(why({ files: [file('auth/old.ts', 0, 1), file('new.ts', 1, 0)] }), 'never');
});

test('a file whose lines nobody can count, or that became another kind of thing, is a no', () => {
  assert.equal(why({ files: [file('a.png', 0, 0)] }), 'kind');
  assert.equal(why({ turned: ['a.ts'] }), 'kind');
});

test('which files are never touched: a name anywhere, a folder with all in it, * within a folder and ** across them', () => {
  const all: [string, string, boolean][] = [
    ['package.json', 'package.json', true], ['package.json', 'web/package.json', true], ['package.json', 'PACKAGE.JSON', true], ['package.json', 'package.json.md', false], ['package.json', 'my-package.json', false],
    ['migrations/**', 'migrations/1.sql', true], ['migrations/**', 'Migrations/a/b.sql', true], ['migrations/**', 'migrations.ts', false],
    ['**/auth/**', 'auth/a.ts', true], ['**/auth/**', 'src/deep/auth/x/y.ts', true], ['**/auth/**', 'src/author/x.ts', false], ['**/auth/**', 'src/auth', false],
    ['db', 'db/a.sql', true], ['db', 'src/db/a.sql', true], ['db/', 'db/a.sql', true], ['./src/db', 'src/db/x/a.sql', true], ['/src/db', 'other/src/db/a.sql', false],
    ['*.sql', 'a/b.sql', true], ['src/*.ts', 'src/a.ts', true], ['src/*.ts', 'src/a/b.ts', false], ['a.b', 'aXb', false], ['a(b', 'a(b', true], ['[id].ts', '[id].ts', true],
    ['', 'a.ts', false], ['/', 'a.ts', false], ['**', 'a/b.ts', true], ['caf\u00e9', 'cafe\u0301/a.ts', true],
  ];
  for (const [pattern, name, is] of all) assert.equal(touches([pattern], name), is, `${pattern} on ${name}`);
  assert.equal(why({ files: [file('src/Auth/a.ts')] }), 'never');
});

test('how many of those that landed would have landed so', () => {
  assert.deepEqual(wouldHave(rule, [goal(), goal({ files: [file('a', 201)] }), goal()]), { yes: 2, of: 3 });
  assert.deepEqual(wouldHave(rule, []), { yes: 0, of: 0 });
});
