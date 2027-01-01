import { act as acts, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Item } from '../../../protocol/items.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake } from '../../live/tests/help.ts';
import { agent, agentsOf, coreOf } from '../../settings/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { Aside } from '../aside.tsx';
import { besideBox, useAskBeside } from '../asides.ts';
import { draftOf, forgetDrafts, writeDraft } from '../draft.ts';
import { writer } from './rows.ts';

const agentsAt = '/api/agents?project=p';
let chat = '';
let count = 0;
beforeEach(async () => {
  await setLanguage('en');
  chat = `main-${++count}`;
  FakeSocket.all = [];
  sessionStorage.clear();
  localStorage.clear();
  coreOf({ [agentsAt]: agentsOf(agent('scripted', 'Scripted')) });
  openLive({ open: openFake, page: async () => ({ items: [], epoch: 0, more: false }) });
});
afterEach(() => {
  forgetDrafts();
  closeLive();
  vi.unstubAllGlobals();
});

const doing = () => FakeSocket.last.of('do');
/** The core says yes to everything that waits for an answer. */
const answered = new Set<string>();
const yes = () => acts(async () => {
  for (let more = true; more; ) {
    const open = doing().filter(({ id }) => !answered.has(id));
    more = open.length > 0;
    for (const { id } of open) (answered.add(id), FakeSocket.last.says({ type: 'did', id }));
    await Promise.resolve();
    await new Promise((done) => requestAnimationFrame(done));
  }
});
const lines = (...chats: ReturnType<typeof chatLine>[]) => acts(() => void FakeSocket.last.says({ type: 'lists', whole: false, projects: [], chats, goals: [], gone: [] }));

function Host() {
  const ask = useAskBeside(chat);
  return <><button onClick={() => ask('the clock')}>open</button><button onClick={() => ask('another quote')}>quote</button><Aside chatId={chat} agent="Claude" /></>;
}
/** A branch of this chat as the core tells it: with what was said before. */
function besides(side: string) {
  const it = writer();
  it.turn();
  it.asks('Before');
  const shared = it.says('An answer of the chat itself');
  return { it, line: (more: Parameters<typeof chatLine>[1]) => chatLine(side, { isBeside: true, ...more, cameFrom: { chatId: chat, title: 'Main', itemId: shared.itemId } }) };
}
/** The row of the message that the page sent as its `index`th act: it has the id of that. */
function asksAs(it: ReturnType<typeof writer>, index: number): void {
  const { message } = doing()[index]!.action as { message: { id: string; text: string } };
  it.asks(message.text).itemId = message.id;
}
async function asked(state: 'resting' | 'working' = 'resting') {
  const user = userEvent.setup();
  FakeSocket.last.greets([chatLine(chat, { state })]);
  render(<Host />);
  await user.click(screen.getByRole('button', { name: 'open' }));
  await user.type(screen.getByRole('textbox'), 'What is it?');
  return user;
}

