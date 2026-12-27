import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import type { AgentEvent } from '../../../protocol/events.ts';
import { FoundInChatSchema } from '../../../protocol/talk.ts';
import { openHouse, says, type House } from '../../tests/house.ts';

let house: House;
let token: string;
before(async () => {
  house = await openHouse();
  ({ token } = await house.pair());
});
after(() => house.close());

const ask = (chatId: string, words: string) => house.ask(`/api/chats/${chatId}/find?words=${encodeURIComponent(words)}`, { token });
const find = async (chatId: string, words: string) => FoundInChatSchema.parse((await ask(chatId, words)).body);
const over = (turnId: string, ...events: AgentEvent[]): AgentEvent[] => [{ type: 'turn-began', turnId }, ...events, { type: 'turn-over', turnId, how: 'done' }];

test('every kind of row is found, oldest first, with how often, without the marks of Vietnamese, and as it is read', async () => {
  house.addChat('all');
  house.tell('all', ...over('t',
    { type: 'words', itemId: 'asked', who: 'person', full: 'Sửa đường dẫn' }, { type: 'thought', itemId: 'thought', full: 'đường dẫn nào?' },
    { type: 'act', itemId: 'ran', act: { kind: 'run', command: 'grep "duong dan" -r .' }, state: 'ok', output: { text: 'a.ts: đường  dẫn\nb.ts: ĐƯỜNG DẪN' } },
    { type: 'act', itemId: 'read', act: { kind: 'read', path: 'src/other.ts' }, state: 'ok' }, says('answer', 'Đã sửa **đường** dẫn, xem [đường dẫn](https://duong-dan.example).')));
  for (const words of ['đường dẫn', 'duong dan', ' DUONG   dan ', 'đường dẫn'.normalize('NFD')]) {
    const { hits, more } = await find('all', words);
    assert.deepEqual(hits.map(({ itemId, kind, count }) => [itemId, kind, count]), [['asked', 'words', 1], ['thought', 'thought', 1], ['ran', 'act', 3], ['answer', 'words', 2]], words);
    assert.equal(more, false);
  }
  assert.deepEqual((await find('all', 'other.ts')).hits.map(({ itemId }) => itemId), ['read']);
  assert.deepEqual((await find('all', '.*')).hits, [], 'signs are signs');
  assert.deepEqual((await find('all', '  ')).hits, []);
});

test('a long chat is read to its beginning, and what was taken back is not found', async () => {
  house.addChat('long');
  for (let n = 0; n < 450; n++) house.tell('long', ...over(`l${n}`, says(`w${n}`, n % 100 === 0 ? 'a walrus' : 'nothing')));
  assert.deepEqual((await find('long', 'walrus')).hits.map(({ itemId }) => itemId), ['w0', 'w100', 'w200', 'w300', 'w400']);
  house.store.rewind('long', 'w200');
  assert.deepEqual((await find('long', 'walrus')).hits.map(({ itemId }) => itemId), ['w0', 'w100']);
  assert.equal((await ask('none', 'walrus')).status, 404);
});
