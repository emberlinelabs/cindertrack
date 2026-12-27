import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { until } from '../../chats/tests/world.ts';
import { newFolder, put, read, sh } from '../../git/tests/repositories.ts';
import { orderOf } from '../../../protocol/landing-order.ts';
import { row } from './row.ts';

test('three goals pressed in the same moment land one after the other', async (t) => {
  const log = path.join(newFolder('log'), 'log');
  const { w, folder, seen, goals, settled } = await row(t, { one: 'echo 1 > one.txt', two: 'echo 2 > two.txt', three: 'echo 3 > three.txt' }, { tests: `echo in >> '${log}'; sleep 0.2; echo out >> '${log}'` });
  fs.rmSync(log);
  const presses = await Promise.all(['one', 'two', 'three'].map(async (name) => ({ type: 'goal-land', goalId: goals[name]!, seen: await seen(name) }) as const));
  await Promise.all(presses.map((press) => w.act(press)));
  for (const name of ['one', 'two', 'three']) assert.equal((await settled(name)).state, 'done');
  assert.equal(sh(folder, 'show', 'main:one.txt', 'main:two.txt', 'main:three.txt'), '1\n2\n3');
  // The first needs none after its proof; each other is tested with all before it, once.
  assert.equal(fs.readFileSync(log, 'utf8'), 'in\nout\nin\nout\n');
});

/** Tests that hold a landing until `go` is there; until it is asked to hold they pass at once. */
function gate() {
  const folder = newFolder('gate');
  const [hold, go, at] = ['hold', 'go', 'at'].map((name) => path.join(folder, name)) as [string, string, string];
  return {
    command: `if [ -e '${hold}' ]; then echo at >> '${at}'; until [ -e '${go}' ]; do sleep 0.02; done; fi`,
    hold: () => fs.writeFileSync(hold, ''),
    open: () => fs.writeFileSync(go, ''),
    reached: () => until('a landing at its tests', () => fs.existsSync(at)),
  };
}
const three = { one: 'echo 1 > one.txt', two: 'echo 2 > two.txt', three: 'echo 3 > three.txt' };
/** `git log` of what landed, the oldest first. */
const landed = (folder: string, branch = 'main') => sh(folder, 'log', '--reverse', '--first-parent', '--no-merges', '--format=%s', branch).split('\n');
type Row = Awaited<ReturnType<typeof row>>;
const landAll = async (r: Row, ...names: string[]) => r.w.act({ type: 'goals-land', goals: await Promise.all(names.map(async (name) => ({ goalId: r.goals[name]!, seen: await r.seen(name) }))) });

test('one that is red on top of the others asks, and those behind it land', async (t) => {
  const r = await row(t, three, { tests: 'test ! -e one.txt || test ! -e two.txt' });
  await landAll(r, 'one', 'two', 'three');
  assert.deepEqual([(await r.settled('one')).state, (await r.settled('three')).state], ['done', 'done']);
  const two = await r.settled('two');
  assert.deepEqual([two.state, two.question!.options], ['needs-you', ['Let the agent do it', 'Later']]);
  assert.match(two.question!.text, /the tests are red/);
  assert.deepEqual(fs.readdirSync(r.folder).filter((name) => name.endsWith('.txt')).sort(), ['a.txt', 'b.txt', 'one.txt', 'three.txt']);
  assert.equal(sh(r.folder, 'status', '--porcelain'), '');
  assert.equal(r.w.store.settings.get('all', 'landing-line'), null);
});

