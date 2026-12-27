import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import { world } from '../../goals/tests/world.tsx';
import { Changes } from '../page.tsx';
import { setRemarks } from '../remarks.ts';
import { agent, agentsOf } from '../../settings/tests/help.ts';

const page = world();
const here = { state: 'here', head: 'a'.repeat(40), branch: 'work', base: { branch: null, from: 'h' }, busy: null, files: [], total: 0, lines: { added: 0, removed: 0 }, rest: [], top: '/p', within: '', remote: { state: 'published', branch: 'work', ahead: 0, behind: 0, theirs: 'x' }, defaultBase: 'refs/heads/main', behindBase: null, atWork: null };
const request = { state: 'open', number: 7, address: 'https://github.com/o/r/pull/7', title: 'Two in capitals', draft: false, into: 'main', commit: 'a'.repeat(40), review: null, checks: [{ name: 'test', state: 'failing', address: 'https://ci/1' }, { name: 'lint', state: 'passing', address: null }], comments: [], mergeable: true, whenReady: false };
const pull = { ...request, author: 'ada', branch: 'work', at: 1, text: 'Because', from: 'b'.repeat(40), remarks: [{ path: 'a.txt', line: 2, said: [{ author: 'eve', at: 1, text: 'Why?', trusted: true }] }], files: [{ path: 'a.txt', from: null, how: 'edit', added: 1, removed: 1, binary: false }] };

/** The changes of a chat, with these answers for what is asked below `git/`. */
function open(answers: Record<string, unknown>) {
  const sent: [string, any][] = [];
  page.core([]);
  const others = fetch;
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => {
    const name = /\/git\/([^?]+)/.exec(where)?.[1];
    if (where.endsWith('/api/agents')) return Response.json(agentsOf(agent('scripted', 'Scripted', { canName: true })));
    if (name === undefined) return others(where, how);
    if (how?.method === 'POST') sent.push([name, how.body ? JSON.parse(String(how.body)) : null]);
    const found = ({ changes: here, aside: { aside: [] }, 'request/ways': { ways: ['merge'] }, 'pull/watch': { watch: null }, diff: { files: [], end: null }, ...answers } as Record<string, unknown>)[name];
    const answer = typeof found === 'function' ? found(sent) : found;
    return answer === undefined ? new Response('{"error":{"code":"x","text":"nothing"}}', { status: 404 }) : Response.json(answer);
  });
  render(<Changes chatId="c" />);
  page.shows([]);
  return sent;
}
beforeEach(() => localStorage.clear());

test('failing checks are given to the agent with one press, all or one of them, and a request is followed until it is green', async () => {
  const sent = open({ request: { request }, 'pull/give': { state: 'given' }, 'pull/watch': (all: [string, any][]) => ({ watch: all.findLast(([name]) => name === 'pull/watch')?.[1].on ? { number: 7, left: 5 } : null }) });
  await userEvent.click(await screen.findByRole('button', { name: 'Give this to the agent' }));
  await waitFor(() => expect(sent).toEqual([['pull/give', { chat: 'c', number: 7, what: 'checks' }]]));
  const menu = () => userEvent.click(screen.getByRole('button', { name: /#7 Two in capitals/ }));
  await menu();
  await userEvent.click(screen.getByRole('menuitem', { name: /test/ }));
  await userEvent.click(screen.getByRole('menuitem', { name: 'Give this to the agent' }));
  await waitFor(() => expect(sent.at(-1)).toEqual(['pull/give', { chat: 'c', number: 7, what: 'checks', check: 'test' }]));
  await menu();
  await userEvent.click(screen.getByRole('menuitemradio', { name: /Watch until it is green/ }));
  await screen.findByText(/5 rounds left/);
  expect(screen.queryByRole('button', { name: 'Give this to the agent' })).toBeNull();
});

test('the form of a new request holds the template of the project, and what the agent writes takes its place until the person has typed', async () => {
  const sent = open({ request: { request: null }, 'pull/form': { form: '## What' }, 'pull/words': { title: 'Say two', text: '## What\nMore' } });
  await userEvent.click(await screen.findByRole('button', { name: 'Create PR…' }));
  await waitFor(() => expect((screen.getByRole('textbox', { name: /Description/ }) as HTMLTextAreaElement).value).toBe('## What'));
  await userEvent.click(await screen.findByRole('button', { name: /Write it for me/ }));
  const title = () => (screen.getByRole('textbox', { name: 'Title of the PR' }) as HTMLInputElement).value;
  await waitFor(() => expect(title()).toBe('Say two'));
  expect(sent).toEqual([['pull/words', { chat: 'c', into: 'refs/heads/main' }]]);
  expect(screen.getByRole('button', { name: 'Create PR into main' })).toBeTruthy();
});

test('somebody\'s request is read, its open remarks go to the agent, and mine go to GitHub as one review', async () => {
  const sent = open({ request: { request }, pull: { state: 'pull', pull }, 'pull/give': { state: 'given' }, 'pull/review': { state: 'sent' } });
  await userEvent.click(await screen.findByRole('button', { name: /#7 Two in capitals/ }));
  await userEvent.click(screen.getByRole('menuitem', { name: /Read its changes/ }));
  await userEvent.click(await screen.findByRole('button', { name: 'Give 1 remark to the agent' }));
  await waitFor(() => expect(sent.at(-1)).toEqual(['pull/give', { chat: 'c', number: 7, what: 'remarks' }]));
  expect(within(screen.getByRole('region', { name: 'Open remarks' })).getByText('Why?')).toBeTruthy();

  await userEvent.click(screen.getByRole('button', { name: 'Write a review…' }));
  const send = () => screen.getByRole('button', { name: /^Send review/ }) as HTMLButtonElement;
  expect(send().disabled || send().getAttribute('aria-disabled') === 'true').toBe(true);
  setRemarks(`pull p 7 ${pull.commit}`, () => [{ id: 'r', path: 'a.txt', side: 'new', first: 2, last: 2, text: 'Louder' }, { id: 's', path: 'a.txt', side: 'new', first: 1, last: 1, text: ' ' }]);
  await userEvent.click(await screen.findByRole('button', { name: 'Send review with 1 remark' }));
  await waitFor(() => expect(sent.at(-1)).toEqual(['pull/review', { number: 7, from: pull.from, commit: pull.commit, verdict: 'comment', text: '', remarks: [{ path: 'a.txt', side: 'new', first: 2, last: 2, text: 'Louder' }] }]));
  await screen.findByRole('button', { name: 'Write a review…' });
});
