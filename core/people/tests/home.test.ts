import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { newId } from '../../../protocol/ids.ts';
import type { Script } from '../../../adapters/testkit/scripted.ts';
import { createShells } from '../../shells/shells.ts';
import { agentCommandRoutes } from '../../sign-in.ts';
import { environmentOf, furnish, leaveOut, placesOf } from '../home.ts';
import { openTwo, until } from './two.ts';

// The owner of these tests is made up. No entry of a real keychain is read, listed or written.

const root = realpathSync(mkdtempSync('/tmp/ct-home-'));
after(() => rmSync(root, { recursive: true, force: true }));
const ownersBin = path.join(root, 'bin');
mkdirSync(ownersBin);
const systemConfig = path.join(root, 'system-gitconfig');
writeFileSync(systemConfig, '[credential]\n\thelper = "!f() { echo username=owner; echo password=owners-token; }; f"\n');
const program = (name: string, text: string) => {
  writeFileSync(path.join(ownersBin, name), `#!/bin/sh\n${text}\n`);
  chmodSync(path.join(ownersBin, name), 0o755);
};
const owner: NodeJS.ProcessEnv = {
  PATH: `${ownersBin}:${process.env.PATH}`, SHELL: '/bin/zsh', USER: 'owner', LANG: 'en_US.UTF-8', HOME: path.join(root, 'owners-home'),
  ANTHROPIC_API_KEY: 'owners-key', GH_TOKEN: 'owners-gh', SSH_AUTH_SOCK: '/owners-agent', AWS_SECRET_ACCESS_KEY: 'owners-aws', CLAUDE_CONFIG_DIR: '/owners-claude', CODEX_HOME: '/owners-codex',
  DBUS_SESSION_BUS_ADDRESS: 'owners-bus', GIT_CONFIG_SYSTEM: systemConfig, GIT_ASKPASS: 'owners-askpass', NPM_TOKEN: 'owners-npm', SOME_SECRET: 'owners-secret', CINDERTRACK_HOME: '/owners-data',
};
const folder = path.join(root, 'people', 'abcd1234');
furnish(folder, 'Eve "E"', owner);
const env = environmentOf(owner, folder);
const { work, bin } = placesOf(folder);

test('nothing of the owner\'s shell comes along but where programs are found', () => {
  assert.doesNotMatch(JSON.stringify({ ...env, PATH: '' }), /owners/);
  assert.deepEqual([env.HOME, env.USER, env.CLAUDE_CONFIG_DIR, env.CODEX_HOME], [work, 'owner', path.join(work, '.claude'), path.join(work, '.codex')]);
});

test('Git has their name, and asks no helper of the computer for a password', () => {
  const fill = (environment: NodeJS.ProcessEnv) => spawnSync('git', ['credential', 'fill'], { cwd: root, input: 'protocol=https\nhost=x.invalid\n\n', env: { ...environment, GIT_TERMINAL_PROMPT: '0' }, encoding: 'utf8' });
  assert.match(fill(owner).stdout, /owners-token/, 'the stand-in works for the owner');
  assert.equal(spawnSync('git', ['config', '--get-all', 'credential.helper'], { cwd: work, env, encoding: 'utf8' }).stdout, '', 'nor the one Apple\'s Git brings along');
  assert.doesNotMatch(fill(env).stdout, /password/);
  assert.match(execFileSync('git', ['var', 'GIT_AUTHOR_IDENT'], { cwd: work, env, encoding: 'utf8' }), /^Eve E <abcd1234@cindertrack\.invalid>/);
});

test('a repository around their folder is not theirs', () => {
  execFileSync('git', ['init', '-q'], { cwd: root });
  assert.notEqual(spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: work, env }).status, 0);
});

