import { act as inReact, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Item } from '../../../protocol/items.ts';
import type { ChatLine, Page, ServerFrame, Spot } from '../../../protocol/wire.ts';
import { act, dropWaiting } from '../act.ts';
import { closeLive, here, openLive } from '../here.ts';
import { keepKey } from '../key.ts';
import { useChat, useChatRows, useIsAbsent, useIsBehind, useLineState, useLists, useOlder, useWaiting } from '../use-store.ts';
import { Beside, OnScreen } from '../on-screen.ts';
import { chatLine, FakeSocket, openFake, row, words } from './help.ts';

const at = (seq: number, epoch = 0) => ({ epoch, seq });
let frames: (() => void)[];
let page: ReturnType<typeof vi.fn<(chatId: string, before: number) => Promise<Page>>>;
const nextFrame = () => inReact(() => frames.splice(0).forEach((draw) => draw()));
const says = (...all: ServerFrame[]) => inReact(() => all.forEach((frame) => FakeSocket.last.says(frame)));
const rows = (items: Item[], seq: number, reset = false, chatId = 'c') => ({ type: 'rows', chatId, cursor: at(seq), reset, items }) as const;
const grow = (itemId: string, from: number, add: string, seq: number) => ({ type: 'grow', chatId: 'c', itemId, at: from, add, cursor: at(seq) }) as const;
const textsOf = (items: Item[]) => items.map((item) => ('text' in item.body ? item.body.text : item.kind));

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  FakeSocket.all = [];
  // Beside a new line the page asks which core is there.
  vi.stubGlobal('fetch', async () => Response.json({ door: '', now: 0 }));
  frames = [];
  page = vi.fn();
  vi.stubGlobal('requestAnimationFrame', (draw: () => void) => frames.push(draw));
  openLive({ open: openFake, page });
  FakeSocket.last.greets([chatLine('c'), chatLine('d')]);
});
afterEach(() => {
  closeLive();
  vi.unstubAllGlobals();
});

test('rows are replaced by their id, not added, and stand in order', () => {
  const { result } = renderHook(() => useChatRows('c'));
  expect(result.current).toMatchObject({ rows: [], isLoaded: false });
  expect(FakeSocket.last.of('watch')).toEqual([{ type: 'watch', chatId: 'c', after: null }]);
  says(rows([words(1, 'one'), words(3, 'three')], 3, true));
  says(rows([words(2, 'two'), { ...words(1, 'ONE'), lastSeq: 4 }], 4));
  expect(textsOf(result.current.rows)).toEqual(['ONE', 'two', 'three']);
  expect(result.current).toMatchObject({ isLoaded: true, isComplete: true });
});

test('reset clears first', () => {
  const { result } = renderHook(() => useChatRows('c'));
  says(rows([words(1, 'one'), words(2, 'two')], 2, true));
  says(rows([words(300, 'far')], 300, true));
  expect(textsOf(result.current.rows)).toEqual(['far']);
  expect(result.current.isComplete).toBe(false);
});

test('text grows at most once a frame; what does not fit is asked for, once', () => {
  let draws = 0;
  const { result } = renderHook(() => (draws++, useChatRows('c')));
  says(rows([words(1, 'a')], 1, true));
  const before = draws;
  says(grow('i1', 1, 'b', 2), grow('i1', 2, 'c', 3), grow('i1', 3, 'd', 4));
  expect(draws).toBe(before);
  nextFrame();
  expect(draws).toBe(before + 1);
  expect(textsOf(result.current.rows)).toEqual(['abcd']);

  says(grow('i1', 9, 'x', 5), grow('i1', 10, 'y', 6));
  expect(FakeSocket.last.of('row')).toEqual([{ type: 'row', chatId: 'c', itemId: 'i1' }]);
  nextFrame();
  expect(textsOf(result.current.rows)).toEqual(['abcd']);
});

