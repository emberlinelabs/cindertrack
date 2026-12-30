import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { FarFault } from '../files.ts';
import { findOn } from '../find.ts';
import { reachOn } from '../reach.ts';
import { shells, there } from './there.ts';

const opened: ReturnType<typeof there>[] = [];
after(() => opened.forEach((one) => one.close()));
function house(shell: string) {
  const its = there(shell);
  opened.push(its);
  its.put('src/a.ts', 'const one = 1;\nconst Two = 2;\n');
  its.put('src/deep/b.ts', 'one: [two]\n');
  its.put('src/c.md', 'one more\n');
  its.put('node_modules/x/index.js', 'one\n');
  its.put('ignored.log', 'one\n');
  its.put('.gitignore', '*.log\nnode_modules\n');
  return { ...its, find: findOn(reachOn(() => its.master, () => 'box'), its.root) };
}
const gitIsThere = (sh: (script: string) => string) => sh('command -v git || true') !== '';

for (const shell of shells) for (const isRepository of [false, true]) {
  test(`${shell}: names and lines are found ${isRepository ? 'in a repository' : 'in a plain folder'}`, async (t) => {
    const { find, sh, root } = house(shell);
    if (isRepository && !gitIsThere(sh)) return t.skip('no Git there');
    if (isRepository) sh('git init -q . && git add src/a.ts && rm ignored.log && echo one >ignored.log');
    const mine = isRepository ? [] : ['ignored.log'];
    assert.deepEqual((await find.names('.')).sort(), ['.gitignore', ...mine, 'src/a.ts', 'src/c.md', 'src/deep/b.ts']);
    assert.deepEqual((await find.names('src/deep')), ['b.ts']);
    const hits = async (...given: Parameters<typeof find.texts>) => (await find.texts(...given)).hits.map(({ path, line, text }) => `${path}:${line}:${text}`).sort();
    assert.deepEqual(await hits('one', { most: 100 }), [...mine.map((name) => `${name}:1:one`), 'src/a.ts:1:const one = 1;', 'src/c.md:1:one more', 'src/deep/b.ts:1:one: [two]']);
    assert.deepEqual(await hits('^const [a-z]+ =', { most: 100, files: '*.ts' }), ['src/a.ts:1:const one = 1;']);
    assert.deepEqual(await hits('two', { most: 100, files: 'src/*.ts', ignoresCase: true }), ['src/a.ts:2:const Two = 2;']);
    assert.deepEqual(await hits('one', { most: 100, place: 'src/c.md' }), ['c.md:1:one more']);
    assert.deepEqual(await hits('nowhere', { most: 100 }), []);
    assert.deepEqual(await find.texts('one', { most: 1, files: '*.ts' }).then(({ hits, more }) => [hits.length, more]), [1, true]);
    await assert.rejects(find.texts('one(', { most: 5 }), (error: FarFault) => error.why === 'pattern' && /paren|\(|bracket/i.test(error.message));
    await assert.rejects(find.texts('one', { most: 5, place: `${root}/..` }), (error: FarFault) => error.why === 'outside');
  });

  if (isRepository) test(`${shell}: what a hostile repository names as programs is not started to look into it`, async (t) => {
    const { find, sh } = house(shell);
    if (!gitIsThere(sh)) return t.skip('no Git there');
    sh('git init -q . && git add src && for key in core.fsmonitor filter.x.clean filter.x.process filter.x.smudge diff.x.command diff.x.textconv diff.external core.pager; do git config "$key" "touch ran-$key; cat"; done; git config filter.x.required true; echo "* filter=x diff=x" >.gitattributes; echo changed >>src/a.ts; for hook in post-index-change pre-commit; do printf "#!/bin/sh\\ntouch ran-hook\\n" >.git/hooks/$hook; chmod +x .git/hooks/$hook; done');
    await find.names('.');
    await find.texts('one', { most: 5 });
    assert.equal(sh('ls -A | grep ran- || true'), '');
  });
}
