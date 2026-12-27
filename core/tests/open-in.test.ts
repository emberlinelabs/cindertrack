import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { openInOn, ownWords } from '../open-in.ts';

function world(t: TestContext, system: NodeJS.Platform) {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), 'cindertrack-open-')));
  t.after(() => rmSync(home, { recursive: true }));
  const put = (name: string, mode = 0o644) => {
    const file = path.join(home, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, '');
    chmodSync(file, mode);
    return file;
  };
  const started: string[][] = [];
  const programs = openInOn({ system, home, environment: { PATH: path.join(home, 'bin') }, apps: [path.join(home, 'Applications')], start: async (program, args) => void started.push([program.replace(`${home}/`, ''), ...args]) });
  return { put, programs, started, home };
}

test('only programs that are there are offered, and each gets the file and the line in its own way', async (t) => {
  const { put, programs, started } = world(t, 'darwin');
  put('Applications/Zed.app/Contents/MacOS/cli', 0o755);
  put('Applications/PyCharm.app/Contents/MacOS/pycharm', 0o755);
  put('Applications/Cursor.app/Contents/Resources/app/bin/cursor');
  put('bin/code', 0o755);
  assert.deepEqual(programs.list().programs.map(({ id }) => id), ['vscode', 'zed', 'pycharm', 'system']);
  const file = put('a b; rm -rf $HOME.ts');
  for (const id of ['vscode', 'zed', 'pycharm']) await programs.open(id, file, 7);
  await programs.open(`bin/code --wait "{file}" '--at=line {line}'`, file, 7);
  assert.deepEqual(started, [
    ['bin/code', '-g', `${file}:7`], ['Applications/Zed.app/Contents/MacOS/cli', `${file}:7`], ['Applications/PyCharm.app/Contents/MacOS/pycharm', '--line', '7', file],
    ['bin/code', '--wait', file, '--at=line 7'],
  ]);
  await assert.rejects(programs.open('cursor', file), /Cursor is not on this computer any more/);
});

test('a folder opens as a whole, without a line', async (t) => {
  const { put, programs, started, home } = world(t, 'darwin');
  put('bin/code', 0o755);
  put('Applications/PyCharm.app/Contents/MacOS/pycharm', 0o755);
  for (const id of ['vscode', 'pycharm', 'system']) await programs.open(id, home);
  assert.deepEqual(started, [['bin/code', home], ['Applications/PyCharm.app/Contents/MacOS/pycharm', home], ['open', home]]);
});

test('the system never starts what a link leads to: a program or a script is only shown where it lies', async (t) => {
  for (const [system, plain, shown] of [['darwin', ['open'], ['open', '-R']], ['linux', ['xdg-open'], ['xdg-open']]] as const) {
    const { put, programs, started, home } = world(t, system);
    const files = [put('a.png'), put('run.command'), put('tool', 0o755)] as const;
    for (const file of files) await programs.open('system', file);
    const where = (file: string) => (system === 'darwin' ? file : home);
    assert.deepEqual(started, [[...plain, files[0]], [...shown, where(files[1])], [...shown, where(files[2])]]);
  }
});

test('a command of one\'s own has a program first', () => {
  assert.throws(() => ownWords('{file}', '/x', 1), /begins with a program/);
  assert.deepEqual(ownWords('vim {file} +{line}', '/a "b"', 3), ['vim', '/a "b"', '+3']);
});

test('a file is shown where it lies, and never opened with it', async (t) => {
  for (const [system, words] of [['darwin', (file: string) => ['open', '-R', file]], ['linux', (file: string) => ['xdg-open', path.dirname(file)]]] as const) {
    const { put, programs, started } = world(t, system);
    const file = put('folder/notes.txt');
    await programs.show(file);
    assert.deepEqual(started, [words(file)]);
  }
});
