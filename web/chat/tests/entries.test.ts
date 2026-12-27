import { expect, test } from 'vitest';
import { entryReader, type Entry, type Opened } from '../entries.ts';
import { surfaceOf, turnReader, wayTo } from '../turns.ts';
import { writer } from './rows.ts';

const read = (path: string) => ({ kind: 'read', path }) as const;
const run = (command: string) => ({ kind: 'run', command }) as const;
const reader = () => {
  const [turns, entries] = [turnReader(true), entryReader()];
  return (rows: Parameters<typeof turns>[0], opened: Opened) => entries(turns(rows), opened);
};
const kinds = (entries: Entry[]) => entries.map((entry) => (entry.kind === 'row' ? entry.item.kind : entry.kind));

function twoTurns() {
  const it = writer();
  const first = it.turn({ model: 'Opus' });
  it.asks('Do it');
  it.says('I look');
  it.does(read('a'));
  const lone = it.does({ kind: 'change', files: [{ path: 'a', how: 'edit', added: 1, removed: 0 }] });
  it.says('Done');
  const second = it.turn({ model: 'Sonnet' });
  const again = it.asks('More');
  it.says('Also done');
  return { it, first, second, again, lone };
}

test('a finished turn is what was asked, one line, what was said, its files and its tools', () => {
  const { it } = twoTurns();
  expect(kinds(reader()(it.rows, {}))).toEqual(['head', 'fold', 'words', 'words', 'files', 'tools', 'model', 'head', 'words', 'tools']);
});

test('opened, its work stands between; a group opens to its acts', () => {
  const { it, first } = twoTurns();
  const open = kinds(reader()(it.rows, { [first.itemId]: true })).slice(0, 6);
  expect(open).toEqual(['head', 'fold', 'words', 'run', 'words', 'files']);
  const all = reader()(it.rows, { [first.itemId]: true, 'run:act-4': true });
  expect(kinds(all).slice(2, 7)).toEqual(['words', 'run', 'act', 'act', 'words']);
  expect(all[4]).toMatchObject({ inRun: true });
});

test('the tools know up to where a new chat takes over: to the first row after them, or to the end', () => {
  const { it, again } = twoTurns();
  const tools = reader()(it.rows, {}).filter((entry) => entry.kind === 'tools');
  expect(tools.map(({ next }) => next)).toEqual([again.itemId, null]);
  expect(tools.map(({ isNextAsked }) => isNextAsked)).toEqual([true, false]);
  const other = writer();
  other.turn();
  other.asks('Do it');
  other.says('Done');
  other.turn({ woken: true });
  other.says('Something came back');
  expect(reader()(other.rows, {}).find((entry) => entry.kind === 'tools'), 'nobody asked for what comes next').toMatchObject({ next: expect.any(String), isNextAsked: false });
});

test('a turn that did not change gives the same entries, so they are not drawn again', () => {
  const { it } = twoTurns();
  const entries = reader();
  const opened = {};
  const before = entries(it.rows, opened);
  it.says('And this');
  const after = entries([...it.rows], opened);
  expect(after.slice(0, 5).every((entry, index) => entry === before[index])).toBe(true);
  expect(after.at(-2)).not.toBe(before.at(-2));
});

test('while the agent writes, only the row of its words is another one', () => {
  const it = writer();
  it.turn({ how: 'running' });
  it.asks('Do it');
  it.does(run('test'));
  it.does(run('test'), 'failed');
  const words = it.says('I wri');
  const entries = reader();
  const opened = {};
  const grown = (text: string) => it.rows.map((row) => (row === words ? { ...words, body: { ...words.body, text } } : row));
  const before = entries(it.rows, opened);
  entries(grown('I write'), opened);
  const after = entries(grown('I write it'), opened);
  expect(kinds(after)).toEqual(['head', 'run', 'words']);
  expect(after.slice(0, 2).every((entry, index) => entry === before[index])).toBe(true);
  expect(after[2]).toMatchObject({ grows: true, item: { body: { text: 'I write it' } }, turn: { items: [{}, {}, {}, { body: { text: 'I write it' } }] } });
  // Without a letter in it there is nothing to draw.
  expect(kinds(entries(grown(' '), opened))).toEqual(['head', 'run']);
  expect(kinds(entries(grown('I'), opened))).toEqual(['head', 'run', 'words']);
});

