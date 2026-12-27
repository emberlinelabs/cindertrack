import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import { costAtMost } from '../../stats/prices.ts';
import type { Chat } from '../../store/chats.ts';
import { openStore } from '../../store/open.ts';
import { stepOf, wallOn, type Purse } from '../wall.ts';

const sizes = { answer: 32_000, grows: 80_000 };
const sonnet = 'claude-sonnet-5-6';
const purse: Purse = { keyMark: 'k', since: 0, most: 1 };
const used = (more: object) => ({ type: 'used' as const, input: 0, cacheRead: 0, cacheWritten: 0, output: 0, ...more });

function world(t: TestContext) {
  const store = openStore('');
  t.after(() => store.close());
  let at = 100;
  const wall = wallOn({ store, now: () => ++at });
  const chat = (id: string, model: string | null = sonnet, context = 20_000) => ({ id, adapter: 'claude', model, options: { model: null }, context: { used: context, size: 1e6 } }) as unknown as Chat;
  return { store, wall, chat, run: (id: string) => store.credits.of(id)! };
}

test('a step costs at most the whole talk anew and the longest answer, and a model without a price counts as the dearest', () => {
  assert.equal(stepOf(sizes, 20_000, [sonnet]), (100_000 * 2.5 + 32_000 * 10) / 1e6);
  assert.equal(stepOf(sizes, 20_000, [sonnet, 'claude-opus-5-6[1m]']), (100_000 * 5 + 32_000 * 20) / 1e6);
  assert.equal(costAtMost(used({ input: 1e6 }), 'claude-opus-9'), 5);
  assert.equal(costAtMost(used({ input: 1e6 }), 'opus'), 5);
  assert.equal(costAtMost(used({ input: 1e6 }), 'something-new'), 10);
  assert.equal(costAtMost(used({ input: 1e6 }), null), 10);
});

test('many at once never have more than the bound together, and near it one goes after the other', (t) => {
  const { wall, chat, run } = world(t);
  const large = { ...purse, most: 50 };
  const budgets = ['a', 'b', 'c'].map((id) => (wall.take(chat(id), sizes, large) as { budget: number }).budget);
  assert.ok(budgets.every((budget) => budget > 5), `room for each: ${budgets}`);
  assert.ok(wall.stand('claude', large).free >= 0);

  for (const id of ['a', 'b', 'c']) wall.end(run(id), true);
  const first = wall.take(chat('a'), sizes, purse) as { budget: number };
  assert.ok(first.budget > 0 && first.budget < 1);
  assert.deepEqual([wall.take(chat('b'), sizes, purse), wall.take(chat('c'), sizes, purse)], [{ wait: true }, { wait: true }]);
  // The worst there is: it spends all of its share but a little, and then the dearest step.
  wall.asked(run('a'));
  wall.count(run('a'), used({ cost: first.budget - 1e-6 }), sizes);
  wall.count(run('a'), used({ cost: first.budget - 1e-6 + run('a').step }), sizes);
  assert.ok(wall.isFull(run('a')));
  wall.end(run('a'), true);
  assert.ok(wall.stand('claude', purse).spent <= 1);
  assert.ok('least' in wall.take(chat('b'), sizes, purse), 'nothing runs that one could wait for');
});

test('what a run cost is the higher of two reckonings, and what nobody told counts as the most it can have been', (t) => {
  const { wall, chat, run } = world(t);
  const large = { ...purse, most: 50 };
  const spent = () => wall.stand('claude', large).spent;
  wall.take(chat('a'), sizes, large);
  assert.equal(wall.end(run('a'), true).spent, 0, 'it was asked for nothing');

  wall.take(chat('a'), sizes, large);
  wall.asked(run('a'));
  wall.count(run('a'), used({ model: sonnet, input: 100_000, context: { used: 100_000, size: 1e6 } }), sizes);
  assert.equal(run('a').spent, 0.2);
  wall.count(run('a'), used({ cost: 0.3 }), sizes);
  wall.count(run('a'), used({ cost: 0.1 }), sizes);
  assert.equal(wall.end(run('a'), true).spent, 0.3);
  assert.equal(spent(), 0.3);

  wall.take(chat('b'), sizes, large);
  wall.asked(run('b'));
  wall.count(run('b'), used({ model: sonnet, input: 100_000, context: { used: 100_000, size: 1e6 } }), sizes);
  const { step } = run('b');
  assert.ok(Math.abs(wall.end(run('b'), true).spent - 0.2 - step) < 1e-9, 'one step may have been on its way');

  wall.take(chat('d'), sizes, large);
  wall.asked(run('d'));
  wall.count(run('d'), used({ model: sonnet, input: 1000 }), sizes);
  const before = run('d').step;
  wall.count(run('d'), used({ context: { used: 900_000, size: 1e6 } }), sizes);
  assert.ok(run('d').step > before, 'a context told after its step makes the next one dearer');
  wall.end(run('d'), true);

  wall.take(chat('c'), sizes, large);
  wall.asked(run('c'));
  const { held } = run('c');
  assert.equal(wall.end(run('c'), false).spent, held, 'nothing is left of what it wrote');
});

test('what a cheaper model did beside a run is paid at its price, and does not make the next step cheaper', (t) => {
  const { wall, chat, run } = world(t);
  wall.take(chat('a'), sizes, { ...purse, most: 50 });
  wall.count(run('a'), used({ model: 'claude-haiku-5-5', aside: true, input: 1e6 }), sizes);
  assert.deepEqual([run('a').spent, run('a').model], [costAtMost(used({ input: 1e6 }), 'claude-haiku-5-5'), sonnet]);
});

test('a bound that comes down takes from those that began last, and another key or a new month begins at nothing', (t) => {
  const { wall, chat, run } = world(t);
  wall.take(chat('a'), sizes, { ...purse, most: 50 });
  wall.take(chat('b'), sizes, { ...purse, most: 50 });
  const before = run('a').held;
  const runs = wall.shrink('claude', { ...purse, most: before + run('b').step });
  assert.deepEqual(runs.map((one) => [one.chatId, wall.isFull(one)]), [['b', true], ['a', false]]);
  assert.equal(run('a').held, before);
  wall.count(run('a'), used({ cost: 7 }), sizes);
  wall.end(run('a'), true);
  assert.equal(wall.stand('claude', { ...purse, keyMark: 'other' }).spent, 0);
  assert.equal(wall.stand('claude', { ...purse, since: 1e6 }).spent, 0);
});
