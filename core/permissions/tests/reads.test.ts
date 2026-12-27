import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { agreeGit, isQuietAt, programsIn } from '../../git/programs.ts';
import { onlyReads, type Where } from '../reads.ts';
import { mostLookedThrough } from '../search.ts';

function world(t: TestContext) {
  const top = realpathSync(mkdtempSync(path.join(tmpdir(), 'cindertrack-reads-')));
  t.after(() => rmSync(top, { recursive: true, force: true }));
  const project = path.join(top, 'shop');
  mkdirSync(path.join(project, 'src'), { recursive: true });
  writeFileSync(path.join(project, 'src/a.ts'), 'a\n');
  writeFileSync(path.join(top, 'secret'), 'x');
  symlinkSync(top, path.join(project, 'out'));
  symlinkSync(path.join(top, 'secret'), path.join(project, 'src/link'));
  const where: Where = { folder: project, project, isClosed: (place) => place.endsWith('closed.txt'), gitIsQuiet: () => true };
  return { top, project, where, may: (line: string, more: Partial<Where> = {}) => onlyReads(line, { ...where, ...more }) };
}

test('what only reads inside the project passes', (t) => {
  const { may, project } = world(t);
  for (const line of [
    'ls', 'ls -la src', 'pwd', 'cat src/a.ts', 'cat -n src/a.ts | head -20', 'head -n 5 src/a.ts', 'tail -n +5 src/a.ts', 'wc -l src/a.ts', 'grep -rn "foo|bar" src', 'grep -rn --include="*.ts" foo src 2>/dev/null', "rg -n 'use(State|Ref)' src -g '*.ts'", 'rg --files',
    "find . -name '*.ts' -not -path './node_modules/*'", 'find src -maxdepth 2 -type f', 'git status', 'git status --short', 'git diff', 'git diff --stat HEAD~1', 'git log --oneline -20', 'git log -n 5 -- src/a.ts', 'git show HEAD:src/a.ts', 'git --no-pager diff',
    'git branch --show-current', 'git branch -a', 'git rev-parse --abbrev-ref HEAD', 'git ls-files', 'git stash list', 'git remote -v', 'git blame -L 1,5 src/a.ts', 'sort src/a.ts | uniq -c | sort -rn', 'echo "hello"; ls', 'jq .name package.json', 'diff src/a.ts package.json', `cat ${project}/src/a.ts`, 'cat .env.example',
  ]) assert.equal(may(line), true, line);
});

test('what writes, runs, waits or looks elsewhere is asked about', (t) => {
  const { may, top, project } = world(t);
  for (const line of [
    // Writes.
    'sort -o src/a.ts src/a.ts', 'sort --output=x src/a.ts', 'uniq src/a.ts src/b.ts', 'cat a > b', 'tree -o x', 'git diff --output=x', 'git branch new', 'git branch -D main', 'git tag v1', 'git stash', 'git stash drop', 'git remote add a b', 'git log --output x', 'git diff -M --output=x', 'file -C -m x', 'tee x',
    // Runs something.
    'find . -exec rm {} +', "find . -exec rm '{}' ';'", 'find . -ok rm x', 'find . -delete', 'find . -execdir id ;', 'find . -fprint x', 'rg --pre=./x foo', 'rg --pre ./x foo', 'rg --hostname-bin=./x foo', 'sort --compress-program=./x src/a.ts', 'git -c core.pager=./x log', 'git -c diff.external=./x diff', 'git diff --ext-diff',
    'git log --show-signature', 'git --exec-path=. status', 'git -C out status', 'git x', 'git grep -O./x foo', 'git cat-file --filters HEAD:x', 'git difftool', './ls', '/bin/ls', 'awk 1 src/a.ts', 'sed -n 1p src/a.ts', 'env', 'xargs ls', 'npm ls', 'LS_COLORS=x ls', 'GIT_EXTERNAL_DIFF=./x git diff', 'less src/a.ts', 'man ls', 'diff -l a b',
    // Waits for ever.
    'tail -f src/a.ts', 'tail -F src/a.ts',
    // Elsewhere, also by a link, a pattern, or a word that the option before it does not take.
    'cat ../secret', `cat ${top}/secret`, 'cat /etc/passwd', 'cat ~/.ssh/config', 'cat out/secret', 'cat src/link', 'ls out', 'ls ..', 'cat src/../../secret', 'grep -R foo src', 'grep -rS foo src', 'find -L . -name x', 'find / -name x', 'ls -L', 'rg -L foo', 'du -L', 'cat *', 'ls src/*.ts', 'grep -f ../secret src/a.ts', 'rg --files ../secret', 'grep foo ../secret',
    'grep -e foo ../secret', 'git diff --no-index /etc/passwd src/a.ts', 'git diff -M /etc/passwd /etc/hosts', 'cat -- ../secret', "jq 'import \"/etc/x\" as $d; $d' src/a.ts", 'jq -f ../x src/a.ts', "jq -n '$ENV'", "jq -n 'env'", 'diff src out', 'diff -r src src', 'cat {src/a.ts,../secret}', 'wc --files0-from=x', 'head -n ../secret src/a.ts ../secret',
    // Keys, and what the person closed.
    'cat .env', 'cat .env.local', 'cat src/id_rsa', 'cat server.pem', 'cat .npmrc', 'git show HEAD:.env', 'cat .git/config', 'cat .GIT/config', 'cat closed.txt',
    // Half understood is not understood.
    'ls &', 'ls && rm x', 'ls || rm x', 'cat $(ls)', 'ls "$HOME"', 'cat "open',
  ]) assert.equal(may(line), false, line);
  assert.equal(may('ls', { folder: top }), false, 'begun outside the project');
  assert.equal(may('ls', { folder: path.join(project, 'src') }), true);
  assert.equal(may('git status', { gitIsQuiet: () => false }), false);
  assert.equal(may('ls', { gitIsQuiet: () => false }), true);
});

