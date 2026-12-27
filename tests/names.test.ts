import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { faultsOfBranch, faultsOfMessage, faultsOfTitle } from '../.githooks/names.mjs';

const root = path.join(import.meta.dirname, '..');

test('the first line of a commit: its kind, then what is different', () => {
  for (const good of ['fix: the plus stands beside the field', 'feat(phone): a goal lands from the list', 'feat!: Node 26 is needed', 'chore: version 0.1.0', "Merge branch 'main' into fix/plus", 'Revert "feat: a plus"', 'fixup! fix: the plus', 'fix: it waits…', 'docs: and so on...']) {
    assert.deepEqual(faultsOfTitle(good), [], good);
  }
  for (const bad of ['the plus stands beside the field', 'Fix: the plus', 'fixed: the plus', 'fix the plus', 'fix:the plus', 'fix: ', 'fix(Web App): the plus', 'fix: the plus.', `fix: ${'plus '.repeat(20)}`]) {
    assert.equal(faultsOfTitle(bad).length, 1, bad);
  }
});

test('the rest of a commit: an empty line, short lines, and no agent as its author', () => {
  const message = (body: string) => `fix: the plus\n${body}`;
  for (const good of ['', '\nWhy it was so.\n', `\nhttps://example.org/${'a'.repeat(120)}\n`, '\nCo-authored-by: Robin Quay <robin@quay.example>\n', `\n# ${'a line of Git '.repeat(12)}\n`, `\n# ------------------------ >8 ------------------------\n+${' a change'.repeat(20)}\n`]) {
    assert.deepEqual(faultsOfMessage(message(good)), [], good);
  }
  for (const bad of ['Why it was so.', `\n${'why '.repeat(30)}`, '\nCo-Authored-By: Claude <noreply@anthropic.com>', '\n🤖 Generated with [Claude Code](https://claude.com/claude-code)']) {
    assert.equal(faultsOfMessage(message(bad)).length, 1, bad);
  }
  // Git itself gives such a commit up.
  assert.deepEqual(faultsOfMessage('\n# Please enter the commit message\n'), []);
});

test('a branch: its kind, then a few words', () => {
  for (const good of ['main', 'fix/a-few-words', 'feat/on-market-days-qy9t', 'bugfix/plus', 'goal/quick', 'release/0.1.0', 'revert-12-feat/plus']) assert.deepEqual(faultsOfBranch(good), [], good);
  for (const bad of ['plus', 'fix/', 'wip/plus', 'fix/The-Plus', 'fix/the_plus', 'fix/the--plus', 'fix/-plus', 'fix/a/b']) assert.equal(faultsOfBranch(bad).length, 1, bad);
});

test('Git asks the hooks: a wrong commit and a wrong branch do not get through, a right one and a branch taken away do', { skip: process.platform === 'win32' }, (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-names-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const [there, here] = [path.join(folder, 'there.git'), path.join(folder, 'here')];
  // Nothing of what this computer has set for Git, nor of the repository these tests run in.
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...words: string[]) => spawnSync('git', words, { cwd: here, env, encoding: 'utf8' });
  fs.mkdirSync(here);
  execFileSync('git', ['init', '-q', '--bare', there], { env });
  for (const words of [['init', '-q', '-b', 'main'], ['config', 'user.name', 'Robin'], ['config', 'user.email', 'robin@quay.example'], ['remote', 'add', 'origin', there]]) assert.equal(git(...words).status, 0);
  fs.cpSync(path.join(root, '.githooks'), path.join(here, '.githooks'), { recursive: true });
  execFileSync('node', [path.join(here, '.githooks/set.mjs')], { env });

  const wrong = git('commit', '--allow-empty', '-m', 'a plus');
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /not of the form/);
  assert.equal(git('commit', '--allow-empty', '-m', 'feat: a plus').status, 0);
  assert.match(git('push', 'origin', 'main:the_plus').stderr, /not of the form/);
  assert.equal(git('push', 'origin', 'main', 'main:feat/plus').status, 0);
  assert.equal(git('push', 'origin', ':feat/plus').status, 0);
  assert.equal(git('ls-remote', '--heads', 'origin').stdout.trim().split('\n').length, 1);
});
