// A core in this process with real runners, over a data folder of its own that a second core can take up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { TestContext } from 'node:test';
import type { Way } from '../../../protocol/goals.ts';

import { processesBelow, signal } from '../../../adapters/processes.ts';
import { scriptedEnvironment, type Script } from '../../../adapters/testkit/scripted.ts';
import { newId } from '../../../protocol/ids.ts';
import type { Item, ItemKind, ItemOf } from '../../../protocol/items.ts';
import type { Action } from '../../../protocol/wire.ts';
import type { StateFile } from '../../../runner/life.ts';
import type { StartFile } from '../../../runner/socket.ts';
import { createCore, type Core, type CoreOptions } from '../../core.ts';
import { goesOn } from '../../living.ts';
import { openStore } from '../../store/open.ts';

process.env.CINDERTRACK_TEST_ADAPTERS = '1';

export const options = { model: null, effort: null, permission: 'ask', fast: false } as const;
export const message = (text: string, id = newId()) => ({ id, text, files: [] });

/** Waits for a condition. The limit only says when it counts as never. */
export async function until<T>(what: string, ready: () => T, limitMs = 60_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + limitMs; ; ) {
    const value = ready();
    if (value) return value;
    if (Date.now() > end) assert.fail(`never: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** Every runner that ever began under this data folder, by the files it left. */
export function endRunners(home: string): void {
  const runs = path.join(home, 'run');
  for (const name of fs.existsSync(runs) ? fs.readdirSync(runs) : []) {
    const pid = readJson<StateFile>(path.join(runs, name, 'state.json'))?.pid;
    if (pid) for (const one of [...processesBelow(pid), pid]) signal(one, 'SIGKILL');
  }
}

export function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** What most tests are about: a level at which agents open goals. A new person has nothing added. */
export const frugal = { level: 'saver', holds: true, delegation: { how: 'off', providers: [], atOnce: 3 } } as const satisfies Partial<Way>;

/** For tests that wait until an agent counts as stopped. Not for all: in others a goal stays at work meanwhile although its agent rests. */
export const soon = { moment: 300 } as const satisfies Partial<CoreOptions>;

/** `script` for the scripted agent; an `environment` in `more` takes its place for a real one. */
export async function openWorld(t: TestContext, script: Script, more: Partial<CoreOptions> = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cindertrack-chats-'));
  const [home, work] = [path.join(root, 'home'), path.join(root, 'work')];
  fs.mkdirSync(work);
  const environment = () => scriptedEnvironment(path.join(root, 'script.json'), script);
  const open = () => createCore({ home, environment, address: 'http://127.0.0.1:1/mcp', ...more });
  let core: Core = open();
  core.store.projects.add({ id: 'p', name: 'P', path: work, missing: false });
  core.settings.change('all', { ...frugal, delegation: { ...frugal.delegation, providers: [] } });
  // Both are off for a new person.
  core.store.settings.set('all', 'name-chats', true);
  core.store.settings.set('all', 'go-on-after-limit', true);
  t.after(async () => {
    await core.close();
    endRunners(home);
    // Also after a test that fell half way: a terminal left open would run on for good.
    for (const { pid } of goesOn(home).keepers) for (const one of [...processesBelow(pid), pid]) signal(one, 'SIGKILL');
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });

  const world = {
    root, home, work,
    get core() { return core; },
    get store() { return core.store; },
    act: (action: Action, by = 'phone', id?: string) => core.act(action, by, id),
    /** A new chat with its first message. */
    async begin(text: string, part: Partial<Extract<Action, { type: 'chat-begin' }>> = {}): Promise<string> {
      const chatId = newId();
      await core.act({ type: 'chat-begin', chatId, projectId: 'p', adapter: 'scripted', options, message: message(text), ownFolder: false, ...part }, 'phone');
      return part.chatId ?? chatId;
    },
    send: (chatId: string, text: string, id?: string) => core.act({ type: 'send', chatId, message: message(text, id) }, 'phone'),
    chat: (chatId: string) => core.store.chats.get(chatId)!,
    line: (chatId: string) => core.store.chats.lines([chatId])[0]!,
    rows: (chatId: string): Item[] => core.store.olderRows(chatId, Number.MAX_SAFE_INTEGER, 100_000).items,
    of: <K extends ItemKind>(chatId: string, kind: K) => world.rows(chatId).filter((row): row is ItemOf<K> => row.kind === kind),
    /** What was said, as a person reads it. */
    said: (chatId: string) => world.of(chatId, 'words').map(({ body }) => `${body.who === 'person' ? '> ' : ''}${body.text}`),
    /** So many turns are over and nothing is on its way. */
    turns: (chatId: string, count: number) =>
      until(`${count} turns of ${chatId}`, () => world.of(chatId, 'turn').filter(({ body }) => body.how !== 'running').length >= count && !core.store.outbox.awaitsTurn(chatId)),
    runs: () => (fs.existsSync(path.join(home, 'run')) ? fs.readdirSync(path.join(home, 'run')) : []),
    startOf: (chatId: string) => readJson<StartFile>(path.join(home, 'run', world.chat(chatId).runId!, 'start.json'))!.input,
    pidOf: (chatId: string) => until('the process of the runner', () => readJson<StateFile>(path.join(home, 'run', world.chat(chatId).runId ?? '', 'state.json'))?.pid),
    /** The core ends and another one begins, with what `between` does while there is none. */
    async restart(between: () => Promise<unknown> | void = () => {}): Promise<void> {
      await core.close();
      await between();
      core = open();
      await core.recovered;
    },
  };
  return world;
}
/** A clock that is put ahead by hand; `ring` lets those hear of it who wait for a time. */
export function handClock() {
  let ahead = 0;
  const alarms = new Set<() => void>();
  const clock = {
    now: () => Date.now() + ahead,
    at(time: number, work: () => void) {
      const look = () => {
        if (clock.now() < time) return;
        alarms.delete(look);
        work();
      };
      alarms.add(look);
      look();
      return () => alarms.delete(look);
    },
  };
  return { clock, alarms, put: (ms: number) => void (ahead += ms), ring: () => [...alarms].forEach((look) => look()) };
}

/** Every write of the core fails from here on, as on a full disk, until what comes back is called. `only`: into these tables. */
export function fill(world: { home: string }, only?: string[]): () => void {
  const db = new DatabaseSync(path.join(world.home, 'cindertrack.db'), { timeout: 5_000 });
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql NOT LIKE 'CREATE VIRTUAL%' AND name NOT LIKE '%\\_%' ESCAPE '\\'").all().map(({ name }) => name as string).filter((name) => !only || only.includes(name));
  const each = (work: (name: string, table: string, on: string) => string) => db.exec(tables.flatMap((table) => ['INSERT', 'UPDATE', 'DELETE'].map((on) => work(`full_${table}_${on}`, table, on))).join(';'));
  each((name, table, on) => `CREATE TRIGGER ${name} BEFORE ${on} ON ${table} BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END`);
  return () => {
    each((name) => `DROP TRIGGER ${name}`);
    db.close();
  };
}
export type World = Awaited<ReturnType<typeof openWorld>>;

/** In the place of the scripted agent of a goal, which calls nothing by itself: one of its tools, over the way its runner gave it. The core may be another process. */
export async function callTool(home: string, goalId: string, name: string, input: object = {}): Promise<string> {
  const { address, token } = await until('the runner of the goal', () => {
    const store = openStore(path.join(home, 'cindertrack.db'));
    try {
      const goal = store.goals.get(goalId);
      const chat = goal && store.chats.get(goal.leadChatId);
      return chat?.turnId ? readJson<{ address: string; token: string }>(path.join(home, 'run', chat.runId!, 'agent/tools.json')) : null;
    } finally {
      store.close();
    }
  });
  const answer = await fetch(address, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } }),
  });
  const { result } = (await answer.json()) as { result: { isError?: boolean } };
  if (result.isError) throw new Error(JSON.stringify(result));
  return JSON.stringify(result);
}
