// The core that is measured, with agents that work: in a home of its own, on a port of its own, without any agent of whoever runs it.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { programAt } from '../../built.mjs';
import { endRunners, readJson, until } from '../../core/chats/tests/world.ts';
import { Reader } from '../../core/tests/house.ts';
import { newId } from '../../protocol/ids.ts';
import type { Action } from '../../protocol/wire.ts';
import type { StateFile } from '../../runner/life.ts';

export type Measured = Awaited<ReturnType<typeof startCore>>;

/** `way`: another address it is reached at. */
export async function startCore(folder: string, way: string) {
  const at = (...names: string[]) => path.join(folder, ...names);
  for (const name of ['bin', 'person']) mkdirSync(at(name), { recursive: true });
  symlinkSync(process.execPath, at('bin/node'));
  // Without it the core would ask that of the owner of this computer.
  writeFileSync(at('bin/tailscale'), `#!/bin/sh\necho '{"BackendState":"Stopped"}'\n`, { mode: 0o755 });
  writeFileSync(at('script.json'), JSON.stringify({
    work: [{ type: 'turn-began', turnId: 't{n}' }, { step: 'person' }, { step: 'flow', everyMs: 1000 / 30, until: at('enough') }, { type: 'turn-over', turnId: 't{n}', how: 'done' }],
  }));
  const began = performance.now();
  const core = spawn(process.execPath, [`--import=${pathToFileURL(path.join(import.meta.dirname, 'watch.mjs')).href}`, programAt('core/main')], {
    env: {
      PATH: `${at('bin')}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: at('person'), SHELL: '/bin/sh', LANG: 'en_US.UTF-8', TMPDIR: process.env.TMPDIR ?? '/tmp',
      CINDERTRACK_HOME: at('data'), CINDERTRACK_PORT: '0', CINDERTRACK_ADDRESSES: way, CINDERTRACK_TEST_ADAPTERS: '1', CINDERTRACK_TEST_SCRIPT: at('script.json'),
    },
    stdio: ['ignore', 'pipe', 'inherit', 'ipc'],
  });
  let said = '';
  core.stdout!.on('data', (text) => (said += text));
  await until('the core listens', () => said.includes('\n') || core.exitCode !== null);
  assert.equal(core.exitCode, null, 'the core did not begin');
  const door: { address: string; secret: string } = JSON.parse(readFileSync(at('data/door.json'), 'utf8'));
  assert.deepEqual(await (await fetch(`${door.address}/health`)).json(), { ok: true, name: 'cindertrack' });
  const startedIn = performance.now() - began;

  let token = '';
  async function ask<Answer = any>(where: string, { method = 'GET', body, by = token }: { method?: string; body?: object; by?: string } = {}): Promise<Answer> {
    const answer = await fetch(door.address + where, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${by}` }, ...(body && { body: JSON.stringify(body) }) });
    const text = await answer.text();
    assert.ok(answer.ok, `${where}: ${text.slice(0, 300)}`);
    return JSON.parse(text);
  }
  const code = async () => (await ask<{ code: string }>('/api/codes', { method: 'POST', body: {}, by: door.secret })).code;
  token = (await ask('/api/pair', { method: 'POST', body: { code: await code(), name: 'The measuring' } })).token;
  const reader = new Reader(Number(new URL(door.address).port), token, 'none', null);
  await until('the lists of the core', () => reader.of('lists').length > 0);

  async function act(action: Action): Promise<void> {
    const id = newId();
    reader.send({ type: 'do', id, action });
    const did = await until(`an answer to ${action.type}`, () => reader.of('did').find((frame) => frame.id === id));
    assert.equal(did.error, undefined, `${action.type}: ${did.error?.text}`);
  }
  const runners = () => (readdirSync(at('data/run'), { withFileTypes: true })).flatMap(({ name }) => {
    const state = readJson<StateFile>(at('data/run', name, 'state.json'));
    return state && !state.ended ? [state.pid] : [];
  });
  const table = (field: string, pids: number[]) => execFileSync('ps', ['-o', `${field}=`, '-p', pids.join()], { encoding: 'utf8' }).trim().split('\n').map((line) => line.trim());

  return {
    startedIn, ask, act, code, address: door.address, pid: core.pid!, runners,
    /** The longest time since the last call that the core answered nobody. */
    async silence(): Promise<{ ms: number; own: number }> {
      core.send('');
      return (await once(core, 'message'))[0];
    },
    /** Chats whose agents all work until `enough`. */
    async work(projectId: string, count: number): Promise<string[]> {
      rmSync(at('enough'), { force: true });
      const ids = Array.from({ length: count }, newId);
      for (const [index, chatId] of ids.entries()) {
        await act({ type: 'chat-begin', chatId, projectId, adapter: 'scripted', options: { model: 'small', effort: 'low', permission: 'free', fast: false }, message: { id: newId(), text: 'work', files: [] }, ownFolder: false });
        await act({ type: 'name', chatId, title: `At work ${index}` });
      }
      await until('all agents at work', () => ids.every((id) => reader.chats.get(id)?.state === 'working'));
      return ids;
    },
    goneFrom: (chatId: string) => until('the chat is gone', () => reader.of('lists').some(({ gone }) => gone.includes(chatId))),
    async enough(ids: string[]): Promise<void> {
      writeFileSync(at('enough'), '');
      await until('all agents at rest', () => ids.every((id) => reader.chats.get(id)?.state === 'resting'));
    },
    /** The runners, which would stay for ten minutes. */
    async endAgents(): Promise<void> {
      for (const pid of runners()) process.kill(pid, 'SIGTERM');
      await until('the end of all runners', () => runners().length === 0);
    },
    memory: (pid: number) => Number(table('rss', [pid])[0]) / 1024,
    /** Seconds of a processor that all of them have used so far. */
    processor: (pids: number[]) => table('time', pids).reduce((sum, line) => sum + line.split(/[:-]/).reduce((seconds, part) => seconds * 60 + Number(part), 0), 0),
    /** All that lies in the data folder, with when it was written. */
    disk: () => readdirSync(at('data'), { recursive: true, encoding: 'utf8' }).map((name) => {
      const its = statSync(at('data', name), { throwIfNoEntry: false });
      return `${name} ${its?.mtimeMs} ${its?.size}`;
    }).sort(),
    async stop(): Promise<void> {
      reader.socket.close();
      if (core.exitCode === null && core.signalCode === null) {
        const gone = once(core, 'exit');
        core.kill('SIGTERM');
        await gone;
      }
      endRunners(at('data'));
    },
  };
}

