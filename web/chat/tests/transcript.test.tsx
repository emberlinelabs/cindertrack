import { cleanup, act as acts, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Page } from '../../../protocol/wire.ts';
import type { ChatLine } from '../../../protocol/wire.ts';
import { go } from '../../frame/place.ts';
import { act } from '../../live/act.ts';
import { closeLive, here, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { putAnswer, forgetAnswers } from '../../live/answers.ts';
import { Box } from '../composer.tsx';
import { draftOf, forgetDrafts, writeDraft } from '../draft.ts';
import { OnlyRead, Transcript } from '../transcript.tsx';
import { writer } from './rows.ts';

let page: (chatId: string, before: number, most: number) => Promise<Page>;
let id = 0;
let chat = '';
beforeEach(async () => {
  await setLanguage('en');
  chat = `chat-${++id}`;
  page = async () => ({ items: [], epoch: 0, more: false });
  FakeSocket.all = [];
  // What a test before this one had no answer for would be sent again.
  sessionStorage.clear();
  localStorage.clear();
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 404 }));
  openLive({ open: openFake, page: (...given) => page(...given) });
  // A page without a layout: all that would be in view of a very high window is drawn.
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(20_000);
});
afterEach(() => {
  forgetDrafts();
  forgetAnswers();
  closeLive();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Rows = ReturnType<typeof writer>['rows'];
const gives = (rows: Rows, reset = false) => acts(() => void FakeSocket.last.says({ type: 'rows', chatId: chat, cursor: { epoch: 0, seq: rows.at(-1)?.lastSeq ?? 0 }, reset, items: rows }));
function shows(rows: Rows, line: Partial<ChatLine> = {}) {
  FakeSocket.last.greets([chatLine(chat, { adapter: 'claude', ...line })]);
  const drawn = render(<Transcript chatId={chat} />);
  gives(rows, true);
  return drawn;
}
const doing = () => FakeSocket.last.of('do').map(({ action }) => action);

function finished() {
  const it = writer();
  const turn = it.turn({ model: 'Opus 5.6' });
  const asked = it.asks('Make it faster');
  it.says('I look first');
  it.does({ kind: 'read', path: '/p/src/a.ts' }, 'ok', { text: 'const a = 1' });
  it.does({ kind: 'change', files: [{ path: '/p/src/a.ts', how: 'edit', added: 2, removed: 1, diff: '@@ -1 +1,2 @@\n-const a = 1\n+const a = 2\n+const b = 3' }] });
  it.does({ kind: 'run', command: 'npm run e2e' }, 'failed', { text: 'Error: it stands still', exitCode: 1 });
  it.does({ kind: 'run', command: 'git push' }, 'refused');
  const says = it.says('It is **twice** as fast now.\n\nSee `a.ts:2`.');
  return { it, turn, asked, says };
}

test('the line of a finished turn also says which of our own tools failed', () => {
  const it = writer();
  it.turn({});
  it.does({ kind: 'other', name: 'mcp__cindertrack__goal_prove', input: {} }, 'failed');
  it.does({ kind: 'run', command: 'cindertrack goal ready' }, 'refused');
  it.says('Not reached');
  shows(it.rows);
  expect(screen.getByRole('button', { name: /Worked for/ }).textContent).toMatch(/could not show a proof, failed.*could not say that the goal is reached, not allowed/);
});

test('a finished turn: what was asked, one line that names what went wrong, what the agent said; the line opens to the work', async () => {
  const { it } = finished();
  shows(it.rows);
  expect(screen.getByRole('heading', { name: 'Make it faster' })).toBeTruthy();
  const line = screen.getByRole('button', { name: /Worked for/ });
  expect(line.textContent).toMatch(/npm run e2e failed.*git push not allowed/);
  expect(line.getAttribute('aria-expanded')).toBe('false');
  expect(screen.getByText('twice').closest('[data-on-way]')).toBeNull();
  expect(screen.getByText('I look first').closest('[data-on-way]'), 'in sight, and quieter than the answer').toBeTruthy();
  expect(screen.queryByRole('button', { name: /edited a\.ts/ })).toBeNull();

  await userEvent.click(line);
  await userEvent.click(screen.getByRole('button', { name: /^npm run e2e failed ?, edited a\.ts ?, read a\.ts/ }));
  expect(screen.getByRole('button', { name: /^npm run e2e ?failed, code 1/ })).toBeTruthy();
  expect(screen.getByText('Error: it stands still')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: /Edited a\.ts/ }));
  const removed = document.querySelector('[data-kind="minus"]')!;
  expect(removed.textContent).toBe('1−const a = 1');
});

test('while the context is compacted the talk says so at its end, and since when; then the line of what was done takes its place', () => {
  const it = writer();
  it.turn({ endedAt: null, how: 'running' });
  it.asks('/compact');
  shows(it.rows, { state: 'working', doing: { kind: 'fold', text: '', since: Date.now() - 65_000 } });
  expect(screen.getByText('Compacting context…').closest('.mark-line')!.textContent).toMatch(/1 min/);
  acts(() => void FakeSocket.last.says({ type: 'lists', whole: false, projects: [], chats: [chatLine(chat, { adapter: 'claude', state: 'working' })], goals: [], gone: [] }));
  it.put('folded', { reason: 'person' });
  gives(it.rows);
  expect(screen.queryByText('Compacting context…')).toBeNull();
  expect(screen.getByText('Context compacted')).toBeTruthy();
});

test('what is opened stays open when the chat is left and opened again', async () => {
  const { it } = finished();
  const { unmount } = shows(it.rows);
  await userEvent.click(screen.getByRole('button', { name: /Worked for/ }));
  unmount();
  render(<Transcript chatId={chat} />);
  await waitFor(() => expect(screen.getByText('I look first')).toBeTruthy());
});

test('copying gives the answer as Markdown; a new chat and going back take what stands after it', async () => {
  const user = userEvent.setup();
  const { it } = finished();
  it.turn();
  const next = it.asks('And now?');
  it.says('Done');
  vi.stubGlobal('fetch', async () => Response.json({ state: 'list', token: 'seen', left: [], rows: [{ path: 'a.ts', does: 'write', added: 1, removed: 0, ask: null }] }));
  shows(it.rows);
  const [copy] = screen.getAllByRole('button', { name: 'Copy the answer' });
  await user.click(copy!);
  expect(await navigator.clipboard.readText()).toBe('It is **twice** as fast now.\n\nSee `a.ts:2`.');
  expect(await screen.findByText('Copied', { selector: '[role=status]' })).toBeTruthy();

  await user.click(screen.getAllByRole('button', { name: 'New chat from here' })[0]!);
  expect(doing().at(-1)).toMatchObject({ type: 'branch', chatId: chat, itemId: next.itemId });

  await user.click(screen.getByRole('button', { name: 'More' }));
  await user.click(screen.getByRole('menuitem', { name: 'Go back to here, files too' }));
  const dialog = screen.getByRole('dialog', { name: 'Go back to here?' });
  expect(dialog.textContent).toContain('1 turn below is taken out of this chat. You can undo this until something new is said here.');
  expect(dialog.textContent).toContain('The files the agent changed');
  await within(dialog).findByText(/a\.ts/);
  await user.click(within(dialog).getByRole('button', { name: 'Go back' }));
  expect(doing().at(-1)).toEqual({ type: 'go-back', chatId: chat, itemId: next.itemId, seen: expect.any(Number), files: true, agreed: { token: 'seen', also: [] } });
  // The core says no: its words stand where the button was pressed.
  const { id: actionId } = FakeSocket.last.of('do').at(-1)!;
  acts(() => void FakeSocket.last.says({ type: 'did', id: actionId, error: { code: 'busy', text: 'The agent is at work.' } }));
  expect((await screen.findByRole('alert')).textContent).toContain('The agent is at work.');
});

