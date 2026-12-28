import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { GoalLine } from '../../../protocol/goals.ts';
import { ChatPlaceContext, type ChatPlace } from '../../chat/chat-place.tsx';
import { draftOf, forgetDrafts, writeDraft } from '../../chat/draft.ts';
import { forgetAnswers } from '../../live/answers.ts';
import { chatLine } from '../../live/tests/help.ts';
import { Reopen } from '../reopen.tsx';
import { goalLine } from './help.ts';
import { world } from './world.tsx';

const w = world();
beforeEach(() => {
  localStorage.clear();
  forgetDrafts();
  forgetAnswers();
});
afterEach(cleanup);

const place: ChatPlace = { chatId: 'c', projectId: 'p', folder: '/p', named: new Map(), agent: 'Claude', adapter: 'scripted', fileAt: () => undefined, changesAt: () => undefined, openPicture() {} };
const chip = () => screen.queryByRole('button', { name: 'Reopen goal' });
function stands(itemId: string, more: Partial<ChatPlace> = {}): void {
  w.core([]);
  render(<ChatPlaceContext value={{ ...place, ...more }}><Reopen itemId={itemId} /></ChatPlaceContext>);
}
const done = (more: Partial<GoalLine> = {}) => goalLine('g', { state: 'done', round: 2, ...more });

test('the line that says how a goal ended reopens it, as long as that is its last end', () => {
  stands('goal:g:2');
  w.shows([done()]);
  expect(chip()).toBeTruthy();
  for (const [why, ...goals] of [
    ['it goes on already', done({ state: 'working', round: 3 })],
    ['it ended once more, further below', done({ round: 3 })],
    ['its landing was taken back, and its page has the way on', done({ back: 'done' })],
    ['another goal of the chat is open', done(), goalLine('other', { state: 'ready' })],
  ] as const) {
    w.shows([...goals]);
    expect(chip(), why).toBeNull();
  }
  w.shows([done(), goalLine('other', { state: 'dropped' }), goalLine('elsewhere', { leadChatId: 'd' })]);
  expect(chip()).toBeTruthy();
});

test('no other line does, nor one that is only read', () => {
  for (const [itemId, more] of [['folder:g', {}], ['m-1', {}], ['goal:g:2', { isPart: true }], ['goal:g:2', { chatId: '' }]] as const) {
    stands(itemId, more);
    w.shows([done()]);
    expect(chip(), itemId).toBeNull();
    cleanup();
  }
});

test('while the agent works it waits, and says for what', async () => {
  const user = userEvent.setup();
  stands('goal:g:2');
  for (const [more, why] of [
    [{ state: 'working' }, 'once this turn is over'],
    [{ state: 'asking' }, 'once this turn is over'],
    [{ background: [{ id: 'b', kind: 'command', title: 'npm run dev', since: 1, canStop: true }] }, 'something runs in the background'],
  ] as const) {
    w.shows([done()], [chatLine('c', { ...more, background: 'background' in more ? [...more.background] : [] })]);
    expect([chip()!.getAttribute('aria-disabled'), chip()!.getAttribute('aria-description')]).toEqual(['true', why]);
    await user.click(chip()!);
    expect(draftOf('c').again).toBeUndefined();
  }
});

test('pressed, the box is for the next round, and what stood in it stays', async () => {
  const user = userEvent.setup();
  stands('goal:g:2');
  w.shows([done()]);
  writeDraft('c', (one) => ({ ...one, text: 'And the button', goal: true }));
  await user.click(chip()!);
  expect(draftOf('c')).toMatchObject({ text: 'And the button', again: { goalId: 'g', round: 2 } });
  expect(draftOf('c').goal, 'one of both').toBeUndefined();
});

test('a goal on another computer is reopened there', async () => {
  const user = userEvent.setup();
  const far = 'abcdefghijkl';
  stands('goal:g:2', { chatId: `${far}~c` });
  w.shows([done({ id: `${far}~g`, leadChatId: `${far}~c` })], [chatLine(`${far}~c`)]);
  await user.click(chip()!);
  expect(draftOf(`${far}~c`).again).toEqual({ goalId: `${far}~g`, round: 2 });
});
