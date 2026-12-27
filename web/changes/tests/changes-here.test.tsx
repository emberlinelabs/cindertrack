import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { closeLive, openLive } from '../../live/here.ts';
import { FakeSocket, openFake } from '../../live/tests/help.ts';
import { useFolderChanges } from '../changes-here.ts';

beforeEach(() => {
  FakeSocket.all = [];
  openLive({ open: openFake });
  FakeSocket.last.greets();
});
afterEach(() => {
  closeLive();
  vi.unstubAllGlobals();
});

test('the last answers are there at once when one comes back, and older ones are let go', async () => {
  vi.stubGlobal('fetch', async (way: string) => Response.json({ state: 'none', way }));
  const of = { projectId: 'p', chatId: 'c' };
  const { result, rerender } = renderHook(({ base }) => useFolderChanges(of, { base }).changes as { way: string } | null, { initialProps: { base: 'b0' } });
  for (let count = 0; count <= 22; count++) {
    rerender({ base: `b${count}` });
    await waitFor(() => expect(result.current?.way).toContain(`base=b${count}`));
  }
  rerender({ base: 'b10' });
  expect(result.current?.way).toContain('base=b10');
  rerender({ base: 'b0' });
  expect(result.current).toBeNull();
  await waitFor(() => expect(result.current?.way).toContain('base=b0'));
});
