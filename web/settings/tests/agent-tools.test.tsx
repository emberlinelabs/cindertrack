import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { go } from '../../frame/place.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { FakeSocket, openFake } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { AgentTools } from '../agent-tools.tsx';
import { coreOf, keepsSettings, settings, values } from './help.ts';

beforeEach(async () => {
  await setLanguage('en');
  openLive({ open: openFake });
});
afterEach(() => {
  closeLive();
  vi.unstubAllGlobals();
});

test('other chats are closed to agents until the person opens them, and other projects only after that', async () => {
  const sent = coreOf(keepsSettings());
  render(<AgentTools />);
  act(() => void FakeSocket.last.opens().says({ type: 'lists', whole: true, projects: [], chats: [], goals: [], gone: [] }));
  expect((within(await screen.findByRole('radiogroup', { name: 'Other chats' })).getByRole('radio', { name: 'Off' }) as HTMLInputElement).checked).toBe(true);
  expect(screen.queryByRole('switch', { name: /^In other projects too/ })).toBeNull();
  await userEvent.click(screen.getByRole('radio', { name: 'May read and write' }));
  await userEvent.click(await screen.findByRole('switch', { name: /^In other projects too/ }));
  expect(sent.map(({ body }) => body)).toEqual([{ set: { agentsChats: 'write' } }, { set: { agentsChatsWide: true } }]);
});

test('the browser and the simulator are given to agents in all projects, or in one that then has its own way', async () => {
  const all = { ...values, agentsBrowser: true };
  const sent = coreOf({
    ...keepsSettings(), '/api/simulator/there': { there: true },
    '/api/settings?project=p': settings({ all, values: { ...all, agentsBrowser: false }, own: ['agentsBrowser'] }),
  });
  go({ view: 'settings', page: 'tools' });
  render(<AgentTools />);
  act(() => void FakeSocket.last.opens().says({ type: 'lists', whole: true, projects: [{ id: 'p', name: 'cindertrack', path: '/work', missing: false }], chats: [], goals: [], gone: [] }));
  const may = async (name: string) => screen.findByRole<HTMLInputElement>('switch', { name });
  expect((await may('Agents may use the simulator')).checked).toBe(false);
  expect(screen.queryByRole('switch', { name: 'Agents look at what they changed' })).toBeNull();
  await userEvent.click(await may('Agents may use the browser'));
  await userEvent.click(await may('Agents look at what they changed'));
  expect(sent.map(({ body }) => body)).toEqual([{ set: { agentsBrowser: true } }, { set: { agentsLook: true } }]);

  await userEvent.click(screen.getByRole('button', { name: 'All projects' }));
  await userEvent.click(await screen.findByRole('menuitemradio', { name: 'cindertrack' }));
  await waitFor(async () => expect((await may('Agents may use the browser')).checked).toBe(false));
  const row = within((await may('Agents may use the browser')).closest<HTMLElement>('.leaf-switch')!);
  // The arrow beside it says that this project has its own way, and leads back.
  await userEvent.click(row.getByRole('button', { name: 'Same as all' }));
  expect(sent.at(-1)!.body).toEqual({ giveBack: ['agentsBrowser'], project: 'p' });
  await userEvent.click(screen.getByRole('button', { name: 'cindertrack' }));
  await userEvent.click(await screen.findByRole('menuitemradio', { name: 'All projects' }));
});

test('a project that is taken off the list meanwhile stays the one the page is about: a press changes nothing, least of all for all', async () => {
  const sent = coreOf({
    ...keepsSettings(), '/api/simulator/there': { there: false }, '/api/settings?project=p': settings({ all: values }),
    'POST /api/settings': ({ project }: { project?: string }) => (project === 'p' ? Response.json({ error: { code: 'not-found', text: 'There is no such project.' } }, { status: 404 }) : settings()),
  });
  go({ view: 'settings', page: 'tools', project: 'p' });
  render(<AgentTools />);
  const other = { id: 'q', name: 'pocket-notes', path: '/notes', missing: false };
  const lists = (projects: (typeof other)[]) => act(() => void FakeSocket.last.says({ type: 'lists', whole: true, projects, chats: [], goals: [], gone: [] }));
  FakeSocket.last.opens();
  lists([{ id: 'p', name: 'cindertrack', path: '/work', missing: false }, other]);
  await screen.findByRole('button', { name: 'cindertrack' });
  await screen.findByRole('switch', { name: 'Agents may use the browser' });
  lists([other]);
  expect(await screen.findByRole('button', { name: 'Project removed' })).toBeTruthy();
  await userEvent.click(screen.getByRole('switch', { name: 'Agents may use the browser' }));
  expect(await screen.findByText('Not saved: There is no such project.')).toBeTruthy();
  expect(sent.map(({ body }) => body)).toEqual([{ set: { agentsBrowser: true }, project: 'p' }]);
  expect((screen.getByRole('switch', { name: 'Agents may use the browser' }) as HTMLInputElement).checked).toBe(false);

  // Also on the next page, such as a form for something new, and when none is left: until somebody chooses.
  act(() => go({ view: 'settings', page: 'tools' }));
  expect(await screen.findByRole('button', { name: 'Project removed' })).toBeTruthy();
  lists([]);
  expect(screen.getByRole('button', { name: 'Project removed' })).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Project removed' }));
  await userEvent.click(await screen.findByRole('menuitemradio', { name: 'All projects' }));
  // As ever where there is nothing to choose from.
  await waitFor(() => expect(screen.queryByRole('button', { name: /^(Project removed|All projects)$/ })).toBeNull());
  expect(window.location.search).toBe('');
});

test('how far agents arrange the screen is chosen here, at first when they are asked', async () => {
  const sent = coreOf(keepsSettings());
  render(<AgentTools />);
  act(() => void FakeSocket.last.opens().says({ type: 'lists', whole: true, projects: [], chats: [], goals: [], gone: [] }));
  expect((await screen.findByRole<HTMLInputElement>('radio', { name: 'When you ask' })).checked).toBe(true);
  await userEvent.click(screen.getByRole('radio', { name: 'Whenever it helps' }));
  expect(sent.map(({ body }) => body)).toEqual([{ set: { agentsScreen: 'free' } }]);
});
