import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { saidIn } from '../../protocol/said.ts';
import { readerOf } from '../../protocol/words.ts';
import { isKeyOver, whyOf } from '../why.ts';

const wordsOf = (tag: string) => JSON.parse(readFileSync(new URL(`../../protocol/words/${tag}.json`, import.meta.url), 'utf8'));
const inVietnamese = saidIn(wordsOf('en'), readerOf<string>('vi', wordsOf('vi'), wordsOf('en')));

test('a key that is over is told from one that was never there, and from a sign-in that ran out', () => {
  for (const over of ['This API key has expired. Create a new one', 'Your api_key was revoked', 'Signing in again will not renew this key']) assert.ok(isKeyOver(over), over);
  for (const other of ['401 Invalid API key', 'no api key', 'OAuth token has expired. Please run /login', 'Your session has expired', 'Use an API key. The trial has expired']) assert.ok(!isKeyOver(other), other);
});

test('what Node says of a program, an address and time comes in our words, which the languages know', async () => {
  const [gone] = await once(spawn('/nowhere/at-all'), 'error');
  const refused = await fetch('http://127.0.0.1:1', { signal: AbortSignal.timeout(20_000) }).catch((error) => error);
  const late = await fetch('http://127.0.0.1:1', { signal: AbortSignal.abort(new DOMException('x', 'TimeoutError')) }).catch((error) => error);
  assert.equal(whyOf(gone), 'It is not there.');
  // A port that fetch itself refuses says so in other words.
  assert.ok(['Nothing answers at this address.', 'fetch failed'].includes(whyOf(refused)));
  assert.equal(whyOf(late), 'It did not answer in time. Try again.');
  for (const code of ['ENOENT', 'EACCES', 'ENOSPC', 'ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'ECONNRESET']) {
    const text = whyOf(Object.assign(new Error('x'), { code }));
    assert.notEqual(inVietnamese(text), text, code);
  }
  assert.equal(whyOf(new Error('its own words')), 'its own words');
});
