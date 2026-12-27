import { act as inReact, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { Plan, SettingValues } from '../../../protocol/services.ts';
import type { Course } from '../../../protocol/stats.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake } from '../../live/tests/help.ts';
import { coreOf, settings, values } from '../../settings/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import type { Meter } from '../plans.ts';
import { Usage } from '../usage.tsx';

const [minute, hour, day] = [60_000, 3_600_000, 86_400_000];
const now = Date.now();
const meter = (span: Meter['span'], share: number, more: Partial<Meter> = {}): Meter => ({ id: `${more.only ?? ''}${span}`, span, only: null, share, resetsAt: now + 4 * day + minute, blocked: share >= 1, at: now, ...more });
const agent = (adapter: string, label: string, ...meters: Meter[]): Plan['agents'][number] => ({ adapter, label, held: [], meters });
const claude = agent('claude', 'Claude', meter('week', 0.03), meter('5h', 0.02, { resetsAt: now + 3 * hour + minute }));
const codex = agent('codex', 'Codex', meter('month', 0.04));

beforeEach(() => setLanguage('en'));
afterEach(() => {
  cleanup();
  closeLive();
  vi.unstubAllGlobals();
});

const course: Course = { meters: [{ adapter: 'claude', to: now + 4 * day, ahead: { at: now + 4 * day, share: 0.08 } }] };
async function show(agents: Plan['agents'], usageAtFoot: SettingValues['usageAtFoot'] = 'chat', chatId: string | null = null) {
  // Anew each time: what another core answered is forgotten.
  cleanup();
  openLive({ open: openFake });
  const sent = coreOf({ '/api/plan': { agents }, '/api/settings': settings({ values: { ...values, usageAtFoot } }), '/api/stats/course': course });
  render(<Usage chatId={chatId} />);
  inReact(() => void FakeSocket.last.greets([chatLine('c', { adapter: 'codex' })]));
  return { sent, gauge: await screen.findByRole('button', { name: /^Usage/ }) };
}
const seen = (gauge: HTMLElement) => gauge.textContent;

test('one plan stands with its time, that of the open chat, and without a chat the one nearest to its end', async () => {
  const { gauge } = await show([claude, codex]);
  expect([seen(gauge), gauge.title]).toEqual(['30d4%', expect.stringMatching(/^Usage\nCodex: 1 month, 4% used$/)]);
  expect(seen((await show([claude, agent('codex', 'Codex', meter('month', 0.01))], 'chat', 'c')).gauge)).toBe('30d1%');
});

test('those that were chosen, in their order; one that says nothing is left out, and with none only the way in stands there', async () => {
  const old = agent('opencode', 'OpenCode', meter('week', 0.5, { at: now - 30 * day, resetsAt: now - 25 * day }));
  expect(seen((await show([claude, old, codex], ['codex', 'opencode', 'claude'])).gauge)).toBe('4%3%');
  const { gauge } = await show([claude, codex], []);
  expect([seen(gauge), gauge.querySelector('svg') !== null]).toEqual(['', true]);
});

test('a plan near its end that does not stand there is said by a mark and in words; one that is used up says until when', async () => {
  const { gauge } = await show([claude, agent('codex', 'Codex', meter('month', 0.91))], ['claude']);
  expect([gauge.querySelector(':scope > i') !== null, gauge.title.split('\n').at(-1)]).toEqual([true, 'Codex: 1 month, 91% used']);
  const full = await show([agent('codex', 'Codex', meter('5h', 1))], ['codex']);
  expect([seen(full.gauge), full.gauge.title]).toEqual([expect.stringMatching(/^100%until .*\d\d:\d\d/), expect.stringMatching(/Codex: limit reached until/)]);
});

test('a number says its age once that is over ten minutes', async () => {
  expect(seen((await show([agent('codex', 'Codex', meter('5h', 0.4, { at: now - 9 * minute }))])).gauge)).toBe('5h40%');
  expect(seen((await show([agent('codex', 'Codex', meter('5h', 0.4, { at: now - 125 * minute }))])).gauge)).toBe('5h40%2 hours ago');
});

test('the panel: the agent of the chat first, each time in its order with number and reset, the pace, pools under small heads, and who said nothing lately', async () => {
  const pools = agent('antigravity', 'Antigravity', meter('week', 0, { only: 'Gemini models' }), meter('5h', 0.1, { only: 'Gemini models' }), meter('5h', 0, { only: 'Claude and GPT models', resetsAt: null }));
  const old = agent('opencode', 'OpenCode', meter('week', 0.5, { at: now - 30 * day, resetsAt: now - 25 * day }));
  const { gauge } = await show([claude, pools, old, codex], 'chat', 'c');
  await userEvent.click(gauge);
  const panel = within(screen.getByRole('dialog', { name: 'Usage' }));
  await panel.findByText('At this pace: about 8% by the reset');
  expect(panel.getAllByRole('link').map((one) => one.textContent)).toEqual(['Codex', 'Claude', 'Antigravity', 'OpenCode', 'View details']);
  expect(panel.getAllByRole('link').map((one) => decodeURIComponent(one.getAttribute('href')!)), 'each to its own plan').toEqual(['codex', 'claude', 'antigravity', 'opencode', 'codex'].map((id) => `/settings/stats:${id}`));
  expect(panel.getAllByRole('listitem').map((one) => [...one.querySelectorAll('[aria-hidden]')].map((part) => part.textContent).join(' '))).toEqual([
    '30d  4% in 4 days', '5h  2% in 3 hours', '7d  3% in 4 days', '5h  10% in 4 days', '7d  0% in 4 days',
  ]);
  expect(panel.getAllByRole('listitem')[1]!.querySelector('.sr-only')!.textContent).toMatch(/^5 hours, 2% used, starts anew at/);
  expect(panel.getByRole('heading', { name: 'Gemini models' })).toBeTruthy();
  expect(panel.getByText('Claude and GPT models: not used yet')).toBeTruthy();
  expect(panel.getByText(/^OpenCode last said how much is used on/)).toBeTruthy();
});
