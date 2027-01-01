import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { scriptedEnvironment } from '../../../adapters/testkit/scripted.ts';
import { ownAccount } from '../../../protocol/accounts.ts';
import { newId } from '../../../protocol/ids.ts';
import { openWorld, options, until } from './world.ts';

const skip = process.platform === 'win32' && 'an agent has one account there';

test('a chat works in the home of its account to the end, sees no key of it, and does not go on once it is removed', { skip }, async (t) => {
  const robin = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-robin-'));
  const script = {};
  // Without the agents of this computer: the core asks each that it finds for its version, and some write into their home long after.
  const w = await openWorld(t, script, { environment: () => ({ ...scriptedEnvironment(path.join(robin, 'script.json'), script), PATH: '/usr/bin:/bin', HOME: robin }) });
  // Behind the world's own, which ends the agents that write there.
  t.after(() => fs.rmSync(robin, { recursive: true, force: true }));
  fs.mkdirSync(path.join(robin, '.gemini'), { recursive: true });
  const call = async (method: string, where: string, params: Record<string, string>, body?: unknown): Promise<any> =>
    ((await w.core.services.routes.find((one) => one.method === method && one.path === where)!.run({ params, body, query: new URLSearchParams() } as never, null as never)) as { body?: unknown }).body;
  const { id: work } = await call('POST', '/api/agents/:id/accounts', { id: 'scripted' }, { name: 'Work' });

  const chatId = await w.begin('one', { options: { ...options, account: work } });
  await w.turns(chatId, 1);
  const folder = path.join(w.home, 'accounts/scripted', work);
  const { environment, closed } = w.startOf(chatId);
  assert.equal(environment.HOME, folder);
  const open = closed![0]!.open.filter((one) => one.startsWith('accounts/'));
  assert.ok(open.length > 0 && open.every((one) => one.startsWith(`accounts/scripted/${work}/.gemini/antigravity-cli/`)), open.join());

  // Neither a press on another account nor a default of now moves it, nor the end of the core.
  await call('POST', '/api/agents/:id/start', { id: 'scripted' }, { account: ownAccount });
  await w.act({ type: 'change', chatId, options: { account: ownAccount, effort: 'low' } });
  assert.deepEqual([w.chat(chatId).options.account, w.chat(chatId).options.effort], [work, 'low']);
  const pid = await w.pidOf(chatId);
  await w.restart(() => void process.kill(pid, 'SIGKILL'));
  await w.send(chatId, 'two');
  await w.turns(chatId, 2);
  assert.equal(w.startOf(chatId).environment.HOME, folder);

  const branch = newId();
  await w.act({ type: 'branch', chatId, newChatId: branch, itemId: null } as never);
  assert.equal(w.chat(branch).options.account, work, 'its session lies with that account');

  const other = await w.begin('three');
  await w.turns(other, 1);
  assert.deepEqual([w.chat(other).options.account, w.startOf(other).environment.HOME], [ownAccount, robin], 'one that says nothing begins as the settings say');

  await call('DELETE', '/api/agents/:id/accounts/:account', { id: 'scripted', account: work });
  assert.ok(!fs.existsSync(folder));
  await w.send(chatId, 'four');
  await until('the chat to say why it does not go on', () => w.rows(chatId).some((row) => JSON.stringify(row.body).includes('was removed')));
  assert.ok(!fs.existsSync(folder), 'and its folder does not come back');
});
