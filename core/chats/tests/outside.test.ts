import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';

import type { Adapter } from '../../../adapters/contract.ts';
import { claude } from '../../../adapters/claude/index.ts';
import { freshHome, writeLines } from '../../../adapters/tests/outside-help.ts';
import { PageSchema } from '../../../protocol/wire.ts';
import { openStore, type Store } from '../../store/open.ts';
import { options, rows } from '../../store/tests/help.ts';
import { openHouse, until } from '../../tests/house.ts';
import { filesIn } from '../files.ts';
import { isOfItsTime } from '../other-agent.ts';
import { outsideRoutes } from '../outside-routes.ts';
import { createOutside, skippedFolders, type Outside } from '../outside.ts';

interface World { home: string; app: string; store: Store; outside: Outside }

function worldOf(t: TestContext, adapters: Adapter[] = [claude], store?: Store, isForgotten?: Parameters<typeof createOutside>[0]['isForgotten']): World {
  const home = freshHome(t);
  const app = path.join(home, 'app');
  mkdirSync(app);
  const own = store ?? openStore(path.join(home, 'store.db'));
  own.projects.add({ id: 'app', name: 'App', path: app, missing: false });
  const outside = createOutside({ store: own, adapters, environment: { HOME: home }, waitMs: 5, isForgotten, files: filesIn(path.join(home, 'files')), language: () => 'en', now: Date.now });
  t.after(() => {
    outside.close();
    if (!store) own.close();
  });
  return { home, app, store: own, outside };
}

const fileOf = (home: string, id: string) => path.join(home, '.claude/projects/-x', `${id}.jsonl`);
const line = (id: string, n: number, cwd: string, type: 'user' | 'assistant', text: string) => ({
  type, uuid: `${id}-${n}`, parentUuid: n > 1 ? `${id}-${n - 1}` : null, sessionId: id, cwd, timestamp: new Date(Date.parse('2026-12-01T08:00:00Z') + n * 1000).toISOString(),
  message: type === 'user' ? { role: 'user', content: text } : { id: `m${n}`, model: 'claude-x', content: [{ type: 'text', text }], usage: { input_tokens: 1, output_tokens: 1 } },
});
/** A chat of `turns` questions with their answers, last written to long ago. */
function talk({ home, app }: World, id: string, { folder = app, turns = 1 } = {}): string {
  const lines = Array.from({ length: turns }, (_, n) => [line(id, 2 * n + 1, folder, 'user', `Question ${n + 1} of ${id}`), line(id, 2 * n + 2, folder, 'assistant', `Answer ${n + 1}`)]);
  const file = writeLines(fileOf(home, id), lines.flat());
  utimesSync(file, 1, 1);
  return file;
}
const ids = (chats: { id: string }[]) => chats.map(({ id }) => id).sort();
const order = (id: string, chatId = 'new') => ({ adapter: 'claude', id, chatId, projectId: 'app', options });

test('chats are listed for the project they were begun in, also in a worktree elsewhere', async (t) => {
  const world = worldOf(t);
  const { home, app, store, outside } = world;
  const git = (...args: string[]) => execFileSync('git', ['-C', app, '-c', 'user.name=A', '-c', 'user.email=a@example.com', ...args], { stdio: 'ignore' });
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'one');
  git('worktree', 'add', '-q', '-b', 'side', path.join(home, 'elsewhere'));
  mkdirSync(path.join(app, 'inner'));
  store.projects.add({ id: 'inner', name: 'Inner', path: path.join(app, 'inner'), missing: false });
  symlinkSync(app, path.join(home, 'link'));
  store.projects.add({ id: 'link', name: 'Link', path: path.join(home, 'link'), missing: false });
  for (const [id, folder] of Object.entries({ here: app, gone: path.join(app, 'gone'), side: path.join(home, 'elsewhere'), inner: path.join(app, 'inner'), alike: `${app}2` })) talk(world, id, { folder });
  await outside.look();

  const mine = await outside.list('app');
  assert.deepEqual(ids(mine), ['gone', 'here', 'side']);
  const { createdAt, changedAt } = mine[0]!;
  assert.deepEqual(mine.find(({ id }) => id === 'side'), {
    adapter: 'claude', id: 'side', title: 'Question 1 of side', folder: path.join(home, 'elsewhere'), missing: false, branch: 'side', createdAt, changedAt, open: null,
  });
  assert.deepEqual([createdAt, changedAt], ['2026-12-01T08:00:01Z', '2026-12-01T08:00:02Z'].map((time) => Date.parse(time)));
  assert.equal(mine.find(({ id }) => id === 'gone')!.missing, true);
  assert.deepEqual([ids(await outside.list('inner')), ids(await outside.list('link'))], [['inner'], ['gone', 'here', 'side']]);
  assert.equal((await outside.list()).length, 5);
  await assert.rejects(outside.list('nobody'), { status: 404 });

  store.settings.set('all', skippedFolders, [app]);
  assert.deepEqual(ids(await outside.list()), ['alike', 'side']);
  store.settings.set('all', skippedFolders, []);
  assert.equal((await outside.list()).length, 5);
});

