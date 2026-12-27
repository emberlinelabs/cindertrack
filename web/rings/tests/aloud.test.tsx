import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ChatLine } from '../../../protocol/wire.ts';
import { goalLine } from '../../goals/tests/help.ts';
import { world } from '../../goals/tests/world.tsx';
import { chatLine } from '../../live/tests/help.ts';
import { settings } from '../../settings/tests/help.ts';
import { RingsAloud } from '../aloud.ts';

const page = world();
let said: string[] = [];
beforeEach(() => {
  said = [];
  vi.stubGlobal('speechSynthesis', { speak: ({ text }: { text: string }) => said.push(text) });
  vi.stubGlobal('SpeechSynthesisUtterance', class { text: string; constructor(text: string) { this.text = text; } });
  localStorage.setItem('cindertrack.ring-voice', 'true');
});
afterEach(() => localStorage.clear());

test('an open page says who needs the person, not what was so before, nor what is not to ring', async () => {
  page.core([], { '/api/settings': settings() });
  render(<RingsAloud />);
  const chats = (state: ChatLine['state'], other: ChatLine['state'] = 'asking') => [chatLine('a', { title: 'Mend it', state }), chatLine('b', { title: 'Old one', state: other })];
  page.shows([goalLine('g', { leadChatId: 'a', title: 'Orders', state: 'working' })], chats('working'));
  await act(async () => {});
  expect(said).toEqual([]);
  page.shows([goalLine('g', { leadChatId: 'a', title: 'Orders', state: 'working' })], chats('asking'));
  expect(said).toEqual(['Mend it is waiting for you']);
  page.shows([goalLine('g', { leadChatId: 'a', title: 'Orders', state: 'ready' })], chats('working'));
  expect(said.at(-1)).toBe('Orders is ready for review');
  page.shows([goalLine('g', { leadChatId: 'a', title: 'Orders', state: 'ready' })], chats('resting'));
  expect(said).toHaveLength(2);
  localStorage.clear();
  page.shows([goalLine('g', { leadChatId: 'a', title: 'Orders', state: 'needs-you' })], chats('asking'));
  expect(said).toHaveLength(2);
});