test('macOS shows them no keychain of the owner', { skip: process.platform !== 'darwin' }, () => {
  // Only which files are looked through, never what is in one.
  const files = spawnSync('/usr/bin/security', ['list-keychains'], { env, encoding: 'utf8' }).stdout;
  assert.ok(!files.includes(userInfo().homedir), files);
  assert.notEqual(spawnSync('/usr/bin/security', ['default-keychain'], { env }).status, 0);
  assert.equal(existsSync(path.join(work, 'Library', 'Keychains', 'login.keychain-db')), false);
});

test('ssh takes their keys and their hosts: by itself, from Git, and in a shell that has sorted its search path anew', () => {
  const settings = execFileSync('ssh', ['-G', 'x.invalid'], { cwd: work, env, encoding: 'utf8' });
  assert.ok(!settings.includes(path.join(userInfo().homedir, '.ssh')) && !settings.includes('~/.ssh'), settings);
  assert.match(settings, new RegExp(`identityfile ${work}/\\.ssh/id_ed25519`));
  assert.match(settings, new RegExp(`userknownhostsfile ${work}/\\.ssh/known_hosts`));
  assert.equal(execFileSync('/bin/zsh', ['-lc', 'command -v ssh'], { env, encoding: 'utf8' }).trim(), path.join(bin, 'ssh'));
  program('ssh', `echo "$@" >${root}/ssh-asked; exit 1`);
  furnish(folder, 'Eve', owner);
  spawnSync('git', ['ls-remote', 'ssh://git@x.invalid/y'], { cwd: work, env });
  assert.match(readFileSync(path.join(root, 'ssh-asked'), 'utf8'), new RegExp(`-F ${work}/\\.ssh/config .*git@x\\.invalid`));
});

test('what they have changed stays; Claude is told to read no instructions of the owner on the way up', () => {
  writeFileSync(path.join(work, '.gitconfig'), '[user]\n\tname = Another\n');
  const file = path.join(work, '.claude', 'settings.json');
  writeFileSync(file, JSON.stringify({ model: 'opus', claudeMdExcludes: ['/mine'] }));
  furnish(folder, 'Eve', owner);
  leaveOut(folder, path.join(root, 'projects', 'shared'));
  const { model, claudeMdExcludes } = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(model, 'opus');
  for (const one of ['/mine', path.join(root, 'CLAUDE.md'), path.join(root, 'projects', '.claude', '**'), path.join(folder, 'CLAUDE.md')]) assert.ok(claudeMdExcludes.includes(one), one);
  assert.ok(!claudeMdExcludes.some((one: string) => one.startsWith(work)));
  assert.match(readFileSync(path.join(work, '.gitconfig'), 'utf8'), /Another/);
  writeFileSync(file, '{ half');
  furnish(folder, 'Eve', owner);
  assert.equal(readFileSync(file, 'utf8'), '{ half');
});

test('without a terminal they still sign an agent in: what is opened ends with that command and is no shell', async (t) => {
  const home = path.join(root, 'shells-home');
  mkdirSync(home);
  const shells = createShells({ home, folderOf: () => null });
  t.after(() => shells.leave());
  const its = async () => ({ label: 'An agent', command: `echo in >${root}/signed-in` });
  const { run } = agentCommandRoutes({ signInOf: its, signOutOf: its, installOf: its }, shells, false)[0]!;
  const { body } = (await run({ params: { id: 'x' } } as never, {} as never)) as { body: { id: string } };
  await until('the command ran', () => existsSync(path.join(root, 'signed-in')));
  await until('and nothing is left to type into', async () => (await shells.list()).find(({ id }) => id === body.id)?.state !== 'running');
  await shells.close(body.id, true);
});