test('a folder is left out with all below it, by either of its names; the page says how many chats that hides', async (t) => {
  const world = worldOf(t);
  const { home, app, outside } = world;
  mkdirSync(path.join(app, 'below'));
  symlinkSync(app, path.join(home, 'link'));
  for (const [id, folder] of Object.entries({ here: app, below: path.join(app, 'below'), beside: path.join(home, 'app-2') })) talk(world, id, { folder });
  await outside.look();
  let heard = 0;
  outside.onChange(() => heard++);
  outside.skip(path.join(home, 'link/'), true);
  outside.skip(path.join(home, 'nowhere'), true);
  outside.skip(path.join(home, 'nowhere'), true);
  assert.deepEqual(outside.skipped(), [{ folder: path.join(home, 'link'), chats: 2 }, { folder: path.join(home, 'nowhere'), chats: 0 }]);
  assert.deepEqual(ids(await outside.list()), ['beside']);
  outside.skip(path.join(home, 'link'), false);
  assert.equal((await outside.list()).length, 3);
  assert.equal(heard, 4);
  outside.skip('~', true);
  assert.equal(outside.skipped()[0]!.folder, homedir());
  for (const wrong of ['app', '/']) assert.throws(() => outside.skip(wrong, true), { status: 400 });
  assert.throws(() => outside.skip('/not/there', false), { status: 404 });
});

test('an agent whose program tells its chats is asked beside the others: nobody waits, not again at once, and what it no longer tells is gone', async (t) => {
  const { home, app, store } = worldOf(t);
  const environment = { HOME: home };
  const row = (agentSession: string) => ({ agentSession, folder: app, title: agentSession, named: true, file: '', size: 0, createdAt: 1, changedAt: 1 });
  let told: string[] | null = ['a', 'b'];
  let asked = 0;
  let open = new Map<string, 'open'>();
  let answer = Promise.withResolvers<void>();
  const slow: Adapter = {
    ...claude, id: 'slow', label: 'Slow', outsideFolders: undefined,
    async *outsideChats() {
      asked += 1;
      await answer.promise;
      if (!told) throw new Error('It does not start.');
      yield* told.map(row);
    },
    openOutside: async () => open,
    outsidePage: async () => ({ from: 0, events: [{ at: 1, place: 0, event: { type: 'words', itemId: 'w', who: 'agent', full: 'Read' } }] }),
  };
  const now = createOutside({ store, adapters: [claude, slow], environment, askAgainMs: 60_000, files: { keep: () => { throw new Error('no'); } }, language: () => 'en', now: Date.now });
  const soon = createOutside({ store, adapters: [slow], environment, askAgainMs: 0, files: { keep: () => { throw new Error('no'); } }, language: () => 'en', now: Date.now });
  t.after(() => { now.close(); soon.close(); });
  let heard = 0;
  now.onChange(() => heard++);
  await now.look();
  assert.deepEqual([await now.list(), asked], [[], 1], 'it has not answered yet');
  answer.resolve();
  await until(() => heard === 1);
  // Files are looked at meanwhile, and take away nothing of it.
  await now.look();
  assert.deepEqual([ids(await now.list()), asked], [['a', 'b'], 1]);

  told = null;
  await soon.list();
  await until(() => asked === 2);
  told = ['b'];
  let changes = 0;
  soon.onChange(() => changes++);
  await until(() => { void soon.look(); return changes > 0; });
  assert.deepEqual(ids(await now.list()), ['b'], 'a failure takes nothing away, its word does');

  assert.equal((await now.page('slow', 'b', null)).items.length, 1);
  open = new Map([['b', 'open']]);
  await assert.rejects(now.page('slow', 'b', null), { status: 409, code: 'open-elsewhere' });
});

