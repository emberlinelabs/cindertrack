import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import type { ChatLine, OwnGoal } from '../../../protocol/wire.ts';
import { Track } from '../../layouts/track.tsx';
import { AllGoals } from '../../list/all-goals.tsx';
import { chatLine } from '../../live/tests/help.ts';
import { ChatGoals } from '../panel.tsx';
import { goalLine } from './help.ts';
import { world } from './world.tsx';

const page = world();
/** The chat `c` of Codex, which keeps this goal by itself. */
const chat = (own: Partial<OwnGoal>, more: Partial<ChatLine> = {}): ChatLine => chatLine('c', { title: 'Tests', adapter: 'codex', ownGoal: { text: 'Win', stands: 'at-work', ...own }, ...more });
const row = () => document.querySelector<HTMLElement>('.goal-row[data-own]')!;
const mark = () => row().querySelector('.mark')!.getAttribute('data-state');

test('a chat with only a goal of its agent shows it, and says nothing of a level or of the week', () => {
  page.core([]);
  render(<ChatGoals chatId="c" />);
  page.shows([], [chat({})]);
  expect(screen.getByRole('heading', { name: '1 goal' })).toBeTruthy();
  expect(row().textContent).toContain('Win');
  expect(screen.queryByText('Level', { exact: false })).toBeNull();
  // It has no page: there is nothing to open, and no act.
  expect(row().querySelector('a, button')).toBeNull();
});

test('it says whose it is and how it stands, in the words of the app', () => {
  page.core([]);
  render(<ChatGoals chatId="c" />);
  const says = (own: Partial<OwnGoal>, more?: Partial<ChatLine>) => {
    page.shows([], [chat(own, more)]);
    return row().querySelector('.goal-facts')!.textContent;
  };
  expect(says({}, { state: 'working' })).toBe('Codex’s own goal');
  expect(says({})).toBe('Codex’s own goal, not reached yet');
  expect(says({ stands: 'paused' })).toBe('Codex’s own goal, paused');
  expect(says({ stands: 'stuck', reason: 'No key' })).toBe('Codex’s own goal, stuck, No key');
  expect(says({ stands: 'paused', used: 12_300, cap: 50_000 })).toBe('Codex’s own goal, paused, 12.3K of 50K tokens');
  expect(says({ stands: 'paused', used: 12_300 })).toBe('Codex’s own goal, paused');
  expect(says({ stands: 'unknown' })).toBe('Codex’s own goal');
  expect(says({ stands: 'reached' })).toBe('Codex’s own goal, checked by Codex, not by this app');
});

test('only while somebody works does it look like work', () => {
  page.core([]);
  render(<ChatGoals chatId="c" />);
  const looks = (own: Partial<OwnGoal>, more?: Partial<ChatLine>) => {
    page.shows([], [chat(own, more)]);
    return [mark(), document.querySelector('.fuse') !== null];
  };
  expect(looks({}, { state: 'working' })).toEqual(['working', true]);
  expect(looks({}, { state: 'asking' })).toEqual(['working', true]);
  expect(looks({})).toEqual(['queued', false]);
  expect(looks({ stands: 'paused' }, { state: 'working' })).toEqual(['queued', false]);
  expect(looks({ stands: 'reached' })).toEqual(['done', false]);
});

test('on the line it hangs at its stop, which glows only while somebody works and leads nowhere without a goal of the app', () => {
  page.core([]);
  render(<Track chatId="c" openId={null} isPhone={false} head={() => {}} />);
  const stop = () => document.querySelector<HTMLElement>('.track-stop')!;
  page.shows([], [chat({}, { state: 'working' })]);
  expect([stop().dataset.group, stop().querySelector('h2')!.textContent, stop().querySelector('h2 a')]).toEqual(['working', 'Working 1', null]);
  expect(stop().querySelector(':scope > .fuse')).toBeTruthy();
  expect(row().textContent).toContain('Win');
  page.shows([], [chat({})]);
  expect(stop().querySelector(':scope > .fuse')).toBeNull();
  expect(stop().querySelector(':scope > .mark')!.getAttribute('data-state')).toBe('queued');
  // Two of each stop are seen: it is one of them.
  page.shows([goalLine('a'), goalLine('b')], [chat({})]);
  expect(stop().querySelectorAll('.goal-row')).toHaveLength(2);
  expect(screen.getByRole('button', { name: 'Show 1 more' })).toBeTruthy();
});

test('on a phone the stop leads to the goals of the chat', () => {
  page.core([]);
  render(<Track chatId="c" openId={null} isPhone head={() => {}} />);
  page.shows([], [chat({})]);
  expect(screen.getByRole('link', { name: 'Working 1' }).getAttribute('href')).toMatch(/c\/goals$/);
});

test('among all goals it leads to its chat, and goes with a chat that was put away', () => {
  page.core([]);
  render(<AllGoals />);
  page.shows([], [chat({ stands: 'stuck', reason: 'No key' })]);
  const link = screen.getByRole('link', { name: 'Win' });
  expect(link.getAttribute('href')).toMatch(/\/chat\/c$/);
  expect(link.closest('.row')!.textContent).toContain('Codex’s own goal, stuck, No key');
  expect(link.closest('section')!.getAttribute('aria-label')).toBe('Working');
  page.shows([], [chat({}, { archivedAt: 1 })]);
  expect(screen.queryByRole('link', { name: 'Win' })).toBeNull();
  page.shows([], [chat({}, { sleepsUntil: Date.now() + 60_000 })]);
  expect(screen.queryByRole('link', { name: 'Win' })).toBeNull();
});
