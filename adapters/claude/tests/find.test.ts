import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

import { environmentFor, withoutKeys } from '../environment.ts';
import { find, programOf, programOfSdk } from '../find.ts';
import { choiceOf, commandOf } from '../models.ts';
import { changesNothing } from '../reading.ts';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-find-'));
after(() => fs.rmSync(home, { recursive: true, force: true }));

/** A `claude` that answers as it is told. */
function fake(place: string, status: string, code = 0): NodeJS.ProcessEnv {
  const folder = path.join(home, place);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'claude'), `#!/bin/sh\nif [ "$1" = --version ]; then echo "2.1.0 (Claude Code)"; else echo '${status}'; exit ${code}; fi\n`, { mode: 0o755 });
  return { HOME: home, PATH: `${folder}:/usr/bin:/bin` };
}

test('what another session left behind is taken out, and so are keys nobody chose', () => {
  const given = { PATH: '/bin', HTTPS_PROXY: 'p', CLAUDE_CONFIG_DIR: '/c', CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_CODE_SSE_PORT: '1', ANTHROPIC_API_KEY: 'k', ANTHROPIC_AUTH_TOKEN: 't', EMPTY: undefined };
  const own = { CLAUDE_AUTO_BACKGROUND_TASKS: '1', CLAUDE_AGENT_SDK_CLIENT_APP: 'cindertrack', CLAUDE_CODE_STARTUP_FAILURE_RESULTS: '1' };
  assert.deepEqual(environmentFor(given), { PATH: '/bin', HTTPS_PROXY: 'p', CLAUDE_CONFIG_DIR: '/c', ...own });
  assert.equal(environmentFor({ CLAUDE_CODE_ENTRYPOINT: 'cli' }).CLAUDE_CODE_ENTRYPOINT, 'cli');
  assert.deepEqual(withoutKeys({}), { ANTHROPIC_API_KEY: '', ANTHROPIC_AUTH_TOKEN: '' });
  const chosen = { ANTHROPIC_API_KEY: 'k', CINDERTRACK_CLAUDE_USE_KEY: '1' };
  assert.equal(environmentFor(chosen).ANTHROPIC_API_KEY, 'k');
  assert.deepEqual(withoutKeys(chosen), {});
});

test('the person\'s own claude comes first: their PATH, then the usual places, then the one of the SDK', { skip: process.platform === 'win32' }, () => {
  fake('.local/bin', '{}');
  assert.equal(programOf({ HOME: home, PATH: fake('bin', '{}').PATH }), path.join(home, 'bin', 'claude'));
  assert.equal(programOf({ HOME: home, PATH: '/usr/bin' }), path.join(home, '.local/bin', 'claude'));
  assert.ok(fs.existsSync(programOfSdk()!));
});

test('signed in, signed out, expired, and not to be known are four things', { skip: process.platform === 'win32' }, async () => {
  const state = async (status: string, code = 0) => { const found = await find(fake('bin', status, code)); return [found.signedIn, found.toDo?.command]; };
  assert.deepEqual(await find(fake('bin', '{"loggedIn":true,"loginExpiresAt":null}')), { installed: true, version: '2.1.0', path: path.join(home, 'bin', 'claude'), signedIn: true, account: null, toDo: null });
  assert.equal((await find(fake('bin', '{"loggedIn":true,"email":"me@example.com"}'))).account, 'me@example.com');
  assert.equal((await find(fake('bin', '{"loggedIn":false,"email":"me@example.com"}', 1))).account, null);
  assert.deepEqual(await state('{"loggedIn":false}', 1), [false, 'claude auth login']);
  assert.deepEqual(await state('{"loggedIn":true,"loginExpiresAt":"2020-01-01T00:00:00Z"}'), [false, 'claude auth login']);
  assert.deepEqual(await state('error: unknown command auth', 1), [null, undefined]);
  assert.deepEqual(await state('{"account":"x"}'), [null, undefined]);
});

