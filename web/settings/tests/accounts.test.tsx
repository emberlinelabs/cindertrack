import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { ownAccount, type Account } from '../../../protocol/accounts.ts';
import type { Agent } from '../../../protocol/services.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { openFake } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { AccountPart } from '../account.tsx';
import { AccountLine } from '../accounts.tsx';
import { agent, agentsOf, coreOf } from './help.ts';

vi.mock('../../frame/pieces.tsx', () => ({ Piece: ({ id }: { id: string }) => <output>{id}</output> }));

beforeEach(async () => {
  await setLanguage('en');
  openLive({ open: openFake });
});
afterEach(() => {
  cleanup();
  closeLive();
  vi.unstubAllGlobals();
});

const mine: Account = { id: ownAccount, name: null, signedIn: true, account: 'robin@quay.example' };
const work: Account = { id: 'w1', name: 'Work', signedIn: true, account: 'mai@harbour.example' };
const agy = (accounts: Account[] | undefined, more: Partial<Agent> = {}): Agent => {
  const its = agent('antigravity', 'Antigravity', more);
  return { ...its, ...(accounts && { accounts }), abilities: { ...its.abilities, signOut: 'agy logout' } };
};
const part = (its: Agent) => <AccountPart agent={its} stands="Signed in: robin@quay.example" />;
const press = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }));
const meter = (id: string, share: number) => ({ id, span: 'week', only: null, share, resetsAt: null, blocked: false, at: Date.now() });

test('with one account its page is as ever and offers another; there is nothing to choose anywhere', () => {
  coreOf({});
  render(<>{part(agy([mine]))}<div data-testid="line"><AccountLine agent={agy([mine])} /></div></>);
  expect(screen.getByText('Signed in: robin@quay.example')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Sign out…' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Add…' })).toBeTruthy();
  expect(screen.queryByText(/keeps its account/)).toBeNull();
  expect(screen.getByTestId('line').textContent).toBe('');
});

test('an agent that can have only one account offers no other', () => {
  coreOf({});
  render(part(agy(undefined)));
  expect(screen.queryByRole('button', { name: 'Add…' })).toBeNull();
});

test('another one gets a name, and then its sign-in runs in a terminal one sees until it is done', async () => {
  const sent = coreOf({ 'POST /api/agents/antigravity/accounts': { id: 'w1' }, 'POST /api/agents/antigravity/sign-in': { id: 's1' }, 'DELETE /api/shells/s1?force=1': {}, 'POST /api/agents/look-again': agentsOf() });
  const { rerender } = render(part(agy([mine])));
  await press('Add…');
  await userEvent.type(screen.getByLabelText('Name'), ' Work ');
  await press('Sign in…');
  expect(await screen.findByText('s1')).toBeTruthy();
  expect(sent).toEqual([
    { method: 'POST', where: '/api/agents/antigravity/accounts', body: { name: 'Work' } },
    { method: 'POST', where: '/api/agents/antigravity/sign-in', body: { account: 'w1' } },
  ]);
  rerender(part(agy([mine, { ...work, signedIn: false, account: null }])));
  expect(screen.getByText('not signed in')).toBeTruthy();
  expect(screen.getByText('s1')).toBeTruthy();
  rerender(part(agy([mine, work])));
  await waitFor(() => expect(screen.queryByText('s1')).toBeNull());
});

test('of several each says who it is and what it has used, can be renamed, and goes only after a question', async () => {
  const sent = coreOf({
    '/api/plan': { agents: [{ adapter: 'antigravity', label: 'Antigravity', held: [], meters: [meter('7d', 0.61)], accountName: null, accounts: [{ id: 'w1', name: 'Work', held: [], meters: [meter('7d', 0.12)] }] }] },
    'POST /api/agents/antigravity/accounts/own': {}, 'DELETE /api/agents/antigravity/accounts/w1': {},
  });
  render(part(agy([mine, work])));
  expect(await screen.findByText('robin@quay.example, 61% used this week')).toBeTruthy();
  expect(screen.getByText('mai@harbour.example, 12% used this week')).toBeTruthy();

  await press('More for Main');
  expect(screen.queryByRole('menuitem', { name: 'Remove…' })).toBeNull();
  await userEvent.click(screen.getByRole('menuitem', { name: 'Rename…' }));
  await userEvent.type(screen.getByLabelText('Name'), 'Home');
  await press('Rename');
  expect(sent).toEqual([{ method: 'POST', where: '/api/agents/antigravity/accounts/own', body: { name: 'Home' } }]);

  await press('More for Work');
  await userEvent.click(screen.getByRole('menuitem', { name: 'Remove…' }));
  const dialog = screen.getByRole('dialog', { name: 'Remove the account “Work”?' });
  expect(sent).toHaveLength(1);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
  await waitFor(() => expect(sent.at(-1)).toEqual({ method: 'DELETE', where: '/api/agents/antigravity/accounts/w1', body: undefined }));
});

test('the first account can be signed in again while another one is in, and has nothing to sign out of', async () => {
  const sent = coreOf({ 'POST /api/agents/antigravity/sign-in': { id: 's1' }, 'DELETE /api/shells/s1?force=1': {}, 'POST /api/agents/look-again': agentsOf() });
  render(part(agy([{ ...mine, signedIn: false, account: null }, work])));
  await press('More for Main');
  expect(screen.queryByRole('menuitem', { name: 'Sign out…' })).toBeNull();
  await userEvent.keyboard('{Escape}');
  await press('Sign in');
  expect(await screen.findByText('s1')).toBeTruthy();
  expect(sent[0]).toEqual({ method: 'POST', where: '/api/agents/antigravity/sign-in', body: { account: ownAccount } });
});

test('new chats begin with the chosen one, for all or for a project, which can go back to what holds for all', async () => {
  const sent = coreOf({ 'POST /api/agents/antigravity/start': agentsOf() });
  const its = agy([mine, work]);
  const { rerender } = render(<AccountLine agent={{ ...its, start: { ...its.start, account: ownAccount } }} />);
  await press('Main');
  await userEvent.click(screen.getByRole('menuitemradio', { name: /Work/ }));
  expect(sent.at(-1)!.body).toEqual({ account: 'w1' });

  rerender(<AccountLine project="p" agent={{ ...its, start: { ...its.start, account: 'w1' }, chosen: { all: {}, project: { account: 'w1' } } }} />);
  expect(screen.getByText('this project only')).toBeTruthy();
  await press('Work');
  await userEvent.click(screen.getByRole('menuitemradio', { name: 'Same as all' }));
  expect(sent.at(-1)!.body).toEqual({ account: null, project: 'p' });
});
