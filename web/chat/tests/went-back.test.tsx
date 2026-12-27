import { act as acts, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { UndoPlan } from '../../../protocol/talk.ts';
import type { ChatLine } from '../../../protocol/wire.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { Box } from '../composer.tsx';
import { Transcript } from '../transcript.tsx';
import { writer } from './rows.ts';

let id = 0;
let chat = '';
const asked: string[] = [];
const plan: UndoPlan = { state: 'list', token: 'seen', left: [], rows: [{ path: 'a.txt', does: 'write', added: 1, removed: 1, ask: null }, { path: 'mine.txt', does: 'delete', added: 0, removed: 1, ask: 'since' }] };
beforeEach(async () => {
  await setLanguage('en');
  chat = `back-${++id}`;
  asked.length = 0;
  FakeSocket.all = [];
  vi.stubGlobal('fetch', async (where: string) => {
    if (!where.includes('/undo')) return Response.json({ error: { code: 'no-route', text: 'There is nothing here.' } }, { status: 404 });
    asked.push(where);
    return Response.json(plan);
  });
  openLive({ open: openFake, page: async () => ({ items: [], epoch: 0, more: false }) });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(20_000);
});
afterEach(() => {
  closeLive();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const did = () => FakeSocket.last.of('do').map(({ action }) => action).filter(({ type }) => ['go-back', 'files-back', 'back-undo'].includes(type));

function draws(part: Partial<ChatLine> = {}) {
  const it = writer();
  it.turn();
  it.asks('Make it blue');
  it.says('It is blue');
  it.turn();
  const second = it.asks('And round');
  it.says('It is round');
  FakeSocket.last.greets([chatLine(chat, { adapter: 'claude', ...part })]);
  render(<><Transcript chatId={chat} /><Box chatId={chat} /></>);
  acts(() => void FakeSocket.last.says({ type: 'rows', chatId: chat, cursor: { epoch: 0, seq: it.rows.at(-1)!.lastSeq }, reset: true, items: it.rows }));
  return second;
}

test('only the files go back, once the person has seen which', async () => {
  const user = userEvent.setup();
  const second = draws();
  await user.click(screen.getAllByRole('button', { name: 'More' })[0]!);
  await user.click(screen.getByRole('menuitem', { name: 'Only the files back to here, keep the talk' }));
  const go = screen.getByRole<HTMLButtonElement>('button', { name: 'Go back' });
  await waitFor(() => expect(go.disabled).toBe(false));
  expect(screen.getByRole('dialog').textContent).not.toContain('taken out');
  await user.click(screen.getByRole('checkbox', { name: /mine\.txt/ }));
  await user.click(go);
  expect(did()).toEqual([{ type: 'files-back', chatId: chat, itemId: second.itemId, agreed: { token: 'seen', also: ['mine.txt'] } }]);
});

test('over the box stands what went, and the way to have it again, with or without the files', async () => {
  const user = userEvent.setup();
  draws({ wentBack: { at: 7, turns: 2, files: true } });
  expect(await screen.findByText(/2 turns were taken out of this chat, and the files were put back\. You can undo this until/)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Undo…' }));
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Undo' }).disabled).toBe(false));
  expect(asked).toEqual([`/api/chats/${chat}/undone`]);
  await user.click(screen.getByRole('switch', { name: 'The files come back too' }));
  await user.click(screen.getByRole('button', { name: 'Undo' }));
  expect(did()).toEqual([{ type: 'back-undo', chatId: chat, at: 7, files: false }]);
});

test('where only the talk went, one press brings it back', async () => {
  const user = userEvent.setup();
  draws({ wentBack: { at: 7, turns: 1, files: false } });
  await user.click(screen.getByRole('button', { name: 'Undo' }));
  expect(did()).toEqual([{ type: 'back-undo', chatId: chat, at: 7, files: false }]);
});
