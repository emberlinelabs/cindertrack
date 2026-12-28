import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { Agent, request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { openHouse, until, type House } from '../../tests/house.ts';
import { accented } from './help.ts';

let house: House;
let token: string;
before(async () => {
  house = await openHouse();
  token = (await house.pair()).token;
  mkdirSync(path.join(house.folder, 'src'));
  writeFileSync(path.join(house.folder, 'src/a.ts'), 'needle\r\n');
  writeFileSync(path.join(house.folder, `src/${accented}`), 'é');
});
after(() => house.close());

const get = (what: string, query: Record<string, string> = {}, headers = {}) => house.ask(`/api/projects/p/files/${what}?${new URLSearchParams(query)}`, { token, headers });
const post = (what: string, body: unknown) => house.ask(`/api/projects/p/files/${what}`, { method: 'POST', token, body });
const codeOf = ({ status, body }: { status: number; body: any }) => [status, body.error?.code];

test('a file is found, opened, saved and seen as changed when it is saved from an old look', async () => {
  const folder = (await get('folder', { path: 'src' })).body;
  assert.deepEqual(folder.entries.map((entry: any) => entry.path.normalize('NFC')), ['src/a.ts', `src/${accented}`]);
  assert.equal((await get('names', { find: 'src a.ts' })).body.hits[0].path, 'src/a.ts');
  assert.equal((await get('point', { text: 'src/a.ts:1' })).body.line, 1);
  assert.equal((await get('details', { path: 'src/a.ts' })).body.size, 8);
  const opened = (await get('open', { path: 'src/a.ts' })).body;
  assert.equal(opened.text, 'needle\r\n');
  const saved = await post('save', { path: 'src/a.ts', text: 'needle\r\nmore\r\n', encoding: opened.encoding, hash: opened.version.hash });
  assert.equal(saved.status, 200);
  const again = await post('save', { path: 'src/a.ts', text: 'mine', encoding: 'utf-8', hash: opened.version.hash });
  assert.deepEqual([...codeOf(again), again.body.error.version.hash], [409, 'changed', saved.body.version.hash]);
  assert.equal(readFileSync(path.join(house.folder, 'src/a.ts'), 'utf8'), 'needle\r\nmore\r\n');
});

test('texts come line by line, with a last word', async () => {
  const lines = (await get('texts', { find: 'needle' })).body.trim().split('\n').map((line: string) => JSON.parse(line));
  assert.deepEqual([lines[0].path, lines[0].line, lines.at(-1).over], ['src/a.ts', 1, 'all']);
  // This project holds our own data folder, as a home folder would.
  writeFileSync(path.join(house.folder, 'home/note'), 'only-in-our-data');
  assert.deepEqual(JSON.parse((await get('texts', { find: 'only-in-our-data' })).body).over, 'all');
  for (const find of ['n', 'x'.repeat(201), 'a\nb']) assert.equal((await get('texts', { find })).status, 400, find);
});

test('texts are found in the own folder of a chat too, which lies in our data', async () => {
  const folder = path.join(realpathSync(house.folder), 'home/worktrees/one');
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, 'b.ts'), 'in-its-own-folder');
  house.store.chats.add({ id: 'aaaaaaaaaaa1', projectId: 'p', title: 'T', adapter: 'scripted', options: { model: null, effort: null, permission: 'ask', fast: false }, folder, createdAt: 1 });
  const lines = (await get('texts', { find: 'in-its-own-folder', chat: 'aaaaaaaaaaa1' })).body.trim().split('\n').map((line: string) => JSON.parse(line));
  assert.deepEqual([lines[0].path, lines.at(-1).over], ['b.ts', 'all']);
});

test('bytes in ranges, as a download, and not again when unchanged', async () => {
  writeFileSync(path.join(house.folder, 'a.webm'), '0123456789');
  const part = await get('bytes', { path: 'a.webm' }, { range: 'bytes=2-4' });
  assert.deepEqual([part.status, part.headers['content-range'], part.headers['content-type'], part.body], [206, 'bytes 2-4/10', 'video/webm', '234']);
  const same = await get('bytes', { path: 'a.webm' }, { 'if-none-match': part.headers.etag });
  assert.deepEqual([same.status, same.body], [304, '']);
  const download = await get('bytes', { path: 'a.webm', download: '1' });
  assert.match(String(download.headers['content-disposition']), /^attachment/);
  assert.match(String(download.headers['content-security-policy']), /^sandbox/);
  const zip = await get('archive', { path: 'src' });
  assert.deepEqual([zip.headers['content-type'], zip.body.slice(0, 2)], ['application/zip', 'PK']);
  assert.match(String(zip.headers['content-disposition']), /src\.zip/);
});

