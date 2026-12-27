import { act as inReact, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { keptNow } from '../../frame/kept.ts';
import { go, placeNow } from '../../frame/place.ts';
import { forgetAnswers } from '../../live/answers.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake } from '../../live/tests/help.ts';
import { agent, agentsOf, coreOf, keepsSettings } from '../../settings/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { Finder } from '../finder.tsx';
import { lastNote } from '../way-back.ts';

beforeAll(() => import('../to-find.ts'), 60_000);
beforeEach(async () => {
  await setLanguage('en');
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  FakeSocket.all = [];
  openLive({ open: openFake });
});
afterEach(() => {
  forgetAnswers();
  closeLive();
  vi.unstubAllGlobals();
});

const commit = { id: 'abcdef0123456789', parents: [], author: 'Robin', at: 1, subject: 'cart: round the total', refs: [] };
async function seek(words: string, more: Record<string, unknown> = {}) {
  const sent = coreOf({
    '/api/agents': agentsOf(agent('claude', 'Claude')), ...keepsSettings(),
    [`/api/projects/p/files/names?find=${words}&chat=c`]: { hits: [{ path: 'src/cart', kind: 'folder', marks: [] }, { path: 'src/cart.ts', kind: 'file', marks: [[4, 8]] }], complete: true },
    [`/api/projects/p/git/commits?words=${words}&chat=c`]: { commits: [commit] },
    [`/api/projects/p/git/branches?search=${words}&chat=c`]: { branches: [{ ref: 'refs/heads/cart', name: 'cart', remote: null, commit: 'x', at: 1, subject: 'round', folder: null }] },
    ...more,
  });
  go({ view: 'chat', chatId: 'c' });
  render(<Finder />);
  inReact(() => void FakeSocket.last.opens());
  FakeSocket.last.greets([chatLine('c', { title: 'Cart total' }), chatLine('d', { title: 'Another cart' })]);
  fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
  await userEvent.type(await screen.findByRole('combobox'), words);
  return sent;
}
const groups = () => screen.queryAllByRole('group').map((group) => group.getAttribute('aria-label'));

test('files, commits and branches of the open project stand under the chats, and the marked line stays where it was', async () => {
  await seek('cart');
  await waitFor(() => expect(groups()).toEqual(['Chats', 'Files', 'Commits', 'Branches']));
  expect(screen.getAllByRole('option')[0]!.getAttribute('aria-selected')).toBe('true');
  expect(screen.getByRole('group', { name: 'Files' }).textContent).toBe('Filescart.tssrc');
  await userEvent.click(within(screen.getByRole('group', { name: 'Files' })).getByRole('option'));
  expect(placeNow()).toEqual({ view: 'files', chatId: 'c', path: 'src/cart.ts' });
});

test('what the project cannot tell is left out', async () => {
  await seek('cart', { '/api/projects/p/git/commits?words=cart&chat=c': undefined, '/api/projects/p/git/branches?search=cart&chat=c': undefined });
  await waitFor(() => expect(groups()).toEqual(['Chats', 'Files']));
});

test('a pull is done from there and told', async () => {
  const sent = await seek('pull', { 'POST /api/projects/p/git/pull?chat=c': { state: 'done' } });
  await userEvent.click((await screen.findAllByRole('option', { name: /^Pull/ }))[0]!);
  await waitFor(() => expect(lastNote()?.text).toBe('Pulled'));
  expect(sent.map(({ where }) => where)).toEqual(['/api/projects/p/git/pull?chat=c']);
});

test('what Git holds of the project is found by the usual name for it, and opens on its page', async () => {
  await seek('source control');
  for (const name of [/^Changes/, /^History of the branch/, /^All branches/, /^Worktrees of the project/, /^Pull requests/]) expect(await screen.findByRole('option', { name })).toBeTruthy();
  await userEvent.click(screen.getByRole('option', { name: /^Worktrees/ }));
  expect(placeNow()).toEqual({ view: 'changes', chatId: 'c' });
  expect(keptNow('changes view c', null)).toEqual({ is: 'trees' });
});
