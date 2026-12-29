import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { go } from '../../frame/place.ts';
import { socketOf } from '../../frame/show-world.ts';
import { forgetAnswers } from '../../live/answers.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { NewerPage } from '../newer.tsx';

let page = '';
let needed = false;
let newer: object | null = null;
let failed: object | null = null;
let agents: { id: string; version: string }[] = [];
let asked = 0;
const posted: string[] = [];
const script = document.createElement('script');
/** The one that comes first seldom changes. */
const first = document.createElement('script');
beforeEach(() => {
  script.type = 'later';
  script.setAttribute('src', 'http://localhost:3000/assets/index-old1.js');
  first.type = 'later';
  first.setAttribute('src', 'http://localhost:3000/assets/first-same.js');
  document.head.append(first, script);
  needed = false;
  newer = null;
  failed = null;
  agents = [];
  localStorage.clear();
  vi.stubGlobal('fetch', async (to: string, how?: RequestInit) => {
    if (how?.method === 'POST') return posted.push(String(to)), Response.json({ error: { code: 'not-ready', text: 'The new CinderTrack does not start yet, so this one goes on. Try again once it is wholly installed.' } }, { status: 409 });
    if (String(to).endsWith('/api/agents/newer')) return (asked++, Response.json({ agents }));
    return String(to).endsWith('/api/restart') ? Response.json({ needed, can: true, newer, failed }) : new Response(page);
  });
});
afterEach(() => {
  forgetAnswers();
  script.remove();
  first.remove();
  closeLive();
  vi.unstubAllGlobals();
});

