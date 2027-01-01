import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';

import type { Adapter } from '../../../adapters/contract.ts';
import { scriptedAdapter, scriptedEnvironment, type Step } from '../../../adapters/testkit/scripted.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import { newId } from '../../../protocol/ids.ts';
import { newFolder, newRepository, put, sh } from '../../git/tests/repositories.ts';
import { makeWorktree } from '../../git/worktree.ts';
import { roundsWorld } from '../../rounds/tests/help.ts';
import type { Change } from '../../store/open.ts';
import { Remote } from './remote.ts';
import { endRunners, message, openWorld, options, until, type World } from './world.ts';

const began: AgentEvent = { type: 'turn-began', turnId: 't{n}' };
const never: Step = { step: 'await', command: 'fold' };
const hang: Step[] = [began, { step: 'person' }, never];

const putAway = async (w: World, chatId: string) => {
  await w.act({ type: 'archive', chatId, archived: true });
  await w.act({ type: 'delete', chatId }, 'phone', `delete ${w.store.chats.lines().length}`);
};

/** A chat begun for another one, which did a turn of its own. */
async function helperOf(w: World, parentChatId: string, text = 'help'): Promise<string> {
  const id = newId();
  const { projectId, adapter, folder } = w.chat(parentChatId);
  w.store.chats.add({ id, projectId, parentChatId, title: 'The helper', adapter, options, folder, createdAt: Date.now() });
  await w.send(id, text);
  return id;
}

/** The tables of the file in which one of these stands anywhere. */
function tablesWith(home: string, words: string[]): string[] {
  const db = new DatabaseSync(path.join(home, 'cindertrack.db'), { readOnly: true });
  const names = db.prepare(`SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'texts%'`).all().map((row) => row.name as string);
  const found = names.filter((name) => db.prepare(`SELECT * FROM "${name}"`).all().some((row) => words.some((word) => JSON.stringify(row).includes(word))));
  db.close();
  return found.sort();
}

test('deleted: nothing of the chat, its helper and its goal is left in the store or on the disk, and all else is as it was', async (t) => {
  const w = await openWorld(t, {});
  const [chatId, other] = [await w.begin('Purple elephants'), await w.begin('Something else')];
  await w.turns(chatId, 1);
  await w.turns(other, 1);
  const helper = await helperOf(w, chatId, 'purple mice');
  await w.turns(helper, 1);

  const file = w.core.files.keep(chatId, { name: 'a.txt', mime: 'text/plain' }, Buffer.from('x'));
  await w.act({ type: 'send', chatId, message: { ...message('purple file'), files: [file] } });
  await w.turns(chatId, 2);
  await w.act({ type: 'draft', chatId, text: 'purple draft', files: [] }, 'phone', 'press 1');
  await w.core.goals.open({ chatId, title: 'purple goal', wish: 'Paint' });
  const [goal] = w.store.goals.list();
  await w.act({ type: 'goal-check', goalId: goal!.id, round: 1, kind: 'read' }, 'phone', 'press 2');
  const reader = w.store.goalChats.ofGoal(goal!.id).find(({ role }) => role === 'reader')!.chatId;
  await w.turns(reader, 1);
  await w.act({ type: 'goal-drop', goalId: goal!.id });
  for (const title of ['purple board', 'the pinned one']) await w.core.surfaces.put(chatId, null, { title, drawing: ['x'] });
  const [pinned, board] = ['the pinned one', 'purple board'].map((title) => w.store.surfaces.lines().find((one) => one.title === title)!.id) as [string, string];
  await w.act({ type: 'surface-pin', surfaceId: pinned, pinned: true });
  await w.act({ type: 'surface-pin', surfaceId: board, pinned: false }, 'phone', 'press 3');
  w.core.files.keep(board, { name: 'b.png', mime: 'image/png' }, Buffer.from('x'));

  const rest = JSON.stringify([w.line(other), w.rows(other)]);
  const changes: Change[] = [];
  w.store.onChange((change) => changes.push(change));
  await putAway(w, chatId);

  const ids = [chatId, helper, reader];
  assert.deepEqual(tablesWith(w.home, [...ids, goal!.id, board, 'urple']), ['deleted']);
  assert.deepEqual([w.store.findWords('purple', 9), w.store.findWords('something', 9).length], [[], 2]);
  assert.deepEqual([fs.readdirSync(path.join(w.home, 'files')).filter((name) => [...ids, board].includes(name)), w.runs().length], [[], 1]);
  assert.equal(JSON.stringify([w.line(other), w.rows(other)]), rest);
  const { chatId: its, goalId, title } = w.store.surfaces.get(pinned)!;
  assert.deepEqual([its, goalId, title], [null, null, 'the pinned one']);
  const last = changes.at(-1)!;
  assert.deepEqual([last.chats.toSorted(), last.goals, last.surfaces], [ids.toSorted(), [goal!.id], [board, pinned]]);

  // Orders that come once more, late.
  await w.act({ type: 'delete', chatId });
  await w.begin('Purple elephants', { chatId });
  assert.deepEqual([w.store.chats.get(chatId), w.store.chats.lines().length], [null, 1]);
  await assert.rejects(w.send(chatId, 'more'), { code: 'no-chat' });
});

