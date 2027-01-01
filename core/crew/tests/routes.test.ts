import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Refused } from '../../goals/states.ts';
import { openStore } from '../../store/open.ts';
import { helperRoutes } from '../routes.ts';

test('a subagent goes on by its route, and a page is told why one does not', async (t) => {
  const store = openStore('');
  t.after(() => store.close());
  const asked: string[] = [];
  const goOn = async (id: string) => {
    asked.push(id);
    if (id !== 'fox') throw new Refused(id === 'gone' ? 'no-chat' : 'cannot', 'Why not');
  };
  const route = helperRoutes({ store, crew: { goOn, stopAll() {}, removeFolder: async () => ({ gone: true, branch: null }) } }).find((one) => one.path === '/api/helpers/:id/go-on')!;
  const press = async (id: string) => route.run({ params: { id } } as unknown as Parameters<typeof route.run>[0], {} as never);
  assert.deepEqual([route.method, route.for, await press('fox')], ['POST', 'device', {}]);
  await assert.rejects(press('gone'), { status: 404, code: 'no-chat' });
  await assert.rejects(press('owl'), { status: 409, code: 'cannot' });
  assert.deepEqual(asked, ['fox', 'gone', 'owl']);
});
