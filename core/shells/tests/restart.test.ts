// The whole core as a process, killed and started again, with shells that go on; and how much memory a flood costs.
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { signal } from '../../../adapters/processes.ts';
import { noteIn } from '../../../shells/socket.ts';
import type { DoorNote } from '../../main.ts';
import type { ShellLine } from '../../../protocol/shells.ts';
import { until } from '../../tests/house.ts';
import { endShells, keeperOfBefore, newHome, noteOf, Window } from './help.ts';

const home = newHome();
const data = path.join(home, 'data');
const cores: ChildProcess[] = [];
after(() => {
  for (const core of cores) core.kill('SIGKILL');
  endShells(data);
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

let token = '';
async function startCore() {
  // One data folder, one core.
  const before = cores.at(-1);
  if (before && before.exitCode === null && before.signalCode === null) {
    before.kill('SIGKILL');
    await once(before, 'exit');
  }
  const core = spawn(process.execPath, [path.join(import.meta.dirname, '../../main.ts')], {
    env: { ...process.env, CINDERTRACK_PORT: '0', CINDERTRACK_HOME: data },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  cores.push(core);
  await once(core.stdout!, 'data');
  const { address, secret } = JSON.parse(readFileSync(path.join(data, 'door.json'), 'utf8')) as DoorNote;
  const ask = async (where: string, method = 'GET', body?: object, bearer = token) => {
    const response = await fetch(address + where, { method, headers: { authorization: `Bearer ${bearer}` }, body: body && JSON.stringify(body) });
    assert.equal(response.status, 200, where);
    return response.json();
  };
  if (!token) {
    const { code } = await ask('/api/codes', 'POST', undefined, secret);
    ({ token } = await ask('/api/pair', 'POST', { code }));
  }
  return { core, address, ask };
}

test('a program goes on while the core is killed; the same shells are there again, with nothing missing, nothing twice, and take keys', async () => {
  const first = await startCore();
  const { id, name } = (await first.ask('/api/shells', 'POST', { projectId: null, name: 'counter' })) as ShellLine;
  const seen = new Window(first.address, token, id);
  await seen.shows('> ');
  seen.type('n=0; while :; do echo "<$n>"; n=$((n+1)); sleep 0.01; done\r');
  await seen.shows('<20>');
  const { pid } = noteOf(data);
  first.core.kill('SIGKILL');
  await until(() => seen.closed !== null);

  const second = await startCore();
  const [line] = (await second.ask('/api/shells')) as ShellLine[];
  assert.deepEqual([line!.id, line!.name, line!.state, noteOf(data).pid], [id, name, 'running', pid]);
  const back = new Window(second.address, token, id, seen.place);
  assert.equal((await back.joined()).reset, false);
  const all = () => Buffer.concat([...seen.bytes, ...back.bytes]).toString();
  const last = () => Number(all().match(/<\d+>/g)!.at(-1)!.slice(1, -1));
  const then = last();
  await until(() => last() > then + 50);
  back.type('\x03');
  back.type('echo sti""ll\r');
  await back.shows('\nstill');
  const counted = all().match(/<\d+>/g)!.map((text) => Number(text.slice(1, -1)));
  assert.deepEqual(counted, counted.map((_, n) => n));
  await second.ask(`/api/shells/${id}?force=1`, 'DELETE');
  // Two of them never work with the same data, so the next test could not begin its own.
  second.core.kill('SIGKILL');
  await once(second.core, 'exit');
});

test('after an update shells of before go on beside new ones, also when the core is killed in between', async () => {
  // The core of the test before is gone, and with it the process of its last shell.
  await until(() => !existsSync(noteIn(path.join(data, 'shells'))), 'nobody keeps shells');
  const pid = await keeperOfBefore(data, 0, [{ projectId: null, name: 'of before', folder: home }]);
  const first = await startCore();
  const fresh = (await first.ask('/api/shells', 'POST', { projectId: null, name: 'new' })) as ShellLine;
  first.core.kill('SIGKILL');
  const { ask, address } = await startCore();
  const both = (await ask('/api/shells')) as ShellLine[];
  assert.deepEqual(both.map(({ name, state }) => `${name} ${state}`), ['of before running', 'new running']);
  assert.deepEqual([both[1]!.id, both[1]!.pid, noteOf(data).pid], [fresh.id, fresh.pid, pid]);
  for (const { id, name } of both) {
    const seen = new Window(address, token, id);
    await seen.joined();
    seen.type(`echo "${name}"-$((1+1))\r`);
    await seen.shows(`${name}-2`);
    await seen.leave();
    await ask(`/api/shells/${id}?force=1`, 'DELETE');
  }
  await until(() => !signal(pid, 0), 'the process of before is gone');
});

const memoryOf = (pid: number) => Number(execFileSync('ps', ['-o', 'rss=', '-p', String(pid)]).toString()) / 1024;

test('100 MB of output for a slow window: the program waits, neither process grows by 100 MB, and nothing is missing', { timeout: 120_000 }, async () => {
  const { core, address, ask } = await startCore();
  const { id } = (await ask('/api/shells', 'POST', { projectId: null })) as ShellLine;
  const seen = new Window(address, token, id);
  await seen.shows('> ');
  const pids = [core.pid!, noteOf(data).pid];
  const before = pids.map(memoryOf);
  const most = [...before];
  seen.type("stty raw; yes '0123456789012345678901234567890123456789012345678901234567890123456789012345678' | head -c 104857600; stty sane; echo do\"\"ne\r");
  await seen.shows('echo');
  seen.draws = false;

  let counted = 0;
  let largest = 0;
  let tail = '';
  let rest = '';
  while (!tail.includes('done\r')) {
    // It draws only once nothing more comes: as slow as can be.
    let had = -1;
    while (had !== seen.length) {
      had = seen.length;
      await Promise.all(pids.map((pid, n) => (most[n] = Math.max(most[n]!, memoryOf(pid)))));
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    const bytes = Buffer.concat(seen.bytes);
    seen.bytes = [];
    // An end of a line may be cut in two.
    const text = rest + bytes.toString('latin1');
    counted += text.split('78\n').length - 1;
    rest = text.slice(-2);
    largest = Math.max(largest, bytes.length);
    if (bytes.length > 0) tail = (tail + bytes.toString()).slice(-200);
    seen.say({ type: 'read', at: seen.place!.at });
  }
  assert.equal(counted, 104857600 / 80);
  assert.ok(largest < 2 * 1024 * 1024, `${largest} bytes without a word from the window`);
  for (const [n, name] of ['core', 'shells'].entries()) assert.ok(most[n]! - before[n]! < 100, `${name}: ${before[n]} MB, then ${most[n]} MB`);
  console.log(`core ${before[0]!.toFixed(0)} to ${most[0]!.toFixed(0)} MB, shells ${before[1]!.toFixed(0)} to ${most[1]!.toFixed(0)} MB`);
  await ask(`/api/shells/${id}?force=1`, 'DELETE');
});
