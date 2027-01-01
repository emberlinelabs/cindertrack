// The whole way with a real agent: the core, a runner, the process of the shells and `claude` itself, on a stand-in for its provider.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { claude } from '../../../adapters/claude/index.ts';
import { openWorld as openClaude } from '../../../adapters/claude/tests/world.ts';
import type { ShellLine } from '../../../protocol/shells.ts';
import { openWorld, until } from '../../chats/tests/world.ts';
import { folderOf } from '../../live/from-store.ts';
import { createShells, type Shells } from '../../shells/shells.ts';

const { environment, standIn } = await openClaude();

test('Claude in the chat and in its terminal: every turn stands in the chat once, over the death of the core and after the terminal is closed', async (t) => {
  const w = await openWorld(t, {}, { environment: () => environment, outsideOf: [claude] });
  fs.mkdirSync(environment.CLAUDE_CONFIG_DIR!, { recursive: true });
  fs.writeFileSync(path.join(environment.CLAUDE_CONFIG_DIR!, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, theme: 'dark', lastOnboardingVersion: '99.0.0', hasSeenAutoDefaultNotice: true, projects: { [fs.realpathSync(w.work)]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } } }));
  let shells!: Shells;
  let line: ShellLine | undefined;
  const hold = () => {
    shells = createShells({ home: w.home, folderOf: folderOf(w.store), agentsMayRead: () => true });
    shells.onList((all) => (line = all[0]));
    w.core.shared.use(shells);
  };
  hold();
  t.after(() => {
    shells.leave();
    standIn.strayed.splice(0, standIn.strayed.length, ...standIn.strayed.filter((one) => one !== 'downloads.claude.ai:443'));
  });
  const shows = async (words: string, from = shells) => {
    for (const end = Date.now() + 20_000; !(await from.textForAgent(line!.id)).replace(/\s/g, '').includes(words.replace(/\s/g, '')); ) if (Date.now() > end) assert.fail(`never shown: ${words}. ${await shells.textForAgent(line!.id)}`);
  };
  const type = async (words: string, into = shells) => {
    await into.press(line!.id, words);
    await shows(words, into);
    const isAsked = () => standIn.asked.some(({ prompt }) => prompt === words);
    // Now and then Claude lets an Enter go by that comes right behind the words. A person presses it again, and so does `terminal-box.ts`.
    for (const end = Date.now() + 20_000; !isAsked(); ) {
      if (Date.now() > end) assert.fail(`never asked: ${words}. ${await into.textForAgent(line!.id)}`);
      await into.press(line!.id, '\r');
      for (const again = Date.now() + 1_000; !isAsked() && Date.now() < again; ) await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };

  const chatId = await w.begin('say: One', { adapter: 'claude' });
  await w.turns(chatId, 1);
  await w.act({ type: 'terminal', chatId, on: true });
  await until('the terminal', () => line?.state === 'running');
  await shows('One');
  await type('say: Two');
  await w.turns(chatId, 2);
  await w.send(chatId, 'say: Three');
  await w.turns(chatId, 3);
  // As when the page is opened: what our own process tells is not read a second time.
  await w.core.bring(chatId);
  const all = ['> say: One', 'One', '> say: Two', 'Two', '> say: Three', 'Three'];
  assert.deepEqual(w.said(chatId), all);

  const pid = line!.pid;
  shells.leave();
  await w.restart(async () => {
    // While no core is there somebody goes on in the terminal.
    const between = createShells({ home: w.home, folderOf: () => null, agentsMayRead: () => true });
    try {
      await type('say: Four', between);
    } finally {
      // Its line would keep this process alive for ever.
      between.leave();
    }
  });
  hold();
  await w.turns(chatId, 4);
  all.push('> say: Four', 'Four');
  assert.deepEqual([w.said(chatId), line?.pid ?? (await shells.list())[0]!.pid], [all, pid]);

  await w.act({ type: 'terminal', chatId, on: false });
  await until('it is closed', () => line === undefined);
  await w.core.bring(chatId);
  await w.send(chatId, 'say: Five');
  await w.turns(chatId, 5);
  all.push('> say: Five', 'Five');
  assert.deepEqual(w.said(chatId), all);
  assert.equal(w.startOf(chatId).inTerminal, undefined);
  const asked = JSON.stringify(standIn.asked.findLast(({ prompt }) => prompt === 'say: Five')!.body.messages);
  for (const words of ['say: Two', 'say: Three', 'say: Four']) assert.ok(asked.includes(words), `Claude remembers ${words}`);
  assert.deepEqual(w.of(chatId, 'said'), []);
});
