import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import { keep } from '../../frame/kept.ts';
import { usePlace } from '../../frame/place.ts';
import { world } from '../../goals/tests/world.tsx';
import { lastNote } from '../../list/way-back.ts';
import { Changes } from '../page.tsx';
import { setMessage, setRemarks } from '../remarks.ts';

const page = world();
beforeEach(() => {
  localStorage.clear();
  setMessage('/p', '');
  for (const what of ['view', 'scope', 'commit']) keep(`changes ${what} c`, undefined);
});

const file = (path: string, more = {}) => ({ path, from: null, how: 'edit', type: 'file', runs: null, added: 1, removed: 0, binary: false, conflict: false, staged: false, onlySpace: false, hit: false, mark: `m ${path}`, open: true, ...more });
const here = {
  state: 'here', head: 'a'.repeat(40), branch: 'work', base: { branch: null, from: 'h' }, busy: null, files: [file('src/one.ts'), file('src/two.ts')], total: 2, lines: { added: 2, removed: 0 }, rest: [], top: '/p', within: '',
  remote: { state: 'unpublished' }, defaultBase: 'refs/heads/main', behindBase: 0, atWork: null, edited: true, others: 0,
};
const branch = (name: string, more = {}) => ({ ref: `refs/heads/${name}`, name, remote: null, commit: 'c', at: 1, subject: `in ${name}`, folder: null, ...more });
const branches = [branch('work', { folder: '/p', ahead: 2, behind: 1 }), branch('main'), branch('old'), branch('main', { ref: 'refs/remotes/origin/main', remote: 'origin' }), branch('next', { ref: 'refs/remotes/origin/next', remote: 'origin' })];

/** The changes of the chat, with these answers for what is asked below `git/`; what was asked and what was sent. */
function open(answers: Record<string, unknown> = {}) {
  const asked: string[] = [];
  const sent: [string, any][] = [];
  page.core([]);
  const others = fetch;
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => {
    const [, name, query = ''] = /\/git\/([^?]+)\??(.*)/.exec(where) ?? [];
    if (name === undefined) return others(where, how);
    if (how?.method === 'POST') sent.push([name, how.body ? JSON.parse(String(how.body)) : null]);
    else asked.push(`${name} ${decodeURIComponent(query)}`);
    const all: Record<string, unknown> = { changes: here, aside: { aside: [] }, diff: { files: [], end: null }, branches: { branches }, history: { tip: 'c2', commits: [], more: false }, worktrees: { worktrees: [] }, request: { request: null }, 'pull/form': { form: null }, ...answers };
    const answer = all[`${how?.method === 'POST' ? 'POST ' : ''}${name}`] ?? all[name];
    return answer === undefined ? new Response('{"error":{"code":"x","text":"nothing"}}', { status: 404 }) : Response.json(answer);
  });
  const Where = () => <output data-testid="place">{JSON.stringify(usePlace())}</output>;
  render(<><Changes chatId="c" /><Where /></>);
  page.shows([]);
  return { asked, sent };
}
const tab = async (name: string) => userEvent.click(await screen.findByRole('radio', { name }));
const press = async (name: string | RegExp, role = 'button') => userEvent.click(await screen.findByRole(role, { name }));

test('the changes, the commits, the branches, the worktrees and the pull requests stand beside each other, and the branch stays under all of them', async () => {
  open({ history: { tip: 'c2', commits: [{ id: 'c2', parents: [], author: 'Ann', at: 1, subject: 'Mend the door', refs: [] }], more: false } });
  const row = within(await screen.findByRole('radiogroup', { name: 'Source control' }));
  expect(row.getAllByRole('radio').map((one) => one.closest('label')!.textContent)).toEqual(['Changes', 'Commits', 'Branches', 'Worktrees', 'PRs']);
  await tab('Commits');
  await screen.findByRole('button', { name: /Mend the door/ });
  expect(screen.getByRole('button', { name: 'Push' })).toBeTruthy();
  await tab('Branches');
  await press('old');
  // The history of another branch belongs to the branches, and leads back there.
  expect((screen.getByRole('radio', { name: 'Branches' }) as HTMLInputElement).checked).toBe(true);
  await press('Back');
  await screen.findByRole('button', { name: 'old' });
  await tab('Changes');
  await screen.findByRole('button', { name: 'Commit…' });
});

