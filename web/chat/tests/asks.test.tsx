import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { act as inReact, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Ask } from '../../../protocol/events.ts';
import { closeLive, here, openLive } from '../../live/here.ts';
import { Beside, OnScreen } from '../../live/on-screen.ts';
import { chatLine, FakeSocket, openFake, row, words } from '../../live/tests/help.ts';
import { WhatIsAsked } from '../permission.tsx';
import { useAsks, isRefusal } from '../asks.ts';

beforeEach(() => {
  sessionStorage.clear();
  FakeSocket.all = [];
  openLive({ open: openFake });
  FakeSocket.last.greets([chatLine('c')]);
});
afterEach(closeLive);

const ask: Ask = { kind: 'plan', text: 'So?' };
const tell = (chatId: string, seq: number, reset = false) => inReact(() => void FakeSocket.last.says({
  type: 'rows', chatId, cursor: { epoch: 0, seq }, reset, items: [...(reset ? [row(1, 'ask', { askId: 'q', ask, answer: null, state: 'open', by: null })] : []), words(seq, 'x')],
}));

test('the questions of a chat are the same list as long as none of them changed', () => {
  const { result } = renderHook(() => useAsks('c'));
  tell('c', 2, true);
  const before = result.current;
  expect(before).toHaveLength(1);
  tell('c', 3);
  expect(result.current).toBe(before);
});

test('the questions of a chat in the panel do not make it the one the person is at, and out of sight nobody waits for them', () => {
  let isSeen = true;
  const { rerender } = renderHook(() => useAsks('d'), { wrapper: ({ children }) => <OnScreen value={isSeen}><Beside value>{children}</Beside></OnScreen> });
  expect([FakeSocket.last.of('watch').map(({ chatId }) => chatId), FakeSocket.last.of('visible').some(({ chatId }) => chatId === 'd')]).toEqual([['d'], false]);
  isSeen = false;
  rerender();
  expect(FakeSocket.last.of('unwatch')).toEqual([{ type: 'unwatch', chatId: 'd' }]);
});

test('a chat that was left takes its rows with it', async () => {
  const views: WeakRef<object>[] = [];
  for (let count = 0; count < 30; count++) {
    const { unmount } = renderHook(() => useAsks(`c${count}`));
    tell(`c${count}`, 2, true);
    views.push(new WeakRef(here().store.view(`c${count}`)));
    unmount();
  }
  setFlagsFromString('--expose_gc');
  const collect = runInNewContext('gc') as () => void;
  // What a weak reference was asked for in one task stays until its end.
  await new Promise((done) => setImmediate(done));
  collect();
  expect(views.filter((one) => one.deref()).length).toBeLessThan(15);
});

test('an edit is shown once: its difference, and only the fields that say more', () => {
  const change = (fields: { name: string; value: string }[]): Extract<Ask, { kind: 'permission' }> => ({
    kind: 'permission', choices: [], fields,
    act: { kind: 'change', files: [{ path: '/w/src/a.ts', how: 'edit', diff: '@@ -1,2 +1,2 @@\n one\n-const a = 1\n+const a = 2' }] },
  });
  const { container, rerender } = render(<WhatIsAsked agent="OpenCode" ask={change([{ name: 'path', value: 'src/a.ts' }, { name: 'oldString', value: 'a = 1' }, { name: 'newString', value: 'one\nconst a = 2\n' }])} />);
  expect(container.querySelector('dl')).toBeNull();
  // Another file, another text, and what no difference tells.
  rerender(<WhatIsAsked agent="OpenCode" ask={change([{ name: 'path', value: '/etc/src/a.ts' }, { name: 'newString', value: 'const a = 3' }, { name: 'mode', value: 'a = 2' }])} />);
  expect([...container.querySelectorAll('dt')].map(({ textContent }) => textContent)).toEqual(['path', 'newString', 'mode']);
});

test('a no is told apart from a yes in every kind of question', () => {
  const permission = { kind: 'permission', choices: [{ id: 'y', allows: true, lasts: 'once' }, { id: 'n', allows: false, lasts: 'once' }] } as never;
  const question = { kind: 'question', questions: [{ id: 'q', text: 'Which?', options: [], many: false }] } as never;
  expect([isRefusal(permission, { kind: 'choice', choiceId: 'y' }), isRefusal(permission, { kind: 'choice', choiceId: 'n' })]).toEqual([false, true]);
  expect([true, false].map((agreed) => isRefusal({ kind: 'plan' } as never, { kind: 'plan', agreed }))).toEqual([false, true]);
  expect([true, false].map((sent) => isRefusal({ kind: 'form' } as never, { kind: 'form', sent }))).toEqual([false, true]);
  const replied: Record<string, { options: string[]; text?: string }>[] = [{ q: { options: [], text: 'That one' } }, {}];
  expect(replied.map((replies) => isRefusal(question, { kind: 'replies', replies }))).toEqual([false, true]);
});
