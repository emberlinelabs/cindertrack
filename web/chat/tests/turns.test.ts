import { expect, test } from 'vitest';
import type { Act, Ask } from '../../../protocol/events.ts';
import type { Item, ItemOf } from '../../../protocol/items.ts';
import { linesOf } from '../files.ts';
import { openAsks, turnReader, wayTo, type Part, type Turn } from '../turns.ts';

type More = Partial<Pick<Item, 'turnId' | 'parent' | 'at'>> & { id?: string };
let seq = 0;
function row<K extends Item['kind']>(kind: K, body: ItemOf<K>['body'], { id, ...more }: More = {}): ItemOf<K> {
  seq++;
  return { itemId: id ?? `${kind}${seq}`, firstSeq: seq, lastSeq: seq, at: seq * 1000, turnId: 't', parent: null, kind, body, ...more } as ItemOf<K>;
}
const turn = (body: Partial<ItemOf<'turn'>['body']> = {}, id = 't', at = 0) =>
  row('turn', { woken: false, endedAt: 60_000, how: 'done', used: { input: 0, cacheRead: 0, cacheWritten: 0, output: 0 }, ...body }, { id, turnId: id, at });
const live = { how: 'running', endedAt: null } as const;
const says = (text: string, more?: More) => row('words', { who: 'agent', text, files: [] }, more);
const asks = (text: string, more?: More) => row('words', { who: 'person', text, files: [] }, more);
const thinks = (more?: More) => row('thought', { text: 'Hm' }, more);
type ActState = ItemOf<'act'>['body']['state'];
const does = (act: Act, state: ActState = 'ok', more?: More, output?: ItemOf<'act'>['body']['output']) =>
  row('act', { act, state, endedAt: state === 'running' ? null : (more?.at ?? seq * 1000) + 1500, ...(output && { output }) }, more);
const run = (command: string, state?: ActState, more?: More) => does({ kind: 'run', command }, state, more);
const read = (path: string, state?: ActState, more?: More) => does({ kind: 'read', path }, state, more);
const edit = (path: string, more: Partial<Extract<Act, { kind: 'change' }>['files'][number]> = {}, state?: ActState) =>
  does({ kind: 'change', files: [{ path, how: 'edit', added: 1, removed: 0, ...more }] }, state);
const helper = (id: string, state?: ActState) => does({ kind: 'helper', title: 'Look' }, state, { id });
const steps = (...states: ('open' | 'doing' | 'done')[]) => does({ kind: 'plan', steps: states.map((state) => ({ text: 'x', state })) });
const question: Ask = { kind: 'question', questions: [] };
const plan: Ask = { kind: 'plan', text: 'First…' };
const permission = (act: Act): Ask => ({ kind: 'permission', act, fields: [], choices: [] });
const asked = (ask: Ask, state: 'open' | 'answered' | 'gone' = 'open', more?: More) =>
  row('ask', { askId: `a${seq}`, ask, answer: null, state, by: null }, more);
const notice = (text: string, more?: More) => row('said', { level: 'warning', text }, more);

const turnsOf = (rows: Item[], thoughts = true) => turnReader(thoughts)(rows);
const only = (rows: Item[], thoughts?: boolean): Turn => {
  const turns = turnsOf(rows, thoughts);
  expect(turns).toHaveLength(1);
  return turns[0]!;
};
/** `-` before a part that folds; a run in brackets. */
function drawn(parts: Part[]): string[] {
  const name = (item: Item): string => {
    if ('text' in item.body) return item.body.text;
    if (item.kind === 'act') return item.body.act.kind === 'run' ? item.body.act.command : item.body.act.kind;
    return item.kind;
  };
  return parts.map((part) => (part.folds ? '-' : '') + (part.kind === 'run' ? `[${part.items.map(name)}]` : part.kind === 'helpers' ? `[${drawn(part.inside)}]` : name(part.item)));
}

/** What is said in full ink; the rest the agent said and thought on its way there. */
const loud = (parts: Part[]): string[] => drawn(parts.filter((part) => part.kind === 'row' && ['words', 'thought'].includes(part.item.kind) && !part.isOnWay));

test('the acts of a finished turn fold behind one line; what the agent said and thought does not', () => {
  const it = only([turn(), asks('Do it'), says('I look first'), read('a'), run('test'), thinks(), run('b'), says('All good')]);
  expect(drawn(it.parts)).toEqual(['Do it', 'I look first', '-[read,test]', 'Hm', '-b', 'All good']);
  expect(loud(it.parts)).toEqual(['Do it', 'All good']);
  expect(it.fold).toEqual({ at: 1, how: 'done', took: 60_000, files: 0, failed: [] });
});

