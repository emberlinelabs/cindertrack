import { act as inReact, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Flow as Said, FlowAct } from '../../../protocol/stats.ts';
import type { ChatLine } from '../../../protocol/wire.ts';
import { keep } from '../../frame/kept.ts';
import { goalLine } from '../../goals/tests/help.ts';
import { world } from '../../goals/tests/world.tsx';
import { chatLine, FakeSocket } from '../../live/tests/help.ts';
import { Flow } from '../flow.tsx';

const page = world();
beforeEach(() => { for (const of of ['c', 'g']) for (const what of ['agent', 'part']) keep(`flow ${what} ${of}`, undefined); });
const minute = 60_000;
// At noon: just after midnight what happened would lie on two days, with a line for each.
vi.setSystemTime(new Date().setHours(12, 0, 0, 0));
const start = Date.now() - 100 * minute;
type Turn = Said['turns'][number];
const act = (id: string, from: number, to: number | null, more: Partial<FlowAct> = {}): FlowAct => ({ id, chatId: 'c', turnId: 't1', parent: null, kind: 'run', text: `cmd ${id}`, state: to === null ? 'running' : 'ok', from: start + from * minute, to: to === null ? null : start + to * minute, ...more });
const chat = (chatId: string, title: string, more: Partial<Said['chats'][number]> = {}): Said['chats'][number] => ({ chatId, title, parentChatId: chatId === 'c' ? null : 'c', adapter: 'claude', model: null, role: null, from: start, said: null, ...more });
const turn = (id: string, chatId: string, from: number, to: number | null, more: Partial<Turn> = {}): Turn => ({ id, chatId, asked: 'Measure the fire ring again', byKey: false, from: start + from * minute, to: to === null ? null : start + to * minute, how: to === null ? 'running' : 'done', model: null, tokens: 9000, share: 0.012, price: null, ...more });
const show = (more: Partial<Said>, lines: ChatLine[] = []) => {
  const said: Said = { at: start + 100 * minute, chats: [chat('c', 'App')], turns: [turn('t1', 'c', 0, 100)], acts: [], asks: [], whole: true, next: null, ...more };
  const answers: Record<string, unknown> = { '/api/chats/c/flow': () => said };
  page.core([], answers);
  render(<Flow chatId="c" />);
  inReact(() => void FakeSocket.last.opens().says({ type: 'lists', whole: true, projects: [], chats: [chatLine('c'), ...lines], goals: [], gone: [] }));
  return answers;
};
const agents = () => within(screen.getByRole('list', { name: 'Agents' })).getAllByRole('listitem');
const log = (name: string) => within(screen.getByRole('region', { name }));
const entries = (name: string) => log(name).getAllByRole('listitem').map((line) => line.textContent!.replace(/^\d\d:\d\d\s[AP]M/, ''));

const withHelper: Partial<Said> = {
  chats: [chat('c', 'App'), chat('h', 'odd-days', { said: '**No** `faults` found', adapter: 'codex' })],
  turns: [turn('t1', 'c', 0, 100), turn('t9', 'h', 70, 90, { asked: 'Read it', byApp: true, tokens: 1000, share: null })],
  acts: [act('long', 0, 20), act('bad', 30, 50, { state: 'failed' }), act('edit', 71, 72, { chatId: 'h', turnId: 't9', kind: 'change', text: '/x/ring.tsx', added: 24, removed: 1 })],
  asks: [{ id: 'q', chatId: 'c', kind: 'question', from: start + 60 * minute, to: start + 66 * minute, by: 'person', said: 'per screen' }],
};

test('each agent has a line with its time, its lane in words, how it ended and what it used; the head has it all together', async () => {
  show(withHelper);
  expect(await screen.findByText('2 agents')).toBeTruthy();
  expect(screen.getByText(/^10K tokens$/), 'told once for both').toBeTruthy();
  expect(screen.getByText('1.2% of the week')).toBeTruthy();
  const [app, helper] = agents().map((line) => line.textContent!.replaceAll('\u00a0', ' '));
  expect(app).toMatch(/App94 minworked 94 min, waited for you 6 min, 1 faileddone9K/);
  expect(helper).toMatch(/odd-days20 minworked 20 mindone: No faults found1K/);
});