test('the branch is compared with any other one, from the menu of the changes and from the branches', async () => {
  const { asked } = open();
  await press(/which changes/);
  await press('Against another branch…', 'menuitem');
  await screen.findByRole('heading', { name: 'Compare with which branch?' });
  // Not with itself.
  expect(within(screen.getByRole('region', { name: 'On this computer' })).queryByRole('button', { name: 'work' })).toBeNull();
  await press('origin/next');
  await waitFor(() => expect(asked.some((one) => one.startsWith('changes ') && one.includes('base=refs/remotes/origin/next'))).toBe(true));
  await press(/^The branch against origin\/next/);
  expect(screen.getByRole('menuitemradio', { name: 'The branch against origin/next' }).getAttribute('aria-checked')).toBe('true');
  expect(screen.getByRole('menuitemradio', { name: 'The branch against main' }).getAttribute('aria-checked')).toBe('false');
  await userEvent.keyboard('{Escape}');
  await tab('Branches');
  await press('What to do with old');
  await press('Compare with this branch', 'menuitem');
  await screen.findByRole('button', { name: /^The branch against old/ });
});

test('the last commit is taken back whenever one wants, its words wait for the next one, and an earlier commit has no such act', async () => {
  const commit = (id: string, subject: string) => ({ id, parents: [], author: 'Ann', at: 1, subject, refs: [] });
  const { sent } = open({ history: { tip: 'c2', commits: [commit('c2', 'Second'), commit('c1', 'First')], more: false, loose: true }, 'history/c2': { message: 'Second\n\nWhy so', files: [] }, 'history/c1': { message: 'First', files: [] }, 'commit/take-back': {} });
  await tab('Commits');
  await press(/^First/);
  await screen.findByRole('heading', { name: 'First' });
  expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
  await press('Back');
  await press('What to do with “Second”');
  await press('Take back this commit, keep the changes', 'menuitem');
  await waitFor(() => expect(sent).toEqual([['commit/take-back', { commit: 'c2' }]]));
  expect(lastNote()?.text).toBe('Took back “Second”, its changes are still here');
  await press('Commit…');
  expect((screen.getByRole('textbox', { name: 'What this commit does' }) as HTMLTextAreaElement).value).toBe('Second\n\nWhy so');
  expect(screen.getByRole('button', { name: /^All that is not committed/ })).toBeTruthy();
});

test('branches stand by where they are, say how they stand to the server, and a new one is made or the server asked right there', async () => {
  const { asked, sent } = open({ fetch: { state: 'done' }, 'POST branches': {} });
  await tab('Branches');
  const mine = within(await screen.findByRole('region', { name: 'On this computer' }));
  expect(mine.getAllByRole('listitem')).toHaveLength(3);
  expect(mine.getByText(/2 commits to push, 1 commit to pull|2 commits to push/)).toBeTruthy();
  expect(within(screen.getByRole('region', { name: 'On the server' })).getAllByRole('listitem')).toHaveLength(2);
  expect(asked.some((one) => one.startsWith('branches ') && one.includes('counted=1'))).toBe(true);
  await press('Fetch');
  await waitFor(() => expect(sent).toEqual([['fetch', {}]]));
  await press('New branch…');
  await userEvent.type(screen.getByRole('textbox', { name: 'New branch…' }), 'a new one{Enter}');
  await waitFor(() => expect(sent.at(-1)).toEqual(['branches', { name: 'a-new-one' }]));
});

