// A chat and the agent's own program at once: the real core, real runners, the real process of the shells. The program is `cat`.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import { signal } from '../../../adapters/processes.ts';
import type { Script } from '../../../adapters/testkit/scripted.ts';
import type { ShellLine } from '../../../protocol/shells.ts';
import { openWorld, until } from '../../chats/tests/world.ts';
import { folderOf } from '../../live/from-store.ts';
import { createShells, type Shells } from '../../shells/shells.ts';
import { keeperOfBefore } from '../../shells/tests/help.ts';

async function open(t: TestContext, script: Script = {}, more: Parameters<typeof openWorld>[2] = {}) {
  const world = await openWorld(t, script, more);
  let shells!: Shells;
  let known: ShellLine[] = [];
  const hold = () => {
    shells = createShells({ home: world.home, folderOf: folderOf(world.store), agentsMayRead: () => true });
    shells.onList((all) => (known = all));
    world.core.shared.use(shells);
  };
  hold();
  t.after(async () => {
    for (const { id } of await shells.list()) await shells.close(id, true);
    shells.leave();
  });
  const it = {
    world, hold,
    get shells() { return shells; },
    line: () => known[0],
    terminal: (chatId: string, on = true) => world.act({ type: 'terminal', chatId, on }),
    runs: () => until('the program', () => known.find(({ state }) => state === 'running')),
    text: async () => shells.textForAgent(known[0]!.id),
    async shows(words: string): Promise<void> {
      for (const end = Date.now() + 20_000; !(await it.text()).includes(words); ) if (Date.now() > end) assert.fail(`never shown: ${words}, but ${await it.text()}`);
    },
    /** A chat with one turn behind it, and its terminal open. */
    async begin(): Promise<string> {
      const chatId = await world.begin('hello');
      await world.turns(chatId, 1);
      await it.terminal(chatId);
      await it.runs();
      return chatId;
    },
  };
  return it;
}

test('one press opens the terminal on the same conversation, the chat goes on, and closing it gives the chat back', async (t) => {
  const it = await open(t);
  const { world } = it;
  const chatId = await it.begin();
  const before = world.chat(chatId);
  const { chatId: its, projectId, isAgent, name } = it.line()!;
  assert.deepEqual([its, projectId, isAgent, name, world.line(chatId).inTerminal], [chatId, 'p', true, 'Scripted', true]);
  assert.deepEqual([world.startOf(chatId).inTerminal, world.startOf(chatId).resume?.agentSession], [true, before.agentSession]);

  await world.send(chatId, 'from the chat');
  await world.turns(chatId, 2);
  await it.shows('from the chat');
  assert.deepEqual(world.said(chatId), ['> hello', 'hello', '> from the chat', 'from the chat']);
  // Pressed twice it is one.
  await it.terminal(chatId);
  assert.equal((await it.shells.list()).length, 1);

  await it.terminal(chatId, false);
  await until('no terminal', () => it.line() === undefined);
  assert.equal(world.line(chatId).inTerminal, undefined);
  await world.send(chatId, 'without it');
  await world.turns(chatId, 3);
  assert.equal(world.startOf(chatId).inTerminal, undefined);
});

test('it opens beside a terminal that is still open from before an update, and the chat goes on in both', async (t) => {
  const it = await open(t);
  const { world } = it;
  await keeperOfBefore(world.home, 0, [{ projectId: 'other', name: 'of before', folder: world.home }]);
  let known = await it.shells.list();
  it.shells.onList((all) => (known = all));
  const chatId = await world.begin('hello');
  await world.turns(chatId, 1);
  await it.terminal(chatId);
  const beside = await until('its terminal', () => known.find((shell) => shell.chatId === chatId && shell.state === 'running'));
  await world.send(chatId, 'from the chat');
  await world.turns(chatId, 2);
  for (const end = Date.now() + 20_000; !(await it.shells.textForAgent(beside.id)).includes('from the chat'); ) assert.ok(Date.now() < end, 'never shown in the terminal');
  await it.terminal(chatId, false);
  await until('only the old one', () => known.map(({ name, state }) => `${name} ${state}`).join() === 'of before running');
});

test('it opens once the turn that runs is over, and does not disturb it', async (t) => {
  const it = await open(t, { '*': [{ type: 'turn-began', turnId: 'turn-{n}' }, { step: 'person' }, { step: 'await', command: 'steer' }, { step: 'person' }, { type: 'turn-over', turnId: 'turn-{n}', how: 'done' }] });
  const { world } = it;
  const chatId = await world.begin('long');
  await until('its turn', () => world.chat(chatId).turnId && world.chat(chatId).agentSession);
  const pid = await world.pidOf(chatId);
  await it.terminal(chatId);
  assert.deepEqual([it.line(), await world.pidOf(chatId)], [undefined, pid]);
  await world.act({ type: 'steer', chatId, message: { id: 'steeredhere1', text: 'enough', files: [] } });
  await it.runs();
  assert.deepEqual(world.of(chatId, 'turn').map(({ body }) => body.how), ['done']);
});

