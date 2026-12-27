import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { openHouse } from '../../tests/house.ts';
import { keep, turnOver } from '../undo.ts';
import { commit, newRepository, put, read } from './repositories.ts';

const house = await openHouse();
after(() => house.close());
const { token } = await house.pair();
let projects = 0;

const lines = (changed: Record<number, string> = {}) => Array.from({ length: 12 }, (_, at) => `${changed[at + 1] ?? `line ${at + 1}`}\n`).join('');

/** Two chats, `a` and `b`, in the folder of one project. */
function shared(files: Record<string, string> = { 'cart.js': lines() }) {
  const folder = newRepository(files);
  const id = `p${++projects}`;
  house.store.projects.add({ id, name: id, path: folder, missing: false });
  const idOf = (name: string) => `${id}-${name}`;
  const add = (name: string) => house.addChat(idOf(name), { projectId: id, folder, title: name, createdAt: Date.now() });
  add('a');
  add('b');
  let turns = 0;
  /** A turn as the core keeps it: the folder before it, what its agent writes, the folder after it. */
  async function turn(name: string, writes: Record<string, string>): Promise<void> {
    const turnId = `t${++turns}`;
    await keep(folder, idOf(name), turnId);
    for (const [file, text] of Object.entries(writes)) put(folder, file, text);
    house.tell(idOf(name), { type: 'turn-began', turnId }, { type: 'act', itemId: `act ${turnId}`, act: { kind: 'change', files: Object.keys(writes).map((file) => ({ path: file, how: 'edit' })) }, state: 'ok' }, { type: 'turn-over', turnId, how: 'done' });
    await turnOver(folder, idOf(name), turnId);
  }
  const ask = async (name: string, query: Record<string, string>) => (await house.ask(`/api/projects/${id}/git/${name}?${new URLSearchParams(query)}`, { token })).body;
  const changes = (name: string) => ask('changes', { chat: idOf(name) });
  return {
    folder, add, turn, idOf, changes,
    /** What the page shows of a file in "This whole chat". */
    async shows(name: string, file: string): Promise<string[]> {
      const { base } = await changes(name);
      const { files: [diff] } = await ask('diff', { path: file, base: base.from });
      return (diff?.hunks ?? []).flatMap((hunk: { lines: string[] }) => hunk.lines.filter((line) => /^[-+]/.test(line)));
    },
    async discard(name: string, file: string, more: object = {}) {
      const { files } = await changes(name);
      const { mark } = files.find((one: { path: string }) => one.path === file);
      return (await house.ask(`/api/projects/${id}/git/discard`, { method: 'POST', token, body: { files: [{ path: file, mark }], chat: idOf(name), ...more } })).body;
    },
  };
}

test('a chat shows and discards only its own lines of a file that another chat had changed and not committed', async () => {
  const { folder, turn, changes, shows, discard } = shared();
  await turn('a', { 'cart.js': lines({ 2: 'mended by a' }) });
  await turn('b', { 'cart.js': lines({ 2: 'mended by a', 10: 'renamed by b' }) });
  assert.deepEqual([await shows('b', 'cart.js'), await shows('a', 'cart.js')], [['-line 10', '+renamed by b'], ['-line 2', '+mended by a']]);
  assert.deepEqual((await changes('b')).files.map(({ path, added, removed }: any) => [path, added, removed]), [['cart.js', 1, 1]]);
  const { state, step } = await discard('b', 'cart.js');
  assert.equal(state, 'done');
  assert.ok(step);
  assert.equal(read(folder, 'cart.js'), lines({ 2: 'mended by a' }), 'what a mended is still there');
  assert.deepEqual((await changes('b')).files, []);
});

test('what the person had written by hand before the turn is not the chat\'s either', async () => {
  const { folder, turn, shows, discard } = shared();
  put(folder, 'cart.js', lines({ 2: 'by hand' }));
  await turn('b', { 'cart.js': lines({ 2: 'by hand', 10: 'renamed by b' }) });
  assert.deepEqual(await shows('b', 'cart.js'), ['-line 10', '+renamed by b']);
  assert.equal((await discard('b', 'cart.js')).state, 'done');
  assert.equal(read(folder, 'cart.js'), lines({ 2: 'by hand' }));
});

test('what the chat has committed meanwhile stays when the rest of its lines is discarded', async () => {
  const { folder, turn, shows, discard } = shared();
  await turn('b', { 'cart.js': lines({ 10: 'renamed by b' }) });
  commit(folder, 'b, first half');
  await turn('a', { 'cart.js': lines({ 2: 'mended by a', 10: 'renamed by b' }) });
  await turn('b', { 'cart.js': lines({ 2: 'mended by a', 6: 'more of b', 10: 'renamed by b' }) });
  assert.deepEqual(await shows('b', 'cart.js'), ['-line 6', '+more of b', '-line 10', '+renamed by b']);
  assert.equal((await discard('b', 'cart.js')).state, 'done');
  assert.equal(read(folder, 'cart.js'), lines({ 2: 'mended by a', 10: 'renamed by b' }));
});

test('where the lines of two chats cannot be told apart that is said, and nothing is discarded before a yes', async () => {
  const { folder, turn, discard } = shared();
  await turn('a', { 'cart.js': lines({ 5: 'by a' }) });
  await turn('b', { 'cart.js': lines({ 5: 'by a and b' }) });
  await turn('a', { 'cart.js': lines({ 5: 'by a, b and a' }) });
  const now = read(folder, 'cart.js');
  assert.deepEqual(await discard('b', 'cart.js'), { state: 'mixed', files: ['cart.js'] });
  assert.equal(read(folder, 'cart.js'), now);
  assert.equal((await discard('b', 'cart.js', { evenMixed: ['cart.js'] })).state, 'done');
  assert.equal(read(folder, 'cart.js'), lines());
});

test('a chat that wrote a file as it already was has changed nothing in it, whatever others do there', async () => {
  const { turn, changes } = shared();
  await turn('a', { 'cart.js': lines({ 2: 'mended by a' }) });
  await turn('b', { 'cart.js': lines({ 2: 'mended by a' }) });
  await turn('a', { 'cart.js': lines({ 2: 'mended by a', 10: 'more of a' }) });
  const { files, edited } = await changes('b');
  assert.deepEqual([files, edited], [[], true]);
});

test('a chat that was made from another has not done what that one did', async () => {
  const { turn, add, idOf, changes } = shared();
  await turn('a', { 'cart.js': lines({ 2: 'mended by a' }), 'new.js': 'x\n' });
  add('c');
  house.store.copyRows(idOf('a'), idOf('c'), null);
  assert.deepEqual((await changes('c')).files, []);
  assert.deepEqual((await changes('a')).files.map(({ path, by }: any) => [path, by]), [['cart.js', [{ chatId: idOf('a') }]], ['new.js', [{ chatId: idOf('a') }]]]);
});

test('a line of the list says the lines of its own chat that are not committed, and nothing of one that wrote nothing', async () => {
  const { folder, turn, idOf } = shared();
  const project = idOf('a').split('-')[0]!;
  const work = async (name: string) => (await house.ask(`/api/projects/${project}/git/work?chat=${idOf(name)}`, { token })).body;
  assert.deepEqual(await work('a'), { lines: null, request: null });
  await turn('a', { 'cart.js': lines({ 2: 'mended by a' }), 'new.js': 'one\ntwo\n' });
  assert.deepEqual([await work('a'), await work('b')], [{ lines: { added: 3, removed: 1 }, request: null }, { lines: null, request: null }]);
  commit(folder, 'all of it');
  assert.deepEqual(await work('a'), { lines: null, request: null });
});
