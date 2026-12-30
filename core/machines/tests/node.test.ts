import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { bringNode, buildFor, nodes, runsUs, type Nodes, type System } from '../node.ts';

const linux: System = { os: 'Linux', processor: 'x86_64', bits: 64, libc: 'glibc 2.39', hasCpp: false, release: '' };
const mac: System = { os: 'Darwin', processor: 'arm64', bits: 64, libc: '', hasCpp: false, release: '15.1' };

test('a computer gets the official build for its system and processor, or the reason why there is none', () => {
  const fits = (system: Partial<System>, of = linux) => {
    const build = buildFor({ ...of, ...system }, nodes);
    return typeof build === 'string' ? build : build.file.replace(/^node-v[\d.]+-|\.tar\.gz$/g, '');
  };
  assert.equal(fits({}), 'linux-x64');
  assert.equal(fits({ processor: 'aarch64' }), 'linux-arm64');
  assert.equal(fits({ libc: 'glibc 2.28' }), 'linux-x64');
  assert.equal(fits({ libc: 'ldd (Ubuntu GLIBC 2.39-0ubuntu8) 2.39' }), 'linux-x64');
  assert.equal(fits({}, mac), 'darwin-arm64');
  assert.equal(fits({ processor: 'x86_64', release: '13.5' }, mac), 'darwin-x64');
  // Alpine: its makers build for one processor only.
  assert.equal(fits({ libc: 'musl libc (x86_64)', hasCpp: true }), 'linux-x64-musl');
  assert.equal(fits({ libc: 'musl libc (aarch64)', hasCpp: true, processor: 'aarch64' }), 'musl');
  assert.equal(fits({ libc: 'musl libc (x86_64)' }), 'musl', 'it would not start');
  assert.equal(fits({ libc: 'glibc 2.17' }), 'old');
  assert.equal(fits({ release: '12.7.6' }, mac), 'old');
  assert.equal(fits({ release: '13.4' }, mac), 'old');
  // A processor with 64 bits under a system with 32, as on many a Raspberry Pi.
  assert.equal(fits({ processor: 'aarch64', bits: 32 }), 'unknown');
  for (const processor of ['riscv64', 'armv7l', '']) assert.equal(fits({ processor }), 'unknown', processor);
  assert.equal(fits({ os: 'FreeBSD' }), 'unknown');
  // What does not say what it is built on is not guessed at.
  assert.equal(fits({ libc: '' }), 'unknown');
});

test('each build that can be sent has its sum and its size', () => {
  const systems = [linux, { ...linux, processor: 'aarch64' }, { ...linux, libc: 'musl libc', hasCpp: true }, mac, { ...mac, processor: 'x86_64' }];
  for (const system of systems) {
    const build = buildFor(system, nodes);
    assert.ok(typeof build === 'object');
    assert.match(build.sum, /^[0-9a-f]{64}$/, build.file);
    assert.ok(build.bytes > 40e6 && build.bytes < 80e6, build.file);
  }
});

test('Node 24 and newer runs us', () => {
  assert.deepEqual(['24.0.0', '26.1.0', '22.19.0', '9.0.0', 'x', null].map(runsUs), [true, true, false, false, false, false]);
});

const text = Buffer.alloc(300_000, 'node');
/** Its makers' server, with one build. */
async function makers(t: TestContext, answer: RequestListener = (_, response) => void response.writeHead(200, { 'content-length': text.length }).end(text)) {
  const folder = mkdtempSync(path.join(tmpdir(), 'ct-node-'));
  const asked: string[] = [];
  const server = createServer((request, response) => (asked.push(request.url!), answer(request, response))).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const file = 'node-v24.1.0-linux-x64.tar.gz';
  const its: Nodes = { version: 'v24.1.0', sums: { [file]: createHash('sha256').update(text).digest('hex') }, bytes: { [file]: text.length } };
  const build = buildFor(linux, its);
  assert.ok(typeof build === 'object');
  const environment = { NODEJS_ORG_MIRROR: `http://127.0.0.1:${(server.address() as AddressInfo).port}/dist` };
  return { folder, asked, bring: (told: (done: number) => void = () => {}) => bringNode(build, path.join(folder, 'it'), environment, told) };
}

test('a build is fetched once, whole and as its makers list it', async (t) => {
  const { folder, asked, bring } = await makers(t);
  const its = path.join(folder, 'it');
  writeFileSync(its, 'one of an earlier version');
  const told: number[] = [];
  await bring((done) => told.push(done));
  assert.deepEqual(readFileSync(its), text);
  assert.equal(told.at(-1), text.length);
  assert.deepEqual(readdirSync(folder), ['it']);
  await bring();
  assert.deepEqual(asked, ['/dist/v24.1.0/node-v24.1.0-linux-x64.tar.gz']);
});

test('of a build that is another one, too long, cut off or not there nothing is left', async (t) => {
  const answers: [RequestListener, RegExp][] = [
    [(_, response) => void response.end(Buffer.alloc(text.length, 'evil')), /not the Node v24\.1\.0 we know/],
    [(_, response) => void response.end(Buffer.concat([text, text])), /larger than it should be/],
    [(_, response) => void (response.writeHead(200, { 'content-length': text.length }), response.write(text.subarray(0, 1000), () => response.destroy())), /could not be fetched/],
    [(_, response) => void response.writeHead(404).end(), /could not be fetched.*404/],
  ];
  for (const [answer, why] of answers) {
    const { folder, bring } = await makers(t, answer);
    await assert.rejects(bring(), why);
    assert.deepEqual(readdirSync(folder), []);
  }
});
