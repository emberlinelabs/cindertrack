import { expect, test } from 'vitest';
import type { Entry } from '../../../protocol/files.ts';
import { closeAll, close, failed, moveBy, newTree, open, put, reading, refresh, reveal, rowsOf, toRead, type Tree } from '../tree.ts';

const entry = (path: string, more: Partial<Entry> = {}): Entry => ({ path, name: path.split('/').at(-1)!, kind: /\.\w+$/.test(path) ? 'file' : 'folder', ignored: false, link: null, ...more });
const part = (...paths: string[]) => ({ count: paths.length, entries: paths.map((path) => entry(path)) });
const shown = (tree: Tree) => rowsOf(tree).map((row) => ('entry' in row ? `${'  '.repeat(row.depth)}${row.entry.name}` : `${'  '.repeat(row.depth)}<${row.is}>`));

function opened(): Tree {
  let tree = put(newTree(), '', part('src', 'docs', 'a.ts'));
  tree = put(open(tree, 'src'), 'src', part('src/web', 'src/b.ts'));
  return put(open(tree, 'src/web'), 'src/web', part('src/web/c.ts'));
}

test('what lies behind a link inside stands by the way it was reached, not twice', () => {
  const tree = put(newTree(['in']), '', part('in', 'src'));
  expect(rowsOf(put(tree, 'in', part('src/b.ts')))[1]).toMatchObject({ key: 'in/b.ts' });
});

test('a folder is asked for once, when it is opened and can be seen', () => {
  let tree = newTree(['src', 'src/web']);
  expect(toRead(tree)).toEqual(['']);
  tree = reading(tree, '');
  expect(toRead(tree)).toEqual([]);
  tree = put(tree, '', part('src', 'a.ts'));
  expect(toRead(tree)).toEqual(['src']);
  expect(shown(tree)).toEqual(['src', '  <reading>', 'a.ts']);
  tree = put(tree, 'src', part('src/web'));
  expect(toRead(tree)).toEqual(['src/web']);
  expect(toRead(open(tree, 'src'))).toEqual(['src/web']);
});

test('through a refresh what is open stays open and nothing is empty meanwhile', () => {
  const before = opened();
  const [asked, tree] = refresh(before);
  expect(asked).toEqual(['', 'src', 'src/web']);
  expect(shown(tree)).toEqual(['src', '  web', '    c.ts', '  b.ts', 'docs', 'a.ts']);
  const gone = put(tree, '', part('docs'));
  expect(shown(gone)).toEqual(['docs']);
  expect(shown(put(put(gone, '', part('docs', 'src')), 'src', part('src/b.ts')))).toEqual(['docs', 'src', '  b.ts']);
});

test('what cannot be read says so, is not asked again by a refresh, and is when it is opened again', () => {
  let tree = failed(open(opened(), 'docs'), 'docs', 'may not be opened');
  expect(rowsOf(tree).find((row) => row.is === 'failed')).toMatchObject({ folder: 'docs', text: 'may not be opened', depth: 1 });
  expect(refresh(tree)[0]).not.toContain('docs');
  tree = open(close(tree, 'docs'), 'docs');
  expect(toRead(tree)).toEqual(['docs']);
});

test('a refresh that fails keeps nothing old, an empty folder says that it is empty, a long one that there is more', () => {
  let tree = put(open(opened(), 'docs'), 'docs', { count: 0, entries: [] });
  expect(shown(tree)).toContain('  <empty>');
  tree = put(tree, 'docs', { count: 3, entries: [entry('docs/1.md'), entry('docs/2.md')] });
  expect(rowsOf(tree).find((row) => row.is === 'more')).toMatchObject({ folder: 'docs', from: 2, left: 1 });
  tree = put(tree, 'docs', { count: 3, entries: [entry('docs/3.md')] }, 2);
  expect(shown(tree).slice(-4)).toEqual(['  1.md', '  2.md', '  3.md', 'a.ts']);
});

