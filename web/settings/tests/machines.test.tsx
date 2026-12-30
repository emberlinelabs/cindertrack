import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Machine } from '../../../protocol/machines.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { openFake } from '../../live/tests/help.ts';
import { Machines } from '../machines.tsx';
import { coreOf } from './help.ts';

const machine = (state: Machine['state'], more: Partial<Machine> = {}): Machine => ({ id: 'studiostudio', name: 'studio', host: 'studio', state, seenAt: null, words: '', fingerprint: null, there: null, offers: null, ...more });
const listOf = (...machines: Machine[]) => ({ machines, hosts: ['nas', 'mac-mini'], version: '2.1.0' });
const where = '/api/machines/studiostudio';
beforeEach(() => {
  openLive({ open: openFake });
});
afterEach(() => {
  closeLive();
  vi.unstubAllGlobals();
});
const buttons = async () => within(await screen.findByRole('group', { name: 'studio' })).getAllByRole('button').map((one) => one.getAttribute('aria-label') ?? one.textContent);

test('an unknown key is agreed to with the very fingerprint that was seen', async () => {
  const sent = coreOf({ '/api/machines': listOf(machine('unknown-key', { fingerprint: 'SHA256:abc' })), [`POST ${where}`]: {} });
  render(<Machines />);
  expect(await screen.findByText('SHA256:abc')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'This is the key' }));
  await waitFor(() => expect(sent).toEqual([{ method: 'POST', where, body: { do: 'trust', fingerprint: 'SHA256:abc' } }]));
});

test('a changed key says why, and no button goes on', async () => {
  coreOf({ '/api/machines': listOf(machine('changed-key', { words: 'SHA256:new\nHost key for studio has changed' })) });
  render(<Machines />);
  expect((await screen.findByRole('alert')).textContent).toContain('posing as it');
  expect(screen.getByText(/SHA256:new/)).toBeTruthy();
  expect(await buttons()).toEqual(['studio', 'Copy']);
});

test('nothing is put there before a yes that says what goes where', async () => {
  const sent = coreOf({ '/api/machines': listOf(machine('no-app', { offers: '2.1.0', there: { version: null, node: '24.1.0' } })), [`POST ${where}`]: {} });
  render(<Machines />);
  expect((await screen.findByText(/It needs no root/)).textContent).toContain('~/.cindertrack/app/2.1.0');
  expect(sent).toEqual([]);
  await userEvent.click(screen.getByRole('button', { name: 'Put it there' }));
  await waitFor(() => expect(sent.map(({ body }) => body)).toEqual([{ do: 'put' }]));
});

test('what each state offers', async () => {
  const table: [Machine, (string | null)[], RegExp][] = [
    [machine('on', { there: { version: '2.1.0', node: '24.1.0' } }), ['studio'], /Connected, CinderTrack 2\.1\.0/],
    [machine('on', { there: { version: '2.0.0', node: '24.1.0' }, offers: '2.1.0' }), ['Update to 2.1.0', 'studio'], /CinderTrack 2\.0\.0/],
    [machine('away', { seenAt: Date.now(), words: 'Connection timed out' }), ['Connect again', 'studio'], /Out of reach since/],
    [machine('away'), ['Connect again', 'studio'], /Not reached yet/],
    [machine('stopped'), ['Start it there', 'studio'], /was ended there/],
    [machine('signed-out'), ['Pair again', 'studio'], /has signed this one out/],
    [machine('not-let-in', { host: 'sam@studio:2222' }), ['Connect again', 'studio', 'Copy'], /ssh -p 2222 sam@studio/],
    [machine('no-node', { there: { version: null, node: '18.2.0' } }), ['Connect again', 'studio', 'Copy'], /Node 18\.2\.0/],
    [machine('no-app'), ['Connect again', 'studio'], /was not packed/],
    [machine('other-protocol', { there: { version: '3.0.0', node: '24.1.0' } }), ['Connect again', 'studio'], /newer than here \(2\.1\.0\)/],
    [machine('twice', { words: 'nas' }), ['studio'], /This is nas/],
    [machine('putting'), ['studio'], /Putting CinderTrack there/],
  ];
  for (const [one, offered, says] of table) {
    coreOf({ '/api/machines': listOf(one) });
    openLive({ open: openFake });
    const { unmount } = render(<Machines />);
    expect(await buttons(), one.state).toEqual(offered);
    expect(screen.getByRole('group', { name: 'studio' }).textContent, one.state).toMatch(says);
    unmount();
  }
});

test('a machine is added by name or from the config; what is refused stays in the field with the reason', async () => {
  const sent = coreOf({
    '/api/machines': listOf(),
    'POST /api/machines': ({ host }: { host: string }) => (host === 'nas' ? { machine: machine('connecting') } : Response.json({ error: { code: 'no-host', text: 'This is no name ssh can go to.' } }, { status: 400 })),
  });
  render(<Machines />);
  await userEvent.click(await screen.findByRole('button', { name: 'Add…' }));
  const field = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Name or address' });
  await userEvent.type(field, '-oProxyCommand=x{Enter}');
  expect((await screen.findByRole('alert')).textContent).toContain('no name ssh can go to');
  expect(field.value).toBe('-oProxyCommand=x');
  await userEvent.click(screen.getByRole('button', { name: 'Choose one' }));
  await userEvent.click(await screen.findByRole('menuitemradio', { name: 'nas' }));
  expect(field.value, 'it is only filled in').toBe('nas');
  await userEvent.click(screen.getByRole('button', { name: 'Add' }));
  await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Name or address' })).toBeNull());
  expect(sent.map(({ body }) => body.host)).toEqual(['-oProxyCommand=x', 'nas']);
});

test('taking one off is asked about, and says what stays', async () => {
  const sent = coreOf({ '/api/machines': listOf(machine('on')), [`DELETE ${where}`]: {} });
  render(<Machines />);
  await userEvent.click(await screen.findByRole('button', { name: 'studio' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Take this computer off…' }));
  expect((await screen.findByRole('dialog', { name: 'Take studio off?' })).textContent).toContain('stay as they are');
  await userEvent.click(screen.getByRole('button', { name: 'Take off' }));
  await waitFor(() => expect(sent.map(({ method }) => method)).toEqual(['DELETE']));
});
