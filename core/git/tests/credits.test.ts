import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanBranch, withoutCredits } from '../credits.ts';
import { commit, newProject, put, read, sh } from './repositories.ts';

const claude = 'Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>';

test('lines by which an agent names itself go, and nothing else', () => {
  assert.equal(withoutCredits(`fix: it\n\nWhy.\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)\n\n${claude}\n`), 'fix: it\n\nWhy.');
  assert.equal(withoutCredits(`a\n\nCo-authored-by: Cursor <cursoragent@cursor.com>\nCo-authored-by: Eve <eve@example.com>`), 'a\n\nCo-authored-by: Eve <eve@example.com>');
  assert.equal(withoutCredits('a\n\nClaude-Session: https://claude.ai/code/session_01'), 'a');
  assert.equal(withoutCredits('a\n\nCo-authored-by: Copilot <175728472+Copilot@users.noreply.github.com>\nRefs: #3'), 'a\n\nRefs: #3');
  for (const stays of [
    'a\n\nCo-authored-by: Claude Dupont <claude@dupont.fr>', 'a\n\nCo-authored-by: Devin Lee <devin@example.com>',
    'Generated with Claude Code: the parser of 2025 is replaced', 'docs: say that "Co-Authored-By: Claude" is left out', 'a\n\n\nb  \n\n- c', 'a\n\nWritten by Devin.',
    'Signed-off-by: Eve <eve@example.com>', claude,
  ]) assert.equal(withoutCredits(stays), stays);
});

test('only the commits of the branch itself that no server has are written anew, with the same content, people and times', async () => {
  const { folder } = newProject();
  sh(folder, 'checkout', '-q', '-b', 'goal');
  commit(folder, `pushed\n\n${claude}`, { 'a.txt': '1' });
  sh(folder, 'push', '-q', 'origin', 'goal');
  const pushed = sh(folder, 'rev-parse', 'HEAD');
  sh(folder, 'checkout', '-q', 'main');
  const others = commit(folder, `of the person\n\n${claude}`, { 'm.txt': '1' });
  sh(folder, 'checkout', '-q', 'goal');
  sh(folder, 'merge', '-q', '--no-edit', 'main');
  put(folder, 'b.txt', '2');
  sh(folder, 'add', '-A');
  sh(folder, '-c', 'user.name=Eve', '-c', 'user.email=eve@example.com', 'commit', '-q', '--date=2024-02-03T04:05:06+0700', '-m', `mine\n\nCo-authored-by: Mia <mia@example.com>\n${claude}`);
  commit(folder, 'last', { 'c.txt': '3' });
  put(folder, 'open.txt', 'not committed');
  const before = { tree: sh(folder, 'rev-parse', 'HEAD^{tree}'), status: sh(folder, 'status', '--porcelain') };

  await cleanBranch(folder, 'goal');
  assert.deepEqual({ tree: sh(folder, 'rev-parse', 'HEAD^{tree}'), status: sh(folder, 'status', '--porcelain') }, before);
  assert.equal(sh(folder, 'log', '-1', '--format=%B', 'HEAD~1').trim(), 'mine\n\nCo-authored-by: Mia <mia@example.com>');
  assert.equal(sh(folder, 'log', '-1', '--format=%an <%ae> %aI', 'HEAD~1'), 'Eve <eve@example.com> 2024-02-03T04:05:06+07:00');
  for (const id of [pushed, others]) sh(folder, 'merge-base', '--is-ancestor', id, 'HEAD');
  assert.equal(read(folder, 'open.txt'), 'not committed');

  const now = sh(folder, 'rev-parse', 'HEAD');
  await cleanBranch(folder, 'goal');
  assert.equal(sh(folder, 'rev-parse', 'HEAD'), now, 'nothing left to do');
});
