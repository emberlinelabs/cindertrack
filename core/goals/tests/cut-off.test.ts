import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { commit, newFolder, newProject, pushFromElsewhere, put, read, replaceGit, sh, temporary } from '../../git/tests/repositories.ts';
import { type LandingGoal, type LandingOrder, land, type Note, resumeLanding } from '../land.ts';
import { at, inPlace, mergePush, newProjectWithGoal, newTools, status } from './landing.ts';
import { someOf } from '../../../adapters/testkit/deep.ts';

// Counts the commands that write, and ends the core at one of them: without running it, after it, or while it goes on alone.
const shim = (folder: string, cut: string) => `
sub=; skip=
for a in "$@"; do
  if [ "$skip" ]; then skip=; continue; fi
  case "$a" in -c) skip=1;; -*) ;; *) sub=$a; break;; esac
done
case "$sub $*" in
  add*|commit*|fetch*|"merge "*|push*|update-ref*|worktree*" worktree remove "*)
    echo "$sub" >> '${folder}/writes'
    now=$(( $(wc -l < '${folder}/writes') ))
    case '${cut}' in
      "before write $now") kill -9 $PPID; exit 1;;
      "after write $now") "$GIT" "$@"; kill -9 $PPID; exit 1;;
      "during write $now") kill -9 $PPID;;
      "waiting in write $now") kill -9 $PPID; until [ -e '${folder}/go' ]; do sleep 0.05; done; echo "old $sub" >> '${folder}/order';;
    esac;;
esac
exec "$GIT" "$@"`;

/** A goal whose base moved on both sides, and a person with uncommitted work of every kind. */
async function startMergePush(cut: string) {
  const project = await newProjectWithGoal({ 'a.txt': 'one\n', 'b.txt': 'one\n', 'c.txt': 'one\n' });
  const { folder, server, goal } = project;
  put(goal.folder, 'a.txt', 'goal\n');
  put(goal.folder, 'new café.txt', 'goal\n');
  pushFromElsewhere(server, { 'there.txt': 'there\n' });
  commit(folder, 'here', { 'here.txt': 'here\n' });
  put(folder, 'b.txt', 'mine\n');
  sh(folder, 'add', 'b.txt');
  put(folder, 'c.txt', 'mine\n');
  put(folder, 'mine.txt', 'mine\n');

  const order = { landing: { ...mergePush, after: 'build' }, message: 'the goal' };
  return { ...project, order, ...(await landCutOff(goal, order, cut)) };
}

async function landCutOff(goal: LandingGoal, order: LandingOrder, cut: string) {
  const room = newFolder('room');
  writeFileSync(path.join(room, 'order.json'), JSON.stringify({ goal, order }));
  const restore = replaceGit(shim(room, cut));
  const child = spawn(process.execPath, [path.join(import.meta.dirname, 'land-child.ts'), room, cut], { stdio: ['ignore', 'inherit', 'inherit'] });
  restore();
  const [, signal] = await once(child, 'exit');
  const lines = (name: string) => (existsSync(path.join(room, name)) ? read(room, name).split('\n').filter(Boolean) : []);
  const notes = () => lines('notes').map((line) => JSON.parse(line) as Note);
  return { signal, lines, notes, room };
}

const whole = await startMergePush('never');
const [steps, writes] = [whole.notes().map((note) => note.step), whole.lines('writes')];

test('the landing that is cut has all the steps', () => {
  assert.equal(whole.signal, null);
  assert.deepEqual([...new Set(steps)], ['commit', 'look', 'merge', 'test', 'push', 'bring-up', 'after', 'clear', 'over']);
  assert.deepEqual(writes, ['add', 'commit', 'fetch', 'merge', 'merge', 'push', 'merge', 'worktree', 'update-ref']);
});

const cuts = [
  ...steps.flatMap((_, n) => [`before note ${n + 1}`, `after note ${n + 1}`]),
  // After a write is before the next one, or before the next note.
  ...writes.flatMap((_, n) => [`before write ${n + 1}`, `during write ${n + 1}`]),
];

