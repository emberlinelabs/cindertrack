import { expect, test } from 'vitest';
import type { GoalLine } from '../../../protocol/goals.ts';
import type { OutsideLine } from '../../../protocol/outside.ts';
import type { ChatLine, HelperLine, ProjectLine } from '../../../protocol/wire.ts';
import both from '../../../protocol/tests/seen-alike.json' with { type: 'json' };
import { chatLine } from '../../live/tests/help.ts';
import { archivedOf, calm, crewOf, familiesOf, layOut, type Entry, type View } from '../order.ts';

const now = 1_000_000_000_000;
const minute = 60_000;
const ago = (minutes: number) => now - minutes * minute;
const goal = (id: string, leadChatId: string, state: GoalLine['state'], changedAt = ago(1)): GoalLine => ({
  id, projectId: 'p', leadChatId, title: `Goal ${id}`, state, round: 1, question: null, known: [], adapter: 'scripted', model: null, doing: null, used: null,
  changedAt, startedAt: 1,
});
const project = (id: string, more: Partial<ProjectLine> = {}): ProjectLine => ({ id, name: id, path: `/${id}`, missing: false, ...more });
const command = (since: number) => ({ id: 'b', kind: 'command' as const, title: 'npm run dev', since, canStop: true });

const heat: View = { by: 'heat', opened: {}, onScreen: null, now };
const lay = (chats: ChatLine[], view: Partial<View> = {}, goals: GoalLine[] = [], projects = [project('p')]) => {
  const entries = layOut(familiesOf({ chats, goals }, now, view.onScreen ?? null), projects, { ...heat, ...view });
  // Of two lines with one key React leaves one behind on the screen when the list changes.
  expect(entries.map(({ key }) => key)).toEqual([...new Set(entries.map(({ key }) => key))]);
  return entries;
};
/** `needs(2)`, `a`, `a›` where its helpers are folded and `a⌄` where they stand under it, `.b` for a helper, `over 2` for those that are through. */
const read = (entries: Entry[]) =>
  entries.map((entry) => {
    if (entry.kind === 'head') return `${entry.name}(${entry.count}${entry.isPartial ? '+' : ''})`;
    if (entry.kind === 'outside') return `>${entry.line.id}${entry.projectId ? `@${entry.projectId}` : ''}`;
    if (entry.kind === 'older') return entry.isLookedAt ? 'older…' : 'older?';
    if (entry.kind === 'chat') return `${entry.isHelper ? '.' : ''}${entry.chatId}${entry.fold ? (entry.fold.isOpen ? '⌄' : '›') : ''}`;
    if (entry.kind === 'over') return `over ${entry.count}`;
    if (entry.kind === 'own-helper') return `.${entry.background.title}`;
    return entry.kind === 'more' ? `more ${entry.count}` : entry.kind;
  });

const crewIn = (chats: ChatLine[]) => crewOf(familiesOf({ chats, goals: [] }, now, null)[0]!, null);

test('needs you, working, unseen, warm, older: a chat stands once, in the first that fits', () => {
  const chats = [
    chatLine('old', { changedAt: ago(500) }),
    chatLine('warm', { changedAt: ago(9), warmUntil: now + 51 * minute }),
    chatLine('news', { changedAt: ago(200), unread: true }),
    chatLine('works', { state: 'working', since: ago(3), unread: true, warmUntil: now + minute }),
    chatLine('asks', { state: 'asking', since: ago(2), unread: true }),
    chatLine('goal', { changedAt: ago(900) }),
  ];
  expect(read(lay(chats, {}, [goal('g', 'goal', 'needs-you', ago(6))]))).toEqual([
    'needs(2)', 'goal', 'asks', 'working(1)', 'works', 'unseen(1)', 'news', 'warm(1)', 'warm', 'older(1)', 'old',
  ]);
});

