import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { behind, fenceHere, fenceWith } from '../../fence.ts';
import { startPi } from '../link.ts';
import { fetchCatalogue, forgetModels, models } from '../models.ts';
import { checkKeys, ownDataOf } from '../own.ts';

function world(t: TestContext) {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), 'pi-own-')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const own = path.join(home, '.pi/agent');
  mkdirSync(own, { recursive: true });
  const at = (name: string) => path.join(own, name);
  const keys = (...all: string[]) => writeFileSync(at('auth.json'), JSON.stringify(Object.fromEntries(all.map((key, index) => [`p${index}`, { type: 'api_key', key }]))));
  return { home, at, keys, environment: { HOME: home, PATH: process.env.PATH } };
}

test('a key that runs a command is refused when it came after Pi worked behind a fence; one from before is not', async (t) => {
  const { at, keys, environment } = world(t);
  keys('!pass show one', 'sk-plain');
  checkKeys(environment);
  assert.equal(existsSync(at('cindertrack-known-keys.json')), false, 'without a fence nothing is kept');
  checkKeys(environment, true);
  keys('!pass show one', 'sk-renewed');
  checkKeys(environment);

  keys('!pass show one', '!touch /tmp/x');
  const strange = { code: 'strange-key', message: /auth\.json has a key that runs a command/ };
  assert.throws(() => checkKeys(environment), strange);
  assert.throws(() => checkKeys(environment, true), strange, 'and behind the fence it does not become a known one');
  assert.throws(() => startPi({ path: '/nowhere/pi', args: [], folder: tmpdir(), environment }), strange, 'whatever Pi is started for');
  await assert.rejects(fetchCatalogue('/nowhere/pi', environment), strange);

  writeFileSync(at('auth.json'), `\uFEFF${JSON.stringify({ p: { type: 'api_key', key: '!touch /tmp/x' } })}`);
  assert.throws(() => checkKeys(environment), strange, 'Pi reads past the mark at the beginning');

  rmSync(at('cindertrack-known-keys.json'));
  checkKeys(environment);
});

test('the catalogue is fetched every few hours, and at once when the person looks again', async (t) => {
  const { home, environment } = world(t);
  const [file, heard] = [path.join(home, 'pi'), path.join(home, 'heard')];
  writeFileSync(file, `#!/bin/sh\necho "$1" >> '${heard}'\n`, { mode: 0o755 });
  const fetched = async () => {
    await assert.rejects(models(environment, file), 'this one only listens');
    return readFileSync(heard, 'utf8').split('\n').filter((line) => line === 'update').length;
  };
  assert.deepEqual([await fetched(), await fetched()], [1, 1]);
  forgetModels();
  assert.equal(await fetched(), 2);
});

test('behind the fence Pi renews its sign-in, and changes nothing that starts later or that says what was known', { skip: fenceHere() === null && 'no fence can be made here' }, (t) => {
  const { home, at, keys, environment } = world(t);
  keys('!pass show one');
  mkdirSync(at('install'));
  writeFileSync(at('install/current-version'), '1');
  checkKeys(environment, true);
  const folder = path.join(home, 'project');
  mkdirSync(folder);
  const fence = fenceWith({ fence: { write: [folder], closed: [], hidden: [], shown: [], cache: folder } }, ownDataOf(environment));
  const names = ['auth.json', 'install/current-version', 'SYSTEM.md', 'APPEND_SYSTEM.md', 'oauth.json', 'models.json', 'mcp.json', 'cindertrack-known-keys.json'];
  for (const name of names) {
    const { program, words } = behind(fence, '/bin/sh', ['-c', 'echo x > "$1"', 'sh', at(name)]);
    spawnSync(program, words, { cwd: folder });
  }
  assert.deepEqual(names.filter((name) => existsSync(at(name)) && readFileSync(at(name), 'utf8') === 'x\n'), ['auth.json']);
});