test('only a chat that was put away and rests, with all that belongs to it, can be deleted', async (t) => {
  const w = await openWorld(t, { hang });
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  const gone = () => w.act({ type: 'delete', chatId });
  await assert.rejects(gone(), { code: 'not-archived' });

  const helper = await helperOf(w, chatId, 'hang');
  await until('the helper works', () => w.chat(helper).turnId);
  await w.act({ type: 'archive', chatId, archived: true });
  await assert.rejects(gone(), { code: 'busy', text: /"The helper"/ });
  await w.act({ type: 'stop', chatId: helper });
  await w.turns(helper, 1);

  await w.core.goals.open({ chatId, title: 'Paint it', wish: 'Paint' });
  await assert.rejects(gone(), { code: 'busy', text: /"Paint it"/ });
  assert.equal(w.rows(chatId).length > 0 && w.rows(helper).length > 0, true);
  await w.act({ type: 'goal-drop', goalId: w.store.goals.list()[0]!.id });
  await gone();
  assert.deepEqual(w.store.chats.lines(), []);
});

test('with a goal whose rounds were in several chats goes only what the deleted one used; its schedule and the other chat stay', async (t) => {
  const w = await roundsWorld(t, { hang });
  const first = await w.begin('one');
  await w.turns(first, 1);
  const goal = await w.core.goals.open({ chatId: first, title: 'Fresh packages', wish: 'Bring them up to date' });
  await w.send(first, 'two');
  await w.turns(first, 2);
  w.core.goals.nothing(goal.id);
  const its = await w.make({ prompt: '', opens: { kind: 'goal', goalId: goal.id } });
  w.core.rounds.runNow(its);
  await w.over(its, 1);
  const second = w.runs(its)[0]!.chatId!;
  assert.notEqual(second, first);
  assert.deepEqual([w.core.stats.of({}).total.turns, w.core.stats.of({}).goals.length], [3, 1]);

  const other = await w.make({ prompt: 'hang' });
  w.core.rounds.runNow(other);
  const third = await until('the chat of the run', () => w.runs(other)[0]!.chatId);
  await until('it works', () => w.chat(third).turnId);
  await w.act({ type: 'stop', chatId: third });
  await w.over(other, 1);

  await w.act({ type: 'goal-drop', goalId: goal.id });
  const db = new DatabaseSync(path.join(w.home, 'cindertrack.db'));
  db.exec(`UPDATE used_days SET adapter = 'the one before' WHERE chat_id = '${first}' AND goal_id <> ''`);
  for (const id of ['', goal.id]) db.prepare(`INSERT INTO used_prices VALUES ('2026-12-01', ?, ?, 'm', 0, 10, 0.5)`).run(first, id);
  await putAway(w, second);
  const [left] = db.prepare('SELECT adapter FROM used_days WHERE chat_id = ?').all(first);
  assert.deepEqual(db.prepare('SELECT goal_id, tokens, price FROM used_prices').all().map((row) => ({ ...row })), [{ goal_id: '', tokens: 20, price: 1 }], 'what it cost too');
  db.close();
  assert.equal(left!.adapter, 'the one before', 'what was used stays with the agent that used it');
  const { total, goals, chats } = w.core.stats.of({});
  assert.deepEqual([total.turns, goals, chats.map(({ chatId }) => chatId).sort()], [3, [], [first, third].sort()], 'the turns before the goal and for it are one sum');
  assert.deepEqual([w.runs(its)[0]!.chatId, w.runs(its)[0]!.goalId, w.shown(its).name], [null, null, 'Standup']);
  assert.deepEqual(tablesWith(w.home, [second]), ['deleted']);
});