test('the disk tells of a new chat and of a new message; many news make one look more', async (t) => {
  const world = worldOf(t);
  const { store, outside } = world;
  mkdirSync(path.dirname(fileOf(world.home, 'a')), { recursive: true });
  await outside.look();
  let changes = 0;
  outside.onChange(() => changes++);
  const file = talk(world, 'a');
  // macOS drops news without a word, and does not say when it begins to listen: so the file is touched until it is heard of.
  const heard = (holds: () => boolean) => {
    let turns = 0;
    return until(() => {
      if (++turns % 500 === 0) utimesSync(file, turns, turns);
      return holds();
    }, holds.toString());
  };
  await heard(() => store.outside.list().length === 1);
  const { size } = store.outside.list()[0]!;
  appendFileSync(file, `${JSON.stringify(line('a', 3, world.app, 'user', 'And?'))}\n`);
  await heard(() => store.outside.list()[0]!.size > size);
  await until(() => changes >= 2);

  let looks = 0;
  const counted: Adapter = { ...claude, outsideFolders: () => [], async *outsideChats() { looks++; } };
  const other = worldOf(t, [counted]);
  await Promise.all(Array.from({ length: 100 }, () => other.outside.look()));
  assert.equal(looks, 2);
});

test('what a person does with the list is told as theirs, so that it is seen at once', async (t) => {
  const world = worldOf(t);
  talk(world, 'a');
  const byHand: boolean[] = [];
  world.outside.onChange((isByHand) => byHand.push(isByHand));
  await world.outside.look();
  const found = byHand.splice(0);
  assert.ok(found.length > 0 && !found.includes(true));
  world.outside.name('claude', 'a', 'Mine');
  world.outside.skip(world.app, true);
  assert.deepEqual(byHand, [true, true]);
});

test('an agent that cannot be read stops no other, loses no chat and is asked again from the same time', async (t) => {
  let isBroken = false;
  const asked: number[] = [];
  const shaky: Adapter = {
    ...claude, id: 'shaky', label: 'Shaky', openOutside: undefined,
    async *outsideChats(since) {
      asked.push(since);
      if (isBroken) throw new Error('No permission');
      if (since < 0) yield { agentSession: 's', folder: '/x', title: 'S', named: true, file: '/nowhere/at/all', size: 1, createdAt: 1, changedAt: 1 };
    },
  };
  const world = worldOf(t, [shaky, claude]);
  await world.outside.look();
  isBroken = true;
  t.mock.method(console, 'error', () => {});
  talk(world, 'a');
  let changes = 0;
  world.outside.onChange(() => changes++);
  await world.outside.look();
  assert.deepEqual(world.outside.troubles(), [{ adapter: 'shaky', label: 'Shaky', why: 'No permission' }]);
  const heard = changes;
  await world.outside.look();
  assert.equal(changes, heard, 'the same trouble is told once');
  isBroken = false;
  await world.outside.look();
  assert.deepEqual([world.outside.troubles(), changes], [[], heard + 1]);
  assert.deepEqual(ids(await world.outside.list()), ['a', 's']);
  assert.ok(asked[0]! < 0 && asked[1]! > 0 && asked[2] === asked[1] && asked[3] === asked[1]);
});

test('what an agent told before it failed is kept', async (t) => {
  const half: Adapter = {
    ...claude, id: 'half', label: 'Half', openOutside: undefined,
    async *outsideChats() {
      yield { agentSession: 'h', folder: '/x', title: 'H', named: true, file: '', size: 0, createdAt: 1, changedAt: 1 };
      throw new Error('The rest is read later');
    },
  };
  t.mock.method(console, 'error', () => {});
  const world = worldOf(t, [half]);
  await world.outside.look();
  assert.deepEqual([ids(await world.outside.list()), world.outside.troubles().length], [['h'], 1]);
});

test('a chat whose file was deleted goes; when its whole folder is away it stays', async (t) => {
  const world = worldOf(t);
  const { home, outside } = world;
  talk(world, 'a');
  talk(world, 'b');
  await outside.look();
  rmSync(fileOf(home, 'a'));
  assert.deepEqual(ids(await outside.list()), ['b']);
  renameSync(path.join(home, '.claude'), path.join(home, 'unplugged'));
  assert.deepEqual(ids(await outside.list()), ['b']);
  await assert.rejects(outside.page('claude', 'b', null), { status: 404, code: 'gone' });
});