test('a side question goes to a branch of the chat, which is put away when it has answered; the answer goes into the message', async () => {
  const user = await asked();
  await user.keyboard('{Enter}');
  await yes();
  const all = doing().map(({ action }) => action);
  const side = (all[0] as { newChatId: string }).newChatId;
  expect(all.map(({ type }) => type)).toEqual(['branch', 'name', 'send']);
  expect(all[0]).toEqual({ type: 'branch', chatId: chat, itemId: null, newChatId: side, beside: true });
  expect(all[2]).toMatchObject({ chatId: side, message: { text: '> the clock\n\nWhat is it?' }, beside: true });

  const { it, line } = besides(side);
  const turn = it.turn({ how: 'running' });
  asksAs(it, 2);
  const answer = it.says('It **ti');
  const gives = (items: Item[]) => acts(() => void FakeSocket.last.says({ type: 'rows', chatId: side, cursor: { epoch: 0, seq: 9 }, reset: items.length > 2, items }));
  lines(line({ state: 'working' }));
  gives(it.rows);
  expect(screen.getByText('ti').tagName).toBe('STRONG');
  expect(screen.queryByText('An answer of the chat itself')).toBeNull();
  expect(screen.getByRole('button', { name: 'Put into the message' }).getAttribute('aria-disabled')).toBe('true');

  gives([{ ...turn, body: { ...turn.body, how: 'done', endedAt: 1 } }, { ...answer, body: { ...answer.body, text: 'It **ticks**.' } }]);
  lines(line({ state: 'resting' }));
  await yes();
  expect(doing().slice(3).map(({ action }) => action)).toEqual([{ type: 'seen', chatId: side }, { type: 'archive', chatId: side, archived: true }]);
  await user.click(screen.getByRole('button', { name: 'Put into the message' }));
  await yes();
  expect(draftOf(chat).text).toBe('> What is it?\n>\n> It **ticks**.\n\n');
  expect(doing().map(({ action }) => action.type)).toContain('delete');
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Side question' })).toBeNull());
});

test('nothing is asked before it is known whether the agent can only read, and then it may do no more than that', async () => {
  let known!: () => void;
  const its = agent('scripted', 'Scripted');
  const all = agentsOf({ ...its, abilities: { ...its.abilities, permissions: ['read', 'ask', 'free'] } });
  coreOf({ [agentsAt]: () => new Promise((done) => (known = () => done(all))) });
  const user = await asked();
  await user.keyboard('{Enter}');
  expect(doing()).toHaveLength(0);
  expect(screen.getByRole('button', { name: 'Ask' }).getAttribute('aria-disabled')).toBe('true');
  expect(screen.getByText(/Looking for the agents/)).toBeTruthy();
  await acts(async () => known());
  expect(await screen.findByText(/It may only read/)).toBeTruthy();
  await user.keyboard('{Enter}');
  await yes();
  const side = (doing()[0]!.action as { newChatId: string }).newChatId;
  expect(doing().slice(2).map(({ action }) => action)).toMatchObject([{ type: 'change', chatId: side, options: { permission: 'read' } }, { type: 'send', chatId: side }]);
});

test('where the agents cannot be asked for it says why, and can be tried again', async () => {
  coreOf({ [agentsAt]: () => Response.json({ error: { code: 'broken', text: 'No room' } }, { status: 500 }) });
  const user = await asked();
  expect(await screen.findByText(/No room/)).toBeTruthy();
  expect(screen.queryByText(/Looking for the agents/)).toBeNull();
  coreOf({ [agentsAt]: agentsOf(agent('scripted', 'Scripted')) });
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(screen.queryByText(/No room/)).toBeNull());
  await user.type(screen.getByRole('textbox'), '{Enter}');
  expect(doing()[0]!.action.type).toBe('branch');
});

test('while the question is on its way nothing can be written that would be lost; where it does not arrive one goes on writing in it', async () => {
  const user = await asked();
  await user.keyboard('{Enter}');
  const field = screen.getByRole<HTMLTextAreaElement>('textbox');
  expect(field.readOnly).toBe(true);
  await user.type(field, ' And why?');
  expect(field.value).toBe('What is it?');
  await acts(async () => FakeSocket.last.says({ type: 'did', id: doing()[0]!.id, error: { code: 'cannot', text: 'No room' } }));
  expect(await screen.findByText(/No room/)).toBeTruthy();
  await user.type(field, ' And why?');
  expect(field.value).toBe('What is it? And why?');
});

test('Escape closes an empty side question and takes no words away; the cross does', async () => {
  const user = await asked();
  const field = screen.getByRole<HTMLTextAreaElement>('textbox');
  await user.type(field, '{Escape}');
  expect(field.value).toBe('What is it?');
  await user.clear(field);
  await user.type(field, '{Escape}');
  expect(screen.queryByRole('textbox')).toBeNull();
});

