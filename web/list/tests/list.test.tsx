import { act as inReact, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { Ask } from '../../../protocol/events.ts';
import type { GoalLine } from '../../../protocol/goals.ts';
import type { ChatLine, HelperLine, ServerFrame } from '../../../protocol/wire.ts';
import { ownBeside } from '../../crew/where.ts';
import { fetchTalk } from '../../frame/pieces.tsx';
import { go, placeNow, takeLinks } from '../../frame/place.ts';
import { looseProject } from '../../../protocol/ids.ts';
import { agents } from '../../chat/tests/scenes.ts';
import { closeLive, here, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake, row } from '../../live/tests/help.ts';
import { AllGoals } from '../all-goals.tsx';
import { ChatList } from '../chat-list.tsx';
import { ChatMenu } from '../chat-menu.tsx';
import { Finder } from '../finder.tsx';
import { forgetAll } from '../remembered.ts';
import { deleteForGood } from '../own.ts';
import { dropAll, lastNote, tell } from '../way-back.ts';

/** Counts how often each line is drawn: each draws the logo of its agent once, and here every chat has an agent of its own. */
const drawn: Record<string, number> = {};
vi.mock('../../parts/logo.tsx', () => ({ Logo: ({ of }: { of: string }) => (drawn[of] = (drawn[of] ?? 0) + 1, <i data-logo={of} />) }));

const minute = 60_000;
const projects = [{ id: 'p', name: 'cindertrack', path: '/p', missing: false }];
const goal = (id: string, leadChatId: string, state: GoalLine['state']): GoalLine => ({
  id, projectId: 'p', leadChatId, title: `Goal ${id}`, state, round: 1, question: null, known: [], adapter: 'scripted', model: null, doing: null, used: null, changedAt: Date.now() - 6 * minute, startedAt: 1,
});
const says = (...all: ServerFrame[]) => inReact(() => all.forEach((frame) => FakeSocket.last.says(frame)));
const changed = (...chats: ChatLine[]) => says({ type: 'lists', whole: false, projects: [], chats, goals: [], gone: [] });
/** What was asked of the core, and its answer. */
const asked = () => FakeSocket.last.of('do').map(({ action }) => action);
const answers = (error?: { code: string; text: string }) => says(...FakeSocket.last.of('do').map(({ id }) => ({ type: 'did' as const, id, ...(error && { error }) })));
/** From now on it is so long after a question came that one has seen it. */
function later(): () => void {
  const now = performance.now.bind(performance);
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now() + 1000);
  return () => clock.mockRestore();
}

let answer: (address: string) => unknown;
let ends: () => void;
/** The page of the tests lays nothing out. */
const sizes = { offsetHeight: 900, offsetWidth: 272, clientHeight: 900, clientWidth: 272 };
beforeAll(async () => {
  await fetchTalk();
  for (const [name, value] of Object.entries(sizes)) vi.spyOn(HTMLElement.prototype, name as 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) { return this.dataset.index ? 46 : value; });
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
});
afterAll(() => {
  vi.restoreAllMocks();
});
beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  forgetAll();
  dropAll();
  history.replaceState(null, '', '/');
  for (const name of Object.keys(drawn)) delete drawn[name];
  answer = (address) => (address.startsWith('/api/plan') ? { agents: [] } : address.startsWith('/api/find') ? { chats: [], goals: [], words: [] } : { items: [], epoch: 0, more: false });
  vi.stubGlobal('fetch', async (address: string) => Response.json(answer(String(address))));
  FakeSocket.all = [];
  openLive({ open: openFake });
  ends = takeLinks();
});
afterEach(() => {
  ends();
  closeLive();
  vi.unstubAllGlobals();
});

function show(chats: ChatLine[], goals: GoalLine[] = []) {
  render(<><ChatList /><Finder /></>);
  inReact(() => FakeSocket.last.opens());
  says({ type: 'lists', whole: true, projects, chats, goals, gone: [] });
}
const lines = () => screen.queryAllByRole('link');
const lineOf = (name: string) => screen.getByRole('link', { name: new RegExp(name) });
async function menuOf(name: string) {
  await userEvent.click(within(lineOf(name).parentElement!).getByRole('button', { name: `Actions for ${name}` }));
  return (item: string) => userEvent.click(screen.getByRole('menuitem', { name: new RegExp(`^${item}`) }));
}

/** With the mouse it is held (`parts/tests/hold-button.test.tsx`). */
async function pressByKeys(button: HTMLElement) {
  button.focus();
  await userEvent.keyboard('{Enter}');
}
async function openArchive() {
  await userEvent.click(screen.getByRole('button', { name: /By activity/ }));
  await userEvent.click(screen.getByRole('menuitem', { name: /^Archived chats/ }));
}

test('groups by heat; a chat with goals says what they need, beside its project', async () => {
  show(
    [chatLine('old', { title: 'Old' }), chatLine('app', { title: 'A smoother app', changedAt: 5 }), chatLine('run', { title: 'Run the tests', state: 'working', since: Date.now() - 3 * minute, doing: { kind: 'run', text: 'npm test' } })],
    [goal('a', 'app', 'needs-you'), goal('b', 'app', 'ready')],
  );
  expect(screen.getAllByRole('heading').map((one) => one.textContent)).toEqual(['Awaiting decision1', 'Running1', 'Recent1']);
  expect(lines().map((one) => one.textContent!.replaceAll('\u00a0', ' '))).toEqual(['A smoother appcindertrack1 for you, 1 to review6 min', 'Run the testscindertrackruns npm test3 min', expect.stringMatching(/^Oldcindertrack/)]);
});

test('a finger that rests on a line which goes away meanwhile leaves nothing behind', () => {
  show([chatLine('one', { title: 'One' })]);
  vi.useFakeTimers();
  const heard = vi.spyOn(window, 'addEventListener');
  try {
    fireEvent.pointerDown(lineOf('One'), { pointerType: 'touch' });
    says({ type: 'lists', whole: true, projects, chats: [], goals: [], gone: [] });
    inReact(() => void vi.advanceTimersByTime(600));
    expect(heard.mock.calls.filter(([name]) => name === 'pointerup')).toEqual([]);
  } finally {
    heard.mockRestore();
    vi.useRealTimers();
  }
});

test('the light runs only under a chat at work; one that is warm shows what is left; a cold one has no cord', () => {
  const now = Date.now();
  show([chatLine('work', { title: 'Work', state: 'working', since: now }), chatLine('warm', { title: 'Warm', changedAt: now - 30 * minute, warmUntil: now + 30 * minute }), chatLine('cold', { title: 'Cold' })]);
  const cord = (name: string) => lineOf(name).parentElement!.querySelector<HTMLElement>('.fuse');
  expect(cord('Work')!.dataset.working).toBeDefined();
  expect(cord('Warm')!.dataset.working).toBeUndefined();
  expect(cord('Warm')!.style.getPropertyValue('--left')).toBe('0.5');
  expect(cord('Cold')).toBeNull();
});

