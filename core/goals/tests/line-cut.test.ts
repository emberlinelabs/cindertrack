// The core is killed while the second of a line lands. What lands is whole or not there, and the line goes on.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { scriptedEnvironment } from '../../../adapters/testkit/scripted.ts';
import { newId } from '../../../protocol/ids.ts';
import { Remote } from '../../chats/tests/remote.ts';
import { endRunners, frugal, message, options } from '../../chats/tests/world.ts';
import { newFolder, newRepository, put, read, sh } from '../../git/tests/repositories.ts';
import { settingsOn } from '../../settings.ts';
import { openStore } from '../../store/open.ts';
import { works } from './ready.ts';
import { someOf } from '../../../adapters/testkit/deep.ts';

const tests = '[ "$(ls two.txt more.txt 2>/dev/null | wc -l | tr -d " ")" != 1 ]';

async function cutRow(cut: string) {
  const folder = newRepository({ 'a.txt': 'one\n', 'b.txt': 'one\n' });
  const root = newFolder('home');
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  const built = path.join(root, 'built');
  const store = openStore(path.join(home, 'cindertrack.db'));
  settingsOn(store.settings).change('all', { ...frugal, landing: { how: 'merge', into: null, after: `echo built >> '${built}'`, commits: 'app' }, tests });
  store.close();
  const script = { one: works('echo 1 > one.txt'), two: works('echo 2 > two.txt; echo 2 > more.txt'), three: works('echo 3 > three.txt') };
  const remote = new Remote({ home, work: folder, environment: scriptedEnvironment(path.join(root, 'script.json'), script), restMs: 60_000 });
  try {
    remote.start({ cut });
    const chats: string[] = [];
    for (const name of Object.keys(script)) {
      const chatId = newId();
      chats.push(chatId);
      await remote.act({ type: 'chat-begin', chatId, projectId: 'p', adapter: 'scripted', options, message: message(name), ownFolder: true });
      await remote.until(chatId, 'the work', ({ rows }) => rows.some((row) => row.kind === 'turn' && row.body.how === 'done'));
      await remote.tool(chatId, 'goal_open', { title: name, wish: `Make ${name}` });
      await remote.tool(chatId, 'goal_prove', { kind: 'tests', command: tests });
      assert.equal((await remote.tool(chatId, 'goal_ready')).ok, true);
    }
    put(folder, 'b.txt', 'mine\n');
    const goals = await Promise.all((await remote.goals()).map(async ({ id }) => ({ goalId: id, seen: (await remote.goal(id))!.lands!.seen })));
    const pressed = remote.act({ type: 'goals-land', goals });
    if (cut !== 'never') {
      assert.equal(await remote.ended(), 'SIGKILL');
      const there = newFolder('main');
      execFileSync('sh', ['-c', `git -C '${folder}' archive main | tar -x -C '${there}'`]);
      execFileSync('sh', ['-c', tests], { cwd: there });
      assert.equal(read(folder, 'b.txt'), 'mine\n');
      remote.start();
    }
    await pressed;
    for (;;) {
      const lines = await remote.goals();
      if (lines.every(({ state, waitsToLand }) => state !== 'landing' && waitsToLand === undefined) && (await afterwards(chats[2]!))) {
        return { folder, states: lines.map(({ state, question }) => question?.text ?? state), notes: read(home, 'steps').split('\n').filter(Boolean), built: fs.existsSync(built) ? read(root, 'built').split('\n').length - 1 : 0 };
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  } finally {
    await remote.close().catch(() => {});
    await remote.kill().catch(() => {});
    endRunners(home);
  }

  /** The command after the last has ended, or is known to be cut off. */
  async function afterwards(chatId: string): Promise<boolean> {
    return (await remote.look(chatId))!.rows.some((row) => row.kind === 'said' && /ran after it|nobody knows how far/.test(row.body.text));
  }
}

const whole = await cutRow('never');

test('the core is killed at each step of the second of three: each lands once, the tests of the branch are green at every moment', { concurrency: 2 }, async (group) => {
  const ends = whole.notes.flatMap((step, at) => (step === 'over' ? [at + 1] : []));
  assert.equal(ends.length, 3);
  const cuts = Array.from({ length: ends[1]! - ends[0]! + 1 }, (_, at) => `after ${ends[0]! + at}`);
  await Promise.all(['never', ...someOf(cuts, 3)].map((cut) => group.test(cut, async () => {
    const { folder, states, built } = cut === 'never' ? whole : await cutRow(cut);
    assert.deepEqual(states, ['done', 'done', 'done']);
    assert.equal(sh(folder, 'log', '--no-merges', '--format=%s', 'main').split('\n').sort().join(), 'first,one,three,two');
    assert.equal(sh(folder, 'status', '--porcelain', '-uall'), ' M b.txt');
    assert.equal(read(folder, 'b.txt'), 'mine\n');
    assert.equal(built, 1);
  })));
});
