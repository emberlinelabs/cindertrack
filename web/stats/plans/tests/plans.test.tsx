import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Period, PlanHistory } from '../../../../protocol/plan-history.ts';
import type { Plan } from '../../../../protocol/services.ts';
import type { Stats as Used, Sum } from '../../../../protocol/stats.ts';
import { keep } from '../../../frame/kept.ts';
import { world } from '../../../goals/tests/world.tsx';
import { forgetAnswers } from '../../../live/answers.ts';
import { familyOf, measureOf } from '../models.ts';
import { pointAt, stepsOf } from '../plot.tsx';
import { Stats } from '../../stats.tsx';

const page = world();
const [minute, hour, day] = [60_000, 3_600_000, 86_400_000];
const now = Date.now();
type Agent = Plan['agents'][number];
type Line = PlanHistory['meters'][number];

const meter = (id: string, span: Agent['meters'][number]['span'], share: number, more: Partial<Agent['meters'][number]> = {}) => ({ id, span, only: null, share, resetsAt: now + 4 * day + 5 * minute, blocked: false, at: now, ...more });
const agent = (adapter: string, label: string, ...meters: Agent['meters']): Agent => ({ adapter, label, held: [], meters });
const period = (back: number, share: number, more: Partial<Period> = {}): Period => {
  const from = now - 3 * day + hour - back * 7 * day;
  return { from, to: from + 7 * day, share, rose: share, setBack: [], points: [{ at: from + hour, share: 0 }, { at: from + 2 * day, share }], days: [0, share, null], hours: [{ hour: 30, share }], spent: [], ...more };
};
const line = (id: string, only: string | null, periods: Period[], more: Partial<Line> = {}): Line => ({ id, span: 'week', only, ahead: { at: periods[0]!.to, share: 0.6 }, why: 'lasts', periods, ...more });
const sum = (share: number | null, more: Partial<Sum> = {}): Sum => ({ turns: 3, time: 2 * hour, input: 1_000_000, cacheRead: 0, cacheWritten: 0, output: 0, share, price: share && 12, unpriced: 0, byKey: null, warm: 0, cold: 0, lost: { tokens: 0, share: 0, price: 0 }, ...more });
const used = (adapter: string, share: number | null, said = 0): Used => ({
  from: '', to: '', zone: 'UTC', total: sum(share), own: sum(share), helpers: sum(null, { turns: 0 }), days: [], agents: [{ adapter, ...sum(share) }], models: [], goals: [], chats: [], chatCount: 1, longest: null, before: null,
  projects: [{ projectId: 'p', name: 'aurora', ...sum(share) }], landed: { rounds: 0, commits: 0, files: 0, added: 0, removed: 0, list: [] }, meters: share === null ? [] : [{ adapter, said, reckoned: share }], pace: [],
});
let asks: URLSearchParams[] = [];
function show(agents: Agent[], histories: Record<string, PlanHistory>, at = agents[0]!.adapter, asked: Plan['asked'] = [], uses: Used = used(at, null)) {
  asks = [];
  const sent = page.core([], { '/api/plan': { agents, asked }, 'POST /api/plan/claude': { agents, asked }, ...Object.fromEntries(Object.entries(histories).map(([adapter, history]) => [`/api/stats/plan?adapter=${adapter}`, history])) });
  const others = fetch;
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => (where.startsWith('/api/stats?') ? (asks.push(new URLSearchParams(where.split('?')[1])), Response.json(uses)) : others(where, how)));
  render(<Stats at={at} />);
  page.shows([]);
  return sent;
}
beforeEach(() => { forgetAnswers(); for (const key of ['stats how', 'plan view claude', 'plan view opencode', 'plan pool antigravity']) keep(key, undefined); });