test('an agent that works can be asked beside, and after its answer once more in the same place', async () => {
  const its = agent('scripted', 'Scripted');
  coreOf({ [agentsAt]: agentsOf({ ...its, abilities: { ...its.abilities, permissions: ['read', 'free'] } }) });
  const user = await asked('working');
  await screen.findByText(/It may only read/);
  await user.keyboard('{Enter}');
  await yes();
  const sent = () => doing().map(({ action }) => action).filter((action) => action.type === 'send');
  const side = (doing()[0]!.action as { newChatId: string }).newChatId;
  const { it, line } = besides(side);
  const gives = () => acts(() => void FakeSocket.last.says({ type: 'rows', chatId: side, cursor: { epoch: 0, seq: 99 }, reset: true, items: it.rows }));
  const turn = it.turn();
  asksAs(it, 3);
  it.says('It ticks.');
  lines(line({ state: 'resting', archivedAt: 1 }));
  gives();
  expect(turn.body.how).toBe('done');

  const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Ask another question' });
  expect(field.value).toBe('');
  await user.type(field, 'And why?{Enter}');
  await yes();
  expect(sent()[1]).toMatchObject({ chatId: side, message: { text: 'And why?' }, beside: true });
  expect(doing().filter(({ action }) => action.type === 'branch')).toHaveLength(1);
  expect(screen.getByRole('heading', { name: 'And why?' })).toBeTruthy();
  expect(screen.getByText('It ticks.')).toBeTruthy();
  // Until that is answered nothing more goes out, but one may write it.
  await user.type(field, 'Then?{Enter}');
  expect(sent()).toHaveLength(2);
  expect(field.value).toBe('Then?');

  it.turn();
  asksAs(it, doing().findLastIndex(({ action }) => action.type === 'send'));
  it.says('So that one hears it.');
  gives();
  await user.click(screen.getByRole('button', { name: 'Put into the message' }));
  await yes();
  expect(draftOf(chat).text).toBe('> What is it?\n>\n> It ticks.\n\n> And why?\n>\n> So that one hears it.\n\n');
});

test('a picture that is pasted goes along with the question, and not into the message of the chat', async () => {
  // Nothing is uploaded: the picture stays on its way.
  vi.stubGlobal('XMLHttpRequest', class { upload = {}; open() {} setRequestHeader() {} send() {} });
  const user = await asked();
  writeDraft(besideBox(chat), (now) => ({ ...now, files: [{ path: '/files/a.png', name: 'a.png', mime: 'image/png', bytes: 3 }] }));
  await user.keyboard('{Enter}');
  await yes();
  expect(doing().map(({ action }) => action).find((action) => action.type === 'send')).toMatchObject({ message: { files: [{ name: 'a.png' }] } });
  expect(draftOf(besideBox(chat)).files).toEqual([]);
  fireEvent.paste(screen.getByRole('textbox'), { clipboardData: { files: [new File(['x'], 'b.png', { type: 'image/png' })], getData: () => '' } });
  expect(await screen.findByRole('list', { name: 'Files to send' })).toBeTruthy();
  expect(draftOf(chat).files).toEqual([]);
});

test('beside an agent at work that nothing holds back nothing is asked, and it says why', async () => {
  const its = agent('scripted', 'Scripted');
  coreOf({ [agentsAt]: agentsOf({ ...its, abilities: { ...its.abilities, permissions: ['free'] } }) });
  const user = await asked('working');
  expect(await screen.findByText(/The agent is at work/)).toBeTruthy();
  await user.keyboard('{Enter}');
  expect(doing()).toHaveLength(0);
});