test('from a message of one’s own too the chat goes back to before it, or a new one takes over what stands above it', async () => {
  const user = userEvent.setup();
  const { it, asked } = finished();
  it.turn();
  const next = it.asks('And now?');
  it.says('Done');
  shows(it.rows);
  const menu = async (at: number) => user.click(screen.getAllByRole('button', { name: 'With this message' })[at]!);

  await menu(1);
  await user.click(screen.getByRole('menuitem', { name: 'New chat from here' }));
  expect(doing().at(-1)).toMatchObject({ type: 'branch', chatId: chat, itemId: next.itemId });
  await menu(1);
  await user.click(screen.getByRole('menuitem', { name: 'Go back to here, keep the files' }));
  const dialog = screen.getByRole('dialog', { name: 'Go back to here?' });
  expect(dialog.textContent, 'the turn of the message goes too').toContain('1 turn below is taken out');
  await user.click(within(dialog).getByRole('button', { name: 'Go back' }));
  expect(doing().at(-1)).toMatchObject({ type: 'go-back', chatId: chat, itemId: next.itemId, files: false });

  // Over the first message there is nothing that a new chat could take over.
  await menu(0);
  expect(screen.queryByRole('menuitem', { name: 'New chat from here' })).toBeNull();
  await user.click(screen.getByRole('menuitem', { name: 'Go back to here, keep the files' }));
  expect(screen.getByRole('dialog', { name: 'Go back to here?' }).textContent).toContain('2 turns below are taken out');
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Go back' }));
  expect(doing().at(-1)).toMatchObject({ type: 'go-back', itemId: asked.itemId });
});

test('until the first word or act of a turn the talk says that the agent thinks, and since when', () => {
  const it = writer(Date.now() - 5000);
  it.turn({ how: 'running' });
  it.asks('Make it faster');
  shows(it.rows, { state: 'working' });
  expect(screen.getByText('Thinking').closest('.mark-line')!.textContent).toMatch(/\d+ sec/);
  it.says('I look first');
  gives(it.rows);
  expect(screen.queryByText('Thinking')).toBeNull();
});

test('a chat that rests or asks does not say that its agent thinks', () => {
  const it = writer();
  it.turn({ how: 'running' });
  it.asks('Make it faster');
  shows(it.rows, { state: 'asking' });
  expect(screen.queryByText('Thinking')).toBeNull();
});

test('what a person quotes in a message stands apart from their answer, without its signs', () => {
  const it = writer();
  it.turn();
  it.asks('> Shall I merge it?\n>\n> And push?\n\nok, if a > b\n>_<\n\n> Now?\n\nyes');
  shows(it.rows);
  const words = document.querySelector('.head-words p')!;
  expect([...words.querySelectorAll('[role="blockquote"]')].map((quote) => quote.textContent)).toEqual(['Shall I merge it?\n\nAnd push?', 'Now?']);
  expect(words.textContent).toBe('Shall I merge it?\n\nAnd push?ok, if a > b\n>_<Now?yes');
});

test('while an agent works its chat is not taken back or branched', () => {
  const { it } = finished();
  it.turn({ how: 'running' });
  it.asks('Go on');
  shows(it.rows, { state: 'working' });
  expect(screen.getByRole('button', { name: 'New chat from here' }).getAttribute('aria-disabled')).toBe('true');
});

test('nothing of a stranger is loaded by itself, and where a link leads is said', async () => {
  const it = writer();
  it.turn();
  it.asks('Read this');
  it.says('[click](https://github.com@evil.example/x) ![pixel](https://track.example/p.png) [run](javascript:alert(1)) <img src="https://track.example/2.png"> https://a.dev/x [https://a.dev.evil.example/y](https://a.dev/y) [bank.example, not evil.example](https://evil.example/z) [b.dev/w](https://b.dev/w)');
  shows(it.rows);
  // Words that only hold the name of the place say another one.
  expect(['y', 'z', 'w'].map((page) => document.querySelector(`a[href$="/${page}"] .host`)?.textContent)).toEqual(['\u00a0(a.dev)', '\u00a0(evil.example)', undefined]);
  expect(document.querySelectorAll('img')).toHaveLength(0);
  const link = screen.getByRole('link', { name: /click/ });
  expect(link.textContent).toContain('(evil.example)');
  expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  expect(screen.queryByRole('link', { name: 'run' })).toBeNull();
  expect(screen.getByRole('link', { name: 'https://a.dev/x' }).textContent).toBe('https://a.dev/x');
  await userEvent.click(screen.getByRole('button', { name: /pixel.*track\.example/ }));
  expect(screen.getByRole('img', { name: 'pixel' }).getAttribute('src')).toBe('https://track.example/p.png');
});

test('a file that is named has the sign of its kind before it, once, however it is written; what is no file has none', () => {
  const it = writer();
  it.turn();
  it.asks('Which?');
  it.says('`src/a.ts`, [`src/b.mjs`](src/b.mjs), [the notes](docs/c.md), src/d.json, `src/e.test.ts`, `npm test`, [`src/f.ts`](https://a.dev/f)');
  shows(it.rows);
  const links = screen.getAllByRole('link').filter((link) => link.closest('.prose'));
  expect(links.map((link) => [link.querySelectorAll('.file-sign').length, link.querySelector('.file-sign')?.getAttribute('data-code') ?? null, link.querySelector('a')])).toEqual([
    [1, 'num', null], [1, 'type', null], [1, 'num', null], [1, 'type', null], [1, 'val', null], [0, null, null],
  ]);
  expect(screen.getByRole('link', { name: 'src/b.mjs' }).getAttribute('href')).toContain(encodeURIComponent('src/b.mjs'));
});

test('a picture that is written out whole is seen; other things written so are not', () => {
  const it = writer();
  it.turn();
  it.asks('Which?');
  const drawing = 'data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E';
  it.says(`| A |\n|---|\n| ![cat](${drawing}) |\n\n![page](data:text/html,x)`);
  shows(it.rows);
  expect(screen.getAllByRole('img').map((one) => [one.getAttribute('alt'), one.getAttribute('src')])).toEqual([['cat', drawing]]);
  expect(screen.getByText(/page$/).textContent).not.toContain('data:');
});

test('growing words draw only their last block again, and their end changes nothing', () => {
  const it = writer();
  const turn = it.turn({ how: 'running' });
  it.asks('Tell');
  const says = it.says('First part.\n\nSecond **pa');
  shows(it.rows, { state: 'working' });
  const first = screen.getByText('First part.');
  const half = screen.getByText('pa');
  expect(half.tagName).toBe('STRONG');
  const add = 'rt** is here.';
  acts(() => {
    FakeSocket.last.says({ type: 'grow', chatId: chat, itemId: says.itemId, at: says.body.text.length, add, cursor: { epoch: 0, seq: 9 } });
  });
  gives([{ ...turn, lastSeq: 11, body: { ...turn.body, how: 'done', endedAt: turn.at + 5000 } }, { ...says, lastSeq: 10, body: { ...says.body, text: says.body.text + add } }]);
  expect(screen.getByText('First part.')).toBe(first);
  expect(screen.getByText('part').tagName).toBe('STRONG');
});

test.each(['running', 'done'] as const)('a line break the agent made is there, in a turn that is %s; a list and code have their own', (how) => {
  const it = writer();
  it.turn({ how });
  it.asks('Which?');
  it.says('item 1\nitem 2\n\n- a\n  goes on\n\n```\none\ntwo\n```\n\nlast 1\nlast 2');
  shows(it.rows, { state: how === 'running' ? 'working' : 'resting' });
  expect([...document.querySelectorAll('.prose p')].map((one) => one.innerHTML.replaceAll('\n', ''))).toEqual(['item 1<br>item 2', 'last 1<br>last 2']);
  expect(document.querySelectorAll('.prose br')).toHaveLength(2);
});