test('a helper of a helper stands under the one that called it, each a step further in', () => {
  const own = (id: string, within?: string) => ({ id, kind: 'helper' as const, title: id, since: ago(3), canStop: true, itemId: id, ...(within && { within }) });
  const chats = [chatLine('lead', { state: 'working', since: ago(5), background: [own('a'), own('b'), own('a1', 'a'), own('a1x', 'a1')] })];
  expect(lay(chats, { opened: { 'busy:lead': true } }).flatMap((entry) => (entry.kind === 'own-helper' ? [[entry.background.id, entry.depth]] : []))).toEqual([['a', 0], ['a1', 1], ['a1x', 2], ['b', 0]]);
  expect(crewIn(chats)!.count).toBe(4);
});

test('a goal that waits to be looked at needs the person as a question does, until it has landed', () => {
  const chats = [chatLine('ready', { changedAt: ago(3) }), chatLine('asks', { changedAt: ago(9) }), chatLine('done', { changedAt: ago(1) })];
  const goals = [goal('r', 'ready', 'ready', ago(3)), goal('q', 'asks', 'needs-you', ago(2)), goal('d', 'done', 'done')];
  expect(read(lay(chats, {}, goals))).toEqual(['needs(2)', 'ready', 'asks', 'older(1)', 'done']);
});

test('longest waiting first; working by when its turn began, not by what it says', () => {
  const working = (id: string, since: number, changedAt: number) => chatLine(id, { state: 'working', since, changedAt });
  expect(read(lay([working('early', ago(30), ago(0)), working('late', ago(2), ago(1))]))).toEqual(['working(2)', 'late', 'early']);
  const asking = (id: string, since: number) => chatLine(id, { state: 'asking', since });
  expect(read(lay([asking('short', ago(1)), asking('long', ago(20))]))).toEqual(['needs(2)', 'long', 'short']);
});

test('a chat at rest works as long as its background or a helper does, from when the first of them began', () => {
  const chats = [
    chatLine('a', { background: [command(ago(5))] }),
    chatLine('b', { warmUntil: now + minute }),
    chatLine('b1', { parentChatId: 'b', state: 'working', since: ago(9) }),
  ];
  const families = familiesOf({ chats, goals: [] }, now, null);
  expect(families.map(({ chat, heat, since }) => [chat.id, heat, since])).toEqual([['a', 'working', ago(5)], ['b', 'working', ago(9)]]);
});

test('a chat works once its agent has been given a message, not only once that has begun; one whose message still waits does not', () => {
  const queue = [{ id: 'm', text: 'Go on', files: [] }];
  const chats = [
    chatLine('works', { state: 'working', since: ago(3) }),
    chatLine('given', { changedAt: ago(500), queue, isBeginning: true }),
    chatLine('waits', { changedAt: ago(4), queue }),
  ];
  expect(read(lay(chats))).toEqual(['working(2)', 'given', 'works', 'older(1)', 'waits']);
  const ended = { state: 'ended', how: 'done', beganAt: ago(90) } as HelperLine;
  const again = familiesOf({ chats: [chatLine('h', { changedAt: ago(80), queue, isBeginning: true, helper: ended })], goals: [] }, now, null)[0]!;
  expect([again.heat, again.since > now - minute]).toEqual(['working', true]);
});

test('helpers fold behind an arrow on the line of their chat; closed, it lets through only who asks and who is on screen', () => {
  const helper = (id: string, more: Partial<ChatLine> = {}) => chatLine(id, { parentChatId: 'a', ...more });
  const chats = [
    chatLine('a'), helper('b'), helper('c', { state: 'working', since: ago(1) }), helper('d', { unread: true }), helper('e', { parentChatId: 'c', state: 'asking', since: ago(1) }),
  ];
  expect(read(lay(chats, { opened: { 'busy:a': false }, onScreen: 'b' }))).toEqual(['needs(1)', 'a›', '.e', '.b']);
  expect(crewIn(chats)).toMatchObject({ count: 4, asking: 1, working: 1, unseen: 1, only: 'Chat c' });
  const opened = { 'busy:a': true };
  expect(read(lay(chats, { opened }))).toEqual(['needs(1)', 'a⌄', '.e', '.c', 'over 2']);
  expect(read(lay(chats, { opened, onScreen: 'b' }))).toEqual(['needs(1)', 'a⌄', '.e', '.c', 'over 2', '.b']);
  expect(read(lay(chats, { opened: { ...opened, 'over:a': true } }))).toEqual(['needs(1)', 'a⌄', '.e', '.c', 'over 2', '.b', '.d']);
});

