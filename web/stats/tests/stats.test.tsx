import { act as inReact, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Stats as Used, Sum } from '../../../protocol/stats.ts';
import { keep } from '../../frame/kept.ts';
import { world } from '../../goals/tests/world.tsx';
import { forgetAnswers } from '../../live/answers.ts';
import { FakeSocket } from '../../live/tests/help.ts';
import { Stats } from '../stats.tsx';

const page = world();
const hour = 3_600_000;
const sum = (share: number | null, more: Partial<Sum> = {}): Sum => ({
  turns: 3, time: 2 * hour, input: 1_000_000, cacheRead: 200_000, cacheWritten: 0, output: 0, share, price: 12, unpriced: 0, byKey: null, warm: 0, cold: 0, lost: { tokens: 0, share: 0, price: 0 }, ...more,
});
const nothing = sum(null, { turns: 0, time: 0, input: 0, cacheRead: 0 });
const today = new Date().toLocaleDateString('sv');
const stats = (more: Partial<Used> = {}): Used => ({
  from: today, to: today, zone: Intl.DateTimeFormat().resolvedOptions().timeZone, total: sum(0.05), own: sum(0.04), helpers: sum(0.01), days: [{ day: today, ...sum(0.05) }],
  projects: [{ projectId: 'p', name: 'cindertrack', ...sum(0.05) }, { projectId: 'q', name: 'tiny', ...sum(0.0002) }], agents: [{ adapter: 'claude', ...sum(0.05) }], models: [], goals: [],
  chats: [{ chatId: 'c', projectId: 'p', title: 'A smoother app', adapter: 'claude', at: 0, helpers: 2, ...sum(0.05) }], chatCount: 1, longest: { chatId: 'c', title: 'A smoother app', time: 2 * hour }, before: null, landed: { rounds: 0, commits: 0, files: 0, added: 0, removed: 0, list: [] },
  meters: [{ adapter: 'claude', said: 0.3, reckoned: 0.05 }], pace: [{ adapter: 'claude', endsAt: null, why: 'lasts' }], ...more,
});
const planOf = (share: number, gone: number, more = {}) => ({
  agents: [{ adapter: 'claude', label: 'Claude', held: [], meters: [{ id: 'seven_day', span: 'week', only: null, share, resetsAt: Date.now() + (1 - gone) * 168 * hour, blocked: false, at: Date.now(), ...more }] }],
});
const show = (said: Used, plan: object = { agents: [] }, at?: string) => {
  page.core([], { '/api/plan': plan });
  const others = fetch;
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => (where.startsWith('/api/stats?') ? Response.json(said) : others(where, how)));
  render(<Stats at={at} />);
  page.shows([]);
};
beforeEach(() => { forgetAnswers(); for (const key of ['stats wish', 'stats before']) keep(key, undefined); });

test('all of it: how much of each plan is used and the way to its tab, then what the work took', async () => {
  show(stats(), planOf(0.83, 0.6));
  await screen.findByRole('table', { name: 'Projects' });
  const tabs = within(screen.getByRole('navigation', { name: 'Usage' })).getAllByRole('link');
  expect(tabs.map((tab) => [tab.textContent, tab.getAttribute('href'), tab.getAttribute('aria-current')])).toEqual([['All', '/settings/stats', 'page'], ['Claude', '/settings/stats%3Aclaude', null]]);
  const fill = screen.getByRole('link', { name: /Claude 83%/ });
  expect([fill.getAttribute('href'), fill.closest('li')!.hasAttribute('data-near-end')]).toEqual(['/settings/stats%3Aclaude', true]);
  expect(screen.getByText('Your own chats 4%, subagents 1%')).toBeTruthy();
  expect(screen.getAllByRole('table'), 'each number in one place').toHaveLength(1);
});

test('without a plan that can be read there are no tabs, whatever the address asks for', async () => {
  show(stats(), undefined, 'nobody');
  await screen.findByRole('table', { name: 'Projects' });
  expect(screen.queryByRole('navigation')).toBe(null);
});

