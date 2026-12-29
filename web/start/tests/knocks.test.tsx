import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { closeLive, openLive } from '../../live/here.ts';
import { answersChanged } from '../../live/answers.ts';
import { meet } from '../../live/key.ts';
import { openFake } from '../../live/tests/help.ts';
import { coreOf } from '../../settings/tests/help.ts';
import { Knocks } from '../knocks.tsx';

const phone = { id: 'k', name: 'iPhone · Safari', words: 'amber otter', until: Date.now() + 300_000, code: 'ABCD' };
const house = { version: '1', first: false, language: 'en', layout: 'inline', colours: 'computer', computer: { name: 'Mac', system: 'mac', home: '/h' }, device: { id: 'd', name: 'Mac' } };
beforeEach(() => {
  openLive({ open: openFake });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'], shouldAdvanceTime: true });
});
afterEach(async () => {
  closeLive();
  vi.useRealTimers();
  coreOf({ 'POST /api/door': { door: 'one', now: Date.now() } });
  await meet();
  vi.unstubAllGlobals();
});
const later = (time: number) => act(async () => void vi.advanceTimersByTime(time));

test('whoever is in is asked wherever they are, with the words of the other screen, and one press answers', async () => {
  let open: object[] = [];
  const sent = coreOf({ '/api/house': house, '/api/knocks': () => ({ open, closedUntil: null }), 'POST /api/knocks/k': () => ({ open: (open = []), closedUntil: null }) });
  render(<Knocks />);
  await later(10);
  expect(screen.queryByRole('button')).toBe(null);
  open = [phone];
  await act(async () => answersChanged(['knocks']));
  expect(await screen.findByText(/amber otter/)).toBeTruthy();
  expect(screen.getByText(/iPhone · Safari/)).toBeTruthy();
  // It has come up under a hand that was about to press something else.
  await userEvent.click(screen.getByRole('button', { name: 'Let it in' }));
  expect(sent).toEqual([]);
  await later(1000);
  await userEvent.click(screen.getByRole('button', { name: 'Let it in' }));
  await waitFor(() => expect(sent.map(({ where, body }) => [where, body])).toEqual([['/api/knocks/k', { isLetIn: true }]]));
  await waitFor(() => expect(screen.queryByText(/amber otter/)).toBe(null));
});

test('several are asked about one by one, each with a no of its own, and one that is over goes by itself', async () => {
  const other = { id: 'l', name: 'Android · Chrome', words: 'velvet comet', until: Date.now() + 60_000, code: 'WXYZ' };
  const sent = coreOf({ '/api/house': house, '/api/knocks': { open: [phone, other], closedUntil: null }, 'POST /api/knocks/k': { open: [other], closedUntil: null } });
  render(<Knocks />);
  await screen.findByText(/velvet comet/);
  await later(1000);
  await userEvent.click(screen.getAllByRole('button', { name: 'Refuse' })[0]!);
  await waitFor(() => expect(sent.map(({ where, body }) => [where, body])).toEqual([['/api/knocks/k', { isLetIn: false }]]));
  await waitFor(() => expect(screen.queryByText(/amber otter/)).toBe(null));
  vi.setSystemTime(Date.now() + 61_000);
  await later(1000);
  await waitFor(() => expect(screen.queryByText(/velvet comet/)).toBe(null));
});

test('what moves up under a finger is not answered by the press that was meant for what stood there', async () => {
  const other = { ...phone, id: 'l', words: 'velvet comet' };
  let open = [phone, other];
  const answer = (id: string) => () => ({ open: (open = open.filter((one) => one.id !== id)), closedUntil: null });
  const sent = coreOf({ '/api/house': house, '/api/knocks': () => ({ open, closedUntil: null }), 'POST /api/knocks/k': answer('k'), 'POST /api/knocks/l': answer('l') });
  render(<Knocks />);
  await screen.findByText(/velvet comet/);
  await later(1000);
  await userEvent.click(screen.getAllByRole('button', { name: 'Let it in' })[0]!);
  await waitFor(() => expect(screen.queryByText(/amber otter/)).toBe(null));
  await userEvent.click(screen.getByRole('button', { name: 'Let it in' }));
  expect(sent.map(({ where }) => where)).toEqual(['/api/knocks/k']);
  await later(1000);
  await userEvent.click(screen.getByRole('button', { name: 'Refuse' }));
  await waitFor(() => expect(sent.map(({ where }) => where)).toEqual(['/api/knocks/k', '/api/knocks/l']));
});

test('an answer that comes too late says so, and what is over does not go on standing there', async () => {
  let open = [phone];
  const { until, ...other } = { ...phone, id: 'l', words: 'velvet comet' };
  vi.stubGlobal('fetch', async (where: string, { method = 'GET' }: RequestInit = {}) => {
    if (where === '/api/house') return Response.json(house);
    if (method === 'GET') return Response.json({ open, closedUntil: null });
    // Somebody else was first, and this page has not heard of it.
    open = [{ ...other, until }];
    return Response.json({ error: { code: 'over', text: 'This question is over or was answered already. To ask anew, the other device needs a new code.' } }, { status: 409 });
  });
  render(<Knocks />);
  await screen.findByText(/amber otter/);
  await later(1000);
  await userEvent.click(screen.getByRole('button', { name: 'Let it in' }));
  expect(await screen.findByText(/velvet comet/)).toBeTruthy();
  expect(screen.queryByText(/amber otter/)).toBe(null);
});

test('a device whose clock goes wrong is asked as long as the core asks, and no longer', async () => {
  for (const ahead of [-20 * 60_000, 20 * 60_000]) {
    const now = Date.now() + ahead;
    coreOf({ 'POST /api/door': { door: 'one', now }, '/api/house': house, '/api/knocks': { open: [{ ...phone, until: now + 60_000 }], closedUntil: null } });
    await meet();
    const { unmount } = render(<Knocks />);
    expect(await screen.findByText(/amber otter/)).toBeTruthy();
    vi.setSystemTime(Date.now() + 61_000);
    await later(1000);
    await waitFor(() => expect(screen.queryByText(/amber otter/)).toBe(null));
    unmount();
    closeLive();
    openLive({ open: openFake });
  }
});

test('a guest is asked nothing, for it is not their computer', async () => {
  const asked: string[] = [];
  coreOf({ '/api/house': { ...house, guest: { of: 'Mai', terminal: true, asks: true } }, '/api/knocks': () => (asked.push('knocks'), { open: [phone], closedUntil: null }) });
  render(<Knocks />);
  await later(100);
  expect(asked).toEqual([]);
});
