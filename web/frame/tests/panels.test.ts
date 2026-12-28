import { expect, test } from 'vitest';
import { withNow } from '../panel-area.tsx';

const now = (chatId: string, path?: string) => ({ chatId, tab: 'terminal', place: { view: 'terminal', chatId, ...(path && { path }) } }) as const;
const names = (kept: ReturnType<typeof withNow>) => kept.map(({ chatId }) => chatId).join(' ');

test('the panels of the last chats stay, each in its place; the one looked at longest ago goes first', () => {
  let kept = withNow([], 'a', now('a'), 3);
  for (const id of ['b', 'c', 'a']) kept = withNow(kept, id, now(id), 3);
  expect(names(kept)).toBe('a b c');
  expect(names(withNow(kept, 'd', now('d'), 3))).toBe('a c d');
  // Beside no chat, as in the settings, nothing goes.
  expect(withNow(kept, null, null, 3)).toBe(kept);
  // Where nothing is different it is the same list, so that nothing is drawn.
  expect(withNow(kept, 'a', now('a'), 3)).toBe(kept);
  expect(withNow(kept, 'a', now('a', 'chat'), 3).map(({ place }) => 'path' in place)).toEqual([true, false, false]);
});

test('a panel that was shut stays as it was, for when it is opened again; that of a chat that is not there yet goes once one is elsewhere', () => {
  const kept = withNow(withNow([], 'new:p', now('new:p'), 3), 'a', now('a'), 3);
  expect(names(kept)).toBe('a');
  expect(withNow(kept, 'a', null, 3)).toBe(kept);
});
