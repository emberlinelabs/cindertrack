import { act as inReact, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { ChatLine } from '../../../protocol/wire.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake } from '../../live/tests/help.ts';
import { useChat } from '../../live/use-store.ts';
import { lastNote } from '../../list/way-back.ts';
import { draftOf, forgetDrafts, putAhead, putBehind, useCoreDraft, useDraft, writeDraft } from '../draft.ts';

const file = { name: 'a.png', mime: 'image/png', path: '/f/c/a.png', bytes: 1 };
const socket = () => FakeSocket.last;
const type = (text: string, name = 'c') => inReact(() => writeDraft(name, (now) => ({ ...now, text })));
const pause = () => inReact(() => vi.advanceTimersByTimeAsync(400));
const lists = (...chats: ChatLine[]) => inReact(() => void socket().says({ type: 'lists', whole: false, projects: [], chats, goals: [], gone: [] }));
const told = () => socket().of('do').map(({ action }) => action).filter((action) => action.type === 'draft').map(({ text }) => text);
const answers = async () => {
  const { id } = socket().of('do').at(-1)!;
  await inReact(async () => void socket().says({ type: 'did', id }));
};
const page = () =>
  renderHook(() => {
    useCoreDraft(useChat('c'));
    return useDraft('c');
  });

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  forgetDrafts();
  FakeSocket.all = [];
  openLive({ open: openFake });
  socket().greets([chatLine('c'), chatLine('d')]);
});
afterEach(() => {
  cleanup();
  closeLive();
  vi.useRealTimers();
});

test('the core gets it after a pause in the typing, once', async () => {
  page();
  type('H');
  type('Hi');
  expect(told()).toEqual([]);
  await pause();
  expect(told()).toEqual(['Hi']);
});

test('it outlives a reload before the core has it', async () => {
  page();
  type('not told yet');
  forgetDrafts();
  // The page opens anew, and tells the core what it had not heard.
  expect(page().result.current.text).toBe('not told yet');
  expect(told()).toEqual(['not told yet']);
  await answers();
  expect(localStorage.length).toBe(0);
});

test('that the words become a goal, or go on with one, outlives a reload as they do', async () => {
  for (const as of [{ goal: true }, { again: { goalId: 'g', round: 1 } }] as const) {
    page();
    inReact(() => writeDraft('c', () => ({ text: 'Mend', files: [], ...as })));
    await pause();
    await answers();
    lists(chatLine('c', { draft: { text: 'Mend', files: [], at: 5 } }));
    cleanup();
    forgetDrafts();
    expect(draftOf('c')).toMatchObject({ text: 'Mend', ...as });
    page();
    expect(draftOf('c')).toMatchObject({ text: 'Mend', ...as });
    // Sent from the phone.
    lists(chatLine('c', { draft: null }));
    expect([draftOf('c').text, draftOf('c').goal, draftOf('c').again]).toEqual(['', undefined, undefined]);
    cleanup();
    forgetDrafts();
    expect(draftOf('c').text).toBe('');
  }
});

test('what the words answer stays while they begin with "/" for a moment, and the core has heard of that', async () => {
  const { result } = page();
  const reply = { itemId: 'w1', who: 'agent' as const, begins: 'All tests pass' };
  inReact(() => writeDraft('c', (now) => ({ ...now, reply, text: '/' })));
  await pause();
  const { text } = socket().of('do').map(({ action }) => action).findLast((action) => action.type === 'draft')!;
  await answers();
  lists(chatLine('c', { draft: { text, files: [], at: 1, by: null } as unknown as NonNullable<ChatLine['draft']> }));
  expect(result.current.reply).toEqual(reply);
  type('Good');
  await pause();
  expect(told().at(-1)).toContain('[Replying to your message');
});

