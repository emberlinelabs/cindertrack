import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';
import { newId } from '../../../protocol/ids.ts';
import { signal } from '../../../adapters/processes.ts';
import type { Script } from '../../../adapters/testkit/scripted.ts';
import { begin, openTwo, until, type Side, type Two } from './two.ts';

let two: Two;
let go: string;
const nobodys = path.join('/tmp', `ct-nobodys-${newId()}.txt`);
before(async () => {
  go = path.join('/tmp', `ct-go-${newId()}`);
  const script = `${go}.json`;
  writeFileSync(script, JSON.stringify({
    long: [
      { type: 'turn-began', turnId: 't{n}' }, { step: 'person' }, { type: 'words', itemId: 'first{n}', who: 'agent', full: 'It begins' }, { step: 'process', command: ['/bin/sleep', '600'] },
      { step: 'go', file: go }, { type: 'words', itemId: 'last{n}', who: 'agent', full: 'It ends' }, { type: 'turn-over', turnId: 't{n}', how: 'done' },
    ],
  } satisfies Script));
  two = await openTwo({ CINDERTRACK_TEST_SCRIPT: script });
});
after(async () => {
  await two?.close();
  for (const file of [go, `${go}.json`, nobodys]) rmSync(file, { force: true });
});

const isAlive = (pid: number) => signal(pid, 0);
const coreOf = (folder: string) => JSON.parse(readFileSync(path.join(folder, 'data', 'core.json'), 'utf8')).pid as number;
const runnersOf = (data: string) => readdirSync(path.join(data, 'run')).map((name) => JSON.parse(readFileSync(path.join(data, 'run', name, 'state.json'), 'utf8')).pid as number);
const options = { model: null, effort: null, permission: 'ask', fast: false } as const;

function repository(folder: string): string {
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, 'a.txt'), 'a\n');
  for (const words of [['init', '-q', '-b', 'main'], ['add', '.'], ['-c', 'user.name=T', '-c', 'user.email=t@x.invalid', 'commit', '-qm', 'first']]) execFileSync('git', words, { cwd: folder });
  return folder;
}
async function projectOf(side: Side, folder: string): Promise<string> {
  return (await side.get('/api/projects', { kind: 'folder', path: folder })).project.id;
}
/** A turn that stands in the middle until `go` is there. */
async function atWork(side: Side, projectId: string) {
  const chatId = newId();
  const page = side.page(chatId);
  await until('the page is in', () => page.of('lists').length > 0);
  await page.do({ type: 'chat-begin', chatId, projectId, adapter: 'scripted', options, message: { id: newId(), text: 'long', files: [] }, ownFolder: false });
  page.send({ type: 'watch', chatId, after: null });
  await until('the agent has begun', () => page.texts.includes('It begins'));
  return { chatId, page };
}

test('a code brings in one person, once; they bring in their own devices, and nobody else', async () => {
  const { code } = await two.owner.get('/api/people', { name: 'Mia' });
  const mia = two.sideOf(await two.pair(code, 'Phone'));
  assert.equal((await two.ask('/api/pair', { method: 'POST', body: { code } })).status, 400, 'used up');
  const more = await mia.get('/api/codes', {});
  const second = two.sideOf(await two.pair(more.code, 'Computer'));
  assert.deepEqual((await second.get('/api/devices')).map((one: { name: string }) => one.name).sort(), ['Computer', 'Phone']);
  assert.equal((await two.people()).filter(({ name }) => name === 'Mia').length, 1);
  for (const [method, where] of [['GET', '/api/people'], ['POST', '/api/people'], ['GET', '/api/reach'], ['POST', '/api/stop'], ['GET', '/api/at-login'], ['GET', '/api/awake'], ['GET', '/api/machines/x/people']])
    assert.equal((await mia.ask(where!, { method, body: method === 'POST' ? { name: 'x' } : undefined })).status, 404, where);
  assert.match((await mia.get('/api/house')).guest.of, /./);
  assert.equal((await two.owner.get('/api/house')).guest, null);
  // Without a device any more: the owner lets them in again, as the same person.
  for (const { id } of (await second.get('/api/devices')).toSorted((a: { self: boolean }, b: { self: boolean }) => Number(a.self) - Number(b.self))) await second.ask(`/api/devices/${id}`, { method: 'DELETE' });
  assert.equal((await second.ask('/api/devices')).status, 401);
  const { id } = (await two.people()).find(({ name }) => name === 'Mia')!;
  const again = two.sideOf(await two.pair((await two.owner.get(`/api/people/${id}`, { do: 'code' })).code, 'Another'));
  assert.equal((await again.get('/api/devices')).length, 1);
});

