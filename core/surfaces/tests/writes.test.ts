import assert from 'node:assert/strict';
import { test } from 'node:test';

import { writesOf } from '../writes.ts';

test('what one chat writes at a time is bounded together, and room is free again when one is over', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const shown: string[] = [];
  const ended: string[] = [];
  const writes = writesOf({ show: ({ itemId }, text) => (shown.push(`${itemId} ${text}`), itemId), end: (id) => void ended.push(id), pauseOf: () => 10, mostLetters: 10 });
  const piece = (itemId: string, at: number, add: string, chatId = 'a') => writes.heard(chatId, { type: 'writing', itemId, tool: 'surface_put', at, add });
  piece('one', 0, '123456');
  piece('two', 0, '1234');
  t.mock.timers.tick(10);
  piece('two', 4, '5');
  piece('far', 0, '12345678', 'b');
  t.mock.timers.tick(10);
  assert.deepEqual([shown, ended], [['one 123456', 'two 1234', 'far 12345678'], ['two']]);
  writes.heard('a', { type: 'act', itemId: 'one', act: { kind: 'other', name: 'surface_put', input: {} }, state: 'refused' });
  piece('three', 0, '1234567890');
  t.mock.timers.tick(10);
  assert.deepEqual([shown.at(-1), ended], ['three 1234567890', ['two', 'one']]);
  writes.heard('a', { type: 'turn-over', turnId: 't', how: 'lost' });
  assert.deepEqual(ended, ['two', 'one', 'three']);
  writes.close();
});