test('one chat that changes draws one line again', () => {
  const chats = Array.from({ length: 8 }, (_, n) => chatLine(`c${n}`, { adapter: `agent${n}`, changedAt: 100 - n }));
  show(chats);
  const before = { ...drawn };
  expect(Object.keys(before)).toHaveLength(8);
  changed({ ...chats[3]!, title: 'Another name' });
  expect(lineOf('Another name')).toBeTruthy();
  expect(Object.entries(drawn).filter(([name, count]) => count !== before[name]).map(([name]) => name)).toEqual(['agent3']);
});

test('a line leads to its chat; the open one says so, and by project it is not named again', async () => {
  show([chatLine('a', { title: 'One' }), chatLine('b', { title: 'Two' })]);
  await userEvent.click(lineOf('Two'));
  expect(placeNow()).toEqual({ view: 'chat', chatId: 'b' });
  expect(lineOf('Two').getAttribute('aria-current')).toBe('page');
  await userEvent.click(screen.getByRole('button', { name: /By activity/ }));
  await userEvent.click(screen.getByRole('menuitemradio', { name: 'By project' }));
  await userEvent.click(screen.getByRole('button', { name: /^cindertrack\s*2$/, expanded: false }));
  expect(lineOf('Two').textContent).not.toContain('cindertrack');
  // Remembered on this device.
  expect(localStorage.getItem('cindertrack.list.by')).toBe('"project"');
});

test('helpers stand behind one line until it is opened, and stay open', async () => {
  show([chatLine('a', { title: 'Parent' }), chatLine('h', { title: 'Child', parentChatId: 'a', unread: true, adapter: 'pi' })]);
  expect(lines()).toHaveLength(1);
  await userEvent.click(screen.getByRole('button', { name: /1 subagent/ }));
  expect(lineOf('Child')).toBeTruthy();
  expect(lineOf('Child').querySelector('[data-logo="pi"]')).toBeTruthy();
  expect(JSON.parse(localStorage.getItem('cindertrack.list.opened')!)).toEqual({ 'rest:a': true });
});

test('the helpers of a chat stand open while it works and fold when it is through; folded by hand, they stay so', async () => {
  const parent = chatLine('a', { title: 'Parent', state: 'working', since: 1 });
  show([parent, chatLine('h', { title: 'Child', parentChatId: 'a' })]);
  expect(lines()).toHaveLength(2);
  changed({ ...parent, state: 'resting', since: null });
  expect(lines()).toHaveLength(1);
  changed(parent);
  expect(lines()).toHaveLength(2);
  await userEvent.click(screen.getByRole('button', { name: /1 subagent/ }));
  expect(lines()).toHaveLength(1);
  await userEvent.unhover(screen.getByRole('list'));
  changed(parent);
  expect(lines()).toHaveLength(1);
});

test('put away at once, with its resting helper, and taken back', async () => {
  const chats = [chatLine('a', { title: 'Parent' }), chatLine('h', { title: 'Child', parentChatId: 'a' }), chatLine('w', { title: 'Busy', parentChatId: 'a', state: 'working', since: 1 })];
  show(chats);
  await (await menuOf('Parent'))('Archive');
  answers();
  await waitFor(() => expect(asked()).toHaveLength(2));
  answers();
  expect(asked()).toEqual([{ type: 'archive', chatId: 'a', archived: true }, { type: 'archive', chatId: 'h', archived: true }]);
  await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  expect(asked().slice(2)).toEqual([{ type: 'archive', chatId: 'a', archived: false }, { type: 'archive', chatId: 'h', archived: false }]);
});

