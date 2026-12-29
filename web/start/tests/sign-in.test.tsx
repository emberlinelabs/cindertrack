import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { closeLive, openLive } from '../../live/here.ts';
import { meet } from '../../live/key.ts';
import { codeIn, dropTicket, takeCode, takeLeftCode, written } from '../code.ts';
import { moment } from '../../words/words.ts';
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
afterEach(async () => {
  closeLive();
  dropTicket();
  localStorage.clear();
  // Where the page came from is known to it until it asks again.
  vi.stubGlobal('fetch', async () => Response.json({ door: 'one', now: Date.now() }));
  await meet();
  vi.useRealTimers();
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

test('over Wi-Fi only what was scanned lets in, and what the picture held beside the code is not sent', async () => {
  const shared = 'x'.repeat(43);
  const bodies: string[] = [];
  let isOverheard = true;
  vi.stubGlobal('fetch', async (where: string, init: RequestInit) => {
    if (where === '/api/door') return Response.json({ door: 'one', now: Date.now(), isOverheard });
    bodies.push(String(init.body));
    return answer();
  });
  await meet();
  const { unmount } = render(<SignIn wasIn={false} />);
  expect(screen.getByText(/scan it with this phone's camera/)).toBeTruthy();
  await userEvent.type(field(), 'k7q4m2xp{Enter}');
  expect((await screen.findByRole('alert')).textContent).toMatch(/a typed code does not work/);
  expect(bodies).toEqual([]);
  await userEvent.clear(field());
  await userEvent.click(field());
  await userEvent.paste(`http://192.168.1.5:3003/#in=K7Q4-M2XP&with=${shared}`);
  await userEvent.keyboard('{Enter}');
  await waitFor(() => expect(bodies.length).toBe(1));
  expect(JSON.parse(bodies[0]!)).toEqual({ code: 'K7Q4M2XP', proof: expect.stringMatching(/^[0-9a-f]{64}$/) });
  expect(bodies[0]).not.toContain(shared);
  unmount();

  // A proxy of the person's own may speak plain HTTP too. The core does not see it as Wi-Fi, and there a code is typed as ever.
  isOverheard = false;
  await meet();
  render(<SignIn wasIn={false} />);
  expect(screen.queryByText(/scan it with this phone's camera/)).toBeNull();
  await userEvent.type(field(), 'abcd2345{Enter}');
  await waitFor(() => expect(bodies.length).toBe(2));
  expect(JSON.parse(bodies[1]!)).toEqual({ code: 'ABCD2345' });
});

/** A core that is asked from outside, and how a question stands there. */
async function fromOutside(ahead = 0) {
  const bodies: { code?: string; ticket: string }[] = [];
  const its = { bodies, stands: (): object | Promise<Response> => ({ waits: { words: 'amber otter', until: Date.now() + 300_000 } }) };
  vi.stubGlobal('fetch', async (where: string, init: RequestInit) => {
    if (where === '/api/door') return Response.json({ door: 'one', now: Date.now() + ahead, isFar: true });
    bodies.push(JSON.parse(String(init.body)));
    const answer = its.stands();
    return answer instanceof Promise ? answer : Response.json(answer);
  });
  await meet();
  return its;
}
const no = (code: string, status: number) => async () => Response.json({ error: { code, text: 'No' } }, { status });

test('from outside a code only asks: the page shows its two words until somebody has said yes, also after it was loaded anew', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const core = await fromOutside();
  const { unmount } = render(<SignIn wasIn={false} />);
  await userEvent.type(field(), 'wxyz2345{Enter}');
  expect(await screen.findByText('amber otter')).toBeTruthy();
  expect(screen.queryByRole('textbox')).toBeNull();
  const { ticket } = core.bodies[0]!;
  expect(core.bodies).toEqual([{ code: 'WXYZ2345', ticket: expect.stringMatching(/^[\w-]{43}$/) }]);
  await act(async () => void vi.advanceTimersByTime(2000));
  expect(core.bodies.at(-1)).toEqual({ ticket });
  // No line for a moment is no answer.
  core.stands = () => Promise.reject(new TypeError('no line'));
  await act(async () => void vi.advanceTimersByTime(2000));
  expect(screen.getByText('amber otter')).toBeTruthy();
  unmount();

  core.stands = () => ({ waits: { words: 'amber otter', until: Date.now() + 300_000 } });
  render(<SignIn wasIn={false} />);
  expect(await screen.findByText('amber otter')).toBeTruthy();
  expect(core.bodies.at(-1)).toEqual({ ticket });
  expect(connect).not.toHaveBeenCalled();
  core.stands = () => ({ device: { id: 'd', name: 'iPhone' }, key: 'the key' });
  await act(async () => void vi.advanceTimersByTime(2000));
  await waitFor(() => expect(connect).toHaveBeenCalled());
  expect(localStorage.getItem('cindertrack.key')).toBe('the key');
  expect(localStorage.getItem('cindertrack.ticket')).toBeNull();
});

test('a no, and nobody there to answer, are said, and the next code is a question of its own', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const core = await fromOutside();
  render(<SignIn wasIn={false} />);
  const waits = core.stands;
  const tickets = new Set<string>();
  for (const [code, status, words] of [['refused', 403, /were not let in/], ['over', 410, /Nobody answered/]] as const) {
    core.stands = waits;
    await userEvent.clear(field());
    await userEvent.type(field(), 'wxyz2345{Enter}');
    expect(await screen.findByText('amber otter')).toBeTruthy();
    tickets.add(core.bodies.at(-1)!.ticket);
    core.stands = no(code, status);
    await act(async () => void vi.advanceTimersByTime(2000));
    expect((await screen.findByRole('alert')).textContent).toMatch(words);
    expect(field().value).toBe('');
  }
  expect(tickets.size).toBe(2);
  core.stands = no('bad-code', 400);
  await userEvent.type(field(), 'wxyz2345{Enter}');
  expect((await screen.findByRole('alert')).textContent).toMatch(/does not work/);
});

test('a question ends when it says, also when nobody answers any more or the clock of the phone goes wrong, and the page says what to do', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  for (const ahead of [0, -20 * 60_000, 20 * 60_000]) {
    const core = await fromOutside(ahead);
    const until = Date.now() + ahead + 60_000;
    core.stands = () => ({ waits: { words: 'amber otter', until } });
    const { unmount } = render(<SignIn wasIn={false} />);
    await userEvent.type(field(), 'wxyz2345{Enter}');
    expect(await screen.findByText('amber otter')).toBeTruthy();
    expect(screen.getByText(new RegExp(moment(Date.now() + 60_000)))).toBeTruthy();
    // It was closed at the computer: whoever comes from outside hears one thing.
    core.stands = no('signed-out', 401);
    await act(async () => void vi.advanceTimersByTime(58_000));
    expect(screen.getByText('amber otter')).toBeTruthy();
    await act(async () => void vi.advanceTimersByTime(2000));
    expect((await screen.findByRole('alert')).textContent).toMatch(/does not answer any more.*new code/);
    expect(field().value).toBe('');
    // A yes that came while there was no line is still found with the next code.
    core.stands = () => ({ device: { id: 'd', name: 'iPhone' }, key: 'the key' });
    connect.mockClear();
    await userEvent.type(field(), 'wxyz2345{Enter}');
    await waitFor(() => expect(connect).toHaveBeenCalled());
    expect(new Set(core.bodies.map(({ ticket }) => ticket)).size).toBe(1);
    unmount();
  }
});

test('a no to a question whose answer never came here does not stand in the way of the next code', async () => {
  const core = await fromOutside();
  const waits = core.stands;
  core.stands = () => Promise.reject(new TypeError('no line'));
  render(<SignIn wasIn={false} />);
  await userEvent.type(field(), 'wxyz2345{Enter}');
  expect((await screen.findByRole('alert')).textContent).toMatch(/did not answer/);
  // The same code once more: what became of its question is said.
  core.stands = no('refused', 403);
  await userEvent.click(screen.getByRole('button', { name: 'Go in' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/were not let in/));
  expect(localStorage.getItem('cindertrack.ticket')).toBeNull();

  // Another code has nothing to do with that question, and asks at once.
  core.stands = () => Promise.reject(new TypeError('no line'));
  await userEvent.clear(field());
  await userEvent.type(field(), 'bcde2345{Enter}');
  await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/did not answer/));
  const old = core.bodies.at(-1)!.ticket;
  core.stands = () => (core.bodies.at(-1)!.ticket === old ? no('refused', 403)() : waits());
  await userEvent.clear(field());
  await userEvent.type(field(), 'fghj2345{Enter}');
  expect(await screen.findByText('amber otter')).toBeTruthy();
  expect(core.bodies.slice(-2).map(({ code }) => code)).toEqual(['FGHJ2345', 'FGHJ2345']);
});

test('a page that was opened near and is outside by now asks all the same, and one that is near sends no ticket', async () => {
  const bodies: { code: string; ticket?: string }[] = [];
  let isFar = false;
  vi.stubGlobal('fetch', async (where: string, init: RequestInit) => {
    if (where === '/api/door') return Response.json({ door: 'one', now: Date.now(), ...(isFar && { isFar }) });
    bodies.push(JSON.parse(String(init.body)));
    return bodies.at(-1)!.ticket ? Response.json({ waits: { words: 'amber otter', until: Date.now() + 300_000 } }) : refused();
  });
  await meet();
  render(<SignIn wasIn={false} />);
  await userEvent.type(field(), 'wxyz2345{Enter}');
  expect((await screen.findByRole('alert')).textContent).toMatch(/does not work/);
  expect(bodies).toEqual([{ code: 'WXYZ2345' }]);
  isFar = true;
  await userEvent.clear(field());
  await userEvent.type(field(), 'bcde2345{Enter}');
  expect(await screen.findByText('amber otter')).toBeTruthy();
  expect(bodies.slice(1)).toEqual([{ code: 'BCDE2345' }, { code: 'BCDE2345', ticket: expect.any(String) }]);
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
