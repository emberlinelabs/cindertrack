// A disk that is full for a while, as the store sees it: nothing can be written, everything can be read.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';

import type { Script } from '../../../adapters/testkit/scripted.ts';
import type { ChatLine } from '../../../protocol/wire.ts';
import { portsOf } from '../../live/from-store.ts';
import { refusalFor } from '../../retry.ts';
import { systemClock } from '../clock.ts';
import { fill, openWorld, readJson, until, type World } from './world.ts';

/** The chat as pages see it, and whether they were told each time that changed. */
function seen(world: World, chatId: string) {
  const ports = portsOf(world.store, { act: async () => {}, goalLines: () => [], stuck: world.core.stuck });
  const line = (): ChatLine => ports.lists({ projects: [], goals: [], surfaces: [], chats: [chatId] }).chats[0]!;
  const told: boolean[] = [];
  ports.onChange(({ chats }) => { if (chats.includes(chatId)) told.push(line().stuck !== undefined); });
  return { line, told };
}
const isGone = (world: World, folder: string) => {
  const pid = readJson<{ pid: number }>(path.join(folder, 'state.json'))?.pid;
  try {
    return !(pid && process.kill(pid, 0));
  } catch {
    return true;
  }
};
const quick = { timing: { restMs: 200 }, clock: { ...systemClock, at: (time: number, work: () => void) => systemClock.at(Math.min(time, Date.now() + 100), work) } };
const say: Script = { hello: [{ type: 'turn-began', turnId: 't{n}' }, { type: 'words', itemId: 'w{n}', who: 'agent', add: 'here' }, { type: 'turn-over', turnId: 't{n}', how: 'done' }] };
const open = (t: TestContext) => openWorld(t, say, quick);

test('the runner goes while the disk is full: the chat says why it stands still, and goes on by itself once there is room', async (t) => {
  const world = await open(t);
  const chatId = await world.begin('hello');
  await world.turns(chatId, 1);
  const folder = path.join(world.home, 'run', world.chat(chatId).runId!);
  const { line, told } = seen(world, chatId);
  const makeRoom = fill(world);
  await until('the runner is gone', () => isGone(world, folder));
  await until('the chat says so', () => line().stuck);
  assert.equal(line().stuck!.text, 'database or disk is full');
  await assert.rejects(world.send(chatId, 'hello'), /full/);
  makeRoom();
  await until('it goes on', () => world.chat(chatId).runOver);
  await until('and says nothing any more', () => told.at(-1) === false);
  assert.equal(fs.existsSync(folder), false);
  await world.send(chatId, 'hello');
  await world.turns(chatId, 2);
});

test('the disk is full in the middle of a turn: every row and every answer is there afterwards', async (t) => {
  const go = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cindertrack-go-')), 'go');
  t.after(() => fs.rmSync(path.dirname(go), { recursive: true, force: true }));
  const world = await openWorld(t, { hello: [{ type: 'turn-began', turnId: 't{n}' }, { type: 'words', itemId: 'w{n}', who: 'agent', add: 'one' }, { step: 'go', file: go }, { type: 'words', itemId: 'x{n}', who: 'agent', add: 'two' }, { type: 'turn-over', turnId: 't{n}', how: 'done' }] }, quick);
  const chatId = await world.begin('hello');
  await until('the turn runs', () => world.said(chatId).includes('one'));
  const folder = path.join(world.home, 'run', world.chat(chatId).runId!);
  const makeRoom = fill(world);
  const { line, told } = seen(world, chatId);
  const errors = t.mock.method(console, 'error', () => {});
  fs.writeFileSync(go, '');
  await until('the runner has written its end', () => fs.readFileSync(path.join(folder, 'log.jsonl'), 'utf8').includes('turn-over'));
  await until('the chat says so', () => line().stuck?.isFull);
  await until('it was tried more often than anything is that has room', () => errors.mock.callCount() > 8);
  makeRoom();
  await world.turns(chatId, 1);
  assert.deepEqual(world.said(chatId), ['one', 'two']);
  assert.equal(told.at(-1), false);
});

test('one thing that cannot be kept is left out, the chat says so once, and what comes after it is told', async (t) => {
  const errors = t.mock.method(console, 'error', () => {});
  const words = (itemId: string, add: string) => ({ type: 'words', itemId, who: 'agent', add }) as const;
  const poison = (itemId: string) => ({ type: 'act', itemId, act: { kind: 'run', command: 'poison' }, state: 'ok' }) as const;
  const world = await openWorld(t, { hello: [{ type: 'turn-began', turnId: 't{n}' }, { step: 'person' }, words('w{n}', 'before'), poison('a{n}'), words('x{n}', 'between'), poison('b{n}'), words('y{n}', 'after'), { type: 'turn-over', turnId: 't{n}', how: 'done' }] }, quick);
  // As a row that cannot be kept, whatever is tried and however much room there is.
  const db = new DatabaseSync(path.join(world.home, 'cindertrack.db'), { timeout: 5_000 });
  db.exec("CREATE TRIGGER refuses BEFORE INSERT ON items WHEN NEW.body LIKE '%poison%' BEGIN SELECT RAISE(ABORT, 'this cannot be kept'); END");
  db.close();
  const chatId = await world.begin('hello');
  await world.turns(chatId, 1);
  assert.deepEqual(world.said(chatId), ['> hello', 'before', 'between', 'after']);
  const notes = world.of(chatId, 'said').map(({ body }) => body.text);
  assert.equal(notes.length, 1, notes.join());
  assert.match(notes[0]!, /this cannot be kept/);
  assert.equal(seen(world, chatId).line().stuck, undefined);
  assert.ok(errors.mock.calls.some(({ arguments: [text] }) => /left out/.test(text)));
  await world.send(chatId, 'hello');
  await world.turns(chatId, 2);
  assert.equal(world.of(chatId, 'said').length, 2, 'and once more in another turn');
});

