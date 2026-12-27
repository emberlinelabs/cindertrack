import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Refusal } from '../../refusal.ts';
import { checkBegins, momentOf, nextTimes, passed, wallOf } from '../clock.ts';

const at = (text: string) => Date.parse(`${text}Z`);
const told = (times: (number | null)[]) => times.map((time) => time && new Date(time).toISOString().slice(0, 16));
const next = (cron: string, zone: string, from: string, count = 3) => told(nextTimes({ kind: 'clock', cron }, zone, at(from), count));
const refusedAs = (code: string) => (error: unknown) => error instanceof Refusal && error.code === code;

test('summer time: 02:30 that is not there comes at 03:30 that day, 02:30 that comes twice comes at the first, and an hourly one keeps to real hours', () => {
  assert.deepEqual(next('30 2 * * *', 'Europe/Berlin', '2026-03-28T12:00'), ['2026-03-29T01:30', '2026-03-30T00:30', '2026-03-31T00:30']);
  assert.equal(wallOf(at('2026-03-29T01:30'), 'Europe/Berlin'), '2026-03-29T03:30');
  assert.deepEqual(next('30 2 * * *', 'Europe/Berlin', '2026-10-24T12:00', 2), ['2026-10-25T00:30', '2026-10-26T01:30']);
  assert.deepEqual(next('0 * * * *', 'Europe/Berlin', '2026-10-24T23:30', 4), ['2026-10-25T00:00', '2026-10-25T01:00', '2026-10-25T02:00', '2026-10-25T03:00']);
  assert.deepEqual(told([momentOf('2026-03-29T02:30', 'Europe/Berlin'), momentOf('2026-10-25T02:30', 'Europe/Berlin')]), ['2026-03-29T01:30', '2026-10-25T00:30']);
});

test('a zone is that of the schedule, and a day of the month beside a weekday means either', () => {
  assert.deepEqual(next('0 9 * * 1-5', 'Asia/Ho_Chi_Minh', '2026-12-24T00:00', 2), ['2026-12-24T02:00', '2026-12-25T02:00']);
  assert.deepEqual(next('0 9 1 * 1', 'Asia/Ho_Chi_Minh', '2026-12-24T00:00'), ['2026-12-28T02:00', '2027-01-01T02:00', '2027-01-04T02:00']);
});

test('of many times that have passed only the last counts, and the next is reckoned from now', () => {
  const back = passed('0 9 * * *', 'UTC', at('2026-12-01T09:00'), at('2026-12-06T10:00'));
  assert.deepEqual(told([back.last, back.next]), ['2026-12-06T09:00', '2026-12-07T09:00']);
  const later = passed('0 9 1 1 *', 'UTC', at('2025-01-01T09:00'), at('2025-03-01T00:00'));
  assert.deepEqual(told([later.last, later.next]), ['2025-01-01T09:00', '2026-01-01T09:00'], 'long ago stays long ago');
  const hourly = passed('0 * * * *', 'UTC', at('2020-01-01T00:00'), at('2026-01-01T00:30'));
  assert.deepEqual(told([hourly.last, hourly.next]), ['2026-01-01T00:00', '2026-01-01T01:00']);
});

test('what can never come, comes too often or is no time is refused while it is written', () => {
  const clock = (cron: string) => () => checkBegins({ kind: 'clock', cron }, 'UTC');
  for (const cron of ['0 0 30 2 *', '0 0 31 4 *']) assert.throws(clock(cron), refusedAs('never'), cron);
  for (const cron of ['*/30 * * * *', '0,50 3 * * 1']) assert.throws(clock(cron), refusedAs('too-often'), cron);
  for (const cron of ['', '@daily', '0 9 * *', '0 0 9 * * *', '61 * * * *', '0 9 L * *', '0 9 * * 1#2', 'every day']) assert.throws(clock(cron), refusedAs('bad-cron'), cron);
  for (const cron of ['0 * * * *', '0 9 * * MON-FRI', '15 */2 * * *', '0 0 29 2 *', '0 9,18 * * *']) assert.doesNotThrow(clock(cron), cron);
  for (const date of ['2026-02-30T09:00', '2026-13-01T09:00', '2026-12-30', 'tomorrow', '2026-12-30T25:00']) assert.throws(() => checkBegins({ kind: 'once', at: date }, 'UTC'), refusedAs('no-date'), date);
  assert.throws(() => checkBegins({ kind: 'hand' }, 'Mars/Base'), refusedAs('bad-zone'));
});
