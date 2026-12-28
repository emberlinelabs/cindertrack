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
  expect(((await screen.findByRole('radio', { name: 'Off' })) as HTMLInputElement).checked).toBe(true);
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
  expect(row.getByText('this project only')).toBeTruthy();
  await userEvent.click(row.getByRole('button', { name: 'Same as all' }));
  expect(sent.at(-1)!.body).toEqual({ giveBack: ['agentsBrowser'], project: 'p' });
  await userEvent.click(screen.getByRole('button', { name: 'cindertrack' }));
  await userEvent.click(await screen.findByRole('menuitemradio', { name: 'All projects' }));
});
