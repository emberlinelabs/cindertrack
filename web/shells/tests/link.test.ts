import { beforeEach, expect, test, vi } from 'vitest';
import type { ShellTell } from '../../../protocol/shells.ts';
import { linkTo } from '../link.ts';

class Socket extends EventTarget {
  static all: Socket[] = [];
  static OPEN = 1;
  readyState = 1;
  binaryType = '';
  sent: unknown[] = [];
  url: string;
  constructor(url: string) {
    super();
    this.url = url;
    Socket.all.push(this);
  }
  send(data: string | Uint8Array): void {
    this.sent.push(typeof data === 'string' ? JSON.parse(data) : new TextDecoder().decode(data));
  }
  close(): void {
    this.closes(1000);
  }
  closes(code: number): void {
    this.readyState = 3;
    this.dispatchEvent(new CloseEvent('close', { code }));
  }
  opens(): void {
    this.dispatchEvent(new Event('open'));
  }
  tells(tell: ShellTell): void {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(tell) }));
  }
  prints(text: string): void {
    this.dispatchEvent(new MessageEvent('message', { data: new TextEncoder().encode(text).buffer }));
  }
}
const last = () => Socket.all.at(-1)!;
const joined = { type: 'joined', run: 'r', at: 100, now: 100, reset: true, modes: '' } as const;

beforeEach(() => {
  Socket.all.length = 0;
  vi.stubGlobal('WebSocket', Socket);
  vi.useFakeTimers();
  return () => void vi.unstubAllGlobals().useRealTimers();
});

test('keys typed before the shell is there arrive in order once it is, and a dropped line goes on where it was', () => {
  const heard: string[] = [];
  const link = linkTo('abc', { hear: (tell) => heard.push(tell.type), print: (bytes, at) => heard.push(`${new TextDecoder().decode(bytes)}@${at}`), state: (state) => heard.push(state) });
  link.type('l');
  last().opens();
  link.type('s');
  expect(last().url).toMatch(/^ws:.*\/shells\/abc$/);
  expect(last().sent).toEqual([{ type: 'join', after: null, led: false }]);
  last().tells(joined);
  expect(last().sent.slice(1)).toEqual(['l', 's']);
  last().prints('café');
  last().tells({ type: 'size', cols: 80, rows: 24, leads: true });
  expect(heard).toEqual(['connecting', 'live', 'joined', 'café@105', 'size']);

  last().closes(1006);
  link.type('x');
  vi.advanceTimersByTime(1000);
  expect(Socket.all.length).toBe(2);
  last().opens();
  expect(last().sent).toEqual([{ type: 'join', after: { run: 'r', at: 105 }, led: true }]);
  last().tells({ ...joined, at: 105, now: 105, reset: false });
  // Nothing that was sent once is sent twice.
  expect(last().sent.slice(1)).toEqual(['x']);
});

test('it does not come back to a shell that was closed, nor after it was let go', () => {
  const states: string[] = [];
  linkTo('abc', { hear: () => {}, print: () => {}, state: (state) => states.push(state) });
  last().closes(4404);
  vi.advanceTimersByTime(60_000);
  expect(Socket.all.length).toBe(1);
  expect(states).toEqual(['connecting', 'refused']);
  const other = linkTo('def', { hear: () => {}, print: () => {}, state: () => {} });
  other.close();
  vi.advanceTimersByTime(60_000);
  expect(Socket.all.length).toBe(2);
});

test('a line that neither opens nor closes is given up, and another one is tried', () => {
  const link = linkTo('abc', { hear: () => {}, print: () => {}, state: () => {} });
  vi.advanceTimersByTime(9_000);
  expect(Socket.all.length).toBe(1);
  vi.advanceTimersByTime(2_000);
  expect(Socket.all.map(({ readyState }) => readyState)).toEqual([3, 1]);
  last().opens();
  vi.advanceTimersByTime(60_000);
  expect(Socket.all.length, 'one that opened stays').toBe(2);
  link.close();
});

