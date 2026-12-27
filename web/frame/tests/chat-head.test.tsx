import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, openFake } from '../../live/tests/help.ts';
import { ChatHead } from '../chat-head.tsx';

afterEach(() => {
  cleanup();
  closeLive();
});

test('a branch leads to where it left the chat it came from, also when that one is not loaded', () => {
  openLive({ open: openFake });
  render(<ChatHead chat={{ ...chatLine('c'), cameFrom: { chatId: 'old', title: 'Run the tests', itemId: 'w2' } }} />);
  expect(screen.getByRole('link', { name: /Run the tests/ }).getAttribute('href')).toBe('/chat/old?at=w2');
});

test('a chat that cannot be written down says why in its head, and says nothing once it can', () => {
  openLive({ open: openFake });
  const { rerender } = render(<ChatHead chat={{ ...chatLine('c'), stuck: { isFull: true, text: 'database or disk is full' } }} />);
  expect(screen.getByRole('status').textContent).toMatch(/disk is full\./);
  rerender(<ChatHead chat={{ ...chatLine('c'), stuck: { isFull: false, text: 'disk I/O error' } }} />);
  expect(screen.getByRole('status').textContent).toContain('disk I/O error');
  rerender(<ChatHead chat={chatLine('c')} />);
  expect(screen.queryByRole('status')).toBeNull();
});