async function withWorktree(t: TestContext) {
  const folder = newRepository({ 'a.txt': 'one\n' });
  const w = await openWorld(t, {});
  w.store.projects.add({ id: 'r', name: 'R', path: folder, missing: false });
  const chatId = await w.begin('one', { projectId: 'r', ownFolder: true });
  await w.turns(chatId, 1);
  return { w, chatId, folder, worktree: w.chat(chatId).folder };
}

test('a worktree with work in it keeps the chat and is named; one without goes with it, and its branch', async (t) => {
  const { w, chatId, folder, worktree } = await withWorktree(t);
  put(worktree, 'new.txt', 'work\n');
  const said = { code: 'has-work', text: new RegExp(`${path.basename(worktree)}.*new\\.txt`) };
  await assert.rejects(putAway(w, chatId), said);
  sh(worktree, 'add', '.');
  sh(worktree, 'commit', '-qm', 'work');
  await assert.rejects(putAway(w, chatId), { code: 'has-work', text: /work/ });
  assert.equal(fs.existsSync(path.join(worktree, 'new.txt')) && w.rows(chatId).length > 0, true);

  sh(folder, 'merge', '-q', '--ff-only', w.chat(chatId).branch!);
  await putAway(w, chatId);
  assert.deepEqual([fs.existsSync(worktree), sh(folder, 'branch', '--format=%(refname:short)').trim().split('\n').length], [false, 1]);
  assert.equal(sh(folder, 'for-each-ref', 'refs/cindertrack').trim(), '', 'what was kept for undoing goes too');
});

test('the own folder of a helper keeps the chat like its own, the copy a check looked at does not', async (t) => {
  const { w, chatId, folder, worktree } = await withWorktree(t);
  const { projectId, adapter, branch } = w.chat(chatId);
  const helper = async (name: string, role: 'reader' | null) => {
    const made = await makeWorktree({ project: worktree, home: w.home, title: name, name: `${name}-x7k2`, base: null, branches: 'goal/{name}' });
    const id = newId();
    w.store.chats.add({ id, projectId, parentChatId: chatId, title: name, adapter, options, folder: made.folder, branch: made.branch, cutFrom: made.from, createdAt: 1 });
    w.store.helpers.add({ id, parentChatId: chatId, goalId: null, name, role, ownFolder: role === null, task: name, asked: name, askedIn: null, run: 1, state: 'waiting', askedAt: 1 });
    w.store.helpers.change(id, { state: 'ended', how: 'done', made: { name: `${name}-x7k2`, folder: made.folder, base: made.base, tree: null } });
    put(made.folder, `${name}.txt`, 'work\n');
    return made;
  };
  const [own, copy] = [await helper('own', null), await helper('copy', 'reader')];
  await assert.rejects(putAway(w, chatId), { code: 'has-work', text: /own\.txt/ });
  assert.equal(fs.existsSync(own.folder), true);
  sh(own.folder, 'add', '.');
  sh(own.folder, 'commit', '-qm', 'work');
  sh(worktree, 'merge', '-q', '--ff-only', own.branch);
  await assert.rejects(putAway(w, chatId), { code: 'has-work', text: new RegExp(path.basename(worktree)) });
  sh(folder, 'merge', '-q', '--ff-only', branch!);
  await putAway(w, chatId);
  assert.deepEqual([own.folder, copy.folder, worktree].map((one) => fs.existsSync(one)), [false, false, false]);
  assert.deepEqual([w.store.chats.lines(), sh(folder, 'branch', '--format=%(refname:short)').trim().split('\n').length], [[], 1]);
});

