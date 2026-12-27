import { act as inReact, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { OutsideLine } from '../../../protocol/outside.ts';
import type { ServerFrame } from '../../../protocol/wire.ts';
import { placeNow } from '../../frame/place.ts';
import { ChatList } from '../../list/chat-list.tsx';
import { Finder } from '../../list/finder.tsx';
import { forgetAll } from '../../list/remembered.ts';
import { forgetAnswers } from '../../live/answers.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake, words } from '../../live/tests/help.ts';
import { OutsideChat } from '../chat.tsx';
import { sorted } from '../group.ts';

const hour = 3_600_000;
const projects = [{ id: 'p', name: 'cindertrack', path: '/w/cindertrack', missing: false }, { id: 'q', name: 'inner', path: '/w/cindertrack/inner', missing: false }];
const line = (id: string, folder: string, hours: number, more: Partial<OutsideLine> = {}): OutsideLine => ({ adapter: 'claude', id, title: `Chat ${id}`, folder, missing: false, branch: null, createdAt: 1, changedAt: Date.now() - hours * hour, open: null, ...more });
const says = (...all: ServerFrame[]) => inReact(() => all.forEach((frame) => FakeSocket.last.says(frame)));

let chats: OutsideLine[];
let troubles: { adapter: string; label: string; why: string }[];
let refuses: { code: string; text: string } | null;
let asked: { address: string; body: any }[];
beforeAll(() => {
  for (const [name, value] of Object.entries({ offsetHeight: 900, offsetWidth: 272, clientHeight: 900, clientWidth: 272 })) vi.spyOn(HTMLElement.prototype, name as 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) { return this.dataset.index ? 32 : value; });
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
});
afterAll(() => {
  vi.restoreAllMocks();
});
beforeEach(() => {
  localStorage.clear();
  forgetAll();
  forgetAnswers();
  history.replaceState(null, '', '/');
  chats = [line('a', '/w/cindertrack', 30), line('b', '/w/cindertrack/inner/x', 2, { open: 'open' }), line('c', '/elsewhere/notes', 5, { missing: true }), line('d', '/w/cindertrack', 1)];
  asked = [];
  troubles = [];
  refuses = null;
  vi.stubGlobal('fetch', async (address: string, init?: RequestInit) => {
    asked.push({ address: String(address), body: init?.body && JSON.parse(String(init.body)) });
    const [way, query] = String(address).split('?');
    const older = Number(new URLSearchParams(query).get('before') ?? Infinity);
    const rows = [words(10, 'Earlier words', {}, 'person'), words(20, 'Later words')];
    if (way === '/api/outside') return Response.json({ chats, troubles });
    if (way!.endsWith('/items') && refuses) return Response.json({ error: refuses }, { status: 409 });
    if (way!.endsWith('/items')) return Response.json({ items: older > 20 ? [rows[1]] : [rows[0]], epoch: 0, more: older > 20 });
    if (way === '/api/agents') return Response.json({ agents: [], first: null });
    if (way === '/api/projects') return Response.json({ project: { id: 'new', name: 'notes', path: '/elsewhere/notes', missing: false, chats: 0, lastAt: null } });
    if (way === '/api/find') return Response.json({ chats: [], goals: [], words: [] });
    return Response.json({ agents: [] });
  });
  FakeSocket.all = [];
  openLive({ open: openFake });
  inReact(() => FakeSocket.last.opens());
  says({ type: 'lists', whole: true, projects, chats: [chatLine('ours', { projectId: 'p' })], goals: [], gone: [] });
});
afterEach(() => {
  closeLive();
  vi.unstubAllGlobals();
});
const askedFor = (way: string) => asked.filter(({ address }) => address.split('?')[0] === way).length;

test('each goes to the innermost project around its folder, the newest first; a folder in no project speaks for itself', () => {
  const { inProjects, elsewhere } = sorted([...chats, line('e', '/w/cindertrack/docs', 3)], projects);
  expect([...inProjects].map(([id, its]) => [id, its.map((one) => one.id)])).toEqual([['p', ['d', 'e', 'a']], ['q', ['b']]]);
  expect(elsewhere.map(({ name, chats: its }) => [name, its.map(({ id }) => id)])).toEqual([['notes', ['c']]]);
});

