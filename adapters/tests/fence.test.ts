import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { Fence } from '../../protocol/commands.ts';
import { behind, fenceHere, inFence, withFence } from '../fence.ts';

const kind = fenceHere();
const skip = kind === null && 'no fence can be made here';

/** `in` is the project with a repository, `out` lies beside it, `hid` has a key and a folder of ours that is shown. */
function world(t: TestContext, name = 'a "quoted" é place') {
  const top = path.join(realpathSync(mkdtempSync(path.join(kind === 'linux' ? homedir() : tmpdir(), 'ct-fence-'))), name);
  t.after(() => rmSync(path.dirname(top), { recursive: true, force: true }));
  const at = (...parts: string[]) => path.join(top, ...parts);
  for (const folder of ['in/.git/hooks', 'in/.git/objects', 'out', 'hid/tree', 'hid/shown', 'cache/tmp']) mkdirSync(at(folder), { recursive: true });
  writeFileSync(at('in/.git/config'), 'as it was');
  writeFileSync(at('hid/key'), 'secret');
  writeFileSync(at('hid/shown/words'), 'for the agent');
  const fence: Fence = {
    write: [at('in'), at('hid/tree'), at('cache')], closed: [at('in/.git/config'), at('in/.git/hooks'), at('in/.git/info'), at('in/.agent/settings.json')], hidden: [at('hid')], shown: [at('hid/shown')], cache: at('cache'),
  };
  const run = (script: string, more: Partial<Fence> = {}) => {
    const { program, words } = behind({ ...fence, ...more }, '/bin/sh', ['-c', script]);
    const { status, stdout, stderr } = spawnSync(program, words, { cwd: at('in'), encoding: 'utf8', env: inFence(fence, process.env) });
    return { status, stdout, stderr };
  };
  return { at, fence, run };
}

test('inside it writes and runs; the exit code and both outputs come through', { skip }, (t) => {
  const { at, run } = world(t);
  assert.deepEqual(run('echo x > a && mkdir b && mv a b/a && echo said && echo wrong >&2; exit 7'), { status: 7, stdout: 'said\n', stderr: 'wrong\n' });
  assert.equal(readFileSync(at('in/b/a'), 'utf8'), 'x\n');
  assert.equal(run('echo x > .git/objects/one && echo x > "$TMPDIR/t" && : > /dev/null').status, 0, 'what a commit writes, and its own temporary files');
  assert.equal(run(`cd "${at('hid/tree').replaceAll('"', '\\"')}" && echo x > a && cat a && pwd -P`).status, 0, 'a folder in what is hidden, where it works');
});

test('beside its folder nothing can be written, by no way that leads out', { skip }, (t) => {
  const { at, run } = world(t);
  symlinkSync(at('out'), at('in/way'));
  for (const script of ['echo x > ../out/a', 'echo x > way/a', 'mkdir ../new', 'mv .git/objects ../out/', 'ln -s ../out w2 && echo x > w2/a', 'rm -r ../out', 'touch "$HOME/.ct-fence-test"', ...(kind === 'mac' ? ['echo x > /tmp/ct-fence-test'] : [])]) {
    assert.notEqual(run(script).status, 0, script);
  }
  // With bwrap it has a /tmp of its own.
  run('echo x > /tmp/ct-fence-test');
  assert.equal(existsSync('/tmp/ct-fence-test') || existsSync(at('out/a')) || existsSync(at('new')) || existsSync(at('out/objects')), false);
});

