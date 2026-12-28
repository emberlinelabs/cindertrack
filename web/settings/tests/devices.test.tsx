import { act as inReact, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { closeLive, openLive } from '../../live/here.ts';
import { openFake } from '../../live/tests/help.ts';
import { Devices } from '../devices.tsx';
import { coreOf, keepsSettings } from './help.ts';

const mac = { id: 'mac', name: 'Mac, Chrome', createdAt: 1, seenAt: Date.now(), here: true, rings: false, self: true };
const phone = { id: 'phone', name: 'iPhone, Safari', createdAt: 2, seenAt: Date.now(), here: false, rings: true, self: false };
const code = { code: 'ABCD-2345', until: Date.now() + 300_000, link: 'https://mac.example.ts.net/#in=ABCD-2345', picture: '<svg xmlns="http://www.w3.org/2000/svg"/>' };
const off = { state: 'off', address: 'https://mac.example.ts.net', funnel: false };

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
  coreOf({ ...keepsSettings(), '/api/reach': off, '/api/devices': () => devices, 'POST /api/codes': code });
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
  coreOf({ ...keepsSettings(), '/api/devices': [mac], '/api/wifi': { state: 'no-network' }, '/api/reach': { state: 'taken', by: 'http://127.0.0.1:8080', toEnd: 'tailscale serve --https=443 off', funnel: true } });
  render(<Devices />);
  expect((await screen.findByRole('alert')).textContent).toContain('Tailscale Funnel');
  expect(screen.getByText(/serves another program: http:\/\/127\.0\.0\.1:8080/)).toBeTruthy();
  expect(screen.getByText('tailscale serve --https=443 off')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Open it for the phone' }), 'an address that is taken is left alone').toBe(null);
});

test('the address of a program that is gone is said to be so, and taken by a press', async () => {
  const gone = { address: 'https://mac.example.ts.net', by: 'http://127.0.0.1:3002' };
  const sent = coreOf({ ...keepsSettings(), '/api/devices': [mac], '/api/reach': { ...off, address: 'https://mac.example.ts.net:8443', gone }, 'POST /api/reach': {} });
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
  const sent = coreOf({ ...keepsSettings(), '/api/devices': [mac], '/api/reach': { state: 'not-installed', funnel: false }, '/api/wifi': () => wifi, 'POST /api/wifi': () => (wifi = { ...wifi, state: 'on' }), 'POST /api/codes': { ...code, link } });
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
  coreOf({ ...keepsSettings(), '/api/devices': [mac], '/api/reach': off, '/api/wifi': { state: 'not-known' } });
  render(<Devices />);
  expect(await screen.findByText(/other networks might be taken for this one/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Open it in this Wi-Fi' })).toBe(null);
  expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy();
});

test('with both ways open each has its code', async () => {
  const sent = coreOf({ ...keepsSettings(), '/api/devices': [mac], '/api/reach': { ...off, state: 'on', toEnd: 'tailscale serve off' }, '/api/wifi': { state: 'on', address: 'http://192.168.1.5:3003' }, 'POST /api/codes': code });
  render(<Devices />);
  await press('Show the code for this Wi-Fi');
  await press('Show a code for another device');
  await waitFor(() => expect(sent.map(({ body }) => body)).toEqual([{ way: 'wifi' }, {}]));
});

test('there is no picture to scan as long as a phone cannot follow it, and no old one once the address is another', async () => {
  coreOf({ ...keepsSettings(), '/api/devices': [mac], '/api/reach': off, 'POST /api/reach': {}, 'POST /api/codes': { ...code, link: 'http://127.0.0.1:3003/#in=ABCD-2345' } });
  render(<Devices />);
  await press('Show a code for another device');
  expect(await screen.findByText('http://127.0.0.1:3003/#in=ABCD-2345')).toBeTruthy();
  expect(screen.queryByRole('img', { name: /QR code/ })).toBe(null);
  expect(screen.queryByText(/Scan it with the phone/)).toBe(null);
  await press('Open it for the phone');
  await waitFor(() => expect(screen.queryByText('ABCD-2345')).toBe(null));
});

test('a device is renamed, and signed out only after a second yes', async () => {
  const sent = coreOf({ ...keepsSettings(), '/api/devices': [phone, mac], '/api/reach': off, 'POST /api/devices/phone': {}, 'DELETE /api/devices/phone': {} });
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
  coreOf({ ...keepsSettings(), '/api/devices': [mac], '/api/reach': off, 'DELETE /api/devices/mac': () => (isRefused ? refusal() : {}) });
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
