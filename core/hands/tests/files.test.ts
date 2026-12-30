import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { FarFault, filesOn } from '../files.ts';
import { reachOn } from '../reach.ts';
import { shells, there } from './there.ts';

const opened: ReturnType<typeof there>[] = [];
after(() => opened.forEach((one) => one.close()));
function house(shell: string) {
  const its = there(shell);
  opened.push(its);
  return { ...its, files: filesOn(reachOn(() => its.master, () => 'box'), its.root) };
}
const bytes = (text: string) => Buffer.from(text);
const whyOf = async (work: Promise<unknown>): Promise<string> => work.then(() => 'nothing', (error) => (error instanceof FarFault ? error.why : `${error}`));

for (const shell of shells) {
  test(`${shell}: names and texts go there and come back as they are`, async () => {
    const { files, put, text } = house(shell);
    const odd = ["it's \"odd\" $(touch x) `y` \\n *.txt", 'line\nend', '-rf', 'crêpe 🌧️', ' space '];
    for (const name of odd) {
      put(name, `${name}\n\n`);
      const file = await files.read(name);
      assert.equal(String(file.bytes), `${name}\n\n`);
      await files.write(name, Buffer.from(`${file.bytes}\\0 \\c "'$HOME\n\n\n`), file);
      assert.equal(text(name), `${name}\n\n\\0 \\c "'$HOME\n\n\n`);
    }
  });

  test(`${shell}: a change keeps the mode, leaves nothing beside it, and is refused once somebody else was there`, async () => {
    const { files, put, text, sh, names } = house(shell);
    put('run.sh', 'one\n');
    sh('chmod 750 run.sh');
    const file = await files.read('run.sh');
    await files.write('run.sh', bytes('two\n'), file);
    assert.match(sh('ls -l run.sh'), /^-rwxr-x---/);
    assert.equal(await whyOf(files.write('run.sh', bytes('three\n'), file)), 'changed');
    assert.equal(text('run.sh'), 'two\n');
    assert.deepEqual(names(), ['run.sh']);
  });

  test(`${shell}: a new file never takes the place of one that is there, and gets the folders on its way`, async () => {
    const { files, put, text, names } = house(shell);
    await files.write('a/b/new.txt', bytes('new'), null);
    assert.equal(text('a/b/new.txt'), 'new');
    put('there.txt', 'theirs');
    assert.equal(await whyOf(files.write('there.txt', bytes('mine'), null)), 'exists');
    assert.equal(text('there.txt'), 'theirs');
    assert.equal(await whyOf(files.write('none/../../out.txt', bytes('x'), null)), 'outside');
    assert.deepEqual(names('a/b'), ['new.txt']);
  });

  test(`${shell}: what leads out of the project is named and not touched, until just this place was agreed to`, async () => {
    const { files, put, sh, text, root } = house(shell);
    sh('mkdir -p in out && ln -s ../out/secret in/link && ln -s ../out in/way && ln -s link in/round');
    put('out/secret', 'secret');
    const inside = filesOn(reachOn(() => opened.at(-1)!.master, () => 'box'), `${root}/in`);
    for (const name of ['link', 'round', 'way/secret', '../out/secret', `${root}/out/secret`]) {
      const error = await inside.read(name).catch((thrown) => thrown);
      assert.deepEqual([error.why, error.real], ['outside', `${root}/out/secret`], name);
      assert.equal(String((await inside.read(name, `${root}/out/secret`)).bytes), 'secret');
      assert.equal(await whyOf(inside.read(name, `${root}/out`)), 'outside');
    }
    const file = await files.read('out/secret');
    assert.equal(await whyOf(inside.write('link', bytes('mine'), file)), 'outside');
    assert.equal(await whyOf(inside.write('way/new', bytes('mine'), null)), 'outside');
    assert.equal(text('out/secret'), 'secret');
    // The link stays one, and what it leads to is changed.
    await inside.write('link', bytes('agreed'), file, `${root}/out/secret`);
    assert.equal(text('out/secret'), 'agreed');
    assert.match(sh('ls -l in/link'), /-> \.\.\/out\/secret/);
  });

  test(`${shell}: what cannot be read or written says why`, async () => {
    const { files, put, sh } = house(shell);
    sh('mkdir folder && ln -s ring ring && ln a b 2>/dev/null; mkfifo pipe');
    put('one', 'x');
    sh('ln one two');
    assert.equal(await whyOf(files.read('none')), 'missing');
    assert.equal(await whyOf(files.read('none/none')), 'missing');
    assert.equal(await whyOf(files.read('folder')), 'folder');
    assert.equal(await whyOf(files.read('ring')), 'missing');
    assert.equal(await whyOf(files.read('pipe')), 'no-file');
    assert.equal(await whyOf(files.write('two', bytes('y'), await files.read('two'))), 'linked');
  });

  test(`${shell}: a folder says what lies in it, and which links open something of the project`, async () => {
    const { files, put, sh, root } = house(shell);
    put('src/a b.ts', '');
    put('src/.hidden', '');
    put('src/deep/.git/HEAD', '');
    sh('cd src && ln -s "a b.ts" near && ln -s deep folder && ln -s / away && ln -s none broken && mkfifo pipe && touch "line\nend"');
    const { real, entries } = await files.list('src');
    assert.equal(real, `${root}/src`);
    const told = Object.fromEntries(entries.map(({ name, kind, repository, link }) => [name, [kind, repository, link && [link.to, link.opens]].flat()]));
    assert.deepEqual(told, {
      'a b.ts': ['file', false, null], '.hidden': ['file', false, null], deep: ['folder', true, null], pipe: ['other', false, null], 'line\nend': ['file', false, null],
      near: ['file', false, 'a b.ts', true], folder: ['folder', true, 'deep', true], away: ['other', false, '/', false], broken: ['other', false, 'none', false],
    });
    assert.deepEqual((await files.list('src/folder')).entries.map(({ name }) => name), ['.git']);
    assert.equal(await whyOf(files.list('src/a b.ts')), 'no-folder');
    assert.equal(await whyOf(files.list('src/away')), 'outside');
    assert.ok((await filesOn(reachOn(() => opened.at(-1)!.master, () => 'box'), '/').list('/')).entries.some(({ name, kind }) => name === 'tmp' || kind === 'folder'));
  });

  test(`${shell}: bytes that are no letters of ours stay as they are`, async () => {
    const { files, sh } = house(shell);
    sh('printf "caf\\351\\r\\nzwei\\r\\n" >old.txt');
    const file = await files.read('old.txt');
    await files.write('old.txt', Buffer.from(file.bytes.toString('latin1').replace('zwei', 'drei'), 'latin1'), file);
    assert.equal(sh('od -An -c old.txt').replace(/\s+/g, ' ').trim(), 'c a f 351 \\r \\n d r e i \\r \\n');
  });
}

test('a text of some megabytes comes and goes whole', async () => {
  const { files, put, text } = house(shells[0]!);
  const much = 'a line of a long file, number 1\n'.repeat(60_000);
  put('much', much);
  const file = await files.read('much');
  assert.equal(file.size, much.length);
  await files.write('much', bytes(`${file.bytes}end`), file);
  assert.equal(text('much'), `${much}end`);
});

test('a line that breaks before all has come leaves everything as it was', async () => {
  const { files, put, text, names, cut } = house(shells[0]!);
  put('file', 'before');
  const file = await files.read('file');
  const writing = files.write('file', bytes('x'.repeat(5_000_000)), file);
  cut();
  await assert.rejects(writing);
  assert.equal(text('file'), 'before');
  assert.deepEqual(names(), ['file']);
});
