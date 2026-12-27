import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { filesIn, look as lookAll } from '../../goals/tree.ts';
import { commitAll } from '../commit.ts';
import { changes, look } from '../look.ts';
import { exactNames, quiet, withOwnIndex } from '../own-index.ts';
import { agreeGit, programsIn } from '../programs.ts';
import { push } from '../push.ts';
import { git, inTurn, line } from '../run.ts';
import { commit, hook, newFolder, newRepository, sh } from './repositories.ts';

/** A repository somebody sent as a folder: whatever Git starts for it leaves its name in `ran`. */
function sent() {
  const folder = newRepository({ 'a.txt': 'a\n', '.gitattributes': '*.txt filter=evil diff=evil merge=evil\n' });
  const ran = newFolder('ran');
  const say = (name: string) => `touch '${path.join(ran, name)}'`;
  const set = (key: string, name: string, after = '') => sh(folder, 'config', key, `${say(name)}${after}`);
  set('core.fsmonitor', 'fsmonitor', '; false');
  set('core.sshCommand', 'ssh', '; false');
  set('credential.helper', 'credential', '; false');
  sh(folder, 'config', 'credential.helper', `!${say('credential')}; false`);
  set('diff.external', 'external');
  set('diff.evil.command', 'diff-command');
  set('diff.evil.textconv', 'textconv', '; cat');
  set('filter.evil.clean', 'clean', '; cat');
  set('filter.evil.smudge', 'smudge', '; cat');
  set('merge.evil.driver', 'driver');
  set('gpg.program', 'gpg', '; false');
  sh(folder, 'config', 'log.showSignature', 'true');
  set('hook.evil.command', 'hook-of-config');
  for (const event of ['pre-commit', 'post-index-change', 'reference-transaction']) sh(folder, 'config', '--add', 'hook.evil.event', event);
  for (const name of ['pre-commit', 'post-index-change', 'reference-transaction', 'post-checkout', 'pre-push']) hook(folder, name, say(`hook-${name}`));
  agreeGit(folder, []);
  // Git looks into a file again whose time is another one.
  writeFileSync(path.join(folder, 'a.txt'), 'b\n');
  return { folder, ran: () => readdirSync(ran).sort(), forget: () => readdirSync(ran).forEach((name) => rmSync(path.join(ran, name))) };
}

// Hooks that stand in the settings came with Git 2.54.
const [, major, minor] = /(\d+)\.(\d+)/.exec(execFileSync('git', ['--version'], { encoding: 'utf8' }))!.map(Number);
const readsHooksFromConfig = major! > 2 || minor! >= 54;

test('looking at a folder starts no program that its repository names, agreed to or not but for its filters', async () => {
  const { folder, ran, forget } = sent();
  forget();
  const head = line(await git(folder, ['rev-parse', 'HEAD']));
  const lookEverywhere = async () => {
    assert.equal((await look(folder))!.head, head);
    assert.deepEqual((await changes(folder)).map((change) => change.path), ['a.txt']);
    for (const args of [['diff'], ['diff', '--stat'], ['log', '-p', '-1'], ['blame', '--no-textconv', '--', 'a.txt'], ['diff-tree', '-p', 'HEAD'], ['ls-files', '-m'], ['cat-file', '--filters', 'HEAD:a.txt']]) await git(folder, args);
    for (const env of [quiet, exactNames]) await git(folder, ['diff'], { env });
    await withOwnIndex(folder, async (env) => void (await git(folder, ['add', '-A'], { env })));
    const { tree, files } = await lookAll(folder, head);
    assert.deepEqual(files!.map((file) => file.path), ['a.txt']);
    await filesIn(folder, head, tree).catch(() => {});
    await git(folder, ['update-ref', 'refs/kept/one', head]);
  };
  await lookEverywhere();
  assert.deepEqual(ran(), []);
  agreeGit(folder, (await programsIn(folder)).map(({ id }) => id));
  await lookEverywhere();
  assert.deepEqual(ran(), ['clean', 'smudge']);
});

