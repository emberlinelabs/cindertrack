import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { order, orderIn, orders, type Order } from '../orders.ts';

const holesOf = (text: string) => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map(([, name]) => name!))].sort();

test('each order is found again by its wording, with what stands in its holes, and has a text for the person', () => {
  const words = JSON.parse(readFileSync(path.join(import.meta.dirname, '../../web/words/en.json'), 'utf8')).chat.orders as Record<string, string>;
  assert.deepEqual(Object.keys(words).sort(), Object.keys(orders).sort());
  for (const [key, text] of Object.entries(orders) as [Order, string][]) {
    const values = Object.fromEntries(holesOf(text).map((name) => [name, `a ${name}.\nand more`]));
    assert.deepEqual(orderIn((order as (key: Order, values: object) => string)(key, values)), { key, values: { ...values } }, key);
    assert.deepEqual(holesOf(words[key]!).filter((name) => !(name in values)), [], `${key} speaks of what is not there`);
  }
  assert.equal(orderIn('Agreed. Go on where you were.'), null);
});