test('a turn cut off, stopped or at its limit says so, never as one that is done', () => {
  const it = writer();
  it.turn({ how: 'lost', error: { code: 'agent-gone', text: 'claude ended with code 137' } });
  it.asks('One');
  it.does({ kind: 'run', command: 'npm test' }, 'lost', { text: 'half of it' });
  it.turn({ how: 'failed', error: { code: 'limit', text: 'The limit of the plan is reached. Resets at 10 pm' } });
  it.asks('Two');
  it.turn({ how: 'stopped' });
  it.asks('Three');
  shows(it.rows);
  expect(screen.getByText(/Claude was cut off at/).textContent).toContain('claude ended with code 137');
  const limit = screen.getByText(/The limit of the plan is reached/);
  expect([limit.textContent, limit.title], 'once, and what the agent said of it when one points there').toEqual(['The limit of the plan is reached', 'The limit of the plan is reached. Resets at 10 pm']);
  expect(screen.getByText(/You stopped this turn at/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Worked for/ })).toBeNull();
});

test('half an answer says where it ends that it is half, why, and how to go on, also when its work stands folded', () => {
  const begun = (it: ReturnType<typeof writer>, how: 'lost' | 'stopped') => {
    it.turn({ how });
    it.asks('Count');
    it.says('I begin.');
    it.does({ kind: 'read', path: 'a' });
    it.says('One, two');
  };
  const it = writer();
  begun(it, 'stopped');
  begun(it, 'lost');
  shows(it.rows);
  expect(screen.getByRole('button', { name: /^Cut off after/ }), 'its work is folded').toBeTruthy();
  const last = screen.getByText(/Claude was cut off at/).textContent;
  expect(last).toContain('Its program ended without saying why');
  expect(last).toContain('Write, and it goes on from here');
  // It went on already after the one before.
  expect(screen.getByText(/You stopped this turn at/).textContent).not.toContain('Write');
  expect(document.querySelectorAll('.tools')).toHaveLength(2);
  expect(document.querySelector('.tools time'), 'when it ended is said once').toBeNull();
});

test.each([['stopped', 'stopped'], ['running', 'stopped'], ['lost', 'cut off']] as const)('a command that was cut off in a turn that is %s says: %s', async (how, says) => {
  const it = writer();
  it.turn({ how });
  it.asks('Wait');
  it.does({ kind: 'run', command: 'sleep 25' }, 'lost', { text: 'begun', exitCode: 143 });
  shows(it.rows);
  const fold = screen.queryByRole('button', { name: /^(?:Stopped|Cut off) after/ });
  if (fold) await userEvent.click(fold);
  expect(fold?.textContent ?? '').not.toContain('sleep');
  expect(screen.getByRole('button', { name: /^sleep 25/ }).textContent).toBe(`sleep 25${says}11 sec`);
});

test('an act that waits for a permission stands in its card alone, and not in the talk as well', () => {
  const it = writer();
  it.turn({ how: 'running' });
  it.asks('Push');
  it.does({ kind: 'run', command: 'git push' }, 'running');
  it.put('ask', { askId: 'a', by: null, state: 'open', answer: null, ask: { kind: 'permission', act: { kind: 'run', command: 'git push' }, fields: [], choices: [] } });
  shows(it.rows, { state: 'asking' });
  expect(screen.queryByRole('button', { name: /git push/ })).toBeNull();
  expect(screen.queryByText(/Running/)).toBeNull();
});

test('what was refused counts as no error, and a plan that waits stands in its card and not in the talk as well', () => {
  const it = writer();
  it.turn({ how: 'running' });
  it.asks('Plan it');
  it.does({ kind: 'read', path: 'a.js' }, 'ok');
  it.does({ kind: 'change', files: [{ path: 'b.js', how: 'edit' }] }, 'refused');
  it.put('ask', { askId: 'a', by: null, state: 'open', answer: null, ask: { kind: 'plan', text: 'First the tests' } });
  shows(it.rows, { state: 'asking' });
  expect(screen.queryByText(/1 failed/)).toBeNull();
  expect(screen.queryByRole('button', { name: /Claude has a plan/ })).toBeNull();
  expect(screen.queryByText('First the tests')).toBeNull();
});

test('the record of a permission says what it was about, and one that was skipped says that', () => {
  const it = writer();
  it.turn({ how: 'running' });
  it.asks('Push');
  const push = { kind: 'permission' as const, act: { kind: 'run' as const, command: 'git push' }, fields: [], choices: [{ id: 'y', allows: true, lasts: 'once' as const }, { id: 'n', allows: false, lasts: 'once' as const }] };
  it.put('ask', { askId: 'a', by: 'Phone', state: 'answered', answer: { kind: 'choice', choiceId: 'y' }, ask: push });
  it.says('And again');
  it.put('ask', { askId: 'b', by: 'Phone', state: 'answered', answer: { kind: 'choice', choiceId: 'n', note: 'Not today' }, ask: push });
  it.put('ask', { askId: 'c', by: 'Phone', state: 'answered', answer: { kind: 'replies', replies: {} }, ask: { kind: 'question', questions: [{ id: 'q', text: 'Which one?', many: false, free: true, options: [] }] } });
  const { container } = shows(it.rows);
  expect([...container.querySelectorAll('.mark-line')].map(({ textContent }) => textContent)).toEqual([
    'You allowed it: git pushAnswered on Phone', 'You refused this: git pushNot todayAnswered on Phone', 'Which one?Skipped',
  ]);
});

test('loading, empty, and older rows that did not come', async () => {
  FakeSocket.last.greets([chatLine(chat, { adapter: 'claude' })]);
  const { container } = render(<Transcript chatId={chat} />);
  expect(screen.getByText('Loading this chat…')).toBeTruthy();
  expect(screen.queryByText('No messages yet')).toBeNull();
  gives([], true);
  expect(screen.getByText('No messages yet')).toBeTruthy();
  expect(container.querySelector('[aria-busy="true"]')).toBeNull();

  const { it } = finished();
  let tries = 0;
  page = async () => {
    if (++tries === 1) throw new Error('no line');
    return { items: [], epoch: 0, more: false };
  };
  gives(it.rows.map((row) => ({ ...row, firstSeq: row.firstSeq + 50, lastSeq: row.lastSeq + 50 })), true);
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('Older messages could not be loaded');
  await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(tries).toBe(2);
});

test('older rows that did not come for want of a line are no second notice, and come with the line', async () => {
  const { it } = finished();
  let tries = 0;
  page = async () => {
    if (++tries === 1) throw new Error('no line');
    return { items: [], epoch: 0, more: false };
  };
  FakeSocket.last.greets([chatLine(chat, { adapter: 'claude' })]);
  render(<Transcript chatId={chat} />);
  gives(it.rows.map((row) => ({ ...row, firstSeq: row.firstSeq + 50, lastSeq: row.lastSeq + 50 })), true);
  await screen.findByRole('alert');
  acts(() => FakeSocket.last.close());
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(tries).toBe(1);
  acts(() => void window.dispatchEvent(new Event('focus')));
  acts(() => void FakeSocket.last.greets([chatLine(chat, { adapter: 'claude' })]));
  await waitFor(() => expect(tries).toBe(2));
  expect(screen.queryByRole('alert')).toBeNull();
});

