import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { Issues } from '../issues.tsx';

const line = (number: number, title: string, open = true) => ({ number, title, address: `https://github.com/a/b/issues/${number}`, open, labels: ['bug'], at: 1 });
/** The list over a box, and what came into it. */
function open(answerTo: (asked: string | null) => unknown) {
  const asked: (string | null)[] = [];
  vi.stubGlobal('fetch', async (where: string) => {
    const way = new URL(where, 'http://x');
    const what = way.pathname.endsWith('/issues') ? null : way.searchParams.get('asked');
    asked.push(what);
    return Response.json(answerTo(what));
  });
  const [taken, sent, closed] = [vi.fn(), vi.fn(), vi.fn()];
  render(<form onSubmit={(event) => { event.preventDefault(); sent(); }}><Issues projectId="p" onTake={taken} onClose={closed} /><textarea aria-label="box" /><button type="submit">Send</button></form>);
  return { asked, taken, sent, closed };
}

test('the issues of the person come at once, others are found, and the one that is chosen comes into the box unsent', async () => {
  const { asked, taken, sent, closed } = open((what) => (what === null ? { state: 'list', issues: [line(7, 'The door squeaks')] }
    : what === '9' ? { state: 'issue', issue: line(9, 'The roof leaks', false), text: 'Issue #9 …' } : { state: 'list', issues: [line(9, 'The roof leaks', false)] }));
  expect(await screen.findByRole('button', { name: 'The door squeaks' })).toBeTruthy();
  await userEvent.type(screen.getByRole('textbox', { name: /find an issue/i }), 'roof');
  const row = await screen.findByRole('button', { name: 'The roof leaks' });
  expect(row.closest('li')!.textContent).toMatch(/#9.*closed/);
  expect(asked).toEqual([null, 'roof']);
  await userEvent.keyboard('{Enter}');
  await waitFor(() => expect(taken).toHaveBeenCalledWith('Issue #9 …'));
  expect([sent.mock.calls.length, closed.mock.calls.length]).toEqual([0, 1]);
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'box' }));
});

test.each([
  [{ state: 'no-gh' }, /install gh/], [{ state: 'signed-out' }, /gh auth login/], [{ state: 'elsewhere' }, /no server at GitHub/],
  [{ state: 'failed', said: 'HTTP 502' }, /HTTP 502/], [{ state: 'list', issues: [] }, /No open issue/],
])('where there is nothing to choose it says why: %o', async (answer, words) => {
  open(() => answer);
  expect((await screen.findByText(words)).getAttribute('role')).toBe('status');
});
