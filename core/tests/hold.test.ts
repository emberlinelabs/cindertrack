import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test, type TestContext } from 'node:test';
import { holdHome } from '../hold.ts';

const root = mkdtempSync(path.join(tmpdir(), 'cindertrack-hold-'));
after(() => rmSync(root, { recursive: true, force: true }));

/** Another process that holds the folder until it is killed. */
async function holder(t: TestContext, home: string) {
  const program = `import { holdHome } from ${JSON.stringify(path.join(import.meta.dirname, '../hold.ts'))};
    holdHome(${JSON.stringify(home)}, 'http://127.0.0.1:3010', 0); globalThis.gc(); console.log('held'); setInterval(() => {}, 1000);`;
  const child = spawn(process.execPath, ['--expose-gc', '--input-type=module', '-e', program], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => child.kill('SIGKILL'));
  await once(child.stdout, 'data');
  return child;
}

test('a folder is held by one core; the next one hears by which, also through a link', async (t) => {
  const home = path.join(root, 'one');
  const child = await holder(t, home);
  symlinkSync(home, path.join(root, 'link'));
  for (const name of [home, path.join(root, 'link')]) {
    assert.throws(() => holdHome(name, 'http://127.0.0.1:3011', 0), new RegExp(`process ${child.pid}, at http://127.0.0.1:3010`));
  }
  assert.deepEqual(readdirSync(home).sort(), ['core.json', 'core.lock'], 'who comes too late leaves nothing');
  child.kill('SIGKILL');
  await once(child, 'exit');
  holdHome(home, 'http://127.0.0.1:3011', 0)();
});

test('let go, it can be held again, also by the same process', () => {
  const home = path.join(root, 'two');
  const letGo = holdHome(home, 'http://127.0.0.1:1', 0);
  assert.throws(() => holdHome(home, 'http://127.0.0.1:1', 0), new RegExp(`process ${process.pid}`));
  assert.throws(() => holdHome(home, 'http://127.0.0.1:1', 0), /already works/, 'who was turned away has not let go for the first one');
  letGo();
  holdHome(home, 'http://127.0.0.1:1', 0)();
});

test('a data folder that cannot be written says which it is and what to do', (t) => {
  const top = mkdtempSync(path.join(tmpdir(), 'cindertrack-hold-'));
  t.after(() => rmSync(top, { recursive: true, force: true }));
  writeFileSync(path.join(top, 'file'), '');
  assert.throws(() => holdHome(path.join(top, 'file'), 'http://127.0.0.1:3010', 0), /cannot write its data folder .*file: .*CINDERTRACK_HOME/);
});