test('pictures an agent made are shown, and one is large when pressed', async () => {
  const it = writer();
  it.turn({ how: 'running' });
  it.asks('Draw');
  it.does({ kind: 'other', name: 'shot', input: {} }, 'ok', { pictures: ['one', 'two'].map((name) => ({ name: `${name}.png`, mime: 'image/png', path: `/p/${name}.png`, bytes: 9 })) });
  shows(it.rows);
  await userEvent.click(screen.getByRole('button', { name: 'one.png' }));
  const large = screen.getByRole('dialog', { name: 'one.png' });
  expect(within(large).getByRole('img').getAttribute('src')).toBe(`/api/projects/p/files/bytes?chat=${chat}&path=%2Fp%2Fone.png`);
  fireEvent.keyDown(large, { key: 'ArrowRight' });
  expect(screen.getByRole('dialog', { name: 'two.png' }).textContent).toContain('2/2');
});

test('pictures an answer names stand small under it once it is written, and one is large when pressed; one that is not there stays a link', async () => {
  const it = writer();
  it.turn();
  it.asks('Draw it');
  it.says('I drew `out/one.png` and `out/two.png`, not `out/gone.png`.');
  const { container } = shows(it.rows);
  fireEvent.error(container.querySelector('img[src*="gone.png"]')!);
  expect([...container.querySelectorAll('.with-words img')].map((one) => new URL((one as HTMLImageElement).src).searchParams.get('path'))).toEqual(['out/one.png', 'out/two.png']);
  expect(screen.getByRole('link', { name: 'out/gone.png' })).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'two.png' }));
  expect(screen.getByRole('dialog', { name: 'two.png' }).textContent).toContain('2/2');
});

test('an answer names a picture where its words have a link to it: not in code, not one that is drawn there, and each once', () => {
  const it = writer();
  it.turn();
  it.asks('Which?');
  it.says([
    '[One](out/one.png "The first"), `./out/one.png`, /p/out/one.png and [two](out/two(1).png)',
    '![Three](./out/three.png "Drawn") lies at `out/three.png`',
    '~~~\nopen out/four.png\n~~~', '    open out/five.png', 'A bare ``` and then `out/seven.png`',
    '[![Eight](out/eight.png)](https://a.dev)', 'https://a.dev/x/nine.png',
  ].join('\n\n'));
  const { container } = shows(it.rows, { folder: '/p' });
  expect([...container.querySelectorAll<HTMLElement>('.with-words button')].map(({ title }) => title)).toEqual(['out/one.png', 'out/two(1).png', 'out/seven.png']);
});

test('a picture that was not there is not asked for again when its words are drawn anew', () => {
  const it = writer();
  it.turn();
  it.asks('Where is it?');
  it.says('I removed `out/old.png`.');
  const first = shows(it.rows);
  fireEvent.error(first.container.querySelector('.with-words img')!);
  first.unmount();
  const { container } = render(<Transcript chatId={chat} />);
  expect(screen.getByRole('link', { name: 'out/old.png' })).toBeTruthy();
  expect(container.querySelector('.with-words')).toBeNull();
});

test('a chat begun in the program of its agent has no address for pictures, so none is tried', () => {
  const it = writer();
  it.turn();
  it.asks('Draw it');
  it.says('It is `out/one.png`.');
  const { container } = render(<OnlyRead name="outside" chat={chatLine(chat, { adapter: 'claude' })} view={{ rows: it.rows, isLoaded: true, hasOlder: false } as never} />);
  expect(screen.getByText('out/one.png')).toBeTruthy();
  expect(container.querySelector('.with-words')).toBeNull();
});

test('of many pictures an answer names the last tile says how many more there are; words still being written have none', async () => {
  const it = writer();
  it.turn({ how: 'running' });
  it.asks('Draw them');
  const many = Array.from({ length: 9 }, (_, n) => `- \`out/${n + 1}.png\``).join('\n');
  it.says(many);
  const { container } = shows(it.rows, { state: 'working' });
  expect(container.querySelector('.with-words')).toBeNull();
  it.says('That is all');
  gives(it.rows);
  expect(container.querySelectorAll('.with-words img')).toHaveLength(5);
  await userEvent.click(screen.getByRole('button', { name: '+4' }));
  expect(screen.getByRole('dialog', { name: '6.png' }).textContent).toContain('6/9');
});

test('pictures of several acts stand once, small, under the one line of them, closed and open; behind a finished turn they stay away', async () => {
  const picture = (n: number) => ({ name: `${n}.png`, mime: 'image/png', path: `/p/${n}.png`, bytes: 9 });
  const it = writer();
  const turn = it.turn({ how: 'running' });
  it.asks('Look');
  for (let n = 1; n <= 7; n++) it.does({ kind: 'read', path: `/p/${n}.png` }, 'ok', { pictures: [picture(n)] });
  shows(it.rows);
  const seen = () => screen.queryAllByRole('button', { name: /\.png$/ }).filter((one) => one.querySelector('img')).map((one) => one.getAttribute('aria-label'));
  expect(seen()).toEqual(['1.png', '2.png', '3.png', '4.png']);
  await userEvent.click(document.querySelector<HTMLElement>('.act-line')!);
  expect(seen()).toHaveLength(4);
  await userEvent.click(screen.getByRole('button', { name: '+3' }));
  expect(screen.getByRole('dialog', { name: '5.png' }).textContent).toContain('5/7');
  const over = it.says('Seen');
  const done = { ...turn, lastSeq: over.lastSeq + 1, body: { ...turn.body, how: 'done' as const, endedAt: turn.at + 90_000 } };
  acts(() => void FakeSocket.last.says({ type: 'rows', chatId: chat, cursor: { epoch: 0, seq: done.lastSeq }, reset: false, items: [over, done] }));
  await waitFor(() => expect(seen()).toEqual([]));
});

/** What a line says, and behind it what one looks up. */
const linesSeen = () => [...document.querySelectorAll('.act-line')].map((line) => [...line.querySelectorAll('.said-of, .end > *')].map((part) => part.textContent).join(' '));
const signsSeen = () => [...document.querySelectorAll('.act-line')].map((line) => line.querySelector('svg')?.classList.toString().match(/lucide-(?!icon)([\w-]+)/)?.[1]);

