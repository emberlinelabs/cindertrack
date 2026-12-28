import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake } from '../../live/tests/help.ts';
import { deskOf } from '../desk.ts';
import { Files } from '../page.tsx';

const asked: string[] = [];
beforeEach(() => {
  asked.length = 0;
  vi.stubGlobal('fetch', async (address: string) => {
    const { pathname, searchParams } = new URL(address, 'http://core');
    const path = searchParams.get('path') ?? '';
    const what = pathname.split('/files/')[1];
    if (what === 'point') {
      asked.push(searchParams.get('text')!);
      return Response.json({ path: searchParams.get('text'), kind: 'file', line: null, column: null });
    }
    if (what === 'open') return Response.json({ kind: 'text', path, text: path, encoding: 'utf-8', version: { time: 1, size: 1, hash: path }, mayWrite: true, part: null });
    if (what === 'folder') return Response.json({ count: 0, entries: [] });
    return Response.json({ error: { code: 'not-found', text: 'not here' } }, { status: 404 });
  });
  FakeSocket.all = [];
  openLive({ open: openFake });
  act(() => {
    FakeSocket.last.opens();
    FakeSocket.last.says({ type: 'lists', whole: true, projects: [{ id: 'p', name: 'shop', path: '/shop', missing: false }], chats: [chatLine('c', { projectId: 'p', folder: '/shop' })], goals: [], gone: [] });
  });
});
afterEach(() => {
  cleanup();
  closeLive();
  vi.unstubAllGlobals();
});

test('a page that is built anew beside the talk stays at the file one chose last, not at the one that led there', async () => {
  const desk = deskOf({ projectId: 'p', chatId: 'c' }, '/shop', { look: () => [] });
  history.replaceState(null, '', '/chat/c/files?path=a.ts');
  const { unmount } = render(<Files chatId="c" path="a.ts" />);
  await waitFor(() => expect(desk.now().shown).toBe('a.ts'));
  act(() => desk.openFile('b.ts', { keep: true }));
  unmount();
  history.replaceState(null, '', '/chat/c');
  const again = render(<Files chatId="c" path="a.ts" />);
  await waitFor(() => expect(desk.editorOf('b.ts')?.dom.isConnected).toBe(true));
  expect([desk.now().shown, asked]).toEqual(['b.ts', ['a.ts']]);
  // A link leads to its file whatever stood there.
  again.unmount();
  history.replaceState(null, '', '/chat/c/files?path=a.ts');
  render(<Files chatId="c" path="a.ts" />);
  await waitFor(() => expect(desk.now().shown).toBe('a.ts'));
});
