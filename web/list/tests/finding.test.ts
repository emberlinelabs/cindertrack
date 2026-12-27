import { expect, test } from 'vitest';
import type { GoalLine } from '../../../protocol/goals.ts';
import type { Lists } from '../../live/store.ts';
import { chatLine } from '../../live/tests/help.ts';
import { find } from '../finding.ts';

const now = 1_000_000;
const lists: Lists = {
  projects: [{ id: 'p', name: 'cindertrack', path: '/code/cindertrack', missing: false }, { id: 'q', name: 'pulse-api', path: '/code/pulse', missing: false }],
  chats: [
    chatLine('old', { title: 'The app has jank', changedAt: 1 }),
    chatLine('new', { title: 'No more jank when scrolling', changedAt: 9 }),
    chatLine('newer', { title: 'Redraw to end the jank', changedAt: 10 }),
    chatLine('api', { title: 'Limit the number of calls', projectId: 'q', changedAt: 5 }),
    chatLine('away', { title: 'Jank on opening', archivedAt: 3, changedAt: 2 }),
    chatLine('asks', { title: 'Push the code', state: 'asking', since: 1, changedAt: 0 }),
  ],
  goals: [{ id: 'g', projectId: 'p', leadChatId: 'old', title: 'The fire ring has no jank', state: 'ready', changedAt: 4, adapter: 'scripted' } as GoalLine],
  surfaces: [
    { id: 's', projectId: 'p', chatId: 'api', goalId: null, title: 'Time per frame', kind: 'drawing', version: 1, madeBy: 'scripted', pinned: true, savedAs: null, changedAt: 3, closedAt: null },
    { id: 'u', projectId: 'p', chatId: null, goalId: null, title: 'Old times', kind: 'drawing', version: 1, madeBy: 'scripted', pinned: true, savedAs: null, changedAt: 8, closedAt: 9 },
  ],
};
const doings = [{ name: 'Settings', also: 'appearance', to: { view: 'settings' } as const }, { name: 'New chat', to: { view: 'new' } as const }];
type Said = Parameters<typeof find>[3];
const none: Said = { chats: [], goals: [], words: [], more: false, outside: [], moreOutside: false };
const seek = (query: string, from = lists, acts = doings) => find(query, from, acts, none, now).map(({ name, hits }) => [name, ...hits.map(({ key }) => key)]);

test('without marks, best first, then the last touched; archived ones are found and say so', () => {
  expect(seek('jank')).toEqual([['chats', 'chat away', 'chat newer', 'chat new', 'chat old'], ['goals', 'goal g']]);
  expect(find('jank', lists, doings, none, now)[0]!.hits[0]!.state).toBe('archived');
  // One that only answers a question beside another chat is not among them.
  const beside = { ...lists, chats: lists.chats.map((chat) => (chat.id === 'away' ? { ...chat, isBeside: true } : chat)) };
  expect(find('jank', beside, doings, none, now)[0]!.hits.map(({ key }) => key)).toEqual(['chat newer', 'chat new', 'chat old']);
  // Vietnamese: the marks are what is left out here, đ too.
  const marked: Lists = { ...lists, chats: [chatLine('old', { title: 'App chạy giật' })], goals: [{ ...lists.goals[0]!, title: 'Vòng lửa không giật' }] };
  const markedDoings = [{ name: 'Cài đặt', also: 'giao diện', to: { view: 'settings' } as const }];
  expect(seek('giat', marked, markedDoings)).toEqual([['chats', 'chat old'], ['goals', 'goal g']]);
  expect(seek('cai dat', marked, markedDoings)).toEqual([['doings', 'do Cài đặt']]);
  expect(seek('giao dien', marked, markedDoings)).toEqual([['doings', 'do Cài đặt']]);
});

test('the project counts too, and what fits best leads', () => {
  expect(seek('calls pulse')).toEqual([['chats', 'chat api']]);
  expect(seek('pulse')[0]).toEqual(['projects', 'project q']);
  expect(seek('settings')).toEqual([['doings', 'do Settings']]);
  expect(seek('appearance')).toEqual([['doings', 'do Settings']]);
});

test('before a word is typed: who needs you, then the last ones, then what can be done', () => {
  expect(seek(' ')).toEqual([['chats', 'chat asks', 'chat old', 'chat newer', 'chat new', 'chat api'], ['surfaces', 'surface s'], ['doings', 'do Settings', 'do New chat']]);
});

test('screens of agents are found, and those saved in a project beside them', () => {
  const found = find('time', lists, [], none, now, [{ projectId: 'q', name: 'load-time', title: 'Load time', open: () => {} }]).find(({ name }) => name === 'surfaces')!;
  expect(found.hits.map(({ key, state }) => [key, state])).toEqual(expect.arrayContaining([['surface s', undefined], ['surface u', 'closed'], ['saved q load-time', 'saved']]));
  expect(found.hits.find(({ key }) => key === 'surface s')).toMatchObject({ to: { view: 'surface', surfaceId: 's' }, under: { text: 'Limit the number of calls, cindertrack' } });
});

