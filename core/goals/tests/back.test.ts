import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

import { GoalSchema } from '../../../protocol/goals.ts';
import { until } from '../../chats/tests/world.ts';
import { commit, put, read, sh } from '../../git/tests/repositories.ts';
import { row } from './row.ts';

type Row = Awaited<ReturnType<typeof row>>;
const page = async (r: Row, name: string) => GoalSchema.parse(await r.w.core.goal(r.goals[name]!));
const back = async (r: Row, name: string) => {
  const { seen } = (await page(r, name)).takesBack!;
  await r.w.act({ type: 'goal-take-back', goalId: r.goals[name]!, seen });
  await until('it is over', () => r.w.store.settings.get('all', 'landing-line') === null);
};
const files = (r: Row) => sh(r.folder, 'ls-tree', '--name-only', 'main').split('\n').join(' ');

test('one of three that landed is taken back; the others stay, and so does what the person did since', async (t) => {
  const r = await row(t, { one: 'echo 1 > one.txt', two: 'echo 2 > two.txt; echo two >> a.txt', three: 'echo 3 > three.txt' });
  assert.equal((await page(r, 'two')).takesBack, null);
  for (const name of ['one', 'two', 'three']) {
    await r.press(name);
    assert.equal((await r.settled(name)).state, 'done');
  }
  commit(r.folder, 'mine', { 'mine.txt': 'mine\n' });
  put(r.folder, 'b.txt', 'open\n');
  const { takesBack } = await page(r, 'two');
  assert.deepEqual({ ...takesBack, seen: '' }, { commits: 1, into: 'main', server: null, others: 0, seen: '' });
  await assert.rejects(r.w.act({ type: 'goal-take-back', goalId: r.goals.two!, seen: 'old' }), { code: 'goal-moved' });
  await back(r, 'two');
  assert.deepEqual([files(r), read(r.folder, 'a.txt'), sh(r.folder, 'status', '--porcelain')], ['a.txt b.txt mine.txt one.txt three.txt', 'one\n', ' M b.txt']);
  const after = await page(r, 'two');
  assert.deepEqual([after.state, after.takesBack, after.landed!.what.back!.commit, r.said('two').at(-1)], ['done', null, sh(r.folder, 'rev-parse', 'main'), 'Taken back: a new commit in main undoes it.']);
  await r.w.act({ type: 'goal-take-back', goalId: r.goals.two!, seen: takesBack!.seen });
  assert.equal(sh(r.folder, 'rev-parse', 'main'), after.landed!.what.back!.commit, 'pressed twice it is one');
});

test('what came later on the same lines stops it: nothing changes, the page says why, and once that is gone it goes', async (t) => {
  const r = await row(t, { one: 'echo goal > a.txt' });
  await r.press('one');
  await r.settled('one');
  const at = commit(r.folder, 'later', { 'a.txt': 'later\n' });
  await back(r, 'one');
  const { stuck, takesBack, landed } = await page(r, 'one');
  assert.deepEqual([stuck!.text, landed!.what.back, takesBack!.commits], ['It was not taken back. What came later changed the same places: a.txt.', undefined, 1]);
  assert.deepEqual([sh(r.folder, 'rev-parse', 'main'), sh(r.folder, 'status', '--porcelain')], [at, '']);
  sh(r.folder, 'revert', '--no-edit', 'HEAD');
  await back(r, 'one');
  assert.deepEqual([(await page(r, 'one')).stuck, read(r.folder, 'a.txt')], [null, 'one\n']);
});

test('what was pushed is taken back on the server too, however the project lands by now; one that says no leaves both as they are', async (t) => {
  const r = await row(t, { one: 'echo 1 > one.txt' }, { landing: { how: 'merge-push' } });
  await r.press('one');
  await r.settled('one');
  r.w.core.settings.change('r', { landing: { how: 'merge', into: null, after: null, commits: 'app' } });
  assert.deepEqual([(await page(r, 'one')).takesBack!.server, (await page(r, 'one')).takesBack!.keeps], ['origin/main', undefined]);
  const hook = `${r.server}/hooks/pre-receive`;
  fs.mkdirSync(`${r.server}/hooks`, { recursive: true });
  fs.writeFileSync(hook, '#!/bin/sh\necho no pushing here; exit 1\n', { mode: 0o755 });
  await back(r, 'one');
  assert.match((await page(r, 'one')).stuck!.text, /^It was not taken back\. [^]*push/);
  assert.ok(files(r).includes('one.txt'));
  fs.rmSync(hook);
  await back(r, 'one');
  assert.deepEqual([files(r), sh(r.server, 'ls-tree', '--name-only', 'main').split('\n').join(' ')], ['a.txt b.txt', 'a.txt b.txt']);
});

