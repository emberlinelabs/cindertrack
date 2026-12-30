import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Person } from '../../../protocol/people.ts';
import { forgetAnswers } from '../../live/answers.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { openFake } from '../../live/tests/help.ts';
import { PeoplePage } from '../people.tsx';
import { Settings } from '../settings.tsx';
import { agentsOf, coreOf, settings } from './help.ts';

const person = (more: Partial<Person> = {}): Person => ({ id: 'abcd1234', name: 'Ann', since: 1, state: 'here', devices: 2, working: 0, terminal: true, asks: false, shared: [], ...more });
const invite = { code: 'ABCD-EFGH', until: Date.now() + 60_000, link: 'https://mac.example.ts.net/#in=ABCD-EFGH', picture: '<svg/>' };
const space = { '/api/people/abcd1234/space': { bytes: 5_300_000, isAll: true } };
beforeEach(() => {
  openLive({ open: openFake });
});
afterEach(() => {
  closeLive();
  forgetAnswers();
  vi.unstubAllGlobals();
});
const press = (name: string) => screen.findByRole('button', { name }).then((button) => userEvent.click(button));

test('who is here is told by numbers; before a code is made it says in plain words what it means', async () => {
  const sent = coreOf({ '/api/people': { can: true, people: [person({ working: 1, asks: true })] }, 'POST /api/people': invite, ...space });
  render(<PeoplePage />);
  const line = await screen.findByRole('group', { name: 'Ann' });
  await waitFor(() => expect(line.textContent).toMatch(/2 devices, 1 chat at work, agents ask before every command, since .*, 5\.3 MB/));
  await press('Add…');
  expect(screen.getByText('Invite only people you would hand this computer to, unlocked.')).toBeTruthy();
  expect(screen.getByText(/can read what that account can read/)).toBeTruthy();
  await press('Make a code');
  expect(sent, 'without a name nobody is invited').toEqual([]);
  await userEvent.type(screen.getByLabelText('Name of the person'), 'Sam');
  await userEvent.click(screen.getByRole('switch', { name: /May open a terminal/ }));
  await press('Make a code');
  expect(await screen.findByText('ABCD-EFGH')).toBeTruthy();
  expect(sent).toEqual([{ method: 'POST', where: '/api/people', body: { name: 'Sam', terminal: false, asks: false } }]);
});

test('taken off and deleted are two things, and each is asked before', async () => {
  let people = [person()];
  const sent = coreOf({ '/api/people': () => ({ can: true, people }), 'DELETE /api/people/abcd1234': {}, 'DELETE /api/people/abcd1234/folder': {}, ...space });
  const { unmount } = render(<PeoplePage />);
  await userEvent.click(within(await screen.findByRole('group', { name: 'Ann' })).getByRole('button', { name: 'Ann' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Take off this computer…' }));
  expect(screen.getByRole('dialog').textContent).toContain('Their folder stays');
  expect(sent).toEqual([]);
  await press('Take off');
  await waitFor(() => expect(sent.map(({ where }) => where)).toEqual(['/api/people/abcd1234']));
  unmount();
  forgetAnswers();
  people = [person({ state: 'off', devices: 0 })];
  render(<PeoplePage />);
  expect(await screen.findByText('Folder still here: 5.3 MB')).toBeTruthy();
  await press('Delete the folder…');
  expect(screen.getByRole('dialog').textContent).toContain('5.3 MB go for good');
  await press('Delete for good');
  await waitFor(() => expect(sent.map(({ where }) => where)).toContain('/api/people/abcd1234/folder'));
});

test('why a folder could not be deleted is said in the card of those who are gone, where it was pressed', async () => {
  const people = [person(), person({ id: 'wxyz9876', name: 'Sam', state: 'off', devices: 0 })];
  coreOf({ '/api/people': { can: true, people }, 'DELETE /api/people/wxyz9876/folder': Response.json({ error: { code: 'busy', text: 'A program still uses it' } }, { status: 409 }), ...space, '/api/people/wxyz9876/space': { bytes: 1_000_000, isAll: true } });
  render(<PeoplePage />);
  await press('Delete the folder…');
  await press('Delete for good');
  const why = await screen.findByRole('alert');
  expect(why.textContent).toContain('A program still uses it');
  expect([why.closest('section')!.textContent!.includes('Sam'), why.closest('section')!.textContent!.includes('Ann')]).toEqual([true, false]);
});

test('a guest is told whose computer it is and is shown nothing that belongs to it', async () => {
  const house = { version: '2', first: false, language: 'en', layout: 'inline', colours: 'computer', computer: { name: 'mac', system: 'mac', home: '/w' }, device: { id: 'd', name: 'D' } };
  const names = async (guest: object | null) => {
    coreOf({ '/api/house': { ...house, guest }, '/api/agents': agentsOf(), '/api/settings': settings() });
    const { unmount } = render(<Settings page="devices" />);
    await waitFor(() => expect(Boolean(screen.queryByRole('link', { name: 'People' }))).toBe(guest === null));
    const all = screen.getAllByRole('link').map((one) => one.textContent);
    unmount();
    forgetAnswers();
    return all;
  };
  const [owner, guest] = [await names(null), await names({ of: 'Max', terminal: true })];
  expect(owner.filter((name) => !guest.includes(name))).toHaveLength(2);
  expect(guest).toContain('Space');
});
