import { expect, test } from 'vitest';
import { areasOf, pageAt, type PanelWish } from '../areas.ts';

const wish = { open: true, tab: 'files' } as const;
const hasGoals = () => true;
const at = (place: Parameters<typeof areasOf>[0], more: Partial<Parameters<typeof areasOf>[1]> = {}) => {
  const { tab, front } = areasOf(place, { width: 'wide', layout: 'inline', wish, goalChatId: 'c1', hasGoals, ...more });
  return `${front} ${tab}`;
};
const chat = { view: 'chat', chatId: 'c1' } as const;
const goal = { view: 'goal', goalId: 'g1' } as const;

test('beside the talk the panel stands as it was left; without the room for it, only when it is asked for', () => {
  expect(at(chat)).toBe('panel files');
  expect(at(chat, { wish: { open: false, tab: 'files' } })).toBe('talk null');
  expect(at(chat, { width: 'narrow' })).toBe('talk null');
  expect(at({ view: 'changes', chatId: 'c1' }, { width: 'narrow', wish: { open: false, tab: 'files' } })).toBe('panel changes');
  // Goals are no page of the panel in `inline`: one that was left there in the other layout is not found.
  expect(at(chat, { wish: { open: true, tab: 'goals' } })).toBe('panel changes');
  expect(at(chat, { layout: 'beside', wish: { open: true, tab: 'goals' } })).toBe('panel goals');
  // Without one it is no empty column, unless somebody asks for it.
  const none = { layout: 'beside', wish: { open: true, tab: 'goals' }, hasGoals: () => false } as const;
  expect([at(chat, none), at({ view: 'goals', chatId: 'c1' }, none), at(chat, { ...none, wish })]).toEqual(['talk null', 'panel goals', 'panel files']);
});

test('a goal opens in the talk, in the panel, or as a page of its own on a phone', () => {
  expect(at(goal, { wish: { open: false, tab: 'files' } })).toBe('talk null');
  expect(at(goal, { layout: 'beside', wish: { open: false, tab: 'files' } })).toBe('panel goals');
  expect([at(goal, { layout: 'track' }), at(goal, { layout: 'track', wish: { open: false, tab: 'files' } })]).toEqual(['panel files', 'talk null']);
  expect(at(goal, { width: 'phone' })).toBe('panel goals');
  expect(areasOf(goal, { width: 'wide', layout: 'beside', wish, goalChatId: 'c7', hasGoals }).chatId).toBe('c7');
});

test('a screen of an agent stands in the panel beside its chat; one without a chat has the window to itself', () => {
  const screen = { view: 'surface', surfaceId: 's1' } as const;
  for (const width of ['wide', 'narrow', 'phone'] as const) expect(areasOf(screen, { width, layout: 'inline', wish: { open: false, tab: 'files' }, goalChatId: null, surfaceChatId: 'c3', hasGoals })).toEqual({ chatId: 'c3', tab: 'surface', beside: screen, front: 'panel' });
  expect(areasOf(screen, { width: 'wide', layout: 'inline', wish, goalChatId: null, hasGoals })).toEqual({ chatId: null, tab: null, beside: null, front: 'talk' });
});

test('beside the talk stands the very page a chat was left at, and an address goes before it', () => {
  const beside = (place: Parameters<typeof areasOf>[0], tab: PanelWish['tab'], path?: string, layout: 'inline' | 'beside' = 'inline') =>
    areasOf(place, { width: 'wide', layout, wish: { open: true, tab, ...(path && { path }) }, goalChatId: 'c1', hasGoals }).beside;
  expect(beside(chat, 'terminal', 'chat')).toEqual({ view: 'terminal', chatId: 'c1', path: 'chat' });
  expect(beside(chat, 'browser')).toEqual({ view: 'browser', chatId: 'c1' });
  expect(beside(chat, 'surface', 's1')).toEqual({ view: 'surface', surfaceId: 's1' });
  expect([beside(chat, 'goals', 'g1', 'beside'), beside(chat, 'goals', 'g1')]).toEqual([goal, { view: 'changes', chatId: 'c1' }]);
  expect(beside({ view: 'files', chatId: 'c1', path: 'a.ts' }, 'terminal', 'chat')).toEqual({ view: 'files', chatId: 'c1', path: 'a.ts' });
});

test('what stands in the panel is kept as it is shown: the browser is one page, whatever led to it', () => {
  expect(pageAt({ view: 'files', chatId: 'c1', path: 'a.ts' })).toEqual({ tab: 'files', path: 'a.ts' });
  expect(pageAt({ view: 'browser', chatId: 'c1', path: 'a.html' })).toEqual({ tab: 'browser' });
  expect([pageAt(goal), pageAt(chat)]).toEqual([{ tab: 'goals', path: 'g1' }, null]);
  // Which row of a subagent the address led to belongs to the visit.
  expect(pageAt({ view: 'agent', chatId: 'c1', path: 'c2', itemId: 'i9' })).toEqual({ tab: 'agent', path: 'c2' });
});

test('a phone begins with the list, and with that of the settings', () => {
  expect(at({ view: 'list' }, { width: 'phone' })).toBe('list null');
  expect(at({ view: 'settings' }, { width: 'phone' })).toBe('list null');
  expect(at({ view: 'settings', page: 'look' }, { width: 'phone' })).toBe('talk null');
  expect(at(chat, { width: 'phone' })).toBe('talk null');
  expect(at({ view: 'new' }, { width: 'phone' })).toBe('talk null');
});
