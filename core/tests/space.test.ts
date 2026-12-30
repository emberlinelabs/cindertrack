import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { SpaceGoneSchema, SpacePiecesSchema, SpaceSchema, type SpaceKind } from '../../protocol/more-settings.ts';
import { newId } from '../../protocol/ids.ts';
import { commitTree, ours, setRef } from '../git/states.ts';
import { commit, newFolder, newRepository, put, sh } from '../git/tests/repositories.ts';
import { asidesOn } from '../asides.ts';
import { filesIn } from '../chats/files.ts';
import { makeWorktree } from '../git/worktree.ts';
import { spaceOn, type SpacePorts } from '../space.ts';
import { openStore } from '../store/open.ts';

const day = 24 * 60 * 60_000;
const now = Date.parse('2026-12-24T12:00:00Z');

function world(t: TestContext, more: Partial<SpacePorts> = {}) {
  const home = realpathSync(newFolder('data'));
  const project = newRepository();
  const store = openStore(path.join(home, 'cindertrack.db'));
  store.projects.add({ id: 'p', name: 'Shop', path: project, missing: false });
  const news: string[] = [];
  const binned: string[] = [];
  const deleted: string[] = [];
  const open = new Set<string>();
  const clock = { now };
  const space = spaceOn({
    store, home, now: () => clock.now, news: (...topics) => news.push(...topics), isBrowserRunning: () => false, openOutside: async () => open, lookOutside: async () => {},
    deleteChat: async (id) => void deleted.push(id),
    systemBin: async (file) => (binned.push(file), rmSync(file), true),
    ...more,
  });
  t.after(async () => (await space.close(), store.close()));
  const [all, one, press, back, drop, folder] = space.routes;
  const answer = async (again = '') => SpaceSchema.parse((await all!.run({ query: new URLSearchParams(again) } as never, {} as never)).body);
  const get = async (again = '') => (await answer(again)).kinds;
  return {
    home, project, store, news, binned, deleted, open, get, clock, answer,
    openFolder: (address: string) => folder!.run({ address } as never, {} as never),
    cleared: async () => (await answer()).cleared,
    back: (id: string) => back!.run({ params: { id } } as never, {} as never),
    drop: (id: string) => drop!.run({ params: { id } } as never, {} as never),
    late: space.late,
    /** A chat with one row; its agent is away unless `living`. */
    chat(id: string, { folder = project, archivedAt = null as number | null, living = false, text = 'x' } = {}) {
      store.chats.add({ id, projectId: 'p', title: `Chat ${id}`, adapter: 'scripted', folder, createdAt: 1, archivedAt, options: { model: null, effort: null, permission: 'ask', fast: false } });
      store.beginRun(id, `run-${id}`);
      store.foldEvents(id, 0, [{ seq: 1, at: 1, event: { type: 'words', itemId: `w-${id}`, who: 'person', full: text } }]);
      if (!living) store.endRun(id);
    },
    pieces: async (kind: SpaceKind) => SpacePiecesSchema.parse((await one!.run({ params: { kind } } as never, {} as never)).body),
    tidy: async (kind: SpaceKind, ...ids: string[]) => SpaceGoneSchema.parse((await press!.run({ params: { kind }, body: { ids } } as never, {} as never)).body),
    async measured(kind: SpaceKind) {
      for (;;) {
        const found = (await get()).find(({ id }) => id === kind)!;
        if (found.state === 'known' || found.state === 'cut') return found;
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    },
  };
}
const ids = ({ pieces }: { pieces: { id: string }[] }) => pieces.map(({ id }) => id).sort();
const old = (file: string) => utimesSync(file, (now - 3 * day) / 1000, (now - 3 * day) / 1000);

test('sizes come one by one behind the answer; one that takes too long says that there is more', async (t) => {
  const { home, get, measured, news } = world(t);
  put(home, 'files/a/x', 'x'.repeat(100_000));
  assert.deepEqual((await get()).map(({ state }) => state), Array(7).fill('waiting'));
  const files = await measured('files');
  assert.ok(files.bytes >= 100_000 && files.bytes < 200_000, `${files.bytes}`);
  await measured('agents');
  assert.ok(news.length >= 14 && news.every((topic) => topic === 'space'));
  const slow = world(t, { limitMs: 0 });
  for (let n = 0; n < 50; n++) put(slow.home, `files/${n}/x`, 'x');
  assert.equal((await slow.measured('files')).state, 'cut');
});

test('of chats only those that were put away are named, and each goes the way every chat is deleted', async (t) => {
  const { store, chat, pieces, tidy, deleted, cleared, back, late, clock } = world(t);
  chat('open');
  chat('away', { archivedAt: 5, text: 'y'.repeat(5000) });
  chat('living', { archivedAt: 5, living: true });
  store.chats.add({ ...store.chats.get('away')!, id: 'helper', parentChatId: 'away', archivedAt: null });
  const found = await pieces('chats');
  assert.deepEqual([ids(found), found.stays, found.pieces[0]!.name], [['away'], 3, 'Chat away']);
  assert.ok(found.pieces[0]!.bytes > 5000);
  const { gone, left } = await tidy('chats', 'away', 'open', 'living', 'nobody');
  assert.deepEqual([gone, left.map(({ id }) => id), deleted], [['away'], ['open', 'living', 'nobody'], []]);
  assert.deepEqual([ids(await pieces('chats')), (await cleared()).map(({ name }) => name)], [[], ['Chat away']]);

  clock.now = now + 8 * day;
  store.chats.change('away', { archivedAt: 6 });
  await late();
  assert.deepEqual([deleted, ids(await pieces('chats'))], [[], ['away']], 'it was taken out and put away again since');
  await tidy('chats', 'away');
  await back((await cleared())[0]!.id);
  await tidy('chats', 'away');
  clock.now += 8 * day;
  await late();
  assert.deepEqual([deleted, await cleared()], [['away'], []]);
});

test('of the files only those of chats a person deleted are offered: whoever else keeps some there is not known, and keeps them', async (t) => {
  const { home, store, chat, pieces, tidy } = world(t);
  const files = filesIn(path.join(home, 'files'));
  const [here, gone, branched, pinned, unsent] = [newId(), newId(), newId(), newId(), newId()];
  for (const id of [here, gone, branched]) chat(id);
  const picture = files.keep(branched, { name: 'a.png', mime: 'image/png' }, Buffer.from('x')).path;
  const plan = files.keep(unsent, { name: 'plan.pdf', mime: 'application/pdf' }, Buffer.from('my plan'));
  store.foldEvents(here, 0, [{ seq: 2, at: 1, event: { type: 'words', itemId: 'shown', who: 'agent', full: `![it](${picture})` } }]);
  for (const id of [here, gone, pinned]) put(home, `files/${id}/a.png`, 'x');
  await asidesOn({ store, files, now: () => now, news() {} })[1]!.run({ body: { projectId: 'p', text: 'later', files: [plan] } } as never, {} as never);
  const [aside] = store.asides.list('p');
  store.deleted.delete([gone, branched], now);
  for (const { name } of readdirSync(path.join(home, 'files'), { withFileTypes: true })) old(path.join(home, 'files', name));

  const found = await pieces('files');
  assert.deepEqual([ids(found), found.stays], [[gone], 5]);
  assert.deepEqual((await tidy('files', gone, '../run', here, branched, pinned, unsent, aside!.id)).gone, [gone]);
  assert.ok(existsSync(aside!.files[0]!.path) && existsSync(picture) && existsSync(path.join(home, 'files', pinned)));
});

test('logs go only of chats that are deleted, never one of a chat nobody knows or of a process that lives', async (t) => {
  const { home, store, chat, pieces } = world(t);
  for (const id of ['lives', 'dead', 'gone']) chat(id, { living: id === 'lives' });
  store.deleted.delete(['gone'], now);
  const run = (name: string, chatId: string, pid = 2 ** 30) => {
    put(home, `run/${name}/start.json`, JSON.stringify({ input: { chatId } }));
    put(home, `run/${name}/state.json`, JSON.stringify({ pid }));
    old(path.join(home, 'run', name));
  };
  run('run-lives', 'lives');
  run('run-dead', 'dead');
  run('run-gone', 'gone');
  run('run-still', 'gone', process.pid);
  run('run-stranger', 'nobody');
  put(home, 'run/run-broken/log.jsonl', 'x');
  old(path.join(home, 'run/run-broken'));
  assert.deepEqual(ids(await pieces('logs')), ['run-dead', 'run-gone']);
});

test('what is cleared while the look for what had its days is on its way stays its seven days', async (t) => {
  const { home, chat, store, tidy, cleared, late } = world(t);
  const all = Array.from({ length: 30 }, newId);
  for (const id of all) {
    chat(id);
    put(home, `files/${id}/a.png`, id);
  }
  store.deleted.delete(all, now);
  let isOver = false;
  const looks = (async () => { while (!isOver) await late(); })();
  for (const id of all) await tidy('files', id);
  isOver = true;
  await looks;
  assert.equal((await cleared()).length, all.length);
});

test('what was cleared lies aside for seven days, can be brought back, and then goes for good', async (t) => {
  const { home, chat, store, pieces, tidy, cleared, back, late, clock } = world(t);
  const [one, two] = [newId(), newId()];
  for (const id of [one, two]) {
    chat(id);
    put(home, `files/${id}/a.png`, id);
  }
  store.deleted.delete([one, two], now);
  await tidy('files', one, two);
  assert.deepEqual([one, two].map((id) => existsSync(path.join(home, 'files', id))), [false, false]);
  const all = await cleared();
  assert.deepEqual(all.map(({ kind, goesAt }) => [kind, goesAt]), [['files', now + 7 * day], ['files', now + 7 * day]]);
  // Somebody looked for it meanwhile, which makes the folder anew.
  put(home, `files/${one}/b.png`, 'new');
  for (const { id } of all) if (readdirSync(path.join(home, 'cleared', id, 'thing')).length && readFileSync(path.join(home, 'cleared', id, 'thing/a.png'), 'utf8') === one) await back(id);
  assert.deepEqual(readdirSync(path.join(home, 'files', one)).sort(), ['a.png', 'b.png']);
  clock.now = now + 6 * day;
  await late();
  assert.equal((await cleared()).length, 1);
  clock.now = now + 8 * day;
  await late();
  assert.deepEqual([await cleared(), readdirSync(path.join(home, 'cleared')), existsSync(path.join(home, 'files', two))], [[], [], false]);
  assert.deepEqual(ids(await pieces('files')), [one]);
});

test('a worktree goes only when all of it is somewhere else and no open chat works in it', async (t) => {
  const { home, project, store, chat, pieces, tidy, cleared, drop, late, clock } = world(t);
  const make = async (title: string) => (await makeWorktree({ project, home, title, base: null })).folder;
  const [free, changed, ahead, used, late1] = [await make('free'), await make('changed'), await make('ahead'), await make('used'), await make('late')];
  put(changed, 'new.txt', 'work');
  commit(ahead, 'work', { 'b.txt': '1' });
  chat('free', { folder: free, archivedAt: 5 });
  chat('used', { folder: used });
  const found = await pieces('worktrees');
  assert.deepEqual([ids(found), found.stays], [[free, late1].map((folder) => path.basename(folder)).sort(), 3]);
  put(late1, 'c.txt', 'since it was shown');
  const { gone, left } = await tidy('worktrees', ...[free, changed, late1].map((folder) => path.basename(folder)));
  assert.deepEqual([gone, left.length], [[path.basename(free)], 2]);
  assert.ok(existsSync(free));
  await drop((await cleared())[0]!.id);
  assert.deepEqual([free, changed, ahead, used, late1].map((folder) => existsSync(folder)), [false, true, true, true, true]);
  assert.equal(store.chats.get('free')!.folder, project);
  assert.equal(sh(project, 'branch', '--list', 'goal/free-*'), '');

  rmSync(path.join(late1, 'c.txt'));
  await tidy('worktrees', path.basename(late1));
  put(late1, 'c.txt', 'work, five days later');
  clock.now += 8 * day;
  await late();
  assert.deepEqual([existsSync(path.join(late1, 'c.txt')), await cleared()], [true, []]);
});

test('of what is kept in Git the old states go; what was put aside and the person\'s own stay', async (t) => {
  const { project, pieces, tidy, late, clock } = world(t);
  const keep = async (name: string, at: number) => {
    put(project, 'big.bin', `${name}${Math.random()}`.repeat(2000));
    sh(project, 'add', '-A');
    const tree = sh(project, 'write-tree');
    sh(project, 'reset', '-q', '--hard');
    await setRef(project, `${ours}/${name}`, await commitTree(project, tree, [], { at }));
  };
  await keep('turns/a/1', now - 3 * day);
  await keep('steps/b', now - 3 * day);
  await keep('turns/a/2', now);
  await keep('aside/c', now - 30 * day);
  const { pieces: [piece] } = await pieces('steps');
  assert.deepEqual([piece!.id, piece!.name], [project, 'Shop']);
  assert.ok(piece!.bytes > 0);
  await tidy('steps', project);
  assert.match(sh(project, 'for-each-ref', '--format=%(refname)', ours), /turns\/a\/1/);
  clock.now += 8 * day;
  await late();
  // The second one was not old when the person said so.
  assert.equal(sh(project, 'for-each-ref', '--format=%(refname)', ours), `${ours}/aside/c\n${ours}/turns/a/2`);
  assert.equal((await pieces('steps')).pieces.length, 1);
});

test('the agents\' own files: only old ones nobody has open, and into the bin of the system or not at all', async (t) => {
  const binless = { on: false };
  const { home, store, open, pieces, tidy, binned } = world(t, { systemBin: async (file) => (binless.on ? false : (binned.push(file), rmSync(file), true)) });
  const add = (agentSession: string, changedAt: number) => {
    put(home, `their/${agentSession}.jsonl`, 'x');
    store.outside.put({ adapter: 'claude', agentSession, folder: '/x', title: `About ${agentSession}`, named: false, file: path.join(home, 'their', `${agentSession}.jsonl`), size: 1000, createdAt: 1, changedAt });
  };
  add('old', now - 60 * day);
  add('open', now - 60 * day);
  add('new', now - day);
  open.add('claude/open');
  const found = await pieces('agents');
  assert.deepEqual([found.pieces, found.stays], [[{ id: 'claude/old', name: 'About old', bytes: 1000, at: now - 60 * day, adapter: 'claude' }], 2]);
  assert.deepEqual((await tidy('agents', 'claude/new', 'claude/open')).gone, []);
  binless.on = true;
  assert.match((await tidy('agents', 'claude/old')).left[0]!.why, /no bin/);
  assert.ok(existsSync(path.join(home, 'their/old.jsonl')));
  binless.on = false;
  assert.deepEqual((await tidy('agents', 'claude/old')).gone, ['claude/old']);
  assert.deepEqual(binned, [path.join(home, 'their/old.jsonl')]);
});

test('the profile of the browser stays while it is open', async (t) => {
  const browser = { runs: true };
  const { home, pieces, tidy, cleared, back } = world(t, { isBrowserRunning: () => browser.runs });
  mkdirSync(path.join(home, 'browser'));
  writeFileSync(path.join(home, 'browser/state.json'), 'cookies');
  assert.deepEqual([(await pieces('browser')).pieces, (await tidy('browser', 'browser')).gone], [[], []]);
  browser.runs = false;
  assert.deepEqual((await tidy('browser', 'browser')).gone, ['browser']);
  assert.equal(existsSync(path.join(home, 'browser')), false);

  // Another one was begun since: they change places.
  put(home, 'browser/state.json', 'newer');
  const { id } = (await cleared())[0]!;
  browser.runs = true;
  await assert.rejects(async () => back(id), { code: 'browser-open' });
  browser.runs = false;
  await back(id);
  const [other] = await cleared();
  assert.deepEqual([path.join(home, 'browser'), path.join(home, 'cleared', other!.id, 'thing')].map((folder) => readFileSync(path.join(folder, 'state.json'), 'utf8')), ['cookies', 'newer']);
});

test('the owner is told where the data lies, and it opens only from a page on the computer itself', async (t) => {
  const opened: string[] = [];
  const { home, answer, openFolder } = world(t, { openFolder: async (folder) => void opened.push(folder) });
  assert.equal((await answer()).folder, home);
  await assert.rejects(async () => openFolder('https://far.example'), { code: 'not-here' });
  await openFolder('http://127.0.0.1:3010');
  assert.deepEqual(opened, [home]);
  // One who was invited has no folder of their own to take along.
  const guest = world(t);
  assert.equal((await guest.answer()).folder, undefined);
  await assert.rejects(async () => guest.openFolder('http://127.0.0.1:3010'), { code: 'not-here' });
});
