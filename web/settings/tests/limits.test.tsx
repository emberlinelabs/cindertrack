import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { closeLive, openLive } from '../../live/here.ts';
import { openFake } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { LimitsLine } from '../limits.tsx';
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
const its = (more: object = {}) => ({ adapter: 'claude', on: true, at: null, trouble: null, ...more });

test('the switch says who is asked and with what, and what went wrong; an agent that can only tell it in a turn has none', async () => {
  let asked = [its({ trouble: 'too many requests' }), its({ adapter: 'opencode', at: 'opencode.ai' })];
  const sent = coreOf({ '/api/plan': () => ({ agents: [], asked }), 'POST /api/plan/claude': ({ on }: { on: boolean }) => { asked = [its({ on }), asked[1]!]; return { agents: [], asked }; } });
  render(<><LimitsLine agent="claude" label="Claude" /><LimitsLine agent="opencode" label="OpenCode" /><LimitsLine agent="pi" label="Pi" /></>);
  expect(await screen.findByText(/by Claude’s own program/)).toBeTruthy();
  expect(screen.getByText(/at opencode.ai, with the key OpenCode keeps/)).toBeTruthy();
  expect(screen.getByText(/too many requests/)).toBeTruthy();
  expect(screen.getAllByRole('switch').length).toBe(2);
  await userEvent.click(screen.getAllByRole('switch')[0]!);
  expect(sent).toEqual([{ method: 'POST', where: '/api/plan/claude', body: { on: false } }]);
  expect(await screen.findByRole('switch', { checked: false })).toBeTruthy();
});