test('the turn in flight never folds; several acts in a row are one group with its sentence and what runs now', () => {
  const rows = [turn(live), says('I look'), read('a'), read('b'), read('a'), run('test'), run('build', 'running')];
  const it = only(rows);
  expect(it).toMatchObject({ isLive: true, fold: null });
  expect(drawn(it.parts)).toEqual(['I look', '[read,read,read,test,build]']);
  const group = it.parts[1]!;
  expect(group).toMatchObject({ id: `run:${rows[2]!.itemId}`, failed: [], now: rows[6] });
});

test('while the agent works only the last it said or thought is news', () => {
  expect(loud(only([turn(live), says('I look'), run('a'), thinks(), run('b')]).parts)).toEqual(['Hm']);
  expect(loud(only([turn(live), thinks(), says('I look'), run('a')]).parts)).toEqual(['I look']);
});

test('a lone act is a line of its own, and so is a thought', () => {
  expect(drawn(only([turn(live), read('a'), says('x'), thinks(), thinks()]).parts)).toEqual(['read', 'x', 'Hm', 'Hm']);
  expect(drawn(only([turn(live), thinks(), read('a')]).parts)).toEqual(['Hm', 'read']);
});

test('a thought stands between the groups of acts like words of the agent; hidden it leaves no gap and splits no group', () => {
  const rows = [turn(live), run('a'), run('b'), thinks(), run('c'), run('d')];
  expect(drawn(only(rows).parts)).toEqual(['[a,b]', 'Hm', '[c,d]']);
  expect(drawn(only(rows, false).parts)).toEqual(['[a,b,c,d]']);
  expect(drawn(only([turn(), run('a'), thinks(), run('b'), says('Answer')], false).parts)).toEqual(['-[a,b]', 'Answer']);
});

test('a turn that hides nothing has no line; one of acts only folds whole', () => {
  expect(only([turn(), asks('Hi'), thinks(), says('Hello')]).fold).toBeNull();
  expect(drawn(only([turn(), read('a'), run('b')]).parts)).toEqual(['-[read,b]']);
});

test('never folded: words, thoughts, questions, plans, notices, helpers and steps', () => {
  const it = only([
    turn(), says('one'), says('two'), run('a'), says('before a helper'), thinks(), helper('h'), says('before a question'), asked(question, 'answered'), run('b'),
    says('before a plan'), asked(plan, 'answered'), notice('careful'), run('c'), asks('and this'), steps('done'), run('d'), says('end'),
  ]);
  expect(drawn(it.parts)).toEqual([
    'one', 'two', '-a', 'before a helper', 'Hm', 'helper', 'before a question', 'ask', '-b',
    'before a plan', 'ask', 'careful', '-c', 'and this', 'plan', '-d', 'end',
  ]);
});

test('where the agent opened a goal its line stays, with the words before it; a goal that was not opened is an act like others', () => {
  const opens = (state?: ActState) => does({ kind: 'other', name: 'mcp__cindertrack__goal_open', input: { title: 'Faster' } }, state);
  const it = only([turn(), run('a'), says('I open a goal'), opens(), run('b'), opens('failed'), says('end')]);
  expect(drawn(it.parts)).toEqual(['-a', 'I open a goal', 'other', '-[b,other]', 'end']);
});

test('while a question, plan or permission of a turn is open, nothing of that turn folds', () => {
  for (const ask of [question, plan, permission({ kind: 'read', path: 'x' })]) {
    for (const more of [{}, { turnId: null }]) {
      const it = only([turn(), says('Three designs'), run('draw'), says('Which one?'), asked(ask, 'open', more)]);
      expect(it.fold).toBeNull();
      expect(it.parts.some((part) => part.folds)).toBe(false);
    }
  }
});

test('an open question of a helper keeps the turn open too, also when it comes after the turn', () => {
  const rows = [turn(), run('a'), helper('h', 'running'), says('It works on'), asked(question, 'open', { parent: 'h', turnId: null })];
  expect(only(rows).fold).toBeNull();
  expect(openAsks(rows)).toEqual([rows[4]]);
});

