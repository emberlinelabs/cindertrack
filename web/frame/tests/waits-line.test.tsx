import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { ChatLine } from '../../../protocol/wire.ts';
import { goalLine } from '../../goals/tests/help.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { OthersWait } from '../waits-line.tsx';

beforeEach(async () => {
  await setLanguage('en');
  FakeSocket.all = [];
  openLive({ open: openFake });
});
afterEach(() => {
  cleanup();
  closeLive();
});

const asks = (id: string, since: number, more: Partial<ChatLine> = {}) => chatLine(id, { title: `Chat ${id}`, state: 'asking', since, ...more });
function shows(chats: ChatLine[], goals: ReturnType<typeof goalLine>[] = []) {
  FakeSocket.last.opens().says({ type: 'lists', whole: true, projects: [], chats, goals, gone: [] });
  render(<OthersWait chatId="here" />);
}

test('in a chat one sees which other chat has waited longest, how many more do, and a press leads there', () => {
  shows([asks('here', 1), asks('b', 5), asks('c', 3)]);
  const link = screen.getByRole('link', { name: /Chat c.*waits for your answer.*\+1/ });
  expect(link.getAttribute('href')).toBe('/chat/c');
});

test('a chat whose goal waits counts once, however much waits in it', () => {
  shows([chatLine('here'), asks('b', 5)], [goalLine('g', { leadChatId: 'b', state: 'needs-you', changedAt: 2 })]);
  const link = screen.getByRole('link', { name: /Chat b/ });
  expect(link.textContent).not.toContain('+');
});

test('the chat itself, its own helpers and chats that only work say nothing', () => {
  shows([asks('here', 1), asks('mine', 2, { parentChatId: 'here' }), chatLine('b', { state: 'working' })], [goalLine('g', { leadChatId: 'here', state: 'needs-you' })]);
  expect(screen.queryByRole('link')).toBeNull();
});
