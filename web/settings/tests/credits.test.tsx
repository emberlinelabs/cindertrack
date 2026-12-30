import { act as inReact, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Credits, CreditsWish } from '../../../protocol/credits.ts';
import type { ChatLine } from '../../../protocol/wire.ts';
import { Box } from '../../chat/composer.tsx';
import { Asks } from '../../chat/ask-card.tsx';
import { askRow, agents, chat, chatId, plan } from '../../chat/tests/scenes.ts';
import { answersChanged, forgetAnswers } from '../../live/answers.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { FakeSocket, openFake } from '../../live/tests/help.ts';
import { CreditsPart } from '../credits.tsx';
import { coreOf } from './help.ts';

const pages = { keys: 'https://platform.example/keys', bill: 'https://platform.example/bill', about: 'https://platform.example/about' };
const first: Credits = { agent: 'claude', how: 'ask', key: null, given: null, endsOn: null, isOver: false, bound: { most: 10, isOwn: false }, spent: 0, held: 0, trouble: null, pages, chats: [] };
let now: Credits;
let sent: ReturnType<typeof coreOf>;

beforeEach(() => {
  forgetAnswers();
  now = first;
  const set = ({ agent: _, again, bound, ...wish }: CreditsWish) => (now = { ...now, ...(wish as Partial<Credits>), ...(bound != null && { bound: { most: bound, isOwn: true } }), ...(again && { trouble: null }) });
  sent = coreOf({
    '/api/credits?agent=claude': () => now, '/api/credits?agent=pi': null, 'POST /api/credits': set,
    'POST /api/credits/key': ({ key }: { key: string }) => (key.startsWith('sk-') ? (now = { ...now, key: key.slice(-4) }) : Response.json({ error: { code: 'cannot', text: 'This is no API key of the Claude platform. One begins with "sk-ant-api".' } }, { status: 409 })),
    'DELETE /api/credits/key?agent=claude': () => (now = { ...now, key: null }),
    '/api/agents?project=p': agents, '/api/plan': plan,
  });
});
afterEach(() => {
  cleanup();
  closeLive();
  vi.unstubAllGlobals();
});

test('a key is tried once and is only four letters afterwards; one that is none says why and stays in the field', async () => {
  render(<CreditsPart agent="claude" />);
  const field = await screen.findByLabelText<HTMLInputElement>('API key');
  expect(field.type).toBe('password');
  expect(screen.queryByText('When the plan is used up')).toBeNull();
  await userEvent.type(field, 'nothing');
  await userEvent.click(screen.getByRole('button', { name: 'Try and keep' }));
  expect(await screen.findByText(/no API key of the Claude platform/)).toBeTruthy();
  expect(field.value).toBe('nothing');
  await userEvent.clear(field);
  await userEvent.type(field, 'sk-ant-api03-abcwxyz{Enter}');
  expect(await screen.findByText('Key …wxyz')).toBeTruthy();
  expect(document.body.innerHTML).not.toContain('abcwxyz');
  expect(screen.getByRole('button', { name: 'Ask in each chat' })).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Take back…' }));
  expect(await screen.findByRole('dialog', { name: 'Take back the key …wxyz?' })).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Keep' }));
  expect(now.key, 'nobody knows it any more, so it goes only on a yes').toBe('wxyz');
  await userEvent.click(screen.getByRole('button', { name: 'Take back…' }));
  await userEvent.click(screen.getByRole('button', { name: 'Take back' }));
  expect(await screen.findByLabelText('API key')).toBeTruthy();
});

test('by itself is chosen together with a bound, and an amount is an amount', async () => {
  now = { ...first, key: 'wxyz', spent: 3.2, held: 0.6 };
  render(<CreditsPart agent="claude" />);
  expect(await screen.findByText(/\$3\.20 of \$10 is spent, \$0\.60 is kept/)).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Ask in each chat' }));
  await userEvent.click(await screen.findByRole('menuitemradio', { name: /Go on by itself/ }));
  expect(screen.getByText(/Then chats go on by themselves/)).toBeTruthy();
  expect(sent).toEqual([]);
  const bound = screen.getByLabelText<HTMLInputElement>('Spend at most');
  await userEvent.type(bound, 'lots{Enter}');
  expect(await screen.findByText(/Enter an amount above 0/)).toBeTruthy();
  await userEvent.clear(bound);
  await userEvent.type(bound, '50,5{Enter}');
  await waitFor(() => expect(sent.map(({ body }) => body)).toEqual([{ agent: 'claude', bound: 50.5, how: 'self' }]));
  await waitFor(() => expect(screen.queryByText(/Then chats go on by themselves/)).toBeNull());
  const day = screen.getByLabelText('The day they end');
  for (const value of ['0002-01-20', '0020-01-20', '0202-01-20', '2027-01-20']) fireEvent.change(day, { target: { value } });
  expect(sent).toHaveLength(1);
  fireEvent.blur(day);
  await waitFor(() => expect(sent.at(-1)!.body).toEqual({ agent: 'claude', endsOn: '2027-01-20' }));
  expect(sent).toHaveLength(2);
});

test('what went wrong is said with the way on, and an agent without credits has no such part', async () => {
  now = { ...first, key: 'wxyz', trouble: 'empty', isOver: true };
  render(<CreditsPart agent="claude" />);
  expect(await screen.findByText(/These credits have ended. When you have new ones/)).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(screen.queryByText(/credits of this key are used up/)).toBeNull());
  cleanup();
  const { container } = render(<CreditsPart agent="pi" />);
  await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([where]) => String(where).includes('agent=pi'))).toBe(true));
  expect(container.textContent).toBe('');
});

test('at the box one word says who pays, and a chat that waits for others says so; the question is one of the app', async () => {
  localStorage.clear();
  sessionStorage.clear();
  openLive({ open: openFake });
  FakeSocket.last.opens();
  now = { ...first, key: 'wxyz', spent: 3.2, bound: { most: 50, isOwn: true }, chats: [{ id: chatId, waits: false }] };
  render(<><Asks chatId={chatId} /><Box chatId={chatId} /></>);
  const line: ChatLine = chat({});
  await inReact(async () => void FakeSocket.last.says({ type: 'lists', whole: true, projects: [{ id: 'p', name: 'P', path: '/p', missing: false }], chats: [line], goals: [], gone: [] }));
  const [word] = await screen.findAllByRole('link', { name: /credits, \$3\.20 of \$50/ });
  expect(word!.getAttribute('href')).toContain('agent-claude');
  now = { ...now, chats: [{ id: chatId, waits: true }] };
  await inReact(async () => answersChanged(['credits']));
  expect(await screen.findByText(/This chat waits until another has ended its turn/)).toBeTruthy();

  const row = askRow('question');
  const ask = { kind: 'question' as const, from: 'app' as const, questions: [{ id: 'go', text: 'The plan is used up and is back at 14:00.', options: [{ id: 'yes', label: 'Go on with credits' }, { id: 'no', label: 'Wait for the plan' }], many: false, free: false }] };
  await inReact(async () => void FakeSocket.last.says({ type: 'rows', chatId, cursor: { epoch: 0, seq: 9 }, reset: false, items: [{ ...row, body: { ...row.body, askId: 'app:credits:1', ask } }] }));
  expect(await screen.findByRole('heading', { name: 'Go on with credits?' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Go on with credits' }));
  const answer = FakeSocket.last.of('do').map(({ action }) => action).find(({ type }) => type === 'answer');
  expect(answer).toEqual({ type: 'answer', chatId, askId: 'app:credits:1', answer: { kind: 'replies', replies: { go: { options: ['yes'] } } } });
});
