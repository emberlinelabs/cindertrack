import assert from 'node:assert/strict';
import { chmodSync, existsSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fetchTip, openRequest, push, requestAddress, serverOf } from '../push.ts';
import { Stop, type Stuck } from '../stuck.ts';
import { commit, hook, newFolder, newProject, newRepository, pushFromElsewhere, sh } from './repositories.ts';

async function stuck(work: Promise<unknown>): Promise<Stuck> {
  try {
    await work;
  } catch (error) {
    assert.ok(error instanceof Stop, String(error));
    return error.stuck;
  }
  assert.fail('it was not stuck');
}

test('the server of a branch: the one it follows, else origin, else the only one, else none; several are asked about', async () => {
  const { folder } = newProject();
  assert.deepEqual(await serverOf(folder, 'main'), { remote: 'origin', branch: 'main' });
  assert.deepEqual(await serverOf(folder, 'new'), { remote: 'origin', branch: 'new' });
  sh(folder, 'config', 'branch.main.merge', 'refs/heads/trunk');
  assert.deepEqual(await serverOf(folder, 'main'), { remote: 'origin', branch: 'trunk' });
  sh(folder, 'remote', 'rename', 'origin', 'home');
  assert.deepEqual(await serverOf(folder, 'new'), { remote: 'home', branch: 'new' });
  sh(folder, 'remote', 'add', 'second', '/nowhere');
  assert.deepEqual(await stuck(serverOf(folder, 'new')), { kind: 'gone', what: 'remote', name: 'home, second' });
  assert.equal(await serverOf(newRepository(), 'main'), null);
});

test('fetching: where the branch is on the server now; a branch deleted there is gone, one never pushed is new', async () => {
  const { folder, server } = newProject();
  const to = { remote: 'origin', branch: 'main' };
  const id = pushFromElsewhere(server, { 'b.txt': 'b' });
  assert.equal(await fetchTip(folder, to, 'main'), id);
  assert.equal(sh(folder, 'rev-parse', 'origin/main'), id);
  assert.equal(await fetchTip(folder, { ...to, branch: 'new' }, 'new'), null);
  sh(server, 'branch', '-m', 'main', 'renamed');
  assert.deepEqual(await stuck(fetchTip(folder, to, 'main')), { kind: 'gone', what: 'into', name: 'origin/main' });
  // Also when the person has cleaned up what they knew of the server.
  sh(folder, 'remote', 'prune', 'origin');
  assert.deepEqual(await stuck(fetchTip(folder, to, 'main')), { kind: 'gone', what: 'into', name: 'origin/main' });
  renameSync(server, `${server}.away`);
  await assert.rejects(fetchTip(folder, to, 'main'), /Could not read from remote/);
});

test('pushing: never by force; what the server and a hook say is told apart', async () => {
  const { folder, server } = newProject();
  const to = { remote: 'origin', branch: 'main' };
  sh(folder, 'tag', '-a', '-m', 'mine', 'mine');
  const id = commit(folder, 'mine', { 'c.txt': 'c' });
  hook(folder, 'pre-push', 'echo "3 tests failed"; echo "tests: red" >&2; exit 1');
  assert.deepEqual(await stuck(push(folder, id, to)), { kind: 'hook', hook: 'push', said: '3 tests failed\ntests: red', git: `error: failed to push some refs to '${server}'` });
  rmSync(path.join(folder, '.git/hooks/pre-push'));
  hook(server, 'pre-receive', 'echo "protected" >&2; exit 1');
  const refused = await push(folder, id, to);
  assert.ok(!refused.taken && /protected/.test(refused.said));
  rmSync(path.join(server, 'hooks/pre-receive'));

  sh(folder, 'config', 'push.followTags', 'true');
  assert.equal((await push(folder, id, to)).taken, true);
  assert.equal((await push(folder, id, to)).taken, true, 'a second time is no failure');
  assert.equal(sh(server, 'tag'), '', 'tags of the person are not sent along');

  const theirs = pushFromElsewhere(server, { 'b.txt': 'b' });
  const later = commit(folder, 'later');
  sh(folder, 'config', 'remote.origin.push', '+refs/heads/*:refs/heads/*');
  assert.equal((await push(folder, later, to)).taken, false);
  assert.equal(sh(server, 'rev-parse', 'main'), theirs);
});

test('a submodule whose commit nobody else has stops the push', async () => {
  const { folder, server } = newProject();
  sh(folder, 'submodule', 'add', '-q', newProject().server, 'part');
  commit(path.join(folder, 'part'), 'only here');
  const id = commit(folder, 'with it');
  await assert.rejects(push(folder, id, { remote: 'origin', branch: 'main' }), /part/);
  assert.notEqual(sh(server, 'rev-parse', 'main'), id);
});

test('the address to open a request by hand', () => {
  const at = 'https://github.com/me/my.app/compare/main...goal/a%23b?expand=1';
  for (const address of ['git@github.com:me/my.app.git', 'ssh://git@github.com/me/my.app', 'https://me:token@github.com/me/my.app.git/']) assert.equal(requestAddress(address, 'main', 'goal/a#b', ''), at, address);
  const said = 'remote: \nremote: To create a merge request for x, visit:\nremote:   https://gitlab.example.com/me/x/-/merge_requests/new?merge_request%5Bsource_branch%5D=x\nremote:';
  assert.equal(requestAddress('git@gitlab.example.com:me/x.git', 'main', 'x', said), 'https://gitlab.example.com/me/x/-/merge_requests/new?merge_request%5Bsource_branch%5D=x');
  assert.equal(requestAddress('/some/folder.git', 'main', 'x', ''), null);
});

test('gh opens the request; one that is there already is that one; without gh, or not signed in, null', async () => {
  const bin = newFolder('bin');
  const folder = newRepository();
  const gh = (script: string) => {
    writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\n${script}\n`);
    chmodSync(path.join(bin, 'gh'), 0o755);
  };
  const before = process.env.PATH;
  const ask = () => openRequest(folder, { from: 'goal/x', into: 'main', title: '-t "a"', body: 'line\nline' });
  try {
    process.env.PATH = `${bin}:/usr/bin:/bin`;
    gh(`[ "$1 $2 $3 $4 $5 $6 $7 $8" = 'pr create --head goal/x --base main --title -t "a"' ] && [ "$(cat)" = "$(printf 'line\\nline')" ] && echo https://github.com/me/x/pull/7`);
    assert.equal(await ask(), 'https://github.com/me/x/pull/7');
    gh(`printf 'a pull request for branch "goal/x" into branch "main" already exists:\\nhttps://github.com/me/x/pull/7\\n' >&2; exit 1`);
    assert.equal(await ask(), 'https://github.com/me/x/pull/7');
    gh('echo "To get started with GitHub CLI, please run:  gh auth login, see https://cli.github.com" >&2; exit 4');
    assert.equal(await ask(), null);
    // It looks at the files by itself, with a Git that is not ours.
    sh(folder, 'config', 'core.fsmonitor', `touch ${path.join(bin, 'ran')}; false`);
    gh('git status --porcelain; echo https://github.com/me/x/pull/8');
    assert.equal(await ask(), 'https://github.com/me/x/pull/8');
    assert.equal(existsSync(path.join(bin, 'ran')), false, 'what the repository names was started');
    rmSync(path.join(bin, 'gh'));
    assert.equal(await ask(), null);
  } finally {
    process.env.PATH = before;
  }
});
