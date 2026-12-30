// A project on a computer that is reached over ssh alone: what does not work there yet is not offered, and is said where one looks for it.
import { act as inReact, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Ask } from '../../../protocol/events.ts';
import type { Machine } from '../../../protocol/machines.ts';
import { Changes } from '../../changes/page.tsx';
import { forgetDrafts } from '../../chat/draft.ts';
import { ModelSheet } from '../../chat/model-sheet.tsx';
import { WhatIsAsked } from '../../chat/permission.tsx';
import { go } from '../../frame/place.ts';
import { TabRow } from '../../frame/tab-row.tsx';
import { world } from '../../goals/tests/world.tsx';
import { chatLine, FakeSocket } from '../../live/tests/help.ts';
import { agent, coreOf, keepsSettings } from '../../settings/tests/help.ts';
import { NewChat } from '../new-chat.tsx';

// The message box is another page's matter: here it says what it is given.
vi.mock('../../frame/pieces.tsx', () => ({ Piece: ({ is, ownFolder, canSplit, place, aside }: Record<string, unknown>) => (is === 'NewBox' ? <><output>{JSON.stringify({ ownFolder, canSplit })}</output>{place as ReactNode}{aside as ReactNode}</> : null) }));

const page = world();
const [projectId, chatId] = ['studiostudio~p', 'studiostudio~c'];
const machine: Machine = { id: 'studiostudio', name: 'studio', host: 'studio', way: 'ssh', state: 'on', seenAt: null, words: '', fingerprint: null, there: null, offers: null, brings: null, noNode: null, putting: null, callback: null, distro: null };
const machines = { '/api/machines': { machines: [machine], hosts: [], version: '2' } };
const project = { id: projectId, name: 'Shop', path: '/home/an/shop', missing: false };
const file = { path: 'src/login.ts', from: null, how: 'edit', type: 'file', runs: null, added: 1, removed: 0, binary: false, conflict: false, staged: false, onlySpace: false, hit: false, mark: 'm', open: true };
const changes = { state: 'here', head: 'h', branch: 'main', base: { branch: null, from: 'h' }, busy: null, files: [file], total: 1, lines: { added: 1, removed: 0 }, rest: [], top: '/home/an/shop', within: '', defaultBase: null, edited: true };

/** Answers what is asked of the other computer, and says what that was. */
function over(more: Record<string, unknown> = {}) {
  coreOf({ ...keepsSettings(), '/api/projects': { projects: [], clones: [] }, '/api/agents': { agents: [], first: null, presets: [] }, '/api/simulator/there': { there: true }, ...machines, ...more });
  const others = fetch;
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => {
    asked.push(where.replace(/\?.*/, ''));
    return where.includes('/git/changes') ? Response.json(changes) : where.includes('/git/diff') ? Response.json({ files: [], end: null }) : others(where, how);
  });
  return asked;
}
const shows = () => inReact(() => void FakeSocket.last.opens().says({ type: 'lists', whole: true, projects: [project], chats: [chatLine(chatId, { projectId, folder: project.path })], goals: [], gone: [] }));
beforeEach(() => {
  localStorage.clear();
  forgetDrafts();
});

test('a new chat works in the folder itself, and the page says what does not work there yet', async () => {
  const asked = over({ '/api/projects/studiostudio~p': { folder: project.path, missing: false, repository: true, branch: 'main', changed: 0, busy: null, copies: [] } });
  render(<NewChat projectId={projectId} />);
  shows();
  expect(await screen.findByText('Agents run here and work on studio over ssh. Goals, worktrees and schedules do not work there yet.')).toBeTruthy();
  expect(await screen.findByText('main')).toBeTruthy();
  expect(screen.getByText('{"ownFolder":false,"canSplit":false}')).toBeTruthy();
  expect(screen.queryAllByRole('button', { name: /^Where|^Level/ })).toEqual([]);
  expect(asked.filter((where) => where.includes('/git/'))).toEqual([]);
});

test('its changes are read, and nothing is offered that cannot be done with them from here', async () => {
  const asked = over();
  render(<Changes chatId={chatId} />);
  shows();
  expect(await screen.findByText(/^Commits, branches and pull requests cannot be made from here yet\. Use a terminal on studio\.$/)).toBeTruthy();
  expect(await screen.findByText('1 file')).toBeTruthy();
  expect([screen.queryByRole('button', { name: 'Commit…' }), screen.queryByRole('radiogroup')]).toEqual([null, null]);
  await userEvent.click(screen.getByRole('button', { name: /which changes/i }));
  expect([...document.querySelectorAll('[role^=menuitem]')].map((item) => item.textContent)).toEqual([expect.stringMatching(/^Find/), 'Fold all files', 'Two columns where there is room', expect.any(String)]);
  expect(new Set(asked.flatMap((where) => where.split('/git/')[1] ?? []))).toEqual(new Set(['changes']));
});

test('the panel offers no browser and no simulator: both would show this computer', async () => {
  over();
  inReact(() => go({ view: 'changes', chatId }));
  render(<TabRow place={{ view: 'changes', chatId }} chatId={chatId} tab="changes" />);
  shows();
  await userEvent.click(await screen.findByRole('button', { name: 'Open more' }));
  expect((await screen.findAllByRole('menuitem')).map((item) => item.querySelector('bdi')!.textContent)).toEqual(['New terminal', 'Stats', 'Reopen closed tab']);
});

test('a question says on which computer it would be done', async () => {
  over();
  const ask = (act: Extract<Ask, { kind: 'permission' }>['act']) => ({ kind: 'permission' as const, act, fields: [], choices: [{ id: 'y', allows: true, lasts: 'once' as const }] });
  const { container, rerender } = render(<WhatIsAsked agent="Codex" chatId={chatId} ask={ask({ kind: 'run', command: 'npm test', folder: '/home/an/shop' })} />);
  await waitFor(() => expect(container.querySelector('.folder')?.textContent).toContain('/home/an/shop on studio'));
  rerender(<WhatIsAsked agent="Codex" chatId={chatId} ask={ask({ kind: 'change', files: [{ path: '/home/an/shop/a.ts', how: 'edit' }] })} />);
  expect([container.querySelector('figcaption')?.textContent, container.querySelector('.folder')]).toEqual(['/home/an/shop/a.ts edit, on studio', null]);
  // The web is asked from here.
  rerender(<WhatIsAsked agent="Codex" chatId={chatId} ask={ask({ kind: 'fetch', address: 'https://example.com' })} />);
  expect(container.querySelector('.folder')).toBeNull();
});

test('an agent that cannot do without its own tools is not to be chosen, and says why', async () => {
  over();
  const [claude, aider] = [agent('claude', 'Claude'), agent('aider', 'Aider', { barred: true })];
  render(<ModelSheet agents={[claude, aider]} agent={claude} options={claude.start} beside={projectId} onPick={() => {}} onChange={() => {}} onClose={() => {}} />);
  await userEvent.click(screen.getByRole('tab', { name: /Aider/ }));
  expect(screen.getByText('Aider does not work over ssh yet: it is not certain that it leaves the files of this computer alone')).toBeTruthy();
});
