import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Landing } from '../../../protocol/goals.ts';
import { until } from '../../chats/tests/world.ts';
import { sh } from '../../git/tests/repositories.ts';
import { mayLand } from '../may-land.ts';
import { openOutside, read } from './help.ts';

const ways: Landing['how'][] = ['commit', 'merge', 'pull-request', 'merge-push'];
const allowed = (own: Landing['how'], push: boolean) => ways.filter((how) => mayLand(how, own, push));

test('a call may land as carefully as the project or more so; with the switch it may also push, and still not touch a branch the project leaves alone', () => {
  assert.deepEqual(ways.map((own) => [own, allowed(own, false), allowed(own, true)]), [
    ['commit', ['commit'], ['commit', 'pull-request']],
    ['merge', ['commit', 'merge'], ways],
    ['pull-request', ['commit', 'pull-request'], ['commit', 'pull-request']],
    ['merge-push', ways, ways],
  ]);
});

test('a key cannot push where the project does not, unless it was given that', async (t) => {
  const { ask, makeKey, look, listen, readies, w, folder, server } = await openOutside(t);
  w.core.settings.change('r', { landing: { how: 'merge', into: null, after: null } });
  const main = () => sh(server, 'rev-parse', 'main');
  const first = main();
  const send = (key: string, land: string) => ask('POST', '/api/v1/goals', { key, body: { project: 'r', wish: 'do it', provider: 'scripted', land } });
  const { key } = await makeKey();
  for (const land of ['merge-push', 'pull-request']) {
    const { status, body } = await send(key, land);
    assert.deepEqual([status, body.error.code], [403, 'may-not-push'], land);
  }
  assert.equal(w.store.goals.list().length, 0);

  const { body: { goalId } } = await send(key, 'merge');
  await readies(goalId);
  await read(await listen(goalId, undefined, key));
  assert.deepEqual([(await look(goalId, key)).state, main()], ['done', first], 'it landed here and went nowhere');

  const { key: other } = await makeKey({ push: true });
  const { body: { goalId: second } } = await send(other, 'merge-push');
  await readies(second);
  await read(await listen(second, undefined, other));
  assert.equal(main(), sh(folder, 'rev-parse', 'main'), 'this one was allowed to');
});

test('what was asked for before the rule, or before the project became more careful, waits for the person instead of pushing', async (t) => {
  const { ask, makeKey, look, readies, w, server } = await openOutside(t);
  w.core.settings.change('r', { landing: { how: 'merge-push', into: null, after: null } });
  const { key } = await makeKey();
  const { body: { goalId } } = await ask('POST', '/api/v1/goals', { key, body: { project: 'r', wish: 'do it', provider: 'scripted', land: 'merge-push' } });
  await until('the goal', () => w.store.goals.get(goalId));
  w.core.settings.change('r', { landing: { how: 'commit', into: null, after: null } });
  const before = sh(server, 'rev-parse', 'main');
  await readies(goalId);
  await until('it is told', async () => (await look(goalId, key)).state === 'ready');
  const { status, body } = await ask('POST', `/api/v1/goals/${goalId}/land`, { key });
  assert.deepEqual([status, body.error.code, w.store.goals.get(goalId)!.state, sh(server, 'rev-parse', 'main')], [403, 'may-not-merge', 'ready', before]);
});