test('who waits is told its place; one that is sent back, dropped or held back leaves the line, and a setting that changes meanwhile changes nothing', async (t) => {
  const { command, hold, open, reached } = gate();
  const r = await row(t, { ...three, four: 'echo 4 > four.txt', five: 'echo 5 > five.txt', six: 'echo 6 > six.txt' }, { tests: command });
  // The second is the first that is tested again.
  hold();
  await landAll(r, 'one', 'two', 'three', 'four', 'five', 'six');
  await reached();
  assert.deepEqual(['two', 'three', 'four', 'five', 'six'].map((name) => [r.line(name).state, r.line(name).waitsToLand]), [['landing', undefined], ['ready', 1], ['ready', 2], ['ready', 3], ['ready', 4]]);
  await r.w.act({ type: 'goal-send-back', goalId: r.goals.three!, round: 1, text: 'more' });
  await r.w.act({ type: 'goal-drop', goalId: r.goals.four! });
  await r.w.act({ type: 'goal-not-yet', goalId: r.goals.five! });
  assert.deepEqual([r.line('five').state, r.line('five').waitsToLand, r.line('six').waitsToLand], ['ready', undefined, 1]);
  r.w.store.goals.change(r.goals.six!, { land: { how: 'commit', into: null, after: null } });
  open();
  assert.equal((await r.settled('six')).state, 'done');
  // Its agent may be through with its new round by now, and then it asks.
  assert.ok(['working', 'needs-you'].includes(r.line('three').state));
  assert.deepEqual([r.line('four').state, r.line('five').state], ['dropped', 'ready']);
  assert.deepEqual(fs.readdirSync(r.folder).filter((name) => name.endsWith('.txt')).sort(), ['a.txt', 'b.txt', 'one.txt', 'six.txt', 'two.txt']);
});

test('an old press of one leaves that one out and names it; the others land', async (t) => {
  const r = await row(t, three);
  const presses = await Promise.all(['one', 'two', 'three'].map(async (name) => ({ goalId: r.goals[name]!, seen: name === 'two' ? 'old' : await r.seen(name) })));
  await assert.rejects(r.w.act({ type: 'goals-land', goals: presses }), { code: 'goal-moved', text: /what you saw any more: two\. / });
  assert.deepEqual([(await r.settled('one')).state, r.line('two').state, (await r.settled('three')).state], ['done', 'ready', 'done']);
});

test('a file of the person in the way stops only the one that touches it, and stays as it is', async (t) => {
  const r = await row(t, { ...three, two: 'echo 2 > a.txt' });
  put(r.folder, 'a.txt', 'mine\n');
  await landAll(r, 'one', 'two', 'three');
  assert.deepEqual([(await r.settled('one')).state, (await r.settled('two')).state, (await r.settled('three')).state], ['done', 'needs-you', 'done']);
  assert.match(r.line('two').question!.text, /in the way[^]*a\.txt/);
  assert.equal(sh(r.folder, 'status', '--porcelain'), ' M a.txt');
  assert.equal(read(r.folder, 'a.txt'), 'mine\n');
});

test('another branch does not wait', async (t) => {
  const { command, hold, open, reached } = gate();
  const r = await row(t, three, { tests: command });
  sh(r.folder, 'branch', 'side');
  r.w.store.goals.change(r.goals.three!, { land: { how: 'merge', into: 'side', after: null } });
  hold();
  await landAll(r, 'one', 'two', 'three');
  await reached();
  assert.equal((await r.settled('three')).state, 'done');
  assert.equal(r.line('two').state, 'landing');
  open();
  assert.equal((await r.settled('two')).state, 'done');
  assert.deepEqual([landed(r.folder, 'side').includes('three'), landed(r.folder).includes('three')], [true, false]);
});

test('the command after a landing runs once after the last of a line, also when that one does not land', async (t) => {
  const log = path.join(newFolder('log'), 'log');
  const after = `ls *.txt | tr '\\n' ' ' >> '${log}'; echo >> '${log}'`;
  const r = await row(t, three, { tests: 'test ! -e one.txt || test ! -e three.txt', landing: { after } });
  await landAll(r, 'one', 'two', 'three');
  assert.equal((await r.settled('three')).state, 'needs-you');
  await until('the command', () => fs.existsSync(log) && r.said('two').some((text) => text.includes('ran after it')));
  assert.equal(read(path.dirname(log), 'log'), 'a.txt b.txt one.txt two.txt \n');
  assert.equal(r.w.store.settings.get('all', 'landing-owed'), null);
});

test('the oldest first, and behind it what shares a file with it', () => {
  const goal = (id: string, readyAt: number, ...files: string[]) => ({ id, readyAt, files });
  assert.deepEqual(orderOf([goal('c', 3, 'z'), goal('a', 1, 'x'), goal('b', 2, 'y'), goal('d', 4, 'x', 'w'), goal('e', 5, 'w')]), ['a', 'd', 'e', 'b', 'c']);
  assert.deepEqual(orderOf([]), []);
});
