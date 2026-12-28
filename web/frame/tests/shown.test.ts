import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import type { Item } from '../../../protocol/items.ts';
import type { Show } from '../../../protocol/screen.ts';
import { drop, dropAll, lastNote, takeBack } from '../../list/way-back.ts';
import { closeLive, here, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { closeTab, openTab } from '../open-tabs.ts';
import { addressOf, go, placeNow } from '../place.ts';
import { hearShow, isQuiet, placeShown, shut } from '../shown.ts';

const terminal: Show = { view: 'terminal', path: 'abcdefabcdef' };
/** For the closed ones are known for as long as the page. */
const server: Show = { view: 'terminal', path: 'serverserver' };
const desk = { width: 'wide', isTwo: false, agent: 'Claude', name: 'Terminal', back() {} } as const;
let last = 0;
const hear = (what: Show, around: Parameters<typeof hearShow>[1] = desk, closed?: true) => {
  const id = `s${++last}`;
  hearShow({ type: 'show', id, chatId: 'c', what, ...(closed && { closed }) }, around);
  return FakeSocket.last.of('shown').find((one) => one.id === id)?.how;
};
const wrote = (at: number): Item => ({ itemId: `w${at}`, turnId: null, at, firstSeq: at, lastSeq: at, kind: 'words', body: { who: 'person', text: 'Show me', files: [] } }) as unknown as Item;

beforeEach(async () => {
  await setLanguage('en');
  localStorage.clear();
  openLive({ open: openFake });
  FakeSocket.last.greets([chatLine('c')]);
  shut('c', false);
  go({ view: 'chat', chatId: 'c' });
});
afterEach(() => {
  dropAll();
  closeLive();
});

test('on a wide window it opens beside the talk, says who did it, and goes back as it was', async () => {
  expect(hear(terminal)).toBe('shown');
  expect(placeNow()).toEqual({ view: 'terminal', chatId: 'c', path: 'abcdefabcdef' });
  expect(lastNote()!.text).toBe('Claude opened Terminal');
  await takeBack(lastNote()!, String);
  expect(placeNow()).toEqual({ view: 'chat', chatId: 'c' });
});

test('whoever went on meanwhile is not fetched back', async () => {
  hear(terminal);
  const note = lastNote()!;
  go({ view: 'settings' });
  await takeBack(note, String);
  expect(placeNow()).toEqual({ view: 'settings' });
});

test('where the panel has no room beside the talk there is a button, and nothing moves before it is pressed', () => {
  for (const around of [{ ...desk, width: 'phone' }, { ...desk, width: 'narrow' }, { ...desk, isTwo: true }] as const) {
    go({ view: 'chat', chatId: 'c' });
    expect(hear(terminal, around)).toBe('offered');
    expect(placeNow()).toEqual({ view: 'chat', chatId: 'c' });
    const { text, offer, id } = lastNote()!;
    expect([text, offer!.label]).toEqual(['Claude wants to show you Terminal', 'View']);
    drop(id);
    offer!.go();
    expect(placeNow()).toEqual({ view: 'terminal', chatId: 'c', path: 'abcdefabcdef' });
  }
});

test('what the person closed stays closed until they write again', () => {
  onTestFinished(here().store.watch('c', true));
  const rows = (items: Item[]) => FakeSocket.last.says({ type: 'rows', chatId: 'c', cursor: { epoch: 1, seq: 9 }, reset: true, items });
  rows([wrote(1000)]);
  openTab('c', { view: 'terminal', path: 'abcdefabcdef' });
  closeTab('c', { view: 'terminal', path: 'abcdefabcdef' });
  expect(hear(terminal)).toBe('offered');
  expect(hear({ view: 'changes' })).toBe('shown');
  go({ view: 'chat', chatId: 'c' });
  shut('c');
  // The page may be loaded anew.
  expect(Object.keys(sessionStorage)).toEqual(['cindertrack.shut c']);
  expect(hear({ view: 'files' })).toBe('offered');
  rows([wrote(Date.now() + 1000)]);
  expect(hear(terminal)).toBe('shown');
});

test('taken back it counts as closed, and nothing else comes up in its place', async () => {
  hear(server);
  await takeBack(lastNote()!, String);
  expect(hear(server)).toBe('offered');
  expect(hear({ view: 'changes' })).toBe('offered');
});

test('of several pages only the last one is told, for the way back from the others leads nowhere', () => {
  hear(server);
  hear({ view: 'changes' });
  expect(lastNote()!.text).toBe('Claude opened Terminal');
  drop(lastNote()!.id);
  expect(lastNote()).toBeUndefined();
});

test('a panel somebody is at keeps its page: with the focus or the pointer in it, or with words that were not sent', () => {
  const panel = document.createElement('aside');
  panel.className = 'panel';
  panel.innerHTML = '<button>Changes</button><textarea></textarea>';
  document.body.append(panel);
  onTestFinished(() => panel.remove());
  const [button, field] = [panel.querySelector('button')!, panel.querySelector('textarea')!];
  go({ view: 'changes', chatId: 'c' });
  button.focus();
  expect(hear(server)).toBe('offered');
  button.blur();
  // Read with the wheel alone: the way back would lead to its beginning.
  const pointer = vi.spyOn(panel, 'matches').mockImplementation((what) => what === ':hover');
  expect(hear(server)).toBe('offered');
  pointer.mockRestore();
  field.value = 'fix: half a message';
  expect(hear(server)).toBe('offered');
  expect(placeNow()).toEqual({ view: 'changes', chatId: 'c' });
  // As the page of the browser leaves its own.
  field.value = ' ';
  expect(hear(server)).toBe('shown');
  field.focus();
  expect(hear(server, desk, true)).toBe('offered');
  expect(placeNow()).toMatchObject({ view: 'terminal' });
});

test('an agent closes again only what it has opened', () => {
  go({ view: 'stats', chatId: 'c' });
  expect(hear({ view: 'stats' }, desk, true)).toBe('offered');
  expect(placeNow()).toEqual({ view: 'stats', chatId: 'c' });
  const other: Show = { view: 'terminal', path: 'ghijklghijkl' };
  hear(other);
  expect(hear(other, desk, true)).toBe('shown');
  expect(placeNow()).toEqual({ view: 'chat', chatId: 'c' });
});

test('a terminal an agent opened does not take the keys, once', () => {
  hear({ view: 'terminal', path: 'mnopqrmnopqr' });
  expect([isQuiet('mnopqrmnopqr'), isQuiet('mnopqrmnopqr')]).toEqual([true, false]);
});

test('when the agent closes its page, the way back from it goes too', () => {
  hear({ view: 'flow' });
  expect(lastNote()!.text).toBe('Claude opened Terminal');
  hear({ view: 'flow' }, desk, true);
  expect(lastNote()).toBeUndefined();
});

test('nor does it when the agent did not say which', () => {
  hear({ view: 'terminal' });
  expect([isQuiet('stuvwxstuvwx'), isQuiet('stuvwxstuvwx')]).toEqual([true, false]);
});

test('each page has its address', () => {
  expect(addressOf(placeShown('c', { view: 'goals' }))).toBe(addressOf({ view: 'goals', chatId: 'c' }));
  expect(placeShown('c', { view: 'surface', path: 'x' })).toEqual({ view: 'surface', surfaceId: 'x' });
  expect(placeShown('c', { view: 'browser', path: 'no' })).toEqual({ view: 'browser', chatId: 'c' });
});