test('a helper that says nothing for two minutes is called quiet, also when nothing else comes', () => {
  vi.useFakeTimers();
  try {
    const it = writer(Date.now() - 3000);
    it.turn({ how: 'running' });
    it.asks('Have it read');
    it.does({ kind: 'helper', title: 'Reads' }, 'running');
    shows(it.rows);
    expect(screen.queryByText(/quiet for/)).toBeNull();
    acts(() => void vi.advanceTimersByTime(121_000));
    expect(screen.getByText('quiet for 2 min')).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

test('each line of an opened group has its sign, a command stands there by itself, and what failed says so behind it', async () => {
  const it = writer();
  it.turn({ how: 'running' });
  it.asks('Run');
  it.does({ kind: 'run', command: 'ls' }, 'ok', { text: 'a\nb\nc\n' });
  it.does({ kind: 'read', path: '/p/a.ts' }, 'ok', { text: 'x' });
  it.does({ kind: 'run', command: 'npm run lint' }, 'failed', { text: 'a\nb', exitCode: 1 });
  it.says('So');
  it.does({ kind: 'run', command: 'false' }, 'failed', { exitCode: 1 });
  it.says('And');
  it.does({ kind: 'run', command: 'pwd' });
  it.does({ kind: 'run', command: 'date' });
  it.says('Then');
  it.does({ kind: 'run', command: 'pwd' });
  it.does({ kind: 'read', path: '/p/b.ts' }, 'ok', { text: 'x' });
  it.says('Last');
  it.does({ kind: 'search', query: 'b' }, 'ok', { text: 'x' });
  it.does({ kind: 'read', path: '/p/b.ts' }, 'ok', { text: 'x' });
  shows(it.rows);
  expect(signsSeen(), 'the last line tells only of what was read').toEqual(['x', 'x', 'terminal', 'hammer', 'eye']);
  await userEvent.click(document.querySelector<HTMLElement>('.act-line')!);
  expect(linesSeen().slice(1, 5)).toEqual(['ls 11 sec', 'Read a.ts', 'npm run lint failed, code 1 11 sec', 'false failed, code 1 11 sec']);
  expect(signsSeen().slice(1, 4)).toEqual(['terminal', 'eye', 'x']);
});

test('while a command runs its line says that one failed before it, and nothing of the lines another act changed', () => {
  const it = writer();
  it.turn({ how: 'running' });
  it.asks('Mend it');
  it.does({ kind: 'change', files: [{ path: '/p/src/a.ts', how: 'edit', added: 12, removed: 4 }] });
  it.does({ kind: 'run', command: 'npm run lint' }, 'failed', { text: 'x', exitCode: 1 });
  it.does({ kind: 'run', command: 'npm test' }, 'running');
  shows(it.rows, { state: 'working' });
  expect(linesSeen()).toEqual([expect.stringMatching(/^Running npm test 1 failed/)]);
  expect(document.querySelector('.act-line')!.textContent).not.toContain('+12');
});

test('files a command changed stand in the tray under the answer; what nobody can put down to the turn is only counted', async () => {
  const it = writer();
  it.turn({ counts: [{ path: '/p/src/a.ts', added: 3, removed: 3, how: 'edit' }, { path: '/p/b.ts', added: 1, removed: 0 }], others: 2 });
  it.asks('Format it');
  it.does({ kind: 'run', command: 'prettier -w .' }, 'ok');
  it.says('Done');
  shows(it.rows);
  const tray = document.querySelector<HTMLElement>('.turn-files')!;
  expect(tray.querySelector('header'), 'a single file is its own head').toBeNull();
  expect(tray.textContent!.match(/\+3/g)).toHaveLength(1);
  expect(within(tray).getByRole('link', { name: /a\.ts/ }).getAttribute('href')).toBe(`/chat/${chat}/changes?path=${encodeURIComponent('/p/src/a.ts')}`);
  expect(within(tray).getByRole('link', { name: '2 other files were changed, by a command or by somebody else' }).querySelector('svg'), 'it looks like the way it is').toBeTruthy();
  expect(document.querySelector('.tools time'), 'a turn that ended well says when').toBeTruthy();
  expect(tray.textContent).not.toContain('b.ts');
});

test('of a file far from the project the tray tells the end of the way to it', () => {
  const it = writer();
  it.turn({ counts: [{ path: '/home/x/.claude/projects/p/memory/a.md', added: 3, removed: 3, how: 'edit' }] });
  it.asks('Keep it in mind');
  it.does({ kind: 'run', command: 'prettier -w .' }, 'ok');
  it.says('Done');
  shows(it.rows);
  expect(document.querySelector('.turn-files small')!.textContent).toBe('…/p/memory');
});

test('marked words go into the message as a quote, after what stands there', async () => {
  const { it } = finished();
  shows(it.rows, { draft: { text: 'Why?', files: [], at: 1 } });
  const words = screen.getByText(/as fast now/);
  acts(() => {
    getSelection()!.selectAllChildren(words);
    document.dispatchEvent(new Event('selectionchange'));
  });
  // A word that was typed a moment ago is not known to the core yet, and stays.
  acts(() => writeDraft(chat, (now) => ({ ...now, text: 'Why so' })));
  await userEvent.click(screen.getByRole('button', { name: 'Quote in the message', hidden: true }));
  expect(draftOf(chat).text).toBe('Why so\n\n> It is twice as fast now.\n\n');
});

test('a marked link opens in the browser of the computer; no link, or two of them, offer no such thing', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  const open = vi.fn();
  vi.stubGlobal('open', open);
  const it = writer();
  it.turn();
  it.asks('Where?');
  it.says('Nothing here.\n\nIt runs at http://127.0.0.1:4899/a.html now.\n\nOr `http://localhost:5199/b` instead.\n\nSee https://example.com/c and https://example.com/d too.');
  shows(it.rows);
  const mark = (node: Node) => acts(() => {
    getSelection()!.selectAllChildren(node);
    document.dispatchEvent(new Event('selectionchange'));
  });
  const button = () => screen.queryByRole('button', { name: 'Open in this computer’s browser', hidden: true });
  mark(screen.getByText('Nothing here.'));
  expect(button()).toBeNull();
  mark(screen.getByText(/^See/));
  expect(button()).toBeNull();
  mark(screen.getByText('http://127.0.0.1:4899/a.html'));
  await userEvent.click(button()!);
  mark(screen.getByText(/It runs at/));
  // What was marked may not show where it leads.
  expect(button()!.getAttribute('aria-description')).toBe('http://127.0.0.1:4899/a.html');
  await userEvent.click(button()!);
  mark(screen.getByText('http://localhost:5199/b'));
  await userEvent.click(button()!);
  expect(open.mock.calls.map(([address]) => address)).toEqual(['http://127.0.0.1:4899/a.html', 'http://127.0.0.1:4899/a.html', 'http://localhost:5199/b']);
});

test('a marked link to an HTML file opens in the browser of the computer too, one to another file or to a line does not', async () => {
  const asked = vi.fn(async (..._: unknown[]) => new Response('{}', { status: 200 }));
  vi.stubGlobal('fetch', asked);
  const it = writer();
  it.turn();
  it.asks('Where?');
  it.says('See `.local/a.html` here.\n\nAnd `src/b.ts` there.\n\nOr `.local/a.html:3` as text.');
  shows(it.rows);
  const mark = (node: Node) => acts(() => {
    getSelection()!.selectAllChildren(node);
    document.dispatchEvent(new Event('selectionchange'));
  });
  const button = () => screen.queryByRole('button', { name: 'Open in this computer’s browser', hidden: true });
  mark(screen.getByText('src/b.ts'));
  expect(button()).toBeNull();
  mark(screen.getByText('.local/a.html:3'));
  expect(button()).toBeNull();
  mark(screen.getByText('.local/a.html'));
  expect(button()!.getAttribute('aria-description')).toBe('.local/a.html');
  await userEvent.click(button()!);
  const [address, how] = asked.mock.calls.find(([to]) => String(to).includes('/files/open-in')) as [string, RequestInit];
  expect(address).toContain(`chat=${chat}`);
  expect(JSON.parse(String(how.body))).toEqual({ path: '.local/a.html', program: 'system' });
});

test('marked words are copied as they stand, without the signs of a quote', async () => {
  const user = userEvent.setup();
  const { it } = finished();
  shows(it.rows);
  acts(() => {
    getSelection()!.selectAllChildren(screen.getByText(/as fast now/));
    document.dispatchEvent(new Event('selectionchange'));
  });
  await user.click(screen.getByRole('button', { name: 'Copy', hidden: true }));
  expect(await navigator.clipboard.readText()).toBe('It is twice as fast now.');
  expect(draftOf(chat).text).toBe('');
});

test('from one request to another by its list', async () => {
  const { it } = finished();
  it.turn();
  it.asks('And now?');
  it.says('Done');
  shows(it.rows);
  expect(here().store.view(chat).rows.length).toBeGreaterThan(0);
  const [first] = screen.getAllByRole('button', { name: '1 of 2' });
  await userEvent.click(first!);
  const items = screen.getAllByRole('menuitemradio');
  expect(items.map((item) => item.querySelector('bdi')!.textContent)).toEqual(['Make it faster', 'And now?']);
  expect(items[0]!.getAttribute('aria-checked')).toBe('true');
});

const frames = () => acts(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
const seen = () => doing().filter(({ type }) => type === 'seen');

test('while what is read waits for older rows the chat is not seen, and rows that did not come are asked for again', async () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  const { it } = finished();
  it.turn();
  it.asks('And now?');
  it.says('Done');
  const old = [...it.rows];
  shows(old);
  // Whoever goes to a request does not follow the end.
  await userEvent.click(screen.getAllByRole('button', { name: '1 of 2' })[0]!);
  await userEvent.click(screen.getAllByRole('menuitemradio')[0]!);
  await frames();
  let tries = 0;
  page = async () => {
    if (++tries === 1) throw new Error('no answer');
    return { items: old, epoch: 0, more: false };
  };
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    it.turn();
    it.asks('And then?');
    acts(() => void FakeSocket.last.says({ type: 'lists', whole: false, projects: [], chats: [chatLine(chat, { adapter: 'claude', unread: true })], goals: [], gone: [] }));
    gives(it.rows.slice(old.length), true);
    await frames();
    expect(tries).toBe(1);
    expect(screen.getAllByText('Make it faster').length).toBeGreaterThan(0);
    expect(screen.queryByText('And then?')).toBeNull();
    expect(seen()).toEqual([]);
    await acts(() => vi.advanceTimersByTimeAsync(3000));
    expect(tries).toBe(2);
    expect(screen.getAllByText('And then?').length).toBeGreaterThan(0);
  } finally {
    vi.useRealTimers();
  }
});

test('an unread chat is seen once its end is in view, in a window one works in', async () => {
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(50_000);
  const { it } = finished();
  shows(it.rows, { unread: true });
  await frames();
  expect(seen()).toEqual([]);

  // The window comes to the front, but the end is further down.
  focus.mockReturnValue(true);
  fireEvent.focus(window);
  await frames();
  expect(seen()).toEqual([]);

  // A list of goals under the answer has not to be gone through as well.
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) { return this.dataset.row === 'last' ? 30_000 : 0; });
  fireEvent.scroll(screen.getByRole('region', { name: 'The talk' }));
  await frames();
  fireEvent.scroll(screen.getByRole('region', { name: 'The talk' }));
  await frames();
  expect(seen()).toEqual([{ type: 'seen', chatId: chat }]);
});

