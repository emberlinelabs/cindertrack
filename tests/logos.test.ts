import assert from 'node:assert/strict';
import { existsSync, globSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { adapterIds } from '../adapters/index.ts';

const root = path.join(import.meta.dirname, '..');
const folder = path.join(root, 'web/parts/logos');
const read = (file: string) => readFileSync(path.join(folder, file), 'utf8');
const table = read('index.ts');
const pictures = readdirSync(folder).filter((file) => /\.(svg|png)$/.test(file));

test('every agent we ship has its mark, and every file of a mark a source that is written down', () => {
  const marked = [...table.matchAll(/^  (\w+): \{/gm)].map(([, id]) => id);
  assert.deepEqual(adapterIds().filter((id) => id !== 'scripted' && !marked.includes(id)), []);
  assert.deepEqual([...table.matchAll(/from '\.\/([^?']+)\?no-inline'/g)].map(([, file]) => file).sort(), pictures.toSorted());
  const sources = read('LICENSE').split('\n\n').filter((part) => /\n  https:\/\//.test(part)).flatMap((part) => part.split('\n')[0]!.split(', '));
  assert.deepEqual(sources.sort(), pictures.toSorted());
});

test('a mark runs nothing and asks nothing of anywhere', () => {
  for (const file of pictures.filter((name) => name.endsWith('.svg')))
    assert.doesNotMatch(read(file), /<script|<foreignObject|<image|<metadata|@import|@font-face|\son\w+=|(href=|url\()\s*["']?(?!#)/i, file);
  for (const file of pictures.filter((name) => name.endsWith('.png'))) assert.doesNotMatch(readFileSync(path.join(folder, file), 'latin1'), /tEXt|iTXt|zTXt|eXIf/, file);
});

test('no other file draws the mark of an agent', () => {
  const code = globSync('{web,desktop,core}/**/*.{ts,tsx,js,mjs}', { cwd: root }).filter((file) => !/node_modules|\/dist\//.test(file));
  assert.ok(existsSync(path.join(root, 'web/parts/logo.tsx')) && code.length > 100);
  // Others may ask the table for a name; its pictures are drawn by the one component.
  const taken = code.filter((file) => !file.startsWith('web/parts/logos/') && /logos\/[\w-]+\.(svg|png)|logos\[[^\]]+\]\??\.(day|night)/.test(readFileSync(path.join(root, file), 'utf8')));
  assert.deepEqual(taken, []);
  const ids = new Set(adapterIds());
  const copies = globSync('{web,desktop,core,docs,tests}/**/*.{svg,png,webp}', { cwd: root })
    .filter((file) => !file.startsWith('web/parts/logos/') && !/node_modules|\/dist\//.test(file) && ids.has(path.basename(file).replace(/\.\w+$/, '')));
  assert.deepEqual(copies, []);
});