const spent = [{ day: 0, model: 'claude-opus-5-6', tokens: 900, price: 2000 }, { day: 1, model: 'claude-opus-5-5', tokens: 500, price: 1000 }, { day: 1, model: 'claude-haiku-5-5', tokens: 100, price: 0.02 }, { day: 1, model: 'claude-new-9', tokens: 50, price: null }];
const claude = agent('claude', 'Claude', meter('five_hour', '5h', 0.2, { resetsAt: now + 2 * hour + minute }), meter('seven_day', 'week', 0.051), meter('seven_day_fable', 'week', 0.9, { only: 'fable' }));
const ofClaude: PlanHistory = {
  meters: [
    line('seven_day', null, [period(0, 0.051, { rose: 0.851, setBack: [{ at: now - 5 * hour, from: 0.8, to: 0 }], days: [0.4, 0.4, -0.749], spent }), period(1, 0.7)]),
    line('seven_day_fable', 'fable', [period(0, 0.9)], { ahead: null, why: 'early' }),
  ],
  windows: [{ only: null, last: [{ to: now - 9 * hour, share: 0.4 }, { to: now + hour, share: 0.85 }] }],
};

test('the provider the address names, and its meters in words', async () => {
  show([agent('codex', 'Codex', meter('30d', 'month', 0.1)), { ...claude, plan: 'Claude Max' }], { claude: ofClaude }, 'claude');
  expect((await within(await screen.findByRole('navigation')).findByRole('link', { current: 'page' })).textContent).toBe('Claude');
  expect(screen.getByText('Claude Max')).toBeTruthy();
  const rows = within(screen.getByText('Claude Max').closest<HTMLElement>('.plan-card')!).getAllByRole('listitem').slice(0, 3).map((row) => row.textContent);
  expect(rows).toEqual([expect.stringMatching(/^Current 5-hour window20%Resets .*, in 2 hours/), expect.stringMatching(/^This week, all models5\.1%/), expect.stringMatching(/^This week, Fable90%/)]);
});

test('a week: where it leads, each day by pointer and keys, where it was set back, and every week in a table that chooses it', async () => {
  show([claude], { claude: ofClaude }, 'claude', [], used('claude', 0.03, 0.051));
  expect(await screen.findByText('At this pace: about 60% by the reset')).toBeTruthy();
  expect(screen.getByText(/set the meter back at .*, from 80% to 0%/)).toBeTruthy();
  const chart = screen.getByRole('slider', { name: /^This week: At this pace/ });
  chart.getBoundingClientRect = () => ({ left: 0, width: 700 }) as DOMRect;
  fireEvent.pointerMove(chart, { clientX: 150, pointerType: 'mouse' });
  expect(chart.getAttribute('aria-valuetext'), 'two models of one name are one').toMatch(/^Day 2, .*\+40%, \$1,000\.02.*, Opus \$1,000.*, Haiku \$0\.02/);
  fireEvent.pointerMove(chart, { clientX: 650, pointerType: 'mouse' });
  expect(chart.getAttribute('aria-valuetext'), 'a day that has not begun says nothing').toMatch(/^Day 3, .*-74\.9%$/);
  chart.parentElement!.querySelector('.drawn')!.getBoundingClientRect = () => ({ bottom: 200 }) as DOMRect;
  fireEvent.pointerMove(chart, { clientX: 150, clientY: 100, pointerType: 'mouse' });
  expect(screen.getByText(/:\d\d.*, 0% used$/), 'on the curve it is that point of it: a reading holds until the next').toBeTruthy();
  fireEvent.pointerMove(chart, { clientX: 650, clientY: 100, pointerType: 'mouse' });
  expect(screen.getByText(/:\d\d.*, 5\.1% used$/), 'behind its end it is the last word').toBeTruthy();
  fireEvent.pointerMove(chart, { clientX: 150, clientY: 205, pointerType: 'mouse' });
  expect(screen.getByText(/:\d\d.*, 0% used$/), 'a curve at nothing lies on the edge, and is met from below too').toBeTruthy();
  fireEvent.pointerMove(chart, { clientX: 150, clientY: 250, pointerType: 'mouse' });
  expect(screen.getByText(/^Day 2, .*\+40%/), 'on the bars it is the day').toBeTruthy();
  fireEvent.keyDown(chart, { key: 'Home' });
  expect(chart.getAttribute('aria-valuenow')).toBe('1');

  // What used it stands under the cards, of the period that is looked at and of no other agent.
  const listed = await screen.findByRole('table', { name: 'Projects' });
  expect(within(listed).getByRole('row', { name: /aurora/ }).textContent).toContain('3%');
  expect(screen.getByText(/^Claude says 5\.1% of the plan is used: 3% by CinderTrack/)).toBeTruthy();
  expect(screen.getByRole('status').textContent).toMatch(/^This week, /);
  expect(Object.fromEntries(asks.at(-1)!)).toEqual({ adapter: 'claude', meter: 'seven_day', begins: String(ofClaude.meters[0]!.periods[0]!.from) });

  const table = screen.getByRole('table', { name: 'Weekly usage history' });
  expect(within(table).getAllByRole('row')[1]!.textContent, 'by all that it rose: what was set back was used too').toMatch(/running5\.1%\$3,000\.02.*35\.25/);
  await userEvent.click(within(table).getByRole('cell', { name: '5.1%' }));
  await userEvent.click(within(table).getByRole('cell', { name: '70%' }));
  expect(screen.getByText(/: 70% used$/), 'the whole line is pressed, not its name alone').toBeTruthy();
  await userEvent.click(within(table).getAllByRole('button')[0]!);
  expect(screen.queryByText(/: 70% used$/)).toBeNull();
  await userEvent.click(within(table).getAllByRole('button')[1]!);
  expect(screen.getByText(/: 70% used$/)).toBeTruthy();
  await waitFor(() => expect(asks.at(-1)!.get('begins')).toBe(String(ofClaude.meters[0]!.periods[1]!.from)));
  expect((await screen.findByRole('status')).textContent, 'the choice of the history is the only one').toMatch(/^Week, /);
  await userEvent.click(screen.getByRole('button', { name: 'How this is measured' }));
  expect(screen.getByText(/^The meters are the provider’s own numbers/)).toBeTruthy();
  expect(screen.getByText(/^50 tokens of models without a known price/)).toBeTruthy();
});

