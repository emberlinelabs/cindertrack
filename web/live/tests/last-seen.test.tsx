import { act as inReact, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Item } from '../../../protocol/items.ts';
import { useAnswer } from '../answers.ts';
import { closeLive, here, openLive } from '../here.ts';
import { toKeep, type LastSeen } from '../last-seen.ts';
import { useChatRows, useLineState, useLists } from '../use-store.ts';
import { SettingsSchema } from '../../../protocol/services.ts';
import { settings } from '../../settings/tests/help.ts';
import { chatLine, FakeSocket, openFake, row, words } from './help.ts';

const stand = { run: 'r', rev: 7 };
const kept = (more: Partial<LastSeen> = {}): LastSeen => ({
  of: 'me', by: '1', at: Date.now() - 60_000, stand, answers: {},
  lists: { type: 'lists', whole: true, next: null, projects: [], chats: [chatLine('c', { title: 'Before' })], goals: [], gone: [] },
  chats: [{ chatId: 'c', cursor: { epoch: 0, seq: 9 }, items: [words(8, 'as it was')] }], ...more,
});
function Page() {
  const { chats } = useLists();
  const { rows, isLoaded } = useChatRows('c');
  return <p>{useLineState().is} {chats.map(({ title }) => title).join()} {isLoaded ? rows.map((one) => ('text' in one.body ? one.body.text : one.kind)).join() : 'nothing'}</p>;
}
const text = () => screen.getByText(/./).textContent;

beforeEach(() => {
  FakeSocket.all = [];
  localStorage.clear();
  vi.stubGlobal('fetch', async () => Response.json({ door: '', now: 0 }));
  vi.stubGlobal('requestAnimationFrame', (draw: () => void) => (draw(), 1));
});
afterEach(() => {
  closeLive();
  vi.unstubAllGlobals();
});

test('the page begins with what was told last, asks only for what is new in the lists, and what the core says takes its place', async () => {
  openLive({ open: openFake, before: kept() });
  render(<Page />);
  expect(text()).toBe('new Before as it was');
  inReact(() => void FakeSocket.last.opens());
  expect(FakeSocket.last.of('hello')[0]!.known).toEqual(stand);
  // Its rows lie there without outputs, so all of them are asked for anew.
  expect(FakeSocket.last.of('watch').at(-1)).toEqual({ type: 'watch', chatId: 'c', after: null });
  inReact(() => void FakeSocket.last.says({ type: 'lists', whole: false, stand: { run: 'r', rev: 8 }, projects: [], chats: [chatLine('c', { title: 'After' })], goals: [], gone: [] })
    .says({ type: 'rows', chatId: 'c', cursor: { epoch: 0, seq: 12 }, reset: true, items: [words(12, 'as it is')] }));
  expect(text()).toBe('on After as it is');
  expect(here().store.known()).toEqual({ run: 'r', rev: 8 });
});

test('while news comes in the page is kept once a minute, and at once when it is put away', () => {
  vi.useFakeTimers();
  try {
    const open = vi.fn(() => ({}));
    vi.stubGlobal('indexedDB', { open });
    openLive({ open: openFake });
    FakeSocket.last.greets([chatLine('c')]);
    vi.advanceTimersByTime(59_000);
    expect(open).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(open).toHaveBeenCalledTimes(1);
    const seen = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(open).toHaveBeenCalledTimes(2);
    seen.mockRestore();
  } finally {
    vi.useRealTimers();
  }
});

test('without a line it says since when, and a chat that is gone meanwhile goes', async () => {
  const before = kept();
  openLive({ open: openFake, before });
  render(<Page />);
  inReact(() => FakeSocket.last.close());
  expect(here().store.line()).toEqual({ is: 'away', since: before.at, trying: null });
  expect(text()).toBe('away Before as it was');
  await vi.waitFor(() => expect(FakeSocket.all.length).toBe(2), { timeout: 3000 });
  inReact(() => void FakeSocket.last.greets([]));
  expect(here().store.lists().chats).toEqual([]);
});

test('the first line waits until it is known which core is there', async () => {
  let go = () => {};
  openLive({ open: openFake, before: kept(), ready: new Promise<void>((resolve) => (go = resolve)) });
  expect(FakeSocket.all).toEqual([]);
  go();
  await vi.waitFor(() => expect(FakeSocket.all.length).toBe(1));
});

test('an answer this device kept is shown until the core has answered', async () => {
  let answer = (_: Response) => {};
  vi.stubGlobal('fetch', (where: string) => (where === '/api/settings' ? new Promise<Response>((resolve) => (answer = resolve)) : Promise.resolve(Response.json({ door: '', now: 0 }))));
  const inWords = (language: string) => { const its = settings(); return { ...its, values: { ...its.values, language } }; };
  openLive({ open: openFake, before: kept({ answers: { '/api/settings': inWords('de') } }) });
  const Shown = () => <p>{useAnswer(SettingsSchema, '/api/settings').value?.values.language ?? 'nothing'}</p>;
  render(<Shown />);
  expect(text()).toBe('de');
  await vi.waitFor(() => { answer(Response.json(inWords('tr'))); expect(text()).toBe('tr'); });
});

test('what may hold a secret is not kept: outputs, contents of files, inputs of tools, answers; and never more than there is room for', () => {
  const secret = 'S3CRET';
  const items: Item[] = [
    row(1, 'act', { act: { kind: 'run', command: 'env' }, state: 'ok', endedAt: 1, output: { text: secret } }),
    row(2, 'act', { act: { kind: 'change', files: [{ path: 'a', how: 'edit', diff: `+${secret}` }] }, state: 'ok', endedAt: 1 }),
    row(3, 'act', { act: { kind: 'other', name: 'x', input: { key: secret } }, state: 'ok', endedAt: 1 }),
    row(4, 'ask', { askId: 'a', ask: { kind: 'question', questions: [] }, answer: { kind: 'replies', replies: { q: { options: [], text: secret } } }, state: 'answered', by: 'me' }),
    words(5, 'said'),
  ];
  const { by: _, ...now } = kept({ chats: [{ chatId: 'c', cursor: { epoch: 0, seq: 5 }, items }] });
  const text = JSON.stringify(toKeep(now));
  expect(text).not.toContain(secret);
  expect(text).toContain('said');
  const long = Array.from({ length: 20 }, (_one, at) => ({ chatId: `c${at}`, cursor: { epoch: 0, seq: 1 }, items: Array.from({ length: 100 }, (_two, n) => words(n + 1, 'x'.repeat(30_000))) }));
  const all = toKeep({ ...now, chats: long });
  expect(JSON.stringify(all).length).toBeLessThan(5_000_000);
  expect(all.chats[0]!.items.length).toBe(60);
});

test('a question that a ring brought stands in its chat before the core has answered, and never over newer rows', () => {
  openLive({ open: openFake, before: kept() });
  render(<Page />);
  const ask = row(9, 'ask', { askId: 'a', ask: { kind: 'plan', text: 'x' }, answer: null, state: 'open', by: null });
  inReact(() => here().store.takeAsk('c', ask));
  expect(text()).toBe('new Before as it was,ask');
  inReact(() => void FakeSocket.last.greets([chatLine('c')]).says({ type: 'rows', chatId: 'c', cursor: { epoch: 0, seq: 12 }, reset: true, items: [words(12, 'over')] }));
  inReact(() => here().store.takeAsk('c', ask));
  expect(text()).toMatch(/over$/);
});
