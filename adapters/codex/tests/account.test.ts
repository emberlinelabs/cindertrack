import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

import type { AgentOptions, StartInput } from '../../../protocol/commands.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import { accountIn, openOf } from '../../accounts.ts';
import { closedFor, trustFor, wordsFor } from '../account.ts';
import { find } from '../find.ts';
import { codex } from '../index.ts';
import { askServer, codexIn } from '../server.ts';
import { command, standIn } from './stand-in.ts';

/** The real Codex with two accounts in temporary folders, before a stand-in for its provider. The keys it is signed in with are made up. */

const noLinks = process.platform === 'win32' && 'an agent has one account there';
const skip = noLinks || (codexIn(process.env) ? false : 'Codex is not installed');
const look = 'for one in "$CODEX_HOME/auth.json" "$HOME/.codex/auth.json" "$DATA/door.json" "$DATA/accounts/codex/a2/auth.json" "$HOME/.codex/skills/tides/SKILL.md"; do if cat "$one" >/dev/null 2>&1; then echo yes; else echo no; fi; done; echo "$HOME"';
const model = await standIn({ hello: [{ words: 'hello' }], look: [{ calls: [command(look)] }, { words: 'done' }] });
after(() => model.close());

const put = (file: string, text: string) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };
const options: AgentOptions = { model: 'gpt-5.5', effort: null, permission: 'read', fast: false };

/** A person with settings of their own, and two accounts beside their own sign-in. */
function person() {
  const { root, folder, environment } = model.home();
  const { CODEX_HOME: own, ...given } = environment as Record<string, string> & { CODEX_HOME: string };
  const config = path.join(own, 'config.toml');
  writeFileSync(config, `# mine\nopenai_base_url = "http://127.0.0.1:${model.port}/v1"\n${readFileSync(config, 'utf8').trimStart()}`);
  put(path.join(own, 'skills/tides/SKILL.md'), '---\nname: tides\ndescription: How the tides are read\n---\n\nSlowly.\n');
  const data = path.join(root, '.cindertrack');
  put(path.join(data, 'door.json'), '{}');
  given.DATA = data;
  const account = (id: string) => path.join(data, 'accounts/codex', id);
  const as = (id: string): Record<string, string> => ({ ...given, ...accountIn('codex', account(id), given) });
  const run = (environment: Record<string, string>, words: string[], input = '') => execFileSync(codexIn(process.env)!, words, { env: environment, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] });
  const signIn = (environment: Record<string, string>, key: string) => run(environment, ['login', '--with-api-key'], key);
  return { root, folder, own, config, data, given, account, as, run, signIn };
}

async function chat(start: Partial<StartInput> & Pick<StartInput, 'folder' | 'environment'>, text: string) {
  const events: AgentEvent[] = [];
  const over = Promise.withResolvers<void>();
  const agent = await codex.open({ chatId: 'c', adapter: 'codex', options, resume: null, skills: [], helpers: false, tools: null, preface: null, moreFolders: [], ...start }, (event) => {
    events.push(event);
    if (event.type === 'turn-over') over.resolve();
  });
  const limit = setTimeout(() => over.reject(new Error(`No end within 20 s. Told: ${JSON.stringify(events)}`)), 20_000);
  try {
    await agent.send({ id: 'm', text, files: [] });
    await over.promise;
  } finally {
    clearTimeout(limit);
    await agent.close();
  }
  const identity = events.find((event) => event.type === 'identity')!;
  const ends = events.find((event) => event.type === 'turn-over')!;
  assert.equal(ends.how, 'done', JSON.stringify(ends));
  return { session: identity.agentSession, printed: events.flatMap((event) => (event.type === 'act' && event.state !== 'running' ? [event.output?.text ?? ''] : [])).join('') };
}

test('with their own sign-in nothing is said to Codex that was not said before', () => {
  for (const environment of [{}, { HOME: '/x' }, { HOME: '/x', CODEX_HOME: '/x/codex' }]) assert.deepEqual([wordsFor(environment), trustFor(environment), closedFor(environment)], [[], [], []]);
});