test('text that grows further up stays in its place, and the other rows are the same', () => {
  const { result } = renderHook(() => useChatRows('c'));
  says(rows([words(1, 'a'), words(2, 'b'), words(3, 'c')], 3, true));
  const before = result.current.rows;
  says(grow('i2', 1, '!', 4), grow('i3', 1, '?', 5));
  const sort = vi.spyOn(Array.prototype, 'sort');
  nextFrame();
  const sorted = sort.mock.calls.length;
  sort.mockRestore();
  // Many times a second, in a chat of any length: they are not put in order anew.
  expect(sorted).toBe(0);
  expect(textsOf(result.current.rows)).toEqual(['a', 'b!', 'c?']);
  expect(result.current.rows[0]).toBe(before[0]);
});

test('a page that nobody sees goes on: other news brings the grown text along', () => {
  const { result } = renderHook(() => useChatRows('c'));
  says(rows([words(1, 'a')], 1, true));
  says(grow('i1', 1, 'b', 2), rows([words(3, 'next')], 3));
  expect(textsOf(result.current.rows)).toEqual(['ab', 'next']);
});

test('a new line is told the last cursor, and what is still missing is asked for again', () => {
  renderHook(() => useChatRows('c'));
  says(rows([words(1, 'a')], 1, true), grow('i1', 5, 'x', 8));
  inReact(() => window.dispatchEvent(new Event('online')));
  FakeSocket.last.opens();
  expect(FakeSocket.last.of('watch')).toEqual([{ type: 'watch', chatId: 'c', after: at(8) }]);
  expect(FakeSocket.last.of('row')).toEqual([{ type: 'row', chatId: 'c', itemId: 'i1' }]);
});