/** The first question is on its way, or answered with `answer`. */
async function begun(answer?: string) {
  const its = agent('scripted', 'Scripted');
  coreOf({ [agentsAt]: agentsOf({ ...its, abilities: { ...its.abilities, permissions: ['read', 'free'] } }) });
  const user = await asked('working');
  await screen.findByText(/It may only read/);
  await user.keyboard('{Enter}');
  const side = (doing()[0]!.action as { newChatId: string }).newChatId;
  const { it, line } = besides(side);
  const gives = () => acts(() => void FakeSocket.last.says({ type: 'rows', chatId: side, cursor: { epoch: 0, seq: 99 }, reset: true, items: it.rows }));
  if (answer !== undefined) {
    await yes();
    it.turn();
    asksAs(it, 3);
    it.says(answer);
    lines(line({ state: 'resting', archivedAt: 1 }));
    gives();
  }
  return { user, side, it, line, gives };
}
const kinds = () => doing().map(({ action }) => action.type);

test('one that became a chat of its own elsewhere is not put away from here, nor deleted: the small chat closes', async () => {
  const { side, line } = await begun('It ticks.');
  const before = kinds().length;
  lines(line({ state: 'resting', archivedAt: null, isBeside: undefined }));
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Side question' })).toBeNull());
  expect(doing().slice(before).filter(({ action }) => 'chatId' in action && action.chatId === side)).toEqual([]);
});

test('a question that waits is not called answered: it says why, can be sent on or dropped, and no other one goes before it', async () => {
  const { user, side, line, gives, it } = await begun('It ticks.');
  const field = screen.getByRole<HTMLTextAreaElement>('textbox');
  await user.type(field, 'And why?{Enter}');
  await yes();
  const { message } = doing().at(-1)!.action as unknown as { message: { id: string; text: string; files: [] } };
  lines(line({ state: 'resting', archivedAt: null, queueHeld: true, queue: [message] }));
  gives();
  expect(screen.queryByText('The agent answered nothing')).toBeNull();
  expect(screen.getByText(/Held back/)).toBeTruthy();
  await user.type(field, 'Third{Enter}');
  expect(kinds().filter((kind) => kind === 'send')).toHaveLength(2);
  expect(kinds()).not.toContain('archive');
  await user.click(screen.getByRole('button', { name: 'Send them' }));
  expect(doing().at(-1)!.action).toEqual({ type: 'queue-go-on', chatId: side });
  await yes();

  const turn = it.turn({ how: 'failed', error: { code: 'limit', text: 'Limit' } });
  it.asks(message.text).itemId = message.id;
  lines(line({ state: 'resting', archivedAt: null, queueHeld: true, queue: [], goesOnAt: Date.now() + 3_600_000 }));
  gives();
  expect(turn.body.how).toBe('failed');
  expect(screen.getByText(/This chat goes on by itself at/)).toBeTruthy();
  expect(kinds()).not.toContain('archive');
  await user.click(screen.getByRole('button', { name: 'Drop' }));
  await yes();
  expect(kinds()).toContain('delete');
});

test('what is added while a question is on its way stays for the next one, and an upload that ends after closing writes nothing', async () => {
  const { user, side } = await begun();
  const box = besideBox(chat);
  const picture = { path: '/files/late.png', name: 'late.png', mime: 'image/png', bytes: 3 };
  await acts(async () => writeDraft(box, (now) => ({ ...now, files: [...now.files, picture] })));
  await user.click(screen.getByRole('button', { name: 'quote' }));
  await yes();
  expect(draftOf(box)).toMatchObject({ text: '', files: [picture] });
  expect(screen.getByText('another quote')).toBeTruthy();

  let ends!: () => void;
  vi.stubGlobal('XMLHttpRequest', class {
    upload = {}; status = 200; responseText = JSON.stringify(picture);
    addEventListener(_: string, done: () => void) { ends = done; }
    open() {} setRequestHeader() {} send() {} abort() {}
  });
  fireEvent.paste(screen.getByRole('textbox'), { clipboardData: { files: [new File(['x'], 'b.txt', { type: 'text/plain' })], getData: () => '' } });
  await waitFor(() => expect(ends).toBeTypeOf('function'));
  lines(chatLine(side, { isBeside: true, state: 'resting', cameFrom: { chatId: chat, title: 'Main', itemId: null }, archivedAt: 1 }));
  await user.click(screen.getByRole('button', { name: 'Close' }));
  await yes();
  lines(chatLine(side, { isBeside: true, state: 'resting', cameFrom: { chatId: chat, title: 'Main', itemId: null }, archivedAt: null, queueHeld: true, queue: [(doing().find(({ action }) => action.type === 'send')!.action as unknown as { message: never }).message] }));
  await yes();
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Side question' })).toBeNull());
  await acts(async () => ends());
  expect(draftOf(box)).toMatchObject({ text: '', files: [] });
});