test('first words give way to a name of the agent, and both to the name a person gave here', async (t) => {
  const world = worldOf(t);
  const { outside } = world;
  const file = talk(world, 'a');
  const title = async () => (await outside.list())[0]!.title;
  await outside.look();
  assert.equal(await title(), 'Question 1 of a');
  appendFileSync(file, `${JSON.stringify({ type: 'ai-title', aiTitle: 'By Claude' })}\n`);
  assert.equal(await title(), 'By Claude');
  // A name that is out of sight for a while is not forgotten.
  talk(world, 'a');
  assert.equal(await title(), 'By Claude');
  outside.name('claude', 'a', 'Mine');
  appendFileSync(file, `${JSON.stringify({ type: 'custom-title', customTitle: 'Over there' })}\n`);
  assert.equal(await title(), 'Mine');
  outside.name('claude', 'a', null);
  assert.equal(await title(), 'Over there');
});

test('a chat of ours is not listed: by any session it ever had, nor while it begins and has none yet', async (t) => {
  const world = worldOf(t);
  const { app, store, outside } = world;
  const listed = async () => ids(await outside.list());
  store.chats.add({ id: 'c', projectId: 'app', title: 'C', adapter: 'claude', options, folder: app, createdAt: 1 });
  store.foldEvents('c', 0, [{ seq: 1, at: Date.parse('2026-12-01T08:00:00Z'), event: { type: 'turn-began', turnId: 't' } }]);
  talk(world, 'first');
  talk(world, 'other', { folder: path.join(app, 'below') });
  await outside.look();
  assert.deepEqual(await listed(), ['other']);
  store.foldEvents('c', 0, [{ seq: 2, at: 2, event: { type: 'identity', agentSession: 'second' } }]);
  assert.deepEqual(await listed(), ['first', 'other'], 'its own was another');
  store.chats.change('c', { agentSession: 'first' });
  store.chats.change('c', { agentSession: 'third' });
  assert.deepEqual(await listed(), ['other']);
  assert.equal(store.outside.ownerOf('claude', 'first'), 'c');
});

test('while a chat that was taken back begins anew, its new file is held back until it says that it is its own', async (t) => {
  const world = worldOf(t);
  const { app, store, outside } = world;
  store.chats.add({ id: 'c', projectId: 'app', title: 'C', adapter: 'claude', options, folder: app, createdAt: 1 });
  const at = Date.parse('2026-12-01T07:00:00Z');
  store.foldEvents('c', 0, [{ seq: 1, at, event: { type: 'turn-began', turnId: 't' } }, { seq: 2, at, event: { type: 'identity', agentSession: 'old' } }, { seq: 3, at, event: { type: 'turn-over', turnId: 't', how: 'done' } }]);
  store.chats.change('c', { resumeFrom: { agentSession: 'old', upTo: 'x' } });
  talk(world, 'new');
  await outside.look();
  assert.deepEqual(ids(await outside.list()), ['new'], 'nobody has written there yet: it is somebody else\'s');
  store.outbox.add('c', { id: 'm', text: 'again', files: [] }, 2);
  store.outbox.give('c', 'm');
  assert.deepEqual(await outside.list(), []);
  store.foldEvents('c', 0, [{ seq: 4, at, event: { type: 'identity', agentSession: 'new' } }]);
  assert.deepEqual(await outside.list(), []);
});