test('in the turn in flight nothing folds, and its last words are being written', () => {
  const it = writer();
  it.turn({ how: 'running' });
  it.asks('Do it');
  it.does(run('test'), 'running');
  it.says('I wri');
  const entries = reader()(it.rows, {});
  expect(kinds(entries)).toEqual(['head', 'act', 'words']);
  expect(entries.map((entry) => entry.kind === 'row' && entry.grows)).toEqual([false, false, true]);
});

test('a turn that failed says so, also when it hides nothing', () => {
  const it = writer();
  it.turn({ how: 'failed', error: { code: 'limit', text: 'Limit reached' } });
  it.asks('Do it');
  expect(kinds(reader()(it.rows, {}))).toEqual(['head', 'ended']);
});

test('a helper opens to its own course, one step in', () => {
  const it = writer();
  it.turn({ how: 'running' });
  const helper = it.does({ kind: 'helper', title: 'Look' }, 'running');
  it.does(read('b'), 'ok', undefined, { parent: helper.itemId });
  expect(kinds(reader()(it.rows, {}))).toEqual(['helper']);
  const open = reader()(it.rows, { [helper.itemId]: true });
  expect(open.map(({ depth }) => depth)).toEqual([0, 1]);
});

test('up to three helpers called one after the other have a line each, more are one line that opens to them', () => {
  const it = writer();
  it.turn({ how: 'running' });
  const first = it.does({ kind: 'helper', title: 'Look' }, 'running');
  const inside = it.does(read('b'), 'ok', undefined, { parent: first.itemId });
  const starts = (name: string) => it.does({ kind: 'other', name: 'mcp__cindertrack__helper_start', input: { task: 'x' } }, 'ok', { text: `"${name}" (${name}000000000) works.` });
  starts('fox');
  starts('owl');
  expect(kinds(reader()(it.rows, {}))).toEqual(['helper', 'crew', 'crew']);
  starts('elk');
  it.says('Meanwhile');
  it.does({ kind: 'helper', title: 'Alone' }, 'running');
  expect(kinds(reader()(it.rows, {}))).toEqual(['helpers', 'words', 'helper']);
  const group = `helpers:${first.itemId}`;
  const open = reader()(it.rows, { [group]: true, [first.itemId]: true });
  expect(kinds(open)).toEqual(['helpers', 'helper', 'act', 'crew', 'crew', 'crew', 'words', 'helper']);
  expect(open.map(({ depth }) => depth)).toEqual([0, 0, 1, 0, 0, 0, 0, 0]);
  expect(open.map(({ inGroup }) => inGroup === true)).toEqual([false, true, true, true, true, true, false, false]);
  expect(wayTo(turnReader(true)(it.rows), inside.itemId), 'what leads to a row opens the group too').toEqual([group, first.itemId]);
});

test('the question whether helpers may begin stands under all of them, not between', () => {
  const it = writer();
  it.turn({ how: 'running' });
  const starts = (name: string) => it.does({ kind: 'other', name: 'mcp__cindertrack__helper_start', input: { task: name } }, 'ok', { text: `"${name}" (${name}000000000) works.` });
  starts('fox');
  it.put('ask', { askId: 'app:helpers:1', ask: { kind: 'question', from: 'app', questions: [] }, answer: null, state: 'answered', by: null });
  starts('owl');
  it.says('They work');
  expect(kinds(reader()(it.rows, {}))).toEqual(['crew', 'crew', 'ask', 'words']);
  starts('elk');
  it.put('ask', { askId: 'app:helpers:2', ask: { kind: 'question', from: 'app', questions: [] }, answer: null, state: 'answered', by: null });
  for (const name of ['bat', 'cat', 'dog']) starts(name);
  expect(kinds(reader()(it.rows, {})), 'nor does it part a group').toEqual(['crew', 'crew', 'ask', 'words', 'helpers', 'ask']);
});

