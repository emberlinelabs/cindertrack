import { expect, test } from 'vitest';
import type { BackgroundItem } from '../../../protocol/events.ts';
import { treeOf } from '../tree.ts';

const item = (id: string, within?: string): BackgroundItem => ({ id, kind: 'helper', title: id, since: 1, canStop: true, itemId: `act-${id}`, ...(within && { within: `act-${within}` }) });

test('each helper stands right under the one that called it, and one whose caller is gone for itself', () => {
  const tree = treeOf([item('a'), item('b'), item('a1', 'a'), item('b1', 'b'), item('a2', 'a'), item('a1x', 'a1'), item('left', 'gone'), { ...item('command'), kind: 'command', itemId: undefined }]);
  expect(tree.map(({ item: { id }, depth }) => [id, depth])).toEqual([['a', 0], ['a1', 1], ['a1x', 2], ['a2', 1], ['b', 0], ['b1', 1], ['left', 0], ['command', 0]]);
});
