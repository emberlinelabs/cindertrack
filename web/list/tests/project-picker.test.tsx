import { act as inReact, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ProjectLine } from '../../../protocol/wire.ts';
import { placeNow } from '../../frame/place.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake } from '../../live/tests/help.ts';
import { Button } from '../../parts/button.tsx';
import { ProjectMark } from '../../parts/project-mark.tsx';
import { coreOf } from '../../settings/tests/help.ts';
import { NewButton } from '../../start/begin-in.tsx';
import { setLanguage } from '../../words/words.ts';
import { ProjectMenu } from '../project-menu.tsx';
import { ProjectPicker } from '../project-picker.tsx';
import { dropAll, lastNote } from '../way-back.ts';

const project = (path: string, more: Partial<ProjectLine> = {}): ProjectLine => ({ id: path.replaceAll('/', '-'), name: path.split('/').at(-1)!, path, missing: false, ...more });
const says = (projects: ProjectLine[], used: ProjectLine[] = []) => inReact(() => void FakeSocket.last.says({ type: 'lists', whole: true, projects, chats: used.map(({ id }, n) => chatLine(`c${n}`, { projectId: id, changedAt: 100 - n })), goals: [], gone: [] }));
const many = ['zebra', 'ant', 'Bee', 'cat 10', 'cat 2', 'dog', 'eel', 'fox', 'gnu', 'hen'].map((name) => project(`/w/${name}`));
const two = [project('/w/ai/BE'), project('/w/shop/BE')];
const shown = () => [...document.querySelectorAll('[role^="menuitem"]')].map((item) => item.textContent);

beforeEach(async () => {
  await setLanguage('en');
  dropAll();
  history.replaceState(null, '', '/');
  coreOf({ '/api/projects': { projects: [], clones: [] }, '/api/machines': { machines: [], hosts: [], version: '2' } });
  openLive({ open: openFake });
  inReact(() => void FakeSocket.last.opens());
});
afterEach(() => {
  cleanup();
  closeLive();
  vi.unstubAllGlobals();
});

test('those with a chat, at the top by hand or chosen stand above in the order of names; the others are folded, and the search finds them too', async () => {
  const chosen = vi.fn();
  render(<ProjectPicker button={<Button label="Choose" />} value={many[9]!.id} onPick={chosen} first={[{ label: 'None', onPress: () => chosen(null) }]} />);
  says([...many.map((one) => (one.name === 'zebra' ? { ...one, place: 0 } : one)), ...two], [many[3]!, many[4]!, ...two]);
  await userEvent.click(screen.getByRole('button', { name: 'Choose' }));
  expect(shown()).toEqual(['None', 'zebra', 'aiBE', 'shopBE', 'cat 2', 'cat 10', 'hen', 'Older projects6']);
  expect(screen.getByRole('menuitemradio', { name: 'hen' }).getAttribute('aria-checked')).toBe('true');
  expect(screen.getByRole('menuitemradio', { name: 'shop BE' }).title).toBe('/w/shop/BE');

  const older = screen.getByRole('menuitem', { name: /Older/ });
  await userEvent.click(older);
  expect(older.getAttribute('aria-expanded')).toBe('true');
  expect(shown().slice(-6)).toEqual(['ant', 'Bee', 'dog', 'eel', 'fox', 'gnu']);
  await userEvent.click(older);

  const field = screen.getByRole('searchbox', { name: 'Find a project' });
  await userEvent.type(field, 'shop');
  expect(shown(), 'by the folder above it').toEqual(['None', 'shopBE']);
  await userEvent.clear(field);
  await userEvent.type(field, 'nowhere');
  expect(shown()).toEqual(['None']);
  expect(screen.getByText('Nothing by that name')).toBeTruthy();
  await userEvent.keyboard('{Enter}');
  expect(chosen, 'what stays there is none of what was looked for').not.toHaveBeenCalled();
  await userEvent.clear(field);
  await userEvent.type(field, 'gn{Enter}');
  await waitFor(() => expect(chosen.mock.calls).toEqual([['-w-gnu']]));
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Choose' }));
});

