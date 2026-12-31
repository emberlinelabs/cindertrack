import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { chatLine } from '../../live/tests/help.ts';
import { figureOf, type Figure } from '../figures.ts';
import { createPlay } from '../play.ts';
import type { Drawing, Kid, Room } from '../stage.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const room: Room = { wide: 130, high: 200, step: 70, top: 0, middle: 100, isSmall: true, isTray: false };
const figure = (key: string, more: Partial<Figure> = {}): Figure => ({ key, of: null, agent: 'a', is: 'working', doing: null, writes: false, since: 0, ...more });
const reads = (text: string) => ({ doing: { kind: 'read' as const, text } });
/** Writes down what it is told to show; whatever takes time takes `lasts`. */
function stage(lasts = 0) {
  const told: string[] = [];
  const takes = (what: string) => (kid: Kid) => { told.push(`${what} ${kid.figure.key}`); return new Promise<void>((done) => { setTimeout(done, lasts); }); };
  const drawing: Drawing = {
    rest: 1500, place: () => {}, stand: () => {}, come: takes('come'), ask: takes('ask'), answer: takes('answer'), done: takes('done'), leave: (kid, isEnd) => takes(isEnd ? `leave as ${kid.figure.is}` : 'fold')(kid), end: () => void told.push('end'),
    act: ({ figure: { key, doing }, heard }) => void told.push(`act ${key} ${heard.at(-1)} ${doing?.text ?? ''}`.trim()),
  };
  const play = createPlay(drawing);
  const says = (...figures: Figure[]) => tells(figures, figures.map(({ key }) => key));
  /** `lined`: those that have a line. */
  const tells = async (figures: Figure[], lined: string[]) => { play.update(figures, room, new Map(lined.map((key, at) => [key, at * 70]))); await vi.advanceTimersByTimeAsync(0); };
  const heard = () => told.splice(0);
  return { play, says, tells, heard };
}

test('who was there when one came to look only stands there; who is called after that is seen to come', async () => {
  const { says, heard } = stage();
  await says(figure('a'), figure('b', { is: 'done' }));
  expect(heard()).toEqual([]);
  await says(figure('a'), figure('b', { is: 'done' }), figure('c'));
  expect(heard()).toEqual(['come c']);
});

test('one that was called a moment before the picture opened is seen to come too', async () => {
  const { says, heard } = stage();
  await says(figure('a', { since: Date.now() - 1000 }), figure('b', { since: Date.now() - 60_000 }));
  expect(heard()).toEqual(['come a']);
});

test('an act is shown at once, those right after it not more often than the drawing bears, and the last one in any case', async () => {
  const { says, heard } = stage();
  await says(figure('a'));
  await says(figure('a', reads('one')));
  expect(heard()).toEqual(['act a read one']);
  await says(figure('a', reads('two')));
  await says(figure('a', reads('three')));
  expect(heard()).toEqual([]);
  await vi.advanceTimersByTimeAsync(1500);
  expect(heard()).toEqual(['act a read three']);
});

test('nothing goes on while nothing happens', async () => {
  const { says, heard } = stage();
  await says(figure('a', reads('one')));
  for (let n = 0; n < 5; n++) await says(figure('a', reads('one')));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(heard()).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
});

test('the moment between two acts is no thought, a longer one is', async () => {
  const { says, heard } = stage();
  await says(figure('a', reads('one')));
  await says(figure('a'));
  await vi.advanceTimersByTimeAsync(300);
  await says(figure('a', reads('one')));
  await vi.advanceTimersByTimeAsync(5000);
  expect(heard()).toEqual([]);
  await says(figure('a'));
  await vi.advanceTimersByTimeAsync(1500);
  expect(heard()).toEqual(['act a think']);
});

test('a question, its answer and the end are told one after the other, and the last end is that of all', async () => {
  const { says, heard } = stage(900);
  await says(figure('a'));
  await says(figure('a', { is: 'asks' }));
  await says(figure('a'));
  await says(figure('a', { is: 'done' }));
  expect(heard()).toEqual(['ask a']);
  await vi.advanceTimersByTimeAsync(900);
  expect(heard()).toEqual(['answer a']);
  await vi.advanceTimersByTimeAsync(1800);
  expect(heard()).toEqual(['done a', 'end']);
});

