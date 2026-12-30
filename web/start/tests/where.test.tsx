import { act as inReact, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { lazy, Suspense, type ComponentProps, type ReactNode } from 'react';
import { beforeEach, expect, test, vi } from 'vitest';
import { world } from '../../goals/tests/world.tsx';
import { draftOf, forgetDrafts, writeDraft } from '../../chat/draft.ts';
import { coreOf, keepsSettings, settings, values } from '../../settings/tests/help.ts';
import { NewChat } from '../new-chat.tsx';

const BeginIn = lazy(async () => ({ default: (await import('../where-to-begin.tsx')).BeginIn }));
// The message box is another page's matter: here it says what it is given.
vi.mock('../../frame/pieces.tsx', () => ({ Piece: ({ is, ownFolder, from, folder, place, aside, ...rest }: Record<string, unknown>) => (is === 'BeginIn' ? <Suspense><BeginIn {...(rest as unknown as ComponentProps<typeof BeginIn>)} /></Suspense> : is === 'NewBox' ? <><output>{JSON.stringify({ ownFolder, from, folder })}</output>{place as ReactNode}{aside as ReactNode}</> : null) }));

const page = world();
beforeEach(() => {
  localStorage.clear();
  forgetDrafts();
});
const branch = (name: string, folder: string | null = null) => ({ ref: `refs/heads/${name}`, name, remote: null, at: 1, folder });

/** What was asked while the page of this project stood there. */
function openOne(repository: boolean) {
  const project = { id: 'p', name: 'P', path: '/p', missing: false, chats: 0, lastAt: 1 };
  coreOf({ '/api/projects': { projects: [project], clones: [] }, '/api/projects/p': { folder: '/p', missing: false, repository, branch: repository ? 'main' : null, changed: 0, busy: null, copies: [] }, '/api/agents': { agents: [], first: null } });
  const others = fetch;
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => {
    asked.push(where);
    return where.includes('/git/branches') ? Response.json({ branches: [] }) : others(where, how);
  });
  render(<NewChat projectId="p" />);
  page.shows([]);
  return asked;
}

test('a project without Git is not asked for its branches, one with it is', async () => {
  const asked = openOne(false);
  await waitFor(() => expect(asked).toContain('/api/projects/p'));
  await screen.findByRole('status');
  // It would have been asked by the time the box knows that there is no other place to work in.
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Where' })).toBeNull());
  expect(asked.filter((where) => where.includes('git/branches'))).toEqual([]);
  cleanup();
  const other = openOne(true);
  await waitFor(() => expect(other.some((where) => where.includes('git/branches'))).toBe(true));
});

test('the title is the project the words go to, and under the box stands how much of it is not committed', async () => {
  coreOf({ '/api/projects': { projects: [{ id: 'p', name: 'P', path: '/p', missing: false, chats: 0, lastAt: 1 }], clones: [] }, '/api/projects/p': { folder: '/p', missing: false, repository: true, branch: 'main', changed: 3, busy: null, copies: [] }, '/api/agents': { agents: [] }, '/api/settings': settings({ values: { ...settings().values, startScene: 'forge' } }) });
  render(<NewChat projectId="p" />);
  expect(await screen.findByRole('heading', { name: 'P' })).toBeTruthy();
  expect(await screen.findByRole('button', { name: '3 files changed' })).toBeTruthy();
});

test('a level is chosen for the chat that begins, and only one press more makes it that of the project', async () => {
  const project = { id: 'p', name: 'P', path: '/p', missing: false, chats: 0, lastAt: 1 };
  const levels = keepsSettings(settings({ costs: { balanced: 0.0004, thorough: 0.012 } }));
  const sent = coreOf({
    '/api/projects': { projects: [project], clones: [] }, '/api/projects/p': { folder: '/p', missing: false, repository: false, branch: null, changed: 0, busy: null, copies: [] }, '/api/agents': { agents: [], first: null, presets: [] },
    ...levels, '/api/settings?project=p': levels['/api/settings'],
  });
  render(<NewChat projectId="p" />);
  page.shows([]);
  const open = async (now: string) => userEvent.click(await screen.findByRole('button', { name: `Level: ${now}` }));
  const choose = async (name: RegExp) => userEvent.click(screen.getByRole('menuitemradio', { name }));
  await open('Frugal');
  expect(screen.queryByText('Changed for this chat')).toBeNull();
  expect(screen.getByRole('menuitemradio', { name: /^Thorough/ }).textContent, 'what it costs, before it is chosen').toMatch(/1\.2/);
  expect(screen.getByRole('menuitemradio', { name: /^Balanced/ }).textContent, 'little is not nothing').toMatch(/Under 0\.1% of the week’s plan/);
  // One that adds nothing is its drawing alone; its name is there for the pointer and for who listens.
  const drawn = (now: string) => { const { dataset, title } = screen.getByRole('button', { name: `Level: ${now}` }); return [dataset.quiet, title]; };
  expect(drawn('Frugal')).toEqual([undefined, '']);
  await choose(/^Nothing added/);
  expect(drawn('Nothing added')).toEqual(['true', 'Level: Nothing added']);
  await open('Nothing added');
  await choose(/^Thorough/);
  expect([draftOf('new:p').level, sent]).toEqual(['thorough', []]);
  await open('Thorough');
  await userEvent.click(screen.getByRole('button', { name: 'Use for the project' }));
  await waitFor(() => expect(sent.map(({ where, body }) => [where, body])).toEqual([['/api/settings', { project: 'p', set: { level: 'thorough' } }]]));
  await waitFor(() => expect(draftOf('new:p').level).toBeUndefined());
  expect(screen.getByRole('button', { name: 'Level: Thorough' })).toBeTruthy();
});

