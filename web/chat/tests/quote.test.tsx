import { act as acts, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { go, placeNow } from '../../frame/place.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake } from '../../live/tests/help.ts';
import { sayQuick } from '../../shells/quick.ts';
import { setLanguage } from '../../words/words.ts';
import { draftOf, forgetDrafts, writeDraft } from '../draft.ts';
import { quoted, quoteInto, QuotesHere } from '../quote.tsx';

beforeEach(async () => {
  await setLanguage('en');
  FakeSocket.all = [];
  openLive({ open: openFake, page: async () => ({ items: [], epoch: 0, more: false }) });
  acts(() => void FakeSocket.last.greets([chatLine('c')]));
  go({ view: 'chat', chatId: 'c' });
});
afterEach(() => {
  forgetDrafts();
  closeLive();
  vi.unstubAllGlobals();
});

test('a quote in a box leads back to the row it stands in, also from a new chat, and only as long as it is in the box', async () => {
  acts(() => quoteInto('new:p', { text: 'twice as fast\nnow', chatId: 'c', itemId: 'w7' }));
  expect(draftOf('new:p').text).toBe('> twice as fast\n> now\n\n');
  const { rerender } = render(<QuotesHere box="new:p" text={draftOf('new:p').text} />);
  go({ view: 'new', projectId: 'p' });
  await userEvent.click(screen.getByRole('button', { name: /twice as fast/ }));
  await waitFor(() => expect(placeNow()).toEqual({ view: 'chat', chatId: 'c', itemId: 'w7' }));
  rerender(<QuotesHere box="new:p" text="something else" />);
  expect(screen.queryByRole('button')).toBeNull();
});

test('a quote that was cut says so at its end', () => {
  expect([quoted('a'.repeat(8000)).trim().endsWith('…'), quoted('a'.repeat(8001)).trim().endsWith('…')]).toEqual([false, true]);
});

test('words kept for the chat are sent or laid into the box; those of a project never go unseen by a key', async () => {
  const sent = () => FakeSocket.last.of('do').map(({ action }) => action).filter(({ type }) => type === 'send');
  writeDraft('c', () => ({ text: 'Half', files: [] }));
  void sayQuick('c', { name: 'Review', text: 'Review it', send: true, own: true }, true);
  expect(sent()).toMatchObject([{ chatId: 'c', message: { text: 'Review it' } }]);
  expect(draftOf('c').text).toBe('Half');
  void sayQuick('c', { name: 'Theirs', text: 'Their words', send: true }, true);
  expect([sent().length, draftOf('c').text]).toEqual([1, 'Half\n\nTheir words']);
  void sayQuick('c', { name: 'Theirs', text: 'Their words', send: true });
  expect(sent()).toHaveLength(2);
});