test('a chat that was read already says nothing, and one that gets news while it is read is seen again', async () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  const { it } = finished();
  shows(it.rows);
  await frames();
  expect(seen()).toEqual([]);
  acts(() => void FakeSocket.last.says({ type: 'lists', whole: false, projects: [], chats: [chatLine(chat, { adapter: 'claude', unread: true })], goals: [], gone: [] }));
  await frames();
  expect(seen()).toHaveLength(1);
});

test('what an agent thinks stands in the talk whole, like its words, or is not there at all', async () => {
  const it = writer();
  it.turn({ how: 'running' });
  it.asks('Think');
  it.thinks('Perhaps the clock\nMore of it');
  it.says('It is the clock');
  shows(it.rows);
  const thought = screen.getByRole('group', { name: 'Thought' });
  expect(thought.textContent).toContain('Perhaps the clock');
  expect(thought.textContent).toContain('More of it');
  expect(within(thought).queryByRole('button')).toBeNull();
  expect(thought.querySelector('.lucide-brain'), 'told from what the agent says').toBeTruthy();
  acts(() => putAnswer('/api/settings', { values: { thoughts: false } }));
  expect(screen.queryByRole('group', { name: 'Thought' })).toBeNull();
  expect(screen.queryByText(/Perhaps the clock/)).toBeNull();
  expect(screen.getByText('It is the clock')).toBeTruthy();
});

const says = (hits: { itemId: string; firstSeq: number; kind?: string; count?: number }[]) =>
  vi.stubGlobal('fetch', async (where: string) => (where.includes('/find?') ? Response.json({ hits: hits.map((hit) => ({ kind: 'words', count: 1, ...hit })), more: false }) : new Response('{}', { status: 404 })));

test('⌘F searches the chat: from place to place, in what is folded too, and Escape gives the page back', async () => {
  const user = userEvent.setup();
  const { it, says: answer } = finished();
  const failed = it.rows.find((row) => row.kind === 'act' && row.body.state === 'failed')!;
  says([{ itemId: failed.itemId, firstSeq: failed.firstSeq, kind: 'act' }, { itemId: answer.itemId, firstSeq: answer.firstSeq, count: 2 }]);
  shows(it.rows);
  screen.getByRole('region', { name: 'The talk' }).focus();
  fireEvent.keyDown(document.activeElement!, { key: 'f', ctrlKey: true });
  await user.type(screen.getByRole('searchbox', { name: 'Find in this chat' }), 'it');
  expect((await screen.findByText('1 of 3')).getAttribute('role')).toBe('status');
  // The first stands in what a command printed, two folds deep.
  expect(await screen.findByText('Error: it stands still')).toBeTruthy();
  await user.keyboard('{Enter}');
  await screen.findByText('2 of 3');
  await user.keyboard('{Shift>}{Enter}{/Shift}');
  await screen.findByText('1 of 3');
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('search')).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('region', { name: 'The talk' }));
});

test('⌘F searches the chat also while the caret is in the message box', () => {
  FakeSocket.last.greets([chatLine(chat, { adapter: 'claude' })]);
  render(<div className="talk"><Transcript chatId={chat} /><textarea /></div>);
  gives(finished().it.rows, true);
  screen.getByRole('textbox').focus();
  fireEvent.keyDown(document.activeElement!, { key: 'f', ctrlKey: true });
  expect(screen.getByRole('searchbox', { name: 'Find in this chat' })).toBeTruthy();
});

test('a place that is not loaded yet is loaded, two hundred rows at a time', async () => {
  const user = userEvent.setup();
  const { it } = finished();
  const old = writer();
  old.turn();
  const far = old.asks('The far walrus');
  old.says('Yes');
  const limits: (number | undefined)[] = [];
  page = async (_, before, limit) => {
    limits.push(limit);
    return { items: old.rows, epoch: 0, more: false };
  };
  says([{ itemId: far.itemId, firstSeq: far.firstSeq }]);
  shows(it.rows.map((row) => ({ ...row, itemId: `n-${row.itemId}`, turnId: row.turnId && `n-${row.turnId}`, firstSeq: row.firstSeq + 5000, lastSeq: row.lastSeq + 5000 })));
  fireEvent.keyDown(document.body, { key: 'f', ctrlKey: true });
  await user.type(screen.getByRole('searchbox'), 'walrus');
  expect(await screen.findByRole('heading', { name: 'The far walrus' })).toBeTruthy();
  expect(limits.length).toBeGreaterThan(0);
});

test('a page an agent wrote is shown when it is asked for, never by itself, and not while it is being written', async () => {
  const user = userEvent.setup();
  const sent: unknown[] = [];
  vi.stubGlobal('fetch', async (where: string, init?: RequestInit) => {
    if (where !== '/api/loose-pages') return new Response('{}', { status: 404 });
    sent.push(JSON.parse(init!.body as string));
    return Response.json({ address: '/api/loose-pages/ticket' });
  });
  const it = writer();
  const turn = it.turn({ how: 'running' });
  it.asks('Draw');
  const answer = it.says('```html\n<h1>Hi</h1>\n```');
  const { container } = shows(it.rows, { state: 'working' });
  expect(screen.queryByRole('button', { name: 'Show the page' })).toBeNull();
  gives([{ ...turn, lastSeq: 9, body: { ...turn.body, how: 'done', endedAt: 1 } }, { ...answer, lastSeq: 8 }]);
  expect(sent).toEqual([]);
  await user.click(screen.getByRole('button', { name: 'Show the page' }));
  await waitFor(() => expect(container.querySelector('iframe')).not.toBeNull());
  expect(sent).toEqual([{ html: '<h1>Hi</h1>' }]);
  const frame = container.querySelector('iframe')!;
  expect([frame.getAttribute('sandbox'), frame.getAttribute('src')]).toEqual(['allow-scripts', '/api/loose-pages/ticket']);
  await user.click(screen.getByRole('button', { name: 'Close the page' }));
  expect(container.querySelector('iframe')).toBeNull();
});

