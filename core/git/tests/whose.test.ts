import assert from 'node:assert/strict';
import { readFileSync, renameSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { listTrees } from '../trees.ts';
import { changesOf, nameIn } from '../whose.ts';
import { commit, newFolder, newProject, newRepository, put, replaceGit, sh } from './repositories.ts';

test('the files of a chat, committed or not, its helpers by name, and how many are somebody else\'s', async () => {
  const folder = newRepository({ 'a.txt': 'one\n', 'old.txt': 'long enough to be known\n', 'both.txt': 'one\n' });
  const began = sh(folder, 'rev-parse', 'HEAD');
  commit(folder, 'by the chat', { 'a.txt': 'two\n' });
  renameSync(path.join(folder, 'old.txt'), path.join(folder, 'né.txt'));
  put(folder, 'helped.txt', 'x\n');
  put(folder, 'both.txt', 'two\n');
  put(folder, 'theirs.txt', 'x\n');
  put(folder, 'by hand.txt', 'x\n');
  const deeds = [
    { chatId: 'me', path: path.join(folder, 'a.txt') },
    { chatId: 'me', path: 'old.txt' },
    { chatId: 'me', helper: 'Reader', path: path.join(folder, 'helped.txt') },
    { chatId: 'me', path: 'both.txt' },
    { chatId: 'other', path: 'both.txt' },
    { chatId: 'other', path: 'theirs.txt' },
    { chatId: 'me', path: '/elsewhere/a.txt' },
  ];
  const spot = { top: folder, within: '' };
  const mine = await changesOf(spot, { id: 'me', began, ownsAll: false }, deeds);
  assert.deepEqual(mine.files.map((file) => [file.path, file.open, file.by]), [
    ['a.txt', false, [{ chatId: 'me' }]],
    ['both.txt', true, [{ chatId: 'me' }, { chatId: 'other' }]],
    ['helped.txt', true, [{ chatId: 'me', helper: 'Reader' }]],
    ['né.txt', true, [{ chatId: 'me' }]],
  ]);
  assert.deepEqual([mine.others, mine.open], [2, 3]);
  const all = await changesOf(spot, { id: 'me', began, ownsAll: false }, deeds, { all: true });
  assert.deepEqual(all.files.find((file) => file.path === 'by hand.txt')!.by, []);
  assert.equal((await changesOf(spot, { id: 'me', began, ownsAll: true }, [])).files.length, 6);
});

test('while nothing was committed the folder is read once, and all of it is open', async () => {
  const folder = newRepository({ 'a.txt': 'one\n', 'old.txt': 'long enough to be known\n' });
  const began = sh(folder, 'rev-parse', 'HEAD');
  put(folder, 'a.txt', 'two\n');
  renameSync(path.join(folder, 'old.txt'), path.join(folder, 'new.txt'));
  const noted = path.join(newFolder(), 'noted');
  const back = replaceGit(`echo "$*" >> '${noted}'\nexec "$GIT" "$@"`);
  try {
    const { files, open } = await changesOf({ top: folder, within: '' }, { id: 'me', began, ownsAll: true }, []);
    assert.deepEqual([files.map((file) => [file.path, file.open]), open], [[['a.txt', true], ['new.txt', true]], 2]);
  } finally {
    back();
  }
  assert.equal(readFileSync(noted, 'utf8').split('\n').filter((words) => / status /.test(words)).length, 1);
});

test('a path through a link is the same file, also when it is gone', () => {
  const folder = newRepository();
  const way = path.join(folder, '../way');
  symlinkSync(folder, way);
  assert.deepEqual([nameIn(folder, path.join(way, 'gone/x.txt')), nameIn(folder, 'a.txt'), nameIn(folder, `${folder}2/a.txt`)], ['gone/x.txt', 'a.txt', null]);
});

test('worktrees with how each stands; one whose folder is away is not left out', async () => {
  const { folder } = newProject();
  const [one, two] = ['one', 'two'].map((name) => path.join(folder, `../${name}`)) as [string, string];
  sh(folder, 'worktree', 'add', '-q', '-b', 'one', one);
  sh(folder, 'worktree', 'add', '-q', '-b', 'two', two);
  renameSync(two, `${two} away`);
  put(one, 'new.txt', 'x\n');
  commit(folder, 'main goes on', { 'a.txt': 'two\n' });
  const all = await listTrees(folder, 'refs/heads/main');
  assert.deepEqual(all.map((tree) => [tree.branch, tree.main, tree.missing, tree.changed, tree.behindBase, tree.remote?.state]), [
    ['main', true, false, 0, 0, 'published'], ['one', false, false, 1, 1, 'unpublished'], ['two', false, true, null, null, undefined],
  ]);
});
