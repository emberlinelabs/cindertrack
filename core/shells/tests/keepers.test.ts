// After an update a process of the version before may still keep shells: ours stands beside it.
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import path from 'node:path';
import { after, test, type TestContext } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { signal } from '../../../adapters/processes.ts';
import type { ShellLine } from '../../../protocol/shells.ts';
import { generation } from '../../../shells/socket.ts';
import { endAllIn, goesOn } from '../../living.ts';
import { until } from '../../tests/house.ts';
import { createShells, type Shells } from '../shells.ts';
import { keeperOfBefore, newHome, noteOf } from './help.ts';

const home = newHome();
const work = path.join(home, 'work');
after(() => rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

let count = 0;
/** A data folder of its own, in which a process of before has these shells already. */
async function begin(t: TestContext, names: string[] = ['of before'], { number = 0, chatId }: { number?: number; chatId?: string } = {}) {
  const data = path.join(home, `d${++count}`);
  mkdirSync(data);
  const cores: Shells[] = [];
  const core = () => {
    const shells = createShells({ home: data, folderOf: () => work, agentsMayRead: () => true });
    cores.push(shells);
    return shells;
  };
  t.after(async () => {
    for (const one of cores) one.leave();
    await endAllIn(realpathSync(data));
  });
  const pid = await keeperOfBefore(data, number, names.map((name) => ({ projectId: 'p', name, folder: work, chatId })));
  return { data, core, pid, shells: core() };
}
const namesOf = (all: ShellLine[]) => all.map(({ name, state }) => `${name} ${state}`);
const beside = (chatId: string) => ({ chatId, projectId: 'p', folder: work, name: 'Agent', run: { program: '/bin/sh', words: ['-c', 'echo; exec cat'], environment: {} } });
async function someLost(shells: Shells): Promise<void> {
  for (const giveUp = Date.now() + 20_000; !(await shells.list()).some(({ state }) => state === 'lost'); await pause(5)) assert.ok(Date.now() < giveUp, 'none is lost');
}
async function shows(shells: Shells, id: string, words: string): Promise<void> {
  let text = '';
  for (const giveUp = Date.now() + 20_000; !(text = await shells.textForAgent(id)).includes(words); await pause(5)) assert.ok(Date.now() < giveUp, `never shown: ${words}, but ${text}`);
}

test('beside shells of before a chat gets its terminal at once; they go on, stand in the same list and are typed into, and their process goes with the last of them', async (t) => {
  const { data, shells, pid } = await begin(t);
  const told: string[][] = [];
  shells.onList((all) => told.push(namesOf(all)));
  const [old] = await shells.list();
  const agent = await shells.openBeside(beside('chat'));
  assert.equal(agent.chatId, 'chat');
  assert.deepEqual(namesOf(await shells.list()), ['of before running', 'Agent running']);
  assert.deepEqual(told.at(-1), ['of before running', 'Agent running']);
  await shells.press(agent.id, 'to the agent\r');
  await shows(shells, agent.id, 'to the agent');
  await shells.type(old!.id, 'echo to-the-$((1+1))');
  await shows(shells, old!.id, 'to-the-2');
  const seen = await shells.window(old!.id, null);
  let bytes = '';
  seen.take = (more) => (bytes += more);
  seen.give(Buffer.from('echo by-hand-$((1+1))\r'));
  await until(() => bytes.includes('by-hand-2'), 'the window is of the old shell');
  seen.end();
  await shells.name(old!.id, 'named anew');
  assert.deepEqual([(await shells.list())[0]!.name, noteOf(data).pid], ['named anew', pid]);

  await shells.close(old!.id, true);
  await until(() => !signal(pid, 0), 'the process of before is gone');
  assert.deepEqual(namesOf(await shells.list()), ['Agent running']);
  // The first place is free again: a version before this one looks nowhere else.
  await shells.open({ projectId: 'p' });
  assert.notEqual(noteOf(data).pid, pid);
  assert.deepEqual(namesOf(await shells.list()), ['Agent running', 'Shell running']);
});

test('a project has eight shells over all processes, and no name twice', async (t) => {
  const { shells } = await begin(t, ['Shell', 'Shell 2', 'c', 'd', 'e', 'f']);
  assert.equal((await shells.open({ projectId: 'p' })).name, 'Shell 3');
  await shells.openBeside(beside('chat'));
  await shells.open({ projectId: 'p' });
  await assert.rejects(shells.open({ projectId: 'p' }), { code: 'too-many' });
  assert.equal((await shells.open({ projectId: 'other' })).name, 'Shell');
});

test('two cores with two calls each start one process beside the old one, and the next core finds both', async (t) => {
  const { data, core, shells, pid } = await begin(t);
  const other = core();
  await Promise.all([shells, other, shells, other].map((one, n) => one.open({ projectId: 'p', name: `n${n}` })));
  const { keepers, terminals } = goesOn(realpathSync(data));
  assert.deepEqual([keepers.length, keepers[0]!.pid, terminals], [2, pid, 5]);
  shells.leave();
  other.leave();
  const next = core();
  // Nobody hears half of the list: a shell that is missing counts as closed.
  const told: number[] = [];
  next.onList((all) => told.push(all.length));
  assert.deepEqual(namesOf(await next.list()).sort(), ['n0 running', 'n1 running', 'n2 running', 'n3 running', 'of before running']);
  assert.ok(told.every((length) => length === 5), String(told));
});

test('a process that is killed loses only its own shells, and says which', async (t) => {
  const { data, shells, pid } = await begin(t);
  const { id } = await shells.open({ projectId: 'p', name: 'new' });
  const fresh = goesOn(realpathSync(data)).keepers.find((one) => one.pid !== pid)!;
  process.kill(fresh.pid, 'SIGKILL');
  await someLost(shells);
  assert.deepEqual(namesOf(await shells.list()), ['of before running', 'new lost']);
  assert.equal((await shells.again(id)).state, 'running');
  process.kill(pid, 'SIGKILL');
  await someLost(shells);
  assert.deepEqual(namesOf(await shells.list()), ['of before lost', 'new running']);
});

test('one of a later version, left by an update that went back, takes new shells', async (t) => {
  const { data, shells } = await begin(t, ['of later'], { number: generation + 1 });
  await shells.open({ projectId: 'p', name: 'new' });
  assert.equal(goesOn(realpathSync(data)).keepers.length, 1);
});

test('a chat whose terminal is in a process of before gets a new one in ours, and only that', async (t) => {
  const { data, shells, pid } = await begin(t, ['Agent'], { chatId: 'chat' });
  const [old] = await shells.list();
  const agent = await shells.openBeside(beside('chat'));
  assert.notEqual(agent.id, old!.id);
  assert.deepEqual((await shells.list()).map(({ id }) => id), [agent.id]);
  await until(() => !signal(pid, 0), 'the process of before is gone');
  // Ours is asked again where it is, though the first place is free by now.
  assert.equal((await shells.openBeside(beside('chat'))).id, agent.id);
  assert.equal(readdirSync(path.join(data, 'shells')).filter((name) => name.endsWith('.shell')).length, 0);
});

test('all of them are ended together', async (t) => {
  const { data, shells, pid } = await begin(t);
  await shells.open({ projectId: 'p' });
  const pids = goesOn(realpathSync(data)).keepers.map((one) => one.pid);
  assert.equal(pids.length, 2);
  shells.leave();
  await endAllIn(realpathSync(data));
  assert.deepEqual([...pids, pid].filter((one) => signal(one, 0)), []);
});
