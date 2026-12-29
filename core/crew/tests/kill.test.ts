// The core is killed in every moment of a helper's life. What two parents hear, and what is left on the disk, is as if nobody had.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';

import { scriptedEnvironment, type Step } from '../../../adapters/testkit/scripted.ts';
import { newId } from '../../../protocol/ids.ts';
import { dice } from '../../chats/tests/dice.ts';
import { Remote, type Look } from '../../chats/tests/remote.ts';
import { frugal, message, options, until } from '../../chats/tests/world.ts';
import { newFolder, newRepository, put, replaceGit, sh } from '../../git/tests/repositories.ts';
import { settingsOn } from '../../settings.ts';
import { openStore } from '../../store/open.ts';
import { began, over, person, says, waited } from './world.ts';
import { isDeep, someOf } from '../../../adapters/testkit/deep.ts';

const processesNaming = (words: string) =>
  spawnSync('ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout.split('\n').filter((line) => line.includes(words));

/** One for each of its helpers, and one that hears that there are no more. */
const mostWaits = 5;

/** One core with two chats that begin helpers, over a repository with open changes. */
function stage() {
  const root = newFolder('stage');
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  const work = newRepository();
  put(work, 'a.txt', 'open\n');
  const go = (name: string) => path.join(root, `go-${name}`);
  const takes = (ms: number, n: string): Step[] => [{ step: 'process', command: ['sh', '-c', `sleep ${ms / 1000}; : > '${go(n)}-{n}'`] }, { step: 'go', file: `${go(n)}-{n}` }];
  const script: Record<string, Step[]> = {
    first: [began, person, { step: 'go', file: go('first') }, over],
    // It waits by its tool again and again, and an act shows each time that it has the answer.
    second: [began, person, ...Array.from({ length: mostWaits }, (_, nth): Step[] => [waited('running', nth), { step: 'go', file: go(`answered-${nth}`) }, waited('ok', nth)]).flat(), over],
  };
  // Each has a sign of its own.
  for (const n of [0, 1, 2, 3]) {
    script[`short ${n}`] = [began, person, ...takes(20, `short-${n}`), says('Short is done'), over];
    script[`slow ${n}`] = [began, person, ...takes(300, `slow-${n}`), says('Slow is done'), over];
  }
  const store = openStore(path.join(home, 'cindertrack.db'));
  settingsOn(store.settings).change('all', { ...frugal, delegation: { ...frugal.delegation, providers: [], how: 'same' }, surfaces: false });
  store.close();
  const remote = new Remote({ home, work, environment: scriptedEnvironment(path.join(root, 'script.json'), script), restMs: 1000 });
  const begin = async (words: string) => {
    const chatId = newId();
    await remote.act({ type: 'chat-begin', chatId, projectId: 'p', adapter: 'scripted', options, message: message(words), ownFolder: false });
    await remote.until(chatId, 'its turn', ({ rows }) => rows.some((row) => row.kind === 'words'));
    return chatId;
  };
  return { root, home, work, remote, begin, go: (name: string) => fs.writeFileSync(go(name), '') };
}
type Stage = ReturnType<typeof stage>;

/** Nothing is open any more: all have ended, their parents know, and the copies that checks worked in are gone. */
async function settled({ home, remote }: Stage, parents: string[]): Promise<void> {
  // A second reader of the file is what SQLite is made for; it only looks.
  const store = openStore(path.join(home, 'cindertrack.db'));
  try {
    await until('every end is told', () => store.helpers.atWork().length + store.helpers.waiting().length + store.helpers.owed().length === 0, 120_000);
    await until('no copy is left', () => store.helpers.checks().every(({ made }) => !made?.folder), 120_000);
  } finally {
    store.close();
  }
  for (const chatId of parents) await remote.until(chatId, 'its rest', ({ line }) => line.state === 'resting' && line.queue.length === 0);
}

/** `answers`: what the calls of a parent gave it, beside its messages. */
async function check({ root, home, work, remote }: Stage, parents: string[], count: number, answers: string[]): Promise<void> {
  await remote.close();
  const store = openStore(path.join(home, 'cindertrack.db'));
  const all = parents.flatMap((id) => store.helpers.ofParent(id));
  const wordsOf = (id: string) => store.olderRows(id, Number.MAX_SAFE_INTEGER, 1000).items.flatMap((row) => (row.kind === 'words' && row.body.who === 'person' ? [row.body] : []));
  const read = [...parents.flatMap((id) => wordsOf(id).map(({ text }) => text)), ...answers].join('\n');
  const own = all.filter((row) => row.ownFolder);
  const lines = all.map((row) => ({ name: row.name, how: row.how, told: read.split(`===== ${row.id}.1 =====`).length - 1, begun: wordsOf(row.id).length }));
  store.close();
  assert.deepEqual(lines, all.map(({ name }) => ({ name, how: 'done', told: 2, begun: 1 })), `${JSON.stringify(lines, null, 1)}\n${read}`);
  assert.equal(all.length, count, 'none is begun twice');
  assert.deepEqual(sh(work, 'worktree', 'list', '--porcelain').split('\n').filter((line) => line.startsWith('worktree ')).length, 1 + own.length, 'only the folders helpers made something in are left');
  assert.equal(sh(work, 'branch').split('\n').length, 1 + own.length);
  assert.equal(fs.readdirSync(path.join(home, 'worktrees')).length, own.length);
  assert.equal(sh(work, 'status', '--porcelain'), ' M a.txt');
  await until(`no process is left:\n${processesNaming(root).join('\n')}`, () => processesNaming(root).length === 0);
}

async function end({ root, remote }: Stage): Promise<void> {
  await remote.kill().catch(() => {});
  for (const line of processesNaming(root)) process.kill(Number.parseInt(line, 10), 'SIGKILL');
}

/** One helper with a folder of its own, one that reads, and a parent whose turn is over when they end. Gives what was written down. */
async function cutAt(cutHelpers: string): Promise<string[]> {
  const s = stage();
  const { remote, home } = s;
  try {
    remote.start({ cutHelpers });
    const again = cutHelpers === 'never' ? null : remote.ended().then((signal) => { assert.equal(signal, 'SIGKILL'); remote.start(); });
    const chatId = await s.begin('first');
    await remote.tool(chatId, 'goal_open', { title: 'G', wish: 'W' });
    await remote.tool(chatId, 'helper_start', { task: 'short 0', name: 'fox', ownFolder: true });
    await remote.tool(chatId, 'helper_start', { task: 'the names', role: 'reader' });
    s.go('first');
    await again;
    await settled(s, [chatId]);
    await check(s, [chatId], 2, []);
    return cutHelpers === 'never' ? fs.readFileSync(path.join(home, 'helper-steps'), 'utf8').split('\n').filter(Boolean) : [];
  } finally {
    await end(s);
  }
}

test('the core is killed at each step of a helper\'s life: each end is told once, none is begun twice, nothing is left', { timeout: 540_000 }, async (group) => {
  const steps = await cutAt('never');
  group.diagnostic(`${steps.length} steps:\n${steps.join('\n')}`);
  // After one step is before the next, but where a folder is made or taken away in between.
  const cuts = someOf(steps.flatMap((step, n) => [`before ${n + 1}`, ...(/"made"|starting/.test(step) || n === steps.length - 1 ? [`after ${n + 1}`] : [])]));
  const lanes = Array.from({ length: 3 }, async () => {
    for (let cut = cuts.shift(); cut; cut = cuts.shift()) await group.test(cut, () => cutAt(cut!).then(() => {}));
  });
  await Promise.all(lanes);
});

test('twenty kills at random with eight helpers of two parents, one of which waits', { skip: !isDeep && 'npm run test:deep' }, async (t) => {
  const roll = dice(t);
  const s = stage();
  const { remote } = s;
  try {
    remote.start();
    let isOver = false;
    let kills = 0;
    const course = (async () => {
      const [first, second] = [await s.begin('first'), await s.begin('second')];
      await remote.tool(first, 'goal_open', { title: 'G', wish: 'W' });
      const start = (chatId: string, input: object) => remote.tool(chatId, 'helper_start', input).then(({ ok, text }) => assert.ok(ok, text));
      await Promise.all([
        start(first, { task: 'slow 0', name: 'a', ownFolder: true }), start(first, { task: 'the names', role: 'reader' }), start(first, { task: 'short 1', name: 'c' }), start(first, { task: 'use it', role: 'breaker' }),
        start(second, { task: 'slow 1', name: 'e' }), start(second, { task: 'short 2', name: 'f', ownFolder: true }), start(second, { task: 'slow 2', name: 'g', ownFolder: true }), start(second, { task: 'short 3', name: 'h' }),
      ]);
      s.go('first');
      const answers: string[] = [];
      const shown = ({ rows }: Look) => rows.filter((row) => row.kind === 'act' && row.body.state === 'ok').length;
      for (let nth = 0; nth < mostWaits; nth++) {
        answers.push((await remote.tool(second, 'helper_wait')).text);
        s.go(`answered-${nth}`);
        await remote.until(second, 'its act', (look) => shown(look) === nth + 1);
      }
      await settled(s, [first, second]);
      return { parents: [first, second], answers };
    })().finally(() => (isOver = true));
    const killer = (async () => {
      for (; kills < 20 && !isOver; kills++) {
        await pause(roll(4) ? 200 + roll(500) : roll(200));
        if (isOver) break;
        await remote.kill();
        remote.start();
      }
    })();
    const [{ parents, answers }] = await Promise.all([course, killer]);
    t.diagnostic(`${kills} kills`);
    await check(s, parents, 8, answers);
  } finally {
    await end(s);
  }
});

/** The first Git with these words says so with the folder `held`, goes on once `file` is there, and says with `done` that it has ended. */
const heldUntil = (words: string, held: string, file: string, done: string) =>
  `case "$*" in *" ${words} "*) if mkdir '${held}' 2>/dev/null; then until [ -e '${file}' ]; do sleep 0.02; done; "$GIT" "$@"; code=$?; touch '${done}'; exit $code; fi;; esac`;
const linesOf = (work: string, ...args: string[]) => sh(work, ...args).split('\n').length;

test('killed while Git takes a copy away: the next core waits for that Git, then finishes it', async () => {
  const s = stage();
  const { root, remote } = s;
  const [held, listed, gone] = ['held', 'listed', 'gone'].map((name) => path.join(root, name)) as [string, string, string];
  // That Git goes on in the moment that hurts: once the next core has read that the copy is still there.
  const restore = replaceGit(`${heldUntil('worktree remove', held, listed, gone)}
case "$*" in
  *" worktree remove "*) until [ -e '${gone}' ]; do sleep 0.02; done;;
  *" worktree list "*) "$GIT" "$@"; code=$?; [ ! -d '${held}' ] || touch '${listed}'; exit $code;;
esac
exec "$GIT" "$@"`);
  try {
    remote.start();
    const chatId = await s.begin('first');
    await remote.tool(chatId, 'goal_open', { title: 'G', wish: 'W' });
    await remote.tool(chatId, 'helper_start', { task: 'the names', role: 'reader' });
    s.go('first');
    await until('Git takes it away', () => fs.existsSync(held));
    await remote.kill();
    remote.start();
    await settled(s, [chatId]);
    await check(s, [chatId], 1, []);
  } finally {
    restore();
    await end(s);
  }
});

test('killed while Git cuts a folder nobody knows of yet, for a chat and for a helper that was stopped meanwhile: the next core takes it away', async () => {
  const s = stage();
  const { root, home, work, remote } = s;
  const file = (name: string) => path.join(root, name);
  let restore = replaceGit(`${heldUntil('worktree add', file('chat-held'), file('go-on'), file('chat-done'))}\nexec "$GIT" "$@"`);
  try {
    remote.start();
    const chatId = newId();
    const asked = remote.act({ type: 'chat-begin', chatId, projectId: 'p', adapter: 'scripted', options, message: message('first'), ownFolder: true });
    await until('Git cuts it', () => fs.existsSync(file('chat-held')));
    await remote.kill();
    // Asked again by the page, it cuts another.
    remote.start();
    await asked;
    s.go('on');
    await until('that Git is done', () => fs.existsSync(file('chat-done')));
    await until('only the chat has a folder', () => linesOf(work, 'worktree', 'list') === 2 && linesOf(work, 'branch') === 2);

    restore();
    restore = replaceGit(`${heldUntil('worktree add', file('helper-held'), file('go-helper'), file('helper-done'))}\nexec "$GIT" "$@"`);
    await remote.kill();
    remote.start();
    await remote.until(chatId, 'its turn', ({ rows }) => rows.some((row) => row.kind === 'words'));
    await remote.tool(chatId, 'helper_start', { task: 'short 0', name: 'fox', ownFolder: true });
    await until('Git cuts it', () => fs.existsSync(file('helper-held')));
    const store = openStore(path.join(home, 'cindertrack.db'));
    const [fox] = store.helpers.ofParent(chatId);
    await remote.act({ type: 'stop', chatId: fox!.id });
    assert.equal(store.helpers.get(fox!.id)!.state, 'ended');
    store.close();
    await remote.kill();
    remote.start();
    s.go('helper');
    await until('that Git is done', () => fs.existsSync(file('helper-done')));
    await until('only the chat has a folder', () => linesOf(work, 'worktree', 'list') === 2 && linesOf(work, 'branch') === 2);
    s.go('first');
    await remote.until(chatId, 'its rest', ({ line }) => line.state === 'resting' && line.queue.length === 0);
  } finally {
    restore();
    await end(s);
  }
});
