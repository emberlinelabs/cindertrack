import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { newId } from '../../../protocol/ids.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import { isOutOfReach } from '../../reach.ts';
import { addressOf } from '../environment.ts';
import { claude } from '../index.ts';

test('a Claude that is silent because this computer has no way out: that is said while it still tries', { timeout: 60_000 }, async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'claude-reach-')));
  const chatId = newId();
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  // As Claude does without a network: it is there and says nothing.
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nwhile [ ! -e '${home}/over' ]; do sleep 0.2; done\n`, { mode: 0o755 });
  const said: AgentEvent[] = [];
  let heard = () => {};
  const isSaid = new Promise<void>((done) => (heard = done));
  const opened = claude.open({
    chatId, adapter: 'claude', folder: home, options: { model: null, effort: null, permission: 'ask', fast: false }, resume: null, skills: [], helpers: false, tools: null, preface: null, moreFolders: [],
    environment: { PATH: `${bin}:${process.env.PATH}`, HOME: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude'), ANTHROPIC_BASE_URL: 'http://nobody-has-this-name.invalid' },
  } as Parameters<typeof claude.open>[0], (event) => {
    said.push(event);
    if (event.type === 'said' && event.level === 'warning') heard();
  });
  t.after(() => {
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    fs.rmSync(path.join(os.tmpdir(), `cindertrack-${chatId}`), { recursive: true, force: true });
  });
  await isSaid;
  assert.match(JSON.stringify(said), /does not reach nobody-has-this-name\.invalid.*your message is kept/);
  fs.writeFileSync(path.join(home, 'over'), '');
  await assert.rejects(opened);
});

test('only what is sure counts: a refusal comes from the other end, and through a proxy or with another provider nobody looks', async () => {
  const taken = net.createServer().listen(0, '127.0.0.1');
  await new Promise((done) => taken.once('listening', done));
  const { port } = taken.address() as net.AddressInfo;
  assert.equal(await isOutOfReach(new URL(`http://127.0.0.1:${port}`)), false);
  await new Promise((done) => taken.close(done));
  assert.equal(await isOutOfReach(new URL(`http://127.0.0.1:${port}`)), false);
  assert.equal(addressOf({})!.hostname, 'api.anthropic.com');
  for (const more of [{ https_proxy: 'http://proxy:1' }, { ALL_PROXY: 'socks5://proxy:1' }, { CLAUDE_CODE_USE_BEDROCK: '1' }, { ANTHROPIC_BASE_URL: 'no address' }]) assert.equal(addressOf(more), null);
});
