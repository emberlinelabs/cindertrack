import { expect, test } from 'vitest';
// `ct` reads the same cases.
import both from '../../../protocol/tests/seen-alike.json' with { type: 'json' };
import { ownTool } from '../own-tools.ts';

test('a command of ours is told as our tool only when nothing else runs along with it', () => {
  for (const [line, tool] of both.commands) expect(ownTool('run', line as string), line as string).toBe(tool);
});