test('an output that was cut says how long it is, and what is missing comes in pieces', async () => {
  const user = userEvent.setup();
  const asked: string[] = [];
  const middle = 'mid one\nmid two\n';
  vi.stubGlobal('fetch', async (where: string) => {
    if (!where.includes('/whole/')) return new Response('{}', { status: 404 });
    asked.push(where);
    const from = Number(new URL(where, 'http://x').searchParams.get('from'));
    const all = `naïve\n${middle}end`;
    const text = new TextDecoder().decode(new TextEncoder().encode(all).slice(from)).slice(0, 8);
    return Response.json({ text, next: 1 });
  });
  const it = writer();
  it.turn({ how: 'running' });
  it.asks('Run');
  const row = it.does({ kind: 'run', command: 'x' }, 'failed', { text: 'naïve\n\n…\nend', cut: middle.length, whole: { path: '/x', bytes: 99, lines: 212 } });
  shows(it.rows);
  await user.click(screen.getByRole('button', { name: 'Show all 212 lines' }));
  const more = /Show more of the middle, (\d+) letters? left/;
  await user.click(screen.getByRole('button', { name: more }));
  expect(screen.getByRole('button', { name: more }).textContent).toContain('8 letters');
  await user.click(screen.getByRole('button', { name: more }));
  await waitFor(() => expect(screen.queryByRole('button', { name: more })).toBeNull());
  expect(screen.getByRole('region', { name: 'Output' }).textContent).toBe(`naïve\n${middle}end`);
  expect(asked).toEqual([7, 15].map((from) => `/api/chats/${chat}/whole/${row.itemId}?from=${from}`));
});

test('an address that names an act deep in a long turn opens the group it stands in, also while older rows still come', async () => {
  const it = writer();
  it.turn();
  it.asks('Read all of it');
  const acts = Array.from({ length: 30 }, (_, n) => it.does({ kind: 'read', path: `/p/src/f${n}.ts` }, 'ok'));
  const all = it.rows;
  const wanted = acts[12]!.itemId;
  // Ten rows a page, whatever is asked for.
  page = async (_, before) => {
    const older = all.filter(({ firstSeq }) => firstSeq < before).slice(-10);
    return { items: older, epoch: 0, more: older[0] !== undefined && older[0] !== all[0] };
  };
  go({ view: 'chat', chatId: chat, itemId: wanted });
  shows(all.slice(-10));
  expect(await screen.findByText('f12.ts')).toBeTruthy();
  await waitFor(() => expect(screen.getAllByText('f0.ts'), 'in the line of the group and in the group, which stays open').toHaveLength(2));
});

test('code that the tool of a server ran is told and shown like a command', async () => {
  const it = writer();
  it.turn({ endedAt: null, how: 'running' });
  it.does({ kind: 'other', name: 'mcp__plugin_box_box__execute', input: { language: 'shell', code: 'cd /p && npm test' } }, 'ok', { text: 'all well' });
  shows(it.rows);
  const line = screen.getByRole('button', { name: 'Ran npm test' });
  expect(line.getAttribute('aria-expanded')).toBe('false');
  await userEvent.click(line);
  expect(document.querySelector('.inside .code')!.textContent).toContain('cd /p && npm test');
  expect(document.querySelector('.inside dl')).toBeNull();
});

test('a formula is drawn once it can be, a broken one stands as it was written, and copied it is TeX', async () => {
  const it = writer();
  it.turn();
  it.asks('Why?');
  it.says('Since $a^2 + b^2 = c^2$, and $\\frac{a$ is broken. It costs $5 and $10.');
  shows(it.rows);
  await waitFor(() => expect(document.querySelector('[data-tex] msup')).toBeTruthy(), { timeout: 5000 });
  const words = screen.getByText(/It costs/);
  expect(words.textContent).toContain('$\\frac{a$ is broken. It costs $5 and $10.');
  document.getSelection()!.selectAllChildren(words);
  const data = new Map<string, string>();
  fireEvent.copy(words, { clipboardData: { setData: (type: string, text: string) => data.set(type, text) } });
  expect(data.get('text/plain')).toContain('Since $a^2 + b^2 = c^2$, and');
});

test('what was sent to an agent at rest stands there as sent until its row comes, also in a chat that holds nothing else', async () => {
  shows([]);
  expect(screen.getByRole('heading', { name: 'No messages yet' })).toBeTruthy();
  const message = { id: 'm1', text: 'Make it faster', files: [] };
  acts(() => void act({ type: 'send', chatId: chat, message }));
  expect(screen.getByRole('heading', { name: 'Make it faster' })).toBeTruthy();
  expect(screen.getByText('Sending…'), 'the core has not said that it has it').toBeTruthy();
  await acts(async () => void FakeSocket.last.says({ type: 'did', id: FakeSocket.last.of('do').at(-1)!.id }));
  expect(screen.getByText('Claude is starting')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'No messages yet' })).toBeNull();
  // The core has it, and says so in the queue; then the agent takes it up.
  acts(() => FakeSocket.last.greets([chatLine(chat, { adapter: 'claude', queue: [message] })]));
  expect(screen.getByText('Claude is starting')).toBeTruthy();
  const it = writer();
  it.turn({ how: 'running' });
  it.asks('Make it faster', { messageId: 'm1' });
  gives(it.rows);
  acts(() => FakeSocket.last.greets([chatLine(chat, { adapter: 'claude', state: 'working' })]));
  expect(screen.queryByText('Claude is starting')).toBeNull();
});

test('an agent whose process is there is not said to be starting', async () => {
  shows([]);
  acts(() => FakeSocket.last.greets([chatLine(chat, { adapter: 'claude', isUp: true })]));
  acts(() => void act({ type: 'send', chatId: chat, message: { id: 'm1', text: 'Make it faster', files: [] } }));
  await acts(async () => void FakeSocket.last.says({ type: 'did', id: FakeSocket.last.of('do').at(-1)!.id }));
  expect(screen.getByText('Sending…')).toBeTruthy();
  expect(screen.queryByText('Claude is starting')).toBeNull();
  // It went to rest just then.
  acts(() => FakeSocket.last.greets([chatLine(chat, { adapter: 'claude' })]));
  expect(screen.getByText('Claude is starting')).toBeTruthy();
});

test('a picture stands under the words from the moment they are sent, not only once the agent takes them up', async () => {
  const files = [{ path: '/x/files/chatchatchat/shotshotshot.png', name: 'shot.png', mime: 'image/png', bytes: 1 }, { path: '/p/notes.txt', name: 'notes.txt', mime: 'text/plain', bytes: 1 }];
  shows([]);
  acts(() => void act({ type: 'send', chatId: chat, message: { id: 'm1', text: 'What is this?', files } }));
  const seen = () => [screen.getAllByRole('heading', { name: 'What is this?' }), screen.getAllByRole('button', { name: 'shot.png' }), screen.getAllByRole('link', { name: 'notes.txt' })].map(({ length }) => length);
  expect(seen()).toEqual([1, 1, 1]);
  await acts(async () => void FakeSocket.last.says({ type: 'did', id: FakeSocket.last.of('do').at(-1)!.id }));
  const it = writer();
  it.turn({ how: 'running' });
  it.asks('What is this?', { messageId: 'm1', files });
  gives(it.rows);
  acts(() => FakeSocket.last.greets([chatLine(chat, { adapter: 'claude', state: 'working' })]));
  expect(seen()).toEqual([1, 1, 1]);
});

