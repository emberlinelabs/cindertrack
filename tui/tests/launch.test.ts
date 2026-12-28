// `cindertrack` as npm lays it: it finds the program for this system beside it, and lays `ct` beside itself only where that name is free.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { spawn } from 'node-pty';
import { systems } from '../pack.mjs';
import { program } from './screen.ts';

const root = path.join(import.meta.dirname, '../..');
const skip = !program ? 'ct is not built: cargo build in tui/' : process.platform === 'win32' && 'npm makes no links there';

/** The folders of `npm install -g cindertrack`. */
function installed(t: TestContext, withProgram = true) {
  const top = realpathSync(mkdtempSync(path.join(tmpdir(), 'ct-npm-')));
  t.after(() => rmSync(top, { recursive: true, force: true }));
  const [bin, its] = [path.join(top, 'bin'), path.join(top, 'lib/node_modules/cindertrack')];
  mkdirSync(bin);
  mkdirSync(its, { recursive: true });
  for (const file of ['cindertrack.mjs', 'built.mjs', 'newest.mjs']) copyFileSync(path.join(root, file), path.join(its, file));
  chmodSync(path.join(its, 'cindertrack.mjs'), 0o755);
  symlinkSync('../lib/node_modules/cindertrack/cindertrack.mjs', path.join(bin, 'cindertrack'));
  const beside = path.join(its, 'node_modules', `cindertrack-ct-${process.platform}-${process.arch}`);
  if (withProgram) {
    mkdirSync(beside, { recursive: true });
    writeFileSync(path.join(beside, 'package.json'), '{}');
    copyFileSync(program!, path.join(beside, 'ct'));
    chmodSync(path.join(beside, 'ct'), 0o755);
  }
  const env = { PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`, HOME: top, CINDERTRACK_HOME: path.join(top, 'data'), TERM: 'xterm-256color', LANG: 'en_US.UTF-8' };
  return { bin, beside, env, command: path.join(bin, 'cindertrack') };
}
const say = (command: string, words: string[], env: Record<string, string>) => new Promise<string>((done) => execFile(command, words, { env }, (_, out, error) => done(out + error)));
/** Opens it in a terminal, until it has drawn something, and leaves. */
async function opened(command: string, env: Record<string, string>): Promise<string> {
  const its = spawn(command, [], { cols: 80, rows: 24, env, cwd: env.HOME! });
  let said = '';
  await new Promise<void>((done) => {
    its.onData((data) => { said += data; if (said.includes('\x1b[?2026l') && !said.includes('\x1b[?1049l')) its.write('\x03\x03'); });
    its.onExit(() => done());
  });
  return said;
}

test('words go to the program for a terminal, commands do not', { skip, timeout: 60_000 }, async (t) => {
  const { command, env } = installed(t);
  assert.match(await say(command, ['--modle', 'x'], env), /ct does not know --modle/);
  // What it could always do goes the way it always went: here there is no build it could run.
  assert.doesNotMatch(await say(command, ['status'], env), /ct /);
  assert.doesNotMatch(await say(command, ['stauts'], env), /ct has no command/);
});

test('it lays ct beside itself, once, and never over another program of this name', { skip, timeout: 60_000 }, async (t) => {
  const { command, env, bin, beside } = installed(t);
  assert.match(await opened(command, env), /From now on ct opens this too/);
  assert.equal(readlinkSync(path.join(bin, 'ct')), path.join(beside, 'ct'));
  assert.doesNotMatch(await opened(command, env), /From now on/);
  assert.match(await say(path.join(bin, 'ct'), ['--version'], env), /^\d+\.\d+/);

  const other = installed(t);
  writeFileSync(path.join(other.bin, 'ct'), '#!/bin/sh\necho chart-testing\n', { mode: 0o755 });
  assert.doesNotMatch(await opened(other.command, other.env), /From now on/);
  assert.match(readFileSync(path.join(other.bin, 'ct'), 'utf8'), /chart-testing/);
});

test('where there is no program for the system it says what to do instead', { skip, timeout: 60_000 }, async (t) => {
  const { command, env, bin } = installed(t, false);
  assert.match(await say(command, ['mend the tests'], env), /ct, the program for a terminal, is not installed here.* cindertrack start --open/);
  // Without a word too, and no help after it that says the opposite.
  const alone = spawn(command, [], { cols: 200, rows: 24, env, cwd: env.HOME! });
  let said = '';
  alone.onData((data) => { said += data; });
  await new Promise<void>((done) => alone.onExit(() => done()));
  assert.match(said, /is not installed here/);
  assert.doesNotMatch(said, /Without a command|without a command/);
  assert.equal(existsSync(path.join(bin, 'ct')), false);
});

test('the program and the package have one version, and each system has a name', () => {
  const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string };
  assert.match(readFileSync(path.join(root, 'tui/Cargo.toml'), 'utf8'), new RegExp(`^version = "${version.replaceAll('.', '\\.')}"$`, 'm'));
  assert.deepEqual(Object.keys(systems).filter((one) => !/^(darwin|linux|win32)-(x64|arm64)$/.test(one)), []);
});
