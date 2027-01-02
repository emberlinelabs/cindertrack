import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test } from 'vitest';
import type { RoundRun } from '../../../protocol/rounds.ts';
import { RunLine } from '../run-line.tsx';

const at = Date.now() - 3_600_000;
const run = (id: string, minutes: number | null, how: RoundRun['how'] = 'done', nth = 0): RoundRun => ({
  id, why: 'time', dueAt: at + nth * 1000, beganAt: minutes === null ? null : at + nth * 1000, endedAt: minutes === null ? null : at + nth * 1000 + minutes * 60_000, state: 'over', how, note: null, isAsking: false,
  chatId: null, goalId: null, goalRound: null, refused: 0, changed: null, found: null, files: null, used: { share: null, tokens: 0 } as RoundRun['used'], again: false,
});

test('the runs stand from the oldest to the newest, as tall as they took long, one that never began without a bar', async () => {
  render(<RunLine runs={[run('c', 4, 'failed', 2), run('b', null, 'missed', 1), run('a', 1)]} />);
  const bars = [...document.querySelectorAll<HTMLElement>('.run-line i')];
  expect(bars.map(({ dataset, style }) => [dataset.is, style.blockSize])).toEqual([['done', 'max(3px, 50.0%)'], ['failed', expect.stringMatching(/^0(px)?$/)], ['failed', 'max(3px, 100.0%)']]);
  const head = screen.getByRole('region').querySelector('header')!;
  expect(head.textContent).toContain('the longest 4');
  await userEvent.hover(document.querySelector('.run-line .bars > span')!);
  expect(head.textContent).toContain('1 min');
});

test('two runs are no course', () => {
  render(<RunLine runs={[run('b', 1), run('a', 1)]} />);
  expect(document.querySelector('.run-line')).toBeNull();
});
