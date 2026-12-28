import { act as inReact, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { ShellLine } from '../../../protocol/shells.ts';
import type { ChatLine, ServerFrame } from '../../../protocol/wire.ts';
import { keepPanel, panelOf } from '../../frame/open-tabs.ts';
import { forgetAnswers } from '../../live/answers.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake } from '../../live/tests/help.ts';
import { Terminal } from '../page.tsx';

// What a terminal draws needs a browser.
vi.mock('../terminal.ts', async (real) => ({ ...(await real<object>()), openTerminal: () => ({ close() {}, focus() {}, setLook() {}, lead() {}, unselect() {}, selection: () => '', recentText: () => '' }), lookAt: () => ({}) }));
let shells: ShellLine[] = [];
vi.mock('../shells-here.ts', () => ({ useShells: () => shells }));

const shell = (id: string, more: Partial<ShellLine> = {}): ShellLine => ({ id, projectId: 'p', name: id, folder: '/shop', byAgent: false, state: 'running', exitCode: null, program: 'x', title: '', unseen: false, cols: 80, rows: 24, createdAt: 1, ...more });
const says = (...all: ServerFrame[]) => inReact(() => all.forEach((frame) => FakeSocket.last.says(frame)));
const chatIs = (more: Partial<ChatLine>) => says({ type: 'lists', whole: true, projects: [{ id: 'p', name: 'shop', path: '/shop', missing: false }], chats: [chatLine('c', { projectId: 'p', ...more })], goals: [], gone: [] });

beforeEach(() => {
  forgetAnswers();
  vi.stubGlobal('fetch', async (address: string) => Response.json(address.includes('/commands') ? { commands: [], wrong: [] } : []));
  FakeSocket.all = [];
  openLive({ open: openFake });
  inReact(() => void FakeSocket.last.opens());
});
afterEach(() => {
  closeLive();
  vi.unstubAllGlobals();
});

test('the terminal of this chat stands among those of its project, those of other chats do not, and closing it asks nothing', async () => {
  shells = [shell('Shell'), shell('Claude', { isAgent: true, chatId: 'c' }), shell('Other', { isAgent: true, chatId: 'd' })];
  chatIs({ inTerminal: true });
  render(<Terminal chatId="c" path="chat" />);
  await userEvent.click(await screen.findByRole('button', { name: /Claude/ }));
  const names = [...screen.getAllByRole('menuitemradio'), ...screen.getAllByRole('menuitem')].map(({ textContent }) => textContent);
  expect(names.some((name) => name?.includes('Shell'))).toBe(true);
  expect(names.some((name) => name?.includes('Other') || name === 'Rename…')).toBe(false);
  await userEvent.click(screen.getByRole('menuitem', { name: "Close the agent's terminal" }));
  expect(FakeSocket.last.of('do').map(({ action }) => action)).toContainEqual({ type: 'terminal', chatId: 'c', on: false });
});

test('until it is there the page says what it waits for', async () => {
  shells = [shell('Shell')];
  chatIs({ inTerminal: true, state: 'working', since: 5 });
  render(<Terminal chatId="c" path="chat" />);
  expect((await screen.findByRole('status')).textContent).toBe("The agent's terminal opens when this turn is over");
  chatIs({ inTerminal: true, state: 'resting' });
  expect(screen.getByRole('status').textContent).toBe("The agent's terminal is opening");
  // It was closed again, or could not be opened: the others are there as ever.
  chatIs({ state: 'resting' });
  expect(await screen.findByRole('button', { name: /Shell/ })).toBeTruthy();
});

test('another terminal chosen beside the talk is what this chat was left at, and no step to walk back', async () => {
  shells = [shell('One'), shell('Two')];
  chatIs({});
  history.replaceState(null, '', '/chat/c');
  keepPanel('c', { open: true, tab: 'terminal', path: 'One' });
  render(<Terminal chatId="c" path="One" />);
  const steps = history.length;
  await userEvent.click(await screen.findByRole('button', { name: /One/ }));
  await userEvent.click(screen.getByRole('menuitemradio', { name: /Two/ }));
  expect([location.pathname, history.length - steps, panelOf('c')?.path]).toEqual(['/chat/c', 0, 'Two']);
});

test('closed while its agent works it is no longer among the terminals, though its program ends only with the turn', async () => {
  shells = [shell('Shell'), shell('Claude', { isAgent: true, chatId: 'c' })];
  chatIs({ state: 'working', since: 5 });
  render(<Terminal chatId="c" path="chat" />);
  await userEvent.click(await screen.findByRole('button', { name: /Shell/ }));
  expect(screen.getAllByRole('menuitemradio').map(({ textContent }) => textContent)).toEqual([expect.stringContaining('Shell')]);
  // Whoever wants it again meanwhile has it at once.
  chatIs({ state: 'working', since: 5, inTerminal: true });
  expect(screen.getAllByRole('button', { name: /Claude/ })).toHaveLength(1);
});

test('one that was picked from the list goes the same way when it is closed; another terminal that is looked at stays', async () => {
  shells = [shell('Shell'), shell('Claude', { isAgent: true, chatId: 'c' })];
  for (const [path, after] of [['Claude', { open: true, tab: 'files' }], ['Shell', { open: true, tab: 'terminal', path: 'Shell' }]] as const) {
    chatIs({ inTerminal: true });
    history.replaceState(null, '', `/chat/c/terminal?path=${path}`);
    keepPanel('c', { open: true, tab: 'terminal', path, under: { open: true, tab: 'files' } });
    const { unmount } = render(<Terminal chatId="c" path={path} />);
    await screen.findByRole('button', { name: new RegExp(path) });
    chatIs({});
    expect([location.pathname, panelOf('c')]).toEqual([path === 'Claude' ? '/chat/c' : '/chat/c/terminal', expect.objectContaining(after)]);
    unmount();
  }
});