test('closed in the middle of a turn it lets the turn end, and goes then', async (t) => {
  const it = await open(t, { long: [{ type: 'turn-began', turnId: 'turn-{n}' }, { step: 'person' }, { step: 'await', command: 'steer' }, { step: 'person' }, { type: 'turn-over', turnId: 'turn-{n}', how: 'done' }] });
  const { world } = it;
  const chatId = await it.begin();
  await world.send(chatId, 'long');
  await until('its turn', () => world.chat(chatId).turnId);
  const pid = await world.pidOf(chatId);
  await it.terminal(chatId, false);
  // Told at once, so that whoever closed it sees it go.
  assert.deepEqual([world.line(chatId).inTerminal, it.line()?.state, await world.pidOf(chatId)], [undefined, 'running', pid]);
  await world.act({ type: 'steer', chatId, message: { id: 'steeredhere2', text: 'enough', files: [] } });
  await until('no terminal', () => it.line() === undefined);
  assert.deepEqual(world.of(chatId, 'turn').map(({ body }) => body.how), ['done', 'done']);
});

test('whoever ends the program in the terminal closes it, and the next message works without it', async (t) => {
  const it = await open(t);
  const { world } = it;
  const chatId = await it.begin();
  await it.shells.press(it.line()!.id, '\x04');
  await until('the terminal is gone', () => it.line() === undefined && world.line(chatId).inTerminal === undefined);
  await world.send(chatId, 'on');
  await world.turns(chatId, 2);
  assert.deepEqual(world.said(chatId).slice(2), ['> on', 'on']);
});

test('a terminal that cannot be opened is not waited for, and the chat goes on without it', async (t) => {
  const it = await open(t);
  const { world } = it;
  const chatId = await world.begin('hello');
  await world.turns(chatId, 1);
  world.core.shared.use({ ...it.shells, openBeside: async () => { throw new Error('No room'); } });
  await it.terminal(chatId);
  await until('nobody waits for it', () => world.line(chatId).inTerminal === undefined);
  await world.send(chatId, 'on');
  await world.turns(chatId, 2);
  assert.equal(world.startOf(chatId).inTerminal, undefined);
  // The next press tries again.
  world.core.shared.use(it.shells);
  await it.terminal(chatId);
  await it.runs();
});

test('the core is gone for a while: the program and its runner stay, and the next core has them', async (t) => {
  const it = await open(t);
  const { world } = it;
  const chatId = await it.begin();
  const [{ pid }, runner] = [it.line()!, await world.pidOf(chatId)];
  it.shells.leave();
  await world.restart();
  it.hold();
  await world.send(chatId, 'again');
  await world.turns(chatId, 2);
  await it.shows('again');
  assert.deepEqual([it.line()!.pid, await world.pidOf(chatId), world.line(chatId).inTerminal], [pid, runner, true]);
  // And it still hears of the end.
  await it.shells.press(it.line()!.id, '\x04');
  await until('the terminal is gone', () => it.line() === undefined && world.line(chatId).inTerminal === undefined);
});

test('a runner that dies takes its terminal with it, and the chat goes on', async (t) => {
  const it = await open(t);
  const { world } = it;
  const chatId = await it.begin();
  const { pid } = it.line()!;
  signal(await world.pidOf(chatId), 'SIGKILL');
  await until('the terminal is gone', () => it.line() === undefined && !signal(pid!, 0));
  await world.send(chatId, 'on');
  await world.turns(chatId, 2);
  assert.equal(world.startOf(chatId).inTerminal, undefined);
});

test('other options begin the program anew in the same terminal', async (t) => {
  const it = await open(t);
  const { world } = it;
  const chatId = await it.begin();
  const { id, pid } = it.line()!;
  world.store.chats.change(chatId, { runStale: true });
  await world.send(chatId, 'more');
  await world.turns(chatId, 2);
  await it.shows('more');
  assert.equal(it.line()!.id, id);
  assert.notEqual(it.line()!.pid, pid);
  assert.equal((await it.shells.list()).length, 1);
});

test('asked for before the agent has said a word it opens after its first turn', async (t) => {
  const it = await open(t);
  const chatId = await it.world.begin('hello');
  await it.terminal(chatId);
  await it.runs();
  assert.deepEqual(it.world.said(chatId), ['> hello', 'hello']);
});

test('where it cannot be, that is said', async (t) => {
  const it = await open(t);
  const { world } = it;
  const chatId = await world.begin('hello');
  await world.turns(chatId, 1);
  await world.act({ type: 'archive', chatId, archived: true });
  await assert.rejects(it.terminal(chatId), { code: 'cannot', message: /archived/ });
  assert.deepEqual(await it.shells.list(), []);

  const other = await it.begin();
  await world.act({ type: 'archive', chatId: other, archived: true });
  await until('it went with the chat', () => it.line() === undefined);

  const guest = await open(t, {}, { guest: { of: 'Kim', terminal: false, asks: true } });
  const theirs = await guest.world.begin('hello');
  await guest.world.turns(theirs, 1);
  await assert.rejects(guest.terminal(theirs), { code: 'cannot', message: /without a terminal/ });
});