const crew = (id: string, parentChatId: string, its: Partial<HelperLine>, more: Partial<ChatLine> = {}): ChatLine =>
  chatLine(id, { parentChatId, helper: { state: 'running', place: null, beganAt: ago(6), asks: null, endedAt: null, how: null, name: id, goalId: null, role: null, ...its }, ...more });

test('a helper that asks its parent needs nobody else; one that asks the person lifts its parent', () => {
  const chats = [chatLine('a'), crew('a1', 'a', { asks: 'parent' }, { state: 'asking', since: ago(1) }), chatLine('b'), crew('b1', 'b', { asks: 'person' }, { state: 'asking', since: ago(1) })];
  expect(read(lay(chats))).toEqual(['needs(1)', 'b⌄', '.b1', 'working(1)', 'a⌄', '.a1']);
  // Nobody has said yet whose it is.
  expect(read(lay([chatLine('a'), crew('a1', 'a', {}, { state: 'asking', since: ago(1) })]))[0]).toBe('working(1)');
  // Its course is over: what it asks now a person has begun.
  expect(read(lay([chatLine('a'), crew('a1', 'a', { state: 'ended', how: 'done' }, { state: 'asking', since: ago(1) })]))[0]).toBe('needs(1)');
});

test('helpers in line keep their parent at work, and each kind is counted', () => {
  const chats = [
    chatLine('a'), crew('w2', 'a', { state: 'waiting', place: 2 }), crew('w1', 'a', { state: 'waiting', place: 1 }), crew('r', 'a', {}, { state: 'working', since: ago(3) }),
    crew('f', 'a', { state: 'ended', how: 'failed' }, { unread: true, changedAt: 5 }), crew('d', 'a', { state: 'ended', how: 'done' }, { unread: true, changedAt: 9 }),
  ];
  expect(crewIn(chats)).toEqual({ count: 5, asking: 0, working: 1, waiting: 2, wrong: 1, unseen: 0 });
  const entries = lay(chats, { opened: { 'busy:a': true } });
  expect(read(entries)).toEqual(['working(1)', 'a⌄', '.r', '.w1', '.w2', 'over 2']);
  expect(entries.at(-1)).toMatchObject({ wrong: 1, isOpen: false });
  expect(read(lay(chats.slice(0, 3)))[0]).toBe('working(1)');
});

test('while a chat or one of its helpers works they stand open, unless the person has folded them', () => {
  const works = [chatLine('a', { state: 'working', since: ago(1) }), chatLine('h', { parentChatId: 'a' })];
  expect(read(lay(works))).toEqual(['working(1)', 'a⌄', '.h']);
  expect(read(lay([chatLine('a'), chatLine('h', { parentChatId: 'a', state: 'working', since: ago(1) })]))).toEqual(['working(1)', 'a⌄', '.h']);
  expect(read(lay(works, { opened: { 'busy:a': false } }))).toEqual(['working(1)', 'a›']);
  expect(read(lay(works, { opened: { 'rest:a': false } })), 'folded while it was through').toEqual(['working(1)', 'a⌄', '.h']);
  expect(read(lay([chatLine('a'), chatLine('h', { parentChatId: 'a' })]))).toEqual(['older(1)', 'a›']);
});

test('an open line shows 5 at rest, then the others on asking', () => {
  const chats = [chatLine('a'), ...Array.from({ length: 8 }, (_, at) => chatLine(`h${at}`, { parentChatId: 'a', changedAt: at }))];
  const opened = { 'rest:a': true };
  expect(read(lay(chats, { opened }))).toEqual(['older(1)', 'a⌄', '.h7', '.h6', '.h5', '.h4', '.h3', 'more 3']);
  expect(read(lay(chats, { opened: { ...opened, 'more:rest:a': true } }))).toHaveLength(10);
});

