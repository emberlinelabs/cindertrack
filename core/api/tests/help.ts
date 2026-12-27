// A whole core with its door, a repository to work in, and a program outside that has only a key.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chmodSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { TestContext } from 'node:test';

import type { Script, Step } from '../../../adapters/testkit/scripted.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import type { Clock } from '../../chats/clock.ts';
import { openWorld, soon, until } from '../../chats/tests/world.ts';
import { createDoor } from '../../door.ts';
import { newFolder, newProject } from '../../git/tests/repositories.ts';
import { goalRoutes } from '../../goals/routes.ts';
import { folderOf, portsOf } from '../../live/from-store.ts';
import { keysIn } from '../../push/keys.ts';
import { createShells } from '../../shells/shells.ts';

export const began: AgentEvent = { type: 'turn-began', turnId: 't{n}' };
export const over: AgentEvent = { type: 'turn-over', turnId: 't{n}', how: 'done' };
export const person: Step = { step: 'person' };
/** A turn that does not end by itself. */
export const works: Step[] = [began, person, { step: 'await', command: 'fold' }];
/** What a goal needs before it is `ready`; the agent of these tests has none. */
const noTests = { kind: 'missing', text: 'It has no tests' } as const;

/** No test ever asks GitHub: this one opens every request, and notes what it was told. */
export function standInForGitHub(): string {
  const bin = newFolder('bin');
  const calls = path.join(bin, 'calls');
  writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\necho "$*" >> '${calls}'\ncase "$*" in *'pr create'*) echo https://github.com/acme/tool/pull/7;; *) exit 1;; esac\n`);
  chmodSync(path.join(bin, 'gh'), 0o755);
  process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
  return calls;
}

/** A clock that goes on only when it is told to. */
export function ownClock() {
  let ahead = 0;
  const waiting = new Set<{ time: number; work: () => void }>();
  const now = () => Date.now() + ahead;
  const clock: Clock = {
    now,
    at(time, work) {
      const one = { time, work };
      waiting.add(one);
      return () => void waiting.delete(one);
    },
  };
  return {
    clock,
    on(minutes: number): void {
      ahead += minutes * 60_000;
      for (const one of [...waiting]) if (one.time <= now() && waiting.delete(one)) one.work();
    },
  };
}

export interface Told {
  id: string;
  body: any;
}

/** Reads server-sent events until the line ends, or `enough` says so. */
export async function read(response: Response, enough: (told: Told[]) => boolean = () => false): Promise<Told[]> {
  const told: Told[] = [];
  let rest = '';
  for await (const piece of response.body!.pipeThrough(new TextDecoderStream())) {
    const parts = (rest + piece).split('\n\n');
    rest = parts.pop()!;
    for (const part of parts) {
      const field = (name: string) => part.match(new RegExp(`^${name}: (.*)$`, 'm'))?.[1];
      const data = field('data');
      if (data) told.push({ id: field('id') ?? '', body: JSON.parse(data) });
    }
    if (enough(told)) break;
  }
  return told;
}

export async function openOutside(t: TestContext, script: Script = { 'do it': works }, { clock }: { clock?: Clock } = {}) {
  const { folder, server } = newProject();
  const w = await openWorld(t, script, { ...soon, ...(clock && { clock }) });
  w.store.projects.add({ id: 'r', name: 'Tool', path: folder, missing: false });
  let door: ReturnType<typeof createDoor>;
  let address = '';

  async function open(): Promise<void> {
    const { core, home } = w;
    const http = createServer();
    http.listen(0, '127.0.0.1');
    await once(http, 'listening');
    address = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
    const ports = portsOf(core.store, { act: (action, by) => core.act(action, by.name), goalLines: core.goals.lines });
    const shells = createShells({ home, folderOf: folderOf(core.store), agentsMayRead: () => false });
    door = createDoor({
      http, ports, shells, services: core.services, home, keys: keysIn(home), run: async () => null, post: async () => assert.fail('A ring was sent'),
      more: { routes: [...core.programs.routes, ...goalRoutes(core)], programs: core.programs.keys },
    });
    const close = door.close;
    door.close = () => (close(), http.closeAllConnections());
  }
  await open();
  t.after(() => door.close());

  const call = (method: string, where: string, { key, body, headers = {} }: { key?: string; body?: unknown; headers?: Record<string, string> } = {}) =>
    fetch(`${address}${where}`, { method, headers: { ...headers, ...(key && { authorization: `Bearer ${key}` }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const ask = async (...given: Parameters<typeof call>): Promise<{ status: number; body: any }> => {
    const response = await call(...given);
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  };
  const pair = async (): Promise<string> => (await ask('POST', '/api/pair', { body: { code: door.linkIn().split('#in=')[1], name: 'Phone' } })).body.token;
  const device = await pair();
  const makeKey = async (part: object = {}): Promise<{ id: string; key: string }> => {
    const { status, body } = await ask('POST', '/api/keys', { key: device, body: { name: 'CI', projects: ['r'], budget: null, endsAt: null, ...part } });
    assert.equal(status, 200, JSON.stringify(body));
    return { id: body.key.id, key: body.secret };
  };
  const { key, id: keyId } = await makeKey();

  const begin = async (part: object = {}, more: { key?: string; headers?: Record<string, string> } = {}): Promise<string> => {
    const { status, body } = await ask('POST', '/api/v1/goals', { key, body: { project: 'Tool', wish: 'do it', provider: 'scripted', ...part }, ...more });
    assert.equal(status, 202, JSON.stringify(body));
    return body.goalId;
  };
  const chatOf = (goalId: string) => w.store.goals.get(goalId)!.leadChatId;
  return {
    w, folder, server, device, key, keyId, call, ask, makeKey, begin, chatOf,
    get address() { return address; },
    get core() { return w.core; },
    look: async (goalId: string, its = key) => (await ask('GET', `/api/v1/goals/${goalId}`, { key: its })).body,
    listen: (goalId: string, last?: string, its = key) => call('GET', `/api/v1/goals/${goalId}/events`, { key: its, headers: last === undefined ? {} : { 'last-event-id': last } }),
    /** What the agent does with its tools. */
    asks: (goalId: string, text = 'Red or blue?', options = ['Red', 'Blue']) => w.core.goals.ask(goalId, { text, options }, chatOf(goalId)),
    async readies(goalId: string): Promise<void> {
      await w.core.goals.prove(goalId, noTests, chatOf(goalId));
      assert.deepEqual(await w.core.goals.ready(goalId, chatOf(goalId)), { ok: true });
      // With that its turn ends.
      await w.act({ type: 'stop', chatId: chatOf(goalId) });
      await until('the end of the turn', () => w.store.chats.get(chatOf(goalId))!.turnId === null);
    },
    working: (goalId: string) => until('the turn', () => w.store.chats.get(chatOf(goalId))?.turnId),
    async restart(between?: () => void): Promise<void> {
      door.close();
      await w.restart(between);
      await open();
    },
  };
}
export type Outside = Awaited<ReturnType<typeof openOutside>>;
