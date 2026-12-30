import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { Agent } from '../../../protocol/services.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { openFake } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { AccountPart } from '../account.tsx';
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
const part = (signOut: string | false, more: Partial<Agent> = {}) => {
  const its = agent('claude', 'Claude', more);
  return <AccountPart agent={{ ...its, abilities: { ...its.abilities, signOut } }} stands="Signed in: me@example.com" />;
};
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));

test('signing out is asked first and says what else it holds for; the command then runs in a terminal one sees', async () => {
  const sent = coreOf({ 'POST /api/agents/claude/sign-out': { id: 's1' }, 'DELETE /api/shells/s1?force=1': {}, 'POST /api/agents/look-again': agentsOf() });
  render(part('claude auth logout'));
  expect(screen.getByText('Signed in: me@example.com')).toBeTruthy();
  await press('Sign out…');
  expect(screen.getByRole('dialog').textContent).toContain('It holds for Claude in your own terminal too');
  await press('Cancel');
  expect(sent).toEqual([]);
  await press('Sign out…');
  await press('Sign out');
  expect(sent).toEqual([{ method: 'POST', where: '/api/agents/claude/sign-out', body: undefined }]);
  expect(await screen.findByText('s1')).toBeTruthy();
  await press('Close');
  expect(sent.at(-1)).toMatchObject({ method: 'DELETE', where: '/api/shells/s1?force=1' });
});

test('a sign-out that does not begin says why behind the part, until one closes it, and can be tried again', async () => {
  coreOf({ 'POST /api/agents/claude/sign-out': Response.json({ error: { code: 'cannot', text: 'No terminal opens here' } }, { status: 500 }) });
  render(part('claude auth logout'));
  await press('Sign out…');
  await press('Sign out');
  const why = await screen.findByRole('alert');
  expect(why.textContent).toContain('No terminal opens here');
  expect(screen.getByRole('button', { name: 'Sign out…' }).compareDocumentPosition(why) & Node.DOCUMENT_POSITION_FOLLOWING, 'it pushes nothing away').toBeTruthy();
  await userEvent.click(within(why).getByRole('button', { name: 'Close' }));
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a command with a part to fill in is shown to be run by hand', async () => {
  coreOf({});
  render(part('pi auth logout <provider>'));
  await press('Sign out…');
  expect(screen.getByText('pi auth logout <provider>')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
});

test('one that only its own program signs out says so, and one without an account has nothing to leave', () => {
  coreOf({});
  const { rerender } = render(part(false));
  expect(screen.getByText('To sign out, use Claude’s own program')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Sign out…' })).toBeNull();
  rerender(part('claude auth logout', { isFree: true, signedIn: null }));
  expect(screen.queryByRole('button', { name: 'Sign out…' })).toBeNull();
});