test('a page signs in by its cookie and its key, gets its page from its own core, and keeps to it', async () => {
  const { code } = await two.owner.get('/api/people', { name: 'Tess' });
  const headers = { origin: two.address, 'sec-fetch-site': 'same-origin' };
  const paired = await two.ask('/api/pair', { method: 'POST', body: { code }, headers });
  const cookie = paired.headers.get('set-cookie')!.split(';')[0]!;
  assert.match(cookie, /^cindertrack-\d+=[a-z0-9]{8}\./);
  assert.equal((await two.ask('/api/devices', { headers: { ...headers, cookie } })).status, 401, 'the cookie alone lets nobody in');
  const [theirs, ours] = await Promise.all([two.ask('/api/door', { method: 'POST', headers: { ...headers, cookie } }), two.ask('/api/door', { method: 'POST' })]);
  assert.notEqual(theirs.body.door, ours.body.door);
});

test('an invited person opens no folder but their own and those the owner gave them', { timeout: 120_000 }, async () => {
  const ben = await two.invite('Ben');
  const other = await two.invite('Sam');
  const work = path.join(ben.folder, 'work');
  const secret = repository(path.join(two.root, 'owners-secret'));
  const shared = repository(path.join(two.root, 'shared'));
  symlinkSync(secret, path.join(work, 'link'));
  const refused = async (body: object, side: Side = ben) => {
    const { status, body: said } = await side.ask('/api/projects', { method: 'POST', body });
    assert.deepEqual([status, said.error?.code], [403, 'outside'], JSON.stringify([body, said]));
  };
  for (const place of [secret, shared, path.join(work, 'link'), `${work}/../../../..`, path.join(other.folder, 'work'), path.join(ben.folder), '/', two.home, '/tmp', `${secret}/not-there`]) await refused({ kind: 'folder', path: place });
  await refused({ kind: 'new', parent: secret, name: 'x' });
  await refused({ kind: 'clone', address: secret, parent: '~', name: 'x' });
  await refused({ kind: 'clone', address: `file://${secret}`, parent: '~', name: 'x' });
  await refused({ kind: 'folder', path: work }, two.owner);
  assert.equal((await ben.ask(`/api/folders?path=${encodeURIComponent(two.root)}`)).status, 403);
  const home = await ben.get('/api/folders');
  assert.deepEqual([home.path, home.parent, home.folders.find(({ name }: { name: string }) => name === 'link').closed], [work, null, true]);

  // Their own.
  const { project } = await ben.get('/api/projects', { kind: 'new', parent: '~', name: 'mine' });
  symlinkSync(path.join(secret, 'a.txt'), path.join(work, 'mine', 'a-link'));
  writeFileSync(nobodys, 'everybody\'s');
  for (const file of ['a-link', path.join(secret, 'a.txt'), '../../../../../owners-secret/a.txt', nobodys, '/etc/hosts'])
    assert.equal((await ben.ask(`/api/projects/${project.id}/files/open?path=${encodeURIComponent(file)}`)).status, 403, file);

  // What the owner gives stands in the list by itself, and goes when it is taken back, with what works there.
  const ownersProject = await projectOf(two.owner, shared);
  await two.owner.get(`/api/people/${ben.id}`, { do: 'share', project: ownersProject });
  const given = await until('the project is there', async () => (await ben.get('/api/projects')).projects.find(({ path: one }: { path: string }) => one === shared));
  assert.equal((await ben.ask(`/api/projects/${given.id}/files/open?path=a.txt`)).status, 200);
  await refused({ kind: 'folder', path: secret });
  await refused({ kind: 'folder', path: shared }, other);
  const { chatId, page } = await atWork(ben, given.id);
  const [runner] = runnersOf(path.join(ben.folder, 'data'));
  await two.owner.get(`/api/people/${ben.id}`, { do: 'unshare', path: shared });
  await until('it is gone from the list', async () => !(await ben.get('/api/projects')).projects.some(({ path: one }: { path: string }) => one === shared));
  await until('its agent has ended', () => !isAlive(runner!));
  assert.equal((await ben.ask(`/api/projects/${given.id}/files/open?path=a.txt`)).status, 404);
  assert.equal((await page.do({ type: 'send', chatId, message: { id: newId(), text: 'go on', files: [] } })).error?.code, 'outside');
  assert.equal((await page.do({ type: 'chat-begin', chatId: newId(), projectId: given.id, adapter: 'scripted', options, message: { id: newId(), text: 'x', files: [] }, ownFolder: false })).error?.code, 'outside');
  page.socket.close();
});

