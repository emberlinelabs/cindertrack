import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, mock, test } from 'node:test';

import { IdentitySchema, type Identity } from '../../../protocol/identity.ts';
import { environmentsOn } from '../../environment.ts';
import { openStore } from '../../store/open.ts';
import { openHouse } from '../../tests/house.ts';
import { accountEnv, accountEnvNow, withoutAccounts } from '../account.ts';
import { identityRoutes } from '../identity.ts';
import { gh } from '../requests.ts';
import { inTurn, RunError } from '../run.ts';
import { commit, newFolder, newProject, sh } from './repositories.ts';

/** A stand-in: signed in as two, of which `ada` is active. It notes with which token it was called. */
const bin = newFolder('bin');
const seen = path.join(bin, 'seen');
writeFileSync(path.join(bin, 'gh'), `#!/bin/sh
case "$*" in
  'auth status'*) printf 'github.com\\n  ✓ Logged in to github.com account ada (keyring)\\n  - Active account: true\\n  - Git operations protocol: https\\n\\n  ✓ Logged in to github.com account eve-work (keyring)\\n  - Active account: false\\n';;
  *'--no-refresh'*) echo 'unknown flag: --no-refresh' >&2; exit 1;;
  'auth token --hostname github.com --user eve-work') echo asked >> '${bin}/asked'; echo gho_ofEveAtWork;;
  'auth token'*) exit 1;;
  *) echo "$GH_TOKEN" >> '${seen}'; echo '[]';;
esac
`, { mode: 0o755 });
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
delete process.env.GH_TOKEN;
const lastToken = () => (existsSync(seen) ? readFileSync(seen, 'utf8').split('\n').at(-2) : undefined);

const house = await openHouse({ more: () => ({ git: identityRoutes }) as never });
after(() => house.close());
const { token } = await house.pair();

const { folder } = newProject({ 'a.txt': 'one\n' });
house.store.projects.add({ id: 'g', name: 'G', path: folder, missing: false });
const logged: unknown[] = [];
for (const name of ['log', 'warn', 'error'] as const) mock.method(console, name, (...given: unknown[]) => logged.push(given.map(String)));
const where = '/api/projects/g/git/identity';
const look = async (): Promise<Identity> => IdentitySchema.parse((await house.ask(where, { token })).body);
const set = (body: object) => house.ask(where, { token, method: 'POST', body });

test('name and address are set for one project, stand under its next commit, and are given back', async () => {
  const before = await look();
  assert.deepEqual(before.own, { name: false, email: false });
  assert.equal(before.name, sh(folder, 'config', '--get', 'user.name'));
  assert.equal((await set({ name: ' Zoë Brontë ', email: 'zoe@work.example' })).status, 200);
  assert.deepEqual([(await look()).name, (await look()).own], ['Zoë Brontë', { name: true, email: true }]);
  const tree = path.join(newFolder('trees'), 'one');
  sh(folder, 'worktree', 'add', '-q', '-b', 'side', tree);
  commit(tree, 'By whom', { 'b.txt': 'b\n' });
  assert.equal(sh(tree, 'log', '-1', '--format=%an <%ae>'), 'Zoë Brontë <zoe@work.example>', 'a worktree of the project has it too');

  assert.equal((await set({ name: '', email: '' })).status, 200);
  assert.deepEqual([(await look()).name, (await look()).own], [before.name, { name: false, email: false }]);
  assert.equal((await set({ name: '' })).status, 200, 'and once more there is nothing to give back');
  for (const wrong of [{ name: '--global' }, { name: 'a\nb' }, { name: 'A <b@c>' }, { email: 'two words' }, { account: '--help' }, { account: 'eve' }, { signingKey: 'x' }]) assert.equal((await set(wrong)).status, 400, JSON.stringify(wrong));
});

