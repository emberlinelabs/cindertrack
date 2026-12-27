import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openHome, skill } from './home.ts';

test('a copy is told beside what stands there now', async (t) => {
  const { write, get, post } = openHome(t);
  const file = write('home/.claude/CLAUDE.md', 'One\n');
  const { version } = await get(`text?path=${file}`);
  await post('text', { path: file, version, text: 'Two\n' });
  const [changed] = await get('copies');
  assert.deepEqual(await get(`copies/${changed.id}`), { kind: 'text', was: 'One\n', now: 'Two\n' });

  const folder = write('home/.claude/skills/lean/SKILL.md', skill('lean')).replace('/SKILL.md', '');
  const [line] = await get('skills');
  const { copy } = await post('remove', { path: folder, version: line.version });
  assert.deepEqual(await get(`copies/${copy}`), { kind: 'text', was: skill('lean'), now: null });
  assert.equal((await get('copies/none')).refused, 'not-found');
});

test('of settings only names are told, never what they hold', async (t) => {
  const { write, get, post } = openHome(t);
  write('home/.claude.json', JSON.stringify({ count: 1, mcpServers: { vault: { command: 'x', env: { KEY: 'hunter2-long' } }, old: { command: 'y' } } }));
  const { servers } = await get('servers');
  await post('servers', { spot: { agent: 'claude', side: 'person', name: 'vault' }, version: servers.find((one: any) => one.name === 'vault').version, server: null });
  await post('servers', { spot: { agent: 'claude', side: 'person', name: 'new' }, version: null, server: { command: 'z' } });
  const [copy] = await get('copies');
  const differs = await get(`copies/${copy.id}`);
  assert.deepEqual(differs, { kind: 'names', names: [{ name: 'mcpServers › new', how: 'goes' }, { name: 'mcpServers › vault', how: 'comes' }], more: false });
});

test('what was copied from a readme is read over HTTP', async (t) => {
  const { post } = openHome(t);
  assert.deepEqual(await post('servers/read', { text: 'npx -y @playwright/mcp@latest' }), { servers: [{ name: 'playwright', server: { command: 'npx', args: ['-y', '@playwright/mcp@latest'] } }] });
});
