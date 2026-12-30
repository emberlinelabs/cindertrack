import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { Troubles as Amiss } from '../../../protocol/troubles.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { openFake } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { Troubles } from '../troubles.tsx';
import { coreOf } from './help.ts';

beforeEach(async () => {
  await setLanguage('en');
  openLive({ open: openFake });
});
afterEach(() => {
  cleanup();
  closeLive();
  vi.unstubAllGlobals();
});
const amiss = (lost: Amiss['lost'], isFull = false) => coreOf({ '/api/troubles': { lost, isFull } satisfies Amiss });

test('keys that cannot be read any more are named, each with the way to where it is entered', async () => {
  amiss([{ of: 'agent', id: 'claude', label: 'Claude', names: ['A_KEY', 'B_KEY'] }, { of: 'project', id: 'p', label: 'shop', names: ['TOKEN'] }, { of: 'schedule', id: 's', label: 'Nightly' }]);
  render(<Troubles />);
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
    ['Claude: A_KEY and B_KEY', '/settings/agent-claude'], ['shop: TOKEN', '/settings/projects%3Ap'], ['Nightly: a new key for its callers', '/schedules/s'],
  ]);
});

test('with nothing amiss nothing stands there', async () => {
  amiss([]);
  const { container } = render(<Troubles />);
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  expect(container.textContent).toBe('');
});

test('a full disk is said wherever one is, with the way to what takes the room', async () => {
  amiss([], true);
  render(<Troubles />);
  expect((await screen.findByRole('alert')).textContent).toContain('The disk is full');
  expect(screen.getByRole('link').getAttribute('href')).toBe('/settings/space');
});
