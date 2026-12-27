import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hunkReader, type Most } from '../hunks.ts';

const cut = (text: string, limit?: Most, size = text.length) => {
  const reader = hunkReader(limit);
  const bytes = Buffer.from(text);
  for (let at = 0; at < bytes.length; at += size) reader.read(bytes.subarray(at, at + size));
  return reader.end();
};
const head = 'diff --git a/a.sql b/a.sql\nindex 1a2b3c4..5d6e7f8 100644\n--- a/a.sql\n+++ b/a.sql\n';

test('lines that look like the head of a file are content, however the pieces fall', () => {
  const text = `${head}@@ -1,3 +1,3 @@ select\n--- old comment\n+++ new comment\n\n x\n\\ No newline at end of file\ndiff --git a/b b/b\nnew file mode 100644\nindex 0000000..e69de29\n`;
  for (const size of [1, 7, text.length]) {
    const [first, second, ...none] = cut(text, undefined, size);
    assert.deepEqual(first, {
      path: 'a.sql', from: null, how: 'edit', modes: { old: '100644', new: '100644' }, binary: false, added: 1, removed: 1, left: 0,
      hunks: [{ old: 1, new: 1, heading: 'select', lines: ['--- old comment', '+++ new comment', ' ', ' x', '\\'], cut: [] }],
    });
    assert.deepEqual([second!.path, second!.how, second!.hunks, none], ['b', 'new', [], []]);
  }
});

test('too much is counted and not kept, and a line without end is cut', () => {
  const lines = Array.from({ length: 50 }, (_, at) => `+${at}\n`).join('');
  const text = `${head}@@ -0,0 +1,50 @@\n${lines}@@ -9 +60,2 @@\n-gone\n+${'é'.repeat(30)}\n+z\n`;
  const [file] = cut(text, { lines: 10, characters: 1000, line: 20 });
  assert.deepEqual([file!.added, file!.removed, file!.left, file!.hunks.length], [52, 1, 43, 1]);
  assert.equal(file!.hunks[0]!.lines.length, 10);
  const [long] = cut(`${head}@@ -9 +60,2 @@\n-gone\n+${'é'.repeat(30)}\n+z\n`, { lines: 10, characters: 1000, line: 20 }, 3);
  assert.deepEqual(long!.hunks[0]!.lines, ['-gone', `+${'é'.repeat(20)}`, '+z']);
  assert.deepEqual(long!.hunks[0]!.cut, [1]);
});
