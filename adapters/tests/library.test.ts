import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, test, type TestContext } from 'node:test';

import { newId } from '../../protocol/ids.ts';
import wantedSdk from '../claude/sdk.json' with { type: 'json' };
import { libraryAt, type Wanted } from '../library.ts';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cindertrack library ')));
after(() => fs.rmSync(root, { recursive: true, force: true }));

/** A registry with one package that wants 324 MB more, as the real one does. */
async function registry(t: TestContext, version: string) {
  const folder = path.join(root, newId());
  fs.mkdirSync(path.join(folder, 'package'), { recursive: true });
  const its = { name: '@maker/code', version, optionalDependencies: { '@maker/program': version } };
  fs.writeFileSync(path.join(folder, 'package/package.json'), JSON.stringify(its));
  fs.writeFileSync(path.join(folder, 'package/core.mjs'), `export const version = '${version}';`);
  execFileSync('tar', ['-czf', 'it.tgz', 'package'], { cwd: folder });
  const bytes = fs.readFileSync(path.join(folder, 'it.tgz'));
  const integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
  const asked: string[] = [];
  const server = createServer((request, response) => {
    asked.push(decodeURIComponent(request.url!));
    if (request.url!.endsWith('.tgz')) return void response.end(bytes);
    const tarball = `${address}/@maker/code/-/code-${version}.tgz`;
    response.setHeader('content-type', 'application/json').end(JSON.stringify({ name: its.name, 'dist-tags': { latest: version }, versions: { [version]: { ...its, dist: { tarball, integrity } } } }));
  }).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const wanted: Wanted = { name: its.name, version, integrity, bytes: bytes.length };
  return { address, asked, wanted };
}
/** Of a person who has set this registry for npm, in the file of npm. */
function person(address: string) {
  const home = path.join(root, `Café ${newId()}`);
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, '.npmrc'), `registry=${address}/\n`);
  return { PATH: process.env.PATH, HOME: home, npm_config_cache: path.join(home, 'cache') };
}
const withoutNpm = (address: string) => ({ PATH: '/nowhere', HOME: root, npm_config_registry: address });

test('it comes by the registry the person has set for npm, once, and without what it would like besides', async (t) => {
  const { address, asked, wanted } = await registry(t, '1.0.0');
  const place = path.join(root, newId());
  const library = libraryAt(place, wanted);
  assert.equal(library.isThere(), false);
  // The core and two runners in the same moment.
  const folders = await Promise.all([library.take(person(address)), libraryAt(place, wanted).take(person(address)), library.take(person(address))]);
  assert.equal(new Set(folders).size, 1);
  assert.equal((await import(path.join(folders[0]!, 'core.mjs'))).version, '1.0.0');
  assert.deepEqual(fs.readdirSync(place), [path.basename(folders[0]!)], 'nothing is left beside it');
  assert.equal(asked.some((one) => one.includes('program')), false, asked.join());
  const before = asked.length;
  await library.take(person('http://127.0.0.1:1'));
  assert.equal(asked.length, before);
});

test('without npm it is asked for directly; what is not exactly the wanted file is thrown away', async (t) => {
  const { address, wanted } = await registry(t, '1.0.0');
  const place = path.join(root, newId());
  await assert.rejects(libraryAt(place, { ...wanted, integrity: 'sha512-x' }).take(withoutNpm(address)), /not the @maker\/code 1\.0\.0/);
  assert.deepEqual(fs.readdirSync(place), []);
  assert.ok((await libraryAt(place, wanted).take(withoutNpm(address))).startsWith(place));
});

test('a new version is fetched before the old one goes, and while that cannot be the old one is used', async (t) => {
  const [old, fresh] = [await registry(t, '1.0.0'), await registry(t, '1.1.0')];
  const place = path.join(root, newId());
  const first = await libraryAt(place, old.wanted).take(withoutNpm(old.address));
  const next = libraryAt(place, fresh.wanted);
  assert.equal(next.isThere(), true, 'with the old one the agent can work');
  assert.equal(await next.take(withoutNpm('http://127.0.0.1:1')), first);
  const second = await next.take(withoutNpm(fresh.address));
  assert.notEqual(second, first);
  assert.ok(fs.existsSync(first), 'a chat that runs may still read from it');
  const longAgo = new Date(Date.now() - 40 * 24 * 60 * 60_000);
  fs.utimesSync(first, longAgo, longAgo);
  await next.take(withoutNpm(fresh.address));
  assert.equal(fs.existsSync(first), false);
});

test('with no way out it says what is missing and why, with npm and without', async () => {
  const wanted = { name: '@maker/code', version: '1.0.0', integrity: 'sha512-x', bytes: 1 };
  for (const environment of [person('http://127.0.0.1:1'), withoutNpm('http://127.0.0.1:1')])
    await assert.rejects(libraryAt(path.join(root, newId()), wanted).take(environment), /@maker\/code 1\.0\.0 could not be fetched: .*(?:ECONNREFUSED|Nothing answers at this address)/s);
});

test('the SDK that is fetched is the one these sources are written and tested with', () => {
  const lock = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../../package-lock.json'), 'utf8')).packages[`node_modules/${wantedSdk.name}`];
  assert.deepEqual([wantedSdk.version, wantedSdk.integrity], [lock.version, lock.integrity]);
});

/** Calls we make that the SDK may change or drop without a word: the first says so in its name, the others are missing from its types. */
const unsure = ['usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET', 'sendQueuedNow', 'cancelAsyncMessage', 'getSettings'];
/** The version with which somebody last did what the test below asks for. */
const lookedAt = '0.3.358';

test('what the SDK may drop without a word is there, and somebody has looked at it with this version', () => {
  const code = fs.readFileSync(path.join(import.meta.dirname, '../../node_modules', wantedSdk.name, 'sdk.mjs'), 'utf8');
  assert.deepEqual(unsure.filter((name) => !code.includes(`async ${name}(`)), [], 'these are gone from the SDK');
  assert.equal(wantedSdk.version, lookedAt, `This SDK is a new one. Search its changelog for ${unsure.join(', ')}. With a Claude plan signed in, see that Usage shows its limits. Then raise "lookedAt" here.`);
});