test("the agent's own helpers stand there too; its commands do not", () => {
  const chats = [chatLine('a', { background: [{ ...command(1), id: 'h', kind: 'helper', title: 'reads the docs' }, command(1)] })];
  expect(read(lay(chats, { opened: { 'busy:a': true } }))).toEqual(['working(1)', 'a⌄', '.reads the docs']);
  expect(crewIn(chats)).toMatchObject({ count: 1, working: 1, only: 'reads the docs' });
});

test('no chat is lost or doubled: a parent that is away, archived, or goes round in a ring', () => {
  const chats = [
    chatLine('orphan', { parentChatId: 'nobody' }),
    chatLine('x', { parentChatId: 'y' }), chatLine('y', { parentChatId: 'x' }),
    chatLine('put away', { archivedAt: 5 }), chatLine('left', { parentChatId: 'put away' }),
  ];
  expect(read(lay(chats))).toEqual(['older(4)', 'left', 'orphan', 'x', 'y']);
});

test('a pinned chat stands above, but one that needs you still leads', () => {
  const chats = [chatLine('works', { state: 'working', since: 1 }), chatLine('pin', { pinned: true }), chatLine('asks', { state: 'asking', since: 1, pinned: true })];
  expect(read(lay(chats))).toEqual(['needs(1)', 'asks', 'pinned(1)', 'pin', 'working(1)', 'works']);
});

test('who sleeps is gone with its helpers, and stands at the end when that line is opened, the next to wake first', () => {
  const sleeps = (id: string, sleepsUntil: number) => chatLine(id, { sleepsUntil, state: 'asking', since: 1 });
  const chats = [sleeps('b', now + 9), sleeps('a', now + 2), chatLine('a1', { parentChatId: 'a', state: 'working' }), chatLine('up', { sleepsUntil: now - 1 })];
  expect(read(lay(chats))).toEqual(['older(1)', 'up', 'asleep(2)']);
  expect(read(lay(chats, { opened: { asleep: true } }))).toEqual(['older(1)', 'up', 'asleep(2)', 'a⌄', '.a1', 'b']);
});

test('by project: pinned first, then by heat; 20, then more; folders that are gone at the end, but not one at work', () => {
  const chats = [
    ...Array.from({ length: 22 }, (_, at) => chatLine(`c${at}`, { projectId: 'many', changedAt: 100 + at })),
    chatLine('pin', { projectId: 'many', pinned: true }), chatLine('works', { projectId: 'many', state: 'working', since: 1 }),
    chatLine('lost', { projectId: 'gone' }), chatLine('alive', { projectId: 'gone too', state: 'working', since: 1, changedAt: 999 }),
  ];
  const projects = [project('empty'), project('many'), project('gone', { missing: true }), project('gone too', { missing: true })];
  const entries = read(lay(chats, { by: 'project', opened: { 'project:many': true, 'project:gone too': true } }, [], projects));
  expect(entries.slice(0, 6)).toEqual(['project(1)', 'alive', 'project(24)', 'pin', 'works', 'c21']);
  expect(entries.slice(-3)).toEqual(['more 4', 'project(0)', 'gone(1)']);
  expect(read(lay(chats, { by: 'project', opened: { gone: true } }, [], projects))).toEqual(['project(1)', 'project(24)', 'project(0)', 'gone(1)', 'lost']);
});

test('a project is folded until it is opened, and who waits for the person stands under it all the same', () => {
  const chats = [chatLine('asks', { state: 'asking', since: ago(1) }), chatLine('works', { state: 'working', since: 1 }), chatLine('pin', { pinned: true }), chatLine('old')];
  expect(read(lay(chats, { by: 'project' }))).toEqual(['project(4)', 'asks']);
  expect(read(lay(chats, { by: 'project', opened: { 'project:p': true } }))).toHaveLength(5);
});

test('the archive: the last put away first, helpers with their parent', () => {
  const chats = [chatLine('a', { archivedAt: 1 }), chatLine('b', { archivedAt: 2 }), chatLine('b1', { archivedAt: 2, parentChatId: 'b' }), chatLine('c')];
  expect(archivedOf(chats).map(({ id }) => id)).toEqual(['b', 'a']);
});

