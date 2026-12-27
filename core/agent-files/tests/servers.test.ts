import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import { test } from 'node:test';
import { hide, reveal, without } from '../secrets.ts';
import { readSettings } from '../settings-text.ts';
import { openHome } from './home.ts';

const files: Record<string, string> = {
  claude: 'home/.claude.json', codex: 'home/.codex/config.toml', pi: 'home/.pi/agent/mcp.json', opencode: 'home/.config/opencode/opencode.json',
  antigravity: 'home/.gemini/config/mcp_config.json', dsh: 'home/.dsh/mcp.json', cursor: 'home/.cursor/mcp.json', grok: 'home/.grok/config.toml',
};
const spot = (agent: string, name: string, more = {}) => ({ agent, side: 'person', place: 0, name, ...more });
const parse = (file: string, text: string): any => readSettings(file.endsWith('toml') ? 'toml' : 'json', text);

test('a server goes into the settings of every agent in its own form, and comes back the same', async (t) => {
  const { get, post, read } = openHome(t);
  const local = { command: 'npx', args: ['-y', 'some server'], env: { LEVEL: 'info' } };
  const remote = { address: 'https://x.example/mcp', headers: { 'X-Team': 'red' } };
  for (const agent of Object.keys(files)) {
    await post('servers', { spot: spot(agent, 'one'), version: null, server: local });
    await post('servers', { spot: spot(agent, 'two'), version: null, server: remote });
  }
  const written = Object.fromEntries(Object.entries(files).map(([agent, file]) => [agent, parse(file, read(file))]));
  const args = { command: 'npx', args: ['-y', 'some server'] };
  assert.deepEqual(written.claude.mcpServers.one, { type: 'stdio', ...args, env: { LEVEL: 'info' } });
  assert.deepEqual(written.claude.mcpServers.two, { type: 'http', url: 'https://x.example/mcp', headers: { 'X-Team': 'red' } });
  assert.deepEqual(written.codex.mcp_servers, { one: { ...args, env: { LEVEL: 'info' } }, two: { url: 'https://x.example/mcp', http_headers: { 'X-Team': 'red' } } });
  assert.deepEqual(written.pi.mcpServers.one, { ...args, env: { LEVEL: 'info' } });
  assert.deepEqual(written.opencode.mcp.servers, {
    one: { type: 'local', command: ['npx', '-y', 'some server'], environment: { LEVEL: 'info' } },
    two: { type: 'remote', url: 'https://x.example/mcp', headers: { 'X-Team': 'red' } },
  });
  assert.deepEqual(written.antigravity.mcpServers.two, { serverUrl: 'https://x.example/mcp', headers: { 'X-Team': 'red' } });
  assert.deepEqual(written.grok.mcp_servers.two, { url: 'https://x.example/mcp', headers: { 'X-Team': 'red' } });
  assert.equal(read(files.codex!), '[mcp_servers.one]\ncommand = "npx"\nargs = ["-y", "some server"]\nenv = { LEVEL = "info" }\n\n[mcp_servers.two]\nurl = "https://x.example/mcp"\nhttp_headers = { X-Team = "red" }\n');

  const { servers, troubles } = await get('servers');
  assert.deepEqual(troubles, []);
  assert.equal(servers.length, 16);
  for (const line of servers) {
    assert.equal(line.line, line.name === 'one' ? 'npx -y "some server"' : 'https://x.example/mcp', line.agent);
    assert.deepEqual(line.server.env ?? line.server.headers, line.name === 'one' ? { LEVEL: '••••••' } : { 'X-Team': '••••••' });
    assert.equal(line.on, true);
  }
});

const secrets = ['hunter2-long-one', 'sk-live-abcdefghijkl1234', 'q9Zk4Lm8Np2Rs6Tv0Xy3', 'pa55', 'c0nn3ct-me-please'];
const withSecrets = `{
  // of the team
  "mcpServers": {
    "vault": {
      "command": "npx", /* here */
      "args": ["-y", "vault", "--api-key", "${secrets[1]}", "--mode=fast", "--password=${secrets[4]}"],
      "env": { "PLAIN": "${secrets[0]}", "FROM": "\${HOME_TOKEN}", "SHORT": "${secrets[3]}" },
      "timeout": 60, // of its own
      "enabled": true
    },
    "web": { "url": "https://me:${secrets[4]}@x.example/s/${secrets[2]}/mcp?key=${secrets[3]}&page=2", "headers": { "Authorization": "Bearer ${secrets[0]}" } }
  }
}
`;