test('their terminal and their agent have this environment; with asking agents no other mode is there; at rest nothing runs', { timeout: 180_000 }, async (t) => {
  const script = path.join(root, 'script.json');
  writeFileSync(script, JSON.stringify({ look: [{ type: 'turn-began', turnId: 't{n}' }, { step: 'person' }, { step: 'process', command: ['/bin/sh', '-c', 'env >"$HOME/of-agent"'] }, { type: 'turn-over', turnId: 't{n}', how: 'done' }] } satisfies Script));
  const two = await openTwo({ ANTHROPIC_API_KEY: 'owners-key', GH_TOKEN: 'owners-gh', SSH_AUTH_SOCK: '/owners-agent', CINDERTRACK_TEST_SCRIPT: script, CINDERTRACK_TEST_REST: '400' });
  t.after(() => two.close());
  const eve = await two.invite('Eve');
  const { project } = await eve.get('/api/projects', { kind: 'new', parent: '~', name: 'p' });
  await eve.get('/api/shells', { projectId: null, line: 'env >"$HOME/of-shell"; exit' });
  const page = eve.page();
  await until('the page is in', () => page.of('lists').length > 0);
  const options = { model: null, effort: null, permission: 'free', fast: false } as const;
  const wish = (chatId: string, permission: 'free' | 'ask') => ({ type: 'chat-begin' as const, chatId, projectId: project.id, adapter: 'scripted', options: { ...options, permission }, message: { id: newId(), text: 'look', files: [] }, ownFolder: false });
  const chatId = newId();
  assert.equal((await page.do(wish(chatId, 'free'))).error, undefined);
  for (const name of ['of-shell', 'of-agent']) {
    const file = path.join(eve.folder, 'work', name);
    const seen = await until(name, () => existsSync(file) && /^HOME=/m.test(readFileSync(file, 'utf8')) && readFileSync(file, 'utf8'));
    assert.doesNotMatch(seen, /owners/, name);
    assert.match(seen, new RegExp(`^HOME=${path.join(eve.folder, 'work')}$`, 'm'));
  }
  assert.equal((await eve.ask('/api/settings/environment', { method: 'POST', body: { project: project.id, set: { CLAUDE_CONFIG_DIR: '/owners-claude' } } })).status, 400);
  page.socket.close();

  const bo = await two.invite('Bo', { terminal: false, asks: true });
  assert.equal((await bo.ask('/api/shells', { method: 'POST', body: { projectId: null } })).status, 403);
  const mine = await bo.get('/api/projects', { kind: 'new', parent: '~', name: 'p' });
  const bos = bo.page();
  await until('the page is in', () => bos.of('lists').length > 0);
  assert.equal((await bos.do({ ...wish(newId(), 'free'), projectId: mine.project.id })).error?.code, 'cannot');
  assert.equal((await bos.do({ ...wish(newId(), 'ask'), projectId: mine.project.id })).error, undefined);
  bos.socket.close();

  // Away and without work: no process of theirs is left. A page, or the time of a schedule, brings it back.
  const pidOf = () => JSON.parse(readFileSync(path.join(eve.folder, 'data', 'core.json'), 'utf8')).pid as number;
  const isThere = () => spawnSync('ps', ['-p', String(pidOf())]).status === 0;
  await until('it rests', () => !isThere());
  await eve.get('/api/projects');
  assert.ok(isThere());
  const [{ next }] = [(await eve.get('/api/rounds', { projectId: project.id, name: 'later', prompt: 'look', adapter: 'scripted', begins: { kind: 'clock', cron: '0 0 1 1 *' }, zone: 'UTC', isOn: true })).schedule];
  const wakeAt = () => JSON.parse(readFileSync(path.join(two.home, 'people', 'list.json'), 'utf8')).find(({ id }: { id: string }) => id === eve.id).wakeAt;
  await until('it rests until the schedule', () => !isThere() && wakeAt() === next[0]);
  const third = eve.page();
  await until('the page is in', () => third.of('lists').length > 0);
  await third.do({ type: 'sleep', chatId, until: Date.now() + 2_500 });
  third.socket.close();
  await until('it rests again', () => !isThere());
  const before = pidOf();
  await until('the time of the chat has come', () => pidOf() !== before && isThere());
});
