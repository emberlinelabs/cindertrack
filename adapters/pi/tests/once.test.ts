import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';

import { pi } from '../index.ts';
import { noPi as skip, withoutKeys } from './help.ts';
import { standIn } from './stand-in.ts';

withoutKeys();
const world = await standIn({ 'Name this': [{ think: 'hm', say: 'Sleep of the home page' }], hang: [{ say: 'x', hang: true }], gone: [{ fail: { status: 410, text: 'Small has been deprecated.' } }] });
after(async () => {
  await world.close();
  assert.deepEqual(world.strange, []);
});
const environment = { ...world.environment, PATH: process.env.PATH ?? '' };
const never = new AbortController().signal;

test('one answer beside all chats: the order and the text go out, no tool with them, and no chat stays', { skip, timeout: 60_000 }, async () => {
  const own = path.join(world.home, '.pi/agent');
  fs.writeFileSync(path.join(own, 'AGENTS.md'), 'A secret of the person');
  assert.equal(await pi.answerOnce!(environment, { model: 'house/plain', order: 'Give it a name.', text: 'Name this' }, never), 'Sleep of the home page');
  const [body, ...others] = world.bodies;
  const sent = JSON.stringify(body);
  assert.deepEqual([others.length, body.model, body.tools ?? []], [0, 'plain', []]);
  assert.match(sent, /Give it a name\./);
  assert.doesNotMatch(sent, /A secret of the person/);
  assert.ok(sent.length < 3000, `${sent.length} characters are sent`);
  assert.deepEqual(fs.globSync('**/*.jsonl', { cwd: world.home }), []);
});

test('a fault is told, and who no longer wants the answer gets none', { skip, timeout: 60_000 }, async () => {
  await assert.rejects(pi.answerOnce!(environment, { model: null, order: 'o', text: 'gone' }, never), /Small has been deprecated/);
  const stop = new AbortController();
  const asked = world.untilAsked(world.asked.length + 1);
  const hangs = pi.answerOnce!(environment, { model: null, order: 'o', text: 'hang' }, stop.signal);
  await asked;
  stop.abort(new Error('enough'));
  await assert.rejects(hangs, { message: 'enough' });
});
