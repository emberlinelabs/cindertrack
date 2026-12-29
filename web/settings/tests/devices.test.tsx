import { act as inReact, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { answersChanged } from '../../live/answers.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { meet } from '../../live/key.ts';
import { openFake } from '../../live/tests/help.ts';
import { Devices } from '../devices.tsx';
import { coreOf, keepsSettings } from './help.ts';

const mac = { id: 'mac', name: 'Mac, Chrome', createdAt: 1, seenAt: Date.now(), here: true, rings: false, self: true };
const phone = { id: 'phone', name: 'iPhone, Safari', createdAt: 2, seenAt: Date.now(), here: false, rings: true, self: false };
const code = { code: 'ABCD-2345', until: Date.now() + 300_000, link: 'https://mac.example.ts.net/#in=ABCD-2345', picture: '<svg xmlns="http://www.w3.org/2000/svg"/>' };
const off = { state: 'off', address: 'https://mac.example.ts.net', way: 'network', isOpen: false, funnel: false };
const nobody = { open: [], closedUntil: null };

beforeEach(() => {
  openLive({ open: openFake });
});
afterEach(() => {
  closeLive();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const press = async (name: string | RegExp, role = 'button') => userEvent.click(await screen.findByRole(role, { name }));

test('a code is shown only on a press, and goes away when a device has come in with it', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  let devices = [mac];
  coreOf({ ...keepsSettings(), '/api/knocks': nobody, '/api/reach': off, '/api/devices': () => devices, 'POST /api/codes': code });
  render(<Devices />);
  expect(await screen.findByRole('button', { name: 'Show a code for another device' })).toBeTruthy();
  expect(screen.queryByRole('img', { name: /QR code/ })).toBe(null);
  await press('Show a code for another device');
  expect(await screen.findByText('ABCD-2345')).toBeTruthy();
  expect(screen.getByRole('img', { name: /QR code/ }).getAttribute('src')).toMatch(/^data:image\/svg/);
  devices = [mac, phone];
  await inReact(async () => void vi.advanceTimersByTime(3000));
  expect(await screen.findByText('iPhone, Safari is in')).toBeTruthy();
  expect(screen.queryByText('ABCD-2345')).toBe(null);
});

test('how a phone gets here: what is missing, and what is open to everybody stands first', async () => {
  coreOf({ ...keepsSettings(), '/api/knocks': nobody, '/api/devices': [mac], '/api/wifi': { state: 'no-network' }, '/api/reach': { state: 'taken', by: 'http://127.0.0.1:8080', toEnd: 'tailscale serve --https=443 off', funnel: true } });
  render(<Devices />);
  expect((await screen.findByRole('alert')).textContent).toContain('Tailscale Funnel');
  expect(screen.getByText(/serves another program: http:\/\/127\.0\.0\.1:8080/)).toBeTruthy();
  expect(screen.getByText('tailscale serve --https=443 off')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Open it for the phone' }), 'an address that is taken is left alone').toBe(null);
});

test('the address of a program that is gone is said to be so, and taken by a press', async () => {
  const gone = { address: 'https://mac.example.ts.net', by: 'http://127.0.0.1:3002' };
  const sent = coreOf({ ...keepsSettings(), '/api/knocks': nobody, '/api/devices': [mac], '/api/reach': { ...off, address: 'https://mac.example.ts.net:8443', gone }, 'POST /api/reach': {} });
  render(<Devices />);
  expect(await screen.findByText(/still leads to http:\/\/127\.0\.0\.1:3002/)).toBeTruthy();
  expect(screen.getByText(/https:\/\/mac\.example\.ts\.net:8443/)).toBeTruthy();
  await press('Open it for the phone');
  await press('Use this address for CinderTrack');
  expect(sent.map(({ body }) => body)).toEqual([{ on: true }, { on: true, instead: gone.by }]);
});

test('the way over Wi-Fi: what it is worth stands there first, one press opens it, and its picture has nothing to type', async () => {
  let wifi: object = { state: 'off', address: 'http://192.168.1.5:3003' };
  const link = `http://192.168.1.5:3003/#in=ABCD-2345&with=${'x'.repeat(43)}`;
  const sent = coreOf({ ...keepsSettings(), '/api/knocks': nobody, '/api/devices': [mac], '/api/reach': { state: 'not-installed', funnel: false }, '/api/wifi': () => wifi, 'POST /api/wifi': () => (wifi = { ...wifi, state: 'on' }), 'POST /api/codes': { ...code, link } });
  render(<Devices />);
  expect(await screen.findByText(/could take over this computer/)).toBeTruthy();
  await press('Open it in this Wi-Fi');
  expect(await screen.findByText(/opens it at http:\/\/192\.168\.1\.5:3003/)).toBeTruthy();
  expect(sent.map(({ body }) => body)).toEqual([{ on: true }]);
  await press('Show the code for this Wi-Fi');
  expect(sent.at(-1)!.body).toEqual({ way: 'wifi' });
  expect(await screen.findByRole('img', { name: /QR code/ })).toBeTruthy();
  expect(screen.queryByText('ABCD-2345')).toBe(null);
  expect(screen.getByText(/while it is in this Wi-Fi/)).toBeTruthy();
});

test('a network whose router is not known offers nothing but to look again', async () => {
  coreOf({ ...keepsSettings(), '/api/knocks': nobody, '/api/devices': [mac], '/api/reach': off, '/api/wifi': { state: 'not-known' } });
  render(<Devices />);
  expect(await screen.findByText(/other networks might be taken for this one/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Open it in this Wi-Fi' })).toBe(null);
  expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy();
});

test('with both ways open each has its code', async () => {
  const sent = coreOf({ ...keepsSettings(), '/api/knocks': nobody, '/api/devices': [mac], '/api/reach': { ...off, state: 'on', toEnd: 'tailscale serve off' }, '/api/wifi': { state: 'on', address: 'http://192.168.1.5:3003' }, 'POST /api/codes': code });
  render(<Devices />);
  await press('Show the code for this Wi-Fi');
  await press('Show a code for another device');
  await waitFor(() => expect(sent.map(({ body }) => body)).toEqual([{ way: 'wifi' }, {}]));
});

test('there is no picture to scan as long as a phone cannot follow it, and no old one once the address is another', async () => {
  coreOf({ ...keepsSettings(), '/api/knocks': nobody, '/api/devices': [mac], '/api/reach': off, 'POST /api/reach': {}, 'POST /api/codes': { ...code, link: 'http://127.0.0.1:3003/#in=ABCD-2345' } });
  render(<Devices />);
  await press('Show a code for another device');
  expect(await screen.findByText('http://127.0.0.1:3003/#in=ABCD-2345')).toBeTruthy();
  expect(screen.queryByRole('img', { name: /QR code/ })).toBe(null);
  expect(screen.queryByText(/Scan it with the phone/)).toBe(null);
  await press('Open it for the phone');
  await waitFor(() => expect(screen.queryByText('ABCD-2345')).toBe(null));
});

test('a device is renamed, and signed out only after a second yes', async () => {
  const sent = coreOf({ ...keepsSettings(), '/api/knocks': nobody, '/api/devices': [phone, mac], '/api/reach': off, 'POST /api/devices/phone': {}, 'DELETE /api/devices/phone': {} });
  render(<Devices />);
  const lines = await waitFor(() => {
    const found = screen.getAllByRole('button', { name: /Chrome|Safari/ });
    expect(found).toHaveLength(2);
    return found;
  });
  expect(lines.map((line) => line.getAttribute('aria-label'))).toEqual(['Mac, Chrome', 'iPhone, Safari']);
  expect(screen.getByText('this one, open now')).toBeTruthy();
  await userEvent.click(lines[1]!);
  await press('Rename', 'menuitem');
  await userEvent.clear(screen.getByLabelText('New name'));
  await userEvent.type(screen.getByLabelText('New name'), 'Phone{Enter}');
  await userEvent.click(lines[1]!);
  await press('Sign this device out…', 'menuitem');
  expect(sent).toEqual([{ method: 'POST', where: '/api/devices/phone', body: { name: 'Phone' } }]);
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Sign iPhone, Safari out?' })).getByRole('button', { name: 'Sign out' }));
  expect(sent.at(-1)).toMatchObject({ method: 'DELETE', where: '/api/devices/phone' });
});

test('this device goes to the door only once it is signed out', async () => {
  let isRefused = true;
  const refusal = () => Response.json({ error: { code: 'x', text: 'The list cannot be written.' } }, { status: 500 });
  coreOf({ ...keepsSettings(), '/api/knocks': nobody, '/api/devices': [mac], '/api/reach': off, 'DELETE /api/devices/mac': () => (isRefused ? refusal() : {}) });
  const went = vi.spyOn(location, 'assign').mockImplementation(() => {});
  render(<Devices />);
  const signOut = async () => {
    await press('Mac, Chrome');
    await press('Sign this device out…', 'menuitem');
    await userEvent.click(within(await screen.findByRole('dialog')).getAllByRole('button').at(-1)!);
  };
  await signOut();
  expect(await screen.findByText('The list cannot be written.')).toBeTruthy();
  expect(went).not.toHaveBeenCalled();
  isRefused = false;
  await signOut();
  await waitFor(() => expect(went).toHaveBeenCalledWith('/'));
});

const open = { state: 'on', address: 'https://mac.example.ts.net', toEnd: 'tailscale serve off', way: 'network', isOpen: false, funnel: false };
const anywhere = { ...open, way: 'anywhere', isOpen: true };

test('from anywhere: a second way that says what it means, opened by its own press, and told for as long as it is open', async () => {
  let reach: object = open;
  const sent = coreOf({ ...keepsSettings(), '/api/knocks': nobody, '/api/devices': [mac], '/api/wifi': { state: 'no-network' }, '/api/reach': () => reach, 'POST /api/reach': ({ way }: { way?: string }) => (reach = way === 'anywhere' ? anywhere : open), 'POST /api/codes': code });
  render(<Devices />);
  const ways = (await screen.findAllByRole('heading', { level: 3 })).map(({ textContent }) => textContent);
  expect(ways).toEqual(['Through Tailscale', 'From anywhere', 'On the same Wi-Fi']);
  expect(screen.queryByText(/Open to the internet at/)).toBe(null);
  await press('Open it to the internet');
  expect(await screen.findByText(/Open to the internet at https:\/\/mac\.example\.ts\.net/)).toBeTruthy();
  expect(screen.getByText(/Keys for programs, calls of schedules and people you invited/)).toBeTruthy();
  await press('Show a code for another device');
  expect(await screen.findByText(/two words/)).toBeTruthy();
  await press('Close it to the internet');
  await waitFor(() => expect(screen.queryByText(/Open to the internet at/)).toBe(null));
  expect(sent.filter(({ where }) => where === '/api/reach').map(({ body }) => body)).toEqual([{ on: true, way: 'anywhere' }, { on: true, way: 'network' }]);
});

test('what Tailscale does not allow leads to its page, although the way in the own network is open', async () => {
  const link = 'https://login.tailscale.com/f/funnel?node=n1';
  coreOf({ ...keepsSettings(), '/api/knocks': nobody, '/api/devices': [mac], '/api/wifi': { state: 'no-network' }, '/api/reach': open, 'POST /api/reach': { state: 'not-allowed', link, way: 'network', isOpen: false, funnel: false } });
  render(<Devices />);
  await press('Open it to the internet');
  expect((await screen.findByRole('link', { name: 'Tailscale\'s page' })).getAttribute('href')).toBe(link);
  expect(screen.getByRole('button', { name: 'Open it to the internet' })).toBeTruthy();
});

test('what was chosen can be taken back while Tailscale is away, and what nobody chose can be kept or closed', async () => {
  const sent = coreOf({ ...keepsSettings(), '/api/knocks': nobody, '/api/devices': [mac], '/api/wifi': { state: 'no-network' }, '/api/reach': { state: 'not-connected', way: 'anywhere', isOpen: false, funnel: false }, 'POST /api/reach': { state: 'not-connected', way: 'network', isOpen: false, funnel: false } });
  const { unmount } = render(<Devices />);
  expect(await screen.findByText(/Tailscale is not connected/)).toBeTruthy();
  await press('Close it to the internet');
  expect(sent.at(-1)!.body).toEqual({ on: true, way: 'network' });
  expect(screen.queryByRole('button', { name: 'Open it to the internet' })).toBe(null);
  unmount();
  closeLive();
  openLive({ open: openFake });
  const byHand = coreOf({ ...keepsSettings(), '/api/knocks': nobody, '/api/devices': [mac], '/api/wifi': { state: 'no-network' }, '/api/reach': { ...open, isOpen: true, funnel: true }, 'POST /api/reach': anywhere });
  render(<Devices />);
  expect((await screen.findByRole('alert')).textContent).toMatch(/lets nobody in/);
  await press('Keep it open');
  await press('Close it to the internet');
  expect(byHand.map(({ body }) => body)).toEqual([{ on: true, way: 'anywhere' }, { on: true, way: 'network' }]);
});

test('a code that a device asks with is spent, and goes away with the question', async () => {
  let open: object[] = [{ id: 'old', name: 'Old', words: 'velvet comet', until: Date.now() + 1000, code: 'ABCD' }];
  coreOf({ ...keepsSettings(), '/api/knocks': () => ({ open, closedUntil: null }), '/api/devices': [mac], '/api/wifi': { state: 'no-network' }, '/api/reach': anywhere, 'POST /api/codes': code });
  render(<Devices />);
  await press('Show a code for another device');
  expect(await screen.findByText('ABCD-2345')).toBeTruthy();
  open = [...open, { id: 'new', name: 'iPhone', words: 'amber otter', until: Date.now() + 1000, code: 'ABCD' }];
  await inReact(async () => answersChanged(['knocks']));
  await waitFor(() => expect(screen.queryByText('ABCD-2345')).toBe(null));
  expect(screen.getByRole('button', { name: 'Show a code for another device' })).toBeTruthy();
});

test('where Tailscale has lost the way that was chosen it can be opened again, or closed here too', async () => {
  for (const lost of [{ ...off, way: 'anywhere' }, { ...open, way: 'anywhere' }]) {
    const sent = coreOf({ ...keepsSettings(), '/api/knocks': nobody, '/api/devices': [mac], '/api/wifi': { state: 'no-network' }, '/api/reach': lost, 'POST /api/reach': anywhere });
    const { unmount } = render(<Devices />);
    expect(await screen.findByText(/does not lead there now/)).toBeTruthy();
    await press('Open it to the internet');
    expect(sent.at(-1)!.body).toEqual({ on: true, way: 'anywhere' });
    expect(screen.getByRole('button', { name: 'Close it to the internet' })).toBeTruthy();
    unmount();
    closeLive();
    openLive({ open: openFake });
  }
});

test('with a Tailscale that marks nobody the internet is not offered, and a Funnel by hand is only to be closed', async () => {
  let reach: object = { ...open, tooOld: true };
  const sent = coreOf({ ...keepsSettings(), '/api/knocks': nobody, '/api/devices': [mac], '/api/wifi': { state: 'no-network' }, '/api/reach': () => reach, 'POST /api/reach': () => (reach = { ...open, tooOld: true }) });
  const { unmount } = render(<Devices />);
  expect(await screen.findByText(/Tailscale 1\.72 or newer/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Open it to the internet' })).toBe(null);
  unmount();
  closeLive();
  openLive({ open: openFake });
  reach = { ...open, tooOld: true, isOpen: true, funnel: true };
  render(<Devices />);
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).not.toMatch(/lets nobody in/);
  expect(screen.queryByRole('button', { name: 'Keep it open' })).toBe(null);
  await press('Close it to the internet');
  expect(sent.at(-1)!.body).toEqual({ on: true, way: 'network' });
});

test('closed from a device that is outside itself, the page says that it is closed and offers nothing that cannot go any more', async () => {
  for (const [press_, body] of [['Close it to the internet', { on: true, way: 'network' }], ['Close it', { on: false }]] as const) {
    const answers = { ...keepsSettings(), 'POST /api/door': { door: 'one', now: Date.now(), isFar: true }, '/api/knocks': nobody, '/api/devices': [mac], '/api/wifi': { state: 'no-network' }, '/api/reach': anywhere, 'POST /api/reach': { ...open, funnel: true, isOpen: true, state: 'failed', words: 'no' } };
    const sent = coreOf(answers);
    await meet();
    const { unmount } = render(<Devices />);
    expect(await screen.findByText(/This device came in from outside too/)).toBeTruthy();
    await press(press_);
    // Also where Tailscale refused: on our side it is closed.
    expect(await screen.findByText(/closed to the internet now/)).toBeTruthy();
    expect(sent.at(-1)!.body).toEqual(body);
    expect(screen.queryByText(/Open to the internet at/)).toBe(null);
    expect(screen.queryByRole('button', { name: /to the internet|Show a code/ })).toBe(null);
    unmount();
    closeLive();
    openLive({ open: openFake });
  }
  coreOf({ 'POST /api/door': { door: 'one', now: Date.now() } });
  await meet();
});

test('an address that an open terminal holds is not offered to the internet, for that would fail', async () => {
  let reach: object = { ...open, toEnd: null };
  coreOf({ ...keepsSettings(), '/api/knocks': nobody, '/api/devices': [mac], '/api/wifi': { state: 'no-network' }, '/api/reach': () => reach });
  const { unmount } = render(<Devices />);
  expect((await screen.findAllByText(/opened in a terminal/)).length).toBe(2);
  expect(screen.queryByRole('button', { name: 'Open it to the internet' })).toBe(null);
  unmount();
  closeLive();
  openLive({ open: openFake });
  reach = { ...open, toEnd: null, isOpen: true, funnel: true };
  render(<Devices />);
  expect((await screen.findByRole('alert')).textContent).toMatch(/lets nobody in/);
  expect(screen.queryByRole('button', { name: /Keep it open|Close it/ })).toBe(null);
});

test('that wrong codes have closed the way stands there, and until when', async () => {
  coreOf({ ...keepsSettings(), '/api/knocks': { open: [], closedUntil: Date.now() + 3_000_000 }, '/api/devices': [mac], '/api/wifi': { state: 'no-network' }, '/api/reach': anywhere });
  render(<Devices />);
  expect(await screen.findByText(/Ten wrong codes/)).toBeTruthy();
});