/** A line as a phone has it on the way: both directions take their time, and only so much gets through. It counts what the core sends. `to` begins later than it. */
export async function slowLine(to: () => string, { delayMs, bitsPerSecond }: { delayMs: number; bitsPerSecond: number }) {
  let bytes = 0;
  /** When the line has room again: all connections share it. */
  let freeAt = 0;
  const at = (moment: number) => new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, moment - performance.now())));

  async function pass(from: Socket, into: Socket, isDown: boolean): Promise<void> {
    // Before its first word a connection goes there and back once.
    let extra = isDown ? 0 : 2 * delayMs;
    let before: Promise<unknown> = Promise.resolve();
    try {
      for await (const piece of from as AsyncIterable<Buffer>) {
        let sent = performance.now();
        if (isDown) {
          bytes += piece.length;
          sent = freeAt = Math.max(freeAt, sent) + (piece.length * 8000) / bitsPerSecond;
        }
        const arrives = sent + delayMs + extra;
        extra = 0;
        before = before.then(() => at(arrives)).then(() => into.destroyed || into.write(piece));
        // The next piece is taken once this one is through, so that a long answer does not pile up here.
        await at(sent);
      }
      await before;
      into.end();
    } catch {
      into.destroy();
    }
  }
  const server = createServer((near) => {
    const far = connect(Number(new URL(to()).port), '127.0.0.1');
    for (const [one, other] of [[near, far], [far, near]] as const) one.on('error', () => other.destroy());
    void pass(near, far, false);
    void pass(far, near, true);
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, bytes: () => bytes, close: () => server.close() };
}
