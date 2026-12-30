import { act as inReact, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { keyOf, layKeys, useKey } from '../../frame/keys.ts';
import { failed, lastNote, takeBack } from '../../list/way-back.ts';
import { forgetAnswers } from '../../live/answers.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { FakeSocket, openFake } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { KeysPage } from '../shortcuts.tsx';
import { coreOf, settings, values } from './help.ts';

let keys: Record<string, string>;
const now = () => settings({ values: { ...values, keys }, own: Object.keys(keys).length > 0 ? ['keys'] : [] });
let sent: { method: string; body: any }[];
beforeEach(async () => {
  await setLanguage('en');
  forgetAnswers();
  keys = {};
  sent = coreOf({
    '/api/settings': () => now(),
    'POST /api/settings': ({ set, giveBack = [] }: { set?: { keys?: typeof keys }; giveBack?: string[] }) => {
      keys = giveBack.includes('keys') ? {} : (set?.keys ?? keys);
      return { ...now(), moved: null };
    },
  });
  openLive({ open: openFake });
  inReact(() => void FakeSocket.last.greets());
});
afterEach(() => {
  cleanup();
  closeLive();
  layKeys({});
  vi.unstubAllGlobals();
});

test('the arrow beside a key gives the first one back, and that can be undone', async () => {
  keys = { 'keys.does.next': 'Z', 'keys.does.write': 'N' };
  render(<KeysPage />);
  await userEvent.click((await screen.findAllByRole('button', { name: 'Reset to default' })).find((one) => one.closest('.key-choice')?.textContent?.includes('Z'))!);
  await waitFor(() => expect(lastNote()?.text).toBe('Go to the question that waits longest: reset to default'));
  expect(keys).toEqual({ 'keys.does.write': 'N' });
  await inReact(() => takeBack(lastNote()!, failed));
  expect(keys).toEqual({ 'keys.does.next': 'Z', 'keys.does.write': 'N' });
});

const field = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name}: `) });
const choose = async (name: string, press: object) => {
  await userEvent.click(await field(name));
  fireEvent.keyDown(await field(name), press);
};

test('a key is laid elsewhere and holds at once; the first one does nothing then, and it comes back', async () => {
  const [next, write] = [vi.fn(), vi.fn()];
  function Hears() {
    useKey('N', next);
    useKey('M', write);
    return <input aria-label="field" />;
  }
  render(<><Hears /><KeysPage /></>);
  await choose('Go to the question that waits longest', { key: 'z', code: 'KeyZ' });
  await waitFor(() => expect(keys).toEqual({ 'keys.does.next': 'Z' }));
  await waitFor(() => expect(keyOf('keys.does.next')).toBe('Z'));
  fireEvent.keyDown(document.body, { key: 'n', code: 'KeyN' });
  fireEvent.keyDown(screen.getByLabelText('field'), { key: 'z', code: 'KeyZ' });
  expect(next).not.toHaveBeenCalled();
  fireEvent.keyDown(document.body, { key: 'z', code: 'KeyZ' });
  expect(next).toHaveBeenCalledTimes(1);
  // The key that has become free can be taken by another.
  await choose('Write in the message box', { key: 'n', code: 'KeyN' });
  await waitFor(() => expect(keys).toEqual({ 'keys.does.next': 'Z', 'keys.does.write': 'N' }));
  fireEvent.keyDown(document.body, { key: 'n', code: 'KeyN' });
  await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  // Its own first key is no choice worth keeping, so another one has to make room for it first.
  await choose('Go to the question that waits longest', { key: 'n', code: 'KeyN' });
  expect((await screen.findByRole('alert')).textContent).toBe('N is taken: Write in the message box');
  await userEvent.click(screen.getByRole('button', { name: 'Reset to default: Keyboard shortcuts' }));
  await waitFor(() => expect(keys).toEqual({}));
});

test('a key is switched off and on again; one laid on a letter that a later version gives away keeps it', async () => {
  const next = vi.fn();
  function Hears() {
    useKey('N', next);
    return null;
  }
  render(<><Hears /><KeysPage /></>);
  const row = (await field('Go to the question that waits longest')).closest<HTMLElement>('.key-choice')!;
  await userEvent.click(within(row).getByRole('button', { name: 'Switch this key off' }));
  await waitFor(() => expect(keys).toEqual({ 'keys.does.next': 'off' }));
  await waitFor(() => expect(row.textContent).toBe('Off'));
  fireEvent.keyDown(document.body, { key: 'n', code: 'KeyN' });
  expect(next).not.toHaveBeenCalled();
  await userEvent.click(within(row).getByRole('button', { name: 'Reset to default' }));
  await waitFor(() => expect(keys).toEqual({}));
  layKeys({ 'keys.does.goalNext': 'G' });
  expect([keyOf('keys.does.goalNext'), keyOf('frame.changes')]).toEqual(['G', 'off']);
});

test('a clash, a key one writes with and a key everybody needs are said and not kept', async () => {
  render(<KeysPage />);
  const why = async () => (await screen.findAllByRole('alert')).at(-1)!.textContent;
  await choose('Go to the question that waits longest', { key: 'j', code: 'KeyJ' });
  expect(await why()).toBe('J is taken: Next goal');
  await choose('Go to the question that waits longest', { key: '3', code: 'Digit3' });
  expect(await why()).toBe('3 is kept for writing, sending and leaving');
  await choose('Find chats, goals and words', { key: 'x', code: 'KeyX' });
  expect(await screen.findByText('Hold Ctrl / Alt with it: alone, X is written into the field')).toBeTruthy();
  fireEvent.keyDown(await field('Find chats, goals and words'), { key: 'Enter' });
  fireEvent.keyDown(await field('Find chats, goals and words'), { key: 'Escape' });
  expect(sent.filter(({ method }) => method === 'POST')).toEqual([]);
  // With Option a Mac writes another sign: the key itself is meant.
  await choose('Find chats, goals and words', { key: 'å', code: 'KeyA', altKey: true });
  await waitFor(() => expect(keys).toEqual({ 'keys.does.find': '⌥A' }));
  // What nobody can lay elsewhere has no button.
  expect(screen.queryByRole('button', { name: /^Back: / })).toBeNull();
  expect(screen.queryByRole('button', { name: /^Send: / })).toBeNull();
});
