import { act as inReact, render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import type { Item } from '../../../protocol/items.ts';
import { chatLine } from '../../live/tests/help.ts';
import { world } from '../../goals/tests/world.tsx';
import type { Figure } from '../../drawn/figures.ts';
import { TaskGrid } from '../task-grid.tsx';

const page = world();
const figure = (key: string, is: Figure['is'], since = 5000): Figure => ({ key, of: null, agent: 'claude', is, doing: null, writes: false, since });
const turn = { itemId: 't', chatId: 'c', turnId: 't', parent: null, at: 4000, kind: 'turn', body: { how: 'running', endedAt: null } } as unknown as Item;
const own = (itemId: string, state: string, at = 6000) => ({ itemId, chatId: 'c', turnId: 't', parent: null, at, kind: 'act', body: { act: { kind: 'helper', title: itemId }, state, endedAt: null } }) as unknown as Item;
const marks = () => [...document.querySelectorAll('.task-grid .mark')].map((mark) => mark.getAttribute('data-state'));

test('a square for each subagent of the turn, those that are over too, and the sum in words', () => {
  page.core([]);
  render(<TaskGrid chatId="c" rows={[turn, own('a', 'ok'), own('b', 'failed'), own('bg', 'ok'), own('old', 'ok', 100)]} figures={[figure('x', 'working'), figure('y', 'waits'), figure('z', 'done'), figure('before', 'done', 1000)]} />);
  inReact(() => page.shows([], [chatLine('c', { background: [{ id: 'x', itemId: 'bg', kind: 'helper', title: 'x', since: 5000, canStop: true }] } as never)]));
  expect(marks()).toEqual(['passed', 'passed', 'failed', 'working', 'asks']);
  expect(screen.getByRole('list').textContent).toBe('done 2failed 1working 1waits for your answer 1');
});

test('of a few their lines say enough', () => {
  page.core([]);
  render(<TaskGrid chatId="c" rows={[turn]} figures={[figure('x', 'working'), figure('y', 'working')]} />);
  expect(document.querySelector('.task-grid')).toBeNull();
});
