import { mostAttached, type Ask } from '../../../protocol/events.ts';
import { fetchTalk } from '../../frame/pieces.tsx';
import { go, placeNow } from '../../frame/place.ts';
import { act as inReact, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { Attachments, useDrop } from '../attachments.tsx';

import type { Action, ChatLine } from '../../../protocol/wire.ts';
import type { Item } from '../../../protocol/items.ts';
import { forgetAnswers } from '../../live/answers.ts';
import { goalLine } from '../../goals/tests/help.ts';
import { lastNote } from '../../list/way-back.ts';
import { act } from '../../live/act.ts';
import { closeLive, here, openLive } from '../../live/here.ts';
import { Beside } from '../../live/on-screen.ts';
import { settings, values } from '../../settings/tests/help.ts';
import { FakeRequest, FakeSocket, openFake, row, words } from '../../live/tests/help.ts';
import { Asks } from '../ask-card.tsx';
import { forgetAnswered } from '../asks.ts';
import { Reopen } from '../../goals/reopen.tsx';
import { ChatPlaceContext } from '../chat-place.tsx';
import { Box, NewBox } from '../composer.tsx';
import { draftOf, forgetDrafts, writeDraft } from '../draft.ts';
import { ModelMenu } from '../model-menu.tsx';
import { fateOf, forgetRewrites, rewriteOf } from '../rewrite.ts';
import * as smallerOne from '../smaller.ts';
import { moment } from '../../words/words.ts';
import { agents, askRow, asks as asksOf, chat, chatId, opencode, plan } from './scenes.ts';

let answers: Record<string, unknown>;
let sent: { where: string; body: unknown }[];
const socket = () => FakeSocket.last;
const did = () => socket().of('do').map(({ action }) => action).filter(({ type }) => type !== 'draft' && type !== 'queue-hold');
const of = <T extends Action['type']>(type: T) => did().filter((action): action is Extract<Action, { type: T }> => action.type === type);
const project = { id: 'p', name: 'cindertrack', path: '/p', missing: false };
const lists = (line: ChatLine) => inReact(() => void socket().says({ type: 'lists', whole: true, projects: [project], chats: [line], goals: [], gone: [] }));
const rows = (...items: Item[]) => inReact(() => void socket().says({ type: 'rows', chatId, cursor: { epoch: 0, seq: 9 }, reset: false, items }));
const over = (name: string, more: object) => rows({ ...askRow(name), lastSeq: 8, body: { ...askRow(name).body, state: 'answered', ...more } } as ReturnType<typeof askRow>);
const answersDid = (at: number, error?: { code: string; text: string }) => inReact(async () => void socket().says({ type: 'did', id: socket().of('do').at(at)!.id, ...(error && { error }) }));

async function open(more: Partial<ChatLine> = {}, ...asks: Item[]) {
  socket().opens();
  render(<><Asks chatId={chatId} /><Box chatId={chatId} /></>);
  lists(chat(more));
  if (asks.length) rows(...asks);
  await waitFor(() => expect(screen.getAllByRole(asks.length ? 'heading' : 'combobox')).toBeTruthy());
  // The agents have been told of.
  await waitFor(() => expect(screen.queryAllByText(/Claude|Opus/).length + screen.queryAllByLabelText(/Claude/).length).toBeGreaterThan(0));
}
/** Another page, in the same browser. */
function anew(): void {
  cleanup();
  forgetAnswered();
  openLive({ open: openFake });
}
const field = () => screen.getByRole<HTMLTextAreaElement>('combobox');
/** The page of an agent in the sheet of models. */
const pageOf = (user: ReturnType<typeof userEvent.setup>, agent: string) => user.click(screen.getByRole('tab', { name: agent, hidden: true }));
const slider = () => screen.getByRole<HTMLInputElement>('slider', { hidden: true });
const slideTo = (at: number) => inReact(async () => void fireEvent.change(slider(), { target: { value: String(at) } }));
const lines = () => screen.getAllByRole('menuitemradio', { hidden: true }).map((one) => one.textContent!.trim());

// The queue comes with the talk, the sheet of models when it is first opened; from then on both are there at once, also for a test that runs alone.
beforeAll(async () => {
  await fetchTalk();
  openLive({ open: openFake });
  render(<ModelMenu agents={agents} agent={agents[0]} options={agents[0]!.start} beside="" onPick={() => {}} onChange={() => {}} />);
  await userEvent.click(screen.getByRole('button'));
  await screen.findByRole('searchbox');
  cleanup();
  closeLive();
});
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  forgetDrafts();
  forgetRewrites();
  forgetAnswers();
  forgetAnswered();
  FakeSocket.all = [];
  sent = [];
  answers = { '/api/agents': { agents, first: 'claude' }, '/api/plan': plan(), commands: { commands: [{ name: 'review', note: 'Read again', hint: null }] }, names: { hits: [{ path: 'src/ring.ts', kind: 'file' }, { path: 'src', kind: 'folder' }] } };
  vi.stubGlobal('fetch', async (where: string, init?: RequestInit) => {
    const { pathname } = new URL(where, 'http://x');
    if (init?.method === 'POST' && typeof init.body === 'string') {
      sent.push({ where, body: JSON.parse(init.body) });
      return answers[pathname] ? Response.json(answers[pathname]) : Response.json({ error: { code: 'x', text: 'No.' } }, { status: 400 });
    }
    if (init?.method === 'POST') {
      sent.push({ where, body: init.body });
      const file = init.body as File;
      return Response.json({ name: file.name, mime: file.type, path: `/data/files/${chatId}/kept.png`, bytes: file.size });
    }
    const answer = answers[pathname] ?? answers[pathname.split('/').at(-1)!];
    return answer ? Response.json(answer) : new Response('{}', { status: 404 });
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('XMLHttpRequest', FakeRequest);
  [FakeRequest.all, FakeRequest.holds] = [[], false];
  openLive({ open: openFake });
});
afterEach(() => {
  cleanup();
  closeLive();
  vi.unstubAllGlobals();
});

test('Enter sends once, however often it is pressed, and the box is empty at once', async () => {
  const user = userEvent.setup();
  await open();
  await user.type(field(), 'Measure{Shift>}{Enter}{/Shift}seven pages');
  fireEvent.keyDown(field(), { key: 'Enter' });
  fireEvent.keyDown(field(), { key: 'Enter' });
  await user.click(screen.getByRole('button', { name: 'Send' }));
  expect(of('send').map(({ message }) => message.text)).toEqual(['Measure\nseven pages']);
  expect(field().value).toBe('');
});

test('a press beside the words of the box goes into its field', async () => {
  await open();
  field().blur();
  fireEvent.click(field().closest('.top')!);
  expect(document.activeElement).toBe(field());
});

test('nothing goes while an input method composes', async () => {
  await open();
  inReact(() => writeDraft(chatId, () => ({ text: 'tieng', files: [] })));
  fireEvent.keyDown(field(), { key: 'Enter', isComposing: true });
  fireEvent.keyDown(field(), { key: 'Enter', keyCode: 229 });
  expect(did()).toEqual([]);
});

test('while the agent works: Enter goes into the turn, with ⌘ it is read at once, a command waits its turn, Escape stops', async () => {
  const user = userEvent.setup();
  await open({ state: 'working' });
  await user.type(field(), 'soon{Enter}');
  await user.type(field(), 'now{Meta>}{Enter}{/Meta}');
  await user.type(field(), '/review main{Meta>}{Enter}{/Meta}');
  expect(did().map((action) => [action.type, 'message' in action && action.message.text, 'now' in action])).toEqual([['steer', 'soon', false], ['steer', 'now', true], ['send', '/review main', false]]);
  expect(screen.queryByRole('button', { name: 'Send into this turn' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Stop' }));
  await user.type(field(), 'x{Escape}');
  expect(of('stop')).toHaveLength(2);
  expect(screen.getByRole('button', { name: 'Send into this turn' })).toBeTruthy();
});

test('behind the plus a message goes at once, or once the turn is over: what a phone has no key for', async () => {
  const user = userEvent.setup();
  await open({ state: 'working' });
  for (const [text, way] of [['a', 'Send once this turn is over'], ['b', /^Read it now/]] as const) {
    await user.type(field(), text);
    await user.click(screen.getByRole('button', { name: 'Add to the message' }));
    await user.click(screen.getByRole('menuitem', { name: way }));
  }
  expect(did()).toMatchObject([{ type: 'send', message: { text: 'a' } }, { type: 'steer', message: { text: 'b' }, now: true }]);
});

test('what the agent has already is told apart from what waits: it can be hurried and taken back, and no more', async () => {
  const user = userEvent.setup();
  const [read, after, command] = [waits('read soon', { id: 'm-given' }), waits('afterwards', { id: 'm-after' }), waits('/review', { id: 'm-command' })];
  await open({ state: 'working', queue: [read, after, command], given: ['m-given'] });
  const line = (text: string) => within(screen.getByText(text).closest('li')!);
  expect(line('read soon').getByText('read at its next step')).toBeTruthy();
  expect(line('afterwards').getByText('once this turn is over')).toBeTruthy();
  expect(line('read soon').queryByRole('button', { name: 'Edit, move, take back' })).toBeNull();
  expect(line('/review').queryByRole('button', { name: 'Into this turn' })).toBeNull();
  await user.click(line('read soon').getByRole('button', { name: /^Read it now/ }));
  await user.click(line('afterwards').getByRole('button', { name: 'Into this turn' }));
  await user.click(field());
  await user.keyboard('{Meta>}{Enter}{/Meta}');
  screen.getByText('afterwards').closest('li')!.focus();
  await user.keyboard('{Alt>}{ArrowUp}{/Alt}');
  expect(did()).toEqual([
    { type: 'steer', chatId, message: read, now: true }, { type: 'steer', chatId, message: after }, { type: 'steer', chatId, message: read, now: true },
  ]);
  await user.click(line('read soon').getByRole('button', { name: 'Take back into the box' }));
  expect(of('queue-take-back')).toEqual([{ type: 'queue-take-back', chatId, messageId: 'm-given' }]);
});

test('all that waits goes into the turn in its order; one that is deleted can be had again', async () => {
  const user = userEvent.setup();
  await open({ state: 'working', queue: ['one', '/review', 'two'].map((text) => waits(text, { id: `m-${text}` })) });
  const more = (at: number) => screen.getAllByRole('button', { name: 'Edit, move, take back' })[at]!;
  await user.click(more(0));
  await user.click(screen.getByRole('menuitem', { name: 'All into this turn' }));
  await answersDid(-1);
  await waitFor(() => expect(of('steer').map(({ message }) => message.text)).toEqual(['one', 'two']));
  await user.click(more(1));
  await user.click(screen.getByRole('menuitem', { name: 'Delete' }));
  await answersDid(-1);
  await waitFor(() => expect(lastNote()?.text).toBe('Message deleted'));
  expect(draftOf(chatId).text).toBe('');
  await inReact(() => lastNote()!.back!());
  expect(draftOf(chatId).text).toBe('/review');
});

test('what is written while the line is away waits in sight, until the line is back', async () => {
  const user = userEvent.setup();
  await open({ state: 'working' });
  await user.type(field(), 'later{Enter}');
  expect(screen.queryByText('Goes by itself once the connection is back')).toBeNull();
  inReact(() => socket().close());
  expect(await screen.findByText('Goes by itself once the connection is back')).toBeTruthy();
  expect(screen.getByText('later')).toBeTruthy();
});

test('every message written without a line waits in sight, also of a chat at rest, is taken back, and only what is left goes, once', async () => {
  const user = userEvent.setup();
  await open();
  inReact(() => socket().close());
  await user.type(field(), 'first{Enter}');
  await user.type(field(), 'second{Enter}');
  expect(screen.getAllByText('Goes by itself once the connection is back')).toHaveLength(2);
  await user.click(within(screen.getByText('first').closest('li')!).getByRole('button', { name: 'Take back into the box' }));
  expect([field().value, screen.getAllByText('Goes by itself once the connection is back').length]).toEqual(['first', 1]);
  inReact(() => void window.dispatchEvent(new Event('focus')));
  inReact(() => void socket().greets([chat()]));
  expect(of('send').map(({ message }) => message.text)).toEqual(['second']);

  // One that a line has carried may have come through: only the core can give it back.
  inReact(() => socket().close());
  await user.click(within(screen.getByText('second').closest('li')!).getByRole('button', { name: 'Take back into the box' }));
  expect([field().value, !!screen.getByText('second')]).toEqual(['first', true]);
});

test('waiting messages are changed, moved and taken back by keyboard', async () => {
  const user = userEvent.setup();
  const queue = ['one', 'two', 'three'].map((text) => ({ id: `m-${text}`, text, files: [] }));
  await open({ state: 'working', queue });
  await user.click(field());
  await user.keyboard('{ArrowUp}');
  expect(document.activeElement!.textContent).toContain('three');
  await user.keyboard('{Alt>}{ArrowUp}{/Alt}{ArrowUp}{Enter}');
  const edit = document.activeElement as HTMLTextAreaElement;
  expect(edit.value).toBe('two');
  await user.keyboard(' more{Enter}');
  expect(did()).toEqual([
    { type: 'queue-move', chatId, messageId: 'm-three', to: 1 },
    { type: 'queue-change', chatId, messageId: 'm-two', text: 'two more' },
  ]);
  expect(document.activeElement!.textContent).toContain('two');
  await user.keyboard('{Delete}');
  // Only when the core has let go of it, and before what was written since.
  expect(draftOf(chatId).text).toBe('');
  inReact(() => writeDraft(chatId, () => ({ text: 'since', files: [] })));
  await answersDid(-1);
  expect(draftOf(chatId).text).toBe('two\n\nsince');
  await waitFor(() => expect(document.activeElement).toBe(field()));
});

test('a waiting message that was emptied cannot be saved so, and does not close as if it were', async () => {
  const user = userEvent.setup();
  await open({ state: 'working', queue: [{ id: 'm-one', text: 'one', files: [] }] });
  await user.click(field());
  await user.keyboard('{ArrowUp}{Enter}{Backspace}{Backspace}{Backspace}{Enter}');
  expect(document.querySelector<HTMLTextAreaElement>('.queue textarea')!.value).toBe('');
  expect(did()).toEqual([]);
  expect(screen.getByRole('button', { name: 'Save' }).getAttribute('aria-disabled')).toBe('true');
});

test('a waiting message whose change does not get through has the new words in its field again', async () => {
  const user = userEvent.setup();
  await open({ state: 'working', queue: [{ id: 'm-one', text: 'one', files: [] }] });
  await user.click(field());
  await user.keyboard('{ArrowUp}{Enter} more{Enter}');
  expect(of('queue-change')).toHaveLength(1);
  await inReact(async () => FakeSocket.last.close());
  expect(screen.getByDisplayValue('one more')).toBeTruthy();
  expect(screen.getByText(/The connection broke before/)).toBeTruthy();
});

const holds = () => socket().of('do').map(({ action }) => action).filter((action) => action.type === 'queue-hold').map(({ messageId, held }) => [messageId, held]);
const waits = (text: string, more: object = {}) => ({ id: 'm1', text, files: [], ...more });
/** Opens the one that waits and writes these words into it. */
function rewrites(text: string): HTMLTextAreaElement {
  fireEvent.keyDown(document.querySelector('.queue li')!, { key: 'Enter' });
  const edit = document.querySelector<HTMLTextAreaElement>('.queue textarea')!;
  fireEvent.change(edit, { target: { value: text } });
  return edit;
}
const moved = /Your words are kept in the message box/;

test('while a waiting message is changed the core holds it; if it goes all the same, the new words come into the box', async () => {
  await open({ state: 'working', queue: [waits('Delete the old backups')] });
  rewrites('Only LIST them');
  expect(holds()).toEqual([['m1', true]]);
  lists(chat({ state: 'resting', queue: [waits('Delete the old backups', { changing: rewriteOf(chatId)!.by })] }));
  expect(document.querySelector<HTMLTextAreaElement>('.queue textarea')!.value).toBe('Only LIST them');
  inReact(() => writeDraft(chatId, () => ({ text: 'since', files: [] })));
  lists(chat({ state: 'working', queue: [] }));
  expect(field().value).toBe('Only LIST them\n\nsince');
  expect(screen.getByRole('alert').textContent).toMatch(moved);
  expect(rewriteOf(chatId)).toBeNull();
});

test('saved a moment too late, the words come into the box; refused for another reason, they are in their field', async () => {
  await open({ state: 'working', queue: [waits('Delete the old backups')] });
  const edit = rewrites('Only LIST them');
  fireEvent.keyDown(edit, { key: 'Enter' });
  await answersDid(-1, { code: 'failed', text: 'The disk is full.' });
  expect(document.querySelector<HTMLTextAreaElement>('.queue textarea')!.value).toBe('Only LIST them');
  fireEvent.keyDown(document.querySelector('.queue textarea')!, { key: 'Enter' });
  await answersDid(-1, { code: 'not-waiting', text: 'It was sent already.' });
  expect(field().value).toBe('Only LIST them');
  expect(screen.getByRole('alert').textContent).toMatch(moved);
});

test('saved in time it is over, also when the list tells of it before the answer; cancelled, the core may send it', async () => {
  await open({ state: 'working', queue: [waits('one')] });
  fireEvent.keyDown(rewrites('two'), { key: 'Enter' });
  lists(chat({ state: 'working', queue: [] }));
  await answersDid(-1);
  expect([rewriteOf(chatId), field().value]).toEqual([null, '']);
  lists(chat({ state: 'working', queue: [waits('one')] }));
  fireEvent.keyDown(rewrites('three'), { key: 'Escape' });
  expect(holds().at(-1)).toEqual(['m1', false]);
  expect([rewriteOf(chatId), field().value, document.querySelector('.queue textarea')]).toEqual([null, '', null]);
});

test('while one is being saved another is opened: the late answer takes nothing from it, and a refusal brings the words of the first into the box', async () => {
  await open({ state: 'working', queue: [waits('one'), { id: 'm2', text: 'second', files: [] }] });
  const second = () => document.querySelector<HTMLTextAreaElement>('.queue textarea');
  const at = () => socket().of('do').findLastIndex(({ action }) => action.type === 'queue-change');
  for (const error of [undefined, { code: 'failed', text: 'The disk is full.' }]) {
    fireEvent.keyDown(rewrites('one, better'), { key: 'Enter' });
    fireEvent.keyDown(document.querySelectorAll('.queue li')[1]!, { key: 'Enter' });
    fireEvent.change(second()!, { target: { value: 'second, better' } });
    await answersDid(at(), error);
    expect([second()?.value, field().value]).toEqual(['second, better', error ? 'one, better' : '']);
    fireEvent.keyDown(second()!, { key: 'Escape' });
  }
});

test('the words outlive the page: the message waits still and its field is open again, or it is gone and they are in the box', async () => {
  await open({ state: 'working', queue: [waits('one')] });
  rewrites('one, and a half');
  const { by } = rewriteOf(chatId)!;
  /** `tab`: in the same one, as after a reload; else that one was closed. */
  async function comesBack(queue: ChatLine['queue'], isSameTab: boolean): Promise<void> {
    const stored = localStorage.getItem(`cindertrack.rewrite.${chatId}`)!;
    closeLive();
    forgetRewrites();
    localStorage.setItem(`cindertrack.rewrite.${chatId}`, isSameTab ? stored : stored.replace(by, 'a closed tab'));
    anew();
    await open({ state: 'working', queue });
  }
  const text = () => document.querySelector<HTMLTextAreaElement>('.queue textarea')?.value;
  await comesBack([waits('one', { changing: by })], true);
  expect([text(), holds().at(-1)]).toEqual(['one, and a half', ['m1', true]]);
  await comesBack([waits('one', { changing: 'a closed tab' })], false);
  expect([text(), screen.queryByText('being changed on another page') !== null]).toEqual([undefined, true]);
  lists(chat({ state: 'working', queue: [waits('one')] }));
  expect(text()).toBe('one, and a half');
  await comesBack([], false);
  expect(field().value).toBe('one, and a half');
  expect(screen.getByRole('alert').textContent).toMatch(moved);
});

test('one that is changed on another page says so, and can be neither changed nor sent into the turn', async () => {
  const user = userEvent.setup();
  await open({ state: 'working', queue: [waits('one', { changing: 'phone' })] });
  expect(screen.getByText('being changed on another page')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Send into this turn' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Edit, move, take back' }));
  expect(screen.queryByRole('menuitem', { name: /^Edit/ })).toBeNull();
  expect(screen.getByRole('menuitem', { name: 'Take back into the box' })).toBeTruthy();
  const one = { id: 'm1', by: 'me', was: 'one', text: 'two' };
  expect([fateOf(one, waits('one', { changing: 'phone' })), fateOf(one, waits('changed there')), fateOf(one, waits('two'))]).toEqual(['lost', 'lost', 'saved']);
});

test('a message goes at a time, or when the plan begins anew, and stands with it among the waiting', async () => {
  const user = userEvent.setup();
  await open();
  await user.type(field(), 'later on');
  await user.click(screen.getByRole('button', { name: 'Add to the message' }));
  await user.click(screen.getByRole('menuitem', { name: 'Send at another time' }));
  await user.click(await screen.findByRole('menuitem', { name: /When the 5-hour plan begins anew/ }));
  const { resetsAt } = plan().agents[0]!.meters[0]!;
  const { message } = of('send')[0]!;
  expect(message).toMatchObject({ text: 'later on', later: { plan: true } });
  expect(Math.abs(message.later!.at - resetsAt! - 60_000)).toBeLessThan(5000);

  lists(chat({ queue: [message, { id: 'n', text: 'in its turn', files: [] }] }));
  await user.click(screen.getByRole('button', { name: /^new plan/ }));
  await user.click(screen.getByRole('menuitem', { name: 'Send as soon as its turn comes' }));
  expect(of('queue-later')).toEqual([{ type: 'queue-later', chatId, messageId: message.id, later: null }]);
  await user.click(screen.getAllByRole('button', { name: 'Edit, move, take back' })[1]!);
  await user.click(screen.getByRole('menuitem', { name: /Send: In the morning/ }));
  expect(of('queue-later')[1]!.later!.at).toBeGreaterThan(Date.now());
});

test('waiting messages are joined, and split where the caret stands', async () => {
  const user = userEvent.setup();
  await open({ queue: ['one', 'two three', '/review'].map((text) => ({ id: `m-${text}`, text, files: [] })), queueHeld: true });
  await user.click(screen.getAllByRole('button', { name: 'Edit, move, take back' })[2]!);
  expect(screen.queryByRole('menuitem', { name: 'Join with the one above' })).toBeNull();
  await user.keyboard('{Escape}');
  await user.click(screen.getAllByRole('button', { name: 'Edit, move, take back' })[1]!);
  await user.click(screen.getByRole('menuitem', { name: 'Join with the one above' }));
  screen.getByText('two three').closest('li')!.focus();
  await user.keyboard('{Enter}');
  const edit = document.activeElement as HTMLTextAreaElement;
  expect(screen.queryByRole('button', { name: 'Split at the caret' })).toBeNull();
  expect(edit.value).toBe('two three');
  edit.setSelectionRange(4, 4);
  fireEvent.keyUp(edit, { key: 'ArrowLeft' });
  await user.click(screen.getByRole('button', { name: 'Split at the caret' }));
  expect(did()).toMatchObject([
    { type: 'queue-join', messageId: 'm-two three' }, { type: 'queue-split', messageId: 'm-two three', texts: ['two ', 'three'], newId: expect.stringMatching(/^[a-z0-9]{12}$/) },
  ]);
});

test('a message that was on its way already does not come back, and it is said', async () => {
  const user = userEvent.setup();
  await open({ queue: [{ id: 'm', text: 'gone', files: [] }], queueHeld: true });
  await user.click(screen.getByRole('button', { name: 'Send them' }));
  expect(did()).toEqual([{ type: 'queue-go-on', chatId }]);
  await user.click(field());
  await user.keyboard('{ArrowUp}{Delete}');
  await answersDid(-1, { code: 'not-waiting', text: 'It is on its way.' });
  expect(draftOf(chatId).text).toBe('');
  expect(screen.getByRole('alert').textContent).toContain('It is on its way.');
});

const goOnThen = 'Go on at that time';
/** Claude's plan is used up until `until`, null: nobody knows. `held`: that stopped this chat. */
const usedUp = (until: number | null, held = true) => {
  const { agents: [claude, ...others] } = plan();
  return { agents: [{ ...claude!, meters: [{ ...claude!.meters[0]!, share: 1, blocked: true, resetsAt: until }], held: held ? [{ chatId, until }] : [] }, ...others] };
};

test('when the plan is used up the box says when it can be used again; a chat it stopped goes on then only once somebody says so, and until they take it back', async () => {
  const user = userEvent.setup();
  const until = Date.now() + 2 * 3_600_000;
  answers['/api/plan'] = usedUp(until);
  const queue = [{ id: 'm', text: 'And the footer', files: [] }];
  const held = () => [screen.queryByText(/^Held back/), screen.queryByRole('button', { name: 'Send them' })].map(Boolean);
  await open({ queueHeld: true, queue });
  expect(screen.getByText(`Claude has reached its limit. It can be used again at ${moment(until)}.`)).toBeTruthy();
  expect(held()).toEqual([true, true]);
  await user.click(screen.getByRole('button', { name: goOnThen }));
  expect(did()).toEqual([{ type: 'go-on-after-limit', chatId, on: true }]);
  await answersDid(-1);
  lists(chat({ queueHeld: true, queue, goesOnAt: until + 60_000 }));
  expect(screen.getByText(`Claude has reached its limit. This chat goes on by itself at ${moment(until + 60_000)}.`)).toBeTruthy();
  expect([screen.getByText('And the footer') !== null, ...held()], 'what waits goes then by itself').toEqual([true, false, false]);
  expect(screen.queryByRole('button', { name: goOnThen })).toBeNull();
  const neverMind = screen.getByRole('button', { name: 'Never mind' });
  await user.click(neverMind);
  expect(did().length, 'the second press of two in a row lands here').toBe(1);
  await waitFor(() => expect(neverMind.getAttribute('aria-disabled')).toBeNull());
  await user.click(neverMind);
  expect(did().slice(1)).toEqual([{ type: 'go-on-after-limit', chatId, on: false }]);
});

test('there is no such button where nothing would go on then', async () => {
  const until = Date.now() + 2 * 3_600_000;
  for (const [answer, more, says] of [
    [usedUp(until, false), {}, /can be used again/],
    [usedUp(null), { queueHeld: true }, /Nobody knows until when/],
    // Its parent decides what becomes of the rest.
    [usedUp(until), { queueHeld: true, parentChatId: 'other', helper: { name: 'x' } as ChatLine['helper'] }, /can be used again/],
  ] as const) {
    answers['/api/plan'] = answer;
    await open(more);
    expect(await screen.findByText(says)).toBeTruthy();
    expect(screen.queryByRole('button', { name: goOnThen })).toBeNull();
    anew();
    forgetAnswers();
  }
});

test('in the minute between the end of the limit and going on, the box still says that it goes on', async () => {
  await open({ queueHeld: true, goesOnAt: Date.now() + 30_000 });
  expect(screen.getByText(/This chat goes on by itself at/)).toBeTruthy();
});

test('a message the core refuses stands there with its reason and comes back into the box', async () => {
  const user = userEvent.setup();
  await open();
  await user.type(field(), 'hello{Enter}');
  await answersDid(-1, { code: 'cannot', text: 'No such mode.' });
  expect(screen.getByText('No such mode.')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Take back into the box' }));
  expect(field().value).toBe('hello');
  expect(screen.queryByText('No such mode.')).toBeNull();
});

test('of two chats side by side a dropped file goes to the one it is dropped on', async () => {
  const page = ['c', 'other'].map((id) => Object.assign(document.createElement('div'), { id: `of-${id}` }));
  page.forEach((it, at) => it.setAttribute('data-chat', ['c', 'other'][at]!));
  document.body.append(...page);
  const [mine, other] = [vi.fn(), vi.fn()];
  const Both = () => <>{useDrop(mine, 'c')}{useDrop(other, 'other')}</>;
  render(<Both />);
  const files = [new File(['x'], 'a.txt')];
  for (const at of [page[1]!, page[0]!, document.body]) fireEvent.drop(at, { dataTransfer: { types: ['Files'], files } });
  expect([mine.mock.calls.length, other.mock.calls.length]).toEqual([2, 1]);
  for (const it of page) it.remove();
});

test('a subagent in the panel takes only the files that are dropped on it', async () => {
  const panel = Object.assign(document.createElement('div'), { id: 'its-panel' });
  panel.setAttribute('data-chat', 'fox');
  document.body.append(panel);
  const [talk, its] = [vi.fn(), vi.fn()];
  const Its = () => <>{useDrop(its, 'fox')}</>;
  const Talk = () => <>{useDrop(talk, 'c')}</>;
  // It was there first, so it hears of each file first.
  render(<><Beside value><Its /></Beside><Talk /></>);
  const files = [new File(['x'], 'a.txt')];
  for (const at of [panel, document.body]) fireEvent.drop(at, { dataTransfer: { types: ['Files'], files } });
  expect([talk.mock.calls.length, its.mock.calls.length]).toEqual([1, 1]);
  panel.remove();
});

test('pictures come by paste and by drop, each can be taken away, and they go with the message', async () => {
  const user = userEvent.setup();
  await open();
  const picture = new File(['x'], 'café screen.png', { type: 'image/png' });
  fireEvent.paste(field(), { clipboardData: { getData: () => '', files: [picture] } });
  await waitFor(() => expect(screen.getByRole('img', { name: 'café screen.png' })).toBeTruthy());
  expect(screen.queryByText('café screen.png')).toBeNull();
  expect(sent[0]!.where).toBe(`/api/chats/${chatId}/files?${new URLSearchParams({ name: 'café screen.png', mime: 'image/png' })}`);
  await user.click(screen.getByRole('button', { name: 'Remove café screen.png' }));
  expect(screen.queryByRole('img', { name: 'café screen.png' })).toBeNull();

  const large = new File([new Uint8Array(mostAttached.bytes + 1)], 'film.mov');
  fireEvent.drop(document.body, { dataTransfer: { types: ['Files'], files: [picture, large] } });
  await waitFor(() => expect(screen.getByRole('img', { name: 'café screen.png' })).toBeTruthy());
  expect(screen.getByRole('alert').textContent).toMatch(/^over 12\sMB$/);
  // It would go without the file, and nobody would see that.
  expect(screen.getByText(/^One file cannot go along/)).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Leave out' }));
  await user.click(screen.getByRole('button', { name: 'Send' }));
  expect(of('send')[0]!.message.files.map(({ name }) => name)).toEqual(['café screen.png']);
});

test('a picture that did not get there holds the message back, and goes by itself when the line is there again', async () => {
  const user = userEvent.setup();
  await open();
  const real = fetch;
  vi.stubGlobal('fetch', async (where: string, init?: RequestInit) => (init?.method === 'POST' ? Promise.reject(new TypeError('Load failed')) : real(where, init)));
  await user.type(field(), 'See this picture');
  fireEvent.paste(field(), { clipboardData: { getData: () => '', files: [new File(['x'], 'invoice.png', { type: 'image/png' })] } });
  await screen.findByText('not uploaded');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(true);
  vi.stubGlobal('fetch', real);
  inReact(() => socket().close());
  inReact(() => here().connection.connect());
  inReact(() => void socket().opens());
  lists(chat());
  await waitFor(() => expect(screen.getByRole('img', { name: 'invoice.png' })).toBeTruthy());
});

test('while a file goes the box says how much has gone and what it waits for, and one taken away stops going', async () => {
  const user = userEvent.setup();
  await open();
  FakeRequest.holds = true;
  fireEvent.paste(field(), { clipboardData: { getData: () => '', files: ['a.pdf', 'b.pdf'].map((name) => new File(['x'], name)) } });
  await waitFor(() => expect(FakeRequest.all).toHaveLength(2));
  const [first, second] = FakeRequest.all;
  inReact(() => first!.upload.onprogress!({ loaded: 3, total: 10 }));
  expect(screen.getByText(/^uploading, 30\s?%$/)).toBeTruthy();
  expect(screen.getByText('Can be sent when all files are uploaded')).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Remove b.pdf' }));
  expect(second!.isAborted).toBe(true);
  await inReact(async () => first!.goOn());
  await waitFor(() => expect(screen.queryByText('Can be sent when all files are uploaded')).toBeNull());
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(false);
});

const plus = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Add to the message' }));
const entry = (name: string) => screen.getAllByRole('menuitem').find((one) => one.querySelector('bdi')!.textContent === name);
const inMenu = () => screen.getAllByRole('menuitem').map((one) => [one.querySelector('bdi')!.textContent, one.getAttribute('aria-disabled') ? one.querySelector('small')!.textContent : null]);

test('behind the plus: what goes with the message, when it goes, and what the agent knows; what cannot be done now says why', async () => {
  const user = userEvent.setup();
  answers['/api/asides'] = { asides: [] };
  await open();
  await plus(user);
  expect(inMenu()).toEqual([
    ['Add files or pictures', null], ['Add a folder…', null], ['Make it a goal', null], ['Commands and skills', null], ['Tools and plugins…', null],
    ['Send at another time', 'nothing written yet'], ['Run on a schedule…', null], ['Put this draft aside', 'nothing written yet'],
    ['Context', null], ['Go on in a fresh session', null], ['Clear the context', null],
  ]);
  expect(entry('Context')!.querySelector('small')!.textContent).toMatch(/^43\s?%, 86.*tokens$/);
  await user.click(entry('Put this draft aside')!);
  expect([sent.filter(({ where }) => where === '/api/asides'), entry('Context') !== undefined], 'nothing is done, and it stays open').toEqual([[], true]);
  await user.click(entry('Context')!);
  expect(screen.getByText('Context: 86,000 of 200,000 tokens')).toBeTruthy();

  lists(chat({ state: 'working', context: null }));
  await plus(user);
  expect(entry('Context')).toBeUndefined();
  expect(inMenu().slice(-2)).toEqual([['Go on in a fresh session', 'once this turn is over'], ['Clear the context', 'once this turn is over']]);
  await user.keyboard('{Escape}');
  lists(chat({ background: [{ id: 'b', kind: 'command', title: 'npm run dev', since: 1, canStop: true }] }));
  expect(inMenu()).toContainEqual(['Clear the context', 'something runs in the background']);
  lists(chat({ parentChatId: 'other', helper: { name: 'x' } as ChatLine['helper'] }));
  expect(entry('Clear the context'), 'a helper is its parent\'s').toBeUndefined();
});

test('what is written becomes a goal: the box says so until it is sent, and the way back is there', async () => {
  const user = userEvent.setup();
  answers[`/api/chats/${chatId}/goals`] = { level: 'plain', used: null, cap: null };
  await open();
  const choose = async () => {
    await plus(user);
    await user.click(entry('Make it a goal')!);
  };
  await choose();
  expect(await screen.findByText("This chat goes to Frugal: the project's tests run before the merge, and no subagents are called")).toBeTruthy();
  expect(document.activeElement).toBe(field());
  await user.click(screen.getByRole('button', { name: 'Remove Goal' }));
  expect([screen.queryByText('Goal'), document.activeElement]).toEqual([null, field()]);
  await choose();
  await user.type(field(), 'Mend the cart');
  await plus(user);
  expect(inMenu().find(([name]) => name === 'Send at another time')![1]).toBe('a goal begins at once');
  await user.keyboard('{Escape}');
  await user.type(field(), '{Enter}');
  expect(of('send')).toMatchObject([{ message: { text: 'Mend the cart' }, goal: true }]);
  expect(screen.queryByText('Goal')).toBeNull();

  // Refused, it is still to become one, whichever way it goes again.
  await answersDid(-1, { code: 'busy', text: 'The agent is at work.' });
  await user.click(screen.getByRole('button', { name: 'Take back into the box' }));
  expect(draftOf(chatId)).toMatchObject({ text: 'Mend the cart', goal: true });
  expect(await screen.findByText('Goal')).toBeTruthy();
});

test('that the words become a goal holds while the core keeps them, and ends when they went elsewhere', async () => {
  const user = userEvent.setup();
  await open();
  await plus(user);
  await user.click(entry('Make it a goal')!);
  await user.type(field(), 'Mend');
  await waitFor(() => expect(socket().of('do').some(({ action }) => action.type === 'draft')).toBe(true));
  const keeps = async (draft: ChatLine['draft']) => {
    await answersDid(-1);
    lists(chat({ draft }));
    return [field().value, screen.queryByText('Goal') !== null];
  };
  expect(await keeps({ text: 'Mend', files: [], at: 5 })).toEqual(['Mend', true]);
  await user.clear(field());
  await waitFor(() => expect(socket().of('do').at(-1)!.action).toMatchObject({ type: 'draft', text: '' }));
  expect(await keeps(null)).toEqual(['', true]);
  // Written on the phone, and sent from there.
  expect(await keeps({ text: 'More', files: [], at: 9 })).toEqual(['More', true]);
  expect(await keeps(null)).toEqual(['', false]);
});

const ended = (more: Partial<ReturnType<typeof goalLine>> = {}) => goalLine('g-1', { title: 'The cart', state: 'done', leadChatId: chatId, round: 1, ...more });
const tellsGoals = (...goals: ReturnType<typeof goalLine>[]) => inReact(() => void socket().says({ type: 'lists', whole: true, projects: [project], chats: [chat({})], goals, gone: [] }));
/** The box of a chat whose goal is done, and the line that says so. */
async function openEnded() {
  answers[`/api/chats/${chatId}/goals`] = { level: 'thorough', used: null, cap: null };
  await open();
  const place = { chatId, projectId: 'p', folder: '/p', named: new Map(), agent: 'Claude', adapter: 'claude', fileAt: () => undefined, changesAt: () => undefined, openPicture() {} };
  render(<ChatPlaceContext value={place}><Reopen itemId="goal:g-1:1" /></ChatPlaceContext>);
  tellsGoals(ended());
}
const mark = () => screen.queryByRole('button', { name: 'Remove The cart' });

test('a goal that is done is reopened by the next message: the box says so until it is sent', async () => {
  const user = userEvent.setup();
  await openEnded();
  await user.type(field(), 'And the button');
  await user.click(screen.getByRole('button', { name: 'Reopen goal' }));
  await waitFor(() => expect(mark()).toBeTruthy());
  expect([field().value, document.activeElement]).toEqual(['And the button', field()]);
  expect(await screen.findByText('Level: Thorough, round 2')).toBeTruthy();
  await user.click(mark()!);
  expect([mark(), field().value, document.activeElement]).toEqual([null, 'And the button', field()]);

  await user.click(screen.getByRole('button', { name: 'Reopen goal' }));
  await waitFor(() => expect(mark()).toBeTruthy());
  await user.clear(field());
  expect(field().placeholder).toBe('What is still missing?');
  await user.type(field(), '{Enter}');
  expect(of('send'), 'without words nothing goes').toEqual([]);
  await user.type(field(), 'The button too{Enter}');
  expect(of('send')).toMatchObject([{ message: { text: 'The button too' }, again: { goalId: 'g-1', round: 1 } }]);
  expect(of('send')[0]).not.toHaveProperty('goal');
  expect(mark()).toBeNull();

  // Refused, it is still to reopen it, whichever way it goes again.
  await answersDid(-1, { code: 'busy', text: 'The agent is at work.' });
  await user.click(screen.getByRole('button', { name: 'Take back into the box' }));
  expect(draftOf(chatId)).toMatchObject({ text: 'The button too', again: { goalId: 'g-1', round: 1 } });
  await waitFor(() => expect(mark()).toBeTruthy());
});

test('the mark goes when the goal goes on without it, and then the words are words', async () => {
  const user = userEvent.setup();
  await openEnded();
  await user.click(screen.getByRole('button', { name: 'Reopen goal' }));
  await waitFor(() => expect(mark()).toBeTruthy());
  // Reopened on the phone.
  tellsGoals(ended({ state: 'working', round: 2 }));
  expect(mark()).toBeNull();
  await user.type(field(), 'The button too{Enter}');
  expect(of('send')).toHaveLength(1);
  expect(of('send')[0]).not.toHaveProperty('again');
});

test('a new goal and one that is reopened: the box is for the one that was chosen last', async () => {
  const user = userEvent.setup();
  await openEnded();
  await user.click(screen.getByRole('button', { name: 'Reopen goal' }));
  await waitFor(() => expect(mark()).toBeTruthy());
  await plus(user);
  expect(inMenu().find(([name]) => name === 'Send at another time')![1]).toBe('a goal begins at once');
  await user.click(entry('Make it a goal')!);
  expect(await screen.findByRole('button', { name: 'Remove Goal' })).toBeTruthy();
  expect(mark()).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Reopen goal' }));
  await waitFor(() => expect(mark()).toBeTruthy());
  expect(screen.queryByRole('button', { name: 'Remove Goal' })).toBeNull();
});

test('a goal that waits is joined with nothing', async () => {
  const user = userEvent.setup();
  await open();
  const joins = async (...goals: ReturnType<typeof goalLine>[]) => {
    inReact(() => void socket().says({ type: 'lists', whole: true, projects: [project], chats: [chat({ queueHeld: true, queue: [waits('one', { id: 'm-1' }), waits('two', { id: 'm-2' })] })], goals, gone: [] }));
    await user.click(screen.getAllByRole('button', { name: 'Edit, move, take back' }).at(-1)!);
    const has = screen.queryByRole('menuitem', { name: /^Join/ }) !== null;
    await user.click(screen.getAllByRole('button', { name: 'Edit, move, take back' }).at(-1)!);
    return has;
  };
  expect([await joins(), await joins(goalLine('m-1', { leadChatId: chatId })), await joins(goalLine('m-2', { leadChatId: chatId }))]).toEqual([true, false, false]);
});

test('a goal is not offered where none can be, and what is only in the way now is said', async () => {
  const user = userEvent.setup();
  await open({ state: 'working' });
  await plus(user);
  const why = () => inMenu().find(([name]) => name === 'Make it a goal')?.[1];
  expect(why()).toBe('once this turn is over');
  lists(chat({ background: [{ id: 'b', kind: 'command', title: 'npm run dev', since: 1, canStop: true }] }));
  expect(why()).toBe('something runs in the background');
  inReact(() => void socket().says({ type: 'lists', whole: true, projects: [project], chats: [chat()], goals: [goalLine('g', { leadChatId: chatId, state: 'ready' })], gone: [] }));
  expect(why()).toBe('this chat has an open goal');
  lists(chat({ parentChatId: 'another' }));
  expect(why()).toBeUndefined();
});

test('in the head of a new chat one press makes the words a goal and the next takes it back; a chat that has begun has it behind the plus alone', async () => {
  const user = userEvent.setup();
  answers['/api/settings'] = settings({ values: { ...values, level: 'plain' } });
  socket().opens();
  render(<NewBox projectId="p" ownFolder={false} place={<i />} />);
  lists(chat());
  const button = await screen.findByRole('button', { name: 'Make it a goal' });
  expect(button.getAttribute('aria-pressed')).toBe('false');
  await user.click(button);
  expect([draftOf('new:p').goal, button.getAttribute('aria-pressed'), document.activeElement]).toEqual([true, 'true', field()]);
  expect(await screen.findByRole('button', { name: 'Remove Goal' })).toBeTruthy();
  await user.click(button);
  expect([draftOf('new:p').goal, button.getAttribute('aria-pressed'), screen.queryByRole('button', { name: 'Remove Goal' })]).toEqual([undefined, 'false', null]);
  cleanup();
  await open();
  expect(screen.queryByRole('button', { name: 'Make it a goal' })).toBeNull();
});

test('the first words of a chat can be a goal: they go with it, come back with it, and come along to another project', async () => {
  const user = userEvent.setup();
  answers['/api/settings'] = settings({ values: { ...values, level: 'balanced' } });
  socket().opens();
  const { rerender } = render(<NewBox projectId="p" ownFolder={false} />);
  lists(chat());
  await screen.findByRole('button', { name: 'Add to the message' });
  await waitFor(() => expect(screen.queryAllByLabelText(/Claude/).length).toBeGreaterThan(0));
  await plus(user);
  await user.click(entry('Make it a goal')!);
  // More is asked for there already, and that stays.
  expect(await screen.findByText('Level: Balanced')).toBeTruthy();
  await user.type(field(), 'Mend the cart{Enter}');
  expect(of('chat-begin')).toMatchObject([{ message: { text: 'Mend the cart' }, goal: true }]);
  await answersDid(-1, { code: 'x', text: 'No.' });
  await waitFor(() => expect(draftOf('new:p')).toMatchObject({ text: 'Mend the cart', goal: true }));
  rerender(<NewBox projectId="q" ownFolder={false} />);
  expect([draftOf('new:q').goal, draftOf('new:p').goal]).toEqual([true, undefined]);
});

test('the context is cleared after one question, which says what is lost', async () => {
  const user = userEvent.setup();
  await open();
  await plus(user);
  await user.click(entry('Clear the context')!);
  const asks = await screen.findByRole('dialog', { name: 'Clear the context of “A smoother app”?', hidden: true });
  expect(asks.textContent).toMatch(/forgets everything.*cannot be undone/);
  expect(did()).toEqual([]);
  await user.click(within(asks).getByRole('button', { name: 'Clear the context', hidden: true }));
  expect(did()).toEqual([{ type: 'clear', chatId }]);
});

test('commands and skills open as with a "/", before the words that stand there', async () => {
  const user = userEvent.setup();
  await open();
  await user.type(field(), 'main');
  await plus(user);
  await waitFor(() => expect(Number(entry('Commands and skills')!.querySelector('small')!.textContent)).toBeGreaterThan(1));
  await user.click(entry('Commands and skills')!);
  expect([field().value, document.activeElement === field()]).toEqual(['/main', true]);
  await user.click(await screen.findByRole('option', { name: /review/ }));
  expect(field().value).toBe('/review main');
});

test('a picture that was made smaller can go as it was, by one press on it', async () => {
  const user = userEvent.setup();
  await open();
  const whole = new File(['x'.repeat(5000)], 'big.png', { type: 'image/png' });
  vi.spyOn(smallerOne, 'smaller').mockResolvedValueOnce(new File(['x'], 'big.png', { type: 'image/png' }));
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [whole] } });
  await user.click(await screen.findByRole('button', { name: /^Send it as it was/ }));
  await waitFor(() => expect(sent.at(-1)!.body).toBe(whole));
});

