import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import type { Chat } from '../../store/chats.ts';
import { openStore } from '../../store/open.ts';
import { createCredits, type CreditsPorts } from '../credits.ts';
import { keysOfCredits } from '../keys.ts';
import { wallOn } from '../wall.ts';

const key = 'sk-ant-api03-of-nobody-wxyz';
const day = 24 * 3_600_000;

test('a wrong day that is put right gives nothing back of the bound: only what was paid before the day they ended is forgotten', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'credits-day-'));
  const store = openStore('');
  t.after(() => (store.close(), fs.rmSync(home, { recursive: true, force: true })));
  let at = Date.now();
  const offer = { answer: 32_000, grows: 80_000, check: async () => {}, pages: { keys: '', bill: '', about: '' } };
  const credits = createCredits({
    store, home, now: () => at, environment: () => ({}), language: () => 'en', news() {}, adapterOf: async () => ({ credits: offer }),
    chats: () => ({ queue: {}, say() {}, care() {} }),
  } as unknown as CreditsPorts);
  const set = async (part: object) => (await credits.change({ agent: 'claude', ...part }))!;
  const dayAt = (days: number) => new Date(at + days * day).toLocaleDateString('sv');
  await credits.putKey('claude', key);
  await set({ bound: 50, endsOn: dayAt(3) });

  const wall = wallOn({ store, now: () => at });
  wall.take({ id: 'a', adapter: 'claude', model: 'claude-sonnet-5-6', options: { model: null }, context: { used: 20_000, size: 1e6 } } as unknown as Chat, offer, { keyMark: keysOfCredits(home).markOf(key), since: 0, most: 50 });
  wall.asked(store.credits.of('a')!);
  wall.count(store.credits.of('a')!, { type: 'used', input: 0, cacheRead: 0, cacheWritten: 0, output: 0, cost: 4 }, offer);
  wall.end(store.credits.of('a')!, true);
  assert.equal((await set({})).spent, 4);

  at += 60_000;
  // The field of a browser tells each digit of a year: 0002, 0020, 0202.
  assert.equal((await set({ endsOn: '0002-12-31' })).isOver, true);
  assert.equal((await set({ endsOn: dayAt(3) })).spent, 4);

  at += 5 * day;
  assert.equal((await set({})).isOver, true);
  assert.equal((await set({ endsOn: dayAt(30) })).spent, 0, 'those credits are gone, these are others');
});