test('one whose line is gone brings its result home, and nothing is told after the end of the picture', async () => {
  const { play, says, heard } = stage();
  await says(figure('a'), figure('b'));
  await says(figure('a'));
  expect(heard()).toEqual(['leave as working b']);
  await says(figure('a', reads('one')));
  await says(figure('a', reads('two')));
  heard();
  play.close();
  await vi.advanceTimersByTimeAsync(5000);
  expect(heard()).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
});

test('a chat is drawn as its line in the list says it', () => {
  const helper = { state: 'running', place: null, beganAt: 5, asks: null, endedAt: null, how: null, name: 'h', goalId: null, role: null } as const;
  const isOf = (more: Parameters<typeof chatLine>[1]) => figureOf(chatLine('h', more)).is;
  expect(isOf({ helper, state: 'working' })).toBe('working');
  expect(isOf({ helper: { ...helper, state: 'waiting', place: 1 }, state: 'resting' })).toBe('queued');
  expect(isOf({ helper: { ...helper, asks: 'parent' }, state: 'asking' })).toBe('asks');
  expect(isOf({ helper: { ...helper, asks: 'person' }, state: 'asking' })).toBe('waits');
  expect(isOf({ helper: { ...helper, state: 'ended', how: 'failed' }, state: 'resting' })).toBe('failed');
  expect(isOf({ helper: { ...helper, state: 'ended', how: 'done' }, state: 'resting' })).toBe('done');
  expect(isOf({ helper: { ...helper, state: 'ended', how: 'stopped' }, state: 'resting' })).toBe('stopped');
});

test('a line that is folded away and out again is no news; one that ended meanwhile brings home what came of it', async () => {
  const { tells, heard } = stage();
  const [a, b] = [figure('a'), figure('b')];
  await tells([a, b], ['a', 'b']);
  await tells([a, b], ['a']);
  await tells([a, b], ['a', 'b']);
  expect(heard()).toEqual(['fold b']);
  const stopped = figure('b', { is: 'stopped' });
  await tells([a, stopped], ['a']);
  expect(heard()).toEqual(['leave as stopped b']);
  await tells([a, stopped], ['a', 'b']);
  await tells([a, stopped], ['a']);
  expect(heard()).toEqual(['fold b']);
  await tells([a, b], ['a', 'b']);
  expect(heard()).toEqual(['come b']);
});

test('nothing is told of one that is gone, what fails holds up nothing, and two that end together end once', async () => {
  const { play, says, heard } = stage(500);
  await says(figure('a'));
  await says(figure('a'), figure('b'));
  await says(figure('a'), figure('b', { is: 'asks' }));
  await says(figure('a'));
  await vi.advanceTimersByTimeAsync(2000);
  expect(heard()).toEqual(['come b', 'leave as asks b']);
  await says(figure('a'), figure('c'));
  await vi.advanceTimersByTimeAsync(2000);
  heard();
  await says(figure('a', { is: 'done' }), figure('c', { is: 'failed' }));
  await vi.advanceTimersByTimeAsync(2000);
  expect(heard()).toEqual(['done a', 'done c', 'end']);
  play.close();

  const other = stage();
  await other.tells([figure('a'), figure('hidden')], ['a']);
  await other.tells([figure('a', { is: 'done' }), figure('hidden')], ['a']);
  expect(other.heard()).toEqual(['done a']);
});

test('a drawing that fails once goes on with what comes next', async () => {
  const told: string[] = [];
  const quiet = () => Promise.resolve();
  const play = createPlay({ rest: 0, place() {}, stand() {}, act() {}, come: quiet, ask: () => Promise.reject(new Error('no canvas')), answer: async () => void told.push('answer'), done: quiet, leave: quiet, end() {} });
  for (const is of ['working', 'asks', 'working'] as const) play.update([figure('a', { is })], room, new Map([['a', 10]]));
  await vi.advanceTimersByTimeAsync(0);
  expect(told).toEqual(['answer']);
});