test('a very long paste goes as a file, hidden signs are taken out and can be put back', async () => {
  const user = userEvent.setup();
  await open();
  await user.click(field());
  fireEvent.paste(field(), { clipboardData: { getData: () => 'x'.repeat(40_000), files: [] } });
  await waitFor(() => expect(screen.getByText('Pasted text.txt')).toBeTruthy());
  expect(field().value).toBe('');
  fireEvent.paste(field(), { clipboardData: { getData: () => 'rm\u200b x', files: [] } });
  expect(field().value).toBe('rm x');
  expect(screen.getByText(/1 hidden character was taken out/)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Keep them' }));
  expect(field().value).toBe('rm\u200b x');
});

// Without styles the names here have a space beside what is lit up.
test('"@" offers files and "/" commands and our skills; arrows choose, Enter takes and does not send', async () => {
  const user = userEvent.setup();
  answers['/api/settings'] = undefined;
  await open();
  await user.type(field(), 'see @ri');
  await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(2));
  await user.keyboard('{ArrowDown}');
  expect(screen.getAllByRole('option')[1]!.getAttribute('aria-selected')).toBe('true');
  expect(field().getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[1]!.id);
  await user.keyboard('{ArrowUp}{Enter}');
  expect(field().value).toBe('see @src/ring.ts ');
  await user.clear(field());
  await user.type(field(), '/rev');
  await waitFor(() => expect(screen.getByRole('option', { name: /rev ?iew/ })).toBeTruthy());
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('option')).toBeNull();
  await user.keyboard('i');
  expect(screen.queryByRole('option')).toBeNull();
  await user.clear(field());
  await user.type(field(), '/rev');
  await waitFor(() => expect(screen.getByRole('option', { name: /rev ?iew/ })).toBeTruthy());
  await user.keyboard('{Tab}');
  expect(field().value).toBe('/review ');
  expect(did()).toEqual([]);
});

