import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

import { outputOf as ofClaude } from '../claude/acts.ts';
import { keepWholeIn, withWhole } from '../whole.ts';

const folder = path.join(mkdtempSync(path.join(tmpdir(), 'whole-')), 'whole');
after(() => {
  keepWholeIn(null);
  rmSync(path.dirname(folder), { recursive: true });
});
const long = `${'a long café path\n'.repeat(12_000)}end`;

test('an output that is cut is kept whole, once, and its row says where and how many lines', () => {
  keepWholeIn(folder);
  const told = [1, 2].map(() => ofClaude('Bash', { content: 'short note' }, { stdout: long, stderr: '' }));
  assert.deepEqual(told[0], told[1]);
  const { text, cut, whole } = told[0]!;
  assert.ok(cut! > 0 && text!.length < long.length);
  assert.deepEqual([whole!.lines, whole!.bytes], [12_001, Buffer.byteLength(long)]);
  assert.equal(readFileSync(whole!.path, 'utf8'), long);
  assert.equal(readdirSync(folder).length, 1);
});

test('what is short, and what is read from old chats where nothing is kept, has no file', () => {
  keepWholeIn(folder);
  assert.equal(ofClaude('Bash', { content: 'x' }, { stdout: 'x', stderr: '' })!.whole, undefined);
  keepWholeIn(null);
  assert.equal(ofClaude('Bash', { content: 'x' }, { stdout: long, stderr: '' })!.whole, undefined);
  assert.deepEqual(withWhole(long, { text: 'a', cut: 3 }), { text: 'a', cut: 3 });
});
