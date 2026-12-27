import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';

import { FoldersSchema, ProjectsSchema, ProjectStateSchema } from '../../../protocol/services.ts';
import { openHouse, until, type House } from '../../tests/house.ts';
import { makeWorktree } from '../../git/worktree.ts';

let house: House;
let token: string;
let root: string;
before(async () => {
  house = await openHouse();
  ({ token } = await house.pair());
  root = realpathSync(house.folder);
});
after(() => house.close());

const get = async (where: string) => (await house.ask(where, { token })).body;
const send = (where: string, body?: unknown, method = 'POST') => house.ask(where, { method, token, body });
const folder = (name: string) => {
  mkdirSync(path.join(root, name), { recursive: true });
  return path.join(root, name);
};
const add = async (asked: string) => (await send('/api/projects', { kind: 'folder', path: asked })).body.project;
const names = async () => ProjectsSchema.parse(await get('/api/projects')).projects.map((project) => project.name);
function repository(name: string): string {
  const made = folder(name);
  writeFileSync(path.join(made, 'a.txt'), 'one\n');
  for (const words of [['init', '-qb', 'main'], ['add', '-A'], ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-qm', 'first']]) execFileSync('git', ['-C', made, ...words]);
  return made;
}

test('one folder is one project, however it is written', async () => {
  const real = folder('Café');
  const first = await add(real);
  assert.deepEqual([first.name, first.path, first.chats, first.lastAt], ['Café', real, 0, null]);
  symlinkSync(real, path.join(root, 'link'));
  const ways = [`${real}/`, path.join(root, 'link'), path.join(root, 'link', '..', 'Café')];
  // Only where the disk itself takes them for one.
  for (const other of [path.join(root, 'CAFÉ'), path.join(root, 'Café'.normalize('NFD'))]) if (existsSync(other)) ways.push(other);
  if (process.platform === 'darwin') assert.equal(ways.length, 5);
  for (const way of ways) assert.equal((await add(way)).id, first.id, way);
  const [a, b] = await Promise.all([add(folder('twice')), add(folder('twice'))]);
  assert.equal(a.id, b.id, 'also when two add it at once');
});

test('what is no folder, is not there, or is no whole path is refused in words', async () => {
  writeFileSync(path.join(root, 'file'), '');
  for (const [asked, status] of [[path.join(root, 'file'), 400], [path.join(root, 'none'), 404], ['relative', 400], ['/x\0y', 400]] as const) {
    const { status: got, body } = await send('/api/projects', { kind: 'folder', path: asked });
    assert.equal(got, status, asked);
    assert.ok(body.error.text.length > 10);
  }
  assert.equal((await send('/api/projects', { kind: 'folder', path: path.join(root, 'home') })).body.error.code, 'closed', 'our own data');
});

test('a new folder is made and becomes a project; one that is there is not touched', async () => {
  const { body } = await send('/api/projects', { kind: 'new', parent: root, name: 'Fresh' });
  assert.equal(body.project.path, path.join(root, 'Fresh'));
  assert.equal((await send('/api/projects', { kind: 'new', parent: root, name: 'Fresh' })).body.error.code, 'exists');
  for (const name of ['..', 'a/b', ' ', 'a\\b']) assert.equal((await send('/api/projects', { kind: 'new', parent: root, name })).status, 400, name);
});

test("a goal's checkout belongs to the project it was cut from", async () => {
  const main = repository('shop');
  const project = await add(main);
  const made = await makeWorktree({ project: main, home: path.join(root, 'home'), title: 'Faster', base: null });
  assert.equal((await add(made.folder)).id, project.id);
  assert.equal((await add(path.join(made.folder, '..', path.basename(made.folder)))).id, project.id);
});

test('names are the person\'s', async () => {
  const { id } = await add(folder('AAA'));
  assert.ok((await names()).includes('AAA'));
  assert.equal((await send(`/api/projects/${id}`, { name: ' Mine ' })).body.project.name, 'Mine');
  assert.equal((await send(`/api/projects/${id}`, { name: ' ' })).status, 400);
  assert.ok((await names()).includes('Mine'));
});

test('taken off the list its chats go, no file is touched, and all comes back with the folder; other windows see it at once', async () => {
  const place = folder('leaves');
  writeFileSync(path.join(place, 'kept.txt'), 'kept');
  const { id } = await add(place);
  house.addChat('stays', { projectId: id });
  const page = house.connect(token, 'stays');
  await until(() => page.chats.has('stays'));

  house.tell('stays', { type: 'turn-began', turnId: 't' });
  const busy = await send(`/api/projects/${id}`, undefined, 'DELETE');
  assert.deepEqual([busy.status, busy.body.error.chats], [409, ['Chat stays']]);
  house.tell('stays', { type: 'turn-over', turnId: 't', how: 'done' });

  assert.equal((await send(`/api/projects/${id}`, undefined, 'DELETE')).status, 200);
  await until(() => page.of('lists').some((frame) => frame.gone.includes('stays') && frame.gone.includes(id)));
  assert.ok(page.of('changed').some((frame) => frame.topics.includes('projects')));
  assert.ok(!(await names()).includes('leaves') && existsSync(path.join(place, 'kept.txt')));
  assert.equal((await send(`/api/projects/${id}`, { name: 'x' })).status, 404, 'it is no project while it is off');
  assert.equal((await house.ask(`/api/projects/${id}/files/folder?path=.`, { token })).status, 404);

  const seen = page.frames.length;
  assert.equal((await add(place)).id, id);
  await until(() => page.frames.slice(seen).some((frame) => frame.type === 'lists' && frame.chats.some((chat) => chat.id === 'stays')));
  page.socket.close();
});

test('a folder that is gone is noticed, and so is its return, without a question to the disk for each answer', async () => {
  const place = folder('wanders');
  writeFileSync(path.join(place, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  const { id } = await add(place);
  // The icon is the last thing the look finds that began when it was added: one that is still at it would see the folder gone.
  await until(() => house.store.projects.list().find((project) => project.id === id)!.icon !== undefined);
  const missing = async () => (await get('/api/projects')).projects.find((project: { id: string }) => project.id === id).missing;
  // The look that began when it was added may still be at this folder, and then the next one leaves it out.
  const lookUntil = (isMissing: boolean) => until(() => {
    void house.services.projects.look();
    return house.store.projects.list().find((project) => project.id === id)!.missing === isMissing;
  });
  renameSync(place, `${place}-away`);
  assert.equal(await missing(), false, 'the list says what was seen last');
  await lookUntil(true);
  assert.equal(await missing(), true);
  assert.deepEqual([(await get(`/api/projects/${id}`)).missing, house.store.projects.list().find((project) => project.id === id)!.missing], [true, true]);
  assert.equal((await send(`/api/projects/${id}`, undefined, 'DELETE')).status, 200);
  assert.ok(!(await get('/api/projects')).projects.some((project: { id: string }) => project.id === id));
  assert.equal((await send(`/api/projects/${id}/back`, {})).status, 200, 'its folder is gone, and yet it can come back');
  assert.equal(await missing(), true);
  renameSync(`${place}-away`, place);
  await lookUntil(false);
  assert.equal(await missing(), false);
});

test('the state of a folder: branch, changed files, and a chat\'s own folder', async () => {
  const { id, path: place } = await add(path.join(root, 'shop'));
  writeFileSync(path.join(place, 'new.txt'), '');
  const state = ProjectStateSchema.parse(await get(`/api/projects/${id}`));
  assert.deepEqual([state.repository, state.branch, state.changed, state.busy], [true, 'main', 1, null]);
  house.addChat('apart', { projectId: id, folder: folder('plain') });
  assert.deepEqual(await get(`/api/projects/${id}?chat=apart`), { folder: path.join(root, 'plain'), missing: false, repository: false, branch: null, changed: 0, busy: null });
  house.addChat('foreign');
  for (const where of [`/api/projects/${id}?chat=foreign`, `/api/projects/${id}?chat=none`, '/api/projects/nobody']) assert.equal((await house.ask(where, { token })).status, 404, where);
});

test('folders are listed without files, hidden ones last, and say what they are', async () => {
  const at = folder('looking');
  for (const name of ['b10', 'b9', '.hidden', 'closed']) mkdirSync(path.join(at, name));
  writeFileSync(path.join(at, 'file.txt'), '');
  mkdirSync(path.join(at, 'b9', '.git'));
  symlinkSync(path.join(at, 'none'), path.join(at, 'dead'));
  symlinkSync(path.join(root, 'shop'), path.join(at, 'shop-link'));
  chmodSync(path.join(at, 'closed'), 0o000);
  const found = FoldersSchema.parse(await get(`/api/folders?path=${encodeURIComponent(at)}`));
  assert.deepEqual(found.folders.map(({ name }) => name), ['b9', 'b10', 'closed', 'shop-link', '.hidden']);
  const by = Object.fromEntries(found.folders.map((one) => [one.name, one]));
  assert.deepEqual([by.b9!.repository, by.b10!.repository, by['.hidden']!.hidden], [true, false, true]);
  if (process.getuid?.() !== 0) assert.equal(by.closed!.closed, true);
  assert.ok(by['shop-link']!.projectId, 'a link to a project is that project');
  assert.equal(found.parent, root);
  chmodSync(path.join(at, 'closed'), 0o700);

  assert.equal((await get('/api/folders')).path, realpathSync(process.env.HOME!));
  // Where the command was typed, if that is a folder of the person.
  const before = process.cwd();
  const typed = path.join(realpathSync(process.env.HOME!), 'typed here');
  mkdirSync(typed);
  process.chdir(typed);
  assert.equal((await get('/api/folders')).path, typed);
  process.chdir(before);
  rmSync(typed, { recursive: true });
  assert.equal((await get('/api/folders?path=/')).parent, null);
  assert.equal((await get(`/api/folders?path=${root}`)).folders.find((one: { name: string }) => one.name === 'home').closed, true);
  for (const [asked, status] of [[path.join(root, 'home'), 403], [path.join(at, 'none'), 404], ['x', 400]] as const) assert.equal((await house.ask(`/api/folders?path=${asked}`, { token })).status, status, asked);
  rmSync(at, { recursive: true });
});

test('a project gets a sign of one emoji and a place by hand, and both can be taken away', async () => {
  const [a, b, c] = [await add(folder('sign-a')), await add(folder('sign-b')), await add(folder('sign-c'))];
  const line = (id: string) => house.store.projects.list().find((project) => project.id === id)!;
  assert.deepEqual([(await send(`/api/projects/${a.id}`, { sign: '👩‍🌾' })).body.project.sign, line(a.id).name], ['👩‍🌾', 'sign-a']);
  for (const sign of ['ab', '🌱🌱', 'x', '']) assert.equal((await send(`/api/projects/${a.id}`, { sign })).status, 400, sign);
  assert.equal((await send(`/api/projects/${a.id}`, { sign: null })).body.project.sign, undefined);
  await send(`/api/projects/${a.id}`, { name: 'Other' });
  assert.equal(line(a.id).name, 'Other');
  await send('/api/projects/order', { ids: [c.id, a.id] });
  assert.deepEqual(house.store.projects.list().slice(0, 2).map(({ id }) => id), [c.id, a.id]);
  assert.deepEqual([line(c.id).place, line(b.id).place], [0, undefined]);
  await send('/api/projects/order', { ids: [] });
  assert.ok(house.store.projects.list().every(({ place }) => place === undefined));
});