test('a question that cannot be kept is said too, for the agent waits for an answer nobody can give', async (t) => {
  t.mock.method(console, 'error', () => {});
  const world = await openWorld(t, { hello: [{ type: 'turn-began', turnId: 't{n}' }, { step: 'person' }, { type: 'ask', askId: 'q{n}', ask: { kind: 'permission', act: { kind: 'run', command: 'npm start' }, fields: [], choices: [] } }, { step: 'await', command: 'answer' }] }, quick);
  const db = new DatabaseSync(path.join(world.home, 'cindertrack.db'), { timeout: 5_000 });
  db.exec("CREATE TRIGGER refuses BEFORE INSERT ON items WHEN NEW.kind = 'ask' BEGIN SELECT RAISE(ABORT, 'this cannot be kept'); END");
  db.close();
  const chatId = await world.begin('hello');
  assert.match((await until('the chat says so', () => world.of(chatId, 'said')[0])).body.text, /^The agent asks something.*this cannot be kept$/);
  await world.act({ type: 'stop', chatId });
  await world.turns(chatId, 1);
});

test('a core that starts on a full disk takes up what the last one left once there is room', async (t) => {
  const world = await openWorld(t, say, { ...quick, timing: { restMs: 60_000 } });
  const chatId = await world.begin('hello');
  await world.turns(chatId, 1);
  const { runId } = world.chat(chatId);
  const errors = t.mock.method(console, 'error', () => {});
  let makeRoom = () => {};
  let isBack = false;
  void world.restart(() => {
    // The last core ended before it could write down that this is the chat's runner.
    const db = new DatabaseSync(path.join(world.home, 'cindertrack.db'));
    db.exec('UPDATE chats SET run_id = NULL, run_over = 1');
    db.close();
    makeRoom = fill(world);
  }).then(() => (isBack = true));
  await until('it has tried', () => errors.mock.calls.some(({ arguments: [text] }) => /could not be taken up/.test(text)));
  makeRoom();
  await until('it is back', () => isBack);
  assert.deepEqual([world.chat(chatId).runId, world.chat(chatId).runOver, world.core.stuck.stuckOf(chatId)], [runId, false, null]);
  await world.send(chatId, 'hello');
  await world.turns(chatId, 2);
  assert.equal(world.chat(chatId).runId, runId);
});

test('a time that comes while nothing can be written ends nothing: the chat wakes later', async (t) => {
  const world = await open(t);
  const chatId = await world.begin('hello');
  await world.turns(chatId, 1);
  await until('its runner is gone', () => world.chat(chatId).runOver);
  await world.act({ type: 'sleep', chatId, until: Date.now() + 300 });
  const makeRoom = fill(world);
  await until('its time has come', () => Date.now() > world.chat(chatId).sleepsUntil! + 100);
  makeRoom();
  await until('awake', () => world.chat(chatId).sleepsUntil === null);
});

test('what fails for the disk says so: over the line and over HTTP', () => {
  const full = Object.assign(new Error('database or disk is full'), { code: 'ERR_SQLITE_ERROR', errcode: 13 });
  assert.deepEqual([refusalFor(full)?.code, refusalFor(Object.assign(new Error('write'), { code: 'ENOSPC' }))?.status, refusalFor(new Error('another'))], ['disk-full', 507, null]);
});

test('a turn is lost while nothing can be noted of its goal: the goal asks once there is room', async (t) => {
  const world = await openWorld(t, { hello: [{ type: 'turn-began', turnId: 't{n}' }, { step: 'hang', command: 'stop' }, { step: 'person' }] }, quick);
  const chatId = await world.begin('hello');
  const { id } = await world.core.goals.open({ chatId, title: 'the goal', wish: 'Make it' });
  await until('the turn runs', () => world.chat(chatId).turnId);
  const makeRoom = fill(world, ['goals', 'settings']);
  process.kill(-(await world.pidOf(chatId)), 'SIGKILL');
  await until('the turn is lost', () => world.chat(chatId).turnId === null);
  assert.equal(world.core.goals.lines([id])[0]!.state, 'working');
  makeRoom();
  await until('the goal asks', () => world.core.goals.lines([id])[0]!.state === 'needs-you');
});
