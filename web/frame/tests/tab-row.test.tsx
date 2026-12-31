import { act as inReact, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test } from 'vitest';
import type { SurfaceLine } from '../../../protocol/surfaces.ts';
import { world } from '../../goals/tests/world.tsx';
import { chatLine, FakeSocket } from '../../live/tests/help.ts';
import { closedOfChat, closeTab, openTab, tabsOfChat } from '../open-tabs.ts';
import { wear } from '../look.ts';
import { go, placeNow, usePlace } from '../place.ts';
import { TabRow } from '../tab-row.tsx';

const page = world();
beforeEach(() => { for (const { view, path } of [...tabsOfChat('c')]) closeTab('c', { view, ...(path && { path }) }, { forGood: true }); });

function Here() {
  const place = usePlace();
  return 'chatId' in place && place.view !== 'chat' && place.view !== 'helper' && place.view !== 'goals' ? <TabRow place={place} chatId={place.chatId} tab={place.view} /> : <p>elsewhere</p>;
}
function TabRowAtSurface() {
  const place = usePlace();
  return place.view === 'surface' ? <TabRow place={place} chatId="c" tab="surface" /> : null;
}
const show = (surfaces: SurfaceLine[] = []) => {
  page.core([], { '/api/simulator/there': { there: false } });
  inReact(() => go({ view: 'changes', chatId: 'c' }));
  render(<Here />);
  inReact(() => void FakeSocket.last.opens().says({ type: 'lists', whole: true, projects: [], chats: [chatLine('c')], goals: [], surfaces, gone: [] }));
};
const open = async () => { await userEvent.click(await screen.findByRole('button', { name: 'Open more' })); return screen.findAllByRole('menuitem'); };

test('the plus has what has no tab of its own, and says why nothing can be brought back', async () => {
  show();
  const items = await open();
  expect(items.map((item) => item.querySelector('bdi')!.textContent)).toEqual(['New terminal', 'Browser', 'Usage', 'Reopen closed tab']);
  expect([items.at(-1)!.getAttribute('aria-disabled'), items.at(-1)!.textContent]).toEqual(['true', 'Reopen closed tabnone was closed']);
  await userEvent.click(items.at(-1)!);
  expect(location.pathname, 'nothing happens').toBe('/chat/c/changes');
  await userEvent.click(items[2]!);
  expect(location.pathname).toBe('/chat/c/stats');
  expect(screen.getByRole('link', { name: 'Usage' }).getAttribute('aria-current')).toBe('page');
});

test('closed pages come back in turn, the one closed last first', async () => {
  show();
  inReact(() => { openTab('c', { view: 'files', path: 'src/a.ts' }); openTab('c', { view: 'browser' }); });
  await userEvent.click(await screen.findByRole('button', { name: 'Close a.ts' }));
  await userEvent.click(screen.getByRole('button', { name: 'Close Browser' }));
  await userEvent.click((await open()).at(-1)!);
  expect(location.pathname).toBe('/chat/c/browser');
  await userEvent.click((await open()).at(-1)!);
  expect(location.pathname + location.search).toBe('/chat/c/files?path=src%2Fa.ts');
  expect(closedOfChat('c')).toEqual([]);
});

test('a screen of an agent that was closed after the last page comes back before it', async () => {
  const closed: SurfaceLine = { kind: 'drawing', id: 's', title: 'Timetable', madeBy: 'claude', version: 1, changedAt: 1, closedAt: Date.now() + 1000, pinned: false, savedAs: null, projectId: 'p', chatId: 'c', goalId: null };
  show([closed]);
  inReact(() => { openTab('c', { view: 'browser' }); closeTab('c', { view: 'browser' }); });
  await userEvent.click((await open()).at(-1)!);
  expect(page.actions()).toEqual([{ type: 'surface-close', surfaceId: 's', closed: false }]);
  await page.answers();
  expect(location.pathname).toBe('/surface/s');
});

test('a screen of an agent is closed at its tab, and the page beside it comes', async () => {
  const drawn = (id: string, title: string, changedAt: number): SurfaceLine => ({ kind: 'drawing', id, title, madeBy: 'claude', version: 1, changedAt, closedAt: null, pinned: false, savedAs: null, projectId: 'p', chatId: 'c', goalId: null });
  page.core([], { '/api/simulator/there': { there: false } });
  inReact(() => go({ view: 'surface', surfaceId: 's' }));
  render(<TabRowAtSurface />);
  inReact(() => void FakeSocket.last.opens().says({ type: 'lists', whole: true, projects: [], chats: [chatLine('c')], goals: [], surfaces: [drawn('s', 'Timetable', 2), drawn('t', 'Colours', 1)], gone: [] }));
  await userEvent.click(await screen.findByRole('button', { name: 'Close Timetable' }));
  expect(page.actions()).toEqual([{ type: 'surface-close', surfaceId: 's', closed: true }]);
  expect(location.pathname).toBe('/surface/t');
  inReact(() => void FakeSocket.last.says({ type: 'lists', whole: false, projects: [], chats: [], goals: [], surfaces: [{ ...drawn('s', 'Timetable', 2), closedAt: 3 }], gone: [] }));
  await userEvent.click(screen.getByRole('button', { name: 'Close Colours' }));
  expect(location.pathname, 'none is left: the first page of the panel').toBe('/chat/c/changes');
});

test('files a link brought into the browser share its one tab', async () => {
  show();
  for (const path of ['a.html', 'b.html']) inReact(() => go({ view: 'browser', chatId: 'c', path }));
  expect(tabsOfChat('c').map(({ view, path }) => [view, path])).toEqual([['browser', undefined]]);
});

test('subagents share one tab with one name; from another page it leads back to the last of them', async () => {
  show();
  for (const path of ['fox', 'act:7']) inReact(() => go({ view: 'agent', chatId: 'c', path }));
  expect(screen.getAllByRole('link').filter((one) => one.textContent === 'Subagent')).toHaveLength(1);
  inReact(() => go({ view: 'changes', chatId: 'c' }));
  await userEvent.click(screen.getByRole('link', { name: 'Subagent' }));
  expect(placeNow()).toEqual({ view: 'agent', chatId: 'c', path: 'act:7' });
  expect(screen.getByRole('link', { name: 'Subagent' }).getAttribute('aria-current')).toBe('page');
});

test('the tab of the goals counts the one the agent keeps by itself', async () => {
  inReact(() => wear({ layout: 'beside' }));
  show();
  expect(screen.getByRole('link', { name: 'Goal' })).toBeTruthy();
  inReact(() => void FakeSocket.last.says({ type: 'lists', whole: false, projects: [], chats: [chatLine('c', { ownGoal: { text: 'Win', stands: 'paused' } })], goals: [], gone: [] }));
  expect(screen.getByRole('link', { name: /^Goal/ }).textContent).toBe('Goal1');
  inReact(() => wear({ layout: 'inline' }));
});