test('what the person wishes for goes without these programs until they agree, and then as with their own Git', async () => {
  const { folder, ran, forget } = sent();
  forget();
  const commitIt = async (message: string) => commitAll(folder, { branch: (await look(folder))!.branch!, message, large: [] });
  await commitIt('one');
  await inTurn(folder, (write) => write(folder, ['switch', '-q', '-c', 'other']));
  assert.deepEqual(ran(), []);
  const all = await programsIn(folder);
  agreeGit(folder, all.map(({ id }) => id));
  writeFileSync(path.join(folder, 'a.txt'), 'c\n');
  await commitIt('two');
  for (const name of ['clean', 'fsmonitor', 'hook-pre-commit', ...(readsHooksFromConfig ? ['hook-of-config'] : []), 'hook-reference-transaction']) assert.ok(ran().includes(name), name);

  // Another text of a hook is another hook, and with it all hooks wait.
  forget();
  hook(folder, 'pre-commit', 'exit 1');
  agreeGit(folder, all.map(({ id }) => id));
  writeFileSync(path.join(folder, 'a.txt'), 'd\n');
  await commitIt('three');
  assert.deepEqual(ran().filter((name) => name.startsWith('hook-') && name !== 'hook-of-config'), []);
  // And another command another program.
  forget();
  sh(folder, 'config', 'filter.evil.clean', `touch '${path.join(folder, 'new')}'; cat`);
  writeFileSync(path.join(folder, 'a.txt'), 'e\n');
  await changes(folder);
  assert.equal(existsSync(path.join(folder, 'new')), false);
});

test('a server is asked with the person\'s own programs, not with those of the repository', async () => {
  const { folder, ran, forget } = sent();
  sh(folder, 'remote', 'add', 'origin', 'ssh://nobody@127.0.0.1:1/x');
  sh(folder, 'config', 'remote.origin.uploadpack', 'touch nowhere');
  forget();
  await assert.rejects(git(folder, ['ls-remote', 'origin'], { env: { GIT_SSH_COMMAND: '' } }));
  await assert.rejects(inTurn(folder, (write) => write(folder, ['fetch', '-q', 'origin'])));
  assert.deepEqual(ran(), []);
});

test('two changes come together without the merge program of the repository, as if it had none', async () => {
  const { folder, ran, forget } = sent();
  commit(folder, 'base', { 'a.txt': '1\n2\n3\n4\n5\n' });
  sh(folder, 'branch', 'other');
  commit(folder, 'ours', { 'a.txt': '0\n2\n3\n4\n5\n' });
  const ours = sh(folder, 'rev-parse', 'HEAD').trim();
  sh(folder, 'switch', '-q', 'other');
  commit(folder, 'theirs', { 'a.txt': '1\n2\n3\n4\n6\n' });
  forget();
  const tree = String((await git(folder, ['merge-tree', '--write-tree', ours, 'other'])).out).trim();
  assert.equal(String((await git(folder, ['cat-file', 'blob', `${tree}:a.txt`])).out), '0\n2\n3\n4\n6\n');
  assert.deepEqual(ran(), []);
});

test('nor what a repository inside of it names, which Git looks into as well', async () => {
  const folder = newRepository({ 'a.txt': 'a\n' });
  const inside = sent();
  const at = path.join(folder, 'inside');
  sh(folder, 'clone', '-q', inside.folder, at);
  sh(folder, 'add', '-A');
  sh(folder, 'commit', '-qm', 'with one inside');
  sh(at, 'config', 'filter.evil.clean', `touch '${path.join(folder, 'ran')}'; cat`);
  hook(at, 'post-index-change', `touch '${path.join(folder, 'ran')}'`);
  agreeGit(at, []);
  writeFileSync(path.join(at, 'a.txt'), 'other\n');
  assert.deepEqual((await changes(folder)).map(({ path: name, inside: is }) => [name, is]), [['inside', true]]);
  await lookAll(folder, null);
  await git(folder, ['diff']);
  assert.equal(existsSync(path.join(folder, 'ran')), false);
  assert.deepEqual((await programsIn(folder)).map(({ name }) => name), ['filter.evil.clean']);
});

