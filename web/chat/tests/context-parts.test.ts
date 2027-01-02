import { expect, test } from 'vitest';
import type { ChatStats } from '../../../protocol/stats.ts';
import { byTurn, madeOf, squaresOf } from '../context-parts.ts';

const turn = (id: string, at: number, context?: number, more = {}) => ({ id, at, to: at, chatId: 'c', asked: id, ...(context !== undefined && { context }), ...more }) as ChatStats['turns'][number];
const said = (turns: ChatStats['turns'], folds: ChatStats['folds'] = []) => ({ chatId: 'c', turns, folds });

test('what an agent names keeps its size, and the talk is all the rest, so that the parts are never more or less than what is in it', () => {
  const parts = [{ kind: 'messages' as const, tokens: 10 }, { kind: 'system' as const, tokens: 30 }, { kind: 'memory' as const, tokens: 20 }];
  expect(madeOf({ used: 100, size: 1000, parts })).toEqual([{ kind: 'messages', tokens: 50 }, { kind: 'system', tokens: 30 }, { kind: 'memory', tokens: 20 }]);
  expect(madeOf({ used: 100, size: 1000 })).toBeNull();
  // Reckoned by the agent they may come to more than it counted: then nothing is told of the talk, and nothing is made smaller.
  expect(madeOf({ used: 40, size: 1000, parts })!.map(({ kind }) => kind)).toEqual(['system', 'memory']);
});

test('each turn has what it added since the one before; what stood there at the first is told as that, and a helper fills nothing here', () => {
  const slices = byTurn(said([turn('a', 1, 20), turn('h', 2, 500, { chatId: 'h' }), turn('b', 3, 50), turn('old', 4), turn('d', 5, 60)]), 75);
  expect(slices).toEqual([{ is: 'start', turn: expect.objectContaining({ id: 'a' }), tokens: 20 }, { is: 'turn', turn: expect.objectContaining({ id: 'b' }), tokens: 30 }, { is: 'turn', turn: expect.objectContaining({ id: 'd' }), tokens: 10 }, { is: 'now', turn: null, tokens: 15 }]);
});

test('after compacting one begins anew with what was kept, and so does a context that got smaller by itself', () => {
  expect(byTurn(said([turn('a', 1, 90), turn('b', 3, 30), turn('c', 4, 45)], [{ at: 2, reason: 'full' }]), 45).map(({ is, tokens }) => [is, tokens])).toEqual([['kept', 30], ['turn', 15]]);
  expect(byTurn(said([turn('a', 1, 90), turn('b', 3, 30)]), 30).map(({ is, tokens }) => [is, tokens])).toEqual([['kept', 30]]);
  expect(byTurn(said([turn('a', 1, 90)], [{ at: 2, reason: 'full' }]), 12).map(({ is, tokens }) => [is, tokens])).toEqual([['kept', 12]]);
  const during = [turn('a', 1, 150), turn('b', 3, 40, { to: 5 })];
  const folds: ChatStats['folds'] = [{ at: 4, reason: 'full' }];
  expect(byTurn(said(during, folds), 40).map(({ is, tokens }) => [is, tokens])).toEqual([['kept', 40]]);
  expect(byTurn(said([...during, turn('c', 6, 90)], folds), 95).map(({ is, tokens }) => [is, tokens])).toEqual([['kept', 40], ['turn', 50], ['now', 5]]);
  expect(byTurn(said([turn('a', 1, 150), turn('b', 3, 40, { to: null })], folds), 40).map(({ is, tokens }) => [is, tokens])).toEqual([['kept', 40]]);
  expect(byTurn(said([turn('a', 1)]), 12)).toEqual([]);
});

test('two hundred squares, each as many tokens as the others: what is small has one all the same, and together they are never more than what is full', () => {
  const squares = squaresOf([100, 1, 499], 1000);
  expect(squares).toEqual([20, 1, 99]);
  expect(squaresOf([0.1, 0.1, 1000], 1000).reduce((sum, one) => sum + one)).toBe(200);
  expect(squaresOf([], 1000)).toEqual([]);
});
