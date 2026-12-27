import { act as inReact, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { AskSchema, type Ask } from '../../../protocol/events.ts';
import type { Item, ItemOf } from '../../../protocol/items.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { FakeSocket, openFake } from '../../live/tests/help.ts';
import { AskHere, canAnswerHere } from '../../list/ask-here.tsx';
import { setLanguage } from '../../words/words.ts';
import { Asks } from '../ask-card.tsx';
import { forgetAnswered } from '../asks.ts';
import { chat, chatId } from './scenes.ts';

type Question = Extract<Ask, { kind: 'question' }>['questions'][number];
const option = (id: string, label: string) => ({ id, label });
const commands: Question = { id: 'commands', text: 'May it run these?', options: [option('0', 'npm test'), option('1', 'docker compose up')], many: true, free: false, commands: true, suggests: ['0', 'nobody knows'] };
const currency: Question = { id: 'q0', text: 'Which currency?', options: [option('0', 'Euro'), option('1', 'That of the cart')], many: false, free: false, suggests: ['1'] };
const last: Question = { id: 'go', text: 'Shall it begin?', options: [option('yes', 'Begin so'), option('no', 'Do not begin')], many: false, free: false };
const before: Extract<Ask, { kind: 'question' }> = { kind: 'question', from: 'app', questions: [commands, currency, last], beginsAt: Date.now() + 600_000 };

const answers = () => FakeSocket.last.of('do').map(({ action }) => action).filter(({ type }) => type === 'answer');
const ticked = (name: string) => screen.getByRole(/npm|docker/.test(name) ? 'checkbox' : 'radio', { name: new RegExp(name) }).getAttribute('aria-checked');

async function open(ask: Ask, askId = 'a'): Promise<void> {
  FakeSocket.last.opens();
  render(<Asks chatId={chatId} />);
  const row = { itemId: 'ask:a', firstSeq: 1, lastSeq: 1, at: Date.now(), turnId: null, parent: null, kind: 'ask', body: { askId, ask, answer: null, state: 'open', by: null } } as ItemOf<'ask'>;
  inReact(() => void FakeSocket.last.says({ type: 'lists', whole: true, projects: [], chats: [chat({ state: 'asking' })], goals: [], gone: [] }));
  inReact(() => void FakeSocket.last.says({ type: 'rows', chatId, cursor: { epoch: 0, seq: 9 }, reset: false, items: [row as Item] }));
  await waitFor(() => expect(screen.getByRole('heading')).toBeTruthy());
}

beforeEach(async () => {
  await setLanguage('en');
  localStorage.clear();
  forgetAnswered();
  FakeSocket.all = [];
  vi.stubGlobal('fetch', async () => Response.json({ agents: [], first: null }));
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  openLive({ open: openFake });
});
afterEach(() => {
  cleanup();
  closeLive();
  vi.unstubAllGlobals();
});

test('what the agent recommends is chosen when the card is drawn, and one press sends all of it', async () => {
  const user = userEvent.setup();
  await open(before);
  expect([ticked('npm test'), ticked('docker'), ticked('That of the cart'), ticked('Euro')]).toEqual(['true', 'false', 'true', 'false']);
  await user.click(screen.getByRole('button', { name: 'Begin so' }));
  expect(answers()).toEqual([{ type: 'answer', chatId, askId: 'a', answer: { kind: 'replies', replies: { commands: { options: ['0'] }, q0: { options: ['1'] }, go: { options: ['yes'] } } } }]);
});

test('each of it can be changed before, and nothing begins at the other button', async () => {
  const user = userEvent.setup();
  await open(before);
  await user.click(screen.getByRole('checkbox', { name: /npm test/ }));
  await user.click(screen.getByRole('radio', { name: 'Euro' }));
  await user.click(screen.getByRole('button', { name: 'Do not begin' }));
  expect(answers()).toMatchObject([{ answer: { replies: { commands: { options: [] }, q0: { options: ['0'] }, go: { options: ['no'] } } } }]);
});

test('it says when the agent begins by itself, and afterwards that it has', async () => {
  await open(before);
  expect(screen.getByText(/^If you do not answer, the agent begins at/)).toBeTruthy();
  cleanup();
  forgetAnswered();
  openLive({ open: openFake });
  await open({ ...before, beginsAt: Date.now() - 1 });
  expect(screen.getByText(/^The agent has begun/)).toBeTruthy();
});

test('a page that does not know the field has nothing chosen and asks one after the other', async () => {
  const older = { ...before, beginsAt: undefined, questions: before.questions.map(({ suggests: _, commands: __, ...one }) => one) };
  expect(AskSchema.safeParse(older).success).toBe(true);
  await open(older);
  expect([ticked('npm test'), ticked('docker')]).toEqual(['false', 'false']);
  expect(screen.queryByText('Which currency?')).toBeNull();
  expect(screen.getByRole('button', { name: 'Next' })).toBeTruthy();
});

test('the list on the phone answers it too, but none whose answers are not all there', async () => {
  const user = userEvent.setup();
  expect(canAnswerHere(before)).toBe(true);
  expect(canAnswerHere({ ...before, questions: [commands, { ...currency, suggests: undefined }, last] })).toBe(false);
  expect(canAnswerHere({ ...before, questions: [{ ...currency, suggests: ['gone'] }, last] })).toBe(false);
  FakeSocket.last.opens();
  // A press at once would be meant for the line that stood there before.
  const now = vi.spyOn(performance, 'now').mockReturnValue(0);
  render(<AskHere chatId={chatId} title="A chat" asked={{ askId: 'a', ask: before } as Parameters<typeof AskHere>[0]['asked']} isDue />);
  now.mockReturnValue(5_000);
  await user.click(screen.getByRole('button', { name: 'Begin so' }));
  expect(answers()).toMatchObject([{ answer: { replies: { commands: { options: ['0'] }, go: { options: ['yes'] } } } }]);
  now.mockRestore();
});

test('only the question about credits speaks of credits; what else the app asks is headed as a question', async () => {
  const ask: Ask = { kind: 'question', from: 'app', questions: [last] };
  await open(ask, 'app:helpers:1');
  expect(screen.getByRole('heading').textContent).toBe('claude asks');
  cleanup();
  await open(ask, 'app:credits:1');
  expect(screen.getByRole('heading').textContent).toBe('Go on with credits?');
});
