import { act as acts, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { BackgroundItem } from '../../../protocol/events.ts';
import type { ChatLine } from '../../../protocol/wire.ts';
import type { Item } from '../../../protocol/items.ts';
import { placeNow } from '../../frame/place.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake } from '../../live/tests/help.ts';
import { settings, values } from '../../settings/tests/help.ts';
import { setLanguage, t } from '../../words/words.ts';
import { Background } from '../background.tsx';
import { ChatPlaceContext } from '../chat-place.tsx';
import { writer } from './rows.ts';

let chatId = '';
let asked: string[] = [];
beforeEach(async () => {
  await setLanguage('en');
  // What is open is kept by chat, so each test has its own.
  chatId = crypto.randomUUID();
  FakeSocket.all = [];
  openLive({ open: openFake, page: async () => ({ items: [], epoch: 0, more: false }) });
  asked = [];
  vi.stubGlobal('fetch', async (address: string) => {
    asked.push(address);
    return Response.json({ agents: [], first: null });
  });
});
afterEach(() => {
  closeLive();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const some = (count: number, its: Partial<BackgroundItem> = {}) =>
  Array.from({ length: count }, (_, at): BackgroundItem => ({ id: `b${at}`, kind: 'helper', title: `Part ${at}`, since: Date.now() - (at + 1) * 60_000, canStop: true, itemId: `i${at}`, ...its }));
const lists = (background: BackgroundItem[], helpers: ChatLine[] = []) => acts(() => FakeSocket.last.greets([chatLine(chatId, { adapter: 'claude', background }), ...helpers]));
const shows = (background: BackgroundItem[], helpers: ChatLine[] = [], rows: Item[] = []) => {
  lists(background, helpers);
  const place = { chatId, projectId: 'p', folder: '/p', named: new Map(), agent: 'Claude', adapter: 'claude', fileAt: () => undefined, changesAt: () => undefined, openPicture() {} };
  return render(<ChatPlaceContext value={place}><Background chatId={chatId} rows={rows} /></ChatPlaceContext>);
};
const helper = (id: string, its: Partial<NonNullable<ChatLine['helper']>> = {}, more: Partial<ChatLine> = {}): ChatLine =>
  chatLine(id, { title: id, parentChatId: chatId, state: 'working', since: Date.now() - 60_000, helper: { state: 'running', place: null, beganAt: 1, asks: null, endedAt: null, how: null, name: id, goalId: null, role: null, ...its }, ...more });
const head = () => document.querySelector<HTMLElement>('.background > header > .unfold')!;
const stopped = () => FakeSocket.last.of('do').map(({ action }) => action);

test('up to three stand there as they are', () => {
  shows(some(3));
  expect(screen.getAllByRole('listitem')).toHaveLength(3);
  expect(head()).toBeNull();
  expect(screen.queryByRole('button', { name: /Stop all/ })).toBeNull();
});

test('from four on they are one line with the longest time, until one opens it', async () => {
  const user = userEvent.setup();
  const { unmount } = shows(some(4));
  expect(screen.queryByRole('listitem')).toBeNull();
  expect(head().textContent).toBe(`${t('list.helpers', { count: 4 })}4 min`);
  expect(head().getAttribute('aria-expanded')).toBe('false');
  await user.click(head());
  expect(screen.getAllByRole('listitem')).toHaveLength(4);
  // The foot of a talk is not drawn while one reads further up.
  unmount();
  shows(some(4));
  expect(head().getAttribute('aria-expanded')).toBe('true');
});

test('a helper says what it is at and leads to its page, a command leads nowhere', () => {
  shows([
    { id: 'h', kind: 'helper', title: 'Read the docs', since: 1, canStop: false, itemId: 'i', doing: { kind: 'read', text: '/p/guide.md' } },
    { id: 'c', kind: 'command', title: 'npm run dev', since: 1, canStop: true, itemId: 'j' },
  ]);
  const [helper, command] = screen.getAllByRole('listitem');
  expect(within(helper!).getByRole('link', { name: /^Read the docs/ }).getAttribute('href')).toBe(`/chat/${chatId}/agent?path=act%3Ai`);
  expect(helper!.textContent).toContain('guide.md');
  expect(within(helper!).queryByRole('button')).toBeNull();
  expect(within(command!).queryByRole('link')).toBeNull();
  expect(within(command!).getByRole('button', { name: 'Stop' })).toBeTruthy();
});

test('a command says what it runs, and opens to its whole line and what it prints, which grows', async () => {
  let printed: object = { command: 'npm test > x.log', text: '' };
  vi.stubGlobal('fetch', async (address: string) => (asked.push(address), Response.json(printed)));
  const user = userEvent.setup();
  shows([{ id: 'c 1', kind: 'command', title: 'Run the tests', command: 'npm test > x.log', since: 1, canStop: true, itemId: 'j' }, { id: 'd', kind: 'command', title: 'npm run dev', since: 1, canStop: false }]);
  const [words, line] = screen.getAllByRole('listitem');
  expect([...words!.querySelectorAll('code')].map((code) => code.textContent)).toEqual(['npm test > x.log']);
  expect([...line!.querySelectorAll('code')].map((code) => code.textContent)).toEqual(['npm run dev']);
  const looks = () => asked.filter((address) => address.includes('/background/'));
  expect(looks()).toEqual([]);
  await user.click(within(words!).getByRole('button', { name: /^Run the tests/ }));
  await screen.findByText('Nothing printed yet');
  expect(looks()).toEqual([`/api/chats/${chatId}/background/c%201`]);
  printed = { ...printed, text: 'ok 1\n', cut: 12, file: '/p/x.log', untold: true };
  await waitFor(() => expect(screen.getByRole('region', { name: 'Output' }).textContent).toBe('…\nok 1'), { timeout: 5_000 });
  expect(words!.textContent).toContain('From /p/x.log');
  expect(words!.textContent).toContain('Claude tells the rest once it has ended');
  await user.click(within(words!).getByRole('button', { name: /^Run the tests/ }));
  expect(within(words!).queryByRole('region')).toBeNull();
});

test('a command that runs tests says how much of them is over, once its log tells that', async () => {
  let printed: object = { command: 'npm test', text: '' };
  vi.stubGlobal('fetch', async (address: string) => (asked.push(address), Response.json(printed)));
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    shows([
      { id: 'c', kind: 'command', title: 'Run the tests', command: 'npm test', since: 1, canStop: true, runsTests: true },
      { id: 'd', kind: 'command', title: 'npm run dev', since: 1, canStop: true },
    ]);
    const [tests, other] = screen.getAllByRole('listitem');
    await waitFor(() => expect(asked.filter((address) => address.includes('/background/'))).toEqual([`/api/chats/${chatId}/background/c?brief=1`]));
    expect(tests!.querySelector('progress'), 'nothing is guessed').toBeNull();
    printed = { ...printed, testsOver: 0.68 };
    await acts(() => vi.advanceTimersByTimeAsync(6_000));
    expect(within(tests!).getByRole('button', { name: /68% of tests done/ })).toBeTruthy();
    expect(tests!.querySelector('progress')!.value).toBe(0.68);
    expect(other!.querySelector('progress')).toBeNull();
    // What nobody looks at costs the computer nothing, and is new again for whoever comes back.
    const seen = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    asked = [];
    await acts(() => vi.advanceTimersByTimeAsync(30_000));
    expect(asked).toEqual([]);
    seen.mockReturnValue('visible');
    await acts(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(asked).toEqual([`/api/chats/${chatId}/background/c?brief=1`]);
  } finally {
    vi.useRealTimers();
  }
});

test('a helper says what it runs on, opens to what it was asked, and stays open for whoever comes back', async () => {
  const user = userEvent.setup();
  const it = writer();
  it.turn({ how: 'running' });
  const { itemId } = it.does({ kind: 'helper', title: 'Read the docs', wish: 'Read all of docs/' }, 'running');
  const items: BackgroundItem[] = [{ id: 'h', kind: 'helper', title: 'Read the docs', since: 1, canStop: true, itemId, model: 'Sonnet 5.6', effort: 'high' }];
  const { unmount } = shows(items, [], it.rows);
  const details = () => screen.getByRole('button', { name: 'Details of Read the docs' });
  expect(screen.getByRole('listitem').textContent).toContain('Sonnet 5.6, High');
  expect(screen.queryByText('Read all of docs/')).toBeNull();
  await user.click(details());
  expect(screen.getByText('Read all of docs/')).toBeTruthy();
  unmount();
  shows(items, [], it.rows);
  expect(details().getAttribute('aria-expanded')).toBe('true');
});

test('a helper that waits for a permission says so, and the head of many counts it, also while it is closed', async () => {
  const user = userEvent.setup();
  const it = writer();
  it.turn({ how: 'running' });
  const { itemId } = it.does({ kind: 'helper', title: 'Read the docs' }, 'running');
  const act = { kind: 'run' as const, command: 'npm run docs' };
  it.does(act, 'running', undefined, { parent: itemId });
  it.put('ask', { askId: 'a', ask: { kind: 'permission', act, fields: [], choices: [] }, answer: null, state: 'open', by: null }, { parent: itemId });
  shows([{ ...some(1)[0]!, itemId }, ...some(4).slice(1)], [helper('elk', { asks: 'person' }, { state: 'asking' })], it.rows);
  expect(head().textContent).toContain(t('list.goalsAsk', { count: 2 }));
  await user.click(head());
  const [first, second] = screen.getAllByRole('listitem');
  expect(first!.textContent).toContain('waits for your permission');
  expect(first!.querySelector('time'), 'nobody works meanwhile').toBeNull();
  expect(second!.textContent).not.toContain('waits');
});

test('all are stopped after one question, but for what cannot be', async () => {
  const user = userEvent.setup();
  const items = [...some(4), { id: 'cron', kind: 'other' as const, title: 'Every hour', since: 1, canStop: false }];
  shows(items);
  // What is neither a helper nor a command has no name of its own there.
  expect(head().textContent).toContain('5 things in the background');
  await user.click(head());
  await user.click(screen.getByRole('button', { name: 'Stop all…' }));
  expect(screen.getByRole('status').textContent).toBe('Stop all 4?');
  // The way back has the focus.
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
  // The second half of a double press.
  await user.click(screen.getByRole('button', { name: 'Stop all' }));
  expect(stopped()).toEqual([]);
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.getByRole('status').textContent).toBe('');
  await user.click(screen.getByRole('button', { name: 'Stop all…' }));
  const later = Date.now() + 1000;
  vi.spyOn(Date, 'now').mockReturnValue(later);
  await user.click(screen.getByRole('button', { name: 'Stop all' }));
  expect(stopped()).toEqual(['b0', 'b1', 'b2', 'b3'].map((backgroundId) => ({ type: 'stop-background', chatId, backgroundId })));
});

test('when they end while one is asked, the focus stays here and the question does not come back', async () => {
  const user = userEvent.setup();
  shows(some(5));
  await user.click(head());
  await user.click(screen.getByRole('button', { name: 'Stop all…' }));
  lists(some(3));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('region')));
  lists(some(5));
  expect(screen.getByRole('status').textContent).toBe('');
});

