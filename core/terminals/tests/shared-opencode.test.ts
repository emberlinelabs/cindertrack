// The whole way with a real agent: the core, a runner, the process of the shells and `opencode` itself, on a stand-in for its model.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test, type TestContext } from 'node:test';

import { modelServer } from '../../../adapters/acp/tests/model-server.ts';
import { openWorld as openOpenCode } from '../../../adapters/acp/tests/world.ts';
import { opencode } from '../../../adapters/acp/profiles/opencode.ts';
import { lookFor } from '../../../adapters/acp/programs.ts';
import { processesBelow, signal } from '../../../adapters/processes.ts';
import type { ShellLine } from '../../../protocol/shells.ts';
import { openWorld, until } from '../../chats/tests/world.ts';
import { folderOf } from '../../live/from-store.ts';
import { createShells, type Shells } from '../../shells/shells.ts';

const skip = lookFor('opencode', process.env) ? false : 'OpenCode is not installed';
const model = await modelServer({
  one: [{ say: 'First' }], two: [{ say: 'Second' }], three: [{ say: 'Third' }], four: [{ say: 'Fourth' }], five: [{ say: 'Fifth' }],
  wait: [{ call: { name: 'shell', input: { command: 'until [ -e go ]; do sleep 0.02; done', description: 'x' } } }, { say: 'Waited' }],
});
after(() => model.close());

async function open(t: TestContext) {
  const { adapter, environment } = await openOpenCode(opencode, model, '');
  const w = await openWorld(t, {}, { environment: () => ({ ...environment, PATH: process.env.PATH! }), outsideOf: [adapter] });
  let shells!: Shells;
  let line: ShellLine | undefined;
  const hold = () => {
    shells = createShells({ home: w.home, folderOf: folderOf(w.store), agentsMayRead: () => true });
    shells.onList((all) => (line = all[0]));
    w.core.shared.use(shells);
  };
  hold();
  t.after(() => shells.leave());
  const shows = async (words: string, from = shells) => {
    for (const end = Date.now() + 20_000; !(await from.textForAgent(line!.id)).replace(/\s/g, '').includes(words.replace(/\s/g, '')); ) if (Date.now() > end) assert.fail(`never shown: ${words}. ${await from.textForAgent(line!.id)}`);
  };
  const type = async (words: string, from = shells) => {
    await from.press(line!.id, words);
    await shows(words, from);
    await from.press(line!.id, '\r');
  };
  const chatId = await w.begin('one', { adapter: 'opencode', options: { model: null, effort: null, permission: 'free', fast: false } });
  await w.turns(chatId, 1);
  await w.act({ type: 'terminal', chatId, on: true });
  await until('the terminal', () => line?.state === 'running');
  await shows('First');
  // It passes by an Enter as long as it does not know its model.
  await shows('Small House');
  return { w, chatId, hold, shows, type, get shells() { return shells; }, get line() { return line; } };
}

test('OpenCode in the chat and in its terminal: every turn stands in the chat once, over the death of the core and after the terminal is closed', { skip }, async (t) => {
  const it = await open(t);
  const { w, chatId } = it;
  await it.type('two');
  await w.turns(chatId, 2);
  await w.send(chatId, 'three');
  await w.turns(chatId, 3);
  // As when the page is opened: what our own process tells is not read a second time.
  await w.core.bring(chatId);
  const all = ['> one', 'First', '> two', 'Second', '> three', 'Third'];
  assert.deepEqual(w.said(chatId), all);

  const pid = it.line!.pid;
  await it.type('wait');
  await until('its command', () => w.of(chatId, 'act').length > 0);
  it.shells.leave();
  await w.restart(async () => {
    // While no core is there the turn ends, and somebody goes on in the terminal.
    const between = createShells({ home: w.home, folderOf: () => null, agentsMayRead: () => true });
    try {
      fs.writeFileSync(path.join(w.work, 'go'), '');
      await it.shows('Waited', between);
      await it.type('four', between);
      await it.shows('Fourth', between);
    } finally {
      // Its line would keep this process alive for ever.
      between.leave();
    }
  });
  it.hold();
  await w.turns(chatId, 5);
  all.push('> wait', 'Waited', '> four', 'Fourth');
  assert.deepEqual([w.said(chatId), (await it.shells.list())[0]!.pid], [all, pid]);

  await w.act({ type: 'terminal', chatId, on: false });
  await until('it is closed', () => it.line === undefined);
  await w.core.bring(chatId);
  await w.send(chatId, 'five');
  await w.turns(chatId, 6);
  all.push('> five', 'Fifth');
  assert.deepEqual(w.said(chatId), all);
  assert.equal(w.startOf(chatId).inTerminal, undefined);
  const asked = JSON.stringify(model.asked.at(-1).messages);
  for (const words of all.slice(0, -1)) assert.ok(asked.includes(words.replace('> ', '')), `OpenCode remembers ${words}`);
  assert.deepEqual(w.of(chatId, 'said'), []);
});

test('the runner is killed in the middle of a turn: no process of it is left, and the chat goes on without the terminal', { skip }, async (t) => {
  const it = await open(t);
  const { w, chatId } = it;
  await it.type('wait');
  const pid = (await w.pidOf(chatId))!;
  const below = await until('its server and its command', () => { const found = processesBelow(pid); return found.length >= 2 ? found : null; });
  const all = [pid, ...below, it.line!.pid!];
  signal(pid, 'SIGKILL');
  await until('the terminal is closed', () => it.line === undefined);
  await until('all have ended', () => all.every((one) => !signal(one, 0)));
  await w.send(chatId, 'two');
  await until('it goes on', () => w.said(chatId).at(-1) === 'Second');
  assert.deepEqual(w.said(chatId), ['> one', 'First', '> wait', '> two', 'Second']);
  assert.equal(w.startOf(chatId).inTerminal, undefined);
});