test('killed at any moment and resumed: nothing is lost and nothing is done twice', { concurrency: 2 }, async (group) => {
  await Promise.all(
    someOf(cuts).map((cut) =>
      group.test(cut, async () => {
        const { folder, server, goal, order, signal, lines, notes } = await startMergePush(cut);
        assert.equal(signal, 'SIGKILL');
        const kept = notes();
        const tools = newTools();
        const result = kept.length ? await resumeLanding(kept, tools.tools) : await land(goal, order, tools.tools);
        assert.equal(result.state, 'landed', JSON.stringify(result));

        assert.equal(at(folder, 'main'), at(server, 'main'));
        assert.equal(sh(folder, 'log', '--no-merges', '--format=%s', 'main').split('\n').sort().join(), 'first,from elsewhere,here,the goal');
        assert.equal(sh(folder, 'rev-list', '--merges', '--count', 'main'), '2');
        assert.deepEqual([read(folder, 'a.txt'), read(folder, 'new café.txt'), read(folder, 'there.txt')], ['goal\n', 'goal\n', 'there\n']);
        assert.equal(status(folder), 'M  b.txt\n M c.txt\n?? mine.txt');
        assert.deepEqual([read(folder, 'b.txt'), read(folder, 'c.txt'), read(folder, 'mine.txt')], ['mine\n', 'mine\n', 'mine\n']);
        const built = lines('built').length + tools.ran.length;
        assert.ok(built === 1 || (built === 0 && result.state === 'landed' && result.after?.state === 'cut-off'), `built ${built} times`);
        assert.equal(sh(folder, 'branch', '--format=%(refname:short)'), 'main');
        assert.deepEqual(readdirSync(path.join(temporary, 'home/worktrees')).filter((name) => name.startsWith(path.basename(goal.folder))), []);
        assert.equal(readFileSync(path.join(folder, '.git/HEAD'), 'utf8'), 'ref: refs/heads/main\n');
      }),
    ),
  );
});

test("killed while it commits in the person's checkout: one commit, and later work of the person stays out of it", async () => {
  // The writes are: add for the new file, commit.
  for (const cut of ['before write 1', 'before write 2', 'during write 2', 'after write 2']) {
    const { folder } = newProject({ 'a.txt': 'one\n', 'b.txt': 'one\n' });
    const goal = inPlace(folder, ['a.txt', 'new.txt']);
    put(folder, 'a.txt', 'goal\n');
    put(folder, 'new.txt', 'goal\n');
    put(folder, 'b.txt', 'mine\n');
    sh(folder, 'add', 'b.txt');
    const { signal, notes } = await landCutOff(goal, { landing: { ...mergePush, how: 'commit' }, message: 'the goal' }, cut);
    assert.equal(signal, 'SIGKILL', cut);
    const isDone = cut === 'after write 2';
    if (isDone) put(folder, 'a.txt', 'mine, later\n');
    const result = await resumeLanding(notes(), newTools().tools);
    assert.equal(result.state, 'landed', JSON.stringify(result));
    assert.equal(sh(folder, 'log', '--format=%s', '-z').replaceAll('\0', ','), 'the goal,first,', cut);
    assert.equal(sh(folder, 'show', 'HEAD:a.txt'), 'goal', cut);
    assert.equal(status(folder), isDone ? ' M a.txt\nM  b.txt' : 'M  b.txt', cut);
  }
});

test('a merge that outlived the core is waited for before a file is touched', async () => {
  const { folder, server, room, notes } = await startMergePush('waiting in write 4');
  assert.equal(notes().at(-1)!.touching, true);
  // The old one goes on only once somebody has looked twice whether it still runs.
  const bin = newFolder('bin');
  const looks = path.join(room, 'looks');
  writeFileSync(path.join(bin, 'ps'), `#!/bin/sh\necho >> '${looks}'\n[ $(wc -l < '${looks}') -lt 2 ] || touch '${room}/go'\nexec /bin/ps "$@"\n`, { mode: 0o755 });
  const restore = replaceGit(`case "$*" in *" merge "*|*" checkout-index "*|*" add "*) echo new >> '${room}/order';; esac; exec "$GIT" "$@"`);
  const before = process.env.PATH;
  process.env.PATH = `${bin}:${before}`;
  try {
    assert.equal((await resumeLanding(notes(), newTools().tools)).state, 'landed');
  } finally {
    process.env.PATH = before;
    restore();
    writeFileSync(path.join(room, 'go'), '');
  }
  assert.equal(read(room, 'order').split('\n')[0], 'old merge');
  assert.equal(at(folder, 'main'), at(server, 'main'));
  assert.equal(sh(folder, 'rev-list', '--merges', '--count', 'main'), '2');
});
