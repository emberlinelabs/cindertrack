// A goal that its agent opens in the middle of the turn, after it has worked already.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import type { Script } from '../../../adapters/testkit/scripted.ts';
import { openWorld, until } from '../../chats/tests/world.ts';
import { newProject, put, read, sh } from '../../git/tests/repositories.ts';
import { began, over, person, works } from './ready.ts';

const text = (changed: Record<number, string> = {}) => Array.from({ length: 12 }, (_, at) => `${changed[at + 1] ?? `line ${at + 1}`}\n`).join('');
const tool = (name: string, input: Record<string, unknown> = {}) => ({ step: 'tool', name, input }) as const;
const opens = [tool('goal_open', { title: 'Mend the cart', wish: 'Fix the cart' }), tool('goal_prove', { kind: 'missing', text: 'It has no tests' }), tool('goal_ready')];
/** One turn: a shell command that changes these files, then the goal from its opening to "ready". */
const thenOpens = (command: string, ...files: string[]) => [...works(command, ...files).slice(0, -1), ...opens, over];
const mend = "sed 's/^line 6$/by the goal/' cart.js > cart.new && mv cart.new cart.js";

/** The first turn of a chat in the project's own folder, over what the person left open there. */
async function world(t: TestContext, script: Script, open: Record<string, string> = {}) {
  const { folder, server } = newProject({ 'cart.js': text(), 'notes.txt': 'one\n' });
  const w = await openWorld(t, script);
  w.store.projects.add({ id: 'r', name: 'R', path: folder, missing: false });
  w.core.settings.change('r', { landing: { how: 'commit', into: null, after: null, commits: 'app' } });
  for (const [file, its] of Object.entries(open)) put(folder, file, its);
  const chatId = await w.begin('work', { projectId: 'r' });
  await w.turns(chatId, 1);
  const line = w.core.goals.lines()[0]!;
  const page = async () => (await w.core.goal(line.id))!;
  const land = async (...also: string[]) => {
    const { lands, apart } = await page();
    await w.act({ type: 'goal-land', goalId: line.id, seen: lands?.seen ?? '', also: apart.filter(({ path }) => also.includes(path)).map(({ path, mark }) => ({ path, mark })) });
    return until('the landing', () => (w.core.goals.lines([line.id])[0]!.state === 'landing' ? null : w.core.goals.lines([line.id])[0]!));
  };
  return { w, folder, server, chatId, line, page, land };
}

test('what the chat changed before it opened its goal is the goal\'s, and lands', async (t) => {
  const { folder, line, page, land } = await world(t, { work: thenOpens(mend, 'cart.js') }, { 'notes.txt': 'mine\n' });
  assert.equal(line.state, 'ready');
  const { files, apart, lands } = await page();
  assert.deepEqual([files.map(({ path, added, removed }) => [path, added, removed]), apart], [[['cart.js', 1, 1]], []]);
  assert.deepEqual([lands!.text, lands!.nothing], ['Commits this goal\'s changes on main.', undefined]);
  assert.equal((await land()).state, 'done');
  assert.deepEqual([sh(folder, 'log', '-1', '--format=%s'), sh(folder, 'status', '--porcelain')], ['Mend the cart', ' M notes.txt']);
});

test('a line of the person in the same file stays theirs: the file stands apart, and lands on their word', async (t) => {
  const { folder, page, land } = await world(t, { work: thenOpens(mend, 'cart.js') }, { 'cart.js': text({ 1: 'mine' }) });
  const { files, apart, lands } = await page();
  assert.deepEqual([files, apart.map(({ path, before, by }) => [path, before, by])], [[], [['cart.js', true, []]]]);
  assert.equal(lands!.nothing, 'No file of this goal differs, so there is nothing to commit. This only ends the goal.');
  assert.equal((await land('cart.js')).state, 'done');
  assert.equal(sh(folder, 'status', '--porcelain'), '');
  assert.equal(read(folder, 'cart.js'), text({ 1: 'mine', 6: 'by the goal' }));
});

test('what its commands changed without a word is asked about, not passed over', async (t) => {
  const { page } = await world(t, { work: thenOpens(mend) });
  const { files, apart } = await page();
  assert.deepEqual([files, apart.map(({ path, before, by }) => [path, before, by])], [[], [['cart.js', false, []]]]);
});

test('what it has committed itself before it opened the goal is the goal\'s too', async (t) => {
  const { folder, page, land } = await world(t, { work: thenOpens(`${mend}; git commit -qam 'by the agent'`, 'cart.js') });
  const { files, lands } = await page();
  assert.deepEqual(files.map(({ path }) => path), ['cart.js']);
  assert.ok(lands);
  assert.equal((await land()).state, 'done');
  assert.equal(sh(folder, 'log', '-1', '--format=%s'), 'by the agent');
});

test('when nothing of a goal differs that is said, with what does differ and why it is not counted; a press only ends it', async (t) => {
  const { folder, line, page, land } = await world(t, { work: [began, person, ...opens, over] }, { 'notes.txt': 'mine\n' });
  assert.equal(line.state, 'ready');
  const { files, lands } = await page();
  assert.deepEqual([files, lands!.nothing], [[], 'No file of this goal differs, so there is nothing to commit. This only ends the goal. Not counted, because they were being changed before this goal began and are the same since: notes.txt.']);
  assert.equal((await land()).state, 'done');
  assert.deepEqual([sh(folder, 'log', '--format=%s'), read(folder, 'notes.txt')], ['first', 'mine\n']);
});

test('in a folder of its own too: a goal without a change does not offer to merge', async (t) => {
  const { folder } = newProject({ 'cart.js': text() });
  const w = await openWorld(t, { work: [began, person, ...opens, over], edit: thenOpens(`${mend}; git commit -qam 'by the agent'`, 'cart.js') });
  w.store.projects.add({ id: 'r', name: 'R', path: folder, missing: false });
  w.core.settings.change('r', { landing: { how: 'merge', into: null, after: null } });
  const nothingOf = async (say: string) => {
    const chatId = await w.begin(say, { projectId: 'r', ownFolder: true });
    await w.turns(chatId, 1);
    const { files, lands } = (await w.core.goal(w.core.goals.lines().find((goal) => goal.leadChatId === chatId)!.id))!;
    return [files.length, lands!.nothing !== undefined];
  };
  assert.deepEqual([await nothingOf('work'), await nothingOf('edit')], [[0, true], [1, false]]);
});