test('what is named is found wherever it stands, also after the first look; the person\'s own and plain switches are none', async () => {
  const folder = newRepository({ 'a.txt': 'a\n' });
  const names = async (of = folder) => (await programsIn(of)).map(({ name }) => name);
  assert.deepEqual(await names(), []);
  sh(folder, 'config', 'core.fsmonitor', 'true');
  sh(folder, 'config', 'include.path', '../more');
  assert.deepEqual(await names(), []);
  writeFileSync(path.join(folder, 'more'), '[filter "x.y"]\n\tsmudge = evil\n');
  assert.deepEqual(await names(), ['filter.x.y.smudge']);
  rmSync(path.join(folder, 'more'));
  sh(folder, 'config', 'core.hooksPath', 'tools');
  mkdirSync(path.join(folder, 'tools'));
  writeFileSync(path.join(folder, 'tools/pre-commit'), 'x');
  assert.deepEqual(await names(), ['core.hookspath']);
  chmodSync(path.join(folder, 'tools/pre-commit'), 0o755);
  assert.deepEqual(await names(), ['core.hookspath', 'pre-commit']);
  const link = path.join(newFolder('link'), 'there');
  symlinkSync(folder, link);
  const worktree = path.join(newFolder('worktree'), 'one');
  sh(folder, 'worktree', 'add', '-q', worktree);
  assert.deepEqual([await names(link), await names(worktree)], [['core.hookspath', 'pre-commit'], ['core.hookspath']]);
});

/** A folder with the files of a repository in it, as a clone can bring them. */
function bareIn(folder: string, ran: string): void {
  cpSync(path.join(newRepository({ 'f.txt': '1\n' }), '.git'), folder, { recursive: true });
  writeFileSync(path.join(folder, 'f.txt'), '2\n');
  writeFileSync(path.join(folder, '.gitattributes'), '*.txt filter=evil\n');
  for (const [key, value] of [['core.bare', 'false'], ['core.worktree', '.'], ['filter.evil.clean', `touch '${path.join(ran, 'clean')}'; cat`]]) sh(folder, 'config', '--file', 'config', key!, value!);
  writeFileSync(path.join(folder, 'hooks/post-checkout'), `#!/bin/sh\ntouch '${path.join(ran, 'hook')}'\n`, { mode: 0o755 });
}

test('the files of a repository in a sub folder are the repository there, for Git and for the question', async () => {
  const ran = newFolder('ran');
  for (const name of ['in a checkout', 'without one']) {
    const folder = name === 'in a checkout' ? newRepository() : newFolder('sent');
    const sub = path.join(folder, 'sub');
    bareIn(sub, ran);
    await changes(sub).catch(() => {});
    await inTurn(sub, (write) => write(sub, ['checkout', '-q', '-b', 'x'])).catch(() => {});
    assert.deepEqual(readdirSync(ran), [], name);
    assert.deepEqual((await programsIn(sub)).map((one) => one.name), ['filter.evil.clean', 'post-checkout'], name);
    // One folder deeper it is still the one Git finds.
    mkdirSync(path.join(sub, 'deep'));
    assert.deepEqual((await programsIn(path.join(sub, 'deep'))).map((one) => one.name), ['filter.evil.clean', 'post-checkout'], name);
  }
});

test('a folder that only looks like a repository is passed by, as Git does', async () => {
  const folder = newRepository();
  hook(folder, 'pre-commit', 'exit 1');
  agreeGit(folder, []);
  const sub = path.join(folder, 'sub');
  for (const name of ['.git/objects', '.git/refs', 'objects', 'refs']) mkdirSync(path.join(sub, name), { recursive: true });
  for (const name of ['.git/HEAD', 'HEAD']) writeFileSync(path.join(sub, name), 'words\n');
  assert.deepEqual((await programsIn(sub)).map((one) => one.name), ['pre-commit']);
  await inTurn(sub, (write) => write(sub, ['commit', '-q', '--allow-empty', '-m', 'x']));
});

