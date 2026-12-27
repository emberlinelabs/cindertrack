import { expect, test } from 'vitest';
import type { ProjectLine } from '../../../protocol/wire.ts';
import { foldersAbove, inOrder, movedTo } from '../projects.ts';

const project = (path: string, more: Partial<ProjectLine> = {}): ProjectLine => ({ id: path, name: path.split('/').at(-1)!, path, missing: false, ...more });

test('projects stand as a person sorts them, after those put at the top', () => {
  const all = ['/w/BE', '/w/note 10', '/w/ai', '/w/Éclair', '/w/note 2', '/w/cindertrack'].map((path) => project(path));
  all.push(project('/w/zeta', { place: 0 }));
  expect(inOrder(all).map(({ name }) => name)).toEqual(['zeta', 'ai', 'BE', 'cindertrack', 'Éclair', 'note 2', 'note 10']);
});

test('two of the same name are told apart by the folders above, as far up as it takes, and no others are', () => {
  const told = foldersAbove(['/w/ai/BE', '/w/shop/be', '/a/one/api', '/b/one/api', '/a/two/api', '/w/alone'].map((path) => project(path)));
  expect(Object.fromEntries(told)).toEqual({ '/w/ai/BE': 'ai', '/w/shop/be': 'shop', '/a/one/api': 'a/one', '/b/one/api': 'b/one', '/a/two/api': 'two' });
  expect(foldersAbove([project('/w/BE'), project('/w/BE', { id: 'machineabcde~x' })]).size, 'the other computer is named beside it').toBe(0);
});

test('putting one at the top or a step up or down keeps by hand only what has to stand above', () => {
  const ids = ['a', 'b', 'c', 'd'];
  expect(movedTo(ids, 0, 'c', 'top')).toEqual(['c']);
  expect(movedTo(ids, 1, 'c', 'top')).toEqual(['c', 'a']);
  expect(movedTo(ids, 2, 'b', 'top')).toEqual(['b', 'a']);
  expect(movedTo(ids, 2, 'a', 'free')).toEqual(['b']);
  expect(movedTo(ids, 0, 'c', -1)).toEqual(['a', 'c']);
  expect(movedTo(ids, 0, 'b', 1)).toEqual(['a', 'c', 'b']);
  expect(movedTo(ids, 2, 'c', -1)).toEqual(['a', 'c', 'b']);
  expect(movedTo(ids, 3, 'a', 1)).toEqual(['b', 'a', 'c']);
  expect(movedTo(ids, 1, 'a', -1)).toBeNull();
  expect(movedTo(ids, 1, 'd', 1)).toBeNull();
});
