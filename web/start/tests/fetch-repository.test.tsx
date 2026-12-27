import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Clone, Project } from '../../../protocol/services.ts';
import { answersChanged, forgetAnswers } from '../../live/answers.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { setLanguage } from '../../words/words.ts';
import { FolderPicker } from '../folder-picker.tsx';

const shop: Project = { id: 'p1', name: 'shop', path: '/Users/me/shop', missing: false, chats: 0, lastAt: null };
const clone = (more: Partial<Clone> = {}): Clone => ({ id: 'k1', address: 'https://example.org/shop.git', path: '/Users/me/shop', state: 'running', share: null, text: '', projectId: null, ...more });
let known: { projects: Project[]; clones: Clone[] };
let refusal: string | null;
const sent: string[] = [];
beforeEach(async () => {
  [known, refusal] = [{ projects: [], clones: [] }, null];
  sent.length = 0;
  vi.stubGlobal('fetch', async (where: string, init?: RequestInit) => {
    if (where.startsWith('/api/folders')) return Response.json({ path: '/Users/me', home: '/Users/me', parent: '/Users', repository: false, projectId: null, folders: [], more: false });
    if (init?.method === undefined || init.method === 'GET') return Response.json(known);
    sent.push(`${init.method} ${where} ${init.body ?? ''}`.trim());
    if (refusal) return Response.json({ error: { code: 'bad-address', text: refusal } }, { status: 400 });
    if (init.method === 'DELETE') return known.clones = [], Response.json({});
    known.clones = [clone()];
    return Response.json({ clone: known.clones[0] });
  });
  openLive({ open: () => ({ close() {}, send() {}, readyState: 0 }) as unknown as WebSocket, page: async () => ({ items: [], epoch: 0, more: false }) });
  await setLanguage('en');
});
afterEach(() => {
  closeLive();
  forgetAnswers();
  vi.unstubAllGlobals();
});
const press = async (name: string) => userEvent.click(await screen.findByRole('button', { name }));
/** As the core does when one of its clones is further. */
const now = (more: Partial<typeof known>) => act(async () => {
  Object.assign(known, more);
  answersChanged(['projects']);
});

test('a repository is fetched from its address into the folder one stands in, says how far it is, and is chosen once it is whole', async () => {
  const chosen = vi.fn();
  render(<FolderPicker onChosen={chosen} onClose={() => {}} />);
  await press('From an address…');
  await userEvent.type(await screen.findByRole('textbox', { name: 'Address of the repository' }), 'https://example.org/shop.git{Enter}');
  expect(sent).toEqual([`POST /api/projects ${JSON.stringify({ kind: 'clone', address: 'https://example.org/shop.git', parent: '/Users/me' })}`]);
  expect(await screen.findByText('fetching…')).toBeTruthy();
  await now({ clones: [clone({ share: 0.42 })] });
  expect(await screen.findByText('42%')).toBeTruthy();
  expect(chosen).not.toHaveBeenCalled();
  await now({ projects: [shop], clones: [clone({ state: 'done', share: 1, projectId: 'p1' })] });
  await waitFor(() => expect(chosen).toHaveBeenCalledExactlyOnceWith(shop));
});

test('one that runs is stopped, one that failed says why, and a wrong address stands at the field', async () => {
  known.clones = [clone({ share: 0.1 })];
  render(<FolderPicker onChosen={() => {}} onClose={() => {}} />);
  await press('From an address…');
  await press('Stop');
  expect(sent).toEqual(['DELETE /api/clones/k1']);
  await waitFor(() => expect(screen.queryByText('10%')).toBeNull());
  await now({ clones: [clone({ state: 'failed', text: 'Repository not found.' })] });
  expect((await screen.findByRole('alert')).textContent).toContain('Repository not found.');
  refusal = 'This is no address of a repository.';
  await userEvent.type(screen.getByRole('textbox'), 'nonsense');
  await press('Fetch');
  expect(await screen.findByText(refusal)).toBeTruthy();
  expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('nonsense');
});