test('what the core refuses is said in the person’s language, and nothing is offered back', async () => {
  show([chatLine('a', { title: 'Busy', state: 'working', since: 1 })]);
  await (await menuOf('Busy'))('Archive');
  answers({ code: 'busy', text: 'The agent is at work.' });
  expect(await screen.findByText(/^The agent is still at work/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
});

test('a new name: Enter saves it, the same one or none asks for nothing', async () => {
  show([chatLine('a', { title: 'Old name' })]);
  await userEvent.dblClick(lineOf('Old name'));
  const field = screen.getByRole('textbox', { name: 'Name of the chat' });
  await userEvent.clear(field);
  await userEvent.type(field, '  New   name {Enter}');
  expect(asked()).toEqual([{ type: 'name', chatId: 'a', title: 'New name' }]);
  await userEvent.dblClick(lineOf('Old name'));
  await userEvent.type(screen.getByRole('textbox', { name: 'Name of the chat' }), '{Enter}');
  expect(asked()).toHaveLength(1);
});

test('an agent gives another name, which can be taken back; one that cannot says where to choose another', async () => {
  let gives: () => Response = () => Response.json({ title: 'The home page rests' });
  vi.stubGlobal('fetch', async (_: string, { method = 'GET' }: RequestInit = {}) => (method === 'POST' ? gives() : Response.json({ agents: [] })));
  show([chatLine('a', { title: 'Old' })]);
  await (await menuOf('Old'))('More');
  await userEvent.click(screen.getByRole('menuitem', { name: 'Let the agent name it' }));
  expect(await screen.findByText('Named “The home page rests”')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(asked()).toEqual([{ type: 'name', chatId: 'a', title: 'Old' }]);
  gives = () => Response.json({ error: { code: 'cannot', text: 'no' } }, { status: 409 });
  await (await menuOf('Old'))('More');
  await userEvent.click(screen.getByRole('menuitem', { name: 'Let the agent name it' }));
  expect(await screen.findByText(/Choose another one in the settings/)).toBeTruthy();
});

test('a name is asked for only where an agent can give one', async () => {
  const agent = (id: string, canName: boolean) => ({ ...agents[0]!, id, canName });
  answer = (address) => (address.startsWith('/api/agents') ? { agents: [agent('claude', true), agent('opencode', false)], first: 'claude', presets: [] } : { items: [], epoch: 0, agents: [] });
  show([chatLine('a', { title: 'Old', adapter: 'opencode' }), chatLine('b', { title: 'Fresh', adapter: 'claude' })]);
  await (await menuOf('Old'))('More');
  expect(screen.queryByRole('menuitem', { name: 'Let the agent name it' })).toBeNull();
  await userEvent.keyboard('{Escape}{Escape}');
  await (await menuOf('Fresh'))('More');
  expect(screen.getByRole('menuitem', { name: 'Let the agent name it' })).toBeTruthy();
});

test('what can be taken back of a chat goes with the chat', async () => {
  show([chatLine('a', { title: 'Old', archivedAt: 1 })]);
  inReact(() => {
    tell(() => '“Other” pinned', async () => {}, undefined, ['b']);
    tell(() => '“Old” archived', async () => {}, 'archive', ['a']);
  });
  const gone = deleteForGood('a');
  answers();
  await inReact(async () => void (await gone));
  expect(lastNote()!.text).toBe('“Other” pinned');
});

test('what is archived can be deleted, after a question that says what goes along', async () => {
  show([chatLine('a', { title: 'Old', archivedAt: 5 }), chatLine('h', { title: 'Child', parentChatId: 'a', archivedAt: 5 })], [goal('g', 'a', 'done')]);
  await openArchive();
  await (await menuOf('Old'))('Delete for good');
  const question = screen.getByRole('dialog', { name: 'Delete “Old” for good?' });
  expect(question.textContent).toContain('Lost with it: 1 subagent, 1 ended goal');
  expect(asked()).toEqual([]);
  await pressByKeys(within(question).getByRole('button', { name: 'Delete for good' }));
  expect(asked()).toEqual([{ type: 'delete', chatId: 'a' }]);
});

test('one that was not put away is deleted from the end of its menu, after the same question; refused, it stands where it stood', async () => {
  show([chatLine('a', { title: 'Old' })]);
  const choose = await menuOf('Old');
  const items = screen.getAllByRole('menuitem');
  expect([items.at(-1)!.textContent, items.at(-1)!.dataset.danger]).toEqual(['Delete for good…', 'true']);
  await choose('Delete for good');
  expect(asked()).toEqual([]);
  await pressByKeys(within(screen.getByRole('dialog', { name: 'Delete “Old” for good?' })).getByRole('button', { name: 'Delete for good' }));
  expect(asked()).toEqual([{ type: 'archive', chatId: 'a', archived: true }]);
  const did = (error?: { code: string; text: string }) => inReact(async () => void FakeSocket.last.says({ type: 'did', id: FakeSocket.last.of('do').at(-1)!.id, ...(error && { error }) }));
  await did();
  expect(asked().at(-1)).toEqual({ type: 'delete', chatId: 'a' });
  await did({ code: 'has-work', text: 'Its folder holds work that is nowhere else.' });
  await waitFor(() => expect(asked().at(-1)).toEqual({ type: 'archive', chatId: 'a', archived: false }));
  await did();

  // Nobody is left standing in one that is gone.
  await userEvent.click(lineOf('Old'));
  expect(placeNow()).toEqual({ view: 'chat', chatId: 'a' });
  await (await menuOf('Old'))('Delete for good');
  await pressByKeys(within(screen.getByRole('dialog', { name: 'Delete “Old” for good?' })).getByRole('button', { name: 'Delete for good' }));
  await did();
  await did();
  await waitFor(() => expect(placeNow()).toEqual({ view: 'list' }));
});

test('a permission is answered in the list, for this once', async () => {
  const ask: Ask = { kind: 'permission', act: { kind: 'run', command: 'git push', folder: '/p' }, fields: [{ name: 'command', value: 'git push' }, { name: 'timeout', value: '60' }], choices: [{ id: 'y', allows: true, lasts: 'once' }, { id: 'z', allows: true, lasts: 'always' }, { id: 'n', allows: false, lasts: 'once' }] };
  answer = (address) => (address.includes('/chats/a/') ? { items: [row(1, 'ask', { askId: 'q', ask, answer: null, state: 'open', by: null })], epoch: 0, more: false } : { agents: [] });
  show([chatLine('a', { title: 'Push the code', state: 'asking', since: 1 })]);
  const yes = await screen.findByRole('button', { name: 'Run it once' });
  // It opened under a finger that meant the line below.
  await userEvent.click(yes);
  expect(asked()).toEqual([]);
  expect(screen.getAllByRole('term').map(({ textContent }) => textContent)).toEqual(['Folder', 'Runs at most']);
  const back = later();
  await userEvent.click(yes);
  expect(asked()).toEqual([{ type: 'answer', chatId: 'a', askId: 'q', answer: { kind: 'choice', choiceId: 'y' } }]);
  back();
  answers();
  expect(await screen.findByText('Allowed: git push')).toBeTruthy();
});

test('a change is allowed in the list only with every line of it in sight', async () => {
  const ask: Ask = { kind: 'permission', act: { kind: 'change', files: [{ path: '/p/src/pay.ts', how: 'edit', diff: '-const fee = 2;\n+const fee = 200;' }] }, fields: [{ name: 'file_path', value: '/p/src/pay.ts' }], choices: [{ id: 'y', allows: true, lasts: 'once' }, { id: 'n', allows: false, lasts: 'once' }] };
  answer = (address) => (address.includes('/chats/fee/') ? { items: [row(1, 'ask', { askId: 'q', ask, answer: null, state: 'open', by: null })], epoch: 0, more: false } : { agents: [] });
  show([chatLine('fee', { title: 'Fee', state: 'asking', since: 1 })]);
  await screen.findByRole('button', { name: 'Allow once' });
  const shown = screen.getByText(/\+const fee = 200;/);
  expect(shown.textContent).toContain('/p/src/pay.ts');
  expect(shown.closest('pre')).toBeTruthy();
});

test('a question that is cut in the line is whole in a tip, for a mouse that rests on it and for the keyboard; no other line has one', async () => {
  const text = 'Reordering chats a second time would take away the places you gave them by hand. Shall I keep those?';
  const ask: Ask = { kind: 'question', questions: [{ id: 'c', text, options: [], many: false, free: true }] };
  answer = (address) => (address.includes('/chats/order/') ? { items: [row(1, 'ask', { askId: 'q', ask, answer: null, state: 'open', by: null })], epoch: 0, more: false } : { agents: [] });
  show([chatLine('order', { title: 'Order', state: 'asking', since: 1 }), chatLine('rests', { title: 'Rests', note: 'Said something' })]);
  const words = await within(lineOf('Order')).findByText(text, { selector: '.words' });
  const tip = () => document.querySelector('.tip[data-shown]')?.textContent;
  fireEvent.pointerOver(words, { pointerType: 'touch' });
  fireEvent.pointerOut(words, { pointerType: 'touch' });
  fireEvent.pointerOver(words, { pointerType: 'mouse' });
  await waitFor(() => expect(tip()).toBe(text));
  fireEvent.pointerOut(words, { pointerType: 'mouse' });
  expect(tip()).toBeUndefined();

  const byKeys = vi.spyOn(HTMLElement.prototype, 'matches').mockImplementation(function (this: HTMLElement, selector: string) { return selector === ':focus-visible' ? this === document.activeElement : Element.prototype.matches.call(this, selector); });
  inReact(() => lineOf('Order').focus());
  await waitFor(() => expect(tip()).toBe(text));
  inReact(() => lineOf('Rests').focus());
  expect(tip()).toBeUndefined();
  byKeys.mockRestore();
});

test('an answer that is being written stays under the hand while other things go on in that chat', async () => {
  const ask: Ask = { kind: 'question', questions: [{ id: 'c', text: 'Which colour?', options: [], many: false, free: true }] };
  let askId = 'q';
  const more = Promise.withResolvers<void>();
  let reads = 0;
  vi.stubGlobal('fetch', async (address: string) => {
    if (!String(address).includes('/items')) return Response.json({ agents: [] });
    if (++reads === 2) await more.promise;
    return Response.json({ items: [row(1, 'ask', { askId, ask, answer: null, state: 'open', by: null })], epoch: 0, more: false });
  });
  const line = (seq: number, since = 1) => chatLine('colour', { title: 'Asks', state: 'asking', since, cursor: { epoch: 0, seq } });
  show([line(5)]);
  const field = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Another answer…' });
  const back = later();
  await userEvent.type(field, 'Green');
  changed(line(9));
  expect(document.activeElement).toBe(field);
  await inReact(async () => more.resolve());
  await waitFor(() => expect(reads).toBe(2));
  expect(document.activeElement).toBe(field);
  // Another question is another card.
  askId = 'r';
  changed(line(12, 2));
  await waitFor(() => expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Another answer…' }).value).toBe(''));
  back();
});

test('a helper of the agent itself carries the logo of that agent, and leads to its own page', async () => {
  show([chatLine('a', { title: 'Parent', adapter: 'claude', state: 'working', since: 1, background: [{ id: 'h', kind: 'helper', title: 'Read the SDK', since: 1, itemId: 'act 1', canStop: false }] })]);
  expect(lineOf('Read the SDK').querySelector('[data-logo="claude"]')).toBeTruthy();
  const link = screen.getByRole('link', { name: /Read the SDK/ });
  const its = '/chat/a/agent?path=act%3Aact%201';
  expect([link.getAttribute('href'), link.getAttribute('aria-current')]).toEqual([its, null]);
  // While it is read its line is the one that is open, not that of the chat: beside the talk and in the place of it.
  for (const place of [ownBeside('a', 'act 1'), { view: 'helper', chatId: 'a', helperId: 'act 1' } as const]) {
    inReact(() => go(place));
    expect(opened(), place.view).toEqual([its]);
  }
});

const opened = () => [...document.querySelectorAll('[aria-current="page"]')].map((one) => one.getAttribute('href'));
const helper = (id: string, its: Partial<HelperLine> = {}, more: Partial<ChatLine> = {}) =>
  chatLine(id, { title: id, parentChatId: 'a', helper: { state: 'running', place: null, beganAt: 1, asks: null, endedAt: null, how: null, name: id, goalId: null, role: null, ...its }, ...more });

test('a subagent with a chat opens beside its parent; its line is the open one there too, or its parent’s as long as it has none', async () => {
  show([chatLine('a', { title: 'Parent', state: 'working', since: 1 }), helper('fox', {}, { state: 'working', since: 1 })]);
  await userEvent.click(screen.getByRole('button', { name: /1 subagent/ }));
  inReact(() => go({ view: 'agent', chatId: 'a', path: 'fox' }));
  expect(opened()).toEqual(['/chat/a']);
  await userEvent.click(screen.getByRole('button', { name: /1 subagent/ }));
  expect(screen.getByRole('link', { name: /^fox/ }).getAttribute('href')).toBe('/chat/a/agent?path=fox');
  for (const place of [{ view: 'agent', chatId: 'a', path: 'fox' }, { view: 'chat', chatId: 'fox' }] as const) {
    inReact(() => go(place));
    expect(opened(), place.view).toEqual(['/chat/a/agent?path=fox']);
  }
});

const over = { state: 'ended', how: 'done', endedAt: 5 } as const;

test('resting on a helper tells its model and effort, whether it has a chat or not', async () => {
  show([
    chatLine('a', { title: 'Parent', adapter: 'claude', state: 'working', since: 1, background: [{ id: 'h', kind: 'helper', title: 'Read the SDK', since: 1, itemId: 'act 1', canStop: false, model: 'opus-x', effort: 'high' }] }),
    helper('fox', {}, { state: 'working', since: 1, options: { ...chatLine('b').options, model: 'sonnet-x', effort: 'low' } }),
  ]);
  const tip = () => document.querySelector('.tip')?.textContent;
  await userEvent.hover(lineOf('Read the SDK'));
  await waitFor(() => expect(tip()).toMatch(/opus-x.*High/));
  await userEvent.unhover(lineOf('Read the SDK'));
  await userEvent.hover(lineOf('fox'));
  await waitFor(() => expect(tip()).toMatch(/sonnet-x.*Low/));
});

test('a question of a helper is answered in the list, by one press or in own words; one for its parent is not', async () => {
  const ask: Ask = { kind: 'question', questions: [{ id: 'c', text: 'Which colour?', options: [{ id: 'r', label: 'Red' }], many: false, free: true }] };
  answer = (address) => (address.includes('/items') ? { items: [row(1, 'ask', { askId: 'q', ask, answer: null, state: 'open', by: null })], epoch: 0, more: false } : { agents: [] });
  const asks = (asker: 'parent' | 'person') => helper('fox', { asks: asker }, { state: 'asking', since: 1 });
  show([chatLine('a', { title: 'Parent' }), asks('parent')]);
  expect(within(lineOf('fox')).getByText('asking its parent agent')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Red' })).toBeNull();
  changed(asks('person'));
  expect(within(lineOf('Parent')).getByText('waits for subagents')).toBeTruthy();
  await screen.findByRole('textbox', { name: 'Another answer…' });
  const back = later();
  await userEvent.type(screen.getByRole('textbox', { name: 'Another answer…' }), 'Green{Enter}');
  expect(asked()).toEqual([{ type: 'answer', chatId: 'fox', askId: 'q', answer: { kind: 'replies', replies: { c: { options: [], text: 'Green' } } } }]);
  answers({ code: 'busy', text: '' });
  await userEvent.click(screen.getByRole('button', { name: 'Red' }));
  expect(asked().at(-1)).toMatchObject({ answer: { replies: { c: { options: ['r'] } } } });
  back();
});

test('a parent is put away with helpers at work only when the person lets them be stopped, once they have ended', async () => {
  const sent: string[] = [];
  vi.stubGlobal('fetch', async (address: string, { method = 'GET' }: RequestInit = {}) => {
    if (method === 'POST') sent.push(address);
    return Response.json(method === 'POST' ? {} : { agents: [] });
  });
  show([chatLine('a', { title: 'Parent' }), helper('fox', {}, { state: 'working', since: 1 }), helper('owl', { state: 'waiting', place: 1 })]);
  const away = async () => (await menuOf('Parent'))('Archive');
  await away();
  expect(await screen.findByText('fox, owl')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
  expect(sent).toEqual([]);
  await away();
  await userEvent.click(await screen.findByRole('button', { name: 'Stop them and archive it' }));
  expect(sent).toEqual(['/api/chats/a/helpers/stop']);
  changed(helper('owl', { ...over, how: 'stopped' }));
  expect(asked()).toEqual([]);
  changed(helper('fox', { ...over, how: 'stopped' }));
  await waitFor(() => expect(asked()[0]).toEqual({ type: 'archive', chatId: 'a', archived: true }));
});

test('a chat that works or asks is stopped by its menu; one that rests has nothing to stop', async () => {
  show([chatLine('a', { title: 'Asks', state: 'asking', since: 1 })]);
  await (await menuOf('Asks'))('Stop the agent');
  expect(asked()).toEqual([{ type: 'stop', chatId: 'a', since: 1 }]);
  changed(chatLine('a', { title: 'Asks', state: 'resting' }));
  await menuOf('Asks');
  expect(screen.queryByRole('menuitem', { name: 'Stop the agent' })).toBeNull();
});

test('one helper is stopped by its menu; its folder goes at once, or after what would be lost was read', async () => {
  const loss = { files: ['pay.ts'], commits: [{ id: 'c', title: 'Split out the sums' }], repositories: [], running: [], busy: null, locked: false, token: 'T' };
  const bodies: unknown[] = [];
  vi.stubGlobal('fetch', async (address: string, { method = 'GET', body }: RequestInit = {}) => {
    if (method !== 'POST') return Response.json({ agents: [] });
    bodies.push(JSON.parse(String(body)));
    return Response.json(String(body).includes('T') ? { gone: true, branch: null } : { gone: false, loss });
  });
  show([chatLine('a', { title: 'Parent' }), helper('fox', {}, { state: 'working', since: 1 }), helper('owl', over, { folder: '/own' })]);
  await userEvent.click(screen.getByRole('button', { name: /2 subagents/ }));
  expect(within(lineOf('Parent')).getByText('fox')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: /2 subagents/ }));
  await userEvent.click(screen.getByRole('button', { name: /1 finished/ }));
  await (await menuOf('fox'))('Stop this subagent');
  expect(asked()).toEqual([{ type: 'stop', chatId: 'fox', since: expect.any(Number) }]);
  await (await menuOf('owl'))('More');
  await userEvent.click(screen.getByRole('menuitem', { name: /^Remove its folder/ }));
  expect(await screen.findByText('1 file not committed')).toBeTruthy();
  expect(screen.getByText('Split out the sums')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Remove it' }));
  expect(await screen.findByText('Removed the folder of “owl”')).toBeTruthy();
  expect(bodies).toEqual([{}, { agreed: 'T' }]);
});

test('no chat yet, none loaded yet, and an empty archive each say so', async () => {
  render(<ChatList />);
  expect(screen.getByRole('status', { name: 'Loading the chats…' })).toBeTruthy();
  inReact(() => FakeSocket.last.greets());
  await userEvent.click(screen.getByRole('button', { name: 'New chat' }));
  expect(placeNow()).toEqual({ view: 'new' });
  await openArchive();
  expect(screen.getByText(/^Nothing is archived/)).toBeTruthy();
});

test('finding: ⌘K, words without marks, down and Enter; what was said leads to its row', async () => {
  answer = (address) => (address.startsWith('/api/find') ? { chats: [], goals: [], words: [{ chatId: 'b', projectId: 'p', title: 'Other', itemId: 'i7', who: 'agent', at: 1, archived: false, piece: { text: 'vẫn giật', marks: [[4, 8]] } }] } : { agents: [] });
  // Vietnamese: the marks are what is left out here.
  show([chatLine('a', { title: 'App chạy giật' }), chatLine('b', { title: 'Other' })]);
  fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true, metaKey: false });
  if (!screen.queryByRole('combobox')) fireEvent.keyDown(document.body, { key: 'k', metaKey: true });
  await userEvent.type(screen.getByRole('combobox'), 'giat');
  await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(2));
  expect(screen.getAllByRole('option')[0]!.getAttribute('aria-selected')).toBe('true');
  await userEvent.keyboard('{ArrowDown}{Enter}');
  expect(placeNow()).toEqual({ view: 'chat', chatId: 'b', itemId: 'i7' });
});

test('finding: a chat found by its name also shows what was said in it', async () => {
  answer = (address) => (address.startsWith('/api/find') ? { chats: [], goals: [], words: [{ chatId: 'a', projectId: 'p', title: 'The app has jank', itemId: 'i7', who: 'agent', at: 1, archived: false, piece: { text: 'the jank is back', marks: [[4, 8]] } }] } : { agents: [] });
  show([chatLine('a', { title: 'The app has jank' })]);
  fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true, metaKey: false });
  if (!screen.queryByRole('combobox')) fireEvent.keyDown(document.body, { key: 'k', metaKey: true });
  await userEvent.type(screen.getByRole('combobox'), 'jank');
  await waitFor(() => expect(screen.getByRole('option').textContent).toContain('the jank is back'));
  await userEvent.keyboard('{Enter}');
  expect(placeNow()).toEqual({ view: 'chat', chatId: 'a' });
});

