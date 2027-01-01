import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import type { GoalLine } from '../../../protocol/goals.ts';
import { chatLine, FakeSocket } from '../../live/tests/help.ts';
import { useKept } from '../../frame/kept.ts';
import { here } from '../../live/here.ts';
import { placeNow } from '../../frame/place.ts';
import type { Agents } from '../../../protocol/services.ts';
import { draftKey } from '../../schedules/draft.ts';
import { forgetAnswers } from '../../live/answers.ts';
import { agent, keepsSettings, settings, values } from '../../settings/tests/help.ts';
import { GoalMention } from '../goal-line.tsx';
import { GoalMenu } from '../goal-menu.tsx';
import { GoalBody } from '../goal-page.tsx';
import { LandBar } from '../land-bar.tsx';
import { ProofList } from '../proof-list.tsx';
import { ChatGoals } from '../panel.tsx';
import { nameIn } from '../names.ts';
import { goal, goalLine, proof, turn } from './help.ts';
import { world } from './world.tsx';

const page = world();
const question = { id: 'q1', text: 'Reordering gets more than 1 second slower, is that all right?', options: ['Yes', 'Keep it as it was'] };
const asks = goalLine('asks', { state: 'needs-you', title: 'The list redraws less', question, changedAt: Date.now() - 6 * 60_000 });
const ready = goalLine('ready', { state: 'ready', title: 'The fire ring runs evenly', round: 2, used: 0.012, known: [{ kind: 'tests', ok: true }] });
const lands = { key: 'land.merge-push.after', values: { branch: 'next/ring', into: 'custom', server: 'origin/custom', after: 'npm run build' }, text: 'Merge into custom, push, build, then clear the worktree.', seen: 'as it stands' };
const opened = goal('ready', {
  ...ready, wish: 'Every frame has to take under 17 ms.', lands,
  proofs: [proof('tests', { round: 2, command: 'npm test', text: 'ℹ pass 12558' }), proof('missing', { round: 2, ok: false, text: 'Not tried on a real iPhone' })],
  files: [{ path: 'src/home/ring.test.tsx', added: 187, removed: 6 }, { path: 'src/home/ring.tsx', added: 41, removed: 19 }],
  turns: [turn('c', { took: 42 * 60_000, used: 0.007 })],
});
const button = (name: string | RegExp) => screen.queryByRole('button', { name });
/** Of all the answers this one is the act that is due. */
const isDue = (name: string | RegExp) => button(name)!.dataset.due !== undefined;
const press = async (name: string | RegExp) => userEvent.click(button(name)!);

