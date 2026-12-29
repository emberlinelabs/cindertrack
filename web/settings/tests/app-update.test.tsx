import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { AppUpdate } from '../../frame/desktop.ts';
import { forgetAnswers } from '../../live/answers.ts';
import { NewerVersion } from '../running.tsx';
import { settings, values } from './help.ts';

// There before the page is, as the window of the app sees to it.
const bridge = vi.hoisted(() => {
  const its = { now: null as AppUpdate | null, wishes: [] as string[], update: async (wish?: string) => { if (wish) its.wishes.push(wish); return its.now; } };
  Object.assign(window, { cindertrack: its });
  return its;
});
const next = (step: NonNullable<AppUpdate['next']>['step'], more: object = {}) => ({ version: '1.2.4', step, share: 0, why: null, ...more });
let newer: object | null = null;
let tellNewer = true;

beforeEach(() => {
  newer = { version: '1.2.4', page: 'https://github.com/a/b/releases/tag/v1.2.4', command: null };
  tellNewer = true;
  bridge.wishes.length = 0;
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal('fetch', async (to: string) => (String(to).endsWith('/api/restart') ? Response.json({ needed: false, can: true, newer }) : Response.json(settings({ values: { ...values, tellNewer } }))));
});
afterEach(() => {
  forgetAnswers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const later = () => act(async () => void await vi.advanceTimersByTimeAsync(1100));

test('the app fetches its newer version, says how far it is, and restarts at a press', async () => {
  bridge.now = { byItself: true, endsWork: false, next: next('fetching', { share: 0.42 }) };
  render(<NewerVersion />);
  expect(await screen.findByText('Version 1.2.4 of this app is out')).toBeTruthy();
  expect(screen.getByText('Downloading, 42%')).toBeTruthy();
  expect((await screen.findByRole('link', { name: 'What is new' })).getAttribute('href')).toContain('/v1.2.4');
  // It is one matter: the core within the app comes with it.
  expect(screen.queryByText('Version 1.2.4 is out')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();

  bridge.now = { ...bridge.now, next: next('ready') };
  await later();
  expect(screen.getByText('Agents at work go on')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Restart to update' }));
  expect(bridge.wishes).toEqual(['restart']);
});

test('where agents end with the app it says so before the press', async () => {
  bridge.now = { byItself: true, endsWork: true, next: next('ready') };
  render(<NewerVersion />);
  expect(await screen.findByText('Agents at work are interrupted, and terminals close')).toBeTruthy();
});

test('what did not work is told with its reason, and can be tried again', async () => {
  bridge.now = { byItself: true, endsWork: false, next: next('failed', { why: 'No room on the disk' }) };
  render(<NewerVersion />);
  expect(await screen.findByText('1.2.4 could not take over, and nothing was changed')).toBeTruthy();
  expect(screen.getByText('No room on the disk')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(bridge.wishes).toEqual(['fetch']);
});

test('switched off it waits for a press; the switch is there only while one hears of new versions', async () => {
  bridge.now = { byItself: false, endsWork: false, next: next('waits') };
  const { unmount } = render(<NewerVersion />);
  fireEvent.click(await screen.findByRole('button', { name: 'Download' }));
  fireEvent.click(await screen.findByRole('switch', { name: /Download new versions automatically/ }));
  expect(bridge.wishes).toEqual(['fetch', 'by-itself']);
  unmount();
  forgetAnswers();
  tellNewer = false;
  render(<NewerVersion />);
  expect(await screen.findByRole('switch', { name: /Say when a new version is out/ })).toBeTruthy();
  expect(screen.queryByRole('switch', { name: /Download new versions automatically/ })).toBeNull();
});

test('a switch that could not be kept says why, and the rest stays', async () => {
  bridge.now = { byItself: true, endsWork: false, next: next('ready') };
  const { update } = bridge;
  bridge.update = async (wish) => { if (wish) throw new Error('No room on the disk'); return bridge.now; };
  render(<NewerVersion />);
  fireEvent.click(await screen.findByRole('switch', { name: /Download new versions automatically/ }));
  expect(await screen.findByText(/No room on the disk/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Restart to update' })).toBeTruthy();
  bridge.update = update;
});

test('an app that cannot, and a browser, show the way to the page of the release', async () => {
  bridge.now = null;
  render(<NewerVersion />);
  expect(await screen.findByText('Version 1.2.4 is out')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'What is new' })).toBeTruthy();
});
