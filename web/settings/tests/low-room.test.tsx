import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { Room } from '../../../protocol/more-settings.ts';
import { forgetAnswers } from '../../live/answers.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { openFake } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { LowRoom } from '../low-room.tsx';
import { coreOf } from './help.ts';

beforeEach(async () => {
  await setLanguage('en');
  openLive({ open: openFake });
});
afterEach(() => {
  cleanup();
  forgetAnswers();
  closeLive();
  vi.unstubAllGlobals();
});

test('little room is said in one line with the way to what can go, and put away it is gone', async () => {
  coreOf({ '/api/room': { low: { free: 4.9e9, waits: false } } satisfies Room, 'POST /api/room/seen': { low: null } satisfies Room });
  const { container } = render(<LowRoom />);
  expect((await screen.findByRole('status')).textContent).toBe('Only 4.9 GB left on the disk Make room');
  expect(screen.getByRole('link').getAttribute('href')).toBe('/settings/space');
  await userEvent.click(screen.getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(container.textContent).toBe(''));
});

test('it says what waits, and nothing while there is room', async () => {
  coreOf({ '/api/room': { low: { free: 0.7e9, waits: true } } satisfies Room });
  render(<LowRoom />);
  expect(await screen.findByText(/^Only 700 MB left on the disk, so schedules wait/)).toBeTruthy();
  cleanup();
  forgetAnswers();
  coreOf({ '/api/room': { low: null } satisfies Room });
  const { container } = render(<LowRoom />);
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  expect(container.textContent).toBe('');
});
