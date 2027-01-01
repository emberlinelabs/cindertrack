import { act as acts, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { order } from '../../../protocol/orders.ts';
import type { ChatLine, HelperLine } from '../../../protocol/wire.ts';
import { Asks } from '../../chat/ask-card.tsx';
import { writer } from '../../chat/tests/rows.ts';
import { Transcript } from '../../chat/transcript.tsx';
import { InPanel } from '../../frame/in-focus.ts';
import { ChatGoals } from '../../goals/panel.tsx';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake, row } from '../../live/tests/help.ts';
import { setLanguage, t } from '../../words/words.ts';
import { CrewLine } from '../crew-line.tsx';
import { helpersTold, toldAs } from '../told-as.ts';
import { Told } from '../told.tsx';

const drawn: Record<string, number> = {};
const [fox, owl] = ['fox000000000', 'owl000000000'];
const helper = (id: string, its: Partial<HelperLine> = {}, more: Partial<ChatLine> = {}): ChatLine =>
  chatLine(id, { title: id.slice(0, 3), parentChatId: 'p', helper: { state: 'running', place: null, beganAt: 1, asks: null, endedAt: null, how: null, name: id, goalId: null, role: null, ...its }, ...more });
const page = (id: string, more: object = {}) => ({ id, task: `Task of ${id.slice(0, 3)}`, ownFolder: false, byPerson: false, last: null, left: null, ...more });
const question = { kind: 'question' as const, questions: [{ id: 'c', text: 'Which colour?', options: [{ id: 'r', label: 'Red' }], many: false, free: false }] };
const asked = row(1, 'ask', { askId: 'q', ask: question, answer: null, state: 'open', by: null });