test('the account of a project is used by our gh, by Git where it goes out, and by agents and terminals there; its token stands nowhere', async () => {
  const none = await look();
  assert.deepEqual([none.gh, none.account, none.accounts], ['there', null, [{ id: 'github.com/ada', active: true }, { id: 'github.com/eve-work', active: false }]]);
  await gh(folder, ['pr', 'list']);
  assert.equal(lastToken(), '', 'without a choice gh decides itself');
  assert.deepEqual(accountEnvNow(folder), {});

  assert.equal((await set({ account: 'github.com/eve-work' })).body.account, 'github.com/eve-work');
  await gh(folder, ['pr', 'list']);
  assert.equal(lastToken(), 'gho_ofEveAtWork');
  assert.deepEqual(accountEnvNow(folder), { GH_TOKEN: 'gho_ofEveAtWork' });
  assert.equal(readFileSync(path.join(bin, 'asked'), 'utf8'), 'asked\n', 'it is asked for once in a while, not each time');
  // As Git runs its helper for the sign-in.
  writeFileSync(seen, '');
  // The person's own, for one of the repository is not started before they agreed to it.
  process.env.GIT_SSH_COMMAND = `sh -c 'echo "$GH_TOKEN" >> "${seen}"; echo "with $GH_TOKEN" >&2; exit 1' --`;
  const failed: RunError = await inTurn(folder, (write) => write(folder, ['push', 'ssh://git@github.example/a/b.git', 'main'])).then(() => assert.fail(), (error) => error);
  assert.equal(lastToken(), 'gho_ofEveAtWork');

  const store = openStore('');
  const environments = environmentsOn(store, () => ({ GH_TOKEN: 'of-the-shell', PATH: '/' }), undefined, accountEnvNow);
  assert.equal(environments.of({ agent: 'claude', project: 'g', folder }).GH_TOKEN, 'gho_ofEveAtWork');
  assert.equal(environments.of({ project: 'g', folder }).GH_TOKEN, 'of-the-shell', 'a check of a goal or a hook is given none');
  assert.equal(environments.ofProject('g', folder).GH_TOKEN, 'gho_ofEveAtWork');
  environments.keep({ project: 'g' }, { env: { GH_TOKEN: 'by-hand' }, args: [], lost: [] });
  assert.equal(environments.of({ agent: 'claude', project: 'g', folder }).GH_TOKEN, 'by-hand');
  store.close();

  // Nor in what is said of it: a failure, an answer of the API, the settings of the repository, the log.
  assert.match(failed.said, /^with •+/);
  const answers = [failed.said, failed.message, (await house.ask(where, { token })).body, (await house.ask('/api/settings/environment?project=g', { token })).body, readFileSync(path.join(folder, '.git/config'), 'utf8'), logged];
  assert.ok(!JSON.stringify(answers).includes('gho_'));
});

test('an account that gh does not know any more opens nothing: never is another one taken in its place', async () => {
  assert.equal((await set({ account: 'github.com/gone' })).status, 200);
  await gh(folder, ['pr', 'list']);
  assert.equal(lastToken(), 'signed-out');
  assert.deepEqual(accountEnvNow(folder), { GH_TOKEN: 'signed-out' });
  assert.equal((await set({ account: null })).body.account, null);
  assert.deepEqual(accountEnvNow(folder), {});
  assert.deepEqual(accountEnvNow(newFolder('no repository')), {});
});

// The last: from here on this process is the core of an invited person.
test('an invited person gets no token of the owner, sees no account and chooses none, also in a folder both work in', async () => {
  assert.equal((await set({ account: 'github.com/eve-work' })).status, 200);
  withoutAccounts();
  assert.deepEqual([accountEnvNow(folder), await accountEnv(folder)], [{}, {}]);
  await gh(folder, ['pr', 'list']);
  assert.equal(lastToken(), '');
  const its = await look();
  assert.deepEqual([its.gh, its.accounts, its.account], ['none', [], null]);
  assert.equal((await set({ account: 'github.com/ada' })).status, 403);
  assert.equal((await set({ name: 'Eve' })).status, 200, 'their own project, below their home');
  process.env.HOME = newFolder('work of the guest');
  assert.equal((await set({ name: 'Eve again' })).status, 403, 'a folder of the owner');
});
