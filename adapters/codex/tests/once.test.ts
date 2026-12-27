import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

import { codex } from '../index.ts';
import { codexIn } from '../server.ts';
import { standIn } from './stand-in.ts';

const skip = codexIn(process.env) ? false : 'Codex is not installed';
const model = await standIn({ 'Name this': [{ words: 'Sleep of the home page' }], hang: [{ words: 'x', hang: true }], 'use a tool': [{ calls: [{ name: 'apply_patch', input: '*** Begin Patch\n*** Add File: once.txt\n+x\n*** End Patch\n' }] }, { words: 'done' }], broken: [{ fail: { status: 400, code: 'bad', message: 'No such thing' } }] });
after(async () => {
  await model.close();
  assert.deepEqual(model.elsewhere, [], 'Codex asked somebody else');
});
const never = new AbortController().signal;

test('one answer beside all chats: the order and the text go out, no tool that could do anything, and no chat stays', { skip, timeout: 60_000 }, async () => {
  const server = `[mcp_servers.tools]\ncommand = ${JSON.stringify(process.execPath)}\nargs = [${JSON.stringify(path.join(import.meta.dirname, 'mcp-server.ts'))}]\n`;
  const { environment, codexHome } = model.home(server);
  assert.equal(await codex.answerOnce!(environment, { model: 'gpt-5.5', order: 'Give it a name.', text: 'Name this' }, never), 'Sleep of the home page');
  const [asked, ...others] = model.asked;
  const sent = JSON.stringify(asked);
  assert.deepEqual([others.length, asked!.model, (asked!.tools ?? []).map(({ name, type }) => name ?? type)], [0, 'gpt-5.5', ['apply_patch', 'tool_search']]);
  assert.match(asked!.instructions ?? sent, /Give it a name\./);
  assert.ok(sent.length < 5000, `${sent.length} characters are sent: ${sent}`);
  assert.deepEqual(fs.globSync('{sessions,archived_sessions}/**/*.jsonl*', { cwd: codexHome }), []);
});

test('a fault is told, and who no longer wants the answer gets none', { skip, timeout: 60_000 }, async () => {
  const { environment } = model.home();
  await assert.rejects(codex.answerOnce!(environment, { model: null, order: 'o', text: 'broken' }, never), /No such thing/);
  // A tool it calls all the same does nothing.
  assert.equal(await codex.answerOnce!(environment, { model: null, order: 'o', text: 'use a tool' }, never), 'done');
  assert.equal(fs.existsSync(path.join(environment.TMPDIR!, 'once.txt')) || fs.existsSync(path.join(os.tmpdir(), 'once.txt')), false);
  const stop = new AbortController();
  const before = model.asked.length;
  const hangs = codex.answerOnce!(environment, { model: null, order: 'o', text: 'hang' }, stop.signal);
  while (model.asked.length === before) await new Promise((resolve) => setTimeout(resolve, 20));
  stop.abort(new Error('enough'));
  await assert.rejects(hangs, { message: 'enough' });
});
