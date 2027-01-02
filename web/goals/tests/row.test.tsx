import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test } from 'vitest';

import { AllGoals } from '../../list/all-goals.tsx';
import { AlonePart } from '../../settings/alone.tsx';
import type { SettingsHere } from '../../settings/ask.ts';
import { LandBar } from '../land-bar.tsx';
import { ChatGoals } from '../panel.tsx';
import { goal, goalLine } from './help.ts';
import { world } from './world.tsx';

const page = world();
const ready = (id: string, changedAt: number, more = {}) => goalLine(id, { state: 'ready', changedAt, ...more });
const lands = (id: string) => ({ key: 'land.merge', values: { branch: id, into: 'main' }, text: `Merge ${id} into main.`, seen: `seen ${id}` });
const opened = (id: string, changedAt: number, files: string[]) => goal(id, { ...ready(id, changedAt), lands: lands(id), files: files.map((path) => ({ path, added: 1, removed: 0 })) });
const press = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }));

test('two ready goals or more land with two presses, the ones with a common file behind each other; one can be left out', async () => {
  // Only the first has something to commit, and its project leaves that to the agent.
  const first = { ...opened('a', 1, ['x']), lands: { ...lands('a'), commits: { files: 1, by: 'agent' as const, agent: true, then: lands('a').text } } };
  page.core([first, opened('b', 2, ['y']), opened('d', 3, ['x'])]);
  render(<ChatGoals chatId="c" />);
  page.shows([ready('a', 1), ready('b', 2), ready('d', 3)]);
  await press('Land all 3…');
  const box = within(await screen.findByRole('dialog', { name: 'Land all 3…' }));
  await waitFor(() => expect(box.getAllByRole('switch').length).toBe(3));
  expect(box.getAllByRole('listitem').map((one) => one.textContent)).toEqual(['Goal ascripted commits 1 file in its own words. Then CinderTrack takes over. Merge a into main.', 'Goal dMerge d into main.', 'Goal bMerge b into main.']);
  await userEvent.click(box.getByRole('switch', { name: 'Goal b' }));
  await press('Land 2 goals');
  expect(page.actions()).toEqual([{ type: 'goals-land', goals: [{ goalId: 'a', seen: 'seen a' }, { goalId: 'd', seen: 'seen d' }] }]);
  await page.answers({ code: 'goal-moved', text: 'Goal d did not go along.' });
  expect(box.getByRole('alert').textContent).toBe('Goal d did not go along.');
});

test('one alone has no such button, and one that is pressed already is not counted', async () => {
  page.core([]);
  render(<ChatGoals chatId="c" />);
  page.shows([ready('a', 1), ready('b', 2, { waitsToLand: 1 }), ready('d', 3, { waitsToLand: 3 }), ready('f', 4, { commitsFirst: true }), goalLine('e', { state: 'landing', step: 'test' }), goalLine('g', { state: 'landing', step: 'wait' })]);
  expect(screen.queryByRole('button', { name: /Land all/ })).toBeNull();
  for (const text of ['Lands next', 'Lands after 2 others', 'Running the tests again after the merge…', 'Waiting for the agent to finish its turn…']) expect(screen.getByText(text)).toBeTruthy();
});

test('one that lands by itself can be held back, or landed at once; one that waits its turn only held back', async () => {
  page.core([opened('a', 1, ['x'])]);
  render(<LandBar goalId="a" />);
  page.shows([ready('a', 1, { landsAt: Date.now() + 60_000 })]);
  expect((await screen.findByRole('status')).textContent).toBe('Lands in a minute');
  expect(await screen.findByRole('button', { name: 'Merge into main' })).toBeTruthy();
  page.tells([ready('a', 1, { waitsToLand: 1 })]);
  expect(screen.queryByRole('button', { name: 'Merge into main' })).toBeNull();
  await press('Not yet');
  expect(page.actions()).toEqual([{ type: 'goal-not-yet', goalId: 'a' }]);
});

const what = { how: 'merge' as const, commit: 'c1', commits: 2, leftOut: [], branch: 'goal/a', into: 'main', server: null, here: null, after: null, worktree: null, request: null };
const landed = { what, text: 'Landed in main.' };
const takesBack = { commits: 2, into: 'main', server: 'origin/main', others: 1, seen: 'back a' };

test('what has landed is taken back with a word of what that does; then it is worked on again with the words of the person', async () => {
  let now = goal('a', { state: 'done', landed, takesBack });
  page.core([], { '/api/goals/a': () => now });
  render(<LandBar goalId="a" />);
  page.shows([goalLine('a', { state: 'done' })]);
  await userEvent.click(await screen.findByRole('button', { name: 'Take back…' }));
  const box = screen.getByRole('dialog', { name: 'Take back…' });
  expect([...box.querySelectorAll('p')].map((one) => one.textContent)).toEqual(['Undoes 2 commits in main with a new one. What came after stays.', 'The new commit is pushed to origin/main as well. 1 commit that is not there yet goes along.']);
  await press('Take back');
  expect(page.actions()).toEqual([{ type: 'goal-take-back', goalId: 'a', seen: 'back a' }]);
  await page.answers();
  page.tells([goalLine('a', { state: 'done', back: 'doing' })]);
  expect(await screen.findByText('Taking back…')).toBeTruthy();

  now = goal('a', { state: 'done', landed: { ...landed, what: { ...what, back: { commit: 'c2', at: 2 } } }, takesBack: null });
  page.tells([goalLine('a', { state: 'done', back: 'done' })]);
  await userEvent.click(await screen.findByRole('button', { name: 'Reopen…' }));
  await userEvent.type(screen.getByRole('textbox', { name: 'Reopen…' }), 'Tone it down');
  await press(/^Send/);
  expect(page.actions().at(-1)).toEqual({ type: 'goal-send-back', goalId: 'a', round: 1, text: 'Tone it down' });
});

