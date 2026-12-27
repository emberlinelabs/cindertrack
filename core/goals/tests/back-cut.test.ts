// The core is killed while a landing is taken back: the next one ends it, once, and nothing of the person's is lost.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { scriptedEnvironment } from '../../../adapters/testkit/scripted.ts';
import { newId } from '../../../protocol/ids.ts';
import { Remote } from '../../chats/tests/remote.ts';
import { endRunners, frugal, message, options, until } from '../../chats/tests/world.ts';
import { commit, newFolder, newProject, put, read, sh } from '../../git/tests/repositories.ts';
import { settingsOn } from '../../settings.ts';
import { openStore } from '../../store/open.ts';
import { mergePush, works } from './ready.ts';

const progress = new Map<string, () => string>();

async function cutBack(cut: string) {
  const { folder, server } = newProject({ 'a.txt': 'one\n', 'b.txt': 'one\n' });
  const root = newFolder('home');
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  const store = openStore(path.join(home, 'cindertrack.db'));
  settingsOn(store.settings).change('all', { ...frugal, landing: mergePush });
  store.close();
  let at = 'work';
  progress.set(cut, () => `${at}, ${fs.existsSync(path.join(home, 'steps')) ? read(home, 'steps').split('\n').join(' ') : ''}`);
  const remote = new Remote({ home, work: folder, environment: scriptedEnvironment(path.join(root, 'script.json'), { work: works('echo goal > a.txt; echo goal > new.txt') }), restMs: 60_000 });
  try {
    remote.start({ cut });
    const chatId = newId();
    await remote.act({ type: 'chat-begin', chatId, projectId: 'p', adapter: 'scripted', options, message: message('work'), ownFolder: true });
    await remote.until(chatId, 'the work', ({ rows }) => rows.some((row) => row.kind === 'turn' && row.body.how === 'done'));
    await remote.tool(chatId, 'goal_open', { title: 'the goal', wish: 'Make it' });
    await remote.tool(chatId, 'goal_prove', { kind: 'missing', text: 'It has no tests' });
    assert.equal((await remote.tool(chatId, 'goal_ready')).ok, true);
    const { id } = (await remote.goals())[0]!;
    await remote.act({ type: 'goal-land', goalId: id, seen: (await remote.goal(id))!.lands!.seen });
    for (let now = 'landing'; now !== 'done'; now = (await remote.goals())[0]!.state) {
      assert.equal(now, 'landing', JSON.stringify((await remote.goals())[0]!.question));
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    at = 'landed';
    commit(folder, 'later', { 'later.txt': 'later\n' });
    put(folder, 'b.txt', 'mine\n');
    const pressed = remote.act({ type: 'goal-take-back', goalId: id, seen: (await remote.goal(id))!.takesBack!.seen }).catch((error) => error);
    if (cut !== 'never') {
      at = 'pressed';
      assert.equal(await remote.ended(), 'SIGKILL');
      at = 'killed';
      remote.start();
    }
    await pressed;
    let page = await remote.goal(id);
    for (const end = Date.now() + 60_000; !page!.landed!.what.back; page = await remote.goal(id)) {
      assert.ok(Date.now() < end && page!.stuck === null, `never taken back: ${JSON.stringify(page)}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await until('the folder', () => sh(folder, 'rev-parse', 'main') === page!.landed!.what.back!.commit);
    return { folder, server, notes: read(home, 'steps').split('\n').filter(Boolean) };
  } finally {
    await remote.close().catch(() => {});
    await remote.kill().catch(() => {});
    endRunners(home);
  }
}

const whole = await cutBack('never');
/** One that never ends says how far it came. */
const inTime = (cut: string) => Promise.race([cutBack(cut), new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${cut} never ended: ${progress.get(cut)?.()}`)), 120_000).unref())]);

test('killed at each step of taking back, it is undone once here and on the server', { concurrency: 2 }, async (group) => {
  const first = whole.notes.indexOf('back') + 1;
  assert.deepEqual(whole.notes.slice(first - 1), ['back', 'back', 'back']);
  const cuts = ['never', ...[0, 1, 2].flatMap((at) => [`before ${first + at}`, `after ${first + at}`])];
  await Promise.all(cuts.map((cut) => group.test(cut, async () => {
    const { folder, server } = cut === 'never' ? whole : await inTime(cut);
    assert.equal(sh(folder, 'log', '--no-merges', '--format=%s', 'main').split('\n').join(), 'Revert "the goal",later,the goal,first');
    assert.equal(sh(folder, 'rev-parse', 'main'), sh(server, 'rev-parse', 'main'));
    assert.deepEqual([sh(folder, 'ls-files'), read(folder, 'a.txt'), sh(folder, 'status', '--porcelain')], ['a.txt\nb.txt\nlater.txt', 'one\n', ' M b.txt']);
  })));
});
