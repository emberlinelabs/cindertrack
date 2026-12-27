import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { spawn } from 'node-pty';
import { whyNot } from '../core/shells/shells.ts';
import { mendHelper } from '../shells/pty.ts';

test('node-pty brings its program for macOS, Linux and Windows along: nobody needs a compiler for a terminal', () => {
  const prebuilds = path.join(createRequire(import.meta.url).resolve('node-pty/package.json'), '../prebuilds');
  for (const [system, file] of [['darwin', 'pty.node'], ['linux', 'pty.node'], ['win32', 'conpty.node']] as const) {
    for (const arch of ['x64', 'arm64']) assert.ok(existsSync(path.join(prebuilds, `${system}-${arch}`, file)), `${system} on ${arch}`);
  }
});

test('where it does not load, the terminal says what to install; any other trouble leads to the log', (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'pty-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const why = (text: string) => { writeFileSync(path.join(folder, 'log'), text); return whyNot(path.join(folder, 'log')); };
  for (const text of ["Cannot find package 'node-pty' imported from /x/dist/shells/main.js", 'Error: Failed to load native module: pty.node, checked: build/Release']) assert.match(why(text), /python3, make and g\+\+/);
  assert.match(why('EACCES: permission denied'), /does not start.*log says why/);
});

test('node-pty can open a terminal after a plain install', { skip: process.platform === 'win32' }, async () => {
  mendHelper();
  const terminal = spawn('/bin/echo', ['here'], {});
  let text = '';
  terminal.onData((data) => (text += data));
  const { exitCode } = await new Promise<{ exitCode: number }>((resolve) => terminal.onExit(resolve));
  assert.equal(exitCode, 0);
  assert.match(text, /here/);
});
