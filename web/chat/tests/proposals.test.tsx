import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { placeNow } from '../../frame/place.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, openFake } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { draftOf, forgetDrafts } from '../draft.ts';
import { Proposals } from '../proposals.tsx';

let ended: string[];
const chat = (more = {}) => chatLine('a', { projectId: 'p', proposed: [{ id: 'one', title: 'Tidy the tests' }, { id: 'two', title: 'Mend the menu' }], ...more });
beforeEach(async () => {
  await setLanguage('en');
  localStorage.clear();
  forgetDrafts();
  ended = [];
  openLive({ open: openFake });
  vi.stubGlobal('fetch', async (where: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      ended.push(JSON.parse(String(init.body)).id);
      return Response.json({});
    }
    return Response.json({ proposals: [{ id: 'one', title: 'Tidy the tests', prompt: 'Look at tests/ and tidy them' }] });
  });
});
afterEach(() => {
  closeLive();
  vi.unstubAllGlobals();
});

test('one press puts the proposal into the box of a new chat, to be read over; nothing is sent', async () => {
  render(<Proposals chat={chat()} />);
  await userEvent.click(screen.getByRole('button', { name: 'Tidy the tests' }));
  await waitFor(() => expect(placeNow()).toMatchObject({ view: 'new', projectId: 'p' }));
  expect(draftOf('new:p').text).toBe('Look at tests/ and tidy them');
  expect(ended).toEqual(['one']);
});

test('one that would not go at first is in the box once after the second press', async () => {
  const others = fetch;
  let isBroken = true;
  vi.stubGlobal('fetch', async (where: string, init?: RequestInit) => (init?.method === 'POST' && isBroken ? Response.json({ error: { code: 'x', text: 'No' } }, { status: 500 }) : others(where, init)));
  render(<Proposals chat={chat()} />);
  await userEvent.click(screen.getByRole('button', { name: 'Tidy the tests' }));
  isBroken = false;
  await userEvent.click(screen.getByRole('button', { name: 'Tidy the tests' }));
  await waitFor(() => expect(ended).toEqual(['one']));
  expect(draftOf('new:p').text).toBe('Look at tests/ and tidy them');
});

test('one that somebody else took up begins nothing; another is dropped by its cross', async () => {
  render(<Proposals chat={chat()} />);
  await userEvent.click(screen.getByRole('button', { name: 'Mend the menu' }));
  expect([draftOf('new:p').text, ended]).toEqual(['', []]);
  await userEvent.click(screen.getByRole('button', { name: 'Drop the proposal “Mend the menu”' }));
  await waitFor(() => expect(ended).toEqual(['two']));
});

test('nothing stands there while the agent works, nor without a proposal', () => {
  const { container, rerender } = render(<Proposals chat={chat({ state: 'working' })} />);
  expect(container.childElementCount).toBe(0);
  rerender(<Proposals chat={chat({ proposed: undefined })} />);
  expect(container.childElementCount).toBe(0);
});
