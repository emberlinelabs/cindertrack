import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { claude } from '../index.ts';
import { openWorld } from './world.ts';

const w = await openWorld();
const never = new AbortController().signal;
const chatsKept = () => (fs.existsSync(path.join(w.home, '.claude/projects')) ? fs.globSync('**/*.jsonl', { cwd: path.join(w.home, '.claude/projects') }) : []);

test('one answer beside all chats: the order and the text go out, no tool with them, and no chat stays', { timeout: 60_000 }, async () => {
  fs.mkdirSync(path.join(w.home, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(w.home, '.claude/CLAUDE.md'), 'A secret of the person');
  const answer = await claude.answerOnce!(w.environment, { model: 'haiku', order: 'Give it a name.', text: 'say: Sleep of the home page' }, never);
  assert.equal(answer, 'Sleep of the home page');
  const [asked, ...others] = w.standIn.asked;
  assert.deepEqual([others.length, asked!.tools, /haiku/.test(asked!.model)], [0, [], true]);
  assert.equal((asked!.body as { output_config?: { effort?: string } }).output_config?.effort, 'low');
  assert.match(asked!.system, /Give it a name\./);
  assert.doesNotMatch(JSON.stringify(asked!.body), /A secret of the person/);
  assert.ok(JSON.stringify(asked!.body.messages).length + asked!.system.length < 3000, `${JSON.stringify(asked!.body.messages).length + asked!.system.length} characters are sent`);
  assert.deepEqual(chatsKept(), []);
});

test('a refusal is told, and who no longer wants the answer gets none', { timeout: 60_000 }, async () => {
  const stop = new AbortController();
  const hangs = claude.answerOnce!(w.environment, { model: null, order: 'o', text: 'hang' }, stop.signal);
  const before = w.standIn.asked.length;
  while (!w.standIn.asked.slice(before - 1).some(({ prompt }) => prompt === 'hang')) await new Promise((resolve) => setTimeout(resolve, 20));
  stop.abort(new Error('enough'));
  await assert.rejects(hangs);
  w.standIn.fail(401, 20);
  await assert.rejects(claude.answerOnce!(w.environment, { model: null, order: 'o', text: 'x' }, never));
});
