import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { AppUpdate } from '../../frame/desktop.ts';
import { go } from '../../frame/place.ts';
import { forgetAnswers } from '../../live/answers.ts';
import { UpdateCard } from '../update-card.tsx';

// There before the page is, as the window of the app sees to it.
const bridge = vi.hoisted(() => {
  const its = { now: null as AppUpdate | null, wishes: [] as string[], update: async (wish?: string) => { if (wish) its.wishes.push(wish); return its.now; } };
  Object.assign(window, { cindertrack: its });
  return its;
});
const inApp = (step: NonNullable<AppUpdate['next']>['step'], more: object = {}): AppUpdate => ({ byItself: true, endsWork: false, next: { version: '2.1.0', step, share: 0, why: null, ...more } });
const out = (version: string) => ({ version, page: `https://github.com/a/b/releases/tag/v${version}`, command: null });
let core: object;
const posted: [string, unknown][] = [];

beforeEach(() => {
  core = { newer: out('2.1.0'), press: true };
  bridge.now = null;
  bridge.wishes.length = 0;
  posted.length = 0;
  localStorage.clear();
  act(() => go({ view: 'new' }));
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal('fetch', async (to: string, how?: RequestInit) => {
    if (how?.method === 'POST') return posted.push([String(to), JSON.parse(String(how.body))]), Response.json({});
    return Response.json({ needed: false, can: true, ...core });
  });
});
afterEach(() => {
  forgetAnswers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const later = () => act(async () => void await vi.advanceTimersByTimeAsync(1100));
const button = (name: string) => screen.getByRole('button', { name });

test('in the desktop app it is downloaded, followed and started from the card', async () => {
  bridge.now = inApp('waits');
  render(<UpdateCard />);
  expect(await screen.findByText('Version 2.1.0 of this app is out')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'What is new' }).getAttribute('href')).toContain('/v2.1.0');
  // The press itself brings the next step.
  bridge.now = inApp('fetching', { share: 0.42 });
  await act(async () => void fireEvent.click(button('Download')));
  expect(screen.getByText('Downloading, 42%')).toBeTruthy();
  expect(document.activeElement, 'the keyboard is not lost with the button').toBe(screen.getByRole('region'));
  expect(document.querySelector('progress')!.value).toBe(0.42);
  bridge.now = inApp('ready');
  await later();
  fireEvent.click(button('Restart to update'));
  expect(bridge.wishes).toEqual(['fetch', 'restart']);
});

test('put away while it comes, it is told once more when it can start, and then no more', async () => {
  bridge.now = inApp('fetching');
  const first = render(<UpdateCard />);
  await screen.findByText(/^Downloading/);
  fireEvent.click(button('Close'));
  await later();
  expect(screen.queryByText(/2\.1\.0/)).toBeNull();
  bridge.now = inApp('ready');
  await later();
  expect(button('Restart to update')).toBeTruthy();
  fireEvent.click(button('Close'));
  first.unmount();
  render(<UpdateCard />);
  await later();
  expect(screen.queryByText(/2\.1\.0/)).toBeNull();
});

test('a restart that fails is told also where the card was put away before, and can be tried again', async () => {
  bridge.now = inApp('fetching');
  render(<UpdateCard />);
  await screen.findByText(/^Downloading/);
  fireEvent.click(button('Close'));
  bridge.now = inApp('ready');
  await later();
  bridge.now = inApp('failed', { why: 'No room on the disk' });
  await act(async () => void fireEvent.click(button('Restart to update')));
  expect(screen.getByText('No room on the disk')).toBeTruthy();
  bridge.now = inApp('fetching', { share: 0.1 });
  await act(async () => void fireEvent.click(button('Try again')));
  expect(screen.getByText('Downloading, 10%'), 'who presses sees what comes of it').toBeTruthy();
  expect(bridge.wishes).toEqual(['restart', 'fetch']);
  fireEvent.click(button('Close'));
  expect(screen.queryByText(/2\.1\.0/)).toBeNull();
});

test('what was pressed on the page of the settings is known as soon as one leaves it', async () => {
  bridge.now = inApp('waits');
  render(<UpdateCard />);
  await screen.findByRole('button', { name: 'Download' });
  act(() => go({ view: 'settings', page: 'server' }));
  bridge.now = inApp('ready');
  await act(async () => go({ view: 'new' }));
  expect(await screen.findByRole('button', { name: 'Restart to update' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Download' })).toBeNull();
});

test('a version that was sent back is left to the line that says so', async () => {
  core = { newer: out('2.1.0'), press: true, failed: { version: '2.1.0', at: 5, why: null, isBare: false } };
  render(<UpdateCard />);
  await later();
  expect(screen.queryByText(/2\.1\.0/)).toBeNull();
});

test('in a browser one press brings it, each step is told, and what did not work can be tried again', async () => {
  const first = render(<UpdateCard />);
  expect(await screen.findByText('Version 2.1.0 is out')).toBeTruthy();
  await act(async () => void fireEvent.click(button('Update')));
  expect(posted).toEqual([[expect.stringMatching(/\/api\/update$/), { to: 'newer' }]]);
  first.unmount();
  forgetAnswers();
  core = { ...core, under: { version: '2.1.0', step: 'trying' } };
  const second = render(<UpdateCard />);
  expect(await screen.findByText('Trying 2.1.0 with a copy of your data…')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Update' })).toBeNull();
  // Put away now: that it failed is told all the same.
  fireEvent.click(button('Close'));
  second.unmount();
  forgetAnswers();
  core = { newer: out('2.1.0'), press: true, failed: { version: '2.1.0', at: 5, why: 'No room on the disk', isBare: false } };
  render(<UpdateCard />);
  expect(await screen.findByText('No room on the disk')).toBeTruthy();
  await act(async () => void fireEvent.click(button('Try again')));
  expect(posted.length).toBe(2);
});

test('where no press can bring it the card leads to the page that says how, which has no card itself; the next version is told again', async () => {
  core = { newer: out('2.1.0') };
  const first = render(<UpdateCard />);
  await screen.findByText('Version 2.1.0 is out');
  fireEvent.click(button('Have a look'));
  expect(location.pathname).toBe('/settings/server');
  act(() => go({ view: 'new' }));
  expect(screen.queryByText(/2\.1\.0/)).toBeNull();
  first.unmount();
  forgetAnswers();
  core = { newer: out('2.2.0') };
  render(<UpdateCard />);
  expect(await screen.findByText('Version 2.2.0 is out')).toBeTruthy();
  act(() => go({ view: 'settings', page: 'server' }));
  expect(screen.queryByText(/2\.2\.0/)).toBeNull();
});