test('a day is opened from the chart by keys or a finger, and there is a way back to the days around it', async () => {
  const days = [2, 1, 0].map((ago) => ({ day: new Date(Date.now() - ago * 24 * hour).toLocaleDateString('sv'), ...sum(0.01) }));
  show(stats({ days }));
  const chart = await screen.findByRole('slider', { name: /by day/ });
  expect(document.getElementById(chart.getAttribute('aria-describedby')!)!.textContent).toBe('Press a day to see it alone');
  chart.focus();
  await userEvent.keyboard('{Home}{Enter}');
  expect((screen.getByRole('radio', { name: 'Day' }) as HTMLInputElement).checked).toBe(true);
  const back = screen.getByRole('button', { name: 'Back: This week' });
  expect(document.activeElement).toBe(back);
  await userEvent.click(back);
  expect((screen.getByRole('radio', { name: 'Week' }) as HTMLInputElement).checked).toBe(true);
  expect(screen.queryByRole('button', { name: /Back/ })).toBe(null);

  const again = await screen.findByRole('slider', { name: /by day/ });
  again.getBoundingClientRect = () => ({ left: 0, width: 200 }) as DOMRect;
  fireEvent.pointerDown(again, { clientX: 100, pointerType: 'touch' });
  fireEvent.pointerLeave(again, { pointerType: 'touch' });
  fireEvent.click(again);
  expect((screen.getByRole('radio', { name: 'Week' }) as HTMLInputElement).checked, 'a tap reads it').toBe(true);
  await userEvent.click(screen.getByRole('button', { name: /^Show .*\d/ }));
  expect((screen.getByRole('radio', { name: 'Day' }) as HTMLInputElement).checked).toBe(true);
});

test('what a key paid is money, and a price nobody knows is said', async () => {
  const byKey = { turns: 3, tokens: 1_200_000, price: 8.42 };
  show(stats({ total: { ...sum(0.05), byKey }, projects: [{ projectId: 'p', name: 'cindertrack', ...sum(0.05), byKey }, { projectId: 'q', name: 'tiny', ...sum(null), byKey: { ...byKey, price: null } }] }));
  expect((await screen.findByText(/Paid by API key/)).textContent).toMatch(/8\.42.*1\.2M tokens/);
  const table = screen.getByRole('table', { name: 'Projects' });
  expect(within(table).getByRole('row', { name: /cindertrack/ }).textContent).toMatch(/5%.*8\.42/);
  expect(within(table).getByRole('row', { name: /tiny/ }).textContent).toContain('price not known');
});

test('every number stands in a table; too little is said to be less, never nothing, and what no key paid is said to be a list price', async () => {
  show(stats());
  const table = await screen.findByRole('table', { name: 'Projects' });
  expect(within(table).getByRole('row', { name: /tiny/ }).textContent).toContain('under 0.1%');
  await userEvent.click(screen.getByRole('radio', { name: 'Chats' }));
  const chats = within(screen.getByRole('table', { name: 'Chats' }));
  expect(chats.getByRole('link', { name: 'A smoother app' }).getAttribute('href')).toBe('/chat/c');
  expect(chats.getByText(/with 2 subagents/), 'they are counted with it').toBeTruthy();
  expect(screen.getByText('at list price')).toBeTruthy();
});

test('the figures stand beside the days before them, and a press on a head sorts by it, the most first', async () => {
  show(stats({ before: { ...sum(0.04, { time: hour, price: 24 }), days: 4, chatCount: 1 }, projects: [
    { projectId: 'p', name: 'cindertrack', ...sum(0.05, { time: hour }) }, { projectId: 'q', name: 'tiny', ...sum(0.02, { time: 5 * hour }) }, { projectId: 'r', name: 'leaf', ...sum(null, { price: null }) },
  ] }));
  await userEvent.click(await screen.findByRole('radio', { name: 'Projects' }));
  expect(screen.getAllByRole('term').slice(0, 4).map((name) => name.parentElement!.textContent!.replaceAll('\u00a0', ' '))).toEqual([
    'Chats10% on the 4 days before', 'Agent time2 hr+100% on the 4 days before', expect.stringMatching(/^Cost.*12.*−50% on the 4 days before$/), 'Tokens1.2M0% on the 4 days before',
  ]);
  const names = () => within(screen.getByRole('table', { name: 'Projects' })).getAllByRole('rowheader').map((cell) => cell.textContent);
  expect(names()).toEqual(['cindertrack', 'tiny', 'leaf']);
  const head = within(screen.getByRole('table', { name: 'Projects' })).getByRole('button', { name: 'Agent time' });
  await userEvent.click(head);
  expect([names(), head.closest('th')!.getAttribute('aria-sort')]).toEqual([['tiny', 'leaf', 'cindertrack'], 'descending']);
  await userEvent.click(head);
  expect(names()[0]).toBe('cindertrack');
  const cost = within(screen.getByRole('table', { name: 'Projects' })).getByRole('button', { name: 'Cost' });
  for (let press = 0; press < 2; press++) { await userEvent.click(cost); expect(names().at(-1), 'what nobody knows stands last').toBe('leaf'); }
});