test('a month that is reckoned from the credits the person named says so, and is not taken for the word of the provider', async () => {
  const copilot = { ...agent('copilot', 'GitHub Copilot', meter('month', 'month', 0.2113)), plan: 'Copilot Enterprise' };
  const history = { meters: [line('month', null, [period(0, 0.2113)], { span: 'month' })], windows: [] };
  show([copilot], { copilot: history }, 'copilot', [{ adapter: 'copilot', on: true, at: null, trouble: null, credits: { month: 3900, used: 824.04 } }]);
  expect(await screen.findByText('824 of 3,900 credits, reckoned from your chats here')).toBeTruthy();
  await userEvent.click(await screen.findByRole('button', { name: 'How this is measured' }));
  expect(screen.getByText(/^824 used this month by your chats here/)).toBeTruthy();
  expect(screen.queryByText(/own numbers/)).toBeNull();
});

test('a plan that ends too soon says when; where nobody can say whether it lasts, it is said why', async () => {
  const running = period(0, 0.8);
  show([claude], { claude: { meters: [line('seven_day', null, [running], { ahead: { at: running.to - 47 * hour, share: 1 }, why: null })], windows: [] } });
  expect((await screen.findByText(/it ends/)).textContent).toMatch(/^At this pace it ends .*, 1.day 23.hr before it starts anew\./);
  cleanup();
  forgetAnswers();
  show([claude], { claude: { meters: [line('seven_day', null, [running], { ahead: null, why: 'early' })], windows: [] } });
  expect(await screen.findByText(/too early to say whether the plan lasts/)).toBeTruthy();
});

test('by the hour; and a time that does not suit the provider is not offered', async () => {
  show([claude], { claude: ofClaude });
  await userEvent.click(await screen.findByRole('radio', { name: 'Hourly' }));
  const chart = screen.getByRole('slider', { name: /^Hourly usage: At this pace/ });
  chart.getBoundingClientRect = () => ({ left: 0, width: 168 }) as DOMRect;
  fireEvent.pointerDown(chart, { clientX: 30.5, pointerType: 'touch' });
  fireEvent.pointerLeave(chart, { pointerType: 'touch' });
  expect(chart.getAttribute('aria-valuetext'), 'a tap stays read').toMatch(/\+5\.1%$/);
  expect(screen.queryByRole('radio', { name: 'Monthly' })).toBeNull();
});

