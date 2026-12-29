import { expect, test } from 'vitest';
import { fileAddress, fileIn, filesNamed, folderOf, languageOf, leadsTo, onePlace, pathsInProse, within } from '../links.ts';
import { writer } from './rows.ts';

test.each([
  ['src/a.ts', { path: 'src/a.ts' }],
  ['src/a.ts:12', { path: 'src/a.ts', line: 12 }],
  ['src/a.ts:12:5', { path: 'src/a.ts', line: 12 }],
  ['src/a.ts:12-20', { path: 'src/a.ts', line: 12 }],
  ['src/a.ts#L7-L9', { path: 'src/a.ts', line: 7 }],
  ['/Users/x/My App/a.md', { path: '/Users/x/My App/a.md' }],
  ['file:///x/a.md', { path: '/x/a.md' }],
  ['app/[id]/page.tsx', { path: 'app/[id]/page.tsx' }],
  ['../a/b.css', { path: '../a/b.css' }],
  ['ảnh/bìa một/hình.png', { path: 'ảnh/bìa một/hình.png' }],
  ['图片/封面.png', { path: '图片/封面.png' }],
  ['~/Desktop/Screenshot 2026-12-29 at 7.49.12\u202fAM.png', { path: '~/Desktop/Screenshot 2026-12-29 at 7.49.12\u202fAM.png' }],
])('%s is a file', (text, place) => expect(fileIn(text)).toEqual(place));

test.each(['a.ts', 'Math.max', 'and/or', 'npm run test', 'github.com/a/b.html', 'https://a.dev/b.html', '1.5', '', 'src/', 'a => b/c.d()', 'open out/one.png two.png', 'cp a/b.png c.png'])('%s is none', (text) =>
  expect(fileIn(text)).toBeNull());

test('a bare name of a file this chat has touched is that file', () => {
  const it = writer();
  it.does({ kind: 'read', path: '/p/src/ring.ts' });
  it.does({ kind: 'change', files: [{ path: '/p/Makefile', how: 'edit' }] });
  const named = filesNamed(it.rows);
  expect(fileIn('ring.ts:4', named)).toEqual({ path: '/p/src/ring.ts', line: 4 });
  expect(fileIn('src/ring.ts', named)).toEqual({ path: '/p/src/ring.ts' });
  expect(fileIn('other/ring.ts', named)).toEqual({ path: 'other/ring.ts' });
  expect(fileIn('Makefile', named)).toEqual({ path: '/p/Makefile' });
});

test('in prose a path needs a folder and an ending', () => {
  const found = (text: string) => [...text.matchAll(pathsInProse)].map(([one]) => one);
  expect(found('See src/a.ts:12, ./b/c.css and docs/x.md.')).toEqual(['src/a.ts:12', './b/c.css', 'docs/x.md']);
  expect(found('Xem ảnh/bìa.png và ~/Ảnh/một.png nhé')).toEqual(['ảnh/bìa.png', '~/Ảnh/một.png']);
  // No space parts the words of these languages from the path.
  expect(found('请看src/a.ts文件，src/b.ts를')).toEqual(['src/a.ts', 'src/b.ts']);
  expect(found('and/or, 24/12, https://a.dev/x/y.html, v1.2/3')).toEqual([]);
});

test('two ways to write the place of one file are told to be one', () => {
  const same = (...paths: string[]) => new Set(paths.map((path) => onePlace(path, '/Users/x/work/site'))).size === 1;
  expect(same('out/one.png', './out/one.png', 'out/../out/one.png', '~/work/site/out/one.png', '/Users/x/work/site/out/one.png')).toBe(true);
  expect(same('../two.png', '~/work/two.png')).toBe(true);
  expect(same('out/one.png', 'one.png')).toBe(false);
  expect(onePlace('a/b.png', undefined)).toBe(onePlace('./a/b.png', undefined));
});

test('a path is said from the project on', () => {
  expect(within('/p/src/a.ts', '/p')).toBe('src/a.ts');
  expect(within('/px/a.ts', '/p')).toBe('/px/a.ts');
  expect([folderOf('/p/src/home/a.ts', '/p'), folderOf('/p/a.ts', '/p'), folderOf('/etc/hosts', '/p')]).toEqual(['src/home', '', '/etc']);
});

test('only addresses of the web and of mail lead somewhere, and their true host is said', () => {
  expect(leadsTo('https://www.a.dev/x')).toEqual({ href: 'https://www.a.dev/x', host: 'a.dev' });
  expect(leadsTo('https://аpple.com')!.host).toMatch(/^xn--/);
  expect(leadsTo('https://github.com@evil.example/x')!.host).toBe('evil.example');
  expect(['javascript:alert(1)', 'data:text/html,x', '//a.dev', 'src/a.ts'].map(leadsTo)).toEqual([null, null, null, null]);
});

test('a file is read in the language of its name', () => {
  expect(['/a/B.TSX', 'x.h', 'Dockerfile', 'a.txt', 'src/a.rs'].map(languageOf)).toEqual(['tsx', 'c', 'docker', '', 'rs']);
});

test('a file of a chat comes from the chat, whichever row names it; every other from its project', () => {
  const place = { chatId: 'c', projectId: 'p' };
  expect(fileAddress(place, '/home/x/data/files/abcdefghijk1/k3j4h5g6f7d8.png')).toBe('/api/chats/abcdefghijk1/files/k3j4h5g6f7d8.png');
  expect(fileAddress(place, 'C:\\data\\files\\abcdefghijk1\\k3j4h5g6f7d8')).toBe('/api/chats/abcdefghijk1/files/k3j4h5g6f7d8');
  expect(fileAddress(place, 'docs/files/a.png')).toBe('/api/projects/p/files/bytes?chat=c&path=docs%2Ffiles%2Fa.png');
});

test('a file of a chat on another computer is asked for with that computer in front', () => {
  const place = { chatId: 'mmmmmmmmmmmm~c', projectId: 'mmmmmmmmmmmm~p' };
  expect(decodeURIComponent(fileAddress(place, '/home/x/data/files/abcdefghijk1/k3j4h5g6f7d8.png'))).toBe('/api/chats/mmmmmmmmmmmm~abcdefghijk1/files/k3j4h5g6f7d8.png');
});
