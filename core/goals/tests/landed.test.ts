// What a landed goal changed can be seen for good: in the goal, and in the changes of its chat.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

import { until } from '../../chats/tests/world.ts';
import { gitRoutes } from '../../git/routes.ts';
import { commit, pushFromElsewhere, put, read, sh } from '../../git/tests/repositories.ts';
import { portsOf } from '../../live/from-store.ts';
import { ready, works } from './ready.ts';

const text = (changed: Record<number, string> = {}) => Array.from({ length: 12 }, (_, at) => `${changed[at + 1] ?? `line ${at + 1}`}\n`).join('');
const files = { 'cart.js': text() };
/** An agent that puts these words in the place of one line. */
const mends = (line: number, words: string) => works(`sed 's/^line ${line}$/${words}/' cart.js > cart.new && mv cart.new cart.js`, 'cart.js');

function dated(at: string, work: () => void) {
  process.env.GIT_COMMITTER_DATE = at;
  try {
    work();
  } finally {
    delete process.env.GIT_COMMITTER_DATE;
  }
}

type World = Awaited<ReturnType<typeof ready>>;
/** What the page of changes is told of a chat. */
async function changesOf({ w }: World, chatId: string, folder?: string) {
  const routes = gitRoutes({ ports: portsOf(w.store, { act: async () => {}, goalLines: () => [] }), grounds: { has: () => true, temporary: [] } });
  const ask = async (name: string, query: Record<string, string>) => {
    const route = routes.find((one) => one.path === `/api/projects/:id/git/${name}`)!;
    return ((await route.run({ params: { id: 'r' }, query: new URLSearchParams({ ...query, ...(folder && { folder }) }) } as any, {} as any)) as { body: any }).body;
  };
  const { files: all, base, edited } = await ask('changes', { chat: chatId });
  const { files: [diff] } = await ask('diff', { path: 'cart.js', base: base.from });
  return { files: all.map(({ path, open }: any) => [path, open]), edited, lines: signed(diff) };
}
const signed = (diff: { hunks: { lines: string[] }[] } | undefined) => (diff?.hunks ?? []).flatMap(({ lines }) => lines.filter((line) => /^[-+]/.test(line)));

test('from a folder of its own, with others merged in on the way: the goal and its chat show its lines and no others', async (t) => {
  const its = await ready(t, { work: mends(6, 'by the goal'), older: mends(10, 'by the older chat') }, {}, true, files);
  const { w, folder, server, chatId, goal, prove, land, worktree } = its;
  const older = await w.begin('older', { projectId: 'r' });
  await w.turns(older, 1);
  // Kept as it is after the turn.
  await until('the turn of the older chat is kept', () => /"over"/.test(sh(folder, 'for-each-ref', '--format=%(contents)', 'refs/cindertrack/turns')));
  commit(folder, 'of the older chat');
  pushFromElsewhere(server, { 'there.txt': 'there\n' });
  const goalId = await goal();
  await prove(goalId);
  assert.equal((await land(goalId)).state, 'done');
  assert.deepEqual([fs.existsSync(worktree), read(folder, 'cart.js')], [false, text({ 6: 'by the goal', 10: 'by the older chat' })]);
  put(folder, 'cart.js', text({ 1: 'mine, later', 6: 'by the goal', 10: 'by the older chat' }));

  const look = async () => {
    const page = (await w.core.goal(goalId))!;
    return [page.files.map(({ path, added, removed }) => [path, added, removed]), signed(await w.core.goals.difference(goalId, 'cart.js'))];
  };
  const seen = [[['cart.js', 1, 1]], ['-line 6', '+by the goal']];
  assert.deepEqual(await look(), seen);
  assert.deepEqual(await changesOf(its, chatId), { files: [['cart.js', false]], edited: true, lines: ['-line 6', '+by the goal'] });
  assert.deepEqual((await changesOf(its, older)).lines, ['-line 10', '+by the older chat']);

  await w.restart();
  assert.deepEqual(await look(), seen, 'also after the core was started again');

  // The agent had read its files in a folder that is gone: the box says so until it has begun anew.
  assert.deepEqual([w.line(chatId).leftFolder, w.line(older).leftFolder], [true, undefined]);
  await w.send(chatId, 'older');
  await until('it has begun anew', () => w.line(chatId).leftFolder === undefined);
});

