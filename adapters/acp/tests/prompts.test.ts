import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PromptResponse } from '@agentclientprotocol/sdk';

import { usedBy } from '../prompts.ts';

const outputOf = (...usages: object[]) => usedBy(usages.map((usage) => ({ stopReason: 'end_turn', usage }) as unknown as PromptResponse), undefined)!.output;

test('thoughts are counted once, whether an agent counts them within its output or beside it', () => {
  // As the protocol has it: a part of a part.
  assert.equal(outputOf({ totalTokens: 150, inputTokens: 100, outputTokens: 50, thoughtTokens: 30, cachedReadTokens: 40 }), 50);
  // As OpenCode sends it: each beside the others.
  assert.equal(outputOf({ totalTokens: 23_687, inputTokens: 3_000, outputTokens: 725, thoughtTokens: 2_562, cachedReadTokens: 17_000, cachedWriteTokens: 400 }), 3_287);
  assert.equal(outputOf({ totalTokens: 180, inputTokens: 100, outputTokens: 50, thoughtTokens: 30 }, { totalTokens: 10, inputTokens: 8, outputTokens: 2 }), 82);
  assert.equal(outputOf({ inputTokens: 1, outputTokens: 2, thoughtTokens: 1 }), 2);
});

test('cached tokens are counted once, whether an agent counts them within its input or beside it', () => {
  const usedOf = (...usages: object[]) => usedBy(usages.map((usage) => ({ stopReason: 'end_turn', usage }) as unknown as PromptResponse), undefined);
  // As the protocol has it: "Part of `inputTokens`".
  assert.deepEqual(usedOf({ totalTokens: 128, inputTokens: 120, outputTokens: 8, thoughtTokens: 3, cachedReadTokens: 100 }), { input: 20, cacheRead: 100, cacheWritten: 0, output: 8 });
  // What OpenCode sent for the same answer of a model.
  const beside = { inputTokens: 20, outputTokens: 5, totalTokens: 128, thoughtTokens: 3, cachedReadTokens: 100 };
  assert.deepEqual(usedOf(beside), { input: 20, cacheRead: 100, cacheWritten: 0, output: 8 });
  assert.deepEqual(usedOf(beside, { totalTokens: 60, inputTokens: 50, outputTokens: 10, cachedReadTokens: 30, cachedWriteTokens: 5 }), { input: 35, cacheRead: 130, cacheWritten: 5, output: 18 });
  // Without a total the protocol counts, unless it cannot be so.
  assert.deepEqual(usedOf({ inputTokens: 100, outputTokens: 7, cachedReadTokens: 40 }), { input: 60, cacheRead: 40, cacheWritten: 0, output: 7 });
  assert.deepEqual(usedOf({ inputTokens: 10, outputTokens: 7, cachedReadTokens: 40 }), { input: 10, cacheRead: 40, cacheWritten: 0, output: 7 });
});
