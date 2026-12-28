import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Action, ServerFrame } from '../../../protocol/wire.ts';
import { createConnection, type LineState } from '../connection.ts';
import { FakeSocket, openFake } from './help.ts';

let line: ReturnType<typeof createConnection>;
let states: LineState[];
let heard: ServerFrame[];
let answers: [Action, string | undefined][];
let visibility: DocumentVisibilityState;
let stale: () => Promise<boolean>;
let gone: string[];
let isOurs: boolean;

function open(storage: Storage = localStorage, ready?: Promise<unknown>) {
  line = createConnection({
    open: openFake,
    isStale: () => stale(),
    known: () => undefined,
    hear: (frame) => heard.push(frame),
    again: () => [{ type: 'watch', chatId: 'c', after: { epoch: 2, seq: 7 } }],
    changed: (state) => states.push(state),
    answered: (action, error) => answers.push([action, error?.code]),
    isSentAgain: (action) => action.type === 'send',
    gone: ({ message }) => gone.push(message.id),
    isStillOurs: () => isOurs,
    sight() {},
    ready,
    storage,
  });
}
const state = () => states.at(-1)?.is ?? 'new';
const stop: Action = { type: 'stop', chatId: 'c' };
const send = (id: string): Action => ({ type: 'send', chatId: 'c', message: { id, text: 'Hello', files: [] } });
function look(next: DocumentVisibilityState) {
  visibility = next;
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  FakeSocket.all = [];
  stale = async () => false;
  [states, heard, answers, visibility, gone, isOurs] = [[], [], [], 'visible', [], true];
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  open();
});
afterEach(() => {
  line.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('says hello by cookie first, then what it watches with the last cursor', () => {
  FakeSocket.last.greets();
  expect(FakeSocket.last.sent.map((frame) => frame.type)).toEqual(['hello', 'visible', 'watch']);
  expect(FakeSocket.last.sent[0]).toEqual({ type: 'hello', token: '', visible: true, opens: true });
  expect(FakeSocket.last.sent[2]).toEqual({ type: 'watch', chatId: 'c', after: { epoch: 2, seq: 7 } });
  expect(state()).toBe('on');
  expect(heard).toHaveLength(1);
});

test('waits 0.5, 1, 2, 4, 8 and again 8 seconds, and is away since the first loss', () => {
  FakeSocket.last.greets().close();
  const since = Date.now();
  for (const wait of [500, 1000, 2000, 4000, 8000, 8000]) {
    const before = FakeSocket.all.length;
    vi.advanceTimersByTime(wait - 1);
    expect(FakeSocket.all).toHaveLength(before);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(before + 1);
    FakeSocket.last.close();
  }
  expect(states).toEqual([{ is: 'on' }, { is: 'away', since, trying: 'first' }, { is: 'away', since, trying: null }]);

  vi.advanceTimersByTime(8000);
  FakeSocket.last.greets().close();
  vi.advanceTimersByTime(500);
  expect(FakeSocket.last.readyState).toBe(0);
});

test('a line that never opens is given up after 4 seconds the first time, for a phone that has just woken, and after 10 from then on', () => {
  vi.advanceTimersByTime(4000);
  expect(state()).toBe('away');
  expect(FakeSocket.last.readyState).toBe(3);
  vi.advanceTimersByTime(500);
  expect(FakeSocket.all).toHaveLength(2);
  vi.advanceTimersByTime(9999);
  expect(FakeSocket.last.readyState).toBe(0);
  vi.advanceTimersByTime(1);
  expect(FakeSocket.last.readyState).toBe(3);
});

const trying = () => { const last = states.at(-1); return last?.is === 'away' ? last.trying : last?.is; };
/** The line is gone, and so many tries have failed. */
function fail(times: number): void {
  FakeSocket.last.greets().close();
  for (let n = 0; n < times; n++) {
    vi.advanceTimersByTime(8000);
    FakeSocket.last.close();
  }
}

test('who looks again hears that it connects, and only after that try has failed that there is no connection', () => {
  FakeSocket.last.greets();
  look('hidden');
  vi.advanceTimersByTime(60_000);
  look('visible');
  expect(trying()).toBe('first');
  FakeSocket.last.close();
  const { since } = states.at(-1) as { since: number };
  expect(states.at(-1)).toEqual({ is: 'away', since, trying: null });
  // The next one goes by itself, and nothing on the screen moves for it.
  vi.advanceTimersByTime(500);
  expect(FakeSocket.last.readyState).toBe(0);
  expect(trying()).toBe(null);
  // What stood there when they left still stands there, so its words change in place.
  look('hidden');
  vi.advanceTimersByTime(1000);
  look('visible');
  expect(states.at(-1)).toEqual({ is: 'away', since, trying: 'again' });
});

test('a press, the network that is back or a window that is used again is heard as another try', () => {
  fail(1);
  for (const comes of [() => line.connect(), () => window.dispatchEvent(new Event('online')), () => window.dispatchEvent(new Event('focus'))]) {
    const count = FakeSocket.all.length;
    comes();
    expect(FakeSocket.all).toHaveLength(count + 1);
    expect(trying()).toBe('again');
    // While it is under way, the focus does not begin yet another one.
    window.dispatchEvent(new Event('focus'));
    expect(FakeSocket.all).toHaveLength(count + 1);
    vi.advanceTimersByTime(4000);
    expect(trying()).toBe(null);
    // One that goes by itself.
    vi.advanceTimersByTime(500);
    expect(trying()).toBe(null);
  }
  line.connect();
  FakeSocket.last.greets();
  expect(state()).toBe('on');
});

test('a press that is refused at once is seen for half a second', () => {
  fail(1);
  line.connect();
  FakeSocket.last.close();
  vi.advanceTimersByTime(499);
  expect(trying()).toBe('again');
  vi.advanceTimersByTime(1);
  expect(trying()).toBe(null);
});

test('a line that opens and then says nothing is no connection after 10 seconds, and still one if it speaks later', () => {
  fail(1);
  line.connect();
  vi.advanceTimersByTime(3000);
  const slow = FakeSocket.last.opens();
  vi.advanceTimersByTime(9999);
  expect(trying()).toBe('again');
  vi.advanceTimersByTime(1);
  expect(trying()).toBe(null);
  expect(FakeSocket.last).toBe(slow);
  slow.greets();
  vi.advanceTimersByTime(60_000);
  expect(states.at(-1)).toEqual({ is: 'on' });
});

test('while it is not known which core is there, there is no connection after 4 seconds, and the line begins once it is', async () => {
  line.close();
  [states, FakeSocket.all] = [[], []];
  let knows = () => {};
  open(localStorage, new Promise<void>((resolve) => (knows = resolve)));
  vi.advanceTimersByTime(3999);
  expect(states).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(trying()).toBe(null);
  expect(FakeSocket.all).toHaveLength(0);
  knows();
  await vi.waitFor(() => expect(FakeSocket.all).toHaveLength(1));
  FakeSocket.last.greets();
  expect(state()).toBe('on');
});

test('a core that is known only after a while gives the first line its full 4 seconds', async () => {
  line.close();
  [states, FakeSocket.all] = [[], []];
  let knows = () => {};
  open(localStorage, new Promise<void>((resolve) => (knows = resolve)));
  vi.advanceTimersByTime(3000);
  knows();
  await vi.waitFor(() => expect(FakeSocket.all).toHaveLength(1));
  vi.advanceTimersByTime(3000);
  expect(states).toEqual([]);
  FakeSocket.last.greets();
  expect(states).toEqual([{ is: 'on' }]);
});

test.each([
  ['a look', () => { look('hidden'); look('visible'); }],
  ['the network', () => window.dispatchEvent(new Event('online'))],
  ['a press', () => line.connect()],
])('after %s the waits begin anew, and the first try has 4 seconds', (_, comes) => {
  fail(6);
  comes();
  const count = FakeSocket.all.length;
  vi.advanceTimersByTime(4000);
  expect(FakeSocket.last.readyState).toBe(3);
  vi.advanceTimersByTime(500);
  expect(FakeSocket.all).toHaveLength(count + 1);
});

test('connects at once when the window or the network comes back', () => {
  FakeSocket.last.greets().close();
  window.dispatchEvent(new Event('focus'));
  expect(FakeSocket.all).toHaveLength(2);
  FakeSocket.last.close();
  window.dispatchEvent(new Event('online'));
  expect(FakeSocket.all).toHaveLength(3);
  FakeSocket.last.greets();
  vi.advanceTimersByTime(60_000);
  expect(FakeSocket.all).toHaveLength(3);
});

test('after half a minute out of sight the line is taken for dead, though it seems open', () => {
  const first = FakeSocket.last.greets();
  look('hidden');
  expect(first.of('visible').at(-1)).toEqual({ type: 'visible', visible: false, chatId: null });
  vi.advanceTimersByTime(29_000);
  look('visible');
  expect(FakeSocket.all).toHaveLength(1);
  expect(first.of('visible').at(-1)!.visible).toBe(true);

  look('hidden');
  vi.advanceTimersByTime(30_000);
  look('visible');
  expect(FakeSocket.all).toHaveLength(2);
  expect(first.readyState).toBe(3);
  expect(state()).toBe('away');
  FakeSocket.last.greets();
  expect(state()).toBe('on');
});

test('an action without an answer is sent again with the same id, in order, also after a reload', async () => {
  const done = line.do(stop);
  FakeSocket.last.greets();
  void line.do(send('m1'));
  const first = FakeSocket.last.of('do');
  expect(first.map((frame) => frame.action.type)).toEqual(['stop', 'send']);
  FakeSocket.last.says({ type: 'did', id: first[0]!.id });
  await done;
  FakeSocket.last.close();
  vi.advanceTimersByTime(500);
  expect(FakeSocket.last.greets().of('do')).toEqual([first[1]]);

  line.close();
  open();
  expect(line.unanswered()).toMatchObject([{ id: first[1]!.id, action: send('m1') }]);
  expect(FakeSocket.last.greets().of('do')).toEqual([first[1]]);
  FakeSocket.last.says({ type: 'did', id: first[1]!.id });
  expect(answers.at(-1)).toEqual([send('m1'), undefined]);
  expect(localStorage).toHaveLength(0);
});

test('what is meant for now goes with its line and says so; a message waits', async () => {
  const dead = FakeSocket.last.greets();
  // The network is gone, and nobody has noticed yet.
  const [stopped, dropped] = [line.do(stop), line.do({ type: 'goal-drop', goalId: 'g' })];
  void line.do(send('m1'));
  vi.setSystemTime(Date.now() + 24 * 3_600_000);
  dead.close();
  await expect(stopped).rejects.toMatchObject({ code: 'cut-off' });
  await expect(dropped).rejects.toMatchObject({ code: 'cut-off' });
  vi.advanceTimersByTime(500);
  expect(FakeSocket.last.greets().of('do').map(({ action }) => action.type)).toEqual(['send']);

  // The same when another line takes its place before it was seen to be dead.
  const again = line.do(stop);
  window.dispatchEvent(new Event('online'));
  await expect(again).rejects.toMatchObject({ code: 'cut-off' });
  expect(FakeSocket.last.greets().of('do').map(({ action }) => action.type)).toEqual(['send']);
});

test('a refused message is kept with its reason, not sent again, until it goes anew or is dropped', async () => {
  FakeSocket.last.greets();
  const done = line.do(send('m1'));
  FakeSocket.last.says({ type: 'did', id: FakeSocket.last.of('do')[0]!.id, error: { code: 'no-agent', text: 'It is not there.' } });
  await expect(done).rejects.toMatchObject({ code: 'no-agent', message: 'It is not there.' });
  line.close();
  open();
  expect(FakeSocket.last.greets().of('do')).toEqual([]);
  expect(line.unanswered()[0]!.error?.code).toBe('no-agent');
  const anew = line.do(send('m1'));
  expect(line.unanswered().map((entry) => entry.error)).toEqual([undefined]);
  line.drop('m1');
  expect(line.unanswered()).toHaveLength(1);
  FakeSocket.last.says({ type: 'did', id: FakeSocket.last.of('do')[0]!.id, error: { code: 'no-agent', text: 'Still not.' } });
  await expect(anew).rejects.toThrow('Still not.');
  line.drop('m1');
  expect(localStorage).toHaveLength(0);
});

test('a message is on the disk before it is sent, outlives its page in its order, and nothing else is kept', () => {
  FakeSocket.last.greets().close();
  const { sent } = FakeSocket.last;
  for (const id of ['m1', 'm2', 'm3']) void line.do(send(id));
  void line.do({ type: 'pin', chatId: 'c', pinned: true }).catch(() => {});
  expect([sent.some(({ type }) => type === 'do'), localStorage.length]).toEqual([false, 3]);
  // The phone ends the app, and with it what the window kept.
  line.close();
  sessionStorage.clear();
  localStorage.setItem('cindertrack.unanswered.broken', '{');
  open();
  const again = FakeSocket.last.greets().of('do');
  expect(again.map(({ action }) => action)).toEqual(['m1', 'm2', 'm3'].map(send));
  for (const { id } of again) FakeSocket.last.says({ type: 'did', id });
  expect(Object.keys(localStorage)).toEqual(['cindertrack.unanswered.broken']);
  line.close();
  open();
  expect(FakeSocket.last.greets().of('do')).toEqual([]);
});

test('two windows keep their messages beside each other, and what one has brought through the other does not send', async () => {
  FakeSocket.last.greets().close();
  const mine = line.do(send('m1'));
  const [name] = Object.keys(localStorage);
  localStorage.setItem('cindertrack.unanswered.other', JSON.stringify({ id: 'other', action: send('m2'), at: 1 }));
  localStorage.removeItem(name!);
  window.dispatchEvent(new StorageEvent('storage', { key: name, newValue: null }));
  await mine;
  expect(gone).toEqual(['m1']);
  vi.advanceTimersByTime(500);
  expect(FakeSocket.last.greets().of('do')).toEqual([]);
  expect(Object.keys(localStorage)).toEqual(['cindertrack.unanswered.other']);
});

test('one that another window has taken back before it went is not taken for done', async () => {
  FakeSocket.last.greets().close();
  const mine = line.do(send('m1'));
  const [name] = Object.keys(localStorage);
  const oldValue = localStorage.getItem(name!);
  localStorage.removeItem(name!);
  window.dispatchEvent(new StorageEvent('storage', { key: name, oldValue, newValue: null }));
  await expect(mine).rejects.toMatchObject({ code: 'taken-back' });
  expect(gone).toEqual(['m1']);
});

test('nothing goes out of a page whose browser is another person\'s by now', () => {
  FakeSocket.last.greets();
  void line.do(send('m1'));
  isOurs = false;
  const { length } = FakeSocket.all;
  FakeSocket.last.close();
  vi.advanceTimersByTime(60_000);
  expect(FakeSocket.all).toHaveLength(length);
});

test('signed out only when the core says so, not when it heard no hello; what was not sent is dropped', async () => {
  const bye = (code: string): ServerFrame => ({ type: 'bye', error: { code, text: 'x' } });
  FakeSocket.last.opens().says(bye('no-hello'));
  expect(state()).toBe('new');
  FakeSocket.last.greets();
  expect(state()).toBe('on');
  const done = line.do(send('m1'));
  FakeSocket.last.says(bye('signed-out'));
  await expect(done).rejects.toMatchObject({ code: 'signed-out' });
  expect(state()).toBe('signed-out');
  expect(localStorage).toHaveLength(0);
  const { length } = FakeSocket.all;
  vi.advanceTimersByTime(60_000);
  expect(FakeSocket.all).toHaveLength(length);

  // Another window may have signed this browser in.
  window.dispatchEvent(new Event('focus'));
  FakeSocket.last.greets();
  expect(state()).toBe('on');
});

test('says what is on the screen when a chat opens, and once a minute while a hand is there', () => {
  const socket = FakeSocket.last.greets();
  line.show('c');
  expect(socket.of('visible').at(-1)).toEqual({ type: 'visible', visible: true, chatId: 'c' });
  const { length } = socket.of('visible');
  vi.advanceTimersByTime(59_000);
  window.dispatchEvent(new Event('pointermove'));
  expect(socket.of('visible')).toHaveLength(length);
  vi.advanceTimersByTime(1000);
  expect(socket.of('visible')).toHaveLength(length);
  window.dispatchEvent(new Event('keydown'));
  window.dispatchEvent(new Event('pointermove'));
  expect(socket.of('visible')).toHaveLength(length + 1);
});

test('works on without a storage', () => {
  const forbidden = () => {
    throw new Error('forbidden');
  };
  line.close();
  open({ getItem: forbidden, setItem: forbidden, removeItem: forbidden } as unknown as Storage);
  FakeSocket.last.greets();
  void line.do(stop);
  expect(FakeSocket.last.of('do')).toHaveLength(1);
});

test('turned away by a core that has begun anew: another line at once, and nothing is dropped; nobody answers: away', async () => {
  const refuse = () => FakeSocket.last.opens().says({ type: 'bye', error: { code: 'signed-out', text: 'x' } });
  FakeSocket.last.greets();
  void line.do(send('m1'));
  stale = async () => true;
  refuse();
  await vi.waitFor(() => expect(FakeSocket.all).toHaveLength(2));
  expect(FakeSocket.last.greets().of('do').map(({ action }) => action)).toEqual([send('m1')]);
  stale = () => Promise.reject(new Error('no network'));
  refuse();
  await vi.waitFor(() => expect(state()).toBe('away'));
  await vi.advanceTimersByTimeAsync(500);
  expect(FakeSocket.all).toHaveLength(3);
});