test('while somebody points at the list nothing moves, comes or goes, but for what they did themselves', () => {
  const families = (chats: ChatLine[]) => familiesOf({ chats, goals: [] }, now, null);
  const at = (id: string, changedAt: number, more: Partial<ChatLine> = {}) => chatLine(id, { changedAt, ...more });
  const held = families([at('a', 9), at('b', 8), at('c', 7), at('d', 6), at('d1', 5, { parentChatId: 'd' })]);
  const fresh = families([at('new', 99), at('a', 9, { state: 'asking', since: 1 }), at('c', 7, { pinned: true }), at('d', 98)]);
  const shown = (own: string[], opened = {}) => read(layOut(calm(held, fresh, new Set(own)), [], { ...heat, opened }));
  expect(shown([])).toEqual(['older(4)', 'a', 'b', 'c', 'd›']);
  // `b` was put away and `c` pinned by hand; a line can still be opened.
  expect(shown(['b', 'c'], { 'rest:d': true })).toEqual(['pinned(1)', 'c', 'older(2)', 'a', 'd⌄', '.d1']);
  // The helper of `d` was put away by hand.
  expect(shown(['d1'])).toEqual(['older(4)', 'd', 'a', 'b', 'c']);
});

test('while the list is held, older ones that were just told are added, and nothing else moves', () => {
  const of = (...chats: ChatLine[]) => familiesOf({ chats, goals: [] }, now, null);
  const [a, b] = [chatLine('a', { changedAt: ago(5) }), chatLine('b', { changedAt: ago(9) })];
  const held = of(a, b);
  const next = of({ ...a, state: 'working' }, b, chatLine('new', { state: 'working' }), chatLine('older', { changedAt: ago(900) }));
  expect(calm(held, next, new Set()).map(({ chat, heat }) => [chat.id, heat])).toEqual([['a', 'older'], ['b', 'older'], ['older', 'older']]);
});

test('where the core has older ones their number says so, and the place to ask for them stands behind them', () => {
  const chats = [chatLine('a', { changedAt: ago(500) }), chatLine('b', { projectId: 'q', changedAt: ago(600), sleepsUntil: now + minute })];
  const hasOlder = (projectId: string | null) => projectId !== 'q';
  expect(read(lay(chats, { hasOlder }))).toEqual(['older(1+)', 'a', 'older…', 'asleep(1)']);
  expect(read(lay(chats, { hasOlder, by: 'project', opened: { 'project:p': true } }, [], [project('p'), project('q')]))).toEqual(['project(1+)', 'a', 'older…', 'project(0)', 'asleep(1)']);
  const many = Array.from({ length: 20 }, (_, n) => chatLine(`c${n}`, { changedAt: ago(n) }));
  expect(read(lay(many, { hasOlder, by: 'project', opened: { 'project:p': true } })).at(-1)).toBe('older?');
});

test('of the goals of a chat that ask, the one that waits longest gives its question', () => {
  const asks = (id: string, text: string, changedAt: number): GoalLine => ({ ...goal(id, 'a', 'needs-you', changedAt), question: { id, text, options: [] } });
  const goalsOf = (...goals: GoalLine[]) => familiesOf({ chats: [chatLine('a')], goals }, now, null)[0]!.goals;
  expect(goalsOf(asks('g', 'Later?', ago(1)), asks('h', 'First?', ago(9)))).toMatchObject({ asking: 2, question: 'First?' });
  expect(goalsOf(goal('g', 'a', 'working'))).not.toHaveProperty('question');
});

test('chats that got the same words for several models stand together behind the first of them, open', () => {
  const its = (id: string, more: Partial<ChatLine>) => chatLine(id, { compared: 'same', ...more });
  const chats = [its('b', { createdAt: 2, unread: true }), its('a', { createdAt: 1 }), its('c', { createdAt: 3 }), chatLine('x')];
  const families = familiesOf({ chats, goals: [] }, 100, null);
  expect(families.map(({ chat, helpers }) => [chat.id, helpers.map(({ id }) => id).sort()])).toEqual([['a', ['b', 'c']], ['x', []]]);
  const entries = layOut(families, [], { by: 'heat', opened: {}, onScreen: null, now: 100 });
  expect(entries.find((entry) => entry.kind === 'compared')).toMatchObject({ id: 'same', isOpen: true, count: 3 });
  expect(crewOf(families[0]!, null)).toBeUndefined();
  expect(familiesOf({ chats: [its('a', {}), its('b', { archivedAt: 1 })], goals: [] }, 100, null)[0]!.helpers).toEqual([]);
});

