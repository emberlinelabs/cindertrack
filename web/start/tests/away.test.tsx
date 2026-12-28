import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ChatList } from '../../list/chat-list.tsx';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake } from '../../live/tests/help.ts';
import { AwayNotice, NoCore } from '../away.tsx';

let visibility: DocumentVisibilityState;
const pass = (time: number) => act(() => vi.advanceTimersByTime(time));
const end = () => act(() => FakeSocket.last.close());
const foot = () => document.querySelector('.away-notice')?.textContent ?? '';
const list = () => document.querySelector('.list-old')?.textContent ?? '';
function comeBack(after: number): void {
  act(() => {
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(after);
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  vi.stubGlobal('fetch', () => new Promise(() => {}));
  FakeSocket.all = [];
  openLive({ open: openFake });
});
afterEach(() => {
  closeLive();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('whoever comes back reads that it connects, beside the chat and in the list, and only once that has failed that there is no connection', () => {
  render(<><ChatList /><AwayNotice /></>);
  act(() => void FakeSocket.last.greets([chatLine('c')]));
  expect([foot(), list()]).toEqual(['', '']);

  comeBack(60_000);
  // Mostly the line is back before one could read it.
  expect([foot(), list()]).toEqual(['', '']);
  pass(300);
  expect([foot(), list()]).toEqual(['Reconnecting…', 'Reconnecting…']);
  expect(screen.queryByRole('button', { name: 'Connect now' })).toBeNull();

  end();
  expect(foot()).toMatch(/^No connection to the computer since/);
  expect(list()).toBe('No connection. This may be old.');
  pass(500);
  expect(FakeSocket.last.readyState).toBe(0);
  expect(foot()).toMatch(/^No connection/);

  act(() => void FakeSocket.last.greets([chatLine('c')]));
  expect([foot(), list()]).toEqual(['', '']);
});

test('pressed, the button is held until that try has ended, and the notice says that it connects', () => {
  render(<><ChatList /><AwayNotice /></>);
  act(() => void FakeSocket.last.greets().close());
  pass(500);
  end();
  const button = screen.getByRole('button', { name: 'Connect now' });
  act(() => button.click());
  expect(foot()).toMatch(/^Reconnecting…/);
  expect(list()).toBe('Reconnecting…');
  expect(button.getAttribute('aria-disabled')).toBe('true');
  const count = FakeSocket.all.length;
  act(() => button.click());
  expect(FakeSocket.all).toHaveLength(count);
  pass(4000);
  expect(foot()).toMatch(/^No connection/);
  expect(button.getAttribute('aria-disabled')).toBeNull();

  // Whoever leaves and comes back finds the same notice, with the focus where it was.
  button.focus();
  comeBack(1000);
  expect(foot()).toMatch(/^Reconnecting…/);
  expect(document.activeElement).toBe(button);
});

test('opened with what was there last, the page says that it connects before any line has stood', () => {
  render(<><ChatList /><AwayNotice /></>);
  expect([foot(), list()]).toEqual(['', '']);
  pass(300);
  expect([foot(), list()]).toEqual(['Reconnecting…', 'Reconnecting…']);
});

test('where nothing was there yet, the button says what it does while it does it', () => {
  render(<NoCore />);
  end();
  act(() => screen.getByRole('button', { name: 'Connect now' }).click());
  expect(screen.getByRole('button', { name: 'Reconnecting…' }).getAttribute('aria-disabled')).toBe('true');
  pass(4000);
  expect(screen.getByRole('button', { name: 'Connect now' })).toBeTruthy();
});
