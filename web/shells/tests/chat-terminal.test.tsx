import { act as inReact, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { ShellLine } from '../../../protocol/shells.ts';
import type { ServerFrame } from '../../../protocol/wire.ts';
import { fetchTalk } from '../../frame/pieces.tsx';
import { answers } from '../../frame/show-world.ts';
import { Shell } from '../../frame/shell.tsx';
import { forgetAnswers } from '../../live/answers.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake, words } from '../../live/tests/help.ts';

// What a terminal draws needs a browser; `tests/shells.test.ts` has one.
vi.mock('../page.tsx', () => ({ Window: ({ shell }: { shell: ShellLine }) => <div role="log">{shell.id}</div>, Asking: () => null, Terminal: () => null }));

const projects = [{ id: 'p', name: 'shop', path: '/shop', missing: false }];
const shell: ShellLine = { id: 'shell1', projectId: 'p', name: 'Aider', folder: '/shop', byAgent: false, isAgent: true, state: 'running', exitCode: null, program: 'aider', title: '', unseen: false, cols: 80, rows: 24, createdAt: 1 };
const says = (...all: ServerFrame[]) => inReact(() => all.forEach((frame) => FakeSocket.last.says(frame)));
const is = (state: 'working' | 'resting') => says({ type: 'lists', whole: false, projects: [], chats: [chatLine('c', { projectId: 'p', adapter: 'own:aider', state, since: state === 'working' ? 5 : null })], goals: [], gone: [] });

let its: ShellLine | null;
// What comes only later takes its time here.
beforeAll(() => Promise.all([fetchTalk(), import('../chat-terminal.tsx')]), 60_000);
beforeEach(() => {
  forgetAnswers();
  history.replaceState(null, '', '/chat/c');
  its = shell;
  const world = answers({ layout: 'inline', look: 'night', name: '' });
  vi.stubGlobal('WebSocket', class extends EventTarget { static OPEN = 1; readyState = 0; close() {} send() {} });
  vi.stubGlobal('fetch', async (address: string) => {
    if (address === '/api/chats/c/terminal') return Response.json({ shell: its });
    const said = world(address, undefined) as { agents: { id: string; label: string; abilities: object }[] } | null;
    if (address.startsWith('/api/agents') && said) said.agents.push({ ...said.agents[0]!, id: 'own:aider', label: 'Aider', abilities: { ...said.agents[0]!.abilities, seen: 'terminal' } });
    return said ? Response.json(said) : Response.json({ error: { code: 'not-found', text: '' } }, { status: 404 });
  });
  FakeSocket.all = [];
  openLive({ open: openFake });
  inReact(() => void FakeSocket.last.opens());
  says({ type: 'lists', whole: true, projects, chats: [], goals: [], gone: [] });
  is('working');
});
afterEach(() => {
  closeLive();
  vi.unstubAllGlobals();
});

test('while the program runs its terminal is the talk and there is no message box; after its end one can write again', async () => {
  render(<Shell />);
  expect((await screen.findByRole('log')).textContent).toBe('shell1');
  expect(screen.getByText('Aider is running. Type into the terminal itself.')).toBeTruthy();
  expect(screen.queryByPlaceholderText(/^Message /)).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Stop Aider' }));
  expect(FakeSocket.last.of('do').map(({ action }) => action)).toContainEqual({ type: 'stop', chatId: 'c', since: expect.any(Number) });
  is('resting');
  expect(await screen.findByPlaceholderText(/^Message /)).toBeTruthy();
  expect(screen.getByRole('log')).toBeTruthy();
});

test('when the terminal cannot be asked for, the page says why and tries again', async () => {
  const works = fetch;
  let isBroken = true;
  vi.stubGlobal('fetch', async (address: string, how?: RequestInit) =>
    (isBroken && address === '/api/chats/c/terminal' ? Response.json({ error: { code: 'failed', text: 'The disk is full' } }, { status: 500 }) : works(address, how)));
  render(<Shell />);
  expect(await screen.findByText(/The disk is full/)).toBeTruthy();
  isBroken = false;
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('log')).toBeTruthy();
});

test('before there is a terminal it is read like any chat: what was written, and why it did not begin', async () => {
  its = null;
  is('resting');
  render(<Shell />);
  says({ type: 'rows', chatId: 'c', cursor: { epoch: 0, seq: 1 }, reset: true, items: [words(1, 'Add a size picker', {}, 'person')] });
  expect(await screen.findByText('Add a size picker')).toBeTruthy();
  expect(screen.queryByRole('log')).toBeNull();
});