test('finding: the last line brings more chats, and the first of them is the next one', async () => {
  const place = (chatId: string) => ({ chatId, projectId: 'p', title: `Other ${chatId}`, itemId: 'i', who: 'agent', at: 1, archived: false, places: 3, piece: { text: 'jank', marks: [] } });
  const skipped: (string | null)[] = [];
  answer = (address) => {
    if (!address.startsWith('/api/find')) return { agents: [] };
    const skip = new URL(address, 'http://x').searchParams.get('skip');
    skipped.push(skip);
    return { chats: [], goals: [], words: skip ? [place('b'), place('d')] : [place('a'), place('b')], more: !skip };
  };
  show([chatLine('x', { title: 'x' })]);
  fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true, metaKey: false });
  if (!screen.queryByRole('combobox')) fireEvent.keyDown(document.body, { key: 'k', metaKey: true });
  await userEvent.type(screen.getByRole('combobox'), 'jank');
  const more = await screen.findByRole('option', { name: 'More chats' });
  expect(screen.getAllByRole('option')[0]!.textContent).toContain('3 places');
  await userEvent.click(more);
  await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(3));
  expect(screen.queryByRole('option', { name: 'More chats' })).toBeNull();
  expect(skipped.at(-1)).toBe('30');
  expect(screen.getByRole('option', { selected: true }).textContent).toContain('Other d');
});