test('the log has everybody, the newest first, and every line leads to its place in the talk', async () => {
  show(withHelper);
  await screen.findByText('2 agents');
  const links = log('Everyone').getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')]);
  expect(links).toEqual([
    ['App is done', '/chat/c'], ['odd-days is done', '/chat/c/agent?path=h'], ['odd-days: Edited ring.tsx', '/chat/c/agent?path=h&at=edit'], ['odd-days: Asked by App', '/chat/c/agent?path=h&at=t9'],
    ['You answered: per screen', '/chat/c?at=ask%3Aq'], ['Got an error from cmd bad failed', '/chat/c?at=bad'], ['Ran cmd long', '/chat/c?at=long'], ['You asked: Measure the fire ring again', '/chat/c?at=t1'],
  ]);
  expect(entries('Everyone')[2]).toBe('odd-days: Edited ring.tsx+24 −1');
});

test('one without a chat leads to its own page, and so do its acts and the act that called it', async () => {
  show({ acts: [act('own', 10, 60, { kind: 'helper', text: 'Looks around' }), act('in', 20, 30, { parent: 'own', kind: 'read', text: '/x/a.ts' })] });
  await screen.findByText('2 agents');
  const links = log('Everyone').getAllByRole('link').map((link) => link.getAttribute('href'));
  const its = '/chat/c/agent?path=act%3Aown';
  expect(links).toEqual(['/chat/c', its, `${its}&at=in`, its, '/chat/c?at=t1']);
  await userEvent.click(screen.getByRole('button', { name: 'Looks around' }));
  expect(log('Looks around').getByRole('link', { name: 'Open chat' }).getAttribute('href')).toBe(its);
});

test('a press on an agent shows its own log as it came, one filter narrows it, a second press shows everyone', async () => {
  show(withHelper);
  await userEvent.click(await screen.findByRole('button', { name: 'App' }));
  expect(entries('App').map((text) => text.replaceAll('\u00a0', ' '))).toEqual(['You asked: Measure the fire ring again', 'Ran cmd long20 min', 'Got an error from cmd bad failed20 min', 'You answered: per screenwaited 6 min', 'App is done94 min']);
  expect(log('App').getByRole('link', { name: 'Open chat' }).getAttribute('href')).toBe('/chat/c');
  await userEvent.click(log('App').getByRole('radio', { name: 'Failed 1' }));
  expect(entries('App')).toHaveLength(1);
  await userEvent.click(screen.getByRole('button', { name: 'App' }));
  expect(screen.getByRole('region', { name: 'Everyone' })).toBeTruthy();
});

test('one that works can be stopped from here, says what it does, and whoever called it waits for it', async () => {
  const helper = { state: 'running', place: null, beganAt: start, asks: null, endedAt: null, how: null, name: 'odd-days', goalId: null, role: null } as const;
  show({ ...withHelper, turns: [turn('t1', 'c', 0, 10), turn('t9', 'h', 70, null, { asked: 'Read it', byApp: true })], acts: [], asks: [] }, [chatLine('h', { parentChatId: 'c', state: 'working', since: start, doing: { kind: 'run', text: 'npm test' }, context: { used: 11, size: 100 }, helper })]);
  await screen.findByText('2 agents');
  const [app, odd] = agents();
  expect(app!.textContent).toContain('waits for 1 subagent');
  expect(within(odd!).getByText('npm test')).toBeTruthy();
  expect(within(odd!).getByText('context 11%')).toBeTruthy();
  await userEvent.click(within(odd!).getByRole('button'));
  await userEvent.click(log('odd-days').getByRole('button', { name: 'Stop' }));
  expect(page.actions()).toEqual([{ type: 'stop', chatId: 'h', since: start }]);
});

test('up and down go from agent to agent', async () => {
  show(withHelper);
  (await screen.findByRole('button', { name: 'App' })).focus();
  await userEvent.keyboard('{ArrowDown}{Enter}');
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'odd-days' }));
  expect(screen.getByRole('region', { name: 'odd-days' })).toBeTruthy();
});

