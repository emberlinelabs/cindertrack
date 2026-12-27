import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import { world } from '../../goals/tests/world.tsx';
import { usePlace } from '../../frame/place.ts';
import { lastNote } from '../../list/way-back.ts';
import { TreesPage } from '../trees.tsx';

const page = world();
beforeEach(() => localStorage.clear());
const tree = (name: string, more = {}) => ({ folder: `/trees/${name}`, head: 'h', branch: name, locked: false, main: false, missing: false, changed: 0, remote: null, behindBase: 0, landed: true, at: 1, chats: [], goals: [], port: 20100, ...more });

test('a worktree is made by its branch, brought home as one commit, and those that hold nothing of their own go at once', async () => {
  const sent: [string, any][] = [];
  const all = [
    tree('main', { folder: '/p', main: true, port: null }), tree('done'), tree('empty'), tree('open', { changed: 2 }), tree('ahead', { landed: false }),
    tree('lived', { chats: [{ id: 'c', title: 'In it', isAway: false, isEndedHelper: false }] }),
  ];
  page.core([]);
  const others = fetch;
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => {
    const [, name, query] = /\/git\/([^?]+)\??(.*)/.exec(where) ?? [];
    if (name === undefined) return others(where, how);
    if (how?.method === 'POST') sent.push([`${name} ${new URLSearchParams(query).get('folder') ?? ''}`.trim(), JSON.parse(String(how.body))]);
    if (name === 'worktrees') return Response.json({ worktrees: all });
    if (name === 'worktrees/size') return Response.json({ bytes: 1 });
    if (name === 'worktrees/home') return Response.json({ branch: 'ahead', commit: 'c1', into: 'main', commits: 2, conflicts: [], open: [], message: 'ahead\n\n- one\n- two' });
    if (name === 'worktrees/remove' && query!.includes('done')) return Response.json({ error: { code: 'failed', text: 'done is on a disk that is full' } }, { status: 500 });
    if (name === 'worktrees/remove') return Response.json({ gone: true, branch: null });
    return Response.json({ folder: '/trees/new', branch: 'new' });
  });
  const Where = () => <output>{JSON.stringify(usePlace())}</output>;
  const wayOf = (what: string) => `/api/projects/p/git/${what}`;
  render(<><TreesPage of={{ projectId: 'p', chatId: 'c' }} wayOf={wayOf} onView={() => {}} /><Where /></>);
  page.shows([]);

  await userEvent.click(await screen.findByRole('button', { name: 'New worktree…' }));
  await userEvent.type(screen.getByRole('textbox', { name: 'Branch' }), 'my work{Enter}');
  await waitFor(() => expect(sent).toEqual([['worktrees/make', { branch: 'my-work' }]]));

  const menu = (name: string) => userEvent.click(screen.getByRole('button', { name: `What to do with ${name}` }));
  await menu('ahead');
  await userEvent.click(screen.getByRole('menuitem', { name: 'Merge into main…' }));
  const words = await screen.findByRole('textbox', { name: /one commit says/ });
  await userEvent.clear(words);
  await userEvent.type(words, 'Both');
  await userEvent.click(within(screen.getByRole('dialog', { name: /Merge ahead/ })).getByRole('button', { name: /Squash/ }));
  await waitFor(() => expect(sent.at(-1)).toEqual(['worktrees/home /trees/ahead', { how: 'squash', commit: 'c1', into: 'main', message: 'Both' }]));

  await userEvent.click(screen.getByRole('button', { name: 'Clean up 2 done ones…' }));
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Remove 2 worktrees?' })).getByRole('button', { name: 'Remove them' }));
  await waitFor(() => expect(sent.slice(-2).map(([what]) => what)).toEqual(['worktrees/remove /trees/done', 'worktrees/remove /trees/empty']));
  expect(await screen.findByText(/done is on a disk that is full/), 'what did not go is said, and the others went').toBeTruthy();
  await waitFor(() => expect(lastNote()?.text).toBe('Removed 1 worktree'));

  await menu('open');
  await userEvent.click(screen.getByRole('menuitem', { name: 'New chat here' }));
  expect(screen.getByRole('status').textContent).toContain('"view":"new"');
  await menu('lived');
  expect(screen.queryByRole('menuitem', { name: 'Remove…' })).toBeNull();
});
