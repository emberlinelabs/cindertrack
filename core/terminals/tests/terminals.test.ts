// A chat with an agent that has only a screen: the real core, the real process of the shells, and a program that draws and waits.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { promisify } from 'node:util';

import { signal } from '../../../adapters/processes.ts';
import { mcpOver } from '../../../runner/mcp.ts';
import { message, openWorld, until } from '../../chats/tests/world.ts';
import { folderOf } from '../../live/from-store.ts';
import { createShells, type Shells } from '../../shells/shells.ts';

const card = {
  name: 'screen', label: 'Screen', speaks: 'terminal', program: ['screen-agent'], session: 'ours', permissions: { ask: [], free: ['--all'] },
  signIn: { command: 'screen-agent login', keys: ['SCREEN_API_KEY'] },
  begin: [{ put: 'permission' }, '--id', { put: 'session' }, '--', { put: 'message' }],
  goOn: [{ put: 'permission' }, '--resume', { put: 'session' }],
};

async function open(t: TestContext, address = 'http://127.0.0.1:1/mcp') {
  // Asked for once already while the core is put together.
  let root = '/nowhere';
  const environment = () => ({ PATH: `${path.join(root, 'bin')}:/usr/bin:/bin`, HOME: root, OPENAI_API_KEY: 'of-another', SCREEN_API_KEY: 'own' });
  const world = await openWorld(t, {}, { environment, address });
  root = world.root;
  mkdirSync(path.join(world.root, 'bin'));
  // It notes how it was called, draws, and ends when it is told a number.
  writeFileSync(path.join(world.root, 'bin/screen-agent'), `#!${process.execPath}
    const fs = require('node:fs');
    if (process.argv[2] === '--version') { console.log('1.0'); process.exit(0); }
    fs.appendFileSync('${world.root}/noted', JSON.stringify({ words: process.argv.slice(2), tty: process.stdin.isTTY, folder: process.cwd(), keys: [process.env.OPENAI_API_KEY, process.env.SCREEN_API_KEY], tools: Object.fromEntries(['PATH', 'CINDERTRACK_TOOLS', 'CINDERTRACK_TOKEN'].map((name) => [name, process.env[name]])), pid: process.pid }) + '\\n');
    process.stdout.write('Hello from the screen\\r\\n> ');
    const look = () => { if (fs.existsSync('${world.root}/leave')) process.exit(Number(fs.readFileSync('${world.root}/leave', 'utf8'))); setTimeout(look, 5); };
    look();
  `, { mode: 0o755 });
  assert.deepEqual((await world.core.services.agents.addCard(card, true)).broken, []);
  let shells: Shells;
  const hold = () => {
    shells = createShells({ home: world.home, folderOf: folderOf(world.store), agentsMayRead: () => true });
    world.core.terminals.use(shells);
  };
  hold();
  t.after(async () => {
    for (const { id } of await shells.list()) await shells.close(id, true);
    shells.leave();
  });
  return {
    world, hold,
    get shells() { return shells; },
    noted: () => (existsSync(`${world.root}/noted`) ? readFileSync(`${world.root}/noted`, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []),
    /** Its program ends with this code, and so does every later one. */
    leave: (code: number) => writeFileSync(`${world.root}/leave`, String(code)),
    turns: (chatId: string) => world.of(chatId, 'turn').map(({ body }) => body.how),
  };
}
const options = { model: null, effort: null, permission: 'free', fast: false } as const;

test('it begins in a terminal, works as long as its program runs, ends with it and goes on by its id', async (t) => {
  const { world, shells, noted, leave, turns } = await open(t);
  const chatId = await world.begin('--look at $(this)', { adapter: 'own:screen', options });
  await until('its program', () => noted().length === 1);
  const [first] = noted();
  assert.deepEqual([first.words.slice(0, 2), first.words[3], first.tty, first.folder, first.keys], [['--all', '--id'], '--', true, realpathSync(world.work), [null, 'own']]);
  // The words of the app stand before its own, and no shell has read either.
  assert.ok(first.words[4].endsWith('\n\n--look at $(this)'));
  assert.deepEqual([world.line(chatId).state, turns(chatId), world.runs()], ['working', ['running'], []]);
  assert.deepEqual(world.said(chatId), ['> --look at $(this)']);
  const [shell] = await shells.list();
  assert.deepEqual([shell!.projectId, shell!.isAgent, world.core.terminals.shellOf(chatId)], ['p', true, shell!.id]);
  await until('what it has drawn', async () => (await shells.textForAgent(shell!.id)).includes('Hello from the screen'));

  // While it runs, one writes to it there.
  await assert.rejects(world.send(chatId, 'more'), { code: 'cannot' });
  await assert.rejects(world.act({ type: 'archive', chatId, archived: true }), { code: 'busy' });
  leave(0);
  await until('the end', () => world.line(chatId).state === 'resting');
  assert.deepEqual(turns(chatId), ['done']);

  leave(3);
  await world.act({ type: 'change', chatId, options: { permission: 'ask' } });
  await world.send(chatId, 'again');
  await until('the second end', () => turns(chatId).length === 2 && turns(chatId)[1] !== 'running');
  assert.deepEqual(noted()[1].words, ['--resume', first.words[2]]);
  assert.deepEqual(turns(chatId), ['done', 'failed']);
  assert.match(world.of(chatId, 'turn')[1]!.body.error!.text, /Screen has ended with code 3/);
  assert.ok(world.of(chatId, 'said').some(({ body }) => body.text.includes('write it there')), 'it took no message this time, and that is said');
  assert.equal((await shells.list()).length, 1, 'the old terminal went when the new one came');
});

test('the core goes and comes back: the program lives on, and what ended meanwhile is known', async (t) => {
  const it = await open(t);
  const { world, noted, leave, turns } = it;
  const chatId = await world.begin('hello', { adapter: 'own:screen', options });
  await until('its program', () => noted().length === 1);
  it.shells.leave();
  await world.restart();
  it.hold();
  await until('the terminal is held again', () => world.core.terminals.isHeld(chatId));
  assert.ok(signal(noted()[0].pid, 0));
  assert.deepEqual([world.line(chatId).state, turns(chatId)], ['working', ['running']]);
  it.shells.leave();
  await world.restart(async () => {
    leave(0);
    for (; signal(noted()[0].pid, 0); ) await new Promise((resolve) => setTimeout(resolve, 5));
  });
  it.hold();
  await until('the end', () => world.line(chatId).state === 'resting');
  assert.deepEqual(turns(chatId), ['done']);
});

test('stop ends the program; a program that is not there is said in the chat', async (t) => {
  const { world, noted, turns, shells } = await open(t);
  const chatId = await world.begin('hello', { adapter: 'own:screen', options });
  await until('its program', () => noted().length === 1);
  // Also when the person has taken its card away meanwhile.
  world.core.services.agents.removeCard('screen');
  await world.act({ type: 'stop', chatId });
  await until('the end', () => world.line(chatId).state === 'resting');
  assert.deepEqual(turns(chatId), ['stopped']);
  for (; signal(noted()[0].pid, 0); ) await new Promise((resolve) => setTimeout(resolve, 5));
  await world.act({ type: 'stop', chatId });
  assert.deepEqual(await shells.list(), []);

  await world.core.services.agents.addCard(card, true);
  rmSync(path.join(world.root, 'bin/screen-agent'));
  const other = await world.begin('hello', { adapter: 'own:screen', options });
  assert.deepEqual([world.line(other).state, turns(other)], ['resting', []]);
  assert.match(world.of(other, 'said').at(-1)!.body.text, /Screen is not installed/);
});

test('the same first message twice begins one terminal', async (t) => {
  const { world, noted, shells } = await open(t);
  const [chatId, first] = ['chatoftwice1', message('hello')];
  const begin = { type: 'chat-begin', chatId, projectId: 'p', adapter: 'own:screen', options, message: first, ownFolder: false } as const;
  await Promise.all([world.act(begin), world.act(begin)]);
  await world.act(begin);
  await until('its program', () => noted().length === 1);
  assert.equal((await shells.list()).length, 1);
});

test('without a runner its agent has our tools all the same, as the command cindertrack, and each run a right of its own', async (t) => {
  const http = createServer().listen(0, '127.0.0.1');
  await once(http, 'listening');
  t.after(() => http.close());
  const { world, noted, leave } = await open(t, `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`);
  http.on('request', mcpOver({ enter: (token) => world.core.enter(token) }));
  const chatId = await world.begin('hello', { adapter: 'own:screen', options });
  await until('its program', () => noted().length === 1);
  const goal = (at: number, ...words: string[]) => promisify(execFile)('cindertrack', ['goal', ...words], { env: noted()[at].tools }).then(({ stdout }) => stdout, ({ stdout }) => stdout);
  await goal(0, 'open', '--title', 'Quick', '--wish', 'Fast');
  assert.deepEqual(world.core.goals.lines().map(({ title }) => title), ['Quick']);
  leave(0);
  await until('the end', () => world.line(chatId).state === 'resting');
  await world.send(chatId, 'again');
  await until('its next program', () => noted().length === 2);
  assert.match(await goal(0, 'ready'), /token is not valid/);
  assert.match(await goal(1, 'ready'), /still wanted/);
});