test('the same tried again after it failed says the how manieth time it is', () => {
  const it = writer();
  it.turn({ how: 'running' });
  for (const state of ['failed', 'failed', 'ok', 'ok'] as const) it.does(run('test'), state);
  const tries = reader()(it.rows, { 'run:act-2': true }).flatMap((entry) => (entry.kind === 'row' ? [entry.tries] : []));
  expect(tries).toEqual([0, 1, 2, 0]);
});

test('a screen an agent made has one line in its turn, however often it was changed, and does not fold', () => {
  const it = writer();
  const put = (id: string, input: object = { title: 'x' }) => [{ kind: 'other', name: 'mcp__cindertrack__surface_put', input }, 'ok', { text: `{"surface":"${id}","version":1}` }] as const;
  it.turn();
  it.asks('Draw');
  it.says('This is it:');
  const first = it.does(...put('abcdefabcdef'));
  it.does({ kind: 'other', name: 'surface_data', input: { surface: 'abcdefabcdef', set: { '/a': 1 } } }, 'ok', { text: 'Done.' });
  // Shown, though something in it was left out; and one that was refused altogether.
  it.does({ kind: 'other', name: 'surface_put', input: { title: 'y' } }, 'failed', { text: '{"surface":"bbbbbbbbbbbb","version":1}\nShown, but this was left out: …' });
  const refused = it.does({ kind: 'other', name: 'surface_put', input: {} }, 'failed', { text: 'title is missing' });
  it.does({ kind: 'run', command: 'cindertrack surface data --surface cccccccccccc --set {}' }, 'ok', { text: 'Done.' });
  it.says('Done');
  const [turn] = turnReader(true)(it.rows);
  expect(turn!.parts.flatMap((part) => (part.kind === 'row' ? [[part.item.kind === 'act' ? surfaceOf(part.item) ?? part.item.itemId : part.item.kind, part.folds]] : []))).toEqual([
    ['words', false], ['words', false], ['abcdefabcdef', false], ['bbbbbbbbbbbb', false], [refused.itemId, true], ['cccccccccccc', false], ['words', false],
  ]);
  expect(turn!.parts[2]!.id).toBe(first.itemId);
});

test('one goes back to a turn, never to a note of the app that stands between two', () => {
  const { it, again } = twoTurns();
  const note = it.put('said', { level: 'info', text: 'The files went back' }, { turnId: null });
  const nexts = (rows: typeof it.rows) => reader()(rows, {}).flatMap((entry) => (entry.kind === 'tools' ? [entry.next] : []));
  expect(nexts(it.rows)).toEqual([again.itemId, null]);
  const at = it.rows.indexOf(again) - 1;
  expect(nexts([...it.rows.slice(0, at), note, ...it.rows.slice(at, -1)])).toEqual([again.itemId, null]);
});

test('no two lines have one name, also where a picture was sent and files were changed: the page would not be drawn at all', () => {
  const it = writer();
  // The message is there before its turn, which is then named by it.
  it.asks('Make it look like this', { files: [{ path: '/a.png', name: 'a.png', mime: 'image/png', bytes: 1 }] });
  it.turn();
  it.does({ kind: 'change', files: [{ path: 'a', how: 'edit', added: 1, removed: 0 }] });
  it.says('Done');
  const all = reader()(it.rows, {});
  expect(kinds(all)).toEqual(expect.arrayContaining(['attached', 'files']));
  expect(new Set(all.map(({ id }) => id)).size).toBe(all.length);
});