test('what this landing did not push itself stays on the server, and that is said before the press and after it', async (t) => {
  const r = await row(t, { one: 'echo 1 > one.txt' });
  await r.press('one');
  await r.settled('one');
  assert.equal((await page(r, 'one')).takesBack!.keeps, undefined);
  sh(r.folder, 'push', '-q', 'origin', 'main');
  const { takesBack } = await page(r, 'one');
  assert.deepEqual([takesBack!.server, takesBack!.keeps], [null, 'origin/main']);
  await back(r, 'one');
  assert.equal((await page(r, 'one')).landed!.what.back!.keeps, 'origin/main');
  assert.equal(r.said('one').at(-1), 'Taken back: a new commit in main undoes it. origin/main still has the work. Push main to undo it there too.');
  assert.ok(sh(r.server, 'ls-tree', '--name-only', 'main').includes('one.txt'));
});

test('worked on again it begins a round in a folder of its own with the old change in it, and lands again', async (t) => {
  const r = await row(t, { one: 'echo 1 > one.txt; echo goal > a.txt', 'a bit more': 'echo more >> one.txt' });
  await r.press('one');
  await r.settled('one');
  commit(r.folder, 'mine', { 'mine.txt': 'mine\n' });
  const send = () => r.w.act({ type: 'goal-send-back', goalId: r.goals.one!, round: 1, text: 'a bit more' });
  await assert.rejects(send(), { code: 'goal-state' }, 'not before it was taken back');
  await back(r, 'one');
  await send();
  const chatId = r.chats.one!;
  assert.deepEqual([r.line('one').state, r.line('one').round, r.w.line(chatId).cutFrom], ['working', 2, 'main']);
  const folder = r.worktree('one');
  assert.notEqual(folder, r.folder);
  // Its new agent counts its turns from one again.
  await until('its turn', () => r.w.said(chatId).includes('> a bit more') && fs.existsSync(`${folder}/one.txt`) && read(folder, 'one.txt') === '1\nmore\n' && r.w.line(chatId).state === 'resting');
  assert.deepEqual([read(folder, 'one.txt'), read(folder, 'a.txt'), read(folder, 'mine.txt')], ['1\nmore\n', 'goal\n', 'mine\n']);
  assert.deepEqual((await page(r, 'one')).files.map(({ path }) => path), ['a.txt', 'one.txt']);
  assert.deepEqual([(await page(r, 'one')).landed, (await page(r, 'one')).takesBack], [null, null]);
  await assert.rejects(send());
  await r.prove('one');
  await r.press('one');
  assert.equal((await r.settled('one')).state, 'done');
  assert.equal(read(r.folder, 'one.txt'), '1\nmore\n');
  await back(r, 'one');
  assert.deepEqual([files(r), fs.existsSync(folder)], ['a.txt b.txt mine.txt', false]);
});

test('sent back from three windows at once it is one round, in one folder, with the words of the first', async (t) => {
  const r = await row(t, { one: 'echo 1 > one.txt', first: 'true', second: 'true', third: 'true' });
  await r.press('one');
  await r.settled('one');
  await back(r, 'one');
  const trees = () => sh(r.folder, 'worktree', 'list').split('\n').length;
  const before = trees();
  const all = await Promise.allSettled(['first', 'second', 'third'].map((text) => r.w.act({ type: 'goal-send-back', goalId: r.goals.one!, round: 1, text })));
  assert.deepEqual(all.map((one) => (one.status === 'rejected' ? one.reason.code : one.status)), ['fulfilled', 'goal-moved', 'goal-moved']);
  assert.deepEqual([r.line('one').round, trees()], [2, before + 1]);
});

test('a commit on the goal\'s own branch, and one in a pull request, have nothing to take back here', async (t) => {
  const r = await row(t, { one: 'echo 1 > one.txt' }, { landing: { how: 'commit' } });
  await r.press('one');
  await r.settled('one');
  assert.equal((await page(r, 'one')).takesBack, null);
});