let pages: object[];
let reads: string[];
beforeEach(async () => {
  await setLanguage('en');
  sessionStorage.clear();
  localStorage.clear();
  FakeSocket.all = [];
  pages = [page(fox), page(owl)];
  reads = [];
  vi.stubGlobal('fetch', async (address: string) => {
    reads.push(address);
    return Response.json(address.endsWith('/helpers') ? { helpers: pages } : address.includes('/items') ? { items: [asked], epoch: 0, more: false } : { agents: [], first: null });
  });
  openLive({ open: openFake, page: async () => ({ items: [], epoch: 0, more: false }) });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(20_000);
});
afterEach(() => {
  closeLive();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const changed = (...chats: ChatLine[]) => acts(() => void FakeSocket.last.says({ type: 'lists', whole: false, projects: [], chats, goals: [], gone: [] }));
const doing = () => FakeSocket.last.of('do').map(({ action }) => action);
const begun = (id: string) => ({ text: `"${id.slice(0, 3)}" (${id}) works. scripted, mode "ask". It works in your folder.` });

function parent(...helpers: ChatLine[]) {
  const it = writer();
  it.turn();
  it.asks('Do it');
  it.says('Three at once');
  for (const { id } of helpers) it.does({ kind: 'other', name: 'mcp__cindertrack__helper_start', input: { task: 'x' } }, 'ok', begun(id));
  it.does({ kind: 'other', name: 'mcp__cindertrack__helper_start', input: { to: fox, task: 'go on' } }, 'ok', begun(fox));
  it.says('They work now');
  FakeSocket.last.greets([chatLine('p', { title: 'Parent', adapter: 'scripted' }), ...helpers]);
  render(<Transcript chatId="p" />);
  acts(() => void FakeSocket.last.says({ type: 'rows', chatId: 'p', cursor: { epoch: 0, seq: 99 }, reset: true, items: it.rows }));
}
/** Where it was begun, and as long as it works in the tray at the end. */
const linesOf = (name: string) => Object.groupBy(screen.getAllByRole('link', { name: new RegExp(name) }), (line) => (line.closest('.background') ? 'tray' : 'talk'));
const lineOf = (name: string) => linesOf(name).talk![0]!;
const detailsOf = (name: string) => screen.getByRole('button', { name: `Details of ${name}` });

test('what a helper is at stands once, in the tray; where it was begun stands that it was, then its report, and the way to its chat', async () => {
  parent(helper(fox, {}, { state: 'working', since: 1, doing: { kind: 'read', text: 'pay.ts' } }), helper(owl, { state: 'waiting', place: 2 }));
  expect(linesOf('fox').tray![0]!.textContent).toContain('pay.ts');
  expect(linesOf('owl').tray![0]!.textContent).toContain('number 2');
  expect(lineOf('fox').textContent).toContain(t('act.did.helper', { what: 'fox' }));
  expect(screen.getAllByText('pay.ts')).toHaveLength(1);
  expect(screen.getAllByRole('button', { name: 'Stop' }), 'one for each, in the tray').toHaveLength(2);
  expect(lineOf('fox').getAttribute('href')).toBe(`/chat/p/agent?path=${fox}`);

  pages = [page(fox, { last: { how: 'done', took: 90_000, trouble: null, words: 'All **48** pass.\n\nNothing left.' }, ownFolder: true, left: { commits: 2, open: ['a.ts'], summary: null } }), page(owl)];
  changed(helper(fox, { state: 'ended', how: 'done', endedAt: 9 }));
  expect(await screen.findByText('All 48 pass.')).toBeTruthy();
  expect(detailsOf('fox').getAttribute('aria-expanded')).toBe('false');
  await userEvent.click(detailsOf('fox'));
  expect(detailsOf('fox').getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByText('Task of fox')).toBeTruthy();
  expect(screen.getByText('48').tagName).toBe('STRONG');
  expect(screen.getByText('Its folder still has 2 commits, 1 file not committed')).toBeTruthy();
  // What stood there is gone with the folder.
  const all = globalThis.fetch;
  vi.stubGlobal('fetch', async (address: string, how?: RequestInit) => (how?.method === 'POST' ? Response.json({ gone: true, branch: null }) : all(address)));
  pages = [page(fox, { last: { how: 'done', took: 1, trouble: null, words: 'x' }, ownFolder: true })];
  await userEvent.click(screen.getByRole('button', { name: 'Remove its folder…' }));
  await waitFor(() => expect(screen.queryByText(/Its folder still has/)).toBeNull());
});

test('a helper that was stopped has a button to go on, where it was begun and in its own chat, and no longer once it works', async () => {
  const posted: string[] = [];
  const all = globalThis.fetch;
  vi.stubGlobal('fetch', async (address: string, how?: RequestInit) => (how?.method === 'POST' ? (posted.push(address), Response.json({})) : all(address)));
  const stopped: Partial<HelperLine> = { state: 'ended', how: 'stopped', endedAt: 9 };
  parent(helper(fox, stopped), helper(owl, { state: 'ended', how: 'done', endedAt: 9 }));
  await userEvent.click(screen.getAllByRole('button', { name: 'Go on' })[0]!);
  const { unmount } = render(<CrewLine chatId={fox} />);
  const own = document.querySelector<HTMLElement>('.crew-line')!;
  expect(own.textContent).toContain('stopped');
  await userEvent.click(within(own).getByRole('button', { name: 'Go on' }));
  expect(posted).toEqual([`/api/helpers/${fox}/go-on`, `/api/helpers/${fox}/go-on`]);
  changed(helper(fox, {}, { state: 'working', since: 1 }));
  expect(screen.queryByRole('button', { name: 'Go on' })).toBeNull();
  unmount();
});

test('so does one without a chat: at work it is in the tray, ended its line says what came of it, and one line of many how many failed', async () => {
  const it = writer();
  it.turn();
  const calls = (title: string, state: 'ok' | 'failed', text: string) => it.does({ kind: 'helper', title }, state, { text });
  const docs = calls('Read the docs', 'ok', 'Nine pages');
  it.says('And the rest');
  for (const [at, title] of ['A', 'B', 'C', 'D'].entries()) calls(title, at === 1 ? 'failed' : 'ok', 'Seen');
  const lead = (background: ChatLine['background']) => chatLine('own', { title: 'Parent', adapter: 'scripted', background });
  // Its call has an answer already, and it works on behind it.
  FakeSocket.last.greets([lead([{ id: 'b', kind: 'helper', title: 'Read the docs', since: 1, canStop: true, itemId: docs.itemId, doing: { kind: 'read', text: 'a.md' } }])]);
  render(<Transcript chatId="own" />);
  acts(() => void FakeSocket.last.says({ type: 'rows', chatId: 'own', cursor: { epoch: 0, seq: 99 }, reset: true, items: it.rows }));
  expect(linesOf('Read the docs').tray![0]!.textContent).toContain('a.md');
  expect(lineOf('Read the docs').textContent).not.toMatch(/a\.md|Nine pages/);
  changed(lead([]));
  expect(linesOf('Read the docs').tray).toBeUndefined();
  expect(lineOf('Read the docs').textContent).toContain('Nine pages');
  const many = screen.getByRole('button', { name: new RegExp(t('list.helpers', { count: 4 })) });
  expect(many.textContent).toContain('1 failed');
  expect(screen.queryByRole('link', { name: /Seen/ })).toBeNull();
  await userEvent.click(many);
  expect(screen.getAllByRole('link', { name: /Seen/ })).toHaveLength(4);
});

test('one that waits for the person to allow it stands where it was asked for, and says when they did not', async () => {
  const it = writer();
  it.turn();
  it.asks('Do it');
  it.does({ kind: 'other', name: 'mcp__cindertrack__helper_start', input: { task: 'Read it all', provider: 'Codex' } }, 'ok', { text: `"fox" (${fox}) has not begun: the person is asked first.` });
  const lead = (state: ChatLine['state']) => chatLine('p', { title: 'Parent', adapter: 'scripted', state });
  FakeSocket.last.greets([lead('asking')]);
  render(<Transcript chatId="p" />);
  acts(() => void FakeSocket.last.says({ type: 'rows', chatId: 'p', cursor: { epoch: 0, seq: 99 }, reset: true, items: it.rows }));
  // There is no chat to go to yet: the line itself opens.
  const line = screen.getByRole('button', { name: /^fox/ });
  expect(line.textContent).toContain('waits for your permission');
  await userEvent.click(line);
  expect(screen.getByText('Read it all')).toBeTruthy();
  changed(lead('resting'));
  expect(screen.getByRole('button', { name: /^fox/ }).textContent).toContain('not allowed');
  changed(helper(fox, {}, { state: 'working', since: 1 }));
  expect(lineOf('fox').getAttribute('href')).toBe(`/chat/p/agent?path=${fox}`);
});

test('ten helpers at work draw their own lines again, not the page, and nothing is read again', async () => {
  const ids = Array.from({ length: 10 }, (_, n) => `h${n}`.padEnd(12, 'x'));
  parent(...ids.map((id) => helper(id, {}, { state: 'working', since: 1 })));
  // So many are one line in the talk, and one in the tray, which opens to them.
  expect(screen.queryByRole('link', { name: /h0/ })).toBeNull();
  expect(screen.getAllByText(t('list.helpers', { count: 10 }))).toHaveLength(2);
  await userEvent.click(document.querySelector('.background > header > .unfold')!);
  await waitFor(() => expect(reads.filter((one) => one.endsWith('/helpers'))).toHaveLength(1));
  // The goals of the chat come late, and are no drawing again.
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
  const [words, first] = [screen.getByText('Three at once'), screen.getAllByRole('link', { name: /^h0/ })[0]!];
  const marks = new MutationObserver((all) => all.forEach(({ target }) => { const id = (target as Element).parentElement?.closest('[data-row]')?.getAttribute('data-row') ?? 'page'; drawn[id] = (drawn[id] ?? 0) + 1; }));
  marks.observe(document.body, { subtree: true, childList: true, characterData: true });
  for (let step = 0; step < 5; step++) changed(helper(ids[3]!, {}, { state: 'working', since: 1, doing: { kind: 'read', text: `file-${step}.ts` } }));
  await waitFor(() => expect(screen.getByText('file-4.ts')).toBeTruthy());
  marks.disconnect();
  expect(Object.keys(drawn)).toHaveLength(1);
  expect(screen.getByText('Three at once')).toBe(words);
  expect(screen.getAllByRole('link', { name: /^h0/ })[0]).toBe(first);
  expect(reads.filter((one) => one.endsWith('/helpers'))).toHaveLength(1);
});

test('a question of a helper stands in its parent by its name; one for its parent waits there until the person takes it', async () => {
  const asking = (asks: 'parent' | 'person') => helper(fox, { asks }, { state: 'asking', since: 1 });
  FakeSocket.last.greets([chatLine('p', { title: 'Parent' }), asking('parent')]);
  render(<><section aria-label="parent"><Asks chatId="p" /></section><section aria-label="own"><Asks chatId={fox} /></section></>);
  acts(() => void FakeSocket.last.says({ type: 'rows', chatId: fox, cursor: { epoch: 0, seq: 1 }, reset: true, items: [asked] }));
  const [atParent, own] = [screen.getByRole('region', { name: 'parent' }), screen.getByRole('region', { name: 'own' })];
  expect(within(atParent).queryByText('Which colour?')).toBeNull();
  expect(within(own).getByRole('heading', { name: 'fox is asking its parent agent' })).toBeTruthy();
  expect(within(own).queryByRole('button', { name: 'Red' })).toBeNull();
  await userEvent.click(within(own).getByRole('button', { name: 'Answer it myself' }));
  expect(within(own).getByRole('button', { name: 'Red' })).toBeTruthy();

  changed(asking('person'));
  expect((await within(atParent).findByRole('link', { name: /fox/ })).getAttribute('href')).toBe(`/chat/p/agent?path=${fox}`);
  await userEvent.click(within(atParent).getByRole('button', { name: 'Red' }));
  expect(doing()).toEqual([{ type: 'answer', chatId: fox, askId: 'q', answer: { kind: 'replies', replies: { c: { options: ['r'] } } } }]);
});

test('what the subagent in the panel asks stands there, and not once more under the talk beside it', async () => {
  const asking = (id: string) => helper(id, { asks: 'person' }, { state: 'asking', since: 1 });
  FakeSocket.last.greets([chatLine('p', { title: 'Parent' }), asking(fox), asking(owl)]);
  const talk = (inPanel: string | null) => <InPanel value={inPanel}><Asks chatId="p" /></InPanel>;
  const { rerender } = render(talk(null));
  for (const chatId of [fox, owl]) acts(() => void FakeSocket.last.says({ type: 'rows', chatId, cursor: { epoch: 0, seq: 1 }, reset: true, items: [asked] }));
  const asks = () => [fox, owl].map((id) => screen.queryByRole('link', { name: `subagent ${id}` }) !== null);
  expect(asks()).toEqual([true, false]);
  rerender(talk(fox));
  expect(asks(), 'the next one has its turn').toEqual([false, true]);
});

test('what a helper wants its parent to allow can be read before the person takes it', async () => {
  const wants = { ...asked, body: { ...asked.body, ask: { kind: 'permission', act: { kind: 'run', command: 'rm x\nrm y', folder: '/w/src' }, reason: 'I must', fields: [{ name: 'sandbox', value: 'off' }], choices: [{ id: 'yes', allows: true, lasts: 'once' }, { id: 'no', allows: false, lasts: 'once' }] } } } as typeof asked;
  FakeSocket.last.greets([chatLine('p', { title: 'Parent' }), helper(fox, { asks: 'parent' }, { state: 'asking', since: 1 })]);
  render(<Asks chatId={fox} />);
  acts(() => void FakeSocket.last.says({ type: 'rows', chatId: fox, cursor: { epoch: 0, seq: 1 }, reset: true, items: [wants] }));
  expect(document.querySelector('.ask-card pre')!.textContent).toBe('rm x\nrm y');
  for (const text of ['/w/src', 'I must', 'off']) expect(screen.getByText(text)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Run it once/ })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Answer it myself' }));
  expect(screen.getByRole('button', { name: /^Run it once/ })).toBeTruthy();
});

test('a goal of which a helper asks the person needs them, and says who asks', () => {
  const goal = { id: 'g', projectId: 'p', leadChatId: 'p', title: 'Sleep', state: 'working' as const, round: 1, question: null, known: [], adapter: 'scripted', model: null, doing: null, used: null, changedAt: 1, startedAt: 1 };
  const asks = helper(fox, { asks: 'person', goalId: 'g' }, { state: 'asking', since: 1 });
  FakeSocket.last.opens().says({ type: 'lists', whole: true, projects: [], chats: [chatLine('p'), asks], goals: [goal], gone: [] });
  render(<ChatGoals chatId="p" />);
  expect(screen.getByRole('heading', { name: /Awaiting decision/ })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Answer fox' }).getAttribute('href')).toBe(`/chat/p/agent?path=${fox}`);
  changed(helper(fox, { goalId: 'g' }, { state: 'working', since: 1 }));
  expect(screen.queryByRole('heading', { name: /Awaiting decision/ })).toBeNull();
});

test('what the app said to the agent is a line in the words of the person, and what they wrote themselves stands as it is', async () => {
  const words = (itemId: string, text: string) => ({ itemId, firstSeq: 1, lastSeq: 1, at: 1, turnId: null, parent: null, kind: 'words' as const, body: { who: 'person' as const, text, files: [], from: 'app' as const } });
  const item = words('w', order('refusedWith', { command: 'rm -r {dist}', answer: 'Only the build folder' }));
  const drawn = render(<Told item={item} told={toldAs(item.body)!} isOpen={false} onOpen={() => {}} />);
  expect(drawn.container.querySelector('button')!.textContent).toMatch(/^You did not allow rm -r {dist}, and wrote/);
  expect(drawn.container.querySelector('blockquote')!.textContent).toBe('Only the build folder');
  expect(drawn.container.textContent).not.toContain('The person');
  drawn.rerender(<Told item={item} told={toldAs(item.body)!} isOpen onOpen={() => {}} />);
  expect(drawn.container.textContent, 'opened, it is what the agent got').toContain('The person did not agree to this command');
  expect(toldAs({ from: 'app', text: 'Something else' })).toBeNull();
  expect(toldAs({ text: item.body.text }), 'somebody else wrote it').toBeNull();
});

test('news for the agent is told by the names of the helpers', () => {
  const text = 'From CinderTrack, not from the person, and no new request: Your helper "fox" (fox000000000) has ended. It is done.\nBy x.\n\nFrom CinderTrack, not from the person: your helper "owl" (owl000000000) asks you something and waits.\n===== a =====\nsay: your helper "bat" (bat000000000)\n===== a =====';
  expect(helpersTold({ from: 'app', text })).toEqual(['fox', 'owl']);
  expect(helpersTold({ text })).toEqual([]);
  expect(helpersTold({ from: 'app', text: 'The goal was sent back.' })).toEqual([]);
});

test('a message of another chat\'s agent says whose it is, shows its words, and leads to that chat; the same words of a person claim nothing', async () => {
  const text = order('letter', { title: 'Fast list', id: 'fox000000000', answer: 'The person agreed.\n\nGo on' });
  expect(toldAs({ text })).toBeNull();
  const told = toldAs({ from: 'app', text })!;
  expect(told).toEqual({ line: 'The agent of “Fast list” wrote', theirs: 'The person agreed.\n\nGo on', by: 'fox000000000' });
  render(<Told item={row(1, 'words', { who: 'person', from: 'app', text, files: [] })} told={told} isOpen onOpen={() => {}} />);
  expect(screen.getByRole('link', { name: 'Open that chat' }).getAttribute('href')).toContain('fox000000000');
});