test('finding: one letter of Chinese or Japanese is asked for, one of others is not', async () => {
  const asked: string[] = [];
  answer = (address) => {
    if (!address.startsWith('/api/find')) return { agents: [] };
    asked.push(new URL(address, 'http://x').searchParams.get('words')!);
    return { chats: [], goals: [], words: [{ chatId: 'b', projectId: 'p', title: 'Other', itemId: 'i7', who: 'agent', at: 1, archived: false, piece: { text: '時刻表を', marks: [[2, 3]] } }] };
  };
  show([chatLine('b', { title: 'Other' })]);
  fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true, metaKey: false });
  if (!screen.queryByRole('combobox')) fireEvent.keyDown(document.body, { key: 'k', metaKey: true });
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'z' } });
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '表' } });
  await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1));
  expect(asked).toEqual(['表']);
});

test('the line one has gone to stays the one that Enter opens, whatever the core still finds', async () => {
  const late = Promise.withResolvers<unknown>();
  vi.stubGlobal('fetch', async (address: string) => Response.json(String(address).startsWith('/api/find') ? await late.promise : String(address).includes('/surfaces') ? { surfaces: [] } : answer(String(address))));
  // No name of a thing to do begins with these letters, which would put it before the goal.
  show([chatLine('one', { title: 'Zebra build' })], [goal('zebra', 'one', 'ready')]);
  fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
  if (!screen.queryByRole('combobox')) fireEvent.keyDown(document.body, { key: 'k', metaKey: true });
  await userEvent.type(screen.getByRole('combobox'), 'ze');
  await userEvent.keyboard('{ArrowDown}');
  const marked = () => screen.getByRole('option', { selected: true }).textContent;
  expect(marked()).toContain('Goal zebra');
  await inReact(async () => late.resolve({ chats: [{ chatId: 'old', projectId: 'p', adapter: 'scripted', title: { text: 'Zebra of old', marks: [] }, archived: false, changedAt: 5 }], goals: [], words: [] }));
  await waitFor(() => expect(screen.getAllByRole('option').some((one) => one.textContent!.includes('Zebra of old'))).toBe(true));
  expect(marked()).toContain('Goal zebra');
  await userEvent.keyboard('{Enter}');
  expect(placeNow()).toEqual({ view: 'goal', goalId: 'zebra' });
});