test('the goals of a chat: what needs you first, answered in its place, and no landing in a list', async () => {
  page.core([]);
  render(<ChatGoals chatId="c" />);
  page.shows([goalLine('works', { title: 'Measure again', doing: { kind: 'run', text: 'npm test' } }), ready, asks, goalLine('done', { state: 'done', title: 'Opens faster' })]);
  expect(screen.getAllByRole('heading', { level: 3 }).map((head) => head.textContent)).toEqual(['Awaiting decision 1', 'Ready for review 1of the week', 'Working 1', 'Done 1']);
  await screen.findByText(/3\.1%.*of the week's plan, stops to ask at 8%/);
  expect(screen.getByText('Level: Thorough')).toBeTruthy();
  expect(screen.getByText('npm test').parentElement!.textContent).toBe('runs npm test');
  expect(button(/Merge|Commit|PR/)).toBe(null);
  expect(screen.getByRole('link', { name: /The list redraws less/ }).textContent).toMatch(/6.min/);

  await press('Yes');
  expect(page.actions()).toEqual([{ type: 'goal-answer', goalId: 'asks', questionId: 'q1', text: 'Yes' }]);
  await page.answers();
  page.tells([{ ...asks, state: 'working', question: null }]);
  expect(screen.getByText('You answered: Yes'), 'a wrong press stays in view').toBeTruthy();
});

test('an answer in own words; one that was not sent keeps what was written and says why', async () => {
  page.core([]);
  render(<ChatGoals chatId="c" />);
  page.shows([asks]);
  await userEvent.type(screen.getByRole('textbox'), 'Only half a second slower{Enter}');
  expect(page.actions()).toMatchObject([{ type: 'goal-answer', text: 'Only half a second slower' }]);
  await page.answers({ code: 'goal-state', text: 'This goal asks nothing' });
  expect(screen.getByRole('alert').textContent).toContain('This goal asks nothing');
  expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('Only half a second slower');
});

test('words typed for one question are not sent as the answer to the next', async () => {
  page.core([]);
  render(<ChatGoals chatId="c" />);
  page.shows([asks]);
  await userEvent.type(screen.getByRole('textbox'), 'Only half');
  page.tells([{ ...asks, question: { id: 'q2', text: 'Run this command?', options: ['Agree', 'No'] } }]);
  expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('');
  await press('Agree');
  expect(page.actions()).toEqual([{ type: 'goal-answer', goalId: 'asks', questionId: 'q2', text: 'Agree' }]);
});

test('the pictures of a question open by themselves with the answers below; one that cannot be shown is named', async () => {
  const picture = (name: string, bytes = 9) => ({ name, mime: 'image/png', path: `/w/${name}`, bytes });
  page.core([]);
  render(<ChatGoals chatId="c" />);
  page.shows([{ ...asks, question: { ...question, pictures: [picture('a.png'), picture('lost.png', 0)] } }]);
  const window = within(await screen.findByRole('dialog', { name: question.text }));
  expect(window.getByText('This picture cannot be shown: /w/lost.png')).toBeTruthy();
  await userEvent.click(window.getByRole('button', { name: 'Yes' }));
  expect(page.actions()).toEqual([{ type: 'goal-answer', goalId: 'asks', questionId: 'q1', text: 'Yes' }]);
});

test('a question that goes on by itself says with what and when, its recommendation is the one that is due, and "wait for me" stops it', async () => {
  page.core([]);
  render(<ChatGoals chatId="c" />);
  page.shows([{ ...asks, question: { ...question, recommends: 'Keep it as it was', goesOnAt: new Date().setHours(23, 59) } }]);
  expect(screen.getByText(/goes on with the recommended answer at 11:59 PM if you do not answer/)).toBeTruthy();
  expect([/^Keep it as it was\s*recommended by the agent$/, 'Yes'].map(isDue)).toEqual([true, false]);
  await press('Wait for me');
  expect(page.actions()).toEqual([{ type: 'goal-wait', goalId: 'asks', questionId: 'q1' }]);
  page.tells([{ ...asks, question: { ...question, recommends: 'Keep it as it was' } }]);
  expect(button('Wait for me')).toBe(null);
  expect(isDue(/recommended by the agent/)).toBe(true);
});

test('what was decided without the person stands with the goal, first in its list, and can be changed', async () => {
  const decided = [{ id: 'q1', question: question.text, answer: 'Yes', options: question.options, at: 1 }];
  page.core([{ ...opened, decided, decidedAlone: 1 }]);
  render(<><ChatGoals chatId="c" /><GoalBody goalId="ready" inList /></>);
  page.shows([goalLine('before', { state: 'ready', title: 'Waiting longer', changedAt: 1 }), { ...ready, changedAt: 2, decidedAlone: 1 }]);
  expect(screen.getAllByRole('link', { name: /Waiting longer|fire ring/ }).map((link) => link.querySelector('.goal-title')!.textContent)).toEqual(['The fire ring runs evenly', 'Waiting longer']);
  expect(screen.getByRole('link', { name: /fire ring/ }).textContent).toContain('1 decided without you');
  const part = within((await screen.findByRole('heading', { name: 'Decided without you' })).closest('section')!);
  expect(part.getByText('Yes')).toBeTruthy();
  await userEvent.click(part.getByRole('button', { name: 'Change…' }));
  expect(part.queryByRole('button', { name: 'Yes' })).toBe(null);
  await userEvent.click(part.getByRole('button', { name: 'Keep it as it was' }));
  expect(page.actions()).toEqual([{ type: 'goal-decide-anew', goalId: 'ready', decidedId: 'q1', text: 'Keep it as it was' }]);
});

test('of a goal that climbed stands which efforts it took, one after the other', async () => {
  const efforts = [{ effort: 'low', from: 1, why: 'begin' as const }, { effort: 'medium', from: 2, why: 'red' as const }, { effort: 'high', from: 3, why: 'sent-back' as const }];
  page.core([{ ...opened, efforts }]);
  render(<GoalBody goalId="ready" inList />);
  page.shows([ready]);
  expect(await screen.findByText('Low, then Medium, then High')).toBeTruthy();
});

test('a chat without goals shows nothing, and without helpers nobody is named', () => {
  page.core([]);
  const { container } = render(<ChatGoals chatId="c" />);
  page.shows([]);
  expect(container.innerHTML).toBe('');
  page.tells([asks]);
  expect(screen.queryAllByRole('img', { name: 'scripted' })).toEqual([]);
});

test('an open goal is read again as the trial of its tests goes on, and when it is over', async () => {
  let read = 0;
  page.core([goal('ready')]);
  const others = fetch;
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => { if (where.includes('/api/goals/ready')) read += 1; return others(where, how); });
  render(<GoalBody goalId="ready" inList />);
  page.shows([{ ...ready, tried: 0 }]);
  await waitFor(() => expect(read).toBeGreaterThan(0));
  for (const tried of [1, -1]) {
    const before = read;
    page.tells([{ ...ready, tried }]);
    await waitFor(() => expect(read).toBe(before + 1));
  }
  // The same line again is no reason: what comes after it is the next reading.
  const all = read;
  page.tells([{ ...ready, tried: -1 }]);
  page.tells([{ ...ready, tried: 2 }]);
  await waitFor(() => expect(read).toBe(all + 1));
});

test('a goal its agent left without a word is not shown as one at work', () => {
  page.core([]);
  render(<ChatGoals chatId="c" />);
  page.shows([goalLine('g', { doing: null })]);
  expect(screen.getByText('the agent stopped before it was done')).toBeTruthy();
  expect(document.querySelector('.fuse')).toBeNull();
});

test('a goal says its age as the list does, and what asks says what it asks, not that it does', () => {
  page.core([]);
  render(<ChatGoals chatId="c" />);
  page.shows([{ ...asks, changedAt: Date.now() - 3000 }]);
  const line = screen.getByRole('link', { name: /The list redraws less/ });
  expect(line.textContent).toMatch(/[34].sec$/);
  expect(line.textContent).not.toContain('asks');
});

test('with helpers it is said who is at it', () => {
  page.core([]);
  render(<ChatGoals chatId="c" />);
  page.shows([goalLine('g', { model: 'sonnet', doing: { kind: 'change', text: 'a.ts' } })], [chatLine('c'), chatLine('d', { parentChatId: 'c' })]);
  expect(screen.getByText('sonnet', { exact: false }).textContent).toBe('sonnet edits a.ts');
  page.tells([goalLine('g', { model: 'sonnet', doing: { kind: 'other', text: 'mcp__cindertrack__helper_wait' } })]);
  expect(screen.getByText('sonnet', { exact: false }).textContent, 'our own tools have words of their own').toBe('sonnet waiting for subagents');
});

test('a model is called by its name in the list, also when a turn gives the whole one', () => {
  const model = { id: 'sonnet', label: 'Sonnet 5.6', runsAs: 'claude-sonnet-5-6', efforts: [], defaultEffort: null, fast: false, context: null, rank: 2 };
  const agents = { agents: [{ id: 'claude', label: 'Claude', models: [model] }] } as unknown as Agents;
  expect(['sonnet', 'claude-sonnet-5-6', 'claude-nova-9', null].map((one) => nameIn(agents, { adapter: 'claude', model: one }))).toEqual(['Sonnet 5.6', 'Sonnet 5.6', 'claude-nova-9', 'Claude']);
});