test('what the owner takes back is gone, with the agent in it, while another shared folder is missing; that one comes when it is there', { timeout: 120_000 }, async () => {
  const my = await two.invite('My');
  const [back, away] = ['back', 'away'].map((name) => repository(path.join(two.root, name))) as [string, string];
  const [backId, awayId] = [await projectOf(two.owner, back), await projectOf(two.owner, away)];
  const theirs = async (folder: string) => (await my.get('/api/projects')).projects.find(({ path: one }: { path: string }) => one === folder);
  await two.owner.get(`/api/people/${my.id}`, { do: 'share', project: backId });
  const given = await until('the project is there', () => theirs(back));
  // On a disk that is not plugged in.
  renameSync(away, `${away}-elsewhere`);
  await two.owner.get(`/api/people/${my.id}`, { do: 'share', project: awayId });
  const { page } = await atWork(my, given.id);
  const [runner] = runnersOf(path.join(my.folder, 'data'));
  await two.owner.get(`/api/people/${my.id}`, { do: 'unshare', path: back });
  await until('it is gone from the list', async () => !(await theirs(back)));
  await until('its agent has ended', () => !isAlive(runner!));
  renameSync(`${away}-elsewhere`, away);
  await until('the other one is there by itself', () => theirs(away));
  page.socket.close();
});

test('two people at work in the same shared project: each sees their own chats and worktrees', { timeout: 120_000 }, async () => {
  const quy = await two.invite('Quy');
  const folder = repository(path.join(two.root, 'together'));
  const ownersId = await projectOf(two.owner, folder);
  await two.owner.get(`/api/people/${quy.id}`, { do: 'share', project: ownersId });
  const theirs = await until('it is shared', async () => (await quy.get('/api/projects')).projects.find(({ path: one }: { path: string }) => one === folder)?.id as string);
  const both = [[two.owner, ownersId], [quy, theirs]] as const;
  // At once, each in a folder of its own: Git has one store for both.
  await Promise.all(both.flatMap(([side, projectId]) => [1, 2, 3].map(async (n) => {
    const chatId = newId();
    const page = side.page(chatId);
    await until('the page is in', () => page.of('lists').length > 0);
    const did = await page.do({ type: 'chat-begin', chatId, projectId, adapter: 'scripted', options, message: { id: newId(), text: `chat ${n}`, files: [] }, ownFolder: true });
    assert.equal(did.error, undefined, JSON.stringify(did.error));
    page.send({ type: 'watch', chatId, after: null });
    await until('it answers', () => page.texts.length === 2);
    page.socket.close();
  })));
  for (const [side, projectId] of both) {
    const { worktrees } = await side.get(`/api/projects/${projectId}/git/worktrees`);
    assert.equal(worktrees.length, 4, JSON.stringify(worktrees));
  }
  const all = String(execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: folder })).match(/^worktree .*$/gm)!.map((line) => line.slice(9));
  assert.equal(all.length, 7);
  const ofOwner = all.find((one) => one.startsWith(path.join(two.home, 'worktrees')))!;
  assert.equal((await quy.ask(`/api/projects/${theirs}/git/changes?folder=${encodeURIComponent(ofOwner)}`)).status, 404);
  assert.equal((await two.owner.ask(`/api/projects/${ownersId}/git/changes?folder=${encodeURIComponent(all.find((one) => one.includes('/people/'))!)}`)).status, 404);
});

