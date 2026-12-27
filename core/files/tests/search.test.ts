import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import type { TextHit } from '../../../protocol/files.ts';
import { findText } from '../search.ts';
import { openProject } from './help.ts';

const which = (name: string) => spawnSync('which', [name], { encoding: 'utf8' }).stdout.trim();
const programs = { rg: which('rg'), git: which('git') };

/** Only these programs can be found. */
function only(t: TestContext, ...names: (keyof typeof programs)[]) {
  const before = process.env.PATH;
  const { top } = openProject(t);
  for (const name of names) symlinkSync(programs[name], path.join(top, name));
  process.env.PATH = top;
  t.after(() => void (process.env.PATH = before));
}

async function search(room: string, asked: string, signal = new AbortController().signal) {
  const hits: TextHit[] = [];
  for await (const line of findText(room, asked, signal)) {
    if ('over' in line) return { hits, ...line };
    hits.push(line);
  }
  throw new Error('it never said that it was over');
}
const found = ({ path: name, line, text, marks }: TextHit) => [name, line, marks.map(([from, to]) => text.slice(from, to))];

for (const by of ['rg', 'git'] as const) {
  const skip = programs[by] ? false : `${by} is not installed`;

  test(`${by}: plain text, a capital counts only when typed, Vietnamese in both ways of storing`, { skip }, async (t) => {
    const { folder, git } = openProject(t, {
      '.gitignore': 'out\n', 'out/x.ts': 'needle', 'new.ts': 'one\ntwo Needle needle\n', '.hidden/a': 'NEEDLE', 'picture.bin': Buffer.from('needle\0').toString('latin1'),
      'signs.ts': '-e a.*b (x)\naxxb\n', 'nfc.md': 'chữ dễ đọc'.normalize('NFC'), 'nfd.md': 'chữ DỄ đọc'.normalize('NFD'), 'od"d\nname': 'here-it-is',
    });
    git('init', '-q');
    only(t, ...new Set([by, 'git'] as const));
    const any = await search(folder, 'needle');
    assert.deepEqual([any.over, any.by], ['all', by]);
    assert.deepEqual(any.hits.map(found).sort(), [['.hidden/a', 1, ['NEEDLE']], ['new.ts', 2, ['Needle', 'needle']]]);
    assert.deepEqual((await search(folder, 'Needle')).hits.map(found), [['new.ts', 2, ['Needle']]]);
    assert.deepEqual((await search(folder, 'a.*b')).hits.map(found), [['signs.ts', 1, ['a.*b']]]);
    assert.deepEqual((await search(folder, '-e a')).hits.map(found), [['signs.ts', 1, ['-e a']]]);
    assert.deepEqual((await search(folder, 'dễ đọc')).hits.map((hit) => hit.path).sort(), ['nfc.md', 'nfd.md']);
    assert.deepEqual((await search(folder, 'here-it')).hits.map(found), [['od"d\nname', 1, ['here-it']]]);
    assert.deepEqual((await search(folder, 'nowhere at all')).hits, []);
  });

  test(`${by}: at most 200 hits, a long line is cut around the hit, and without Git well-known folders are passed by`, { skip }, async (t) => {
    const { folder } = openProject(t, { 'many.txt': 'word\n'.repeat(500), 'long.txt': `${'x'.repeat(5000)}🙂far${'y'.repeat(5000)}`, 'node_modules/a': 'far', 'sub/node_modules/a': 'far' });
    only(t, by);
    const many = await search(folder, 'word');
    assert.deepEqual([many.hits.length, many.over], [200, 'many']);
    const { hits } = await search(folder, 'far');
    assert.deepEqual(hits.map(found), [['long.txt', 1, ['far']]]);
    assert.ok(hits[0]!.text.length <= 200);
    assert.ok(hits[0]!.text.isWellFormed());
  });

  test(`${by}: nobody waits any more, and it stops`, { skip }, async (t) => {
    const { folder } = openProject(t, { a: 'word' });
    only(t, by);
    const gone = new AbortController();
    gone.abort();
    assert.equal((await search(folder, 'word', gone.signal)).over, 'stopped');
  });
}

test('with neither program it finds nothing and says so', async (t) => {
  const { folder } = openProject(t, { a: 'word' });
  only(t);
  const { hits, over, by } = await search(folder, 'word');
  assert.deepEqual([hits, over, by], [[], 'no-program', null]);
});

test('it is stopped after its time, and what was found by then stays', { skip: process.platform === 'win32' }, async (t) => {
  const { folder, top, put } = openProject(t);
  // Says one hit and then nothing for ever.
  put('slow/rg', `#!/bin/sh\necho '{"type":"match","data":{"path":{"text":"a"},"lines":{"text":"word"},"line_number":1,"submatches":[{"start":0,"end":4}]}}'\nexec /bin/sleep 600\n`);
  execFileSync('chmod', ['+x', path.join(top, 'slow/rg')]);
  mkdirSync(path.join(top, 'none'));
  const before = process.env.PATH;
  process.env.PATH = path.join(top, 'slow');
  t.after(() => void (process.env.PATH = before));
  const lines = [];
  for await (const line of findText(folder, 'word', new AbortController().signal, 3000)) lines.push(line);
  assert.deepEqual([lines.length, lines.at(-1)], [2, { over: 'time', by: 'rg' }]);
});