test('while it still works in its own folder, what was merged into it is not the chat\'s', async (t) => {
  const its = await ready(t, { work: mends(6, 'by the goal') }, {}, true, files);
  commit(its.folder, 'on main meanwhile', { 'cart.js': text({ 1: 'on main' }), 'more.txt': 'x\n' });
  // As old as the commit the folder was cut from: no clock tells the two apart.
  dated('2020-01-01T00:00:00Z', () => sh(its.worktree, 'commit', '-qam', 'by the agent'));
  sh(its.worktree, 'merge', '-q', '--no-edit', 'main');
  const seen = { files: [['cart.js', false]], edited: true, lines: ['-line 6', '+by the goal'] };
  assert.deepEqual(await changesOf(its, its.chatId, its.worktree), seen);
  sh(its.folder, 'merge', '-q', '--no-ff', '--no-edit', its.w.line(its.chatId).branch!);
  assert.deepEqual(await changesOf(its, its.chatId, its.worktree), seen, 'also when main has it');
});

test('a folder of its own that was moved on to the newest main shows only what is changed there', async (t) => {
  const its = await ready(t, { work: mends(6, 'by the goal') }, {}, true, files);
  dated('2090-01-01T00:00:00Z', () => commit(its.folder, 'on main meanwhile', { 'more.txt': 'x\n' }));
  sh(its.worktree, 'merge', '-q', '--ff-only', 'main');
  const seen = { files: [['cart.js', true]], edited: true, lines: ['-line 6', '+by the goal'] };
  assert.deepEqual(await changesOf(its, its.chatId, its.worktree), seen);
});

test('a goal that was brought up to date shows only its own files, and has to be proven again', async (t) => {
  const { w, folder, goal, prove, land, worktree, state } = await ready(t, { work: mends(6, 'by the goal') }, { how: 'merge' }, true, files);
  const goalId = await goal();
  await prove(goalId);
  commit(folder, 'on main meanwhile', { 'cart.js': text({ 1: 'on main' }), 'more.txt': 'x\n' });
  sh(worktree, 'commit', '-qam', 'by the agent');
  assert.equal(state(goalId).state, 'ready', 'a commit changes no file');
  sh(worktree, 'merge', '-q', '--no-edit', 'main');
  const { files: own } = (await w.core.goal(goalId))!;
  assert.deepEqual(own.map(({ path, added, removed }) => [path, added, removed]), [['cart.js', 1, 1]]);
  assert.deepEqual(signed(await w.core.goals.difference(goalId, 'cart.js')), ['-line 6', '+by the goal']);
  assert.equal(state(goalId).state, 'working', 'its tests have not seen what main brought');
  await prove(goalId);
  assert.equal((await land(goalId)).state, 'done');
  assert.equal(read(folder, 'cart.js'), text({ 1: 'on main', 6: 'by the goal' }));
});

test('in the project\'s folder: what is committed there later is not taken for the goal\'s, nor is what others change', async (t) => {
  const { w, folder, goal, prove, land, chatId } = await ready(t, { work: works('true'), more: mends(6, 'by the goal') }, { how: 'commit' }, false, files);
  const goalId = await goal();
  await w.send(chatId, 'more');
  await w.turns(chatId, 2);
  commit(folder, 'of the person, meanwhile', { 'b.txt': 'mine\n' });
  await prove(goalId);
  assert.equal((await land(goalId)).state, 'done');
  commit(folder, 'later', { 'cart.js': text({ 6: 'by somebody else' }) });
  assert.deepEqual((await w.core.goal(goalId))!.files.map(({ path }) => path), ['cart.js']);
  assert.deepEqual(signed(await w.core.goals.difference(goalId, 'cart.js')), ['-line 6', '+by the goal']);
});

test('its commit is kept when nobody else holds it any more, and goes when the chat is deleted', async (t) => {
  const { w, folder, chatId, goal, prove, land, worktree } = await ready(t, { work: mends(6, 'by the goal') }, { how: 'commit' }, true, files);
  const goalId = await goal();
  await prove(goalId);
  assert.equal((await land(goalId)).state, 'done');
  const { branch } = w.chat(chatId);
  sh(folder, 'worktree', 'remove', '--force', worktree);
  sh(folder, 'branch', '-D', branch!);
  sh(folder, 'gc', '-q', '--prune=now');
  assert.deepEqual(signed(await w.core.goals.difference(goalId, 'cart.js')), ['-line 6', '+by the goal']);
  const kept = () => sh(folder, 'for-each-ref', '--format=%(refname)', 'refs/cindertrack/landed');
  assert.notEqual(kept(), '');
  await w.act({ type: 'archive', chatId, archived: true });
  await w.act({ type: 'delete', chatId });
  await until('nothing is kept of it', () => kept() === '');
});
