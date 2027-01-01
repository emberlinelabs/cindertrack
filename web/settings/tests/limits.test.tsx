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

test('where the provider names no limit of the month, the person says how many credits there are, and takes it away again by leaving the field empty', async () => {
  let credits: object | undefined = { month: null, used: 812.34 };
  const answer = () => ({ agents: [], asked: [its({ adapter: 'copilot', ...(credits && { credits }) }), its()] });
  const sent = coreOf({ '/api/plan': answer, 'POST /api/plan/copilot': ({ credits: month }: { credits: number | null }) => { credits = { month, used: 812.34 }; return answer(); } });
  render(<><LimitsLine agent="copilot" label="GitHub Copilot" /><LimitsLine agent="claude" label="Claude" /></>);
  const field = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Credits a month' });
  expect(screen.getByText(/GitHub Copilot names no limit/)).toBeTruthy();
  await userEvent.type(field, '0{Enter}');
  expect(screen.getByRole('alert').textContent).toMatch(/whole number/);
  await userEvent.clear(field);
  await userEvent.type(field, '3900{Enter}');
  expect(await screen.findByText(/^812.3 used this month by your chats here/)).toBeTruthy();
  expect(field.value).toBe('3,900');
  await userEvent.clear(field);
  await userEvent.type(field, '{Enter}');
  expect(await screen.findByText(/names no limit/)).toBeTruthy();
  expect(sent.map(({ body }) => body)).toEqual([{ credits: 3900 }, { credits: null }]);
});
