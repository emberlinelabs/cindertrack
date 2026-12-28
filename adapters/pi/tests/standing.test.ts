import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

import type { StartInput } from '../../../protocol/commands.ts';
import { createWords } from '../standing.ts';

const root = mkdtempSync(path.join(os.tmpdir(), 'pi-standing-'));
after(() => rmSync(root, { recursive: true, force: true }));
let count = 0;
/** One chat after another process of it: each `open` is a new one. */
function chat() {
  const outputs = path.join(root, `chat-${++count}`, 'whole');
  const open = (change: Partial<StartInput> = {}) =>
    createWords({ adapter: 'pi', skills: [], preface: 'NEW', begunWith: { preface: 'OLD', skills: [] }, prefaceTold: true, resume: { agentSession: 's', asNew: false }, outputs, ...change } as StartInput);
  return { open, kept: () => (existsSync(outputs) ? readdirSync(outputs) : []) };
}
const says = (words: ReturnType<typeof createWords>, message = 'hi') => {
  const ahead = words.ahead(message);
  ahead.taken();
  return ahead.message;
};

test('what is new is told again after compacting, also while what was said before still waits', () => {
  const words = chat().open({ told: 'SAID' });
  words.folded();
  assert.deepEqual([says(words), says(words)], ['SAID\n\nNEW\n\nhi', 'hi']);
  const both = chat().open({ told: 'SAID', prefaceTold: false });
  both.folded();
  assert.equal(says(both), 'NEW\n\nSAID\n\nhi', 'what waits holds it already');
});

test('where the agent compacts before it takes a message, only what did not go with that is told once more', () => {
  const words = chat().open({ told: 'SAID' });
  const ahead = words.ahead('hi');
  words.folded();
  ahead.taken();
  assert.deepEqual([ahead.message, says(words), says(words)], ['SAID\n\nhi', 'NEW\n\nhi', 'hi']);
});

test('what did not go with a command waits for the next message, also when the chat rested in between', () => {
  const { open, kept } = chat();
  open({ told: 'SAID', prefaceTold: false }).leftOut();
  // The model has answered to the command, so the core takes it for told; or it has not, and the core says it again.
  for (const again of [{}, { told: 'SAID', prefaceTold: false }]) assert.equal(open(again).ahead('hi').message, 'NEW\n\nSAID\n\nhi');
  assert.equal(says(open()), 'NEW\n\nSAID\n\nhi');
  assert.deepEqual([says(open()), kept()], ['hi', []]);
});

test('a new session is told by the core alone, and nothing is kept where nothing waits', () => {
  const { open, kept } = chat();
  open({ told: 'SAID' }).leftOut();
  assert.equal(says(open({ resume: null, begunWith: undefined, told: 'ALL' })), 'ALL\n\nhi');
  assert.deepEqual([says(open()), kept()], ['hi', []]);
  const quiet = chat();
  quiet.open().leftOut();
  assert.deepEqual(quiet.kept(), []);
});