test('a workflow of one\'s own stands behind the levels, goes along with the chat, and becomes the project\'s with one press more', async () => {
  const project = { id: 'p', name: 'P', path: '/p', missing: false, chats: 0, lastAt: 1 };
  const flow = { id: 'w', name: 'By risk', uses: [], steps: [{ kind: 'run' as const, id: 'a', command: null, fails: 'back' as const, times: 3 }, { kind: 'land' as const, id: 'b', how: null }] };
  const levels = keepsSettings(settings({ values: { ...values, workflows: [flow] } }));
  const sent = coreOf({
    '/api/projects': { projects: [project], clones: [] }, '/api/projects/p': { folder: '/p', missing: false, repository: false, branch: null, changed: 0, busy: null, copies: [] }, '/api/agents': { agents: [], first: null, presets: [] },
    ...levels, '/api/settings?project=p': levels['/api/settings'],
  });
  render(<NewChat projectId="p" />);
  page.shows([]);
  await userEvent.click(await screen.findByRole('button', { name: 'Level: Frugal' }));
  const one = screen.getByRole('menuitemradio', { name: /^By risk/ });
  expect(one.textContent).toContain('Run a command, Land');
  await userEvent.click(one);
  expect([draftOf('new:p').workflow, draftOf('new:p').level]).toEqual(['w', undefined]);
  await userEvent.click(await screen.findByRole('button', { name: 'Level: By risk' }));
  await userEvent.click(screen.getByRole('button', { name: 'Use for the project' }));
  await waitFor(() => expect(sent.at(-1)?.body).toEqual({ project: 'p', set: { workflow: flow } }));
  await waitFor(() => expect(draftOf('new:p').workflow).toBeUndefined());
  expect(screen.getByRole('button', { name: 'Level: By risk' })).toBeTruthy();
  // Deleted meanwhile on another device: the chat would be refused, so the box does not claim a level.
  inReact(() => writeDraft('new:p', (one) => ({ ...one, workflow: 'gone' })));
  // The menu is still open.
  expect(await screen.findByRole('button', { name: 'Level: Workflow' })).toBeTruthy();
  expect(screen.queryByRole('menuitemradio', { checked: true })).toBeNull();
  await userEvent.click(screen.getByRole('menuitemradio', { name: /^Frugal/ }));
  expect([draftOf('new:p').workflow, draftOf('new:p').level]).toEqual([undefined, 'saver']);
});

test('of further folders and another folder only one finder is open', async () => {
  openOne(true);
  const choose = async (name: string) => {
    await userEvent.click(await screen.findByRole('button', { name: 'P' }));
    await userEvent.click(await screen.findByRole('menuitem', { name }));
  };
  const finders = () => document.querySelectorAll('.folder-picker').length;
  await choose('Further folders…');
  await waitFor(() => expect(finders()).toBe(1));
  await choose('Another folder…');
  expect(finders()).toBe(1);
  await choose('Further folders…');
  expect(finders()).toBe(1);
});

test('a new chat takes a folder of its own from a branch or a pull request by its number, or one that is there', async () => {
  const project = { id: 'p', name: 'P', path: '/p', missing: false, chats: 0, lastAt: 1 };
  coreOf({ '/api/projects': { projects: [project], clones: [] }, '/api/projects/p': { folder: '/p', missing: false, repository: true, branch: 'main', changed: 0, busy: null, copies: [] }, '/api/agents': { agents: [], first: null } });
  const others = fetch;
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => {
    if (where.includes('/git/branches')) return Response.json({ branches: [branch('main', '/p'), branch('work', '/trees/p-work'), branch('old')] });
    if (where.includes('/git/pulls')) return Response.json({ state: 'list', pulls: [{ number: 12, title: 'Two', at: 1 }] });
    return others(where, how);
  });
  render(<NewChat projectId="p" />);
  page.shows([]);
  const given = () => JSON.parse(screen.getByRole('status').textContent!);
  await waitFor(() => expect(given()).toEqual({ ownFolder: false }));

  const choose = async (name: RegExp) => {
    await userEvent.click(await screen.findByRole('button', { name: 'Where' }));
    await userEvent.click(await screen.findByRole('menuitemradio', { name }));
  };
  await choose(/^A folder that is there/);
  expect(given()).toEqual({ ownFolder: true, folder: '/trees/p-work' });
  await choose(/^A folder of its own/);
  expect(given()).toEqual({ ownFolder: true });
  await userEvent.click(screen.getByRole('button', { name: /main/ }));
  await userEvent.type(screen.getByPlaceholderText(/PR by its number/), '#12');
  await userEvent.click(await screen.findByRole('menuitemradio', { name: /#12 Two/ }));
  expect(given()).toEqual({ ownFolder: true, from: 'refs/pull/12/head' });
});
