import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test } from 'vitest';
import type { Flow } from '../../../protocol/stats.ts';
import { world } from '../../goals/tests/world.tsx';
import { agentsOf, all } from '../agents.ts';
import { axisOf } from '../axis.ts';
import { FlowCosts, FlowSteps, FlowSums } from '../views.tsx';

const page = world();
const minute = 60_000;
const start = new Date(2026, 11, 24, 10).getTime();
const at = (minutes: number) => start + minutes * minute;
const turn = (chatId: string, from: number, to: number, more: object = {}): Flow['turns'][number] => ({ id: `${chatId}${from}`, chatId, asked: `Ask ${chatId}`, from: at(from), to: at(to), how: 'done', model: null, tokens: 1000, share: null, price: null, byKey: false, ...more });
const flow: Flow = {
  at: at(60), whole: true, next: null, asks: [{ id: 'q', chatId: 'c', kind: 'question', from: at(44), to: at(48), by: 'person' }],
  chats: [{ chatId: 'c', parentChatId: null, title: 'Lead', adapter: 'claude', model: null, role: null, from: at(0), said: null }, ...['slow', 'quick'].map((chatId) => ({ chatId, parentChatId: 'c', title: chatId, adapter: 'codex', model: null, role: null, from: at(5), said: null }))],
  turns: [turn('c', 0, 50, { share: 0.03 }), turn('slow', 5, 40, { share: 0.01, tokens: 5000 }), turn('quick', 5, 20, { price: 2, tokens: 10 })],
  acts: [
    { id: 'w', chatId: 'c', turnId: null, parent: null, kind: 'other', text: 'mcp__cindertrack__helper_wait', state: 'ok', from: at(6), to: at(40) },
    { id: 't', chatId: 'slow', turnId: null, parent: null, kind: 'run', text: 'npm test', state: 'failed', from: at(10), to: at(30) },
    { id: 'r', chatId: 'slow', turnId: null, parent: null, kind: 'read', text: '/w/a.ts', state: 'ok', from: at(31), to: at(31) + 200 },
  ],
};
const agents = agentsOf(flow, all, flow.at, new Set());
const axis = axisOf({ from: at(0), to: at(50) }, agents.flatMap(({ worked }) => worked));

test('under the lanes: what the time was spent on, and the way to the end over whoever was waited for', async () => {
  page.core([]);
  const picked: string[] = [];
  render(<FlowSums agents={agents} picked={null} axis={axis} now={flow.at} onPick={(key) => picked.push(key)} />);
  const split = screen.getByRole('region', { name: 'Where the time went' });
  expect([...split.querySelectorAll('dl > div')].map(({ textContent }) => textContent)).toEqual(['Thinking and writing25 min 52%', 'Tools20 min 40%', 'Waited for you4 min 8%']);
  expect(within(split).getByText('waited for you 1 time, the longest 4 min')).toBeTruthy();
  const path = screen.getByRole('region', { name: 'What decided the end' });
  expect(within(path).getAllByRole('listitem').map(({ textContent }) => textContent)).toEqual(['Lead5 min', 'slowHeld it up most35 min', 'Lead4 min', 'Waited for you4 min', 'Lead2 min']);
  expect(within(path).getByText('A quicker subagent on this way would have saved 20 min at most.')).toBeTruthy();
  await userEvent.click(within(path).getByRole('button', { name: 'slow' }));
  expect(picked).toEqual(['slow']);
});

test('the steps: each with its length, the slowest says so, and only those of a kind when one asks for them', async () => {
  page.core([]);
  render(<FlowSteps agents={agents} axis={axis} now={flow.at} isLive={false} />);
  const lines = () => screen.getAllByRole('listitem').map(({ textContent }) => textContent);
  expect(lines()).toHaveLength(3);
  expect(lines()[0]).toContain('npm test');
  expect(lines()[0]).toContain('Slowest');
  await userEvent.click(screen.getByRole('radio', { name: 'Over 10 sec 2' }));
  expect(lines()).toHaveLength(2);
  await userEvent.click(screen.getByRole('radio', { name: 'Failed 1' }));
  expect(screen.getByRole('link', { name: /npm test/ }).getAttribute('href')).toBe('/chat/c/agent?path=slow&at=t');
});

test('what each turn used, of the plan, in money or in tokens; one that does not say it is told of', async () => {
  page.core([]);
  render(<FlowCosts agents={agents} />);
  const lines = () => screen.getAllByRole('listitem').map((one) => one.querySelector('b:last-child')!.textContent);
  expect(lines()).toEqual(['Most3%', '1%', '–']);
  expect(screen.getByText('1 turn does not say it and is missing in the sum.')).toBeTruthy();
  await userEvent.click(screen.getByRole('radio', { name: 'Tokens' }));
  expect(lines()).toEqual(['1K', 'Most5K', '10']);
});
