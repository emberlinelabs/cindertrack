import { act as acts, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Item } from '../../../protocol/items.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake } from '../../live/tests/help.ts';
import { agent, agentsOf, coreOf } from '../../settings/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { Aside } from '../aside.tsx';
import { useAside } from '../asides.ts';
import { draftOf, forgetDrafts } from '../draft.ts';
import { writer } from './rows.ts';

const agentsAt = '/api/agents?project=p';
let chat = '';
let count = 0;
beforeEach(async () => {
  await setLanguage('en');
  chat = `main-${++count}`;
  FakeSocket.all = [];
  sessionStorage.clear();
  localStorage.clear();
  coreOf({ [agentsAt]: agentsOf(agent('scripted', 'Scripted')) });
  openLive({ open: openFake, page: async () => ({ items: [], epoch: 0, more: false }) });
});
afterEach(() => {
  forgetDrafts();
  closeLive();
  vi.unstubAllGlobals();
});

const doing = () => FakeSocket.last.of('do');
/** The core says yes to everything that waits for an answer. */
const answered = new Set<string>();
const yes = () => acts(async () => {
  for (let more = true; more; ) {
    const open = doing().filter(({ id }) => !answered.has(id));
    more = open.length > 0;
    for (const { id } of open) (answered.add(id), FakeSocket.last.says({ type: 'did', id }));
    await Promise.resolve();
    await new Promise((done) => requestAnimationFrame(done));
  }
});
const lines = (...chats: ReturnType<typeof chatLine>[]) => acts(() => void FakeSocket.last.says({ type: 'lists', whole: false, projects: [], chats, goals: [], gone: [] }));

function Host() {
  const [, ask] = useAside(chat);
  return <><button onClick={() => ask({ about: 'the clock', question: '', chatId: null })}>open</button><Aside chatId={chat} agent="Claude" /></>;
}
async function asked(state: 'resting' | 'working' = 'resting') {
  const user = userEvent.setup();
  FakeSocket.last.greets([chatLine(chat, { state })]);
  render(<Host />);
  await user.click(screen.getByRole('button', { name: 'open' }));
  await user.type(screen.getByRole('textbox'), 'What is it?');
  return user;
}

test('a side question goes to a branch of the chat, which is put away when it has answered; the answer goes into the message', async () => {
  const user = await asked();
  await user.keyboard('{Enter}');
  await yes();
  const all = doing().map(({ action }) => action);
  const side = (all[0] as { newChatId: string }).newChatId;
  expect(all.map(({ type }) => type)).toEqual(['branch', 'name', 'send']);
  expect(all[0]).toEqual({ type: 'branch', chatId: chat, itemId: null, newChatId: side, beside: true });
  expect(all[2]).toMatchObject({ chatId: side, message: { text: '> the clock\n\nWhat is it?' } });

  const it = writer();
  it.turn();
  it.asks('Before');
  it.says('An answer of the chat itself');
  const turn = it.turn({ how: 'running' });
  it.asks('> the clock\n\nWhat is it?');
  const answer = it.says('It **ti');
  const gives = (items: Item[]) => acts(() => void FakeSocket.last.says({ type: 'rows', chatId: side, cursor: { epoch: 0, seq: 9 }, reset: items.length > 2, items }));
  lines(chatLine(side, { state: 'working' }));
  gives(it.rows);
  expect(screen.getByText('ti').tagName).toBe('STRONG');
  expect(screen.queryByText('An answer of the chat itself')).toBeNull();
  expect(screen.getByRole('button', { name: 'Put into the message' }).getAttribute('aria-disabled')).toBe('true');

  gives([{ ...turn, body: { ...turn.body, how: 'done', endedAt: 1 } }, { ...answer, body: { ...answer.body, text: 'It **ticks**.' } }]);
  lines(chatLine(side, { state: 'resting' }));
  await yes();
  expect(doing().slice(3).map(({ action }) => action)).toEqual([{ type: 'seen', chatId: side }, { type: 'archive', chatId: side, archived: true }]);
  await user.click(screen.getByRole('button', { name: 'Put into the message' }));
  await yes();
  expect(draftOf(chat).text).toBe('> What is it?\n>\n> It **ticks**.\n\n');
  expect(doing().map(({ action }) => action.type)).toContain('delete');
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Side question' })).toBeNull());
});

test('nothing is asked before it is known whether the agent can only read, and then it may do no more than that', async () => {
  let known!: () => void;
  const its = agent('scripted', 'Scripted');
  const all = agentsOf({ ...its, abilities: { ...its.abilities, permissions: ['read', 'ask', 'free'] } });
  coreOf({ [agentsAt]: () => new Promise((done) => (known = () => done(all))) });
  const user = await asked();
  await user.keyboard('{Enter}');
  expect(doing()).toHaveLength(0);
  expect(screen.getByRole('button', { name: 'Ask' }).getAttribute('aria-disabled')).toBe('true');
  expect(screen.getByText(/Looking for the agents/)).toBeTruthy();
  await acts(async () => known());
  expect(await screen.findByText(/It may only read/)).toBeTruthy();
  await user.keyboard('{Enter}');
  await yes();
  const side = (doing()[0]!.action as { newChatId: string }).newChatId;
  expect(doing().slice(2).map(({ action }) => action)).toMatchObject([{ type: 'change', chatId: side, options: { permission: 'read' } }, { type: 'send', chatId: side }]);
});

test('where the agents cannot be asked for it says why, and can be tried again', async () => {
  coreOf({ [agentsAt]: () => Response.json({ error: { code: 'broken', text: 'No room' } }, { status: 500 }) });
  const user = await asked();
  expect(await screen.findByText(/No room/)).toBeTruthy();
  expect(screen.queryByText(/Looking for the agents/)).toBeNull();
  coreOf({ [agentsAt]: agentsOf(agent('scripted', 'Scripted')) });
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(screen.queryByText(/No room/)).toBeNull());
  await user.type(screen.getByRole('textbox'), '{Enter}');
  expect(doing()[0]!.action.type).toBe('branch');
});

test('while the question is on its way nothing can be written that would be lost; where it does not arrive one goes on writing in it', async () => {
  const user = await asked();
  await user.keyboard('{Enter}');
  const field = screen.getByRole<HTMLTextAreaElement>('textbox');
  expect(field.readOnly).toBe(true);
  await user.type(field, ' And why?');
  expect(field.value).toBe('What is it?');
  await acts(async () => FakeSocket.last.says({ type: 'did', id: doing()[0]!.id, error: { code: 'cannot', text: 'No room' } }));
  expect(await screen.findByText(/No room/)).toBeTruthy();
  await user.type(field, ' And why?');
  expect(field.value).toBe('What is it? And why?');
});

test('Escape closes an empty side question and takes no words away; the cross does', async () => {
  const user = await asked();
  const field = screen.getByRole<HTMLTextAreaElement>('textbox');
  await user.type(field, '{Escape}');
  expect(field.value).toBe('What is it?');
  await user.clear(field);
  await user.type(field, '{Escape}');
  expect(screen.queryByRole('textbox')).toBeNull();
});

test('while the agent works nothing is asked, and it says why', async () => {
  const user = await asked('working');
  await user.keyboard('{Enter}');
  expect(doing()).toHaveLength(0);
  expect(screen.getByText(/The agent is at work/)).toBeTruthy();
});