test('secrets never leave the core: dots go out, and dots that come back keep the old value', async (t) => {
  const { write, read, get, post } = openHome(t);
  write(files.pi!, withSecrets);
  const answer = await get('servers');
  const out = JSON.stringify(answer);
  for (const secret of secrets) assert.ok(!out.includes(secret), secret);
  const [vault, web] = answer.servers;
  assert.deepEqual(vault.server, {
    command: 'npx',
    args: ['-y', 'vault', '--api-key', '••••••34', '--mode=fast', '--password=••••••se'],
    env: { PLAIN: '••••••ne', FROM: '${HOME_TOKEN}', SHORT: '••••••' },
  });
  assert.deepEqual(vault.more, ['timeout']);
  assert.equal(web.server.address, 'https://me:••••••se@x.example/s/••••••y3/mcp?key=••••••&page=2');

  const changed = { ...vault.server, args: ['--fresh', ...vault.server.args], env: { RENAMED: vault.server.env.PLAIN, SHORT: 'n3w' } };
  await post('servers', { spot: spot('pi', 'vault'), version: vault.version, server: changed });
  const text = read(files.pi!);
  assert.deepEqual(parse('x.json', text).mcpServers.vault, {
    command: 'npx', args: ['--fresh', '-y', 'vault', '--api-key', secrets[1], '--mode=fast', `--password=${secrets[4]}`], env: { SHORT: 'n3w', RENAMED: secrets[0] }, timeout: 60, enabled: true,
  });
  for (const kept of ['// of the team', '/* here */', '"timeout": 60, // of its own', `"web": { "url": "https://me:${secrets[4]}@`]) assert.ok(text.includes(kept), kept);

  const again = (await get('servers')).servers[0];
  const send = (server: unknown) => post('servers', { spot: spot('pi', 'vault'), version: again.version, server });
  assert.equal((await send({ ...again.server, env: { A: '••••••zz' } })).refused, 'dots');
  assert.equal((await send({ ...again.server, args: ['--name', '••••••ne'] })).refused, 'dots', 'it would be shown there the next time');
  assert.equal((await send({ ...again.server, command: '••••••ne' })).refused, 'dots');
  assert.equal((await post('servers', { spot: spot('pi', 'new'), version: null, server: vault.server })).refused, 'dots');
  assert.equal(read(files.pi!), text);
});

test('what looks like a secret is covered, and what does not stays to be read', () => {
  const shown = (args: string[]) => hide({ command: 'x', args }).shown.args;
  const open = ['-y', '@modelcontextprotocol/server-filesystem@2025.1.0', '/Users/a/node/v26.12.1/lib/node_modules/some-long-package-name/index2.js', '/nix/store/0c1l2v3n4b5m6k7j8h9g0f1d2s3a4p5o-node/bin/node', '--port=8080', '--tokenizer', '--api-key', '--mode', 'read-only', 'https://x.example/a/b?page=2', 'a b c'];
  assert.deepEqual(shown(open), open);
  for (const secret of ['ghp_abcdefghij1234567890', 'eyJhbGciOiJIUzI1NiJ9.e30.abc', '3f2504e0-4f89-41d3-9a0c-0305e82c3301', 'Zm9vYmFy/MTIzNDU2Nzg5MGFiY2RlZg=='])
    assert.ok(!shown([secret, `--x=${secret}`, `https://x.example/${secret}`])!.join().includes(secret.slice(0, -2)), secret);
  assert.deepEqual(shown(['--token', 'abc', 'Authorization: Bearer abc'])!.slice(1), ['••••••', 'Authorization: ••••••bc']);
  const shell = 'export A=1; API_KEY="abcdefgh" curl -H "Authorization: Bearer tokentoken" --password hunter22 ghp_abcdefghij1234567890 --page 2';
  assert.deepEqual(shown(['-c', shell])![1], 'export A=1; API_KEY="••••••gh" curl -H "Authorization: Bearer ••••••en" --password ••••••22 ••••••90 --page 2');
  assert.deepEqual(reveal({ command: 'x', args: [shown([shell])![0]!, 'more'] }, { command: 'x', args: ['new', shell] }).args, [shell, 'more']);
  const two = { command: 'x', env: { A: 'first-secret-ab', B: 'other-secret-ab' } };
  assert.throws(() => reveal({ command: 'x', env: { C: '••••••ab' } }, two), /dots/i, 'it could be either of them');
  assert.deepEqual(reveal({ command: 'x', env: { B: '••••••ab', A: '••••••ab' } }, two).env, { B: 'other-secret-ab', A: 'first-secret-ab' });
  assert.equal(without('no first-secret-ab here', two), 'no •••••• here');
});