test('what was said stands behind the names, and leads to its row', () => {
  const words = [{ chatId: 'asks', projectId: 'p', title: 'Push the code', itemId: 'i7', who: 'agent' as const, at: 1, archived: false, piece: { text: '…the jank shows…', marks: [[5, 9] as [number, number]] } }];
  const found = find('jank', lists, doings, { ...none, words }, now)[0]!;
  expect(found.name).toBe('chats');
  expect(found.hits.at(-1)).toMatchObject({ name: 'Push the code', under: { text: '…the jank shows…', marks: [[5, 9]] }, to: { view: 'chat', chatId: 'asks', itemId: 'i7' }, adapter: 'scripted' });
});

test('a chat stands once, by its name before a place in it, with how many places there are; and the way to more is the last', () => {
  const place = (chatId: string, places: number) => ({ chatId, projectId: 'p', title: chatId, itemId: `${chatId}-1`, who: 'agent' as const, at: 1, archived: false, places, piece: { text: 'jank', marks: [] } });
  const [group] = find('jank', lists, doings, { ...none, words: [place('old', 4), place('api', 2)], more: true }, now);
  expect(group!.hits.map(({ key, places }) => [key, places])).toEqual([['chat away', undefined], ['chat newer', undefined], ['chat new', undefined], ['chat old', 4], ['words api', 2], ['more chats', undefined]]);
  const many = { ...lists, chats: Array.from({ length: 30 }, (_, n) => ({ ...lists.chats[0]!, id: `n${n}`, title: `Jank ${n}` })) };
  const sum = (pages: number) => find('jank', many, [], none, now, [], [], pages)[0]!.hits.map(({ key }) => key);
  expect([sum(1).length, sum(1).at(-1), sum(2).length, sum(2).includes('more chats')]).toEqual([21, 'more chats', 30, false]);
});

test('a chat that is not in the list any more has the sign of its agent too where its words are found', () => {
  const said = { chatId: 'ancient', projectId: 'p', adapter: 'codex', title: 'Orca', itemId: 'i', who: 'agent' as const, at: 1, archived: false, places: 1, piece: { text: 'openui', marks: [] } };
  expect(find('openui', lists, doings, { ...none, words: [said] }, now)[0]!.hits[0]).toMatchObject({ key: 'words ancient', adapter: 'codex' });
});

test('older chats and goals that only the core knows stand among the others, and none stands twice', () => {
  const title = (text: string) => ({ text, marks: [] });
  const chat = { projectId: lists.projects[0]!.id, adapter: 'claude', archived: true, changedAt: 1 };
  const [known] = lists.chats;
  const hits = find('jank', lists, doings, { ...none, chats: [{ ...chat, chatId: known!.id, title: title(known!.title) }, { ...chat, chatId: 'ancient', title: title('Scrolling has jank') }], goals: [{ goalId: 'over', projectId: chat.projectId, chatId: 'ancient', title: title('No more jank'), wish: null, changedAt: 1 }] }, now);
  const keys = hits.flatMap((group) => group.hits.map(({ key }) => key));
  expect(keys).toEqual(expect.arrayContaining(['chat ancient', 'goal over']));
  expect(new Set(keys).size).toBe(keys.length);
  expect(hits.flatMap((group) => group.hits).find(({ key }) => key === 'chat ancient')!.state).toBe('archived');
});

test('chats begun in a terminal are found by what was said in them, once each: by the name where that has it', () => {
  const line = (id: string, title: string) => ({ adapter: 'claude', id, title, folder: '/code/pulse', missing: false, branch: null, createdAt: 1, changedAt: 5, open: null });
  const saidIn = (id: string, title: string | null) => ({ adapter: 'claude', id, title, folder: '/code/pulse', who: 'agent' as const, at: 3, places: 2, piece: { text: 'the jank is gone', marks: [[4, 8]] as [number, number][] } });
  const found = find('jank', lists, [], { ...none, outside: [saidIn('a', 'Jank in the terminal'), saidIn('b', 'Scrolling'), saidIn('c', null)] }, now, [], [line('a', 'Jank in the terminal'), line('b', 'Scrolling')]);
  expect(found.find(({ name }) => name === 'outside')!.hits.map(({ key, name, under, to }) => [key, name, under.text, to])).toEqual([
    ['outside claude a', 'Jank in the terminal', 'the jank is gone', { view: 'outside', adapter: 'claude', id: 'a' }],
    ['words claude b', 'Scrolling', 'the jank is gone', { view: 'outside', adapter: 'claude', id: 'b' }],
    ['words claude c', expect.any(String), 'the jank is gone', { view: 'outside', adapter: 'claude', id: 'c' }],
  ]);
  expect(found.find(({ name }) => name === 'outside')!.hits[0]!.places).toBe(2);
  const [group] = find('jank', lists, [], { ...none, outside: [saidIn('b', 'Scrolling')], moreOutside: true }, now).filter(({ name }) => name === 'outside');
  expect(group!.hits.map(({ key }) => key)).toEqual(['words claude b', 'more outside']);
});