test('each chat has its own, and one that has not begun stays in this browser', async () => {
  type('for c');
  type('for d', 'd');
  type('for a new one', 'new:p');
  await pause();
  expect(told()).toEqual(['for c', 'for d']);
  forgetDrafts();
  expect(['c', 'd', 'new:p'].map((name) => draftOf(name).text)).toEqual(['for c', 'for d', 'for a new one']);
  type('', 'new:p');
  expect(localStorage.getItem('cindertrack.draft.new:p')).toBeNull();
});

test('what was written on the phone comes here, but never over what is being typed', async () => {
  const { result } = page();
  lists(chatLine('c', { draft: { text: 'from the phone', files: [file], at: 5 } }));
  expect(result.current).toMatchObject({ text: 'from the phone', files: [file] });
  type('mine');
  lists(chatLine('c', { draft: { text: 'the phone again', files: [], at: 6 } }));
  expect(result.current.text).toBe('mine');
  await pause();
  await answers();
  // The list still tells the older one for a moment, also to a box that is opened just then.
  expect(result.current.text).toBe('mine');
  expect(page().result.current.text).toBe('mine');
  lists(chatLine('c', { draft: { text: 'the phone last', files: [], at: 8 } }));
  expect(result.current.text).toBe('the phone last');
});

test('without a line it waits, and is told once when the line is back', async () => {
  page();
  inReact(() => socket().close());
  type('one');
  await pause();
  type('one two');
  await pause();
  await inReact(() => vi.advanceTimersByTimeAsync(8000));
  await inReact(async () => void socket().greets([chatLine('c')]));
  expect(told()).toEqual(['one two']);
});

test('it says what it was written over, by which page and how long ago; one that another device was ahead of gives way to the newer', async () => {
  const { result } = page();
  lists(chatLine('c', { draft: { text: 'of both', files: [], at: 5 } }));
  inReact(() => socket().close());
  type('typed on the train');
  await inReact(() => vi.advanceTimersByTimeAsync(8000));
  await inReact(async () => void socket().greets([chatLine('c', { draft: { text: 'from the phone', files: [file], at: 9 } })]));
  const { id, action } = socket().of('do').at(-1)!;
  expect(action).toMatchObject({ type: 'draft', text: 'typed on the train', over: 5, by: expect.any(String) });
  expect((action as { age: number }).age).toBeGreaterThanOrEqual(8000);
  await inReact(async () => void socket().says({ type: 'did', id, error: { code: 'older-draft', text: 'It was put aside.' } }));
  expect(result.current).toMatchObject({ text: 'from the phone', files: [file] });
  expect(lastNote()?.text).toBe('It was put aside.');
  expect(localStorage.length).toBe(0);
});

test('what is added where no box is open goes behind the words the core keeps', async () => {
  lists(chatLine('c', { draft: { text: 'kept', files: [file], at: 5 } }));
  inReact(() => putBehind('c', 'a remark'));
  expect(draftOf('c')).toMatchObject({ text: 'kept\n\na remark', files: [file] });
  await pause();
  await answers();
  lists(chatLine('c', { draft: { text: 'the phone last', files: [], at: 8 } }));
  inReact(() => putBehind('c', 'another'));
  expect(draftOf('c').text).toBe('the phone last\n\nanother');
});

test('of a new goal and one to go on with there is one, that of the message that comes back', () => {
  writeDraft('c', () => ({ text: 'new', files: [], goal: true }));
  putAhead('c', { text: 'back', files: [], again: { goalId: 'g', round: 1 } });
  expect(draftOf('c')).toMatchObject({ text: 'back\n\nnew', again: { goalId: 'g', round: 1 } });
  expect(draftOf('c').goal).toBeUndefined();
  putAhead('c', { text: 'first', files: [] });
  expect(draftOf('c').again).toEqual({ goalId: 'g', round: 1 });
});

test('a message that comes back stands before what was typed since', () => {
  type('later');
  inReact(() => putAhead('c', { text: 'earlier', files: [file] }));
  expect(draftOf('c')).toMatchObject({ text: 'earlier\n\nlater', files: [file] });
});
