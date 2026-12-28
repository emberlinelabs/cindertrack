import { act as acts, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { replyTo, withAnswered, withReply } from '../../../protocol/reply.ts';
import type { ChatLine } from '../../../protocol/wire.ts';
import { placeNow } from '../../frame/place.ts';
import { forgetAnswers } from '../../live/answers.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { Box } from '../composer.tsx';
import { draftOf, forgetDrafts, writeDraft } from '../draft.ts';
import { Transcript } from '../transcript.tsx';
import { writer } from './rows.ts';

const answer = 'It is **twice** as fast now. '.concat('Every row is drawn once. '.repeat(40)).concat('Shall I push it?');
const its = (itemId: string) => replyTo(itemId, 'agent', answer);
beforeEach(async () => {
  await setLanguage('en');
  FakeSocket.all = [];
  sessionStorage.clear();
  localStorage.clear();
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 404 }));
  openLive({ open: openFake, page: async () => ({ items: [], epoch: 0, more: false }) });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(20_000);
});
afterEach(() => {
  forgetDrafts();
  forgetAnswers();
  closeLive();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A chat whose agent has answered in full, with its box; `more` writes what came since. */
function shows(line: Partial<ChatLine> = {}, more?: (it: ReturnType<typeof writer>, said: string) => void) {
  const it = writer();
  it.turn({ model: 'Opus 5.6' });
  it.asks('Make it faster');
  const said = it.says(answer).itemId;
  more?.(it, said);
  acts(() => void FakeSocket.last.greets([chatLine('c', { adapter: 'claude', ...line })]));
  render(<><Transcript chatId="c" /><Box chatId="c" /></>);
  acts(() => void FakeSocket.last.says({ type: 'rows', chatId: 'c', cursor: { epoch: 0, seq: it.rows.at(-1)!.lastSeq }, reset: true, items: it.rows }));
  return { said, box: screen.getByRole<HTMLTextAreaElement>('combobox') };
}
const sent = () => FakeSocket.last.of('do').map(({ action }) => action).filter(({ type }) => type === 'send').map((action) => (action as { message: { text: string } }).message.text);

test('a reply to an answer names it in one line; the box says so, and is ready to write in', async () => {
  const { said, box } = shows();
  await userEvent.click(screen.getAllByRole('button', { name: 'Reply' }).at(-1)!);
  expect(document.activeElement).toBe(box);
  expect(await screen.findByRole('button', { name: /^Remove Replying to “It is twice as fast now\. .*…”$/ })).toBeTruthy();
  await userEvent.type(box, 'Yes{Enter}');
  expect(sent()).toEqual([withReply(its(said), 'Yes')]);
  expect(sent()[0]!.length).toBeLessThan(250);
  expect([draftOf('c').reply, screen.queryByRole('button', { name: /^Remove Replying/ })]).toEqual([undefined, null]);
});

test('the mark is taken off with a press, and a command goes without it, which is said', async () => {
  const { box } = shows();
  await userEvent.click(screen.getAllByRole('button', { name: 'Reply' }).at(-1)!);
  await userEvent.type(box, '/review');
  expect(await screen.findByText('A command is sent without it')).toBeTruthy();
  await userEvent.clear(box);
  await userEvent.click(screen.getByRole('button', { name: /^Remove Replying/ }));
  expect(document.activeElement).toBe(box);
  await userEvent.type(box, 'Yes{Enter}');
  expect(sent()).toEqual(['Yes']);
});

test('a sent reply shows its own words, and leads to what it answers; copied and replied to it is its words alone', async () => {
  let asked = '';
  const { said } = shows({}, (it, to) => {
    it.turn({ model: 'Opus 5.6' });
    asked = it.asks(withAnswered(its(to), 'Yes, push it', { text: answer })).itemId;
    it.says('Pushed');
  });
  const head = screen.getByRole('heading', { name: /Yes, push it/ });
  expect(head.textContent).not.toMatch(/Replying to your|earlier_message/);
  await userEvent.click(within(head).getByRole('button', { name: /It is twice as fast now/ }));
  await waitFor(() => expect(placeNow()).toEqual({ view: 'chat', chatId: 'c', itemId: said }));
  await userEvent.click(within(head.parentElement!).getByRole('button', { name: 'With this message' }));
  await userEvent.click(screen.getByRole('menuitem', { name: 'Reply' }));
  expect(draftOf('c').reply).toEqual({ itemId: asked, who: 'person', begins: 'Yes, push it' });
});

test('while it waits it can be written anew, and comes back into the box as the reply it was', async () => {
  const message = { id: 'm', text: withReply(its('a'), 'Yes'), files: [] };
  shows({ state: 'working', queue: [message] });
  const row = (await screen.findByText('Yes')).closest('li')!;
  fireEvent.keyDown(row, { key: 'Enter' });
  const field = within(row).getByRole<HTMLTextAreaElement>('textbox');
  expect(field.value).toBe('Yes');
  await userEvent.type(field, ', now{Enter}');
  expect(FakeSocket.last.of('do').at(-1)!.action).toMatchObject({ type: 'queue-change', messageId: 'm', text: withReply(its('a'), 'Yes, now') });
});

test('it goes to the core with the words, and comes back from it on another device', async () => {
  shows({ draft: { text: withReply(its('a'), 'Half a'), files: [], at: 5 } });
  expect(draftOf('c')).toMatchObject({ text: 'Half a', reply: its('a') });
  acts(() => writeDraft('c', (now) => ({ ...now, text: 'Half a word' })));
  await waitFor(() => expect(FakeSocket.last.of('do').at(-1)!.action).toMatchObject({ type: 'draft', text: withReply(its('a'), 'Half a word') }));
});