test('our skills are called by "/" and by "@", also those that are off, and are written as "@name"', async () => {
  const user = userEvent.setup();
  answers['/api/settings'] = settings({ values: { ...values, skills: { ...values.skills, lean: false } } });
  await open();
  await user.type(field(), '/lea');
  await waitFor(() => expect(screen.getByRole('option', { name: /lea ?n/ })).toBeTruthy());
  await user.keyboard('{Enter}');
  expect(field().value).toBe('@lean ');
  await user.clear(field());
  await user.type(field(), 'and @try');
  await user.click(await screen.findByRole('option', { name: /try-it/ }));
  expect(field().value).toBe('and @try-it ');
});

test('a preset called like a skill of ours is meant first, behind "/" as behind "@"', async () => {
  const user = userEvent.setup();
  answers['/api/agents'] = { agents, first: 'claude', presets: [{ ...presets[0], name: 'Lean', slug: 'lean' }] };
  await open();
  await user.type(field(), '/lea');
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Claude'));
  await user.clear(field());
  await user.type(field(), '@lea');
  await user.click(await screen.findByRole('option', { name: /Lean/ }));
  expect(field().value).toBe('@lean ');
});

test('a key opens the levels of permission, changes nothing by itself, and the caret comes back', async () => {
  const user = userEvent.setup();
  await open();
  await user.type(field(), 'hello');
  await user.keyboard('{Control>}{Shift>}e{/Shift}{/Control}');
  expect(await screen.findByRole('dialog', { name: /Permission/, hidden: true })).toBeTruthy();
  expect(of('change')).toEqual([]);
  expect(screen.getByText('What may Claude do by itself?')).toBeTruthy();
  expect(lines().map((line) => /^\S+ \S+/.exec(line)![0])).toEqual(['Ask firstReads', 'AutoDoes what', 'Edit filesEdits', 'Never askEdits,', 'Plan onlyWrites']);
  await user.click(screen.getByRole('menuitem', { name: 'More Read only, Behind a fence', hidden: true }));
  expect(document.activeElement!.textContent).toMatch(/^Read only/);
  await user.click(screen.getByRole('menuitemradio', { name: /Read only/, hidden: true }));
  expect(of('change')[0]!.options).toEqual({ permission: 'read' });
  expect(document.activeElement).toBe(field());
  lists(chat({ options: { ...chat().options, permission: 'read' } }));
  // With the mouse too: Enter then sends, and does not open the choices again.
  await user.click(screen.getByRole('button', { name: /^Permission/ }));
  expect(screen.getByRole('menuitemradio', { name: /^Read only/, hidden: true }).getAttribute('aria-checked'), 'the one that is on is never hidden').toBe('true');
  await user.click(screen.getByRole('menuitemradio', { name: /Edit files/, hidden: true }));
  expect(document.activeElement).toBe(field());
});

test('commands stand by who brought them, the nearest first; once one is taken it is a tag, with what may follow', async () => {
  const user = userEvent.setup();
  answers.commands = { commands: [{ name: 'context', note: 'Context', hint: null }, { name: 'codex:review', note: 'Ask Codex', hint: '[--wait]' }, { name: 'translate', note: 'Translate', hint: null, whose: 'person' }, { name: 'measure', note: 'Measure', hint: null, whose: 'project' }] };
  await open();
  await user.type(field(), '/');
  await waitFor(() => expect(screen.getAllByRole('option').length).toBeGreaterThan(3));
  const groups = screen.getAllByRole('group').filter((one) => one.closest('[role="listbox"]'));
  expect(groups.map((one) => [one.getAttribute('aria-label'), ...within(one).getAllByRole('option').map((line) => line.querySelector('.name')!.textContent)])).toEqual([
    ['This project', 'measure'], ['Yours', 'translate'], ['Claude', 'compact', 'context'], ['CinderTrack', 'lean', 'try-it', 'read-again', 'land', 'explain'], ['codex', 'review'],
  ]);
  // The arrows go as the lines stand.
  await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}');
  expect(screen.getByRole('option', { selected: true }).textContent).toContain('context');
  await user.keyboard('rev');
  const line = await screen.findByRole('option', { name: /rev ?iew.*\[--wait\].*codex/ });
  expect(line.querySelector('mark')!.textContent).toBe('rev');
  await user.keyboard('{Enter}');
  expect(field().value).toBe('/codex:review ');
  expect(document.querySelector('.signs .command-tag')!.textContent).toBe('/codex:review');
  expect(screen.getByText('[--wait]')).toBeTruthy();
  await user.keyboard('n');
  expect(screen.queryByText('[--wait]')).toBeNull();
});

test('a command goes into the message as its agent wants it', async () => {
  const user = userEvent.setup();
  answers.commands = { commands: [{ name: 'count-rings', note: 'Count the rings', hint: null, sent: '$count-rings' }] };
  await open();
  await user.type(field(), '/count');
  await user.click(await screen.findByRole('option', { name: /count ?-rings/ }));
  expect(field().value).toBe('$count-rings ');
});

test('an issue of the project goes along by its number and as a file, and a "#" that is none stays one', async () => {
  const user = userEvent.setup();
  await open();
  answers.issue = { state: 'list', issues: [{ number: 12, title: 'Sign-in is broken', address: 'https://github.com/a/b/issues/12', open: true, labels: [], at: 1 }] };
  answers[`/api/chats/${chatId}/mention`] = { name: '#12 Sign-in is broken.md', mime: 'text/markdown', path: `/data/files/${chatId}/kept.md`, bytes: 9 };
  await user.type(field(), 'fix #sign');
  await user.click(await screen.findByRole('option', { name: /Sign-in is broken/ }));
  expect(field().value).toBe('fix #12 ');
  expect(sent.at(-1)).toEqual({ where: `/api/chats/${chatId}/mention`, body: { projectId: 'p', issue: 12 } });
  expect(await screen.findByText('#12 Sign-in is broken.md')).toBeTruthy();
  answers.issue = { state: 'elsewhere' };
  await user.type(field(), 'colour #fff{Enter}');
  expect(of('send').at(-1)!.message.text).toBe('fix #12 colour #fff');
});

