import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lineOf, wordsOf } from '../../../protocol/shell-words.ts';
import { readPasted } from '../pasted.ts';

const github = { command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'], env: { GITHUB_TOKEN: 'x' } };

test('settings of any agent are read, whole or a piece of them', () => {
  const entry = '"github": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-github"], "env": { "GITHUB_TOKEN": "x" } }';
  for (const text of [`{ "mcpServers": { ${entry} } }`, `{ "servers": { ${entry}, } } // of an editor`, `{ ${entry} }`, entry, `\`\`\`json\n{"mcpServers":{${entry}}}\n\`\`\``]) {
    assert.deepEqual(readPasted(text), [{ name: 'github', server: github }], text);
  }
  assert.deepEqual(readPasted('{ "mcp": { "gh": { "type": "local", "command": ["npx", "-y", "gh"], "environment": { "A": "{env:B}" } } } }'), [
    { name: 'gh', server: { command: 'npx', args: ['-y', 'gh'], env: { A: '${B}' } } },
  ]);
  assert.deepEqual(readPasted('[mcp_servers.docs]\nurl = "https://docs.example/mcp"\nbearer_token_env_var = "DOCS"'), [
    { name: 'docs', server: { address: 'https://docs.example/mcp', headers: { Authorization: 'Bearer ${DOCS}' } } },
  ]);
  assert.deepEqual(readPasted('{ "command": "uvx", "args": ["mcp-server-time"] }'), [{ name: 'time', server: { command: 'uvx', args: ['mcp-server-time'] } }]);
  assert.equal(readPasted('{ "a": { "httpUrl": "https://a.example" }, "b": { "command": "b" } }').length, 2);
});

test('so is the command that adds one, the command of the server itself, and an address', () => {
  assert.deepEqual(readPasted('$ claude mcp add -s user -e GITHUB_TOKEN=x github -- npx -y @modelcontextprotocol/server-github'), [{ name: 'github', server: github }]);
  assert.deepEqual(readPasted('claude mcp add --transport sse linear https://mcp.linear.app/sse --header "X-Team: red"'), [
    { name: 'linear', server: { address: 'https://mcp.linear.app/sse', stream: 'sse', headers: { 'X-Team': 'red' } } },
  ]);
  assert.deepEqual(readPasted('claude mcp add playwright npx @playwright/mcp@latest --headless'), [{ name: 'playwright', server: { command: 'npx', args: ['@playwright/mcp@latest', '--headless'] } }]);
  assert.deepEqual(readPasted('codex mcp add docs --url https://docs.example/mcp'), [{ name: 'docs', server: { address: 'https://docs.example/mcp' } }]);
  assert.deepEqual(readPasted(`claude mcp add-json time '{"command":"uvx",\n"args":["mcp-server-time"]}'`), [{ name: 'time', server: { command: 'uvx', args: ['mcp-server-time'] } }]);
  assert.deepEqual(readPasted('GITHUB_TOKEN=x npx -y \\\n  @modelcontextprotocol/server-github'), [{ name: 'github', server: github }]);
  const names = ['npx @playwright/mcp@latest', 'https://mcp.sentry.dev/mcp', 'docker run -i --rm ghcr.io/github/github-mcp-server', 'uvx mcp-server-fetch', 'http://127.0.0.1:3000/mcp', 'npx -y notion-mcp'];
  assert.deepEqual(names.map((text) => readPasted(text)[0]?.name), ['playwright', 'sentry', 'github', 'fetch', 'local', 'notion']);
});

test('what is no server gives none', () => {
  for (const text of ['', 'Install it first', '{ "name": "x" }', '"open quote', 'npx "open']) assert.deepEqual(readPasted(text), [], text);
});

test('a line gives its words, and the words the same line again', () => {
  for (const words of [['npx', '-y', 'some server'], ['a"b', "it's", '\\', '', 'x\\"y'], ['--key=••••••ab'], ['two\nlines']]) assert.deepEqual(wordsOf(lineOf(words)), words);
  assert.deepEqual(wordsOf(`a 'b c'd "e \\"f\\" \\n" g\\ h`), ['a', 'b cd', 'e "f" \\n', 'g h']);
  assert.equal(wordsOf('a "b'), null);
});

test('half a piece of JSON is refused with a word, and its words are no command', () => {
  for (const text of ['{"mcpServers": ', '{"mcpServers": {"a": {"command": "npx"}', '```json\n{ mcp: \n```']) assert.throws(() => readPasted(text), { code: 'broken-json' }, text);
  assert.deepEqual(readPasted('{"theme": "dark"}'), []);
});