test('the words a question was about are no remark, also with acts between them and after the answer', () => {
  const it = only([turn(), run('draw'), says('Three designs: A, B, C'), run('open them'), asked(question, 'answered'), run('build A'), says('Done')]);
  expect(drawn(it.parts)).toEqual(['-draw', 'Three designs: A, B, C', '-open them', 'ask', '-build A', 'Done']);
  expect(loud(it.parts)).toEqual(['Three designs: A, B, C', 'Done']);
  // An answered permission is a record of the work, and goes with it.
  const work = only([turn(), says('I build'), run('a'), asked(permission({ kind: 'run', command: 'b' }), 'answered'), run('b'), says('Done')]);
  expect(drawn(work.parts)).toEqual(['I build', '-[a,ask,b]', 'Done']);
  // What the person said with their no is no such record.
  const no = asked(permission({ kind: 'run', command: 'b' }), 'answered');
  if (no.kind === 'ask') no.body.answer = { kind: 'choice', choiceId: 'n', note: 'Rather c' };
  expect(drawn(only([turn(), run('a'), no, run('c'), says('Done')]).parts)).toEqual(['-a', 'ask', '-c', 'Done']);
});

test('the answer is told from the remarks, whatever the agent did and said after it', () => {
  const answer = 'It is the clock:\n\n- it starts twice\n- nobody stops it';
  const answers = (...rows: Item[]) => loud(only([turn(), ...rows]).parts);
  const goodbye = says('Noted for next time');
  expect(answers(says('I look'), run('a'), says(answer), run('b'), run('c'), edit('d'), run('e'), run('f'), goodbye)).toEqual([answer, goodbye.body.text]);
  // Prose of one paragraph is an answer too.
  const prose = 'The clock starts twice and nobody stops it. '.repeat(4).trim();
  expect(answers(run('a'), says(prose), run('b'), says('Saved'), run('c'), says('Done'))).toEqual([prose, 'Done']);
  // What is said in two goes is one passage, also with a thought in between.
  expect(answers(says(prose), thinks(), says('And so on'), run('a'), says('Done'))).toEqual([prose, 'And so on', 'Done']);
  expect(answers(says('One'), says('Two'), run('a'), says(answer))).toEqual([answer]);
});

test('what something later equals is a remark, and so is an outline before the whole answer', () => {
  const answers = (...rows: Item[]) => loud(only([turn(), ...rows]).parts);
  expect(answers(says('I read the tests first'), run('a'), says('Now the fix'), run('b'), says('Fixed'))).toEqual(['Fixed']);
  expect(answers(says('Two ways:\n- a\n- b'), run('a'), says('Both tried:\n- a is slow\n- b holds\n\nTake b'))).toEqual(['Both tried:\n- a is slow\n- b holds\n\nTake b']);
});

test('words that stand alone before the acts are the answer, however short', () => {
  expect(loud(only([turn(), asks('Do it'), says('Yes'), run('a'), run('b')]).parts)).toEqual(['Do it', 'Yes']);
});

test('each message of the person has its answer, also when a longer one follows', () => {
  const it = only([turn(), run('a'), says('Yes, it does'), asks('And why?'), run('b'), says('Because:\n- one\n- two')]);
  expect(loud(it.parts)).toEqual(['Yes, it does', 'And why?', 'Because:\n- one\n- two']);
});

test('background work that wakes the agent begins a turn of its own, and the earlier answer stays', () => {
  const turns = turnsOf([
    asks('Do it', { turnId: null }), turn(), run('a'), says('Started'),
    turn({ woken: true }, 't2'), run('b', 'ok', { turnId: 't2' }), says('Finished', { turnId: 't2' }),
    turn({ woken: true }, 't3'), row('folded', { reason: 'full' }, { turnId: 't3' }),
  ]);
  expect(turns.map((one) => [one.isWoken, drawn(one.parts)])).toEqual([
    [false, ['Do it', '-a', 'Started']],
    [true, ['-b', 'Finished']],
    [true, ['folded']],
  ]);
});

test('a warning in the middle of a turn begins no new one', () => {
  expect(drawn(only([turn(live), run('a'), notice('slow'), run('b')]).parts)).toEqual(['a', 'slow', 'b']);
});

test('a message steered into a running turn leaves it open, also with the same words', () => {
  const it = only([asks('Go', { turnId: null }), turn(live), run('a'), asks('Go'), run('b')]);
  expect(it).toMatchObject({ isLive: true, fold: null });
  expect(drawn(it.parts)).toEqual(['Go', 'a', 'Go', 'b']);
});

