import { act as inReact, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { closeLive, openLive } from '../../live/here.ts';
import { OnScreen } from '../../live/on-screen.ts';
import { chatLine, FakeSocket, openFake } from '../../live/tests/help.ts';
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

test('the changes of a chat that is not open are not looked at each time its agent begins or ends a turn', async () => {
  const asked = vi.fn(async () => Response.json({ state: 'none' }));
  vi.stubGlobal('fetch', asked);
  const wrapper = ({ children }: { children: ReactNode }) => <OnScreen value={false}>{children}</OnScreen>;
  const lists = (state: 'working' | 'resting') => inReact(() => void FakeSocket.last.says({ type: 'lists', whole: false, projects: [], chats: [chatLine('c', { state })], goals: [], gone: [] }));
  lists('resting');
  renderHook(() => useFolderChanges({ projectId: 'p', chatId: 'c' }, {}), { wrapper });
  for (const state of ['working', 'resting', 'working'] as const) lists(state);
  await inReact(async () => {});
  expect(asked.mock.calls.filter(([way]: unknown[]) => String(way).includes('changes'))).toEqual([]);
});