test('a goal opens where it stands, and the answers step back from the one act that is due', async () => {
  page.core([opened]);
  render(<ChatGoals chatId="c" />);
  page.shows([asks, ready]);
  expect(isDue('Yes')).toBe(true);
  await userEvent.click(screen.getByRole('link', { name: /fire ring/ }));
  expect(location.pathname).toBe('/goal/ready');
  await screen.findByText('12,558 tests passed');
  expect(button('Merge into custom and push')!.dataset.kind).toBe('main');
  expect(isDue('Yes')).toBe(false);
  await userEvent.click(screen.getByRole('link', { name: /fire ring/ }));
  expect(location.pathname).toBe('/chat/c');
  expect(screen.queryByText('12,558 tests passed')).toBe(null);
});

test('one goal: the wish, what proves it, what nobody checked, who did it, and the files that carry it first', async () => {
  page.core([opened]);
  render(<GoalBody goalId="ready" inList />);
  page.shows([ready]);
  await screen.findByText('Every frame has to take under 17 ms.');
  const part = (name: string | RegExp) => within(screen.getByRole('heading', { name }).closest('section')!);
  expect(part('What proves it').getByText('12,558 tests passed')).toBeTruthy();
  expect(part('Not checked').getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Not tried on a real iPhone', 'Not tried in the running app', 'No agent has reviewed it']);
  expect(part('Who did what').getByRole('listitem').textContent).toMatch(/^Done in this chat42.min$/);
  expect(part('Who did what').getByRole('listitem').title).toBe('0.7% of the week\'s plan');
  expect(part(/2 changed files/).getAllByRole('group').map((file) => file.textContent)).toEqual(['ring.tsxsrc/home+41 −19', 'ring.test.tsxsrc/home+187 −6']);
});

test('who works on it stands with its state and leads to its chat, and those an agent called itself, as long as they work, to their pages', async () => {
  const helper = { state: 'running', place: null, beganAt: 1, asks: null, endedAt: null, how: null, name: 'fox', goalId: 'red', role: null } as const;
  const own = { id: 'h', kind: 'helper', title: 'Read the SDK', since: Date.now() - 150_000, itemId: 'act 1', canStop: false } as const;
  page.core([{ ...opened, ...goalLine('red'), turns: [turn('c'), turn('fox')] }]);
  render(<GoalBody goalId="red" inList />);
  page.shows([goalLine('red')], [chatLine('c', { state: 'working', since: 1, background: [own, { ...own, id: 'x', kind: 'command', title: 'npm test' }] }), chatLine('fox', { title: 'fox', parentChatId: 'c', state: 'working', since: 1, helper })]);
  const work = within((await screen.findByRole('heading', { name: 'Who did what' })).closest('section')!);
  expect(work.getAllByRole('listitem').map((item) => item.textContent)).toEqual([expect.any(String), expect.stringMatching(/Read the SDKworking2.min$/), expect.stringContaining('foxworking')]);
  expect(work.getAllByRole('listitem').map((item) => item.querySelector('a')?.getAttribute('href'))).toEqual([undefined, '/chat/c/agent?path=act%3Aact%201', '/chat/c/agent?path=fox']);
});

test('what passed is said with its command, and what is still red in this round stands under what was not checked', async () => {
  page.core([{ ...opened, id: 'red', red: ['npm test'], proofs: [proof('tests', { round: 2, command: 'node --test test/new.test.js', text: 'ℹ pass 1' })] }]);
  render(<GoalBody goalId="red" inList />);
  page.shows([{ ...ready, id: 'red' }]);
  const part = async (name: string) => within((await screen.findByRole('heading', { name })).closest('section')!).getAllByRole('listitem');
  expect((await part('What proves it'))[0]!.querySelector('summary')!.textContent).toBe('1 test passednode --test test/new.test.js');
  const [first] = await part('Not checked');
  expect([first!.textContent, first!.querySelector('code')!.textContent, first!.querySelector('[data-state]')!.getAttribute('data-state')]).toEqual(['npm test failed in this round', 'npm test', 'failed']);
});

test('the one command that tests the project is offered once, for every goal; passed over it stays away', async () => {
  localStorage.clear();
  let now = { ...opened, id: 'offer', offers: 'npm test' as string | undefined };
  const sent = page.core([], {
    '/api/goals/offer': () => now, '/api/settings?project=p': settings(),
    'POST /api/settings': () => ((now = { ...now, offers: undefined }), { ...settings(), moved: null }),
  });
  const { unmount } = render(<GoalBody goalId="offer" inList />);
  page.shows([{ ...ready, id: 'offer' }]);
  const offer = () => screen.queryByText(/Check every goal of this project with/);
  await waitFor(() => expect(offer()?.textContent).toBe('Check every goal of this project with npm test?'));
  await press('Use this command');
  await waitFor(() => expect(offer()).toBe(null));
  expect(sent.map(({ body }) => body)).toEqual([{ set: { tests: 'npm test' }, project: 'p' }]);

  now = { ...now, offers: 'npm test' };
  unmount();
  page.tells([{ ...ready, id: 'offer', changedAt: 2 }]);
  render(<GoalBody goalId="offer" inList />);
  await waitFor(() => expect(offer()).toBeTruthy());
  await press('Leave it to the agent');
  expect(offer()).toBe(null);
  expect(sent).toHaveLength(1);
});

test('a question about a command shows it in the letters of code, and its answers say what they do', async () => {
  const command = 'node --test test/new.test.js \u200b';
  const seen = 'node --test test/new.test.js ⟨200B⟩';
  const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  const asked = goalLine('cmd', { state: 'needs-you', question: { id: 'q', text: `The agent wants to run the command below.\n\n${command}`, command, options: ['Use npm test for every goal', 'Allow this command', 'Do not run it'] } });
  page.core([goal('cmd', asked)]);
  render(<GoalBody goalId="cmd" />);
  page.shows([asked]);
  expect((await screen.findByText('The agent wants to run the command below.')).textContent).not.toContain('node');
  expect(screen.getByText(seen).closest('code')).toBeTruthy();
  await press('Copy');
  expect(writeText).toHaveBeenCalledWith(command);
  expect(['Use npm test for every goal', 'Allow this command', 'Do not run it'].map(isDue)).toEqual([true, false, false]);
});

test('the difference of a file is read when it is opened', async () => {
  page.core([opened], {
    '/api/goals/ready/changes?path=src%2Fhome%2Fring.tsx': { hunks: [{ old: 11, new: 11, heading: '', lines: [' let last', '-const REST = 10', '+const REST = 60'], cut: [] }], left: 0, binary: false },
  });
  render(<GoalBody goalId="ready" inList />);
  page.shows([ready]);
  await userEvent.click(await screen.findByText('ring.tsx'));
  expect(await screen.findByText('10 lines unchanged')).toBeTruthy();
  expect(screen.getByRole('deletion').textContent).toBe('const REST = 10');
  expect(screen.getByRole('insertion').textContent).toBe('const REST = 60');
});

test('a sign that is not seen, or turns the direction, is written out in the difference, and only it is marked', async () => {
  page.core([opened], {
    '/api/goals/ready/changes?path=src%2Fhome%2Fring.tsx': { hunks: [{ old: 1, new: 1, heading: '', lines: ['-if (isAdmin) return', '+if (isAdmin\u202e) return'], cut: [] }], left: 0, binary: false },
  });
  render(<GoalBody goalId="ready" inList />);
  page.shows([ready]);
  await userEvent.click(await screen.findByText('ring.tsx'));
  const line = await screen.findByRole('insertion');
  expect([line.textContent, line.querySelector('mark')!.textContent]).toEqual(['if (isAdmin⟨202E⟩) return', '⟨202E⟩']);
});

test('what a goal landed can still be opened; one that landed nothing, or was given up, only names its files', async () => {
  const what = { how: 'merge' as const, commit: 'abc', commits: 1, leftOut: [], branch: 'goal/ring', into: 'main', server: null, here: null, after: null, worktree: null, request: null };
  const over = (id: string, state: 'done' | 'dropped', commits: number) => ({ ...opened, id, state, landed: state === 'done' ? { what: { ...what, commits }, text: '' } : null });
  page.core([over('landed', 'done', 1), over('nothing', 'done', 0), over('dropped', 'dropped', 0)], {
    '/api/goals/landed/changes?path=src%2Fhome%2Fring.tsx': { hunks: [{ old: 1, new: 1, heading: '', lines: ['+const REST = 60'], cut: [] }], left: 0, binary: false },
  });
  render(<><GoalBody goalId="landed" inList /><GoalBody goalId="nothing" inList /><GoalBody goalId="dropped" inList /></>);
  page.shows([{ ...ready, id: 'landed', state: 'done' }, { ...ready, id: 'nothing', state: 'done' }, { ...ready, id: 'dropped', state: 'dropped' }]);
  await waitFor(() => expect(screen.getAllByText('ring.tsx')).toHaveLength(3));
  expect(screen.getAllByText('ring.tsx').map((name) => name.closest('details') !== null)).toEqual([true, false, false]);
  await userEvent.click(screen.getAllByText('ring.tsx')[0]!);
  expect((await screen.findByRole('insertion')).textContent).toBe('const REST = 60');
});

test('a goal that cannot be read says why, and can be tried again', async () => {
  let isBroken = true;
  page.core([], { '/api/goals/ready': () => (isBroken ? Response.json({ error: { code: 'failed', text: 'Git is missing' } }, { status: 500 }) : opened) });
  render(<GoalBody goalId="ready" />);
  page.shows([ready]);
  expect((await screen.findByRole('alert')).textContent).toContain('Git is missing');
  isBroken = false;
  await press('Try again');
  expect(await screen.findByText('12,558 tests passed')).toBeTruthy();
});

test('changes in the way of a landing can be opened, in a chat that works where they lie; without one there is no button', async () => {
  const why = { kind: 'dirty' as const, why: 'open' as const, files: ['a.ts'], folder: '/work/shop' };
  page.core([{ ...opened, stuck: { why, text: 'a.ts is changed there.' } }]);
  render(<LandBar goalId="ready" />);
  page.shows([ready], [chatLine('other', { projectId: ready.projectId, folder: '/work/elsewhere' })]);
  expect(await screen.findByText('a.ts is changed there.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'See these changes' })).toBeNull();
  page.shows([ready], [chatLine('there', { projectId: ready.projectId, folder: '/work/shop' })]);
  await press('See these changes');
  expect(placeNow()).toEqual({ view: 'changes', chatId: 'there' });
});

test('the message of the commit stands folded over the button, and goes along only when the person changed it', async () => {
  page.core([{ ...opened, message: 'Mend it\n\nSo that it holds' }]);
  render(<LandBar goalId="ready" />);
  page.shows([ready]);
  await userEvent.click(await screen.findByRole('button', { name: /^Commit message.*Mend it$/ }));
  const field = screen.getByRole('textbox', { name: 'Commit message' }) as HTMLTextAreaElement;
  expect(field.value).toBe('Mend it\n\nSo that it holds');
  await userEvent.clear(field);
  await userEvent.type(field, 'Hold it');
  await press('Merge into custom and push');
  expect(page.actions()).toEqual([{ type: 'goal-land', goalId: 'ready', seen: 'as it stands', also: [], bring: false, commitMessage: 'Hold it' }]);
});

test('landing: the sentence comes from the core, a second press is the same press, and the step is said', async () => {
  page.core([opened]);
  render(<LandBar goalId="ready" />);
  page.shows([ready]);
  expect(await screen.findByText(lands.text)).toBeTruthy();
  await press('Merge into custom and push');
  await userEvent.click(screen.getByRole('button', { name: /Merge into custom and push|Landing/ }));
  expect(page.actions()).toEqual([{ type: 'goal-land', goalId: 'ready', seen: 'as it stands', also: [], bring: false }]);
  await page.answers();
  page.tells([{ ...ready, state: 'landing', step: 'wait' }]);
  expect(screen.getByRole('status').textContent).toBe('Waiting for the agent to finish its turn…');
  page.tells([{ ...ready, state: 'landing', step: 'push' }]);
  expect(screen.getByRole('status').textContent).toBe('Pushing…');
  expect(screen.queryAllByRole('button')).toEqual([]);
});

test('what nothing has checked says so, and the act that is due is to have it reviewed, not to merge it', async () => {
  const its: GoalLine = { ...ready, id: 'none', known: [{ kind: 'missing', ok: false }] };
  const kinds = () => ['Ask an agent to review', 'Merge into custom and push'].map((name) => button(name)?.dataset.kind);
  const says = () => screen.queryByText('Nothing has checked this change yet');
  page.core([{ ...opened, id: 'none' }]);
  render(<LandBar goalId="none" />);
  page.shows([its]);
  expect(await screen.findByText('Nothing has checked this change yet')).toBeTruthy();
  expect(kinds()).toEqual(['main', 'plain']);
  const reader = (state: 'running' | 'ended') => chatLine('r', { parentChatId: 'c', helper: { state, place: null, beganAt: 1, asks: null, endedAt: null, how: null, name: 'Reader', goalId: 'none', role: 'reader' } });
  page.shows([its], [chatLine('c'), reader('running')]);
  await waitFor(() => expect(kinds(), 'somebody is at it').toEqual(['bare', 'plain']));
  page.shows([{ ...its, known: [{ kind: 'missing', ok: false }, { kind: 'read', ok: true }] }], [chatLine('c'), reader('ended')]);
  await waitFor(() => expect([says(), ...kinds()]).toEqual([null, undefined, 'main']));
  page.shows([{ ...its, known: [{ kind: 'measure', ok: true }] }]);
  await waitFor(() => expect([says(), ...kinds()]).toEqual([null, 'bare', 'main']));
});

test('while its chat asks for a permission, the button of a goal is plain: one button of a view is filled', async () => {
  page.core([opened]);
  render(<LandBar goalId="ready" />);
  page.shows([ready], [chatLine('c', { state: 'asking' })]);
  expect((await screen.findByRole('button', { name: 'Merge into custom and push' })).dataset.kind).toBe('plain');
  page.shows([ready], [chatLine('c', { state: 'resting' })]);
  await waitFor(() => expect(button('Merge into custom and push')!.dataset.kind).toBe('main'));
});

test('a goal of which nothing differs offers to end it, not to commit, until a file is taken along', async () => {
  const its = { key: 'land.commit', values: { branch: 'main' }, text: 'Commit on main.', seen: 'seen', nothing: 'Nothing to commit.' };
  page.core([{ ...opened, id: 'late', files: [], lands: its, apart: [{ path: 'cart.js', added: 1, removed: 1, mark: 'm', by: [], before: true, committed: false, late: false }] }]);
  render(<><GoalBody goalId="late" /><LandBar goalId="late" /></>);
  page.shows([{ ...ready, id: 'late' }]);
  expect(await screen.findByText(its.nothing)).toBeTruthy();
  expect([button('Commit on main'), button('End the goal')!.dataset.kind]).toEqual([null, 'plain']);
  await userEvent.click(screen.getByRole('switch', { name: /cart\.js/ }));
  expect([screen.queryByText(its.nothing), button('End the goal'), button('Commit on main')!.dataset.kind]).toEqual([null, null, 'main']);
});

test('files that may not be the goal\'s stand apart with the reason, and go along one by one', async () => {
  const file = (path: string, more = {}) => ({ path, added: 1, removed: 0, mark: `${path} 1`, by: [], before: false, committed: false, late: false, ...more });
  const apart = [file('made.txt'), file('src/theirs.ts', { by: ['Measure again'] }), file('late.txt', { late: true })];
  let now = { ...opened, apart };
  page.core([], { '/api/goals/ready': () => now, '/api/goals/ready/changes?path=made.txt': { hunks: [{ old: 0, new: 1, heading: '', lines: ['+made'], cut: [] }], left: 0, binary: false } });
  render(<><GoalBody goalId="ready" /><LandBar goalId="ready" /></>);
  page.shows([ready]);
  await screen.findByRole('heading', { name: '3 files that may not be this goal\'s' });
  const take = (name: string) => screen.getByRole<HTMLInputElement>('switch', { name: new RegExp(`Take ${name} along`) });
  expect([take('late.txt').disabled, take('made.txt').checked]).toEqual([true, false]);
  expect(screen.getByText('The chat “Measure again” changed it')).toBeTruthy();
  expect(screen.getByText(/3 files that may not be this goal's stay as they are/)).toBeTruthy();
  await userEvent.click(take('made.txt'));
  await userEvent.click(take('theirs.ts'));
  expect(screen.getByText(/1 file that may not be/)).toBeTruthy();

  now = { ...opened, apart: [file('made.txt'), file('src/theirs.ts', { mark: 'other text' })] };
  await press('Merge into custom and push');
  expect(page.actions()).toMatchObject([{ also: [{ path: 'made.txt', mark: 'made.txt 1' }, { path: 'src/theirs.ts', mark: 'src/theirs.ts 1' }] }]);
  await page.answers({ code: 'goal-moved', text: 'Changed since you looked: src/theirs.ts' });
  await waitFor(() => expect(take('theirs.ts').checked, 'another text is another question').toBe(false));
  expect(take('made.txt').checked).toBe(true);
});

test('what Git ignores in the folder of the goal is named before it goes, and can be brought over', async () => {
  page.core([{ ...opened, ignored: { files: ['results/out.csv', '.env.local'], more: 3, again: [{ path: 'node_modules', bytes: 312_000_000 }] } }]);
  render(<><GoalBody goalId="ready" /><LandBar goalId="ready" /></>);
  page.shows([ready]);
  const part = within((await screen.findByRole('heading', { name: 'Not in the commit, because Git ignores it' })).closest('section')!);
  expect(part.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['results/out.csv', '.env.local']);
  expect(part.getByText('and 3 more files')).toBeTruthy();
  expect(part.getByText(/node_modules \(312.MB\)/)).toBeTruthy();
  await userEvent.click(part.getByRole('switch', { name: /Bring these into/ }));
  await press('Merge into custom and push');
  expect(page.actions()).toMatchObject([{ type: 'goal-land', bring: true }]);
});

test('a refused landing says why; a finished one says what was done and what of it failed', async () => {
  const landed = {
    text: 'Merged into custom and pushed.',
    what: { how: 'merge-push', commit: 'abc', commits: 1, leftOut: [], branch: 'goal/ring', into: 'custom', server: 'origin/custom', here: null, after: { state: 'failed', said: 'build: no space left' }, worktree: null, request: null },
  } as const;
  let now: object = opened;
  page.core([], { '/api/goals/ready': () => now });
  const { rerender } = render(<LandBar goalId="ready" />);
  page.shows([ready, { ...ready, id: 'other' }]);
  await waitFor(() => expect(button('Merge into custom and push')).toBeTruthy());
  await press('Merge into custom and push');
  await page.answers({ code: 'goal-state', text: 'Files changed after the proof' });
  expect(screen.getByRole('alert').textContent).toContain('Files changed after the proof');
  rerender(<LandBar goalId="other" />);
  expect(screen.queryByRole('alert'), 'of another goal nothing is said').toBe(null);
  rerender(<LandBar goalId="ready" />);
  now = { ...opened, state: 'done', lands: null, landed };
  page.tells([{ ...ready, state: 'done' }]);
  expect(await screen.findByText(landed.text)).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toContain('build: no space left');
  expect(button(/Merge/)).toBe(null);
});

test('a goal that is done and whose code is on its own branch alone says so, and can still bring it home', async () => {
  const home = { key: 'land.merge', values: { branch: 'goal/ring', into: 'main' }, text: 'The code is on goal/ring, not in main yet. Merge goal/ring into main.', seen: 'bring it' };
  const what = { how: 'commit' as const, commit: 'abc', commits: 1, leftOut: [], branch: 'goal/ring', into: null, server: null, here: null, after: null, worktree: null, request: null };
  page.core([{ ...opened, id: 'home', state: 'done', lands: home, landed: { what, text: 'Committed on goal/ring.' } }]);
  render(<LandBar goalId="home" />);
  page.shows([{ ...ready, id: 'home', state: 'done' }]);
  expect(await screen.findByText(home.text)).toBeTruthy();
  expect(screen.getAllByRole('button').map(({ textContent, dataset }) => [textContent, dataset.kind])).toEqual([['Merge into main', 'plain']]);
  await press('Merge into main');
  expect(page.actions()).toEqual([{ type: 'goal-land', goalId: 'home', seen: 'bring it', also: [], bring: false }]);
});

test('sending back takes words; dropping asks first', async () => {
  page.core([opened]);
  render(<><GoalMenu goalId="ready" /><LandBar goalId="ready" /></>);
  page.shows([ready]);
  await press('Request changes…');
  await userEvent.type(screen.getByRole('textbox'), 'The top of the page still jumps{Enter}');
  await page.answers();
  await press('Ask an agent to review');
  await page.answers();
  await press('More about this goal');
  await userEvent.click(screen.getByRole('menuitem', { name: 'Drop this goal…' }));
  expect(page.actions()).toHaveLength(2);
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Drop this goal?' })).getByRole('button', { name: 'Drop this goal' }));
  expect(page.actions()).toEqual([
    { type: 'goal-send-back', goalId: 'ready', round: 2, text: 'The top of the page still jumps' }, { type: 'goal-check', goalId: 'ready', round: 2, kind: 'read' }, { type: 'goal-drop', goalId: 'ready', round: 2 },
  ]);
});

test('a goal that is ready is ended as it is, with one press', async () => {
  page.core([]);
  page.shows([goalLine('ready', { state: 'ready', round: 2 })]);
  render(<GoalMenu goalId="ready" />);
  await press('More about this goal');
  await userEvent.click(screen.getByRole('menuitem', { name: 'End the goal' }));
  expect(page.actions()).toEqual([{ type: 'goal-end', goalId: 'ready', round: 2 }]);
});

test('a goal can be done every week, also one that is done; one that is leads to its schedule', async () => {
  const done = goalLine('done', { state: 'done', title: 'Move to the new package', adapter: 'claude' });
  page.core([], { '/api/rounds': { schedules: [] } });
  render(<GoalMenu goalId="done" />);
  page.shows([done]);
  await press('More about this goal');
  expect(screen.queryByRole('menuitem', { name: 'Drop this goal…' }), 'it is over').toBe(null);
  await userEvent.click(screen.getByRole('menuitem', { name: 'Do this every week…' }));
  expect(placeNow()).toEqual({ view: 'schedules', id: 'new' });
  const Kept = () => <output>{JSON.stringify(useKept<object | null>(draftKey(null), null)[0])}</output>;
  render(<Kept />);
  expect(JSON.parse(screen.getByRole('status').textContent!)).toMatchObject({
    projectId: 'p', adapter: 'claude', name: 'Move to the new package', prompt: '', opens: { kind: 'goal', goalId: 'done', sameChat: false }, begins: { kind: 'clock', cron: `0 9 * * ${new Date().getDay()}` },
  });
});

test('without a line nothing can be pressed, and what was read stays', async () => {
  page.core([opened]);
  render(<><GoalBody goalId="ready" inList /><LandBar goalId="ready" /></>);
  page.shows([ready]);
  await screen.findByText('12,558 tests passed');
  act(() => FakeSocket.last.close());
  expect(screen.getByText('No connection. You can do this once it is back.')).toBeTruthy();
  expect(button('Merge into custom and push')!.getAttribute('aria-disabled')).toBe('true');
  expect(screen.getByText('12,558 tests passed')).toBeTruthy();
  expect(screen.queryByRole('alert'), 'nothing is asked while nobody can answer').toBe(null);
});

test('a line in the talk opens its goal; one that is not there yet draws nothing', async () => {
  page.core([]);
  const { container } = render(<GoalMention goalId="ready" />);
  page.shows([]);
  expect(container.innerHTML).toBe('');
  page.tells([ready satisfies GoalLine]);
  await userEvent.click(screen.getByRole('link', { name: /The fire ring runs evenly/ }));
  expect(location.pathname).toBe('/goal/ready');
});

test('a goal that a program began says with which key', async () => {
  page.core([{ ...opened, byKey: 'CI' }]);
  render(<GoalBody goalId="ready" />);
  expect(await screen.findByRole('heading', { name: 'What the key “CI” asked for' })).toBeTruthy();
});

test('what is written under a goal outlives a break of the line and leaving the screen, and is gone once it was sent', async () => {
  page.core([opened]);
  const one = goalLine('breaks', { ...ready, id: 'breaks' });
  const other = { ...asks, id: 'asks-too', question: { ...question, id: 'q2' } };
  const field = (name: string) => screen.getByRole<HTMLTextAreaElement>('textbox', { name });
  const shown = () => render(<><LandBar goalId="breaks" /><ChatGoals chatId="c" /></>);
  const drawn = shown();
  page.shows([one, other]);
  await press('Request changes…');
  await userEvent.type(field('Request changes…'), 'Ten minutes of careful words');
  act(() => FakeSocket.last.close());
  expect(field('Request changes…').value).toBe('Ten minutes of careful words');
  await userEvent.keyboard('{Enter}');
  expect(screen.getByRole('alert').textContent).toContain('There is no connection');
  act(() => here().connection.connect());
  page.shows([one, other]);
  await userEvent.keyboard('{Escape}');
  await userEvent.type(field('Another answer…'), 'Half a second');
  drawn.unmount();

  shown();
  expect(field('Another answer…').value).toBe('Half a second');
  await press('Request changes…');
  await userEvent.type(field('Request changes…'), '{Enter}');
  expect(page.actions()).toEqual([{ type: 'goal-send-back', goalId: 'breaks', round: 2, text: 'Ten minutes of careful words' }]);
  await page.answers();
  await press('Request changes…');
  expect(field('Request changes…').value).toBe('');
});

test('the way through a workflow stands on the page of its goal: what is shown, what failed, and what is to come', () => {
  const steps = [
    { id: 'a', kind: 'run', state: 'done' }, { id: 'b', kind: 'run', state: 'failed', text: 'npm run lint' }, { id: 'c', kind: 'check', state: 'open', does: 'read', text: 'review' },
    { id: 'd', kind: 'decide', state: 'open', text: './big.sh' }, { id: 'e', kind: 'land', state: 'open', how: 'alone' },
  ] as const;
  render(<ProofList goal={{ ...opened, workflow: { name: 'By risk', steps: [...steps] } }} />);
  const part = screen.getByRole('heading', { name: 'By risk' }).parentElement!;
  expect(within(part).getAllByRole('listitem').map((line) => [within(line).getByRole('img').getAttribute('aria-label'), line.querySelector('.goal-proof-name')!.textContent])).toEqual([
    ['Proven', 'The project’s tests'], ['Not met', 'npm run lint'], ['Not checked', '@review, reviews the change'], ['Not checked', './big.sh decides which way it goes'], ['How it lands', 'Merge by itself'],
  ]);
});

test('the page of a goal says who writes its code, and whether one of them has', () => {
  const agents = [{ adapter: 'claude', model: 'opus', effort: null }];
  const line = (state: 'open' | 'done') => {
    cleanup();
    render(<ProofList goal={{ ...opened, workflow: { name: 'Mine', built: { state, agents }, steps: [{ id: 'z', kind: 'land', state: 'open' }] } }} />);
    const first = screen.getAllByRole('listitem')[0]!;
    return [within(first).getByRole('img').getAttribute('aria-label'), first.querySelector('.goal-proof-name')!.textContent];
  };
  expect([line('open'), line('done')]).toEqual([['Not checked', 'Build, opus'], ['Proven', 'Build, opus']]);
});

test('what whoever tried it saw stands under its proof, opens large with what it shows, and one that is gone says so', async () => {
  const user = userEvent.setup();
  const picture = (name: string, caption?: string) => ({ name, mime: 'image/png', path: `/data/files/trier0000000/${name}`, bytes: 1, ...(caption && { caption }) });
  const tried = { id: 't', round: opened.round, kind: 'tried' as const, text: 'It opens.', ok: true, old: false, found: 0, fixed: 0, chatId: 'trier', at: 9, pictures: [picture('a.png', 'The list, phone'), picture('b.png')] };
  HTMLDialogElement.prototype.showModal ??= () => {};
  render(<ProofList goal={{ ...opened, proofs: [tried], workflow: { name: 'Screens', steps: [{ id: 's', kind: 'check', state: 'done', does: 'try', pictures: true }] } }} />);
  expect(screen.getByText('Any agent, tries to break it, with pictures')).toBeTruthy();
  const seen = screen.getByRole('region', { name: 'Pictures of the trial' });
  const tiles = () => [...seen.querySelectorAll('.with-words > button')].map((one) => one.textContent);
  expect(tiles()).toEqual(['The list, phone', 'b.png']);
  expect(seen.querySelector('img')!.getAttribute('src')).toContain('/api/chats/trier0000000/files/a.png');
  await user.click(within(seen).getByRole('button', { name: 'The list, phone' }));
  expect(screen.getByRole('dialog', { name: 'The list, phone', hidden: true })).toBeTruthy();
  fireEvent.error(seen.querySelectorAll('img')[1]!);
  expect(await screen.findByText(/b\.png/)).toBeTruthy();
  expect(tiles()).toEqual(['The list, phone']);
  // The one before it is lost while it is looked at: it stays.
  cleanup();
  render(<ProofList goal={{ ...opened, proofs: [tried] }} />);
  const [first, second] = screen.getByRole('region', { name: 'Pictures of the trial' }).querySelectorAll('.with-words > button');
  await user.click(second!);
  fireEvent.error(first!.querySelector('img')!);
  expect(screen.getByRole('dialog', { name: 'b.png', hidden: true })).toBeTruthy();
});

test('a step that failed and may go on is called failed, with that beside it', () => {
  render(<ProofList goal={{ ...opened, workflow: { name: 'By risk', steps: [{ id: 'a', kind: 'measure', state: 'failed', goesOn: true, text: 'npm run bench', target: '< 500 ms' }, { id: 'b', kind: 'land', state: 'open' }] } }} />);
  const [line] = within(screen.getByRole('heading', { name: 'By risk' }).parentElement!).getAllByRole('listitem');
  expect([within(line!).getByRole('img').getAttribute('aria-label'), line!.querySelector('small')?.textContent]).toEqual(['Not met', 'If it fails: goes on anyway']);
});

test('what no test would miss stands first; tests that do not notice the change are unchecked, not failed; what could not be tried says so', async () => {
  const pieces = [
    { path: 'src/home/ring.tsx', from: 41, to: 48, added: 7, removed: 1, held: false },
    { path: 'src/home/ring.tsx', from: 90, to: 91, added: 2, removed: 0, held: true },
  ];
  const holds = { proof: 'p', state: 'done' as const, whole: 'held' as const, pieces, took: 1 };
  const { rerender } = render(<ProofList goal={{ ...opened, holds }} />);
  expect(screen.getByText('They fail without this change')).toBeTruthy();
  const look = screen.getByRole('heading', { name: 'Look here' }).parentElement!;
  expect(look.textContent).toMatch(/1 of 2.*ring\.tsx.*Lines 41–48/);
  expect(look.querySelectorAll('details').length).toBe(1);

  rerender(<ProofList goal={{ ...opened, holds: { ...holds, whole: 'not-held', pieces: [] } }} />);
  const line = screen.getByText(/They pass without this change too/).closest('li')!;
  expect(within(line).getByRole('img', { name: 'Not checked' })).toBeTruthy();

  rerender(<ProofList goal={{ ...opened, holds: { ...holds, state: 'running', pieces: pieces.map((one) => ({ ...one, held: null })) } }} />);
  expect(screen.getByRole('status').textContent).toBe('Trying what the tests hold, 0 of 2');
  rerender(<ProofList goal={{ ...opened, holds: { ...holds, state: 'cannot', why: 'not-in-a-copy', whole: null, pieces: [] } }} />);
  expect(screen.getByText(/do not run in a copy/)).toBeTruthy();
});

test('who commits is said over the button and chosen in the menu at it; a choice lands nothing, and stays for the project', async () => {
  const user = userEvent.setup();
  const its = { ...lands, commits: { files: 3, by: 'app' as const, agent: true, then: lands.text } };
  const kept = keepsSettings(settings({ values: { ...values, landing: { ...values.landing, commits: 'app' } } }));
  const sent = page.core([{ ...opened, message: 'Mend it', lands: its }], { '/api/settings?project=p': kept['/api/settings'], 'POST /api/settings': kept['POST /api/settings'], '/api/agents': { agents: [agent('scripted', 'Claude')], first: null } });
  render(<LandBar goalId="ready" />);
  page.shows([ready]);
  expect(await screen.findByText(`CinderTrack commits 3 files as one commit. ${lands.text}`)).toBeTruthy();
  expect(screen.getByRole('button', { name: /^Commit message/ })).toBeTruthy();
  await press('Who commits');
  expect(screen.getAllByRole('menuitemradio', { hidden: true }).map((one) => [one.textContent, one.getAttribute('aria-checked')])).toEqual([
    ['CinderTrack commitsOne commit, named after the goal. Costs nothing', 'true'], ['Claude commitsIn its own words and parts. Takes a turn', 'false'],
  ]);
  await user.click(screen.getByRole('menuitemradio', { name: /^Claude commits/, hidden: true }));
  expect(await screen.findByText(`Claude commits 3 files in its own words. Then CinderTrack takes over. ${lands.text}`)).toBeTruthy();
  expect(sent.map(({ body }) => body)).toEqual([{ project: 'p', set: { landing: { ...values.landing, commits: 'agent' } } }]);
  expect(page.actions()).toEqual([]);
  // Its message is the agent's to write.
  expect(screen.queryByRole('button', { name: /^Commit message/ })).toBeNull();
  await press('Merge into custom and push');
  expect(page.actions()).toMatchObject([{ type: 'goal-land', goalId: 'ready', seen: 'as it stands', commits: 'agent' }]);
  expect(page.actions()[0]).not.toHaveProperty('commitMessage');

  // Pressed: what is left to say is no.
  await page.answers();
  page.tells([{ ...ready, commitsFirst: true }]);
  expect(screen.getByRole('status').textContent).toBe('Claude commits first');
  expect(screen.queryByRole('button', { name: 'Merge into custom and push' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Who commits' })).toBeNull();
  await press('Not yet');
  expect(page.actions().at(-1)).toEqual({ type: 'goal-not-yet', goalId: 'ready' });
});

test('there is nothing to choose where all is committed, or its agent cannot; and who commits is said all the same', async () => {
  page.core([{ ...opened, lands: { ...lands, commits: { files: 1, by: 'app', agent: false, then: '' } } }]);
  render(<LandBar goalId="ready" />);
  page.shows([ready]);
  expect(await screen.findByText('CinderTrack commits 1 file as one commit.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Who commits' })).toBeNull();
  cleanup();
  forgetAnswers();
  page.core([{ ...opened, lands }]);
  render(<LandBar goalId="ready" />);
  expect(await screen.findByText(lands.text)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Who commits' })).toBeNull();
});
