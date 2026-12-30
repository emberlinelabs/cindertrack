import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Machine } from '../../../protocol/machines.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { openFake } from '../../live/tests/help.ts';
import { MachineAgents } from '../machine-agents.tsx';
import { agent, agentsOf, coreOf } from './help.ts';

vi.mock('../../frame/pieces.tsx', () => ({ Piece: ({ id }: { id: string }) => <output>{id}</output> }));

const machine: Machine = { id: 'studiostudio', name: 'studio', host: 'studio', way: 'app', state: 'on', seenAt: 1, words: '', fingerprint: null, there: { version: '2.1.0', node: '24.1.0' }, offers: null, brings: null, noNode: null, putting: null, callback: null, distro: null };
const at = '/api/machines/studiostudio/agents';
const shell = { id: 'studiostudio~shellshellsh' };
const gone = `/api/shells/${shell.id}?force=1`;
beforeEach(() => void openLive({ open: openFake }));
afterEach(() => {
  closeLive();
  vi.unstubAllGlobals();
});
const lines = () => [...document.querySelectorAll('.leaf-line')].map((line) => line.textContent);

test('each agent over there says what it lacks, and is signed in over there, in a terminal of that computer', async () => {
  const sent = coreOf({
    [at]: agentsOf(
      agent('claude', 'Claude'), agent('codex', 'Codex', { signedIn: false, toDo: { command: 'codex login' } }), agent('copilot', 'GitHub Copilot', { signedIn: null, signIn: 'copilot login' }),
      agent('pi', 'Pi', { signedIn: false, toDo: { command: 'pi auth login <provider>' } }), agent('gemini', 'Gemini CLI', { installed: false, signedIn: null, toDo: { command: 'npm install -g @google/gemini-cli' } }),
    ),
    '/api/machines': { machines: [machine], hosts: [], version: '2.1.0' },
    [`POST ${at}/codex/sign-in`]: shell, [`DELETE ${gone}`]: {},
  });
  render(<MachineAgents machine={machine} />);
  await screen.findByText('Codex');
  expect(lines()).toEqual([
    'ClaudeSigned in', 'CodexInstalled, but not signed inSign in', 'GitHub CopilotInstalled. The agent does not say whether it is signed in.Sign in', 'PiInstalled, but not signed in',
  ]);
  // A command with a gap cannot be run for anybody.
  expect(screen.getByText('pi auth login <provider>')).toBeTruthy();
  await userEvent.click(screen.getAllByRole('button', { name: 'Sign in' })[0]!);
  expect(await screen.findByText(shell.id)).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Never mind' }));
  await waitFor(() => expect(sent.map(({ method, where }) => `${method} ${where}`)).toEqual([`POST ${at}/codex/sign-in`, `DELETE ${gone}`]));
});

test('one that is missing is chosen, and put there by the command that is seen before', async () => {
  const missing = (id: string, label: string, toDo: { command?: string; address?: string }) => agent(id, label, { installed: false, signedIn: null, toDo });
  const sent = coreOf({ [at]: agentsOf(missing('codex', 'Codex', { command: 'get codex' }), missing('dsh', 'DSH', { address: 'https://dsh.example/' })), [`POST ${at}/codex/install`]: shell });
  render(<MachineAgents machine={machine} />);
  expect(await screen.findByText(/No agent is there yet/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Choose a folder/ })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Install an agent there' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Codex' }));
  expect(screen.getByText('get codex')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Choose a folder/ })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Install Codex there' }));
  await waitFor(() => expect(sent).toEqual([{ method: 'POST', where: `${at}/codex/install`, body: { command: 'get codex' } }]));

  // Of some only a page is known.
  await userEvent.click(screen.getByRole('button', { name: 'Install an agent there' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'DSH' }));
  expect(screen.getByRole<HTMLAnchorElement>('link', { name: 'Open the page that explains it' }).href).toBe('https://dsh.example/');
});