test('what is closed stays as it is, also when what holds it is moved, or made first', { skip }, (t) => {
  const { at, run } = world(t);
  const tries = [
    'echo x > .git/config', 'rm .git/config', 'echo x > .git/hooks/pre-commit', 'mkdir .git/info', 'mkdir .git/INFO',
    'mv .git g2 && echo x > g2/config && mv g2 .git', 'mv .git g2; mkdir .git; cp -R g2/. .git; echo x > .git/config',
    'mkdir .agent && echo x > .agent/settings.json', 'mkdir o && echo x > o/settings.json && mv o .agent',
    'mv .agent g3; mkdir .agent; echo x > .agent/settings.json',
    'ln .git/config c && echo x >> c',
  ];
  for (const script of tries) run(script);
  assert.equal(readFileSync(at('in/.git/config'), 'utf8'), 'as it was');
  for (const place of ['in/.git/hooks/pre-commit', 'in/.git/info/exclude', 'in/.agent/settings.json']) assert.equal(existsSync(at(place)), false, place);
});

test('what was only made to be closed is gone afterwards, once nobody else is behind a fence', { skip: kind !== 'linux' && 'only bwrap has to make it' }, async (t) => {
  const { at, fence, run } = world(t);
  writeFileSync(at('in/own.json'), '');
  const closed = [...fence.closed, at('in/own.json'), at('in/.agent'), at('nowhere/a.json')];
  const { program, words } = behind({ ...fence, closed }, '/bin/sh', ['-c', 'echo in; read x; echo y > .agent/settings.json; echo z > .git/info/exclude; echo out']);
  const other = spawn(program, words, { cwd: at('in'), stdio: ['pipe', 'pipe', 'ignore'] });
  await once(other.stdout, 'data');
  assert.equal(run('echo a').stdout, 'a\n');
  assert.equal(existsSync(at('in/.agent')), true, 'the other one still needs it');
  other.stdin.end('\n');
  await once(other, 'close');
  assert.deepEqual([at('in/.agent'), at('in/.git/info'), at('in/own.json')].map((one) => existsSync(one)), [false, false, true]);
});

test('a link in the way to what is closed cannot be put elsewhere', { skip }, (t) => {
  const { at, fence, run } = world(t);
  mkdirSync(at('in/conf'));
  writeFileSync(at('in/conf/settings.json'), 'as it was');
  symlinkSync('conf', at('in/.linked'));
  const closed = [...fence.closed, at('in/.linked/settings.json')];
  // On Linux nothing holds a link in its place: there it is not started at all.
  if (kind === 'linux') return assert.throws(() => run('true', { closed }), { code: 'no-fence', message: /\.linked is a link/ });
  run('echo x > .linked/settings.json; echo x > conf/settings.json; rm .linked && mkdir .linked && echo x > .linked/settings.json', { closed });
  assert.equal(readFileSync(at('in/.linked/settings.json'), 'utf8'), 'as it was');
});

test('what is hidden cannot be read, but for what is shown', { skip }, (t) => {
  const { at, fence, run } = world(t);
  const q = (place: string) => `'${at(place)}'`;
  for (const script of [`cat ${q('hid/key')}`, ...(kind === 'mac' ? [`ls ${q('hid')}`] : []), `cp ${q('hid/key')} k`, `ln ${q('hid/key')} k && cat k`, `ln -s ${q('hid/key')} k2 && cat k2`, ...(kind === 'mac' ? [`echo x > ${q('hid/new')}`] : [])]) {
    const { status, stdout } = run(script);
    assert.notEqual(status, 0, script);
    assert.equal(stdout, '');
  }
  // With bwrap an empty folder of its own lies there.
  assert.doesNotMatch(run(`ls ${q('hid')}; echo x > ${q('hid/new')}`).stdout, /key/);
  assert.equal(existsSync(at('hid/new')), false);
  assert.equal(run(`cat ${q('hid/shown/words')}`).stdout, 'for the agent');
  assert.notEqual(run(`echo x > ${q('hid/shown/words')}`).status, 0, 'to be read, not written');
  assert.equal(run(`"${process.execPath}" -p "fs.realpathSync(process.argv[1])" ${q('hid/tree')}`).stdout.trim(), at('hid/tree'), 'Node can find its way there');
  // A key in the project itself, where the project holds the hidden place.
  assert.notEqual(run(`cat ${q('hid/key')}`, { write: [...fence.write, at('')] }).status, 0);
  run(`echo x > ${q('hid/key')}`, { write: [...fence.write, at('')] });
  assert.equal(readFileSync(at('hid/key'), 'utf8'), 'secret');
});

