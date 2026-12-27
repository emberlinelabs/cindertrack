import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { closeLive, openLive } from '../../live/here.ts';
import { meet } from '../../live/key.ts';
import { codeIn, takeCode, takeLeftCode, written } from '../code.ts';
import { SignIn } from '../sign-in.tsx';

const sent: string[] = [];
let answer: () => Promise<Response>;
const connect = vi.fn();
beforeEach(() => {
  sent.length = 0;
  connect.mockClear();
  answer = async () => Response.json({ device: { id: 'd', name: 'iPhone' } });
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body)).code); return answer(); });
  openLive({ open: () => { connect(); return { close() {}, send() {}, readyState: 0 } as unknown as WebSocket; }, page: async () => ({ items: [], epoch: 0, more: false }) });
  connect.mockClear();
  history.replaceState(null, '', '/');
});
afterEach(() => {
  closeLive();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const field = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Code' });
const refused = async () => Response.json({ error: { code: 'bad-code', text: 'No' } }, { status: 400 });

test('a code is read out of anything it is written in', () => {
  for (const text of ['k7q4-m2xp', ' K7Q4 M2XP ', 'https://studio.tail.net/#in=K7Q4-M2XP', 'http://localhost:3010/#in=k7q4m2xp&x=1']) expect(codeIn(text)).toBe('K7Q4M2XP');
  expect([written('K7Q4M2XP'), written('K7Q4'), written('K7Q4M')]).toEqual(['K7Q4 M2XP', 'K7Q4', 'K7Q4 M']);
});

test('a code in the link goes in at once, one time, and leaves the address bar before', async () => {
  history.replaceState(null, '', '/chat/c1#in=K7Q4-M2XP');
  render(<SignIn wasIn={false} />);
  expect(location.href).not.toContain('K7Q4');
  await waitFor(() => expect(connect).toHaveBeenCalled());
  expect(sent).toEqual(['K7Q4M2XP']);
  expect(location.pathname).toBe('/chat/c1');
  // The page draws itself again before the core has let it in.
  act(() => { history.replaceState(null, '', '/#in=K7Q4-M2XP'); dispatchEvent(new HashChangeEvent('hashchange')); });
  expect(sent).toHaveLength(1);
});

test('a code that did not go in stays: the next letter replaces a wrong one, and the keyboard is still there', async () => {
  answer = refused;
  render(<SignIn wasIn={false} />);
  await userEvent.type(field(), 'k7q4m2xp');
  expect(field().value).toBe('K7Q4 M2XP');
  await userEvent.keyboard('{Enter}');
  expect((await screen.findByRole('alert')).textContent).toContain('does not work');
  expect(field().value).toBe('K7Q4 M2XP');
  expect(document.activeElement).toBe(field());
  answer = () => Promise.reject(new TypeError('no line'));
  await userEvent.keyboard('ABCD2345');
  await userEvent.click(screen.getByRole('button', { name: 'Go in' }));
  expect((await screen.findByRole('alert')).textContent).toContain('did not answer');
  expect(field().value).toBe('ABCD 2345');
  expect(connect).not.toHaveBeenCalled();
});

test('an iPhone keeps the code for the app on the Home Screen, unless one wants to go in here', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 19_2 like Mac OS X)');
  history.replaceState(null, '', '/#in=K7Q4-M2XP');
  render(<SignIn wasIn={false} />);
  expect(screen.getByText('K7Q4 M2XP')).toBeTruthy();
  expect(sent).toEqual([]);
  await userEvent.click(screen.getByRole('button', { name: 'Sign in here instead' }));
  await waitFor(() => expect(sent).toEqual(['K7Q4M2XP']));
});

test('a code typed in Safari on an iPhone says the same; whoever goes in here is not asked a second time', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 19_2 like Mac OS X)');
  answer = refused;
  render(<SignIn wasIn={false} />);
  await userEvent.type(field(), 'k7q4m2xp{Enter}');
  expect(screen.getByRole('heading', { name: 'Put CinderTrack on your Home Screen' })).toBeTruthy();
  expect(sent).toEqual([]);
  await userEvent.click(screen.getByRole('button', { name: 'Sign in here instead' }));
  await screen.findByRole('alert');
  await userEvent.keyboard('ABCD2345{Enter}');
  await waitFor(() => expect(sent).toEqual(['K7Q4M2XP', 'ABCD2345']));
});

test('the app on the Home Screen finds the code that was left for it, once', () => {
  document.cookie = 'other=1';
  document.cookie = 'cindertrack-code=K7Q4M2XP; Path=/';
  expect(takeLeftCode()).toBe('K7Q4M2XP');
  history.replaceState(null, '', '/?a=1#elsewhere');
  expect(takeCode()).toBeNull();
  expect(location.hash).toBe('#elsewhere');
});

/** A camera that shows these codes, one after the other. */
function camera(shown: string[], open = async () => {}) {
  const stop = vi.fn();
  vi.stubGlobal('BarcodeDetector', class {
    static getSupportedFormats = async () => ['qr_code'];
    detect = async () => shown.splice(0, 1).map((rawValue) => ({ rawValue }));
  });
  const getUserMedia = async () => { await open(); return { getTracks: () => [{ stop }] }; };
  vi.stubGlobal('navigator', Object.create(navigator, { userAgent: { value: navigator.userAgent }, mediaDevices: { value: { getUserMedia } } }));
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'srcObject', 'set').mockReturnValue();
  return stop;
}

test('the camera finds the code of a link of ours, passes over any other, and is off again', async () => {
  const stop = camera(['https://example.com/menu', 'https://studio.tail.net/#in=K7Q4-M2XP']);
  render(<SignIn wasIn={false} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Scan a QR code' }));
  await waitFor(() => expect(sent).toEqual(['K7Q4M2XP']));
  await waitFor(() => expect(stop).toHaveBeenCalled());
  expect(document.querySelector('video')).toBeNull();
});

test('without a reader there is only the field; a camera that is not allowed says so', async () => {
  const { unmount } = render(<SignIn wasIn={false} />);
  expect(screen.queryByRole('button', { name: 'Scan a QR code' })).toBeNull();
  unmount();
  camera([], () => Promise.reject(new DOMException('no', 'NotAllowedError')));
  render(<SignIn wasIn={false} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Scan a QR code' }));
  expect((await screen.findByRole('alert')).textContent).toContain('The camera could not be opened');
  await userEvent.click(screen.getByRole('button', { name: 'Close the camera' }));
  expect(screen.getByRole('button', { name: 'Scan a QR code' })).toBeTruthy();
});

test('at the computer itself the command that gives a code is named, as it is called there', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ door: 'd', now: Date.now(), program: 'node cindertrack.mjs' }));
  await meet();
  render(<SignIn wasIn={false} />);
  expect(screen.getByText('node cindertrack.mjs pair')).toBeTruthy();
  // One of before does not say it.
  vi.resetModules();
  const fresh = await import('../../live/key.ts');
  expect(fresh.programThere()).toBe('npx cindertrack');
});