test('a deleted chat of ours does not come back as one begun outside, until somebody goes on with it over there', async (t) => {
  const deleted = new Map<string, number>();
  const world = worldOf(t, [claude], undefined, (adapter, id, changedAt) => (deleted.get(`${adapter}/${id}`) ?? 0) >= changedAt);
  const { app, store, outside } = world;
  const file = talk(world, 'a');
  talk(world, 'b');
  await outside.look();
  await outside.takeOver({ ...order('a'), options: { ...options, account: 'w' } });
  assert.equal(store.chats.get('new')!.options.account, undefined, 'its session lies with the sign-in of the person');
  store.chats.change('new', { agentSession: 'b' });
  assert.deepEqual(store.outside.sessionsOf('new'), ['a', 'b'], 'all that have to be remembered');
  for (const id of store.outside.sessionsOf('new')) deleted.set(`claude/${id}`, Date.parse('2026-12-01T09:00:00Z'));
  const db = new DatabaseSync(path.join(world.home, 'store.db'));
  db.exec(`DELETE FROM items WHERE chat_id = 'new'; DELETE FROM chats WHERE id = 'new'`);
  db.close();
  assert.deepEqual(await outside.list(), []);

  // What Claude writes when it ends is nobody's message.
  appendFileSync(file, `${JSON.stringify({ type: 'last-prompt', leafUuid: 'a-2', sessionId: 'a' })}\n`);
  assert.deepEqual(await outside.list(), []);
  appendFileSync(file, `${JSON.stringify({ ...line('a', 3, app, 'user', 'Again'), timestamp: '2026-12-01T10:00:00Z' })}\n`);
  assert.deepEqual(ids(await outside.list()), ['a']);
  rmSync(file);
  await outside.look();
  assert.equal(store.outside.get('claude', 'a'), null, 'it is not ours any more, so it goes with its file');
});

test('it opens page by page in the rows of a chat of ours, and nothing of it is kept', async (t) => {
  const house = await openHouse();
  t.after(() => house.close());
  const world = worldOf(t, [claude], house.store);
  const { outside, store } = world;
  const file = talk(world, 'a', { turns: 100 });
  await outside.look();
  const [route, items] = outsideRoutes(outside);
  const asked = (query: string, params = {}) => ({ params, query: new URLSearchParams(query) }) as never;
  const list = await route!.run(asked('project=app'), null as never);
  assert.deepEqual((list.body as any).chats.map((chat: any) => chat.id), ['a']);
  const read = async (query = '') => PageSchema.parse((await items!.run(asked(query, { adapter: 'claude', id: 'a' }), null as never)).body);

  let page = await read();
  const newest = page;
  const all = [...page.items];
  while (page.more) {
    page = await read(`before=${page.items[0]!.firstSeq}`);
    all.unshift(...page.items);
  }
  assert.equal(new Set(all.map(({ itemId }) => itemId)).size, 300);
  assert.ok(all.every((item, index) => index === 0 || item.firstSeq > all[index - 1]!.firstSeq));
  assert.deepEqual(all.slice(0, 3).map(({ kind, body }) => (kind === 'words' ? body.text : kind === 'turn' && body.how)), ['done', 'Question 1 of a', 'Answer 1']);
  assert.deepEqual([store.chats.lines(), store.findWords('question', 9)], [[], []]);

  // It goes on over there: what was read stays where it was.
  appendFileSync(file, `${JSON.stringify(line('a', 201, world.app, 'user', 'More'))}\n`);
  const now = await read();
  const known = new Map(newest.items.map((item) => [item.itemId, item]));
  assert.ok(now.items.filter((item) => known.has(item.itemId)).length > 30);
  for (const item of now.items) if (known.has(item.itemId)) assert.deepEqual(item, known.get(item.itemId));
  await assert.rejects(read('before=-1'), { status: 400 });
  await assert.rejects(outside.page('claude', 'nobody', null), { status: 404 });
  await assert.rejects(outside.page('nobody', 'a', null), { status: 404 });
});

test('taken over it is a chat of ours with all its rows in a new epoch, and goes on under its own session', async (t) => {
  const world = worldOf(t);
  const { app, store, outside } = world;
  talk(world, 'a', { turns: 300 });
  await outside.look();
  outside.name('claude', 'a', 'Mine');
  const told: boolean[] = [];
  const deaf = outside.onChange((isByHand) => told.push(isByHand));
  assert.deepEqual(await Promise.all([outside.takeOver(order('a')), outside.takeOver(order('a', 'late'))]), ['new', 'new'], 'pressed twice');
  deaf();
  assert.ok(told.includes(true), 'the list it stood in is told at once');
  assert.equal(await outside.takeOver(order('a', 'later still')), 'new');
  const chat = store.chats.get('new')!;
  assert.deepEqual(
    [chat.title, chat.folder, chat.agentSession, chat.epoch, chat.state, chat.model, chat.changedAt, chat.unread],
    ['Mine', app, 'a', 1, 'resting', null, Date.parse('2026-12-01T08:10:00Z'), false],
  );
  const own = rows(store, 'new');
  assert.deepEqual([own.length, own.at(-1)!.kind === 'words' && own.at(-1)!.body], [900, { who: 'agent', text: 'Answer 300', files: [] }]);
  assert.equal(store.findWords('answer 300', 9).length, 1);
  assert.deepEqual([await outside.list(), store.chats.lines().length], [[], 1]);

  // The runner's file goes on where the rows end, and a client that read it as an outside chat starts anew.
  store.beginRun('new', 'run-1');
  store.foldEvents('new', 1, [{ seq: 1, at: 1, event: { type: 'turn-began', turnId: 't' } }]);
  assert.equal(rows(store, 'new').at(-1)!.itemId, 't');
  assert.equal(store.rowsSince('new', { epoch: 0, seq: 5 }).reset, true);
  // Its file was deleted over there: it is ours and stays.
  rmSync(fileOf(world.home, 'a'));
  await outside.look();
  assert.ok(store.outside.get('claude', 'a'));
});