test('a server changed meanwhile is not written over, and changes elsewhere in the file do not matter', async (t) => {
  const { write, read, get, post } = openHome(t);
  write(files.claude!, '{"numStartups": 1, "mcpServers": {"a": {"command": "x"}}}');
  const [line] = (await get('servers')).servers;
  write(files.claude!, '{"numStartups": 2, "mcpServers": {"a": {"command": "x"}}}');
  const { version } = await post('servers', { spot: spot('claude', 'a'), version: line.version, server: { command: 'y' } });
  assert.deepEqual(JSON.parse(read(files.claude!)), { numStartups: 2, mcpServers: { a: { command: 'y' } } });
  write(files.claude!, '{"mcpServers": {"a": {"command": "z"}}}');
  for (const server of [{ command: 'w' }, null]) assert.equal((await post('servers', { spot: spot('claude', 'a'), version, server })).refused, 'changed');
  assert.equal((await post('servers/ask', { spot: spot('claude', 'a'), version })).refused, 'changed');
  assert.equal((await post('servers', { spot: spot('claude', 'a'), version: null, server: { command: 'w' } })).refused, 'exists');
  assert.equal(read(files.claude!), '{"mcpServers": {"a": {"command": "z"}}}');
});

test('a server is switched and removed in the way of its agent', async (t) => {
  const { write, read, get, post, shop } = openHome(t);
  const before: Record<string, string> = {
    codex: '# top\n[mcp_servers.a]\ncommand = "x" # it\n\n[mcp_servers.a.tools.t]\nmode = "ask"\n\n[tui]\nb = 1\n',
    pi: '{"mcpServers": {"a": {"command": "x"}}}',
    opencode: '{"mcp": {"servers": {"a": {"type": "local", "command": ["x"]}}}}',
    antigravity: '{"mcpServers": {"a": {"command": "x"}}}',
  };
  for (const [agent, text] of Object.entries(before)) {
    write(files[agent]!, text);
    const line = async () => (await get('servers')).servers.find((one: any) => one.agent === agent);
    await post('turn', { kind: 'server', spot: spot(agent, 'a'), on: false });
    assert.equal((await line()).on, false, agent);
    await post('turn', { kind: 'server', spot: spot(agent, 'a'), on: true });
    const { on, version } = await line();
    assert.equal(on, true, agent);
    const { back } = await post('servers', { spot: spot(agent, 'a'), version, server: null });
    assert.equal(await line(), undefined, agent);
    await post('servers/back', { back });
    assert.equal((await line()).version, version, agent);
    assert.equal((await post('servers/back', { back })).refused, 'not-found', agent);
    await post('servers', { spot: spot(agent, 'a'), version, server: null });
  }
  assert.equal(read(files.codex!).trimEnd(), '# top\n\n[tui]\nb = 1');

  write(files.claude!, '{"mcpServers": {"a": {"command": "x"}}}');
  assert.equal((await post('turn', { kind: 'server', spot: spot('claude', 'a'), on: false })).refused, 'cannot');
  await post('turn', { project: 'shop', kind: 'server', spot: spot('claude', 'a'), on: false });
  assert.deepEqual(JSON.parse(read(files.claude!)).projects, { [shop]: { disabledMcpServers: ['a'] } });
  const [line] = (await get('servers?project=shop')).servers;
  assert.deepEqual([line.on, line.onlyHere], [false, true]);

  write('shop/.mcp.json', '{"mcpServers": {"team": {"command": "x"}}}');
  await post('turn', { project: 'shop', kind: 'server', spot: spot('claude', 'team', { side: 'project' }), on: false });
  assert.deepEqual(JSON.parse(read('shop/.claude/settings.local.json')), { disabledMcpjsonServers: ['team'] });
  assert.equal(read('shop/.mcp.json'), '{"mcpServers": {"team": {"command": "x"}}}');
});

test('servers of OpenCode 1 are read and changed where they stand', async (t) => {
  const { write, read, get, post } = openHome(t);
  write('home/.config/opencode/opencode.jsonc', '{"mcp": {"old": {"type": "local", "command": ["x", "y"], "enabled": false}, "timeout": 5, "servers": {"new": {"type": "remote", "url": "http://x"}}}}');
  const { servers } = await get('servers');
  assert.deepEqual(servers.map((one: any) => [one.name, one.place, one.on]), [['new', 0, true], ['old', 1, false]]);
  await post('turn', { kind: 'server', spot: spot('opencode', 'old', { place: 1 }), on: true });
  assert.equal(parse('x.json', read('home/.config/opencode/opencode.jsonc')).mcp.old.enabled, true);
});

