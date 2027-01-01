import assert from 'node:assert/strict';
import { chmodSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { codexPlaces } from '../../../adapters/codex/places.ts';
import type { OwnRules } from '../../../protocol/agent-own.ts';
import { openHome } from './home.ts';

const rowsOf = (all: OwnRules, at = 0) => all.places[at]!.rows.map(({ effect, what, on }) => [effect, what, on]);

test('Claude\'s rules are read from each of its files, added and taken away there, and all else stays', async (t) => {
  const { write, read, get, post } = openHome(t);
  const first = '{\n  // mine\n  "permissions": { "defaultMode": "plan", "allow": ["Bash(npm test)", 7], "deny": ["Read(.env)"] }\n}\n';
  write('home/.claude/settings.json', first);
  let all: OwnRules = await get('rules?agent=claude');
  assert.deepEqual(rowsOf(all), [['deny', 'Read(.env)', null], ['allow', 'Bash(npm test)', null], ['allow', '7', null]]);
  const wish = (act: unknown, version = all.places[0]!.version) => post('rules', { project: null, agent: 'claude', side: 'person', place: 0, version, act });
  assert.equal((await wish({ do: 'drop', index: 0 }, 'old')).refused, 'changed');
  for (const what of ['two words', 'Bash()', 'Bash(x', 'Bash(a\u202eb)']) assert.equal((await wish({ do: 'add', rule: { effect: 'ask', what, on: null } })).refused, 'not-understood', what);
  all = await wish({ do: 'add', rule: { effect: 'ask', what: 'Bash(git push *)', on: null } });
  assert.deepEqual(rowsOf(all)[1], ['ask', 'Bash(git push *)', null]);
  all = await wish({ do: 'drop', index: 2 });
  assert.deepEqual(JSON.parse(read('home/.claude/settings.json').replace('// mine', '')).permissions, { defaultMode: 'plan', allow: [7], deny: ['Read(.env)'], ask: ['Bash(git push *)'] });
  assert.match(read('home/.claude/settings.json'), /\/\/ mine/);
  assert.equal((await wish({ do: 'up', index: 1 })).refused, 'cannot', 'its lists have no order');
});

test('a task of Codex Cloud is told of as soon as it runs there, and one that did not begin with what Codex says', async (t) => {
  const { home, world, write, post } = openHome(t);
  world.environment.PATH = `${path.join(home, '.local/bin')}:/usr/bin:/bin`;
  const codex = (lines: string) => chmodSync(write('home/.local/bin/codex', `#!/bin/sh\n${lines}\n`), 0o755);
  const begin = () => post('cloud', { project: null, agent: 'codex', act: { do: 'begin', environment: 'e', task: 'x' } });
  // It stays until the task is done, which may take an hour.
  codex('echo \'{"type":"thread.started","thread_id":"0199-ab"}\'; echo \'{"type":"turn.started"}\'; exec sleep 600');
  assert.deepEqual(await begin(), { text: '', id: '0199-ab' });
  codex('echo \'{"type":"thread.started","thread_id":"0199-ab"}\'; echo \'{"type":"error","message":"no such environment"}\'; echo "Try another" >&2; exit 1');
  assert.deepEqual(await begin(), { text: 'no such environment\nTry another', id: null }, 'it has a number there, but nobody works on it');
  codex('echo \'{"type":"error","message":"full"}\'; echo \'{"type":"turn.failed","error":{"message":"full"}}\'; exit 1');
  assert.equal((await begin()).text, 'full', 'said once');
  codex('echo \'{"type":"thread.started","thread_id":"0199-ab"}\'; exit 1');
  assert.match((await begin()).text, /thread\.started/, 'rather that than nothing');
});

test('OpenCode\'s rules keep their order, and a row nobody knows is moved whole', async (t) => {
  const { write, read, get, post } = openHome(t);
  write('home/.config/opencode/opencode.jsonc', '{\n  "permissions": [\n    { "action": "read", "resource": "*", "effect": "allow" }, // all\n    { "action": "shell", "when": "later" }\n  ]\n}\n');
  let all: OwnRules = await get('rules?agent=opencode');
  assert.deepEqual([all.places[0]!.isOrdered, rowsOf(all)], [true, [['allow', 'read', '*'], [null, '{"action":"shell","when":"later"}', null]]]);
  const wish = (act: unknown) => post('rules', { project: null, agent: 'opencode', side: 'person', place: 0, version: all.places[0]!.version, act });
  all = await wish({ do: 'add', rule: { effect: 'deny', what: 'shell', on: 'git push *' } });
  all = await wish({ do: 'up', index: 2 });
  all = await wish({ do: 'up', index: 1 });
  assert.deepEqual(rowsOf(all).map(([effect]) => effect), ['deny', 'allow', null]);
  assert.match(read('home/.config/opencode/opencode.jsonc'), /"when": ?"later"/);
  write('home/.config/opencode/opencode.jsonc', '{ "permissions": { "bash": "ask" } }');
  assert.match((await get('rules?agent=opencode')).places[0].trouble, /cannot be read/);
  assert.deepEqual((await get('rules?agent=pi')).places, []);
});

test('the rest of Claude\'s sandbox, its reserves, Code Mode and its checkup; and how much Codex tells of its thinking', async (t) => {
  const { write, read, get, post } = openHome(t, { environment: { PATH: '/nowhere' } });
  chmodSync(write('home/.local/bin/claude', '#!/bin/sh\nprintf "\\033[1mAll\\033[0m is well: $1 in $(pwd)\\n"\nexit 1\n'), 0o755);
  write('home/.claude/settings.json', '{ "sandbox": { "enabled": true }, "env": { "A": "1" } }');
  const { habits, checkup } = await get('habits?agent=claude');
  assert.deepEqual([habits.sandboxMore, habits.codeMode, habits.summary, checkup], [{ auto: true, excluded: [] }, false, null, true]);
  await post('habits', { project: null, agent: 'claude', set: { auto: false, excluded: ['docker *'], codeMode: true, reserve: ['a', 'b', 'c'] } });
  assert.deepEqual(JSON.parse(read('home/.claude/settings.json')), { sandbox: { enabled: true, autoAllowBashIfSandboxed: false, excludedCommands: ['docker *'] }, env: { A: '1', CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: '1' }, fallbackModel: ['a', 'b', 'c'] });
  await post('habits', { project: null, agent: 'claude', set: { auto: true, excluded: [], codeMode: false, reserve: [] } });
  assert.deepEqual(JSON.parse(read('home/.claude/settings.json')), { sandbox: { enabled: true }, env: { A: '1' } });
  assert.match((await post('checkup', { project: null, agent: 'claude' })).text, /^All is well: doctor in .*\/home$/);
  assert.equal((await post('checkup', { project: null, agent: 'codex' })).refused, 'cannot');

  const cloud = (agent: string, environment: string) => post('cloud', { project: null, agent, act: { do: 'begin', environment, task: 'x' } });
  for (const id of ['--help', 'a b', '']) assert.equal((await cloud('codex', id)).refused, 'not-understood', id);
  assert.equal((await cloud('claude', 'env_1')).refused, 'cannot');
  const { begin } = codexPlaces.person({ home: '/h', environment: {}, project: null }).cloud!;
  const words = ['exec', '--cloud', '--json', '--skip-git-repo-check', '--env', 'env_1', '--', '--not an option'];
  assert.deepEqual(begin({ environment: 'env_1', task: '--not an option' }, {}), words);
  const ofAccount = begin({ environment: 'env_1', task: '--not an option' }, { CODEX_HOME: '/a', CINDERTRACK_PERSONS_CODEX: '/h/.codex' });
  assert.deepEqual([ofAccount.slice(-words.length), ofAccount.includes('model_provider="openai"')], [words, true], 'with another account as in its chats');

  write('home/.codex/config.toml', 'model = "gpt"\n');
  assert.deepEqual((await get('habits?agent=codex')).habits.summary, { now: null, names: ['concise', 'detailed', 'none'] });
  await post('habits', { project: null, agent: 'codex', set: { summary: 'detailed' } });
  assert.match(read('home/.codex/config.toml'), /model_reasoning_summary = "detailed"/);
  assert.equal((await post('habits', { project: null, agent: 'codex', set: { summary: 'loud' } })).refused, 'cannot');
});