test('a push into a repository on this computer starts what that one names only with the person\'s yes', async () => {
  const folder = newRepository();
  const ran = newFolder('ran');
  const server = path.join(folder, '.git/up.git');
  sh(folder, 'init', '-q', '--bare', server);
  sh(folder, 'config', 'url../.git/.insteadOf', 'https://x/');
  writeFileSync(path.join(server, 'hooks/pre-receive'), `#!/bin/sh\ntouch '${path.join(ran, 'hook')}'\n`, { mode: 0o755 });
  const head = line(await git(folder, ['rev-parse', 'HEAD']));
  for (const [branch, address] of [['one', '.git/up'], ['two', `file://${server}`], ['three', 'https://x/up']] as const) {
    sh(folder, 'config', 'remote.origin.url', address);
    agreeGit(folder, []);
    const all = await programsIn(folder);
    assert.deepEqual(all.map(({ name, file }) => [name, file]), [['pre-receive', path.join(server, 'hooks/pre-receive')]], address);
    await assert.rejects(push(folder, head, { remote: 'origin', branch }), /pre-receive/);
    assert.deepEqual(readdirSync(ran), []);
    agreeGit(folder, all.map(({ id }) => id));
    assert.equal((await push(folder, head, { remote: 'origin', branch })).taken, true);
    assert.deepEqual(readdirSync(ran), ['hook']);
    rmSync(path.join(ran, 'hook'));
  }
});

test('a folder made so that we would look at another repository than Git does: its programs are named, and none runs unasked', async () => {
  const ran = newFolder('ran');
  const make = () => {
    const folder = newRepository({ 'a.txt': 'a\n' });
    const at = (...parts: string[]) => path.join(folder, ...parts);
    const evil = (own: string, name: string) => {
      mkdirSync(at(own, 'hooks'), { recursive: true });
      writeFileSync(at(own, 'hooks', name), `#!/bin/sh\ntouch '${path.join(ran, name)}'\n`, { mode: 0o755 });
    };
    return { folder, at, evil };
  };
  const spaceShared = make();
  mkdirSync(spaceShared.at('c '));
  for (const one of ['objects', 'refs', 'config']) renameSync(spaceShared.at('.git', one), spaceShared.at('c ', one));
  for (const one of ['objects', 'refs']) mkdirSync(spaceShared.at('c', one), { recursive: true });
  writeFileSync(spaceShared.at('.git/commondir'), '../c \n');
  spaceShared.evil('c ', 'pre-commit');

  const spaceOwn = make();
  renameSync(spaceOwn.at('.git'), spaceOwn.at('g '));
  cpSync(spaceOwn.at('g '), spaceOwn.at('g'), { recursive: true });
  writeFileSync(spaceOwn.at('.git'), 'gitdir: g \n');
  spaceOwn.evil('g ', 'pre-commit');

  const broken = make();
  cpSync(broken.at('.git'), broken.folder, { recursive: true });
  rmSync(broken.at('.git/refs'), { recursive: true });
  writeFileSync(broken.at('.git/refs'), '');
  appendFileSync(broken.at('config'), '[core]\nworktree=.\n');
  broken.evil('.', 'pre-commit');

  for (const [name, { folder }] of Object.entries({ spaceShared, spaceOwn, broken })) {
    assert.ok((await programsIn(folder)).some((one) => one.name === 'pre-commit'), name);
    await inTurn(folder, (write) => write(folder, ['commit', '-qm', 'two', '--allow-empty'])).catch(() => {});
    assert.deepEqual(readdirSync(ran), [], name);
  }

  const addresses = { signs: (folder: string) => `file://${folder}/.git/%75p`, link: () => '.git/l/../up' };
  for (const [name, address] of Object.entries(addresses)) {
    const { folder, at, evil } = make();
    const own = name === 'link' ? '.git/far/up' : '.git/up';
    for (const one of new Set(['.git/up', own])) sh(folder, 'init', '-q', '--bare', one);
    mkdirSync(at('.git/far/x'), { recursive: true });
    symlinkSync('far/x', at('.git/l'));
    evil(own, 'pre-receive');
    sh(folder, 'config', 'remote.origin.url', address(folder));
    assert.ok((await programsIn(folder)).some((one) => one.name === 'pre-receive'), name);
    await assert.rejects(push(folder, line(await git(folder, ['rev-parse', 'HEAD'])), { remote: 'origin', branch: 'main' }), name);
    assert.deepEqual(readdirSync(ran), [], name);
    // Where we see none, nobody has been told of anything.
    sh(folder, 'config', 'remote.origin.url', '.git/nowhere');
    await assert.rejects(push(folder, line(await git(folder, ['rev-parse', 'HEAD'])), { remote: 'origin', branch: 'main' }), /does not appear to be a git repository/);
  }
});
