import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, readdirSync } from 'node:fs';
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

test('what Codex writes down where it runs does not stay in the project, and its changes still get there', async (t) => {
  const { shop, home, world, write, post } = openHome(t);
  world.environment.PATH = `${path.join(home, '.local/bin')}:/usr/bin:/bin`;
  const diff = 'diff --git a/a.txt b/a.txt\nnew file mode 100644\n--- /dev/null\n+++ b/a.txt\n@@ -0,0 +1 @@\n+new\n';
  const patch = write('new.diff', diff);
  // As Codex does it: from where it runs it asks Git for the repository.
  chmodSync(write('home/.local/bin/codex', `#!/bin/sh\necho "account 1234" >> error.log\nif [ "$2" = apply ]; then top=$(git rev-parse --show-toplevel) && cd "$top" && git apply ${patch} && echo applied; else echo "on $(git branch --show-current)"; fi\n`), 0o755);
  const cloud = async (act: object, project: string | null = 'shop') => (await post('cloud', { project, agent: 'codex', act })).text;
  execFileSync('git', ['init', '-q', '-b', 'next'], { cwd: shop });
  assert.deepEqual([await cloud({ do: 'begin', environment: 'e', branch: null, task: 'x' }), await cloud({ do: 'apply', id: 'task_1' })], ['on next', 'applied']);
  await cloud({ do: 'list' }, null);
  assert.deepEqual([readdirSync(shop).sort(), readdirSync(home)], [['.git', 'a.txt'], ['.local']]);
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

  const cloud = (act: object, project: string | null = null) => post('cloud', { project, agent: 'codex', act });
  assert.equal((await cloud({ do: 'apply', id: 'task_1' })).refused, 'cannot', 'changes go only into a project');
  for (const id of ['--help', 'a b', '']) assert.equal((await cloud({ do: 'diff', id })).refused, 'not-understood', id);
  assert.equal((await post('cloud', { project: null, agent: 'claude', act: { do: 'list' } })).refused, 'cannot');
  const { begin, apply } = codexPlaces.person({ home: '/h', environment: {}, project: null }).cloud!;
  assert.deepEqual(begin({ environment: 'env_1', branch: 'next', task: '--not an option' }), ['cloud', 'exec', '--env', 'env_1', '--branch', 'next', '--', '--not an option']);
  assert.deepEqual(apply('task_1'), ['cloud', 'apply', '--', 'task_1']);

  write('home/.codex/config.toml', 'model = "gpt"\n');
  assert.deepEqual((await get('habits?agent=codex')).habits.summary, { now: null, names: ['concise', 'detailed', 'none'] });
  await post('habits', { project: null, agent: 'codex', set: { summary: 'detailed' } });
  assert.match(read('home/.codex/config.toml'), /model_reasoning_summary = "detailed"/);
  assert.equal((await post('habits', { project: null, agent: 'codex', set: { summary: 'loud' } })).refused, 'cannot');
});
