import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Item } from '../../../protocol/items.ts';
import { ChatPlaceContext, type ChatPlace } from '../../chat/chat-place.tsx';
import { lookOf } from '../../chat/opened.ts';
import { wear } from '../../frame/look.ts';
import { dropAll, lastNote, takeBack } from '../../list/way-back.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { FakeSocket, openFake } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { LookProposal } from '../look-proposal.tsx';
import { coreOf, keepsSettings } from './help.ts';

const place = { chatId: 'c', projectId: 'p', folder: '/shop', named: new Map(), agent: 'Claude', adapter: 'claude', fileAt: () => undefined, changesAt: () => undefined, openPicture() {} } as ChatPlace;
const palette = () => document.documentElement.getAttribute('data-palette');
const show = () => render(<ChatPlaceContext value={place}><LookProposal look={{ palette: 'jade', 'text-size': 'large' }} /></ChatPlaceContext>);

beforeEach(async () => {
  await setLanguage('en');
  openLive({ open: openFake });
  wear({ palette: 'cinder', size: 'normal' });
});
afterEach(() => {
  dropAll();
  closeLive();
  vi.unstubAllGlobals();
});

test('a suggested look is tried without being kept, and is gone with the card', async () => {
  const sent = coreOf(keepsSettings());
  const { unmount } = show();
  act(() => void FakeSocket.last.greets());
  expect(await screen.findByText('Claude suggests a look')).toBeTruthy();
  expect(screen.getByText('Colours: Jade · Text size: Large')).toBeTruthy();
  const before = palette();
  await userEvent.click(await screen.findByRole('button', { name: 'Preview' }));
  expect(palette()).toBe('jade');
  await userEvent.click(screen.getByRole('button', { name: 'End the preview' }));
  expect(palette()).toBe(before);
  await userEvent.click(screen.getByRole('button', { name: 'Preview' }));
  unmount();
  expect(palette()).toBe(before);
  expect(sent).toEqual([]);
});

test('of two suggestions one is tried on at a time', async () => {
  coreOf(keepsSettings());
  render(<ChatPlaceContext value={place}><LookProposal look={{ palette: 'jade' }} /><LookProposal look={{ palette: 'slate' }} /></ChatPlaceContext>);
  act(() => void FakeSocket.last.greets());
  const before = palette();
  const [first, second] = await screen.findAllByRole('button', { name: 'Preview' });
  await userEvent.click(first!);
  await userEvent.click(second!);
  expect(palette()).toBe('slate');
  expect(screen.getAllByRole('button', { name: 'End the preview' })).toHaveLength(1);
  await userEvent.click(screen.getByRole('button', { name: 'End the preview' }));
  expect(palette()).toBe(before);
  expect(screen.getAllByRole('button', { name: 'Preview' })).toHaveLength(2);
});

test('taken it is kept as one chosen in the settings, says so, and can be taken back', async () => {
  const sent = coreOf(keepsSettings());
  show();
  act(() => void FakeSocket.last.greets());
  await userEvent.click(await screen.findByRole('button', { name: 'Use it' }));
  expect(await screen.findByText('In use')).toBeTruthy();
  expect(palette()).toBe('jade');
  expect(sent.map(({ body }) => body)).toEqual([{ set: { palette: 'jade', 'text-size': 'large' } }]);
  await act(() => takeBack(lastNote()!, String));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Use it' })).toBeTruthy());
  expect(sent.at(-1)!.body).toEqual({ set: { palette: 'cinder', 'text-size': 'normal' } });
});

test('what is no look is no proposal, whoever wrote it into the chat', () => {
  const act = (look: unknown, state = 'ok') => lookOf({ kind: 'act', body: { state, act: { kind: 'other', name: 'mcp__cindertrack__screen_propose', input: { look } } } } as unknown as Item);
  expect(act({ palette: 'jade' })).toEqual({ palette: 'jade' });
  for (const wrong of [undefined, {}, { palette: 'mud' }, { palette: 'jade', agentsScreen: 'free' }, 'jade']) expect(act(wrong), JSON.stringify(wrong)).toBeNull();
  expect(act({ palette: 'jade' }, 'failed')).toBeNull();
});
