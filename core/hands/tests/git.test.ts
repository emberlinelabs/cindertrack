import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { FarFault } from '../files.ts';
import { gitOn } from '../git.ts';
import { reachOn } from '../reach.ts';
import { shells, there } from './there.ts';

const opened: ReturnType<typeof there>[] = [];
after(() => opened.forEach((one) => one.close()));
const me = 'git -c user.name=R -c user.email=r@quay.example';
function house(shell: string) {
  const its = there(shell);
  opened.push(its);
  return { ...its, on: (folder = '.') => gitOn(reachOn(() => its.master, () => 'box'), its.at(folder)), hasGit: its.sh('command -v git || true') !== '' };
}

for (const shell of shells) {
  test(`${shell}: what is different from the last commit, file by file`, async (t) => {
    const { on, put, sh, root, hasGit } = house(shell);
    if (!hasGit) return t.skip('no Git there');
    assert.equal(await on().changes(), null);
    put('edit.ts', 'one\ntwo\nthree\n');
    put('old name.ts', 'a\nb\nc\nd\ne\nf\ng\nh\n');
    put('gone.ts', 'x\n');
    sh(`git init -q -b main . && git add -A && ${me} commit -qm first`);
    assert.deepEqual((await on().changes())!.files, []);
    put('edit.ts', 'one\n2\nthree\nfour\n');
    put('sub/new "quoted" ü.ts', 'n\nm');
    put('sub/line\nend', 'z\n');
    sh('printf "a\\0b" >sub/bytes && rm gone.ts && git mv "old name.ts" "new name.ts" && chmod +x edit.ts && ln -s edit.ts link && mkdir other && cd other && git init -q');
    const changes = (await on().changes())!;
    assert.deepEqual({ ...changes, head: /^[0-9a-f]{40}$/.test(changes.head!), files: null, base: null }, { top: root, within: '', head: true, branch: 'main', busy: null, base: null, files: null, total: 8, lines: null, rest: [] });
    assert.deepEqual(changes.files.map(({ path, how, from, added, removed, binary, runs, type, staged }) => [path, how, from, added, removed, binary, runs, type, staged]), [
      ['edit.ts', 'edit', null, 2, 1, false, true, 'file', false],
      ['gone.ts', 'delete', null, 0, 1, false, null, 'file', false],
      ['link', 'new', null, null, null, false, null, 'file', false],
      ['new name.ts', 'move', 'old name.ts', 0, 0, false, null, 'file', true],
      ['other/', 'new', null, null, null, false, null, 'repository', false],
      ['sub/bytes', 'new', null, null, null, true, null, 'file', false],
      ['sub/line\nend', 'new', null, 1, 0, false, null, 'file', false],
      ['sub/new "quoted" ü.ts', 'new', null, 2, 0, false, null, 'file', false],
    ]);
    const marks = () => on().changes().then((its) => its!.files.find(({ path }) => path === 'edit.ts')!.mark);
    const mark = await marks();
    assert.equal(await marks(), mark);
    put('edit.ts', 'another length\n');
    assert.notEqual(await marks(), mark);

    const [edit] = await on().diff('edit.ts');
    assert.deepEqual(edit!.hunks.map(({ lines }) => lines), [['-one', '-two', '-three', '+another length']]);
    const [fresh] = await on().diff('sub/new "quoted" ü.ts');
    assert.deepEqual([fresh!.how, fresh!.path, fresh!.hunks[0]!.lines], ['new', 'sub/new "quoted" ü.ts', ['+n', '+m', '\\']]);
    const [link] = await on().diff('link');
    assert.deepEqual([link!.modes.new, link!.hunks[0]!.lines], ['120000', ['+edit.ts', '\\']], 'where it leads, not what lies there');
    const [moved] = await on().diff('new name.ts', 'old name.ts');
    assert.deepEqual([moved!.how, moved!.from], ['move', 'old name.ts']);
    assert.equal(String(await on().before('gone.ts')), 'x\n');
    await assert.rejects(on().before('none'), (error: FarFault) => error.why === 'missing');
    // A project may be a part of its repository.
    assert.deepEqual((await on('sub').changes())!.files.map(({ path }) => path), ['sub/bytes', 'sub/line\nend', 'sub/new "quoted" ü.ts']);
    assert.equal((await on('sub').changes())!.within, 'sub/');
  });

  test(`${shell}: before the first commit all is new, and to look starts nothing that the repository names`, async (t) => {
    const { on, put, sh, hasGit } = house(shell);
    if (!hasGit) return t.skip('no Git there');
    put('a.ts', 'a\n');
    put('b.ts', 'b\n');
    sh('git init -q . && git add a.ts && for key in core.fsmonitor filter.x.clean filter.x.process filter.x.smudge diff.x.command diff.x.textconv diff.external core.pager; do git config "$key" "touch ran-$key; cat"; done; git config filter.x.required true; echo "* filter=x diff=x" >.git/info/attributes; echo changed >>a.ts; for hook in post-index-change pre-commit; do printf "#!/bin/sh\\ntouch ran-hook\\n" >.git/hooks/$hook; chmod +x .git/hooks/$hook; done');
    const { files, head } = (await on().changes())!;
    assert.deepEqual([head, files.map(({ path, how, added }) => [path, how, added])], [null, [['a.ts', 'new', 2], ['b.ts', 'new', 1]]]);
    assert.deepEqual((await on().diff('a.ts'))[0]!.hunks[0]!.lines, ['+a', '+changed']);
    assert.deepEqual((await on().diff('b.ts'))[0]!.hunks[0]!.lines, ['+b']);
    assert.equal(sh('ls -A | grep ran- || true'), '');
  });

  test(`${shell}: a repository whose files lie outside the project shows none of them`, async (t) => {
    const { on, put, sh, root, hasGit } = house(shell);
    if (!hasGit) return t.skip('no Git there');
    put('private/secret', 'secret\n');
    put('project/a', 'a\n');
    sh(`cd project && git init -q . && git config core.worktree "${root}/private"`);
    assert.equal(await on('project').changes(), null);
  });
}
