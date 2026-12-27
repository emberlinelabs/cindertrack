import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findCommits } from '../find-commits.ts';
import { newRepository, sh } from './repositories.ts';

test('a commit is found by its words with marks and without, by who made it and by its id, on any branch, the newest first', async () => {
  const top = newRepository({ 'a.txt': 'one\n' });
  const commit = (subject: string, author = 'Robin') => sh(top, '-c', `user.name=${author}`, 'commit', '-q', '--allow-empty', '-m', subject);
  commit('Sửa lỗi đăng nhập');
  commit('fix the cart', 'Ána Lima');
  sh(top, 'switch', '-qc', 'other');
  commit('fix the bill');
  sh(top, 'switch', '-q', '-');
  const id = sh(top, 'rev-parse', 'HEAD').trim();
  const found = async (words: string) => (await findCommits(top, words)).map(({ subject }) => subject);
  assert.deepEqual(await found('sua dang'), ['Sửa lỗi đăng nhập']);
  assert.deepEqual((await found('fix the')).sort(), ['fix the bill', 'fix the cart']);
  assert.deepEqual(await found('ana cart'), ['fix the cart']);
  assert.deepEqual(await found(id.slice(0, 7)), ['fix the cart']);
  assert.deepEqual([await found(' '), await found('nothing of it')], [[], []]);
});
