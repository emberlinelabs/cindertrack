import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { test } from 'node:test';
import { zipOf } from '../zip.ts';
import { accented, openProject, refused } from './help.ts';

test('a folder as an archive: everything in it but what Git ignores, and what could not be read is named', { skip: process.platform === 'win32' }, async (t) => {
  const text = 'many café '.repeat(100_000);
  const { places, folder, top, git } = openProject(t, { '.gitignore': 'out\n', 'd/out': 'x', 'd/big.txt': text, 'd/run.sh': '#!/bin/sh', 'd/none': '', [`d/deep/${accented}`]: 'é', 'd/shut': 'x', 'other.txt': '' });
  git('init', '-q');
  symlinkSync('big.txt', path.join(folder, 'd/link'));
  symlinkSync(path.join(top, 'secret.txt'), path.join(folder, 'd/secret'));
  chmodSync(path.join(folder, 'd/run.sh'), 0o755);
  chmodSync(path.join(folder, 'd/shut'), 0);
  const room = await places.room(folder);
  const { name, stream } = await zipOf(places, await places.at(room, 'd'));
  assert.equal(name, 'd.zip');
  writeFileSync(path.join(top, 'd.zip'), Buffer.concat(await (stream as Readable).toArray()));

  // Python and unzip each read archives in their own way.
  execFileSync('unzip', ['-tq', path.join(top, 'd.zip')]);
  mkdirSync(path.join(top, 'un'));
  execFileSync('python3', ['-I', '-c', 'import sys, zipfile; z = zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; z.extractall(sys.argv[2])', path.join(top, 'd.zip'), path.join(top, 'un')]);
  const un = path.join(top, 'un/d');
  assert.deepEqual(readdirSync(un).sort(), ['NOT IN THIS ARCHIVE.txt', 'big.txt', 'deep', 'link', 'none', 'run.sh'].sort());
  assert.ok(readFileSync(path.join(un, 'big.txt'), 'utf8') === text && readFileSync(path.join(un, 'link'), 'utf8') === text);
  assert.equal(readdirSync(path.join(un, 'deep'))[0]!.normalize('NFC'), accented);
  assert.ok(statSync(path.join(top, 'd.zip')).size < text.length / 10);
  const left = readFileSync(path.join(un, 'NOT IN THIS ARCHIVE.txt'), 'utf8');
  assert.match(left, /^d\/secret: .*outside/m);
  if (process.getuid!() !== 0) assert.match(left, /^d\/shut: /m);
  assert.doesNotMatch(left, /big|out:/);
});

test('too much is refused before anything is sent', async (t) => {
  const { places, folder } = openProject(t, { a: 'xxx', b: 'xxx', c: 'xxx' });
  const room = await places.room(folder);
  await refused(zipOf(places, await places.at(room, ''), { files: 2 }), 'too-large');
  await refused(zipOf(places, await places.at(room, ''), { bytes: 8 }), 'too-large');
  await refused(zipOf(places, await places.at(room, 'a')), 'not-a-folder');
});