test('a model keeps the id the program gives it; the default effort follows its generation', () => {
  const info = { value: 'opus', resolvedModel: 'claude-opus-5-6', displayName: 'Opus', description: 'd', supportsEffort: true, supportedEffortLevels: ['low' as const, 'max' as const], supportsFastMode: true };
  assert.deepEqual(choiceOf(info), { id: 'opus', label: 'Opus 5.6', runsAs: 'claude-opus-5-6', note: 'd', efforts: ['low', 'max'], defaultEffort: 'medium', fast: true, context: null, rank: 3 });
  assert.equal(choiceOf({ ...info, resolvedModel: 'claude-opus-4-8[1m]' }).defaultEffort, 'high');
  assert.equal(choiceOf({ ...info, resolvedModel: 'claude-opus-4-8[1m]' }).context, 1_000_000);
  assert.equal(choiceOf({ value: 'claude-nova-6', displayName: 'Nova', description: '' }).rank, 5);
  const labelOf = (displayName: string, resolvedModel: string) => choiceOf({ ...info, displayName, resolvedModel }).label;
  assert.equal(labelOf('Opus (1M context)', 'claude-opus-4-8[1m]'), 'Opus 4.8 (1M context)');
  assert.equal(labelOf('Sonnet', 'claude-sonnet-5-20261001'), 'Sonnet 5');
  assert.equal(labelOf('Opus 4.8', 'claude-opus-4-8'), 'Opus 4.8');
  assert.equal(labelOf('Opus', 'eu.anthropic.other'), 'Opus');
});