test('a page is offered anew only when the core hands out another one', async () => {
  page = '<script src="/assets/first-same.js"></script><script type="module" src="/assets/index-old1.js"></script>';
  const scene = { layout: 'inline', look: 'night', name: '' };
  openLive({ open: socketOf(scene), page: async () => ({ items: [], epoch: 0, more: false }) });
  // Somebody is at it: then it is offered, and never loads itself.
  fireEvent.keyDown(window, { key: 'a' });
  render(<NewerPage />);
  await act(async () => { await new Promise((done) => { requestAnimationFrame(done); }); });
  expect(screen.queryByRole('status')).toBeNull();
  // The core was started anew with a newer page, and the line is back.
  page = '<script src="/assets/first-same.js"></script><script type="module" src="/assets/index-new2.js"></script>';
  const { cut, mend } = (window as unknown as { world: { cut(): void; mend(): void } }).world;
  act(cut);
  mend();
  act(() => { window.dispatchEvent(new Event('online')); });
  expect(await screen.findByText('There is a newer version of this page')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Load it' })).toBeTruthy();
});

test('an update beneath the core is told in one sentence, with the button that starts it again, and why it does not yet', async () => {
  needed = true;
  openLive({ open: socketOf({ layout: 'inline', look: 'night', name: '' }), page: async () => ({ items: [], epoch: 0, more: false }) });
  render(<NewerPage />);
  expect(await screen.findByText(/^CinderTrack was updated and has to start again/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Start again' }));
  expect(await screen.findByText(/^The new CinderTrack does not start yet/)).toBeTruthy();
  expect(posted.at(-1)).toMatch(/\/api\/restart$/);
  expect(screen.getByRole('button', { name: 'Start again' })).toBeTruthy();
});

test('a newer version is told once on each device, and again only for the next one', async () => {
  page = '<script src="/assets/first-same.js"></script><script type="module" src="/assets/index-old1.js"></script>';
  const look = () => {
    openLive({ open: socketOf({ layout: 'inline', look: 'night', name: '' }), page: async () => ({ items: [], epoch: 0, more: false }) });
    return render(<NewerPage />);
  };
  newer = { version: '2.1.0', page: 'https://github.com/emberlinelabs/cindertrack/releases/tag/v2.1.0', command: null };
  const first = look();
  expect(await screen.findByText('Version 2.1.0 is out')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Have a look' }));
  expect(location.pathname).toBe('/settings/server');
  expect(screen.queryByText('Version 2.1.0 is out')).toBeNull();
  first.unmount();
  closeLive();
  forgetAnswers();
  newer = { ...newer, version: '2.2.0' };
  look();
  expect(await screen.findByText('Version 2.2.0 is out')).toBeTruthy();
});

test('a new version that did not hold is told on every page until it is put away; one that never took over only where it was pressed', async () => {
  page = '<script src="/assets/first-same.js"></script><script type="module" src="/assets/index-old1.js"></script>';
  const look = () => {
    openLive({ open: socketOf({ layout: 'inline', look: 'night', name: '' }), page: async () => ({ items: [], epoch: 0, more: false }) });
    return render(<NewerPage />);
  };
  act(() => go({ view: 'new' }));
  failed = { version: '2.1.0', at: 5, why: 'It broke', isBare: false };
  const first = look();
  await act(async () => { await new Promise((done) => { requestAnimationFrame(done); }); });
  expect(screen.queryByText(/2\.1\.0/)).toBeNull();
  first.unmount();
  forgetAnswers();
  failed = { version: '2.1.0', at: 6, why: null, isBare: false };
  const second = look();
  await screen.findByText(/2\.1\.0/);
  act(() => go({ view: 'settings', page: 'server' }));
  expect(screen.queryByText(/2\.1\.0/), 'the page itself says it').toBeNull();
  act(() => go({ view: 'new' }));
  expect(await screen.findByText(/^2\.1\.0 did not run well, so the version before it runs again/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByText(/2\.1\.0/)).toBeNull();
  second.unmount();
  look();
  await act(async () => { await new Promise((done) => { requestAnimationFrame(done); }); });
  expect(screen.queryByText(/2\.1\.0/)).toBeNull();
});

test('newer versions of agents are told in one line, not more than once a week, and only while one of them is news', async () => {
  page = '<script src="/assets/first-same.js"></script><script type="module" src="/assets/index-old1.js"></script>';
  let shown: ReturnType<typeof render> | undefined;
  const look = async () => {
    shown?.unmount();
    closeLive();
    forgetAnswers();
    openLive({ open: socketOf({ layout: 'inline', look: 'night', name: '' }), page: async () => ({ items: [], epoch: 0, more: false }) });
    const before = asked;
    shown = render(<NewerPage />);
    await waitFor(() => expect(asked).toBe(before + 1));
    await act(async () => { await new Promise((done) => { requestAnimationFrame(done); }); });
    return screen.queryByText(/^Updates? for/)?.textContent ?? null;
  };
  const now = vi.spyOn(Date, 'now');
  const day = 24 * 60 * 60_000;
  const start = Date.now();
  agents = [{ id: 'codex', version: '1.1.0' }, { id: 'gemini', version: '0.74.0' }];
  expect(await look()).toBe('Updates for 2 agents');
  fireEvent.click(screen.getByRole('button', { name: 'Have a look' }));
  expect(location.pathname).toBe('/settings/server');
  act(() => go({ view: 'new' }));
  agents = [{ id: 'codex', version: '1.2.0' }];
  now.mockReturnValue(start + 6 * day);
  expect(await look(), 'less than a week').toBeNull();
  now.mockReturnValue(start + 8 * day);
  expect(await look()).toBe('Update for 1 agent');
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  now.mockReturnValue(start + 30 * day);
  expect(await look(), 'nothing new since').toBeNull();
  newer = { version: '2.1.0', page: 'https://github.com/emberlinelabs/cindertrack/releases/tag/v2.1.0', command: null };
  agents = [{ id: 'codex', version: '1.3.0' }];
  expect(await look(), 'the app itself comes first').toBeNull();
  expect(screen.getByText('Version 2.1.0 is out')).toBeTruthy();
  now.mockRestore();
});
