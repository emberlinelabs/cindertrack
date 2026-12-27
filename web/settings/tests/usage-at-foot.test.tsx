import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { Plan, SettingValues } from '../../../protocol/services.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { openFake } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { useSettings } from '../ask.ts';
import { UsageAtFoot } from '../usage-at-foot.tsx';
import { agent, agentsOf, coreOf, keepsSettings, settings, values } from './help.ts';

beforeEach(async () => {
  await setLanguage('en');
  openLive({ open: openFake });
});
afterEach(() => {
  cleanup();
  closeLive();
  vi.unstubAllGlobals();
});

function Page() {
  const here = useSettings(null);
  return here.answer && <UsageAtFoot settings={here} />;
}
const names = ['claude', 'codex', 'opencode', 'antigravity'];
const plan: Plan = { agents: names.map((adapter) => ({ adapter, label: adapter.toUpperCase(), held: [], meters: [{ id: '5h', span: '5h', only: null, share: 0.1, resetsAt: null, blocked: false, at: Date.now() }] })) };
function open(usageAtFoot: SettingValues['usageAtFoot']) {
  const sent = coreOf({ ...keepsSettings(settings({ values: { ...values, usageAtFoot } })), '/api/plan': plan, '/api/agents': agentsOf(agent('gone', 'Gone')) });
  render(<Page />);
  return () => sent.at(-1)?.body.set.usageAtFoot;
}
const rows = () => screen.getAllByRole('switch').map((one) => [one.getAttribute('aria-labelledby') && document.getElementById(one.getAttribute('aria-labelledby')!)!.textContent, (one as HTMLInputElement).checked]);

test('from the agent of the chat to chosen ones: none first, each press adds one behind, and a fourth cannot be chosen and says why', async () => {
  const last = open('chat');
  await userEvent.click(await screen.findByRole('radio', { name: 'Chosen' }));
  await waitFor(() => expect(last()).toEqual([]));
  for (const name of ['CODEX', 'CLAUDE', 'OPENCODE']) await userEvent.click(await screen.findByRole('switch', { name }));
  await waitFor(() => expect(last()).toEqual(['codex', 'claude', 'opencode']));
  await waitFor(() => expect(rows()).toEqual([['CODEX', true], ['CLAUDE', true], ['OPENCODE', true], ['ANTIGRAVITY', false]]));
  expect((screen.getByRole('switch', { name: 'ANTIGRAVITY' }) as HTMLInputElement).disabled).toBe(true);
  expect(screen.getByText(/Three stand there already/)).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Move OPENCODE up' }));
  await waitFor(() => expect(last()).toEqual(['codex', 'opencode', 'claude']));
  // There and back again loses no choice.
  await userEvent.click(screen.getByRole('radio', { name: 'Agent of the open chat' }));
  await waitFor(() => expect(last()).toBe('chat'));
  await userEvent.click(screen.getByRole('radio', { name: 'Chosen' }));
  await waitFor(() => expect(last()).toEqual(['codex', 'opencode', 'claude']));
});

test('one that was chosen stays while nothing can be read of its plan, says so, and can be taken away', async () => {
  const last = open(['gone', 'claude']);
  await waitFor(() => expect(rows().slice(0, 2)).toEqual([['Gone', true], ['CLAUDE', true]]));
  expect(screen.getByText(/Nothing can be read of its plan now/)).toBeTruthy();
  await userEvent.click(screen.getByRole('switch', { name: 'Gone' }));
  await waitFor(() => expect(last()).toEqual(['claude']));
});