test('reading only: looking is free, and nothing that could change something hides in a command', () => {
  const run = (command: string) => changesNothing('Bash', { command }, '/work/my shop');
  for (const command of ['ls -la', 'git log --oneline | head -5', 'cd src && git diff HEAD~1', 'rg -o "a b" . ; wc -l x', 'git -C src status', 'cd "/work/my shop/src" && git status', 'cd ../x && ls', "find . -name '*.ts'"]) assert.ok(run(command), command);
  // Another repository may name programs that nobody has agreed to; Git takes a flag by its beginning; and `jq` tells the environment.
  for (const command of ['git -C ../x status', 'git -C /tmp/x status', 'git -C ~/x log', 'cd /tmp/x && git status', 'cd src/../../x; git log', 'cd - && git diff', 'cd none; cd src && git status', 'cd && git status', 'cd "/work/my" shop && git status', 'git diff --outpu=x', 'git diff --ext', 'git show --textc', 'jq -n env', "jq -n '$ENV'", "jq '.|env' a.json"]) assert.ok(!run(command), command);
  assert.ok(run('git log --extended-regexp --grep x') && run('git diff --text'));
  for (const command of ['rm x', 'npm test', 'echo x > y', 'cat $(rm x)', 'ls `rm x`', 'ls & rm x', 'ls\nrm x', 'find . -delete', 'find . -exec rm {} +', 'git commit -m x', 'git diff --output=x', 'git branch -D x', 'rg --pre sh x', 'X=1 ls; rm y', 'sudo ls']) {
    assert.ok(!run(command), command);
  }
  // The shell takes the quotes away, and puts in what else makes a flag, before the program sees any of it.
  for (const command of ['find . "-delete"', "find . '-exec' rm {} +", 'find . -del\\ete', 'find . -d"el"ete', 'git diff --out"put"=x', 'rg "--pre" sh x', 'rg --hostname-bin sh x', "find . $'\\x2ddelete'", 'find .${IFS}-delete', 'find . ${NONE:--delete}', 'find . {-delete,-print}', 'find . {-,}delete']) {
    assert.ok(!run(command), command);
  }
  for (const command of ['rg "a{2,3}" src', "grep -n 'it''s' x", 'git show HEAD@{1}', 'echo "$HOME"', 'ls foo-delete']) assert.ok(run(command), command);
  // What is only looked for stands in quotes, and does nothing there.
  for (const command of ["grep 'foo$' f", 'rg "foo$" src', "rg 'a$' src | grep \"b$\"", 'grep "a|-delete" f', "grep 'a -exec b' f", 'grep -- "-delete" f', "rg 'x > y' src", 'rg "a && b; c" src', "grep '$(x)' f"]) assert.ok(run(command), command);
  for (const command of ["find . $'-delete'", 'find . $"-delete"', "rg 'a$' src $'--pre=sh'", 'find . -name "a b" "-delete"', 'cat "$(rm x)"', 'cat "a ${X:=y}"', "ls 'a' > b", "rg 'a' & rm x", "ls 'a'; rm 'x'", "ls # '\nrm x #'", 'echo "`rm x`"']) assert.ok(!run(command), command);
  // What the shell makes into something that is not to be seen here: a word of before, a pattern that runs something, the name of the program.
  const unseen = [
    'echo -delete; find . $_', 'find . $@-delete', 'find . -de$1lete', 'find . "$x"', "find . 'a'\"$x\"", 'find . \\\\$x', 'find . "\\\\$x"', 'echo "a --output=f"; git diff $_', 'rg $x src',
    'echo -delete; find . $=_', 'echo -delete; find . $^_', 'echo -delete; find . $~_', 'find . {{x},-delete}', 'find . {a},-delete}', 'find . -delet{e..e}',
    'ls =(rm x)', 'ls *(e:rm x:)', 'ls() rm x && ls', "echo '*(e:rm x:)'; ls $~_", "echo 'a[$(rm x)]'; echo $[_]", "echo 'a[$(rm x)]'; echo \"$[_]\"", 'ls$_ x', 'ls/x.sh',
    "echo 'path[$(rm x)]'; echo $path[_]", "echo 'path[$(rm x)]'; echo \"$path[_]\"", "echo 'path[$(rm x)]'; echo $_[_]", "echo 'path[$(rm x)]'; echo $#path[_]",
  ];
  assert.deepEqual(unseen.filter(run), []);
  const everyday = [
    'echo "$HOME"', 'ls $HOME', 'cat $HOME/a "$PWD/b"', 'git diff; echo $?', 'rg "foo$" src', "grep 'foo$' f", 'rg "foo$|bar$" src', 'grep "foo$\\|bar$" f', "rg '$x' src", 'rg "\\$x" src', 'rg \\$x src',
    'grep "\\$(x)" f', 'find ~/x -name "*.ts"', 'find . \\( -name a -o -name b \\)', 'find * -name x', 'git diff @{u}..HEAD', 'git log HEAD@{2}..HEAD@{1}', 'pwd; ls',
  ];
  assert.deepEqual(everyday.filter((command) => !run(command)), []);
  assert.ok(changesNothing('Read', {}, '/') && changesNothing('mcp__cindertrack__goal_open', {}, '/'));
  for (const tool of ['Write', 'Edit', 'NotebookEdit', 'Workflow', 'Monitor', 'mcp__other__look', 'Teleport']) assert.ok(!changesNothing(tool, {}, '/'), tool);
});

test('a command says who wrote it, without the marks of the terminal', () => {
  const of = (name: string, description: string, argumentHint = '') => commandOf({ name, description, argumentHint });
  assert.deepEqual(of('translate', 'Translate &lt;file&gt; (fast) (user)', '&lt;file&gt;'), { name: 'translate', note: 'Translate <file> (fast)', hint: '<file>', whose: 'person' });
  assert.deepEqual(of('measure', 'Measure (project, gitignored)'), { name: 'measure', note: 'Measure', hint: null, whose: 'project' });
  assert.deepEqual(of('codex:review', '(codex) Ask Codex (fast)'), { name: 'codex:review', note: 'Ask Codex (fast)', hint: null });
  assert.deepEqual(of('context', ''), { name: 'context', note: null, hint: null });
  assert.deepEqual([of('__inner', 'x'), of('agents', '(removed) x')], [null, null]);
});
