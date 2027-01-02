import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test } from 'vitest';
import type { Overlap } from '../../../protocol/git.ts';
import { world } from '../../goals/tests/world.tsx';
import { OverlapCard } from '../overlap-card.tsx';
import type { One } from '../tree-acts.tsx';

const page = world();
const tree = (name: string, chat?: string): One => ({ folder: `/trees/${name}`, head: 'h', branch: name, locked: false, main: false, missing: false, changed: 1, remote: null, behindBase: 0, at: 1, chats: chat ? [{ id: chat, title: `Chat ${chat}`, isAway: false, isEndedHelper: false }] : [], goals: [] });
const trees = [tree('one', 'a'), tree('two', 'b'), tree('three')];
const overlap = (more: Partial<Overlap> = {}): Overlap => ({ into: 'main', trees: trees.map(({ folder, branch }) => ({ folder, branch, files: 2 })), files: [], more: 0, ...more });
const wayOf = (what: string) => `/api/projects/p/git/${what}`;
const draw = (said: Overlap) => {
  page.core([], { '/api/projects/p/git/worktrees/overlap': said });
  return render(<OverlapCard of={{ projectId: 'p', chatId: 'c' }} wayOf={wayOf} trees={trees} />);
};

test('each file that several change stands with who does, a conflict first and in words, and leads to their changes', async () => {
  draw(overlap({ files: [{ path: 'src/auth.ts', in: [0, 1], clash: true, base: [0] }, { path: 'list.css', in: [1, 2], clash: false, base: [] }], more: 3 }));
  const card = await screen.findByRole('region', { name: 'Files in several worktrees' });
  const [first, second, more] = within(card).getAllByRole('listitem');
  expect(first!.textContent).toContain('change the same lines, also with main');
  expect(second!.textContent).toContain('different lines, they fit together');
  expect(within(second!).getByText('three')).toBeTruthy();
  expect(more!.textContent).toBe('3 more');
  expect(within(card).getByText('1 conflict')).toBeTruthy();
  await userEvent.click(within(first!).getByRole('button', { name: 'Chat b' }));
  expect(location.pathname + decodeURIComponent(location.search)).toBe('/chat/b/changes?path=src/auth.ts');
});

test('with nothing in common it says so, and with one alone it says nothing', async () => {
  const { unmount } = draw(overlap());
  expect(await screen.findByText('3 worktrees with changes, none in the way of another')).toBeTruthy();
  unmount();
  draw(overlap({ trees: overlap().trees.slice(0, 1) }));
  await new Promise((resolve) => setTimeout(resolve));
  expect(screen.queryByRole('region')).toBeNull();
});