test('pools are chosen one at a time; what has no price stands in tokens', async () => {
  const pools = ['Gemini', 'Claude and GPT'];
  const plan = agent('antigravity', 'Antigravity', ...pools.map((only, at) => meter(`${only}:7d`, 'week', 0.1 + at / 2, { only })));
  show([plan], { antigravity: { meters: pools.map((only, at) => line(`${only}:7d`, only, [period(0, 0.1 + at / 2, { spent: [{ day: 0, model: 'gemini-helium', tokens: 2_000_000, price: null }] })])), windows: [] } });
  await screen.findByRole('table', { name: /week/i });
  expect(await screen.findByText(/^Antigravity does not say how many tokens its plan holds.*1M tokens in 2.hr/)).toBeTruthy();
  expect(screen.getByText('10%', { selector: '.plan-now b' })).toBeTruthy();
  expect(screen.queryByText('60%', { selector: '.plan-now b' })).toBeNull();
  expect(screen.getAllByText(/^2M$/).length).toBeGreaterThan(0);
  expect(document.body.textContent).not.toMatch(/\$/);
  await userEvent.click(screen.getByRole('radio', { name: 'Claude and GPT' }));
  expect(screen.getByText('60%', { selector: '.plan-now b' })).toBeTruthy();
});

test('it is read anew no more often than the house allows, a refusal says why, and a plan without a reset has no history yet', async () => {
  const old = { ...claude, meters: claude.meters.map((one) => ({ ...one, at: now - 6 * minute })) };
  const sent = show([old], { claude: { meters: [], windows: [] } }, 'claude', [{ adapter: 'claude', on: true, at: null, trouble: 'too many requests' }]);
  expect(await screen.findByText(/^No history yet/)).toBeTruthy();
  expect(screen.getByText(/too many requests/)).toBeTruthy();
  await waitFor(() => expect(asks.at(-1)!.get('from')).toBeTruthy());
  expect((await screen.findByRole('status')).textContent, 'without periods it is days, and says so').toBe('Last 30 days');
  await userEvent.click(screen.getByRole('button', { name: 'Read again' }));
  expect(sent).toEqual([{ method: 'POST', where: '/api/plan/claude', body: { on: true } }]);
});
test('what was just read cannot be asked for again', async () => {
  show([claude], { claude: ofClaude }, 'claude', [{ adapter: 'claude', on: true, at: null, trouble: null }]);
  expect((await screen.findByRole('button', { name: /^Just read/ })).getAttribute('aria-disabled')).toBe('true');
});

test('names, colours and lines', () => {
  expect(['Opus 5.6', 'claude-opus-5-1-20260101', 'GPT-6.2-Sol', 'gemini-helium'].map(familyOf)).toEqual(['Opus', 'Opus', 'GPT-6.2-Sol', 'gemini-helium']);
  const many = line('w', null, [period(0, 0.1, { spent: ['e', 'a'].map((model) => ({ day: 0, model, tokens: 5, price: 1 })) }), period(1, 0.1, { spent: ['a', 'b', 'c', 'd'].map((model, at) => ({ day: at, model, tokens: 1, price: 1 })) })]);
  const { partsOf } = measureOf(many, (model) => model);
  expect(partsOf(many.periods[0]!.spent), 'the fifth has no colour, and the first keeps its own').toEqual([{ name: 'a', hue: 0, value: 1 }, { name: '', hue: null, value: 1 }]);
  expect(stepsOf([{ at: 10 * hour, share: 0.5 }], 0, 100 * hour)).toBe('M0 100H10.00V50.00');
  expect(stepsOf([{ at: 50 * hour, share: 0.5 }], 0, 100 * hour), 'nobody knows how it got there').toBe('M50.00 50.00H50.00V50.00');
  expect(pointAt([{ at: 10 * hour, share: 0.5 }], 4 * hour, 0), 'read as it is drawn').toEqual({ at: 4 * hour, share: 0 });
  expect(pointAt([{ at: 50 * hour, share: 0.5 }], 4 * hour, 0), 'nothing is drawn there: the first word').toEqual({ at: 50 * hour, share: 0.5 });
  expect(pointAt([{ at: 10 * hour, share: 0.8 }, { at: 20 * hour, share: 0 }, { at: 40 * hour, share: 0.1 }], 30 * hour, 0), 'after it was set back').toEqual({ at: 30 * hour, share: 0 });
});