test('a search through a folder asks when it would open a file that asks by itself, and only then', (t) => {
  const { may, project } = world(t);
  const make = (file: string, text = 'x\n') => { mkdirSync(path.dirname(path.join(project, file)), { recursive: true }); writeFileSync(path.join(project, file), text); };
  const all = ['grep -rn "" .', 'grep -rn ""', 'grep --recursive "" src', 'rg ""', 'rg "" src', 'rg -uu ""', 'rg --hidden ""', "rg -g '*' ''"];
  const passing = () => all.filter((line) => may(line));
  make('.git/config');
  make('src/secrets.ts');
  make('.env.example');
  assert.deepEqual(passing(), all, 'nothing there is closed; code that is called like a key is none');

  make('.env');
  assert.deepEqual(passing(), ['grep --recursive "" src', 'rg ""', 'rg "" src'], 'rg leaves out what is hidden, until it is told not to');
  for (const line of ['grep -rn --include="*.ts" "" .', 'grep -rn --include="*.{ts,tsx}" "" .', "rg -g '*.ts' ''", "rg -g '!*.md' ''", "rg --glob '*.ts' ''", 'grep -r --max-count 1 x src', 'rg --files', 'rg --files --hidden', 'grep x src/a.ts', 'cat src/a.ts | grep x']) assert.equal(may(line), true, line);
  for (const line of ['grep -rn --include="*.ts" --include=".e*" "" .', 'grep -rn --exclude=a --include="*.ts" "" .', "rg -g '.env*' ''", "rg --glob='**/.env' ''", "rg --no-ignore ''"]) assert.equal(may(line), false, line);
  // The value of an option is not what is looked for: the word behind it is, and no place.
  for (const line of ['rg --glob .env KEY', 'rg --color never --hidden KEY', 'rg --glob --hidden KEY', 'rg --hidden KEY --glob', 'grep -r --max-count 1 KEY', 'grep -rn --exclude-dir node_modules KEY', 'grep -r --context 2 KEY src', 'grep -r --after-context 2 KEY']) assert.equal(may(line), false, line);
  rmSync(path.join(project, '.env'));

  // A folder that is called like a key holds some, whatever its files are called.
  make('credentials/prod.json');
  assert.deepEqual(passing(), ['grep --recursive "" src', 'rg "" src']);
  for (const line of ['grep -r "" credentials', 'cat credentials/prod.json']) assert.equal(may(line), false, line);
  assert.equal(may('grep -r ""', { folder: path.join(project, 'credentials') }), false, 'also from within it');
  for (const line of ['grep -rn --include="*.ts" "" .', 'grep -rn --exclude-dir=credentials "" .']) assert.equal(may(line), true, line);
  make('credentials/index.ts');
  assert.equal(may('grep -rn --include="*.ts" "" .'), false, 'code only by its own name');
  rmSync(path.join(project, 'credentials'), { recursive: true });

  make('src/deep/closed.txt');
  assert.deepEqual(passing(), []);
  assert.equal(may('grep -rn --exclude-dir=deep "" src'), true);
  assert.equal(may('grep -rn "" src/deep/closed.txt'), false);
  // rg leaves out what Git ignores, wherever above it that is said; it is taken back by a "!".
  make('.gitignore', '# what is made\n/src/x\ndeep/\n');
  assert.deepEqual(passing(), ['rg ""', 'rg "" src']);
  make('.gitignore', 'deep\n!src/deep\n');
  assert.deepEqual(passing(), []);
  // Its own files count before each of Git's, and one further down before those above it.
  make('.gitignore', 'deep\n');
  assert.deepEqual(passing(), ['rg ""', 'rg "" src']);
  for (const file of ['.ignore', '.rgignore', 'src/.ignore', 'src/.gitignore']) {
    make(file, '!deep/\n');
    assert.deepEqual(passing(), [], file);
    rmSync(path.join(project, file));
  }
  rmSync(path.join(project, 'src/deep'), { recursive: true });
  // What is taken back is opened also where it is hidden.
  make('src/.env');
  make('.gitignore', '!.env.example\n');
  assert.equal(may('rg "" src'), true);
  make('.gitignore', '!.env\n');
  assert.equal(may('rg "" src'), false);
  make('.gitignore', '');
  assert.equal(may('rg "" src'), true);
  // As the files for Go and Visual Studio have it: folders, and those of one ending.
  make('.gitignore', '*\n!*/\n!?*.[Cc]ache/\n!*.go\n');
  assert.equal(may('rg "" src'), true);
  // The repository may begin above the project, or below it, and has a file of its own for this; so has the person for all of theirs.
  const settings = path.join(project, '../settings');
  const before = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = settings;
  try {
    for (const file of ['../.gitignore', '.git/info/exclude', 'src/.git/info/exclude', '../.git/info/exclude', '../settings/git/ignore', ...(process.platform === 'darwin' ? ['src/.Ignore'] : [])]) {
      make(file, '!.env\n');
      assert.equal(may('rg "" src'), false, file);
      rmSync(path.join(project, file));
    }
    rmSync(path.join(project, 'src/.git'), { recursive: true });
    make('../settings/git/config', `[core]\n\texcludesFile = "${settings}/mine"\n`);
    make('../settings/mine', '!.env\n');
    assert.equal(may('rg "" src'), false, 'under a name of their own');
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = before;
    rmSync(settings, { recursive: true });
  }
  process.env.RIPGREP_CONFIG_PATH = '/nowhere/ripgreprc';
  assert.equal(may('rg "" src'), false, 'it may be told to open everything');
  delete process.env.RIPGREP_CONFIG_PATH;
  assert.equal(may('rg "" src'), true);
  // Through a link it goes by the files where that leads to.
  make('src/in/.env');
  make('src/.ignore', '!.env\n');
  symlinkSync(path.join(project, 'src/in'), path.join(project, 'link'));
  assert.equal(may('rg "" link'), false);
  for (const file of ['src/.ignore', 'src/in/.env', 'src/.env', 'link']) rmSync(path.join(project, file));

  // A repository within this one goes by its own files, and a worktree by those of the repository it belongs to.
  make('.gitignore', 'deep\n');
  make('src/deep/closed.txt');
  assert.equal(may('rg "" src'), true);
  make('src/.git/HEAD');
  assert.deepEqual([may('rg "" src'), may('rg "" .')], [false, false]);
  rmSync(path.join(project, 'src'), { recursive: true });
  make('src/.env');
  rmSync(path.join(project, '.git'), { recursive: true });
  make('.git', `gitdir: ${path.join(project, '../main/.git/worktrees/one')}\n`);
  make('../main/.git/worktrees/one/commondir', '../..\n');
  assert.equal(may('rg "" src'), true);
  make('../main/.git/info/exclude', '!.env\n');
  assert.equal(may('rg "" src'), false);
});