test('they stand among our own chats without a press, each with its project; those in no project are folded at the end', async () => {
  render(<ChatList />);
  const row = await screen.findByRole('link', { name: /Chat d/ });
  expect(row.getAttribute('href')).toBe('/outside/claude/d');
  expect(within(row).getByRole('img', { name: 'Begun in a terminal' })).toBeTruthy();
  expect(within(row).getByText('cindertrack')).toBeTruthy();
  expect(within(screen.getByRole('link', { name: /Chat b/ })).getByText('open in a terminal')).toBeTruthy();
  expect(screen.queryByRole('link', { name: /Chat c/ })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: /Opened in a terminal\s*1/ }));
  expect(within(screen.getByRole('link', { name: /Chat c/ })).getByText('folder is gone')).toBeTruthy();
});

test('an agent whose chats could not be read is named, with the reason', async () => {
  troubles = [{ adapter: 'antigravity', label: 'Antigravity', why: 'Antigravity may be at work in another window, so its chats are read later.' }];
  render(<ChatList />);
  expect(await screen.findByText(/^The chats of Antigravity could not be read: /)).toBeTruthy();
});

test('⌘K finds them once something is looked for', async () => {
  render(<Finder />);
  await userEvent.keyboard('{Control>}k{/Control}');
  expect(askedFor('/api/outside')).toBe(0);
  await userEvent.type(screen.getByRole('combobox'), 'chat c');
  await userEvent.click(await screen.findByRole('option', { name: /Chat c/ }));
  expect(placeNow()).toEqual({ view: 'outside', adapter: 'claude', id: 'c' });
});

test('it is read page by page and taken over with one press; one that is open there says so', async () => {
  const view = render(<OutsideChat adapter="claude" id="d" />);
  expect(await screen.findByText('Later words')).toBeTruthy();
  // Nothing that needs a chat of ours is offered.
  expect(screen.queryByRole('button', { name: 'New chat from here' })).toBeNull();
  await userEvent.click(await screen.findByRole('button', { name: 'Continue here' }));
  const { id, action } = FakeSocket.last.of('do').at(-1)!;
  expect(action).toMatchObject({ type: 'take-over', adapter: 'claude', id: 'd', projectId: 'p' });
  says({ type: 'did', id, error: { code: 'maybe-open', text: 'It changed.' } });
  await userEvent.click(await screen.findByRole('button', { name: 'It is closed, continue' }));
  const again = FakeSocket.last.of('do').at(-1)!;
  expect(again.action).toMatchObject({ type: 'take-over', anyway: true });
  says({ type: 'did', id: again.id });
  await vi.waitFor(() => expect(placeNow()).toMatchObject({ view: 'chat', chatId: (again.action as { chatId: string }).chatId }));
  view.unmount();

  render(<OutsideChat adapter="claude" id="b" />);
  expect(await screen.findByText(/This chat is open in a terminal/)).toBeTruthy();
});

test('one whose folder is gone can only be read', async () => {
  render(<OutsideChat adapter="claude" id="c" />);
  expect(await screen.findByText('The folder /elsewhere/notes is gone, so this chat can only be read')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Continue here' })).toBeNull();
});

test('one that cannot be read now is not called gone: it says why', async () => {
  refuses = { code: 'cannot', text: 'DSH wrote this chat in an older form.' };
  render(<OutsideChat adapter="claude" id="d" />);
  expect(await screen.findByText('This chat could not be read: DSH wrote this chat in an older form.')).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Chat d' })).toBeTruthy();
});

test('one that is open there and cannot be read meanwhile says that once', async () => {
  refuses = { code: 'open-elsewhere', text: 'It is open.' };
  render(<OutsideChat adapter="claude" id="b" />);
  expect(await screen.findAllByText(/This chat is open in a terminal/)).toHaveLength(1);
  expect(screen.queryByText('There is no such chat')).toBeNull();
});