test('taken off in the middle of an answer: out at once, the agents and terminals end, the folder stays until it is deleted', { timeout: 120_000 }, async () => {
  const cleo = await two.invite('Cleo');
  const { project } = await cleo.get('/api/projects', { kind: 'new', parent: '~', name: 'p' });
  const { page } = await atWork(cleo, project.id);
  await cleo.get('/api/shells', { projectId: null, line: 'sleep 600' });
  const data = path.join(cleo.folder, 'data');
  const pids = [coreOf(cleo.folder), ...runnersOf(data), JSON.parse(readFileSync(path.join(data, 'shells', 'note.json'), 'utf8')).pid as number];
  assert.ok(pids.length === 3 && pids.every(isAlive));
  await until('the owner sees that something works', async () => (await two.people()).find(({ id }) => id === cleo.id)!.working === 1);

  assert.equal((await two.owner.ask(`/api/people/${cleo.id}`, { method: 'DELETE' })).status, 200);
  await until('the line has ended', () => page.closed);
  assert.equal((await cleo.ask('/api/projects')).status, 401);
  await until('nothing of theirs runs', () => !pids.some(isAlive));
  const after = (await two.people()).find(({ id }) => id === cleo.id)!;
  assert.deepEqual([after.state, after.devices, after.working], ['off', 0, 0]);
  assert.equal((await two.owner.ask(`/api/people/${cleo.id}`, { method: 'POST', body: { do: 'code' } })).status, 409);
  assert.ok(existsSync(path.join(cleo.folder, 'work', 'p')));
  assert.ok((await two.owner.get(`/api/people/${cleo.id}/space`)).bytes > 0);
  assert.equal((await two.owner.ask(`/api/people/${cleo.id}/folder`, { method: 'DELETE' })).status, 200);
  assert.deepEqual([existsSync(cleo.folder), (await two.people()).some(({ id }) => id === cleo.id)], [false, false]);
});

test('the core of a person falls: it is there again, their agent went on, and the owner notices nothing', { timeout: 120_000 }, async () => {
  const dan = await two.invite('Dan');
  const { project } = await dan.get('/api/projects', { kind: 'new', parent: '~', name: 'p' });
  const { chatId, page } = await atWork(dan, project.id);
  const ownersPage = two.owner.page();
  await until('the owner is in', () => ownersPage.of('lists').length > 0);
  const [before, [runner]] = [coreOf(dan.folder), runnersOf(path.join(dan.folder, 'data'))];
  signal(before, 'SIGKILL');
  await until('their line has ended', () => page.closed);
  // Nobody asks for it: it is started by itself.
  await until('another one runs', () => coreOf(dan.folder) !== before && isAlive(coreOf(dan.folder)));
  assert.ok(isAlive(runner!) && ownersPage.closed === null);
  const again = dan.page(chatId, page.cursor);
  await until('they are in again', () => again.of('lists').length > 0);
  assert.equal(again.chats.get(chatId)!.state, 'working');
  for (const one of [again, ownersPage]) one.socket.close();
});

