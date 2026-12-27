import assert from 'node:assert/strict';
import { readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';

import { environmentsOn } from '../environment.ts';
import { until } from '../chats/tests/world.ts';
import { openStore, type Store } from '../store/open.ts';
import { steps } from '../store/steps.ts';
import { freshFile } from '../store/tests/help.ts';
import { troublesOn } from '../troubles.ts';

const secrets = ['sk-the-key-of-an-agent', 'token-of-the-shop', 'half-of-a-sign-in', 'what-callers-sign-with', 'ring-ring-ring-ring'] as const;
const [ofAgent, ofShop, ofPage, ofCalls, ofRings] = secrets;
const nowhere = { environment: () => ({}) };

/** Everything beside each other in the folder: the database, its log and its copies. */
const written = (file: string) => readdirSync(path.dirname(file)).map((name) => readFileSync(path.join(path.dirname(file), name), 'latin1')).join('');
const environments = (store: Store) => environmentsOn(store, nowhere.environment);

function fill(store: Store): void {
  store.projects.add({ id: 'p', name: 'Shop', path: '/w', missing: false });
  environments(store).keep({ agent: 'claude' }, { env: { ANTHROPIC_API_KEY: ofAgent }, args: ['--x'], lost: [] });
  environments(store).keep({ project: 'p' }, { env: { TOKEN: ofShop }, args: [], lost: [] });
  store.devices.add({ id: 'd', name: 'Phone', tokenHash: 'h', pageKey: ofPage, createdAt: 1, seenAt: 1 });
  store.pushSubscriptions.add('d', { endpoint: 'https://push', keys: { p256dh: ofRings, auth: 'a' } }, 1);
  store.schedules.add({
    id: 's', projectId: 'p', name: 'Nightly', prompt: '', adapter: 'claude', options: null, begins: { kind: 'call' } as never, zone: 'UTC', opens: { kind: 'new' } as never, ownFolder: false, quiet: false,
    until: {} as never, isOn: true, countsFrom: 1, secret: ofCalls, refusals: {}, total: { runs: 0, share: null, tokens: 0 }, createdAt: 1, changedAt: 1,
  });
}
function reads(store: Store): void {
  assert.deepEqual(environments(store).kept({ agent: 'claude' }), { env: { ANTHROPIC_API_KEY: ofAgent }, args: ['--x'], lost: [] });
  assert.equal(environments(store).of({ project: 'p' }).TOKEN, ofShop);
  assert.equal(store.devices.list()[0]!.pageKey, ofPage);
  assert.equal(store.pushSubscriptions.list()[0]!.keys.p256dh, ofRings);
  assert.equal(store.schedules.get('s')!.secret, ofCalls);
}
function noneIn(text: string): void {
  for (const secret of secrets) assert.ok(!text.includes(secret), `${secret} stands there`);
}

test('what has to be read again is sealed in the database, and read again after a restart', (t) => {
  const file = freshFile(t);
  const store = openStore(file);
  fill(store);
  reads(store);
  noneIn(written(file));
  store.close();
  const again = openStore(file);
  t.after(() => again.close());
  reads(again);
});

/** As a version wrote it that knew of no seal, also with an older value that was taken away since and still lies in a free page. */
function plainFile(t: TestContext, version = steps.length): string {
  const file = freshFile(t);
  const db = new DatabaseSync(file, { enableForeignKeyConstraints: true });
  db.exec(`PRAGMA journal_mode = WAL; ${steps.slice(0, version).join(';\n')}; PRAGMA user_version = ${version}; INSERT INTO projects (id, name, path) VALUES ('p', 'Shop', '/w')`);
  const set = db.prepare('INSERT INTO settings (scope, name, value) VALUES (?, ?, ?)');
  set.run('all', 'start-with:claude', JSON.stringify({ env: { ANTHROPIC_API_KEY: ofAgent }, args: ['--x'] }));
  set.run('p', 'environment', JSON.stringify({ env: { TOKEN: ofShop }, args: [] }));
  set.run('gone', 'environment', JSON.stringify({ env: { TOKEN: secrets.join(' ').repeat(500) } }));
  db.exec(`DELETE FROM settings WHERE scope = 'gone'`);
  db.prepare('INSERT INTO devices (id, name, token_hash, created_at, seen_at, page_key) VALUES (?, ?, ?, ?, ?, ?)').run('d', 'Phone', 'h', 1, 1, ofPage);
  db.prepare('INSERT INTO push_subscriptions VALUES (?, ?, ?, ?)').run('https://push', 'd', JSON.stringify({ p256dh: ofRings, auth: 'a' }), 1);
  db.exec(`INSERT INTO schedules (id, project_id, name, prompt, adapter, begins, zone, opens, own_folder, quiet, until, is_on, counts_from, secret, refusals, total, created_at, changed_at)
    VALUES ('s', 'p', 'Nightly', '', 'claude', '{"kind":"call"}', 'UTC', '{}', 0, 0, '{}', 1, 1, '${ofCalls}', '{}', '{}', 1, 1)`);
  // Left as by a core that was killed: its last words stand in the log beside the file.
  const text = written(file);
  for (const secret of secrets) assert.ok(text.includes(secret), secret);
  t.after(() => db.close());
  return file;
}

test('what an older version wrote in plain letters is sealed at the first start, and gone from the file, its free pages and its log', (t) => {
  const file = plainFile(t);
  const store = openStore(file);
  t.after(() => store.close());
  reads(store);
  noneIn(written(file));
});

test('the copy before an update holds sealed values too, and they can be read with the key beside it', (t) => {
  const file = plainFile(t, steps.length - 1);
  openStore(file).close();
  const copy = readdirSync(path.dirname(file)).find((name) => name.endsWith(`-v${steps.length - 1}.db`))!;
  noneIn(written(file));
  renameSync(path.join(path.dirname(file), copy), file);
  for (const side of ['-wal', '-shm']) rmSync(file + side, { force: true });
  const store = openStore(file);
  t.after(() => store.close());
  reads(store);
});

for (const [how, spoil] of [['gone', (key: string) => rmSync(key)], ['cut off', (key: string) => writeFileSync(key, 'abc')]] as const) {
  test(`with the key file ${how} the core starts all the same, and says what has to be entered again`, async (t) => {
    const file = freshFile(t);
    const before = openStore(file);
    fill(before);
    before.close();
    spoil(file.replace(/\.db$/, '.key'));

    const store = openStore(file);
    t.after(() => store.close());
    const logged = t.mock.method(console, 'error', () => {});
    let tell: (topics: never[]) => void = () => {};
    const news: string[] = [];
    const its = environments(store);
    const troubles = troublesOn({ store, home: path.dirname(file), environments: its, named: async () => [{ id: 'claude', label: 'Claude' }], news: (...topics) => news.push(...topics), onNews: (listener) => { tell = listener as never; return () => {}; } });
    const ask = async () => ((await troubles.routes[0]!.run({} as never, {} as never)) as { body: { lost: unknown[] } }).body.lost;
    const schedule = { of: 'schedule', id: 's', label: 'Nightly' };
    const shop = { of: 'project', id: 'p', label: 'Shop', names: ['TOKEN'] };
    assert.deepEqual(await ask(), [{ of: 'agent', id: 'claude', label: 'Claude', names: ['ANTHROPIC_API_KEY'] }, shop, schedule]);
    assert.match(String(logged.mock.calls[0]!.arguments[1]), /ANTHROPIC_API_KEY.*TOKEN.*Nightly/);
    assert.deepEqual(its.of({ agent: 'claude', project: 'p' }), {}, 'no agent is started with a sealed value');
    assert.deepEqual([store.devices.list(), store.pushSubscriptions.list()], [[], []], 'a page signs in anew: its cookie alone lets nobody in');

    // Another value of the same place leaves it standing, entering it ends it.
    its.keep({ agent: 'claude' }, { ...its.kept({ agent: 'claude' }), env: { OTHER: 'x' } });
    assert.deepEqual(its.kept({ agent: 'claude' }).lost, ['ANTHROPIC_API_KEY']);
    its.keep({ agent: 'claude' }, { env: { ANTHROPIC_API_KEY: 'new' }, args: [], lost: [] });
    store.schedules.change('s', { secret: 'new' });
    tell(['settings'] as never);
    assert.deepEqual([await ask(), news], [[shop], ['troubles']]);
    troubles.close();
  });
}

test('a full disk is said while it is full, and no longer', async (t) => {
  const store = openStore(freshFile(t));
  t.after(() => store.close());
  let room = 0;
  const news: string[] = [];
  const troubles = troublesOn({ store, home: '/data', environments: environments(store), named: async () => [], news: (...topics) => news.push(...topics), onNews: () => () => {}, roomIn: (folder) => (assert.equal(folder, '/data'), room), everyMs: 5 });
  t.after(troubles.close);
  const isFull = async () => ((await troubles.routes[0]!.run({} as never, {} as never)) as { body: { isFull: boolean } }).body.isFull;
  await until('it is told', () => news.length === 1);
  assert.equal(await isFull(), true);
  room = 1_000_000_000;
  await until('and told again', () => news.length === 2);
  assert.equal(await isFull(), false);
});