test('that a server keeps the work is said before the press and after it', async () => {
  const stays = 'origin/main keeps the work until you push main.';
  let now = goal('a', { state: 'done', landed, takesBack: { ...takesBack, server: null, others: 0, keeps: 'origin/main' } });
  page.core([], { '/api/goals/a': () => now });
  render(<LandBar goalId="a" />);
  page.shows([goalLine('a', { state: 'done' })]);
  await userEvent.click(await screen.findByRole('button', { name: 'Take back…' }));
  expect(within(screen.getByRole('dialog', { name: 'Take back…' })).getByText(stays)).toBeTruthy();
  now = goal('a', { state: 'done', landed: { ...landed, what: { ...what, back: { commit: 'c2', at: 2, keeps: 'origin/main' } } }, takesBack: null });
  page.tells([goalLine('a', { state: 'done', back: 'done' })]);
  expect(await screen.findByText(`Taken back. ${stays}`)).toBeTruthy();
});

test('one that could not be taken back says why, and can be tried again', async () => {
  page.core([goal('a', { state: 'done', landed, takesBack, stuck: { why: { kind: 'conflict', files: ['x'] }, text: 'What came later changed the same places: x.' } })]);
  render(<LandBar goalId="a" />);
  page.shows([goalLine('a', { state: 'done', back: 'stuck' })]);
  expect(await screen.findByText('What came later changed the same places: x.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Take back…' })).toBeTruthy();
});

test('what landed without the person has a group of its own until it is seen: opened, or all with one press', async () => {
  page.core([goal('a', { state: 'done', landed, takesBack })]);
  const { rerender } = render(<AllGoals />);
  page.shows([goalLine('a', { state: 'done', landedAlone: true }), goalLine('b', { state: 'done', landedAlone: true }), goalLine('d', { state: 'done' })]);
  const group = within(screen.getByRole('region', { name: 'Landed without you' }));
  expect(group.getAllByRole('link').length).toBe(2);
  await press('All seen');
  expect(page.actions()).toEqual([{ type: 'goal-seen', goalId: 'a' }, { type: 'goal-seen', goalId: 'b' }]);
  page.tells([goalLine('a', { state: 'done' }), goalLine('b', { state: 'done' })]);
  expect(screen.queryByRole('region', { name: 'Landed without you' })).toBeNull();
  page.tells([goalLine('a', { state: 'done', landedAlone: true })]);
  rerender(<LandBar goalId="a" />);
  await waitFor(() => expect(page.actions().at(-1)).toEqual({ type: 'goal-seen', goalId: 'a' }));
});

test('the rule of a project: off at first, begins small, says what it would have done, and keeps the rest of the landing', async () => {
  const wishes: unknown[] = [];
  const answer = (values: object) => ({ values: { wants: ['tests'], delegation: { how: 'off', providers: [], atOnce: 3 }, landing: { how: 'merge-push', into: 'main', after: 'make' }, ...values } }) as unknown as SettingsHere['answer'];
  const part = (values = {}) => {
    const now = answer(values);
    return <AlonePart project="p" settings={{ answer: now, change: async (wish: unknown) => (wishes.push(typeof wish === 'function' ? wish(now!.values) : wish), true) } as unknown as SettingsHere} />;
  };
  let lately = { yes: 11, of: 19, alone: 0, back: 0 };
  page.core([], { [`/api/projects/p/landed-alone?${new URLSearchParams({ rule: JSON.stringify({ read: false, lines: 200, files: 5, never: ['package.json', 'migrations/**', '.github/**', '**/auth/**'] }) })}`]: () => lately });
  page.shows([]);
  const { rerender } = render(part());
  expect(await screen.findByText('In the last 30 days 11 of 19 goals would have landed so.')).toBeTruthy();
  const itself = () => screen.getByRole<HTMLInputElement>('switch', { name: 'Land when all of this is so' });
  expect(itself().checked).toBe(false);
  await userEvent.click(itself());
  const alone = { read: false, lines: 200, files: 5, never: ['package.json', 'migrations/**', '.github/**', '**/auth/**'] };
  expect(wishes).toEqual([{ set: { landing: { how: 'merge-push', into: 'main', after: 'make', alone } } }]);

  lately = { yes: 1, of: 3, alone: 2, back: 1 };
  rerender(part({ landing: { how: 'merge', into: null, after: null, alone } }));
  expect(screen.getByRole<HTMLInputElement>('switch', { name: 'Another agent has read it and left no fault' }).disabled).toBe(true);
  const never = screen.getByRole('textbox', { name: 'None of these files' });
  await userEvent.type(never, ' *.sql {Enter}');
  expect(wishes.at(-1)).toEqual({ set: { landing: { how: 'merge', into: null, after: null, alone: { ...alone, never: [...alone.never, '*.sql'] } } } });
  await userEvent.click(screen.getByRole('button', { name: 'Remove package.json' }));
  expect((wishes.at(-1) as { set: { landing: { alone: { never: string[] } } } }).set.landing.alone.never).not.toContain('package.json');
  rerender(part({ wants: [] }));
  expect(itself().disabled).toBe(true);
  expect(screen.getByText(/asks for no proof/)).toBeTruthy();
});