test('a message belongs to the turn it begins, by the same id before and after', () => {
  const mine = asks('Go', { turnId: null });
  const old = [turn(), run('a'), says('Old')];
  const [, before] = turnsOf([...old, mine]);
  expect(before).toMatchObject({ row: null, isLive: false, fold: null });
  const [first, after] = turnsOf([...old, mine, turn(live, 't2')]);
  expect(first!.fold).not.toBeNull();
  expect(after).toMatchObject({ id: before!.id, isLive: true });
  // Nobody wrote a woken turn, so the message goes on waiting for its own.
  expect(turnsOf([mine, turn({ ...live, woken: true }, 't3')]).map((one) => one.parts.length)).toEqual([1, 0]);
});

test('stopped and failed stay so, whatever notice comes later, and the time does not grow', () => {
  for (const how of ['stopped', 'failed'] as const) {
    const it = only([turn({ how, endedAt: 9000 }), run('a'), says('Half'), notice('later', { at: 9e9 })]);
    expect(it.fold).toMatchObject({ how, took: 9000 });
  }
});

test('an error after a complete answer is a line of its own; a lost turn lasts until the last sign of life', () => {
  const [done, error] = turnsOf([turn({ endedAt: 9000 }), run('a'), says('Answer'), notice('died', { turnId: null, at: 9e9 })]);
  expect(done!.fold).toMatchObject({ how: 'done', took: 9000 });
  expect(drawn(error!.parts)).toEqual(['died']);
  const lost = only([turn({ how: 'lost', endedAt: 9e9 }), run('a', 'ok', { at: 1000 }), says('Half', { at: 5000 }), run('b', 'lost', { at: 7000 })]);
  expect(lost.fold!.took).toBe(7000);
});

test('the wait for a person and a night asleep are no work; an old question without its end takes nothing off', () => {
  const done = asked(permission({ kind: 'run', command: 'a' }), 'answered', { at: 10_000 });
  const rows = (answeredAt?: number, slept?: { from: number; to: number }[]) => [turn(slept && { slept }), run('a'), { ...done, body: { ...done.body, ...(answeredAt && { answeredAt }) } }, says('Done')];
  expect(only(rows(40_000)).fold!.took).toBe(30_000);
  expect(only(rows(40_000, [{ from: 30_000, to: 50_000 }])).fold!.took).toBe(20_000);
  expect(only(rows()).fold!.took).toBe(60_000);
});

test('the line names what failed or was refused and never went well later', () => {
  const failedOf = (...rows: Item[]) => only([turn(), ...rows, says('End')]).fold!.failed.map(({ body: { act } }) => (act.kind === 'run' ? act.command : act.kind));
  expect(failedOf(run('test', 'failed'), run('test'))).toEqual([]);
  expect(failedOf(run('test'), run('test', 'failed'))).toEqual(['test']);
  for (const state of ['refused', 'lost', 'running'] as const) expect(failedOf(run('test', 'failed'), run('test', state))).toEqual(['test']);
  expect(failedOf(run('test', 'failed'), run('test', 'failed'), run('push', 'refused'))).toEqual(['test', 'push']);
  expect(failedOf(edit('a', {}, 'failed'), does({ kind: 'change', files: [{ path: 'a', how: 'edit' }, { path: 'b', how: 'edit' }] }))).toEqual([]);
  expect(failedOf(edit('a', {}, 'failed'), edit('b'))).toEqual(['change']);
  const search: Act = { kind: 'search', query: 'x' };
  expect(failedOf(does(search, 'failed', {}, { exitCode: 1 }), run('x', 'failed'))).toEqual(['x']);
  expect(failedOf(does(search, 'failed', {}, { text: 'no such folder', exitCode: 2 }))).toEqual(['search']);
});

test('the files of a turn: each once, with what it came to', () => {
  const filesOf = (...rows: Item[]) => only([turn(), ...rows, says('End')]).files;
  const files = filesOf(edit('a', { added: 2, removed: 1, diff: '1' }), edit('a', { added: 3, diff: '2' }), edit('/other/a'), edit('no', {}, 'failed'));
  expect(files).toEqual([
    { path: 'a', how: 'edit', added: 5, removed: 1, diffs: ['1', '2'] },
    { path: '/other/a', how: 'edit', added: 1, removed: 0, diffs: [] },
  ]);
  expect(linesOf(files)).toEqual({ added: 6, removed: 1 });
  // Written, and in part taken back: in the end it differs by less, and the goal says that number too.
  const ended = turn({ counts: [{ path: '/work/a', added: 4, removed: 1 }] });
  expect(only([ended, edit('a', { added: 5, removed: 1 }), edit('/other/a'), says('End')]).files.map(({ added, removed }) => [added, removed])).toEqual([[4, 1], [1, 0]]);
  expect(filesOf(edit('a', { how: 'new' }), edit('a'), edit('a', { how: 'delete' }))).toEqual([]);
  expect(filesOf(edit('a', { how: 'new' }), edit('b', { how: 'move', from: 'a' }))).toMatchObject([{ path: 'b', how: 'new' }]);
  expect(filesOf(edit('a'), edit('b', { how: 'move', from: 'a' }))).toMatchObject([{ path: 'b', how: 'move', from: 'a', added: 2 }]);
  expect(filesOf(edit('a', { how: 'delete' }), edit('a', { how: 'new' }))).toMatchObject([{ path: 'a', how: 'edit' }]);
  const unknown = filesOf(edit('a', { added: undefined }), edit('a'), edit('b'));
  expect(unknown[0]!.added).toBeNull();
  expect(linesOf(unknown)).toBeNull();
  expect(only([turn(), edit('a'), says('End')]).fold!.files).toBe(1);
});

