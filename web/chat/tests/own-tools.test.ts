import { expect, test } from 'vitest';
import { ownTool } from '../own-tools.ts';

test('a command of ours is told as our tool only when nothing else runs along with it', () => {
  const is = (line: string) => ownTool('run', line);
  expect(['cindertrack goal ready', 'cindertrack goal ask "Red; or blue?"', "cindertrack goal ask 'costs $(5)' 2>&1", 'cindertrack goal ask "costs \\$5"'].map(is)).toEqual(['goal_ready', 'goal_ask', 'goal_ask', 'goal_ask']);
  expect(['cindertrack goal ready; rm x', 'cindertrack goal ask "$(rm x)"', 'cindertrack goal ask "`rm x`"', 'cindertrack goal ask $(rm x)'].map(is)).toEqual([null, null, null, null]);
});
