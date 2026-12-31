import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

import { looseProject } from '../../../protocol/ids.ts';
import type { Item } from '../../../protocol/items.ts';
import type { TakenOut } from '../../../protocol/talk.ts';
import { openHouse, type House } from '../../tests/house.ts';
import { filesIn } from '../files.ts';
import { takeInRoutes } from '../take-in.ts';

let house: House;
let token: string;
const root = mkdtempSync(path.join(tmpdir(), 'take-in-'));
const said: string[] = [];
before(async () => {
  house = await openHouse({ more: (store) => ({ routes: takeInRoutes({ store, files: filesIn(root), say: (chatId) => void said.push(chatId), now: () => 9 }) }) });
  ({ token } = await house.pair());
});
after(() => {
  house.close();
  rmSync(root, { recursive: true });
});

const item = (n: number, kind: string, body: object, more: object = {}) => ({ itemId: `i${n}`, firstSeq: n * 7, lastSeq: n * 7, at: n, turnId: 'i1', parent: null, kind, body, ...more }) as Item;
const picture = { name: 'one.png', mime: 'image/png', path: '/old/files/one.png', bytes: 3 };
const file: TakenOut = {
  format: 'cindertrack-chat', version: 1, title: 'Café menu', adapter: 'scripted', options: { model: null, effort: null, permission: 'ask', fast: false }, at: 50,
  items: [
    item(1, 'turn', { woken: false, endedAt: null, how: 'running', used: { input: 0, cacheRead: 0, cacheWritten: 0, output: 0 } }),
    item(2, 'words', { who: 'person', text: 'See', files: [picture] }),
    item(3, 'act', { act: { kind: 'run', command: 'x' }, state: 'running', endedAt: null }),
    item(4, 'words', { who: 'agent', text: 'Here: ![it](/old/files/one.png)', files: [] }),
  ],
  files: [{ path: '/old/files/one.png', name: 'one.png', mime: 'image/png', data: Buffer.from('PNG').toString('base64') }],
};
const takeIn = (body: unknown, chat = 'aaaaaaaaaaa1', project = 'p') => house.ask(`/api/projects/${project}/take-in?chat=${chat}`, { method: 'POST', token, body });

test('a chat comes back with its rows and its pictures; what was going on has ended', async () => {
  assert.deepEqual((await takeIn(file)).body, { chatId: 'aaaaaaaaaaa1' });
  const { items } = house.store.olderRows('aaaaaaaaaaa1', 1000, 100);
  assert.deepEqual(items.map(({ itemId, firstSeq }) => [itemId, firstSeq]), [['i1', 1], ['i2', 2], ['i3', 3], ['i4', 4]]);
  const [turn, asked, act, answer] = items as [Extract<Item, { kind: 'turn' }>, Extract<Item, { kind: 'words' }>, Extract<Item, { kind: 'act' }>, Extract<Item, { kind: 'words' }>];
  assert.deepEqual([turn.body.how, turn.body.endedAt, act.body.state], ['lost', 50, 'lost']);
  const own = asked.body.files[0]!.path;
  assert.equal(readFileSync(own, 'utf8'), 'PNG');
  assert.equal(answer.body.text, `Here: ![it](${own})`);
  assert.deepEqual(said, ['aaaaaaaaaaa1'], 'it says that the agent begins anew');
  const line = house.store.chats.lines(['aaaaaaaaaaa1'])[0]!;
  assert.deepEqual([line.title, line.state], ['Café menu', 'resting']);

  assert.equal((await takeIn(file)).status, 200, 'sent twice it is read once');
  assert.equal(said.length, 1);
});

test('the account of a file from elsewhere is none of ours', async () => {
  await takeIn({ ...file, options: { ...file.options, account: 'theirs' } }, 'aaaaaaaaaaa9');
  assert.equal(house.store.chats.get('aaaaaaaaaaa9')!.options.account, undefined);
});

test('a file does not bring leave to work without asking', async () => {
  const taken = async (chat: string, permission: string) => {
    await takeIn({ ...file, options: { ...file.options, permission } }, chat);
    return house.store.chats.get(chat)!.options.permission;
  };
  assert.deepEqual([await taken('aaaaaaaaaaa4', 'free'), await taken('aaaaaaaaaaa5', 'edits'), await taken('aaaaaaaaaaa6', 'read')], ['ask', 'ask', 'read']);
});

test('read in without a project, a chat works in a folder of its own, as one that was begun there', async () => {
  const loose = path.join(root, 'loose');
  house.store.projects.add({ id: looseProject, name: 'No project', path: loose, missing: false });
  await takeIn(file, 'aaaaaaaaaaa3', looseProject);
  const { folder } = house.store.chats.get('aaaaaaaaaaa3')!;
  assert.equal(folder, path.join(loose, 'aaaaaaaaaaa3'));
  assert.ok(existsSync(folder));
});

test('what is no such file, has two rows of one id, or a strange id for the chat, is refused and leaves nothing', async () => {
  for (const [body, chat, project, status] of [
    [{ ...file, version: 2 }, 'aaaaaaaaaaa2', 'p', 400], [{ ...file, items: [file.items[0], file.items[0]] }, 'aaaaaaaaaaa2', 'p', 400], [file, '../x', 'p', 400], [file, 'aaaaaaaaaaa2', 'none', 404],
  ] as const) {
    assert.equal((await takeIn(body, encodeURIComponent(chat), project)).status, status);
  }
  assert.equal(house.store.chats.get('aaaaaaaaaaa2'), null);
});