test('another chat or a goal goes along by its name and as a file', async () => {
  const user = userEvent.setup();
  await open();
  const other = { ...chat(), id: 'otheraaaaaaa', title: 'Measure the home page', changedAt: 5 };
  inReact(() => void socket().says({ type: 'lists', whole: false, projects: [], chats: [other, { ...other, id: 'awayaaaaaaaa', archivedAt: 1 }], goals: [], gone: [] }));
  answers[`/api/chats/${chatId}/mention`] = { name: 'Measure the home page.md', mime: 'text/markdown', path: `/data/files/${chatId}/kept.md`, bytes: 9 };
  await user.type(field(), 'like @meas');
  await user.click(await screen.findByRole('option', { name: /Measure the home page/ }));
  expect(field().value).toBe('like @“Measure the home page” ');
  expect(sent.at(-1)).toEqual({ where: `/api/chats/${chatId}/mention`, body: { chatId: 'otheraaaaaaa' } });
  expect(await screen.findByText('Measure the home page.md')).toBeTruthy();
});

test('a preset is named after "@", over the files; one that cannot begin, or that another hides, is not offered', async () => {
  const user = userEvent.setup();
  const [read, gone] = presets;
  answers['/api/agents'] = { agents, first: 'claude', presets: [{ ...read, slug: 'close-read', note: 'Only reads' }, { ...gone, slug: 'old-one' }, { ...read, id: 'p3', name: 'Close-Read' }] };
  await open();
  await user.type(field(), 'ask @');
  await waitFor(() => expect(screen.getAllByRole('option')[0]!.textContent).toBe('Close readPreset: Only reads'));
  expect(screen.queryByRole('option', { name: /Old one|Close-Read/ })).toBeNull();
  await user.keyboard('se-re');
  await user.click(await screen.findByRole('option', { name: /Close read/ }));
  expect(field().value).toBe('ask @close-read ');
  expect(sent.some(({ where }) => where.endsWith('/mention'))).toBe(false);
});

test('a preset without Latin letters is found and written by its name, not by its id', async () => {
  const user = userEvent.setup();
  answers['/api/agents'] = { agents, first: 'claude', presets: [{ ...presets[0], id: '5eyxhip4datb', name: '審査', slug: '5eyxhip4datb' }] };
  await open();
  await user.type(field(), '@5eyx');
  await screen.findAllByRole('option');
  expect(screen.queryByRole('option', { name: /審査/ })).toBeNull();
  await user.clear(field());
  await user.type(field(), '@審');
  await user.click(await screen.findByRole('option', { name: /審査/ }));
  expect(field().value).toBe('@"審査" ');
  expect(document.querySelector('.signs [data-is="mention"]')!.textContent).toBe('@"審査"');
});

test('a subagent is offered no preset: it begins none itself', async () => {
  const user = userEvent.setup();
  answers['/api/agents'] = { agents, first: 'claude', presets: [{ ...presets[0], slug: 'close-read' }] };
  await open({ parentChatId: 'otheraaaaaaa' });
  await user.type(field(), '@close');
  // The files have come, and nothing stands over them.
  await screen.findAllByRole('option');
  expect(screen.queryByRole('option', { name: /Close read/ })).toBeNull();
});

test('a draft is put aside with ⌘S and taken up again, before what was written since', async () => {
  const user = userEvent.setup();
  answers['/api/asides'] = { asides: [] };
  await open();
  await user.type(field(), 'for later');
  await user.keyboard('{Control>}s{/Control}');
  expect(sent.at(-1)!.body).toEqual({ projectId: 'p', text: 'for later', files: [] });
  await waitFor(() => expect(field().value).toBe(''));

  const aside = { id: 'asideaaaaaaa', projectId: 'p', text: 'for later\nline two', files: [], at: Date.now() };
  answers['/api/asides'] = { asides: [aside] };
  answers['/api/asides/asideaaaaaaa/take'] = aside;
  inReact(() => void socket().says({ type: 'changed', topics: ['asides'] }));
  await user.type(field(), 'more words');
  await user.click(await screen.findByRole('button', { name: 'Add to the message' }));
  await user.click(await screen.findByRole('menuitem', { name: /Take up: for later/ }));
  await waitFor(() => expect(field().value).toBe('for later\nline two\n\nmore words'));

  answers['/api/asides'] = undefined;
  await user.keyboard('{Control>}s{/Control}');
  expect(await screen.findByText('Not done: No.')).toBeTruthy();
  expect(field().value).toContain('more words');
});

test('what is written can become a schedule; the words stay in the box, and sending this message later is another thing', async () => {
  const user = userEvent.setup();
  await open();
  await user.type(field(), 'Measure the seven pages');
  await user.click(await screen.findByRole('button', { name: 'Add to the message' }));
  expect(screen.getByRole('menuitem', { name: 'Send at another time' })).toBeTruthy();
  await user.click(await screen.findByRole('menuitem', { name: /Run on a schedule….*can repeat/ }));
  expect(placeNow()).toEqual({ view: 'schedules', id: 'new' });
  expect(field().value).toBe('Measure the seven pages');
  expect(did()).toEqual([]);
});

test('another model while the cache is warm is asked about first; when it is cold it is simply taken', async () => {
  const user = userEvent.setup();
  await open();
  const glances = () => sent.filter(({ where }) => where === '/api/agents/glance').length;
  await screen.findByRole('button', { name: /^Model: Opus 5.6/ });
  expect(glances()).toBe(0);
  await user.click(await screen.findByRole('button', { name: /^Model: Opus 5.6/ }));
  // Whoever opens the choice sees one that was installed meanwhile.
  expect(glances()).toBe(1);
  await user.click(screen.getByRole('menuitemradio', { name: /Sonnet/ }));
  expect(screen.getByText(/read 86,000 tokens again/)).toBeTruthy();
  expect(did()).toEqual([]);
  await user.click(screen.getByRole('button', { name: 'Change' }));
  expect(of('change')).toEqual([{ type: 'change', chatId, options: { model: 'sonnet' } }]);
  lists(chat({ warmUntil: null }));
  await user.click(screen.getByRole('button', { name: /^Model: Opus 5.6/ }));
  await user.click(screen.getByRole('menuitemradio', { name: /Haiku/ }));
  expect(of('change').at(-1)!.options).toEqual({ model: 'haiku' });
});

test('only what this agent can do is offered', async () => {
  const user = userEvent.setup();
  answers['/api/agents'] = { agents: [{ ...agents[0]!, abilities: { ...agents[0]!.abilities, permissions: ['ask', 'free'] } }], first: 'claude' };
  await open();
  await user.click(await screen.findByRole('button', { name: /^Permission/ }));
  expect(screen.getAllByRole('menuitemradio').map((one) => one.querySelector('bdi')!.textContent)).toEqual(['Ask first', 'Never ask']);
  expect(screen.queryByRole('menuitem', { name: /^More/ }), 'nothing stands behind it').toBeNull();
  await user.click(screen.getByRole('menuitemradio', { name: /Never ask/ }));
  expect(of('change')[0]!.options).toEqual({ permission: 'free' });
});

test('while the agent only starts, Stop is there from the first moment, by its button and by Escape', async () => {
  const user = userEvent.setup();
  const queue = [{ id: 'm-one', text: 'one', files: [] }];
  await open({ state: 'resting', queue });
  await user.click(await screen.findByRole('button', { name: 'Stop' }));
  await user.type(field(), '{Escape}');
  expect(of('stop')).toHaveLength(2);
  // Stopped, the message waits over the box, and there is nothing left to stop.
  lists(chat({ state: 'resting', queueHeld: true, queue }));
  expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
});

test('an effort can be given back to the model where nobody knows which one it takes by itself, and "none" is said in words', async () => {
  const user = userEvent.setup();
  const [claude] = agents;
  const model = { ...claude!.models[0]!, efforts: ['none', 'high'], defaultEffort: null };
  answers['/api/agents'] = { agents: [{ ...claude!, models: [model] }], first: 'claude' };
  await open({ options: { model: model.id, effort: 'high', permission: 'ask', fast: false } });
  await user.click(await screen.findByRole('button', { name: /^Model.*Effort: High/ }));
  expect([slider().max, slider().value, slider().getAttribute('aria-valuetext')]).toEqual(['2', '2', 'High']);
  await slideTo(1);
  expect(of('change').at(-1)!.options).toEqual({ effort: 'none' });
  await slideTo(0);
  expect(of('change').at(-1)!.options).toEqual({ effort: null });
  await user.click(screen.getByRole('button', { name: 'Reset to default', hidden: true }));
  expect(of('change').at(-1)!.options).toEqual({ effort: null });
});

test('the knob is chosen where it is let go, stays there until the chat says so too, and goes back when that is refused', async () => {
  const user = userEvent.setup();
  await open();
  await user.click(await screen.findByRole('button', { name: /^Model/ }));
  for (const value of ['3', '4']) fireEvent.input(slider(), { target: { value } });
  expect([did(), slider().getAttribute('aria-valuetext')]).toEqual([[], 'Max']);
  fireEvent(slider(), new Event('change', { bubbles: true }));
  expect(of('change').map(({ options }) => options)).toEqual([{ effort: 'max' }]);
  await inReact(async () => {});
  expect(slider().getAttribute('aria-valuetext')).toBe('Max');
  await answersDid(-1, { code: 'x', text: 'No.' });
  await waitFor(() => expect(slider().getAttribute('aria-valuetext')).toBe('High'));
});

test('a model without levels has no slider, and Enter in the sheet sends nothing', async () => {
  const user = userEvent.setup();
  const [claude] = agents;
  answers['/api/agents'] = { agents: [{ ...claude!, models: claude!.models.map((one) => ({ ...one, efforts: [], defaultEffort: null })) }], first: 'claude' };
  await open();
  await user.type(field(), 'hello');
  await user.click(await screen.findByRole('button', { name: 'Model: Opus 5.6' }));
  expect(screen.queryByRole('slider', { hidden: true })).toBeNull();
  await user.keyboard('{Enter}');
  expect(did()).toEqual([]);
});

test('"as much as it takes" is offered to a goal where the person allows it, goes on from where it stands, and a step chosen by hand ends it', async () => {
  const user = userEvent.setup();
  const climbs = ['low', 'medium', 'high'];
  answers['/api/settings'] = settings({ values: { ...values, climbs: true } });
  await open();
  await user.click(await screen.findByRole('button', { name: /^Model/ }));
  await waitFor(() => expect(slider()).toBeTruthy());
  expect(screen.queryByRole('switch', { name: 'As much as it takes' }), 'it has no goal').toBeNull();
  inReact(() => void socket().says({ type: 'lists', whole: false, projects: [], chats: [], goals: [goalLine('goal', { projectId: 'p', leadChatId: chatId, state: 'working' })], gone: [] }));
  await user.click(await screen.findByRole('switch', { name: 'As much as it takes' }));
  expect(of('change').at(-1)!.options).toEqual({ effort: 'high', climbs });
  lists(chat({ options: { ...chat().options, effort: 'medium', climbs } }));
  expect(screen.getByRole('button', { name: /^Model/ }).textContent).toBe('OpusAs needed, Medium');
  await slideTo(2);
  expect(of('change').at(-1)!.options).toEqual({ effort: 'high' });
});

test('without a chosen model a goal can climb too, by the steps of the one the agent takes, and the button names its effort', async () => {
  const user = userEvent.setup();
  answers['/api/settings'] = settings({ values: { ...values, climbs: true } });
  answers['/api/agents'] = { agents: agents.map((agent) => ({ ...agent, models: agent.models.map((one) => (one.id === 'opus' ? { ...one, defaultEffort: 'medium', isStandard: true } : one)) })), first: 'claude' };
  await open({ options: { ...chat().options, model: null, effort: null } });
  await user.click(await screen.findByRole('button', { name: /^Model.*Medium/ }));
  inReact(() => void socket().says({ type: 'lists', whole: false, projects: [], chats: [], goals: [goalLine('goal', { projectId: 'p', leadChatId: chatId, state: 'working' })], gone: [] }));
  await user.click(await screen.findByRole('switch', { name: 'As much as it takes' }));
  expect(of('change').at(-1)!.options).toMatchObject({ effort: 'medium', climbs: expect.arrayContaining(['low', 'medium']) });
});

test('where the settings do not allow it nobody is offered to climb; a chat that does can be told not to', async () => {
  const user = userEvent.setup();
  await open({ options: { ...chat().options, effort: 'medium', climbs: ['low', 'medium', 'high'] } });
  await user.click(await screen.findByRole('button', { name: /^Model/ }));
  const climbing = screen.getByRole<HTMLInputElement>('switch', { name: 'As much as it takes' });
  expect([climbing.checked, screen.queryByText('Without a goal it stays where it is') !== null]).toEqual([true, true]);
  await user.click(climbing);
  expect(of('change').at(-1)!.options).toEqual({ effort: 'medium' });
});

test('a last chat that climbed makes a new one climb, and an effort chosen here does not', async () => {
  const user = userEvent.setup();
  answers['/api/agents'] = { agents: agents.map((agent) => ({ ...agent, ...(agent.id === 'claude' && { last: { model: 'sonnet', effort: 'low', climbs: ['low', 'medium', 'high'] } }) })), first: 'claude' };
  await openNew();
  await user.click(screen.getByRole('button', { name: /Effort: As needed, Low/ }));
  await slideTo(1);
  await user.type(field(), 'x{Enter}');
  expect(of('chat-begin')[0]!.options).toMatchObject({ effort: 'medium' });
  expect(JSON.parse(JSON.stringify(of('chat-begin')[0]!.options)).climbs).toBeUndefined();
});

test('a choice is of this chat; one press more makes it that of new chats, in the project that has its own way', async () => {
  const user = userEvent.setup();
  const [claude] = agents;
  answers['/api/agents/claude/start'] = {};
  await open({ options: { model: claude!.start.model, effort: null, permission: 'read', fast: false } });
  await user.click(await screen.findByRole('button', { name: /^Model/ }));
  expect(screen.queryByRole('button', { name: 'Use for new chats too' }), 'as new chats begin already').toBeNull();
  await user.click(screen.getByRole('button', { name: /^Permission/ }));
  const press = () => user.click(screen.getByRole('button', { name: 'Use for new chats too', hidden: true }));
  await press();
  expect(sent.at(-1)).toEqual({ where: '/api/agents/claude/start', body: { permission: 'read' } });

  answers['/api/agents'] = { agents: [{ ...claude!, chosen: { all: {}, project: { permission: 'ask' } } }], first: 'claude' };
  inReact(() => void socket().says({ type: 'changed', topics: ['agents'] }));
  await waitFor(async () => { await press(); expect(sent.at(-1)!.body).toEqual({ permission: 'read', project: 'p' }); });
  answers['/api/agents'] = { agents: [{ ...claude!, start: { ...claude!.start, permission: 'read' }, chosen: { all: {}, project: { permission: 'read' } } }], first: 'claude' };
  inReact(() => void socket().says({ type: 'changed', topics: ['agents'] }));
  expect(await screen.findByText('New chats begin with this')).toBeTruthy();
});

test('from the empty box: what was sent before, and back', async () => {
  const user = userEvent.setup();
  await open();
  inReact(() => void socket().says({ type: 'rows', chatId, cursor: { epoch: 0, seq: 4 }, reset: true, items: [words(1, 'first', {}, 'person'), words(2, 'an answer'), words(3, 'second', {}, 'person')] }));
  await user.click(field());
  await user.keyboard('{ArrowUp}');
  expect(field().value).toBe('second');
  await user.keyboard('{ArrowUp}');
  expect(field().value).toBe('first');
  await user.keyboard('{End}{ArrowDown}');
  expect(field().value).toBe('second');
  await user.keyboard('{ArrowDown}');
  expect(field().value).toBe('');
});

test('up goes back to the first message that is loaded, however many there are', async () => {
  await open();
  const many = Array.from({ length: 150 }, (_, at) => words(at + 1, `message ${at + 1}`, {}, 'person'));
  inReact(() => void socket().says({ type: 'rows', chatId, cursor: { epoch: 0, seq: 150 }, reset: true, items: many }));
  for (let press = 0; press < 151; press++) fireEvent.keyDown(field(), { key: 'ArrowUp' });
  expect(field().value).toBe('message 1');
});

test('a new chat begins with its agent, and its words stay when it is refused', async () => {
  const user = userEvent.setup();
  socket().opens();
  render(<NewBox projectId="p" ownFolder={false} />);
  inReact(() => void socket().says({ type: 'lists', whole: true, projects: [project], chats: [], goals: [], gone: [] }));
  expect(document.activeElement, 'one can write at once').toBe(field());
  await user.click(await screen.findByRole('button', { name: /^Model: Opus 5.6/ }));
  await pageOf(user, 'Codex');
  await user.click(screen.getByRole('menuitemradio', { name: /Terra/ }));
  await user.type(field(), 'Get started{Enter}');
  const [begin] = of('chat-begin');
  expect(begin).toMatchObject({ projectId: 'p', adapter: 'codex', options: { model: 'gpt-6-terra', permission: 'ask' }, message: { text: 'Get started' } });
  await answersDid(-1, { code: 'no-project', text: 'There is no such project.' });
  expect(field().value).toBe('Get started');
  expect(screen.getByRole('alert').textContent).toContain('There is no such project.');
  await user.type(field(), '{Enter}');
  expect(of('chat-begin').at(-1)!.chatId).toBe(begin!.chatId);
  await answersDid(-1);
  await waitFor(() => expect(field().value).toBe(''));
});

test('the same words asked of two agents that would not have them come back once', async () => {
  const user = userEvent.setup();
  socket().opens();
  render(<NewBox projectId="p" ownFolder={false} />);
  inReact(() => void socket().says({ type: 'lists', whole: true, projects: [project], chats: [], goals: [], gone: [] }));
  await screen.findByRole('button', { name: /^Model: Opus 5.6/ });
  await user.type(field(), 'Get started{Enter}');
  inReact(() => void act({ ...of('chat-begin')[0]!, chatId: 'theothermodl', adapter: 'codex' }).catch(() => {}));
  expect(of('chat-begin')).toHaveLength(2);
  for (const at of [-1, -2]) await answersDid(at, { code: 'no-project', text: 'There is no such project.' });
  expect(field().value).toBe('Get started');
});