test('a page that is loaded anew while the question goes out knows of it, and gives the words back where it never went', async () => {
  await begun();
  const stored = JSON.parse(localStorage.getItem(`cindertrack.aside.${chat}`)!);
  expect(stored).toMatchObject({ asked: null, going: { text: '> the clock\n\nWhat is it?' } });
  expect(draftOf(besideBox(chat)).text).toBe('What is it?');
  await acts(async () => FakeSocket.last.says({ type: 'did', id: doing()[0]!.id, error: { code: 'cannot', text: 'No room' } }));
  await screen.findByText(/No room/);
  expect(JSON.parse(localStorage.getItem(`cindertrack.aside.${chat}`)!)).toMatchObject({ asked: null, going: null, about: 'the clock' });
  expect(draftOf(besideBox(chat)).text).toBe('What is it?');
});

test('a question that never went out before the page was loaded anew is in the field again, and one that arrived is not asked twice', async () => {
  const going = { id: 'sent-before', text: 'Did it go?' };
  const kept = (name: string) => localStorage.setItem(`cindertrack.aside.${name}`, JSON.stringify({ about: '', chatId: `side-of-${name}`, asked: null, going }));
  kept(chat);
  writeDraft(besideBox(chat), () => ({ text: 'Did it go?', files: [] }));
  FakeSocket.last.greets([chatLine(chat)]);
  const first = render(<Host />);
  await waitFor(() => expect(JSON.parse(localStorage.getItem(`cindertrack.aside.${chat}`)!).going).toBeNull());
  expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('Did it go?');
  first.unmount();

  chat = `main-${++count}`;
  kept(chat);
  writeDraft(besideBox(chat), () => ({ text: 'Did it go?', files: [] }));
  const { it, line } = besides(`side-of-${chat}`);
  lines(chatLine(chat), line({ state: 'working' }));
  render(<Host />);
  it.turn({ how: 'running' });
  it.asks(going.text).itemId = going.id;
  await acts(async () => void FakeSocket.last.says({ type: 'rows', chatId: `side-of-${chat}`, cursor: { epoch: 0, seq: 9 }, reset: true, items: it.rows }));
  await waitFor(() => expect(JSON.parse(localStorage.getItem(`cindertrack.aside.${chat}`)!)).toMatchObject({ asked: going, going: null }));
  expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('');
  expect(kinds()).not.toContain('send');
});

test('older rows that cannot be loaded are asked for once, and then by hand', async () => {
  closeLive();
  const page = vi.fn(async () => { throw new Error('no'); });
  openLive({ open: openFake, page });
  const { user, side, it, line } = await begun();
  await yes();
  it.rows.splice(0, 3);
  it.turn();
  asksAs(it, 3);
  it.says('It ticks.');
  lines(line({ state: 'resting', archivedAt: 1 }));
  acts(() => void FakeSocket.last.says({ type: 'rows', chatId: side, cursor: { epoch: 0, seq: 99 }, reset: true, items: it.rows }));
  expect(await screen.findByText('Older messages could not be loaded')).toBeTruthy();
  expect(page).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(page).toHaveBeenCalledTimes(2));
});