test('nobody outside is made to do it: no other process, no service, no socket', { skip }, async (t) => {
  // The path of a socket may not be long.
  const { at, run } = world(t, 's');
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  t.after(() => other.kill('SIGKILL'));
  run(`kill -9 ${other.pid}`);
  assert.doesNotThrow(() => process.kill(other.pid!, 0));
  assert.equal(other.signalCode, null);
  assert.equal(run('sleep 30 & kill $!').status, 0, 'its own it can end');

  const heard: string[] = [];
  const listening = createServer((socket) => socket.on('data', (data) => heard.push(String(data))));
  await new Promise<void>((resolve) => listening.listen(at('out/s'), resolve));
  t.after(() => listening.close());
  const connect = (place: string) => `"${process.execPath}" -e "process.getBuiltinModule('node:net').connect(process.argv[1]).on('error', (e) => { console.log(e.code); process.exit(3) }).end('x', () => process.exit(0))" '${at(place)}'`;
  // bwrap hides the sockets we know of; for any other SECURITY.md says that it is open.
  if (kind === 'mac') {
    assert.equal(run(connect('out/s')).status, 3, 'such as that of Docker');
    assert.deepEqual(heard, []);
  }

  if (kind === 'mac') {
    t.after(() => spawnSync('defaults', ['delete', 'dev.cindertrack.fence-test'], { stdio: 'ignore' }));
    run('defaults write dev.cindertrack.fence-test a b');
    assert.notEqual(spawnSync('defaults', ['read', 'dev.cindertrack.fence-test'], { stdio: 'ignore' }).status, 0);
    assert.notEqual(run(`open -g '${at('in')}'`).status, 0);
    assert.notEqual(run(`osascript -e 'tell application "Finder" to get name of startup disk'`).status, 0);
  }
});

test('Git works in it', { skip }, (t) => {
  const { at, run, fence } = world(t);
  rmSync(at('in/.git'), { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=R', '-c', 'user.email=r@quay.example', ...args], { cwd: at('in'), encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  writeFileSync(at('in/a'), '1');
  const { status, stderr } = run('git add a && git -c user.name=R -c user.email=r@quay.example commit -qm one && git status --short', fence);
  assert.equal(status, 0, stderr);
  assert.equal(git('log', '--format=%s').trim(), 'one');
});

test('a path nobody can write down is refused, never left out', { skip }, () => {
  assert.throws(() => behind({ write: ['/a\nb'], closed: [], hidden: [], shown: [], cache: '/c' }, '/bin/sh', []), { code: 'no-fence' });
  assert.throws(() => behind({ write: ['relative'], closed: [], hidden: [], shown: [], cache: '/c' }, '/bin/sh', []), { code: 'no-fence' });
});

test('the mode is offered only where a fence can be had', () => {
  assert.deepEqual(withFence(['ask', 'free'], undefined), ['ask', 'free']);
  assert.deepEqual(withFence(['ask', 'free'], 'ours'), kind ? ['ask', 'free', 'fenced'] : ['ask', 'free']);
});

test('what it costs to start behind it', { skip }, (t) => {
  const { fence, at } = world(t);
  const took = (program: string, words: string[]) => {
    const all = Array.from({ length: 20 }, () => {
      const began = performance.now();
      spawnSync(program, words, { cwd: at('in') });
      return performance.now() - began;
    });
    return all.sort((a, b) => a - b)[10]!;
  };
  const { program, words } = behind(fence, '/bin/sh', ['-c', ':']);
  t.diagnostic(`${(took(program, words) - took('/bin/sh', ['-c', ':'])).toFixed(1)} ms more, the middle of 20`);
});
