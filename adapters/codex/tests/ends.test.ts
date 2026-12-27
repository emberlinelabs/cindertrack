import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { StartInput } from '../../../protocol/commands.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import { codex } from '../index.ts';

/** A made-up `codex app-server`: it asks once whether it may, and then ends its turn with `end`. */
function madeUp(t: TestContext, end: object) {
  const root = mkdtempSync(path.join(tmpdir(), 'codex-ends-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'bin'));
  writeFileSync(path.join(root, 'bin/codex'), `#!${process.execPath}
const say = (message) => console.log(JSON.stringify(message));
const answers = { 'account/read': { requiresOpenaiAuth: false }, 'config/read': { config: {} }, 'thread/start': { thread: { id: 'T' }, model: 'm' } };
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method } = JSON.parse(line);
  if (method === undefined || id === undefined) return;
  say({ id, result: answers[method] ?? {} });
  if (method !== 'turn/start') return;
  say({ method: 'turn/started', params: { threadId: 'T', turn: { id: 't' } } });
  say({ id: 'q', method: 'item/commandExecution/requestApproval', params: { threadId: 'T', turnId: 't', itemId: 'i', command: 'ls', cwd: '/' } });
  say({ method: 'turn/completed', params: ${JSON.stringify(end)} });
});
`, { mode: 0o755 });
  return { folder: root, environment: { PATH: path.join(root, 'bin'), HOME: root, CODEX_HOME: root } };
}

test('a chat whose turn ended without a thread is not at work and asks nothing any more', { timeout: 30_000 }, async (t) => {
  const { folder, environment } = madeUp(t, { turn: { id: 't', status: 'failed', error: { text: 'x' } } });
  const events: AgentEvent[] = [];
  const over = Promise.withResolvers<void>();
  const input: StartInput = {
    chatId: 'c', adapter: 'codex', folder, options: { model: null, effort: null, permission: 'ask', fast: false }, resume: null, skills: [], helpers: false,
    tools: null, preface: null, moreFolders: [], environment,
  };
  const agent = await codex.open(input, (event) => {
    events.push(event);
    if (event.type === 'turn-over') over.resolve();
  });
  t.after(() => agent.close());
  await agent.send({ id: 'm', text: 'hello', files: [] });
  await over.promise;
  assert.deepEqual(events.map(({ type }) => type).filter((type) => /ask|turn/.test(type)), ['turn-began', 'ask', 'ask-over', 'turn-over']);
});

test('a Codex that does not say that the fence stands begins no chat behind it', { timeout: 30_000 }, async (t) => {
  const { folder, environment } = madeUp(t, {});
  const input: StartInput = {
    chatId: 'c', adapter: 'codex', folder, options: { model: null, effort: null, permission: 'fenced', fast: false }, resume: null, skills: [], helpers: false,
    tools: null, preface: null, moreFolders: [], environment, fence: { write: [folder], closed: [], hidden: [], shown: [], cache: folder },
  };
  await assert.rejects(codex.open(input, () => {}).then((agent) => agent.close()), { code: 'no-fence' });
});

test('one answer beside all chats does not wait for ever, nor end the core', { timeout: 30_000 }, async (t) => {
  const { environment } = madeUp(t, { turn: { id: 't', status: 'failed', error: { text: 'x' } } });
  await assert.rejects(codex.answerOnce!(environment, { model: null, order: 'o', text: 'x' }, new AbortController().signal), { message: 'Codex ended the turn in a way this CinderTrack does not understand' });
});
