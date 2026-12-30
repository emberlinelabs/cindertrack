import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Machine } from '../../../protocol/machines.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { openFake } from '../../live/tests/help.ts';
import { Machines } from '../machines.tsx';
import { coreOf } from './help.ts';

const machine = (state: Machine['state'], more: Partial<Machine> = {}): Machine => ({ id: 'studiostudio', name: 'studio', host: 'studio', way: 'app', state, seenAt: null, words: '', fingerprint: null, there: null, offers: null, brings: null, noNode: null, putting: null, callback: null, distro: null, ...more });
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
  const what = (await screen.findByRole('group', { name: 'studio' })).textContent;
  expect(what).toContain('~/.cindertrack/app/2.1.0');
  expect(what).toContain('the Node that is there, 24.1.0');
  expect(sent).toEqual([]);
  await userEvent.click(screen.getByRole('button', { name: 'Put it there' }));
  await waitFor(() => expect(sent.map(({ body }) => body)).toEqual([{ do: 'put' }]));
});

test('a Node that goes along is named with its size before the yes, and what went wrong the last time', async () => {
  coreOf({ '/api/machines': listOf(machine('no-app', { offers: '2.1.0', brings: { node: '24.24.0', bytes: 58_151_492 }, words: 'It could not be unpacked. No space left on device' })) });
  render(<Machines />);
  expect(await screen.findByText(/Node 24\.24\.0 goes along, 58 MB/)).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toContain('No space left on device');
});

test('how far it is stands beside what is under way, and is not read aloud with each megabyte', async () => {
  coreOf({ '/api/machines': listOf(machine('putting', { putting: { step: 'send-node', done: 31_200_000, all: 58_151_492 } })) });
  render(<Machines />);
  expect((await screen.findByRole('group', { name: 'studio' })).textContent).toContain('Sending Node there, 31 of 58 MB');
  expect(screen.getAllByRole('status').map((one) => one.textContent)).toEqual(['Sending Node there']);
});

test('a computer without CinderTrack is worked on in one of two ways, and nothing is offered before one is chosen', async () => {
  const sent = coreOf({ '/api/machines': listOf(machine('no-app', { way: null, offers: '2.1.0' })), [`POST ${where}`]: {} });
  render(<Machines />);
  const ways = within(await screen.findByRole('radiogroup', { name: 'How you work on studio' })).getAllByRole<HTMLInputElement>('radio');
  expect(ways.map(({ checked }) => checked)).toEqual([false, false]);
  expect(await buttons()).toEqual(['studio']);
  await userEvent.click(ways[1]!);
  await waitFor(() => expect(sent.map(({ body }) => body)).toEqual([{ do: 'way', way: 'ssh' }]));
});

test('over ssh alone it says so, and the way can be changed', async () => {
  const sent = coreOf({ '/api/machines': listOf(machine('on', { way: 'ssh' })), [`POST ${where}`]: {} });
  render(<Machines />);
  expect((await screen.findByRole('group', { name: 'studio' })).textContent).toContain('Connected over ssh');
  expect(screen.queryByRole('radio')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'studio' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Change how you work there' }));
  const [app, ssh] = await screen.findAllByRole<HTMLInputElement>('radio');
  expect([app!.checked, ssh!.checked]).toEqual([false, true]);
  await userEvent.click(app!);
  await waitFor(() => expect(sent.map(({ body }) => body)).toEqual([{ do: 'way', way: 'app' }]));
  await waitFor(() => expect(screen.queryByRole('radio')).toBeNull());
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
    [machine('on', { words: 'Node does not run there.', offers: '2.1.0' }), ['Update to 2.1.0', 'studio'], /Node does not run there/],
    [machine('no-node', { noNode: 'musl', words: 'Linux aarch64, musl libc (aarch64)' }), ['Connect again', 'studio', 'Copy'], /Linux aarch64, musl.*apk add nodejs npm/],
    [machine('no-node', { noNode: 'old', words: 'Linux x86_64, glibc 2.17' }), ['Connect again', 'studio'], /glibc 2\.17.*glibc 2\.28/],
    [machine('no-node', { noNode: 'unknown', words: 'Linux riscv64, glibc 2.39' }), ['Connect again', 'studio'], /riscv64/],
    [machine('no-app'), ['Connect again', 'studio'], /was not packed/],
    [machine('other-protocol', { there: { version: '3.0.0', node: '24.1.0' } }), ['Connect again', 'studio'], /newer than here \(2\.1\.0\)/],
    [machine('twice', { words: 'nas' }), ['studio'], /This is nas/],
    [machine('putting', { putting: { step: 'start', done: 0, all: 0 } }), ['studio'], /Unpacking and starting it there(?!.* 0 of)/],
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

test('of a Windows with several Linux systems one is chosen, and one without any says how to get it', async () => {
  const sent = coreOf({ '/api/machines': listOf(machine('pick-distro', { distro: { all: ['Ubuntu-24.04', 'Debian'], its: null } })), [`POST ${where}`]: {} });
  const { unmount } = render(<Machines />);
  expect(await screen.findByText('Windows. In which Linux do you work?')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Debian' }));
  await waitFor(() => expect(sent).toEqual([{ method: 'POST', where, body: { do: 'distro', distro: 'Debian' } }]));
  unmount();
  closeLive();
  openLive({ open: openFake });

  coreOf({ '/api/machines': listOf(machine('pick-distro', { words: 'Windows Subsystem for Linux has no installed distributions.', distro: { all: [], its: null } })) });
  render(<Machines />);
  expect(await screen.findByText('Windows, without a Linux to work in')).toBeTruthy();
  expect(screen.getByText(/That Windows says: Windows Subsystem for Linux has no installed distributions/)).toBeTruthy();
  expect(screen.getByText('wsl --install')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Connect again' })).toBeTruthy();
});

test('the Linux it goes into stands beside the name', async () => {
  coreOf({ '/api/machines': listOf(machine('away', { distro: { all: ['Debian'], its: 'Debian' } })) });
  render(<Machines />);
  expect((await screen.findByRole('group', { name: 'studio' })).textContent).toMatch(/^studioDebian, /);
});
