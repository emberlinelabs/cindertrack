import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { abouts, adapterIds, adapterOf } from '../index.ts';
import { readCard } from '../lines/card.ts';

test('every agent says itself what the rest of the app has to know of it', async () => {
  const all = abouts();
  assert.deepEqual(all.map(({ id }) => id), adapterIds());
  assert.equal(new Set(all.map(({ id }) => id)).size, all.length);
  for (const about of all) {
    const adapter = await adapterOf(about.id);
    assert.deepEqual([adapter.id, adapter.label, adapter.mark, adapter.untried], [about.id, about.label, about.mark, about.untried]);
    assert.ok(about.install?.address || about.install?.command, `${about.id} says how to get it`);
    assert.ok(adapter.abilities.permissions.length > 0);
    if (about.places) assert.equal(about.places.id, about.id);
  }
});

test('the cards in `spare` can be read too', () => {
  const folder = path.join(import.meta.dirname, '../lines/spare');
  const files = readdirSync(folder);
  assert.ok(files.length > 0);
  for (const file of files) assert.equal(`${readCard(JSON.parse(readFileSync(path.join(folder, file), 'utf8'))).name}.json`, file);
});

test('a card of the person is found by an id of its own and never takes the place of ours', async () => {
  const card = { name: 'claude', label: 'Mine', speaks: 'text', program: ['mine'], begin: [], permissions: { free: [] } };
  assert.equal((await adapterOf('own:claude', [], [card])).label, 'Mine');
  assert.equal((await adapterOf('claude', [], [card])).label, 'Claude');
  await assert.rejects(adapterOf('own:other', [], [card, null]), { code: 'no-agent' });
  await assert.rejects(adapterOf('own:claude', [], [{ ...card, permissions: {} }]), { code: 'bad-card' });
});
