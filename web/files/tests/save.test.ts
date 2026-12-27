import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createSaver, type SaveState } from '../save.ts';

let text: string;
let sent: { text: string; hash: string | null; answer(hash: string): void; refuse(error: unknown): void }[];
let states: SaveState[];
beforeEach(() => {
  vi.useFakeTimers();
  [text, sent, states] = ['one', [], []];
});
afterEach(() => void vi.useRealTimers());

const saver = (byItself = true) =>
  createSaver({
    hash: 'h0',
    read: () => text,
    send: (what, hash) => new Promise((resolve, reject) => sent.push({ text: what, hash, answer: (next) => resolve({ hash: next }), refuse: reject })),
    byItself: () => byItself,
    tell: (state) => states.push(state),
  });
const last = () => states.at(-1);
const changed = { code: 'changed', text: 'was changed', more: {} };

test('it saves 0.8 s after the last key, one after the other, each on top of the one before', async () => {
  const file = saver();
  text = 'two';
  file.typed();
  await vi.advanceTimersByTimeAsync(700);
  file.typed();
  await vi.advanceTimersByTimeAsync(700);
  expect(sent).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(100);
  expect(sent[0]).toMatchObject({ text: 'two', hash: 'h0' });
  text = 'three';
  file.typed();
  await vi.advanceTimersByTimeAsync(5000);
  expect(sent).toHaveLength(1);
  sent[0]!.answer('h1');
  await vi.advanceTimersByTimeAsync(0);
  expect(last()).toEqual({ is: 'saving' });
  expect(sent[1]).toMatchObject({ text: 'three', hash: 'h1' });
  sent[1]!.answer('h2');
  await vi.advanceTimersByTimeAsync(0);
  expect(last()).toEqual({ is: 'saved' });
  expect(sent).toHaveLength(2);
});

test('leaving saves at once and says whether all is safe', async () => {
  const file = saver(false);
  expect(await file.now()).toBe(true);
  expect(sent).toHaveLength(0);
  file.typed();
  await vi.advanceTimersByTimeAsync(5000);
  expect(sent).toHaveLength(0);
  const [one, two] = [file.now(), file.now()];
  sent[0]!.answer('h1');
  expect(await Promise.all([one, two])).toEqual([true, true]);
  expect(sent).toHaveLength(1);
});

test('changed on the disk: saving holds until the person chose', async () => {
  const file = saver();
  file.typed();
  const safe = file.now();
  sent[0]!.refuse({ ...changed, version: { hash: 'theirs' } });
  expect(await safe).toBe(false);
  expect(last()).toEqual({ is: 'changed' });
  file.typed();
  await vi.advanceTimersByTimeAsync(5000);
  expect(await file.now()).toBe(false);
  expect(sent).toHaveLength(1);
  const kept = file.keepMine('theirs');
  expect(sent[1]).toMatchObject({ text: 'one', hash: 'theirs' });
  sent[1]!.answer('h2');
  expect(await kept).toBe(true);
  file.typed();
  void file.now();
  sent[2]!.refuse(changed);
  await vi.advanceTimersByTimeAsync(0);
  file.tookTheirs('h9');
  expect(last()).toEqual({ is: 'saved' });
  file.typed();
  void file.now();
  expect(sent[3]).toMatchObject({ hash: 'h9' });
});

test('a failed save keeps the text and tries again at the next edit', async () => {
  const file = saver();
  file.typed();
  await vi.advanceTimersByTimeAsync(800);
  sent[0]!.refuse(new Error('no line'));
  await vi.advanceTimersByTimeAsync(5000);
  expect(last()).toEqual({ is: 'failed', text: 'no line' });
  expect(sent).toHaveLength(1);
  file.typed();
  await vi.advanceTimersByTimeAsync(800);
  expect(sent[1]).toMatchObject({ hash: 'h0' });
});

test('after the end nothing is sent any more', async () => {
  const file = saver();
  file.typed();
  file.end();
  await vi.advanceTimersByTimeAsync(5000);
  expect(sent).toHaveLength(0);
});