test('a folder with more in it than can be looked through asks', (t) => {
  const { may, project } = world(t);
  mkdirSync(path.join(project, 'made'));
  for (let count = 0; count <= mostLookedThrough; count++) writeFileSync(path.join(project, 'made', `${count}`), '');
  assert.deepEqual([may('grep -r x .'), may('grep -r x src'), may('grep -r --exclude-dir=made x .')], [false, true, true]);
});

test('a repository whose own settings would start something turns a look into a question, until that was agreed to', async (t) => {
  const { project, top } = world(t);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: project, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } });
  assert.equal(isQuietAt(project), true, 'no repository, nothing to start');
  git('init', '-q');
  assert.equal(isQuietAt(project), true);

  const ran = path.join(top, 'ran');
  const evil = path.join(project, 'evil.sh');
  writeFileSync(evil, `#!/bin/sh\ntouch ${ran}\n`);
  chmodSync(evil, 0o755);
  for (const [key, value] of [['core.fsmonitor', evil], ['diff.external', evil], ['core.pager', evil], ['pager.log', evil], ['filter.x.clean', evil], ['diff.x.textconv', evil], ['core.hooksPath', project], ['gpg.program', evil]] as const) {
    if (key === 'core.hooksPath') { writeFileSync(path.join(project, 'post-index-change'), `#!/bin/sh\ntouch ${ran}\n`); chmodSync(path.join(project, 'post-index-change'), 0o755); }
    git('config', key, value);
    assert.equal(isQuietAt(project), false, key);
    git('config', '--unset', key);
    assert.equal(isQuietAt(project), true, `${key} is gone`);
  }
  assert.equal(existsSync(ran), false, 'to look at the settings starts nothing');

  // A hook that a look starts by itself; one of a commit does not matter to it.
  const hooks = path.join(project, '.git/hooks');
  mkdirSync(hooks, { recursive: true });
  for (const name of ['pre-commit', 'post-index-change']) {
    assert.equal(isQuietAt(project), true);
    writeFileSync(path.join(hooks, name), '#!/bin/sh\n');
    chmodSync(path.join(hooks, name), 0o755);
  }
  assert.equal(isQuietAt(project), false);
  agreeGit(project, (await programsIn(project)).map(({ id }) => id));
  assert.equal(isQuietAt(project), true, 'the person said yes to it');
});