test('helpers with a chat of their own are counted too, each with the mark of its agent and what it is at', async () => {
  const user = userEvent.setup();
  shows([...some(1), { id: 'c', kind: 'command', title: 'npm run dev', since: 1, canStop: true }], [
    helper('fox', { beganAt: 2 }, { adapter: 'codex', doing: { kind: 'run', text: 'npm test' } }),
    helper('owl', { state: 'waiting', place: 1, beganAt: null }, { adapter: 'antigravity', state: 'resting', since: null }),
    helper('elk', { beganAt: 1, asks: 'person' }, { adapter: 'codex', state: 'asking' }),
    helper('old', { state: 'ended', how: 'done', endedAt: 5 }),
  ]);
  expect(head().textContent).toContain(`${t('list.helpers', { count: 4 })}, 1 command`);
  // One mark for each agent and one for commands, however many there are of them.
  expect(document.querySelectorAll('.kinds > .sign')).toHaveLength(4);
  await user.click(head());
  const lines = screen.getAllByRole('listitem');
  // Helpers first, whoever made them; then what is none.
  expect(lines.map((line) => line.querySelector('.name')!.textContent)).toEqual(['Part 0', 'elk', 'fox', 'owl', 'npm run dev']);
  expect(within(lines[0]!).getByRole('img', { name: 'Claude' })).toBeTruthy();
  expect(within(lines[1]!).getByText('asks you')).toBeTruthy();
  expect(within(lines[2]!).getByRole('img', { name: 'Codex' })).toBeTruthy();
  expect(within(lines[2]!).getByText('npm test')).toBeTruthy();
  expect(within(lines[2]!).getByRole('link', { name: /^fox/ }).getAttribute('href')).toBe(`/chat/${chatId}/agent?path=fox`);
  expect(within(lines[3]!).getByText(/in line/)).toBeTruthy();
  expect(lines[3]!.querySelector('time')).toBeNull();
  await user.click(within(lines[2]!).getByRole('button', { name: 'Stop' }));
  expect(stopped()).toMatchObject([{ type: 'stop', chatId: 'fox' }]);
});

