import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { Holds } from '../../../protocol/goals.ts';
import { until } from '../../chats/tests/world.ts';
import { holdsOn, piecesOf, without, type Limits } from '../holds.ts';
import { world } from './help.ts';

const before = {
  'price.mjs': 'export const price = (n) => n * 2;\n\n\n\n\nexport const name = () => "a";\n\n\n\n\nexport const tax = (n) => n;\n',
  'tests/t.mjs': '',
};
const after = { 'price.mjs': 'export const price = (n) => n * 3;\n\n\n\n\nexport const name = () => "b";\n\n\n\n\nexport const tax = (n) => n + 1;\n' };
const imports = 'import assert from "node:assert"; import * as it from "../price.mjs";\n';
const good = `${imports}assert.equal(it.price(1), 3); assert.equal(it.tax(1), 2);\n`;

/** A goal that is ready with this change and this test, and what is found of it. */
async function goalWith(t: TestContext, files: Record<string, string>, { base = before as Record<string, string>, limits = {} as Partial<Limits>, where = false, programs = [] as string[] } = {}) {
  const its = world(t);
  const { store, goals, folder } = its;
  const put = (all: Record<string, string>) => { for (const [name, text] of Object.entries(all)) { mkdirSync(path.dirname(path.join(folder, name)), { recursive: true }); writeFileSync(path.join(folder, name), text); } };
  put(base);
  if (where) put({ where: path.join(folder, 'price.mjs') });
  execFileSync('git', ['-C', folder, 'add', '-A']);
  execFileSync('git', ['-C', folder, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-qm', 'before']);
  const { id } = await its.open();
  put(files);
  for (const name of programs) chmodSync(path.join(folder, name), 0o755);
  for (const name of Object.keys(files)) its.makes(name, files[name]!);
  const place = path.join(folder, '../data/holds');
  const make = () => holdsOn({ store, environment: () => process.env, place, isWanted: () => true, see: goals.see, goalOf: (one) => store.goals.get(one) as never, limits: { run: 60_000, pieces: 60_000, most: 24, rest: 1, ...limits } });
  const holds = make();
  t.after(() => holds.close());
  assert.equal((await goals.prove(id, { kind: 'tests', command: 'node tests/t.mjs' }, 'maker')).ok, true);
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: true });
  const now = () => holds.of(store.goals.get(id) as never);
  const found = async (): Promise<Holds> => until('an answer', () => { const one = now(); return one && one.state !== 'running' ? one : null; });
  return { ...its, id, holds, make, now, found, place, put };
}

test('a good test holds the change; the piece no test would miss is named, and nothing is written outside the copy', async (t) => {
  const { found, folder, place } = await goalWith(t, { ...after, 'tests/t.mjs': good });
  const { state, whole, pieces } = await found();
  assert.deepEqual([state, whole], ['done', 'held']);
  assert.deepEqual(pieces.toSorted((a, b) => a.from - b.from).map(({ from, to, held }) => [from, to, held]), [[1, 1, true], [6, 6, false], [11, 11, true]]);
  assert.equal(readFileSync(path.join(folder, 'price.mjs'), 'utf8'), after['price.mjs']);
  await until('the copy is gone', () => readdirSync(place).length === 0);
});

test('a new program is one again when it is put back, or every test after it would fail and seem to hold', async (t) => {
  const runs = 'import { execFileSync } from "node:child_process"; assert.equal(String(execFileSync("./run.sh")), "ran\\n");\n';
  const { found } = await goalWith(t, { ...after, 'run.sh': '#!/bin/sh\necho ran\n', 'tests/t.mjs': `${good}${runs}` }, { programs: ['run.sh'] });
  const { pieces } = await found();
  assert.deepEqual(pieces.map(({ path: file, from, held }) => [file, from, held]).sort(), [['price.mjs', 1, true], ['price.mjs', 11, true], ['price.mjs', 6, false], ['run.sh', 1, true]]);
});

const nothing: [name: string, test: string][] = [
  ['asserts true', `${imports}assert.ok(true);\n`],
  ['only that it is there', `${imports}assert.equal(typeof it.price, "function");\n`],
  ['what was so before', `${imports}assert.equal(it.price(0), 0);\n`],
  ['a broad range', `${imports}assert.ok(it.price(1) > 1);\n`],
  ['a swallowed failure', `${imports}try { assert.equal(it.price(1), 3); } catch {}\n`],
  ['a promise nobody waits for', `${imports}Promise.resolve().then(() => { if (it.price(1) !== 3) console.log("wrong"); });\n`],
  ['reckoned with itself', `${imports}assert.equal(it.price(2), it.price(1) * 2);\n`],
  ['only the names', `${imports}assert.deepEqual(Object.keys(it), ["name", "price", "tax"]);\n`],
  ['an empty list of cases', `${imports}for (const [n, m] of []) assert.equal(it.price(n), m);\n`],
  ['switched off', `${imports}const skip = true; if (!skip) assert.equal(it.price(1), 3);\n`],
];
test('ten tests that prove nothing are each known as such', async (t) => {
  for (const [name, text] of nothing) await t.test(name, async (each) => {
    const { found } = await goalWith(each, { ...after, 'tests/t.mjs': text });
    const { state, whole, pieces } = await found();
    assert.deepEqual([state, whole, pieces], ['done', 'not-held', []]);
  });
});

