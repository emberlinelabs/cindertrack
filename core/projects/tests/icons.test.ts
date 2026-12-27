import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

import { openHouse, until } from '../../tests/house.ts';
import { findIcon } from '../icons.ts';

const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'cindertrack-icons-')));
after(() => rmSync(root, { recursive: true, force: true }));

const svg = '<?xml version="1.0"?><!-- a mark --><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>';
function png(side = 64): Buffer {
  const head = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]).copy(head);
  head.writeUInt32BE(side, 16);
  head.writeUInt32BE(side, 20);
  return head;
}
let count = 0;
/** A project's folder with these files in it. */
function made(files: Record<string, string | Buffer>): string {
  const folder = path.join(root, `p${count++}`);
  mkdirSync(folder);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    writeFileSync(path.join(folder, name), text);
  }
  return folder;
}
const found = async (files: Record<string, string | Buffer>) => (await findIcon(made(files)))?.path;

test('the likeliest picture wins: an icon before a logo, a drawing before a picture, and of several sizes one that is large enough', async () => {
  assert.equal(await found({ 'logo.svg': svg, 'public/favicon.ico': Buffer.from([0, 0, 1, 0, 1, 0]) }), 'public/favicon.ico');
  assert.equal(await found({ 'public/favicon.ico': Buffer.from([0, 0, 1, 0]), 'public/favicon.svg': svg }), 'public/favicon.svg');
  assert.equal(await found({ 'static/icon-16x16.png': png(16), 'static/icon-512.png': png(512), 'static/icon-192.png': png(192) }), 'static/icon-192.png');
  assert.equal(await found({ 'src/app/icon.png': png(), 'README.md': '' }), 'src/app/icon.png');
  assert.equal(await found({ 'Logo.PNG': png() }), 'Logo.PNG');
  assert.equal(await found({ 'a.txt': '', 'src/logo.svg': svg }), undefined);
});

test('what is no picture, empty or too large is passed over, and the next one is taken', async () => {
  const folder = made({ 'favicon.svg': '<html>not found</html>', 'icon.svg': '', 'icon.png': png(), 'favicon.png': 'broken', 'favicon.ico': png(), 'logo.png': png(20_000) });
  truncateSync(path.join(folder, 'icon.png'), 10 * 1024 * 1024);
  assert.equal((await findIcon(folder))?.path, 'favicon.ico', 'many of these are a PNG');
  assert.equal(await found({ 'logo.png': png(20_000) }), undefined, 'a small file can be a picture that fills the memory');
});

test('the packages of a repository are looked through, never what it depends on or has built', async () => {
  const files = { 'node_modules/x/favicon.svg': svg, 'dist/favicon.svg': svg, 'packages/node_modules/favicon.svg': svg, 'packages/dist/logo.svg': svg, 'packages/zeta/logo.svg': svg, 'apps/site/public/favicon.svg': svg };
  assert.equal(await found({ ...files, '.git/HEAD': '' }), 'apps/site/public/favicon.svg');
  assert.equal(await found({ 'web/public/icon.svg': svg, '.git': 'gitdir: elsewhere' }), 'web/public/icon.svg');
  assert.equal(await found(files), undefined, 'a folder that is no repository holds other things, not packages');
  assert.equal(await found({ 'node_modules/x/favicon.svg': svg, 'dist/favicon.svg': svg, '.git/HEAD': '' }), undefined);
});

test('no link leads out of the folder; one inside is followed', async () => {
  const elsewhere = made({ 'favicon.svg': svg });
  const folder = made({ 'art/mark.svg': svg });
  symlinkSync(path.join(elsewhere, 'favicon.svg'), path.join(folder, 'favicon.svg'));
  symlinkSync(elsewhere, path.join(folder, 'public'));
  assert.equal(await findIcon(folder), null);
  symlinkSync('art/mark.svg', path.join(folder, 'icon.svg'));
  assert.equal((await findIcon(folder))?.path, 'icon.svg');
  await assert.rejects(findIcon(path.join(root, 'none')), 'a folder that does not answer is no word about its icon');
});

test('it comes with the lists, is kept until it changes, runs nothing, and goes when the file goes', async (t) => {
  let now = Date.now();
  const house = await openHouse({ services: { now: () => now } });
  t.after(() => house.close());
  const { token } = await house.pair();
  const folder = made({ 'favicon.svg': '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>' });
  const page = house.connect(token, 'none');
  const { id } = (await house.ask('/api/projects', { method: 'POST', token, body: { kind: 'folder', path: folder } })).body.project;
  const iconOf = () => house.store.projects.list().find((project) => project.id === id)?.icon;
  await until(() => page.of('lists').some(({ projects }) => projects.some((one) => one.id === id && one.icon?.path === 'favicon.svg')));

  const where = `/api/projects/${id}/files/bytes?path=favicon.svg&version=${iconOf()!.version}`;
  const { status, headers } = await house.ask(where, { token });
  assert.deepEqual([status, headers['content-type'], headers['x-content-type-options']], [200, 'image/svg+xml', 'nosniff']);
  assert.match(headers['content-security-policy'] as string, /sandbox; default-src 'none'/);
  assert.match(headers['cache-control'] as string, /^private, .*immutable/);
  assert.equal((await house.ask(where)).status, 401, 'nobody without a device');
  assert.match((await house.ask(where.split('&')[0]!, { token })).headers['cache-control'] as string, /no-cache/);

  const first = iconOf()!.version;
  writeFileSync(path.join(folder, 'favicon.svg'), `${svg} `);
  await house.services.projects.look();
  assert.equal(iconOf()!.version, first, 'not looked for again at once');
  now += 6 * 60_000;
  await house.services.projects.look();
  assert.notEqual(iconOf()!.version, first);
  rmSync(path.join(folder, 'favicon.svg'));
  now += 6 * 60_000;
  await house.services.projects.look();
  assert.equal(iconOf(), undefined);
  page.socket.close();
});