test('what came while the page was put away is told as missed, until the core has said all of it to one who looks', () => {
  let visibility: DocumentVisibilityState = 'visible';
  const spied = vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  const look = (next: DocumentVisibilityState) => inReact(() => {
    visibility = next;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const { result } = renderHook(() => ({ ...useChatRows('c'), isBehind: useIsBehind('c') }));
  says(rows([words(1, 'a')], 1, true));
  expect(result.current.isMissed).toBe(false);
  look('hidden');
  says(rows([words(2, 'b')], 2));
  expect(result.current.isMissed).toBe(true);
  look('visible');
  // The line held: it is asked anyway, for only the answer says that all is here.
  expect(FakeSocket.last.of('watch').at(-1)).toEqual({ type: 'watch', chatId: 'c', after: at(2) });
  says({ type: 'lists', whole: false, projects: [], chats: [chatLine('d', { title: 'New' })], goals: [], gone: [] });
  expect(result.current.isBehind).toBe(true);
  says(rows([words(3, 'c')], 3));
  expect(result.current).toMatchObject({ isMissed: true, isBehind: false });
  says(rows([words(4, 'd')], 4));
  expect(result.current.isMissed).toBe(false);
  spied.mockRestore();
});

test('a component draws again only when what it looks at has changed', () => {
  const draws: Record<string, number> = {};
  const Line = ({ id }: { id: string }) => {
    draws[id] = (draws[id] ?? 0) + 1;
    return <p>{useChat(id)?.title}</p>;
  };
  const All = () => {
    draws.all = (draws.all ?? 0) + 1;
    return <p>{useLists().chats.length}</p>;
  };
  const Rows = () => {
    draws.rows = (draws.rows ?? 0) + 1;
    return <p>{useChatRows('c').rows.length}</p>;
  };
  render(<><Line id="c" /><Line id="d" /><All /><Rows /></>);
  says(rows([words(1, 'a')], 1, true));
  expect(draws).toEqual({ c: 1, d: 1, all: 1, rows: 2 });
  says({ type: 'lists', whole: false, projects: [], chats: [chatLine('d', { title: 'New' })], goals: [], gone: [] });
  expect(draws).toEqual({ c: 1, d: 2, all: 2, rows: 2 });
  expect(screen.getByText('New')).toBeTruthy();
  // Everything again after a lost line, and nothing in it is new.
  says({ type: 'lists', whole: true, projects: [], chats: [chatLine('c'), chatLine('d', { title: 'New' })], goals: [], gone: [] });
  expect(draws).toEqual({ c: 1, d: 2, all: 2, rows: 2 });
});

test('lines that are gone go, also those a whole list does not name any more', () => {
  const { result } = renderHook(() => useLists());
  const ids = () => result.current.chats.map((chat) => chat.id);
  says({ type: 'lists', whole: false, projects: [], chats: [], goals: [], gone: ['d'] });
  expect(ids()).toEqual(['c']);
  says({ type: 'lists', whole: true, projects: [], chats: [chatLine('e')], goals: [], gone: [] });
  expect(ids()).toEqual(['e']);
});

test('older pages: before the first row, once at a time, and a failure can be tried again', async () => {
  const { result } = renderHook(() => useChatRows('c'));
  says(rows([words(50, 'fifty')], 60, true));
  page.mockRejectedValueOnce(new Error('no network'));
  inReact(() => result.current.loadOlder());
  expect(result.current.older).toBe('loading');
  inReact(() => result.current.loadOlder());
  await waitFor(() => expect(result.current.older).toBe('failed'));
  expect(page.mock.calls).toEqual([['c', 50, 60]]);

  page.mockResolvedValueOnce({ items: [words(40, 'forty'), words(49, 'old copy', { itemId: 'i50' })], epoch: 0, more: true });
  inReact(() => result.current.loadOlder());
  await waitFor(() => expect(textsOf(result.current.rows)).toEqual(['forty', 'fifty']));
  page.mockResolvedValueOnce({ items: [words(1, 'one')], epoch: 0, more: false });
  inReact(() => result.current.loadOlder());
  await waitFor(() => expect(result.current).toMatchObject({ isComplete: true, older: 'idle' }));
  expect(page.mock.calls.at(-1)).toEqual(['c', 40, 60]);
});

test('an older page that comes after a reset is thrown away', async () => {
  const { result } = renderHook(() => useChatRows('c'));
  says(rows([words(50, 'fifty')], 60, true));
  let give!: (page: Page) => void;
  page.mockReturnValueOnce(new Promise((resolve) => (give = resolve)));
  inReact(() => result.current.loadOlder());
  says(rows([words(50, 'fifty')], 400, true));
  await inReact(async () => give({ items: [words(40, 'forty')], epoch: 0, more: false }));
  expect(textsOf(result.current.rows)).toEqual(['fifty']);
  expect(result.current).toMatchObject({ older: 'idle', isComplete: false });
});

test('a row of the unread part shows no hole: only the turn or helper that is needed is fetched and shown', () => {
  const { result } = renderHook(() => useChatRows('c'));
  says(rows([words(90, 'answer', { turnId: 't' })], 90, true));
  expect(FakeSocket.last.of('row').map((frame) => frame.itemId)).toEqual(['t']);
  const turn = row(10, 'turn', { woken: false, endedAt: null, how: 'running', used: { input: 0, cacheRead: 0, cacheWritten: 0, output: 0 } }, { itemId: 't', turnId: 't' });
  says(rows([turn, words(12, 'far away', { turnId: 't' })], 91));
  expect(textsOf(result.current.rows)).toEqual(['turn', 'answer']);
});

test('a chat that is left keeps its rows; at most ten are kept', () => {
  const { result, rerender, unmount } = renderHook(({ id }) => useChatRows(id), { initialProps: { id: 'c' } });
  says(rows([words(1, 'one')], 7, true));
  const { length } = FakeSocket.last.of('unwatch');
  rerender({ id: 'd' });
  expect(FakeSocket.last.of('unwatch').slice(length)).toEqual([{ type: 'unwatch', chatId: 'c' }]);
  expect(FakeSocket.last.of('visible').at(-1)!.chatId).toBe('d');
  rerender({ id: 'c' });
  expect(textsOf(result.current.rows)).toEqual(['one']);
  expect(FakeSocket.last.of('watch').at(-1)).toEqual({ type: 'watch', chatId: 'c', after: at(7) });
  for (let n = 0; n < 10; n++) rerender({ id: `x${n}` });
  rerender({ id: 'c' });
  expect(result.current.isLoaded).toBe(false);
  unmount();
  expect(FakeSocket.last.of('visible').at(-1)!.chatId).toBe(null);
});

test('a chat in the panel of another one is read there, and the one the person is at stays the other', () => {
  renderHook(() => useChatRows('c'));
  renderHook(() => useChatRows('d'), { wrapper: ({ children }) => <Beside value>{children}</Beside> });
  expect(FakeSocket.last.of('watch').map(({ chatId }) => chatId)).toEqual(['c', 'd']);
  expect(FakeSocket.last.of('visible').at(-1)!.chatId).toBe('c');
});

test('what stands in a panel that is out of sight rests: it stays as it was left, and goes on from there', () => {
  let [isSeen, draws] = [true, 0];
  const { result, rerender } = renderHook(() => (draws++, useChatRows('c')), { wrapper: ({ children }) => <OnScreen value={isSeen}>{children}</OnScreen> });
  says(rows([words(1, 'one')], 7, true));
  isSeen = false;
  rerender();
  expect(FakeSocket.last.of('unwatch')).toEqual([{ type: 'unwatch', chatId: 'c' }]);
  // It may be read elsewhere meanwhile.
  const elsewhere = renderHook(() => useChatRows('c'));
  const before = draws;
  says(rows([words(2, 'two')], 8));
  expect([textsOf(result.current.rows), textsOf(elsewhere.result.current.rows), draws]).toEqual([['one'], ['one', 'two'], before]);
  isSeen = true;
  rerender();
  expect(textsOf(result.current.rows)).toEqual(['one', 'two']);
  elsewhere.unmount();
  expect(FakeSocket.last.of('unwatch'), 'it is watched again').toHaveLength(1);
});

test('news of a chat that nobody watches changes nothing', () => {
  const { result } = renderHook(() => useChatRows('c'));
  says(rows([words(1, 'one')], 1, true), rows([words(1, 'other')], 1, true, 'd'), { ...grow('i1', 3, '!', 2), chatId: 'd' });
  nextFrame();
  expect(textsOf(result.current.rows)).toEqual(['one']);
});

const message = (id: string, text = 'Hello') => ({ id, text, files: [] });
const did = (error?: { code: string; text: string }) => ({ type: 'did', id: FakeSocket.last.of('do').at(-1)!.id, error }) as const;

test('a sent message stands there at once and goes when its row comes', async () => {
  const { result } = renderHook(() => ({ waiting: useWaiting('c'), rows: useChatRows('c').rows }));
  says(rows([], 0, true));
  let sent!: Promise<void>;
  inReact(() => void (sent = act({ type: 'send', chatId: 'c', message: message('m1') })));
  expect(result.current.waiting).toMatchObject([{ state: 'on-its-way', action: { message: { id: 'm1' } } }]);
  says(did());
  await sent;
  expect(result.current.waiting).toMatchObject([{ state: 'accepted' }]);
  says(rows([row(1, 'words', { who: 'person', text: 'Hello', files: [], messageId: 'm1' })], 1));
  expect(result.current.waiting).toEqual([]);
  expect(result.current.rows).toHaveLength(1);
});

test('a sent message goes too when the queue has it, when the turn is over, and when the chat was read anew', () => {
  const { result } = renderHook(() => ({ waiting: useWaiting('c'), rows: useChatRows('c').rows }));
  const lists = (more: Partial<ChatLine>): ServerFrame => ({ type: 'lists', whole: false, projects: [], chats: [chatLine('c', more)], goals: [], gone: [] });
  const send = (id: string) => inReact(() => void act({ type: 'send', chatId: 'c', message: message(id) }));
  send('m1');
  says(lists({ queue: [message('m1')] }));
  expect(result.current.waiting).toEqual([]);
  send('m2');
  says(did(), lists({ state: 'working' }));
  expect(result.current.waiting).toHaveLength(1);
  says(lists({ state: 'resting' }));
  expect(result.current.waiting).toEqual([]);
  send('m3');
  says(rows([], 0, true));
  expect(result.current.waiting).toHaveLength(1);
  says(did(), rows([], 0, true));
  expect(result.current.waiting).toEqual([]);
});

test('a refused message stays with its reason, also after a reload, until it is dropped', async () => {
  const { result } = renderHook(() => useWaiting('c'));
  let sent!: Promise<void>;
  inReact(() => void (sent = act({ type: 'send', chatId: 'c', message: message('m1') })));
  says(did({ code: 'no-agent', text: 'It is not there.' }));
  await expect(sent).rejects.toThrow('It is not there.');
  expect(result.current).toMatchObject([{ state: 'refused', error: { code: 'no-agent' } }]);

  closeLive();
  openLive({ open: openFake, page });
  const again = renderHook(() => useWaiting('c'));
  expect(again.result.current).toMatchObject([{ state: 'refused' }]);
  inReact(() => dropWaiting('c', 'm1'));
  expect(again.result.current).toEqual([]);
  expect(localStorage).toHaveLength(0);
});

test('without a line a message waits, and what would be wrong later is refused at once', async () => {
  const { result } = renderHook(() => ({ line: useLineState(), waiting: useWaiting('c') }));
  inReact(() => FakeSocket.last.close());
  expect(result.current.line.is).toBe('away');
  await expect(act({ type: 'stop', chatId: 'c' })).rejects.toMatchObject({ code: 'away' });
  inReact(() => void act({ type: 'send', chatId: 'c', message: message('m1') }));
  expect(result.current.waiting).toHaveLength(1);
  inReact(() => window.dispatchEvent(new Event('focus')));
  inReact(() => FakeSocket.last.greets());
  expect(FakeSocket.last.of('do').map((frame) => frame.action.type)).toEqual(['send']);
});

test('signed out: nothing of the chats stays in the page, nor in the browser what the person has written', async () => {
  for (const name of ['draft.new:p', 'changing.c', 'remarks./p', 'commit./p', 'unanswered.of-another-window', 'aside.c', 'draft.aside:c', 'begun']) localStorage.setItem(`cindertrack.${name}`, '{}');
  sessionStorage.setItem('cindertrack.unsent.c/1', '1');
  inReact(() => void act({ type: 'send', chatId: 'c', message: message('m1') }).catch(() => {}));
  const { result } = renderHook(() => ({ line: useLineState(), lists: useLists(), rows: useChatRows('c').rows }));
  says(rows([words(1, 'secret')], 1, true), { type: 'bye', error: { code: 'signed-out', text: 'x' } });
  await waitFor(() => expect(result.current).toMatchObject({ line: { is: 'signed-out' }, lists: { chats: [] }, rows: [] }));
  expect([Object.keys(localStorage), sessionStorage.length]).toEqual([['cindertrack.begun'], 0]);
  vi.unstubAllGlobals();
});

test('somebody else signs in at this browser: the page is loaded anew before a line is opened, so nothing of the one before goes out', async () => {
  const reload = vi.spyOn(location, 'reload').mockImplementation(() => {});
  closeLive();
  FakeSocket.all = [];
  keepKey('of the first');
  openLive({ open: openFake, page });
  FakeSocket.last.greets([chatLine('c')]);
  inReact(() => void act({ type: 'send', chatId: 'c', message: message('m1') }).catch(() => {}));
  keepKey('of the second');
  inReact(() => FakeSocket.last.close());
  await waitFor(() => expect(reload).toHaveBeenCalled(), { timeout: 5_000 });
  expect(FakeSocket.all).toHaveLength(1);
  keepKey(null);
  reload.mockRestore();
});

const spot = { at: 5, id: 'c' };
const run = { run: 'r', rev: 3 };
const first = (chats: ChatLine[], next: Spot | null = spot): ServerFrame => ({ type: 'lists', whole: true, stand: run, next, projects: [], chats, goals: [], gone: [] });

test('a line that was not told is asked for once by whoever shows it, and stands as absent when the core has none', async () => {
  says(first([chatLine('c')]));
  const { result } = renderHook(() => ({ old: useChat('old'), again: useChat('old'), gone: useChat('gone'), isAbsent: [useIsAbsent('old'), useIsAbsent('gone')] }));
  await waitFor(() => expect(FakeSocket.last.of('lines')).toEqual([{ type: 'lines', chats: ['old', 'gone'], goals: [], surfaces: [] }]));
  says({ type: 'lists', whole: false, projects: [], chats: [chatLine('old', { parentChatId: 'lead' })], goals: [], gone: ['gone'] });
  expect([result.current.old?.id, result.current.gone, result.current.isAbsent]).toEqual(['old', undefined, [false, true]]);
  await waitFor(() => expect(FakeSocket.last.of('lines').slice(1).map(({ chats }) => chats)).toEqual([['lead']]));
});

test('older chats come when they are looked at, one part after the other, until these are all', () => {
  says(first([chatLine('c')]));
  const { result, rerender } = renderHook(({ on }) => useOlder({ of: 'chats', projectId: null }, on), { initialProps: { on: false } });
  expect([result.current.state, FakeSocket.last.of('older')]).toEqual(['more', []]);
  rerender({ on: true });
  expect([result.current.state, FakeSocket.last.of('older')]).toEqual(['loading', [{ type: 'older', of: 'chats', projectId: null, after: spot }]]);
  const next = { at: 4, id: 'b' };
  says({ type: 'lists', whole: false, projects: [], chats: [chatLine('b')], goals: [], gone: [], older: { of: 'chats', projectId: null, next } });
  expect(FakeSocket.last.of('older').at(-1)!.after).toEqual(next);
  says({ type: 'lists', whole: false, projects: [], chats: [], goals: [], gone: [], older: { of: 'chats', projectId: null, next: null } });
  expect([result.current.state, FakeSocket.last.of('older').length, here().store.partOf({ of: 'chats', projectId: 'p' }), here().store.partOf({ of: 'away', projectId: null })]).toEqual(['all', 2, 'all', 'more']);
});

test('after a break the page says how far it was told, keeps what it has, and asks again for what was on its way', async () => {
  says(first([chatLine('c')]));
  const { result } = renderHook(() => ({ lists: useLists(), old: useChat('old'), older: useOlder({ of: 'away', projectId: null }, true) }));
  await waitFor(() => expect(FakeSocket.last.of('lines')).toHaveLength(1));
  inReact(() => FakeSocket.last.close());
  inReact(() => void window.dispatchEvent(new Event('focus')));
  inReact(() => FakeSocket.last.opens());
  expect(FakeSocket.last.of('hello')[0]!.known).toEqual(run);
  says({ type: 'lists', whole: false, stand: { run: 'r', rev: 9 }, projects: [], chats: [chatLine('d')], goals: [], gone: [] });
  expect(result.current.lists.chats.map(({ id }) => id)).toEqual(['c', 'd']);
  expect([FakeSocket.last.of('lines').length, FakeSocket.last.of('older').length]).toEqual([1, 1]);
  expect(here().store.known()).toEqual({ run: 'r', rev: 9 });
});

test('an open question older than the last rows is seen, and older rows are asked for from the rows on', async () => {
  const { result } = renderHook(() => useChatRows('c'));
  const ask = row(3, 'ask', { askId: 'q', ask: { kind: 'plan', text: 'So?' }, answer: null, state: 'open', by: null });
  says(rows([words(50, 'fifty'), words(51, 'last'), ask], 51, true));
  expect(textsOf(result.current.rows)).toEqual(['ask', 'fifty', 'last']);
  page.mockResolvedValue({ items: [words(1, 'one'), ask, words(4, 'four')], epoch: 0, more: false });
  await inReact(() => here().store.loadOlder('c'));
  expect(page.mock.calls[0]!.slice(0, 2)).toEqual(['c', 50]);
  expect(textsOf(result.current.rows)).toEqual(['one', 'ask', 'four', 'fifty', 'last']);
});