test('a worktree another chat works in stays', async (t) => {
  const { w, chatId, worktree } = await withWorktree(t);
  const branch = newId();
  await w.act({ type: 'branch', chatId, itemId: null, newChatId: branch });
  await putAway(w, chatId);
  assert.equal(fs.existsSync(worktree), true);
  await w.send(branch, 'two');
  await w.turns(branch, 2);
  await putAway(w, branch);
  assert.equal(fs.existsSync(worktree), false);
});

test('a picture in a chat that was branched off stays when the first one is deleted, and goes with the last that shows it', async (t) => {
  const w = await openWorld(t, {});
  const [chatId, branch] = [await w.begin('one'), newId()];
  await w.turns(chatId, 1);
  const file = w.core.files.keep(chatId, { name: 'a.png', mime: 'image/png' }, Buffer.from('x'));
  await w.act({ type: 'send', chatId, message: { ...message('look'), files: [file] } });
  await w.turns(chatId, 2);
  await w.act({ type: 'branch', chatId, itemId: null, newChatId: branch });
  await putAway(w, chatId);
  assert.ok(fs.existsSync(file.path));
  await putAway(w, branch);
  assert.deepEqual(fs.readdirSync(path.join(w.home, 'files')), []);
});

for (const cut of ['before delete', 'after delete']) {
  test(`killed ${cut}: the press that comes again ends it, and no file is left`, async () => {
    const root = newFolder('home');
    const [home, work] = [path.join(root, 'home'), path.join(root, 'work')];
    for (const folder of [home, work]) fs.mkdirSync(folder);
    const remote = new Remote({ home, work, environment: scriptedEnvironment(path.join(root, 'script.json'), {}), restMs: 60_000 });
    try {
      remote.start({ cut });
      const chatId = newId();
      await remote.act({ type: 'chat-begin', chatId, projectId: 'p', adapter: 'scripted', options, message: message('one'), ownFolder: false });
      await remote.until(chatId, 'the turn', ({ rows }) => rows.some((row) => row.kind === 'turn' && row.body.how === 'done'));
      assert.deepEqual(fs.readdirSync(path.join(home, 'files')), [chatId]);
      await remote.act({ type: 'archive', chatId, archived: true });
      const pressed = remote.act({ type: 'delete', chatId });
      assert.equal(await remote.ended(), 'SIGKILL');
      assert.deepEqual(fs.readdirSync(path.join(home, 'files')), [chatId]);
      remote.start();
      await pressed;
      assert.equal(await remote.look(chatId), null);
      await remote.recovered();
      await remote.close();
      assert.deepEqual([fs.readdirSync(path.join(home, 'files')), fs.readdirSync(path.join(home, 'run'))], [[], []]);
    } finally {
      await remote.kill().catch(() => {});
      endRunners(home);
    }
  });
}

test('the conversations of a deleted chat do not come back as chats begun elsewhere, unless somebody goes on with them there', async (t) => {
  const changed = new Map([['first', 1], ['second', 1], ['foreign', 1]]);
  const adapter: Adapter = {
    ...scriptedAdapter(),
    outsideFolders: () => [],
    async *outsideChats() {
      for (const [agentSession, changedAt] of changed) yield { agentSession, folder: w.work, title: agentSession, named: true, file: import.meta.filename, size: changedAt, createdAt: 1, changedAt };
    },
    outsidePage: async () => ({ events: [], from: 0 }),
  };
  const w = await openWorld(t, {}, { outsideOf: [adapter] });
  const list = async () => (await w.core.outside.look(), (await w.core.outside.list()).map(({ id }) => id).sort());
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  for (const agentSession of ['first', 'second']) w.store.chats.change(chatId, { agentSession });
  assert.deepEqual(await list(), ['foreign']);
  await putAway(w, chatId);
  assert.deepEqual(await list(), ['foreign']);
  changed.set('first', Date.now() + 60_000);
  assert.deepEqual(await list(), ['first', 'foreign']);
});
