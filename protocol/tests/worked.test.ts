import assert from 'node:assert/strict';
import { test } from 'node:test';

import { movedOn, pausedIn, workedIn } from '../worked.ts';

test('work is the time without its pauses, however they lie', () => {
  assert.equal(workedIn(100, 200, []), 100);
  assert.equal(workedIn(100, 200, [{ from: 110, to: 130 }, { from: 150, to: 160 }]), 70);
  assert.equal(workedIn(100, 200, [{ from: 150, to: 170 }, { from: 120, to: 160 }]), 50, 'a night in the middle of a question counts once');
  assert.equal(workedIn(100, 200, [{ from: 0, to: 110 }, { from: 190, to: 500 }]), 80, 'only what lies within');
  assert.equal(workedIn(100, 200, [{ from: 0, to: 50 }, { from: 300, to: null }]), 100);
  assert.equal(pausedIn(0, 400, [{ from: 0, to: 100 }, { from: 50, to: 80 }, { from: 90, to: 150 }, { from: 300, to: null }]), 250, 'two questions at once are waited for once');
  assert.equal(pausedIn(100, 200, [{ from: 180, to: null }]), 20, 'it goes on');
  assert.equal(movedOn(100, [{ from: 120, to: 150 }, { from: 180, to: null }]), 130);
});