test('refused over words that were typed meanwhile, the first ones stand before them with their agent, also where the new ones hold the same letters', async () => {
  const user = userEvent.setup();
  socket().opens();
  render(<NewBox projectId="p" ownFolder={false} />);
  inReact(() => void socket().says({ type: 'lists', whole: true, projects: [project], chats: [], goals: [], gone: [] }));
  await user.click(await screen.findByRole('button', { name: /^Model: Opus 5.6/ }));
  await pageOf(user, 'Codex');
  await user.click(screen.getByRole('menuitemradio', { name: /Terra/ }));
  await user.type(field(), 'test{Enter}');
  await user.type(field(), 'also test the parser');
  await answersDid(-1, { code: 'no-project', text: 'There is no such project.' });
  expect(field().value).toBe('test\n\nalso test the parser');
  expect(draftOf('new:p').choice).toMatchObject({ adapter: 'codex', options: { model: 'gpt-6-terra' } });
});

test('words that were asked of several models come back once, also when somebody has written on in them since', async () => {
  const user = userEvent.setup();
  socket().opens();
  render(<NewBox projectId="p" ownFolder={false} />);
  inReact(() => void socket().says({ type: 'lists', whole: true, projects: [project], chats: [], goals: [], gone: [] }));
  await screen.findByRole('button', { name: /^Model: Opus 5.6/ });
  await user.type(field(), 'test{Enter}');
  const { [0]: first } = of('chat-begin');
  for (const [chatId, name] of [['theothermodl', 'Terra'], ['thethirdmodl', 'Opus']]) inReact(() => void act({ ...first!, chatId: chatId!, compared: { id: 'comparedaaaa', name: name! } }).catch(() => {}));
  await answersDid(-3);
  await answersDid(-1, { code: 'no-project', text: 'There is no such project.' });
  expect(field().value).toBe('test');
  await user.type(field(), ' more');
  await answersDid(-2, { code: 'no-project', text: 'There is no such project.' });
  expect(field().value).toBe('test more');
});

test('files without a word that two agents would not have come back once, before what was typed since', async () => {
  const user = userEvent.setup();
  socket().opens();
  render(<NewBox projectId="p" ownFolder={false} />);
  inReact(() => void socket().says({ type: 'lists', whole: true, projects: [project], chats: [], goals: [], gone: [] }));
  await screen.findByRole('button', { name: /^Model: Opus 5.6/ });
  inReact(() => writeDraft('new:p', () => ({ text: '', files: [{ name: 'a.png', mime: 'image/png', path: '/a.png', bytes: 1 }] })));
  await user.type(field(), '{Enter}');
  inReact(() => void act({ ...of('chat-begin')[0]!, chatId: 'theothermodl', adapter: 'codex' }).catch(() => {}));
  await user.type(field(), 'note');
  for (const at of [-1, -2]) await answersDid(at, { code: 'no-project', text: 'There is no such project.' });
  expect([field().value, draftOf('new:p').files.map(({ path }) => path)]).toEqual(['note', ['/a.png']]);
});

test('the level that was chosen goes with the first words, comes back with them, and is not that of the next chat', async () => {
  const user = userEvent.setup();
  socket().opens();
  render(<NewBox projectId="p" ownFolder={false} />);
  inReact(() => void socket().says({ type: 'lists', whole: true, projects: [project], chats: [], goals: [], gone: [] }));
  await screen.findByRole('button', { name: /^Model: Opus 5.6/ });
  inReact(() => writeDraft('new:p', (now) => ({ ...now, level: 'thorough' })));
  await user.type(field(), 'Get started{Enter}');
  expect([of('chat-begin')[0]!.level, draftOf('new:p').level]).toEqual(['thorough', undefined]);
  await answersDid(-1, { code: 'no-project', text: 'There is no such project.' });
  expect(draftOf('new:p').level).toBe('thorough');
  inReact(() => writeDraft('new:p', (now) => ({ ...now, level: undefined })));
  await user.type(field(), '{Enter}');
  expect('level' in of('chat-begin').at(-1)!).toBe(false);
  await answersDid(-1);
});

test('the first words of a chat outlive the app: sent when it opens again, and back in the box when they are refused', async () => {
  const user = userEvent.setup();
  socket().opens();
  render(<NewBox projectId="p" ownFolder={false} />);
  inReact(() => void socket().says({ type: 'lists', whole: true, projects: [project], chats: [], goals: [], gone: [] }));
  await screen.findByRole('button', { name: /^Model: Opus 5.6/ });
  inReact(() => socket().close());
  await user.type(field(), 'In the tunnel{Enter}');
  expect(field().value).toBe('');
  sessionStorage.clear();
  forgetDrafts();
  anew();
  socket().opens();
  const [begin] = of('chat-begin');
  expect(begin!.message.text).toBe('In the tunnel');
  await answersDid(-1, { code: 'no-project', text: 'There is no such project.' });
  render(<NewBox projectId="p" ownFolder={false} />);
  await waitFor(() => expect(field().value).toBe('In the tunnel'));
  inReact(() => void socket().says({ type: 'lists', whole: true, projects: [project], chats: [], goals: [], gone: [] }));
  await screen.findByRole('button', { name: /^Model: Opus 5.6/ });
  await user.type(field(), '{Enter}');
  expect(of('chat-begin').at(-1)!.chatId).toBe(begin!.chatId);
});

test('a chat that was on its way when the page was loaded anew is shown while the line is back, and said when it has begun', async () => {
  const user = userEvent.setup();
  socket().opens();
  render(<NewBox projectId="p" ownFolder={false} />);
  const known = () => inReact(() => void socket().says({ type: 'lists', whole: true, projects: [project], chats: [], goals: [], gone: [] }));
  known();
  await screen.findByRole('button', { name: /^Model: Opus 5\.6/ });
  inReact(() => socket().close());
  await user.type(field(), 'In the tunnel{Enter}');
  forgetDrafts();
  anew();
  render(<NewBox projectId="p" ownFolder={false} />);
  inReact(() => socket().opens());
  known();
  expect(screen.getByText('Sending…')).toBeTruthy();
  expect(screen.getByText('In the tunnel')).toBeTruthy();
  const [begin] = of('chat-begin');
  await answersDid(-1);
  expect(screen.queryByText('Sending…')).toBeNull();
  expect(screen.getByText('“In the tunnel” has begun in a chat of its own.')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Open it' }));
  expect(placeNow()).toEqual({ view: 'chat', chatId: begin!.chatId });
  go({ view: 'list' });
});

test('a link in a plan says where it leads, as in the talk', async () => {
  const its = askRow('plan');
  await open({ state: 'asking' }, { ...its, body: { ...its.body, ask: { kind: 'plan', text: 'See [the docs](https://evil.example/x), [this](javascript:alert(1)) and https://a.example/y' } } } as typeof its);
  const link = screen.getByRole('link', { name: /the docs/ });
  expect([link.textContent!.replace('\u00a0', ' '), link.getAttribute('title')]).toEqual(['the docs (evil.example)', 'https://evil.example/x']);
  expect(screen.getByRole('link', { name: 'https://a.example/y' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: /this/ })).toBeNull();
});

test('words written for one project come along to another one that has none', async () => {
  const user = userEvent.setup();
  socket().opens();
  const { rerender } = render(<NewBox projectId="" ownFolder={false} />);
  inReact(() => void socket().says({ type: 'lists', whole: true, projects: [project, { ...project, id: 'q' }], chats: [], goals: [], gone: [] }));
  expect(screen.getByText('Choose a project before you send')).toBeTruthy();
  await user.type(field(), 'Get started{Enter}');
  expect(did()).toEqual([]);
  rerender(<NewBox projectId="p" ownFolder={false} />);
  expect(field().value).toBe('Get started');
  inReact(() => writeDraft('new:q', () => ({ text: 'its own', files: [] })));
  rerender(<NewBox key="q" projectId="q" ownFolder={false} />);
  expect(field().value).toBe('its own');
  rerender(<NewBox projectId="p" ownFolder={false} />);
  expect(field().value).toBe('Get started');
});

test('a picture that is still on its way comes along to the other project as well, and nothing goes without it', async () => {
  const user = userEvent.setup();
  socket().opens();
  const { rerender } = render(<NewBox projectId="p" ownFolder={false} />);
  inReact(() => void socket().says({ type: 'lists', whole: true, projects: [project, { ...project, id: 'q' }], chats: [], goals: [], gone: [] }));
  await screen.findByRole('button', { name: /^Model: Opus 5.6/ });
  await user.type(field(), 'Like this picture');
  FakeRequest.holds = true;
  fireEvent.paste(field(), { clipboardData: { getData: () => '', files: [new File(['x'], 'invoice.pdf')] } });
  await waitFor(() => expect(FakeRequest.all).toHaveLength(1));
  rerender(<NewBox projectId="q" ownFolder={false} />);
  await screen.findByRole('button', { name: /^Model: Opus 5.6/ });
  await user.type(field(), '{Enter}');
  expect(of('chat-begin')).toEqual([]);
  inReact(() => FakeRequest.all[0]!.upload.onprogress!({ loaded: 3, total: 10 }));
  expect(screen.getByText(/^uploading, 30\s?%$/)).toBeTruthy();
  await inReact(async () => FakeRequest.all[0]!.goOn());
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(false));
  await user.type(field(), '{Enter}');
  expect(of('chat-begin')[0]).toMatchObject({ projectId: 'q', message: { text: 'Like this picture', files: [{ name: 'invoice.pdf' }] } });
  expect(draftOf('new:p').files).toEqual([]);
});

test('a new chat that is sent without a line stands there until it goes', async () => {
  const user = userEvent.setup();
  socket().opens();
  render(<NewBox projectId="p" ownFolder={false} />);
  inReact(() => void socket().says({ type: 'lists', whole: true, projects: [project], chats: [], goals: [], gone: [] }));
  await screen.findByRole('button', { name: /^Model: Opus 5.6/ });
  inReact(() => socket().close());
  await user.type(field(), 'Get started{Enter}');
  expect(field().value).toBe('');
  expect(screen.getByText('Get started').closest('[role=status]')!.textContent).toContain('goes when the connection is back');
  await user.click(screen.getByRole('button', { name: 'Take back into the box' }));
  await waitFor(() => expect(field().value).toBe('Get started'));
  expect(screen.queryByRole('alert')).toBeNull();
  await user.type(field(), '{Enter}');
  expect(field().value).toBe('');
});

test('the agent chosen for a new chat comes along to another project, unless that has words of its own', async () => {
  const user = userEvent.setup();
  socket().opens();
  const { rerender } = render(<NewBox projectId="p" ownFolder={false} />);
  inReact(() => void socket().says({ type: 'lists', whole: true, projects: [project, { ...project, id: 'q' }, { ...project, id: 'r' }], chats: [], goals: [], gone: [] }));
  await user.click(await screen.findByRole('button', { name: /^Model: Opus 5.6/ }));
  await pageOf(user, 'Codex');
  await user.click(screen.getByRole('menuitemradio', { name: /Terra/ }));
  rerender(<NewBox projectId="q" ownFolder={false} />);
  expect(await screen.findByRole('button', { name: /Model: .*Terra/ })).toBeTruthy();
  inReact(() => writeDraft('new:r', () => ({ text: 'its own', files: [] })));
  rerender(<NewBox projectId="r" ownFolder={false} />);
  expect(await screen.findByRole('button', { name: /^Model: Opus 5.6/ })).toBeTruthy();
});

test('when nothing can be sent the box says which, and keeps the words', async () => {
  answers['/api/agents'] = { agents: [{ ...agents[0]!, signedIn: false, toDo: { command: 'claude login' } }], first: null };
  await open();
  inReact(() => writeDraft(chatId, () => ({ text: 'kept', files: [] })));
  await screen.findByText(/Claude is not signed in/);
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
  fireEvent.keyDown(field(), { key: 'Enter' });
  expect(did()).toEqual([]);
  expect(field().value).toBe('kept');
});

// ---- Questions

test('a permission shows command, folder and every other field, and a double press answers once', async () => {
  const user = userEvent.setup();
  await open({ state: 'asking' }, askRow('run'));
  expect(screen.queryByRole('combobox')).toBeNull();
  const card = screen.getByRole('region', { name: 'Claude wants to run a command' });
  for (const text of ['npm run build', '/Users/sam/playground/cindertrack', 'Runs at most', '10 min', 'Build the new version to measure the real page again.']) expect(within(card).getByText(text)).toBeTruthy();
  await user.dblClick(screen.getByRole('button', { name: /Run it once/ }));
  expect(of('answer')).toEqual([{ type: 'answer', chatId, askId: 'ask-run', answer: { kind: 'choice', choiceId: 'once' } }]);
});

test('what a helper asks the person stands over the box of its parent, says whose it is, and is answered there', async () => {
  const user = userEvent.setup();
  await open();
  await user.type(field(), 'half a line');
  const helper = { name: 'Measure the home page', role: null, goalId: null, state: 'running' as const, how: null, place: null, asks: 'person' as const, beganAt: 1, endedAt: null };
  const line = { ...chat({ state: 'asking' }), id: 'helperaaaaaa', parentChatId: chatId, helper };
  const says = (more: object) => inReact(() => void socket().says({ type: 'lists', whole: false, projects: [], chats: [{ ...line, ...more }], goals: [], gone: [] }));
  const hears = (item: ReturnType<typeof askRow>) => inReact(() => void socket().says({ type: 'rows', chatId: 'helperaaaaaa', cursor: { epoch: 0, seq: item.lastSeq }, reset: false, items: [item] }));
  says({ helper: { ...helper, asks: 'parent' } });
  hears(askRow('run'));
  expect(screen.queryByRole('region')).toBeNull();

  says({});
  hears(askRow('run'));
  const card = await screen.findByRole('region', { name: 'Claude wants to run a command' });
  expect(within(card).getByRole('link', { name: 'subagent Measure the home page' }).getAttribute('href')).toContain('helperaaaaaa');
  expect(field().value).toBe('half a line');
  expect(document.activeElement).toBe(field());
  expect(socket().of('visible').at(-1)).toMatchObject({ chatId });
  await user.click(within(card).getByRole('button', { name: /Run it once/ }));
  expect(of('answer')).toEqual([{ type: 'answer', chatId: 'helperaaaaaa', askId: 'ask-run', answer: { kind: 'choice', choiceId: 'once' } }]);

  hears({ ...askRow('run'), lastSeq: 8, body: { ...askRow('run').body, state: 'answered', answer: { kind: 'choice', choiceId: 'once' }, by: 'This computer' } } as ReturnType<typeof askRow>);
  says({ state: 'working', helper: { ...helper, asks: null } });
  expect(screen.queryByRole('region')).toBeNull();
  expect(screen.getByText('subagent Measure the home page')).toBeTruthy();
});

test('"always" says exactly what is allowed from then on', async () => {
  const user = userEvent.setup();
  await open({ state: 'asking' }, askRow('run'));
  await user.click(screen.getByRole('button', { name: 'Always allow…' }));
  const rules = screen.getByRole('group', { name: 'From now on, allow without asking:' });
  expect(within(rules).getAllByText('Bash(npm run build:*)')).toHaveLength(2);
  await user.click(within(rules).getByRole('button', { name: 'In this project' }));
  expect(of('answer')[0]!.answer).toEqual({ kind: 'choice', choiceId: 'project' });
});