test('what a helper did stands under its act and never in the flow; what it changed counts', () => {
  const inside = { parent: 'h' };
  const it = only([turn(), helper('h'), read('a', 'ok', inside), says('found', inside), run('x', 'failed', inside), does({ kind: 'helper', title: 'Deep' }, 'ok', { id: 'h2', parent: 'h' }),
    run('deep', 'ok', { parent: 'h2' }), { ...edit('a'), parent: 'h2' }, run('nobody', 'ok', { parent: 'gone' }), says('End')]);
  expect(drawn(it.parts)).toEqual(['helper', 'End']);
  expect(it.fold).toBeNull();
  expect(it.files.map((file) => file.path)).toEqual(['a']);
  const card = it.parts[0]!;
  if (card.kind !== 'helper') throw new Error('no card');
  expect(drawn(card.inside)).toEqual(['read', 'found', 'x', 'helper']);
  expect(card.inside[3]).toMatchObject({ kind: 'helper', inside: [{ kind: 'run' }] });
});

test('one live list of steps a turn, in its first place, with its last state', () => {
  const rows = [turn(live), steps('doing', 'open'), run('a'), steps('done', 'doing'), run('b')];
  const it = only(rows);
  expect(drawn(it.parts)).toEqual(['plan', '[a,b]']);
  expect(it.parts[0]).toMatchObject({ id: 'steps:t', item: rows[3] });
});

test('work that goes on after its turn stays in sight', () => {
  expect(drawn(only([turn(), run('a'), run('serve', 'running'), run('b'), says('It runs')]).parts)).toEqual(['-a', 'serve', '-b', 'It runs']);
});

test('only the act a permission is about waits', () => {
  const [one, two] = [run('a', 'running'), run('b', 'running')];
  const it = only([turn(live), one, two, asked(permission({ kind: 'run', command: 'a' }))]);
  expect([...it.waits]).toEqual([one.itemId]);
  expect([...only([turn(live), one, asked(permission({ kind: 'run', command: 'a' }), 'answered')]).waits]).toEqual([]);
});

test('a turn whose own row is not loaded yet is drawn open', () => {
  expect(only([run('a'), says('End')])).toMatchObject({ row: null, isLive: false, fold: null });
});

test('the way to a hidden row names all that has to be opened', () => {
  const [a, inHelper] = [run('a'), run('x', 'ok', { parent: 'h' })];
  const turns = turnsOf([turn(), a, run('b'), helper('h'), inHelper, run('y', 'ok', { parent: 'h' }), says('End', { id: 'end' })]);
  expect(wayTo(turns, a.itemId)).toEqual(['t', `run:${a.itemId}`]);
  expect(wayTo(turns, inHelper.itemId)).toEqual(['h', `run:${inHelper.itemId}`]);
  expect(wayTo(turns, 'end')).toEqual([]);
  expect(wayTo(turns, 'nowhere')).toBeNull();
});

test('a turn in which nothing changed is the same object, so that it is not drawn again', () => {
  const read = turnReader(true);
  const rows: Item[] = [turn(), run('a'), says('One'), turn(live, 't2'), says('Two', { id: 'w', turnId: 't2' })];
  const before = read(rows);
  const last = rows.at(-1) as ItemOf<'words'>;
  const after = read([...rows.slice(0, -1), { ...last, body: { ...last.body, text: 'Two and' } }]);
  expect(after[0]).toBe(before[0]);
  expect(after[1]).not.toBe(before[1]);
  // A row further down in the first turn.
  expect(read([rows[0]!, rows[1]!, rows[3]!, rows[4]!])[0]).not.toBe(before[0]);
});