/** The body as it is, not as JSON. */
function upload(query: Record<string, string>, body: Buffer | string, headers = {}): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const sent = request({ port: house.port, host: '127.0.0.1', method: 'POST', path: `/api/projects/p/files/upload?${new URLSearchParams(query)}`, headers: { authorization: `Bearer ${token}`, ...headers } });
    sent.on('error', reject);
    sent.on('response', async (response) => resolve({ status: response.statusCode!, body: JSON.parse(Buffer.concat(await response.toArray()).toString()) }));
    sent.end(body);
  });
}

test('uploads: longer than a message may be, never over a file unasked', async () => {
  const large = Buffer.alloc(3_000_000, 7);
  assert.equal((await upload({ path: 'up/deep/x.bin' }, large)).body.path, 'up/deep/x.bin');
  assert.ok(readFileSync(path.join(house.folder, 'up/deep/x.bin')).equals(large));
  assert.deepEqual(codeOf(await upload({ path: 'up/deep/x.bin' }, 'x')), [409, 'exists']);
  assert.equal((await upload({ path: 'up/deep/x.bin', exists: 'both' }, 'x')).body.path, 'up/deep/x 2.bin');
  assert.equal((await get('limits')).body.upload, 200 * 1024 * 1024);
  assert.deepEqual(readdirSync(path.join(house.folder, 'up/deep')).sort(), ['x 2.bin', 'x.bin']);
});

test('one over the bound is refused, and leaves a connection on which the next thing is answered', async () => {
  const small = await openHouse({ mostUpload: 1024 * 1024 });
  const { token } = await small.pair();
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  const ask = (method: string, where: string, headers = {}, body?: Buffer) => new Promise<number>((resolve, reject) => {
    const sent = request({ agent, port: small.port, host: '127.0.0.1', method, path: `/api/projects/p/files/${where}`, headers: { authorization: `Bearer ${token}`, ...headers }, timeout: 4000 }, (response) => response.resume().on('end', () => resolve(response.statusCode!)));
    sent.on('timeout', () => sent.destroy(new Error('no answer'))).on('error', reject).end(body);
  });
  try {
    for (const headers of [{}, { 'transfer-encoding': 'chunked' }]) {
      assert.equal(await ask('POST', 'upload?path=big', headers, Buffer.alloc(3_000_000)), 413);
      assert.equal(await ask('GET', 'limits'), 200);
    }
    assert.equal((await small.ask('/api/projects/p/files/limits', { token })).body.upload, 1024 * 1024);
  } finally {
    agent.destroy();
    await small.close();
  }
});

test('an upload that breaks off leaves nothing behind', async () => {
  const sent = request({ port: house.port, host: '127.0.0.1', method: 'POST', path: '/api/projects/p/files/upload?path=half.bin', headers: { authorization: `Bearer ${token}`, 'content-length': 1000 } });
  sent.on('error', () => {});
  sent.write('half');
  const unfinished = () => readdirSync(house.folder).filter((name) => name.startsWith('.cindertrack-'));
  await until(() => unfinished().length === 1);
  sent.destroy();
  await until(() => unfinished().length === 0);
  assert.ok(!readdirSync(house.folder).includes('half.bin'));
});

test('new folder, copy, move, delete and back', async () => {
  assert.equal((await post('new-folder', { path: 'n' })).body.path, 'n');
  assert.equal((await post('copy', { from: 'src/a.ts', to: 'n/a.ts' })).body.path, 'n/a.ts');
  assert.equal((await post('move', { from: 'n/a.ts', to: 'n/b.ts' })).body.path, 'n/b.ts');
  const { id, where } = (await post('delete', { path: 'n' })).body;
  assert.equal(where, 'ours');
  assert.deepEqual((await get('bin')).body.map((one: any) => [one.id, one.path]), [[id, 'n']]);
  assert.equal((await post('restore', { id })).body.path, 'n');
  assert.deepEqual(readdirSync(path.join(house.folder, 'n')), ['b.ts']);
});

test('what cannot be is said in words, with a code', async () => {
  symlinkSync('/etc', path.join(house.folder, 'etc'));
  for (const where of ['/etc/hosts', '../../../../../../../../etc/hosts', 'etc/hosts']) assert.deepEqual(codeOf(await get('open', { path: where })), [403, 'outside'], where);
  assert.deepEqual(codeOf(await get('open', { path: 'none/x' })), [404, 'gone']);
  writeFileSync(path.join(house.folder, 'home/door.json'), 'secret');
  assert.deepEqual(codeOf(await get('open', { path: 'home/door.json' })), [403, 'closed']);
  assert.deepEqual(codeOf(await post('new-folder', { path: 'src' })), [409, 'exists']);
  assert.deepEqual(codeOf(await post('new-folder', { path: 'x'.repeat(300) })), [400, 'bad-name']);
  assert.deepEqual(codeOf(await post('move', { from: 'src' })), [400, 'not-understood']);
  assert.deepEqual(codeOf(await house.ask('/api/projects/none/files/folder?path=', { token })), [404, 'not-found']);
  assert.deepEqual(codeOf(await get('folder', { path: '', chat: 'none' })), [404, 'not-found']);
});

