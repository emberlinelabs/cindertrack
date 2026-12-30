import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { lastNote } from '../../list/way-back.ts';
import { useAnswer } from '../../live/answers.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { FakeSocket, openFake } from '../../live/tests/help.ts';
import { useFileActs } from '../../changes/file-acts.ts';
import { farId } from '../../../protocol/machines.ts';
import { SettingsSchema } from '../../../protocol/services.ts';
import { coreOf, settings, values } from '../../settings/tests/help.ts';
import { ringWhenDone } from '../../rings/when-done.ts';
import { t } from '../../words/words.ts';
import { ChatMenu } from '../../list/chat-menu.tsx';
import { ChatHead } from '../chat-head.tsx';
import { openLink } from '../open-file.ts';
import { addressOf, go, takeLinks } from '../place.ts';

const chat = { id: 'c', projectId: 'p', parentChatId: null, title: 'Ring', adapter: 'claude', folder: '/shop', branch: null, state: 'resting', doing: null, since: 1, background: [], warmUntil: null, context: null, queueHeld: false, unread: false, pinned: false, sleepsUntil: null, archivedAt: null, createdAt: 1, changedAt: 1, options: { model: null, effort: null, permission: 'ask', fast: false }, queue: [], draft: null, cursor: { epoch: 0, seq: 0 } };
const file = { view: 'files', chatId: 'c', path: 'src/a.ts:12' } as const;

function Page({ path = file.path }: { path?: string }) {
  useAnswer(SettingsSchema, '/api/settings');
  return <a href={addressOf({ ...file, path })}>a.ts</a>;
}
async function open(openIn: string, core: Record<string, unknown> = {}, projectId = 'p', { path, ...chosen }: { path?: string; htmlIn?: 'computer' } = {}) {
  const sent = coreOf({ '/api/settings': settings({ values: { ...values, openIn, ...chosen } }), ...core });
  go({ view: 'chat', chatId: 'c' });
  render(<Page path={path} />);
  act(() => void FakeSocket.last.opens().says({ type: 'lists', whole: true, projects: [{ id: projectId, name: 'shop', path: '/shop', missing: false }], chats: [{ ...chat, projectId }], goals: [], gone: [] } as never));
  await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
  await act(async () => {});
  return sent;
}
let endLinks = () => {};
beforeEach(() => {
  openLive({ open: openFake });
  endLinks = takeLinks((to) => (to.view === 'files' ? void openLink({ ...to, view: 'files' }) : go(to)));
});
afterEach(() => {
  endLinks();
  closeLive();
  vi.unstubAllGlobals();
});
const press = () => userEvent.click(screen.getByRole('link'));

test('a file link opens the program that was chosen, at its line; without one it opens our page', async () => {
  const sent = await open('zed', { [`POST ${where}`]: {} });
  await press();
  await waitFor(() => expect(sent).toEqual([{ method: 'POST', where, body: { path: 'src/a.ts', line: 12 } }]));
  expect(location.pathname).toBe('/chat/c');
});

test('without a choice, and where the program cannot be opened, our own page shows the file', async () => {
  const sent = await open('');
  await press();
  expect([sent.length, location.pathname]).toEqual([0, '/chat/c/files']);
});

test('of a project on another computer nothing is opened there: the file is shown here, and no menu offers its folder', async () => {
  const far = farId('abcdefghijkl', 'p');
  const sent = await open('zed', {}, far);
  await press();
  expect([sent.length, location.pathname]).toEqual([0, '/chat/c/files']);
  const names = (projectId: string) => renderHook(() => useFileActs({ projectId, chatId: 'c' }, { top: '/shop', within: '' })).result.current({ path: 'src/a.ts', how: 'edit' }).map(({ label }) => label);
  expect([names('p').includes(t('file.showThere')), names(far).includes(t('file.showThere'))]).toEqual([true, false]);
});

const programs = { programs: [{ id: 'vscode', label: 'VS Code' }, { id: 'zed', label: 'Zed' }] };
const where = '/api/projects/p/files/open-in?chat=c';

test("the menu of a chat opens its folder in a program one picks", async () => {
  const sent = await open('', { '/api/programs': programs, [`POST ${where}`]: {} });
  render(<ChatMenu chatId="c" button={<button type="button">Menu</button>} />);
  await userEvent.click(screen.getByRole('button', { name: 'Menu' }));
  await userEvent.click(screen.getByRole('menuitem', { name: /^More/ }));
  await userEvent.click(await screen.findByRole('menuitem', { name: /^Open in…/ }));
  await userEvent.click(screen.getByRole('menuitem', { name: 'VS Code' }));
  await waitFor(() => expect(sent).toEqual([{ method: 'POST', where, body: { path: '', program: 'vscode' } }]));
});