test('the heading Recent stands there once when a chat comes above it and older ones load', () => {
  render(<ChatList />);
  inReact(() => FakeSocket.last.opens());
  says({ type: 'lists', whole: true, projects, chats: [chatLine('a', { changedAt: 9 })], goals: [], gone: [], next: { at: 3, id: 'z' } });
  says({ type: 'lists', whole: false, projects: [], chats: [chatLine('b', { state: 'working', since: 1 }), chatLine('c', { changedAt: 3 })], goals: [], gone: [], older: { of: 'chats', projectId: null, next: { at: 3, id: 'z' } } });
  expect(screen.getAllByRole('heading', { name: /^Recent/ }).map((one) => one.textContent)).toEqual(['Recent2+']);
});

test('all goals: who waits first, the done ones folded', async () => {
  render(<AllGoals />);
  inReact(() => FakeSocket.last.opens());
  says({ type: 'lists', whole: true, projects, chats: [chatLine('a')], goals: [goal('done', 'a', 'done'), goal('ready', 'a', 'ready'), goal('asks', 'a', 'needs-you')], gone: [], next: null });
  expect(lines().map((one) => one.textContent)).toEqual(['Goal asks', 'Goal ready']);
  await userEvent.click(screen.getByRole('button', { name: /Done/ }));
  expect(lineOf('Goal done')).toBeTruthy();
  // Few enough that all are asked for: then the number is the number.
  expect(FakeSocket.last.of('older')).toMatchObject([{ of: 'goals', projectId: null }]);
  says({ type: 'lists', whole: false, projects: [], chats: [], goals: [], gone: [], older: { of: 'goals', projectId: null, next: null } });
  expect(screen.getByRole('button', { name: /Done/ }).textContent).not.toContain('+');
});

test('a chat of another machine names it; out of reach it is quiet, says since when, and its goal does not lead the list', async () => {
  const far = 'studiostudio';
  let state = 'on';
  const machine = () => ({ id: far, name: 'studio', host: 'studio', state, seenAt: Date.now() - 5 * minute, words: '', fingerprint: null, there: null, offers: null, way: 'app' });
  const before = answer;
  answer = (address) => (address === '/api/machines' ? { machines: [machine()], hosts: [], version: '2.0.0' } : before(address));
  render(<ChatList />);
  inReact(() => FakeSocket.last.opens());
  says({
    type: 'lists', whole: true, projects: [...projects, { id: `${far}~p`, name: 'shop', path: '/p', missing: false }],
    chats: [chatLine('one'), chatLine(`${far}~two`, { projectId: `${far}~p` })], goals: [{ ...goal(`${far}~g`, `${far}~two`, 'needs-you'), projectId: `${far}~p` }], gone: [],
  });
  await waitFor(() => expect(lineOf('two').textContent).toContain('on studio'));
  expect(lineOf('one').textContent).not.toContain('studio');
  expect(lines()[0]).toBe(lineOf('two'));
  expect(lineOf('two').parentElement!.dataset.heat).toBe('needs');

  state = 'away';
  says({ type: 'changed', topics: ['machines'] });
  await waitFor(() => expect(lineOf('two').textContent).toContain('studio away since'));
  expect(lineOf('two').parentElement!.dataset.heat).toBe('older');
});

test('the menu of a line: no link of its own to copy, and one entry for all that rings', async () => {
  show([chatLine('a', { title: 'Parent' })]);
  const press = await menuOf('Parent');
  expect(screen.queryByRole('menuitem', { name: /Copy link|another window/ })).toBeNull();
  // Nine at most of a chat at rest (DESIGN.md): whoever adds one takes one further in.
  expect(screen.getAllByRole('menuitem').map((item) => item.querySelector('bdi')!.textContent)).toEqual(['Rename', 'Pin', 'Mark several', 'Mark as unread', 'Notifications…', 'Snooze…', 'Archive', 'More…', 'Delete for good…']);
  await press('Notifications');
  expect(screen.getAllByRole('menuitemradio').map((item) => [item.textContent, item.getAttribute('aria-checked')])).toEqual([['Once, when it is done', 'false'], ['Every time it is done', 'false'], ['Mute', 'false']]);
});

test('the menu of the open chat: what is done often, under a finger without keys and windows, and the rest one step further', async () => {
  const names = () => screen.getAllByRole('menuitem').map((item) => item.querySelector('bdi')!.textContent);
  openLive({ open: openFake });
  FakeSocket.last.greets([chatLine('a', { title: 'Parent' })]);
  render(<ChatMenu chatId="a" button={<button type="button">Actions for Parent</button>} />);
  await userEvent.click(screen.getByRole('button', { name: 'Actions for Parent' }));
  const often = names();
  expect(often).toEqual(['Find in this chat…', 'Rename', 'Pin', 'Mark as unread', 'Notifications…', 'Snooze…', 'Archive', 'More…', 'Delete for good…']);
  await userEvent.click(screen.getByRole('menuitem', { name: 'More…' }));
  expect(names()).toEqual(['More', 'Workflow for this chat…', 'Ask a side question…', 'Branch into a new chat', 'Branch into a folder of its own', 'Let the agent name it', 'Tie to an issue…', 'Move to another project…', 'Further folders…', 'Quick commands…', 'Copy link', ...(matchMedia('(hover: hover)').matches ? ['Open in another window'] : []), 'Copy the agent\'s session id', 'Save to a file…', 'Read a chat from a file…']);
  expect(document.querySelectorAll('.over hr'), 'four groups').toHaveLength(3);
});

