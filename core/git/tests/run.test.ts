import assert from 'node:assert/strict';
import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { git, inTurn, RunError } from '../run.ts';
import { commit, hook, newFolder, newRepository, put, replaceGit, sh } from './repositories.ts';

const failure = (why: RunError['why'], said?: RegExp) => (error: unknown) => {
  assert.ok(error instanceof RunError, String(error));
  assert.equal(error.why, why, error.message);
  if (said) assert.match(error.said, said);
  return true;
};

test('it answers in bytes, and a failure says what Git said', async () => {
  const folder = newRepository();
  writeFileSync(path.join(folder, 'bytes'), Buffer.from([0, 255, 10, 13]));
  commit(folder, 'bytes');
  assert.deepEqual((await git(folder, ['cat-file', 'blob', 'HEAD:bytes'])).out, Buffer.from([0, 255, 10, 13]));
  await assert.rejects(git(folder, ['rev-parse', '--verify', 'nothing']), failure('failed', /Needed a single revision/));
  assert.equal((await git(folder, ['rev-parse', '-q', '--verify', 'nothing'], { ok: [0, 1] })).code, 1);
});

test('no shell: an argument is never read as a command', async () => {
  const folder = newRepository();
  await assert.rejects(git(folder, ['rev-parse', '--verify', '$(touch made); touch made']), failure('failed'));
  assert.equal(existsSync(path.join(folder, 'made')), false);
});

test('a folder that is gone, too much output and a command that does not end are named', async () => {
  const folder = newRepository({ big: 'x'.repeat(5000) });
  await assert.rejects(git(path.join(folder, 'gone'), ['status']), failure('no-folder'));
  await assert.rejects(git(folder, ['cat-file', 'blob', 'HEAD:big'], { size: 1000 }), failure('size'));
  hook(folder, 'pre-commit', 'echo $$ > "$PWD/started"; exec sleep 600');
  await assert.rejects(inTurn(folder, (write) => write(folder, ['commit', '--allow-empty', '-m', 'x'], { time: 300 })), failure('time'));
  // Gone with it: what the command had started.
  if (existsSync(path.join(folder, 'started'))) {
    const pid = Number(readFileSync(path.join(folder, 'started'), 'utf8'));
    for (;;) {
      try {
        process.kill(pid, 0);
        await new Promise((resolve) => setTimeout(resolve, 5));
      } catch {
        break;
      }
    }
  }
});

test('what a hook leaves running does not hold the answer', async () => {
  const folder = newRepository();
  hook(folder, 'post-commit', 'sleep 600 & echo $! > "$PWD/left"');
  await inTurn(folder, (write) => write(folder, ['commit', '-q', '--allow-empty', '-m', 'x']));
  process.kill(Number(readFileSync(path.join(folder, 'left'), 'utf8')));
});

test('settings of a Git that started us do not lead to another repository', async () => {
  const folder = newRepository();
  const other = newRepository();
  process.env.GIT_DIR = path.join(other, '.git');
  try {
    assert.equal(String((await git(folder, ['rev-parse', '--show-toplevel'])).out), `${folder}\n`);
  } finally {
    delete process.env.GIT_DIR;
  }
});

test('a name and password in an address are not repeated', async () => {
  const folder = newRepository();
  await assert.rejects(git(folder, ['fetch', 'https://person:secret@127.0.0.1:1/x.git']), (error) => failure('failed', /127\.0\.0\.1/)(error) && !(error as RunError).message.includes('secret') && !(error as RunError).said.includes('secret'));
});

test('writers of one repository take turns, also from its worktrees and through a link; a failed one lets the next go', async () => {
  const folder = newRepository();
  const beside = path.join(newFolder(), 'beside');
  sh(folder, 'worktree', 'add', '-q', '-b', 'beside', beside);
  const link = path.join(newFolder(), 'link');
  symlinkSync(folder, link);
  const seen: string[] = [];
  let open!: () => void;
  const gate = new Promise<void>((resolve) => (open = resolve));
  const turns = [folder, beside, link].map((place, at) =>
    inTurn(place, async () => {
      seen.push(`in ${at}`);
      if (seen.length === 1) await gate;
      seen.push(`out ${at}`);
      if (at === 1) throw new Error('one');
    }),
  );
  await inTurn(newRepository(), async () => void seen.push('another repository'));
  assert.ok(seen.includes('another repository') && !seen.some((word) => word.startsWith('out')), 'another repository does not wait');
  await git(folder, ['status']);
  open();
  const ends = await Promise.allSettled(turns);
  assert.deepEqual(ends.map((end) => end.status), ['fulfilled', 'rejected', 'fulfilled']);
  const order = seen.filter((word) => word !== 'another repository');
  for (let at = 0; at < 6; at += 2) assert.equal(order[at + 1], order[at]!.replace('in', 'out'));
});

test('a lock that another Git holds for a moment is waited for', async () => {
  const folder = newRepository();
  const lock = path.join(folder, '.git', 'index.lock');
  writeFileSync(lock, '');
  put(folder, 'b.txt', 'b');
  // This git lets the lock go once it was refused.
  const restore = replaceGit(`"$GIT" "$@"; code=$?; [ $code = 0 ] || rm -f '${lock}'; exit $code`);
  try {
    await inTurn(folder, (write) => write(folder, ['add', '-A']));
  } finally {
    restore();
  }
  assert.equal(sh(folder, 'status', '--porcelain'), 'A  b.txt');
});