test("a chat's files are those of its own folder", async () => {
  mkdirSync(path.join(house.folder, 'home/own'), { recursive: true });
  mkdirSync(path.join(house.folder, 'tree'));
  writeFileSync(path.join(house.folder, 'tree/only-here'), '');
  house.addChat('c', { folder: path.join(house.folder, 'tree') });
  assert.deepEqual((await get('folder', { path: '', chat: 'c' })).body.entries.map((entry: any) => entry.name), ['only-here']);
});

test('what an agent saved in the folder of its chat, or in its worktree, opens from the chats of that project, to read, and from no other project', async (t) => {
  const data = path.join(realpathSync(house.folder), 'home');
  const beside = realpathSync(mkdtempSync(path.join(tmpdir(), 'cindertrack-beside-')));
  t.after(() => rmSync(beside, { recursive: true, force: true }));
  house.store.projects.add({ id: 'q', name: 'Beside', path: beside, missing: false });
  const save = (place: string) => {
    mkdirSync(path.dirname(path.join(data, place)), { recursive: true });
    writeFileSync(path.join(data, place), 'made');
    return path.join(data, place);
  };
  // The first project holds our own data, as a home folder would. Each has a chat, and another one that works in a worktree of its own.
  const own = { p: ['chatofpaaaaa', 'chatofpbbbbb'], q: ['chatofqaaaaa', 'chatofqbbbbb'] };
  for (const [projectId, [first, second]] of Object.entries(own)) {
    house.addChat(first!, { projectId });
    house.addChat(second!, { projectId, folder: path.join(data, `worktrees/${projectId}-tree`), branch: 'feat/x', cutFrom: 'main' });
  }
  const made = (projectId: 'p' | 'q') => [...own[projectId].map((id) => save(`files/${id}/x-cover.png`)), save(`files/${own[projectId][0]}/page.html`), save(`worktrees/${projectId}-tree/notes.md`)];
  const files = { p: made('p'), q: made('q') };
  const ask = (projectId: string, what: string, query: Record<string, string>, more = {}) => house.ask(`/api/projects/${projectId}/files/${what}?${new URLSearchParams(query)}`, { token, ...more });
  for (const [mine, theirs] of [['p', 'q'], ['q', 'p']] as const) {
    const chat = own[mine][0]!;
    for (const file of files[mine]) {
      assert.deepEqual((await ask(mine, 'point', { chat, text: file })).body, { path: file, kind: 'file', outside: true, line: null, column: null });
      assert.equal((await ask(mine, 'bytes', { chat, path: file })).body, 'made', file);
      assert.equal((await ask(mine, 'open', { chat, path: file })).body.outside, true);
      const { hash } = (await ask(mine, 'open', { chat, path: files[mine][2]! })).body.version;
      const written = await ask(mine, 'save', { chat }, { method: 'POST', body: { path: file, text: 'x', encoding: 'utf-8', hash } });
      assert.equal(written.status, 403);
      assert.equal(readFileSync(file, 'utf8'), 'made');
    }
    for (const file of files[theirs]) for (const what of ['bytes', 'open']) assert.deepEqual(codeOf(await ask(mine, what, { chat, path: file })), [403, 'closed'], file);
  }
});

test('a file opens in a program only from a page on the computer itself, and only one a person may open here', async () => {
  const opened: [string, number, string | undefined][] = [];
  const far = 'https://far.example';
  const own = await openHouse({ addresses: [far], openIn: async (real, line, _, program) => void opened.push([real, line, program]) });
  try {
    const { token } = await own.pair();
    writeFileSync(path.join(own.folder, 'a.ts'), 'x');
    const open = (body: object, headers = {}) => own.ask('/api/projects/p/files/open-in', { method: 'POST', token, body, headers });
    assert.equal((await open({ path: 'a.ts', line: 3 })).status, 200);
    assert.equal((await open({ path: '', program: 'vscode' })).status, 200);
    // Only one by its id: a command is the person's own setting, never a wish.
    assert.equal((await open({ path: 'a.ts', program: 'rm {file}' })).status, 400);
    assert.equal((await open({ path: '/etc/hosts' })).status, 403);
    assert.equal((await open({ path: 'home/x.db' })).status >= 400, true);
    const elsewhere = await open({ path: 'a.ts' }, { host: 'far.example', origin: far });
    assert.deepEqual([elsewhere.status, elsewhere.body.error.code], [409, 'not-here']);
    assert.deepEqual(opened, [[realpathSync(path.join(own.folder, 'a.ts')), 3, undefined], [realpathSync(own.folder), 1, 'vscode']]);
  } finally {
    await own.close();
  }
});
