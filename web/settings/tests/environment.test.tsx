import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { EnvironmentAnswer, EnvironmentWish } from '../../../protocol/more-settings.ts';
import { forgetAnswers } from '../../live/answers.ts';
import { EnvironmentPart } from '../environment.tsx';
import { coreOf } from './help.ts';

const nothing: EnvironmentAnswer = { names: [], args: [], files: [], living: 0 };
beforeEach(forgetAnswers);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test('whether a key may pay is a switch, and a key that is left out is named beside it', async () => {
  let byKey = { name: 'USE_KEY', on: false, found: 'ANTHROPIC_API_KEY' };
  const sent = coreOf({
    '/api/settings/environment?agent=claude': () => ({ ...nothing, byKey }),
    'POST /api/settings/environment': ({ set }: EnvironmentWish) => ({ ...nothing, byKey: (byKey = { ...byKey, on: set!.USE_KEY === '1' }) }),
  });
  render(<EnvironmentPart of={{ agent: 'claude' }} />);
  const its = await screen.findByRole('switch', { name: /^An API key may pay/, checked: false });
  expect(its.closest('.leaf-switch')!.textContent).toContain('ANTHROPIC_API_KEY is there, but it is left out');
  await userEvent.click(its);
  expect(sent.at(-1)!.body).toEqual({ agent: 'claude', set: { USE_KEY: '1' } });
  const on = await screen.findByRole('switch', { name: /^An API key may pay/, checked: true });
  expect(on.closest('.leaf-switch')!.textContent).not.toContain('is there');
  await userEvent.click(on);
  expect(sent.at(-1)!.body).toEqual({ agent: 'claude', set: { USE_KEY: '0' } });
});

test('an agent that gets every key anyway has no such switch', async () => {
  coreOf({ '/api/settings/environment?agent=codex': nothing });
  render(<EnvironmentPart of={{ agent: 'codex' }} />);
  await screen.findByText(/^Values are hidden once saved/);
  expect(screen.queryByRole('switch')).toBe(null);
});