/** A terminal that was there and whose line breaks; `clock` goes only as the test says, also while no timer runs. */
function broken() {
  const states: string[] = [];
  const time = { now: 0 };
  const link = linkTo('abc', { hear: () => {}, print: () => {}, state: (state) => states.push(state) }, () => time.now);
  last().opens();
  last().tells(joined);
  last().closes(1006);
  return { link, states, time, comes(run = 'r') {
    vi.advanceTimersByTime(1000);
    last().opens();
    last().tells({ ...joined, run, reset: false });
    return last().sent.slice(1);
  } };
}

test('keys typed into a line that is away reach the shell only when it is back at once', () => {
  const short = broken();
  short.link.type('y');
  short.time.now = 1_900;
  expect(short.comes()).toEqual(['y']);

  // The computer slept: an hour went by, and no timer ran.
  const long = broken();
  long.link.type('git push --force\r');
  long.time.now = 3_600_000;
  long.link.type('y');
  expect(long.comes()).toEqual([]);
  long.link.type('l');
  expect(last().sent.slice(1)).toEqual(['l']);
});

test('keys typed into one run of a shell never reach another one', () => {
  const { link, comes } = broken();
  link.type('y');
  expect(comes('another')).toEqual([]);
});

test('the line counts as away from when keys are no longer kept', () => {
  const { link, states } = broken();
  expect(states).toEqual(['connecting', 'live']);
  vi.advanceTimersByTime(2_000);
  expect(states).toEqual(['connecting', 'live', 'away']);
  link.type('y');
  last().opens();
  last().tells(joined);
  expect(last().sent.slice(1)).toEqual([]);
  expect(states.at(-1)).toBe('live');
});

test('keys for a terminal just opened wait for it, but not for ever', () => {
  const states: string[] = [];
  const link = linkTo('abc', { hear: () => {}, print: () => {}, state: (state) => states.push(state) });
  link.type('y');
  vi.advanceTimersByTime(10_000);
  last().opens();
  last().tells(joined);
  expect(last().sent.slice(1)).toEqual([]);
  expect(states).toEqual(['connecting', 'away', 'live']);
});

test('a window that nobody sees lets its line go without a word, and goes on where it was when it is seen again', () => {
  const heard: string[] = [];
  const link = linkTo('abc', { hear: () => {}, print: (_, at) => heard.push(`@${at}`), state: (state) => heard.push(state) });
  last().opens();
  last().tells(joined);
  last().prints('hello');
  link.rest(true);
  vi.advanceTimersByTime(60_000);
  expect([Socket.all.length, last().readyState, heard]).toEqual([1, 3, ['connecting', 'live', '@105']]);
  link.rest(false);
  last().opens();
  expect([Socket.all.length, last().sent]).toEqual([2, [{ type: 'join', after: { run: 'r', at: 105 }, led: false }]]);
  last().tells({ ...joined, at: 105, now: 110, reset: false });
  last().prints('again');
  expect(heard).toEqual(['connecting', 'live', '@105', 'live', '@110']);
  link.close();
});

test('a shell that turned the window away is not said to be away after a rest, and what was let go starts no clock', () => {
  const states: string[] = [];
  const begin = () => linkTo('abc', { hear: () => {}, print: () => {}, state: (state) => states.push(state) });
  const refused = begin();
  last().closes(4404);
  refused.rest(true);
  refused.rest(false);
  const closed = begin();
  closed.rest(true);
  closed.close();
  closed.rest(false);
  vi.advanceTimersByTime(60_000);
  expect([states, vi.getTimerCount()]).toEqual([['connecting', 'refused', 'connecting'], 0]);
});

test('what is typed into a window that nobody sees goes nowhere', () => {
  const link = linkTo('abc', { hear: () => {}, print: () => {}, state: () => {} });
  last().opens();
  last().tells(joined);
  link.rest(true);
  link.type('rm');
  link.rest(false);
  last().opens();
  last().tells({ ...joined, reset: false });
  expect(last().sent).toHaveLength(1);
  link.close();
});