test('one question stops helpers and all else', async () => {
  const user = userEvent.setup();
  shows(some(2), [helper('fox'), helper('owl')]);
  await user.click(head());
  await user.click(screen.getByRole('button', { name: 'Stop all…' }));
  expect(screen.getByRole('status').textContent).toBe('Stop all 4?');
  const later = Date.now() + 1000;
  vi.spyOn(Date, 'now').mockReturnValue(later);
  await user.click(screen.getByRole('button', { name: 'Stop all' }));
  expect(stopped()).toEqual(['b0', 'b1'].map((backgroundId) => ({ type: 'stop-background', chatId, backgroundId })));
  expect(asked).toContain(`/api/chats/${chatId}/helpers/stop`);
});

test('a helper of a helper stands under it, counts, and goes with the one that is stopped', async () => {
  const user = userEvent.setup();
  const [one, two] = some(2) as [BackgroundItem, BackgroundItem];
  const under = (id: string, within: string): BackgroundItem => ({ ...one, id, title: id, itemId: `i-${id}`, within, canStop: false });
  shows([one, two, under('deep', 'i0'), under('deeper', 'i-deep')]);
  expect(head().textContent).toContain(t('list.helpers', { count: 4 }));
  await user.click(head());
  expect(screen.getAllByRole('listitem').map((line) => [line.querySelector('.name')!.textContent, line.dataset.depth])).toEqual([['Part 0', undefined], ['deep', '1'], ['deeper', '2'], ['Part 1', undefined]]);
  expect(screen.getAllByRole('button', { name: 'Stop' })).toHaveLength(2);
  await user.click(screen.getByRole('button', { name: 'Stop all…' }));
  expect(screen.getByRole('status').textContent).toBe('Stop all 4?');
});

