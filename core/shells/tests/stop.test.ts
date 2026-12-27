import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { signal } from '../../../adapters/processes.ts';
import type { Listening } from '../../../protocol/shells.ts';
import { portsUnder } from '../../browser/ports.ts';
import { openHouse, until, type House } from '../../tests/house.ts';

const skip = process.platform === 'win32' && 'nobody can tell there';
let house: House;
let token: string;
let work: string;
const begun: ChildProcess[] = [];
before(async () => {
  house = await openHouse();
  token = (await house.pair()).token;
  work = path.join(house.folder, 'work');
  mkdirSync(work);
  house.addChat('c', { folder: work });
});
after(() => {
  for (const { pid } of begun) signal(-pid!, 'SIGKILL');
  house.close();
});

/** A server that does not end when it is asked to, with a helper of its own; `outer` works in this folder and begins it. */
const server = `process.on('SIGTERM', () => {}); const helper = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
  require('node:http').createServer().listen(0, '127.0.0.1', function () { console.log([this.address().port, process.pid, helper.pid].join(' ')); });`;
async function begin(outer: string): Promise<{ outer: number; port: number; pid: number; helper: number }> {
  const code = `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(server)}], { cwd: ${JSON.stringify(work)}, stdio: 'inherit' }); setInterval(() => {}, 1000);`;
  const child = spawn(process.execPath, ['-e', code], { cwd: outer, detached: true, stdio: ['ignore', 'pipe', 'inherit'] });
  begun.push(child);
  let said = '';
  child.stdout!.on('data', (bytes) => (said += String(bytes)));
  await until(() => said.includes('\n'), 'the server');
  const [port, pid, helper] = said.trim().split(' ').map(Number) as [number, number, number];
  return { outer: child.pid!, port, pid, helper };
}
const list = async () => (await house.ask('/api/projects/p/ports?chat=c', { token })).body as Listening[];
const stop = async (body: { port: number; pid: number }, chat = '?chat=c') => {
  const answer = await house.ask(`/api/projects/p/ports/stop${chat}`, { method: 'POST', token, body });
  return answer.status === 200 ? 'stopped' : answer.body.error.code;
};
const lives = (...pids: number[]) => pids.map((pid) => signal(pid, 0));

test('what listens is stopped with its job, also when it does not want to; a number that is not the one that was seen stops nothing', { skip }, async () => {
  const { outer, port, pid, helper } = await begin(work);
  assert.deepEqual((await list()).map((one) => [one.port, one.pid]), [[port, pid]]);
  assert.deepEqual([await stop({ port, pid: helper }), await stop({ port: port === 1 ? 2 : 1, pid }), await stop({ port, pid: process.pid })], ['changed', 'changed', 'changed']);
  assert.deepEqual(lives(outer, pid, helper), [true, true, true]);
  assert.equal(await stop({ port, pid }), 'stopped');
  // The outermost one is ours to bury, so its number is still there for a moment.
  await until(() => lives(outer, pid, helper).every((one) => !one), 'all of them gone');
  assert.deepEqual(await list(), []);
});

test('only servers of the project are listed: not what an agent listens on, and a name alone says nothing', { skip }, async () => {
  const code = "require('node:http').createServer().listen(0, '127.0.0.1', function () { console.log([this.address().port, process.pid].join(' ')); });";
  const fileAt = (...at: string[]) => { const file = path.join(house.folder, ...at); mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, code); return file; };
  /** `above`: what has begun it. */
  const start = async (...words: string[]) => {
    const line = `require('node:child_process').spawn(${JSON.stringify(words[0])}, ${JSON.stringify(words.slice(1))}, { stdio: 'inherit' }); setInterval(() => {}, 1000);`;
    const child = spawn(process.execPath, ['-e', line], { cwd: work, detached: true, stdio: ['ignore', 'pipe', 'inherit'] });
    begun.push(child);
    let said = '';
    child.stdout!.on('data', (bytes) => (said += String(bytes)));
    await until(() => said.includes('\n'), 'the server');
    return { above: child.pid!, port: Number(said.split(' ')[0]) };
  };
  // The service that an agent leaves behind has no runner above it.
  const program = path.join(house.folder, 'bin/opencode');
  mkdirSync(path.dirname(program));
  symlinkSync(process.execPath, program);
  await start(program, fileAt('service.cjs'));
  const agent = await start(process.execPath, fileAt('agent.cjs'));
  mkdirSync(path.join(house.folder, 'home/run/r'), { recursive: true });
  writeFileSync(path.join(house.folder, 'home/run/r/state.json'), JSON.stringify({ pid: agent.above }));
  const pages = [await start(process.execPath, fileAt('work/server.cjs')), await start(process.execPath, fileAt('work/opencode.cjs'))].map(({ port }) => port).sort();
  assert.deepEqual((await list()).map(({ port }) => port).sort(), pages);
  assert.deepEqual((await portsUnder([work], path.join(house.folder, 'home'))).sort(), pages);
  rmSync(path.join(house.folder, 'home/run/r'), { recursive: true });
  for (const { pid } of begun.splice(1)) signal(-pid!, 'SIGKILL');
  while ((await list()).length > 0);
});

test('somebody from outside in the same job stays, and so does an agent', { skip }, async () => {
  const mixed = await begin(house.folder);
  assert.equal(await stop(mixed), 'stopped');
  await until(() => lives(mixed.pid, mixed.helper).every((one) => !one), 'the server and its helper gone');
  assert.deepEqual(lives(mixed.outer), [true]);

  // What a runner has begun without a shell between is its agent.
  const agent = await begin(work);
  mkdirSync(path.join(house.folder, 'home/run/r'), { recursive: true });
  writeFileSync(path.join(house.folder, 'home/run/r/state.json'), JSON.stringify({ pid: agent.outer }));
  assert.deepEqual(await list(), []);
  assert.equal(await stop(agent), 'guarded');
  assert.deepEqual(lives(agent.pid, agent.outer), [true, true]);
  rmSync(path.join(house.folder, 'home/run/r'), { recursive: true });
});
