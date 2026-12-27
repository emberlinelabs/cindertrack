import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { App } from '../app.tsx';
import { answers, socketOf } from '../frame/show-world.ts';
import { closeLive, openLive } from '../live/here.ts';

const world = () => (window as unknown as { world: { cut(): void } }).world;
function open(name: string): void {
  const scene = { layout: 'inline', look: 'night', name };
  const answer = answers(scene);
  vi.stubGlobal('fetch', async (address: string, init?: RequestInit) => {
    const said = answer(address, init?.body ? JSON.parse(String(init.body)) : undefined);
    return said ? Response.json(said) : Response.json({ error: { code: 'not-found', text: 'Not here' } }, { status: 404 });
  });
  openLive({ open: socketOf(scene), page: async () => ({ items: [], epoch: 0, more: false }) });
  render(<App />);
}
beforeEach(() => {
  localStorage.clear();
  history.replaceState(null, '', '/');
});
afterEach(() => {
  closeLive();
  vi.unstubAllGlobals();
});

test('a device that is not in stands before the door, and one that was in hears that it was signed out', async () => {
  open('signed-out');
  expect(await screen.findByRole('textbox', { name: 'Code' })).toBeTruthy();
  expect(screen.queryByText(/was signed out/)).toBeNull();
});

test('without a core the page says so and offers to connect', async () => {
  open('no-core');
  expect(await screen.findByRole('heading', { name: 'CinderTrack does not answer' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Connect now' })).toBeTruthy();
});

test('the first time it shows the agents, the folders and one button; after that a new chat', async () => {
  open('first');
  expect(await screen.findByRole('heading', { name: 'Welcome to CinderTrack' })).toBeTruthy();
  expect((await screen.findByRole<HTMLInputElement>('radio', { name: /cindertrack/ })).checked).toBe(false);
  expect(screen.getByRole<HTMLInputElement>('radio', { name: /aurora-shop/ }).checked).toBe(true);
  expect(await screen.findByText('3 more agents, can be added later')).toBeTruthy();
  // What that button does stands in start/tests/agent-sign-in.test.tsx.
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
  await act(async () => screen.getByRole('button', { name: 'Begin' }).click());
  expect(await screen.findByRole('heading', { name: 'aurora-shop' })).toBeTruthy();
  expect(location.pathname + location.search).toBe('/new?in=aurora-shop');
});

test('without a folder "Begin" says what is missing; to take one is to begin there, and the page does not come back', async () => {
  open('first-folder');
  const begin = await screen.findByRole('button', { name: 'Begin' });
  expect(begin.getAttribute('aria-disabled')).toBe('true');
  expect(await screen.findByText('Choose a folder first')).toBeTruthy();
  await act(async () => (await screen.findByRole('button', { name: 'Take this folder' })).click());
  // That there is a project now is told over the line, which is silent here.
  expect(await screen.findByRole('heading', { name: 'Choose a project' })).toBeTruthy();
  expect(location.pathname + location.search).toBe('/new?in=aurora-shop');
  cleanup();
  closeLive();
  open('first-folder');
  expect(await screen.findByRole('heading', { name: 'Choose a project' })).toBeTruthy();
});

test('when the line is cut the chat stays and says that it is old', async () => {
  history.replaceState(null, '', '/chat/smooth');
  open('');
  expect(await screen.findByRole('heading', { name: 'A smoother app' })).toBeTruthy();
  act(() => world().cut());
  expect(await screen.findByText(/^No connection to the computer since/)).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'A smoother app' })).toBeTruthy();
});
