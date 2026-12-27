import { act as acts, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { UndoPlan } from '../../../protocol/talk.ts';
import { forgetAnswers } from '../../live/answers.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { Box } from '../composer.tsx';
import { draftOf, forgetDrafts, writeDraft } from '../draft.ts';
import { Transcript } from '../transcript.tsx';
import { writer } from './rows.ts';

let id = 0;
let chat = '';
let plan: UndoPlan | null = null;
beforeEach(async () => {
  await setLanguage('en');
  chat = `changed-${++id}`;
  plan = null;
  FakeSocket.all = [];
  sessionStorage.clear();
  localStorage.clear();
  vi.stubGlobal('fetch', async (where: string) => (plan && where.includes('/undo/') ? Response.json(plan) : Response.json({ error: { code: 'no-route', text: 'There is nothing here.' } }, { status: 404 })));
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

const page = () => <><Transcript chatId={chat} /><Box chatId={chat} /></>;
const note = () => screen.queryByRole('group', { name: 'Changing an earlier message' });
const did = () => FakeSocket.last.of('do').filter(({ action }) => action.type === 'go-back' || action.type === 'send');
const answers = (error?: { code: string; text: string }) => acts(async () => void FakeSocket.last.says({ type: 'did', id: did().at(-1)!.id, ...(error && { error }) }));

/** Two turns; the first is to be changed while a draft stands in the box. */
async function begins(more: { goal?: true } = {}) {
  const user = userEvent.setup();
  const it = writer();
  it.turn();
  const first = it.asks('Make it blue', { files: [{ path: '/f/a.png', name: 'a.png', mime: 'image/png', bytes: 3 }] });
  it.says('It is blue');
  it.turn();
  it.asks('And round');
  it.says('It is round');
  FakeSocket.last.greets([chatLine(chat, { adapter: 'claude' })]);
  const drawn = render(page());
  acts(() => void FakeSocket.last.says({ type: 'rows', chatId: chat, cursor: { epoch: 0, seq: it.rows.at(-1)!.lastSeq }, reset: true, items: it.rows }));
  acts(() => writeDraft(chat, () => ({ text: 'half a thought', files: [], ...more })));
  await user.click(screen.getAllByRole('button', { name: 'With this message' })[0]!);
  await user.click(screen.getByRole('menuitem', { name: 'Change and send again' }));
  return { user, first, drawn };
}

test('an earlier message comes into the box with its files; sent, the chat goes back to before it and on from there', async () => {
  const { user, first } = await begins();
  expect(draftOf(chat)).toMatchObject({ text: 'Make it blue', files: [{ name: 'a.png' }] });
  expect(note()!.textContent).toContain('and 1 message after it leave this chat');
  const field = screen.getByRole('combobox');
  await waitFor(() => expect(document.activeElement).toBe(field));
  await user.type(field, ', dark');
  await user.click(screen.getByRole('button', { name: 'Send' }));
  expect(did().map(({ action }) => action)).toEqual([{ type: 'go-back', chatId: chat, itemId: first.itemId, seen: expect.any(Number), files: false }]);
  await answers();
  expect(did()[1]!.action).toMatchObject({ type: 'send', message: { text: 'Make it blue, dark', files: [{ name: 'a.png' }] } });
  expect(note()).toBeNull();
  expect(draftOf(chat).text).toBe('half a thought');
});

test('refused, nothing is sent and the words are still there; left, the draft of before is back', async () => {
  const { user } = await begins();
  await user.click(screen.getByRole('button', { name: 'Send' }));
  await answers({ code: 'busy', text: 'The agent is at work.' });
  expect(did()).toHaveLength(1);
  expect(draftOf(chat)).toMatchObject({ text: 'Make it blue', files: [{ name: 'a.png' }] });
  expect(screen.getByRole('alert').textContent).toContain('The agent is at work.');
  await user.click(within(note()!).getByRole('button', { name: 'Leave it as it was' }));
  expect(note()).toBeNull();
  expect(draftOf(chat)).toMatchObject({ text: 'half a thought', files: [] });
});

test('words that were to become a goal still are when they come back into the box; the changed ones are none', async () => {
  const { user } = await begins({ goal: true });
  expect([draftOf(chat).text, draftOf(chat).goal]).toEqual(['Make it blue', undefined]);
  await user.click(within(note()!).getByRole('button', { name: 'Leave it as it was' }));
  expect(draftOf(chat)).toMatchObject({ text: 'half a thought', goal: true });
});

test('⌥ and Enter lead to no other chat while the change is on its way: a refusal is said here', async () => {
  const { user } = await begins();
  acts(() => void FakeSocket.last.says({ type: 'lists', whole: false, projects: [], chats: [chatLine('waits', { state: 'asking', since: 1 })], goals: [], gone: [] }));
  const before = location.pathname;
  await user.type(screen.getByRole('combobox'), '{Alt>}{Enter}{/Alt}');
  expect([did().map(({ action }) => action.type), location.pathname]).toEqual([['go-back'], before]);
  await answers({ code: 'busy', text: 'The agent is at work.' });
  expect(screen.getByRole('alert').textContent).toContain('The agent is at work.');
});

test('until the chat has gone back its words stand in the box and in this browser, and are sent once', async () => {
  const { user, drawn } = await begins();
  await user.click(screen.getByRole('button', { name: 'Send' }));
  const stored = () => JSON.parse(localStorage.getItem(`cindertrack.draft.${chat}`) ?? '{}').text;
  expect([screen.getByRole<HTMLTextAreaElement>('combobox').value, stored()]).toEqual(['Make it blue', 'Make it blue']);
  expect(screen.getByRole<HTMLTextAreaElement>('combobox').readOnly).toBe(true);
  // Away to another chat and back.
  drawn.unmount();
  render(page());
  await user.click(screen.getByRole('button', { name: 'Send' }));
  expect(did()).toHaveLength(1);
  await answers();
  expect(did().map(({ action }) => action.type)).toEqual(['go-back', 'send']);
  expect([note(), draftOf(chat).text]).toEqual([null, 'half a thought']);
});

test('a reload keeps that it is a change, not a new message', async () => {
  const { drawn } = await begins();
  expect(JSON.parse(localStorage.getItem(`cindertrack.changing.${chat}`)!)).toMatchObject({ before: { text: 'half a thought' } });
  drawn.unmount();
  render(page());
  expect(note()).toBeTruthy();
});

test('files go back only as they were seen, and one that others changed only when it is ticked', async () => {
  plan = {
    state: 'list', token: 'seen', left: [{ path: 'film.mov', why: 'large', size: 3e7 }],
    rows: [{ path: 'a.css', does: 'write', added: 1, removed: 2, ask: null }, { path: 'b.css', does: 'delete', added: null, removed: null, ask: 'others' }],
  };
  const { user, first } = await begins();
  await user.click(screen.getByRole('switch', { name: 'Files go back too' }));
  const box = await screen.findByRole('checkbox', { name: /b\.css/ });
  expect(note()!.textContent).toContain('film.mov');
  await user.click(box);
  await user.click(screen.getByRole('button', { name: 'Send' }));
  expect(did()[0]!.action).toEqual({ type: 'go-back', chatId: chat, itemId: first.itemId, seen: expect.any(Number), files: true, agreed: { token: 'seen', also: ['b.css'] } });
});

test.each<[string, UndoPlan]>([['it waits, and then goes by itself', { state: 'nothing', left: [] }], ['nothing is sent where they cannot go back', { state: 'none', why: 'no-repository' }]])('sent at once, while the files are still looked at: %s', async (_, found) => {
  let looked = () => {};
  vi.stubGlobal('fetch', (where: string) => (where.includes('/undo/') ? new Promise((done) => (looked = () => done(Response.json(found)))) : Promise.resolve(Response.json({ error: { code: 'no-route', text: '' } }, { status: 404 }))));
  const { user, first } = await begins();
  await user.click(screen.getByRole('switch', { name: 'Files go back too' }));
  await user.click(screen.getByRole('button', { name: 'Send' }));
  expect(did()).toEqual([]);
  await acts(async () => looked());
  if (found.state === 'nothing') return waitFor(() => expect(did()[0]!.action).toMatchObject({ type: 'go-back', chatId: chat, itemId: first.itemId, files: false }));
  expect((await screen.findByRole('alert')).textContent).toContain('not under Git');
  const field = screen.getByRole<HTMLTextAreaElement>('combobox');
  expect([did(), field.value !== '', field.readOnly]).toEqual([[], true, false]);
});

test('a reload keeps that the files go back too, with what was ticked, as long as they are as they were', async () => {
  const list = (token: string): UndoPlan => ({ state: 'list', token, left: [], rows: [{ path: 'b.css', does: 'delete', added: null, removed: null, ask: 'others' }] });
  plan = list('seen');
  const { user, first, drawn } = await begins();
  await user.click(screen.getByRole('switch', { name: 'Files go back too' }));
  await user.click(await screen.findByRole('checkbox', { name: /b\.css/ }));
  const stored = localStorage.getItem(`cindertrack.changing.${chat}`)!;
  drawn.unmount();
  // A page that has just been loaded knows only what is stored: so does one of a chat it has not shown yet.
  const loads = () => {
    chat = `changed-${++id}`;
    localStorage.setItem(`cindertrack.changing.${chat}`, stored);
    acts(() => writeDraft(chat, () => ({ text: 'Make it blue', files: [] })));
    acts(() => FakeSocket.last.greets([chatLine(chat, { adapter: 'claude' })]));
    return render(<Box chatId={chat} />);
  };
  const box = () => screen.findByRole<HTMLInputElement>('checkbox', { name: /b\.css/ });
  plan = list('others came');
  const other = loads();
  expect((await box()).checked, 'agreed to something else').toBe(false);
  other.unmount();

  plan = list('seen');
  loads();
  expect((await box()).checked).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Send' }));
  expect(did()[0]!.action).toMatchObject({ type: 'go-back', itemId: first.itemId, files: true, agreed: { token: 'seen', also: ['b.css'] } });
});

test('where files cannot go back it says why, and nothing is sent until they are left alone', async () => {
  plan = { state: 'none', why: 'no-repository' };
  const { user } = await begins();
  await user.click(screen.getByRole('switch', { name: 'Files go back too' }));
  expect((await screen.findByRole('alert')).textContent).toContain('not under Git');
  const send = screen.getByRole<HTMLButtonElement>('button', { name: 'Send' });
  expect(send.disabled).toBe(true);
  await user.click(screen.getByRole('switch', { name: 'Files go back too' }));
  expect(send.disabled).toBe(false);
});

test('the line broke after the chat had gone back with its files: the changed words can still be sent', async () => {
  plan = { state: 'list', token: 'seen', left: [], rows: [{ path: 'a.css', does: 'write', added: 1, removed: 2, ask: null }] };
  const { user, first } = await begins();
  await user.type(screen.getByRole('combobox'), ', dark');
  await user.click(screen.getByRole('switch', { name: 'Files go back too' }));
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(false));
  await user.click(screen.getByRole('button', { name: 'Send' }));
  // The core says so of a message that was taken back.
  vi.stubGlobal('fetch', async () => Response.json({ error: { code: 'no-row', text: 'This message is not in the chat.' } }, { status: 409 }));
  await answers({ code: 'cut-off', text: 'The connection broke.' });
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(false));
  await user.click(screen.getByRole('button', { name: 'Send' }));
  expect(did()[1]!.action).toEqual({ type: 'go-back', chatId: chat, itemId: first.itemId, seen: expect.any(Number), files: true });
  await answers();
  expect(did()[2]!.action).toMatchObject({ type: 'send', message: { text: 'Make it blue, dark' } });
});

test('changing a second message keeps what was written for the first one, beside what stood in the box', async () => {
  const { user } = await begins();
  // One with files has its menu twice, and the sheet of the layout hides one of them; here there are no sheets.
  const change = async (at: 0 | -1) => {
    await user.click(screen.getAllByRole('button', { name: 'With this message' }).at(at)!);
    await user.click(screen.getByRole('menuitem', { name: 'Change and send again' }));
  };
  // Nothing was written for it yet: then there is nothing to keep.
  await change(-1);
  await change(0);
  await user.type(screen.getByRole('combobox'), ', dark');
  await change(-1);
  expect(draftOf(chat).text).toBe('And round');
  await user.click(within(note()!).getByRole('button', { name: 'Leave it as it was' }));
  expect(draftOf(chat)).toMatchObject({ text: 'half a thought\n\nMake it blue, dark', files: [{ name: 'a.png' }] });
});
