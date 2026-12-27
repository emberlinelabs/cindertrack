import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { newId } from '../../protocol/ids.ts';
import { endRunners } from '../chats/tests/world.ts';
import { endShells } from '../shells/tests/help.ts';
import { openStore } from '../store/open.ts';
import { Reader, until } from './house.ts';

/** Looks for them everywhere: a core of its own process, with a chat, a shell and every page that shows something of them. */
test('no secret stands in a log, an answer, an error or the list of processes', async (t) => {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), 'cindertrack-secrets-')));
  const home = path.join(folder, 'data');
  const project = path.join(folder, 'shop');
  for (const one of [home, project]) mkdirSync(one);
  const secrets = ['set-for-the-agent-7Q', 'set-for-the-shop-8R', 'out-of-the-env-file-9S', 'never-taken-from-it-1T'] as const;
  const [ofAgent, ofShop, taken, left] = secrets;
  writeFileSync(path.join(project, '.env'), `TAKEN_KEY=${taken}\nLEFT_KEY=${left}\n`);
  writeFileSync(path.join(project, '.mcp.json'), JSON.stringify({ mcpServers: { shop: { command: 'node', args: ['-e', '0'], env: { K: left } } } }));
  const store = openStore(path.join(home, 'cindertrack.db'));
  store.projects.add({ id: 'p', name: 'Shop', path: project, missing: false });
  store.close();

  const env = { ...process.env, HOME: folder, CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', CINDERTRACK_PORT: '0', CINDERTRACK_HOME: home, CINDERTRACK_TEST_ADAPTERS: '1' };
  const core = spawn(process.execPath, [path.join(import.meta.dirname, '../main.ts')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  for (const stream of [core.stdout, core.stderr]) stream.on('data', (data) => (log += data));
  t.after(async () => {
    if (core.exitCode === null) {
      core.kill();
      await once(core, 'exit');
    }
    await endRunners(home);
    // Shells outlive the core, and the process that keeps them would stay for as long as one is open.
    endShells(home);
    rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  while (!log.includes('\n')) await once(core.stdout, 'data');
  const { address, secret } = JSON.parse(readFileSync(path.join(home, 'door.json'), 'utf8'));

  const heard: string[] = [];
  let token = secret;
  async function ask(where: string, body?: unknown) {
    const answer = await fetch(`${address}${where}`, { headers: { authorization: `Bearer ${token}` }, ...(body !== undefined && { method: 'POST', body: JSON.stringify(body) }) });
    const text = await answer.text();
    heard.push(`${where} ${text}`);
    return JSON.parse(text);
  }
  const { code } = await ask('/api/codes', {});
  token = (await ask('/api/pair', { code, name: 'Page' })).token;

  await ask('/api/settings/environment', { agent: 'scripted', set: { AGENT_KEY: ofAgent } });
  await ask('/api/settings/environment', { project: 'p', set: { SHOP_KEY: ofShop } });
  await ask('/api/settings/environment/file?project=p&file=.env');
  await ask('/api/settings/environment/file', { project: 'p', file: '.env', take: ['TAKEN_KEY'] });
  // What is refused with a secret in it.
  await ask('/api/settings/environment', { project: 'p', set: { PATH: ofShop, 'not a name': taken } });
  await ask('/api/settings/environment', { agent: 'scripted', args: ['--api-key', ofAgent] });
  await ask('/api/settings/environment', { agent: 'scripted', args: [7, ofAgent], set: ofShop });

  const chatId = newId();
  const reader = new Reader(Number(new URL(address).port), token, chatId, null);
  await until(() => reader.of('lists').length > 0);
  const options = { model: null, effort: null, permission: 'ask', fast: false } as const;
  reader.send({ type: 'do', id: 'd', action: { type: 'chat-begin', chatId, projectId: 'p', adapter: 'scripted', options, message: { id: 'm', text: 'Hi', files: [] }, ownFolder: false } });
  reader.send({ type: 'watch', chatId, after: null });
  await until(() => [...reader.rows.values()].filter((row) => row.kind === 'words').length === 2);
  await ask('/api/shells', { projectId: 'p', line: 'echo "${#SHOP_KEY} ${#TAKEN_KEY} ${#AGENT_KEY}" > lengths.new && mv lengths.new lengths' });
  await until(() => existsSync(path.join(project, 'lengths')));
  assert.equal(readFileSync(path.join(project, 'lengths'), 'utf8'), `${ofShop.length} ${taken.length} 0\n`, 'a shell of the project has what the project has');

  const [run] = readdirSync(path.join(home, 'run'));
  const start = JSON.parse(readFileSync(path.join(home, 'run', run!, 'start.json'), 'utf8')).input.environment;
  assert.deepEqual([start.AGENT_KEY, start.SHOP_KEY, start.TAKEN_KEY, start.LEFT_KEY], [ofAgent, ofShop, taken, undefined], 'the agent has both');

  for (const where of ['/api/settings/environment?project=p', '/api/settings/environment?agent=scripted', '/api/settings?project=p', '/api/agents?project=p', '/api/agents/versions', '/api/agent-files/servers?project=p', '/api/shells', '/api/projects', `/api/chats/${chatId}/items`]) await ask(where);
  const processes = execFileSync('ps', ['-Aww', '-o', 'command='], { encoding: 'utf8' });
  assert.match(processes, /runner\/main\.ts/);
  const lines = reader.frames.map((frame) => JSON.stringify(frame));
  for (const one of secrets) {
    for (const [where, text] of [['the log', log], ['the processes', processes], ...heard.map((said) => ['an answer', said]), ...lines.map((line) => ['the live line', line])] as const)
      assert.ok(!text.includes(one), `${one} stands in ${where}: ${text.slice(0, 200)}`);
  }
  // Where the core keeps them, and hands them to the runner, only the person can read.
  for (const file of readdirSync(home, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue;
    const name = path.join(file.parentPath, file.name);
    // Some are written anew all the time, under a name beside their own.
    const holds = existsSync(name) ? readFileSync(name) : Buffer.alloc(0);
    if (!secrets.some((one) => holds.includes(one))) continue;
    assert.match(file.name, /^(cindertrack\.db.*|start\.json)$/);
    assert.equal(statSync(name).mode & 0o077, 0, name);
  }
});
