import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { findCut } from '../cut.ts';
import { opening } from '../early-note.ts';

/** A saved chat of these lines, each as [uuid, the line it hangs on, the rest]. */
function saved(t: { after(work: () => void): void }, lines: Array<[string, string | null, object]>) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cut-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const folder = path.join(home, 'projects', '-work');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 's1.jsonl'), lines.map(([uuid, parentUuid, more]) => JSON.stringify({ uuid, parentUuid, ...more })).join('\n'));
  return (itemId: string) => findCut({ CLAUDE_CONFIG_DIR: home }, 's1', itemId);
}
const mark = { type: 'system', subtype: 'compact_boundary' };
const beside = { type: 'attachment', attachment: { type: 'date' } };
const summary = { type: 'user', isCompactSummary: true, message: { role: 'user', content: 'What was said' } };
const says = { type: 'assistant', message: { id: 'm', content: [{ type: 'text', text: 'Yes' }] } };

test('the summary of a compaction is found by its mark, also where Claude wrote lines of its own between them, and never that of another', async (t) => {
  const cut = saved(t, [
    ['byHand', null, mark], ['sum1', 'byHand', summary], ['a1', 'sum1', says],
    ['byItself', null, mark], ['b1', 'byItself', beside], ['b2', 'b1', beside], ['sum2', 'b2', summary], ['b3', 'sum2', beside], ['a2', 'b3', says],
    // Ended before its summary was written.
    ['cutOff', null, mark], ['b4', 'cutOff', beside],
    ['last', null, mark], ['b5', 'last', beside], ['sum3', 'b5', summary],
  ]);
  assert.deepEqual(await cut('byHand'), { uuid: 'sum1', isFolded: true });
  assert.deepEqual(await cut('byItself'), { uuid: 'sum2', isFolded: true });
  assert.deepEqual(await cut('last'), { uuid: 'sum3', isFolded: false });
  await assert.rejects(cut('cutOff'), { code: 'cannot-cut' });
});

test('behind a note the lines that were kept belong to the compaction as well', async (t) => {
  const note = { type: 'user', rowSource: 'hook', message: { role: 'user', content: `${opening}\n\nIt goes on` } };
  const cut = saved(t, [
    ['o1', null, says], ['mark', null, mark], ['b1', 'mark', beside], ['note', 'b1', note], ['c1', 'note', { ...says, copyOf: 'o1' }], ['c2', 'o1', { ...says, copyOf: 'o2' }], ['new', 'c2', says],
    ['next', null, mark], ['sum', 'next', summary],
  ]);
  assert.deepEqual(await cut('mark'), { uuid: 'c2', isFolded: true });
});
