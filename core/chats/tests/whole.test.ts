import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

import { WholePieceSchema } from '../../../protocol/talk.ts';
import { openHouse, type House } from '../../tests/house.ts';
import { filesIn } from '../files.ts';
import { wholeRoutes } from '../whole.ts';

const root = mkdtempSync(path.join(tmpdir(), 'whole-'));
const chat = 'aaaaaaaaaaa1';
const file = path.join(root, chat, 'whole', `${'a'.repeat(32)}.txt`);
const text = `${'café menu\n'.repeat(60_000)}${'€'.repeat(200_000)}`;
let house: House;
let token: string;
before(async () => {
  house = await openHouse({ more: (store) => ({ routes: wholeRoutes({ store, files: filesIn(root) }) }) });
  ({ token } = await house.pair());
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  writeFileSync(path.join(root, 'secret.txt'), 'secret');
  house.addChat(chat);
  const act = (itemId: string, where: string) => ({ type: 'act', itemId, act: { kind: 'run', command: 'x' }, state: 'ok', output: { text: 'a\n…\nb', cut: 9, whole: { path: where, bytes: 1, lines: 1 } } }) as const;
  house.tell(chat, { type: 'turn-began', turnId: 't' }, act('good', file), act('gone', file.replace('aaaa.txt', 'bbbb.txt')), act('out', path.join(root, chat, 'whole', '..', '..', 'secret.txt')), act('other', '/etc/hosts'), { type: 'turn-over', turnId: 't', how: 'done' });
});
after(() => {
  house.close();
  rmSync(root, { recursive: true });
});
const ask = (item: string, from = 0) => house.ask(`/api/chats/${chat}/whole/${item}?from=${from}`, { token });

test('an output is read in pieces that end with a line or at least with a letter, and together are all of it', async () => {
  let read = '';
  let pieces = 0;
  for (let from: number | null = 0; from !== null; pieces++) {
    const piece = WholePieceSchema.parse((await ask('good', from)).body);
    assert.ok(!piece.text.includes('\ufffd'));
    read += piece.text;
    from = piece.next;
  }
  assert.ok(pieces > 3);
  assert.equal(read, text);
});

test('only outputs of ours are read, and one that is gone says so', async () => {
  for (const item of ['gone', 'out', 'other', 'nothing']) assert.equal((await ask(item)).status, 404, item);
});
