import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { portsUnder } from '../ports.ts';

test('the ports of a project are those of programs started in its folder', async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'ports-'));
  for (const name of ['one/deep', 'one-more']) mkdirSync(path.join(folder, name), { recursive: true });
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const code = `const s = require('node:http').createServer().listen(0, '127.0.0.1', () => console.log(s.address().port))`;
  const start = async (cwd: string) => {
    const child = spawn(process.execPath, ['-e', code], { cwd, stdio: ['ignore', 'pipe', 'inherit'] });
    t.after(() => child.kill());
    const [port] = await once(child.stdout, 'data');
    return Number(port);
  };
  const mine = await start(path.join(folder, 'one/deep'));
  await start(path.join(folder, 'one-more'));
  assert.deepEqual(await portsUnder([path.join(folder, 'one')], folder), [mine]);
  assert.deepEqual(await portsUnder([path.join(folder, 'nowhere')], folder), []);
});