test('projects stand as the person put them, and those without a place after them by their last use', () => {
  const chats = [chatLine('a', { projectId: 'a', changedAt: ago(1) }), chatLine('b', { projectId: 'b', changedAt: ago(9) }), chatLine('c', { projectId: 'c', changedAt: ago(5) })];
  const heads = (projects: ProjectLine[]) => lay(chats, { by: 'project' }, [], projects).flatMap((entry) => (entry.kind === 'head' ? [entry.projectId] : []));
  expect(heads([project('a'), project('b'), project('c')])).toEqual(['a', 'c', 'b']);
  expect(heads([project('a'), project('b', { place: 0 }), project('c')])).toEqual(['b', 'a', 'c']);
});

test('a goal that lands by itself, or was pressed and waits its turn, does not wait for the person', () => {
  const of = (more: object) => familiesOf({ chats: [chatLine('a')], goals: [{ ...goal('g', 'a', 'ready'), ...more }] }, now, null)[0]!;
  assertHeat(of({}), 'needs', 1);
  assertHeat(of({ waitsToLand: 1 }), 'older', 0);
  assertHeat(of({ landsAt: now + 60_000 }), 'older', 0);
  function assertHeat({ heat, goals }: ReturnType<typeof of>, wanted: string, ready: number) {
    expect([heat, goals.ready, goals.working]).toEqual([wanted, ready, 1 - ready]);
  }
});

// `ct` reads the same cases.
test('which goals wait for the person is the same here and in ct', () => {
  for (const [more, waits] of both.goals) {
    const [family] = familiesOf({ chats: [chatLine('a')], goals: [{ ...goal('g', 'a', 'ready'), ...(more as object) }] }, now, null);
    expect(family!.heat === 'needs', JSON.stringify(more)).toBe(waits);
  }
});

const outsideLine = (id: string, minutes: number): OutsideLine => ({ adapter: 'claude', id, title: id, folder: '/p', missing: false, branch: null, createdAt: 1, changedAt: ago(minutes), open: null });

test('chats from outside stand among those at rest by time, below all that is warm or pinned', () => {
  const chats = [chatLine('warm', { changedAt: ago(9), warmUntil: now + minute }), chatLine('pin', { changedAt: ago(700), pinned: true }), chatLine('a', { changedAt: ago(100) }), chatLine('b', { changedAt: ago(300) })];
  const outside = new Map([['p', [outsideLine('x', 1), outsideLine('y', 200)]], ['q', [outsideLine('z', 250)]]]);
  expect(read(lay(chats, { outside }))).toEqual(['pinned(1)', 'pin', 'warm(1)', 'warm', 'older(5)', '>x@p', 'a', '>y@p', '>z@q', 'b']);
  expect(read(lay(chats, { outside, by: 'project', opened: { 'project:p': true, 'project:q': true } }, [], [project('p'), project('q')]))).toEqual(['project(6)', 'pin', 'warm', '>x', 'a', '>y', 'b', 'project(1)', '>z']);
});

test('one from outside that is older than what was told of ours waits for the older ones', () => {
  const outside = new Map([['p', [outsideLine('x', 1), outsideLine('y', 200)]]]);
  const hasOlder = () => true;
  expect(read(lay([chatLine('a', { changedAt: ago(100) })], { outside, hasOlder }))).toEqual(['older(2+)', '>x@p', 'a', 'older…']);
  expect(read(lay([], { outside, hasOlder }))).toEqual(['older…']);
  expect(read(lay([chatLine('a', { changedAt: ago(100) })], { outside, hasOlder, by: 'project', opened: { 'project:p': true } }))).toEqual(['project(2+)', '>x', 'a', 'older…']);
});
