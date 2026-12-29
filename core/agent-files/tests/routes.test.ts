import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { answerHttp } from '../../http.ts';
import { agentFileRoutes } from '../routes.ts';
import { openHome } from './home.ts';
import { abouts } from '../../../adapters/index.ts';

test('over HTTP only a device gets in, and a long text goes through', async (t) => {
  const { world, home, read } = openHome(t);
  let isIn = false;
  const gate = { letNear: () => ({ isPage: false, address: '' }), isFar: () => false, deviceOf: () => (isIn ? { id: 'd' } : null), isComputer: () => true };
  const http = createServer(answerHttp({ gate: gate as never, devices: { onGone() {} } as never, routes: agentFileRoutes({ world }), webFolder: home }));
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  t.after(() => http.close());
  const at = `http://127.0.0.1:${(http.address() as AddressInfo).port}/api/agent-files`;
  const send = (text: string) => fetch(`${at}/text`, { method: 'POST', body: JSON.stringify({ path: `${home}/.claude/CLAUDE.md`, version: null, text }) });
  for (const route of agentFileRoutes({ world })) {
    const { status } = await fetch(at.replace('/api/agent-files', route.path.replace(':id', 'x')), { method: route.method, ...(route.method === 'POST' && { body: '{}' }) });
    assert.equal(status, 401, route.path);
  }
  isIn = true;
  const long = 'Café note 👋\n'.repeat(20_000);
  assert.equal((await send(long)).status, 200);
  assert.equal(read('home/.claude/CLAUDE.md'), long);
  assert.equal((await send('x'.repeat(3 * 1024 * 1024))).status, 413);
  const answer = await fetch(`${at}/instructions?project=nobody`);
  assert.deepEqual([answer.status, ((await answer.json()) as any).error.code], [404, 'not-found']);
  assert.equal(((await (await fetch(`${at}/agents`)).json()) as any[]).length, abouts().filter(({ places }) => places).length);
});
