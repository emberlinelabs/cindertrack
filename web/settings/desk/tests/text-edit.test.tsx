import { act as inReact, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EditorView } from '@codemirror/view';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { closeLive, openLive } from '../../../live/here.ts';
import { openFake } from '../../../live/tests/help.ts';
import { TextEdit } from '../text-edit.tsx';

/** A file on a disk that somebody else may write to. */
function disk(text: string | null) {
  const now = { text, version: text === null ? null : 'v0', count: 0 };
  const put = (next: string) => Object.assign(now, { text: next, version: `v${++now.count}` });
  vi.stubGlobal('fetch', vi.fn(async (where: string, { method = 'GET', body }: { method?: string; body?: string } = {}) => {
    if (where === '/api/house') return Response.json({ error: { code: 'x', text: '' } }, { status: 404 });
    if (method === 'GET') return now.text === null ? Response.json({ error: { code: 'not-found', text: 'There is no such file.' } }, { status: 404 }) : Response.json({ path: '/a.md', side: 'person', agents: [], link: null, text: now.text, version: now.version });
    const sent = JSON.parse(body!);
    if (sent.version !== now.version) return Response.json({ error: { code: 'changed', text: 'Somebody else.' } }, { status: 409 });
    put(sent.text);
    return Response.json({ version: now.version });
  }));
  return { now, put };
}
const editor = async () => {
  const dom = await waitFor(() => {
    const found = document.querySelector<HTMLElement>('.cm-editor');
    if (!found) throw new Error('no editor yet');
    return found;
  });
  return EditorView.findFromDOM(dom)!;
};
const type = async (text: string) => {
  const view = await editor();
  inReact(() => view.dispatch({ changes: { from: 0, insert: text }, userEvent: 'input.type' }));
};
const shown = async () => (await editor()).state.doc.toString();
const press = async (name: string) => userEvent.click(await screen.findByRole('button', { name }));

beforeEach(() => {
  openLive({ open: openFake });
});
afterEach(() => {
  closeLive();
  vi.unstubAllGlobals();
});

test('nothing is written before the person says so, and what was not saved is there when one comes back', async () => {
  const { now } = disk('old');
  render(<TextEdit path="/a.md" />);
  await type('mine ');
  expect(await screen.findByText('Not saved')).toBeTruthy();
  expect(now.text).toBe('old');
  cleanup();
  render(<TextEdit path="/a.md" />);
  await waitFor(async () => expect(await shown()).toBe('mine old'));
  await press('Save');
  expect(await screen.findByText('Saved')).toBeTruthy();
  expect(now.text).toBe('mine old');
});

test('somebody else has written: both are shown, and whichever is chosen the other is not lost', async () => {
  const { now, put } = disk('old');
  render(<TextEdit path="/b.md" />);
  await type('mine ');
  put('theirs');
  await press('Save');
  expect(await screen.findByRole('region', { name: 'This file was just changed elsewhere' })).toBeTruthy();
  expect(now.text).toBe('theirs');
  await press('Take the one on the computer');
  expect(await shown()).toBe('theirs');
  await press('Back to mine');
  expect(await shown()).toBe('mine old');
  await press('Save');
  await waitFor(() => expect(now.text).toBe('mine old'));

  await type('again ');
  put('theirs again');
  await press('Save');
  await press('Save mine');
  await waitFor(() => expect(now.text).toBe('again mine old'));
});

test('without words of one\'s own the new text just stands there; a file that is not there begins empty', async () => {
  const { put } = disk('old');
  render(<TextEdit path="/c.md" />);
  expect(await shown()).toBe('old');
  put('new');
  inReact(() => void dispatchEvent(new Event('focus')));
  await waitFor(async () => expect(await shown()).toBe('new'));
  cleanup();

  const { now } = disk(null);
  render(<TextEdit path="/d.md" mayBeNew />);
  await type('first');
  await press('Save');
  await waitFor(() => expect(now.text).toBe('first'));
});

test('what is typed while the file is looked at again is not written over', async () => {
  const { put } = disk('old');
  render(<TextEdit path="/typing.md" />);
  await editor();
  const real = fetch;
  const gate = Promise.withResolvers<void>();
  vi.stubGlobal('fetch', async (where: string, how: RequestInit = {}) => {
    await gate.promise;
    return real(where, how);
  });
  put('theirs');
  inReact(() => void dispatchEvent(new Event('focus')));
  await type('mine ');
  await inReact(async () => gate.resolve());
  expect(await screen.findByRole('region', { name: 'This file was just changed elsewhere' })).toBeTruthy();
  expect(await shown()).toBe('mine old');
});

test('what was saved while one left is saved, and nobody else has changed it', async () => {
  disk('old');
  const real = fetch;
  const gate = Promise.withResolvers<void>();
  vi.stubGlobal('fetch', async (where: string, how: RequestInit = {}) => {
    const said = await real(where, how);
    if (how.method === 'POST') await gate.promise;
    return said;
  });
  render(<TextEdit path="/left.md" />);
  await type('mine ');
  await press('Save');
  cleanup();
  gate.resolve();
  render(<TextEdit path="/left.md" />);
  expect(await shown()).toBe('mine old');
  expect(screen.queryByText('Not saved')).toBe(null);
  expect(document.querySelector('.both')).toBe(null);
});

test('going straight from one file to another leaves the unsaved words with the first', async () => {
  disk('old');
  const { rerender } = render(<TextEdit path="/one.md" />);
  await type('mine ');
  rerender(<TextEdit path="/two.md" />);
  await waitFor(async () => expect(await shown()).toBe('old'));
  expect(screen.queryByText('Not saved')).toBe(null);
  rerender(<TextEdit path="/one.md" />);
  await waitFor(async () => expect(await shown()).toBe('mine old'));
});

test('saved twice in a row, the second waits for the first and nobody else is blamed for it', async () => {
  const { now } = disk('old');
  const real = fetch;
  const gate = Promise.withResolvers<void>();
  vi.stubGlobal('fetch', async (where: string, how: RequestInit = {}) => {
    if (how.method === 'POST') await gate.promise;
    return real(where, how);
  });
  render(<TextEdit path="/twice.md" />);
  await type('mine ');
  await userEvent.keyboard('{Control>}s{/Control}');
  await type('and more ');
  await userEvent.keyboard('{Control>}s{/Control}');
  gate.resolve();
  await waitFor(() => expect(now.text).toBe('and more mine old'));
  expect(await screen.findByText('Saved')).toBeTruthy();
  expect(document.querySelector('.both')).toBe(null);
});

test('what reached the disk while one was back already is not somebody else’s', async () => {
  const { put } = disk('old');
  render(<TextEdit path="/back.md" />);
  await type('mine ');
  put('mine old');
  inReact(() => void dispatchEvent(new Event('focus')));
  await waitFor(() => expect(screen.queryByText('Not saved')).toBe(null));
  expect(document.querySelector('.both')).toBe(null);
});