test('nothing can be written while a guest works: the owner\'s core lives, and who is taken off then is out, also after the next start', { timeout: 120_000 }, async () => {
  const eve = await two.invite('Eve');
  const { project } = await eve.get('/api/projects', { kind: 'new', parent: '~', name: 'p' });
  const people = path.join(two.home, 'people');
  const isKept = () => JSON.parse(readFileSync(path.join(people, 'list.json'), 'utf8')).some((one: { id: string; offAt: number | null }) => one.id === eve.id && one.offAt !== null);
  // As on a full disk.
  chmodSync(people, 0o500);
  try {
    const { page } = await atWork(eve, project.id);
    await until('the owner sees that something works', async () => (await two.people()).find(({ id }) => id === eve.id)!.working === 1);
    const pids = [coreOf(eve.folder), ...runnersOf(path.join(eve.folder, 'data'))];

    const { status, body } = await two.owner.ask(`/api/people/${eve.id}`, { method: 'DELETE' });
    assert.deepEqual([status, body.error.code], [507, 'not-written'], JSON.stringify(body));
    assert.match(body.error.text, /^Eve is out .* EACCES/);
    await until('the line has ended', () => page.closed);
    await until('nothing of theirs runs', () => !pids.some(isAlive));
    assert.equal((await eve.ask('/api/projects')).status, 401);
    assert.equal(isKept(), false);
    assert.deepEqual(readdirSync(people).filter((name) => name.startsWith('list.json.')), []);
  } finally {
    chmodSync(people, 0o700);
  }
  await until('it is written down by itself', isKept);
  await two.stop('SIGKILL');
  await two.start();
  assert.equal((await eve.ask('/api/projects')).status, 401);
});

test('the owner\'s core is killed while both are at work, and begins again: both go on where they were', { timeout: 180_000 }, async () => {
  const finn = await two.invite('Finn');
  const [theirs, ours] = [(await finn.get('/api/projects', { kind: 'new', parent: '~', name: 'p' })).project.id, await projectOf(two.owner, repository(path.join(two.root, 'mine')))];
  const working = [[finn, await atWork(finn, theirs)], [two.owner, await atWork(two.owner, ours)]] as const;
  const before = coreOf(finn.folder);
  await two.stop('SIGKILL');
  await until('their core went with it', () => !isAlive(before));
  assert.ok(runnersOf(path.join(finn.folder, 'data')).every(isAlive), 'and their agent did not');
  await two.start();
  // Before anybody asks: something was at work there.
  await until('their core is there by itself', () => isAlive(coreOf(finn.folder)));
  const pages = working.map(([side, { chatId, page }]) => side.page(chatId, page.cursor));
  await until('both are in', () => pages.every((page) => page.of('lists').length > 0));
  const status = await promisify(execFile)(process.execPath, [path.join(import.meta.dirname, '../../command.ts'), 'status', '--json'], { env: { ...process.env, CINDERTRACK_HOME: two.home } });
  await until('the owner sees numbers', async () => (await two.people()).find(({ id }) => id === finn.id)!.working === 1);
  const { people } = JSON.parse(status.stdout);
  assert.ok(Array.isArray(people) && !status.stdout.includes('/work/'), status.stdout);
  writeFileSync(go, '');
  await until('both have ended', () => pages.every((page) => page.texts.at(-1) === 'It ends'));
  assert.deepEqual(pages.map((page) => page.texts), [['It ends'], ['It ends']], 'no gap, nothing twice');
  for (const page of pages) page.socket.close();
});

test('`stop` ends all cores and counts everybody', { timeout: 120_000 }, async () => {
  const cores = (await two.people()).filter(({ state }) => state === 'here').map(({ id }) => path.join(two.home, 'people', id)).map(coreOf).filter(isAlive);
  assert.ok(cores.length > 0);
  const { stdout } = await promisify(execFile)(process.execPath, [path.join(import.meta.dirname, '../../command.ts'), 'stop', '--json'], { env: { ...process.env, CINDERTRACK_HOME: two.home } });
  assert.equal(JSON.parse(stdout).stopped, true);
  assert.equal(cores.some(isAlive), false);
});
