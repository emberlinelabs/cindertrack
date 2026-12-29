import { beforeEach, expect, test, vi } from 'vitest';

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
});
const load = () => import('../open-tabs.ts');

test('what was opened is remembered for each chat, also by a new page', async () => {
  const { openTab, closeTab } = await load();
  openTab('c1', { view: 'terminal', path: 's1' });
  openTab('c1', { view: 'files', path: 'src/a.ts:12' });
  openTab('c1', { view: 'files', path: 'src/a.ts:40:2' });
  openTab('c2', { view: 'browser' });
  closeTab('c1', { view: 'terminal', path: 's1' });
  vi.resetModules();
  const { tabsOfChat } = await load();
  expect([tabsOfChat('c1'), tabsOfChat('c2'), tabsOfChat('c3')]).toEqual([[{ view: 'files', path: 'src/a.ts' }], [{ view: 'browser' }], []]);
  expect(tabsOfChat('c1')).toBe(tabsOfChat('c1'));
});

test('where the panel of a chat was left is remembered for each chat, also by a new page', async () => {
  const { keepPanel } = await load();
  keepPanel('c1', { open: true, tab: 'terminal', path: 'chat', under: { open: false, tab: 'changes' } });
  keepPanel('c2', { open: false, tab: 'files' });
  vi.resetModules();
  const { panelOf, turnPanel } = await load();
  expect([panelOf('c1')?.path, panelOf('c2'), panelOf('c3')]).toEqual(['chat', { open: false, tab: 'files' }, undefined]);
  turnPanel('c1', { view: 'files', chatId: 'c1' });
  expect(panelOf('c1')).toEqual({ open: true, tab: 'files' });
});

test('a store that is broken is an empty one', async () => {
  localStorage.setItem('cindertrack.open-tabs', '{"c1":');
  expect((await load()).tabsOfChat('c1')).toEqual([]);
});

test('what was closed comes back in turn, the last first, also on a new page; what is open again or gone for good does not', async () => {
  const { openTab, closeTab } = await load();
  for (const path of ['a.ts', 'b.ts', 'c.ts']) openTab('c1', { view: 'files', path });
  openTab('c1', { view: 'terminal', path: 's1' });
  closeTab('c1', { view: 'files', path: 'a.ts' });
  closeTab('c1', { view: 'files', path: 'b.ts:7' });
  closeTab('c1', { view: 'terminal', path: 's1' }, { forGood: true });
  closeTab('c1', { view: 'files', path: 'never-open.ts' });
  vi.resetModules();
  const page = await load();
  expect(page.closedOfChat('c1').map(({ view, path }) => `${view} ${path}`)).toEqual(['files b.ts', 'files a.ts']);
  expect(page.closedOfChat('c2')).toEqual([]);
  page.openTab('c1', { view: 'files', path: 'b.ts' });
  expect(page.closedOfChat('c1').map(({ path }) => path)).toEqual(['a.ts']);
});

test('all subagents have one tab, which leads to the one that was read last', async () => {
  const { openTab, closeTab, isSame, tabsOfChat, closedOfChat } = await load();
  openTab('c1', { view: 'agent', path: 'fox' });
  openTab('c1', { view: 'files', path: 'a.ts' });
  openTab('c1', { view: 'agent', path: 'act:7' });
  expect(tabsOfChat('c1')).toEqual([{ view: 'agent', path: 'act:7' }, { view: 'files', path: 'a.ts' }]);
  expect(isSame({ view: 'agent', path: 'fox' }, { view: 'agent', path: 'act:7' })).toBe(true);
  closeTab('c1', { view: 'agent', path: 'fox' });
  expect([tabsOfChat('c1'), closedOfChat('c1').map(({ path }) => path)]).toEqual([[{ view: 'files', path: 'a.ts' }], ['act:7']]);
});

test('only the last twenty of a chat are kept', async () => {
  const { openTab, closeTab, closedOfChat } = await load();
  for (let n = 0; n < 25; n++) { openTab('c1', { view: 'files', path: `${n}.ts` }); closeTab('c1', { view: 'files', path: `${n}.ts` }); }
  expect([closedOfChat('c1').length, closedOfChat('c1')[0]!.path]).toEqual([20, '24.ts']);
});

test('two windows remember side by side: what one keeps for its chat does not wipe what the other has kept', async () => {
  const one = await load();
  expect(one.panelOf('c1')).toBeUndefined();
  vi.resetModules();
  const two = await load();
  two.keepPanel('c2', { open: true, tab: 'files' });
  one.keepPanel('c1', { open: true, tab: 'terminal' });
  expect(one.panelOf('c2'), 'nothing turns in a window that is open').toBeUndefined();
  vi.resetModules();
  const later = await load();
  expect([later.panelOf('c1')?.tab, later.panelOf('c2')?.tab]).toEqual(['terminal', 'files']);
});