test('a rule one gave can be taken back where it was given; what only the agent can take back has no button', async () => {
  const user = userEvent.setup();
  answers['/api/agents'] = { agents: [{ ...agents[0]!, forgetsRules: true }], first: 'claude' };
  await open({ state: 'asking' }, askRow('run'));
  over('run', { answer: { kind: 'choice', choiceId: 'project' }, by: 'This computer' });
  expect(screen.getByText('Bash(npm run build:*)')).toBeTruthy();
  await user.click(await screen.findByRole('button', { name: 'Ask again from now on' }));
  expect(of('rule-undo')).toEqual([{ type: 'rule-undo', chatId, askId: 'ask-run' }]);
  over('run', { answer: { kind: 'choice', choiceId: 'project' }, by: 'This computer', undone: true });
  expect(screen.getByText('taken back, asked again from the next turn on')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Ask again from now on' })).toBeNull();

  anew();
  answers['/api/agents'] = { agents, first: 'claude' };
  forgetAnswers();
  await open({ state: 'asking' }, askRow('run'));
  over('run', { answer: { kind: 'choice', choiceId: 'project' }, by: 'This computer' });
  expect(screen.queryByRole('button', { name: 'Ask again from now on' })).toBeNull();
  over('run', { answer: { kind: 'choice', choiceId: 'chat' }, by: 'This computer' });
  expect(screen.getByRole('button', { name: 'Ask again from now on' })).toBeTruthy();
});

test('words instead are a no with a note; beside a yes they go to the box and are not lost', async () => {
  const user = userEvent.setup();
  await open({ state: 'asking' }, askRow('run'));
  await user.type(screen.getByRole('textbox', { name: 'Tell Claude to do something else' }), 'run the tests first{Enter}');
  expect(of('answer')[0]!.answer).toEqual({ kind: 'choice', choiceId: 'no', note: 'run the tests first' });
  anew();
  // On a phone Enter is far, and the button is there.
  localStorage.clear();
  await open({ state: 'asking' }, askRow('run'));
  await user.type(screen.getByRole('textbox', { name: 'Tell Claude to do something else' }), 'wait for me');
  await user.click(screen.getByRole('button', { name: /Refuse/ }));
  expect(of('answer').at(-1)!.answer).toEqual({ kind: 'choice', choiceId: 'no', note: 'wait for me' });
  anew();
  localStorage.clear();
  await open({ state: 'asking' }, askRow('change'));
  await user.type(screen.getByRole('textbox', { name: 'Tell Claude to do something else' }), 'measure it again');
  await user.click(screen.getByRole('button', { name: /Allow once/ }));
  await answersDid(-1);
  expect(draftOf(chatId).text).toBe('measure it again');
});

test('what is dangerous has the no in front: that is what a stray Enter takes, and not at once', async () => {
  await open({ state: 'asking' }, askRow('danger'));
  const card = screen.getByRole('region');
  expect(document.activeElement).toBe(card);
  const now = vi.spyOn(performance, 'now');
  const start = performance.now();
  fireEvent.keyDown(card, { key: 'Enter' });
  expect(of('answer')).toEqual([]);
  now.mockReturnValue(start + 500);
  fireEvent.keyDown(card, { key: 'Enter', repeat: true });
  expect(of('answer')).toEqual([]);
  fireEvent.keyDown(card, { key: 'Enter' });
  expect(of('answer')[0]!.answer).toEqual({ kind: 'choice', choiceId: 'no' });
  now.mockRestore();
});

test('while a question waits the turn can be stopped from the card; that is no answer, and what was typed comes into the box', async () => {
  const user = userEvent.setup();
  await open({ state: 'asking' }, askRow('run'));
  await user.click(within(screen.getByRole('region')).getByRole('button', { name: 'Stop' }));
  expect(did().map(({ type }) => type)).toEqual(['stop']);
  // On a permission the key says no, as it always did.
  const now = vi.spyOn(performance, 'now');
  now.mockReturnValue(performance.now() + 500);
  fireEvent.keyDown(screen.getByRole('region'), { key: 'Escape' });
  expect(of('answer')[0]!.answer).toEqual({ kind: 'choice', choiceId: 'no' });
  now.mockRestore();

  anew();
  // The clock stands: the first press comes while the card is new, however slow the computer.
  const shown = performance.now();
  const later = vi.spyOn(performance, 'now').mockReturnValue(shown);
  await open({ state: 'asking' }, askRow('several'));
  const words = within(screen.getByRole('region')).getByRole('textbox');
  await user.type(words, 'both of them');
  fireEvent.keyDown(words, { key: 'Escape' });
  expect(of('stop')).toEqual([]);
  later.mockReturnValue(shown + 500);
  fireEvent.keyDown(words, { key: 'Escape', repeat: true });
  fireEvent.keyDown(words, { key: 'Escape', isComposing: true });
  expect(of('stop')).toEqual([]);
  fireEvent.keyDown(words, { key: 'Escape' });
  later.mockRestore();
  expect(did().map(({ type }) => type)).toEqual(['stop']);
  over('several', { state: 'gone' });
  await waitFor(() => expect(draftOf(chatId).text).toBe('both of them'));
});

test('on a permission Escape closes the open rules first, and only then says no, also with a button in focus', async () => {
  const user = userEvent.setup();
  await open({ state: 'asking' }, askRow('run'));
  const now = vi.spyOn(performance, 'now');
  now.mockReturnValue(performance.now() + 500);
  const always = screen.getByRole('button', { name: 'Always allow…' });
  await user.click(always);
  const rules = () => screen.queryAllByRole('group').filter((group) => group.matches('.lasting'));
  expect(rules().length).toBeGreaterThan(0);
  within(rules()[0]!).getAllByRole('button')[0]!.focus();
  await user.keyboard('{Escape}');
  expect([rules(), of('answer'), document.activeElement]).toEqual([[], [], always]);
  await user.keyboard('{Escape}');
  expect(of('answer')[0]!.answer).toEqual({ kind: 'choice', choiceId: 'no' });
  now.mockRestore();
});

test('a question that came between two turns has no turn to stop', async () => {
  await open({ state: 'asking' }, { ...askRow('run'), turnId: null });
  expect(within(screen.getByRole('region')).queryByRole('button', { name: 'Stop' })).toBeNull();
});

test('several wait in a line, the longest first, and a second tap does not answer the next', async () => {
  const user = userEvent.setup();
  await open({ state: 'asking' }, askRow('short', 10_000, 6), askRow('run', 90_000, 5));
  expect(screen.getByText('1 more waits')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: /Run it once/ }));
  over('run', { answer: { kind: 'choice', choiceId: 'once' }, by: 'This computer' });
  await user.click(screen.getByRole('button', { name: 'All right' }));
  expect(of('answer')).toHaveLength(1);
});

test('a picture still on its way to an answer that somebody else has given comes into the box', async () => {
  await open({ state: 'asking' }, askRow('short'));
  FakeRequest.holds = true;
  fireEvent.paste(screen.getByRole('textbox', { name: 'Another answer…' }), { clipboardData: { getData: () => '', files: [new File(['x'], 'sketch.pdf')] } });
  await waitFor(() => expect(FakeRequest.all).toHaveLength(1));
  over('short', { answer: { kind: 'replies', replies: {} }, by: 'iPhone' });
  await inReact(async () => FakeRequest.all[0]!.goOn());
  await waitFor(() => expect(draftOf(chatId).files.map(({ name }) => name)).toEqual(['sketch.pdf']));
});

test('an answer goes from over the box when its turn is over; that a question has lapsed stays', async () => {
  await open({ state: 'asking' }, askRow('run'));
  over('run', { answer: { kind: 'choice', choiceId: 'once' }, by: 'Phone' });
  expect(screen.getByText('Allowed once')).toBeTruthy();
  lists(chat({ state: 'resting' }));
  expect(screen.queryByText('Allowed once')).toBeNull();

  anew();
  await open({ state: 'asking' }, askRow('run'));
  over('run', { state: 'gone' });
  lists(chat({ state: 'resting' }));
  expect(screen.getByText('This question has lapsed')).toBeTruthy();
});

test('of several questions each stands with its own answer', async () => {
  await open({ state: 'asking' }, askRow('several'));
  over('several', { answer: { kind: 'replies', replies: { db: { options: ['pg'] }, os: { options: ['mac', 'linux'] } } }, by: 'Phone' });
  expect(screen.getAllByRole('listitem').map((line) => line.textContent)).toEqual([
    'Where should the numbers be kept?Answered: PostgresAnswered on Phone', 'Which systems does it run on?Answered: macOS, Linux', 'What is the API key of the meter?Skipped',
  ]);
});

test('an archived chat says so, and is taken out from there', async () => {
  const user = userEvent.setup();
  await open({ archivedAt: 1 });
  expect(screen.getByText(/^This chat is in the archive/)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Take out of the archive' }));
  expect(of('archive')).toEqual([{ type: 'archive', chatId, archived: false }]);
});

test('an answer stays in view until one looks elsewhere; one from another device says from where, and half a note is kept', async () => {
  const user = userEvent.setup();
  await open({ state: 'asking' }, askRow('run'));
  await user.type(screen.getByRole('textbox', { name: 'Tell Claude to do something else' }), 'hold on');
  over('run', { answer: { kind: 'choice', choiceId: 'no' }, by: 'Phone' });
  expect(screen.queryByRole('region', { name: /wants to run/ })).toBeNull();
  const record = screen.getByText('Refused').closest('ul')!;
  expect(record.textContent).toContain('Answered on Phone');
  expect(field().value).toBe('hold on');
  fireEvent.pointerDown(record);
  expect(screen.queryByText('Refused')).toBeTruthy();
  fireEvent.pointerDown(field());
  expect(screen.queryByText('Refused')).toBeNull();
});

test('a question that comes while somebody writes takes neither the box nor the keys', async () => {
  const user = userEvent.setup();
  await open({ state: 'working' });
  await user.type(field(), 'still writing');
  rows(askRow('run'));
  expect(document.activeElement).toBe(field());
  await user.keyboard(' more');
  expect(field().value).toBe('still writing more');
  expect(screen.getByRole('button', { name: /Run it once/ })).toBeTruthy();
  expect(did()).toEqual([]);
});

test('several questions go step by step, with several choices, own words and a secret that is stored nowhere', async () => {
  const user = userEvent.setup();
  await open({ state: 'asking' }, askRow('several'));
  await user.click(screen.getByRole('radio', { name: /SQLite/ }));
  await user.click(screen.getByRole('button', { name: 'Next' }));
  await user.click(screen.getByRole('checkbox', { name: 'macOS' }));
  await user.click(screen.getByRole('checkbox', { name: 'Linux' }));
  await user.click(screen.getByRole('button', { name: 'Next' }));
  const secret = screen.getByLabelText<HTMLInputElement>('What is the API key of the meter?');
  expect(secret.type).toBe('password');
  await user.type(secret, 'k-123');
  await user.click(screen.getByRole('button', { name: 'Show what is written' }));
  expect([secret.type, secret.value]).toEqual(['text', 'k-123']);
  await user.click(screen.getByRole('button', { name: 'Hide what is written' }));
  expect(secret.type).toBe('password');
  // Shown once, it is hidden again when one comes back to it.
  await user.click(screen.getByRole('button', { name: 'Show what is written' }));
  await user.click(screen.getByRole('button', { name: 'Back' }));
  await user.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByLabelText<HTMLInputElement>('What is the API key of the meter?').type).toBe('password');
  expect(JSON.stringify({ ...sessionStorage, ...localStorage })).not.toContain('k-123');
  await user.click(screen.getByRole('button', { name: 'Send the answer' }));
  expect(of('answer')[0]!.answer).toEqual({ kind: 'replies', replies: { db: { options: ['sqlite'] }, os: { options: ['mac', 'linux'] }, key: { options: [], text: 'k-123' } } });
});

test('a secret that is half typed stays when the pictures close and open, and is stored nowhere', async () => {
  const user = userEvent.setup();
  const { pictures } = asksOf.pictures as Extract<Ask, { kind: 'question' }>;
  await open({ state: 'asking' }, askRow('secret', 40_000, 5, { kind: 'question', pictures: pictures!, questions: [{ id: 'key', text: 'Which key?', many: false, free: true, secret: true, options: [] }] }));
  for (const picture of dialog()!.querySelectorAll('img')) fireEvent.load(picture);
  await user.type(within(dialog()!).getByLabelText('Which key?'), 'k-1');
  await user.click(within(dialog()!).getByRole('button', { name: 'Back to the question' }));
  await user.type(screen.getByLabelText('Which key?'), '23');
  await user.click(screen.getByRole('button', { name: 'See 2 pictures' }));
  expect(within(dialog()!).getByLabelText<HTMLInputElement>('Which key?').value).toBe('k-123');
  expect(JSON.stringify({ ...sessionStorage, ...localStorage })).not.toContain('k-1');
});

test('files that the agent does not take after its answer are back in the box, and that is said', async () => {
  const user = userEvent.setup();
  await open({ state: 'asking' }, askRow('short'));
  fireEvent.paste(screen.getByRole('textbox', { name: 'Another answer…' }), { clipboardData: { getData: () => '', files: [new File(['x'], 'sketch.png', { type: 'image/png' })] } });
  await screen.findByRole('img', { name: 'sketch.png' });
  await user.click(screen.getByRole('button', { name: 'Send the answer' }));
  await answersDid(-1);
  await answersDid(-1, { code: 'cannot', text: 'This file is not here any more.' });
  expect(draftOf(chatId).files.map(({ name }) => name)).toEqual(['sketch.png']);
  expect(lastNote()!.text).not.toBe('');
});

test('files go right after the answer they belong to; with one that was passed over they go to the box', async () => {
  const user = userEvent.setup();
  await open({ state: 'asking' }, askRow('short'));
  const picture = new File(['x'], 'sketch.png', { type: 'image/png' });
  fireEvent.paste(screen.getByRole('textbox', { name: 'Another answer…' }), { clipboardData: { getData: () => '', files: [picture] } });
  await screen.findByRole('img', { name: 'sketch.png' });
  await user.click(screen.getByRole('button', { name: 'Send the answer' }));
  expect(of('answer')[0]!.answer).toEqual({ kind: 'replies', replies: { q: { options: [], text: '(1 file follows right after this answer)' } } });
  expect(of('steer')).toEqual([]);
  await answersDid(-1);
  expect(of('steer')[0]!.message).toMatchObject({ text: 'Files that go with the answer to: Reordering the chats 1 second later saves 40 redraws a minute. Is that all right?', files: [{ name: 'sketch.png' }] });

  anew();
  await open({ state: 'asking' }, askRow('plan'));
  fireEvent.drop(document.body, { dataTransfer: { types: ['Files'], files: [picture] } });
  await screen.findByRole('img', { name: 'sketch.png' });
  over('plan', { answer: { kind: 'plan', agreed: true }, by: 'Phone' });
  expect(draftOf(chatId).files.map(({ name }) => name)).toEqual(['sketch.png']);
});

test('a plan is agreed to, or sent back with what to change', async () => {
  const user = userEvent.setup();
  await open({ state: 'asking' }, askRow('plan'));
  expect(screen.getByText('The fire ring runs evenly')).toBeTruthy();
  // It asks first what to change.
  await user.click(screen.getByRole('button', { name: 'Send back…' }));
  expect(of('answer')).toEqual([]);
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'What should change in the plan?' }));
  await user.keyboard('drop step 2');
  await user.click(screen.getByRole('button', { name: 'Send back…' }));
  expect(of('answer')[0]!.answer).toEqual({ kind: 'plan', agreed: false, note: 'drop step 2' });

  // One that was told as an answer stands right above, and is not said twice.
  anew();
  await open({ state: 'asking' }, words(1, asksOf.plan!.kind === 'plan' ? asksOf.plan!.text : ''), askRow('plan'));
  expect(screen.getByRole('button', { name: 'Send back…' })).toBeTruthy();
  expect(screen.queryByText('The fire ring runs evenly')).toBeNull();
});

test('a form that was half filled in is so again after the page was loaded anew', async () => {
  const user = userEvent.setup();
  await open({ state: 'asking' }, askRow('form'));
  await user.type(screen.getByLabelText('Task name'), 'Fix a bug');
  await user.selectOptions(screen.getByLabelText('Team'), 'core');
  await user.click(screen.getByLabelText('polish'));
  anew();
  await open({ state: 'asking' }, askRow('form'));
  expect(screen.getByLabelText<HTMLInputElement>('Task name').value).toBe('Fix a bug');
  expect(screen.getByLabelText<HTMLSelectElement>('Team').value).toBe('core');
  expect(screen.getByLabelText<HTMLInputElement>('polish').checked).toBe(true);
});

test('of several questions the next one has the focus when the button before it is gone', async () => {
  const user = userEvent.setup();
  await open({ state: 'asking' }, askRow('several'));
  await user.click(screen.getByRole('button', { name: 'Next' }));
  expect(document.activeElement!.className).toBe('question');
  expect(document.activeElement!.textContent).toContain('Which systems does it run on?');
});

test('a form is checked before it goes; an address opens only as a page of the web', async () => {
  const user = userEvent.setup();
  await open({ state: 'asking' }, askRow('form'));
  await user.type(screen.getByLabelText('Task name'), 'Fix a bug');
  await user.selectOptions(screen.getByLabelText('Team'), 'core');
  await user.type(screen.getByLabelText('Points'), '3');
  await user.click(screen.getByLabelText('polish'));
  await user.click(screen.getByRole('button', { name: 'Send the answer' }));
  expect(of('answer')[0]!.answer).toEqual({ kind: 'form', sent: true, values: { title: 'Fix a bug', team: 'core', points: 3, urgent: false, tags: ['polish'] } });

  anew();
  const opened = vi.fn();
  vi.stubGlobal('open', opened);
  await open({ state: 'asking' }, askRow('page'));
  await user.click(screen.getByRole('button', { name: 'Open github.com' }));
  expect(String(opened.mock.calls[0]![0])).toBe('https://github.com/login/device?code=ABCD-1234');
  expect(screen.getByRole('button', { name: 'Done on that page' })).toBeTruthy();
});

test('without a connection a question stays, says why, and takes no answer', async () => {
  const user = userEvent.setup();
  await open({ state: 'asking' }, askRow('run'));
  inReact(() => socket().close());
  expect(screen.getByText('No connection. You can answer when it is back.')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: /Run it once/ }));
  expect(of('answer')).toEqual([]);
});

// ---- See first, then choose

const dialog = () => document.querySelector('dialog[open]') as HTMLElement | null;

test('pictures open by themselves with the choices in reach; back to the question and not twice in one turn', async () => {
  const user = userEvent.setup();
  await open({ state: 'asking' }, askRow('pictures'));
  expect(dialog()).toBeTruthy();
  const inside = within(dialog()!);
  expect(inside.getByText('Which way do you choose?', { selector: 'h1' })).toBeTruthy();
  for (const picture of dialog()!.querySelectorAll('img')) fireEvent.load(picture);
  await user.click(inside.getByRole('button', { name: 'Next picture' }));
  await user.click(inside.getByRole('button', { name: 'Back to the question' }));
  expect(dialog()).toBeNull();
  await user.click(screen.getByRole('button', { name: 'See 2 pictures' }));
  expect(dialog()).toBeTruthy();
  await user.click(within(dialog()!).getByRole('radio', { name: 'Newspaper' }));
  expect(of('answer'), 'its picture is looked at first').toEqual([]);
  await user.click(within(dialog()!).getByRole('button', { name: 'Send the answer' }));
  expect(of('answer')[0]!.answer).toEqual({ kind: 'replies', replies: { q: { options: ['b'] } } });

  anew();
  await open({ state: 'asking' }, askRow('pictures'));
  expect(dialog()).toBeNull();
  expect(screen.getByRole('button', { name: 'See 2 pictures' })).toBeTruthy();
});

test('one after the other, the picture that is seen is that of the choice', async () => {
  const user = userEvent.setup();
  await open({ state: 'asking' }, askRow('colours'));
  const inside = within(dialog()!);
  for (const picture of dialog()!.querySelectorAll('img')) fireEvent.load(picture);
  const seen = () => [...dialog()!.querySelectorAll('figure:not([hidden])')].map((one) => one.textContent);
  expect(seen()).toEqual(['Brown']);
  await user.click(inside.getByRole('radio', { name: 'Green' }));
  expect(seen()).toEqual(['Green']);
  await user.click(inside.getByRole('button', { name: 'Previous picture' }));
  await user.click(inside.getByRole('radio', { name: 'Green' }));
  expect(seen()).toEqual(['Green']);
  // The next question has no pictures: the last one stays, and going back shows what was chosen.
  await user.click(inside.getByRole('button', { name: 'Next' }));
  await user.click(inside.getByRole('button', { name: 'Previous picture' }));
  await user.click(inside.getByRole('button', { name: 'Back' }));
  expect(seen()).toEqual(['Green']);
});

test('a picture that does not load is named; with none nothing opens', async () => {
  await open({ state: 'asking' }, askRow('lost'));
  for (const picture of [...dialog()!.querySelectorAll('img')]) picture.src.includes('gone') ? fireEvent.error(picture) : fireEvent.load(picture);
  expect(within(dialog()!).getByText(/gone\.png/)).toBeTruthy();
  expect(within(dialog()!).getByText('Something you should see before you answer is missing.')).toBeTruthy();
  for (const picture of [...dialog()!.querySelectorAll('img')]) fireEvent.error(picture);
  expect(dialog()).toBeNull();
  expect(screen.getByText(/a\.svg/)).toBeTruthy();
  anew();
  await open({ state: 'asking' }, askRow('short'));
  expect(dialog()).toBeNull();
});