test('one project alone, and a name looked for in all that used something', async () => {
  show(stats());
  await userEvent.click(await screen.findByRole('radio', { name: 'Projects' }));
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (where: string) => { asked.push(where); return Response.json(stats({ chats: where.includes('find=xyz') ? [] : stats().chats })); });
  inReact(() => void FakeSocket.last.says({ type: 'lists', whole: true, projects: [{ id: 'p', name: 'cindertrack', path: '/p', missing: false }, { id: 'q', name: 'tiny', path: '/q', missing: false }], chats: [], goals: [], gone: [] }));
  await userEvent.click(screen.getByRole('button', { name: /All projects/ }));
  await userEvent.click(await screen.findByRole('menuitemradio', { name: 'tiny' }));
  await waitFor(() => expect(asked.at(-1)).toContain('project=q'));
  expect(screen.queryByRole('radio', { name: 'Projects' }), 'it is one').toBe(null);
  await userEvent.type(screen.getByRole('searchbox'), 'xyz');
  expect(await screen.findByText('Nothing named “xyz” used anything in this time')).toBeTruthy();
  expect(asked.at(-1)).toMatch(/project=q&find=xyz$/);
});

test('it says how many of the older chats are counted, then which are not, then nothing', async () => {
  show(stats({ older: { read: 812, all: 1167, left: 3, agents: [], waits: false } }));
  expect(await screen.findByText(/812 of 1,164 older chats/)).toBeTruthy();
  cleanup();
  forgetAnswers();
  show(stats({ older: { read: 1164, all: 1167, left: 3, agents: [], waits: false } }));
  expect(await screen.findByText('3 older chats are not counted here until you open them')).toBeTruthy();
  cleanup();
  forgetAnswers();
  show(stats({ older: { read: 1167, all: 1167, left: 0, agents: [], waits: false } }));
  await screen.findAllByText('cindertrack');
  expect(screen.queryByText(/older chat/)).toBeNull();
});

test('nothing yet says what will stand there; a day asks for one day; a failure can be tried again', async () => {
  show(stats({ total: nothing, own: nothing, helpers: nothing, days: [], projects: [], agents: [], chats: [], meters: [] }));
  expect(await screen.findByText(/This week: no turn has ended yet/)).toBeTruthy();
  const asked = vi.fn(async () => Response.json({ error: { code: 'failed', text: 'disk is full' } }, { status: 500 }));
  vi.stubGlobal('fetch', asked);
  await userEvent.click(screen.getByRole('radio', { name: 'Day' }));
  expect((await screen.findByRole('alert')).textContent).toContain('disk is full');
  expect(asked.mock.calls.map(([address]: unknown[]) => address)).toContain(`/api/stats?from=${today}&to=${today}`);
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(asked.mock.calls.length).toBeGreaterThan(1);
});

test('no numbers stand under the name of a week or a project they are not of; while one types the last ones stay', async () => {
  show(stats({ total: sum(0.45) }));
  await screen.findByRole('table', { name: 'Projects' });
  vi.stubGlobal('fetch', () => new Promise(() => {}));
  await userEvent.type(screen.getByRole('searchbox'), 'x');
  expect(screen.getByRole('table', { name: 'Projects' })).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Earlier' }));
  expect(screen.queryAllByRole('table')).toEqual([]);
  expect(screen.queryByText(/45%/)).toBe(null);
  expect(screen.getByText('Reading…')).toBeTruthy();
});