test('a message on its way stands in one place: in the talk with a line, over the box without one, in the talk again once the core has it', async () => {
  FakeSocket.last.greets([chatLine(chat, { adapter: 'claude' })]);
  render(<><Transcript chatId={chat} /><Box chatId={chat} /></>);
  gives([], true);
  acts(() => void act({ type: 'send', chatId: chat, message: { id: 'm1', text: 'Make it faster', files: [] } }));
  const seen = () => [screen.getAllByText('Make it faster').length, ...['Sending…', 'Claude is starting', 'Goes by itself once the connection is back'].map((text) => screen.queryAllByText(text).length)];
  expect(seen()).toEqual([1, 1, 0, 0]);
  acts(() => FakeSocket.last.close());
  expect(seen()).toEqual([1, 0, 0, 1]);
  acts(() => void window.dispatchEvent(new Event('focus')));
  await acts(async () => void FakeSocket.last.greets([chatLine(chat, { adapter: 'claude' })]));
  await acts(async () => void FakeSocket.last.says({ type: 'did', id: FakeSocket.last.of('do').at(-1)!.id }));
  expect(seen()).toEqual([1, 0, 1, 0]);
});

test('a message on its way is taken back into the box once the core has let go of it', async () => {
  const message = { id: 'm2', text: 'Not yet', files: [] };
  shows([], { queue: [message] });
  await userEvent.click(screen.getByRole('button', { name: 'Take back into the box' }));
  expect(doing().at(-1)).toEqual({ type: 'queue-take-back', chatId: chat, messageId: 'm2' });
  expect(draftOf(chat).text).toBe('');
  await acts(async () => void FakeSocket.last.says({ type: 'did', id: FakeSocket.last.of('do').at(-1)!.id }));
  expect(draftOf(chat).text).toBe('Not yet');
});

test('where another agent came stands one quiet line, with what it did not get behind it, and no second one for its model', async () => {
  const it = writer();
  it.turn({ model: 'Opus 5.6' });
  it.asks('Make it faster');
  it.says('Done');
  it.put('said', { level: 'info', text: 'From here on Codex goes on, in place of Claude', more: 'Not handed over: what Claude saw' }, { turnId: null });
  it.turn({ model: 'GPT-6 Sol' });
  it.asks('And now?');
  it.says('Done too');
  it.turn({ model: 'GPT-6 Luna' });
  it.asks('Once more');
  it.says('Done again');
  shows(it.rows);
  expect(screen.getAllByText(/^From here on/).map((one) => one.textContent)).toEqual(['From here on Codex goes on, in place of Claude', expect.stringContaining('GPT-6 Luna')]);
  expect(screen.queryByText(/^Not handed over/)).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: /^From here on Codex/ }));
  expect(screen.getByText(/^Not handed over/)).toBeTruthy();
});

test('the line of a compacted context opens to what the agent still knows; without that it is no button', async () => {
  const it = writer();
  it.turn();
  it.put('folded', { reason: 'full', summary: '1. **The ring** stands still' });
  it.put('folded', { reason: 'early' });
  shows(it.rows);
  expect(screen.queryByText('The ring')).toBeNull();
  expect(screen.getAllByText('The agent may have forgotten details of what stands above')).toHaveLength(2);
  expect(screen.queryByRole('button', { name: 'Context compacted before the cache went cold' })).toBeNull();
  const line = screen.getByRole('button', { name: 'Context compacted' });
  expect(line.getAttribute('aria-expanded')).toBe('false');
  await userEvent.click(line);
  expect(screen.getByText('The ring').tagName).toBe('STRONG');
  await userEvent.click(line);
  expect(screen.queryByText('The ring')).toBeNull();
});

test('what an agent of before did keeps its name', () => {
  const it = writer();
  it.turn({ how: 'lost', adapter: 'claude', error: { code: 'agent-gone', text: 'it ended with code 137' } });
  it.asks('Make it faster');
  shows(it.rows, { adapter: 'codex' });
  expect(screen.getByText(/was cut off at/).textContent).toMatch(/^Claude/);
});

test('no comma stands before nothing, and while something runs its line says that alone', async () => {
  const it = writer();
  it.turn({ how: 'running' });
  it.asks('Make it faster');
  it.does({ kind: 'other', name: 'question', input: {} }, 'ok');
  it.says('And then');
  it.does({ kind: 'change', files: [{ path: '/p/src/a.ts', how: 'edit', added: 2, removed: 1 }] });
  it.does({ kind: 'run', command: 'npm test' }, 'failed', { text: 'x', exitCode: 1 });
  it.does({ kind: 'run', command: 'npm run lint' }, 'running');
  shows(it.rows, { state: 'working' });
  const lines = [...document.querySelectorAll('.said-of')].map((one) => one.textContent);
  expect(lines.filter((line) => /,\s*$/.test(line!))).toEqual([]);
  expect(lines.at(-1)).toBe('Running npm run lint');
});

test('what an agent does and says until it answers hangs on one line, and the answer stands off it', () => {
  const rails = () => [...document.querySelectorAll<HTMLElement>('[data-row][data-kind]')].filter(({ dataset }) => ['words', 'thought', 'act', 'run'].includes(dataset.kind!)).map(({ dataset }) => dataset.rail);
  const steps = (it: ReturnType<typeof writer>) => {
    it.asks('Fix it');
    it.says('I look first.');
    it.does({ kind: 'read', path: '/p/a.ts' }, 'ok');
    it.thinks('It is the clock.');
    it.does({ kind: 'run', command: 'npm test' }, 'ok');
    it.says('It is mended.');
  };
  const live = writer();
  live.turn({ how: 'running' });
  steps(live);
  shows(live.rows);
  // Nobody knows yet that these were the last words.
  expect(rails()).toEqual(['begins', '', '', '', 'ends']);
  cleanup();
  const done = writer();
  done.turn({ how: 'done' });
  steps(done);
  shows(done.rows);
  // Its work is folded away, what it said on the way is not.
  expect(rails()).toEqual(['begins', 'ends', undefined]);
});

test('while it runs, all that was said after its steps hangs on the line, however many times it spoke', () => {
  const it = writer();
  it.turn({ how: 'running' });
  it.asks('Fix it');
  it.does({ kind: 'run', command: 'npm test' }, 'ok');
  it.says('It is mended.');
  it.says('One thing is left.');
  shows(it.rows);
  expect([...document.querySelectorAll<HTMLElement>('[data-kind="words"][data-rail]')].map(({ dataset }) => dataset.rail)).toEqual(['', 'ends']);
});

test('a command of one long word is there whole once its line is open', async () => {
  const command = 'a'.repeat(48);
  const it = writer();
  it.turn({ how: 'running' });
  it.asks('Run it');
  it.does({ kind: 'run', command }, 'ok');
  shows(it.rows);
  fireEvent.click(document.querySelector('.act-line')!);
  await waitFor(() => expect(document.querySelector('.act-row pre')?.textContent).toContain(command));
});

test('words alone hang on no line, also while they are written', () => {
  const it = writer();
  it.turn({ how: 'running' });
  it.asks('How are you?');
  it.says('Fine.');
  shows(it.rows);
  expect(document.querySelector('[data-rail]')).toBeNull();
});