test('pictures wait while somebody is in the middle of a word', async () => {
  const user = userEvent.setup();
  await open({ state: 'working' });
  await user.type(field(), 'still writing');
  rows(askRow('pictures'));
  expect(dialog()).toBeNull();
  await user.clear(field());
  expect(dialog()).toBeTruthy();
});

test('two windows with the same new chat begin two: a window that was opened by the other has all of its store', async () => {
  socket().opens();
  render(<NewBox projectId="p" ownFolder={false} />);
  lists(chat());
  await screen.findByRole('button', { name: /^Model: / });
  const taken = JSON.parse(sessionStorage.getItem('cindertrack.unsent.new:p/id')!) as string;
  // The other one has sent its first message.
  lists(chat({ id: taken }));
  fireEvent.change(field(), { target: { value: 'Second job' } });
  fireEvent.keyDown(field(), { key: 'Enter' });
  const [begin] = of('chat-begin');
  expect(begin!.chatId).not.toBe(taken);
  await answersDid(-1);
  expect(placeNow()).toEqual({ view: 'chat', chatId: begin!.chatId });
});

test('a new chat begun while another still begins is a chat of its own, and nobody is taken away from where they are by then', async () => {
  const inNew = () => render(<NewBox projectId="p" ownFolder />);
  const write = (text: string) => { fireEvent.change(field(), { target: { value: text } }); fireEvent.keyDown(field(), { key: 'Enter' }); };
  const isReady = () => screen.findByRole('button', { name: /^Model: / });
  socket().opens();
  const first = inNew();
  lists(chat());
  await isReady();
  write('First job');
  first.unmount();
  inReact(() => go({ view: 'chat', chatId }));
  const second = inNew();
  await isReady();
  write('Second job');
  const begins = of('chat-begin');
  expect(begins.map(({ message }) => message.text)).toEqual(['First job', 'Second job']);
  expect(begins[1]!.chatId).not.toBe(begins[0]!.chatId);

  await answersDid(-2);
  expect(placeNow()).toEqual({ view: 'chat', chatId });
  expect(screen.getByText('“First job” has begun in a chat of its own.')).toBeTruthy();
  await answersDid(-1);
  expect(placeNow()).toEqual({ view: 'chat', chatId: begins[1]!.chatId });

  await userEvent.click(screen.getByRole('button', { name: 'Open it' }));
  expect(placeNow()).toEqual({ view: 'chat', chatId: begins[0]!.chatId });

  // Refused after one has left: the words and the reason wait in the next box.
  write('Third job');
  second.unmount();
  await answersDid(-1, { code: 'no-project', text: 'There is no such project.' });
  inNew();
  await isReady();
  expect(field().value).toBe('Third job');
  expect(screen.getByRole('alert').textContent).toContain('There is no such project.');
});

test('the box always says how full the context is, and folds it', async () => {
  const user = userEvent.setup();
  await open({ context: null });
  expect(screen.queryByRole('button', { name: /full$/ })).toBeNull();
  lists(chat({ context: { used: 0, size: 200_000 } }));
  expect(screen.getByRole('button', { name: '0% full' }).textContent).toBe('0%');
  lists(chat({ context: { used: 124_000, size: 200_000 } }));
  const word = screen.getByRole('button', { name: '62% full' });
  expect([word.title, word.dataset.nearly]).toEqual(['Context: 124,000 of 200,000 tokens', undefined]);
  lists(chat({ context: { used: 171_000, size: 200_000 } }));
  expect(screen.getByRole('button', { name: '85% full' }).dataset.nearly).toBe('true');
  await user.click(screen.getByRole('button', { name: '85% full' }));
  const asks = await screen.findByRole('dialog', { name: 'Compact the context of “A smoother app”?', hidden: true });
  expect(asks.textContent).toMatch(/is 85% full.*details may get lost/);
  await user.click(within(asks).getByRole('button', { name: 'Cancel', hidden: true }));
  expect([screen.queryByRole('dialog', { hidden: true }), of('fold')]).toEqual([null, []]);
  await user.click(screen.getByRole('button', { name: '85% full' }));
  await user.click(within(await screen.findByRole('dialog', { hidden: true })).getByRole('button', { name: 'Compact the context', hidden: true }));
  expect(of('fold')).toEqual([{ type: 'fold', chatId }]);
  const { id } = socket().of('do').find(({ action }) => action.type === 'fold')!;
  inReact(() => void socket().says({ type: 'did', id, error: { code: 'busy', text: 'The agent is at work. Stop it first, or wait for its end.' } }));
  expect(await screen.findByText(/^Not done/)).toBeTruthy();
});

test('behind the plus the context is folded after the same question, which says when the cache is cold', async () => {
  const user = userEvent.setup();
  await open({ warmUntil: 1, context: { used: 20_000, size: 200_000 } });
  await plus(user);
  await user.click(entry('Context')!);
  await user.click(await screen.findByRole('menuitem', { name: 'Compact the context' }));
  const asks = await screen.findByRole('dialog', { name: /^Compact the context of/, hidden: true });
  expect([asks.textContent!.includes('The cache is cold'), of('fold')]).toEqual([true, []]);
  await user.click(within(asks).getByRole('button', { name: 'Go on in a fresh session', hidden: true }));
  expect([of('fold'), of('fresh')]).toEqual([[], [{ type: 'fresh', chatId }]]);
});

test('while the agent works, or where it cannot fold, the context is only told', async () => {
  const user = userEvent.setup();
  await open({ state: 'working', context: { used: 150_000, size: 200_000 } });
  await user.click(screen.getByRole('button', { name: '75% full' }));
  expect(screen.getByText('It can be compacted when this turn is over')).toBeTruthy();
  expect(screen.queryByRole('menuitem', { name: 'Compact the context' })).toBeNull();
  cleanup();
  forgetAnswers();
  answers['/api/agents'] = { agents: agents.map((agent) => ({ ...agent, abilities: { ...agent.abilities, fold: false } })), first: 'claude' };
  openLive({ open: openFake });
  await open({ context: { used: 150_000, size: 200_000 } });
  await user.click(screen.getByRole('button', { name: '75% full' }));
  expect(screen.getByText('Context: 150,000 of 200,000 tokens')).toBeTruthy();
  expect(screen.queryByRole('menuitem', { name: 'Compact the context' })).toBeNull();
});

/** The tab is closed, and another one is opened. */
function anotherTab(): void {
  cleanup();
  sessionStorage.clear();
  forgetDrafts();
  forgetAnswered();
  openLive({ open: openFake });
}
async function openNew(): Promise<void> {
  socket().opens();
  render(<NewBox projectId="p" ownFolder={false} />);
  inReact(() => void socket().says({ type: 'lists', whole: true, projects: [project], chats: [], goals: [], gone: [] }));
  await screen.findByRole('button', { name: /^Model/ });
}

test('what was chosen for the first words of a chat lives as long as they do', async () => {
  const user = userEvent.setup();
  await openNew();
  await user.type(field(), 'Measure again');
  await user.click(screen.getByRole('button', { name: /^Model: Opus 5.6/ }));
  await pageOf(user, 'Codex');
  await user.click(screen.getByRole('menuitemradio', { name: /^GPT-6 Terra/ }));
  await user.click(screen.getByRole('button', { name: /^Permission/ }));
  await user.click(screen.getByRole('menuitem', { name: /^More/ }));
  await user.click(screen.getByRole('menuitemradio', { name: /^Read only/ }));
  anotherTab();
  await openNew();
  expect(field().value).toBe('Measure again');
  await user.type(field(), '{Enter}');
  expect(of('chat-begin')[0]).toMatchObject({ adapter: 'codex', options: { model: 'gpt-6-terra', permission: 'read' }, message: { text: 'Measure again' } });
  anotherTab();
  await openNew();
  expect(screen.getByRole('button', { name: /^Model: Opus 5.6/ }), 'the words are gone, and so is the choice').toBeTruthy();
  await user.click(screen.getByRole('button', { name: /^Model: Opus 5.6/ }));
  await user.click(screen.getByRole('menuitemradio', { name: /^Sonnet/ }));
  anotherTab();
  await openNew();
  expect(screen.getByRole('button', { name: /^Model: Opus 5.6/ })).toBeTruthy();
});

test('a new chat begins as the last one here did, and another agent as its own last one', async () => {
  const user = userEvent.setup();
  answers['/api/agents'] = { agents: agents.map((agent) => ({ ...agent, ...(agent.id === 'claude' && { last: { model: 'sonnet', effort: 'max' } }), ...(agent.id === 'codex' && { last: { model: 'gpt-6-luna', effort: 'low' } }) })), first: 'claude' };
  await openNew();
  expect(screen.getByRole('button', { name: /^Model: Sonnet 5.6/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /Effort: Max$/ }).textContent).toBe('SonnetMax');
  await user.click(screen.getByRole('button', { name: /^Model: Sonnet 5.6/ }));
  await pageOf(user, 'Codex');
  await user.click(screen.getByRole('menuitemradio', { name: /^GPT-6 Luna/ }));
  await user.type(field(), 'x{Enter}');
  expect(of('chat-begin')[0]).toMatchObject({ adapter: 'codex', options: { model: 'gpt-6-luna', effort: 'low', permission: 'ask' } });
});

test('half an answer is there again in another tab, and gone once its question has its answer', async () => {
  const user = userEvent.setup();
  await open({ state: 'asking' }, askRow('several'));
  await user.click(screen.getByRole('radio', { name: /Postgres/ }));
  anotherTab();
  await open({ state: 'asking' }, askRow('several'));
  expect(screen.getByRole('radio', { name: /Postgres/ }).getAttribute('aria-checked')).toBe('true');
  over('several', { answer: { kind: 'replies', replies: {} }, by: 'Phone' });
  expect(Object.keys(localStorage).filter((name) => name.includes('unsent'))).toEqual([]);
});

test('many models: the last three used stand first, makers are headings, and what is typed finds at once', async () => {
  const user = userEvent.setup();
  answers['/api/agents'] = { agents: [...agents, opencode], first: 'opencode' };
  const ran = (id: string, adapter: string, model: string, changedAt: number) => ({ ...chat(), id, adapter, changedAt, options: { model, effort: null, permission: 'ask' as const, fast: false } });
  socket().opens();
  render(<NewBox projectId="p" ownFolder={false} />);
  const chats = [ran('c1', 'claude', 'haiku', 1), ran('c2', 'opencode', 'openrouter-glm-6', 5), ran('c3', 'claude', 'sonnet', 4), ran('c4', 'opencode', 'openrouter-glm-6', 3), ran('c5', 'codex', 'gone', 9), ran('c6', 'codex', 'gpt-6-sol', 2)];
  inReact(() => void socket().says({ type: 'lists', whole: true, projects: [project], chats, goals: [], gone: [] }));
  await user.click(await screen.findByRole('button', { name: /^Model: Default/ }));
  const group = (name: string | RegExp) => within(screen.getByRole('menu', { name })).getAllByRole('menuitemradio').map((one) => one.querySelector('bdi')!.textContent);
  expect(screen.queryByText('Used lately')).toBeNull();
  expect(group('OpenRouter')).toEqual(['Hy4.1 flash', 'DeepSeek V4.1 Flash', 'GLM 6', 'MiniMax M4', 'Kimi K3.5']);
  await pageOf(user, 'Used lately, and presets');
  expect(group('Used lately')).toEqual(['GLM 6', 'Sonnet 5.6', 'GPT-6 Sol']);
  // Of every agent, whichever page is open.
  await user.type(screen.getByRole('searchbox'), 'sonnet');
  expect(lines()).toEqual(['Sonnet 5.6']);
  expect(screen.getByRole('menu', { name: /Claude$/ }), 'whose it is').toBeTruthy();
  await user.clear(screen.getByRole('searchbox'));
  await user.type(screen.getByRole('searchbox'), 'openrouter glm');
  expect(lines()).toEqual(['GLM 6 OpenRouter']);
  await user.keyboard('{Enter}');
  expect(screen.getByRole('tab', { name: 'OpenCode' }).getAttribute('aria-selected'), 'the sheet stays, at its agent').toBe('true');
  expect(screen.getByRole('button', { name: /^Model: GLM 6/ })).toBeTruthy();
  expect(slider().getAttribute('aria-valuetext'), 'nobody knows which it takes by itself').toBe('Default');
});

const presets = [
  { id: 'p1', name: 'Close read', note: '', adapter: 'codex', model: 'gpt-6-sol', effort: 'max', permission: 'read' as const },
  { id: 'p2', name: 'Old one', note: 'Fast', adapter: 'claude', model: 'opus-1', effort: null, permission: 'ask' as const, gone: 'model' as const },
];

test('a preset sets agent, model, effort and permission at once; one whose model is gone leads to where it is mended', async () => {
  const user = userEvent.setup();
  answers['/api/agents'] = { agents, first: 'claude', presets };
  await openNew();
  await user.click(screen.getByRole('button', { name: /^Model: Opus 5.6/ }));
  await pageOf(user, 'Used lately, and presets');
  const [first, second] = within(screen.getByRole('menu', { name: 'Presets' })).getAllByRole('menuitemradio');
  expect([first!.textContent, second!.textContent]).toEqual(['Close read GPT-6 Sol, Max, Read only', 'Old one Its model is not offered any more. Press to change it']);
  await user.click(second!);
  expect(placeNow()).toEqual({ view: 'settings', page: 'presets' });
  await user.click(screen.getByRole('button', { name: /^Model: Opus 5.6/ }));
  await pageOf(user, 'Used lately, and presets');
  await user.click(screen.getByRole('menuitemradio', { name: /Close read/ }));
  await user.type(field(), 'x{Enter}');
  expect(of('chat-begin')[0]).toMatchObject({ adapter: 'codex', options: { model: 'gpt-6-sol', effort: 'max', permission: 'read', fast: false } });
  go({ view: 'new' });
});

test('a hidden model is not among the choices but where it is chosen; those put first stand first, and one of the person\'s own has no price', async () => {
  const user = userEvent.setup();
  const [claude] = agents;
  const names = ['One', 'Two', 'Three', 'Four'].map((label, rank) => ({ ...claude!.models[0]!, id: label.toLowerCase(), label, rank, note: undefined }));
  answers['/api/agents'] = { agents: [{ ...claude, models: [names[0], { ...names[1], hidden: true }, { ...names[2], first: true }, { ...names[3], own: true }] }], first: 'claude' };
  await open({ options: { model: 'one', effort: null, permission: 'ask', fast: false } });
  await user.click(screen.getByRole('button', { name: /One/ }));
  expect(lines()).toEqual(['Default', 'Three expensive', 'One', 'Four']);
});

test('under the slider stands what the person\'s own turns at that level usually took, also while the knob is on its way', async () => {
  const user = userEvent.setup();
  answers.efforts = { efforts: [{ effort: 'low', turns: 12, tokens: 9000, share: 0.0004, price: 0.02 }, { effort: 'max', turns: 30, tokens: 900_000, share: 0.012, price: 3 }] };
  await open();
  await user.click(screen.getByRole('button', { name: /^Model/ }));
  await screen.findByText('Too few turns yet to say what one takes.');
  fireEvent.input(slider(), { target: { value: '0' } });
  expect(screen.getByText(/^A turn of yours usually takes under 0\.1.*of the week/)).toBeTruthy();
  fireEvent.input(slider(), { target: { value: '4' } });
  expect(screen.getByText(/1\.2.*of the week/)).toBeTruthy();
  expect(did()).toEqual([]);
});

test('a found model is chosen and the sheet stays at its agent; "for new chats too" is offered only once something was changed', async () => {
  const user = userEvent.setup();
  answers['/api/agents/claude/start'] = {};
  await open({ warmUntil: null, options: { ...chat().options, model: 'sonnet' } });
  await user.click(await screen.findByRole('button', { name: /^Model: Sonnet 5.6/ }));
  expect(screen.queryByRole('button', { name: 'Use for new chats too' }), 'though it differs').toBeNull();
  await user.type(screen.getByRole('searchbox'), 'haiku{Enter}');
  expect(of('change').at(-1)!.options).toEqual({ model: 'haiku' });
  lists(chat({ warmUntil: null, options: { ...chat().options, model: 'haiku' } }));
  expect(screen.getByRole('menuitemradio', { name: /^Haiku/ }).getAttribute('aria-checked')).toBe('true');
  await user.click(screen.getByRole('button', { name: 'Use for new chats too' }));
  expect(sent.at(-1)).toEqual({ where: '/api/agents/claude/start', body: { model: 'haiku' } });
});

test('of several accounts a new chat takes the one that is chosen, one that has begun keeps its own, and with one there is nothing to see', async () => {
  const user = userEvent.setup();
  const accounts = [{ id: 'own', name: 'Home', signedIn: true, account: null }, { id: 'w', name: 'Work', signedIn: true, account: null }, { id: 'x', name: 'Club', signedIn: false, account: null }];
  const withAccounts = (some: typeof accounts) => ({ agents: agents.map((one, at) => (at === 0 ? { ...one, accounts: some, start: { ...one.start, ...(some.length > 1 && { account: 'own' }) } } : one)), first: 'claude' });
  const meters = (share: number) => [{ id: 'w', span: 'week', only: null, share, resetsAt: null, blocked: false, at: Date.now() }];
  answers['/api/agents'] = withAccounts(accounts);
  answers['/api/plan'] = { agents: [{ adapter: 'claude', label: 'Claude', held: [], meters: meters(0.61), accountName: 'Home', accounts: [{ id: 'w', name: 'Work', held: [], meters: meters(0.12) }] }] };
  socket().opens();
  const { unmount } = render(<NewBox projectId="p" ownFolder={false} />);
  lists(chat());
  await user.click(await screen.findByRole('button', { name: /^Model: .*Account: Home$/ }));
  await user.click(await screen.findByRole('button', { name: 'Home' }));
  expect(screen.getByRole('menuitemradio', { name: /^Home/ }).textContent).toContain('61% used this week');
  expect(screen.getByRole('menuitemradio', { name: /^Club/ }).getAttribute('aria-disabled')).toBe('true');
  // By the keyboard alone, and the sheet it lies in does not take its keys.
  screen.getByRole('menuitemradio', { name: /^Home/ }).focus();
  await user.keyboard('{ArrowDown}');
  expect(document.activeElement!.textContent).toMatch(/^Work/);
  await user.keyboard('{Enter}');
  expect(await screen.findByRole('button', { name: /^Model: .*Account: Work$/ })).toBeTruthy();
  expect(field().placeholder).toBe('Message Claude, Work…');
  answers['/api/agents/claude/start'] = {};
  await user.click(screen.getByRole('button', { name: 'Use for new chats too' }));
  expect(sent.at(-1)).toEqual({ where: '/api/agents/claude/start', body: { account: 'w' } });
  await user.type(field(), 'Go{Enter}');
  await waitFor(() => expect(of('chat-begin').at(-1)!.options.account).toBe('w'));
  unmount();

  anew();
  await open({ options: { ...chat().options, account: 'w' } });
  await user.click(await screen.findByRole('button', { name: /^Model: .*Account: Work$/ }));
  await screen.findByRole('searchbox');
  expect(screen.queryByRole('button', { name: 'Work' })).toBeNull();
  expect(screen.queryByText('Use for new chats too')).toBeNull();

  anew();
  forgetAnswers();
  answers['/api/agents'] = withAccounts(accounts.slice(0, 1));
  await open();
  await user.click(await screen.findByRole('button', { name: /^Model/ }));
  expect(screen.getByRole('button', { name: /^Model/ }).getAttribute('aria-label')).not.toContain('Account');
  expect(screen.queryByText('Home')).toBeNull();
});

