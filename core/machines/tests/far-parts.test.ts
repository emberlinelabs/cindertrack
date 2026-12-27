import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ServerFrame, Spot } from '../../../protocol/wire.ts';
import { openHouse } from '../../tests/house.ts';
import { createFarLists } from '../far-lists.ts';
import { joined, partsOf } from '../far-parts.ts';

type ListsFrame = Extract<ServerFrame, { type: 'lists' }>;
const nobody = { projects: [], chats: [], goals: [], surfaces: [] };

test('a machine with 500 chats is fetched part by part, archived ones too; what it has no more goes when all is here', async (t) => {
  const house = await openHouse();
  t.after(() => house.close());
  // A part is so many bytes, and the temporary folder may have a short name.
  const folder = `/${'w'.repeat(80)}`;
  for (let n = 0; n < 500; n++) house.addChat(`c${n}`, { changedAt: n, archivedAt: n % 5 === 0 ? n : null, folder });
  const far = createFarLists('box');
  const tell = (frame: Omit<ListsFrame, 'type'>) => far.take({ type: 'lists', ...frame });
  /** As the line of the machine does it. */
  const fetchAll = () => {
    let asked = 0;
    tell({ whole: true, stand: { run: 'r', rev: 1 }, ...house.ports.firstLists(), gone: [] });
    for (let next = far.wants(); next; next = far.wants(), asked++) {
      assert.equal(far.known(), undefined);
      const { next: spot, ...some } = house.ports.olderLists(next, next.after);
      tell({ whole: false, ...some, gone: [], older: { of: next.of, projectId: null, next: spot } });
    }
    return asked;
  };
  assert.ok(fetchAll() > 5);
  assert.deepEqual([far.lists().chats.length, far.known()], [500, { run: 'r', rev: 1 }]);

  house.store.settings.set('all', 'projects-off', { p: 1 });
  tell({ whole: true, ...house.ports.firstLists(), gone: [] });
  assert.equal(far.lists().chats.length, 500, 'nothing is thrown away before it is known to be gone');
  fetchAll();
  assert.equal(far.lists().chats.length, 0);

  // An older core tells everything at once.
  tell({ whole: true, ...nobody, gone: [] });
  assert.equal(far.wants(), null);
});

test('chats of two places, told in parts together: each comes, and living ones at once', async (t) => {
  const [ours, theirs] = [await openHouse(), await openHouse()];
  t.after(() => [ours, theirs].forEach((house) => house.close()));
  for (let n = 0; n < 300; n++) ours.addChat(`a${n}`, { changedAt: 10_000 + n * 3 });
  for (let n = 0; n < 400; n++) theirs.addChat(`b${n}`, { changedAt: n * 40 });
  theirs.addChat('asks', { changedAt: 1, state: 'asking', parentChatId: 'b0' });
  const far = partsOf(theirs.ports.lists());
  const first = joined(ours.ports.firstLists(), far.first(Date.now()));
  const seen = new Set(first.chats.map(({ id }) => id));
  assert.ok(seen.has('asks') && seen.has('b0') && seen.size < 250, String(seen.size));
  for (let next: Spot | null = first.next; next; ) {
    const part = { of: 'chats', projectId: null } as const;
    const more = joined(ours.ports.olderLists(part, next), far.older(part, next));
    for (const { id } of more.chats) seen.add(id);
    next = more.next;
  }
  assert.equal(seen.size, 701);
});
