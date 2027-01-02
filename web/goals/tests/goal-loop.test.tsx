import { render, screen, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { chatLine } from '../../live/tests/help.ts';
import { GoalLoop } from '../goal-loop.tsx';
import { goal, proof, turn } from './help.ts';
import { world } from './world.tsx';

const page = world();

test('each round says who worked and what came of it, the reviewer with what it found, and why it went round again', () => {
  page.core([]);
  render(<GoalLoop goal={goal('g', {
    round: 2, state: 'ready',
    turns: [turn('c'), turn('r1', { role: 'reader', model: 'Sonnet' }), turn('r2', { role: 'reader', round: 2, model: 'Sonnet' })],
    proofs: [proof('tests', { text: '12 passed' }), proof('read', { chatId: 'r1', ok: false, found: 2, fixed: 0 }), proof('tests', { round: 2, text: '14 passed' }), proof('read', { round: 2, chatId: 'r2' })],
  })} />);
  page.shows([], [chatLine('c'), chatLine('r1')]);
  const [one, two] = within(screen.getByRole('region', { name: 'Who did what' })).getAllByRole('listitem').filter((item) => item.dataset.round);
  expect(one!.textContent).toMatch(/round 1.*did it.*12 tests passed.*reviewed it.*2/);
  expect(one!.querySelector('[data-state="failed"]')).toBeTruthy();
  expect(two!.textContent).toMatch(/round 2.*14 tests passed.*reviewed it/);
  expect(within(one!).getByRole('link', { name: /reviewed it/ }).getAttribute('href')).toContain('r1');
  // That chat is gone: its name leads nowhere.
  expect(within(two!).queryByRole('link')).toBeNull();
});

test('who worked in several rounds stands in each of them, and its time, which is that of all of them, in none', () => {
  page.core([]);
  render(<GoalLoop goal={goal('g', { round: 2, state: 'ready', turns: [turn('c', { round: 2, rounds: [1, 2] }), turn('r', { role: 'reader', round: 2, rounds: [2] })], proofs: [proof('tests'), proof('tests', { round: 2 })] })} />);
  const [one, two] = screen.getAllByRole('listitem').filter((item) => item.dataset.round);
  for (const round of [one, two]) expect(round!.textContent).toMatch(/did it/);
  expect(one!.querySelector('small')).toBeNull();
  expect([...two!.querySelectorAll('small')].map(({ textContent }) => textContent)).toEqual(['1 min']);
});

test('of a goal that never went back the page says all of it below', () => {
  page.core([]);
  render(<GoalLoop goal={goal('g', { turns: [turn('c'), turn('r', { role: 'reader' })], proofs: [proof('tests')] })} />);
  expect(screen.queryByRole('region')).toBeNull();
});