test('a chat is held up by the sign-in of its own account alone, and a preset leaves the account as it was chosen', async () => {
  const user = userEvent.setup();
  const accounts = [{ id: 'own', name: 'Home', signedIn: false, account: null }, { id: 'w', name: 'Work', signedIn: true, account: null }];
  const several = agents.map((one, at) => (at === 0 ? { ...one, signIn: 'claude login', accounts, start: { ...one.start, account: 'own' } } : one));
  answers['/api/agents'] = { agents: several, first: 'claude', presets: [{ ...presets[0]!, adapter: 'claude', model: several[0]!.models[0]!.id, effort: null }] };
  await openNew();
  expect(await screen.findByText(/^Claude is not signed in/)).toBeTruthy();
  answers['/api/agents/claude/sign-in'] = { id: 's1' };
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(sent.at(-1)).toEqual({ where: '/api/agents/claude/sign-in', body: { account: 'own' } });
  await user.click(screen.getByRole('button', { name: /^Model: / }));
  await user.click(await screen.findByRole('button', { name: 'Home' }));
  await user.click(screen.getByRole('menuitemradio', { name: /^Work/ }));
  await waitFor(() => expect(screen.queryByText(/^Claude is not signed in/)).toBeNull());
  await pageOf(user, 'Used lately, and presets');
  await user.click(screen.getByRole('menuitemradio', { name: /Close read/ }));
  await user.type(field(), 'x{Enter}');
  await waitFor(() => expect(of('chat-begin').at(-1)!.options).toMatchObject({ permission: 'read', account: 'w' }));
  go({ view: 'new' });
});

test('the output style says where it stands, whom else it concerns, and that a project goes first', async () => {
  const user = userEvent.setup();
  const style = { now: 'Concise', names: [] as string[] };
  const habits = (more: object = {}) => ({ habits: { file: '/h/settings.json', style: { ...style, ...more }, sandbox: null, foldAt: null, reserve: null } });
  answers['/api/agent-files/habits'] = habits({ names: ['default', 'Concise', 'Learning'] });
  await open();
  await user.click(await screen.findByRole('button', { name: /^Model/ }));
  await user.click(await screen.findByRole('button', { name: 'Output style Concise' }));
  expect(lines().slice(-3)).toEqual(['The usual one', 'Concise', 'Learning']);
  expect(screen.getByText(/counts in the terminal too/)).toBeTruthy();
  await user.click(screen.getByRole('menuitemradio', { name: 'Learning' }));
  expect(sent.at(-1)).toEqual({ where: '/api/agent-files/habits', body: { project: null, agent: 'claude', set: { style: 'Learning' } } });
  expect(did()).toEqual([]);
  answers['/api/agent-files/habits'] = habits({ ofProject: 'Explanatory' });
  anew();
  forgetAnswers();
  await open();
  await user.click(await screen.findByRole('button', { name: /^Model/ }));
  await user.click(await screen.findByRole('button', { name: 'Output style Explanatory' }));
  expect(await screen.findByText(/that goes first: Explanatory/)).toBeTruthy();
});

test('what the box shows is kept as a preset by a name', async () => {
  const user = userEvent.setup();
  answers['/api/agents/presets'] = { agents, first: 'claude', presets };
  await open({ options: { model: 'sonnet', effort: 'low', permission: 'edits', fast: true } });
  await user.click(await screen.findByRole('button', { name: /^Model: Sonnet 5.6/ }));
  await pageOf(user, 'Used lately, and presets');
  await user.click(screen.getByRole('button', { name: 'Save this one…' }));
  await user.keyboard('Quick fix{Enter}');
  expect(sent.at(-1)).toEqual({ where: '/api/agents/presets', body: { name: 'Quick fix', adapter: 'claude', model: 'sonnet', effort: 'low', permission: 'edits' } });
  expect(await screen.findByText('Saved as Quick fix')).toBeTruthy();
  expect(did()).toEqual([]);
});

test('in a chat at rest another agent can go on, after one word on what it will not know; what it may do does not grow', async () => {
  const user = userEvent.setup();
  const pi = agents[3]!;
  answers['/api/agents'] = { agents: [...agents.slice(0, 3), { ...pi, abilities: { ...pi.abilities, permissions: ['ask', 'free'] }, last: { model: 'deepseek', effort: 'low' } }], first: 'claude' };
  await open({ options: { model: 'opus', effort: 'max', permission: 'read', fast: false }, warmUntil: null });
  await user.click(await screen.findByRole('button', { name: /^Model: Opus 5.6/ }));
  expect(screen.queryByRole('tab', { name: 'Gemini' }), 'it is not signed in').toBeNull();
  await pageOf(user, 'Pi');
  await user.click(screen.getByRole('menuitemradio', { name: /^DeepSeek/ }));
  const asks = screen.getByRole('alertdialog');
  expect(asks.textContent).toMatch(/^Pi goes on in this chat .* Permission: Ask first/);
  expect(did()).toEqual([]);
  await user.click(within(asks).getByRole('button', { name: 'Change' }));
  expect(did()).toEqual([{ type: 'change-agent', chatId, adapter: 'pi', options: { model: 'deepseek', effort: 'low', permission: 'ask', fast: false } }]);
});

test('while a turn runs no other agent is offered, and it says from when on; a helper keeps its own', async () => {
  const user = userEvent.setup();
  await open({ state: 'working' });
  await user.click(await screen.findByRole('button', { name: /^Model: Opus 5.6/ }));
  const why = 'Another agent can go on here once this turn is over';
  expect(screen.getByRole('tab', { name: 'Codex' }).title).toBe(`Codex. ${why}`);
  await pageOf(user, 'Codex');
  expect([screen.queryByRole('menuitemradio'), screen.getByText(why).tagName]).toEqual([null, 'P']);
  await user.type(screen.getByRole('searchbox'), 'gpt');
  expect([screen.queryByRole('menuitemradio'), screen.getByText(why).tagName], 'it is there, only not now').toEqual([null, 'P']);
  lists(chat({ parentChatId: 'other' }));
  expect(screen.queryByRole('tab', { name: 'Codex' })).toBeNull();
});

test('a tick only chooses, and the button sends; an answer to the only question, however long, goes at once', async () => {
  const user = userEvent.setup();
  const [first, systems] = (asksOf.several as Extract<Ask, { kind: 'question' }>).questions;
  await open({ state: 'asking' }, askRow('several', undefined, undefined, { kind: 'question', questions: [first!, systems!] }));
  await user.click(screen.getByRole('radio', { name: /SQLite/ }));
  expect(of('answer')).toEqual([]);
  await user.click(screen.getByRole('radio', { name: /Postgres/ }));
  expect(screen.getByRole('radio', { name: /SQLite/ }).getAttribute('aria-checked')).toBe('false');
  await user.click(screen.getByRole('button', { name: 'Next' }));
  for (const name of ['macOS', 'Linux']) await user.click(screen.getByRole('checkbox', { name }));
  await user.click(screen.getByRole('button', { name: 'Send the answer' }));
  expect(of('answer').map(({ answer }) => answer)).toEqual([{ kind: 'replies', replies: { db: { options: ['pg'] }, os: { options: ['mac', 'linux'] } } }]);

  anotherTab();
  await open({ state: 'asking' }, askRow('several', undefined, undefined, { kind: 'question', questions: [first!] }));
  expect([screen.queryByRole('radio'), screen.queryByRole('button', { name: 'Send the answer' })]).toEqual([null, null]);
  await user.click(screen.getByRole('button', { name: /^Postgres\s*Several machines/ }));
  expect(of('answer').map(({ answer }) => answer)).toEqual([{ kind: 'replies', replies: { db: { options: ['pg'] } } }]);
});

test('own words stand in the last line of the answers; what the agent recommends does not go with them', async () => {
  const user = userEvent.setup();
  const ask: Ask = { kind: 'question', questions: [{ id: 'q', text: 'Three things are done. What next?', many: false, free: true, suggests: ['a'], options: [{ id: 'a', label: 'Merge them' }, { id: 'b', label: 'Wait' }] }] };
  await open({ state: 'asking' }, askRow('own', undefined, undefined, ask));
  expect(screen.getByRole('button', { name: /^Merge them/ }).dataset.due).toBeDefined();
  expect(screen.queryByRole('button', { name: 'Send the answer' })).toBeNull();
  await user.type(screen.getByRole('textbox', { name: 'Another answer…' }), 'Merge two of them');
  // Held down, Enter is not a row of empty lines.
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'Another answer…' }), { key: 'Enter', repeat: true });
  expect(fireEvent.keyDown(screen.getByRole('textbox', { name: 'Another answer…' }), { key: 'Enter', repeat: true }), 'the field does not get it').toBe(false);
  expect(of('answer')).toEqual([]);
  expect(screen.getByRole('button', { name: 'Skip' }), 'one may still pass it over').toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Send the answer' }));
  expect(of('answer').map(({ answer }) => answer)).toEqual([{ kind: 'replies', replies: { q: { options: [], text: 'Merge two of them' } } }]);
});

test('a long chat whose cache went cold is folded first when the person says so, and never by itself', async () => {
  const user = userEvent.setup();
  const cold = { warmUntil: Date.now() - 1000, context: { used: 250_000, size: 1_000_000 } };
  await open(cold);
  expect(screen.queryByRole('button', { name: 'Compact first' })).toBeNull();
  await user.type(field(), 'go on then');
  expect(screen.getByText(/cache is cold.*220/)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Compact first' }));
  // Refused, nothing goes and the words stay.
  expect(did().map(({ type }) => type)).toEqual(['fold']);
  await answersDid(-1, { code: 'busy', text: 'x' });
  expect([of('send'), (field() as HTMLTextAreaElement).value]).toEqual([[], 'go on then']);
  await user.click(screen.getByRole('button', { name: 'Compact first' }));
  await answersDid(-1);
  await waitFor(() => expect(did().map(({ type }) => type)).toEqual(['fold', 'fold', 'send']));
});

test.each([['warm', { warmUntil: Date.now() + 3_600_000 }], ['unknown', { warmUntil: null }], ['small', { warmUntil: 1, context: { used: 90_000, size: 1_000_000 } }]])('a chat whose cache is %s is not offered to be folded first', async (_, more) => {
  const user = userEvent.setup();
  await open({ context: { used: 250_000, size: 1_000_000 }, ...more });
  await user.type(field(), 'go on then');
  expect(screen.queryByRole('button', { name: 'Compact first' })).toBeNull();
});

test('after a merge took its folder along, a chat says that the agent begins anew, with a new chat beside it; not while it works', async () => {
  await open({ leftFolder: true, state: 'working', since: 1 });
  expect(screen.queryByText(/The chat's own folder is gone/)).toBeNull();
  anew();
  await open({ leftFolder: true });
  expect(screen.getByText(/The chat's own folder is gone/)).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'New chat' }));
  expect(placeNow()).toMatchObject({ view: 'new', projectId: 'p' });
});

test('several models get the same words, each in a chat and a folder of its own, and then they stand side by side', async () => {
  const user = userEvent.setup();
  socket().opens();
  const { rerender } = render(<NewBox projectId="p" ownFolder={false} />);
  inReact(() => void socket().says({ type: 'lists', whole: true, projects: [project], chats: [], goals: [], gone: [] }));
  await user.click(await screen.findByRole('button', { name: /^Model/ }));
  expect(screen.getByRole<HTMLInputElement>('switch', { name: /^Ask several models/ }).disabled, 'each needs a folder of its own').toBe(true);
  rerender(<NewBox projectId="p" ownFolder={false} canSplit />);
  await user.click(screen.getByRole('switch', { name: /^Ask several models/ }));
  await pageOf(user, 'Codex');
  await user.click(screen.getByRole('menuitemcheckbox', { name: /^GPT-6 Terra/ }));
  await pageOf(user, 'Claude');
  await user.click(screen.getByRole('menuitemcheckbox', { name: /^Sonnet/ }));
  await user.click(screen.getByRole('menuitemcheckbox', { name: /^Sonnet/ }));
  await user.keyboard('{Escape}');
  expect(screen.getByRole('button', { name: /^Model: 2 models/ })).toBeTruthy();
  await user.type(field(), 'add the tax{Enter}');
  const begun = of('chat-begin');
  expect(begun.map(({ adapter, ownFolder, message }) => [adapter, ownFolder, message.text])).toEqual([['claude', true, 'add the tax'], ['codex', true, 'add the tax']]);
  expect(new Set(begun.map(({ compared }) => compared!.id)).size).toBe(1);
  expect(begun[1]).toMatchObject({ options: { model: 'gpt-6-terra' }, compared: { name: expect.stringMatching(/Terra/) } });
  await answersDid(-2);
  await answersDid(-1);
  await waitFor(() => expect(location.pathname).toBe(`/compare/${begun[0]!.compared!.id}`));
});

test('a preset with several agents asks them all in a new chat, each as it says; without Git it says why not', async () => {
  const user = userEvent.setup();
  const team = { id: 'p1', name: 'Review', note: '', adapter: 'claude', model: 'sonnet', effort: 'low', permission: 'ask' as const, others: [{ adapter: 'codex', model: 'gpt-6-sol', effort: 'max', permission: 'read' as const }] };
  answers['/api/agents'] = { agents, first: 'claude', presets: [team] };
  socket().opens();
  const { rerender } = render(<NewBox projectId="p" ownFolder={false} />);
  inReact(() => void socket().says({ type: 'lists', whole: true, projects: [project], chats: [], goals: [], gone: [] }));
  await user.click(await screen.findByRole('button', { name: /^Model/ }));
  await pageOf(user, 'Used lately, and presets');
  const line = () => screen.getByRole('menuitemradio', { name: /Review/ });
  expect([line().getAttribute('aria-disabled'), line().textContent]).toEqual(['true', 'Review Only in a project with Git: each needs a folder of its own']);
  await user.click(line());
  expect(line(), 'nothing came of it').toBeTruthy();
  rerender(<NewBox projectId="p" ownFolder={false} canSplit />);
  expect(line().textContent).toBe('Review Sonnet 5.6, GPT-6 Sol');
  await user.click(line());
  expect(screen.getByRole('button', { name: /^Model: 2 models/ })).toBeTruthy();
  expect(screen.getByText('Ask first, Read only'), 'what each may do, in place of one choice for all').toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Permission/ })).toBeNull();
  await user.type(field(), 'read it again{Enter}');
  const begun = of('chat-begin');
  expect(begun.map(({ adapter, options }) => [adapter, options])).toEqual([
    ['claude', { model: 'sonnet', effort: 'low', permission: 'ask', fast: false }], ['codex', { model: 'gpt-6-sol', effort: 'max', permission: 'read', fast: false }],
  ]);
  expect(new Set(begun.map(({ compared }) => compared!.id)).size).toBe(1);
});

test('in a chat that is there a preset with several agents is not offered', async () => {
  const user = userEvent.setup();
  answers['/api/agents'] = { agents, first: 'claude', presets: [{ ...presets[0], adapter: 'claude', model: 'sonnet' }, { ...presets[0], id: 'p3', name: 'Review', others: [presets[0]] }] };
  await open();
  await user.click(await screen.findByRole('button', { name: /^Model/ }));
  await pageOf(user, 'Used lately, and presets');
  expect(within(screen.getByRole('menu', { name: 'Presets' })).getAllByRole('menuitemradio').map((one) => one.querySelector('bdi')!.textContent)).toEqual(['Close read']);
});

test('a file that only has the name of a picture says that it goes as a file, and a large picture how large it goes', async () => {
  writeDraft('c', (now) => ({ ...now, files: [{ path: '/d/a.png', name: 'a.png', mime: 'image/png', bytes: 9 }, { path: '/d/b.png', name: 'b.png', mime: 'image/png', bytes: 9 }] }));
  render(<Attachments name="c" chatId="c" canSee agent="Claude" />);
  const [none, large] = screen.getAllByRole('listitem');
  fireEvent.error(within(none!).getByRole('img'));
  expect(none!.textContent).toBe('a.pngno picture, goes as a file');
  expect(within(none!).getAllByRole('button').map((one) => one.getAttribute('aria-label'))).toEqual(['Remove a.png']);
  const picture = within(large!).getByRole('img');
  Object.defineProperties(picture, { naturalWidth: { value: 2000 }, naturalHeight: { value: 1333 } });
  fireEvent.load(picture);
  expect(large!.textContent).toBe('2,000 × 1,333');
});

test('⌥ and Enter send, and lead on to the chat that waits longest', async () => {
  const user = userEvent.setup();
  await open();
  inReact(() => void socket().says({ type: 'lists', whole: false, projects: [], chats: [chat({ id: 'waits', state: 'asking', since: 1 } as Partial<ChatLine>)], goals: [], gone: [] }));
  await user.type(field(), 'done{Alt>}{Enter}{/Alt}');
  expect(of('send').map(({ message }) => message.text)).toEqual(['done']);
  expect(location.pathname).toBe('/chat/waits');
});