test('a chat that is open over there is read and not taken over, and says why', async (t) => {
  const world = worldOf(t);
  const { home, app, store, outside } = world;
  const file = talk(world, 'a');
  await outside.look();
  const refused = (code: string, more = {}) => assert.rejects(outside.takeOver({ ...order('a'), ...more }), { status: 409, code });

  const now = Date.now() / 1000;
  utimesSync(file, now, now);
  assert.equal((await outside.list())[0]!.open, 'maybe');
  await refused('maybe-open');

  const session = path.join(home, '.claude/sessions', `${process.pid}.json`);
  mkdirSync(path.dirname(session));
  writeFileSync(session, JSON.stringify({ pid: process.pid, sessionId: 'a', status: 'idle' }));
  assert.equal((await outside.list())[0]!.open, 'open');
  await refused('open-elsewhere');
  await refused('open-elsewhere', { anyway: true });
  assert.equal((await outside.page('claude', 'a', null)).items.length, 3);
  rmSync(session);

  renameSync(app, `${app}-moved`);
  await refused('no-folder');
  renameSync(`${app}-moved`, app);
  assert.deepEqual(store.chats.lines(), []);
  assert.equal(await outside.takeOver(order('a')), 'new');
  // Opened again later, when it is ours: whoever wants to send into it can know.
  assert.equal(await outside.isOpenElsewhere('claude', 'a'), false);
  writeFileSync(session, JSON.stringify({ pid: process.pid, sessionId: 'a', status: 'idle' }));
  assert.equal(await outside.isOpenElsewhere('claude', 'a'), true);
});

test('somebody who writes while the chat is taken over stops it, and nothing is left behind', async (t) => {
  let file = '';
  const slow: Adapter = {
    ...claude,
    openOutside: async () => new Map([['a', 'maybe']]),
    async *readOutside(chat) {
      yield* claude.readOutside!(chat);
      appendFileSync(file, '\n');
    },
  };
  const world = worldOf(t, [slow]);
  file = talk(world, 'a');
  await world.outside.look();
  await assert.rejects(world.outside.takeOver({ ...order('a'), anyway: true }), { status: 409, code: 'open-elsewhere' });
  assert.deepEqual([world.store.chats.lines(), (await world.outside.list()).length], [[], 1]);
});

test('a file of 600 MB and hundreds of others are listed while the rest of the core goes on', async (t) => {
  const world = worldOf(t);
  const huge = talk(world, 'huge');
  truncateSync(huge, 600 * 1024 * 1024);
  appendFileSync(huge, `\n${JSON.stringify({ ...line('huge', 1, world.app, 'user', 'The end'), uuid: 'huge-end' })}\n`);
  for (let n = 0; n < 300; n++) talk(world, `c${n}`);
  let others = 0;
  const work = () => {
    others++;
    if (others > 0) next = setImmediate(work);
  };
  let next = setImmediate(work);
  await world.outside.look();
  clearImmediate(next);
  assert.equal(world.store.outside.list().length, 301);
  assert.ok(others > 300, `${others} turns of other work`);
  const { items, more } = await world.outside.page('claude', 'huge', null);
  // The empty 600 MB are no line of Claude's, and that is said where they stand.
  assert.deepEqual([items.map((item) => (item.kind === 'words' ? item.body.text : item.kind)), more], [['said', 'turn', 'The end'], false]);
});

