import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Machine } from '../../../protocol/machines.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { openFake } from '../../live/tests/help.ts';
import { agent, coreOf } from '../../settings/tests/help.ts';
import { AgentLacks } from '../agent-lacks.tsx';

vi.mock('../../frame/pieces.tsx', () => ({ Piece: ({ id }: { id: string }) => <output>{id}</output> }));

const studio = { id: 'studiostudio', name: 'studio', host: 'studio', way: 'app', state: 'on', seenAt: 1, words: '', fingerprint: null, there: null, offers: null, brings: null, noNode: null, putting: null, callback: null, distro: null } satisfies Machine;
const machines = { '/api/machines': { machines: [studio], hosts: [], version: '2.1.0' } };
beforeEach(() => void openLive({ open: openFake }));
afterEach(() => {
  closeLive();
  vi.unstubAllGlobals();
});
const said = () => screen.getByRole('status').querySelector('p')!.textContent;

test('for a project of another computer it names that one, and signs the agent in over there', async () => {
  const sent = coreOf({ ...machines, 'POST /api/machines/studiostudio/agents/codex/sign-in': { id: 'studiostudio~shellshellsh' } });
  render(<AgentLacks agent={agent('codex', 'Codex', { signedIn: false, toDo: { command: 'codex login' } })} beside="studiostudio~project" />);
  await waitFor(() => expect(said()).toBe('Codex is not signed in on studio yet.'));
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(await screen.findByText('studiostudio~shellshellsh')).toBeTruthy();
  expect(sent.map(({ where }) => where)).toEqual(['/api/machines/studiostudio/agents/codex/sign-in']);
});

test('one that is missing there is put there by the command that is seen, and with none at all the way leads to the list of them', async () => {
  coreOf(machines);
  const { rerender } = render(<AgentLacks agent={agent('codex', 'Codex', { installed: false, signedIn: null, toDo: { command: 'get codex' } })} beside="studiostudio~project" />);
  await waitFor(() => expect(said()).toBe('Codex is not installed on studio yet. get codex'));
  expect(screen.getByRole('button', { name: 'Install Codex there' })).toBeTruthy();
  rerender(<AgentLacks agent={null} beside="studiostudio~project" />);
  expect(said()).toBe('There is no agent on studio that can be used yet.');
  await userEvent.click(screen.getByRole('button', { name: 'Install an agent there' }));
  expect(location.pathname).toBe('/settings/machines');
});

test('where that computer is reached over ssh alone the agent is one of this computer, and is signed in here', async () => {
  const sent = coreOf({ '/api/machines': { ...machines['/api/machines'], machines: [{ ...studio, way: 'ssh' }] }, 'POST /api/agents/codex/sign-in': { id: 'shellshellsh' } });
  render(<AgentLacks agent={agent('codex', 'Codex', { signedIn: false, toDo: { command: 'codex login' } })} beside="studiostudio~project" />);
  await waitFor(() => expect(said()).toBe('Codex is not signed in on this computer.'));
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(await screen.findByText('shellshellsh')).toBeTruthy();
  expect(sent.map(({ where }) => where)).toEqual(['/api/agents/codex/sign-in']);
});

test('on this computer it is mended in place too, and a command with a gap is left to the person', async () => {
  const sent = coreOf({ 'POST /api/agents/codex/sign-in': { id: 'shellshellsh' } });
  const { rerender } = render(<AgentLacks agent={agent('codex', 'Codex', { signedIn: false, toDo: { command: 'codex login' } })} beside="project" />);
  expect(said()).toBe('Codex is not signed in on this computer.');
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(sent.map(({ where }) => where)).toEqual(['/api/agents/codex/sign-in']);
  rerender(<AgentLacks agent={agent('pi', 'Pi', { signedIn: false, toDo: { command: 'pi auth login <provider>' } })} beside="project" />);
  expect(said()).toBe('Pi is not signed in on this computer. Run this in a terminal: pi auth login <provider>');
});
