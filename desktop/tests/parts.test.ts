import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import type { IpcMainInvokeEvent, MenuItemConstructorOptions } from 'electron';
import { answerBridge } from '../bridge.ts';
import { freePort } from '../core.ts';
import { addressOf, isForBrowser, isOwn, placeOfLink } from '../links.ts';
import { menuOf } from '../menu.ts';
import { wordsIn } from '../words.ts';

const folder = mkdtempSync(path.join(tmpdir(), 'cindertrack window '));
after(() => rmSync(folder, { recursive: true, force: true }));
const core = 'http://127.0.0.1:3010';

test('a link leads to a chat or a goal and to nothing else', () => {
  assert.equal(placeOfLink('cindertrack://chat/ab12cd34ef56'), '/chat/ab12cd34ef56');
  assert.equal(placeOfLink('cindertrack://goal/ab12cd34ef56/'), '/goal/ab12cd34ef56');
  for (const link of [
    'cindertrack://chat/', 'cindertrack://chat/a/changes', 'cindertrack://chat/../settings', 'cindertrack://chat/a?send=x', 'cindertrack://chat/a#in=ABCD', 'cindertrack://settings/x',
    "cindertrack://chat/a');alert(1);//", 'cindertrack://new?in=x', 'https://chat/a', 'x cindertrack://chat/a', `cindertrack://chat/${'a'.repeat(65)}`, 'cindertrack://chat/a\n', '',
  ]) assert.equal(placeOfLink(link), null, link);
});

test('only the address of the core is ours, and only what a browser can open leaves', () => {
  assert.ok(isOwn(`${core}/chat/x`, core));
  for (const other of ['http://127.0.0.1:3011/', 'http://localhost:3010/', 'http://127.0.0.1:3010.evil.example/', 'https://127.0.0.1:3010/', 'about:blank', 'file:///etc/passwd', 'no address']) assert.equal(isOwn(other, core), false, other);
  assert.equal(isOwn('about:blank', ''), false);
  for (const address of ['https://a.example/x', 'http://a.example', 'mailto:a@b.example']) assert.ok(isForBrowser(address), address);
  for (const address of ['file:///Applications/X.app', 'javascript:alert(1)', 'ms-settings:', 'cindertrack://chat/a', 'smb://x/y', '']) assert.equal(isForBrowser(address), false, address);
});

test('the bridge hears only the page of the core, in the main frame of our window, and only what fits', async () => {
  const answers = new Map<string, (event: IpcMainInvokeEvent, given?: unknown) => unknown>();
  const done: unknown[] = [];
  const act = (name: string) => (given?: unknown) => void done.push([name, given]);
  let address: string | null = core;
  answerBridge({ handle: (name, answer) => void answers.set(name, answer) }, {
    core: () => address, isOurs: ({ sender }) => (sender as unknown) === 'ours',
    acts: { signIn: async () => 'ABCD-EFGH', notify: act('notify'), count: act('count'), rings: (on = true) => on, update: async () => null, openFolder: act('openFolder'), openInBrowser: async (place) => act('openInBrowser')(place), chooseFolder: async () => '/a' },
  });
  const from = (url: string, parent: unknown = null, sender = 'ours') => ({ senderFrame: { url, parent }, sender }) as unknown as IpcMainInvokeEvent;
  const own = from(`${core}/chat/x`);
  await answers.get('count')!(own, 3);
  assert.deepEqual([await answers.get('rings')!(own, undefined), await answers.get('rings')!(own, false)], [true, false]);
  await answers.get('notify')!(own, { title: 'A', body: 'b', place: '/chat/x' });
  assert.equal(await answers.get('choose-folder')!(own), '/a');
  assert.equal(await answers.get('sign-in')!(own), 'ABCD-EFGH');
  await answers.get('open-in-browser')!(own, '/surface/abc123/full');
  await answers.get('open-in-browser')!(own, '/surface/abc123def456~ghi789jkl012/full');
  assert.deepEqual(done, [['count', 3], ['notify', { title: 'A', body: 'b', place: '/chat/x' }], ['openInBrowser', '/surface/abc123/full'], ['openInBrowser', '/surface/abc123def456~ghi789jkl012/full']]);

  for (const other of [from('https://a.example/'), from('about:srcdoc', {}), from(`${core}/`, {}), from(`${core}/`, null, 'other'), { senderFrame: null, sender: 'ours' } as unknown as IpcMainInvokeEvent])
    for (const name of answers.keys()) assert.throws(() => answers.get(name)!(other, undefined), /Only CinderTrack/);
  for (const [name, given] of [['update', 'now'], ['count', -1], ['count', '3'], ['notify', { title: 'A' }], ['notify', { title: 'A', body: 'b', place: '//a.example' }], ['open-folder', 'relative'], ['open-folder', '/a\0b'], ['choose-folder', { path: '/' }], ['open-in-browser', '/settings'], ['open-in-browser', '//a.example/surface/x/full'], ['open-in-browser', '/surface/x/full#in=A']] as const)
    assert.throws(() => answers.get(name)!(own, given), name);
  address = null;
  assert.throws(() => answers.get('count')!(own, 1), /Only CinderTrack/);
  assert.equal(done.length, 4);
});

test('a port that a stranger has is passed over', async () => {
  const stranger = createServer().listen(0, '127.0.0.1');
  await once(stranger, 'listening');
  const { port } = stranger.address() as AddressInfo;
  const free = await freePort(port);
  assert.ok(free > port && free < port + 10, `${free} beside ${port}`);
  stranger.close();
});

test('the address of another CinderTrack is taken as people write it, and only one that a browser opens', () => {
  for (const [said, is] of [['studio.tail1.ts.net', 'https://studio.tail1.ts.net'], [' https://a.example/chat/x?y ', 'https://a.example'], ['http://192.168.1.9:3010', 'http://192.168.1.9:3010'], ['studio:3010', 'https://studio:3010']] as const) assert.equal(addressOf(said), is, said);
  for (const said of ['', 'file:///etc/passwd', 'javascript:alert(1)', 'cindertrack://chat/a', 'https://me:secret@a.example', 'two words']) assert.equal(addressOf(said), null, said);
});

test('each language is found by what the system calls it', () => {
  assert.deepEqual(['vi-VN', 'de', 'pt-BR', 'pt-PT', 'zh-Hant-HK', 'zh-CN', 'xx'].map((language) => wordsIn(language)('look')), ['Mở', 'Öffnen', 'Abrir', 'Abrir', '開啟', '打开', 'Open']);
  assert.deepEqual([1, 2, 5].map((count) => wordsIn('ru')('atWork', { count })), ['Работает 1 агент', 'Работают 2 агента', 'Работают 5 агентов']);
});

test('no item of the menus is left to the English that Electron has for it', () => {
  type Item = MenuItemConstructorOptions;
  const labels = (items: Item[]): string[] => items.flatMap((item) => {
    if (item.type === 'separator') return [];
    assert.ok(item.label, `${item.role} has no label`);
    return [item.label, ...labels((item.submenu ?? []) as Item[])];
  });
  for (const isMac of [true, false]) {
    const of = (language: string) => labels(menuOf(wordsIn(language), { label: wordsIn(language)('goTo') }, { isMac, isPackaged: false }));
    const [english, vietnamese] = [of('en'), of('vi')];
    assert.deepEqual(english.filter((label, at) => label === vietnamese[at]), isMac ? ['CinderTrack'] : []);
  }
});