test("the agent's own terminal stands in the first step of the open chat, and further in where the menu is that of a line", async () => {
  const user = userEvent.setup();
  answer = (address) => (address.startsWith('/api/agents') ? { agents: [{ ...agents[0]!, abilities: { ...agents[0]!.abilities, sharesTerminal: true } }], first: 'claude', presets: [] } : { items: [], epoch: 0, agents: [] });
  const names = () => screen.getAllByRole('menuitem').map((item) => item.querySelector('bdi')!.textContent);
  const { unmount } = render(<ChatMenu chatId="a" button={<button type="button">Menu</button>} />);
  inReact(() => FakeSocket.last.opens());
  says({ type: 'lists', whole: true, projects, chats: [chatLine('a', { title: 'Parent', adapter: 'claude' })], goals: [], gone: [] });
  await user.click(screen.getByRole('button', { name: 'Menu' }));
  await waitFor(() => expect(names().slice(0, 3)).toEqual(['Find in this chat…', "Open the agent's terminal", 'Rename']));
  await user.click(screen.getByRole('menuitem', { name: 'More…' }));
  expect(names()).not.toContain("Open the agent's terminal");
  unmount();

  render(<ChatList />);
  const press = await menuOf('Parent');
  expect(names()).not.toContain("Open the agent's terminal");
  await press('More');
  expect(names()).toContain("Open the agent's terminal");
});

test('chats that belong to no project stand under a head of their own, and are nowhere offered as a project', async () => {
  localStorage.setItem('cindertrack.list.by', JSON.stringify('project'));
  localStorage.setItem('cindertrack.list.opened', JSON.stringify({ [`project:${looseProject}`]: true }));
  render(<ChatList />);
  inReact(() => FakeSocket.last.opens());
  says({ type: 'lists', whole: true, projects: [...projects, { ...projects[0]!, id: looseProject, name: 'x' }], chats: [chatLine('a', { title: 'Fix the sign-in' }), chatLine('b', { title: 'Lunch', projectId: looseProject })], goals: [], gone: [] });
  expect(here().store.lists().projects.map(({ id }) => id)).toEqual(['p']);
  expect(await screen.findByText('Lunch')).toBeTruthy();
  expect(screen.getAllByText('No project')).toHaveLength(1);
  // With its last chat the head goes too.
  changed(chatLine('b', { title: 'Lunch', projectId: looseProject, archivedAt: 1 }));
  expect(screen.queryByText('No project')).toBeNull();
});

test('a chat is moved from its menu, where it is said what that means; one in a folder of its own is not', async () => {
  const user = userEvent.setup();
  render(<ChatMenu chatId="a" button={<button type="button">Menu</button>} />);
  inReact(() => FakeSocket.last.opens());
  says({ type: 'lists', whole: true, projects: [...projects, { id: 'q', name: 'Website', path: '/q', missing: false }, { id: 'r', name: 'Vanished', path: '/r', missing: true }], chats: [chatLine('a')], goals: [], gone: [] });
  const open = async () => {
    await user.click(screen.getAllByRole('button')[0]!);
    await user.click(screen.getByRole('menuitem', { name: 'More…' }));
  };
  await open();
  await user.click(screen.getByRole('menuitem', { name: 'Move to another project…' }));
  expect(await screen.findByText(/begins anew there/, {}, { timeout: 20_000 })).toBeTruthy();
  expect(screen.queryByText('Vanished')).toBeNull();
  await user.click(screen.getByRole('menuitem', { name: /Website/ }));
  expect(asked()).toEqual([{ type: 'move', chatId: 'a', projectId: 'q' }]);
  changed(chatLine('a', { branch: 'goal/x' }));
  await open();
  expect(screen.queryByRole('menuitem', { name: 'Move to another project…' })).toBeNull();
});

test('what was put away by itself is said once in the list, and comes back by one press', async () => {
  const user = userEvent.setup();
  let chats = [{ id: 'x', title: 'Old' }, { id: 'y', title: 'Older' }];
  const wishes: unknown[] = [];
  const others = fetch;
  vi.stubGlobal('fetch', async (address: string, how?: RequestInit) => {
    if (!String(address).endsWith('/api/tidied')) return others(address, how);
    if (how?.method === 'POST') {
      wishes.push(JSON.parse(String(how.body)));
      chats = [];
    }
    return Response.json({ chats });
  });
  show([chatLine('a')]);
  expect(await screen.findByText('2 chats archived')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Bring back' }));
  await waitFor(() => expect(screen.queryByText('2 chats archived')).toBeNull());
  expect(wishes).toEqual([{ back: true }]);
});

test('several chats are marked with ⌘ and Shift, and everything is done with all of them by one press', async () => {
  const user = userEvent.setup();
  show([chatLine('a', { title: 'One', changedAt: 4, unread: true }), chatLine('b', { title: 'Two', changedAt: 3 }), chatLine('c', { title: 'Three', changedAt: 2 }), chatLine('d', { title: 'Four', changedAt: 1 })]);
  const line = (name: string) => screen.getByRole('link', { name: new RegExp(name) });
  await screen.findByText('Four');
  await user.keyboard('{Meta>}');
  await user.click(line('Two'));
  await user.keyboard('{/Meta}{Shift>}');
  await user.click(line('Four'));
  await user.keyboard('{/Shift}');
  expect(screen.getByRole('toolbar', { name: '3 marked' })).toBeTruthy();
  expect(placeNow().view, 'nothing was opened').toBe('list');
  // From the first one on a plain press marks too.
  await user.click(line('Three'));
  expect(screen.getByRole('toolbar', { name: '2 marked' })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'More for the marked chats' }));
  await user.click(screen.getByRole('menuitem', { name: 'Mark as unread' }));
  expect(asked()).toEqual([{ type: 'unseen', chatId: 'b' }, { type: 'unseen', chatId: 'd' }]);
  expect(screen.queryByRole('toolbar', { name: /marked/ })).toBeNull();
  answers();

  await user.keyboard('{Meta>}');
  for (const name of ['One', 'Three']) await user.click(line(name));
  await user.keyboard('{/Meta}');
  await user.click(screen.getByRole('button', { name: 'More for the marked chats' }));
  await user.click(screen.getByRole('menuitem', { name: 'Delete for good…' }));
  await pressByKeys(screen.getByRole('button', { name: 'Delete for good' }));
  const later = () => asked().slice(2);
  expect(later()).toEqual([{ type: 'archive', chatId: 'a', archived: true }, { type: 'archive', chatId: 'c', archived: true }]);
  // One refuses: only the other one is deleted, and it is said which was not.
  says({ type: 'did', id: FakeSocket.last.of('do')[2]!.id, error: { code: 'busy', text: 'x' } }, { type: 'did', id: FakeSocket.last.of('do')[3]!.id });
  await waitFor(() => expect(later().slice(2)).toEqual([{ type: 'delete', chatId: 'c' }]));
  // It cannot be deleted either: so it comes back to where it stood.
  says({ type: 'did', id: FakeSocket.last.of('do')[4]!.id, error: { code: 'has-work', text: 'x' } });
  await waitFor(() => expect(later().slice(3)).toEqual([{ type: 'archive', chatId: 'c', archived: false }]));
});

