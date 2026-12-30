import { act as inReact, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { lastNote, takeBack } from '../../list/way-back.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { FakeSocket, openFake } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { GoneProjects } from '../gone-projects.tsx';
import { ScopeMenu, useScope } from '../pieces.tsx';
import { coreOf } from './help.ts';

const project = (id: string, missing: boolean) => ({ id, name: id, path: `/w/${id}`, missing });
const says = (projects: ReturnType<typeof project>[], gone: string[] = []) => inReact(() => void FakeSocket.last.says({ type: 'lists', whole: false, projects, chats: [], goals: [], gone }));

beforeEach(async () => {
  await setLanguage('en');
  openLive({ open: openFake });
  inReact(() => void FakeSocket.last.opens().says({ type: 'lists', whole: true, projects: [project('here', false), project('drive', true), project('old', true)], chats: [], goals: [], gone: [] }));
});
afterEach(() => {
  cleanup();
  closeLive();
  vi.unstubAllGlobals();
});

test('projects without a folder stand apart, folded; one or all are archived, and that can be taken back', async () => {
  const sent = coreOf({ 'DELETE /api/projects/drive': {}, 'DELETE /api/projects/old': {}, 'POST /api/projects/drive/back': {}, 'POST /api/projects/old/back': {} });
  render(<GoneProjects />);
  expect(screen.queryByText('/w/drive')).toBe(null);
  await userEvent.click(screen.getByRole('button', { name: /Folder no longer here/ }));
  expect([screen.queryByText('/w/drive'), screen.queryByText('/w/here')].map(Boolean)).toEqual([true, false]);
  await userEvent.click(screen.getByRole('button', { name: 'Archive all' }));
  await waitFor(() => expect(lastNote()?.text).toBe('2 projects archived'));
  await takeBack(lastNote()!, String);
  expect(sent.map(({ method, where }) => `${method} ${where}`)).toEqual(['DELETE /api/projects/drive', 'DELETE /api/projects/old', 'POST /api/projects/drive/back', 'POST /api/projects/old/back']);
  says([project('drive', false)], ['old']);
  expect(screen.queryByRole('button', { name: /Folder no longer here/ })).toBe(null);
});

test('one that cannot go says why, and those before it are told', async () => {
  coreOf({ 'DELETE /api/projects/drive': {}, 'DELETE /api/projects/old': () => Response.json({ error: { code: 'busy', text: 'Agents are at work in old. Stop them first: a' } }, { status: 409 }) });
  render(<GoneProjects />);
  await userEvent.click(screen.getByRole('button', { name: /Folder no longer here/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Archive all' }));
  const why = await screen.findByText(/Agents are at work in old/);
  expect(screen.getByRole('button', { name: 'Archive all' }).compareDocumentPosition(why) & Node.DOCUMENT_POSITION_FOLLOWING, 'behind what was pressed').toBeTruthy();
  expect(lastNote()?.text).toBe('1 project archived');
});

test('no choice offers them, until the folder is back; the one that is chosen stays', async () => {
  render(<ScopeMenu />);
  await userEvent.click(screen.getByRole('button'));
  const names = () => screen.getAllByRole('menuitemradio').map((item) => item.textContent);
  expect(names()).toEqual(['All projects', 'here']);
  says([project('drive', false)]);
  expect(names()).toEqual(['All projects', 'drive', 'here']);
  const { result } = renderHook(() => useScope());
  inReact(() => result.current[1]('drive'));
  says([project('drive', true)]);
  expect(names()).toEqual(['All projects', 'drive', 'here']);
  expect(screen.getByRole('button').textContent).toBe('drive');
});
