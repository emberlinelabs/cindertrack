import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { closeLive, openLive } from '../../live/here.ts';
import { FakeSocket, openFake } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { AgentTools } from '../agent-tools.tsx';
import { coreOf, keepsSettings } from './help.ts';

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
