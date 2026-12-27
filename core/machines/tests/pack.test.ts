import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { packOf } from '../pack.ts';

const folder = mkdtempSync(path.join(tmpdir(), 'cindertrack-pack-'));
after(() => rmSync(folder, { recursive: true, force: true }));

test('an app that was unpacked is packed again without what was installed beside it; sources alone are nothing to send', async () => {
  const app = path.join(folder, 'node_modules/cindertrack');
  mkdirSync(path.join(app, 'node_modules/ws'), { recursive: true });
  mkdirSync(path.join(app, 'dist'));
  for (const file of ['cindertrack.mjs', 'package.json', 'dist/main.js', 'node_modules/ws/index.js']) writeFileSync(path.join(app, file), '');
  const pack = packOf('2.0.0', folder, null, app)!;
  const names = execFileSync('tar', ['-tzf', await pack.file()], { encoding: 'utf8' }).trim().split('\n').filter((name) => !name.endsWith('/')).sort();
  assert.deepEqual(names, ['cindertrack/cindertrack.mjs', 'cindertrack/dist/main.js', 'cindertrack/package.json']);

  mkdirSync(path.join(app, 'core'));
  assert.equal(packOf('2.0.0', folder, null, app), null);
  const beside = path.join(app, 'cindertrack-2.0.0.tgz');
  writeFileSync(beside, '');
  assert.equal(await packOf('2.0.0', folder, null, app)!.file(), beside);
  assert.equal(packOf('2.0.0', folder, beside)!.version, '2.0.0');
  assert.equal(packOf('2.0.0', folder, path.join(app, 'package.json')), null);
});