test('a few stand all in sight, without a field', async () => {
  render(<ProjectPicker button={<Button label="Choose" />} onPick={() => {}} />);
  says(many, [many[1]!]);
  await userEvent.click(screen.getByRole('button', { name: 'Choose' }));
  expect(shown()).toHaveLength(10);
  expect(screen.queryByRole('searchbox')).toBeNull();
});

test('New goes straight on with one project, and asks in which of several, or for none', async () => {
  coreOf({ '/api/projects': { projects: [], clones: [] }, 'POST /api/projects': { project: { ...project('/data/loose', { id: 'loose' }), chats: 0, lastAt: null } } });
  render(<NewButton label="New" />);
  says([two[0]!]);
  await userEvent.click(screen.getByRole('button', { name: 'New chat' }));
  expect(placeNow()).toEqual({ view: 'new' });
  says(two);
  // What it opens comes after the first page, and a press before that is not lost.
  await userEvent.click(screen.getByRole('button', { name: 'New chat' }));
  expect(shown()).toEqual([]);
  await screen.findByRole('menu', {}, { timeout: 20_000 });
  expect(shown()).toEqual(['Chat without a folder', 'Another folder…', 'aiBE', 'shopBE']);
  await userEvent.click(screen.getByRole('menuitem', { name: 'shop BE' }));
  expect(placeNow()).toEqual({ view: 'new', projectId: '-w-shop-BE' });
  await userEvent.click(screen.getByRole('button', { name: 'New chat' }));
  await userEvent.click(screen.getByRole('menuitem', { name: 'Chat without a folder' }));
  await waitFor(() => expect(placeNow()).toEqual({ view: 'new', projectId: 'loose' }));
});

test('in the list a project is renamed, put at the top and put away, which can be taken back', async () => {
  const [a, b] = [project('/w/a'), project('/w/b')];
  const sent = coreOf({ '/api/projects': { projects: [], clones: [] }, 'POST /api/projects/-w-b': {}, 'POST /api/projects/order': {}, 'DELETE /api/projects/-w-b': {} });
  const { rerender } = render(<ProjectMenu project={b} />);
  says([a, b], [a, b]);
  const press = async (name: RegExp) => {
    await userEvent.click(screen.getByRole('button', { name: 'More for b' }));
    await userEvent.click(screen.getByRole('menuitem', { name }));
  };
  await press(/^Rename/);
  await userEvent.clear(screen.getByRole('textbox', { name: 'Name' }));
  await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'Better{Enter}');
  await press(/^Pin to the top/);
  await press(/^Put away from the list/);
  await waitFor(() => expect(lastNote()?.text).toBe('1 project put away'));
  expect(lastNote()!.back).toBeTruthy();
  expect(sent.map(({ method, where, body }) => [method, where, body])).toEqual([
    ['POST', '/api/projects/-w-b', { name: 'Better' }], ['POST', '/api/projects/order', { ids: ['-w-b'] }], ['DELETE', '/api/projects/-w-b', undefined],
  ]);
  const pinned = { ...b, place: 0 };
  says([a, pinned], [a, b]);
  rerender(<ProjectMenu project={pinned} />);
  await press(/^Unpin/);
  expect(sent.at(-1)!.body).toEqual({ ids: [] });
});

test('the mark is the sign, else the icon, else the first letter, which also stands in for an icon that does not load', () => {
  const { container, rerender } = render(<ProjectMark of={project('/w/_élan', { sign: '🪁', icon: { path: 'a b.svg', version: '1' } })} />);
  const mark = () => container.querySelector<HTMLElement>('.project-mark')!;
  expect(mark().dataset).toMatchObject({ is: 'sign', drawn: '🪁' });
  rerender(<ProjectMark of={project('/w/_élan', { icon: { path: 'a b.svg', version: '1' } })} />);
  const img = mark().querySelector('img')!;
  expect(img.getAttribute('src')).toBe('/api/projects/-w-_%C3%A9lan/files/bytes?path=a+b.svg&version=1');
  fireEvent.error(img);
  expect(mark().dataset).toMatchObject({ is: 'letter', drawn: 'É' });
  rerender(<ProjectMark of={project('/w/_élan', { icon: { path: 'a b.svg', version: '2' } })} />);
  expect(mark().dataset.is).toBe('icon');
});
