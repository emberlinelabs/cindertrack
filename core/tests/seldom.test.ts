import assert from 'node:assert/strict';
import { test } from 'node:test';

import { seldom } from '../seldom.ts';

test('the first is told at once, the many after it once, and nothing after it is closed', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let told = 0;
  const news = seldom(() => told++, 100);
  news.tell();
  assert.equal(told, 1);
  news.tell();
  news.tell();
  assert.equal(told, 1);
  t.mock.timers.tick(100);
  assert.equal(told, 2);
  t.mock.timers.tick(100);
  assert.equal(told, 2);
  news.tell();
  assert.equal(told, 3);
  news.tell();
  news.close();
  t.mock.timers.tick(100);
  assert.equal(told, 3);
});
