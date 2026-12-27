import { expect, test } from 'vitest';
import { nameOf, periodOf } from '../periods.ts';

const at = (text: string) => new Date(text).getTime();
const now = at('2026-12-24T14:00');

test('a week is the one of the plan, from the day it began anew', () => {
  const resetsAt = at('2026-12-28T08:00');
  expect(periodOf({ unit: 'week', back: 0 }, now, resetsAt)).toEqual({ from: '2026-12-21', to: '2026-12-27' });
  expect(periodOf({ unit: 'week', back: 1 }, now, resetsAt)).toEqual({ from: '2026-12-14', to: '2026-12-20' });
  // What the provider said is over: the weeks go on from there.
  expect(periodOf({ unit: 'week', back: 0 }, now, at('2026-12-21T08:00'))).toEqual({ from: '2026-12-21', to: '2026-12-27' });
});

test('in the hours before it begins anew, today still belongs to it', () => {
  expect(periodOf({ unit: 'week', back: 0 }, now, at('2026-12-24T20:00'))).toEqual({ from: '2026-12-17', to: '2026-12-24' });
});

test('without a plan a week is the last seven days, and a day is a day', () => {
  expect(periodOf({ unit: 'week', back: 0 }, now, null)).toEqual({ from: '2026-12-18', to: '2026-12-24' });
  expect(periodOf({ unit: 'week', back: 1 }, now, null)).toEqual({ from: '2026-12-11', to: '2026-12-17' });
  expect(periodOf({ unit: 'day', back: 24 }, now, null)).toEqual({ from: '2026-11-30', to: '2026-11-30' });
});

test('a period has a name a person says', () => {
  const name = (unit: 'day' | 'week', back: number) => nameOf({ unit, back }, periodOf({ unit, back }, now, at('2026-12-28T08:00')));
  expect([name('day', 0), name('day', 1), name('week', 0), name('week', 1)]).toEqual(['Today', 'Yesterday', 'This week', 'Last week']);
  expect(name('week', 2)).toMatch(/12.*7.*13/);
});