test('a server is copied to another agent; what does not fit is named or refused', async (t) => {
  const { write, read, get, post, home } = openHome(t);
  write(files.opencode!, '{"mcp": {"servers": {"a": {"type": "local", "command": ["x", "--k", "{env:K}"], "environment": {"TOKEN": "{env:TOKEN}", "B": "s3cret-value"}, "pool": true}, "w": {"type": "remote", "url": "https://x/mcp", "headers": {"Authorization": "Bearer {env:T}", "X-A": "{env:A}"}}}}}');
  const copy = (name: string, agent: string, more = {}) => post('servers/copy', { project: 'shop', spot: spot('opencode', name), to: { agent, side: 'person', ...more } });
  assert.deepEqual((await copy('a', 'claude')).left, ['pool']);
  assert.deepEqual(JSON.parse(read(files.claude!)).mcpServers.a, { type: 'stdio', command: 'x', args: ['--k', '${K}'], env: { TOKEN: '${TOKEN}', B: 's3cret-value' } });
  await copy('w', 'codex');
  assert.deepEqual(parse('x.toml', read(files.codex!)).mcp_servers.w, { url: 'https://x/mcp', env_http_headers: { 'X-A': 'A' }, bearer_token_env_var: 'T' });
  assert.equal((await copy('a', 'codex')).refused, 'cannot', 'Codex fills nothing into an argument');
  const back = await post('servers/copy', { spot: spot('codex', 'w'), to: { agent: 'cursor', side: 'person' } });
  assert.equal(back.name, 'w');
  assert.deepEqual(JSON.parse(read(files.cursor!)).mcpServers.w.headers, { 'X-A': '${env:A}', Authorization: 'Bearer ${env:T}' });

  const shared = await copy('a', 'claude', { side: 'project', name: 'b' });
  assert.deepEqual([shared.shares, shared.name], [true, 'b']);
  write(files.claude!, '{"mcpServers": {"s": {"type": "sse", "url": "http://x"}}}');
  assert.equal((await post('servers/copy', { spot: spot('claude', 's'), to: { agent: 'pi', side: 'person' } })).refused, 'cannot');
  assert.ok(!existsSync(`${home}/.pi`));
});

test('fields of Codex that name a variable are read, kept and changed', async (t) => {
  const { write, read, get, post } = openHome(t);
  write(files.codex!, '[mcp_servers.a]\ncommand = "x"\nenv_vars = ["A", { name = "B", source = "remote" }]\nstartup_timeout_sec = 20\n');
  const [line] = (await get('servers')).servers;
  assert.deepEqual([line.server.env, line.more], [{ A: '${A}' }, ['startup_timeout_sec']]);
  await post('servers', { spot: spot('codex', 'a'), version: line.version, server: { command: 'x', env: { A: '${A}', C: '${C}' } } });
  assert.deepEqual(parse('x.toml', read(files.codex!)).mcp_servers.a, { command: 'x', env_vars: ['A', 'C', { name: 'B', source: 'remote' }], startup_timeout_sec: 20 });
});

test('a file that cannot be read is named, costs only its own servers, and is never written', async (t) => {
  const { write, read, get, post, home } = openHome(t);
  write(files.codex!, 'a = 1\ntoken = sk-secret-value\n');
  write(files.pi!, '{"mcpServers": {"a": {"command": "x"}, "odd": 5, "nothing": {}}}');
  const { servers, troubles } = await get('servers');
  assert.deepEqual(servers.map((one: any) => one.name), ['a']);
  assert.deepEqual(troubles, [{ agent: 'codex', side: 'person', file: `${home}/.codex/config.toml`, line: 2, text: `${home}/.codex/config.toml, line 2, cannot be read. Nothing was written.` }]);
  assert.equal((await post('servers', { spot: spot('codex', 'b'), version: null, server: { command: 'x' } })).refused, 'broken-file');
  assert.equal(read(files.codex!), 'a = 1\ntoken = sk-secret-value\n');
  for (const name of ['a b', '__proto__', 'a.b']) assert.equal((await post('servers', { spot: spot('pi', name), version: null, server: { command: 'x' } })).refused, 'bad-name');
  for (const server of [{}, { command: 'x', address: 'http://x' }]) assert.equal((await post('servers', { spot: spot('pi', 'n'), version: null, server })).refused, 'not-understood');
  assert.equal((await post('servers', { spot: spot('pi', 'n'), version: null, server: { command: 'x', shell: true } })).refused, 'not-understood');
  await post('servers', { spot: spot('claude', 'n'), version: null, server: { command: 'x' } });
  assert.equal(statSync(`${home}/.claude.json`).mode & 0o777, 0o600);
});
