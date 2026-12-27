// What is asked of an agent without a chat starts its program as seldom as it can: programs of our own note here each time they are started.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { adapterOf } from '../index.ts';

const programs = {
  codex: `
    if (words[0] === '--version') return console.log('codex-cli 9.9.9');
    onLine(({ id, method }) => id !== undefined && say({ id, result: {
      'account/read': { account: { type: 'chatgpt', email: 'me@example.com' }, requiresOpenaiAuth: true },
      'model/list': { data: [{ model: 'gpt-9-sol', displayName: 'GPT-9' }] },
    }[method] ?? {} }));`,
  pi: `
    if (words[0] === '--version') return console.log('9.9.9');
    if (words[0] === 'update') return;
    onLine(({ id, type }) => say({ type: 'response', id, success: true, data: type === 'get_state' ? { thinkingLevel: 'low' } : { models: [{ id: 'm', provider: 'house' }] } }));`,
};

for (const [name, code] of Object.entries(programs)) {
  test(`${name} is started once for who is signed in and for its models`, { skip: process.platform === 'win32' }, async (t) => {
    const folder = mkdtempSync(path.join(tmpdir(), 'cindertrack-heard-'));
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    writeFileSync(path.join(folder, name), `#!${process.execPath}
const words = process.argv.slice(2);
require('node:fs').appendFileSync(${JSON.stringify(path.join(folder, 'starts'))}, words.join(' ') + '\\n');
const say = (it) => process.stdout.write(JSON.stringify(it) + '\\n');
const onLine = (hear) => require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => hear(JSON.parse(line)));
(() => {${code}})();
`, { mode: 0o755 });
    const environment = { PATH: folder, HOME: folder, CODEX_HOME: folder, PI_CODING_AGENT_DIR: folder };
    const adapter = await adapterOf(name);
    const found = await adapter.find(environment);
    assert.deepEqual([found.version, found.signedIn, (await adapter.models(environment)).length], ['9.9.9', true, 1]);
    const starts = readFileSync(path.join(folder, 'starts'), 'utf8').trim().split('\n');
    const lasting = starts.filter((words) => /app-server|--mode rpc/.test(words));
    assert.deepEqual([lasting.length, starts.filter((words) => words === '--version').length], [1, 1], starts.join('\n'));
  });
}