test('the open file is shown where it lies, once; a folder folded afterwards stays folded', () => {
  let tree = reveal(put(newTree(), '', part('src', 'a.ts')), 'src/web/c.ts');
  expect([...tree.open]).toEqual(['src', 'src/web']);
  tree = put(put(tree, 'src', part('src/web')), 'src/web', part('src/web/c.ts'));
  expect(tree.at).toBe('src/web/c.ts');
  tree = close(tree, 'src');
  expect(tree.at).toBe('src');
  expect(shown(put(tree, '', part('src', 'a.ts')))).toEqual(['src', 'a.ts']);
  expect(shown(closeAll(opened()))).toEqual(['src', 'docs', 'a.ts']);
});

test('the keys go through what can be seen', () => {
  let tree = opened();
  const press = (key: string) => {
    const after = moveBy(tree, key)!;
    tree = after.tree;
    return after.act ?? tree.at;
  };
  expect(['ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft'].map(press)).toEqual(['src', 'src/web', 'src/web/c.ts', 'src/b.ts', 'src', 'src', 'src']);
  expect(tree.open.has('src')).toBe(false);
  expect(press('ArrowRight')).toBe('src');
  expect(tree.open.has('src')).toBe(true);
  expect(press('End')).toBe('a.ts');
  expect(press('ArrowDown')).toBe('a.ts');
  expect(press('Enter')).toEqual({ open: 'a.ts', keep: true });
  expect(press(' ')).toEqual({ open: 'a.ts', keep: false });
  expect(press('Home')).toBe('src');
  expect(press('Enter')).toBe('src');
  expect(tree.open.has('src')).toBe(false);
  expect(press('d')).toBe('docs');
  expect(moveBy(tree, 'Escape')).toBeNull();
});

test('letters find a name from the place on, without accents and around the end', () => {
  let tree = put(newTree(), '', part('Đọc.md', 'dễ.md', 'a.md'));
  const type = (letter: string) => (tree = moveBy(tree, letter)!.tree).at;
  expect([type('d'), type('d'), type('d'), type('a')]).toEqual(['Đọc.md', 'dễ.md', 'Đọc.md', 'a.md']);
  expect(moveBy(tree, 'z')!.tree.at).toBe('a.md');
});

test('a thing that is gone hands its place to the one that follows, then to the one before, then to its folder', () => {
  const at = (tree: Tree, path: string) => ({ ...tree, at: path });
  const tree = put(newTree(['d']), '', part('d', 'x.ts'));
  const full = put(tree, 'd', part('d/1.ts', 'd/2.ts', 'd/3.ts'));
  expect(put(at(full, 'd/2.ts'), 'd', part('d/1.ts', 'd/3.ts')).at).toBe('d/3.ts');
  expect(put(at(full, 'd/3.ts'), 'd', part('d/1.ts', 'd/2.ts')).at).toBe('d/2.ts');
  expect(put(at(full, 'd/3.ts'), 'd', part()).at).toBe('d');
  expect(put(at(full, 'd/3.ts'), '', part('x.ts')).at).toBe('x.ts');
  expect(put(at(full, 'd/2.ts'), 'd', part('d/0.ts', 'd/2.ts')).at).toBe('d/2.ts');
});

test('rows know their place among their neighbours, for a screen reader', () => {
  const rows = rowsOf(opened());
  expect(rows.map((row) => ('entry' in row ? [row.entry.path, row.depth, row.place, row.of, row.isOpen] : null))).toEqual([
    ['src', 0, 1, 3, true], ['src/web', 1, 1, 2, true], ['src/web/c.ts', 2, 1, 1, null], ['src/b.ts', 1, 2, 2, null], ['docs', 0, 2, 3, false], ['a.ts', 0, 3, 3, null],
  ]);
  expect(rowsOf(put(newTree(), '', { count: 5, entries: [entry('a.ts')] }))[0]).toMatchObject({ of: 5 });
});