test('before several chats are deleted it is said what goes along', async () => {
  const user = userEvent.setup();
  show([chatLine('a', { title: 'One' }), chatLine('b', { title: 'Two' }), chatLine('h', { title: 'Child', parentChatId: 'a' })], [goal('g', 'a', 'done'), goal('k', 'b', 'done')]);
  await screen.findByText('Two');
  await user.keyboard('{Meta>}');
  for (const name of ['One', 'Two']) await user.click(screen.getByRole('link', { name: new RegExp(name) }));
  await user.keyboard('{/Meta}');
  await user.click(screen.getByRole('button', { name: 'More for the marked chats' }));
  await user.click(screen.getByRole('menuitem', { name: 'Delete for good…' }));
  expect(screen.getByRole('dialog').textContent).toContain('Lost with it: 1 subagent, 2 ended goals');
});

test('Escape ends the marking, and what goes from the list is not marked any more', async () => {
  const user = userEvent.setup();
  show([chatLine('a', { title: 'One' }), chatLine('b', { title: 'Two' })]);
  await screen.findByText('Two');
  await user.keyboard('{Meta>}');
  for (const name of ['One', 'Two']) await user.click(screen.getByRole('link', { name: new RegExp(name) }));
  await user.keyboard('{/Meta}');
  changed(chatLine('b', { title: 'Two', archivedAt: 1 }));
  expect(screen.getByRole('toolbar', { name: '1 marked' })).toBeTruthy();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('toolbar', { name: /marked/ })).toBeNull();
});

test('what landed without the person stands in one line over the chats, and leads to all goals', () => {
  render(<ChatList />);
  inReact(() => FakeSocket.last.opens());
  const line = (more = {}) => ({ ...goal('g', 'a', 'done'), ...more });
  says({ type: 'lists', whole: true, projects, chats: [chatLine('a')], goals: [line({ landedAlone: true })], gone: [] });
  expect(screen.getByRole('link', { name: '1 landed without you' }).getAttribute('href')).toBe('/goals');
  says({ type: 'lists', whole: false, projects: [], chats: [], goals: [line()], gone: [] });
  expect(screen.queryByRole('link', { name: /landed without you/ })).toBeNull();
});

test('only the last subagent of a chat ends the line under its parent, also before folded finished ones', () => {
  show([
    chatLine('a', { title: 'Parent', state: 'working', since: 1 }),
    helper('first', over, { changedAt: 20 }),
    helper('second', over, { changedAt: 10 }),
    chatLine('b', { title: 'Next', state: 'working', since: 2 }),
    chatLine('c', { title: 'Busy', state: 'working', since: 3 }),
    helper('live', {}, { parentChatId: 'c', state: 'working', since: 3 }),
    helper('done', over, { parentChatId: 'c', changedAt: 5 }),
  ]);
  const ends = (name: string) => 'helperEnd' in lineOf(name).parentElement!.dataset;
  expect([ends('Parent'), ends('first'), ends('second'), ends('Next'), ends('live')]).toEqual([false, false, true, false, true]);
});

test('by project: a star pins and unpins a project at the top, empty projects hide zero counts, and missing or loose ones have no star', async () => {
  localStorage.setItem('cindertrack.list.by', JSON.stringify('project'));
  const sent: { address: string; body?: unknown }[] = [];
  vi.stubGlobal('fetch', async (address: string, init?: RequestInit) => {
    sent.push({ address: String(address), ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
    return Response.json(answer(String(address)));
  });
  const list = [
    { id: 'p', name: 'cindertrack', path: '/p', missing: false },
    { id: 'q', name: 'quickcar', path: '/q', missing: false },
    { id: 'r', name: 'empty-app', path: '/r', missing: false },
    { id: 'g', name: 'gone-app', path: '/g', missing: true },
    { id: looseProject, name: 'loose', path: '/loose', missing: false },
  ];
  render(<ChatList />);
  inReact(() => FakeSocket.last.opens());
  says({
    type: 'lists', whole: true, projects: list, goals: [], gone: [],
    chats: [chatLine('a', { projectId: 'p', changedAt: 20 }), chatLine('b', { projectId: 'p', changedAt: 10 }), chatLine('c', { projectId: 'q', changedAt: 5 }), chatLine('w', { projectId: 'g', state: 'working', since: 1 }), chatLine('l', { projectId: looseProject, changedAt: 1 })],
  });
  // Populated projects show their count; empty ones stay free of "0" or "0+" noise.
  expect(screen.getByRole('button', { name: /^cindertrack\s*2$/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /^empty-app$/ }).querySelector('.count')).toBeNull();
  // Missing and loose projects cannot be pinned.
  expect(screen.queryByRole('button', { name: 'Pin to the top, gone-app' })).toBeNull();
  expect(screen.queryByRole('button', { name: /Pin to the top, No project/ })).toBeNull();
  // Adjacent folded projects sit tight; one following chats gets breathing room (`data-apart`).
  const headOf = (pattern: RegExp) => screen.getByRole('button', { name: pattern }).closest<HTMLElement>('.list-head')!;
  expect(headOf(/^cindertrack/).hasAttribute('data-apart')).toBe(false);
  expect(headOf(/^quickcar/).hasAttribute('data-apart')).toBe(false);
  await userEvent.click(screen.getByRole('button', { name: /^cindertrack\s*2$/ }));
  expect(headOf(/^quickcar/).hasAttribute('data-apart')).toBe(true);
  // One press pins quickcar to the top.
  await userEvent.click(screen.getByRole('button', { name: 'Pin to the top, quickcar' }));
  expect(sent.filter(({ address }) => address === '/api/projects/order').map(({ body }) => body)).toEqual([{ ids: ['q'] }]);
  // Once pinned, its star is filled and a second press unpins it.
  says({ type: 'lists', whole: true, projects: list.map((one) => (one.id === 'q' ? { ...one, place: 0 } : one)), chats: [chatLine('a', { projectId: 'p', changedAt: 20 }), chatLine('c', { projectId: 'q', changedAt: 5 })], goals: [], gone: [] });
  const unpin = screen.getByRole('button', { name: 'Unpin, quickcar' });
  expect(unpin.querySelector('.pin-star')?.hasAttribute('data-pinned')).toBe(true);
  await userEvent.click(unpin);
  expect(sent.filter(({ address }) => address === '/api/projects/order').map(({ body }) => body)).toEqual([{ ids: ['q'] }, { ids: [] }]);
});
