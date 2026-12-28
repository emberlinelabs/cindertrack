import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { closeLive, openLive } from '../here.ts';
import { useLook } from '../looks.ts';
import { OnScreen } from '../on-screen.ts';
import { FakeSocket, openFake } from './help.ts';

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  FakeSocket.all = [];
  openLive({ open: openFake });
  FakeSocket.last.greets();
});
afterEach(closeLive);

const room = { projectId: 'p', chatId: 'c' };
const said = async () => {
  await Promise.resolve();
  return FakeSocket.last.of('look');
};

test('one list for everything that is looked at, and each hears only of its own', async () => {
  const [tree, file] = [vi.fn(), vi.fn()];
  const one = renderHook(({ paths }) => useLook(room, paths, tree), { initialProps: { paths: ['', 'src'] } });
  const two = renderHook(() => useLook(room, ['src/a.ts', 'src'], file));
  expect(await said()).toEqual([{ type: 'look', ...room, paths: ['', 'src', 'src/a.ts'] }]);
  FakeSocket.last.says({ type: 'files-changed', projectId: 'p', paths: ['', 'src/a.ts'] });
  FakeSocket.last.says({ type: 'files-changed', projectId: 'other', paths: ['src'] });
  expect([tree.mock.calls, file.mock.calls]).toEqual([[[['']]], [[['src/a.ts']]]]);

  one.rerender({ paths: ['', 'src'] });
  expect(await said()).toHaveLength(1);
  one.rerender({ paths: [''] });
  // Never a list in between without what is still looked at.
  expect((await said()).map(({ paths }) => paths)).toEqual([['', 'src', 'src/a.ts'], ['src/a.ts', 'src', '']]);
  two.unmount();
  one.unmount();
  expect((await said()).at(-1)!.paths).toEqual([]);
});

test('after a line that was lost it is said again, and all of it counts as changed', async () => {
  const changed = vi.fn();
  renderHook(() => useLook(room, ['a'], changed));
  await said();
  expect(changed).not.toHaveBeenCalled();
  FakeSocket.last.close();
  window.dispatchEvent(new Event('online'));
  FakeSocket.last.greets();
  expect((await said()).at(-1)!.paths).toEqual(['a']);
  expect(changed.mock.calls).toEqual([[['a']]]);
});

test('a panel that is not on the screen looks at nothing, so that the open one is told; back again it reads what it missed', async () => {
  const [kept, open] = [vi.fn(), vi.fn()];
  let isOnScreen = true;
  const wrapper = ({ children }: { children: ReactNode }) => <OnScreen value={isOnScreen}>{children}</OnScreen>;
  const one = renderHook(() => useLook(room, ['a'], kept), { wrapper });
  isOnScreen = false;
  one.rerender();
  const two = renderHook(() => useLook({ projectId: 'p', chatId: 'd' }, ['b'], open));
  expect((await said()).at(-1)).toMatchObject({ chatId: 'd', paths: ['b'] });
  FakeSocket.last.says({ type: 'files-changed', projectId: 'p', paths: ['a', 'b'] });
  expect([kept.mock.calls, open.mock.calls]).toEqual([[], [[['b']]]]);
  two.unmount();
  isOnScreen = true;
  one.rerender();
  expect((await said()).at(-1)).toMatchObject({ chatId: 'c', paths: ['a'] });
  expect(kept.mock.calls).toEqual([[['a']]]);
});
