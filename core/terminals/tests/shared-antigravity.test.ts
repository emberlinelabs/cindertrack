// The whole way with a real agent: the core, a runner, the process of the shells and `agy` itself, where it is installed, on a stand-in for its provider.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';

import { acpAdapter } from '../../../adapters/acp/index.ts';
import { antigravity } from '../../../adapters/acp/profiles/antigravity.ts';
import { environment, skip, standIn } from '../../../adapters/acp/tests/antigravity-world.ts';
import { signal } from '../../../adapters/processes.ts';
import type { ShellLine } from '../../../protocol/shells.ts';
import { openWorld, until } from '../../chats/tests/world.ts';
import { folderOf } from '../../live/from-store.ts';
import { createShells, type Shells } from '../../shells/shells.ts';

const adapter = acpAdapter(antigravity);
const untilTrue = async (ready: () => Promise<boolean>) => {
  for (const end = Date.now() + 20_000; !(await ready()); await pause(20)) if (Date.now() > end) assert.fail('never typed');
};

test('Antigravity in the chat and in its terminal: every turn stands in the chat once, over the death of the core and of the runner, and after the terminal is closed', { skip }, async (t) => {
  const w = await openWorld(t, {}, { environment: () => environment, outsideOf: [adapter] });
  let shells!: Shells;
  let line: ShellLine | undefined;
  const hold = () => {
    shells = createShells({ home: w.home, folderOf: folderOf(w.store), agentsMayRead: () => true });
    shells.onList((all) => (line = all[0]));
    w.core.shared.use(shells);
  };
  hold();
  t.after(async () => {
    for (const { id } of await shells.list()) await shells.close(id, true);
    shells.leave();
  });
  const shows = async (words: string, from = shells) => {
    for (const end = Date.now() + 20_000; !(await from.textForAgent(line!.id)).replace(/\s/g, '').includes(words.replace(/\s/g, '')); ) if (Date.now() > end) assert.fail(`never shown: ${words}. ${await from.textForAgent(line!.id)}`);
  };
  const type = async (words: string, from = shells) => {
    // So much that the empty box is in it: the lines below that are drawn again behind the letters.
    const end = (await from.textForAgent(line!.id)).slice(-400);
    await from.press(line!.id, words);
    // It draws other things in between, so behind what stood there the letters only have to come in their order. A space it may leave out: the place is empty.
    const letters = words.replace(/\s/g, '');
    await untilTrue(async () => {
      const text = await from.textForAgent(line!.id);
      let at = 0;
      for (const letter of text.slice(text.lastIndexOf(end) + end.length)) if (letter === letters[at]) at++;
      return at === letters.length;
    });
    await from.press(line!.id, '\r');
  };

  const chatId = await w.begin('say: One', { adapter: 'antigravity' });
  await w.turns(chatId, 1);
  await w.act({ type: 'terminal', chatId, on: true });
  await until('the terminal', () => line?.state === 'running');
  // Its box stands there before the conversation does, and takes nothing until then.
  await shows('say: One');
  await type('say: Two');
  await w.turns(chatId, 2);
  await w.send(chatId, 'say: Three');
  await w.turns(chatId, 3);
  // As when the page is opened: what our own process tells is not read a second time.
  await w.core.bring(chatId);
  const all = ['> say: One', 'One', '> say: Two', 'Two', '> say: Three', 'Three'];
  assert.deepEqual(w.said(chatId), all);

  // The core dies while an answer grows, and somebody goes on in the terminal while there is none.
  await type('hold: Four');
  await until('it is asked', () => standIn.asked.some(({ words }) => words === 'hold: Four'));
  const pid = line!.pid;
  shells.leave();
  await w.restart(async () => {
    standIn.go();
    const between = createShells({ home: w.home, folderOf: () => null, agentsMayRead: () => true });
    try {
      await shows('Four', between);
      await type('say: Five', between);
      await until('it has answered', () => standIn.asked.some(({ words }) => words === 'say: Five'));
    } finally {
      // Its line would keep this process alive for ever.
      between.leave();
    }
  });
  hold();
  await w.turns(chatId, 5);
  all.push('> hold: Four', 'Four', '> say: Five', 'Five');
  assert.deepEqual([w.said(chatId), line?.pid ?? (await shells.list())[0]!.pid], [all, pid]);

  await w.act({ type: 'terminal', chatId, on: false });
  await until('it is closed', () => line === undefined);
  await w.core.bring(chatId);
  await w.send(chatId, 'say: Six');
  await w.turns(chatId, 6);
  all.push('> say: Six', 'Six');
  assert.deepEqual(w.said(chatId), all);

  // The runner is killed: its program goes with it, the chat goes on, and nothing of the terminal stays behind.
  await w.act({ type: 'terminal', chatId, on: true });
  await until('the terminal is there again', () => line?.state === 'running');
  await shows('say: Six');
  const [program, runner, run] = [line!.pid!, await w.pidOf(chatId), w.chat(chatId).runId!];
  signal(runner, 'SIGKILL');
  await until('the terminal is gone', () => line === undefined && !signal(program, 0));
  await w.send(chatId, 'say: Seven');
  await w.turns(chatId, 7);
  assert.deepEqual(w.said(chatId), [...all, '> say: Seven', 'Seven']);
  await until('what the killed one had is cleared away', () => !fs.existsSync(path.join(w.home, 'run', run)));
});
