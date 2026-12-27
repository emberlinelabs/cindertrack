import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import type { Item } from '../../../protocol/items.ts';
import { chatLine, row, words } from '../../live/tests/help.ts';
import { useAsked } from '../asked.ts';

afterEach(() => vi.unstubAllGlobals());

test('the question that waits longest is the one to answer, also when it comes behind the last rows', async () => {
  const ask = (seq: number, askId: string) => row(seq, 'ask', { askId, ask: { kind: 'plan', text: askId }, answer: null, state: 'open', by: null });
  const items: Item[] = [words(50, 'x'), ask(51, 'new'), ask(3, 'old')];
  const asked = vi.fn(async (_way: string) => Response.json({ items, epoch: 0, more: true }));
  vi.stubGlobal('fetch', asked);
  const { result } = renderHook(() => useAsked(chatLine('c', { state: 'asking', since: 1 })));
  await waitFor(() => expect(result.current?.askId).toBe('old'));
  // Only without a place to go on from does the core add the older ones.
  expect(asked.mock.calls[0]![0]).not.toContain('before');
});
