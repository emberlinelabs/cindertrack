import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linesOf } from '../hands.ts';

const diff = (...lines: string[]) => `@@ -1,1 +1,9 @@\n${lines.join('\n')}\n`;
const text = 'function door() {\n  open();\n}\n\nfunction wall() {\n  stand();\n}\n';

test('a line is somebody\'s when it is found where they put it; what could be anybody\'s is nobody\'s', () => {
  // Newest first: the second line was written anew after the first edit.
  const edits = [diff('-  shut();', '+  open();'), diff('+function door() {', '+  shut();', '+}', ' '), diff('+function wall() {', '+  stand();', '+}')];
  assert.deepEqual(linesOf(text, edits), [1, 0, null, null, 2, 2, 2]);
  // Such a line stands there twice, and an empty one says nothing.
  assert.deepEqual(linesOf(text, [diff('+}', ' x', '+')]), Array(7).fill(null));
  assert.deepEqual(linesOf('a line\r\n', [diff('+a line')]), [0]);
  assert.deepEqual(linesOf('', [diff('+a line')]), []);
});