/** A chat of ours that came with its session alone. */
const put = ({ app, store }: World, id: string, more = {}) =>
  store.chats.add({ id: `our-${id}`, projectId: 'app', title: 'Mine', adapter: 'claude', options, folder: app, createdAt: 5, changedAt: 7, agentSession: id, ...more });

test('a chat that came with its session alone gets its rows when it is opened, once, and stays what it was', async (t) => {
  const world = worldOf(t);
  const { store, outside } = world;
  talk(world, 'a', { turns: 300 });
  put(world, 'a', { unread: true, archivedAt: 9 });
  assert.equal(store.outside.waitsFor('our-a'), 'a');
  const told: unknown[] = [];
  store.onChange((change) => told.push(...change.rows));
  // Nobody has looked at the disk yet.
  await Promise.all([outside.bring('our-a'), outside.bring('our-a')]);
  assert.equal(rows(store, 'our-a').length, 900);
  assert.deepEqual(told, [{ chatId: 'our-a', epoch: 1, itemIds: [], grown: [] }], 'whoever watches it starts anew, once');
  const { title, epoch, state, changedAt, unread, archivedAt, agentSession } = store.chats.get('our-a')!;
  assert.deepEqual({ title, epoch, state, changedAt, unread, archivedAt, agentSession }, { title: 'Mine', epoch: 1, state: 'resting', changedAt: 7, unread: true, archivedAt: 9, agentSession: 'a' });
  assert.equal(store.findWords('answer 300', 9).length, 1);
  assert.equal(store.outside.waitsFor('our-a'), null);
  await outside.bring('our-a');
  await outside.bring('nobody');
  assert.equal(told.length, 1);
});

test('a chat of several sessions, also of another agent, shows them all in the order of time with a line where one follows the other', async (t) => {
  const at = (minute: number) => Date.parse('2026-12-01T08:00:00Z') + minute * 60_000;
  /** Turns of another agent: the first two were copied into its session from the one before. */
  const other: Adapter = {
    ...claude, id: 'other', label: 'Other',
    outsideChat: async (session) => (session === 'gone' ? null : { agentSession: session, folder: world.app, title: null, named: false, file: '', size: 0, createdAt: 1, changedAt: 1 }),
    async *readOutside() {
      for (const [id, minute, words] of [['a-1', 0, 'Question 1 of a'], ['o1', 5, 'To the other']] as const) {
        yield { at: at(minute), place: 0, event: { type: 'turn-began', turnId: id } };
        yield { at: at(minute), place: 0, event: { type: 'words', itemId: `${id}-asked`, who: 'person', full: words } };
        yield { at: at(minute), place: 0, event: { type: 'turn-over', turnId: id, how: 'done' } };
      }
    },
  };
  const world = worldOf(t, [claude, other]);
  const { home, app, store, outside } = world;
  // The first session goes on after the other agent; the last one was begun anew.
  const later = (id: string, n: number, minute: number, type: 'user' | 'assistant', text: string) => ({ ...line(id, n, app, type, text), timestamp: new Date(at(minute)).toISOString() });
  writeLines(fileOf(home, 'a'), [later('a', 1, 0, 'user', 'Question 1 of a'), later('a', 2, 0, 'assistant', 'One'), later('a', 3, 9, 'user', 'Back again'), later('a', 4, 9, 'assistant', 'Two')]);
  writeLines(fileOf(home, 'b'), [later('b', 1, 20, 'user', 'Cleared'), later('b', 2, 20, 'assistant', 'Three')]);
  put(world, 'b');
  const db = new DatabaseSync(path.join(home, 'store.db'));
  for (const [adapter, session] of [['claude', 'a'], ['other', 'x'], ['other', 'gone']]) db.prepare('INSERT INTO own_sessions (adapter, agent_session, chat_id) VALUES (?, ?, ?)').run(adapter!, session!, 'our-b');
  db.close();
  assert.equal(store.outside.waitsFor('our-b'), 'b', 'the one it goes on with');

  await Promise.all([outside.bring('our-b'), outside.bring('our-b')]);
  const its = rows(store, 'our-b');
  assert.deepEqual(its.flatMap((item) => (item.kind === 'words' ? [item.body.text] : item.kind === 'said' ? [`- ${item.body.text}`] : [])), [
    'Question 1 of a', 'One', '- From here on Other goes on, in place of Claude', 'To the other', '- From here on Claude goes on, in place of Other', 'Back again', 'Two',
    '- A part of this chat with Other cannot be shown here: The file of this chat is gone.', '- From here on Claude goes on in a new session', 'Cleared', 'Three',
  ]);
  assert.deepEqual(its.flatMap((item) => (item.kind === 'turn' ? [item.body.adapter ?? null] : [])), [null, 'other', null, null], 'each turn knows whose it was');
  const { agentSession, adapter, seq, epoch } = store.chats.get('our-b')!;
  assert.deepEqual([agentSession, adapter, seq, epoch, store.outside.waitsFor('our-b'), await outside.list()], ['b', 'claude', its.at(-1)!.lastSeq, 1, null, []]);
  assert.deepEqual([isOfItsTime(store, 'our-b', 'a-3'), isOfItsTime(store, 'our-b', 'b-2')], [false, true], 'what the session of now does not hold');
});

