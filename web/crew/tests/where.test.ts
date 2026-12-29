import { expect, test } from 'vitest';
import { actIn, inTheMiddle, ownBeside, placeOfChat } from '../where.ts';

test('a subagent opens beside the chat it works for, with a chat of its own or without; any other chat in the middle', () => {
  expect(placeOfChat({ id: 'fox', parentChatId: 'c1' })).toEqual({ view: 'agent', chatId: 'c1', path: 'fox' });
  expect(placeOfChat({ id: 'fox', parentChatId: 'c1' }, 'i9')).toEqual({ view: 'agent', chatId: 'c1', path: 'fox', itemId: 'i9' });
  expect([placeOfChat({ id: 'c1', parentChatId: null }), placeOfChat({ id: 'c1', parentChatId: null }, 'i9')]).toEqual([{ view: 'chat', chatId: 'c1' }, { view: 'chat', chatId: 'c1', itemId: 'i9' }]);
  const own = ownBeside('c1', 'toolu_7', 'i9');
  expect(own).toEqual({ view: 'agent', chatId: 'c1', path: 'act:toolu_7', itemId: 'i9' });
  expect([actIn('act:toolu_7'), actIn('fox'), actIn(undefined)]).toEqual(['toolu_7', null, null]);
});

test('from the panel each has its way to the middle, to the same row', () => {
  expect(inTheMiddle({ chatId: 'c1', path: 'fox', itemId: 'i9' })).toEqual({ view: 'chat', chatId: 'fox', itemId: 'i9' });
  expect(inTheMiddle({ chatId: 'c1', path: 'act:7' })).toEqual({ view: 'helper', chatId: 'c1', helperId: '7' });
  // Nobody is named: then it is the chat itself.
  expect(inTheMiddle({ chatId: 'c1' })).toEqual({ view: 'chat', chatId: 'c1' });
});
