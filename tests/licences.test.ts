import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'vite';
import { fontsThatForbid, isAgreed, strangersIn, whatWentIn } from '../licences.mjs';
import { withoutItsFont } from '../vite.config.ts';

test('only the licences that were agreed to pass; of a choice one is enough, of several all have to', () => {
  const pass = (licence: string) => isAgreed({ licence });
  for (const licence of ['MIT', 'ISC', 'MPL-2.0', '(MIT OR GPL-3.0)', 'MIT AND ISC']) assert.ok(pass(licence), licence);
  for (const licence of ['GPL-3.0', 'AGPL-3.0-only', 'MIT AND GPL-3.0', 'none named', 'SEE LICENSE IN README.md', 'mit']) assert.ok(!pass(licence), licence);
});

test('a build says which packages went into it, those of its workers and those within others too', () => {
  const { ofWorkers, ofAll } = whatWentIn();
  let written = '';
  ofWorkers.generateBundle(null, { a: { moduleIds: ['/x/node_modules/shiki/dist/index.mjs'] } });
  ofAll.generateBundle.call({ emitFile: ({ source }: { source: string }) => (written = source) }, null, {
    b: { moduleIds: ['\0/x/node_modules/@a/b/index.js?commonjs', '/x/web/app.tsx', '/x/node_modules/c/node_modules/@d/e/f.js'] }, c: {},
  });
  assert.deepEqual(JSON.parse(written), ['node_modules/@a/b', 'node_modules/c/node_modules/@d/e', 'node_modules/shiki']);
});

test('code of a package we may not hand on is found in the files, bundled and made small, whatever a list says', async (t) => {
  const sdk = 'node_modules/@anthropic-ai/claude-agent-sdk';
  const folder = fs.mkdtempSync(path.join(tmpdir(), 'cindertrack-licences-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const root = path.join(import.meta.dirname, '..');
  fs.writeFileSync(path.join(folder, 'ours.ts'), `export { query } from ${JSON.stringify(path.join(root, sdk, 'core.mjs'))};`);
  await build({ configFile: false, root: folder, logLevel: 'silent', ssr: { noExternal: true, external: ['zod', '@modelcontextprotocol/sdk'] }, build: { ssr: true, minify: true, outDir: 'out', rolldownOptions: { input: path.join(folder, 'ours.ts') } } });
  const files = fs.globSync('out/**/*.{js,mjs}', { cwd: folder }).map((file) => path.join(folder, file));
  const copy = path.join(folder, 'renamed.bin');
  fs.copyFileSync(path.join(root, sdk, 'testing.mjs'), copy);
  const clean = path.join(folder, 'clean.js');
  fs.writeFileSync(clean, "export const says = 'a sentence that only we have written here';");
  const found = strangersIn([...files, copy, clean], () => new Set<string>(), [sdk, 'node_modules/zod']);
  assert.ok(found.some(({ file }) => files.includes(file)), 'in the bundle');
  assert.ok(found.some(({ file, proof }) => file === copy && proof[0] === 'the same file'));
  assert.equal(found.some(({ file }) => file === clean), false);
});

test('a font that forbids commercial use in its own words is found, in each way fonts are packed; those of ours pass', (t) => {
  const root = path.join(import.meta.dirname, '..');
  const folder = fs.mkdtempSync(path.join(tmpdir(), 'cindertrack-fonts-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const put = (name: string, bytes: Buffer) => (fs.writeFileSync(path.join(folder, name), bytes), path.join(folder, name));
  const twoBytes = Buffer.from('For personal use only', 'utf16le').swap16();
  const wrong = [
    path.join(root, 'node_modules/temml/dist/Temml.woff2'), put('a.ttf', Buffer.concat([Buffer.from('\0\x01\0\0', 'latin1'), twoBytes])),
    // One that cannot be read cannot be passed either.
    put('b.woff', Buffer.from('wOFF and more')), put('c.woff2', Buffer.from('wOF2')),
  ];
  const ours = fs.globSync('web/styles/fonts/*.woff2', { cwd: root }).map((file) => path.join(root, file));
  assert.ok(ours.length > 0);
  const found = fontsThatForbid([...ours, ...wrong, put('d.css', Buffer.from('not for commercial use'))]);
  assert.deepEqual(found.map(({ file }: { file: string }) => file), wrong);
  assert.match(found[0]!.says, /You may not use this font for commercial purposes/);
});

test('the styles of formulas come without that font, and nothing in them names it', () => {
  const css = fs.readFileSync(path.join(import.meta.dirname, '../node_modules/temml/dist/Temml-Local.css'), 'utf8');
  assert.match(css, /@font-face/);
  const plain = withoutItsFont(css);
  assert.doesNotMatch(plain, /@font-face|font-family:\s*["']?Temml/);
  assert.equal(plain.match(/[{}]/g)!.length, css.match(/[{}]/g)!.length - 2);
});
