import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { world } from '../../goals/tests/world.tsx';
import { Finder } from '../finder.tsx';

const page = world();
const hit = (line: number) => ({ path: 'src/tide.ts', line, column: 1, text: 'high water', marks: [[0, 4]] });
const lines = (...all: object[]) => all.map((one) => JSON.stringify(one)).join('\n');

/** The finder over what the core answers, searching in the texts. */
async function find(answer: string) {
  localStorage.clear();
  page.core([]);
  const others = fetch;
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => (where.includes('/files/texts') ? new Response(answer) : others(where, how)));
  render(<Finder of={{ projectId: 'p' }} onOpen={() => {}} onClose={() => {}} />);
  page.shows([]);
  await userEvent.click(screen.getByRole('radio', { name: 'Text in files' }));
  await userEvent.type(screen.getByRole('textbox'), 'high');
  await screen.findAllByRole('option');
}

test('the last line counts also when nothing ends it', async () => {
  await find(lines(hit(1), hit(2), { over: 'time', by: null }));
  expect(await screen.findByText('Stopped after 5 seconds, some may be missing')).toBeTruthy();
});

test('an answer that breaks off is not awaited for ever, and what was found stays', async () => {
  await find(lines(hit(1), hit(2)));
  expect(await screen.findByText(/CinderTrack/, { selector: '[role=status]' })).toBeTruthy();
  expect(screen.getAllByRole('option')).toHaveLength(2);
});

test('who only hears the list hears which line Enter would open', async () => {
  await find(lines(hit(1), hit(2), { over: 'all', by: null }));
  const marked = () => document.getElementById(screen.getByRole('textbox').getAttribute('aria-activedescendant')!);
  expect(marked()).toBe(screen.getAllByRole('option')[0]);
  await userEvent.keyboard('{ArrowDown}');
  expect(marked()).toBe(screen.getAllByRole('option')[1]);
});
