import { act as inReact, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { askAhead, putAnswer, useAnswer } from '../answers.ts';
import { closeLive, openLive } from '../here.ts';
import { FakeSocket, openFake } from './help.ts';

const shape = z.object({ n: z.number() });
let answers: (() => Response)[];
const said = (n: number) => () => Response.json({ n });
const refused = () => Response.json({ error: { code: 'x', text: 'Not now' } }, { status: 409 });
beforeEach(() => {
  answers = [said(1), said(2), said(3)];
  // Beside a new line the page asks which core is there.
  vi.stubGlobal('fetch', vi.fn(async (where: string) => (where === '/api/door' ? Response.json({ door: '', now: 0 }) : answers.shift()!())));
  openLive({ open: openFake });
  FakeSocket.last.greets();
});
afterEach(() => {
  closeLive();
  vi.unstubAllGlobals();
});

test('asked once for all who show it, and again when the core says it has changed', async () => {
  const seen: (number | undefined)[] = [];
  const Shows = () => {
    seen.push(useAnswer(shape, '/api/settings?project=p').value?.n);
    return null;
  };
  render(<><Shows /><Shows /></>);
  await waitFor(() => expect(seen.at(-1)).toBe(1));
  expect(fetch).toHaveBeenCalledTimes(1);
  inReact(() => void FakeSocket.last.says({ type: 'changed', topics: ['agents'] }));
  expect(fetch).toHaveBeenCalledTimes(1);
  inReact(() => void FakeSocket.last.says({ type: 'changed', topics: ['settings'] }));
  await waitFor(() => expect(seen.at(-1)).toBe(2));
  inReact(() => FakeSocket.last.close());
  inReact(() => void window.dispatchEvent(new Event('online')));
  inReact(() => void FakeSocket.last.greets());
  await waitFor(() => expect(seen.at(-1)).toBe(3));
});

test('what was asked for ahead is not asked again by who shows it', async () => {
  askAhead(shape, '/api/settings');
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  const { result } = renderHook(() => useAnswer(shape, '/api/settings'));
  await waitFor(() => expect(result.current.value?.n).toBe(1));
  askAhead(shape, '/api/settings');
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('a failure keeps what was there, says why, and can be tried again', async () => {
  answers = [said(1), refused, said(3)];
  const { result } = renderHook(() => useAnswer(shape, '/api/agents'));
  await waitFor(() => expect(result.current.value?.n).toBe(1));
  inReact(() => result.current.again());
  await waitFor(() => expect(result.current.error?.message).toBe('Not now'));
  expect(result.current.value?.n).toBe(1);
  inReact(() => result.current.again());
  await waitFor(() => expect(result.current).toMatchObject({ value: { n: 3 }, error: null }));
});

test('an answer that was asked for before something was changed does not undo it', async () => {
  let give!: (answer: Response) => void;
  vi.stubGlobal('fetch', () => new Promise((resolve) => (give = resolve)));
  const { result } = renderHook(() => useAnswer(shape, '/api/settings'));
  inReact(() => putAnswer('/api/settings', { n: 9 }));
  await inReact(async () => give(Response.json({ n: 1 })));
  expect(result.current.value?.n).toBe(9);
});
