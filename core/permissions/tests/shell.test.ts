import assert from 'node:assert/strict';
import { test } from 'node:test';

import { beginningOf, begins, reachesTooFar, wordsOfRule } from '../beginning.ts';
import { anyPartsOf, commandOf, partsOf } from '../shell.ts';

const words = (line: string) => partsOf(line)?.map((part) => part.words) ?? null;

test('a line is read as the shell reads it, or not at all', () => {
  assert.deepEqual(words(`git commit -m "a \\"b\\" c" 'd e'`), [['git', 'commit', '-m', 'a "b" c', 'd e']]);
  assert.deepEqual(words('ls -la && cat a.ts | head -5 2>/dev/null; pwd'), [['ls', '-la'], ['cat', 'a.ts'], ['head', '-5'], ['pwd']]);
  assert.deepEqual(words('git show HEAD~2 HEAD^'), [['git', 'show', 'HEAD~2', 'HEAD^']]);
  for (const line of [
    'echo $(rm -rf x)', 'echo `rm x`', 'echo "$(rm x)"', 'echo "`rm x`"', 'echo $HOME', 'cat <(rm x)', 'cat a > b', 'cat a >> b', 'cat < b', 'a & b', 'sleep 1 &', '(rm x)', '{ rm x; }', 'a\nb', 'a\rb', 'a\u2028b',
    'PATH=. ls', '=ls', 'echo "open', "echo 'open", 'ls &&', '| ls', 'ls || ', '', ';', 'ls # x', 'echo a\\', 'cat a\u00a0b', 'cat a\u202eb', 'cat a\\u{202E}b', 'ls 2>x', 'ls 2>/dev/nullx',
  ]) assert.equal(partsOf(line), null, JSON.stringify(line));
  assert.equal(commandOf('ls; rm x'), null);
  assert.equal(commandOf('npm test 2>&1'), null, 'a redirect is more than a command');
  assert.deepEqual([partsOf('ls *.ts')![0]!.hasPattern, partsOf('cat ~/x')![0]!.hasPattern, partsOf("ls '*.ts'")![0]!.hasPattern], [true, true, false]);
});

test('only a simple command has a beginning that may be allowed, and never one of a program that runs others', () => {
  const offered: [string, string][] = [
    ['npm test', 'npm test'], ['npm test -- a.test.ts', 'npm test'], ['npm run build -- --watch', 'npm run build'], ['git push origin main', 'git push'], ['git commit -m "x y"', 'git commit'], ['cargo build --release', 'cargo build'],
    ['pytest tests/a.py -k "a b"', 'pytest'], ['node scripts/make.js --all', 'node scripts/make.js'], ['./scripts/check.sh a', './scripts/check.sh'], ['gh pr view 12', 'gh pr view'], ['make lint', 'make lint'], ['tsc --noEmit', 'tsc'],
  ];
  for (const [line, beginning] of offered) assert.equal(beginningOf(line)?.join(' '), beginning, line);
  for (const line of [
    // More than one, or more than a command.
    'npm test && rm -rf ~', 'npm test; id', 'npm test | sh', 'npm test > ~/.zshrc', 'npm test $(id)', 'npm test `id`', 'npm test &', 'npm test\nid', 'npm test "$(id)"', 'A=1 npm test', 'npm test <(id)', 'npm test $X',
    // Programs that run others.
    'sh x.sh', '/bin/sh x.sh', 'bash -c id', 'sudo npm test', 'env npm test', 'xargs npm test', 'node -e "x"', 'node --eval=x', 'node --test', 'node', 'python -c "x"', 'python3 -m http.server', 'npx jest', 'npm exec jest', 'npm x jest', 'npm install a',
    'npm i a', 'npm init x', 'npm run', 'npm', 'pnpm dlx x', 'yarn dlx x', 'find . -name a', 'awk 1 a', 'sed -n 1p a', 'ssh host', 'docker run x', 'time npm test', 'timeout 5 npm test', 'nohup npm test', 'watch npm test', 'eval npm test',
    // Options and words that name something else to run.
    'git -c alias.x=!id x', 'git x', 'git config a b', 'git rebase -x id', 'git push --receive-pack=id', 'git fetch --upload-pack id', 'git fetch --upl=id', 'git diff --ext-diff', 'git grep -Oid x', 'npm test --script-shell=./x', 'go run x', 'go test -exec ./x',
    'make lint SHELL=./x', 'make -f x lint', 'make lint -f x', 'cargo install x', 'cargo test --config x', 'go generate',
    // Too much for one press.
    'rm a', 'curl x', 'mv a b', 'kill 1', 'chmod +x a',
    // What is no name.
    '"npm" "te st"', "'a b' c", '*x', 'npm "te\u200bst"',
  ]) assert.equal(beginningOf(line), null, line);
});

test('a rule holds word by word, and one that would allow anything is none', () => {
  assert.equal(begins(['npm', 'testing'], ['npm', 'test']), false);
  assert.equal(begins(['npm', 'test', 'a'], ['npm', 'test']), true);
  assert.deepEqual([wordsOfRule('npm test'), wordsOfRule('npm test …'), wordsOfRule('git push *'), wordsOfRule('a; b'), wordsOfRule('ls *.x')], [['npm', 'test'], ['npm', 'test'], ['git', 'push'], null, null]);
  for (const line of ['sudo', 'git', 'npm', 'npm exec', 'npm run', 'node', 'python -c', 'env', '/usr/bin/env', 'git -c', 'git submodule']) assert.equal(reachesTooFar(line.split(' ')), true, line);
  for (const line of ['git push', 'npm run build', 'rm', 'pytest', 'node a.js', './x.sh']) assert.equal(reachesTooFar(line.split(' ')), false, line);
});

test('to refuse one, it is found wherever it could begin', () => {
  const isIn = (line: string) => anyPartsOf(line).some((part) => part[0]!.endsWith('git') && part.includes('push'));
  for (const line of ['git push', 'cd x && git push', 'cd x;git push', 'echo a | git push', 'sudo git push', 'env A=1 git push', 'A=1 git push', 'timeout 5 git push', 'sh -c "git push"', "bash -lc 'cd x && git push'", 'echo $(git push)', 'echo "$(git push)"', 'echo `git push`',
    "g''it push", 'gi\\t push', 'git \\\npush', 'a\ngit push', '(git push)', 'if true; then git push; fi', 'nohup git push &', "sh -c 'sh -c \"git push\"'", '/usr/bin/git push', 'x > y; git push', 'eval "git push"'])
    assert.equal(isIn(line), true, line);
  for (const line of ['echo "git push"', 'cat git push.txt', "grep 'git push' a"]) assert.equal(anyPartsOf(line).some(([program]) => program!.endsWith('git')), false, line);
});