test('a worktree begins at the branch one chooses and may open a chat at once; after a merge it can go, and its branch can stay', async () => {
  const tree = (name: string, more = {}) => ({ folder: `/trees/${name}`, head: 'h', branch: name, locked: false, main: false, missing: false, changed: 0, remote: null, behindBase: 0, landed: false, at: 1, chats: [], goals: [], port: null, ...more });
  const loss = { files: [], commits: [{ title: 'Mine' }], repositories: [], running: [], busy: null, locked: false, token: 't' };
  const { sent } = open({
    worktrees: { worktrees: [tree('p', { folder: '/p', main: true, branch: 'work' }), tree('ahead'), tree('kept', { locked: true })] }, 'worktrees/size': { bytes: 1 }, 'worktrees/make': { folder: '/trees/mine', branch: 'mine' },
    'worktrees/home': { branch: 'ahead', commit: 'c1', into: 'work', commits: 1, conflicts: [], open: [], message: 'ahead' }, 'worktrees/remove': { gone: false, loss },
  });
  await tab('Worktrees');
  await screen.findByText(/locked/);
  await press('What to do with ahead');
  await press('Merge into work…', 'menuitem');
  await userEvent.click(await screen.findByRole('switch', { name: 'Remove the worktree after that' }));
  await userEvent.click(within(screen.getByRole('dialog', { name: /Merge ahead/ })).getByRole('button', { name: 'Merge' }));
  // What would be lost is still asked about.
  await press('Remove it, keep the branch');
  await waitFor(() => expect(sent.map(([what, body]) => [what, body.agreed, body.keepsBranch])).toEqual([['worktrees/home', undefined, undefined], ['worktrees/remove', undefined, undefined], ['worktrees/remove', 't', true]]));

  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
  await press('New worktree…');
  await userEvent.type(screen.getByRole('textbox', { name: 'Branch' }), 'mine');
  await press('What a new branch begins from: work');
  await press('old', 'menuitemradio');
  expect(screen.getByText(/A new one begins at old/)).toBeTruthy();
  await press('Create and chat there');
  await waitFor(() => expect(sent.at(-1)).toEqual(['worktrees/make', { branch: 'mine', from: 'refs/heads/old' }]));
  await waitFor(() => expect(screen.getByTestId('place').textContent).toContain('"view":"new"'));
});

test('a pull request goes into the branch one chooses, also from a branch that is not pushed, and says what will not be in it', async () => {
  const { sent } = open({ 'POST request': { state: 'made', address: '' } });
  await press('Create PR…');
  expect(screen.getByText('The branch is pushed first')).toBeTruthy();
  expect(screen.getByText('2 files are not committed and will not be in it')).toBeTruthy();
  await press('Into main');
  await press('next', 'menuitemradio');
  await userEvent.type(screen.getByRole('textbox', { name: 'Title of the PR' }), 'Mine');
  await press('Create PR into next');
  await waitFor(() => expect(sent).toEqual([['request', { title: 'Mine', text: '', draft: false, into: 'next', branch: 'work', commit: here.head }]]));
});

test('remarks are listed to go to and copied together, and long lines may go on past the edge', async () => {
  const written = vi.fn(async () => {});
  const { asked } = open();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: written }, configurable: true });
  const note = (id: string, path: string, text: string) => ({ id, path, side: 'new', first: 3, last: 3, text }) as const;
  act(() => setRemarks('/p chat', () => [note('1', 'src/one.ts', 'Why?'), note('2', 'src/gone.ts', 'And this?')]));
  await press('2 remarks');
  expect(screen.getByRole('menuitem', { name: /gone\.ts:3/ }).getAttribute('aria-disabled')).toBe('true');
  await press('Copy all remarks', 'menuitem');
  expect(written).toHaveBeenCalledWith('src/one.ts:3\nWhy?\n\nsrc/gone.ts:3\nAnd this?');
  const list = screen.getByRole('region', { name: 'Changes' });
  expect(list.hasAttribute('data-long')).toBe(false);
  await press(/which changes/);
  await press('Wrap long lines', 'menuitemradio');
  expect(list.hasAttribute('data-long')).toBe(true);
  expect(asked.length).toBeGreaterThan(0);
  act(() => setRemarks('/p chat', () => []));
});