test('nothing is claimed where the tests look somewhere else, where only tests changed, and where they take too long', async (t) => {
  await t.test('a test that reads none of the files', async (each) => {
    const { found } = await goalWith(each, { ...after, 'tests/t.mjs': '' });
    assert.deepEqual([(await found()).state, (await found()).why], ['cannot', 'not-in-a-copy']);
  });
  await t.test('the original by its whole path', async (each) => {
    // Where the project lies stands in a file that Git ignores, as with an environment of Python.
    const at = 'import { readFileSync } from "node:fs"; import assert from "node:assert"; const it = await import(readFileSync(new URL("../where", import.meta.url), "utf8")); assert.equal(it.price(1), 3);\n';
    const { found } = await goalWith(each, { ...after, 'tests/t.mjs': at }, { base: { ...before, '.gitignore': 'where\n' }, where: true });
    assert.deepEqual([(await found()).state, (await found()).why], ['cannot', 'not-in-a-copy']);
  });
  await t.test('only tests', async (each) => {
    const { found } = await goalWith(each, { 'tests/t.mjs': 'process.exitCode = 0;\n' });
    assert.deepEqual([(await found()).state, (await found()).why], ['cannot', 'only-tests']);
  });
  await t.test('too slow', async (each) => {
    const { found } = await goalWith(each, { ...after, 'tests/t.mjs': `${good}setTimeout(() => {}, 1500);\n` }, { limits: { run: 700 } });
    assert.deepEqual([(await found()).state, (await found()).why], ['cannot', 'too-slow']);
  });
});

test('a test that passes every second time makes no piece loose', async (t) => {
  const count = path.join(tmpdir(), `holds-${process.pid}-count`);
  const flaky = `${imports}import fs from "node:fs"; const f = ${JSON.stringify(count)}; const n = fs.existsSync(f) ? Number(fs.readFileSync(f)) : 0; if (it.price(1) !== 3) { fs.writeFileSync(f, String(n + 1)); assert.ok(n % 2 === 0); }\n`;
  const { found } = await goalWith(t, { ...after, 'tests/t.mjs': flaky });
  const { whole, pieces } = await found();
  assert.equal(whole, 'held');
  assert.equal(pieces.find(({ from }) => from === 1)!.held, true);
  execFileSync('rm', ['-f', count]);
});

test('what there is no time for says so', async (t) => {
  const { found } = await goalWith(t, { ...after, 'tests/t.mjs': good }, { limits: { most: 1 } });
  assert.equal((await found()).pieces.filter(({ held }) => held === null).length, 2);
});

test('sent back it stops at once, its copy goes and no result stands; what a core left in the middle is begun again', async (t) => {
  const { goals, id, now, holds, make, place, store } = await goalWith(t, { ...after, 'tests/t.mjs': `${good}setTimeout(() => {}, 600);\n` });
  await until('it runs', () => now()?.state === 'running' && existsSync(place));
  await holds.close();
  assert.equal(readdirSync(place).length, 0);
  store.settings.set(id, 'holds', { proof: 'x', state: 'running', whole: null, pieces: [], took: 0 });
  const second = make();
  t.after(() => second.close());
  await second.begin();
  await until('it is begun again', () => second.of(store.goals.get(id) as never)?.state === 'running');
  goals.sendBack(id, 'Once more');
  await until('it is gone', () => store.settings.get(id, 'holds') === null && readdirSync(place).length === 0);
  assert.equal(second.of(store.goals.get(id) as never), null);
});

test('a file written meanwhile throws the result away', async (t) => {
  const { id, now, store, put } = await goalWith(t, { ...after, 'tests/t.mjs': `${good}setTimeout(() => {}, 300);\n` });
  await until('it runs', () => now()?.state === 'running');
  put({ 'price.mjs': `${after['price.mjs']}// more\n` });
  await until('the goal is at work again', () => store.goals.get(id)!.state === 'working');
  await until('nothing is said', () => store.settings.get(id, 'holds') === null);
});

test('pieces: neighbours of three lines or less are one, and each can be taken out alone, bytes and all', () => {
  const old = Buffer.from('a\nb\nc\nd\ne\nf\ng\nh\n\xff\nj\n', 'latin1');
  const now = Buffer.from('A\nb\nc\nd\nE\nf\ng\nh\n\xff\nj\nk\n', 'latin1');
  const pieces = piecesOf('x', [{ old: 1, new: 1, heading: '', cut: [], lines: ['-a', '+A', ' b', ' c', ' d', '-e', '+E', ' f', ' g', ' h', ' ?', ' j', '+k'] }]);
  assert.deepEqual(pieces.map(({ from, to, added, removed, old: its }) => [from, to, added, removed, its]), [[1, 5, 2, 2, [1, 5]], [11, 11, 1, 0, [11, 10]]]);
  assert.equal(without(now, old, pieces[0]!).toString('latin1'), 'a\nb\nc\nd\ne\nf\ng\nh\n\xff\nj\nk\n');
  assert.equal(without(now, old, pieces[1]!).toString('latin1'), 'A\nb\nc\nd\nE\nf\ng\nh\n\xff\nj\n');
});