test('a changed file opens in the program one picks; one that is gone or lies on another computer in none', async () => {
  const sent = await open('', { '/api/programs': programs, [`POST ${where}`]: {} });
  const acts = (projectId: string) => renderHook(() => useFileActs({ projectId, chatId: 'c' }, { top: '/shop', within: '' })).result;
  const pick = (of: ReturnType<typeof acts>, how = 'edit') => of.current({ path: 'src/a.ts', how }).find(({ label }) => label === t('file.openIn'));
  const [here, far] = [acts('p'), acts(farId('abcdefghijkl', 'p'))];
  const inside = () => (pick(here)?.items ?? []).filter((item) => item !== 'line');
  await waitFor(() => expect(inside().map(({ label }) => label)).toEqual(['VS Code', 'Zed']));
  expect([pick(here, 'delete'), pick(far)]).toEqual([undefined, undefined]);
  await act(async () => void (await inside()[1]!.onPress!()));
  expect(sent).toEqual([{ method: 'POST', where, body: { path: 'src/a.ts', program: 'zed' } }]);
});

test('a program that is gone: the file is shown, and it is said why', async () => {
  await open('zed', { 'POST /api/projects/p/files/open-in?chat=c': Response.json({ error: { code: 'no-program', text: 'Zed is not on this computer any more.' } }, { status: 409 }) });
  await press();
  await waitFor(() => expect(location.pathname).toBe('/chat/c/files'));
  expect(lastNote()!.text).toBe('Opened in the app: Zed is not on this computer any more.');
});

test('the bell stands in the head only while a ring is on, and ends it; without any device that rings setting one says so', async () => {
  let now = { whenDone: ['c'], alwaysDone: [] as string[], anywhere: false };
  const sent = await open('', { '/api/push': () => now, 'POST /api/push/when-done': ({ chatId, on }: { chatId: string; on: boolean }) => ((now = { ...now, whenDone: on ? [chatId] : [] }), {}) });
  render(<ChatHead chat={chat as never} />);
  await userEvent.click(await screen.findByRole('button', { name: /^You are notified when this chat is done/ }));
  expect(sent.at(-1)!.body).toEqual({ chatId: 'c', on: false, always: false });
  await waitFor(() => expect(screen.queryByRole('button', { name: /^You are notified when/ })).toBeNull());
  await act(() => ringWhenDone('c', 'once', () => {}));
  expect(sent.at(-1)!.body).toEqual({ chatId: 'c', on: true, always: false });
  expect(lastNote()!.text).toMatch(/no device has notifications on/);
});

const at = () => location.pathname + location.search;

test('an HTML file opens in our browser, whatever program was chosen for files; one of its lines is text', async () => {
  const sent = await open('zed', { [`POST ${where}`]: {} }, 'p', { path: 'out/a b.html' });
  await press();
  expect([sent.length, at()]).toEqual([0, '/chat/c/browser?path=out%2Fa%20b.html']);
  const steps = history.length;
  await act(() => openLink({ ...file, path: 'b.html' }));
  expect([history.length, at()], 'the way back leads to the chat').toEqual([steps, '/chat/c/browser?path=b.html']);
  await act(() => openLink({ ...file, path: 'out/a.html:3' }));
  expect(sent.at(-1)!.body).toEqual({ path: 'out/a.html', line: 3 });
});

test('with the browser of the computer chosen an HTML file opens there, and in ours when that fails', async () => {
  let answer: () => unknown = () => ({});
  const sent = await open('', { [`POST ${where}`]: () => answer() }, 'p', { path: 'a.html', htmlIn: 'computer' });
  await press();
  await waitFor(() => expect(sent).toEqual([{ method: 'POST', where, body: { path: 'a.html', program: 'system' } }]));
  expect(at()).toBe('/chat/c');
  answer = () => Response.json({ error: { code: 'no-program', text: '"open" is not on this computer.' } }, { status: 409 });
  await press();
  await waitFor(() => expect(at()).toBe('/chat/c/browser?path=a.html'));
});

test('an HTML file of another computer is shown as a file: our browser does not reach it', async () => {
  await open('', {}, farId('abcdefghijkl', 'p'), { path: 'a.html' });
  await press();
  expect(at()).toBe('/chat/c/files?path=a.html');
});