test('what goes on under a helper that cannot be stopped is not counted for stopping', async () => {
  const user = userEvent.setup();
  const [one, two, three] = some(3) as [BackgroundItem, BackgroundItem, BackgroundItem];
  shows([{ ...one, canStop: false }, { ...one, id: 'deep', itemId: 'i-deep', within: 'i0', canStop: false }, two, three]);
  await user.click(head());
  await user.click(screen.getByRole('button', { name: 'Stop all…' }));
  expect(screen.getByRole('status').textContent).toBe('Stop all 2?');
});

test('beside the subagents stands who works for whom, and a press on it leads to Flow; without one of them there is none', async () => {
  vi.stubGlobal('fetch', async () => Response.json(settings({ values: { ...values, agentsDrawn: 'coal' } })));
  const { container, unmount } = shows(some(1, { kind: 'command' }), [helper('one'), helper('two')]);
  await userEvent.click(await screen.findByRole('button', { name: t('drawn.open') }));
  expect(placeNow()).toMatchObject({ view: 'flow', chatId });
  expect([...container.querySelectorAll('[data-figure]')].map((line) => (line as HTMLElement).dataset.figure)).toEqual(['one', 'two']);
  unmount();
  shows(some(2, { kind: 'command' }));
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  expect(screen.queryByRole('button', { name: t('drawn.open') })).toBeNull();
});
