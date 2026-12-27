import { render, screen } from '@testing-library/react';
import { beforeEach, expect, test } from 'vitest';
import { world } from '../../goals/tests/world.tsx';
import { coreOf } from '../../settings/tests/help.ts';
import { Bench } from '../homes/workbench/workbench.tsx';

const page = world();
beforeEach(() => page.shows([]));
const here = (count: number) => ({
  state: 'here', head: 'a', branch: 'main', busy: null, base: 'commit', total: count, lines: null, rest: [], top: '/p', within: '', remote: null,
  files: Array.from({ length: count }, (_, n) => ({ path: `src/file-${n}.ts`, how: 'edit', added: 1, removed: 0 })),
});

test('the bench shows eight files that are not committed and says how many more there are', async () => {
  coreOf({ '/api/projects/p/git/changes': here(12) });
  render(<Bench projectId="p" />);
  expect(await screen.findByText('12 files changed')).toBeTruthy();
  expect(screen.getAllByText(/^file-\d+\.ts$/)).toHaveLength(8);
  expect(screen.getByText('4 more')).toBeTruthy();
});

test('it says so where there is nothing to commit, no Git, and where Git gave no answer', async () => {
  for (const [answer, says] of [
    [here(0), 'Everything is committed'],
    [{ state: 'no-repository' }, 'This folder has no Git yet'],
    [Response.json({ error: { code: 'failed', text: 'Git took too long' } }, { status: 500 }), 'Git took too long'],
  ] as const) {
    coreOf({ [`/api/projects/${says.length}/git/changes`]: answer });
    const { unmount } = render(<Bench projectId={String(says.length)} />);
    expect(await screen.findByText(says)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Terminal' })).toBeTruthy();
    unmount();
  }
});