test('pictures out of the agent\'s file get a file of ours once the chat is ours; a mere look names them', async (t) => {
  const world = worldOf(t);
  const { home, app, store, outside } = world;
  const bytes = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const image = (data: string) => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data } });
  const first = line('a', 1, app, 'user', '');
  writeLines(fileOf(home, 'a'), [{ ...first, message: { role: 'user', content: [image(bytes), image(bytes), { type: 'text', text: 'Look' }, image('AAAA')] } }, line('a', 2, app, 'assistant', 'Yes')]);
  const words = (item: { kind: string; body: unknown }) => (item.kind === 'words' ? [item.body as { text: string; files: { path: string; bytes: number }[] }] : []);
  await outside.look();
  const [seen] = (await outside.page('claude', 'a', null)).items.flatMap(words);
  assert.deepEqual([seen!.text, seen!.files], ['Look\n[image/png]\n[image/png]\n[image/png]', []]);
  assert.equal(existsSync(path.join(home, 'files')), false, 'looking writes nothing');

  put(world, 'a', { id: 'our000000001' });
  await outside.bring('our000000001');
  const [kept] = rows(store, 'our000000001').flatMap(words);
  assert.deepEqual([kept!.text, kept!.files.length, kept!.files[0]!.bytes], ['Look\n[image/png]', 2, 70]);
  assert.equal(readFileSync(kept!.files[1]!.path).toString('base64'), bytes);
  assert.deepEqual(readdirSync(path.join(home, 'files/our000000001')).length, 1, 'the same picture is one file');
});

test('a chat waits on while its file is away, and gets its rows also after it lost its folder', async (t) => {
  const world = worldOf(t);
  const { app, store, outside } = world;
  put(world, 'a');
  await assert.rejects(outside.bring('our-a'), { code: 'gone' });
  store.say('our-a', { itemId: 'x', level: 'warning', text: 'Gone' }, 1);
  talk(world, 'a', { folder: path.join(app, 'worktree') });
  store.chats.change('our-a', { agentSession: null });
  await outside.bring('our-a');
  assert.deepEqual(rows(store, 'our-a').map(({ kind }) => kind), ['turn', 'words', 'words'], 'and the warning is gone');
});

test('an agent that cannot show the past says so; one without files is asked itself; a chat deleted meanwhile gets nothing', async (t) => {
  const { outsidePage, readOutside, outsideChats, outsideChat, ...mute } = claude;
  let asked = 0;
  const byWord: Adapter = {
    ...mute, id: 'by-word',
    async *readOutside(chat) {
      assert.deepEqual([chat.agentSession, chat.file], ['b', '']);
      if (++asked === 1) world.store.deleted.delete(['our-b'], 1);
      yield { at: 1, place: 0, event: { type: 'words', itemId: 'w', who: 'person', full: 'Hello' } };
    },
  };
  const world = worldOf(t, [mute, byWord]);
  const { store, outside } = world;
  put(world, 'a');
  await assert.rejects(outside.bring('our-a'), { code: 'cannot' });
  put(world, 'b', { adapter: 'by-word' });
  await outside.bring('our-b');
  assert.equal(store.chats.get('our-b'), null);
  put(world, 'b', { id: 'again', adapter: 'by-word' });
  await outside.bring('again');
  assert.equal(rows(store, 'again').length, 1);
});