test('this turn, an earlier one or the whole chat; what the app told the agent is never a wish of the person', async () => {
  show({ turns: [turn('t1', 'c', 0, 10, { asked: 'The person wants you to go on with the goal "Faster". Still wanted: tests.', byApp: true }), turn('t2', 'c', 20, 30, { asked: 'Something an older CinderTrack said', byApp: true }), turn('t3', 'c', 40, 50)], acts: [act('a', 1, 2), act('b', 41, 42)] });
  await userEvent.click(await screen.findByRole('button', { name: /^This turn/ }));
  expect(screen.queryByText(/The person wants|Something an older/)).toBeNull();
  await userEvent.click(screen.getByRole('menuitemradio', { name: /You told the agent to go on/ }));
  expect(entries('Everyone').some((text) => text.includes('cmd a'))).toBe(true);
  expect(entries('Everyone').some((text) => text.includes('cmd b'))).toBe(false);
  await userEvent.click(screen.getByRole('button', { name: /^You told the agent to go on/ }));
  await userEvent.click(screen.getByRole('menuitemradio', { name: 'Whole chat' }));
  expect(log('Everyone').getAllByRole('radio').map((one) => one.closest('label')!.textContent)).toEqual(['All 6', 'Commands 2']);
  expect(screen.queryByText(/The person wants|Something an older/)).toBeNull();
});

test('what was only looked at is one line that opens; thousands are shown a hundred at a time', async () => {
  show({ acts: [...Array.from({ length: 12 }, (_, n) => act(`r${n}`, n, n + 0.1, { kind: 'read', text: `/p/${n}.ts` })), ...Array.from({ length: 5000 }, (_, n) => act(`a${n}`, 20 + n / 100, 20 + n / 100 + 0.001))] });
  await screen.findByText('1 agent');
  expect(entries('Everyone')).toHaveLength(100);
  await userEvent.click(screen.getByRole('button', { name: '4,903 more' }));
  expect(entries('Everyone')).toHaveLength(300);
  await userEvent.click(screen.getByRole('button', { name: 'App' }));
  await userEvent.click(screen.getByRole('button', { name: '4,903 earlier' }));
  expect(entries('App')).toHaveLength(300);
}, 20_000);

test('a gathered line opens to what it holds', async () => {
  show({ acts: Array.from({ length: 4 }, (_, n) => act(`r${n}`, n, n + 0.1, { kind: 'read', text: `/p/${n}.ts` })) });
  await userEvent.click(await screen.findByRole('button', { name: 'Read 0.ts and 3 more' }));
  expect(screen.getByRole('link', { name: 'Read 2.ts' }).getAttribute('href')).toBe('/chat/c?at=r2');
});

test('nothing yet says what will stand here', async () => {
  show({ turns: [] });
  expect(within(await screen.findByRole('heading', { name: 'Nothing has happened yet' }).then((head) => head.parentElement!)).getByText(/stands here/)).toBeTruthy();
});

test('the flow of a goal has the chats that worked on it with their roles, and what a key paid', async () => {
  page.core([], { '/api/goals/g/flow': {
    at: start + minute, asks: [], whole: true, next: null, chats: [chat('c', 'C', { role: 'maker' }), chat('r', 'R', { role: 'reader' })],
    turns: [turn('t1', 'c', 0, 1, { share: null }), turn('t1', 'r', 0.5, 1, { byKey: true, share: null, price: 2.5 })], acts: [act('mine', 0, 1), act('theirs', 0.5, 1, { chatId: 'r' })],
  } satisfies Said });
  render(<Flow chatId="c" path="g" />);
  inReact(() => void FakeSocket.last.opens().says({ type: 'lists', whole: true, projects: [], chats: [chatLine('c')], goals: [goalLine('g', { title: 'Fire ring', leadChatId: 'c' })], gone: [] }));
  expect(await screen.findByText('Of the goal Fire ring')).toBeTruthy();
  expect(agents().map((line) => /read it/.test(line.textContent!))).toEqual([false, true]);
  expect(screen.getByRole('button', { name: /^Whole goal/ })).toBeTruthy();
  expect(screen.getByText(/2\.50/)).toBeTruthy();
  expect(screen.getByText('cmd theirs').closest('a')!.getAttribute('href')).toBe('/chat/c/agent?path=r&at=theirs');
});
