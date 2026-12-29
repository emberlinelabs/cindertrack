import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { goalLine } from '../../goals/tests/help.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { FakeSocket, openFake } from '../../live/tests/help.ts';
import { coreOf } from '../../settings/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { ListArea } from '../list-area.tsx';

vi.mock('../pieces.tsx', () => ({ Piece: () => null }));

beforeEach(async () => {
  await setLanguage('en');
  coreOf({});
  FakeSocket.all = [];
  openLive({ open: openFake });
});
afterEach(() => {
  cleanup();
  closeLive();
  vi.unstubAllGlobals();
});
const tells = (...goals: ReturnType<typeof goalLine>[]) => act(() => void FakeSocket.last.says({ type: 'lists', whole: true, projects: [], chats: [], goals, gone: [] }));

test('at the foot of the list a press leads to all goals, and the button says how many wait for the person, if any do', async () => {
  FakeSocket.last.opens();
  render(<ListArea chatId={null} onFold={() => {}} />);
  // The other one, in the head, is that of a phone.
  const both = () => screen.getAllByRole('button', { name: /^All goals/ });
  const said = () => both().map((one) => [one.closest('footer, header')!.className, one.getAttribute('aria-label'), one.textContent]);
  tells(goalLine('a'), goalLine('b', { state: 'done' }));
  expect(said()).toEqual([['bar', 'All goals', ''], ['ways', 'All goals', '']]);
  tells(goalLine('a', { state: 'needs-you' }), goalLine('b', { state: 'ready' }), goalLine('c'));
  expect(said()).toEqual([['bar', 'All goals, 2 goals wait for you', '2'], ['ways', 'All goals, 2 goals wait for you', '2']]);
  for (const button of both()) {
    history.replaceState(null, '', '/');
    await userEvent.click(button);
    expect(location.pathname).toBe('/goals');
  }
});