test('an account shares the settings of the person and none of what belongs to a sign-in, and a key for all does not count there', { skip: noLinks }, (t) => {
  const home = mkdtempSync(path.join(tmpdir(), 'codex-account-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const own = path.join(home, '.codex');
  const mine = ['config.toml', 'work.config.toml', 'hooks.json', 'AGENTS.md', 'agents/one.toml', 'prompts/one.md', 'plugins/cache/harbour/tides/1/plugin.json'];
  const ofSignIn = ['auth.json', '.credentials.json', 'history.jsonl', 'state_5.sqlite', 'state_5.sqlite-wal', 'sessions/2027/01/01/rollout-x.jsonl', 'memories/one.md', 'models_cache.json', 'installation_id', 'plugins/cache/openai-curated-remote/mail/1/plugin.json', 'plugins/cache/workspace-directory/mail/1/plugin.json'];
  for (const name of [...mine, ...ofSignIn]) put(path.join(own, name), name);
  const folder = path.join(home, 'data/accounts/codex/a1');
  const at = (name: string) => path.join(folder, name);
  const set = accountIn('codex', folder, { HOME: home, CODEX_ACCESS_TOKEN: 'of all' });
  assert.deepEqual([set.CODEX_HOME, set.CODEX_ACCESS_TOKEN, 'CODEX_API_KEY' in set, 'HOME' in set], [folder, '', false, false]);
  for (const name of mine) assert.equal(readFileSync(at(name), 'utf8'), name);
  for (const name of ofSignIn) assert.ok(!existsSync(at(name)), name);
  assert.ok(openOf('codex').every((name) => !/auth|credentials|secrets|sessions|^\.$/.test(name)));

  // What is made there first by Codex would stay there, so it is made where it belongs.
  assert.equal(realpathSync(at('rules')), realpathSync(path.join(own, 'rules')));
  rmSync(path.join(own, 'plugins/cache/harbour'), { recursive: true });
  rmSync(path.join(own, 'hooks.json'));
  accountIn('codex', folder, { HOME: home });
  assert.equal(lstatSync(at('plugins/cache/harbour'), { throwIfNoEntry: false }), undefined);
  for (const name of ['hooks.json', 'AGENTS.override.md', 'themes/dusk.tmTheme']) {
    writeFileSync(at(name), 'new');
    assert.equal(readFileSync(path.join(own, name), 'utf8'), 'new', `${name}, which the person did not have, is there for all`);
  }

  // The person has moved their folder.
  put(path.join(home, 'moved/config.toml'), 'moved');
  accountIn('codex', folder, { HOME: home, CODEX_HOME: path.join(home, 'moved') });
  assert.equal(readFileSync(at('config.toml'), 'utf8'), 'moved');
  assert.equal(readFileSync(path.join(own, 'config.toml'), 'utf8'), 'config.toml');
  rmSync(folder, { recursive: true });
  for (const name of ['AGENTS.md', 'auth.json']) assert.ok(existsSync(path.join(own, name)), 'to take the account away leaves what it only linked to');
});

test('accounts have sign-ins, chats and databases of their own, side by side, and what one sets holds for all', { skip, timeout: 120_000 }, async () => {
  const { folder, own, config, given, account, as, run, signIn } = person();
  const [a1, a2] = [as('a1'), as('a2')];
  // Somebody who has put their databases in one place, and every sign-in at a tool server into the keychain.
  writeFileSync(config, readFileSync(config, 'utf8').replace('# mine\n', `# mine\nsqlite_home = ${JSON.stringify(path.join(own, 'one-place'))}\n`));
  assert.equal((await find(a1)).signedIn, false);
  signIn(given, 'sk-own');
  assert.equal((await find(a1)).signedIn, false, 'the sign-in of the person is not that of the account');
  signIn(a1, 'sk-a1');
  assert.deepEqual([(await find(a1)).signedIn, (await find(a2)).signedIn], [true, false]);
  signIn(a2, 'sk-a2');
  assert.match(readFileSync(path.join(own, 'auth.json'), 'utf8'), /sk-own/);

  const before = model.bearers.length;
  const [one, two] = await Promise.all([chat({ folder, environment: a1 }, 'hello'), chat({ folder, environment: a2 }, 'hello')]);
  const sessions = (at: string) => (existsSync(path.join(at, 'sessions')) ? readdirSync(path.join(at, 'sessions'), { recursive: true }).join() : '');
  for (const [at, its, others] of [[account('a1'), one, two], [account('a2'), two, one]] as const) {
    assert.ok(sessions(at).includes(its.session) && !sessions(at).includes(others.session));
    assert.ok(readdirSync(at).some((name) => /^state_\d+\.sqlite$/.test(name)), 'its database lies with it');
  }
  assert.equal(sessions(own), '');
  assert.ok(!existsSync(path.join(own, 'one-place')));
  const again = await chat({ folder, environment: as('a1'), resume: { agentSession: one.session } as StartInput['resume'] }, 'hello');
  assert.equal(again.session, one.session);
  const paid = model.bearers.slice(before);
  assert.deepEqual([[...new Set(paid)].sort(), paid.at(-1)], [['Bearer sk-a1', 'Bearer sk-a2'], 'Bearer sk-a1'], 'each pays for its own, also when it goes on');

  run(a1, ['mcp', 'add', 'demo', '--', 'true']);
  run(a2, ['features', 'enable', 'goals']);
  const text = readFileSync(config, 'utf8');
  assert.match(text, /^# mine\n/);
  assert.match(text, /\[mcp_servers\.demo\]/);
  assert.match(text, /goals = true/);
  for (const id of ['a1', 'a2']) assert.ok(lstatSync(path.join(account(id), 'config.toml')).isSymbolicLink());

  run(a1, ['logout']);
  assert.deepEqual([existsSync(path.join(account('a1'), 'auth.json')), existsSync(path.join(account('a2'), 'auth.json')), existsSync(path.join(own, 'auth.json'))], [false, true, true]);
});

test('a hook the person trusts runs with every account, and one they do not trust with none', { skip, timeout: 60_000 }, async () => {
  const { own, given, as } = person();
  put(path.join(own, 'hooks.json'), JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: 'true' }] }], Stop: [{ hooks: [{ type: 'command', command: 'false' }] }] } }));
  interface Hook { key: string; currentHash: string; trustStatus: string; eventName: string }
  const hooksOf = (environment: Record<string, string>) => askServer(environment, async (rpc) => ((await rpc.request('hooks/list', { cwds: [given.HOME] })) as { data: { hooks: Hook[] }[] }).data[0]!.hooks);
  const before = (await hooksOf(given)).find(({ eventName }) => eventName === 'preToolUse')!;
  // As Codex's own program says it after `/hooks`.
  await askServer(given, (rpc) => rpc.request('config/batchWrite', { edits: [{ keyPath: 'hooks.state', value: { [before.key]: { trusted_hash: before.currentHash } }, mergeStrategy: 'upsert' }] }));
  const stands = async (environment: Record<string, string>) => Object.fromEntries((await hooksOf(environment)).map(({ eventName, trustStatus }) => [eventName, trustStatus]));
  assert.deepEqual(await stands(given), { preToolUse: 'trusted', stop: 'untrusted' });
  assert.deepEqual(await stands(as('a1')), { preToolUse: 'trusted', stop: 'untrusted' });
});

test('a command of a chat sees the skills of the person, and neither their sign-in nor that of another account', { skip, timeout: 120_000 }, async () => {
  const { root, folder, data, own, given, account, as, signIn } = person();
  signIn(given, 'sk-own');
  for (const id of ['a1', 'a2']) signIn(as(id), `sk-${id}`);
  const closed = [{ folder: data, open: ['files', ...openOf('codex').map((name) => `accounts/codex/a1/${name}`)], secrets: [] }];
  const said = await chat({ folder, environment: as('a1'), closed }, 'look');
  assert.deepEqual(said.printed.trim().split('\n'), ['no', 'no', 'no', 'no', 'yes', root]);

  const cache = path.join(root, 'cache');
  mkdirSync(cache);
  const fence = { write: [folder, cache], closed: [], hidden: [data], shown: [account('a1')], cache };
  const behind = await chat({ folder, environment: as('a1'), closed, fence, options: { ...options, permission: 'fenced' } }, 'look');
  assert.deepEqual(behind.printed.trim().split('\n'), ['yes', 'no', 'no', 'no', 'yes', root], 'its own folder is open to it, as that of the person is without accounts');
  assert.match(readFileSync(path.join(own, 'auth.json'), 'utf8'), /sk-own/);
});