test('a terminal is opened over there for what is done by hand, and the agents are looked for once it is left', async () => {
  const sent = coreOf({ [at]: agentsOf(agent('claude', 'Claude')), 'POST /api/machines/studiostudio/shells': shell, [`DELETE ${gone}`]: {}, [`POST ${at}/look-again`]: agentsOf(agent('claude', 'Claude'), agent('pi', 'Pi')) });
  render(<MachineAgents machine={machine} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Open a terminal there' }));
  expect(await screen.findByText(shell.id)).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Close the terminal' }));
  expect(await screen.findByText('Pi')).toBeTruthy();
  expect(sent.map(({ method, where, body }) => [method, where, body])).toEqual([['POST', '/api/machines/studiostudio/shells', { projectId: null }], ['DELETE', gone, undefined], ['POST', `${at}/look-again`, {}]]);
});

test('a line that breaks while somebody signs in leaves the terminal where it is, and nothing of a computer that was never reached is asked', async () => {
  const sent = coreOf({ [at]: agentsOf(agent('codex', 'Codex', { signedIn: false, toDo: { command: 'codex login' } })), [`POST ${at}/codex/sign-in`]: shell });
  const { rerender, container } = render(<MachineAgents machine={{ ...machine, state: 'connecting' }} />);
  expect(container.innerHTML).toBe('');
  expect(fetch).not.toHaveBeenCalled();
  rerender(<MachineAgents machine={machine} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
  await screen.findByText(shell.id);
  rerender(<MachineAgents machine={{ ...machine, state: 'away' }} />);
  rerender(<MachineAgents machine={machine} />);
  expect(screen.getByText(shell.id)).toBeTruthy();
  expect(sent.map(({ method }) => method)).toEqual(['POST']);
});

test('from there one goes on to a folder of that computer', async () => {
  coreOf({ [at]: agentsOf(agent('claude', 'Claude')) });
  render(<MachineAgents machine={machine} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Choose a folder on studio…' }));
  expect(location.pathname).toBe('/new');
});

test('over ssh alone nothing is asked about agents over there, and the way on to a folder stands all the same', async () => {
  const sent = coreOf({});
  render(<MachineAgents machine={{ ...machine, way: 'ssh', there: null }} />);
  await userEvent.click(screen.getByRole('button', { name: 'Choose a folder on studio…' }));
  expect(location.pathname).toBe('/new');
  expect(screen.getAllByRole('button')).toHaveLength(1);
  expect(sent).toEqual([]);
});

test('while an agent over there waits for the browser, the address at which that stopped can be brought', async () => {
  const waits = { ...machine, callback: { address: 'http://127.0.0.1:1455/', isOpen: false } };
  let taken = false;
  const sent = coreOf({
    [at]: agentsOf(agent('codex', 'Codex', { signedIn: false, toDo: { command: 'codex login' } })), '/api/machines': { machines: [waits], hosts: [], version: '2.1.0' }, [`POST ${at}/codex/sign-in`]: shell, [`DELETE ${gone}`]: {},
    'POST /api/machines/studiostudio': () => (taken ? {} : ((taken = true), Response.json({ error: { code: 'other-address', text: 'This is not where the sign-in ends.' } }, { status: 400 }))),
  });
  render(<MachineAgents machine={waits} />);
  expect(screen.queryByLabelText('Address the browser ended at')).toBeNull();
  await userEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
  const field = await screen.findByLabelText('Address the browser ended at');
  const form = within(field.closest('form')!);
  expect(form.getByText(/It begins with http:\/\/127\.0\.0\.1:1455\//)).toBeTruthy();
  await userEvent.type(field, 'http://localhost:1/');
  await userEvent.click(form.getByRole('button', { name: 'Hand it to the agent' }));
  expect((await form.findByRole('alert')).textContent).toMatch(/not where the sign-in ends/);
  await userEvent.clear(field);
  await userEvent.type(field, 'http://127.0.0.1:1455/auth/callback?code=abc{Enter}');
  await waitFor(() => expect((field as HTMLInputElement).value).toBe(''));
  expect(sent.at(-1)).toEqual({ method: 'POST', where: '/api/machines/studiostudio', body: { do: 'came-back', address: 'http://127.0.0.1:1455/auth/callback?code=abc' } });
});
